const { tr } = require("../../engine/i18n");
const schema = require("./schema");
const { supportsIntentHold } = require('../pie-menu');
const { clone, get, put, normalizeSettings } = require("./normalize");
const { applyAppearanceCSS, applyUIAccent, retainDocumentAppearance, releaseDocumentAppearance } = require("../appearance");
const { normalizePieLayout } = require("../pie-layout");
const { normalizeAlternativeMenus } = require("../alternative-layout");
const { FIELD_DEFAULTS } = require("../../engine/field-profile");
const { MotionPreference } = require("../motion-preference");
const { presentation, bindingSearch } = require("./presentation");
const { decorateLabel } = require("./beta-icon");
const { SettingsOverlays } = require("./overlays");
const { SettingsScrollRegion } = require("./scroll-region");
const { mountInputCheck } = require('./input-check');
const { BindingControl } = require('./binding-control');
const { OptionPicker, segmented } = require("./option-picker");
const { LayoutEditor, SHAPE_LABELS } = require("./layout-editor");
const { HudButtonInput } = require("../hud-button-input");
const { SettingsCollapse, animateDetails } = require("./disclosure");
const { playMenuEntrance, playMenuExit, finishMenuExits, finishMenuMotion, cloneMenuSurface, playMenuPageTransition, finishMenuPageTransition } = require("../menu-motion");
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const intentSettings = new Set(['pieMenu.intentMinPressure','pieMenu.intentPacketLimit']);

