const { tr } = require("../../engine/i18n");
let sequence=0;
const { HudButtonInput } = require("../hud-button-input");
const { playMenuExit, finishMenuExits } = require("../menu-motion");
// Native buttons keep Enter/Space semantics; the popup implements a listbox.
class OptionPicker {
  constructor(parent,{label,options=[],value="",onChange=()=>{},overlays,motionQuery,setIcon,createIcon}={}) {
    this.doc=parent.ownerDocument;this.win=this.doc.defaultView;Object.assign(this,{label,options,value,onChange,overlays,motionQuery,setIcon,createIcon});this.overlayHost=overlays?.host||this.doc.body;
    this.button=this.doc.createElement("button");this.button.type="button";this.button.className="graphite-option-picker";
    this.button.setAttribute("role","combobox");this.button.setAttribute("aria-haspopup","listbox");this.button.setAttribute("aria-expanded","false");this.button.setAttribute("aria-label",label);
    this.icon=this.doc.createElement("span");this.icon.className="graphite-option-icon";this.icon.setAttribute("aria-hidden","true");this.button.appendChild(this.icon);
    this.text=this.doc.createElement("span");this.text.className="graphite-option-value";this.button.appendChild(this.text);
    const chevron=this.doc.createElement("span");chevron.className="graphite-option-chevron";chevron.setAttribute("aria-hidden","true");setIcon?.(chevron,"chevrons-up-down");if(!setIcon)chevron.textContent="⌃⌄";this.button.appendChild(chevron);parent.appendChild(this.button);
    this.input=new HudButtonInput(this.button,{activate:()=>{if(this.popup)this.close();else this.open();}});
    this.key=event=>{if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)){event.preventDefault();this.open(event.key==="ArrowUp"||event.key==="End"?-1:1);}};this.button.addEventListener("keydown",this.key);this.setValue(value);
  }
  setOptions(options) { this.options=options;this.setValue(this.value);if(this.popup)this.close(false);return this; }
  renderIcon(element,option) { element.replaceChildren();const artwork=option&&this.createIcon?.(option,this.doc);if(artwork)element.appendChild(artwork);else if(option?.icon)this.setIcon?.(element,option.icon);element.hidden=!element.firstChild; }
  setValue(value) { this.value=String(value??"");const option=this.options.find(item=>String(item.value)===this.value);this.text.textContent=option?.label||tr("Пусто", "Empty");this.renderIcon(this.icon,option);return this; }
  setDisabled(disabled) { this.button.disabled=disabled;if(disabled)this.close(false);return this; }
  open(direction=1) {
    if(this.button.disabled||this.popup)return;
    finishMenuExits(this);
    this.overlays?.open(this);const popup=this.popup=this.doc.createElement("div");popup.className="graphite-option-list";popup.id=`graphite-options-${++sequence}`;popup.setAttribute("role","listbox");popup.setAttribute("aria-label",this.label);popup.tabIndex=-1;popup.dataset.settingsKeys="true";
    (this.overlays?.host||this.doc.body).appendChild(popup);this.button.setAttribute("aria-controls",popup.id);this.button.setAttribute("aria-expanded","true");
    this.rowInputs=[];this.items=this.options.map((option,index)=>{
      const row=this.doc.createElement("button");row.type="button";row.className="graphite-option";row.id=`${popup.id}-${index}`;row.tabIndex=-1;row.setAttribute("role","option");row.setAttribute("aria-selected",String(String(option.value)===this.value));row.setAttribute("aria-disabled",String(!!option.disabled));
      const icon=this.doc.createElement("span");icon.className="graphite-option-icon";icon.setAttribute("aria-hidden","true");this.renderIcon(icon,option);if(!icon.hidden)row.appendChild(icon);
      const content=this.doc.createElement("span"),title=this.doc.createElement("span");title.textContent=option.label;content.appendChild(title);
      if(option.description){const desc=this.doc.createElement("small");desc.textContent=option.description;content.appendChild(desc);}row.appendChild(content);
      const check=this.doc.createElement("span");check.className="graphite-option-check";check.setAttribute("aria-hidden","true");check.textContent=String(option.value)===this.value?"✓":"";row.appendChild(check);
      this.rowInputs.push(new HudButtonInput(row,{enabled:()=>!option.disabled,activate:()=>this.choose(index)}));popup.appendChild(row);return row;
    });
    const selected=this.options.findIndex(item=>String(item.value)===this.value);this.index=selected>=0?selected:direction>0?0:this.items.length-1;
    this.popupKey=event=>{
      if(["ArrowDown","ArrowUp","Home","End"].includes(event.key)){event.preventDefault();this.focus(event.key==="Home"?0:event.key==="End"?this.items.length-1:(this.index+this.items.length+(event.key==="ArrowDown"?1:-1))%this.items.length);}
      else if(event.key==="Enter"||event.key===" "){event.preventDefault();this.choose(this.index);}
      else if(event.key==="Escape"){event.preventDefault();event.stopPropagation();this.close();}
       else if(event.key==="Tab")this.close();
      else if(event.key.length===1&&!event.ctrlKey&&!event.metaKey){this.buffer=(this.buffer||"")+event.key.toLocaleLowerCase();this.win.clearTimeout(this.typeTimer);this.typeTimer=this.win.setTimeout(()=>{this.buffer="";},700);const index=this.options.findIndex(item=>item.label.toLocaleLowerCase().startsWith(this.buffer));if(index>=0)this.focus(index);}
    };popup.addEventListener("keydown",this.popupKey);
    this.outside=event=>{if(!popup.contains(event.target)&&!this.button.contains(event.target))this.close(false);};this.doc.addEventListener?.("pointerdown",this.outside,true);
    this.reposition=event=>{if(event?.target&&popup.contains(event.target))return;this.position();};this.win.addEventListener?.("resize",this.reposition);this.doc.addEventListener?.("scroll",this.reposition,true);
    this.blur=()=>this.close(false);this.win.addEventListener?.("blur",this.blur);
    this.motionChange=()=>{if(this.motionQuery?.matches)this.animation?.cancel();};this.motionQuery?.addEventListener?.("change",this.motionChange);
    this.position();if(!this.popup)return;this.focus(this.index);
    if(popup.animate&&!this.motionQuery?.matches)this.animation=popup.animate([{opacity:0,transform:"translateY(-4px)"},{opacity:1,transform:"translateY(0)"}],{duration:160,easing:"cubic-bezier(.2,.75,.25,1)"});
  }
  position() {
    if(!this.popup)return;const rect=this.button.getBoundingClientRect?.();if(!rect)return;
    const width=this.win.innerWidth,height=this.win.innerHeight;
    let visible=rect.bottom>0&&rect.top<height&&rect.right>0&&rect.left<width;
    for(let parent=this.button.parentNode;visible&&parent?.getBoundingClientRect;parent=parent.parentNode){const css=this.win.getComputedStyle?.(parent);if(css&&/(auto|scroll|hidden|clip)/.test(`${css.overflowX} ${css.overflowY}`)){const box=parent.getBoundingClientRect();visible=rect.bottom>box.top&&rect.top<box.bottom&&rect.right>box.left&&rect.left<box.right;}}
    if(!visible){this.close(false);return;}
    const availableBelow=height-rect.bottom-12,above=rect.top-12,up=availableBelow<180&&above>availableBelow;
    const popupWidth=Math.min(Math.max(rect.width,280),Math.max(0,width-24));
    Object.assign(this.popup.style,{width:`${popupWidth}px`,left:`${Math.max(12,Math.min(rect.left,width-popupWidth-12))}px`,maxHeight:`${Math.max(40,Math.min(360,up?above:availableBelow))}px`,top:up?"auto":`${rect.bottom+6}px`,bottom:up?`${height-rect.top+6}px`:"auto"});
  }
  focus(index) { this.index=index;const item=this.items?.[index];if(!item)return;item.focus({preventScroll:true});item.scrollIntoView?.({block:"nearest"});this.popup?.setAttribute("aria-activedescendant",item.id); }
  choose(index) { const option=this.options[index];if(!option||option.disabled||this.button.disabled)return;const value=String(option.value);this.setValue(value);this.close();this.onChange(value); }
  close(restore=true) {
    if(!this.popup)return;playMenuExit(this,this.popup,{owner:this,zIndex:"12000"});this.animation?.cancel();this.animation=null;this.motionQuery?.removeEventListener?.("change",this.motionChange);this.win.clearTimeout(this.typeTimer);this.buffer="";
    for(const input of this.rowInputs||[])input.destroy();this.rowInputs=[];
    this.doc.removeEventListener?.("pointerdown",this.outside,true);this.doc.removeEventListener?.("scroll",this.reposition,true);this.win.removeEventListener?.("resize",this.reposition);this.win.removeEventListener?.("blur",this.blur);
    this.popup.remove();this.popup=null;this.items=null;this.button.setAttribute("aria-expanded","false");this.button.removeAttribute("aria-controls");
    if(this.overlays)this.overlays.entries=this.overlays.entries.filter(entry=>entry!==this);if(restore&&!this.button.disabled)this.button.focus({preventScroll:true});
  }
   destroy() { this.close(false);finishMenuExits(this);this.input.destroy();this.button.removeEventListener("keydown",this.key); }
}
function segmented(parent,{label,options,value,onChange}) {
  const element=parent.ownerDocument.createElement("div");element.className="graphite-segmented";element.setAttribute("role","group");element.setAttribute("aria-label",label);parent.appendChild(element);
   const inputs=[],buttons=options.map(option=>{const button=parent.ownerDocument.createElement("button");button.type="button";button.textContent=option.label;inputs.push(new HudButtonInput(button,{activate:()=>onChange(String(option.value))}));element.appendChild(button);return button;});
  element.addEventListener("keydown",event=>{if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;const current=buttons.indexOf(parent.ownerDocument.activeElement);if(current<0)return;event.preventDefault();const next=event.key==="Home"?0:event.key==="End"?buttons.length-1:(current+buttons.length+(event.key==="ArrowRight"?1:-1))%buttons.length;if(!buttons[next].disabled){buttons[next].focus();onChange(String(options[next].value));}});
   const control={element,buttons,setValue(next){value=String(next);buttons.forEach((button,i)=>{const active=String(options[i].value)===value;button.setAttribute("aria-pressed",String(active));button.tabIndex=active?0:-1;});return control;},setDisabled(next){buttons.forEach(button=>{button.disabled=next;});return control;},destroy(){for(const input of inputs)input.destroy();}};return control.setValue(value);
}
module.exports={OptionPicker,segmented};
