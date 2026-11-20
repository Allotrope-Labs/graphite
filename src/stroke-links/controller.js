const { bboxOfStrokes } = require("../../engine/geometry");
const { StrokeSpatialIndex,distanceToInk,visualInk } = require("../../engine/stroke-selection");
const { StrokeLinkPreview } = require("./preview");
const { StrokeLinkNavigation } = require("./navigation");

const TAP_MAX_MS=250,DOUBLE_TAP_MS=350,TAP_DRIFT_PX=5,HIT_PX=6,HOVER_MS=450,HOVER_NOISE_PX=12;

class StrokeLinkController {
  constructor(view,svg) {
    this.view=view;this.doc=view.svg.ownerDocument;this.win=this.doc.defaultView;
    this.preview=new StrokeLinkPreview(this);this.navigation=new StrokeLinkNavigation(view,svg);
    this.contact=null;this.pending=null;this.hover=null;this.hoverTimer=null;this.closeTimer=null;
    this.menu=null;this.pointer=null;this.index=null;this.owners=new Map();
    this.indexReferences=[];
  }
  sync() {
    const links=this.view.engine.links,source=links.all.flatMap(link=>links.sources(link).map(stroke=>({stroke,link})));
    const targets=links.all.flatMap(link=>links.targets(link));
    const references=[this.view.engine.document,...links.all,...source.map(item=>item.stroke).concat(targets)
      .flatMap(stroke=>[stroke,stroke.points,stroke.symbol,stroke.arrow,stroke.color])];
    if(references.length===this.indexReferences.length&&references.every((value,i)=>value===this.indexReferences[i]))return;
    this.indexReferences=references;this.owners=new Map(source.map(item=>[item.stroke.id,item.link]));
    this.index=new StrokeSpatialIndex(source.map(item=>item.stroke));
    if(this.preview.linkId)this.hideHover();
    if(this.menu&&!links.get(this.menu.linkId))this.closeMenu();
    if(this.pending&&!links.get(this.pending.id))this.clearPending();
  }
  sourceBox(id) {
    const strokes=this.view.engine.links.sources(this.view.engine.links.get(id));if(!strokes.length)return null;
    const box=bboxOfStrokes(strokes.map(visualInk)),v=this.view,rect=v.svg.getBoundingClientRect();
    return {left:rect.left+(box.minX-v.canvasOrigin.x)*v.zoom-3,right:rect.left+(box.maxX-v.canvasOrigin.x)*v.zoom+3,
      top:rect.top+(box.minY-v.canvasOrigin.y)*v.zoom-3,bottom:rect.top+(box.maxY-v.canvasOrigin.y)*v.zoom+3};
  }
  hit(event,extra=0) {
    const p=this.view.getPoint(event),radius=(HIT_PX+extra)/this.view.zoom;
    const candidates=this.index?.query({minX:p.x,minY:p.y,maxX:p.x,maxY:p.y},radius)||[];
    let best=null,distance=radius;
    for(const stroke of candidates){const d=distanceToInk(p,stroke);if(d<=distance){distance=d;best=this.owners.get(stroke.id);}}
    return best;
  }
  begin(event) {
    this.hideHover();this.navigation.cancel();
    if(this.view.toolHost?.mode||event.button!==0||(event.buttons&32)!==0)return;
    const link=this.hit(event);
    const second=Boolean(link&&this.pending?.id===link.id&&this.win.performance.now()-this.pending.at<=DOUBLE_TAP_MS);
    this.clearPending();
    if(link)this.contact={id:link.id,pointerId:event.pointerId,x:event.clientX,y:event.clientY,started:this.win.performance.now(),second};
  }
  moveContact(event) {
    const contact=this.contact;if(!contact||contact.pointerId!==event.pointerId)return;
    if([...(event.getCoalescedEvents?.()||[]),event].some(sample=>Math.hypot(sample.clientX-contact.x,sample.clientY-contact.y)>TAP_DRIFT_PX)) {
      this.contact=null;this.clearPending();
    }
  }
  finishContact(event) {
    this.moveContact(event);
    const contact=this.contact;this.contact=null;
    if(!contact||event.type!=="pointerup"||contact.pointerId!==event.pointerId||
      this.win.performance.now()-contact.started>TAP_MAX_MS||this.hit(event)?.id!==contact.id)return false;
    if(contact.second){this.openMenu(contact.id);return true;}
    const pending=this.pending={id:contact.id,at:this.win.performance.now(),timer:null};
    pending.timer=this.win.setTimeout(()=>{
      if(this.pending!==pending)return;this.pending=null;
      if(this.view.ready&&!this.view.drawing&&!this.view.toolHost?.mode)this.navigation.navigate(pending.id);
    },DOUBLE_TAP_MS);
    return true;
  }
  clearPending() {if(this.pending)this.win.clearTimeout(this.pending.timer);this.pending=null;}
  hoverMove(event) {
    if(this.menu||this.view.drawing||this.view.panState||this.view.panInertia||this.view.zoomPreview||
      this.view.wheelScroll||this.navigation.motion||this.view.toolHost?.mode||this.view.alternativeButton.press||
      this.view.pieMenu?.isActive||event.buttons||!this.view.ready||!['mouse','pen'].includes(event.pointerType)) {
      this.hideHover();return;
    }
    const point={x:event.clientX,y:event.clientY};
    if(this.preview.element?.contains(event.target)||this.preview.contains(point)) {this.cancelClose();return;}
    let link=this.hit(event);
    if(!link&&this.hover&&this.hit(event,3)?.id===this.hover.id)link=this.view.engine.links.get(this.hover.id);
    if(this.preview.linkId) {
      if(link?.id===this.preview.linkId){this.cancelClose();return;}
      if(this.closeTimer===null)this.closeTimer=this.win.setTimeout(()=>{this.closeTimer=null;this.hideHover();},140);
      return;
    }
    if(!link){this.hideHover();return;}
    if(this.hover?.id===link.id&&Math.hypot(point.x-this.hover.x,point.y-this.hover.y)<=HOVER_NOISE_PX)return;
    this.hideHover();this.hover={id:link.id,...point};
    this.hoverTimer=this.win.setTimeout(()=>{
      this.hoverTimer=null;
      const current=this.view.engine.links.get(link.id),box=this.sourceBox(link.id);
      if(current&&box&&!this.view.drawing&&!this.view.toolHost?.mode)this.preview.open(current,box);
    },HOVER_MS);
  }
  cancelClose() {if(this.closeTimer!==null)this.win.clearTimeout(this.closeTimer);this.closeTimer=null;}
  hideHover() {
    if(this.hoverTimer!==null)this.win.clearTimeout(this.hoverTimer);this.hoverTimer=null;
    this.cancelClose();this.hover=null;this.preview.close();
  }
  openMenu(id) {
    this.clearPending();this.hideHover();this.closeMenu();
    this.navigation.clear();this.view.alternativeMenu?.close();
    const link=this.view.engine.links.get(id),box=this.sourceBox(id);if(!link||!box)return;
    const element=this.doc.createElement("div");element.className="graphite-alternative-menu graphite-link-menu";
    element.setAttribute("role","menu");element.setAttribute("aria-label","Редактирование ссылки");
    const buttons=[['append','Дополнить ссылку'],['remove','Удалить ссылку']].map(([action,label])=>{
      const button=this.doc.createElement("button");button.className="graphite-alternative-slot";
      button.setAttribute("type","button");button.setAttribute("role","menuitem");button.textContent=label;
      element.appendChild(button);return {element:button,action};
    });
    this.doc.body.appendChild(element);this.menu={element,buttons,linkId:id};
    const viewport=this.view.scrollEl.getBoundingClientRect(),rect=element.getBoundingClientRect();
    element.style.left=`${Math.max(viewport.left+8,Math.min(viewport.right-(rect.width||216)-8,box.right+6))}px`;
    element.style.top=`${Math.max(viewport.top+8,Math.min(viewport.bottom-(rect.height||80)-8,box.bottom))}px`;
    buttons[0].element.focus?.({preventScroll:true});
  }
  closeMenu() {this.menu?.element.remove();this.menu=null;}
  menuPointer(event) {
    if(this.pointer) {
      if(event.pointerId!==this.pointer.id)return false;
      event.preventDefault();event.stopPropagation?.();
      if(['pointerup','pointercancel','lostpointercapture'].includes(event.type)) {
        const press=this.pointer;this.pointer=null;
        const action=event.type==="pointerup"&&press.button?.element.contains(event.target)&&
          Math.hypot(event.clientX-press.x,event.clientY-press.y)<=8?press.button.action:null;
        if(press.capture?.hasPointerCapture?.(press.id))press.capture.releasePointerCapture(press.id);
        if(action)this.selectAction(action,press.linkId);
      }
      return true;
    }
    if(!this.menu||event.type!=="pointerdown"||event.button!==0||event.isPrimary===false)return false;
    event.preventDefault();event.stopPropagation?.();
    const button=this.menu.buttons.find(item=>item.element.contains(event.target));
    this.pointer={id:event.pointerId,button,linkId:this.menu.linkId,x:event.clientX,y:event.clientY};
    if(!this.menu.element.contains(event.target))this.closeMenu();
    try {event.target?.setPointerCapture(event.pointerId);this.pointer.capture=event.target;}catch{}
    return true;
  }
  selectAction(action,id) {
    this.closeMenu();const link=this.view.engine.links.get(id);if(!link)return;
    this.view.cancelPreviewWork();
    if(action==='append')this.view.activateTool("stroke-link",{sourceIds:link.sourceStrokeIds,linkId:id});
    else if(this.view.engine.links.remove(id)){this.view.renderAll();this.view.markDirty();this.view.saveNow();}
    this.view.scrollEl.focus?.({preventScroll:true});
  }
  keyDown(event) {
    if(!this.menu)return false;
    if(event.code==='Escape'){event.preventDefault();event.stopPropagation?.();this.closeMenu();this.view.scrollEl.focus?.({preventScroll:true});return true;}
    const buttons=this.menu.buttons.map(item=>item.element),index=buttons.indexOf(this.doc.activeElement);
    if(event.code==='ArrowDown'||event.code==='ArrowUp') {
      event.preventDefault();buttons[(index+(event.code==='ArrowDown'?1:buttons.length-1))%buttons.length].focus();return true;
    }
    if(event.code==='Enter'||event.code==='Space'){event.preventDefault();this.selectAction(this.menu.buttons[Math.max(0,index)].action,this.menu.linkId);return true;}
    return false;
  }
  reset() {
    this.contact=null;this.clearPending();this.hideHover();this.closeMenu();this.navigation.clear();
    const pointer=this.pointer;this.pointer=null;
    if(pointer?.capture?.hasPointerCapture?.(pointer.id))pointer.capture.releasePointerCapture(pointer.id);
  }
  destroy(){this.reset();this.index=null;this.owners.clear();}
}

module.exports={StrokeLinkController,TAP_MAX_MS,DOUBLE_TAP_MS,TAP_DRIFT_PX,HOVER_MS,HOVER_NOISE_PX};
