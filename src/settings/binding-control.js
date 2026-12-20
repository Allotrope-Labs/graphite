const { tr } = require("../../engine/i18n");
const { INPUT_DEFAULTS, singleButton } = require('../input/input-profile');
const { bindingLabel } = require('../input/binding-codes');
const { settingRow } = require('./controls');
const { SettingsCollapse } = require('./disclosure');
const { BindingDialog, roleLabels } = require('./binding-dialog');

function samePair(a,b) { return a.lower===b.lower && a.upper===b.upper; }
function sameHardware(a,b) {
  return samePair(a.input,b.input) && a.input.profile===b.input.profile && a.pieMenu.huionFix===b.pieMenu.huionFix;
}

class BindingControl {
  constructor(modal,parent,write=(patch,options)=>modal.plugin.updateSettings(patch,options),{twoButtonOnly=false}={}) {
    this.twoButtonOnly=twoButtonOnly;
    this.write=write;
    this.modal=modal;
    const root=this.row=modal.el('div',parent,'graphite-binding-control');
    root.dataset.setting='input.bindings';
    this.singleInfo=modal.el('div',root,'graphite-binding-single');
    modal.el('div',this.singleInfo,'setting-item-name',tr("Боковая кнопка пера", "Side button"));
    this.gestures=modal.el('div',this.singleInfo,'setting-item-description');
    this.fold=modal.el('details',this.singleInfo,'graphite-setting-details');
    modal.el('summary',this.fold,'',tr("Клавиши управления с клавиатуры", "Keyboard shortcuts"));
    this.fold.dataset.graphiteDisclosure='true';
    this.collapse=new SettingsCollapse(modal,this.fold,{details:true});
    this.body=modal.el('div',root,'graphite-binding-body');
    const setting=this.setting=settingRow(modal.Setting,this.body,tr("Клавиши пера", "Pen button shortcuts"),'','binding');
    const pair=modal.el('div',setting.infoEl,'graphite-binding-pair');
    this.keys=['lower','upper'].map(role=>{
      const line=modal.el('span',pair);
      return {role,label:modal.el('span',line),key:modal.el('kbd',line,'graphite-binding-key')};
    });
    this.description=modal.el('div',setting.infoEl,'setting-item-description');
    const details=modal.el('details',setting.infoEl,'graphite-setting-details');
    modal.el('summary',details,'',tr("Подробнее", "Learn more"));
    this.help=modal.el('p',details,'graphite-setting-help');
    const storage=modal.store.deviceStorage;
    modal.el('p',details,'graphite-setting-meta',tr("По умолчанию: {0} / {1}. ", "Defaults: {0} / {1}. ", INPUT_DEFAULTS.lower, INPUT_DEFAULTS.upper)+
      tr("Одна пара для всех профилей. Применяется после завершения ввода. {0}.", "All profiles share this pair of keys. Changes take effect when you finish the current gesture. {0}.", storage?.scope==='device'?storage.label:tr("Только на время работы плагина: локальное хранилище недоступно", "For this session only. Local storage is unavailable")));
    this.trigger=modal.button(setting.controlEl,tr("Обучить раскладку", "Assign keys"),()=>this.open());
    this.trigger.setAttribute('aria-haspopup','dialog');
    this.reset=modal.button(setting.controlEl,'',()=>this.save(INPUT_DEFAULTS,modal.store.confirmed,'reset'),'graphite-settings-reset-value is-quiet');
    this.reset.setAttribute('aria-label',tr("Сбросить обе клавиши до F9 и F8", "Reset both keys to F9 and F8"));
    modal.setIcon?.(this.reset,'rotate-ccw');
    this.feedback=modal.el('div',this.body,'graphite-binding-feedback');
    this.message=modal.el('span',this.feedback);this.message.setAttribute('role','status');
    this.undo=modal.button(this.feedback,tr("Отменить изменение", "Undo change"),()=>this.save(this.previous,modal.store.confirmed,'undo'),'is-quiet');
    this.retry=modal.button(this.feedback,tr("Повторить", "Try again"),()=>this.retryChange());
    this.refresh();
  }
  reveal() {
    if(this.single)this.collapse.setExpanded(true,{animate:false});
    return this.trigger.disabled ? (this.single ? this.collapse.summary : this.help.parentNode.querySelector('summary')) : this.trigger;
  }
  refresh() {
    const {modal}=this,{store}=modal,{confirmed,value}=store;
    const input=confirmed.input,single=!this.twoButtonOnly && singleButton(value.input),quick=value.quickEditEnabled;
    if (this.dialog && !this.saving && !this.dialog.saving && (store.readOnly || !sameHardware(this.dialog.base,value))) {
      this.dialog.close(false);
      modal.announce(tr("Настройки оборудования изменились. Начните обучение заново.", "Your device settings changed. Start assigning keys again."));
    }
    if (single!==this.single) {
      this.single=single;
      this.singleInfo.hidden=!single;
      this.collapse.setExpanded(false,{animate:false});
      (single ? this.fold : this.row).appendChild(this.body);
      this.setting.setName(single?tr("Клавиши холста", "Canvas shortcuts"):tr("Клавиши пера", "Pen button shortcuts"));
      this.trigger.textContent=single?tr("Настроить клавиши", "Set shortcuts"):tr("Обучить раскладку", "Assign keys");
      this.description.textContent=single?tr("Эти клавиши работают независимо от боковой кнопки.", "These keys work independently of the side button."):tr("Назначьте те же клавиши кнопкам пера в драйвере планшета.", "Assign these same keys to your pen buttons in the tablet driver.");
    }
    const roles=roleLabels(single,quick);
    this.gestures.textContent=tr("Один клик — действие с объектом через 250 мс, двойной — эскиз. Если начать писать, одиночный клик отменится.", "Press once to act on an object after 250 ms, or twice to toggle sketch mode. Start writing to cancel a single press.")+
      (quick?tr(" Удержание от 250 мс — быстрое редактирование.", " Hold for 250 ms to use Quick Edit."):'')+tr(" В открытом Pie клик сразу меняет раздел.", " When the pie menu is open, a single press switches pages immediately.");
    this.help.textContent=tr("Первая клавиша подтверждает символ, открывает меню фигуры, меняет раздел Pie или отменяет штриховое удаление. Удерживайте её и двигайте перо или мышь, чтобы перемещать холст. Двойное нажатие отменяет последнее действие при письме или закрывает инструмент.\nВторая клавиша переключает эскиз", "Use the first key to accept a symbol, open a shape menu, switch pie menu pages, or cancel a scratch-out gesture. Hold it and move your pen or mouse to pan. Press twice to undo while writing or to exit the current tool.\nThe second key toggles sketch mode")+
      (quick?tr(" и при удержании от 250 мс открывает быстрое редактирование.", " when you tap it. Hold it for 250 ms to use Quick Edit."):'.')+tr("\nИспользуйте F1–F24, буквы, цифры, знаки, пробел или цифровой блок с Num Lock. Положение клавиши не зависит от языка ввода.", "\nChoose F1–F24, a letter, a number, a punctuation key, Space, or a keypad key with Num Lock on. Graphite uses the physical key, even if you switch keyboard layouts.");
    for(const {role,label,key} of this.keys) {
      label.textContent=roles[role];key.textContent=bindingLabel(input[role]);
    }
    const disabled=!!(this.saving || store.readOnly || !sameHardware(confirmed,value));
    for(const button of [this.trigger,this.undo,this.reset,this.retry])button.disabled=disabled;
    this.setting.settingEl.classList.toggle('is-modified',!samePair(input,INPUT_DEFAULTS));
    if(this.result && !samePair(input,this.result))this.result=this.previous=null;
    if(this.failure && !sameHardware(confirmed,this.failure.base))this.failure=null;
    this.feedback.hidden=!this.result && !this.failure;
    this.undo.hidden=!this.previous || !!this.failure;
    this.retry.hidden=!this.failure;
    this.message.textContent=this.failure?tr("Не удалось сохранить клавиши.", "Couldn’t save your shortcuts."):this.result?
      `✓ ${modal.draft?tr("Раскладка выбрана", "Shortcuts selected"):store.deviceStorage?.scope==='device'?tr("Раскладка сохранена", "Shortcuts saved"):tr("Раскладка применена на этот сеанс", "Shortcuts set for this session")}: ${roles.lower.toLowerCase()} — ${bindingLabel(input.lower)}, ${roles.upper.toLowerCase()} — ${bindingLabel(input.upper)}.`:'';
  }
  open() {
    if(this.trigger.disabled || this.modal.closed || this.dialog)return;
    this.dialog=new BindingDialog(this,this.modal.store.confirmed);
    this.dialog.open();
  }
  retryChange() {
    if(this.failure) return this.save(this.failure.pair,this.failure.base,this.failure.kind);
  }
  async save(pair,base,kind) {
    const {modal}=this,{store}=modal;
    if(!pair || modal.closed || store.readOnly || this.saving || !sameHardware(base,store.value))return false;
    const before=base.input,{lower,upper}=pair;
    this.saving=true;this.refresh();
    try {
      // Keep the optimistic pair out of the UI until the device write succeeds.
      // Comparing both old keys (even when one is unchanged) also protects swaps.
      await this.write({'input.lower':lower,'input.upper':upper},{expected:{
        'input.lower':before.lower,'input.upper':before.upper,'input.profile':before.profile,'pieMenu.huionFix':base.pieMenu.huionFix
      }});
      if(modal.closed)return true;
      modal.failed.delete('input.lower');modal.failed.delete('input.upper');
      this.failure=null;
      if(kind==='undo')this.previous=null;
      else if(!samePair(before,pair))this.previous={lower:before.lower,upper:before.upper};
      this.result={lower,upper};
      return true;
    } catch(error) {
      if(kind!=='learn' && error?.code!=='SETTINGS_CONFLICT')this.failure={pair,base,kind};
      return false;
    } finally {
      this.saving=false;
      if(!modal.closed)modal.refresh();
    }
  }
  finish() { this.collapse.finish(); }
  destroy() { this.dialog?.close(false);this.collapse.destroy();this.previous=this.failure=this.result=null; }
}
module.exports={BindingControl};
