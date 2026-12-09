// Decorative scrollbars over real DOM scrolling, with a keyboard-scrollable region.
class SettingsScrollRegion {
  constructor(element,{label}={}) {
    this.element=element;this.doc=element.ownerDocument;this.win=this.doc.defaultView;this.listeners=[];
    element.classList.add("graphite-scroll-region");if(label){element.setAttribute("aria-label",label);element.tabIndex=0;}
    this.frame=this.doc.createElement("div");this.frame.className="graphite-scroll-frame";element.parentNode.insertBefore(this.frame,element);this.frame.appendChild(element);
    this.track=this.doc.createElement("div");this.track.className="graphite-scroll-track";this.track.setAttribute("aria-hidden","true");this.thumb=this.doc.createElement("div");this.thumb.className="graphite-scroll-thumb";this.track.appendChild(this.thumb);this.frame.appendChild(this.track);
    this.listen(element,"scroll",()=>this.schedule());this.listen(this.win,"resize",()=>this.schedule());
    this.listen(this.track,"pointerdown",event=>{if(event.button!==0||event.isPrimary===false||this.press)return;event.preventDefault();const rect=this.track.getBoundingClientRect();this.press={id:event.pointerId,start:event.clientY,top:element.scrollTop,grab:event.target===this.thumb?event.clientY-this.thumb.getBoundingClientRect().top:this.thumbSize/2};try{this.track.setPointerCapture(event.pointerId);}catch{}this.drag(event,rect);});
    this.listen(this.track,"pointermove",event=>{if(this.press?.id===event.pointerId)this.drag(event);});
    for(const type of ["pointerup","pointercancel","lostpointercapture"])this.listen(this.track,type,event=>{if(this.press?.id===event.pointerId)this.release();});
    this.listen(this.win,"blur",()=>this.release());
    this.resize=this.win.ResizeObserver?new this.win.ResizeObserver(()=>this.schedule()):null;this.resize?.observe(element);this.resize?.observe(this.frame);
    this.mutation=this.win.MutationObserver?new this.win.MutationObserver(()=>this.schedule()):null;this.mutation?.observe(element,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["hidden","open"]});this.schedule();
  }
  listen(target,type,handler) { target.addEventListener?.(type,handler);this.listeners.push(()=>target.removeEventListener?.(type,handler)); }
  schedule() { if(this.raf!=null||this.destroyed)return;if(!this.win.requestAnimationFrame){this.refresh();return;}this.raf=this.win.requestAnimationFrame(()=>{this.raf=null;this.refresh();}); }
  refresh() {
    const el=this.element,height=el.clientHeight,total=el.scrollHeight;if(!height||!total){this.track.hidden=true;return;}
    this.track.hidden=total<=height+1;this.max=total-height;this.length=Math.max(0,this.frame.clientHeight-8);this.thumbSize=Math.min(this.length,Math.max(28,this.length*height/total));this.travel=this.length-this.thumbSize;
    this.thumb.style.height=`${this.thumbSize}px`;this.thumb.style.transform=`translateY(${this.max>0?Math.max(0,Math.min(this.max,el.scrollTop))/this.max*this.travel:0}px)`;
  }
  drag(event,rect=this.track.getBoundingClientRect()) { if(!this.press||!this.travel)return;this.element.scrollTop=Math.max(0,Math.min(this.max,(event.clientY-rect.top-this.press.grab)/this.travel*this.max));this.refresh(); }
  release() { const press=this.press;this.press=null;if(press&&this.track.hasPointerCapture?.(press.id))this.track.releasePointerCapture(press.id); }
  destroy() { this.destroyed=true;this.release();if(this.raf!=null)this.win.cancelAnimationFrame(this.raf);this.resize?.disconnect();this.mutation?.disconnect();for(const remove of this.listeners)remove();this.track.remove(); }
}
module.exports={SettingsScrollRegion};
