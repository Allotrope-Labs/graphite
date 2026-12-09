const { CATEGORIES, SETTINGS } = require("./schema");
const { clone, get, normalizeSettings } = require("./normalize");
const { normalizePieLayout, DEFAULT_LAYOUT } = require("../pie-layout");
const { normalizeAlternativeMenus, DEFAULT_ALTERNATIVE_MENUS } = require("../alternative-layout");
const { FIELD_DEFAULTS } = require("../../engine/field-profile");
const { MotionPreference } = require("../motion-preference");
const { GROUPS, presentation } = require("./presentation");
const { SettingsOverlays } = require("./overlays");
const { SettingsScrollRegion } = require("./scroll-region");
const { OptionPicker, segmented } = require("./option-picker");
const { LayoutEditor, SHAPE_LABELS } = require("./layout-editor");
const { HudButtonInput } = require("../hud-button-input");
const { SettingsCollapse, animateDetails } = require("./disclosure");
const { playMenuEntrance, playMenuExit, finishMenuExits, finishMenuMotion, cloneMenuSurface, playMenuPageTransition, finishMenuPageTransition } = require("../menu-motion");
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);

function createSettingsModal(Modal,Setting,setIcon,Scope) {
  return class GraphiteSettingsModal extends Modal {
    constructor(app,plugin,category,options) {
      super(app); this.plugin = plugin; this.store = plugin.settingsStore;
      this.category = category; this.options = options || {}; this.panels = new Map();
      this.controls = new Map(); this.drafts = new Map(); this.failed = new Map();
      this.disposables=[];this.setIcon=setIcon;this.Setting=Setting;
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
    button(parent,text,action,cls,bindings=this.disposables) {
      const button = this.el("button",parent,cls,text); button.type = "button";
      bindings.push(new HudButtonInput(button,{enabled:()=>!this.closed,activate:action}));return button;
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
      this.overlayHost = this.el("div",this.containerEl,"graphite-settings-overlays");
      this.overlays=new SettingsOverlays(this.overlayHost);
      for (const leaf of this.app.workspace.getLeavesOfType("graphite-canvas")) {
        const view = leaf.view;
        if (view?.svg?.ownerDocument === this.ownerDoc) { view.onWindowBlur?.();view.filePicker?.close(false);view.spaceHeld=false; }
      }
      this.plugin.settingsInputGates.add(this.ownerDoc);
      const head = this.el("header",this.contentEl,"graphite-settings-header");
      const brand=this.el("div",head,"graphite-settings-brand");this.el("h2",brand,"","Graphite");this.el("span",brand,"graphite-settings-version",this.plugin.manifest?.version || "0.18.5");
      this.search = this.el("input",head,"graphite-settings-search");
      this.search.type = "search"; this.search.placeholder = "Поиск настроек…";
      this.search.setAttribute("aria-label","Поиск настроек Graphite");
      this.search.addEventListener("input",() => this.searchSettings());
      this.results = this.el("div",this.contentEl,"graphite-settings-results"); this.results.hidden = true;
      const body = this.el("div",this.contentEl,"graphite-settings-body");
      this.nav = this.el("nav",body,"graphite-settings-nav"); this.nav.setAttribute("aria-label","Категории настроек");
      this.navIndicator = this.el("div",this.nav,"graphite-settings-nav-indicator");this.navIndicator.setAttribute("aria-hidden","true");
      this.work = this.el("main",body,"graphite-settings-work");
      this.panelViewport=this.el("div",this.work,"graphite-settings-panel-viewport");
      this.collapses=[];
      this.disposables.push(new SettingsScrollRegion(this.work,{label:"Содержимое настроек"}),new SettingsScrollRegion(this.nav,{label:"Категории настроек"}));
      this.navButtons = CATEGORIES.map(item => {
        const button = this.button(this.nav,"",() => this.selectCategory(item.id));
        const icon=this.el("span",button,"graphite-settings-nav-icon");icon.setAttribute("aria-hidden","true");setIcon?.(icon,item.icon);
        this.el("span",button,"graphite-settings-nav-label",item.label);button.setAttribute("aria-label",item.label);
        button.dataset.category = item.id; return button;
      });
      this.navResize=()=>{finishMenuPageTransition(this.panelViewport);this.finishCalibrationTransition();for(const draft of this.drafts.values()){draft.cancelDrag();draft.finishMotion();}this.moveNavIndicator(true);};
      this.navObserver=this.ownerWin.ResizeObserver?new this.ownerWin.ResizeObserver(this.navResize):null;
      this.navObserver?.observe(this.nav);for(const button of this.navButtons)this.navObserver?.observe(button);
      this.ownerWin.addEventListener("resize",this.navResize);
      this.motionChange=()=>{for(const el of [this.contentEl,this.overlayHost])el.classList.toggle("graphite-no-animations",this.motionQuery.matches);if(this.motionQuery.matches){this.panelAnimation?.cancel();this.searchAnimation?.cancel();finishMenuPageTransition(this.panelViewport);this.finishCalibrationTransition();for(const disposable of this.disposables)disposable.finish?.();for(const draft of this.drafts.values())draft.finishMotion?.();}this.moveNavIndicator(true);};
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
      this.writeButton(footer,"Сбросить все настройки",() => this.confirmReset(),"is-destructive");
      this.live=this.el("span",footer,"graphite-settings-live");this.live.setAttribute("role","status");this.live.setAttribute("aria-live","polite");
      this.keyHandler = event => this.keyDown(event); this.ownerWin.addEventListener("keydown",this.keyHandler,true);
      this.blurHandler=()=>{for(const entry of this.controls.values())if(entry.pointer!=null)entry.cancel();for(const draft of this.drafts.values())draft.cancelDrag();this.recorder?.suspend?.();};
      this.ownerWin.addEventListener("blur",this.blurHandler);
      this.unsubscribe = this.store.subscribe(() => this.refresh());
      this.selectCategory(this.category);
    }
    announce(text) { if(this.live)this.live.textContent=text; }
    groupControls(panel,category) {
      for(const [id,label]of GROUPS[category]||[]){
        const dependent=category==="ergonomics"&&id!=="automatic",whole=dependent&&id!=="gestures";
        const wrapper=whole?this.el("div",panel,"graphite-settings-dependent-group"):null;
        const group=this.el("section",wrapper||panel,"graphite-settings-group");group.dataset.group=id;
        this.el("h4",group,"graphite-settings-group-title",label);
        const dependentRows=dependent&&!whole?this.el("div",group,"graphite-settings-dependent-group"):null;
        for(const d of SETTINGS.filter(item=>item.category===category&&presentation(item).group===id))this.addControl(d.id==="scratchErase"?group:dependentRows||group,d);
        if(dependent){const collapse=new SettingsCollapse(this,wrapper||dependentRows);this.collapses.push(collapse);this.disposables.push(collapse);collapse.setExpanded(this.store.value.automaticFormatting!==false,{animate:false});}
      }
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
      if(this.category===id&&this.panels.has(id))return;
      const previous=this.panels.get(this.category);
      if(this.categoryTransitionDepth>=2)finishMenuPageTransition(this.panelViewport);
      const before=previous&&!this.motionQuery.matches?{...cloneMenuSurface(this.panelViewport),rect:this.panelViewport.getBoundingClientRect?.(),scroll:this.work.scrollTop}:null;
      const depth=(this.categoryTransitionDepth||0)+1;
      finishMenuPageTransition(this.panelViewport);
      if(this.category!==id){
        this.finishCalibrationTransition();
        finishMenuExits(this);
        this.overlays.close(false);this.recorder?.suspend?.();
        for(const entry of this.controls.values())if(entry.pointer!=null)entry.cancel();
        for(const draft of this.drafts.values()){draft.cancelDrag();draft.finishMotion();}
        this.piePanel?.suspend?.();
      }
      if(previous)previous.graphiteScrollTop=this.work.scrollTop;
      this.category = id;
      for (const [key,panel] of this.panels) panel.hidden = key !== id;
      let panel = this.panels.get(id);
      if (!panel) {
        panel = this.el("section",this.panelViewport,"graphite-settings-panel"); this.panels.set(id,panel);
        panel.setAttribute("aria-label",CATEGORIES.find(item => item.id === id).label);
        this.el("h3",panel,"",CATEGORIES.find(item => item.id === id).label);
        if (id === "controls") this.el("p",panel,"graphite-settings-help","Нижняя кнопка пера / Space: перемещение на холсте, альтернативные действия у фигуры; в открытом Pie — смена страницы.");
        if (id === "pie") {
          this.layoutEditor(panel,"pieLayout");
          const grid=this.el("div",panel,"graphite-settings-pie-grid"),controls=this.el("div",grid,"graphite-settings-pie-controls");
          this.groupControls(controls,id);
          this.mountPie(grid);
        } else if(id!=="calibration")this.groupControls(panel,id);
        if (id === "alternative") this.mountAlternative(panel);
        if (id === "calibration") this.mountCalibration(panel);
        if (id === "system") this.mountHardware(panel);
        if (id === "vdb") this.mountVdb(panel);
        if (id === "appearance") this.mountPaper(panel);
        if(id!=="alternative")this.writeButton(panel,"Сбросить параметры раздела",() => this.resetCategory(id),"graphite-settings-reset is-quiet");
        animateDetails(this,panel);
      }
      panel.hidden = false;
      this.work.scrollTop=panel.graphiteScrollTop||0;
      for (const button of this.navButtons) {
        const selected = button.dataset.category === id;
        button.classList.toggle("is-active",selected); button.setAttribute("aria-current",selected ? "page" : "false");
      }
      this.moveNavIndicator();
      this.refresh();
      if(before&&panel.animate&&!this.motionQuery.matches){
        const old=before.element;old.classList.add("graphite-settings-category-snapshot");
        const height=Math.max(before.rect?.height||0,panel.getBoundingClientRect?.().height||0),after=panel.getBoundingClientRect?.().height||0;
        Object.assign(old.style,{position:"absolute",left:"0",top:`${this.work.scrollTop-before.scroll}px`,width:"100%",height:`${height}px`,margin:"0",pointerEvents:"none",zIndex:"2"});
        this.panelViewport.prepend(old);before.restoreScroll();
        this.categoryTransitionDepth=depth;
        this.panelViewport.style.overflow="clip";
        playMenuPageTransition(this,this.panelViewport,[
          {element:old,keyframes:[{opacity:1},{opacity:0}]},
          {element:this.panelViewport,keyframes:[{height:`${before.rect?.height||after}px`},{height:`${after}px`}]}
        ],()=>{old.remove();this.panelViewport.style.overflow="";this.categoryTransitionDepth=0;});
      }
    }
    addControl(panel,d) {
      return require("./controls").addControl(this,panel,d,Setting);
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
      for(const collapse of this.collapses)collapse.setExpanded(this.store.value.automaticFormatting!==false,{animate:this.category==="ergonomics"});
      for (const [path,entry] of this.controls) {
        if(this.store.readOnly&&entry.editing)entry.cancel();
        if (!entry.editing) entry.show(this.failed.has(path) ? this.failed.get(path) : get(this.store.value,path));
        entry.component.setDisabled(!!this.store.readOnly);entry.reset.setDisabled(!!this.store.readOnly);if(entry.number)entry.number.disabled=!!this.store.readOnly;
        const checkbox=entry.descriptor.type==="boolean"?entry.input.querySelector("input"):null;if(checkbox)checkbox.disabled=!!this.store.readOnly;
        entry.refresh();
      }
      for (const [path,draft] of this.drafts) {
        if(this.store.readOnly)draft.cancelDrag();
        const current = get(this.store.confirmed,path);
        if (!equal(current,draft.base)) {
          if (draft.dirty) draft.conflict = true;
          else { draft.base = clone(current); draft.value = clone(current); draft.render(); }
        }
        if (draft.message) draft.message.textContent = draft.conflict ? "Значение изменилось извне. Повторное «Применить» подтвердит ваш черновик." : draft.dirty ? "Есть неприменённые изменения" : "Раскладка сохранена";
        draft.editor?.refreshAvailability();
      }
      this.refreshCalibration?.();this.refreshPaper?.();this.syncPieSandbox();
    }
    searchSettings() {
      for(const binding of this.searchBindings||[])binding.destroy();this.searchBindings=[];
      const query = this.search.value.trim().toLocaleLowerCase(); this.results.replaceChildren(); this.results.hidden = !query;
      if (!query) return;
      const aliases={alternative:"Альт. меню фигур альтернативные",ergonomics:"Эргономика рисования Эргономика и форматирование",system:"Система и совместимость Система и оборудование",vdb:"VDB и дополнительно"};
      const entries = SETTINGS.map(presentation).concat([
        {id:"pieLayout",category:"pie",label:"Раскладка Pie 6 / 8",description:"слоты страницы переставить"},
        {id:"recording",category:"calibration",label:"Запись символов",description:"образцы импорт экспорт JSON следующий недостающий пример"},
        {id:"packs",category:"calibration",label:"Наборы символов",description:"стрелки математика логика дополнительные пакеты"},
        ...Object.entries(SHAPE_LABELS).map(([primitive,label]) => ({id:`alternativeMenus.${primitive}`,category:"alternative",label,description:"альт. меню фигур раскладка слоты действия"}))
      ]).filter(item => `${item.label} ${item.description} ${item.keywords||""} ${item.unit||""} ${item.id} ${aliases[item.category]||""}`.toLocaleLowerCase().includes(query));
      for (const item of entries) this.button(this.results,`${CATEGORIES.find(c => c.id === item.category).label} → ${item.label}`,() => {
        this.selectCategory(item.category); this.results.hidden = true;
        if(item.id.startsWith("alternativeMenus."))this.selectAlternative(item.id.split(".")[1]);
        if(item.category==="calibration")this.selectCalibration(item.id==="recording"?"recording":"parameters");
        const entry = this.controls.get(item.id),collapsed=entry?.row.closest(".graphite-settings-dependent-group")?.hidden;
        const target = (collapsed?this.controls.get("automaticFormatting")?.focusEl:entry?.focusEl) || this.drafts.get(item.id)?.host.querySelector("button,[role=button]") || (item.id==="recording"?this.recorder?.symbolPicker?.button:this.packHost?.querySelector("input,[role=switch],button"));
        if(collapsed)this.announce("Включите автоформатирование, чтобы открыть найденную настройку.");
        target?.scrollIntoView?.({block:"center"}); target?.focus();
        const row=entry?.row||this.drafts.get(item.id)?.host;if(row?.animate&&!this.motionQuery.matches){this.searchAnimation?.cancel();this.searchAnimation=row.animate([{backgroundColor:"var(--background-modifier-hover)"},{backgroundColor:"transparent"}],{duration:600});}
      },undefined,this.searchBindings);
      if (!entries.length) this.el("p",this.results,"","Ничего не найдено");
    }
    mountAlternative(panel) {
      const editor=this.el("div",panel,"graphite-layout-editor graphite-alternative-editor");
      const heading=this.el("div",editor,"graphite-layout-heading");this.el("h4",heading,"","Раскладка меню");
      const toolbar=this.el("div",heading,"graphite-layout-toolbar");
      this.shapePicker=new OptionPicker(toolbar,{label:"Фигура для настройки",options:Object.entries(SHAPE_LABELS).map(([value,label])=>({value,label})),value:"ellipse",onChange:value=>this.selectAlternative(value),overlays:this.overlays,motionQuery:this.motionQuery,setIcon});this.disposables.push(this.shapePicker);
      this.alternativeContent=this.el("div",editor,"graphite-layout-shape-field");
      for(const primitive of Object.keys(SHAPE_LABELS))this.layoutEditor(this.alternativeContent,`alternativeMenus.${primitive}`,{embedded:true});
      this.selectAlternative("ellipse");
    }
    selectAlternative(primitive) {
      if(this.closed||!Object.hasOwn(SHAPE_LABELS,primitive)||!this.alternativeContent)return;
      const previous=this.drafts.get(`alternativeMenus.${this.alternativeShape}`);
      if(previous&&this.alternativeShape!==primitive){
        previous.cancelDrag();previous.finishMotion();previous.editor.picker.close(false);previous.host.remove();
      }
      this.alternativeShape=primitive;this.shapePicker.setValue(primitive);
      const draft=this.drafts.get(`alternativeMenus.${primitive}`);
      if(draft.host.parentNode!==this.alternativeContent){this.alternativeContent.appendChild(draft.host);draft.render();}
      this.refresh();
    }
    layoutEditor(panel,path,{embedded=false}={}) {
      return new LayoutEditor(this,panel,path,{embedded});
    }
    async applyDraft(path) {
      const draft = this.drafts.get(path); if (!draft?.dirty) return true;if(this.closed||this.store.readOnly||draft.saving)return false;
      const submitted=clone(draft.value);
      try {
        draft.saving=true;draft.editor?.refreshAvailability();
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
      finally{draft.saving=false;if(!this.closed)this.refresh();}
    }
    mountPie(panel) {
      this.piePanel = require("../pie-settings").mountPiePanel(this.el("div",panel,"graphite-settings-sandbox"),this.plugin,{Setting,setIcon,overlayHost:this.overlayHost,isActive:()=>this.category==="pie"&&!this.closed});
      this.disposables.push(new SettingsScrollRegion(this.piePanel.contentEl,{label:"Тестовое поле Pie и параметры проверки"}));this.syncPieSandbox();
    }
    syncPieSandbox() { const draft=this.drafts.get("pieLayout");this.piePanel?.setLayout?.(draft?.value||this.store.confirmed.pieLayout,{draft:!!draft?.dirty}); }
    mountCalibration(panel) {
      const { MIN_EXAMPLES, sampleCounts, missingCalibration } = require("../../engine/symbol-templates");
      const summary=this.el("p",panel,"graphite-settings-help");summary.setAttribute("role","status");
      this.calibrationTabs=segmented(panel,{label:"Калибровка",options:[{value:"parameters",label:"Параметры"},{value:"recording",label:"Запись"}],value:"parameters",onChange:value=>this.selectCalibration(value)});
      this.disposables.push(this.calibrationTabs);
      this.calibrationViewport=this.el("div",panel,"graphite-calibration-viewport");
      const parameters=this.el("div",this.calibrationViewport,"graphite-calibration-parameters"),recording=this.el("div",this.calibrationViewport,"graphite-calibration-recording");this.calibrationPanels={parameters,recording};
      this.groupControls(parameters,"calibration");this.packHost=this.el("section",parameters,"graphite-settings-group");this.el("h4",this.packHost,"graphite-settings-group-title","Дополнительные наборы");
      this.el("p",this.packHost,"graphite-settings-help","Основной набор: 13 знаков, минимум 5 образцов каждого. Дополнительные наборы не увеличивают обязательный минимум; выключение сохраняет личные образцы.");
      const { PACKS } = require("../../engine/symbol-catalog");
      const packs=[];
      for (const {id:pack,title,symbols} of PACKS) {
        new Setting(this.packHost).setName(`${title} · ${symbols.length}`).setDesc(symbols.join("  ")).addToggle(toggle=>{
          const entry={pack,toggle,rendering:false};packs.push(entry);
          toggle.toggleEl.setAttribute("aria-label",`Набор: ${title}`);toggle.toggleEl.querySelector("input")?.setAttribute("aria-label",`Набор: ${title}`);
          toggle.onChange(value=>{if(!entry.rendering&&!this.closed&&!this.store.readOnly)return this.commit({"symbols.packs":[...new Set(this.store.value.symbols.packs.filter(id => id !== pack).concat(value ? [pack] : []))]});});
        });
      }
      this.recorder = require("../symbol-recorder").mountSymbolRecorder(recording,this.plugin,{...this.options,overlays:this.overlays,motionQuery:this.motionQuery,setIcon,onClose:()=>this.close()});
      this.refreshCalibration=()=>{
        const symbols=this.store.value.symbols,counts=sampleCounts(symbols.samples),missing=missingCalibration(symbols);
        summary.textContent=missing.length ? `Символы временно неактивны: не хватает ${missing.reduce((sum,id)=>sum+Math.max(0,MIN_EXAMPLES-(counts.get(id)||0)),0)} образцов для ${missing.length} знаков. Письмо и геометрия доступны.` : `Калибровка готова. ${this.store.value.automaticFormatting===false?"Символы выключены вместе с автоформатированием.":symbols.enabled===false||symbols.mode==="off"?"Распознавание символов выключено в параметрах.":"Распознавание символов доступно."}`;
        for(const entry of packs){const {pack,toggle}=entry,value=symbols.packs.includes(pack);entry.rendering=true;
          try{toggle.setValue(value);const checkbox=toggle.toggleEl.querySelector("input");if(checkbox){checkbox.checked=value;checkbox.disabled=!!this.store.readOnly;}toggle.setDisabled(!!this.store.readOnly);}
          finally{entry.rendering=false;}
        }
        this.recorder.setReadOnly(!!this.store.readOnly);
        this.recorder.refreshSymbols();
      };
      this.refreshCalibration();
      this.selectCalibration("parameters");
    }
    selectCalibration(id) {
      if(this.closed||!this.calibrationPanels?.[id]||id===this.calibrationPage)return;
      this.recorder?.suspend();this.overlays.close(false);
      const viewport=this.calibrationViewport,previous=this.calibrationPanels[this.calibrationPage];
      // Freeze the painted page, including an interrupted slide, before retiring
      // its effects. Bound nested snapshots when navigation reverses repeatedly.
      if(this.calibrationTransitionDepth>=2)this.finishCalibrationTransition();
      const depth=(this.calibrationTransitionDepth||0)+1;
      const before=previous&&this.category==="calibration"&&!this.motionQuery.matches&&viewport.animate
        ? {rect:viewport.getBoundingClientRect(),snapshot:cloneMenuSurface(viewport)} : null;
      this.finishCalibrationTransition();
      const moveFocus=previous?.contains(this.ownerDoc.activeElement);
      for(const [key,host]of Object.entries(this.calibrationPanels))host.hidden=key!==id;
      this.calibrationTabs.setValue(id);this.calibrationPage=id;
      if(moveFocus)this.calibrationTabs.buttons[id==="parameters"?0:1].focus({preventScroll:true});
      if(!before)return;
      const rect=viewport.getBoundingClientRect(),old=before.snapshot.element,next=this.calibrationPanels[id];
      if(!(before.rect.height>0&&rect.height>0))return;
      Object.assign(old.style,{position:"absolute",left:"0",top:"0",width:`${before.rect.width}px`,height:`${before.rect.height}px`,margin:"0",transform:"none",translate:"0 0",opacity:"1",zIndex:"0",pointerEvents:"none"});
      viewport.insertBefore(old,viewport.firstChild);before.snapshot.restoreScroll();
      const direction=id==="recording"?1:-1,maxHeight=`${Math.max(before.rect.height,rect.height)}px`;
      this.calibrationTransitionDepth=depth;
      this.calibrationTransition=playMenuPageTransition(this,viewport,[
        {element:viewport,keyframes:[{height:`${before.rect.height}px`,maxHeight},{height:`${rect.height}px`,maxHeight}]},
        {element:next,keyframes:[{translate:`${direction*100}% 0`,opacity:1,minHeight:maxHeight},{translate:"0% 0",opacity:1,minHeight:maxHeight}]},
        {element:old,keyframes:[{translate:"0% 0",opacity:1},{translate:`${-direction*24}% 0`,opacity:1}]}
      ],()=>{old.remove();this.calibrationTransition=null;this.calibrationTransitionDepth=0;});
    }
    finishCalibrationTransition() { if(this.calibrationViewport)finishMenuPageTransition(this.calibrationViewport); }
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
      finishMenuExits(this);finishMenuMotion(this.prompt);finishMenuPageTransition(this.panelViewport);this.finishCalibrationTransition();
      for(const binding of this.promptBindings||[])binding.destroy();this.promptBindings=[];
      this.overlays.close(false);this.prompt?.remove();this.piePanel?.suspend?.();this.recorder?.suspend?.();for(const draft of this.drafts.values())draft.cancelDrag();const prompt = this.prompt = this.el("div",this.contentEl,"graphite-settings-prompt");
      for(const child of this.contentEl.children)if(child!==prompt)child.inert=true;
      if(this.overlayHost)this.overlayHost.inert=true;
      prompt.setAttribute("role","alertdialog");prompt.setAttribute("aria-modal","true"); prompt.setAttribute("aria-label",message);
      this.el("p",prompt,"",message); for (const [text,action] of actions) this.button(prompt,text,action,undefined,this.promptBindings);
      prompt.querySelector("button").focus();
      playMenuEntrance(this,prompt);
    }
    dismissPrompt(){const shell=playMenuExit(this,this.prompt,{owner:this.contentEl,zIndex:"1004"});shell?.classList.add("graphite-settings");finishMenuMotion(this.prompt);for(const binding of this.promptBindings||[])binding.destroy();this.promptBindings=[];this.prompt?.remove();this.prompt=null;for(const child of this.contentEl.children)child.inert=false;if(this.overlayHost)this.overlayHost.inert=false;this.afterClose=null;this.promptFocus?.focus?.();}
    keyDown(event) {
      if(event.defaultPrevented)return;
      if(event.key==="Tab"){
        if(this.overlays.active)return;
        const root=this.prompt||this.containerEl;
        const items=[...root.querySelectorAll("button,input,select,textarea,summary,a[href],[contenteditable=true],[tabindex]")].filter(el=>!el.disabled&&el.tabIndex!==-1&&!el.closest("[hidden]")&&el.getClientRects().length);
        const index=items.indexOf(this.ownerDoc.activeElement);
        if(items.length&&(index<0||event.shiftKey&&index===0||!event.shiftKey&&index===items.length-1)){event.preventDefault();event.stopImmediatePropagation();items[event.shiftKey?items.length-1:0].focus();}
        return;
      }
      if (event.key !== "Escape" || this.closed) return;
      const dragging=[...this.drafts.values()].find(draft=>draft.drag);
      const editing = [...this.controls.values()].find(entry => entry.editing && (entry.input === event.target || entry.number === event.target || entry.pointer != null));
      if(this.overlays.active)this.overlays.close();
      else if(dragging)dragging.cancelDrag();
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
      if (this.piePanel) { this.piePanel.settings = this.plugin.settings.pieMenu; this.piePanel.testPie?.setSettings(this.piePanel.settings);this.syncPieSandbox();this.piePanel.syncPressureSource?.(); }
      this.updateHardwareStatus?.();
      this.piePanel?.motionQuery?.setEnabled(this.plugin.settings.animations!==false);
    }
    refreshPenSettings() { /* Sandbox pen preferences deliberately remain local. */ }
    onClose() {
      this.closed=true;
      this.unsubscribe?.(); this.unsubscribeHardware?.();
      finishMenuExits(this);finishMenuMotion(this.prompt);finishMenuPageTransition(this.panelViewport);this.finishCalibrationTransition();
      this.navObserver?.disconnect();this.navAnimation?.cancel();this.panelAnimation?.cancel();this.searchAnimation?.cancel();this.navAnimation=null;this.motionQuery?.destroy();
      this.ownerWin?.removeEventListener("resize",this.navResize);
      this.ownerWin?.removeEventListener("keydown",this.keyHandler,true);
      this.ownerWin?.removeEventListener("blur",this.blurHandler);this.ownerWin?.clearTimeout(this.reconnectTimer);
      this.overlays?.destroy();this.piePanel?.onClose(); this.recorder?.onClose();
      for(const binding of this.searchBindings||[])binding.destroy();
      for(const binding of this.promptBindings||[])binding.destroy();
      for(const draft of this.drafts.values())draft.destroy();
      for(const disposable of this.disposables)disposable.destroy();this.disposables=[];this.overlayHost?.remove();
      for (const entry of this.controls.values()) if (entry.pointer != null && entry.input.hasPointerCapture?.(entry.pointer)) entry.input.releasePointerCapture(entry.pointer);
      this.plugin.settingsInputGates.delete(this.ownerDoc);
      if (this.plugin.settingsModal === this) this.plugin.settingsModal = null;
      this.contentEl.empty();
      const after=this.afterClose;this.afterClose=null;after?.();
    }
  };
}
module.exports = { createSettingsModal };
