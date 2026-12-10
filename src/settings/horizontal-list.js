// Keep native scrolling/focus; add ordinary-wheel and background mouse dragging.
class HorizontalListInput {
  constructor(element,{available=()=>true,motionQuery}={}) {
    this.element=element;this.doc=element.ownerDocument;this.win=this.doc.defaultView;this.available=available;this.motionQuery=motionQuery;this.listeners=[];this.press=null;this.suppressUntil=0;this.raf=null;this.motion=null;
    this.listen(element,"wheel",event=>this.wheel(event),{passive:false});
    this.listen(element,"pointerdown",event=>this.down(event),true);
    this.listen(this.doc,"pointermove",event=>this.move(event),true);
    this.listen(this.doc,"pointerup",event=>this.up(event),true);
    this.listen(this.doc,"pointercancel",event=>{if(this.press?.id===event.pointerId)this.cancel();},true);
    this.listen(element,"lostpointercapture",event=>{if(this.press?.id===event.pointerId)this.cancel();});
    this.listen(element,"click",event=>{if(this.now()<this.suppressUntil&&(event.detail>0||event.pointerType)){event.preventDefault();event.stopImmediatePropagation();}},true);
    this.listen(this.win,"blur",event=>{if(event.target===this.win)this.cancel();});
    this.listen(this.win,"resize",()=>this.cancel());
    this.listen(this.doc,"visibilitychange",()=>{if(this.doc.hidden)this.cancel();});
    for(const type of ["keydown","focusin"])this.listen(element,type,()=>this.stopMotion());
  }
  listen(target,type,handler,options) { target.addEventListener(type,handler,options);this.listeners.push(()=>target.removeEventListener(type,handler,options)); }
  now() { return this.win.performance.now(); }
  max() { return Math.max(0,this.element.scrollWidth-this.element.clientWidth); }
  scroll(left) { this.element.scrollLeft=Math.max(0,Math.min(this.max(),left)); }
  requestFrame() { this.raf=this.win.requestAnimationFrame(()=>this.tick()); }
  tick() {
    this.raf=null;const motion=this.motion;if(!motion)return;
    if(!this.available()){this.stopMotion();return;}
    if(this.motionQuery?.matches){this.finish();return;}
    const now=this.now(),dt=Math.max(0,Math.min(64,now-motion.last));motion.last=now;
    if(motion.kind==="wheel"){
      motion.target=Math.max(0,Math.min(this.max(),motion.target));
      const remaining=motion.target-motion.position;
      if(Math.abs(remaining)<.5){this.scroll(motion.target);this.stopMotion();return;}
      motion.position+=remaining*(1-Math.exp(-dt/55));this.scroll(motion.position);
    }else{
      const decay=Math.exp(-dt/220),next=motion.position+motion.velocity*220*(1-decay),bounded=Math.max(0,Math.min(this.max(),next));
      this.scroll(bounded);motion.position=bounded;motion.velocity*=decay;
      if(bounded!==next||Math.abs(motion.velocity)<.025){this.stopMotion();return;}
    }
    this.requestFrame();
  }
  stopMotion(settle=false) {
    const motion=this.motion;this.motion=null;
    if(this.raf!=null)this.win.cancelAnimationFrame(this.raf);this.raf=null;
    if(settle&&motion?.kind==="wheel")this.scroll(motion.target);
  }
  finish() { this.stopMotion(true); }
  wheel(event) {
    if(event.defaultPrevented||event.ctrlKey||event.metaKey||event.altKey||!this.available()||!(this.max()>0))return;
    const x=event.deltaX||0,y=event.deltaY||0,delta=Math.abs(x)>Math.abs(y)?x:y;
    if(!delta)return;
    const before=this.element.scrollLeft;if(delta>0?before>=this.max():before<=0)return;
    const unit=event.deltaMode===1?16:event.deltaMode===2?this.element.clientWidth:1;
    const target=Math.max(0,Math.min(this.max(),(this.motion?.kind==="wheel"?this.motion.target:before)+delta*unit));
    this.cancel();event.preventDefault();
    if(this.motionQuery?.matches||!this.win.requestAnimationFrame){this.scroll(target);return;}
    this.motion={kind:"wheel",target,position:before,last:this.now()};this.requestFrame();
  }
  down(event) {
    if(this.press||event.button!==0||event.isPrimary===false||event.buttons&34)return;
    this.stopMotion();this.suppressUntil=0;
    if(event.pointerType!=="mouse"||!this.available()||!(this.max()>0)||event.target.closest?.("button,input,select,textarea,a,summary,[contenteditable],[role=switch]"))return;
    const rect=this.element.getBoundingClientRect?.();
    // Leave the native horizontal scrollbar available for its own thumb drag.
    if(rect&&event.clientY>=rect.top+(this.element.clientTop||0)+this.element.clientHeight)return;
    this.press={id:event.pointerId,x:event.clientX,y:event.clientY,left:this.element.scrollLeft,active:false,samples:[{time:this.now(),left:this.element.scrollLeft}]};
  }
  sample(press) {
    const now=this.now();press.samples.push({time:now,left:this.element.scrollLeft});
    while(press.samples.length>1&&press.samples[0].time<now-100)press.samples.shift();
  }
  move(event) {
    const press=this.press;if(!press||press.id!==event.pointerId)return;
    if(!this.available()||!(event.buttons&1)||event.buttons&34){this.cancel();return;}
    const dx=event.clientX-press.x,dy=event.clientY-press.y;
    if(!press.active){
      if(Math.hypot(dx,dy)<6)return;
      if(Math.abs(dy)>Math.abs(dx)){this.cancel();return;}
      press.active=true;this.element.classList.add("is-dragging");
      try{this.element.setPointerCapture(press.id);}catch{}
    }
    event.preventDefault();this.scroll(press.left-dx);this.sample(press);
  }
  up(event) {
    const press=this.press;if(!press||press.id!==event.pointerId)return;let velocity=0;
    if(press.active&&event.button===0&&!(event.buttons&34)&&this.available()){
      event.preventDefault();this.scroll(press.left-(event.clientX-press.x));this.sample(press);
      const first=press.samples[0],last=press.samples.at(-1),dt=last.time-first.time;
      if(dt>=8)velocity=Math.max(-2.4,Math.min(2.4,(last.left-first.left)/dt));
    }
    this.cancel();
    if(Math.abs(velocity)>.05&&!this.motionQuery?.matches&&this.win.requestAnimationFrame){
      this.motion={kind:"inertia",velocity,position:this.element.scrollLeft,last:this.now()};this.requestFrame();
    }
  }
  cancel() {
    this.stopMotion();
    const press=this.press;this.press=null;this.element.classList.remove("is-dragging");
    if(press?.active)this.suppressUntil=this.now()+500;
    if(press&&this.element.hasPointerCapture?.(press.id)){try{this.element.releasePointerCapture(press.id);}catch{}}
  }
  destroy() { this.cancel();for(const remove of this.listeners)remove();this.listeners=[];this.suppressUntil=0; }
}
module.exports={HorizontalListInput};
