const { tr } = require("../../engine/i18n");
const { get } = require("./normalize");
const { presentation, dependency, defaultLabel } = require("./presentation");
const { OptionPicker } = require("./option-picker");
const { decorateLabel } = require("./beta-icon");

function settingRow(Setting,panel,label,description,type) {
  const setting=new Setting(panel).setName(label);
  if(description)setting.setDesc(description);
  setting.settingEl.classList.add("graphite-settings-row");
  if(type)setting.settingEl.classList.add(`graphite-settings-${type}-row`);
  return setting;
}

function addControl(modal, panel, descriptor, Setting) {
  const { APPLY_LABELS } = require('./presentation');
  const d=presentation(descriptor),setting=settingRow(Setting,panel,d.label,d.description,d.type);
  if(d.id==='language')d.default=modal.store.defaultLanguage;
  const label=decorateLabel(setting.nameEl,d);
  const row=setting.settingEl;row.dataset.setting=d.id;
  const controls=setting.controlEl,details=modal.el("details",setting.infoEl,"graphite-setting-details");
  modal.el("summary",details,"",tr("Подробнее", "Learn more"));modal.el("p",details,"graphite-setting-help",d.help);
  const storage=modal.store.deviceStorage;
  const scope=d.scope!=="device"?tr("Общее для хранилища", "Shared across this vault"):d.id.startsWith('input.') && storage.scope==='vault'
    ? tr("Только на время работы плагина: локальное хранилище недоступно", "For this session only. Local storage is unavailable") : storage.label;
  const meta=modal.el("p",details,"graphite-setting-meta",tr("По умолчанию: {0} · {1}. {2}.", "Default: {0} · {1}. {2}.", defaultLabel(d), APPLY_LABELS[d.apply], scope));
  meta.id=`graphite-setting-help-${d.id.replace(/\./g,"-")}`;
  const reason=modal.el("p",setting.infoEl,"graphite-setting-dependency");reason.hidden=true;
  let input,component,number,reset,selectOptions;
  if(d.type==="boolean")setting.addToggle(toggle=>{component=toggle;input=toggle.toggleEl;input.querySelector("input")?.setAttribute("aria-label",d.label);});
  else if(d.id==='menuSide') {
    component=require('./menu-side-preview').menuSideControl(modal,panel,controls,d,value=>save(value));
    modal.disposables.push(component);input=component.element;
  } else if(d.type==="select") {
    const options=selectOptions=Object.entries(d.options).filter(([value])=>d.id!=="pressureSource"||value!=="native"||modal.plugin?.isWindowsNativeAvailable?.()===true);
    const stored=get(modal.store.value,d.id),value=options.some(([option])=>option===String(stored))?stored:d.default;
    const createIcon = d.id === 'canvasCursorStyle' ? (option,doc) => {
      const sample=doc.createElement('span'); sample.className='graphite-cursor-sample';
      sample.setAttribute('data-cursor',option.value);return sample;
    } : undefined;
    component=new OptionPicker(controls,{label,options:options.map(([value,label])=>({value,label})),value,onChange:value=>save(value),overlays:modal.overlays,motionQuery:modal.motionQuery,setIcon:modal.setIcon,createIcon});
    modal.disposables.push(component);input=component.button;
  } else if(d.type==="color") {
    component=new (require("./color-control").SettingsColorControl)(modal,controls,d,value=>save(value));modal.disposables.push(component);input=component.button;
  } else {
    setting.addSlider(slider=>{component=slider;input=slider.sliderEl;slider.setLimits(d.min,d.max,d.step);});
    const hitArea=modal.el("div",controls,"graphite-settings-slider");hitArea.appendChild(input.parentNode===controls?input:input.parentNode);
    for(const readout of controls.querySelectorAll(".slider-value"))readout.hidden=true;
    setting.addText(text=>{number=text.inputEl;number.type="number";number.classList.add("graphite-settings-number");});
    number.setAttribute("aria-label",d.label);for(const key of ["min","max","step"])number[key]=d[key];
    if(d.unit&&!(d.category==="controls"&&d.unit==="×"))modal.el("span",controls,"graphite-settings-unit",d.unit);
  }
  input.id=`graphite-setting-${d.id.replace(/\./g,"-")}`;input.setAttribute("aria-label",label);input.setAttribute("aria-describedby",meta.id);
  if(d.note){
    const note=modal.el("p",panel,"graphite-settings-help graphite-settings-note",d.note);
    note.id=`${input.id}-note`;
    input.setAttribute("aria-describedby",`${note.id} ${meta.id}`);
  }
  const entry={input,number,row,component,descriptor:d,editing:false,reason};modal.controls.set(d.id,entry);
  entry.focusEl=d.type==="boolean"&&input.tabIndex<0?input.querySelector("input")||input:input;
  if(d.id==='menuSide')input.tabIndex=-1;
   entry.show=(value,force=false)=>{if(selectOptions&&!selectOptions.some(([option])=>option===String(value)))value=d.default;entry.rendering=true;try{if(force||d.type==="color"||entry.shown!==value){component.setValue(value);entry.shown=value;}if(number)number.value=String(value);const checkbox=d.type==="boolean"?input.querySelector("input"):null;if(checkbox)checkbox.checked=!!value;}finally{entry.rendering=false;}};
  entry.show(get(modal.store.value,d.id));
   entry.cancel=()=>{const pointer=entry.pointer;entry.editing=false;entry.pointer=null;if(pointer!=null&&input.hasPointerCapture?.(pointer))input.releasePointerCapture(pointer);number?.removeAttribute("aria-invalid");modal.failed.delete(d.id);modal.previewPreference(d.id,undefined);entry.show(get(modal.store.confirmed,d.id),true);row.classList.remove("is-editing");};
  const save=value=>{
    if(entry.rendering||modal.closed||modal.store.readOnly)return;
    entry.editing=false;row.classList.remove("is-editing");
    const patch={[d.id]:value,...(d.id==="symbols.mode"?{"symbols.enabled":value!=="off"}:{})};
    const before=modal.store.value.pieMenu;
    const saving=modal.commit(patch);modal.previewPreference(d.id,undefined);
    return saving.then(ok=>{
      if(!ok||modal.closed)return ok;
      const after=modal.store.confirmed.pieMenu;
      if(d.id.startsWith("pieMenu.")&&((d.id!=="pieMenu.fastMs"&&after.fastMs!==before.fastMs)||(d.id!=="pieMenu.maxPressure"&&after.maxPressure!==before.maxPressure)))modal.announce(tr("Связанные значения давления и времени скорректированы автоматически.", "Graphite adjusted the related pressure and timing settings automatically."));
      return ok;
    });
  };
  if(d.type==="boolean")component.onChange(value=>save(value));
  if(d.type==="number") {
    const valid=()=>number.value.trim()!==""&&Number.isFinite(Number(number.value))&&Number(number.value)>=d.min&&Number(number.value)<=d.max;
    const editing=()=>{entry.editing=true;row.classList.add("is-editing");};
    input.addEventListener("pointerdown",event=>{if(modal.store.readOnly||entry.pointer!=null||event.isPrimary===false||event.button>0)return;editing();entry.pointer=event.pointerId;try{input.setPointerCapture(event.pointerId);}catch{}});
    input.addEventListener("input",()=>{if(modal.store.readOnly)return;editing();number.value=input.value;modal.previewPreference(d.id,Number(input.value));});
    input.addEventListener("pointerup",event=>{if(entry.pointer!==event.pointerId)return;entry.pointer=null;save(Number(input.value));if(input.hasPointerCapture?.(event.pointerId))input.releasePointerCapture(event.pointerId);});
    for(const type of ["pointercancel","lostpointercapture"])input.addEventListener(type,()=>{if(entry.pointer!=null)entry.cancel();});
    input.addEventListener("change",()=>{if(entry.pointer==null&&entry.editing)save(Number(input.value));});
    number.addEventListener("input",()=>{if(modal.store.readOnly)return;editing();number.setAttribute("aria-invalid",String(!valid()));modal.previewPreference(d.id,valid()?Number(number.value):undefined);});
    number.addEventListener("blur",()=>{if(entry.editing&&valid())save(Number(number.value));});
    number.addEventListener("keydown",event=>{if(event.key==="Enter"&&valid()){event.preventDefault();save(Number(number.value));}});
  }
  const resetValue=()=>{if(!modal.closed&&!modal.store.readOnly){entry.cancel();save(d.id==='language'?null:d.default);}};
  setting.addExtraButton(button=>{reset=button;button.setIcon("rotate-ccw").onClick(resetValue);});
  reset.extraSettingsEl.classList.add("graphite-settings-reset-value");reset.extraSettingsEl.setAttribute("aria-label",tr("Сбросить: {0}", "Reset {0}", d.label));reset.extraSettingsEl.setAttribute("role","button");entry.reset=reset;
  if(reset.extraSettingsEl.tabIndex<0){reset.extraSettingsEl.tabIndex=0;reset.extraSettingsEl.addEventListener("keydown",event=>{if(!event.defaultPrevented&&(event.key==="Enter"||event.key===" ")){event.preventDefault();resetValue();}});}
  entry.refresh=()=>{const message=dependency(d,modal.store.value);reason.textContent=message;reason.hidden=!message;row.classList.toggle("is-dependent",!!message);row.classList.toggle("is-failed",modal.failed.has(d.id));row.classList.toggle("is-modified",d.id==='language'?modal.store.languageOverride!=null:JSON.stringify(get(modal.store.value,d.id))!==JSON.stringify(d.default));};
  return entry;
}
module.exports={addControl,settingRow};
