const { tr } = require("../../engine/i18n");
const {SetupHost}=require('../settings/setup-host');
const schema=require('../settings/schema');
const {singleButton}=require('../input/input-profile');
const {playMenuEntrance,playMenuPageTransition}=require('../menu-motion');

function resetPatch(settings,nativeAvailable=true){
  const ids=['beginnerMode','canvasCursorStyle','menuSide','quickEditEnabled'];
  if(nativeAvailable)ids.push('pressureSource');
  if(!singleButton(settings.input))ids.push('input.lower','input.upper');
  return Object.fromEntries(ids.map(id=>[id,schema.SETTINGS_BY_ID.get(id).default]));
}
class QuickSetup extends SetupHost {
  constructor(view,ui) {
    super(view,ui);
    this.contentEl.setAttribute('aria-label',tr("Быстрая настройка", "Quick setup"));
    this.locked=[view.scrollEl,view.bottomBar].map(node=>[node,node.inert]);
    for(const [node] of this.locked)node.inert=true;
    const header=this.el('header',this.contentEl,'graphite-setup-line graphite-quick-header');
    const icon=this.el('span',header);this.setIcon(icon,'sliders-horizontal');
    this.el('h2',header,'',tr("Быстрая настройка", "Quick setup"));
    this.cross=this.button(header,'',()=>this.close(),'is-quiet');this.cross.setAttribute('aria-label',tr("Закрыть", "Close"));this.setIcon(this.cross,'x');
    this.page=this.el('div',this.contentEl,'graphite-setup-page');
    this.control('beginnerMode');this.control('canvasCursorStyle');this.control('menuSide');
    this.bindings();this.pressure();this.quickEdit();
    this.message=this.el('div',this.contentEl,'graphite-setup-status');this.message.setAttribute('role','status');
    const footer=this.footer=this.el('footer',this.contentEl,'graphite-setup-actions');
    this.reset=this.resetButton(footer,tr("Вернуть заводские значения только для параметров быстрой настройки?", "Reset just the settings in Quick setup to their defaults?"),()=>this.applyReset());
    this.done=this.button(footer,tr("Я готов", "I’m ready"),()=>this.ready(),'graphite-setup-primary');
    this.unsubscribe=this.store.subscribe((store,paths)=>{
      if(this.closed || this.saving)return;
      if(paths || this.previous!==store.confirmed)this.disarm();
      this.previous=store.confirmed;this.refresh();
      this.done.disabled=this.reset.disabled=!!(store.readOnly || store.pending.length);
    });
    this.cross.focus({preventScroll:true});playMenuEntrance(this,this.contentEl);
  }
  async applyReset(){
    const value=this.store.confirmed;
    try{await this.write(resetPatch(value,this.plugin.isWindowsNativeAvailable()),{expected:{'input.profile':value.input.profile}});this.announce(tr("Настройки сброшены.", "Settings reset."));}
    catch(error){this.announce(error.message);}
  }
  disarm(){this.armed=false;this.done.textContent=tr("Я готов", "I’m ready");this.announce('');}
  async ready(){
    if(this.saving || this.closed || this.store.pending.length)return;
    if(!this.armed){
      this.armed=true;this.done.textContent=tr("Уверен?", "Ready to hide it?");
      this.announce(tr("Кнопка исчезнет с холста. Вернуть её можно в разделе «Гайды и начало работы».", "This hides the button on the canvas. You can bring it back under Guides & setup."));return;
    }
    this.saving=true;this.contentEl.inert=true;
    try{await this.plugin.updateSettings({quickSetupEnabled:false});}
    catch(error){this.saving=false;this.contentEl.inert=false;this.disarm();this.announce(tr("Не удалось скрыть кнопку. {0}", "Couldn’t hide the button. {0}", error.message));return;}
    if(!this.closed)playMenuPageTransition(this,this.contentEl,[{element:this.contentEl,keyframes:[{opacity:1},{opacity:0,scale:.97}]}],()=>this.close());
  }
  escape(){this.close();}
  close(){
    if(this.closed)return;
    this.view.quickSetup=null;super.destroy();
    for(const [node,inert] of this.locked)node.inert=inert;
    if(!this.view.closing && this.plugin.app.workspace.activeLeaf===this.view.leaf)this.view.scrollEl.focus({preventScroll:true});
  }
}
module.exports={QuickSetup,resetPatch};
