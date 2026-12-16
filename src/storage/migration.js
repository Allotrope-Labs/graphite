const {check,sha,exact,utf8,stringify,equalTree,bytes,LIMITS}=require('../../engine/storage/primitives');
const {readDocument}=require('../../engine/storage/reader');
const {codecJob}=require('../../engine/storage/jobs');
const {coordinatorFor,image}=require('./session');
const {readBytes,isBinary,currentFile}=require('./source');

function safePath(value){
  const path=String(value||'').trim().replace(/\\/g,'/');
  check(path&&path.split('/').every(s=>s&&!s.startsWith('.')&&!/[\x00-\x1f:*?"<>|]|[. ]$/.test(s)),'Укажите путь внутри хранилища');
  return path;
}
function drawing(path){return /\.(graphite|gph)$/i.test(path);}
const identity=path=>path.normalize('NFC').toLowerCase();
function freeName(vault,path){
  const names=new Set(vault.getFiles().map(f=>identity(f.path)));
  const ext=path.match(/\.[^./]+$/)?.[0]||'',base=path.slice(0,path.length-ext.length);
  for(let i=1;;i++){
    const candidate=i===1?path:`${base} ${i}${ext}`;
    if(!names.has(identity(candidate))&&!vault.getAbstractFileByPath(candidate))return candidate;
  }
}
async function createCopy(vault,path,data){
  path=safePath(path);
  check(data.byteLength<=LIMITS.file,'Слишком большой файл. Используйте автономный экспорт.','LIMIT');
  const available=freeName(vault,path);
  check(available===path,`Имя занято. Свободное имя — ${available}`,'CONFLICT');
  const parent=path.split('/').slice(0,-1).join('/');
  if(parent&&!vault.getAbstractFileByPath(parent))await vault.createFolder(parent);
  const file=await vault.createBinary(path,exact(data));
  check(await sha(await readBytes(vault,file))===await sha(data),'Не удалось подтвердить копию','IO');return file;
}
class Migration {
  constructor(plugin){
    this.plugin=plugin;this.vault=plugin.app.vault;this.queue=coordinatorFor(this.vault);this.history=this.queue.history;
  }
  views(){return this.plugin.app.workspace.getLeavesOfType('graphite-canvas').map(l=>l.view);}
  owner(file){return this.views().find(v=>v.file===file&&v.session&&!v.session.readOnly);}
  convert(input,format,signal,session){
    const message={task:'convert',input,format};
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
    check(drawing(path)&&safePath(path)===path,'Выберите файл Graphite');
    if(view?.saveTask)await view.saveTask;
    const data=await readBytes(this.vault,file,signal);
    const before=await sha(data),from=isBinary(data)?'grph':'json';
    const entry={path,from,to,before,bytes:data.length,open:!!view,status:'planned'};
    if(to!=='export'&&view&&(!view.session||view.session.conflict||view.session.hash!==before||view.dirty||view.drawing||view.saveTask||view.toolHost?.busy))
      return {...entry,status:'conflict',error:'Вкладка занята или есть несохранённые изменения'};
    if(from===to){await readDocument(data,{signal});return {...entry,status:'skipped',targetBytes:data.length,after:before};}
    if(to==='export'){
      const result=utf8(stringify(await readDocument(data,{signal}),true));
      return {...entry,targetBytes:result.length,after:await sha(result)};
    }
    const result=await this.convert(data,to,signal);currentFile(this.vault,file,path);
    return {...entry,targetBytes:result.bytes.length,after:await sha(result.bytes)};
  }
  async plan(files,to,{signal,progress=()=>{},destination}={}){
    check(['json','grph','export'].includes(to),'Неверное направление');
    if(to==='export')destination=safePath(destination||'');
    const batch={id:`${Date.now()}-${crypto.randomUUID()}`,to,destination,entries:[],sequence:0};
    const seen=new Set();
    for(const file of files){
      signal?.throwIfAborted();
      try{
        const entry=await this.inspect(file,to,signal);
        if(to==='export'){
          entry.target=safePath(`${destination}/${entry.path}.json`);
          check(!seen.has(identity(entry.target)),'Выходное имя занято','CONFLICT');seen.add(identity(entry.target));
          const existing=this.vault.getAbstractFileByPath(entry.target);
          if(existing){
            check(await sha(await readBytes(this.vault,existing,signal))===entry.after,'Выходное имя занято','CONFLICT');
            entry.status='skipped';
          }else check(freeName(this.vault,entry.target)===entry.target,'Выходное имя занято','CONFLICT');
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
    check(await a.read(path)===value,'Не удалось проверить журнал переноса','IO');
  }
  async batches(){
    const a=this.vault.adapter;if(!a?.list||!await a.exists(this.history.root))return [];
    const seen=new Map();
    for(const path of (await a.list(this.history.root)).files){
      if(!/\.batch[01]$/.test(path))continue;
      try{
        const batch=JSON.parse(await a.read(path));
        if(this.history.path(batch.id,`batch${batch.sequence%2}`)!==path||!Array.isArray(batch.entries)||!['grph','json','export'].includes(batch.to))continue;
        if(!seen.has(batch.id)||seen.get(batch.id).sequence<batch.sequence)seen.set(batch.id,batch);
      }catch{/* The other slot retains the previous complete checkpoint. */}
    }
    return [...seen.values()].sort((a,b)=>b.id.localeCompare(a.id));
  }
  async apply(entry,batch,signal){
    check(drawing(safePath(entry.path))&&entry.to===batch.to,'Некорректная запись плана');
    const file=this.vault.getAbstractFileByPath(entry.path);check(file,'Исходник перемещён','CONFLICT');
    const view=entry.to==='export'?null:this.owner(file),session=view?.session;
    if(view)check(!view.drawing&&!view.toolHost?.busy&&!view.saveTask&&!view.dirty&&!session.conflict&&!view.storageBusy,'Вкладка занята','CONFLICT');
    if(view)view.storageBusy=true;
    try{
      await this.queue.run(file,async()=>{
        const data=await readBytes(this.vault,file,signal),hash=await sha(data);
        if(entry.to==='export'){
          check(entry.target===`${safePath(batch.destination)}/${entry.path}.json`,'Некорректный путь экспорта');
          const existing=this.vault.getAbstractFileByPath(entry.target);
          if(existing){check(await sha(await readBytes(this.vault,existing))===entry.after,'Выходное имя занято','CONFLICT');return;}
          check(hash===entry.before,'Источник изменился','CONFLICT');
          const bytes=utf8(stringify(await readDocument(data,{signal}),true));
          check(await sha(bytes)===entry.after,'Изменён план экспорта','CONFLICT');
          signal?.throwIfAborted();await createCopy(this.vault,entry.target,bytes);return;
        }
        if(hash===entry.after){
          await readDocument(data,{signal});
          check(entry.backup,'Обнаружена другая копия целевой версии','CONFLICT');
          const record=(await this.history.list()).find(r=>r.id===entry.backup&&r.operation===batch.id&&r.path===entry.path&&r.before===entry.before&&r.after===hash);
          check(record,'Не найдена запись переноса','CONFLICT');await this.history.read(record);
          if(record.status==='prepared')await this.history.record(record,'verified');
          if(session&&session.hash===entry.before){session.format=entry.to;session.hash=hash;session.cache=null;}
          return;
        }
        check(hash===entry.before&&(!session||session.hash===hash),'Источник изменился','CONFLICT');
        const out=await this.convert(data,entry.to,signal,session);
        entry.after=await sha(out.bytes);
        const current=()=>file.path===entry.path&&(!view||view.session===session&&view.file===file&&!view.dirty&&!view.drawing&&!view.closing);
        const result=await this.queue.publish(file,hash,out.bytes,{session,kind:'migration',signal,current,operation:batch.id,
          onPrepared:async record=>{
            entry.backup=record.id;entry.status='prepared';await this.checkpoint(batch);
            entry.status='writing';await this.checkpoint(batch);
          }});
        entry.backup=result.record?.id;
        if(session){session.format=entry.to;session.hash=result.hash;session.cache=out.cache;}
      });
      await this.plugin.tagIndex?.read(file);
    }finally{if(view)view.storageBusy=false;}
  }
  async run(batch,{signal,progress=()=>{}}={}){
    check(!this.running,'Перенос уже выполняется');this.running=true;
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
    check(!this.running&&batch.to!=='export','Откат сейчас недоступен');this.running=true;
    try{
      const records=new Map((await this.history.list()).map(e=>[e.id,e]));
      for(const [i,e] of batch.entries.entries()){
        if(signal?.aborted)break;
        if(!e.backup||e.status==='restored')continue;
        try{
          const record=records.get(e.backup);
          check(record&&record.operation===batch.id&&record.path===e.path&&record.after===e.after&&record.before===e.before,'Копия не найдена');
          const file=this.vault.getAbstractFileByPath(e.path);
          check(file,'Файл перемещён','CONFLICT');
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
    if(copy)check(drawing(safePath(destination)),'Укажите имя .graphite или .gph');
    const data=await this.history.read(record);await readDocument(data);
    if(copy)return createCopy(this.vault,destination,data);
    check(record.kind==='migration'&&record.status==='verified'&&drawing(safePath(record.path)),'Выберите проверенную копию переноса');
    const file=this.vault.getAbstractFileByPath(record.path);check(file,'Файл перемещён','CONFLICT');
    const view=this.owner(file),session=view?.session;
    if(view){check(!view.dirty&&!view.saveTask&&!view.drawing&&!view.toolHost?.busy&&!view.storageBusy&&session.hash===record.after,'Сохраните копию рядом','CONFLICT');view.storageBusy=true;}
    try{
      await this.queue.run(file,async()=>{
        const current=await readBytes(this.vault,file);
        check(await sha(current)===record.after&&equalTree(await readDocument(current),await readDocument(data)),
          'После переноса файл изменился. Восстановите копию рядом.','CONFLICT');
        const result=await this.queue.publish(file,record.after,data,{kind:'rollback',session,current:()=>file.path===record.path&&(!view||view.session===session&&!view.dirty&&!view.closing)});
        if(session){session.hash=result.hash;session.cache=null;session.format=isBinary(data)?'grph':'json';}
        await this.history.record(record,'restored');
      });
      await this.plugin.tagIndex?.read(file);return file;
    }finally{if(view)view.storageBusy=false;}
  }
  async importJSON(input,path,format){
    check(drawing(safePath(path)),'Укажите имя .graphite или .gph');
    input=typeof input==='string'?utf8(input):bytes(input);
    check(!isBinary(input),'Выберите JSON');
    const tree=await readDocument(input);
    return createCopy(this.vault,path,(await image(tree,format)).bytes);
  }
  async exportRaw(file,path){
    check(/\.bak$/i.test(safePath(path)),'Укажите имя .bak');
    return createCopy(this.vault,path,await readBytes(this.vault,file));
  }
  async exportJSON(file,path,view){
    check(/\.json$/i.test(safePath(path)),'Укажите имя .json');
    check(!view||view.file===file&&view.documentLoaded&&!view.drawing,'Дождитесь окончания ввода');
    const raw=view?view.getViewData():await readBytes(this.vault,file);
    return createCopy(this.vault,path,utf8(stringify(await readDocument(raw),true)));
  }
}
module.exports={Migration,createCopy,safePath,freeName};
