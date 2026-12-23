const {tr}=require('../../engine/i18n');
const {SetupHost}=require('../settings/setup-host');
const {playMenuEntrance}=require('../menu-motion');

// The wizard saves 'waiting' in the same transaction as completion. A page
// choice (or a drawing that already has one) advances it to 'pending'. Only a
// successful action can clear it. The view is replaceable, the decision isn't.
class TutorialOffer {
  constructor(coordinator){
    this.coordinator=coordinator;this.plugin=coordinator.plugin;this.store=coordinator.store;
  }
  get state(){return this.store.confirmed.tutorialOffer;}
  sync(view){
    const {plugin,coordinator}=this;
    if(this.closed||this.decision||plugin.unloading||!plugin.tutorialFiles||coordinator.required||this.store.readOnly)return;
    if(this.state==='done'){
      if(this.screen){const owner=this.screen.view;this.detach(owner);owner.restoreSetupFocus();}
      return;
    }
    if(!view.ready||view.closing||!view.documentLoaded||!view.file||view.loadedFile!==view.file||
        view.leaf!==plugin.app.workspace.activeLeaf||view.setupScreen||view.quickSetup||view.storageBusy||
        view.splashScreen?.blocksInput||view.splashInputGate?.blocked||plugin.settingsInputGates?.has(view.contentEl.ownerDocument))return;
    // Older drawings can have ink but no explicit paper choice. Like the
    // chooser, treat those pages as ready without changing their metadata.
    if(this.state==='waiting'&&!view.engine.document.canvasModeStored&&view.preferences?.showHints!==false&&!view.engine.hasContent?.())return;
    if(this.screen?.view===view&&this.screen.ownerDoc===view.contentEl.ownerDocument&&this.screen.file===view.file)return;
    if(view.settingsContactBusy?.())return;
    if(this.screen){
      const old=this.screen.view;this.detach(old);
      if(old!==view)old.syncQuickSetup();
    }
    this.screen=view.tutorialOffer=new OfferScreen(view,this);
    view.quickButton?.cancelTip?.();view.fundingWidget?.clear();view.beginnerHint?.invalidate();
    view.foundersLayer?.clear();
    this.screen.load();
  }
  pageChosen(){
    if(this.state==='waiting'){
      // Even if the leaf is switched during the splash exit, remember the
      // choice. 'waiting' is already durable if the follow-up write fails.
      this.promoting??=this.plugin.updateSettings({tutorialOffer:'pending'},{expected:{tutorialOffer:'waiting'}})
        .catch(()=>{}).finally(()=>{this.promoting=null;});
    }
    return this.promoting;
  }
  async prepare(){
    await this.pageChosen();
    return this.plugin.tutorialFiles.offer();
  }
  choose(screen,accept){
    if(this.closed||this.decision||this.screen!==screen||this.plugin.unloading||screen.view.leaf!==this.plugin.app.workspace.activeLeaf)return;
    screen.busy(true);
    this.decision=Promise.resolve().then(async()=>{
      if(accept)await screen.plan.accept();
      if(!this.closed&&!this.plugin.unloading)await this.plugin.updateSettings({tutorialOffer:'done'},{expected:{tutorialOffer:this.state}});
    }).catch(error=>{
      if(!screen.closed)screen.load(error);
    }).finally(()=>{
      this.decision=null;
      if(this.closed||this.plugin.unloading)return;
      if(this.state==='done'&&this.screen){
        const {view}=this.screen;
        this.detach(view);view.restoreSetupFocus();
      }
      const active=this.plugin.app.workspace.activeLeaf?.view;
      if(active!==screen.view||screen.closed)active?.syncQuickSetup?.();
    });
    return this.decision;
  }
  detach(view,file){
    if(this.screen?.view!==view||file&&this.screen.file!==file)return;
    this.screen.destroy();this.screen=view.tutorialOffer=null;
    if(!view.closing&&view.documentLoaded&&view.loadedFile===view.file)view.fundingWidget?.sync(view.engine.document);
    if(!view.closing&&view.documentLoaded&&view.loadedFile===view.file)view.foundersLayer?.sync(view.engine.document);
  }
  destroy(){this.closed=true;if(this.screen)this.detach(this.screen.view);}
}

