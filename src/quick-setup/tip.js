const { tr } = require("../../engine/i18n");
const {vaultLocalStorage}=require('../settings/storage');
const {playMenuEntrance,finishMenuEntrance}=require('../menu-motion');

// The views resumed at the end of onboarding already count as open. A real
// unload (even followed by opening the same file) ends their exemption.
class QuickSetupTip {
  constructor(app){
    this.storage=vaultLocalStorage(app,'graphite-files:quick-setup-tip:v1');
    this.resumed=new WeakMap();this.writes=Promise.resolve();this.pending=false;
  }
  async initialize(){
    try{this.pending=(await this.storage.read())===true;}catch{/* Optional device-local hint. */}
  }
  setPending(pending){
    if(this.pending===pending)return;
    this.pending=pending;
    this.writes=this.writes.then(()=>this.storage.write(pending||null)).catch(()=>{});
  }
  eligible(view){
    return this.pending && this.resumed.get(view)!==view.file && view.app.workspace.activeLeaf===view.leaf && !view.inputBlocked();
  }
  sync(view,button){
    if(!this.eligible(view) || button.cancelTip)return;
    const element=button.element,doc=element.ownerDocument,win=doc.defaultView;
    const frame=win.requestAnimationFrame(()=>{
      button.cancelTip=null;
      if(!this.eligible(view) || view.quickButton!==button || button.leaving || element.ownerDocument!==doc ||
        !element.getClientRects().length || doc.hidden || !require('./button').available(view))return;
      const tip=view.hudEl.createDiv({cls:'graphite-quick-tip'});
      tip.setAttribute('role','status');
      tip.createEl('strong',{text:tr("Быстрая настройка", "Quick setup")});
      tip.createSpan({text:tr("Здесь можно менять основные настройки, пока не подберёте удобное управление.", "Try a few strokes, then come back here to fine-tune the controls until they feel just right.")});
      element.classList.add('is-pointed');
      const dismiss=button.cancelTip=()=>{
        doc.removeEventListener('pointerdown',dismiss,true);doc.removeEventListener('keydown',dismiss,true);
        finishMenuEntrance(tip);tip.remove();element.classList.remove('is-pointed');button.cancelTip=null;
      };
      doc.addEventListener('pointerdown',dismiss,true);doc.addEventListener('keydown',dismiss,true);
      this.setPending(false);playMenuEntrance(view,tip);
    });
    button.cancelTip=()=>{win.cancelAnimationFrame(frame);button.cancelTip=null;};
  }
}
module.exports={QuickSetupTip};
