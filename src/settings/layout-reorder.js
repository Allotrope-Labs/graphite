const { createPieIcon } = require("../pie-menu-icons");
const { playMenuPageTransition, finishMenuPageTransition } = require("../menu-motion");
const NS="http://www.w3.org/2000/svg";
let sequence=0;
const shortest=(from,to)=>((to-from+540)%360)-180;

// A visual-only permutation. Slots, hit targets and the saved draft stay fixed
// until drop. Masks let an orbiting icon pass under occupied tools, over gaps.
class LayoutReorder {
  constructor(editor,source,{dragged=true}={}) {
    Object.assign(this,{editor,source,modal:editor.modal,preview:editor.draft.preview,items:new Map(),target:-1});
    this.slots=this.preview.slots.slice();this.contents=this.preview.contents?.slice();this.ids=editor.ids().slice();
    const {preview}=this,doc=this.modal.ownerDoc;
    this.pie=editor.isPie;
    if(this.pie){
      this.root=doc.createElementNS(NS,"g");this.root.classList.add("graphite-layout-reorder");
      this.masks=doc.createElementNS(NS,"g");preview.svg.querySelector("defs").appendChild(this.masks);preview.svg.appendChild(this.root);
    }else{
      this.root=doc.createElement("div");this.root.className="graphite-layout-reorder";preview.element.appendChild(this.root);
    }
    this.root.setAttribute("aria-hidden","true");this.root.style.pointerEvents="none";
    preview.element.classList.add("is-reordering");
    if(this.pie||dragged)this.hide(source,true);
  }
  center(index) {
    if(this.pie){const angle=(-90+index*360/this.ids.length)*Math.PI/180;return {x:68*Math.cos(angle),y:68*Math.sin(angle)};}
    const r=this.slots[index].getBoundingClientRect?.(),base=this.preview.element.getBoundingClientRect?.();
    return r&&base?{x:r.left-base.left+r.width/2,y:r.top-base.top+r.height/2}:{x:0,y:index*40};
  }
  hide(index,hidden) {
    if(!this.pie){const icon=this.contents[index]?.querySelector(".graphite-alternative-icon")||this.contents[index]?.querySelector("svg");icon?.classList.toggle("is-layout-icon-lifted",hidden);return;}
    for(const node of new Set([this.contents?.[index],this.preview.contents?.[index]]))node?.classList.toggle("is-layout-lifted",hidden);
  }
  item(index) {
    if(this.items.has(index))return this.items.get(index);
    const doc=this.modal.ownerDoc,id=this.ids[index],action=this.editor.actions().find(([key])=>key===id)?.[1];
    if(this.pie&&!action)return null;
    let node;
    if(this.pie){
      node=doc.createElementNS(NS,"g");const icon=createPieIcon(doc,{...action,settingId:id==="stroke-width"?"width":action.settingId},this.modal.setIcon);
      for(const [key,value]of Object.entries({x:-9.5,y:-9.5,width:19,height:19}))icon.setAttribute(key,value);
      node.appendChild(icon);
    }else{
      node=this.contents[index];
    }
    if(this.pie)this.root.appendChild(node);const point=this.pie?this.center(index):{x:0,y:0};node.style.transform=`translate(${point.x}px, ${point.y}px)`;
    const item={index,node,position:index,offset:point};
    if(this.pie){item.mask=doc.createElementNS(NS,"mask");const id=`graphite-layout-orbit-${++sequence}`;item.mask.setAttribute("id",id);
      for(const [key,value]of Object.entries({maskUnits:"userSpaceOnUse",x:-112,y:-112,width:224,height:224}))item.mask.setAttribute(key,value);
      this.masks.appendChild(item.mask);const layer=doc.createElementNS(NS,"g");layer.setAttribute("mask",`url(#${id})`);this.root.appendChild(layer);layer.appendChild(node);}
    this.items.set(index,item);if(this.pie)this.hide(index,true);this.updateMasks();return item;
  }
  sample(item) {
    const animation=item.node.getAnimations?.().find(a=>a.effect?.target===item.node),style=animation&&this.modal.ownerWin.getComputedStyle(item.node);
    if(style&&this.modal.ownerWin.DOMMatrix){const m=new this.modal.ownerWin.DOMMatrix(style.transform);return {x:m.m41,y:m.m42};}
    return item.offset;
  }
  move(item,destination) {
    if(!item||item.position===destination)return;
    const {node}=item,start=this.sample(item),point=this.center(destination),base=this.center(item.index),end=this.pie?point:{x:point.x-base.x,y:point.y-base.y},frames=[];
    finishMenuPageTransition(node);item.position=destination;item.offset=end;
    if(this.pie){
      const a=Math.atan2(start.y,start.x)*180/Math.PI,b=Math.atan2(end.y,end.x)*180/Math.PI,delta=shortest(a,b),radius=Math.hypot(start.x,start.y);
      for(let i=0;i<=24;i++){const t=i/24,angle=(a+delta*t)*Math.PI/180,r=radius+(68-radius)*t;frames.push({transform:`translate(${r*Math.cos(angle)}px, ${r*Math.sin(angle)}px)`});}
    }else frames.push({transform:`translate(${start.x}px, ${start.y}px)`},{transform:`translate(${end.x}px, ${end.y}px)`});
    node.style.transform=frames.at(-1).transform;
    playMenuPageTransition(this.modal,node,[{element:node,keyframes:frames}],()=>{});
  }
  land(destination) {
    if(!this.pie){const icon=this.contents[this.source]?.querySelector(".is-layout-icon-lifted");this.hide(this.source,false);if(icon)playMenuPageTransition(this.modal,icon,[{element:icon,keyframes:[{opacity:0},{opacity:1}]}],()=>{});return;}
    const item=this.item(this.source);if(!item)return;
    const point=this.center(destination);item.position=destination;item.node.style.transform=`translate(${point.x}px, ${point.y}px)`;
    playMenuPageTransition(this.modal,item.node,[{element:item.node,keyframes:[{opacity:0},{opacity:1}]}],()=>{});
  }
  hover(target) {
    if(this.target===target)return;this.target=target;
    for(const item of this.items.values())if(this.pie||item.index!==this.source)this.move(item,item.index===target?this.source:item.index);
    if(target>=0&&target!==this.source)this.move(this.item(target),this.source);
    if(!this.pie)this.move(this.item(this.source),target>=0?target:this.source);
    this.updateMasks();
  }
  commit(a,b) {
    if(this.pie)return;
    const starts=new Map([...this.items.values()].map(item=>[item,{point:this.sample(item),base:this.center(item.index)}]));
    for(const item of this.items.values())finishMenuPageTransition(item.node);
    this.preview.exchange(a,b);
    for(const [item,{point,base}]of starts){const destination=item.index===a?b:item.index===b?a:item.index,next=this.center(destination),start={x:point.x+base.x-next.x,y:point.y+base.y-next.y};item.position=destination;item.offset={x:0,y:0};item.node.style.transform="translate(0px, 0px)";
      playMenuPageTransition(this.modal,item.node,[{element:item.node,keyframes:[{transform:`translate(${start.x}px, ${start.y}px)`},{transform:"translate(0px, 0px)"}]}],()=>{});
    }
  }
  updateMasks() {
    if(this.pie)for(const item of this.items.values()){
      const mask=item.mask;mask.replaceChildren();const doc=this.modal.ownerDoc,background=doc.createElementNS(NS,"rect");
      for(const [key,value]of Object.entries({x:-112,y:-112,width:224,height:224,fill:"white"}))background.setAttribute(key,value);mask.appendChild(background);
      this.ids.forEach((id,index)=>{if(!id||index===this.source||index===this.target||index===item.index)return;const point=this.center(index),hole=doc.createElementNS(NS,"circle");
        for(const [key,value]of Object.entries({cx:point.x,cy:point.y,r:16,fill:"black"}))hole.setAttribute(key,value);mask.appendChild(hole);
      });
    }
  }
  destroy() {
    for(const item of this.items.values()){finishMenuPageTransition(item.node);if(!this.pie)item.node.style.transform="";}
    if(!this.pie)for(const content of this.contents){const icon=content.querySelector("svg"),holder=content.querySelector(".graphite-alternative-icon");if(icon)finishMenuPageTransition(icon);if(holder)finishMenuPageTransition(holder);}
    this.root.remove();this.masks?.remove();for(let i=0;i<this.slots.length;i++)this.hide(i,false);this.preview.element.classList.remove("is-reordering");this.items.clear();
  }
}
module.exports={LayoutReorder};
