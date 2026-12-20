const { tr } = require("../../engine/i18n");
const { PROFILES, INPUT_DEFAULTS, singleButton } = require('../input/input-profile');
const { BindingLearner } = require('../input/binding-learner');
const { bindingLabel, physicalCode } = require('../input/binding-codes');
const { buttonsOf } = require('../input/pointer-state');
const { playMenuEntrance, playMenuExit, finishMenuExits, finishMenuMotion } = require('../menu-motion');

function roleLabels(single,quick) {
  return single ? {lower:tr("Действие и перемещение", "Action and pan"),upper:quick?tr("Эскиз и правка", "Sketch and edit"):tr("Эскиз", "Sketch")} : {lower:tr("Нижняя", "Lower"),upper:tr("Верхняя", "Upper")};
}
function instruction(profile) {
  if(singleButton({profile}))return tr("Оставьте боковую кнопку в штатном режиме. Здесь назначаются только клавиши клавиатуры.", "Leave the pen’s side button at its default setting. You’re only assigning keyboard shortcuts here.");
  const name=profile==='dual'?tr("планшета", "tablet"):PROFILES[profile];
  return tr("В драйвере {0} назначьте те же клавиши для Obsidian. Драйвер должен удерживать клавишу до отпускания кнопки.", "In your {0} driver, assign the same keys to Obsidian. Set each key to stay pressed until you release the pen button.", name);
}

// The stylus and its leaders share a viewBox. Labels stay in the DOM so they
// use the same type, focus and keycap styles as the keyboard illustration.
function illustration(modal,parent,single) {
  function node(tag,attrs,host=svg) {
    const el=modal.ownerDoc.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [name,value] of Object.entries(attrs))el.setAttribute(name,value);
    host.appendChild(el);return el;
  }
  const svg=node('svg',{viewBox:single?'0 0 140 116':'0 0 156 144','aria-hidden':'true',class:'graphite-binding-art'},parent);
  const keys={};
  function key(role,x,y,w,h,leader) {
    const group=keys[role]=node('g',{transform:`translate(${x} ${y})`});
    if(leader)node('path',{d:leader,class:'graphite-binding-leader'},group);
    const cap=node('rect',{x:-w/2,y:-h/2,width:w,height:h,rx:single?3:w/2},group);
    if(!single)cap.setAttribute('transform','rotate(-45)');
    node('path',{d:single?'M-4 0l3 3 5-6':'M-2 0l1.5 1.5 2.5-3',class:'graphite-binding-check'},group);
  }
  if(single) {
    node('rect',{x:4,y:21,width:132,height:74,rx:9});
    for(let i=0;i<3;i++)for(let j=0;j<7;j++) {
      const x=19+j*17,y=36+i*15;
      if(i===0 && j<2)key(j?'upper':'lower',x,y,13,11);
      else node('rect',{x:x-6,y:y-5,width:12,height:10,rx:2});
    }
    node('rect',{x:37,y:76,width:66,height:10,rx:3});
  } else {
    node('path',{class:'graphite-binding-barrel',transform:'translate(68 72) rotate(-45)',
      d:'M-6 -77a6 6 0 0 1 12 0V52q0 4-1 8L2 76H-2L-5 60q-1-4-1-8ZM-1 76h2v7a1 1 0 0 1-2 0Z'});
    // Keep the leaders horizontal at the labels, one and two thirds down.
    key('upper',76,80,7,18,'M5 0H17L49 -32H77');
    key('lower',92,96,7,18,'M5 0H61');
  }
  return keys;
}

