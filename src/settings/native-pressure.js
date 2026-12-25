// Full-only descriptions live apart from the persistent device schema.
const {tr}=require('../../engine/i18n');
function intentText(){
  return tr('Intent Hold работает с Pointer Events и в режиме «Автоматически». Нажим при письме не меняется. В Windows Native компенсация отключена.', 'Intent Hold works in Pointer Events and Automatic modes. Ink pressure stays the same. Windows Native uses its own pressure readings.');
}
function diagnostics(){
  return ['nativeDiagnostics',tr('Диагностика Windows Native','Windows Native diagnostics'),tr('Только на время записи отчёта: дополнительно проверить сигналы HID Windows. Для обычной работы достаточно Pointer Events.', 'Include Windows HID signals when recording a diagnostic report. For everyday writing, Pointer Events is enough.')];
}
function pressureCopy(){
  return ['pressureSource','input',tr('Источник давления','Pressure source'),tr('Откуда получать нажим пера.','Choose how Graphite reads pen pressure.'),tr('Автоматически — Pointer Events без запуска Windows helper.\nPointer Events — обычный ввод.\nWindows native — дополнительный Raw Input helper, включаемый явно на Windows. При его недоступности продолжают работать Pointer Events.', 'Automatic — use Pointer Events without starting the Windows helper.\nPointer Events — use standard pen input.\nWindows Native — start the optional Windows Raw Input helper. If it’s unavailable, Graphite falls back to Pointer Events.'),tr('native raw input pointer windows драйвер','native raw input pointer windows driver')];
}
function status(diagnostics){
  if(!diagnostics)return tr('Windows Raw Input не используется на этой платформе.', 'Windows Raw Input isn’t available on this platform.');
  switch(diagnostics.status){
    case 'queued':return tr('Windows Raw Input: фоновый запуск запланирован; обычный ввод уже работает.', 'Windows Raw Input will start in the background. You can already write using standard input.');
    case 'starting':return tr('Windows Raw Input: запуск PowerShell и компиляция helper…', 'Windows Raw Input: Starting PowerShell and compiling the helper…');
    case 'ready':{
      const devices=diagnostics.devices===null?tr('число HID-устройств неизвестно','HID device count unknown'):tr('HID-устройств: {0}','HID devices: {0}',diagnostics.devices);
      const reports=diagnostics.receivedPressure?tr('; отчёты давления получены','; pressure data received'):tr('; отчётов давления пока нет','; no pressure data yet');
      return tr('Windows Raw Input: готов; {0}{1}.','Windows Raw Input: Ready · {0}{1}.',devices,reports);
    }
    case 'unavailable':return tr('Windows Raw Input недоступен: {0}','Windows Raw Input unavailable: {0}',diagnostics.error||tr('причина не определена','unknown cause'));
    default:return tr('Windows Raw Input: ожидание открытия Pie-поверхности.','Windows Raw Input: Waiting for the pie menu to open.');
  }
}
function description(){
  return {label:tr('Windows native','Windows Native'),help:tr('По умолчанию Pointer Events; Windows native включается явно. При недоступности native используется Pointer Events.', 'Pointer Events is the default. If you enable Windows Native and it’s unavailable, Graphite falls back to Pointer Events.')};
}
function summary(plugin){
  const native=plugin.penPressureSource?.status || (plugin.isWindowsNativeAvailable?.()?tr('выключен','off'):tr('недоступен','unavailable'));
  return ` · Windows Native: ${native}`;
}
function contact(element){
  element.textContent=tr('Windows Raw Input: нативное давление принято в активном контакте.', 'Windows Raw Input: Receiving pressure from the current pen contact.');
  return ' · Windows Raw Input';
}
function advice(network){
  return network ? tr('Рекомендуем доступ к сети и Windows Native. Включайте их по желанию.', 'We recommend network access and Windows Native. Both are optional.')
    : tr('Рекомендуем Windows Native. Включайте по желанию.','We recommend Windows Native. It’s optional.');
}
function setup(host){
  if(host.plugin.isWindowsNativeAvailable()){
    const pressure=host.control('pressureSource');
    pressure.row.querySelector('.setting-item-description').textContent='';
    host.recommendation(pressure.row.querySelector('.setting-item-info'),
      tr('Для точного нажима рекомендуем Windows Native.', 'For more precise pressure readings, we recommend Windows Native.'));
  }else host.el('p',host.page,'setting-item-description',tr('Источник давления — Pointer Events. Windows Native доступен только в Windows.', 'Your pen uses Pointer Events. Windows Native is only available on Windows.'));
}
function mountHardware(modal,panel){
  const sources=require('./schema').SETTINGS_BY_ID.get('pressureSource').options;
  modal.el('p',panel,'graphite-settings-help',modal.store.deviceStorage.label);
  modal.hardwareStatus=modal.el('pre',panel,'graphite-settings-diagnostics');
  let source;
  const display=value=>{
    const view=modal.targetView,actual=view?.inkPressure?.history?.at(-1)?.source || view?.pieMenu?.lastPressureSource || 'pointer';
    modal.hardwareStatus.textContent=tr('Выбрано: {0}\nФактический источник последнего контакта: {1}{2}\n', 'Selected: {0}\nPressure source on last contact: {1}{2}\n', sources[modal.store.confirmed.pressureSource], sources[actual] || sources.pointer, view?.pendingHardware ? tr('\nИзменение ожидает завершения контакта.', '\nChanges will take effect when you lift your pen.') : '')+
      (value ? tr('Windows helper: {0}\nУстройств: {1}\nДавление: {2}{3}', 'Windows helper: {0}\nDevices: {1}\nPressure: {2}{3}', value.status, value.devices ?? '—', value.receivedPressure ? tr('получено', 'received') : tr('ожидание', 'waiting'), value.error ? `\n${value.error}` : '') : tr('Windows native недоступен. Используются Pointer Events.', 'Windows Native is unavailable. Using Pointer Events instead.'));
  };
  modal.updateHardwareStatus=()=>{
    const next=modal.plugin.getPenPressureSource();
    if(next!==source){modal.unsubscribeHardware?.();source=next;modal.unsubscribeHardware=source?.subscribeStatus(display);}
    reconnect.disabled=!source;display(source?.getDiagnostics?.());
  };
  const reconnect=modal.button(panel,tr('Переподключить helper','Reconnect helper'),()=>{
    const retry=()=>{
      if(modal.closed)return;
      modal.updateHardwareStatus();if(!source)return;
      if(modal.piePanel?.testPointerId!=null||modal.piePanel?.testPie?.isActive||modal.app.workspace.getLeavesOfType('graphite-canvas').some(leaf=>leaf.view?.settingsContactBusy?.())){modal.reconnectTimer=modal.ownerWin.setTimeout(retry,80);return;}
      source.stop();source.queueStart();modal.updateHardwareStatus();
    };
    modal.ownerWin.clearTimeout(modal.reconnectTimer);retry();
  });
  modal.updateHardwareStatus();
  if(require('../features').developerTools)modal.button(panel,tr('Диагностика ввода (15 секунд)','Run input diagnostics (15 seconds)'),()=>{
    modal.afterClose=modal.plugin.inputDiagnosticCommand;modal.close();
  });
}
function statusElement(panel){return panel.createEl('p',{cls:'graphite-pie-native-status'});}
module.exports={intentText,diagnostics,pressureCopy,status,description,summary,contact,advice,setup,mountHardware,statusElement};
