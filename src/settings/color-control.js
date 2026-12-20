const { tr } = require("../../engine/i18n");
const { ColorPicker, createPreferenceColorTarget } = require("../colors/picker");
const { colorLabel } = require("../../engine/color-values");
const { themeCSS, resolveCSSColor } = require("../colors/theme-palette");
const { PIE_FALLBACKS, pieColor } = require("../appearance");
const { get } = require("./normalize");

// The existing theme/HEX editor targets preferences only. It never receives a
// drawing engine; modal overlay ownership keeps focus and input in this window.
class SettingsColorControl {
  constructor(modal,parent,descriptor,onChange) {
    Object.assign(this,{modal,descriptor,onChange});
    this.element=modal.el("div",parent,"graphite-settings-color-control");
    this.button=modal.writeButton(this.element,"",()=>this.open(),"graphite-settings-color");
    this.sample=modal.el("span",this.button,"graphite-settings-color-sample");this.sample.setAttribute("aria-hidden","true");
    this.label=modal.el("span",this.button,"graphite-settings-color-label");
    if(descriptor.inherit){
      this.element.classList.add("has-link");
      this.link=modal.writeButton(this.element,"",()=>this.toggleLink(),"graphite-settings-color-link");
      this.inheritLabel=descriptor.inherit==="appearance.accent"?tr("Из акцента интерфейса", "Interface accent"):tr("Из основного режима", "Main page color");
      this.link.setAttribute("aria-label",tr("Привязать {0}: {1}", "Use the {0} for {1}", this.inheritLabel.toLocaleLowerCase(), descriptor.label));this.link.setAttribute("title",tr("Привязать {0}", "Use the {0}", this.inheritLabel.toLocaleLowerCase()));
      const icon=modal.el("span",this.link);icon.setAttribute("aria-hidden","true");modal.setIcon?.(icon,"link");
    }
  }
  current() { const d=this.descriptor,a=this.modal.store.value.appearance;return d.id.startsWith("appearance.pie.")?pieColor(a,d.id.split(".")[2],d.id.split(".").at(-1)):this.value; }
  css() { return themeCSS(this.modal.contentEl,this.current())|| (this.descriptor.id.startsWith("appearance.pie.")?PIE_FALLBACKS[this.descriptor.id.split(".").at(-1)]:this.descriptor.id==="appearance.accent"?"var(--interactive-accent)":"var(--text-normal)"); }
  setValue(value) {
    this.value=value;this.label.textContent=this.descriptor.inherit&&value==null?this.inheritLabel:value?colorLabel(value):tr("По теме", "Theme default");
    this.sample.style.backgroundColor=this.css();
    this.link?.setAttribute("aria-pressed",String(value==null));
    if(this.picker?.session)this.picker.refreshTarget();return this;
  }
  setDisabled(value) { this.button.disabled=value;if(this.link)this.link.disabled=value;if(value)this.close(false);return this; }
  toggleLink() {
    if(this.modal.closed||this.modal.store.readOnly)return;
    this.onChange(this.value==null?this.current()||resolveCSSColor(this.modal.contentEl,this.css()):null);
  }
  open() {
    const m=this.modal;if(m.closed||m.store.readOnly)return;
    this.close(false);m.overlays.open(this);m.colorEditor=this;this.previousInert=!!m.contentEl.inert;m.contentEl.inert=true;
    const view={svg:m.overlayHost,contentEl:m.contentEl,overlayHost:m.overlayHost,scrollEl:m.containerEl,plugin:m.plugin,motionQuery:m.motionQuery};
    this.picker=new ColorPicker(view);
    const target=createPreferenceColorTarget({getValue:()=>this.current()||resolveCSSColor(m.contentEl,this.css()),isValid:()=>!m.closed&&!m.store.readOnly,
      preview:(value,{continuous=false}={})=>m.previewPreference(this.descriptor.id,value,{immediate:true,continuous}),cancel:()=>m.previewPreference(this.descriptor.id,undefined),
      commit:value=>this.onChange(value??this.descriptor.default),onError:()=>m.announce(tr("Не удалось сохранить цвет. Повторите сохранение внизу окна.", "Couldn’t save this color. Choose Try again at the bottom of the window."))});
    target.shouldCommit=value=>value!=null&&get(m.store.value,this.descriptor.id)==null;
    this.picker.openTarget(target,{anchor:this.button.getBoundingClientRect?.(),viewport:{left:0,top:0,right:m.ownerWin.innerWidth,bottom:m.ownerWin.innerHeight},label:this.descriptor.label,onClose:()=>this.release()});
    this.picker.element.classList.add("graphite-settings-color-editor");this.picker.element.setAttribute("aria-modal","true");this.picker.resetButton.textContent=this.descriptor.inherit?tr("Привязать {0}", "Use the {0}", this.inheritLabel.toLocaleLowerCase()):tr("Вернуть цвет по умолчанию", "Restore default color");
    this.key=event=>{if(!event.defaultPrevented)this.keyDown(event);};m.ownerWin.addEventListener("keydown",this.key,true);
    this.resize=()=>{if(this.picker?.session){this.picker.session.viewport={left:0,top:0,right:m.ownerWin.innerWidth,bottom:m.ownerWin.innerHeight};this.picker.alignToParent();}};m.ownerWin.addEventListener("resize",this.resize);
  }
  keyDown(event) {
    const picker=this.picker;if(!picker?.session)return false;
    if(event.code==="Space"&&event.target?.closest?.("button")&&picker.element.contains(event.target))return false;
    if(event.key==="Tab"){
      const items=[...picker.element.querySelectorAll("button,input,[tabindex]")].filter(el=>!el.disabled&&el.tabIndex!==-1&&!el.closest("[hidden],[inert]")&&el.getClientRects().length),index=items.indexOf(this.modal.ownerDoc.activeElement);
      if(items.length&&(index<0||event.shiftKey&&index===0||!event.shiftKey&&index===items.length-1)){event.preventDefault();items[event.shiftKey?items.length-1:0].focus({preventScroll:true});}
      event.stopImmediatePropagation();return true;
    }
    const source=event,routed=!event.code&&event.key==="Escape"?{...event,code:"Escape",preventDefault:()=>source.preventDefault(),stopPropagation:()=>source.stopPropagation?.()}:event;
    const handled=picker.keyDown(routed);if(handled)source.stopImmediatePropagation?.();return handled;
  }
  release() {
    const m=this.modal,picker=this.picker;if(!picker)return;this.picker=null;
    m.ownerWin.removeEventListener("keydown",this.key,true);m.ownerWin.removeEventListener("resize",this.resize);
    picker.destroy();picker.clearExits();m.contentEl.inert=this.previousInert;m.overlays.entries=m.overlays.entries.filter(entry=>entry!==this);
    if(m.colorEditor===this)m.colorEditor=null;
    if(this.restore!==false&&!m.closed)this.button.focus({preventScroll:true});this.restore=undefined;
  }
  close(restore=true) { if(!this.picker)return;this.restore=restore;this.picker.close(false);this.release(); }
  destroy() { this.close(false); }
}
module.exports={SettingsColorControl};