class OfferScreen extends SetupHost {
  constructor(view,offer){
    super(view,offer.coordinator.ui);
    this.offer=offer;this.file=view.file;
    this.containerEl.classList.remove('is-quick');this.containerEl.classList.add('is-tutorial');
    view.contentEl.classList.add('has-graphite-setup');
    this.lockCanvas();this.previewPreference();
    const card=this.contentEl;
    card.setAttribute('aria-modal','true');
    const icon=this.el('span',card,'graphite-tutorial-icon');icon.setAttribute('aria-hidden','true');this.setIcon(icon,'book-open');
    this.title=this.el('h2',card,'',tr('И ещё кое-что перед началом...','One more thing before you start...'));
    this.title.tabIndex=-1;this.title.id=this.prefix+'title';card.setAttribute('aria-labelledby',this.title.id);
    this.copy=this.el('p',card);this.copy.id=this.prefix+'details';
    this.destination=this.el('p',card,'graphite-tutorial-path');this.destination.id=this.prefix+'path';
    card.setAttribute('aria-describedby',`${this.copy.id} ${this.destination.id}`);
    this.el('p',card,'graphite-tutorial-return',tr('К туториалу всегда можно вернуться в настройках Graphite → «Гайды и начало работы».','You can always come back to the tutorial in Graphite settings → Guides & setup.'));
    this.message=this.el('div',card,'graphite-setup-status is-error');this.message.setAttribute('role','alert');
    const actions=this.el('div',card,'graphite-tutorial-actions');
    this.no=this.button(actions,tr('Я справлюсь',"I'm good"),event=>{
      if(!this.armed){this.armed=true;this.no.textContent=tr('Точно справлюсь',"I'm pretty sure");return;}
      if(!(event.detail>1))return offer.choose(this,false);
    },'is-quiet');
    this.no.setAttribute('aria-live','polite');
    this.yes=this.button(actions,'',()=>this.plan?offer.choose(this,true):this.load(),'graphite-setup-primary');
    card.addEventListener('keydown',event=>{
      if(event.key!=='Tab')return;
      event.preventDefault();
      const buttons=[this.no,this.yes].filter(button=>!button.disabled);
      const index=buttons.indexOf(this.ownerDoc.activeElement);
      (buttons[index<0?(event.shiftKey?buttons.length-1:0):(index+(event.shiftKey?-1:1)+buttons.length)%buttons.length]||this.title).focus();
    });
    this.containerEl.addEventListener('pointerdown',e=>{if(e.target===this.containerEl)e.preventDefault();});
    playMenuEntrance(this,card);this.title.focus({preventScroll:true});
  }
  busy(value){this.no.disabled=this.yes.disabled=value;this.contentEl.setAttribute('aria-busy',String(value));}
  load(error){
    this.busy(true);this.plan=null;
    this.announce(error?tr('Не удалось завершить действие. {0}','Couldn’t finish that action. {0}',error.message):'');
    this.yes.textContent=tr('Проверяем…','Checking…');
    this.ready=this.offer.prepare().then(plan=>{
      if(this.closed)return;
      this.plan=plan;
      this.copy.textContent=plan.existing?
        tr('Похоже, вы уже начали проходить туториал. Хотите продолжить с того места, где остановились?','Looks like you’ve already started the tutorial. Want to pick up where you left off?'):
        tr('Знаем, руки уже тянутся к перу. Но если вы с нами впервые, ОЧЕНЬ советуем пройти короткий и немного дурацкий туториал! Попробуйте инструменты Graphite прямо на листе. ::)','We know you’re itching to take notes. But if you’re new here, we REALLY recommend our quick, slightly silly tutorial! Try out Graphite’s tools right on the page. ::)');
      this.destination.textContent=plan.existing?
        tr('Откроем «{0}». Ваши изменения сохранятся.','We’ll open “{0}” with your edits intact.',plan.path):
        tr('Добавим «{0}» в корень хранилища и откроем в новой вкладке.','We’ll add “{0}” to the root of your vault and open it in a new tab.',plan.path);
      this.yes.textContent=plan.existing?tr('Продолжить','Continue'):tr('Поехали!',"Let's do it!");
    }).catch(failure=>{
      if(this.closed)return;
      this.announce(tr('Не удалось подготовить туториал. {0}','Couldn’t prepare the tutorial. {0}',failure.message));
      this.yes.textContent=tr('Повторить','Try again');
    }).finally(()=>{if(!this.closed)this.busy(false);});
    return this.ready;
  }
  destroy(){super.destroy();this.view.contentEl.classList.remove('has-graphite-setup');}
}
module.exports={TutorialOffer};
