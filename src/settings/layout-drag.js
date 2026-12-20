const { tr } = require("../../engine/i18n");
const { createPieIcon } = require("../pie-menu-icons");
const { LayoutReorder } = require("./layout-reorder");
const { playMenuPageTransition, finishMenuPageTransition } = require("../menu-motion");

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
    this.editor.finishReorder();this.editor.draft.preview.finishMotion?.();
    this.suppress=false;this.win.clearTimeout(this.suppressTimer);this.editor.select(index);this.press={id:event.pointerId,index,x:event.clientX,y:event.clientY,button:this.slots[index],target:-1,active:false};this.editor.draft.drag=this.press;
    try{this.press.button.setPointerCapture(event.pointerId);}catch{}
  }
  move(event) {
    const press=this.press;if(!press||press.id!==event.pointerId)return;if(event.buttons&34){this.cancel();return;}
    if(!press.active&&Math.hypot(event.clientX-press.x,event.clientY-press.y)<6)return;
    event.preventDefault();
    if(!press.active){
      const origin=this.iconBox(press.index);
      press.active=true;press.button.classList.add("is-drag-source");
      this.visual=new LayoutReorder(this.editor,press.index);
      const ghost=this.ghost=this.doc.createElement("div"),id=this.editor.ids()[press.index],action=this.editor.actions().find(([key])=>key===id)?.[1];
      ghost.className="graphite-layout-ghost";ghost.setAttribute("aria-hidden","true");
      const surface=this.doc.createElement("div");surface.className="graphite-layout-ghost-surface";ghost.appendChild(surface);
      surface.appendChild(createPieIcon(this.doc,action?{...action,settingId:id==="stroke-width"?"width":action.settingId}:{icon:"circle-dashed"},this.modal.setIcon));
      this.modal.overlayHost.appendChild(ghost);this.modal.announce(tr("Перенос: {0}. Наведите на другой слот для обмена.", "Moving {0}. Hover over another slot to swap them.", this.editor.label(press.index)));
      ghost.classList.add("is-lifting");
      playMenuPageTransition(this.modal,ghost,[{element:surface,keyframes:[
        {transform:`translate(${origin.x-event.clientX}px, ${origin.y-event.clientY}px) scale(.55)`,opacity:.45},
        {transform:"translate(0px, 0px) scale(1.12)",opacity:1,offset:.65},
        {transform:"translate(0px, 0px) scale(1)",opacity:1}
      ]}],()=>ghost.classList.remove("is-lifting"));
    }
    this.point={x:event.clientX,y:event.clientY};
    const target=this.doc.elementFromPoint?.(event.clientX,event.clientY),index=this.slots.findIndex(slot=>slot.contains(target));
    press.target=index===press.index?-1:index;
    this.visual.hover(press.target);
    this.slots.forEach((slot,i)=>slot.classList.toggle("is-drop-target",i===press.target));
    this.ghost.classList.toggle("is-invalid",press.target<0);
    this.editor.dropHint.textContent=press.target>=0?tr("Обменять «{0}» и «{1}»", "Swap “{0}” and “{1}”", this.editor.label(press.index), this.editor.label(press.target)) : tr("Отпустите вне слотов, чтобы отменить", "Release outside the slots to cancel");
    if(this.raf==null){if(this.win.requestAnimationFrame)this.raf=this.win.requestAnimationFrame(()=>this.paint());else this.paint();}
  }
  paint() { this.raf=null;if(this.ghost&&this.point)this.ghost.style.transform=`translate3d(${this.point.x-22}px,${this.point.y-22}px,0)`; }
  up(event) {
    if(this.press?.id!==event.pointerId)return;this.move(event);const press=this.press;if(!press)return;const swap=press.active&&press.target>=0;
    if(press.active){if(this.raf!=null)this.win.cancelAnimationFrame?.(this.raf);this.paint();}
    const returning=press.active&&!this.modal.motionQuery.matches?this.ghost:null,from=returning?.style.transform,visual=this.visual;this.visual=null;
    const surface=returning?.firstChild,painted=surface&&this.win.getComputedStyle?.(surface),lift=painted?{transform:painted.transform,opacity:painted.opacity}:null;
    if(press.active){event.preventDefault();this.suppress=true;this.suppressTimer=this.win.setTimeout(()=>{this.suppress=false;},500);}
    this.cancel();if(swap&&!this.modal.store.readOnly&&!this.modal.closed)this.editor.swap(press.index,press.target,{visual,dragged:true});
    else if(visual){visual.hover(-1);visual.land(press.index);}
    if(returning?.animate){
      const index=swap?press.target:press.index,box=this.iconBox(index);this.returning=returning;this.returnVisual=swap?null:visual;
      this.modal.overlayHost.appendChild(returning);
      const effects=[{element:returning,keyframes:[{transform:from,opacity:1},{transform:`translate3d(${box.x-22}px,${box.y-22}px,0) scale(.6)`,opacity:0}]}];
      if(lift)effects.push({element:surface,keyframes:[lift,{transform:"none",opacity:1}]});
      playMenuPageTransition(this.modal,returning,effects,()=>{returning.remove();if(this.returning===returning){this.returning=null;this.returnVisual?.destroy();this.returnVisual=null;}});
    }else if(!swap)visual?.destroy();
  }
  iconBox(index) {
    const preview=this.editor.draft.preview,icon=preview.contents?.[index]?.querySelector(".graphite-pie-icon")||preview.slots[index].querySelector("svg")||preview.slots[index],box=icon.getBoundingClientRect?.();
    const content=!this.editor.isPie&&preview.contents?.[index]?.getBoundingClientRect?.(),slot=!this.editor.isPie&&preview.slots[index].getBoundingClientRect?.();
    return box?{x:box.left+box.width/2-(content&&slot?content.left-slot.left:0),y:box.top+box.height/2-(content&&slot?content.top-slot.top:0)}:{x:this.press?.x||0,y:this.press?.y||0};
  }
  finishMotion() { if(this.ghost)finishMenuPageTransition(this.ghost);if(this.returning)finishMenuPageTransition(this.returning);this.returning?.remove();this.returning=null;this.returnVisual?.destroy();this.returnVisual=null; }
  cancel() {
    this.finishMotion();
    const press=this.press;this.press=null;this.editor.draft.drag=null;
    this.visual?.destroy();this.visual=null;
    if(this.raf!=null)this.win.cancelAnimationFrame?.(this.raf);this.raf=null;this.ghost?.remove();this.ghost=null;
    for(const slot of this.slots||[])slot.classList.remove("is-drag-source","is-drop-target");
    this.editor.dropHint.textContent=tr("Перетащите действие на другой слот или используйте кнопки перемещения.", "Drag an action to another slot or use the arrow buttons to move it.");
    if(press?.button.hasPointerCapture?.(press.id))press.button.releasePointerCapture(press.id);
  }
  unbind() { this.cancel();for(const remove of this.listeners)remove();this.listeners=[]; }
  destroy() { this.unbind();this.win.clearTimeout(this.suppressTimer); }
}
module.exports={LayoutDrag};