class BindingDialog {
  constructor(control,base) {
    this.control=control;this.base=base;this.modal=control.modal;
    this.single=singleButton(base.input);this.roles=roleLabels(this.single,base.quickEditEnabled);
    this.learner=new BindingLearner();this.bindings=[];this.handled=new WeakSet();
  }
  open() {
    const {modal,base,roles}=this;
    modal.overlays.open(this);finishMenuExits(modal);modal.inputCheck?.suspend();
    this.previousInert=!!modal.contentEl.inert;modal.contentEl.inert=true;
    const surface=this.surface=modal.el('div',modal.overlayHost,'graphite-binding-overlay graphite-settings');
    const dialog=this.dialog=modal.el('section',surface,'graphite-binding-dialog');
    dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');
    dialog.setAttribute('aria-label',tr("Обучение раскладки", "Assign shortcuts"));dialog.dataset.settingsKeys='true';
    const head=modal.el('header',dialog);
    modal.el('h3',head,'',tr("Обучение раскладки", "Assign shortcuts"));
    const button=(host,label,action,cls)=>modal.button(host,label,action,cls,this.bindings);
    this.cross=button(head,'',()=>this.cancel(),'graphite-binding-close is-quiet');
    modal.setIcon?.(this.cross,'x');this.cross.setAttribute('aria-label',tr("Закрыть обучение", "Close shortcut setup"));
    modal.el('div',dialog,'graphite-binding-caption',tr("Рекомендуемые клавиши по умолчанию", "Recommended defaults"));
    const defaults=modal.el('div',dialog,'graphite-binding-pair');
    for(const role of ['lower','upper']) {
      const item=modal.el('span',defaults,'',roles[role]);
      modal.el('kbd',item,'graphite-binding-key',bindingLabel(INPUT_DEFAULTS[role]));
    }
    modal.el('div',dialog,'graphite-binding-device',`${PROFILES[base.input.profile]} · Huion Fix ${base.pieMenu.huionFix?tr("включён", "on"):tr("выключен", "off")}`);
    const pad=this.pad=modal.el('div',dialog,'graphite-binding-pad');
    pad.tabIndex=0;pad.setAttribute('role','group');
    this.progress=modal.el('div',pad,'graphite-binding-progress');
    const stage=modal.el('div',pad,'graphite-binding-stage');
    if(!this.single)stage.classList.add('graphite-binding-stylus');
    this.art=illustration(modal,stage,this.single);
    const list=modal.el('div',stage,'graphite-binding-slots');
    this.slots={};
    for(const role of (this.single?['lower','upper']:['upper','lower'])) {
      const row=modal.el('div',list,'graphite-binding-slot');
      modal.el('span',row,'',roles[role]);
      this.slots[role]={row,key:modal.el('kbd',row,'graphite-binding-key')};
    }
    this.prompt=modal.el('div',pad,'graphite-binding-prompt');this.prompt.setAttribute('role','status');
    this.hint=modal.el('div',pad,'graphite-binding-hint');this.hint.setAttribute('role','status');
    modal.el('p',dialog,'graphite-binding-guide',instruction(base.input.profile)+(this.single?
      tr(" Если система перехватывает клавишу, выберите другую.", " If your system intercepts the key, choose another one."):tr(" Если клавиша не определяется, проверьте настройки драйвера или выберите другую.", " If Graphite doesn’t detect the key, check your driver settings or try a different key.")));
    const footer=modal.el('footer',dialog);
    this.back=button(footer,tr("Назад", "Back"),()=>this.startOver(),'is-quiet');
    this.retry=button(footer,tr("Повторить", "Try again"),()=>this.repeat());
    this.cancelButton=button(footer,tr("Отменить", "Cancel"),()=>this.cancel());
    // The public Obsidian Scope runs before window capture. Both routes use
    // the same event identity; no second press can be synthesized by the host.
    this.scopeKey=modal.scope?.register(null,null,e=>{if(this.key(e))return false;});
    this.onKey=e=>this.key(e);
    for(const type of ['keydown','keypress','keyup'])modal.ownerWin.addEventListener(type,this.onKey,true);
    this.onBlur=()=>this.pause();this.onFocus=()=>this.resume();
    this.visibility=()=>modal.ownerDoc.hidden?this.pause():this.resume();
    modal.ownerWin.addEventListener('blur',this.onBlur);modal.ownerWin.addEventListener('focus',this.onFocus);
    modal.ownerDoc.addEventListener('visibilitychange',this.visibility);
    for(const type of ['pointerdown','pointerrawupdate','pointermove','pointerup'])surface.addEventListener(type,e=>this.pointer(e),true);
    surface.addEventListener('contextmenu',e=>this.consume(e));
    this.render();pad.focus({preventScroll:true});playMenuEntrance(modal,dialog);
  }
  consume(event) { event.preventDefault();event.stopImmediatePropagation?.();return true; }
  key(event) {
    if(!this.surface || this.paused || this.modal.closed || !this.modal.ownsKey(event))return false;
    if(this.handled.has(event))return true;
    const code=physicalCode(event),{learner}=this;
    // A press started on the pad (including Space) still owns its release if
    // focus has since moved to the retry button.
    if(!learner.down.has(code) && (!learner.held || this.missingUp) && event.target?.closest?.('button') &&
       (code==='Enter'||code==='NumpadEnter'||code==='Space'))return false;
    this.handled.add(event);
    if(event.key==='Escape' || code==='Escape') {
      if(event.type==='keydown' && !event.repeat)this.cancel();
      return this.consume(event);
    }
    if(code==='Tab' || event.key==='Tab') {
      if(event.type==='keydown') {
        if(!this.missingUp){this.resetPress();this.render();}
        const items=[this.pad,this.back,this.retry,this.cancelButton,this.cross].filter(el=>!el.hidden&&!el.disabled);
        const index=items.indexOf(this.modal.ownerDoc.activeElement);
        items[index<0?0:(index+items.length+(event.shiftKey?-1:1))%items.length].focus();
      }
      return this.consume(event);
    }
    this.consume(event);
    if(this.saving || learner.complete || event.type==='keypress')return true;
    if(event.type==='keydown' ? learner.keyDown(event) : learner.keyUp(event)) {
      this.nativeHint=false;
      this.modal.ownerWin.clearTimeout(this.timer);
      // Shift comes before Tab during keyboard navigation. Keep retry available
      // until all the outstanding keys are up or the user restarts the step.
      if(!learner.down.size)this.missingUp=false;
      else if(!this.missingUp)this.timer=this.modal.ownerWin.setTimeout(()=>{
        if(learner.down.size){this.missingUp=true;this.render();}
      },4000);
      if(learner.complete)void this.save();
      else {
        const onRetry=this.modal.ownerDoc.activeElement===this.retry;
        this.render();
        if(onRetry && this.retry.hidden)this.pad.focus({preventScroll:true});
      }
    }
    return true;
  }
  pointer(e) {
    if(e.pointerType!=='pen' || e.isPrimary===false || !(buttonsOf(e)&6 || e.button===1 || e.button===2))return;
    this.consume(e);
    if(this.paused || this.learner.held || this.learner.complete || this.nativeHint || e.type==='pointerup' || !(buttonsOf(e)&6))return;
    this.nativeHint=true;this.render();
  }
  render() {
    const {learner:l,single,roles}=this;
    const role=l.lower?'upper':'lower';
    for(const name of ['lower','upper']) {
      const active=name===role&&!l.complete,code=l[name] || (active && l.held);
      const {row,key}=this.slots[name];
      for(const el of [row,this.art[name]]) {
        el.classList.toggle('is-current',active);el.classList.toggle('is-set',!!l[name]);
      }
      key.textContent=code?bindingLabel(code):'···';key.classList.toggle('is-pressed',active&&!!l.held);
    }
    this.progress.textContent=tr("Шаг {0} из 2", "Step {0} of 2", l.lower?2:1);
    this.prompt.textContent=this.saving?tr("Сохранение…", "Saving…"):this.failed?tr("Не удалось сохранить раскладку", "Couldn’t save your shortcuts"):this.paused?tr("Обучение приостановлено", "Shortcut setup paused"):
      l.held?tr("Отпустите клавишу {0}", "Release {0}", bindingLabel(l.held)):single?tr("Нажмите клавишу: {0}", "Press the key for {0}", roles[role].toLowerCase()):
      tr("Нажмите клавишу {0} кнопки", "Press the key assigned to the {0} pen button", l.lower?tr("верхней", "upper"):tr("нижней", "lower"));
    this.pad.setAttribute('aria-label',`${this.progress.textContent}. ${this.prompt.textContent}`);
    const errors={modifier:tr("Нажмите одну клавишу без Ctrl, Alt, Shift или Win.", "Press one key without Ctrl, Alt, Shift, or the Windows key."),overlap:tr("Отпустите все клавиши и нажмите только одну.", "Release all keys, then press just one."),
      numLock:tr("Включите Num Lock или выберите другую клавишу.", "Turn on Num Lock or choose another key."),unsupported:tr("Выберите F1–F24, букву, цифру, знак или пробел.", "Choose F1–F24, a letter, a number, a punctuation key, or Space."),
      duplicate:tr("Эта клавиша уже назначена: {0}. Выберите другую.", "That key is already assigned to {0}. Choose another one.", roles.lower.toLowerCase())};
    const issue=this.failed?tr("Прежние клавиши действуют. Повторите сохранение.", "Your previous shortcuts still work. Try saving again."):this.missingUp?tr("Нет сигнала отпускания. Отпустите клавишу или повторите шаг.", "Graphite hasn’t detected a release. Let go of the key or repeat this step."):
      errors[l.error] || (this.nativeHint && (single?tr("Нажмите клавишу на клавиатуре.", "Press a key on your keyboard."):tr("Сигнал пера без клавиши. Нажмите клавишу или настройте драйвер.", "Graphite detected your pen but no keystroke. Press a key or check your driver settings.")));
    this.hint.textContent=issue || tr("После второго отпускания раскладка сохранится автоматически.", "Your shortcuts will be saved as soon as you release the second key.");
    this.hint.classList.toggle('is-warning',!!issue);
    this.back.hidden=!l.lower;this.retry.hidden=!this.failed&&!this.missingUp;
    for(const el of [this.cross,this.back,this.retry,this.cancelButton])el.disabled=!!this.saving;
  }
  resetPress() {
    this.modal.ownerWin.clearTimeout(this.timer);this.learner.resetPress();this.missingUp=this.nativeHint=false;
  }
  pause() { this.paused=true;this.resetPress();this.render(); }
  resume() {
    if(this.paused && !this.modal.ownerDoc.hidden){this.paused=false;this.render();this.pad.focus({preventScroll:true});}
  }
  startOver() {
    this.failed=false;this.resetPress();this.learner.back();this.render();this.pad.focus({preventScroll:true});
  }
  repeat() {
    if(this.failed)return this.save();
    this.resetPress();this.render();this.pad.focus({preventScroll:true});
  }
  async save() {
    this.saving=true;this.failed=false;this.render();
    const saved=await this.control.save(this.learner,this.base,'learn');
    this.saving=false;
    if(!this.surface)return;
    if(saved)this.close();
    else {
      this.control.refresh();
      if(this.surface){this.failed=true;this.render();this.retry.focus();}
    }
  }
  cancel() { if(!this.saving)this.close(); }
  close(restore=true) {
    if(!this.surface)return;
    const {modal}=this;
    modal.ownerWin.clearTimeout(this.timer);this.learner.back();
    if(this.scopeKey)modal.scope.unregister(this.scopeKey);
    for(const type of ['keydown','keypress','keyup'])modal.ownerWin.removeEventListener(type,this.onKey,true);
    modal.ownerWin.removeEventListener('blur',this.onBlur);modal.ownerWin.removeEventListener('focus',this.onFocus);
    modal.ownerDoc.removeEventListener('visibilitychange',this.visibility);
    for(const binding of this.bindings)binding.destroy();
    if(!modal.closed)playMenuExit(modal,this.dialog,{owner:modal.overlayHost,zIndex:'12000'});
    finishMenuMotion(this.dialog);
    this.surface.remove();this.surface=null;this.control.dialog=null;
    modal.contentEl.inert=this.previousInert;modal.overlays.entries=modal.overlays.entries.filter(entry=>entry!==this);
    if(restore&&!modal.closed)this.control.trigger.focus({preventScroll:true});
  }
}
module.exports={BindingDialog,roleLabels};
