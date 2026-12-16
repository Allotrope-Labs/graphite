const {readDocument}=require('../../engine/storage/reader');
const {check,utf8,LIMITS}=require('../../engine/storage/primitives');
const {createCopy,freeName}=require('./migration');
const {readBytes,isBinary}=require('./source');
const {settingRow}=require('../settings/controls');
const {animateHeight}=require('../settings/disclosure');
const {cloneMenuSurface,finishMenuPageTransition}=require('../menu-motion');
const {segmented,OptionPicker}=require('../settings/option-picker');
const {labels,size,resumable,problem,canRevert,showReport}=require('./report');

const operations={
  file:['Экспорт в JSON','Сохранить отдельный файл с диска или из редактора.','проверка проверить файл .bak копия'],
  convert:['Изменить формат','Преобразовать открытый конспект в GRPH или JSON.'],
  import:['Импорт из JSON','Создать новый конспект из файла на устройстве.','импортировать'],
  batch:['Папка или хранилище','Экспортировать или изменить формат нескольких конспектов.','массовый перенос папки'],
  recovery:['Восстановление','Восстановить копию или продолжить прерванный перенос.','резервные копии журнал откат']
};
const storageSearch=Object.entries(operations).map(([key,[label,description,keywords]])=>({
  id:`storage.${key}`,category:'storage',storageAction:key,label,description,keywords
}));
const formats=[{value:'grph',label:'Компактный GRPH'},{value:'json',label:'Читаемый JSON'}];
const privacy='В копию попадут скрытые ответы, резервы и личные образцы почерка.';
const compatibility='Для обычного конспекта нужен GRPH 1.0. После сохранения сайта нужен GRPH 1.1 и поддержка схемы 7 на всех устройствах.';
const backupName=path=>path.replace(/\.(graphite|gph)$/i,' — копия.$1');
const date=time=>new Date(time).toLocaleString('ru-RU');

