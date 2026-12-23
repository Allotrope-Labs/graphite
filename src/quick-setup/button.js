const { tr } = require("../../engine/i18n");
const {HudButtonInput}=require('../hud-button-input');
const {playMenuPageTransition,finishMenuPageTransition}=require('../menu-motion');

function available(view) {
  return !!(view.ready && !view.closing && view.file && view.file===view.loadedFile && view.documentLoaded &&
    view.plugin.settings.onboardingState==='completed' && view.plugin.settings.quickSetupEnabled && !view.plugin.unloading &&
    view.plugin.settings.tutorialOffer!=='pending' && view.plugin.settings.tutorialOffer!=='waiting' &&
    !view.session?.readOnly && !view.session?.conflict && !view.storageBusy && !view.setupScreen && !view.tutorialOffer && !view.plugin.settingsStore?.readOnly &&
    !view.plugin.settingsInputGates?.has(view.svg?.ownerDocument) &&
    !view.splashScreen?.blocksInput && !view.splashInputGate?.blocked);
}
function syncButton(view,animate,ui) {
  const old=view.quickButton,tip=view.plugin.onboardingCoordinator?.quickTip;
  if(!available(view)){
    if(view.quickSetup && !view.quickSetup.saving)view.quickSetup.close();
    if(!old || old.leaving)return;
    old.cancelTip?.();
    if(!animate)return old.destroy();
    old.leaving=true;old.element.inert=true;
    playMenuPageTransition(view,old.element,[{element:old.element,keyframes:[{opacity:1,scale:1},{opacity:0,scale:.84}]}],old.destroy);
    return;
  }
  if(old && !old.leaving)return tip?.sync(view,old);
  old?.destroy();
  const element=view.hudEl.createEl('button',{cls:'graphite-hud-button graphite-quick-button'});
  element.type='button';element.dataset.graphiteUi='true';element.setAttribute('aria-haspopup','dialog');
  ui.setIcon(element.createSpan(),'sliders-horizontal');element.createSpan({text:tr("Быстрая настройка", "Quick setup")});
  const input=new HudButtonInput(element,{
    enabled:()=>available(view) && !view.inputBlocked() && !view.settingsContactBusy() && !view.toolHost?.busy,
    activate:()=>{
      view.quickButton?.cancelTip?.();
      view.onWindowBlur();view.filePicker?.close(false);
      const {QuickSetup}=require('./modal');view.quickSetup=new QuickSetup(view,ui);
    }
  });
  const destroy=()=>{
    if(view.quickButton?.element!==element)return;
    view.quickButton.cancelTip?.();view.quickButton=null;finishMenuPageTransition(element);input.destroy();element.remove();
  };
  view.quickButton={element,input,destroy};
  tip?.sync(view,view.quickButton);
  playMenuPageTransition(view,element,[{element,keyframes:[{opacity:0,translate:'0 6px'},{opacity:1,translate:'0 0'}]}],()=>{});
}
module.exports={available,syncButton};
