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
module.exports={registerDiagnostics};
