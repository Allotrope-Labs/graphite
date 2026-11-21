const { bboxOfStrokes } = require("../../engine/geometry");
const { distanceToInk,visualInk } = require("../../engine/stroke-selection");
const { StrokeLinkPreview } = require("./preview");
const { StrokeLinkNavigation } = require("./navigation");

const TAP_MAX_MS=250,DOUBLE_TAP_MS=350,TAP_DRIFT_PX=5,HIT_PX=6,HOVER_MS=450,HOVER_NOISE_PX=12;

class StrokeLinkController {
  constructor(view,svg) {
    this.view=view;this.doc=view.svg.ownerDocument;this.win=this.doc.defaultView;
    this.preview=new StrokeLinkPreview(this);this.navigation=new StrokeLinkNavigation(view,svg);
    this.contact=null;this.pending=null;this.hover=null;this.hoverTimer=null;this.closeTimer=null;
    this.menu=null;this.pointer=null;this.sourceBoxes=[];this.owners=new Map();
    this.sourceReferences=[];
    this.feedbackTimers=new Set();
  }
  sync() {
    const links=this.view.engine.links,source=links.all.flatMap(link=>links.sources(link).map(stroke=>({stroke,link})));
    const tags=this.view.engine.tags;
    for(const group of tags?.all||[])for(const stroke of tags.strokes(group))
      if(!source.some(item=>item.stroke.id===stroke.id))source.push({stroke,link:{id:`tag:${group.id}`,sourceStrokeIds:group.strokeIds,tagOnly:true}});
    const targets=links.all.flatMap(link=>links.targets(link));
    const references=[this.view.engine.document,this.view.engine.document.flashcards,this.view.flashcards?.revision,...links.all,...(tags?.all||[]),...source.map(item=>item.stroke).concat(targets)
      .flatMap(stroke=>[stroke,stroke.points,stroke.symbol,stroke.arrow,stroke.color])];
    if(references.length===this.sourceReferences.length&&references.every((value,i)=>value===this.sourceReferences[i]))return;
    this.sourceReferences=references;this.owners=new Map(source.map(item=>[item.stroke.id,item.link]));
    const groups=new Map();
    for(const {stroke,link}of source){const visible=this.view.flashcards?this.view.flashcards.exposed(stroke):stroke;if(!visible)continue;
      if(!groups.has(link.id))groups.set(link.id,{link,strokes:[]});groups.get(link.id).strokes.push(visible);}
    this.sourceBoxes=[...groups.values()].map(group=>({...group,box:bboxOfStrokes(group.strokes.map(visualInk))}));
    if(this.preview.linkId)this.hideHover();
    if(this.menu&&!this.semantic(this.menu.linkId)&&!this.view.tagPicker?.session)this.closeMenu();
    if(this.pending&&!this.semantic(this.pending.id))this.clearPending();
  }
  semantic(id) {
    if(!id?.startsWith("tag:"))return this.view.engine.links.get(id);
    const group=this.view.engine.tags?.get(id.slice(4));
    return group?{id,sourceStrokeIds:group.strokeIds,tagOnly:true}:null;
  }
  sourceBox(id) {
    const strokes=this.view.engine.links.resolve(this.semantic(id)?.sourceStrokeIds||[]);if(!strokes.length)return null;
    const box=bboxOfStrokes(strokes.map(visualInk)),v=this.view,rect=v.svg.getBoundingClientRect();
    return {left:rect.left+(box.minX-v.canvasOrigin.x)*v.zoom-3,right:rect.left+(box.maxX-v.canvasOrigin.x)*v.zoom+3,
      top:rect.top+(box.minY-v.canvasOrigin.y)*v.zoom-3,bottom:rect.top+(box.maxY-v.canvasOrigin.y)*v.zoom+3};
  }
  hit(event,extra=0) {return this.boxHit(event,HIT_PX+extra);}
  hoverHit(event,extra=0) {return this.boxHit(event,3+extra);}
  boxHit(event,padding) {
    const point=this.view.getPoint(event),pad=padding/this.view.zoom;
    if (this.view.flashcards?.occludes(point)) return null;
    let best=null,distance=Infinity;
    for(const {link,strokes,box}of this.sourceBoxes) {
      if(point.x<box.minX-pad||point.x>box.maxX+pad||point.y<box.minY-pad||point.y>box.maxY+pad)continue;
      // The whole source box is interactive; ink proximity only resolves overlaps.
      const d=Math.min(...strokes.map(stroke=>distanceToInk(point,stroke)));
      if(d<distance){distance=d;best=link;}
    }
    return best;
  }
  dismissForPan() {
    const active=Boolean(this.menu||this.view.tagPicker?.session);
    this.view.tagPicker?.close();this.closeMenu();this.contact=null;this.clearPending();this.hideHover();
    return active;
  }
  begin(event) {
    this.hideHover();this.navigation.cancel();
    if(this.view.toolHost?.mode||event.button!==0||(event.buttons&34)!==0||this.view.isPanPointer(event))return;
    const link=this.hit(event);
    const second=Boolean(link&&this.pending?.id===link.id&&this.win.performance.now()-this.pending.at<=DOUBLE_TAP_MS);
    this.clearPending();
    if(link)this.contact={id:link.id,pointerId:event.pointerId,x:event.clientX,y:event.clientY,started:this.win.performance.now(),second};
  }
  moveContact(event) {
    const contact=this.contact;if(!contact||contact.pointerId!==event.pointerId)return;
    if(this.view.isPanPointer(event)||(event.buttons&34)!==0||[...(event.getCoalescedEvents?.()||[]),event].some(sample=>Math.hypot(sample.clientX-contact.x,sample.clientY-contact.y)>TAP_DRIFT_PX)) {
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
      if(this.view.ready&&!this.view.drawing&&!this.view.toolHost?.mode&&this.sourceBoxes.some(group=>group.link.id===pending.id)) {
        if(!this.semantic(pending.id)?.tagOnly)this.navigation.navigate(pending.id);
        else for(const stroke of this.view.engine.links.resolve(this.semantic(pending.id)?.sourceStrokeIds||[])) {
          const path=this.view.strokePaths.get(stroke.id);path?.classList.add("graphite-tag-tap");
          const timer=this.win.setTimeout(()=>{path?.classList.remove("graphite-tag-tap");this.feedbackTimers.delete(timer);},200);
          this.feedbackTimers.add(timer);
        }
      }
    },DOUBLE_TAP_MS);
    return true;
  }
  clearPending() {if(this.pending)this.win.clearTimeout(this.pending.timer);this.pending=null;}
  hoverMove(event) {
    if(this.menu||this.view.drawing||this.view.panState||this.view.panInertia||this.view.zoomPreview||
      this.view.wheelScroll||this.navigation.motion||this.view.toolHost?.mode||this.view.alternativeButton.press||
      this.view.pieMenu?.isActive||this.view.tagPicker?.session||event.buttons||!this.view.ready||!['mouse','pen'].includes(event.pointerType)) {
      this.hideHover();return;
    }
    const point={x:event.clientX,y:event.clientY};
    if(this.preview.element?.contains(event.target)||this.preview.contains(point)) {this.cancelClose();return;}
    let link=this.hoverHit(event);
    if(!link&&this.hover&&this.hoverHit(event,3)?.id===this.hover.id)link=this.semantic(this.hover.id);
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
      const current=this.semantic(link.id),box=this.sourceBox(link.id);
      if(current&&box&&!this.view.drawing&&!this.view.toolHost?.mode&&this.hoverHit(event)?.id===link.id)this.preview.open(current,box);
    },HOVER_MS);
  }
  cancelClose() {if(this.closeTimer!==null)this.win.clearTimeout(this.closeTimer);this.closeTimer=null;}
  hideHover() {
    if(this.hoverTimer!==null)this.win.clearTimeout(this.hoverTimer);this.hoverTimer=null;
    this.cancelClose();this.hover=null;this.preview.close();
  }
  openMenu(id) {
    this.view.tagPicker?.close();
    this.clearPending();this.hideHover();this.closeMenu();
    this.navigation.clear();this.view.alternativeMenu?.close();
    const link=this.semantic(id),box=this.sourceBox(id);if(!link||!box)return;
    const element=this.doc.createElement("div");element.className="graphite-alternative-menu graphite-link-menu";
    element.setAttribute("role","menu");element.setAttribute("aria-label","Редактирование ссылок и тегов");
    const tagged=this.view.engine.tags?.selection(link.sourceStrokeIds).length;
    const actions=[...(tagged?[["tags","Изменить теги…"],["remove-tags","Удалить все теги"]]:[]),
      ...(!link.tagOnly?[["append","Дополнить ссылку"],["remove","Удалить ссылку"]]:[])];
    const buttons=actions.map(([action,label])=>{
      const button=this.doc.createElement("button");button.className="graphite-alternative-slot";
      button.setAttribute("type","button");button.setAttribute("role","menuitem");button.textContent=label;
      element.appendChild(button);return {element:button,action};
    });
    this.doc.body.appendChild(element);this.menu={element,buttons,linkId:id,sourceIds:[...link.sourceStrokeIds]};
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
    const link=this.semantic(id)||(this.menu?.linkId===id?{id,sourceStrokeIds:this.menu.sourceIds,tagOnly:true}:null);if(!link)return;
    if(action==='tags'){this.view.tagPicker.open(link.sourceStrokeIds,{parent:this.menu.element});return;}
    this.view.tagPicker?.close();this.closeMenu();
    this.view.cancelPreviewWork();
    if(action==='append')this.view.activateTool("stroke-link",{sourceIds:link.sourceStrokeIds,linkId:id});
    else if(action==='remove-tags'?this.view.engine.tags.remove(link.sourceStrokeIds):this.view.engine.links.remove(id)){this.view.renderAll();this.view.markDirty();this.view.saveNow();}
    this.view.scrollEl.focus?.({preventScroll:true});
  }
  keyDown(event) {
    if(!this.menu)return false;
    if(event.code==='Escape'){event.preventDefault();event.stopPropagation?.();this.closeMenu();this.view.scrollEl.focus?.({preventScroll:true});return true;}
    const buttons=this.menu.buttons.map(item=>item.element),index=buttons.indexOf(this.doc.activeElement);
    if(event.code==='ArrowDown'||event.code==='ArrowUp') {
      event.preventDefault();buttons[(index+(event.code==='ArrowDown'?1:buttons.length-1))%buttons.length].focus();return true;
    }
    if(event.code==='Enter'){event.preventDefault();this.selectAction(this.menu.buttons[Math.max(0,index)].action,this.menu.linkId);return true;}
    return false;
  }
  reset() {
    for(const timer of this.feedbackTimers)this.win.clearTimeout(timer);this.feedbackTimers.clear();
    for(const path of this.view.strokePaths.values())path.classList.remove("graphite-tag-tap");
    this.contact=null;this.clearPending();this.hideHover();this.closeMenu();this.navigation.clear();
    const pointer=this.pointer;this.pointer=null;
    if(pointer?.capture?.hasPointerCapture?.(pointer.id))pointer.capture.releasePointerCapture(pointer.id);
  }
  destroy(){this.reset();this.sourceBoxes=[];this.sourceReferences=[];this.owners.clear();}
}

module.exports={StrokeLinkController,TAP_MAX_MS,DOUBLE_TAP_MS,TAP_DRIFT_PX,HOVER_MS,HOVER_NOISE_PX};
