const { tr, locale, localized } = require("../../engine/i18n");
const {openDocument}=require('../../engine/storage/reader');
const {check,utf8,LIMITS}=require('../../engine/storage/primitives');
const {createCopy,freeName}=require('./migration');
const {readBytes}=require('./source');
const {formats,hints,modeOf}=require('./formats');
const {settingRow}=require('../settings/controls');
const {animateHeight}=require('../settings/disclosure');
const {cloneMenuSurface,finishMenuPageTransition}=require('../menu-motion');
const {segmented,OptionPicker}=require('../settings/option-picker');
const {labels,size,resumable,problem,canRevert,showReport}=require('./report');

const operationCatalog=localized(()=>({
  file:[tr("Экспорт в JSON", "Export to JSON"),tr("Сохранить отдельный файл с диска или из редактора.", "Save a separate file from the version on disk or the one in the editor."),tr("проверка проверить файл .bak копия", "check verify file .bak backup copy")],
  convert:[tr("Изменить формат", "Change format"),tr("Сравнить размеры и оптимизировать открытый конспект.", "Compare file sizes and optimize the current drawing."),tr("сжатие оптимизация конвертер", "compression optimize convert converter")],
  import:[tr("Импорт из JSON", "Import from JSON"),tr("Создать новый конспект из файла на устройстве.", "Create a drawing from a file on your device."),tr("импортировать", "import")],
  batch:[tr("Папка или хранилище", "Folder or vault"),tr("Экспортировать или изменить формат нескольких конспектов.", "Export or convert several drawings at once."),tr("массовый перенос папки", "bulk batch transfer folders")],
  recovery:[tr("Восстановление", "Recovery"),tr("Восстановить копию или продолжить прерванный перенос.", "Restore a backup or resume an interrupted transfer."),tr("резервные копии журнал откат", "backups history log rollback revert")]
}));
const storageSearch=localized(()=>Object.entries(operationCatalog()).map(([key,[label,description,keywords]])=>({
  id:`storage.${key}`,category:'storage',storageAction:key,label,description,keywords
})));
const backupName=path=>path.replace(/\.(graphite|gph)$/i,tr(" — копия.$1", " — Copy.$1"));
const date=time=>new Date(time).toLocaleString(locale());

