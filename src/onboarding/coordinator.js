const {SetupDraft,draftStorage}=require('./draft');
const {QuickSetupTip}=require('../quick-setup/tip');
const {TutorialOffer}=require('./tutorial-offer');

// Obsidian must be able to close or replace a leaf while its first open is
// suspended. Only this map holds deferred opens; no session or waiting promise.
class OnboardingCoordinator {
  constructor(plugin,ui,storage=draftStorage(plugin.app)) {
    Object.assign(this,{plugin,ui,storage});
    this.store=plugin.settingsStore;
    this.quickTip=new QuickSetupTip(plugin.app);
    this.tutorial=new TutorialOffer(this);
    this.required=!this.store.readOnly && this.store.confirmed.onboardingState==='required';
    this.pendingViews=new Map();this.writes=Promise.resolve();
  }
  async initialize() {
    if(!this.required){
      if(this.store.confirmed.quickSetupEnabled)await this.quickTip.initialize();
      return;
    }
    try {this.saved=await this.storage.read();} catch {this.localError=true;}
    this.delayFirstWelcome=!this.saved;
  }
  persist(value=this.draft.serialize()) {
    if(this.draft?.replay)return;
    this.saved=value;
    this.writes=this.writes.then(()=>this.storage.write(value)).catch(()=>{
      this.localError=true;
      this.ownerView?.setupScreen?.warnLocal?.();
    });
  }
  defer(view,file,data) {
    if(!this.required)return false;
    if(!file || view.file!==file || view.closing || this.plugin.unloading)return true;
    const old=this.pendingViews.get(view);
    if(old?.file===file){if(data!==undefined)old.data=data;return true;}
    this.draft ??= new SetupDraft(this.store.confirmed,this.saved);
    this.pendingViews.set(view,{file,data});
    this.ownerView ??= view;
    this.mount(view);return true;
  }
  mount(view) {
    view.setupScreen?.destroy();
    view.fundingWidget?.clear();
    view.foundersLayer?.clear();
    view.setupScreen=this.ui.screen(view,this,view===this.ownerView);
    view.setupScreen.busy(!!this.commitPromise);
    if(this.localError)view.setupScreen.warnLocal?.();
  }
  transfer(view) {
    if(this.commitPromise || !this.pendingViews.has(view) || view===this.ownerView)return;
    const old=this.ownerView;this.ownerView=view;
    if(old)this.mount(old);
    this.mount(view);
  }
  syncWindows() {
    for(const view of this.pendingViews.keys())if(view.contentEl.ownerDocument!==view.setupScreen?.ownerDoc)this.mount(view);
  }
  replay(view,document) {
    if(this.required || this.commitPromise || this.ownerView || this.plugin.unloading || !view?.documentLoaded || view.tutorialOffer ||
        view.closing || !view.file || view.loadedFile!==view.file || view.engine.document!==document || view.session?.readOnly || view.session?.conflict || view.storageBusy || view.settingsContactBusy())return;
    view.onWindowBlur();view.quickSetup?.close();
    this.draft=new SetupDraft(this.store.confirmed,null,true);
    this.pendingViews.set(view,{file:view.file,document});this.ownerView=view;
    this.mount(view);view.syncQuickSetup();
  }
  detach(view,file) {
    this.tutorial.detach(view,file);
    const intent=this.pendingViews.get(view);
    if(!intent || file && intent.file!==file)return;
    this.pendingViews.delete(view);view.setupScreen?.destroy();view.setupScreen=null;
    if(view===this.ownerView){
      this.ownerView=this.pendingViews.keys().next().value;
      if(this.ownerView)this.mount(this.ownerView);
      else if(!this.commitPromise)this.draft=null;
    }
  }
  cancel(view) {
    if(this.draft?.replay && this.ownerView===view && !this.commitPromise){this.detach(view);view.restoreSetupFocus();}
  }
  finish(view,recommended) {
    if(this.commitPromise || view!==this.ownerView || !this.draft)return this.commitPromise;
    const draft=this.draft;
    const {patch,expected}=draft.commit(recommended,this.plugin.isWindowsNativeAvailable());
    this.commitPromise=Promise.resolve().then(async()=>{
      try {await this.plugin.updateSettings(patch,{expected});}
      catch(error){
        if(!draft.replay && this.store.confirmed.onboardingState==='completed')return this.release(draft);
        draft.base=this.store.confirmed;draft.edit({});
        this.ownerView?.setupScreen?.failure(error,recommended);
        return false;
      }
      if(!draft.replay)this.quickTip.setPending(true);
      const screen=this.ownerView?.setupScreen;
      await screen?.leave?.();
      if(!screen?.closed && screen===this.ownerView?.setupScreen)await screen?.flourish?.();
      return this.release(draft);
    }).finally(()=>{
      this.commitPromise=null;
      for(const v of this.pendingViews.keys())v.setupScreen.busy(false);
      if(!this.ownerView)this.draft=null;
    });
    for(const v of this.pendingViews.keys())v.setupScreen.busy(true);
    return this.commitPromise;
  }
  release(draft) {
    if(!draft.replay){this.required=false;this.persist(null);}
    const entries=[...this.pendingViews];
    this.pendingViews.clear();this.ownerView=null;this.draft=null;
    for(const [view,intent] of entries){
      view.setupScreen.destroy();view.setupScreen=null;
      if(view.closing || this.plugin.unloading || view.file!==intent.file)continue;
      if(draft.replay)view.restoreSetupFocus();
      else void view.resumeSetupOpen(intent).catch(error=>console.error('Graphite: deferred open',error));
    }
    return true;
  }
  destroy() {
    this.tutorial.destroy();
    this.ownerView=null;
    for(const view of this.pendingViews.keys())this.detach(view);
    this.draft=null;
  }
}
module.exports={OnboardingCoordinator};
