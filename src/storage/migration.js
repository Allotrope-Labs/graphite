const { tr } = require("../../engine/i18n");
const {check,sha,exact,utf8,stringify,equalTree,bytes,LIMITS}=require('../../engine/storage/primitives');
const {readDocument,openDocument}=require('../../engine/storage/reader');
const {codecJob}=require('../../engine/storage/jobs');
const {coordinatorFor}=require('./session');
const {readBytes,isBinary,currentFile}=require('./source');
const {modeOf}=require('./formats');

let normalizePath=path=>path;
function setPathNormalizer(fn){normalizePath=fn;}
function safePath(value){
  const path=String(value||'').trim().replace(/\\/g,'/');
  check(path&&path.split('/').every(s=>s&&!s.startsWith('.')&&!/[\x00-\x1f:*?"<>|]|[. ]$/.test(s)),tr("Укажите путь внутри хранилища", "Enter a path inside your vault."));
  // Obsidian also folds uncommon spaces. Never silently redirect a validated
  // source or a restore destination to another file after normalization.
  const normalized=normalizePath(path);
  check(normalized===path,tr('Проверьте пробелы в пути','Check the spaces in this path.'));
  return normalized;
}
function drawing(path){return /\.(graphite|gph)$/i.test(path);}
const identity=path=>path.normalize('NFC').toLowerCase();
const actions=['json','grph','compact','export'];
function adopt(session,mode,hash,cache=null){
  if(!session)return;
  session.format=mode==='compact'?'grph':mode;
  session.profile=mode==='json'?undefined:mode==='compact'?'compact':'exact';
  session.hash=hash;session.cache=cache;session.verifiedText=null;session.stats=null;
}
function occupiedNames(vault,path){
  const parts=path.split('/');parts.pop();
  let folder=vault.getRoot?.();
  if(!folder?.children)return new Set(vault.getFiles().map(f=>identity(f.path)));
  for(const part of parts){
    const matches=folder.children.filter(f=>identity(f.name)===identity(part));
    if(!matches.length)return new Set();
    // Case-sensitive vaults may have multiple spellings of the same folder.
    if(matches.length>1)return new Set(vault.getFiles().map(f=>identity(f.path)));
    folder=matches[0];
    check(folder.children,tr('Путь занят файлом','A file occupies the folder path.'),'CONFLICT');
  }
  return new Set(folder.children.map(f=>identity(f.path)));
}
function freeName(vault,path,names=occupiedNames(vault,path)){
  const ext=path.match(/\.[^./]+$/)?.[0]||'',base=path.slice(0,path.length-ext.length);
  for(let i=1;;i++){
    const candidate=i===1?path:`${base} ${i}${ext}`;
    if(!names.has(identity(candidate))&&!vault.getAbstractFileByPath(candidate))return candidate;
  }
}
async function createCopy(vault,path,data){
  path=safePath(path);
  check(data.byteLength<=LIMITS.file,tr("Слишком большой файл. Используйте автономный экспорт.", "This file is too large. Use the standalone export tool instead."),'LIMIT');
  const available=freeName(vault,path);
  check(available===path,tr("Имя занято. Свободное имя — {0}", "That name is taken. Try {0}.", available),'CONFLICT');
  const parent=path.split('/').slice(0,-1).join('/');
  if(parent&&!vault.getAbstractFileByPath(parent))await vault.createFolder(parent);
  const file=await vault.createBinary(path,exact(data));
  check(await sha(await readBytes(vault,file))===await sha(data),tr("Не удалось подтвердить копию", "Couldn’t verify the copy."),'IO');return file;
}
class Migration {
  constructor(plugin){
    this.plugin=plugin;this.vault=plugin.app.vault;this.queue=coordinatorFor(this.vault);this.history=this.queue.history;
  }
  views(){return this.plugin.app.workspace.getLeavesOfType('graphite-canvas').map(l=>l.view);}
  owner(file){return this.views().find(v=>v.file===file&&v.session&&!v.session.readOnly);}
  convert(input,format,signal,session,task='convert'){
    const message={task,input,format};
    return this.queue.codec?this.queue.codec.run(message,{signal,transfer:true,session:session?.id}):codecJob(message,null,signal);
  }
  files(folder='',destination){
    const prefix=folder?safePath(folder)+'/':'';
    const excluded=[this.vault.configDir,this.history.root,destination].filter(Boolean).map(p=>identity(safePrefix(p)));
    function safePrefix(p){return p.replace(/\\/g,'/').replace(/\/$/,'')+'/';}
    return this.vault.getFiles().filter(f=>drawing(f.path)&&f.path.startsWith(prefix)&&!f.path.split('/').some(p=>p.startsWith('.'))&&
      !excluded.some(p=>identity(f.path).startsWith(p)))
      .sort((a,b)=>a.path.localeCompare(b.path));
  }
  async inspect(file,to,signal){
    const path=file.path,view=this.owner(file);
    check(drawing(path)&&safePath(path)===path,tr("Выберите файл Graphite", "Choose a Graphite file."));
    if(view?.saveTask)await view.saveTask;
    const data=await readBytes(this.vault,file,signal);
    const before=await sha(data),from=view?.session.hash===before?modeOf(view.session):isBinary(data)?'grph':'json';
    const entry={path,from,to,before,bytes:data.length,open:!!view,status:'planned'};
    if(to!=='export'&&view&&(!view.session||view.session.conflict||view.session.hash!==before||view.dirty||view.drawing||view.saveTask||view.toolHost?.busy))
      return {...entry,status:'conflict',error:tr("Вкладка занята или есть несохранённые изменения", "The tab is busy or has unsaved changes.")};
    if(to==='export'){
      const opened=await openDocument(data,{signal}),result=utf8(stringify(await opened.materialize(),true));
      return {...entry,from:modeOf(opened),targetBytes:result.length,after:await sha(result)};
    }
    const {skip,...result}=await this.convert(data,to,signal,null,'compare');currentFile(this.vault,file,path);
    // Autosave keeps the editor's precise points and undo stack. An explicit
    // conversion, however, must continue editing the exact bytes it converted.
    return {...entry,...result,reload:!!view?.session.stats?.compacted,status:skip?'skipped':'planned'};
  }
  async plan(files,to,{signal,progress=()=>{},destination}={}){
    check(actions.includes(to),tr("Неверное направление", "Invalid conversion target"));
    if(to==='export')destination=safePath(destination||'');
    const batch={id:`${Date.now()}-${crypto.randomUUID()}`,to,destination,entries:[],sequence:0};
    const seen=new Set(),occupied=to==='export'?new Set(this.vault.getFiles().map(f=>identity(f.path))):null;
    for(const file of files){
      signal?.throwIfAborted();
      try{
        const entry=await this.inspect(file,to,signal);
        if(to==='export'){
          entry.target=safePath(`${destination}/${entry.path}.json`);
          check(!seen.has(identity(entry.target)),tr("Выходное имя занято", "The destination filename is already in use."),'CONFLICT');seen.add(identity(entry.target));
          const existing=this.vault.getAbstractFileByPath(entry.target);
          if(existing){
            check(await sha(await readBytes(this.vault,existing,signal))===entry.after,tr("Выходное имя занято", "The destination filename is already in use."),'CONFLICT');
            entry.status='skipped';
          }else check(freeName(this.vault,entry.target,occupied)===entry.target,tr("Выходное имя занято", "The destination filename is already in use."),'CONFLICT');
        }
        batch.entries.push(entry);
      }catch(error){signal?.throwIfAborted();batch.entries.push({path:file.path,status:error.code==='CONFLICT'?'conflict':'failed',error:error.message});}
      progress(batch.entries.length,files.length,batch);
    }
    return batch;
  }
  async checkpoint(batch){
    await this.history.init();batch.sequence++;
    const path=this.history.path(batch.id,`batch${batch.sequence%2}`),a=this.vault.adapter;
    const value=JSON.stringify(batch);await a.write(path,value);
    check(await a.read(path)===value,tr("Не удалось проверить журнал переноса", "Couldn’t verify the transfer log."),'IO');
  }
  async batches(){
    const a=this.vault.adapter;if(!this.history.root||!a?.list||!await a.exists(this.history.root))return [];
    const seen=new Map();
    for(const path of (await a.list(this.history.root)).files){
      if(!/\.batch[01]$/.test(path))continue;
      try{
        const batch=JSON.parse(await a.read(path));
        if(this.history.path(batch.id,`batch${batch.sequence%2}`)!==path||!Array.isArray(batch.entries)||!actions.includes(batch.to))continue;
        if(!seen.has(batch.id)||seen.get(batch.id).sequence<batch.sequence)seen.set(batch.id,batch);
      }catch{/* The other slot retains the previous complete checkpoint. */}
    }
    return [...seen.values()].sort((a,b)=>b.id.localeCompare(a.id));
  }
  async apply(entry,batch,signal){
    check(drawing(safePath(entry.path))&&entry.to===batch.to,tr("Некорректная запись плана", "Invalid entry in the transfer plan"));
    const file=this.vault.getAbstractFileByPath(entry.path);check(file,tr("Исходник перемещён", "The source file has moved."),'CONFLICT');
    const view=entry.to==='export'?null:this.owner(file),session=view?.session;
    const reload=!!session?.stats?.compacted;
    if(view)check(!view.drawing&&!view.toolHost?.busy&&!view.saveTask&&!view.dirty&&!session.conflict&&!view.storageBusy,tr("Вкладка занята", "This tab is busy."),'CONFLICT');
    if(view)view.storageBusy=true;
    try{
      await this.queue.run(file,async()=>{
        const data=await readBytes(this.vault,file,signal),hash=await sha(data);
        if(entry.to==='export'){
          check(entry.target===`${safePath(batch.destination)}/${entry.path}.json`,tr("Некорректный путь экспорта", "Invalid export path"));
          const existing=this.vault.getAbstractFileByPath(entry.target);
          if(existing){check(await sha(await readBytes(this.vault,existing))===entry.after,tr("Выходное имя занято", "The destination filename is already in use."),'CONFLICT');return;}
          check(hash===entry.before,tr("Источник изменился", "The source file has changed."),'CONFLICT');
          const bytes=utf8(stringify(await readDocument(data,{signal}),true));
          check(await sha(bytes)===entry.after,tr("Изменён план экспорта", "The export plan has changed."),'CONFLICT');
          signal?.throwIfAborted();await createCopy(this.vault,entry.target,bytes);return;
        }
        if(hash===entry.after){
          await readDocument(data,{signal});
          check(entry.backup,tr("Обнаружена другая копия целевой версии", "Graphite found a different copy of the target version."),'CONFLICT');
          const record=(await this.history.list()).find(r=>r.id===entry.backup&&r.operation===batch.id&&r.path===entry.path&&r.before===entry.before&&r.after===hash);
          check(record,tr("Не найдена запись переноса", "Transfer record not found"),'CONFLICT');await this.history.read(record);
          if(record.status==='prepared')await this.history.record(record,'verified');
          if(session&&session.hash===entry.before)adopt(session,entry.to,hash);
          return;
        }
        check(hash===entry.before&&(!session||session.hash===hash),tr("Источник изменился", "The source file has changed."),'CONFLICT');
        const out=await this.convert(data,entry.to,signal,session);
        const target=await sha(out.bytes);
        check(!entry.sizes||target===entry.after,tr("Расчёт изменился. Рассчитайте план заново.", "The estimate has changed. Generate a new plan."),'CONFLICT');
        entry.after=target;entry.compacted=out.stats?.compacted||0;
        const current=()=>file.path===entry.path&&(!view||view.session===session&&view.file===file&&!view.dirty&&!view.drawing&&!view.closing);
        const result=await this.queue.publish(file,hash,out.bytes,{session,kind:'migration',signal,current,operation:batch.id,
          onPrepared:async record=>{
            entry.backup=record.id;entry.status='prepared';await this.checkpoint(batch);
            entry.status='writing';await this.checkpoint(batch);
          }});
        entry.backup=result.record?.id;
        adopt(session,entry.to,result.hash,out.cache);
      });
      if(view&&(entry.compacted||reload)&&view.session===session)await view.onLoadFile?.(file,{replace:true});
      await this.plugin.tagIndex?.read(file);
    }finally{if(view)view.storageBusy=false;}
  }
  async run(batch,{signal,progress=()=>{}}={}){
    check(!this.running,tr("Перенос уже выполняется", "A transfer is already in progress."));this.running=true;
    try{
      await this.checkpoint(batch);
      for(const [i,entry] of batch.entries.entries()){
        if(signal?.aborted)break;
        if(!entry.before||!['planned','prepared','writing','failed'].includes(entry.status))continue;
        while(this.views().some(v=>v.drawing)){
          if(signal?.aborted)return batch;
          await new Promise(resolve=>setTimeout(resolve,120));
        }
        try{await this.apply(entry,batch,signal);entry.status='verified';delete entry.error;}
        catch(error){
          if(signal?.aborted)break;
          entry.status=error.code==='CONFLICT'?'conflict':'failed';entry.error=error.message;
        }
        await this.checkpoint(batch);progress(i+1,batch.entries.length,batch);
      }
      return batch;
    }finally{this.running=false;}
  }
  async rollback(batch,{signal,progress=()=>{}}={}){
    check(!this.running&&batch.to!=='export',tr("Откат сейчас недоступен", "This transfer can’t be rolled back right now."));this.running=true;
    try{
      const records=new Map((await this.history.list()).map(e=>[e.id,e]));
      for(const [i,e] of batch.entries.entries()){
        if(signal?.aborted)break;
        if(!e.backup||e.status==='restored')continue;
        try{
          const record=records.get(e.backup);
          check(record&&record.operation===batch.id&&record.path===e.path&&record.after===e.after&&record.before===e.before,tr("Копия не найдена", "Backup not found"));
          const file=this.vault.getAbstractFileByPath(e.path);
          check(file,tr("Файл перемещён", "The file has moved."),'CONFLICT');
          if(await sha(await readBytes(this.vault,file,signal))!==record.before)await this.restore(record);
          e.status='restored';delete e.error;
        }catch(error){if(signal?.aborted)break;e.status='conflict';e.error=error.message;}
        await this.checkpoint(batch);progress(i+1,batch.entries.length,batch);
      }
      return batch;
    }finally{this.running=false;}
  }
  async restore(record,destination){
    // Only an explicitly one-argument call is a rollback. Empty form values
    // must never turn a request for a separate copy into a replacement.
    const copy=arguments.length>1;
    if(copy)check(drawing(safePath(destination)),tr("Укажите имя .graphite или .gph", "Enter a filename ending in .graphite or .gph."));
    const data=await this.history.read(record),original=await openDocument(data),tree=await original.materialize();
    if(copy)return createCopy(this.vault,destination,data);
    check(record.kind==='migration'&&record.status==='verified'&&drawing(safePath(record.path)),tr("Выберите проверенную копию переноса", "Choose a verified transfer backup."));
    const file=this.vault.getAbstractFileByPath(record.path);check(file,tr("Файл перемещён", "The file has moved."),'CONFLICT');
    const view=this.owner(file),session=view?.session;
    if(view){check(!view.dirty&&!view.saveTask&&!view.drawing&&!view.toolHost?.busy&&!view.storageBusy&&session.hash===record.after,tr("Сохраните копию рядом", "Save a copy alongside the original."),'CONFLICT');view.storageBusy=true;}
    let reload=false;
    try{
      await this.queue.run(file,async()=>{
        const current=await readBytes(this.vault,file);
        check(await sha(current)===record.after,tr("После переноса файл изменился. Восстановите копию рядом.", "The file has changed since the transfer. Restore a copy alongside it instead."),'CONFLICT');
        const opened=await openDocument(current),saved=await opened.materialize();
        reload=!equalTree(saved,tree);
        if(reload){
          check(opened.profile==='compact',tr("Копия не соответствует файлу", "The backup doesn’t match this file."),'CONFLICT');
          const approved=await this.convert(data.slice(),'compact');
          check(equalTree(saved,await readDocument(approved.bytes)),tr("Копия не соответствует файлу", "The backup doesn’t match this file."),'CONFLICT');
        }
        const result=await this.queue.publish(file,record.after,data,{kind:'rollback',session,current:()=>file.path===record.path&&(!view||view.session===session&&!view.dirty&&!view.closing)});
        adopt(session,modeOf(original),result.hash);
        await this.history.record(record,'restored');
      });
      if(view&&reload&&view.session===session)await view.onLoadFile?.(file,{replace:true});
      await this.plugin.tagIndex?.read(file);return file;
    }finally{if(view)view.storageBusy=false;}
  }
  async importJSON(input,path,format){
    check(drawing(safePath(path)),tr("Укажите имя .graphite или .gph", "Enter a filename ending in .graphite or .gph."));
    input=typeof input==='string'?utf8(input):bytes(input);
    check(!isBinary(input),tr("Выберите JSON", "Choose a JSON file."));
    return createCopy(this.vault,path,(await this.convert(input.slice(),format)).bytes);
  }
  async exportRaw(file,path){
    check(/\.bak$/i.test(safePath(path)),tr("Укажите имя .bak", "Enter a filename ending in .bak."));
    return createCopy(this.vault,path,await readBytes(this.vault,file));
  }
  async exportJSON(file,path,view){
    check(/\.json$/i.test(safePath(path)),tr("Укажите имя .json", "Enter a filename ending in .json."));
    check(!view||view.file===file&&view.documentLoaded&&!view.drawing,tr("Дождитесь окончания ввода", "Wait for the current gesture to finish."));
    const raw=view?view.getViewData():await readBytes(this.vault,file);
    return createCopy(this.vault,path,utf8(stringify(await readDocument(raw),true)));
  }
}
module.exports={Migration,createCopy,safePath,freeName,setPathNormalizer};