function mountStorage(modal,panel){
  const operations=operationCatalog();
  const privacy=tr("В копию попадут скрытые ответы, резервы и личные образцы почерка.", "This copy will include hidden answers, saved frame content, and your personal handwriting samples.");
  const {plugin,targetView:view}=modal,m=plugin.migration;
  const groups=new Map(Array.from(panel.querySelectorAll('.graphite-settings-group'),g=>[g.dataset.group,g]));
  const current=groups.get('document'),transfer=groups.get('transfer');
  if(!m){current.hidden=transfer.hidden=true;return;}
  const file=view?.file,vault=m.vault,el=modal.el.bind(modal);
  const row=(host,label,desc)=>settingRow(modal.Setting,host,label,desc);
  const actions=host=>el('div',host,'graphite-storage-actions');
  const controls=new Map(),bindings=[];
  let active,controller,closed=false,verifyButton;
  panel.classList.add('graphite-storage-panel');

  // One inline form at a time. Its controls own only the lifetime of that form.
  const form=el('section',null,'graphite-storage-form'),body=el('div',form);
  const feedback=el('div',form,'graphite-storage-feedback');
  const status=el('div',feedback,'setting-item-description');status.setAttribute('role','status');
  const stop=modal.button(feedback,tr("Остановить", "Stop"),cancel);stop.hidden=feedback.hidden=true;
  const release=()=>{for(const binding of bindings.splice(0))binding.destroy();body.replaceChildren();};
  const finish=()=>{for(const {slot} of controls.values())finishMenuPageTransition(slot);};
  modal.disposables.push({finish,destroy(){closed=true;controller?.abort();finish();release();}});

  function toggle(host,key,label=operations[key][0]){
    const button=modal.button(host,label,()=>active===key?back():show(key));
    button.dataset.storageAction=key;button.setAttribute('aria-expanded','false');
    const anchor=host.closest('.setting-item')||current;
    const slot=el('div',anchor===current?current:transfer,'graphite-storage-slot');
    slot.hidden=true;slot.id=`graphite-storage-${key}`;button.setAttribute('aria-controls',slot.id);
    controls.set(key,{anchor,slot,button,label});
  }
  let heading,meta,state;
  function describe(){
    if(!file)return;
    const s=view.file===file?view.session:null;
    const parts=file.path.split('/');heading.textContent=parts.pop();heading.setAttribute('aria-description',file.path);
    meta.textContent=[labels[modeOf(s)],size(file.stat?.size),parts.join('/')].filter(Boolean).join(' · ');
    state.textContent=s?.conflict?tr("Конфликт версий", "Version conflict"):view.lastSaveError?tr("Ошибка записи", "Save failed"):view.saveTask?tr("Сохранение…", "Saving…"):
      view.dirty?tr("Есть изменения", "Unsaved changes"):s?.readOnly||!s?tr("Только чтение", "Read-only"):tr("Сохранено", "Saved");
    state.classList.toggle('graphite-storage-error',!!(s?.conflict||view.lastSaveError));
  }
  if(file){
    current.classList.add('graphite-storage-file');current.setAttribute('aria-label',tr("Открытый конспект", "Current drawing"));
    heading=current.querySelector('h4');state=el('span',heading.parentNode,'graphite-storage-status');
    meta=el('div',current,'setting-item-description');describe();
    const buttons=actions(current);
    verifyButton=modal.button(buttons,tr("Проверить файл", "Check file"),()=>run(verify,{quick:true}));
    toggle(buttons,'file');toggle(buttons,'convert');
  }else{
    el('div',current,'setting-item-description',tr("Откройте конспект Graphite, чтобы проверить файл, экспортировать его или изменить формат.", "Open a Graphite drawing to check, export, or convert it."));
    current.tabIndex=-1;
  }
  for(const [key,label] of [['import',tr("Импортировать…", "Import…")],['batch',tr("Выбрать…", "Choose…")],['recovery',tr("Открыть", "Open")]]){
    const [name,desc]=operations[key];
    toggle(row(transfer,name,desc).controlEl,key,label);
  }
  const help=el('details',panel,'graphite-setting-details');el('summary',help,'',tr("Форматы и инструменты", "Formats and tools"));
  const docs=el('p',help,'graphite-storage-docs');
  for(const [label,path] of [[tr("Инструкция", "Guide"),'docs/format/README.md'],[tr("Формат GRPH", "GRPH format"),'docs/format/grph-2.0.md'],[tr("Конвертер Python", "Python converter"),'tools/graphite.py']]){
    const a=el('a',docs,'external-link',label);a.href=`https://github.com/Allotrope-Labs/graphite/blob/master/${path}`;a.rel='noopener noreferrer';a.target='_blank';
  }

  function message(text='',kind=''){
    feedback.hidden=!text;status.textContent=text;
    status.classList.toggle('graphite-storage-error',kind==='error');
    status.classList.toggle('graphite-storage-ok',kind==='ok');
  }
  function cancel(){
    if(!controller||stop.hidden)return;
    stop.disabled=true;controller.abort();status.textContent=tr("Остановка после текущего файла…", "Stopping after the current file…");
  }
  async function run(task,{quick=false,canStop=false}={}){
    if(closed||controller)return;
    const focus=modal.ownerDoc.activeElement;
    controller=new AbortController();const {signal}=controller;
    (quick?current:form).appendChild(feedback);
    if(verifyButton)verifyButton.disabled=true;
    for(const {button} of controls.values())button.disabled=true;
    body.inert=true;body.setAttribute('aria-busy','true');stop.hidden=!canStop;stop.disabled=false;
    message(quick?tr("Проверка файла…", "Checking file…"):tr("Выполняется…", "Working…"));
    if(canStop)feedback.scrollIntoView?.({block:'nearest'});
    const progress=(n,total,batch)=>{
      if(closed||signal.aborted)return;
      const e=batch.entries[n-1];status.textContent=[tr("{0} из {1}", "{0} of {1}", n, total),e.path,e.bytes==null?'':size(e.bytes)].filter(Boolean).join(' · ');
    };
    try{
      const result=await task({signal,progress});
      if(!closed&&!signal.aborted)message(result?.path?tr("Копия создана · {0}", "Copy created · {0}", result.path):result?.text??result??'',result?.kind??'ok');
    }catch(error){if(!closed&&!signal.aborted)message(error.message.replace(/^Graphite \[\w+\] /,''),'error');}
    finally{
      controller=null;
      if(!closed){
        if(verifyButton)verifyButton.disabled=false;
        for(const {button} of controls.values())button.disabled=false;
        body.inert=false;body.removeAttribute('aria-busy');stop.hidden=true;describe();
        if(signal.aborted)message(tr("Остановлено. Если запись уже началась, её результаты доступны в журнале.", "Stopped. If Graphite started writing files, you can see the results in the log."));
        if(modal.category==='storage'){
          if(!feedback.hidden)feedback.scrollIntoView?.({block:'nearest'});
          const now=modal.ownerDoc.activeElement;
          if((now===modal.ownerDoc.body||now===stop)&&panel.contains(focus)&&!focus.closest('[hidden]'))focus.focus({preventScroll:true});
        }
      }
    }
  }
  function action(host,label,task,{confirm,style='',canStop=false}={}){
    return modal.button(host,label,()=>{
      if(controller||closed)return;
      if(!confirm)return run(task,{canStop});
      modal.showPrompt(typeof confirm==='function'?confirm():confirm,[[tr("Отмена", "Cancel"),()=>modal.dismissPrompt()],[label,()=>{
        modal.dismissPrompt();return run(task,{canStop});
      }]]);
    },style,bindings);
  }
  function field(host,label,value,description){
    const setting=row(host,label,description);let input;
    setting.addText(text=>{input=text.inputEl;text.setValue(value);});
    input.setAttribute('aria-label',label);input.oninput=()=>message();
    return {input,setting};
  }
  function picker(host,label,options,value,onChange,description){
    const setting=row(host,label,description);
    const p=new OptionPicker(setting.controlEl,{label,options,value,onChange,overlays:modal.overlays,motionQuery:modal.motionQuery,setIcon:modal.setIcon});
    bindings.push(p);return {picker:p,setting};
  }
  function choice(host,label,options,value,changed){
    const tabs=segmented(host,{label,options,value,onChange:next=>{tabs.setValue(next);message();changed(next);}});
    bindings.push(tabs);return tabs;
  }
  function safeView(){check(view.file===file&&view.documentLoaded&&!view.saveTask&&!view.drawing,tr("Вернитесь к конспекту и дождитесь окончания записи.", "Go back to the drawing and wait for it to finish saving."));}
  async function verify({signal}){
    const data=await readBytes(vault,file,signal),opened=await openDocument(data,{signal});
    await opened.materialize();
    return tr("Файл проверен · {0} · {1}", "File verified · {0} · {1}", labels[modeOf(opened)], size(data.length));
  }
  function exportForm(){
    if(view.session?.conflict||view.lastSaveError||view.dirty){
      const block=el('div',body);
      const local=field(block,tr("Локальные правки", "Local edits"),freeName(vault,backupName(file.path)),tr("Создать отдельный конспект JSON с текущими изменениями.", "Create a separate JSON drawing that includes your current edits."));
      const buttons=actions(block);
      action(buttons,tr("Сохранить копию", "Save a copy"),()=>{safeView();return m.importJSON(view.getViewData(),local.input.value,'json');});
      if(view.session?.conflict)action(buttons,tr("Открыть с диска", "Open from disk"),async({signal})=>{
        safeView();await view.rescueSnapshot();signal.throwIfAborted();await view.onLoadFile(file,{replace:true});modal.close();
      },{confirm:tr("Сохранить локальные правки в журнал и открыть «{0}» с диска? История действий сбросится.", "Save your local edits in the log and reopen “{0}” from disk? This clears the undo history.", file.path)});
      else action(buttons,tr("Повторить запись", "Try saving again"),async()=>{
        safeView();await view.saveNow();check(!view.dirty&&!view.lastSaveError,tr("Не удалось сохранить изменения.", "Couldn’t save your changes."));
        block.hidden=true;return tr("Изменения сохранены.", "Changes saved.");
      });
    }
    let editor=false;
    if(view.documentLoaded){
      const version=row(body,tr("Версия для экспорта", "Version to export"),tr("Последняя сохранённая версия.", "The last saved version."));
      choice(version.controlEl,tr("Версия для экспорта", "Version to export"),[{value:'disk',label:tr("С диска", "On disk")},{value:'editor',label:tr("Из редактора", "In the editor")}],'disk',value=>{
        editor=value==='editor';version.setDesc(editor?tr("Включить текущие правки, даже если они ещё не сохранены.", "Include your latest edits, even if you haven’t saved them yet."):tr("Последняя сохранённая версия.", "The last saved version."));
      });
    }
    const {input}=field(body,tr("Путь для JSON в хранилище", "JSON file path in the vault"),freeName(vault,file.path+'.json'),privacy);
    action(actions(body),tr("Экспортировать в JSON", "Export to JSON"),()=>m.exportJSON(file,input.value,editor?view:undefined),{style:'mod-cta'});
    const copy=row(body,tr("Точная копия файла", "Exact copy"),tr("Сохранить исходные данные с диска рядом с конспектом.", "Save the original data from disk alongside the drawing."));
    action(copy.controlEl,tr("Сохранить .bak", "Save .bak"),()=>m.exportRaw(file,freeName(vault,file.path+'.bak')));
  }
  function importForm(){
    const source=row(body,tr("Файл JSON", "JSON file"),tr("Выберите файл на устройстве.", "Choose a file on your device."));
    const upload=el('input',source.controlEl);upload.type='file';upload.accept='.json,application/json';upload.hidden=true;
    modal.button(source.controlEl,tr("Выбрать файл…", "Choose file…"),()=>upload.click(),'',bindings);
    const {input}=field(body,tr("Новый конспект", "New drawing"),freeName(vault,tr("Импорт.graphite", "Imported.graphite")),tr("Укажите путь внутри хранилища.", "Enter a path inside your vault."));
    const format=picker(body,tr("Формат конспекта", "Drawing format"),formats,modal.store.value.newDocumentFormat,update);
    function update(){format.setting.setDesc(hints[format.picker.value]);message();}
    const create=action(actions(body),tr("Проверить и создать", "Verify and create"),async({signal})=>{
      const source=upload.files[0];check(source&&source.size<=LIMITS.file,tr("Выберите JSON размером до 512 МиБ.", "Choose a JSON file up to 512 MiB."));
      const data=await source.arrayBuffer();signal.throwIfAborted();
      const created=await m.importJSON(data,input.value,format.picker.value);
      return tr("Конспект создан · {0}", "Drawing created · {0}", created.path);
    },{style:'mod-cta'});
    create.disabled=true;update();
    upload.onchange=()=>{
      const sourceFile=upload.files[0];create.disabled=!sourceFile;message();
      source.setDesc(sourceFile?`${sourceFile.name} · ${size(sourceFile.size)}`:tr("Выберите файл на устройстве.", "Choose a file on your device."));
      if(sourceFile)input.value=freeName(vault,sourceFile.name.replace(/(?:\.(?:graphite|gph))?\.json$/i,'')+'.graphite');
    };
  }

  function planForm(many){
    let folder,all=false,plan;
    if(many){
      const scope=row(body,tr("Область переноса", "Which drawings to include"),tr("Включая вложенные папки.", "Includes subfolders."));
      choice(scope.controlEl,tr("Область переноса", "Which drawings to include"),[{value:'folder',label:tr("Папка", "Folder")},{value:'all',label:tr("Всё хранилище", "Entire vault")}],'folder',value=>{
        all=value==='all';folder.setting.settingEl.hidden=all;update();
      });
      folder=field(body,tr("Исходная папка", "Source folder"),file?.parent?.isRoot?.()?'':file?.parent?.path||'');
      folder.input.placeholder=tr("Например, Учёба/Лекции", "For example, Classes/Lectures");folder.input.oninput=update;
      const suggestions=el('datalist',body);suggestions.id='graphite-storage-folders';folder.input.setAttribute('list',suggestions.id);
      for(const dir of vault.getAllFolders?.()||[])el('option',suggestions).value=dir.path;
    }
    let exporting=many;
    if(many)choice(row(body,tr("Действие", "Action")).controlEl,tr("Действие", "Action"),[{value:'export',label:tr("Создать копии в JSON", "Create JSON copies")},
      {value:'convert',label:tr("Изменить формат", "Change format")}],'export',value=>{exporting=value==='export';update();});
    const format=picker(body,tr("Новый формат", "New format"),formats,'grph',update);
    const dest=many&&field(body,tr("Папка для копий", "Destination folder"),'Graphite JSON',privacy);if(dest)dest.input.oninput=update;
    const output=el('div',body,'graphite-storage-report'),buttons=actions(body);
    const calculate=action(buttons,tr("Рассчитать план", "Preview changes"),async opts=>{
      reset();
      const to=exporting?'export':format.picker.value,destination=exporting?dest.input.value.trim():undefined;
      if(many&&!all)check(folder.input.value.trim(),tr("Укажите папку или выберите «Всё хранилище».", "Enter a folder or select Entire vault."));
      const files=many?m.files(all?'':folder.input.value.trim(),destination):[file];
      if(!many)check(!view.dirty,tr("Сохраните правки перед расчётом.", "Save your edits before previewing changes."));
      opts.signal.throwIfAborted();
      plan=await m.plan(files,to,{...opts,destination});opts.signal.throwIfAborted();
      render();
      if(!apply.hidden)return {text:tr("Проверьте план перед запуском.", "Review the plan before you start."),kind:''};
      if(plan.entries.some(problem))return {text:tr("Не удалось подготовить файлы. Проверьте список.", "Couldn’t prepare the files. Check the list for details."),kind:'error'};
      if(plan.entries.length)return {text:tr("Изменения не требуются.", "No changes needed."),kind:''};
    },{style:'mod-cta',canStop:true});
    const apply=action(buttons,tr("Выполнить план", "Run transfer"),async opts=>{
      await m.run(plan,opts);if(closed)return;
      render();return resultMessage(plan);
    },{style:'mod-cta',canStop:true,confirm:()=>confirmation(plan)});
    function render(){
      showReport(el,output,plan);apply.hidden=!plan?.entries.some(resumable);
      calculate.classList.toggle('mod-cta',apply.hidden);
    }
    function reset(){plan=null;render();}
    function update(){
      reset();message();const to=format.picker.value;
      if(dest)dest.setting.settingEl.hidden=!exporting;
      format.setting.settingEl.hidden=exporting;
      format.setting.setDesc(tr("{0} Перед заменой Graphite проверит резервную копию в {1}.", "{0} Before replacing anything, Graphite will verify the backup in {1}.", hints[to], m.history.root));
    }
    update();
  }
  function resultMessage(batch){
    if(batch.entries.some(problem))return {text:tr("Некоторые файлы не обработаны. Проверьте список.", "Some files couldn’t be processed. Check the list for details."),kind:'error'};
    return batch.to==='export'?tr("Копии сохранены в папке «{0}».", "Copies saved in “{0}”.", batch.destination):tr("Перенос завершён.", "Transfer complete.");
  }
  function confirmation(batch){
    const work=batch.entries.filter(resumable);
    if(batch.to==='export')return tr("Создать копии в папке «{0}»? Файлов в плане — {1}.", "Create {1} {1:copy|copies} in “{0}”?", batch.destination, work.length);
    const target=work.length===1?tr("файла «{0}»", "“{0}”", work[0].path):tr("выбранных файлов ({0})", "{0} selected files", work.length);
    const reload=work.some(e=>e.open&&(e.compacted||e.reload))?tr(" Открытый конспект будет загружен заново. История действий сбросится.", " The open drawing will reload and its undo history will be cleared."):'';
    return tr("Изменить формат {0} на «{1}»? Graphite заменит оригиналы после проверки резервных копий.{2}", "Convert {0} to {1}? Graphite will verify the backups before replacing the originals.{2}", target, labels[batch.to], reload);
  }

  function recoveryForm(){
    choice(body,tr("Восстановление", "Recovery"),[{value:'copies',label:tr("Резервные копии", "Backups")},{value:'history',label:tr("Журнал переноса", "Transfer log")}],'copies',value=>{
      resizeForm(()=>{copies.hidden=value!=='copies';history.hidden=!copies.hidden;});
    });
    const copies=el('div',body),history=el('div',body);history.hidden=true;
    let records=[],batches=[];
    const record=picker(copies,tr("Копия", "Backup"),[],'',pickRecord);
    const path=field(copies,tr("Восстановить рядом", "Restore as a copy"),'', tr("Исходный файл останется на месте.", "The original file stays where it is."));
    const buttons=actions(copies);
    const selected=()=>records[record.picker.value],choose=()=>batches[batch.picker.value];
    const create=action(buttons,tr("Создать копию", "Create copy"),()=>{
      const r=selected(),name=path.input.value.trim();check(name,tr("Укажите имя нового конспекта.", "Enter a name for the new drawing."));
      return r.raw?m.importJSON(r.raw,name,'json'):m.restore(r,name);
    },{style:'mod-cta'});
    path.input.oninput=()=>{create.disabled=!path.input.value.trim();message();};
    action(buttons,tr("Сохранить .bak", "Save .bak"),async()=>{const r=selected();return createCopy(vault,freeName(vault,r.path+'.bak'),r.raw?utf8(r.raw):await m.history.read(r));});
    const original=row(copies,tr("Вернуть исходный файл", "Restore original file"),tr("Откат доступен только до следующей правки конспекта.", "You can only roll back until the next time you edit the drawing."));
    action(original.controlEl,tr("Откатить файл", "Roll back file"),async()=>{await m.restore(selected());await refresh();return tr("Исходный файл восстановлен.", "Original file restored.");},
      {confirm:()=>tr("Заменить «{0}» версией до переноса от {1}? Более поздние правки заблокируют откат.", "Replace “{0}” with the pre-transfer version from {1}? Graphite won’t replace it if you’ve made edits since then.", selected().path, date(selected().time)),style:'is-destructive'});
    const batch=picker(history,tr("Операция", "Operation"),[],'',pickBatch),output=el('div',history,'graphite-storage-report');
    const historyButtons=actions(history);
    const resume=action(historyButtons,tr("Продолжить перенос", "Resume transfer"),async opts=>{
      const b=choose();await m.run(b,opts);await refresh();return resultMessage(b);
    },{confirm:()=>confirmation(choose()),canStop:true});
    const revert=action(historyButtons,tr("Откатить перенос", "Roll back transfer"),async opts=>{
      const b=choose();await m.rollback(b,opts);await refresh();
      return b.entries.some(problem)?{text:tr("Проверьте список. Часть файлов осталась без изменений.", "Check the list. Some files were left as they were."),kind:'error'}:tr("Откат завершён.", "Rollback complete.");
    },{confirm:()=>{
      const files=choose().entries.filter(canRevert);
      return tr("Вернуть {0} из резервных копий? Конспекты с последующими правками останутся без изменений.", "Restore {0} from backup? Drawings edited since the transfer will be left as they are.", files.length===1?`«${files[0].path}»`:tr("файлы ({0})", "{0} files", files.length));
    },style:'is-destructive',canStop:true});
    const footer=row(body,tr("Папка восстановления", "Recovery folder"),m.history.root),reload=action(footer.controlEl,tr("Обновить", "Refresh"),refresh);
    function pickRecord(){
      message();const e=selected();
      record.picker.button.hidden=path.setting.settingEl.hidden=buttons.hidden=!e;
      record.setting.setDesc(e?[e.path,e.time?date(e.time):tr("В памяти", "In memory"),labels[e.kind],labels[e.status],e.size?size(e.size):''].filter(Boolean).join(' · '):tr("Пока нет копий для восстановления.", "No backups to restore yet."));
      path.input.value=e?freeName(vault,backupName(e.path)):'';create.disabled=!e;
      original.settingEl.hidden=e?.kind!=='migration'||e.status!=='verified';
    }
    function pickBatch(){
      message();const b=choose();batch.picker.button.hidden=!b;
      batch.setting.setDesc(b?tr("Файлов — {0}", "Files: {0}", b.entries.length):tr("Здесь появятся результаты переноса и экспорта.", "Your transfer and export results will appear here."));
      resume.hidden=!b?.entries.some(resumable);
      revert.hidden=!b||b.to==='export'||!b.entries.some(canRevert);
      historyButtons.hidden=resume.hidden&&revert.hidden;showReport(el,output,b);
    }
    async function refresh(){
      const last=selected(),lastBatch=choose();
      const [files,plans]=await Promise.all([m.history.list(),m.batches()]);
      if(closed||!body.contains(copies))return;
      records=files;batches=plans;
      for(const [path,raw] of plugin.unsavedSnapshots||[])records.unshift({path,raw,kind:'unsaved',status:'prepared'});
      const idx=records.findIndex(r=>last?r.id===last.id&&r.path===last.path:r.path===file?.path);
      record.picker.setOptions(records.map((r,value)=>({value,label:r.path.split('/').pop(),description:`${r.time?date(r.time):tr("В памяти", "In memory")} · ${labels[r.kind]} · ${r.path}`}))).setValue(Math.max(0,idx));
      batch.picker.setOptions(batches.map((b,value)=>({value,label:`${date(Number(b.id.split('-')[0]))} · ${labels[b.to]}`,description:b.entries[0]?.path}))).setValue(Math.max(0,batches.findIndex(b=>b.id===lastBatch?.id)));
      resizeForm(()=>{pickRecord();pickBatch();reload.disabled=false;});
    }
    pickRecord();pickBatch();reload.disabled=true;record.setting.setDesc(tr("Загрузка копий…", "Loading backups…"));batch.setting.setDesc(tr("Загрузка журнала…", "Loading log…"));
    void refresh().catch(error=>{
      if(!closed&&body.contains(copies)){reload.disabled=false;pickRecord();pickBatch();message(error.message,'error');}
    });
  }

  // The slot contains the form's margins. Read its painted height before
  // retiring the last effect so a rapid reversal starts at the same frame.
  const height=slot=>slot.getBoundingClientRect?.().height||0;
  function expand(entry,before){
    const {slot,anchor}=entry;
    animateHeight(modal,slot,before,height(slot),()=>{
      if(closed||controls.get(active)!==entry||modal.category!=='storage'||!slot.isConnected)return;
      const work=modal.work.getBoundingClientRect(),top=anchor.getBoundingClientRect().top;
      const delta=Math.min(top-work.top-12,slot.getBoundingClientRect().bottom-work.bottom+16);
      if(delta>0)modal.work.scrollBy({top:delta,behavior:modal.motionQuery.matches?'instant':'smooth'});
    });
  }
  function resizeForm(change){
    const entry=controls.get(active);
    const before=height(entry.slot);finishMenuPageTransition(entry.slot);
    change();expand(entry,before);
  }
  function collapse(entry){
    const {button,slot,label}=entry,before=height(slot);
    active=null;finishMenuPageTransition(slot);modal.overlays.close(false);
    button.setAttribute('aria-expanded','false');button.textContent=label;
    if(body.contains(modal.ownerDoc.activeElement))button.focus({preventScroll:true});
    // Only an inert visual copy remains during the exit. Release handlers
    // immediately, including if another operation opens on the same frame.
    const snapshot=before&&!modal.motionQuery.matches&&slot.animate?cloneMenuSurface(form):null;
    form.remove();release();slot.inert=true;
    if(snapshot){slot.appendChild(snapshot.element);snapshot.restoreScroll();}
    animateHeight(modal,slot,before,0,()=>{slot.hidden=true;slot.replaceChildren();});
  }
  function show(key){
    if(controller||closed||modal.prompt)return;
    const next=controls.get(key);
    if(active&&key!==active)collapse(controls.get(active));
    message();describe();
    if(!next){if(key){current.focus({preventScroll:true});current.scrollIntoView?.({block:'nearest'});}return;}
    next.button.focus({preventScroll:true});next.button.scrollIntoView?.({block:'nearest'});
    if(!active){
      const before=height(next.slot);finishMenuPageTransition(next.slot);
      active=key;next.slot.hidden=next.slot.inert=false;next.slot.appendChild(form);form.appendChild(feedback);
      next.button.setAttribute('aria-expanded','true');form.setAttribute('aria-label',operations[key][0]);
      if(next.anchor!==current)next.button.textContent=tr("Свернуть", "Collapse");
      if(key==='file')exportForm();
      else if(key==='import')importForm();
      else if(key==='recovery')recoveryForm();
      else planForm(key==='batch');
      expand(next,before);
    }
  }
  function back(){
    if(controller){cancel();return true;}
    if(!active)return false;
    const {button}=controls.get(active);show();button.focus({preventScroll:true});button.scrollIntoView?.({block:'nearest'});return true;
  }
  return {show,back,describe,finish};
}
module.exports={mountStorage,get storageSearch(){return storageSearch();}};