function createSettingsModal(Modal,Setting,setIcon,Scope) {
  return class GraphiteSettingsModal extends Modal {
    constructor(app,plugin,category,options) {
      super(app); this.plugin = plugin; this.store = plugin.settingsStore;
      this.category = category; this.options = options || {}; this.panels = new Map();
      this.controls = new Map(); this.drafts = new Map(); this.failed = new Map();
      this.preferencePreviews=new Map();this.continuousPreferencePreviews=new Set();this.inkPreviews=[];
      this.disposables=[];this.setIcon=setIcon;this.Setting=Setting;
      this.targetView = Object.hasOwn(this.options,"targetView") ? this.options.targetView : plugin.getActiveGraphiteView();
      this.targetDocument = this.targetView?.engine.document;
      // Obsidian's keymap runs before window capture listeners. Own Escape in
      // the public modal scope so native root-close cannot skip local cancel.
      if(Scope){this.scope=new Scope();this.scope.register(null,"Escape",event=>{
        if(!this.ownsKey(event))return;
        this.keyDown(event);return false;
      });}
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
      this.plugin.settingsInputGates.add(this.ownerDoc);
      for (const leaf of this.app.workspace.getLeavesOfType("graphite-canvas")) {
        const view = leaf.view;
        if (view?.svg?.ownerDocument === this.ownerDoc) { view.syncQuickSetup?.();view.onWindowBlur?.();view.filePicker?.close(false);view.lowerKeyHeld=false; }
      }
      this.mountContents();
      this.unsubscribe = this.store.subscribe((store,paths) => {
        if (this.language !== store.confirmed.language) this.refreshLanguage();
        else this.refresh(paths && require('./pen-file').penOnly(paths));
      });
      if(this.options.storageAction)this.storagePanel?.show(this.options.storageAction);
    }
    mountContents() {
      this.language = this.store.confirmed.language;
      this.motionQuery = new MotionPreference(this.ownerWin,this.store.confirmed.animations !== false);
      this.modalEl.classList.add("graphite-settings-modal");
      this.contentEl.classList.add("graphite-settings"); this.contentEl.empty();
      this.overlayHost = this.el("div",this.containerEl,"graphite-settings-overlays");
      this.overlays=new SettingsOverlays(this.overlayHost);
      for (const el of [this.contentEl,this.overlayHost]) el.lang = this.language;
      const head = this.el("header",this.contentEl,"graphite-settings-header");
      const brand=this.el("div",head,"graphite-settings-brand");this.el("h2",brand,"","Graphite");this.el("span",brand,"graphite-settings-version",this.plugin.manifest?.version || "");
      this.search = this.el("input",head,"graphite-settings-search");
      this.search.type = "search"; this.search.placeholder = tr("Поиск настроек…", "Search settings…");
      this.search.setAttribute("aria-label",tr("Поиск настроек Graphite", "Search Graphite settings"));
      this.search.addEventListener("input",() => this.searchSettings());
      this.results = this.el("div",this.contentEl,"graphite-settings-results"); this.results.hidden = true;
      const body = this.el("div",this.contentEl,"graphite-settings-body");
      this.nav = this.el("nav",body,"graphite-settings-nav"); this.nav.setAttribute("aria-label",tr("Категории настроек", "Settings categories"));
      this.navIndicator = this.el("div",this.nav,"graphite-settings-nav-indicator");this.navIndicator.setAttribute("aria-hidden","true");
      this.work = this.el("main",body,"graphite-settings-work");
      this.panelViewport=this.el("div",this.work,"graphite-settings-panel-viewport");
      this.collapses=[];
      this.disposables.push(new SettingsScrollRegion(this.work,{label:tr("Содержимое настроек", "Settings panel")}),new SettingsScrollRegion(this.nav,{label:tr("Категории настроек", "Settings categories")}));
      this.navButtons = schema.CATEGORIES.map(item => {
        const button = this.button(this.nav,"",() => this.selectCategory(item.id));
        const icon=this.el("span",button,"graphite-settings-nav-icon");icon.setAttribute("aria-hidden","true");setIcon?.(icon,item.icon);
        const label=this.el("span",button,"graphite-settings-nav-label",item.label);
        button.setAttribute("aria-label",decorateLabel(label,item));
        button.dataset.category = item.id; return button;
      });
      this.calibrationButton=this.navButtons.find(button=>button.dataset.category==="calibration");
      this.navResize=()=>{finishMenuPageTransition(this.panelViewport);this.finishCalibrationTransition();for(const draft of this.drafts.values()){draft.cancelDrag();draft.finishMotion();}this.moveNavIndicator(true);};
      this.navObserver=this.ownerWin.ResizeObserver?new this.ownerWin.ResizeObserver(this.navResize):null;
      this.navObserver?.observe(this.nav);for(const button of this.navButtons)this.navObserver?.observe(button);
      this.ownerWin.addEventListener("resize",this.navResize);
      this.motionChange=()=>{for(const el of [this.contentEl,this.overlayHost])el.classList.toggle("graphite-no-animations",this.motionQuery.matches);if(this.motionQuery.matches){this.panelAnimation?.cancel();this.searchAnimation?.cancel();finishMenuPageTransition(this.panelViewport);this.finishCalibrationTransition();for(const disposable of this.disposables)disposable.finish?.();for(const draft of this.drafts.values())draft.finishMotion?.();}this.moveNavIndicator(true);};
      this.motionQuery.addEventListener("change",this.motionChange);this.motionChange();
      this.nav.addEventListener("keydown",event => {
        const buttons = this.navButtons.filter(button=>!button.hidden);
        const index = buttons.indexOf(this.ownerDoc.activeElement);
        let next = index;
        if (event.key === "ArrowDown") next = (index+1)%buttons.length;
        else if (event.key === "ArrowUp") next = (index+buttons.length-1)%buttons.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = buttons.length-1;
        else return;
        event.preventDefault(); buttons[next].focus();
        this.selectCategory(buttons[next].dataset.category);
      });
      const footer = this.el("footer",this.contentEl,"graphite-settings-footer");
      this.status = this.el("span",footer); this.status.setAttribute("role","status"); this.status.setAttribute("aria-live","polite");
      this.retry = this.button(footer,tr("Повторить", "Try again"),() => this.retryChanges()); this.retry.hidden = true;
      this.writeButton(footer,tr("Сбросить все настройки", "Reset all settings"),() => this.confirmReset(),"is-destructive");
      this.live=this.el("span",footer,"graphite-settings-live");this.live.setAttribute("role","status");this.live.setAttribute("aria-live","polite");
      this.keyHandler = event => this.keyDown(event); this.ownerWin.addEventListener("keydown",this.keyHandler,true);
      this.blurHandler=()=>{for(const entry of this.controls.values())if(entry.pointer!=null)entry.cancel();for(const draft of this.drafts.values())draft.cancelDrag();this.recorder?.suspend?.();this.inputCheck?.suspend();};
      this.ownerWin.addEventListener("blur",this.blurHandler);
      this.refresh();
      this.selectCategory(this.category);
    }
    refreshLanguage() {
      // Keep the native modal, its input gate and the user's unsaved work.
      const { category, alternativeShape, calibrationPage, appearancePage, recorder } = this;
      const scroll = this.work.scrollTop, search = this.search.value, searching = !this.results.hidden;
      const atBottom = scroll > 0 && this.work.scrollHeight - this.work.clientHeight - scroll <= 1;
      recorder?.stash();
      const drafts = new Map();
      for (const [path,{base,value,page,slot,dirty,conflict}] of this.drafts)
        drafts.set(path,{base,value,page,slot,dirty,conflict});
      this.unmountContents();
      this.panels.clear();this.controls.clear();this.drafts.clear();this.inkPreviews=[];
      for (const key of ['navPosition','touchGroup','inputCheck','bindingControl','searchInput','searchBindings','prompt','promptBindings',
        'refreshGuides','startSetup','installTutorial','tutorialUpdates','storagePanel','piePanel','recorder','calibrationPanels','calibrationPage','calibrationRefreshKey',
        'symbolCategories','refreshCalibration','refreshPaper','appearancePreview','appearancePages','appearanceLayout','appearancePage',
        'shapePicker','alternativeContent','alternativeShape','updateHardwareStatus','unsubscribeHardware','operationError']) this[key]=null;
      this.mountContents();
      // Rebuild draft editors in place. Navigating through their panels would
      // animate the viewport from a shorter height and clamp the restored scroll.
      if (drafts.has('pieLayout')) this.ensurePanel('pie');
      if (alternativeShape) { this.ensurePanel('alternative'); this.selectAlternative(alternativeShape); }
      for (const [path,state] of drafts) {
        const draft=this.drafts.get(path);
        Object.assign(draft,state);draft.render();
      }
      if (recorder && !this.calibrationButton.hidden) {
        this.ensurePanel('calibration');
        // draw() stashes the current pad first. Don't let the newly mounted,
        // empty pad overwrite the first sample from the old panel.
        this.recorder.recordingSymbol=null;
        this.recorder.buffers=recorder.buffers;
        this.recorder.index=Math.max(0,this.recorder.symbols.indexOf(recorder.symbols[recorder.index]));
        this.recorder.draw();
        this.selectCalibration(calibrationPage);
      }
      if (appearancePage) this.selectPieColors(appearancePage);
      this.refresh();
      // Translated descriptions can wrap to a different number of lines.
      this.work.scrollTop = atBottom ? this.work.scrollHeight - this.work.clientHeight : scroll;
      if (searching) {this.search.value=search;this.searchSettings();this.search.focus();}
      else if (category==='appearance') this.controls.get('language')?.focusEl.focus({preventScroll:true});
    }
    announce(text) { if(this.live)this.live.textContent=text; }
    groupControls(panel,category) {
      for(const [id,label]of require('./presentation').GROUPS[category]||[]){
        if((category==='advanced'||category==='system')&&!schema.SETTINGS.some(item=>item.category===category&&presentation(item).group===id))continue;
        if(category==="appearance"&&id==="pie-alternative")continue;
        const dependent=category==="ergonomics"&&!["automatic","gestures"].includes(id);
        const wrapper=dependent?this.el("div",panel,"graphite-settings-dependent-group"):null;
        const group=this.el("section",wrapper||panel,"graphite-settings-group");group.dataset.group=id;
        const appearanceCard=category==="appearance"&&["pie-main","base-ink","quick-highlight","accent-ink"].includes(id);
        const card=appearanceCard||(category==='storage'&&id==='document'&&this.targetView?.file);
        if(card)group.classList.add('graphite-settings-card');
        const heading=card?this.el("div",group,"graphite-settings-card-heading"):group;
        this.el("h4",heading,"graphite-settings-group-title",label);
        if(appearanceCard)group.classList.add("graphite-settings-appearance-card");
        if(category==="appearance"&&id==="pie-main")this.mountPieColors(group,heading);
        else {
          let fields=group;
          if(category==='guides')this.refreshGuides=require('./guides').mountGuides(this,group);
          if(category==="appearance"&&["base-ink","quick-highlight","accent-ink"].includes(id)){
            const body=this.el("div",group,"graphite-settings-appearance-body"),art=this.el("div",body,"graphite-settings-appearance-art");
            const preview=new (require("./appearance-preview").AppearanceInkPreview)(this,art,id);this.inkPreviews.push(preview);this.disposables.push(preview);
            fields=this.el("div",body,"graphite-settings-appearance-fields");
          }
          for(const d of schema.SETTINGS.filter(item=>item.category===category&&presentation(item).group===id)) {
            if(d.id==='input.lower') {
              this.bindingControl=new BindingControl(this,fields);
              this.disposables.push(this.bindingControl);
            } else if(d.id!=='input.upper')this.addControl(fields,d);
          }
          if(category==='network'&&require('../features').interactiveTutorial)this.tutorialUpdates=require('./network').mountTutorialUpdates(this,fields);
        }
        if(category==='appearance'&&id==='paper')this.mountPaper(group);
        if(category==='controls' && id==='touch') this.touchGroup=group;
        if(category==='controls' && id==='diagnostics') {
          this.inputCheck=mountInputCheck(this,group);
          this.disposables.push(this.inputCheck);
        }
        if(dependent){const collapse=new SettingsCollapse(this,wrapper);this.collapses.push(collapse);this.disposables.push(collapse);collapse.setExpanded(this.store.value.automaticFormatting!==false,{animate:false});}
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
      if (id === "calibration" && this.calibrationButton.hidden) id = "ergonomics";
      if (!schema.CATEGORIES.some(item => item.id === id)) id = "controls";
      if(this.category===id&&this.panels.has(id))return;
      const previous=this.panels.get(this.category);
      if(this.categoryTransitionDepth>=2)finishMenuPageTransition(this.panelViewport);
      const before=previous&&!this.motionQuery.matches?{...cloneMenuSurface(this.panelViewport),rect:this.panelViewport.getBoundingClientRect?.(),scroll:this.work.scrollTop}:null;
      const depth=(this.categoryTransitionDepth||0)+1;
      finishMenuPageTransition(this.panelViewport);
      if(this.category!==id){
        this.symbolCategories?.scroller.cancel();
        this.finishCalibrationTransition();
        finishMenuExits(this);
        this.overlays.close(false);this.recorder?.suspend?.();
        for(const entry of this.controls.values())if(entry.pointer!=null)entry.cancel();
        for(const draft of this.drafts.values()){draft.cancelDrag();draft.finishMotion();}
        this.piePanel?.suspend?.();
        this.inputCheck?.suspend();
      }
      if(previous)previous.graphiteScrollTop=this.work.scrollTop;
      this.category = id;
      for (const [key,panel] of this.panels) panel.hidden = key !== id;
      const panel = this.ensurePanel(id);
      if(id==='storage')this.storagePanel?.describe();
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
        Object.assign(old.style,{top:`${this.work.scrollTop-before.scroll}px`,height:`${height}px`});
        this.panelViewport.prepend(old);before.restoreScroll();
        this.categoryTransitionDepth=depth;
        this.panelViewport.classList.add("graphite-height-transition");
        playMenuPageTransition(this,this.panelViewport,[
          {element:old,keyframes:[{opacity:1},{opacity:0}]},
          {element:this.panelViewport,keyframes:[{height:`${before.rect?.height||after}px`},{height:`${after}px`}]}
        ],()=>{old.remove();this.panelViewport.classList.remove("graphite-height-transition");this.categoryTransitionDepth=0;});
      }
    }
    ensurePanel(id) {
      if (this.panels.has(id)) return this.panels.get(id);
      const panel = this.el("section",this.panelViewport,"graphite-settings-panel");
      panel.hidden = id !== this.category;
      this.panels.set(id,panel);
      const category=schema.CATEGORIES.find(item => item.id === id);
      if (id === 'about') {
        panel.setAttribute('aria-label',category.label);
        require('./about').mountAbout(this,panel);
        animateDetails(this,panel);
        return panel;
      }
      const heading=this.el("h3",panel,"",category.label);
      panel.setAttribute("aria-label",decorateLabel(heading,category));
      if (id === "pie") {
        this.layoutEditor(panel,"pieLayout");
        const grid=this.el("div",panel,"graphite-settings-pie-grid"),controls=this.el("div",grid,"graphite-settings-pie-controls");
        this.groupControls(controls,id);
        this.mountPie(grid);
      } else if(id!=="calibration")this.groupControls(panel,id);
      if (id === "alternative") this.mountAlternative(panel);
      if (id === "calibration") this.mountCalibration(panel);
      if (id === "system" && require('../features').nativePenPressure) this.mountHardware(panel);
      if (id === 'storage') this.storagePanel=require('../storage/panel').mountStorage(this,panel);
      if (id === "vdb") this.mountVdb(panel);
      if(id!=="alternative"&&id!=='guides')this.writeButton(panel,tr("Сбросить параметры раздела", "Reset this section"),() => this.resetCategory(id),"graphite-settings-reset is-quiet");
      animateDetails(this,panel);
      return panel;
    }
    addControl(panel,d) {
      return require("./controls").addControl(this,panel,d,Setting);
    }
    async commit(patch) {
      if(this.closed||this.store.readOnly)return false;
      if (('input.lower' in patch || 'input.upper' in patch) &&
          (patch['input.lower'] ?? this.store.value.input.lower) === (patch['input.upper'] ?? this.store.value.input.upper)) {
        this.status.textContent=tr("Выберите разные клавиши для нижней и верхней кнопок пера.", "Choose different keys for the lower and upper pen buttons.");
        return false;
      }
      this.commitSequence=(this.commitSequence||0)+1;const sequence=this.commitSequence;
      this.latestCommits ||= new Map();for(const path of Object.keys(patch))this.latestCommits.set(path,sequence);
      try { await this.plugin.updateSettings(patch); for (const path of Object.keys(patch)) if(this.latestCommits.get(path)===sequence)this.failed.delete(path);this.refresh();return true; }
      catch { for (const [path,value] of Object.entries(patch)) if(this.latestCommits.get(path)===sequence)this.failed.set(path,value);this.refresh();return false; }
    }
    retryChanges() { if (this.failed.size) return this.commit(Object.fromEntries(this.failed)); return this.commit({}); }
    previewPreference(path,value,{immediate=false,continuous=true}={}) {
      if(this.closed||!(path.startsWith("appearance.")||path.startsWith("penDefaults.")))return;
      if(value===undefined){
        if(!this.preferencePreviews.delete(path))return;
        this.continuousPreferencePreviews.delete(path);
        if(this.previewFrame!=null)this.ownerWin.cancelAnimationFrame(this.previewFrame);this.previewFrame=null;
        // Cancellation restores immediately. A following committed color gets
        // its own outward reveal, including the final choice of a wheel drag.
        this.restoringPreferencePreview=true;try{this.refreshAppearance();}finally{this.restoringPreferencePreview=false;}return;
      }
      this.preferencePreviews.set(path,value);
      if(continuous)this.continuousPreferencePreviews.add(path);else this.continuousPreferencePreviews.delete(path);
      // ColorPicker already batches pointer samples into an owner-window frame.
      // Paint in that frame rather than queueing a second frame behind it.
      if(immediate){if(this.previewFrame!=null)this.ownerWin.cancelAnimationFrame(this.previewFrame);this.previewFrame=null;this.refreshAppearance();return;}
      if(this.previewFrame!=null)return;
      if(!this.ownerWin.requestAnimationFrame){this.refreshAppearance();return;}
      this.previewFrame=this.ownerWin.requestAnimationFrame(()=>{this.previewFrame=null;if(!this.closed)this.refreshAppearance();});
    }
    appearanceValues() {
      let value=this.store.value;
      if(this.preferencePreviews.size){value={...value};for(const [path,draft]of this.preferencePreviews)put(value,path,draft);}
      return value;
    }
    refreshAppearance() {
      const settings=this.appearanceValues(),appearance=settings.appearance;
      // Pie/ink drafts belong to their small preview surfaces. Invalidating the
      // whole modal's inherited variables on every pointer sample repaints all
      // its SVG menus and inactive settings pages as well.
      const uiAppearance=this.store.value.appearance;
      for(const host of [this.modalEl,this.overlayHost]){applyAppearanceCSS(host,uiAppearance);applyUIAccent(host,uiAppearance);host.classList.toggle("graphite-settings-live-preview",this.continuousPreferencePreviews.size>0);}
      retainDocumentAppearance(this.ownerDoc,this,this.store.confirmed.appearance);
      if(this.appearancePreview&&(this.appearanceLayout!==settings.pieLayout||this.previewPage!==this.appearancePage)){
        this.appearanceLayout=settings.pieLayout;this.previewPage=this.appearancePage;
        const section=this.appearancePage==="alternative"?"settings":"tools",previous=this.appearancePreview;
        if(previous.renderer.layout.count!==settings.pieLayout.count){
          const preview=this.appearancePreview=this.createAppearancePreview(settings.pieLayout,section);
          this.disposables.splice(this.disposables.indexOf(previous),1,preview);
          preview.setAppearance(appearance,{immediate:true});preview.transitionCount(previous);previous.destroy();
        }else previous.update(settings.pieLayout,1,section);
      }
      this.appearancePreview?.setAppearance(appearance,{immediate:this.continuousPreferencePreviews.size>0||this.restoringPreferencePreview});
      for(const preview of this.inkPreviews)preview.update(settings);
    }
    refresh(statusOnly = false) {
      if (this.closed || !this.status) return;
      this.motionQuery.setEnabled(this.store.confirmed.animations!==false);
      this.status.textContent = this.operationError ? this.operationError : this.store.readOnly ? tr("Только чтение: {0}", "Read-only: {0}", this.store.error?.message) : this.store.status === "error" || this.failed.size
        ? tr("Не удалось сохранить: {0}", "Couldn’t save: {0}", this.store.error?.message || tr("ошибка записи", "write error")) : this.store.status === "saving" ? tr("Сохранение…", "Saving…") : tr("Сохранено", "Saved");
      this.retry.hidden = this.store.status !== "error" && !this.failed.size || !!this.store.readOnly;
      if (statusOnly === true && !this.store.readOnly) return;
      this.bindingControl?.refresh();
      this.refreshGuides?.();
      this.inputCheck?.syncInput(this.store.confirmed.input);
      const input=this.store.value.input,showTouch=input.profile==='surface';
      if (this.touchGroup) this.touchGroup.hidden = !showTouch;
      const showIntent = supportsIntentHold(this.store.value.pressureSource);
      if (this.showTouchSettings !== showTouch || this.searchInput!==input || this.showIntent !== showIntent) {
        this.showIntent = showIntent;
        this.searchInput=input;
        this.showTouchSettings = showTouch;
        if (!this.results.hidden) this.searchSettings();
      }
      // Use the selected mode. Runtime recognition waits for samples, so it
      // cannot determine whether the user may open calibration to record them.
      const hideCalibration = !this.store.value.symbols.enabled;
      if (this.calibrationButton.hidden !== hideCalibration) {
        const focused = this.ownerDoc.activeElement;
        this.calibrationButton.hidden = hideCalibration;
        if (!this.results.hidden) this.searchSettings();
        if (hideCalibration && this.category === "calibration") {
          this.selectCategory("ergonomics");
          if (focused === this.calibrationButton || this.panels.get("calibration")?.contains(focused))
            this.controls.get("symbols.mode").focusEl.focus();
          return;
        }
        this.moveNavIndicator(true);
      }
      for(const element of this.contentEl.querySelectorAll("[data-settings-write]"))element.disabled=!!this.store.readOnly;
      for(const collapse of this.collapses)collapse.setExpanded(this.store.value.automaticFormatting!==false,{animate:this.category==="ergonomics"});
      for (const [path,entry] of this.controls) {
        if (intentSettings.has(path)) {
          if (!showIntent && entry.editing) entry.cancel();
          entry.row.hidden = !showIntent;
        }
        if(this.store.readOnly&&entry.editing)entry.cancel();
        if (path === 'pieMenu.intentMinPressure') {
          const max = this.store.value.pieMenu.minPressure;
          entry.descriptor.max = max;
          entry.input.max = entry.number.max = String(max);
        }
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
        if (draft.message) draft.message.textContent = draft.conflict ? tr("Значение изменилось извне. Повторное «Применить» подтвердит ваш черновик.", "This setting changed elsewhere. Choose Apply again to use your draft.") : draft.dirty ? tr("Есть неприменённые изменения", "You have unapplied changes") : tr("Раскладка сохранена", "Layout saved");
        draft.editor?.refreshAvailability();
      }
      this.refreshCalibration?.();this.refreshPaper?.();this.refreshAppearance?.();this.syncPieSandbox();
    }
    searchSettings() {
      for(const binding of this.searchBindings||[])binding.destroy();this.searchBindings=[];
      const query = this.search.value.trim().toLocaleLowerCase(); this.results.replaceChildren(); this.results.hidden = !query;
      if (!query) return;
      const aliases={alternative:tr("Альт. меню фигур альтернативные", "shape actions alternative menus"),ergonomics:tr("Эргономика рисования Эргономика и форматирование", "drawing handwriting formatting autoformat ergonomics"),calibration:tr("Калибровка β бета", "calibration β beta"),system:tr("Система и совместимость Система и оборудование", "system compatibility hardware device"),vdb:tr("VDB и дополнительно", "advanced VDB settings")};
      const entries = schema.SETTINGS.filter(item=>item.id!=='input.lower'&&item.id!=='input.upper').map(presentation).concat([
        bindingSearch(this.store.value.input),
        require('./guides').replaySearch,
        ...(require('../features').interactiveTutorial?[require('./guides').tutorialSearch]:[]),
        ...(require('../features').interactiveTutorial&&require('../features').networkSettings?[require('./network').tutorialUpdates]:[]),
        ...(require('../features').fundingInterface?[{id:'support',category:'about',label:tr('Поддержать Allotrope','Support Allotrope'),description:'About Lava.top',keywords:tr('о плагине сборы пожертвования','funding donations')}]:[]),
        {id:'licenses',category:'about',label:tr('Лицензии и сторонние компоненты','Licenses and third-party notices'),description:'About Graphite AGPL Detexify ODbL Feather MIT Hershey $P+'},
        ...require('../storage/panel').storageSearch,
        {id:"pieLayout",category:"pie",label:tr("Раскладка Pie 6 / 8", "Pie menu layout · 6 or 8 sectors"),description:tr("слоты страницы переставить", "slots pages rearrange move tools scissors paperclip split tool spacing highlighter whisper ink comment pen")},
        {id:"recording",category:"calibration",label:tr("Запись символов", "Record symbols"),description:tr("образцы импорт экспорт JSON следующий недостающий пример", "samples import export JSON next missing example")},
        {id:"packs",category:"calibration",label:tr("Категории символов", "Symbol categories"),description:tr("базовые задачи буллеты стрелки переходы акценты структура математика логика выбор знаков", "basics bullets arrows transitions emphasis structure math logic choose symbols")},
        ...Object.entries(SHAPE_LABELS).map(([primitive,label]) => ({id:`alternativeMenus.${primitive}`,category:"alternative",label,description:tr("альт. меню фигур раскладка слоты действия", "shape menu layout slots actions"),
          keywords: {ellipse:tr('ссылки на штрихи ссылки на файлы сайты теги', 'stroke links file links websites tags'),
            rectangle:tr('встраивания markdown заметки флеш-карточки заливка', 'embeds markdown notes flashcards fill'),
            wave:tr('толщина штрихов цвет выделение', 'stroke width color highlight')}[primitive]}))
      ]).filter(item => (item.group !== 'touch' || this.showTouchSettings) &&
        (!intentSettings.has(item.id) || supportsIntentHold(this.store.value.pressureSource)) &&
        (item.category !== "calibration" || !this.calibrationButton.hidden) &&
        `${item.label} ${item.description} ${item.keywords||""} ${item.unit||""} ${item.id} ${aliases[item.category]||""}`.toLocaleLowerCase().includes(query));
      for (const item of entries) {
        const category=schema.CATEGORIES.find(c => c.id === item.category);
        const label=`${category.label} → ${item.label}`;
        const button=this.button(this.results,label,() => {
          this.selectCategory(item.category); this.results.hidden = true;
          if(item.category==='about'){
            const target=this.panels.get('about').querySelector(item.id==='support'?'.graphite-about-support':'summary');
            target.scrollIntoView?.({block:'center'});target.focus();return;
          }
          if(item.category==='storage'&&this.storagePanel){
            this.storagePanel.show(item.storageAction);
            if(item.storageAction)return;
          }
          if(item.id.startsWith("appearance.pie."))this.selectPieColors(item.id.split(".")[2]);
          if(item.id.startsWith("alternativeMenus."))this.selectAlternative(item.id.split(".")[1]);
          if(item.category==="calibration")this.selectCalibration(item.id==="recording"?"recording":"parameters");
          const entry = this.controls.get(item.id),collapsed=entry?.row.closest(".graphite-settings-dependent-group")?.hidden;
          const target = (item.id==='tutorialSheetsAutoUpdate' && this.tutorialUpdates) ||
            (item.id==='installTutorial' && this.installTutorial) ||
            (item.id==='restartSetup' && this.startSetup) || (item.id==='input.bindings' && this.bindingControl.reveal()) ||
            (collapsed?this.controls.get("automaticFormatting")?.focusEl:entry?.focusEl) ||
            this.drafts.get(item.id)?.host.querySelector("button,[role=button]") ||
            (item.id==="recording"?this.recorder?.symbolPicker?.button:this.packHost?.querySelector("input,[role=switch],button"));
          if(collapsed)this.announce(tr("Включите автоформатирование, чтобы открыть найденную настройку.", "Turn on Autoformat to access this setting."));
          target?.scrollIntoView?.({block:"center"}); target?.focus();
          const row=entry?.row||this.drafts.get(item.id)?.host;
          if(row?.animate&&!this.motionQuery.matches){
            this.searchAnimation?.cancel();
            this.searchAnimation=row.animate([{backgroundColor:"var(--background-modifier-hover)"},{backgroundColor:"transparent"}],{duration:600});
          }
        },undefined,this.searchBindings);
        if (category.beta || item.beta) button.setAttribute("aria-label",decorateLabel(button,{label,beta:true}));
      }
      if (!entries.length) this.el("p",this.results,"",tr("Ничего не найдено", "No settings found"));
    }
    mountAlternative(panel) {
      const editor=this.el("div",panel,"graphite-layout-editor graphite-alternative-editor");
      const heading=this.el("div",editor,"graphite-layout-heading");this.el("h4",heading,"",tr("Раскладка меню", "Menu layout"));
      const toolbar=this.el("div",heading,"graphite-layout-toolbar");
      this.shapePicker=new OptionPicker(toolbar,{label:tr("Фигура для настройки", "Choose a shape to customize"),options:Object.entries(SHAPE_LABELS).map(([value,label])=>({value,label})),value:"ellipse",onChange:value=>this.selectAlternative(value),overlays:this.overlays,motionQuery:this.motionQuery,setIcon});this.disposables.push(this.shapePicker);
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
      this.disposables.push(new SettingsScrollRegion(this.piePanel.contentEl,{label:tr("Тестовое поле Pie и параметры проверки", "Pie menu test pad and test settings")}));this.syncPieSandbox();
    }
    syncPieSandbox() { const draft=this.drafts.get("pieLayout");this.piePanel?.setLayout?.(draft?.value||this.store.confirmed.pieLayout,{draft:!!draft?.dirty}); }
    mountCalibration(panel) {
      const { MIN_EXAMPLES, sampleCounts, missingCalibration } = require("../../engine/symbol-templates");
      this.calibrationTabs=segmented(panel,{label:schema.CATEGORIES.find(item=>item.id==="calibration").label,options:[{value:"parameters",label:tr("Параметры", "Settings")},{value:"recording",label:tr("Запись", "Record")}],value:"parameters",onChange:value=>this.selectCalibration(value)});
      this.disposables.push(this.calibrationTabs);
      this.calibrationViewport=this.el("div",panel,"graphite-calibration-viewport");
      const parameters=this.el("div",this.calibrationViewport,"graphite-calibration-parameters"),recording=this.el("div",this.calibrationViewport,"graphite-calibration-recording");this.calibrationPanels={parameters,recording};
      const summary=this.el("p",parameters,"graphite-settings-help");summary.setAttribute("role","status");
      this.groupControls(parameters,"calibration");this.packHost=this.el("section",parameters,"graphite-settings-group");this.el("h4",this.packHost,"graphite-settings-group-title",tr("Категории символов", "Symbol categories"));
      this.symbolCategories=new (require("./symbol-categories").SymbolCategories)(this,this.packHost);this.disposables.push(this.symbolCategories);
      this.recorder = require("../symbol-recorder").mountSymbolRecorder(recording,this.plugin,{...this.options,overlays:this.overlays,motionQuery:this.motionQuery,setIcon,onClose:()=>this.close()});
      this.refreshCalibration=()=>{
        const symbols=this.store.value.symbols,key=[symbols,this.store.value.automaticFormatting,this.store.readOnly];
        if(this.calibrationRefreshKey?.every((value,i)=>value===key[i]))return;this.calibrationRefreshKey=key;
        const counts=sampleCounts(symbols.samples),missing=missingCalibration(symbols);
        const enabled=require("../../engine/symbol-catalog").enabledSymbols(symbols);
        const remaining=missing.reduce((sum,id)=>sum+MIN_EXAMPLES-(counts.get(id)||0),0);
        const progress=remaining ? tr("Для завершения калибровки осталось записать образцов — {0}. Знаков без полной калибровки — {1}.", "Record {0} more {0:sample|samples} across {1} {1:symbol|symbols} to finish calibration.", remaining, missing.length) : tr("Калибровка готова.", "Calibration complete.");
        const status=this.store.value.automaticFormatting===false ? tr("Символы выключены вместе с автоформатированием.", "Autoformat is off, so symbol recognition is off too.")
          : remaining ? tr("Письмо и геометрия доступны.", "You can still write and draw shapes.") : tr("Распознавание символов доступно.", "Symbol recognition is ready.");
        summary.textContent=enabled.size ? `${progress} ${status}` : tr("Символы не выбраны. Включите категорию и нужные знаки для калибровки.", "No symbols selected. Turn on a category and choose the symbols you’d like to calibrate.");
        this.symbolCategories.refresh();
        this.recorder.setReadOnly(!!this.store.readOnly);
        this.recorder.refreshSymbols();
      };
      this.refreshCalibration();
      this.selectCalibration("parameters");
    }
    selectCalibration(id) {
      if(this.closed||!this.calibrationPanels?.[id]||id===this.calibrationPage)return;
      this.symbolCategories?.scroller.cancel();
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
      Object.assign(old.style,{width:`${before.rect.width}px`,height:`${before.rect.height}px`,transform:"",translate:"",opacity:""});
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
      let source;
      const display = value => {
        const view=this.targetView,actual=view?.inkPressure?.history?.at(-1)?.source || view?.pieMenu?.lastPressureSource || "pointer";
        const sources=schema.SETTINGS_BY_ID.get('pressureSource').options;
        this.hardwareStatus.textContent=tr("Выбрано: {0}\nФактический источник последнего контакта: {1}{2}\n", "Selected: {0}\nPressure source on last contact: {1}{2}\n", sources[this.store.confirmed.pressureSource], sources[actual] || sources.pointer, view?.pendingHardware ? tr("\nИзменение ожидает завершения контакта.", "\nChanges will take effect when you lift your pen.") : "")+(value ? tr("Windows helper: {0}\nУстройств: {1}\nДавление: {2}{3}", "Windows helper: {0}\nDevices: {1}\nPressure: {2}{3}", value.status, value.devices ?? "—", value.receivedPressure ? tr("получено", "received") : tr("ожидание", "waiting"), value.error ? `\n${value.error}` : "") : tr("Windows native недоступен. Используются Pointer Events.", "Windows Native is unavailable. Using Pointer Events instead."));
      };
      this.updateHardwareStatus=()=>{
        const next=this.plugin.getPenPressureSource();
        if(next!==source){this.unsubscribeHardware?.();source=next;this.unsubscribeHardware=source?.subscribeStatus(display);}
        reconnect.disabled=!source;display(source?.getDiagnostics?.());
      };
      const reconnect=this.button(panel,tr("Переподключить helper", "Reconnect helper"),() => {
        const retry=()=>{
          if(this.closed)return;
          this.updateHardwareStatus();if(!source)return;
          if(this.piePanel?.testPointerId!=null||this.piePanel?.testPie?.isActive||this.app.workspace.getLeavesOfType("graphite-canvas").some(leaf=>leaf.view?.settingsContactBusy?.())){this.reconnectTimer=this.ownerWin.setTimeout(retry,80);return;}
          source?.stop();source?.queueStart();this.updateHardwareStatus();
        };
        this.ownerWin.clearTimeout(this.reconnectTimer);retry();
      });
      this.updateHardwareStatus();
      if(require('../features').developerTools)this.button(panel,tr("Диагностика ввода (15 секунд)", "Run input diagnostics (15 seconds)"),() => {
        const command = this.plugin.inputDiagnosticCommand;this.afterClose=command;this.close();
      });
    }
    mountPaper(panel) {
      const description=this.el("p",panel,"graphite-settings-help"),buttons=[];
      if (this.targetView) for (const mode of ["a4-grid","free-dots"]) buttons.push(this.button(panel,mode === "a4-grid" ? tr("Текущий: сетка", "Use grid paper here") : tr("Текущий: свободное полотно", "Use freeform canvas here"),async () => {
        if (this.targetView.engine.document !== this.targetDocument || this.targetView.engine.hasContent()) return;
        try{
          this.operationError=null;
          if (this.targetView.engine.setCanvas({mode})) { this.targetView.applyLoadedDocument(); this.targetView.markDirty(); await this.targetView.saveNow();if(this.targetView.dirty)this.operationError=tr("Бумага изменена, но рисунок ещё не сохранён. Повторите сохранение рисунка.", "The paper has changed, but the drawing hasn’t been saved yet. Try saving the drawing again."); }
        }catch(error){this.operationError=tr("Не удалось сохранить бумагу: {0}", "Couldn’t save the paper setting: {0}", error.message);}
        finally{if(!this.closed){this.refreshPaper();this.refresh();}}
      }));
      this.refreshPaper=()=>{
        const current=!!this.targetView&&this.targetView.engine.document===this.targetDocument,empty=current&&!this.targetView.engine.hasContent();
        const papers=schema.SETTINGS_BY_ID.get('newCanvasMode').options;
        description.textContent=current ? tr("Бумага текущего рисунка: {0}. Сохраняется в документе.{1}", "Current paper: {0}. This choice is saved with the drawing.{1}", papers[this.targetDocument.canvas.mode], !empty ? tr(" Смена режима доступна только для пустого рисунка.", " You can only switch paper on a blank drawing.") : "")
          : tr("Рисунок не выбран или изменился.", "No drawing selected, or the drawing has changed.");
        for(const button of buttons)button.disabled=!empty;
      };this.refreshPaper();
    }
    mountPieColors(group,heading) {
      this.appearanceGroup=group;
      const header=this.el("div",heading,"graphite-settings-colors-heading"),mode=new Setting(header).setName(tr("Альт. режим", "Alt. page"));
      mode.addToggle(toggle=>{this.appearanceMode=toggle;toggle.toggleEl.setAttribute("aria-label",tr("Альтернативный режим цветов Pie-menu", "Alternate pie menu colors"));toggle.toggleEl.querySelector("input")?.setAttribute("aria-label",tr("Альтернативный режим цветов Pie-menu", "Alternate pie menu colors"));toggle.onChange(value=>{if(!this.renderingAppearance)this.selectPieColors(value?"alternative":"main");});});
      const body=this.el("div",group,"graphite-settings-colors-body"),art=this.el("div",body,"graphite-settings-colors-preview"),fields=this.el("div",body,"graphite-settings-colors-fields");
      this.appearancePages={};for(const page of ["main","alternative"]){const host=this.appearancePages[page]=this.el("div",fields,"graphite-settings-colors-page");for(const d of schema.SETTINGS.filter(item=>item.id.startsWith(`appearance.pie.${page}.`)))this.addControl(host,d);}
      this.appearanceArt=art;this.appearancePreview=this.createAppearancePreview(this.store.value.pieLayout);
      this.disposables.push(this.appearancePreview);
      this.selectPieColors("main");
    }
    createAppearancePreview(layout,section="tools") {
      const preview=require("../pie-menu").createPieLayoutPreview(this.appearanceArt,{layout,section,setIcon,motionQuery:this.motionQuery,selected:1,pointer:true});
      preview.element.inert=true;preview.element.setAttribute("aria-hidden","true");return preview;
    }
    selectPieColors(page) {
      if(!this.appearancePages?.[page])return;
      this.overlays.close(false);this.appearancePage=page;
      for(const [key,host]of Object.entries(this.appearancePages)){
        const inactive=key!==page;
        if(inactive&&host.contains(this.ownerDoc.activeElement))this.appearanceMode.toggleEl.focus?.({preventScroll:true});
        // Both pages size the same grid cell; the inactive page contributes its
        // intrinsic height without being painted, focusable or exposed to AT.
        host.classList.toggle("is-inactive",inactive);host.inert=inactive;host.setAttribute("aria-hidden",String(inactive));
      }
      this.renderingAppearance=true;try{this.appearanceMode.setValue(page==="alternative");}finally{this.renderingAppearance=false;}
      this.refreshAppearance();
    }
    mountVdb(panel) {
      this.el("p",panel,"graphite-settings-help",tr("Операция изменяет размер клетки, занятость и барьеры, допускает объединение полей. Сохраняются ручные разделения и связи. Уменьшение радиусов не разделяет ранее скомпилированное поле. Чернила не масштабируются, примитивы и символы не распознаются повторно.", "Rebuilding changes the grid size, which cells contain ink, and the boundaries between fields. Some fields may merge. Manual splits and links are preserved. Smaller grouping distances won’t split an existing field. Your ink stays the same size, and Graphite won’t reinterpret shapes or symbols."));
      const apply = this.button(panel,tr("Применить профиль и перестроить поля текущего рисунка", "Apply settings and rebuild fields in this drawing"),async () => {
        const view = this.targetView;
        if (!view?.ready || view.engine.document !== this.targetDocument || view.settingsContactBusy?.()) {this.operationError=tr("Целевой рисунок изменился или занят. Откройте настройки после завершения контакта.", "The drawing has changed or is busy. Finish your gesture, then reopen settings.");this.refresh();return;}
        apply.disabled=true;this.operationError=null;
        try{
          view.cancelPreviewWork(); view.alternativeMenu?.close(); view.colorPicker?.close(false);
          const values = Object.fromEntries(Object.keys(FIELD_DEFAULTS).map(key => [key,this.store.confirmed[key]]));
          if (view.engine.rebuildFields(values)) { view.applyLoadedDocument(); view.markDirty(); await view.saveNow();if(view.dirty)this.operationError=tr("Поля перестроены, но рисунок ещё не сохранён. Повторите сохранение рисунка.", "The fields were rebuilt, but the drawing hasn’t been saved yet. Try saving the drawing again."); }
        }catch(error){this.operationError=tr("Не удалось перестроить/сохранить поля: {0}", "Couldn’t rebuild or save the fields: {0}", error.message);}
        finally{if(!this.closed){apply.disabled=false;this.refresh();}}
      });
      apply.disabled = !this.targetView;
      this.el("pre",panel,"graphite-settings-diagnostics",JSON.stringify({schema:this.store.confirmed.settingsVersion,document:[6,7],grph:['1.0','1.1'],fieldProfile:1,legacyFieldDefaults:this.store.confirmed.legacyFieldDefaults},null,2));
    }
    resetCategory(category) {
      const patch = Object.fromEntries(schema.SETTINGS.filter(item => item.category === category &&
        (!intentSettings.has(item.id) || supportsIntentHold(this.store.value.pressureSource))).map(item => [item.id,item.default]));
      if(category==='appearance')patch.language=null;
      if(category==="ergonomics")patch["symbols.enabled"]=patch["symbols.mode"]!=="off";
      if(category==="calibration"){patch["symbols.packs"]=[];patch["symbols.disabledCategories"]=[];patch["symbols.disabledSymbols"]=[];}
      return this.commit(patch);
    }
    confirmReset() {
      this.showPrompt(tr("Сбросить пользовательские настройки? Личные образцы и legacy-профиль сохраняются.", "Reset all settings? Your handwriting samples and the field settings for older drawings will be kept."),[
        [tr("Сбросить", "Reset"),async () => {
          const defaults = normalizeSettings({});
          const patch = Object.fromEntries(schema.SETTINGS.map(item => [item.id,get(defaults,item.id)]));
          Object.assign(patch,{language:null,penSettings:defaults.penSettings,pieLayout:defaults.pieLayout,alternativeMenus:defaults.alternativeMenus});
          for (const key of ["mode","enabled","sensitivity","packs","disabledCategories","disabledSymbols","greek","gestureMode","standaloneBullets"]) patch[`symbols.${key}`] = defaults.symbols[key];
          if(await this.commit(patch)&&!this.closed){for(const [path,draft] of this.drafts){draft.base=clone(get(this.store.confirmed,path));draft.value=clone(draft.base);draft.dirty=draft.conflict=false;draft.render();}this.dismissPrompt();this.refresh();}
        }],[tr("Отменить", "Cancel"),() => this.dismissPrompt()]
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
    ownsKey(event) {
      // Obsidian's Scope is shared by popouts. Synthetic driver events can
      // have a null view, but still carry the originating DOM document.
      const target=event.target;
      const doc=target?.ownerDocument || target?.document || (target?.nodeType===9 ? target : null);
      return (!doc || doc===this.ownerDoc) && (!event.view || event.view===this.ownerWin);
    }
    keyDown(event) {
      if(event.defaultPrevented || !this.ownsKey(event))return;
      // Holding Escape after dismissing a child must not close its parent.
      if(event.key==='Escape' && event.repeat){event.preventDefault();event.stopImmediatePropagation();return;}
      if(this.bindingControl?.dialog && event.key==='Escape') {
        this.bindingControl.dialog.cancel();event.preventDefault();event.stopImmediatePropagation();return;
      }
      if(this.colorEditor?.picker?.session&&(event.key==="Escape"||event.key==="Tab")){this.colorEditor.keyDown(event);return;}
      if(event.key==="Tab"){
        if(this.overlays.active)return;
        const root=this.prompt||this.containerEl;
        const items=[...root.querySelectorAll("button,input,select,textarea,summary,a[href],[contenteditable=true],[tabindex]")].filter(el=>!el.disabled&&el.tabIndex!==-1&&!el.closest("[hidden],[inert]")&&el.getClientRects().length);
        const index=items.indexOf(this.ownerDoc.activeElement);
        if(items.length&&(index<0||event.shiftKey&&index===0||!event.shiftKey&&index===items.length-1)){event.preventDefault();event.stopImmediatePropagation();items[event.shiftKey?items.length-1:0].focus();}
        return;
      }
      if (event.key !== "Escape" || this.closed) return;
      const dragging=[...this.drafts.values()].find(draft=>draft.drag);
      const editing = [...this.controls.values()].find(entry => entry.editing && (entry.input === event.target || entry.number === event.target || entry.pointer != null));
      if(this.overlays.active)this.overlays.close();
      else if(this.symbolCategories?.scroller.press||this.symbolCategories?.scroller.motion)this.symbolCategories.scroller.cancel();
      else if(dragging)dragging.cancelDrag();
      else if (editing) editing.cancel();
      else if(this.piePanel?.smoothingPanel?.keyDown(event))return;
      else if (this.piePanel?.testPie?.isActive || this.piePanel?.testPointerId!=null) this.piePanel.suspend();
      else if(this.recorder?.recorder?.active)this.recorder.recorder.cancel({pointerId:this.recorder.recorder.pointer});
      else if (this.prompt) this.dismissPrompt();
      else if (this.category!=='storage'||!this.storagePanel?.back()) this.close();
      event.preventDefault(); event.stopImmediatePropagation();
    }
    close() {
      if (this.closed) return;
      const dirty = [...this.drafts].filter(([,draft]) => draft.dirty);
      if (!dirty.length) return this.forceClose();
      this.showPrompt(tr("Раскладка изменена. Применить изменения перед закрытием?", "You’ve changed the menu layout. Apply your changes before closing?"),[
        [tr("Применить", "Apply"),async () => { for (const [path] of dirty) if (!await this.applyDraft(path)) return; this.forceClose(); }],
        [tr("Отбросить", "Discard"),() => this.forceClose()], [tr("Вернуться", "Go back"),() => this.dismissPrompt()]
      ]);
    }
    forceClose() { if (this.closed) return; this.closed = true; super.close(); }
    refreshRuntime() {
      this.piePanel?.syncInput?.();
      this.piePanel?.testPie?.setAppearance(this.plugin.settings.appearance);
      for(const draft of this.drafts.values())require("../appearance").applyAppearanceCSS(draft.host,this.store.confirmed.appearance);
      if (this.piePanel) { this.piePanel.settings = this.plugin.settings.pieMenu; this.piePanel.testPie?.setSettings(this.piePanel.settings);this.syncPieSandbox();this.piePanel.syncPressureSource?.(); }
      this.updateHardwareStatus?.();
      this.piePanel?.motionQuery?.setEnabled(this.plugin.settings.animations!==false);
    }
    refreshPenSettings() { /* Sandbox pen preferences deliberately remain local. */ }
    unmountContents() {
      if(this.previewFrame!=null)this.ownerWin?.cancelAnimationFrame(this.previewFrame);this.previewFrame=null;this.preferencePreviews.clear();this.continuousPreferencePreviews.clear();
      releaseDocumentAppearance(this.ownerDoc,this);
      this.unsubscribeHardware?.();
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
    }
    onClose() {
      this.closed=true;
      this.unsubscribe?.();this.unmountContents();
      this.plugin.settingsInputGates.delete(this.ownerDoc);
      for(const {view} of this.app.workspace.getLeavesOfType('graphite-canvas')){
        if(view?.svg?.ownerDocument===this.ownerDoc)view.syncQuickSetup?.();
      }
      this.plugin.refreshBeginnerHints?.(this.ownerDoc);
      if (this.plugin.settingsModal === this) this.plugin.settingsModal = null;
      this.contentEl.empty();
      const after=this.afterClose;this.afterClose=null;after?.();
      let source=this.options.returnFocus;
      if(source?.dataset?.newsId && !source.isConnected)source=this.targetView?.splashScreen?.newsButton(source.dataset.newsId);
      if(source?.isConnected&&!source.closest("[hidden], [inert]"))source.focus({preventScroll:true});
    }
  };
}
module.exports = { createSettingsModal };
