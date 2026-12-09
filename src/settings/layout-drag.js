const { createPieIcon } = require("../pie-menu-icons");

class LayoutDrag {
  constructor(editor) { this.editor=editor;this.modal=editor.modal;this.doc=this.modal.ownerDoc;this.win=this.modal.ownerWin;this.listeners=[]; }
  bind(slots) {
    this.unbind();this.slots=slots;
    for(const [index,slot]of slots.entries()){
      this.listen(slot,"pointerdown",event=>this.down(event,index));this.listen(slot,"pointermove",event=>this.move(event));this.listen(slot,"pointerup",event=>this.up(event));
      for(const type of ["pointercancel","lostpointercapture"])this.listen(slot,type,event=>{if(this.press?.id===event.pointerId)this.cancel();});
      this.listen(slot,"click",event=>{if(this.suppress){event.preventDefault();event.stopImmediatePropagation?.();this.suppress=false;return;}this.editor.select(index);});
      this.listen(slot,"keydown",event=>{
        if(event.key==="Enter"||event.key===" "){event.preventDefault();this.editor.select(index);}
        else if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Home","End"].includes(event.key)){event.preventDefault();const next=event.key==="Home"?0:event.key==="End"?slots.length-1:(index+slots.length+(["ArrowLeft","ArrowUp"].includes(event.key)?-1:1))%slots.length;this.editor.select(next);this.slots[next].focus({preventScroll:true});}
      });
    }
  }
  listen(el,type,fn) { el.addEventListener(type,fn);this.listeners.push(()=>el.removeEventListener(type,fn)); }
  down(event,index) {
    if(this.press||this.modal.closed||this.modal.store.readOnly||event.button!==0||event.isPrimary===false||event.buttons&34)return;
    this.finishMotion();
    this.suppress=false;this.win.clearTimeout(this.suppressTimer);this.editor.select(index);this.press={id:event.pointerId,index,x:event.clientX,y:event.clientY,button:this.slots[index],target:-1,active:false};this.editor.draft.drag=this.press;
    try{this.press.button.setPointerCapture(event.pointerId);}catch{}
  }
  move(event) {
    const press=this.press;if(!press||press.id!==event.pointerId)return;if(event.buttons&34){this.cancel();return;}
    if(!press.active&&Math.hypot(event.clientX-press.x,event.clientY-press.y)<6)return;
    event.preventDefault();
    if(!press.active){
      press.active=true;press.button.classList.add("is-drag-source");
      const ghost=this.ghost=this.doc.createElement("div"),id=this.editor.ids()[press.index],action=this.editor.actions().find(([key])=>key===id)?.[1];
      ghost.className="graphite-layout-ghost";ghost.setAttribute("aria-hidden","true");
      ghost.appendChild(createPieIcon(this.doc,action?{...action,settingId:id==="stroke-width"?"width":action.settingId}:{icon:"circle-dashed"},this.modal.setIcon));
      this.modal.overlayHost.appendChild(ghost);this.modal.announce(`Перенос: ${this.editor.label(press.index)}. Наведите на другой слот для обмена.`);
    }
    this.point={x:event.clientX,y:event.clientY};
    const target=this.doc.elementFromPoint?.(event.clientX,event.clientY),index=this.slots.findIndex(slot=>slot.contains(target));
    press.target=index===press.index?-1:index;
    this.slots.forEach((slot,i)=>slot.classList.toggle("is-drop-target",i===press.target));
    this.ghost.classList.toggle("is-invalid",press.target<0);
    this.editor.dropHint.textContent=press.target>=0?`Обменять «${this.editor.label(press.index)}» и «${this.editor.label(press.target)}»` : "Отпустите вне слотов, чтобы отменить";
    if(this.raf==null){if(this.win.requestAnimationFrame)this.raf=this.win.requestAnimationFrame(()=>this.paint());else this.paint();}
  }
  paint() { this.raf=null;if(this.ghost&&this.point)this.ghost.style.transform=`translate3d(${this.point.x+14}px,${this.point.y+14}px,0)`; }
  up(event) {
    if(this.press?.id!==event.pointerId)return;this.move(event);const press=this.press;if(!press)return;const swap=press.active&&press.target>=0;
    if(press.active){if(this.raf!=null)this.win.cancelAnimationFrame?.(this.raf);this.paint();}
    const returning=press.active&&!this.modal.motionQuery.matches?this.ghost:null,from=returning?.style.transform;
    if(press.active){event.preventDefault();this.suppress=true;this.suppressTimer=this.win.setTimeout(()=>{this.suppress=false;},500);}
    this.cancel();if(swap&&!this.modal.store.readOnly&&!this.modal.closed)this.editor.swap(press.index,press.target);
    if(returning?.animate){const box=press.button.getBoundingClientRect();this.returning=returning;this.modal.overlayHost.appendChild(returning);this.returnAnimation=returning.animate([{transform:from,opacity:1},{transform:swap?from:`translate3d(${box.left+box.width/2}px,${box.top+box.height/2}px,0)`,opacity:0}],{duration:swap?100:120,easing:"ease-out"});this.returnAnimation.onfinish=()=>this.finishMotion();}
  }
  finishMotion() { this.returnAnimation?.cancel();this.returnAnimation=null;this.returning?.remove();this.returning=null; }
  cancel() {
    this.finishMotion();
    const press=this.press;this.press=null;this.editor.draft.drag=null;
    if(this.raf!=null)this.win.cancelAnimationFrame?.(this.raf);this.raf=null;this.ghost?.remove();this.ghost=null;
    for(const slot of this.slots||[])slot.classList.remove("is-drag-source","is-drop-target");
    this.editor.dropHint.textContent="Перетащите действие на другой слот или используйте кнопки обмена.";
    if(press?.button.hasPointerCapture?.(press.id))press.button.releasePointerCapture(press.id);
  }
  unbind() { this.cancel();for(const remove of this.listeners)remove();this.listeners=[]; }
  destroy() { this.unbind();this.win.clearTimeout(this.suppressTimer); }
}
module.exports={LayoutDrag};
