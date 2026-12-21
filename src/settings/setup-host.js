const { tr, getLanguage } = require("../../engine/i18n");
const {HudButtonInput}=require('../hud-button-input');
const {MotionPreference}=require('../motion-preference');
const {SettingsOverlays}=require('./overlays');
const {BindingControl}=require('./binding-control');
const schema=require('./schema');
const {addControl}=require('./controls');
const {applyPatch,get}=require('./normalize');
const {applyAppearanceCSS,applyUIAccent}=require('../appearance');
const {singleButton}=require('../input/input-profile');
const {bindingLabel}=require('../input/binding-codes');
const {finishMenuExits,finishMenuMotion,playMenuPageTransition,playMenuEntrance}=require('../menu-motion');
let sequence=0;

// Adapter for SettingsModal controls. Only the quick surface writes through;
// the wizard supplies a draft with the same value/confirmed read interface.
class SetupHost {
  constructor(view,{Setting,setIcon},coordinator) {
    const plugin=view.plugin,ownerDoc=view.contentEl.ownerDocument,ownerWin=ownerDoc.defaultView;
    Object.assign(this,{view,Setting,setIcon,plugin,ownerDoc,ownerWin,coordinator,draft:coordinator?.draft});
    const draft=this.draft;
    this.store=draft?{get value(){return draft.value;},get confirmed(){return draft.value;},deviceStorage:plugin.settingsStore.deviceStorage}:plugin.settingsStore;
    this.motionQuery=new MotionPreference(ownerWin,this.store.value.animations!==false);
    this.disposables=[];this.persistent=[];this.controls=new Map();this.failed=new Map();this.renderers=[];
    this.prefix=`setup-${++sequence}-`;
    this.containerEl=this.el('div',view.contentEl,`graphite-setup-layer ${draft?'is-wizard':'is-quick'}`);
    this.containerEl.dataset.graphiteUi='true';
    this.contentEl=this.el('section',this.containerEl,'graphite-settings graphite-setup-card');
    this.contentEl.setAttribute('role','dialog');this.contentEl.tabIndex=-1;
    this.overlayHost=this.el('div',ownerDoc.body,'graphite-settings-overlays graphite-setup-overlays');
    this.containerEl.lang=this.overlayHost.lang=getLanguage();
    this.overlays=new SettingsOverlays(this.overlayHost,()=>this.settleOverlays());
    this.containerEl.addEventListener('contextmenu',e=>e.preventDefault());
    this.containerEl.addEventListener('keydown',e=>{
      if(e.repeat && ['Enter',' ','Escape'].includes(e.key))e.preventDefault();
      if(e.key==='Escape' && !e.defaultPrevented){e.preventDefault();if(this.resetDialog)this.dismissReset();else if(!this.overlays.close())this.escape?.();}
      if(e.key==='Tab' && this.resetDialog){
        e.preventDefault();(this.ownerDoc.activeElement===this.resetCancel?this.resetConfirm:this.resetCancel).focus();
      }
      e.stopPropagation();
    });
    this.motionChange=()=>this.containerEl.classList.toggle('graphite-no-animations',this.motionQuery.matches);
    this.motionChange();this.motionQuery.addEventListener('change',this.motionChange);
  }
  lockCanvas(){
    const {scrollEl,bottomBar}=this.view;
    if(!scrollEl)return; // First open is deferred until the wizard finishes.
    // The layer catches pointer input and GraphiteView blocks editor commands.
    // Keep Tab and assistive tech out too, without propagating inert through
    // thousands of SVG paths. Embedded controls can also request focus directly.
    const tabIndex=scrollEl.tabIndex,hidden=scrollEl.getAttribute('aria-hidden'),barInert=bottomBar.inert;
    const redirect=event=>{
      const from=event.relatedTarget;
      if(from && this.overlayHost.contains(from))from.focus({preventScroll:true});
      else (this.resetDialog?this.resetCancel:this.contentEl).focus({preventScroll:true});
      if(this.ownerDoc.activeElement===event.target)event.target.blur();
    };
    if(scrollEl.contains(this.ownerDoc.activeElement))this.ownerDoc.activeElement.blur();
    scrollEl.tabIndex=-1;scrollEl.setAttribute('aria-hidden','true');
    scrollEl.addEventListener('focus',redirect,true);bottomBar.inert=true;
    this.persistent.push({destroy:()=>{
      scrollEl.removeEventListener('focus',redirect,true);scrollEl.tabIndex=tabIndex;
      if(hidden==null)scrollEl.removeAttribute('aria-hidden');else scrollEl.setAttribute('aria-hidden',hidden);
      bottomBar.inert=barInert;
    }});
  }
  el(tag,parent,cls,text) {
    const node=this.ownerDoc.createElement(tag);if(cls)node.className=cls;
    if(text!=null)node.textContent=text;parent.appendChild(node);return node;
  }
  button(parent,label,activate,cls,bindings=this.disposables) {
    const button=this.el('button',parent,cls,label);button.type='button';
    bindings.push(new HudButtonInput(button,{enabled:()=>!this.closed && !button.closest('[inert]'),activate,guardPenClick:true}));return button;
  }
  writeButton(...args){return this.button(...args);}
  resetButton(parent,description,apply,bindings=this.disposables){
    const reset=this.button(parent,tr("Сбросить настройки", "Reset settings"),()=>{
      if(this.resetDialog)return;
      this.disarm?.();this.overlays.close(false);this.settleOverlays();this.contentEl.inert=true;
      const layer=this.resetDialog=this.el('div',this.containerEl,'graphite-setup-confirm');
      const dialog=this.el('section',layer,'graphite-settings graphite-setup-dialog');
      dialog.setAttribute('role','alertdialog');dialog.setAttribute('aria-modal','true');
      dialog.setAttribute('aria-label',tr("Сбросить настройки?", "Reset settings?"));
      this.el('h3',dialog,'',tr("Сбросить настройки?", "Reset settings?"));this.el('p',dialog,'',description);
      const buttons=this.el('div',dialog,'graphite-setup-confirm-actions');
      this.resetBindings=[];
      this.resetCancel=this.button(buttons,tr("Отменить", "Cancel"),()=>this.dismissReset(),'is-quiet',this.resetBindings);
      this.resetConfirm=this.button(buttons,tr("Сбросить", "Reset"),()=>{this.dismissReset();apply();},'mod-cta',this.resetBindings);
      this.resetCancel.focus();playMenuEntrance(this,dialog);
    },'graphite-setup-reset is-quiet',bindings);
    const icon=this.el('span',reset);this.setIcon?.(icon,'rotate-ccw');reset.prepend(icon);
    reset.setAttribute('aria-haspopup','dialog');return reset;
  }
  dismissReset(){
    if(!this.resetDialog)return;
    finishMenuMotion(this.resetDialog.firstChild);
    for(const binding of this.resetBindings)binding.destroy();
    this.resetDialog.remove();this.resetDialog=null;this.resetBindings=null;
    this.contentEl.inert=false;if(!this.closed)this.reset.focus({preventScroll:true});
  }
  ownsKey(e){return !this.closed && (!e.view || e.view===this.ownerWin) && (this.overlayHost.contains(e.target) || this.overlayHost.contains(this.ownerDoc.activeElement));}
  announce(message){if(this.message)this.message.textContent=message;}
  control(id,parent=this.page) {
    const entry=addControl(this,parent,schema.SETTINGS_BY_ID.get(id),this.Setting);
    const meta=entry.row.querySelector('.graphite-setting-meta');
    entry.input.id=this.prefix+entry.input.id;meta.id=this.prefix+meta.id;
    entry.input.setAttribute('aria-describedby',meta.id);
    return entry;
  }
  // Swap the two pen descriptions in one grid cell. Height animations would
  // move the next target underneath the pen on every profile change.
  conditional(test,parent=this.page) {
    const block=this.el('div',parent,'graphite-setup-fold');let visible;
    this.disposables.push({destroy:()=>finishMenuMotion(block)});
    this.renderers.push(value=>{
      const show=test(value);if(visible===show)return;
      finishMenuMotion(block);block.inert=!show;
      block.setAttribute('aria-hidden',String(!show));
      if(visible!==undefined && show)playMenuPageTransition(this,block,[{element:block,keyframes:[{opacity:0},{opacity:1}]}],()=>{});
      visible=show;
    });return block;
  }
  bindings() {
    const slot=this.el('div',this.page,'graphite-setup-bindings');
    const group=this.conditional(v=>!singleButton(v.input),slot);
    const binding=new BindingControl(this,group,(patch,options)=>this.write(patch,options),{twoButtonOnly:true});
    this.disposables.push(binding);this.renderers.push(()=>binding.refresh());
    const single=this.conditional(v=>singleButton(v.input),slot);
    this.el('div',single,'setting-item-name',tr("Боковая кнопка пера", "Side button"));
    this.el('div',single,'setting-item-description',tr("Одно нажатие — действие с объектом, два — режим эскиза. Клавиши доступны в разделе «Управление».", "Press once to act on an object or twice to toggle sketch mode. You can set up keyboard shortcuts under Controls."));
  }
  recommendation(parent,text){
    const line=this.el('div',parent,'graphite-setup-advice');
    const icon=this.el('span',line);icon.setAttribute('aria-hidden','true');this.setIcon?.(icon,'lightbulb');
    this.el('span',line,'',text);return line;
  }
  pressure() {
    if(this.plugin.isWindowsNativeAvailable()){
      const pressure=this.control('pressureSource');
      pressure.row.querySelector('.setting-item-description').textContent='';
      this.recommendation(pressure.row.querySelector('.setting-item-info'),this.draft&&!this.draft.replay?
        tr("С рекомендациями включим Windows Native для точного нажима, если вы не выбрали другой источник.", "If you finish with recommended settings, we’ll use Windows Native for more precise pressure readings unless you’ve picked another source."):
        tr("Для точного нажима рекомендуем Windows Native.", "For more precise pressure readings, we recommend Windows Native."));
    }else this.el('p',this.page,'setting-item-description',tr("Источник давления — Pointer Events. Windows Native доступен только в Windows.", "Your pen uses Pointer Events. Windows Native is only available on Windows."));
  }
  quickEdit() {
    const desc=this.control('quickEditEnabled').row.querySelector('.setting-item-description');
    this.renderers.push(({input})=>{desc.textContent=tr("Удерживайте {0} 250 мс, чтобы редактировать штрихи.", "Hold {0} for 250 ms to edit strokes.", singleButton(input)?tr("боковую кнопку пера", "the side button"):tr("верхнюю кнопку пера ({0})", "the upper pen button ({0})", bindingLabel(input.upper)));});
  }
  async write(patch,options){
    if(this.draft){this.draft.edit(patch);this.coordinator.persist();this.refresh();}
    else {this.disarm();await this.plugin.updateSettings(patch,options);}
  }
  async commit(patch) {
    if(this.closed)return false;
    this.announce('');
    try{await this.write(patch);return true;}
    catch(error){this.announce(tr("Не удалось сохранить настройки. {0}", "Couldn’t save your settings. {0}", error.message));this.refresh();return false;}
  }
  previewPreference(path,value) {
    if(this.closed)return;
    const settings=value===undefined?this.store.value:applyPatch(this.store.value,{[path]:value});
    applyAppearanceCSS(this.containerEl,settings.appearance);applyUIAccent(this.containerEl,settings.appearance);
    applyUIAccent(this.overlayHost,settings.appearance);this.ink?.update(settings);
  }
  refresh(){
    if(this.closed)return;
    const settings=this.store.value;
    this.motionQuery.setEnabled(this.plugin.settings.animations!==false);
    for(const [path,entry] of this.controls){
      if(!entry.editing)entry.show(get(settings,path));entry.refresh();
      entry.component.setDisabled(!!this.store.readOnly);
    }
    for(const render of this.renderers)render(settings);
    this.previewPreference();
  }
  settleOverlays(){
    this.settle?.();finishMenuExits(this);
    for(const {component} of this.controls.values())finishMenuExits(component);
  }
  clearPage(){
    this.overlays.destroy();finishMenuExits(this);
    for(const item of this.disposables)item.destroy();
    this.disposables=[];this.renderers=[];this.controls.clear();this.ink=null;
  }
  destroy(){
    if(this.closed)return;this.closed=true;this.unsubscribe?.();this.dismissReset();
    this.clearPage();for(const item of this.persistent)item.destroy();
    finishMenuMotion(this.contentEl);finishMenuMotion(this.viewport);this.motionQuery.destroy();
    this.overlayHost.remove();this.containerEl.remove();
  }
}
module.exports={SetupHost};
