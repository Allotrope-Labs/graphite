const {tr}=require('../engine/i18n');
const {captureInputDiagnostics}=require('./input-diagnostics');

function registerDiagnostics(plugin,register,canvasCommand,Modal,Notice){
  class InputDiagnosticsModal extends Modal {
    constructor(app, report) {
      super(app);
      this.report = JSON.stringify(report, null, 2);
      this.summary = `${report.summary} · Windows Native: ${report.nativeStatus}${report.overflow?tr(" · Достигнут предел записи", " · Recording limit reached"):''}`;
    }
    onOpen() {
      this.modalEl?.classList.add('graphite-diagnostics-modal');
      this.contentEl.createEl('h2',{text:tr('Диагностика ввода','Input diagnostics')});
      this.contentEl.createEl('p',{text:this.summary});
      const field=this.contentEl.createEl('textarea');
      field.value=this.report;field.readOnly=true;
      this.contentEl.createEl('button',{text:tr('Скопировать отчёт','Copy report')}).addEventListener('click',async()=>{
        try {
          await field.ownerDocument.defaultView.navigator.clipboard.writeText(this.report);
          new Notice(tr('Отчёт скопирован.','Report copied.'));
        } catch {
          field.focus();field.select();
          new Notice(tr('Нажмите Ctrl+C, чтобы скопировать выделенный отчёт.','Press Ctrl+C to copy the selected report.'));
        }
      });
    }
    onClose(){this.contentEl.empty();if(plugin.diagnosticModal===this)plugin.diagnosticModal=null;}
  }
  plugin.inputDiagnosticCommand=(detailed=false)=>{
    const view=plugin.getActiveGraphiteView();
    if(!view){new Notice(tr('Откройте файл .gph или .graphite.','Open a .gph or .graphite file first.'));return;}
    if(view.inputDiagnostics){view.inputDiagnostics.stop();return;}
    view.inputDiagnostics=captureInputDiagnostics(view,report=>{
      view.inputDiagnostics=null;
      if(report&&!plugin.unloading){
        plugin.diagnosticModal?.close();
        plugin.diagnosticModal=new InputDiagnosticsModal(plugin.app,report);plugin.diagnosticModal.open();
      }
    },{detailed});
    new Notice(detailed ? tr('Запись ввода: повторите жест на холсте. Отчёт откроется через 15 секунд.', 'Recording input. Repeat the gesture on the canvas. Your report will open in 15 seconds.') : tr('Диагностика пера: нажмите кнопки в воздухе, затем коснитесь холста и проведите линию. Отчёт откроется через 15 секунд.', 'Pen diagnostics: Press the buttons while hovering, then touch the canvas and draw a line. Your report will open in 15 seconds.'));
  };
  register({id:'diagnose-pen-input',name:tr('Отладка: диагностика кнопки пера (15 секунд)','Debug: Test pen buttons (15 seconds)'),checkCallback:canvasCommand(()=>plugin.inputDiagnosticCommand())});
  register({id:'trace-input',name:tr('Отладка: подробная трассировка ввода (15 секунд)','Debug: Record a detailed input trace (15 seconds)'),checkCallback:canvasCommand(()=>plugin.inputDiagnosticCommand(true))});
}
function recordCommand(){
  return ['record-default-symbols',tr('Отладка: записать встроенную базу символов','Debug: Record the built-in symbol library'),true];
}
const libraryRecording={
  symbols:require('../engine/symbol-catalog').ALL_SYMBOLS,minimum:10,key:'debugSamples',source:'recorded',filename:'default_templates.json',
  heading(el){
    el.createEl('h2',{text:tr('Запись встроенной базы Graphite','Record the built-in Graphite symbol library')});
    el.createEl('p',{text:tr('Запишите 10–20 живых примеров каждого знака. Экспорт создаст JSON для default_templates.json; векторные заготовки не считаются записями пера.', 'Draw 10–20 examples of each symbol by hand. Export them as JSON for default_templates.json. Vector templates don’t count as pen samples.')});
  }
};
function recordingControls(modal,group,actions){
  modal.button(actions, tr('Записать события','Record input'),()=>{
    modal.afterClose=()=>modal.plugin.inputDiagnosticCommand(true);
    modal.close();
  });
  modal.el('p',group,'graphite-settings-help',tr('Проверки проходят в тестовом поле. Запись закроет настройки и соберёт события на активном холсте за 15 секунд.', 'Try your pen or touchscreen on the test pad. Recording closes settings and captures 15 seconds of input on the active canvas.'));
}
module.exports={registerDiagnostics,recordCommand,libraryRecording,recordingControls};
