const { CATEGORIES, SETTINGS } = require("./schema");
const { clone, get, normalizeSettings } = require("./normalize");
const { normalizePieLayout, PIE_ACTIONS, DEFAULT_LAYOUT, allowedPieAction } = require("../pie-layout");
const { normalizeAlternativeMenus, DEFAULT_ALTERNATIVE_MENUS, actionAllowed } = require("../alternative-layout");
const { FIELD_DEFAULTS } = require("../../engine/field-profile");
const { MotionPreference } = require("../motion-preference");
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const SHAPE_LABELS = {ellipse:"Эллипс",wave:"Волна",rectangle:"Прямоугольник"};

function createSettingsModal(Modal,Setting,setIcon,Scope) {
  return class GraphiteSettingsModal extends Modal {
    constructor(app,plugin,category,options) {
      super(app); this.plugin = plugin; this.store = plugin.settingsStore;
      this.category = category; this.options = options || {}; this.panels = new Map();
      this.controls = new Map(); this.drafts = new Map(); this.failed = new Map();
      this.targetView = Object.hasOwn(this.options,"targetView") ? this.options.targetView : plugin.getActiveGraphiteView();
      this.targetDocument = this.targetView?.engine.document;
      // Obsidian's keymap runs before window capture listeners. Own Escape in
      // the public modal scope so native root-close cannot skip local cancel.
      if(Scope){this.scope=new Scope();this.scope.register(null,"Escape",event=>{this.keyDown(event);return false;});}
    }
    el(tag,parent,cls,text) {
      const el = this.ownerDoc.createElement(tag); if (cls) el.className = cls;
      if (text != null) el.textContent = text; parent?.appendChild(el); return el;
    }
    button(parent,text,action,cls) {
      const button = this.el("button",parent,cls,text); button.type = "button";
      button.addEventListener("click",action); return button;
    }
    writeButton(parent,text,action,cls) {
      const button=this.button(parent,text,() => { if(!this.store.readOnly) return action(); },cls);
      button.dataset.settingsWrite="true";button.disabled=!!this.store.readOnly;return button;
    }
    onOpen() {
      this.ownerDoc = this.contentEl.ownerDocument; this.ownerWin = this.ownerDoc.defaultView;
      this.motionQuery = new MotionPreference(this.ownerWin,this.store.confirmed.animations !== false);
      this.modalEl.classList.add("graphite-settings-modal");
      this.contentEl.classList.add("graphite-settings"); this.contentEl.empty();
      for (const leaf of this.app.workspace.getLeavesOfType("graphite-canvas")) {
        const view = leaf.view;
        if (view?.svg?.ownerDocument === this.ownerDoc) { view.onWindowBlur?.();view.filePicker?.close(false);view.spaceHeld=false; }
      }
      this.plugin.settingsInputGates.add(this.ownerDoc);
      const head = this.el("header",this.contentEl,"graphite-settings-header");
      this.el("h2",head,"",`Graphite · ${this.plugin.manifest?.version || "0.18.0"}`);
      this.search = this.el("input",head,"graphite-settings-search");
      this.search.type = "search"; this.search.placeholder = "Поиск настроек…";
      this.search.setAttribute("aria-label","Поиск настроек Graphite");
      this.search.addEventListener("input",() => this.searchSettings());
      this.results = this.el("div",this.contentEl,"graphite-settings-results"); this.results.hidden = true;
      const body = this.el("div",this.contentEl,"graphite-settings-body");
      this.nav = this.el("nav",body,"graphite-settings-nav"); this.nav.setAttribute("aria-label","Категории настроек");
      this.navIndicator = this.el("div",this.nav,"graphite-settings-nav-indicator");this.navIndicator.setAttribute("aria-hidden","true");
      this.work = this.el("main",body,"graphite-settings-work");
      this.navButtons = CATEGORIES.map(item => {
        const button = this.button(this.nav,"",() => this.selectCategory(item.id));
        const icon=this.el("span",button,"graphite-settings-nav-icon");icon.setAttribute("aria-hidden","true");setIcon?.(icon,item.icon);
        this.el("span",button,"graphite-settings-nav-label",item.label);button.setAttribute("aria-label",item.label);
        button.dataset.category = item.id; return button;
      });
      this.navResize=()=>this.moveNavIndicator(true);
      this.navObserver=this.ownerWin.ResizeObserver?new this.ownerWin.ResizeObserver(this.navResize):null;
      this.navObserver?.observe(this.nav);for(const button of this.navButtons)this.navObserver?.observe(button);
      this.ownerWin.addEventListener("resize",this.navResize);
      this.motionChange=()=>{this.contentEl.classList.toggle("graphite-no-animations",this.motionQuery.matches);this.moveNavIndicator(true);};
      this.motionQuery.addEventListener("change",this.motionChange);this.motionChange();
      this.nav.addEventListener("keydown",event => {
        const index = this.navButtons.indexOf(this.ownerDoc.activeElement);
        let next = index;
        if (event.key === "ArrowDown") next = (index+1)%this.navButtons.length;
        else if (event.key === "ArrowUp") next = (index+this.navButtons.length-1)%this.navButtons.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = this.navButtons.length-1;
        else return;
        event.preventDefault(); this.navButtons[next].focus();
        this.selectCategory(this.navButtons[next].dataset.category);
      });
      const footer = this.el("footer",this.contentEl,"graphite-settings-footer");
      this.status = this.el("span",footer); this.status.setAttribute("role","status"); this.status.setAttribute("aria-live","polite");
      this.retry = this.button(footer,"Повторить",() => this.retryChanges()); this.retry.hidden = true;
      this.writeButton(footer,"Сбросить все настройки",() => this.confirmReset());
      this.overlayHost = this.el("div",this.containerEl,"graphite-settings-overlays");
      this.keyHandler = event => this.keyDown(event); this.ownerWin.addEventListener("keydown",this.keyHandler,true);
      this.blurHandler=()=>{for(const entry of this.controls.values())if(entry.pointer!=null)entry.cancel();for(const draft of this.drafts.values())draft.cancelDrag();};
      this.ownerWin.addEventListener("blur",this.blurHandler);
      this.unsubscribe = this.store.subscribe(() => this.refresh());
      this.selectCategory(this.category);
    }
    moveNavIndicator(immediate=false) {
      const button=this.navButtons?.find(button=>button.dataset.category===this.category);
      if(!button||!this.navIndicator||!this.nav.getBoundingClientRect)return;
      const box=button.getBoundingClientRect(),nav=this.nav.getBoundingClientRect();
      const next={transform:`translateY(${box.top-nav.top+this.nav.scrollTop}px)`,height:`${box.height}px`};
      const previous=this.navPosition;
      if(previous?.transform===next.transform&&previous?.height===next.height){if(this.motionQuery.matches){this.navAnimation?.cancel();this.navAnimation=null;}return;}
      const current=this.navAnimation&&this.ownerWin.getComputedStyle?.(this.navIndicator);
      const from=current?{transform:current.transform,height:current.height}:previous;this.navPosition=next;
      this.navAnimation?.cancel();this.navAnimation=null;
      Object.assign(this.navIndicator.style,next);
      if(!immediate&&previous&&!this.motionQuery.matches&&this.navIndicator.animate){
        const animation=this.navAnimation=this.navIndicator.animate([from,next],{duration:220,easing:"cubic-bezier(.2,.75,.25,1)"});
        animation.onfinish=()=>{if(this.navAnimation===animation){animation.cancel();this.navAnimation=null;}};
      }
    }
    selectCategory(id) {
      if (!this.work) { this.category = id; return; }
      if (!CATEGORIES.some(item => item.id === id)) id = "controls";
      if(this.category!==id){
        for(const entry of this.controls.values())if(entry.pointer!=null)entry.cancel();
        for(const draft of this.drafts.values())draft.cancelDrag();
        this.piePanel?.suspend?.();
      }
      const previous=this.panels.get(this.category);if(previous)previous.graphiteScrollTop=this.work.scrollTop;
      this.category = id;
      for (const [key,panel] of this.panels) panel.hidden = key !== id;
      let panel = this.panels.get(id);
      if (!panel) {
        panel = this.el("section",this.work,"graphite-settings-panel"); this.panels.set(id,panel);
        panel.setAttribute("aria-label",CATEGORIES.find(item => item.id === id).label);
        this.el("h3",panel,"",CATEGORIES.find(item => item.id === id).label);
        if (id === "controls") this.el("p",panel,"graphite-settings-help","Нижняя кнопка пера / Space: перемещение на холсте, альтернативные действия у фигуры; в открытом Pie — смена страницы.");
        if (id === "pie") {
          this.layoutEditor(panel,"pieLayout");
          const grid=this.el("div",panel,"graphite-settings-pie-grid"),controls=this.el("div",grid,"graphite-settings-pie-controls");
          for(const descriptor of SETTINGS.filter(item=>item.category===id))this.addControl(controls,descriptor);
          this.mountPie(grid);
        } else for (const descriptor of SETTINGS.filter(item => item.category === id)) this.addControl(panel,descriptor);
        if (id === "alternative") this.mountAlternative(panel);
        if (id === "calibration") this.mountCalibration(panel);
        if (id === "system") this.mountHardware(panel);
        if (id === "vdb") this.mountVdb(panel);
        if (id === "appearance") this.mountPaper(panel);
        this.writeButton(panel,"Сбросить категорию",() => this.resetCategory(id),"graphite-settings-reset");
      }
      panel.hidden = false;
      this.work.scrollTop=panel.graphiteScrollTop||0;
      for (const button of this.navButtons) {
        const selected = button.dataset.category === id;
        button.classList.toggle("is-active",selected); button.setAttribute("aria-current",selected ? "page" : "false");
      }
      this.moveNavIndicator();
      this.refresh();
    }
    addControl(panel,d) {
      const setting = new Setting(panel).setName(d.label).setDesc(`${d.description}${d.scope === "device" ? ` ${this.store.deviceStorage.label}.` : ""}`);
      const row = setting.settingEl;row.classList.add("graphite-settings-row");row.dataset.setting = d.id;
      row.classList.add(`graphite-settings-${d.type}-row`);
      const controls = setting.controlEl;
      let input,component,number,reset;
      if(d.type === "boolean")setting.addToggle(toggle=>{component=toggle;input=toggle.toggleEl;input.querySelector("input")?.setAttribute("aria-label",d.label);});
      else if(d.type === "select")setting.addDropdown(dropdown=>{component=dropdown;input=dropdown.selectEl;for(const [value,text] of Object.entries(d.options))dropdown.addOption(value,text);});
      else {
        setting.addSlider(slider=>{component=slider;input=slider.sliderEl;slider.setLimits(d.min,d.max,d.step);});
        const hitArea=this.el("div",controls,"graphite-settings-slider");
        // Newer Obsidian versions wrap the slider with an inline value. Keep
        // that native wrapper intact, while older versions expose just input.
        hitArea.appendChild(input.parentNode===controls?input:input.parentNode);
        // 1.15 adds a separate inline readout; our editable number replaces it.
        for(const readout of controls.querySelectorAll(".slider-value"))readout.hidden=true;
        setting.addText(text=>{number=text.inputEl;number.type="number";number.classList.add("graphite-settings-number");});
        number.setAttribute("aria-label",d.label);for(const key of ["min","max","step"])number[key]=d[key];
        if(d.unit&&d.unit!=="×")this.el("span",controls,"graphite-settings-unit",d.unit);
      }
      input.id = `graphite-setting-${d.id.replace(/\./g,"-")}`;input.setAttribute("aria-label",d.label);
      const entry = {input,number,row,component,descriptor:d,editing:false}; this.controls.set(d.id,entry);
      entry.focusEl=d.type==="boolean"&&input.tabIndex<0?input.querySelector("input")||input:input;
      const show = value => {
        // Some native components notify on setValue, including when rendering
        // confirmed/failed state. Rendering must never become another write.
        entry.rendering=true;
        try { component.setValue(value);if(number)number.value=String(value);
          const checkbox=d.type==="boolean"?input.querySelector("input"):null;if(checkbox)checkbox.checked=!!value;
        } finally { entry.rendering=false; }
      };
      entry.show = show; show(get(this.store.value,d.id));
      const cancel = () => {
        const pointer=entry.pointer;entry.editing=false;entry.pointer=null;
        if(pointer!=null && input.hasPointerCapture?.(pointer))input.releasePointerCapture(pointer);
        number?.removeAttribute("aria-invalid");this.failed.delete(d.id);show(get(this.store.confirmed,d.id));
      };
      entry.cancel = cancel;
      const save = value => { entry.editing = false; this.commit({[d.id]:value,...(d.id==="symbols.mode"?{"symbols.enabled":value!=="off"}:{})}); };
      if (d.type !== "number") component.onChange(value=>{if(!entry.rendering&&!this.closed&&!this.store.readOnly)save(value);});
      else {
        const valid = () => number.value.trim() !== "" && Number.isFinite(Number(number.value)) && Number(number.value) >= d.min && Number(number.value) <= d.max;
        input.addEventListener("pointerdown",event => { entry.editing = true; entry.pointer = event.pointerId; try { input.setPointerCapture(event.pointerId); } catch {} });
        input.addEventListener("input",() => { entry.editing = true; number.value = input.value; });
        input.addEventListener("pointerup",event => {
          if (entry.pointer !== event.pointerId) return;
          entry.pointer = null; save(Number(input.value));
          if (input.hasPointerCapture?.(event.pointerId)) input.releasePointerCapture(event.pointerId);
        });
        for (const type of ["pointercancel","lostpointercapture"]) input.addEventListener(type,() => { if (entry.pointer != null) cancel(); });
        input.addEventListener("change",() => { if (entry.pointer == null && entry.editing) save(Number(input.value)); });
        number.addEventListener("input",() => { entry.editing = true; number.setAttribute("aria-invalid",String(!valid())); });
        number.addEventListener("blur",() => { if (entry.editing && valid()) save(Number(number.value)); });
        number.addEventListener("keydown",event => { if (event.key === "Enter" && valid()) { event.preventDefault(); save(Number(number.value)); } });
      }
      const resetValue=()=>{if(!this.closed&&!this.store.readOnly){cancel();save(d.default);}};
      setting.addExtraButton(button=>{reset=button;button.setIcon("rotate-ccw").setTooltip(`Сбросить: ${d.label}`).onClick(resetValue);});
      reset.extraSettingsEl.classList.add("graphite-settings-reset-value");reset.extraSettingsEl.setAttribute("aria-label",`Сбросить: ${d.label}`);reset.extraSettingsEl.setAttribute("role","button");entry.reset=reset;
      // Older ExtraButtonComponent versions are click-only divs. Keep native
      // rendering and add keyboard activation only when the host lacks it.
      if(reset.extraSettingsEl.tabIndex<0){reset.extraSettingsEl.tabIndex=0;reset.extraSettingsEl.addEventListener("keydown",event=>{
        if(!event.defaultPrevented&&(event.key==="Enter"||event.key===" ")){event.preventDefault();resetValue();}
      });}
    }
    async commit(patch) {
      if(this.closed||this.store.readOnly)return false;
      this.commitSequence=(this.commitSequence||0)+1;const sequence=this.commitSequence;
      this.latestCommits ||= new Map();for(const path of Object.keys(patch))this.latestCommits.set(path,sequence);
      try { await this.plugin.updateSettings(patch); for (const path of Object.keys(patch)) if(this.latestCommits.get(path)===sequence)this.failed.delete(path);this.refresh();return true; }
      catch { for (const [path,value] of Object.entries(patch)) if(this.latestCommits.get(path)===sequence)this.failed.set(path,value);this.refresh();return false; }
    }
    retryChanges() { if (this.failed.size) return this.commit(Object.fromEntries(this.failed)); return this.commit({}); }
    refresh() {
      if (this.closed || !this.status) return;
      this.motionQuery.setEnabled(this.store.confirmed.animations!==false);
      this.status.textContent = this.operationError ? this.operationError : this.store.readOnly ? `Только чтение: ${this.store.error?.message}` : this.store.status === "error" || this.failed.size
        ? `Не удалось сохранить: ${this.store.error?.message || "ошибка записи"}` : this.store.status === "saving" ? "Сохранение…" : "Сохранено";
      this.retry.hidden = this.store.status !== "error" && !this.failed.size || !!this.store.readOnly;
      for(const element of this.contentEl.querySelectorAll("[data-settings-write]"))element.disabled=!!this.store.readOnly;
      for (const [path,entry] of this.controls) {
        if(this.store.readOnly&&entry.editing)entry.cancel();
        if (!entry.editing) entry.show(this.failed.has(path) ? this.failed.get(path) : get(this.store.value,path));
        entry.component.setDisabled(!!this.store.readOnly);entry.reset.setDisabled(!!this.store.readOnly);if(entry.number)entry.number.disabled=!!this.store.readOnly;
        const checkbox=entry.descriptor.type==="boolean"?entry.input.querySelector("input"):null;if(checkbox)checkbox.disabled=!!this.store.readOnly;
      }
      for (const [path,draft] of this.drafts) {
        if(this.store.readOnly)draft.cancelDrag();
        const current = get(this.store.confirmed,path);
        if (!equal(current,draft.base)) {
          if (draft.dirty) draft.conflict = true;
          else { draft.base = clone(current); draft.value = clone(current); draft.render(); }
        }
        if (draft.message) draft.message.textContent = draft.conflict ? "Значение изменилось извне. Повторное «Применить» подтвердит ваш черновик." : draft.dirty ? "Есть неприменённые изменения" : "Раскладка сохранена";
      }
      this.refreshCalibration?.();this.refreshPaper?.();
    }
    searchSettings() {
      const query = this.search.value.trim().toLocaleLowerCase(); this.results.replaceChildren(); this.results.hidden = !query;
      if (!query) return;
      const entries = SETTINGS.concat([
        {id:"pieLayout",category:"pie",label:"Раскладка Pie 6 / 8",description:"слоты страницы переставить"},
        ...Object.entries(SHAPE_LABELS).map(([primitive,label]) => ({id:`alternativeMenus.${primitive}`,category:"alternative",label,description:"альт. меню фигур раскладка слоты действия"}))
      ]).filter(item => `${item.label} ${item.description} ${item.id}`.toLocaleLowerCase().includes(query));
      for (const item of entries) this.button(this.results,`${CATEGORIES.find(c => c.id === item.category).label} → ${item.label}`,() => {
        this.selectCategory(item.category); this.results.hidden = true;
        if(item.id.startsWith("alternativeMenus."))this.selectAlternative(item.id.split(".")[1]);
        const entry = this.controls.get(item.id); const target = entry?.focusEl || this.drafts.get(item.id)?.host.querySelector("select,button");
        target?.scrollIntoView?.({block:"center"}); target?.focus();
      });
      if (!entries.length) this.el("p",this.results,"","Ничего не найдено");
    }
    mountAlternative(panel) {
      const editor=this.el("div",panel,"graphite-layout-editor graphite-alternative-editor");
      const heading=this.el("div",editor,"graphite-layout-heading");this.el("h4",heading,"","Раскладка меню");
      const toolbar=this.el("div",heading,"graphite-layout-toolbar");
      const setting=new Setting(toolbar).setName("Фигура");setting.settingEl.classList.add("graphite-layout-select","graphite-layout-shape-select");
      setting.addDropdown(dropdown=>{
        for(const [id,label]of Object.entries(SHAPE_LABELS))dropdown.addOption(id,label);
        this.shapeSelect=dropdown.selectEl;this.shapeSelect.setAttribute("aria-label","Фигура для настройки");
        dropdown.onChange(value=>this.selectAlternative(value));
      });
      const arrow=this.el("span",setting.controlEl,"graphite-layout-select-arrow");arrow.setAttribute("aria-hidden","true");setIcon?.(arrow,"chevron-down");
      this.alternativeContent=this.el("div",editor,"graphite-layout-shape-field");
      for(const primitive of Object.keys(SHAPE_LABELS))this.layoutEditor(this.alternativeContent,`alternativeMenus.${primitive}`,{embedded:true});
      this.selectAlternative("ellipse");
    }
    selectAlternative(primitive) {
      if(this.closed||!Object.hasOwn(SHAPE_LABELS,primitive)||!this.alternativeContent)return;
      const previous=this.drafts.get(`alternativeMenus.${this.alternativeShape}`);
      if(previous&&this.alternativeShape!==primitive){
        previous.cancelDrag();previous.preview?.destroy?.();previous.preview=null;
        previous.host.remove();previous.host.replaceChildren();previous.message=null;
      }
      this.alternativeShape=primitive;this.shapeSelect.value=primitive;
      const draft=this.drafts.get(`alternativeMenus.${primitive}`);
      if(draft.host.parentNode!==this.alternativeContent){this.alternativeContent.appendChild(draft.host);draft.render();}
      this.refresh();
    }
    layoutEditor(panel,path,{embedded=false}={}) {
      const host = this.el("div",embedded?null:panel,embedded?"graphite-layout-shape-content":"graphite-layout-editor");
      const draft = {host,base:clone(get(this.store.confirmed,path)),value:clone(get(this.store.confirmed,path)),dirty:false,page:"tools",slot:0};
      draft.cancelDrag=()=>{const drag=draft.drag;draft.drag=null;if(drag?.button.hasPointerCapture?.(drag.id))drag.button.releasePointerCapture(drag.id);};
      this.drafts.set(path,draft);
      const isPie = path === "pieLayout", primitive = path.split(".")[1];
      const change = () => { draft.dirty = !equal(draft.value,draft.base); draft.render(); this.refresh(); };
      draft.render = () => {
        if(this.closed||embedded&&this.alternativeShape!==primitive)return;
        const focus=host.contains(this.ownerDoc.activeElement)?this.ownerDoc.activeElement?.dataset.layoutFocus:null;
        draft.cancelDrag();
        draft.preview?.destroy?.();
        host.replaceChildren();
        const heading=embedded?null:this.el("div",host,"graphite-layout-heading");
        if(heading)this.el("h4",heading,"",isPie ? "Раскладка меню" : SHAPE_LABELS[primitive]);
        const toolbar=heading?this.el("div",heading,"graphite-layout-toolbar"):null;
        const dropdown=(parent,label,options,value,onChange,key)=>{
          const setting=new Setting(parent).setName(label);setting.settingEl.classList.add("graphite-layout-select");
          let input;setting.addDropdown(component=>{input=component.selectEl;for(const [id,text]of options)component.addOption(String(id),text);component.setValue(String(value));component.onChange(onChange);});
          input.setAttribute("aria-label",label);input.dataset.settingsWrite="true";input.disabled=!!this.store.readOnly;input.dataset.layoutFocus=key;
          const arrow=this.el("span",setting.controlEl,"graphite-layout-select-arrow");arrow.setAttribute("aria-hidden","true");setIcon?.(arrow,"chevron-down");
          return input;
        };
        if (isPie) {
          dropdown(toolbar,"Количество секторов",[6,8].map(count=>[count,`${count} секторов`]),draft.value.count,value=>{if(this.store.readOnly)return;draft.value.count=Number(value);draft.slot=0;change();},"count");
          const mode=new Setting(toolbar).setName("Альт. Режим");mode.settingEl.classList.add("graphite-layout-mode");
          mode.addToggle(toggle=>{toggle.setValue(draft.page==="settings");toggle.toggleEl.setAttribute("aria-label","Альт. Режим");const checkbox=toggle.toggleEl.querySelector("input");checkbox?.setAttribute("aria-label","Альт. Режим");
            (toggle.toggleEl.tabIndex<0?checkbox||toggle.toggleEl:toggle.toggleEl).dataset.layoutFocus="page";
            toggle.onChange(value=>{if(this.closed)return;draft.page=value?"settings":"tools";draft.slot=0;draft.render();});});
        } else {this.el("p",host,"graphite-settings-help",primitive === "rectangle"
          ? "Общие действия выбирают только целиком заключённые видимые штрихи; касания и пересечения границы исключаются. Рамка остаётся."
           : primitive === "wave" ? "Выбирается полоса над волной и связанные пересечениями штрихи. Служебная волна удаляется при подтверждении." : "Выбираются штрихи внутри эллипса по правилам выделения. Служебный эллипс удаляется при подтверждении.");}
        const ids = isPie ? draft.value.profiles[draft.value.count][draft.page] : draft.value;
        const body=this.el("div",host,`graphite-layout-body${isPie?" is-pie":""}`);
        const preview = this.el("div",body,"graphite-layout-preview");
        const actions = this.plugin.alternativeActions.tools;
        draft.preview=isPie?require("../pie-menu").createPieLayoutPreview(preview,{layout:draft.value,section:draft.page,setIcon,selected:draft.slot})
          :require("./layout-preview").createAlternativeLayoutPreview(preview,{primitive,ids,actions,setIcon,motionQuery:this.motionQuery,selected:draft.slot});
        const slots=draft.preview.slots;
        slots.forEach((button,index) => {
          button.dataset.layoutFocus=`slot-${index}`;
          button.addEventListener("click",() => {if(this.closed)return;draft.slot=index;draft.render();});
          button.addEventListener("keydown",event=>{
            if(event.key==="Enter"||event.key===" "){event.preventDefault();draft.slot=index;draft.render();}
            else if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(event.key)){
              event.preventDefault();const next=event.key==="Home"?0:event.key==="End"?ids.length-1:(index+ids.length+(["ArrowLeft","ArrowUp"].includes(event.key)?-1:1))%ids.length;
              draft.slot=next;draft.render();draft.preview.slots[next].focus();
            }
          });
          button.addEventListener("pointerdown",event=>{if(this.closed||this.store.readOnly||event.button!==0||event.isPrimary===false)return;draft.cancelDrag();draft.drag={button,id:event.pointerId,x:event.clientX,y:event.clientY};try{button.setPointerCapture(event.pointerId);}catch{}});
          button.addEventListener("pointerup",event=>{
            const start=draft.drag;if(!start||start.button!==button||start.id!==event.pointerId)return;
            draft.cancelDrag();
            if(this.closed||this.store.readOnly||Math.hypot(event.clientX-start.x,event.clientY-start.y)<6)return;
            const target=this.ownerDoc.elementFromPoint?.(event.clientX,event.clientY),other=slots.findIndex(slot=>slot.contains(target));
            if(other>=0&&other!==index){event.preventDefault();[ids[index],ids[other]]=[ids[other],ids[index]];draft.slot=other;change();}
          });
          for(const type of ["pointercancel","lostpointercapture"])button.addEventListener(type,event=>{if(draft.drag?.button===button&&draft.drag.id===event.pointerId)draft.cancelDrag();});
        });
        const edit=this.el("div",body,"graphite-layout-assignment");
        this.el("div",edit,"graphite-layout-slot-heading",`Слот ${draft.slot+1}${isPie?` из ${ids.length}`:""}`);
        const options=[["","Пусто"]];
        for (const [id,action] of isPie ? Object.entries(PIE_ACTIONS) : actions) {
          if (!(isPie ? allowedPieAction(id) : actionAllowed(id,primitive))) continue;
          options.push([id,action.label]);
        }
        const select=dropdown(edit,`${isPie?"Pie":SHAPE_LABELS[primitive]}: действие слота ${draft.slot+1}`,options,ids[draft.slot]||"",value=>{if(this.store.readOnly)return;ids[draft.slot]=value||null;change();},"action");
        for(const option of select.children)option.disabled=!!option.value&&ids.includes(option.value)&&ids[draft.slot]!==option.value;
        const editActions=this.el("div",edit,"graphite-layout-edit-actions");
        this.writeButton(editActions,"Очистить слот",() => { ids[draft.slot] = null; change(); }).dataset.layoutFocus="clear";
        const swaps=this.el("div",editActions,"graphite-layout-swaps");
        for (const [offset,label] of [[-1,"← Обменять"],[1,"Обменять →"]]) this.writeButton(swaps,label,() => {
          const other = (draft.slot+ids.length+offset)%ids.length; [ids[draft.slot],ids[other]] = [ids[other],ids[draft.slot]]; draft.slot = other; change();
        }).dataset.layoutFocus=`swap-${offset}`;
        this.el("p",edit,"graphite-settings-help","Выберите слот в меню. Перетащите его на другой или обменяйте соседние действия.");
        const footer=this.el("div",host,"graphite-layout-footer");
        this.writeButton(footer,"Заводская раскладка",() => {
          if (isPie) draft.value.profiles[draft.value.count] = clone(DEFAULT_LAYOUT.profiles[draft.value.count]);
           else draft.value = clone(DEFAULT_ALTERNATIVE_MENUS[primitive]); change();
        }).dataset.layoutFocus="reset";
        const buttons=this.el("div",footer,"graphite-layout-commit");
        this.button(buttons,"Отменить",() => { draft.base = clone(get(this.store.confirmed,path)); draft.value = clone(draft.base); draft.dirty = draft.conflict = false; draft.render(); this.refresh(); }).dataset.layoutFocus="cancel";
        this.writeButton(buttons,"Применить",() => this.applyDraft(path),"mod-cta").dataset.layoutFocus="apply";
        draft.message = this.el("p",host,"graphite-settings-help"); draft.message.setAttribute("role","status");
        if(focus)[...host.querySelectorAll("[data-layout-focus]")].find(element=>element.dataset.layoutFocus===focus)?.focus();
      };
      draft.render(); this.refresh();
    }
    async applyDraft(path) {
      const draft = this.drafts.get(path); if (!draft?.dirty) return true;if(this.closed||this.store.readOnly||draft.saving)return false;
      const submitted=clone(draft.value);
      try {
        draft.saving=true;
         await this.store.reload();
        if(this.closed||this.store.readOnly)return false;
        const current = get(this.store.confirmed,path);
        if (!equal(current,draft.base)) {
          draft.base = clone(current); draft.conflict = true; this.refresh(); return false;
        }
        const value = path === "pieLayout" ? normalizePieLayout(submitted) : normalizeAlternativeMenus({[path.split(".")[1]]:submitted})[path.split(".")[1]];
        await this.plugin.updateSettings({[path]:value},{expected:{[path]:clone(current)}});
        draft.base = clone(get(this.store.confirmed,path));
        if(equal(draft.value,submitted))draft.value=clone(draft.base);
        draft.dirty=!equal(draft.value,draft.base);draft.conflict=false;
        if(!this.closed){draft.render();this.refresh();}return !draft.dirty;
      } catch(error) {if(error.code==="SETTINGS_CONFLICT"){draft.base=clone(get(this.store.confirmed,path));draft.conflict=true;}this.refresh();return false;}
      finally{draft.saving=false;}
    }
    mountPie(panel) {
      this.piePanel = require("../pie-settings").mountPiePanel(this.el("div",panel,"graphite-settings-sandbox"),this.plugin,{Setting,setIcon,overlayHost:this.overlayHost,isActive:()=>this.category==="pie"&&!this.closed});
    }
    mountCalibration(panel) {
      const { MIN_EXAMPLES, sampleCounts, missingCalibration } = require("../../engine/symbol-templates");
      const summary=this.el("p",panel,"graphite-settings-help");summary.setAttribute("role","status");
      const { CATALOG } = require("../../engine/symbol-catalog");
      const packs=[];
      for (const pack of [...new Set([...CATALOG.values()].map(item => item.pack))].filter(pack => pack && pack !== "core")) {
        new Setting(panel).setName(`Набор: ${pack}`).addToggle(toggle=>{
          const entry={pack,toggle,rendering:false};packs.push(entry);
          toggle.toggleEl.setAttribute("aria-label",`Набор: ${pack}`);toggle.toggleEl.querySelector("input")?.setAttribute("aria-label",`Набор: ${pack}`);
          toggle.onChange(value=>{if(!entry.rendering&&!this.closed&&!this.store.readOnly)return this.commit({"symbols.packs":[...new Set(this.store.value.symbols.packs.filter(id => id !== pack).concat(value ? [pack] : []))]});});
        });
      }
      this.recorder = require("../symbol-recorder").mountSymbolRecorder(this.el("div",panel),this.plugin,{...this.options,onClose:()=>this.close()});
      this.refreshCalibration=()=>{
        const symbols=this.store.value.symbols,counts=sampleCounts(symbols.samples),missing=missingCalibration(symbols);
        summary.textContent=missing.length ? `Символы временно неактивны: не хватает ${missing.reduce((sum,id)=>sum+Math.max(0,MIN_EXAMPLES-(counts.get(id)||0)),0)} образцов для ${missing.length} знаков. Письмо и геометрия доступны.` : "Калибровка готова. Распознавание символов доступно.";
        for(const entry of packs){const {pack,toggle}=entry,value=symbols.packs.includes(pack);entry.rendering=true;
          try{toggle.setValue(value);const checkbox=toggle.toggleEl.querySelector("input");if(checkbox){checkbox.checked=value;checkbox.disabled=!!this.store.readOnly;}toggle.setDisabled(!!this.store.readOnly);}
          finally{entry.rendering=false;}
        }
        this.recorder.setReadOnly(!!this.store.readOnly);
      };
      this.refreshCalibration();
    }
    mountHardware(panel) {
      this.el("p",panel,"graphite-settings-help",this.store.deviceStorage.label);
      this.hardwareStatus = this.el("pre",panel,"graphite-settings-diagnostics");
      const source = this.plugin.getPenPressureSource();
      const display = value => {
        const view=this.targetView,actual=view?.inkPressure?.history?.at(-1)?.source || view?.pieMenu?.lastPressureSource || "pointer";
        this.hardwareStatus.textContent=`Выбрано: ${this.store.confirmed.pressureSource}\nФактический источник последнего контакта: ${actual === "native" ? "Windows native" : "Pointer Events"}${view?.pendingHardware ? "\nИзменение ожидает завершения контакта." : ""}\n`+(value ? `Windows helper: ${value.status}\nУстройств: ${value.devices ?? "—"}\nДавление: ${value.receivedPressure ? "получено" : "ожидание"}${value.error ? `\n${value.error}` : ""}` : "Windows native недоступен. Используются Pointer Events.");
      };
      this.updateHardwareStatus=()=>display(source?.getDiagnostics?.());
      this.unsubscribeHardware = source?.subscribeStatus(display); if (!source) display(null);
      const reconnect=this.button(panel,"Переподключить helper",() => {
        const retry=()=>{
          if(this.closed)return;
          if(this.piePanel?.testPointerId!=null||this.piePanel?.testPie?.isActive||this.app.workspace.getLeavesOfType("graphite-canvas").some(leaf=>leaf.view?.settingsContactBusy?.())){this.reconnectTimer=this.ownerWin.setTimeout(retry,80);return;}
          source?.stop();source?.queueStart();this.updateHardwareStatus();
        };
        this.ownerWin.clearTimeout(this.reconnectTimer);retry();
      });
      reconnect.disabled=!source;
      this.button(panel,"Диагностика ввода (15 секунд)",() => {
        const command = this.plugin.inputDiagnosticCommand;this.afterClose=command;this.close();
      });
    }
    mountPaper(panel) {
      const description=this.el("p",panel,"graphite-settings-help"),buttons=[];
      if (this.targetView) for (const mode of ["a4-grid","free-dots"]) buttons.push(this.button(panel,mode === "a4-grid" ? "Текущий: сетка" : "Текущий: свободное полотно",async () => {
        if (this.targetView.engine.document !== this.targetDocument || this.targetView.engine.hasContent()) return;
        try{
          this.operationError=null;
          if (this.targetView.engine.setCanvas({mode})) { this.targetView.applyLoadedDocument(); this.targetView.markDirty(); await this.targetView.saveNow();if(this.targetView.dirty)this.operationError="Бумага изменена, но рисунок ещё не сохранён. Повторите сохранение рисунка."; }
        }catch(error){this.operationError=`Не удалось сохранить бумагу: ${error.message}`;}
        finally{if(!this.closed){this.refreshPaper();this.refresh();}}
      }));
      this.refreshPaper=()=>{
        const current=!!this.targetView&&this.targetView.engine.document===this.targetDocument,empty=current&&!this.targetView.engine.hasContent();
        description.textContent=`Бумага текущего рисунка: ${current ? this.targetDocument.canvas.mode : "рисунок не выбран или изменился"}. Сохраняется в документе.${current&&!empty ? " Смена режима доступна только для пустого рисунка." : ""}`;
        for(const button of buttons)button.disabled=!empty;
      };this.refreshPaper();
    }
    mountVdb(panel) {
      this.el("p",panel,"graphite-settings-help","Операция изменяет размер клетки, занятость и барьеры, допускает объединение полей. Сохраняются ручные разделения и связи. Уменьшение радиусов не разделяет ранее скомпилированное поле. Чернила не масштабируются, примитивы и символы не распознаются повторно.");
      const apply = this.button(panel,"Применить профиль и перестроить поля текущего рисунка",async () => {
        const view = this.targetView;
        if (!view?.ready || view.engine.document !== this.targetDocument || view.settingsContactBusy?.()) {this.operationError="Целевой рисунок изменился или занят. Откройте настройки после завершения контакта.";this.refresh();return;}
        apply.disabled=true;this.operationError=null;
        try{
          view.cancelPreviewWork(); view.alternativeMenu?.close(); view.colorPicker?.close(false);
          const values = Object.fromEntries(Object.keys(FIELD_DEFAULTS).map(key => [key,this.store.confirmed[key]]));
          if (view.engine.rebuildFields(values)) { view.applyLoadedDocument(); view.markDirty(); await view.saveNow();if(view.dirty)this.operationError="Поля перестроены, но рисунок ещё не сохранён. Повторите сохранение рисунка."; }
        }catch(error){this.operationError=`Не удалось перестроить/сохранить поля: ${error.message}`;}
        finally{if(!this.closed){apply.disabled=false;this.refresh();}}
      });
      apply.disabled = !this.targetView;
      this.el("pre",panel,"graphite-settings-diagnostics",JSON.stringify({schema:this.store.confirmed.settingsVersion,document:6,fieldProfile:1,legacyFieldDefaults:this.store.confirmed.legacyFieldDefaults},null,2));
    }
    resetCategory(category) {
      const patch = Object.fromEntries(SETTINGS.filter(item => item.category === category).map(item => [item.id,item.default]));
      if (category === "calibration") { patch["symbols.mode"] = "auto"; patch["symbols.enabled"] = true; patch["symbols.sensitivity"] = .75; patch["symbols.packs"] = []; }
      const paths=category==="pie"?["pieLayout"]:category==="alternative"?Object.keys(SHAPE_LABELS).map(primitive=>`alternativeMenus.${primitive}`):[];
      for(const path of paths){const draft=this.drafts.get(path);draft.value=clone(path==="pieLayout"?DEFAULT_LAYOUT:DEFAULT_ALTERNATIVE_MENUS[path.split(".")[1]]);draft.dirty=!equal(draft.value,draft.base);draft.render();}
      return this.commit(patch);
    }
    confirmReset() {
      this.showPrompt("Сбросить пользовательские настройки? Личные образцы и legacy-профиль сохраняются.",[
        ["Сбросить",async () => {
          const defaults = normalizeSettings({});
          const patch = Object.fromEntries(SETTINGS.map(item => [item.id,get(defaults,item.id)]));
          Object.assign(patch,{penSettings:defaults.penSettings,pieLayout:defaults.pieLayout,alternativeMenus:defaults.alternativeMenus});
          for (const key of ["mode","enabled","sensitivity","packs","greek","gestureMode","standaloneBullets"]) patch[`symbols.${key}`] = defaults.symbols[key];
          if(await this.commit(patch)&&!this.closed){for(const [path,draft] of this.drafts){draft.base=clone(get(this.store.confirmed,path));draft.value=clone(draft.base);draft.dirty=draft.conflict=false;draft.render();}this.dismissPrompt();this.refresh();}
        }],["Отменить",() => this.dismissPrompt()]
      ]);
    }
    showPrompt(message,actions) {
      if(!this.prompt)this.promptFocus=this.ownerDoc.activeElement;
      this.prompt?.remove();this.piePanel?.suspend?.();const prompt = this.prompt = this.el("div",this.contentEl,"graphite-settings-prompt");
      for(const child of this.contentEl.children)if(child!==prompt)child.inert=true;
      if(this.overlayHost)this.overlayHost.inert=true;
      prompt.setAttribute("role","alertdialog");prompt.setAttribute("aria-modal","true"); prompt.setAttribute("aria-label",message);
      this.el("p",prompt,"",message); for (const [text,action] of actions) this.button(prompt,text,action);
      prompt.querySelector("button").focus();
    }
    dismissPrompt(){this.prompt?.remove();this.prompt=null;for(const child of this.contentEl.children)child.inert=false;if(this.overlayHost)this.overlayHost.inert=false;this.afterClose=null;this.promptFocus?.focus?.();}
    keyDown(event) {
      if(event.defaultPrevented)return;
      if(event.key==="Tab"){
        const root=this.prompt||this.containerEl;
        const items=[...root.querySelectorAll("button,input,select,textarea,[tabindex]")].filter(el=>!el.disabled&&el.tabIndex!==-1&&!el.closest("[hidden]")&&el.getClientRects().length);
        const index=items.indexOf(this.ownerDoc.activeElement);
        if(items.length&&(index<0||event.shiftKey&&index===0||!event.shiftKey&&index===items.length-1)){event.preventDefault();event.stopImmediatePropagation();items[event.shiftKey?items.length-1:0].focus();}
        return;
      }
      if (event.key !== "Escape" || this.closed) return;
      const dragging=[...this.drafts.values()].find(draft=>draft.drag);
      const editing = [...this.controls.values()].find(entry => entry.editing && (entry.input === event.target || entry.number === event.target || entry.pointer != null));
      if(dragging)dragging.cancelDrag();
      else if (editing) editing.cancel();
      else if(this.piePanel?.smoothingPanel?.keyDown(event))return;
      else if (this.piePanel?.testPie?.isActive || this.piePanel?.testPointerId!=null) this.piePanel.suspend();
      else if(this.recorder?.recorder?.active)this.recorder.recorder.cancel({pointerId:this.recorder.recorder.pointer});
      else if (this.prompt) this.dismissPrompt();
      else this.close();
      event.preventDefault(); event.stopImmediatePropagation();
    }
    close() {
      if (this.closed) return;
      const dirty = [...this.drafts].filter(([,draft]) => draft.dirty);
      if (!dirty.length) return this.forceClose();
      this.showPrompt("Раскладка изменена. Применить изменения перед закрытием?",[
        ["Применить",async () => { for (const [path] of dirty) if (!await this.applyDraft(path)) return; this.forceClose(); }],
        ["Отбросить",() => this.forceClose()], ["Вернуться",() => this.dismissPrompt()]
      ]);
    }
    forceClose() { if (this.closed) return; this.closed = true; super.close(); }
    refreshRuntime() {
      if (this.piePanel) { this.piePanel.settings = this.plugin.settings.pieMenu; this.piePanel.testPie?.setSettings(this.piePanel.settings); this.piePanel.testPie?.setLayout(this.plugin.settings.pieLayout);this.piePanel.syncPressureSource?.(); }
      this.updateHardwareStatus?.();
      this.piePanel?.motionQuery?.setEnabled(this.plugin.settings.animations!==false);
    }
    refreshPenSettings() { /* Sandbox pen preferences deliberately remain local. */ }
    onClose() {
      this.closed=true;
      this.unsubscribe?.(); this.unsubscribeHardware?.();
      this.navObserver?.disconnect();this.navAnimation?.cancel();this.navAnimation=null;this.motionQuery?.destroy();
      this.ownerWin?.removeEventListener("resize",this.navResize);
      this.ownerWin?.removeEventListener("keydown",this.keyHandler,true);
      this.ownerWin?.removeEventListener("blur",this.blurHandler);this.ownerWin?.clearTimeout(this.reconnectTimer);
      this.piePanel?.onClose(); this.recorder?.onClose(); this.overlayHost?.remove();
      for(const draft of this.drafts.values()){draft.cancelDrag();draft.preview?.destroy?.();}
      for (const entry of this.controls.values()) if (entry.pointer != null && entry.input.hasPointerCapture?.(entry.pointer)) entry.input.releasePointerCapture(entry.pointer);
      this.plugin.settingsInputGates.delete(this.ownerDoc);
      if (this.plugin.settingsModal === this) this.plugin.settingsModal = null;
      this.contentEl.empty();
      const after=this.afterClose;this.afterClose=null;after?.();
    }
  };
}
module.exports = { createSettingsModal };
