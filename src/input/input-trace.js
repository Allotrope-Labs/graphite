const { tr } = require("../../engine/i18n");
const {buttonsOf} = require('./pointer-state');
const {mapped} = require('./key-bindings');
const {bindingLabel} = require('./binding-codes');
const {singleButton} = require('./input-profile');
class InputCapabilities {
  constructor() {
    this.contacts=new Set(); this.active=new Map();
    this.result={pen:false,pressure:false,tip:false,barrel:false,hoverBarrel:false,middle:false,eraser:false,touches:0,
      lowerKey:false,upperKey:false};
  }
  observe(e,input) {
    const id=e.pointerId, result=this.result;
    if (e.type==='keydown' && input) {
      result.lowerKey ||= mapped(e,input.lower);
      result.upperKey ||= mapped(e,input.upper);
    }
    if (e.type==='blur') {this.active.clear();this.contacts.clear();}
    if (id==null || (!e.type.startsWith('pointer') && e.type!=='lostpointercapture')) return {pressed:0,released:0};
    const previous=this.active.get(id)||0;
    const end=e.type==='pointerup'||e.type==='pointercancel'||e.type==='lostpointercapture';
    const mask=end?0:buttonsOf(e);
    if (end || !mask && e.type!=='pointerdown' && !this.contacts.has(id)) {
      this.active.delete(id); this.contacts.delete(id);
    } else this.active.set(id,mask);
    if (e.pointerType==='touch' && e.type==='pointerdown') {
      this.contacts.add(id);result.touches=Math.max(result.touches,this.contacts.size);
    }
    if (e.pointerType==='pen') {
      result.pen=true; result.tip ||= !!(mask & 1); result.eraser ||= !!(mask & 32);
      result.barrel ||= !!(mask & 2); result.middle ||= !!(mask & 4);
      result.hoverBarrel ||= !!(mask & 2) && !(mask & 33) && e.pressure===0;
      result.pressure ||= !!(mask & 1) && e.pressure>0 && e.pressure!==.5;
    }
    return {pressed:mask & ~previous, released:previous & ~mask};
  }
  summary(input) {
    const r=this.result,single=input && singleButton(input);
    const key=(label,role)=>input?`${label} (${bindingLabel(input[role])})`:label;
    return [[tr("Перо", "Pen"),r.pen],[tr("Давление", "Pressure"),r.pressure],[tr("Наконечник", "Tip"),r.tip],[tr("Боковая кнопка", "Side button"),r.barrel],
      [tr("В воздухе", "Hover"),r.hoverBarrel],[tr("Вторая кнопка", "Second button"),r.middle],[tr("Ластик", "Eraser"),r.eraser],
      [key(single?tr("Клавиша действия", "Action key"):tr("Нижняя клавиша", "Lower button key"),'lower'),r.lowerKey],
      [key(single?tr("Клавиша эскиза", "Sketch key"):tr("Верхняя клавиша", "Upper button key"),'upper'),r.upperKey]]
      .map(([label,seen])=>`${label}: ${seen?'✓':'—'}`).join(' · ')+tr(" · Касаний: {0}", " · Touches: {0}", r.touches);
  }
}
function owner(view) {
  return view.hardwareEraser?.active?'eraser':view.pieMenu?.isOpen?'pie':view.toolHost?.quickEditing?'quick-edit':
    view.panState?'pan':view.drawing?view.pressMode:view.touch?.group||view.touch?.navigating?'touch':view.singleButton?.busy?'single':
    view.alternativeButton?.press||view.lowerKeyHeld?'lower':view.upperButton?.press?'upper':'none';
}
module.exports={InputCapabilities,owner};
