const { createAlternativeSlot } = require("../alternative-menu");
const { StrokeWidthControl } = require("../alternative-tools/stroke-width-control");
const { actionAllowed } = require("../alternative-layout");
const SVG_NS="http://www.w3.org/2000/svg";

// Only presentation objects are created here. No live view, action dispatch,
// picker, scope or engine is reachable from the sample.
function createAlternativeLayoutPreview(container,{primitive,ids,actions,setIcon,motionQuery,selected=0}={}) {
  const doc=container.ownerDocument,element=doc.createElement("div");element.className="graphite-layout-alternative";container.appendChild(element);
  const sample=doc.createElementNS(SVG_NS,"svg");sample.setAttribute("viewBox","0 0 220 132");sample.setAttribute("aria-label",`Graphite · ${primitive}`);sample.setAttribute("role","img");sample.classList.add("graphite-layout-sample");
  const text=doc.createElementNS(SVG_NS,"text");text.setAttribute("x","110");text.setAttribute("y","76");text.setAttribute("text-anchor","middle");text.textContent="Graphite";sample.appendChild(text);
  const shape=doc.createElementNS(SVG_NS,primitive==="ellipse"?"ellipse":primitive==="rectangle"?"rect":"path");
  const attrs=primitive==="ellipse"?{cx:110,cy:66,rx:95,ry:43}:primitive==="rectangle"?{x:14,y:24,width:192,height:84,rx:3}:{d:"M 20 99 Q 27 90 34 99 T 62 99 T 90 99 T 118 99 T 146 99 T 174 99 T 202 99"};
  for(const [key,value]of Object.entries(attrs))shape.setAttribute(key,String(value));shape.classList.add("graphite-layout-sample-shape");sample.appendChild(shape);element.appendChild(sample);
  const anchor=doc.createElement("div");anchor.className="graphite-alternative-anchor is-visible is-open";element.appendChild(anchor);
  const indicator=doc.createElement("div");indicator.className="graphite-alternative-indicator";indicator.setAttribute("aria-hidden","true");for(let i=0;i<3;i++)indicator.appendChild(doc.createElement("span"));anchor.appendChild(indicator);
  const menu=doc.createElement("div");menu.className="graphite-alternative-menu";menu.setAttribute("role","group");menu.setAttribute("aria-label","Слоты альтернативного меню");anchor.appendChild(menu);
  const controls=new Map(),slots=[];
  const makeSlot=(id,index)=>{
    const tool=actionAllowed(id,primitive)?actions.get(id):null;
    let slot;
    if(tool?.id==="stroke-width"){
      const session={valid:false,preview:null,state:()=>({count:1,increase:0,mixed:false}),cancel(){}};
      const control=new StrokeWidthControl({svg:container,motionQuery},session);controls.set(index,control);slot=control.element;
      // Selection edits the layout, never the sample's ink width.
      control.slider.tabIndex=-1;control.slider.setAttribute("aria-hidden","true");slot.tabIndex=0;menu.classList.add("has-inline-control");
    }else slot=createAlternativeSlot(doc,{tool,setIcon}).element;
    slot.setAttribute("role","button");slot.removeAttribute("aria-disabled");slot.setAttribute("aria-label",`Слот ${index+1}: ${tool?.label||"Пусто"}`);
    return slot;
  };
  let current=[];
  const update=(next,index=selected)=>{
    next.forEach((id,i)=>{if(slots[i]&&current[i]===id)return;const previous=slots[i],focused=previous?.contains(doc.activeElement),oldControl=controls.get(i);controls.delete(i);const slot=makeSlot(id,i);if(previous?.parentNode===menu)menu.insertBefore(slot,previous);else menu.appendChild(slot);oldControl?.destroy();previous?.remove();slots[i]=slot;if(focused)slot.focus({preventScroll:true});});current=next.slice();
    anchor.classList.toggle("has-inline-control",controls.size>0);menu.classList.toggle("has-inline-control",controls.size>0);select(index);
  };
  const select=index=>slots.forEach((slot,i)=>slot.setAttribute("aria-pressed",String(i===index)));
  update(ids,selected);return {element,slots,select,update,destroy:()=>{for(const control of controls.values())control.destroy();controls.clear();element.remove();}};
}

module.exports={createAlternativeLayoutPreview};