function mountStorage(modal,panel){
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
  const stop=modal.button(feedback,'Остановить',cancel);stop.hidden=feedback.hidden=true;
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
    const parts=file.path.split('/');heading.textContent=parts.pop();heading.title=file.path;
    meta.textContent=[labels[s?.format],size(file.stat?.size),s?.schema!=null?`схема ${s.schema}`:'',parts.join('/')].filter(Boolean).join(' · ');
    state.textContent=s?.conflict?'Конфликт версий':view.lastSaveError?'Ошибка записи':view.saveTask?'Сохранение…':
      view.dirty?'Есть изменения':s?.readOnly||!s?'Только чтение':'Сохранено';
    state.classList.toggle('graphite-storage-error',!!(s?.conflict||view.lastSaveError));
  }
  if(file){
    current.classList.add('graphite-storage-file');current.setAttribute('aria-label','Открытый конспект');
    heading=current.querySelector('h4');state=el('span',heading.parentNode,'graphite-storage-status');
    meta=el('div',current,'setting-item-description');describe();
    const buttons=actions(current);
    verifyButton=modal.button(buttons,'Проверить файл',()=>run(verify,{quick:true}));
    toggle(buttons,'file');toggle(buttons,'convert');
  }else{
    el('div',current,'setting-item-description','Откройте конспект Graphite, чтобы проверить файл, экспортировать его или изменить формат.');
    current.tabIndex=-1;
  }
  for(const [key,label] of [['import','Импортировать…'],['batch','Выбрать…'],['recovery','Открыть']]){
    const [name,desc]=operations[key];
    toggle(row(transfer,name,desc).controlEl,key,label);
  }
  const help=el('details',panel,'graphite-setting-details');el('summary',help,'','Форматы и инструменты');
  const docs=el('p',help,'graphite-storage-docs');
  for(const [label,path] of [['Инструкция','docs/format/README.md'],['Формат GRPH','docs/format/grph-1.0.md'],['Конвертер Python','tools/graphite.py']]){
    const a=el('a',docs,'external-link',label);a.href=`https://github.com/DM-13-Prod/graphite/blob/master/${path}`;a.rel='noopener noreferrer';a.target='_blank';
  }

  function message(text='',kind=''){
    feedback.hidden=!text;status.textContent=text;
    status.classList.toggle('graphite-storage-error',kind==='error');
    status.classList.toggle('graphite-storage-ok',kind==='ok');
  }
  function cancel(){
    if(!controller||stop.hidden)return;
    stop.disabled=true;controller.abort();status.textContent='Остановка после текущего файла…';
  }
  async function run(task,{quick=false,canStop=false}={}){
    if(closed||controller)return;
    const focus=modal.ownerDoc.activeElement;
    controller=new AbortController();const {signal}=controller;
    (quick?current:form).appendChild(feedback);
    if(verifyButton)verifyButton.disabled=true;
    for(const {button} of controls.values())button.disabled=true;
    body.inert=true;body.setAttribute('aria-busy','true');stop.hidden=!canStop;stop.disabled=false;
    message(quick?'Проверка файла…':'Выполняется…');
    if(canStop)feedback.scrollIntoView?.({block:'nearest'});
    const progress=(n,total,batch)=>{
      if(closed||signal.aborted)return;
      const e=batch.entries[n-1];status.textContent=[`${n} из ${total}`,e.path,e.bytes==null?'':size(e.bytes)].filter(Boolean).join(' · ');
    };
    try{
      const result=await task({signal,progress});
      if(!closed&&!signal.aborted)message(result?.path?`Копия создана · ${result.path}`:result?.text??result??'',result?.kind??'ok');
    }catch(error){if(!closed&&!signal.aborted)message(error.message.replace(/^Graphite \[\w+\] /,''),'error');}
    finally{
      controller=null;
      if(!closed){
        if(verifyButton)verifyButton.disabled=false;
        for(const {button} of controls.values())button.disabled=false;
        body.inert=false;body.removeAttribute('aria-busy');stop.hidden=true;describe();
        if(signal.aborted)message('Остановлено. Если запись уже началась, её результаты доступны в журнале.');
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
      modal.showPrompt(typeof confirm==='function'?confirm():confirm,[['Отмена',()=>modal.dismissPrompt()],[label,()=>{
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
  function safeView(){check(view.file===file&&view.documentLoaded&&!view.saveTask&&!view.drawing,'Вернитесь к конспекту и дождитесь окончания записи.');}
  async function verify({signal}){
    const data=await readBytes(vault,file,signal),tree=await readDocument(data,{signal});
    const format=isBinary(data)?(tree.version===7?'GRPH 1.1':'GRPH 1.0'):'JSON';
    return `Файл проверен · ${format} · схема ${tree.version??'legacy'} · ${size(data.length)}`;
  }
  function exportForm(){
    if(view.session?.conflict||view.lastSaveError||view.dirty){
      const block=el('div',body);
      const local=field(block,'Локальные правки',freeName(vault,backupName(file.path)),'Создать отдельный конспект JSON с текущими изменениями.');
      const buttons=actions(block);
      action(buttons,'Сохранить копию',()=>{safeView();return m.importJSON(view.getViewData(),local.input.value,'json');});
      if(view.session?.conflict)action(buttons,'Открыть с диска',async({signal})=>{
        safeView();await view.rescueSnapshot();signal.throwIfAborted();await view.onLoadFile(file,{replace:true});modal.close();
      },{confirm:`Сохранить локальные правки в журнал и открыть «${file.path}» с диска? История действий сбросится.`});
      else action(buttons,'Повторить запись',async()=>{
        safeView();await view.saveNow();check(!view.dirty&&!view.lastSaveError,'Не удалось сохранить изменения.');
        block.hidden=true;return 'Изменения сохранены.';
      });
    }
    let editor=false;
    if(view.documentLoaded){
      const version=row(body,'Версия для экспорта','Последняя сохранённая версия.');
      choice(version.controlEl,'Версия для экспорта',[{value:'disk',label:'С диска'},{value:'editor',label:'Из редактора'}],'disk',value=>{
        editor=value==='editor';version.setDesc(editor?'Включить текущие правки, даже если они ещё не сохранены.':'Последняя сохранённая версия.');
      });
    }
    const {input}=field(body,'Путь для JSON в хранилище',freeName(vault,file.path+'.json'),privacy);
    action(actions(body),'Экспортировать в JSON',()=>m.exportJSON(file,input.value,editor?view:undefined),{style:'mod-cta'});
    const copy=row(body,'Точная копия файла','Сохранить исходные данные с диска рядом с конспектом.');
    action(copy.controlEl,'Сохранить .bak',()=>m.exportRaw(file,freeName(vault,file.path+'.bak')));
  }
  function importForm(){
    const source=row(body,'Файл JSON','Выберите файл на устройстве.');
    const upload=el('input',source.controlEl);upload.type='file';upload.accept='.json,application/json';upload.hidden=true;
    modal.button(source.controlEl,'Выбрать файл…',()=>upload.click(),'',bindings);
    const {input}=field(body,'Новый конспект',freeName(vault,'Импорт.graphite'),'Укажите путь внутри хранилища.');
    const format=picker(body,'Формат конспекта',formats,modal.store.value.newDocumentFormat,update);
    function update(){format.setting.setDesc(format.picker.value==='grph'?compatibility:'Graphite 0.19.6 читает JSON схемы 6. После сохранения сайта схема 7 сохраняется и в JSON.');message();}
    const create=action(actions(body),'Проверить и создать',async({signal})=>{
      const source=upload.files[0];check(source&&source.size<=LIMITS.file,'Выберите JSON размером до 512 МиБ.');
      const data=await source.arrayBuffer();signal.throwIfAborted();
      const created=await m.importJSON(data,input.value,format.picker.value);
      return `Конспект создан · ${created.path}`;
    },{style:'mod-cta'});
    create.disabled=true;update();
    upload.onchange=()=>{
      const sourceFile=upload.files[0];create.disabled=!sourceFile;message();
      source.setDesc(sourceFile?`${sourceFile.name} · ${size(sourceFile.size)}`:'Выберите файл на устройстве.');
      if(sourceFile)input.value=freeName(vault,sourceFile.name.replace(/(?:\.(?:graphite|gph))?\.json$/i,'')+'.graphite');
    };
  }

  function planForm(many){
    let folder,all=false,plan;
    if(many){
      const scope=row(body,'Область переноса','Включая вложенные папки.');
      choice(scope.controlEl,'Область переноса',[{value:'folder',label:'Папка'},{value:'all',label:'Всё хранилище'}],'folder',value=>{
        all=value==='all';folder.setting.settingEl.hidden=all;update();
      });
      folder=field(body,'Исходная папка',file?.parent?.isRoot?.()?'':file?.parent?.path||'');
      folder.input.placeholder='Например, Учёба/Лекции';folder.input.oninput=update;
      const suggestions=el('datalist',body);suggestions.id='graphite-storage-folders';folder.input.setAttribute('list',suggestions.id);
      for(const dir of vault.getAllFolders?.()||[])el('option',suggestions).value=dir.path;
    }
    const options=many?[{value:'export',label:'Создать копии в JSON',description:'Сохранить оригиналы на месте'},
      ...formats.map(f=>({...f,label:`Преобразовать в ${labels[f.value]}`,description:'Изменить файлы на месте'}))]:formats;
    const format=picker(body,many?'Действие':'Новый формат',options,many?'export':view.session?.format==='grph'?'json':'grph',update);
    const dest=many&&field(body,'Папка для копий','Graphite JSON',privacy);if(dest)dest.input.oninput=update;
    const output=el('div',body,'graphite-storage-report'),buttons=actions(body);
    const calculate=action(buttons,'Рассчитать план',async opts=>{
      reset();
      const to=format.picker.value,destination=to==='export'?dest.input.value.trim():undefined;
      if(many&&!all)check(folder.input.value.trim(),'Укажите папку или выберите «Всё хранилище».');
      const files=many?m.files(all?'':folder.input.value.trim(),destination):[file];
      if(!many&&view.dirty&&!view.session?.conflict){safeView();await view.saveNow();}
      opts.signal.throwIfAborted();
      plan=await m.plan(files,to,{...opts,destination});opts.signal.throwIfAborted();
      render();
      if(!apply.hidden)return {text:'Проверьте план перед запуском.',kind:''};
      if(plan.entries.some(problem))return {text:'Не удалось подготовить файлы. Проверьте список.',kind:'error'};
      if(plan.entries.length)return {text:'Изменения не требуются.',kind:''};
    },{style:'mod-cta',canStop:true});
    const apply=action(buttons,'Выполнить план',async opts=>{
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
      if(dest)dest.setting.settingEl.hidden=to!=='export';
      format.setting.setDesc(to==='export'?'Сохранить копии с исходной структурой папок. Оригиналы останутся на месте.':
        `Формат изменится на месте. Перед заменой Graphite проверит резервную копию в ${m.history.root}.${to==='grph'?' '+compatibility:''}`);
    }
    update();
  }
  function resultMessage(batch){
    if(batch.entries.some(problem))return {text:'Некоторые файлы не обработаны. Проверьте список.',kind:'error'};
    return batch.to==='export'?`Копии сохранены в папке «${batch.destination}».`:'Перенос завершён.';
  }
  function confirmation(batch){
    const work=batch.entries.filter(resumable);
    if(batch.to==='export')return `Создать копии в папке «${batch.destination}»? Файлов в плане — ${work.length}.`;
    const target=work.length===1?`файла «${work[0].path}»`:`выбранных файлов (${work.length})`;
    return `Изменить формат ${target} на ${labels[batch.to]}? Graphite заменит оригиналы после проверки резервных копий.`;
  }

  function recoveryForm(){
    choice(body,'Восстановление',[{value:'copies',label:'Резервные копии'},{value:'history',label:'Журнал переноса'}],'copies',value=>{
      resizeForm(()=>{copies.hidden=value!=='copies';history.hidden=!copies.hidden;});
    });
    const copies=el('div',body),history=el('div',body);history.hidden=true;
    let records=[],batches=[];
    const record=picker(copies,'Копия',[],'',pickRecord);
    const path=field(copies,'Восстановить рядом','', 'Исходный файл останется на месте.');
    const buttons=actions(copies);
    const selected=()=>records[record.picker.value],choose=()=>batches[batch.picker.value];
    const create=action(buttons,'Создать копию',()=>{
      const r=selected(),name=path.input.value.trim();check(name,'Укажите имя нового конспекта.');
      return r.raw?m.importJSON(r.raw,name,'json'):m.restore(r,name);
    },{style:'mod-cta'});
    path.input.oninput=()=>{create.disabled=!path.input.value.trim();message();};
    action(buttons,'Сохранить .bak',async()=>{const r=selected();return createCopy(vault,freeName(vault,r.path+'.bak'),r.raw?utf8(r.raw):await m.history.read(r));});
    const original=row(copies,'Вернуть исходный файл','Откат доступен только до следующей правки конспекта.');
    action(original.controlEl,'Откатить файл',async()=>{await m.restore(selected());await refresh();return 'Исходный файл восстановлен.';},
      {confirm:()=>`Заменить «${selected().path}» версией до переноса от ${date(selected().time)}? Более поздние правки заблокируют откат.`,style:'is-destructive'});
    const batch=picker(history,'Операция',[],'',pickBatch),output=el('div',history,'graphite-storage-report');
    const historyButtons=actions(history);
    const resume=action(historyButtons,'Продолжить перенос',async opts=>{
      const b=choose();await m.run(b,opts);await refresh();return resultMessage(b);
    },{confirm:()=>confirmation(choose()),canStop:true});
    const revert=action(historyButtons,'Откатить перенос',async opts=>{
      const b=choose();await m.rollback(b,opts);await refresh();
      return b.entries.some(problem)?{text:'Проверьте список. Часть файлов осталась без изменений.',kind:'error'}:'Откат завершён.';
    },{confirm:()=>{
      const files=choose().entries.filter(canRevert);
      return `Вернуть ${files.length===1?`«${files[0].path}»`:`файлы (${files.length})`} из резервных копий? Конспекты с последующими правками останутся без изменений.`;
    },style:'is-destructive',canStop:true});
    const footer=row(body,'Папка восстановления',m.history.root),reload=action(footer.controlEl,'Обновить',refresh);
    function pickRecord(){
      message();const e=selected();
      record.picker.button.hidden=path.setting.settingEl.hidden=buttons.hidden=!e;
      record.setting.setDesc(e?[e.path,e.time?date(e.time):'В памяти',labels[e.kind],labels[e.status],e.size?size(e.size):''].filter(Boolean).join(' · '):'Пока нет копий для восстановления.');
      path.input.value=e?freeName(vault,backupName(e.path)):'';create.disabled=!e;
      original.settingEl.hidden=e?.kind!=='migration'||e.status!=='verified';
    }
    function pickBatch(){
      message();const b=choose();batch.picker.button.hidden=!b;
      batch.setting.setDesc(b?`Файлов — ${b.entries.length}`:'Здесь появятся результаты переноса и экспорта.');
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
      record.picker.setOptions(records.map((r,value)=>({value,label:r.path.split('/').pop(),description:`${r.time?date(r.time):'В памяти'} · ${labels[r.kind]} · ${r.path}`}))).setValue(Math.max(0,idx));
      batch.picker.setOptions(batches.map((b,value)=>({value,label:`${date(Number(b.id.split('-')[0]))} · ${labels[b.to]}`,description:b.entries[0]?.path}))).setValue(Math.max(0,batches.findIndex(b=>b.id===lastBatch?.id)));
      resizeForm(()=>{pickRecord();pickBatch();reload.disabled=false;});
    }
    pickRecord();pickBatch();reload.disabled=true;record.setting.setDesc('Загрузка копий…');batch.setting.setDesc('Загрузка журнала…');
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
      if(next.anchor!==current)next.button.textContent='Свернуть';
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
module.exports={mountStorage,storageSearch};
