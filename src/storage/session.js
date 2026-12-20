const { tr } = require("../../engine/i18n");
const {check,exact,utf8,text,stringify,equalTree,PARTIAL,StorageError}=require('../../engine/storage/primitives');
const {readDocument,openDocument,validateSteps}=require('../../engine/storage/reader');
const {cooperate,yieldToHost}=require('../../engine/cooperative');
const {parseSteps}=require('../../engine/serialization');
const {encodeDocument}=require('../../engine/storage/writer');
const {readBytes,readRevision,currentFile,isBinary,imageHash:sha}=require('./source');
const {RecoveryStore}=require('./recovery');
const shared=new WeakMap();
function coordinatorFor(vault){
  if(!shared.has(vault))shared.set(vault,new SaveCoordinator(vault));return shared.get(vault);
}

async function image(tree,format,options={}){
  check(!tree?.[PARTIAL],tr("Неполный документ", "Incomplete drawing"),'PARTIAL');
  if(format==='grph'||format==='compact'){
    check(typeof CompressionStream==='function'&&typeof DecompressionStream==='function',tr("Требуется поддержка gzip", "This operation requires gzip support."),'UNSUPPORTED');
    return encodeDocument(tree,{...options,profile:format==='compact'?'compact':options.profile,verify:true});
  }
  check(format==='json',tr("Неизвестный формат", "Unknown format"),'UNSUPPORTED');
  const data=typeof tree==='string'?tree:stringify(tree),bytes=utf8(data);
  const restored=await readDocument(bytes,options);
  if(typeof tree!=='string')check(equalTree(tree,restored),tr("Ошибка проверки JSON", "JSON validation failed"));
  return {bytes,schema:restored.version};
}
class SaveCoordinator {
  constructor(vault){
    this.vault=vault;this.jobs=new WeakMap();this.owners=new WeakMap();this.sessions=new WeakMap();this.history=new RecoveryStore(vault);
    this.sequence=0;
  }
  register(session){
    const file=session.file;
    if(!this.sessions.has(file))this.sessions.set(file,new Set());
    this.sessions.get(file).add(session);
    if(!this.owners.has(file))this.owners.set(file,session);
  }
  async release(session){
    const file=session.file,readers=this.sessions.get(file);
    readers?.delete(session);
    if(this.owners.get(file)!==session)return;
    this.owners.delete(file);
    if(!readers?.size)return;
    // After an external write two matching tabs can both be stale. The other
    // tab may also have already reloaded the new bytes before the writer exits.
    let hash=session.hash;
    if(session.conflict||[...readers].some(reader=>reader.hash!==hash)){
      try{hash=(await readRevision(this.vault,file,this.local)).hash;}
      catch{for(const reader of readers)reader.onRefresh?.();return;}
      if(this.owners.has(file))return;
    }
    for(const reader of readers){
      if(reader.signal.aborted||reader.conflict)continue;
      if(reader.hash!==hash){reader.onRefresh?.();continue;}
      this.owners.set(file,reader);reader.onPromote?.();break;
    }
  }
  run(file,operation){
    const job=(this.jobs.get(file)||Promise.resolve()).catch(()=>{}).then(operation);
    this.jobs.set(file,job);
    const clean=()=>{if(this.jobs.get(file)===job)this.jobs.delete(file);};job.then(clean,clean);return job;
  }
  async publish(file,expected,output,{kind='save',current=()=>true,signal,session,operation,onPrepared,json}={}){
    const vault=this.vault,path=file.path;
    const checkCurrent=()=>{
      signal?.throwIfAborted();currentFile(vault,file,path);
      check(!this.owners.has(file)||this.owners.get(file)===session,tr("Документ открыт в другом редакторе", "This drawing is open in another editor."),'CONFLICT');
      check(current(),tr("Снимок устарел", "The snapshot is out of date."),'STALE');
    };
    checkCurrent();
    const {data:original,hash:before}=await readRevision(vault,file,this.local,signal,true);
    check(before===expected,tr("Файл изменён извне. Сохраните локальную копию", "The file changed outside Graphite. Save a local copy."),'CONFLICT');
    const after=await sha(output);
    checkCurrent();if(before===after)return {hash:before,unchanged:true};
    const record=await this.history.prepare(file,original,after,kind,operation,before);
    if(onPrepared)await onPrepared(record);
    checkCurrent();
    if(!isBinary(original)&&!isBinary(output)&&vault.process&&kind!=='rollback'){
      // Keep Vault.process's atomic comparison. Reuse only the text paired
      // with the verified disk hash, never the current view's newer content.
      const old=session?.verifiedText?.hash===before?session.verifiedText.raw:text(original,true);
      const next=json??text(output,true);
      await vault.process(file,raw=>{
        checkCurrent();check(raw===old||raw.charCodeAt(0)===0xfeff&&raw===text(original),tr("Файл изменён извне", "The file changed outside Graphite."),'CONFLICT');return next;
      });
    }else{
      check((await readRevision(vault,file,this.local,signal)).hash===before,tr("Файл изменён извне", "The file changed outside Graphite."),'CONFLICT');
      checkCurrent();await vault.modifyBinary(file,exact(output));
    }
    // No cancellation after the host has accepted the write. A new revision
    // must be based on the actual confirmed bytes, even if the user drew again.
    currentFile(vault,file,path);const {hash}=await readRevision(vault,file,this.local);
    currentFile(vault,file,path);
    check(hash===after,tr("Версия на диске отличается. Копия {0}", "The version on disk is different. Copy: {0}", record.id),'CONFLICT');
    try{await this.history.record(record,'verified');}catch(error){console.warn('Graphite: recovery receipt',error);}
    if(kind==='save'&&!this.pruning)this.pruning=this.history.prune().catch(error=>console.warn('Graphite: recovery pruning',error)).finally(()=>{this.pruning=null;});
    return {hash,record};
  }
  async update(file,rewrite){
    return this.run(file,async()=>{
      const data=await readBytes(this.vault,file),opened=await openDocument(data),tree=await opened.materialize();
      if(!rewrite(tree))return false;
      const {format,profile}=opened;
      const out=this.codec&&format==='grph'
        ?await this.codec.run({task:'encode',input:stringify(tree),format,profile,preserveGeometry:true})
        :await image(tree,format,{profile,preserveGeometry:true});
      await this.publish(file,await sha(data),out.bytes);return true;
    });
  }
}

class DocumentSession {
  constructor(vault,file){
    this.file=file;this.vault=vault;this.queue=coordinatorFor(vault);this.controller=new AbortController();
    this.requested=0;this.committed=0;this.writing=0;this.generation=0;this.id=++this.queue.sequence;
  }
  get signal(){return this.controller.signal;}
  get readOnly(){return this.queue.owners.get(this.file)!==this;}
  async load(){
    const signal=this.signal,path=this.file.path,generation=this.generation;
    const bytes=await readBytes(this.vault,this.file,signal);
    let tree,raw;
    if(this.queue.codec&&!isBinary(bytes)&&bytes.length>=1024*1024){
      // Decode before transferring the private vault buffer. The token scan
      // and the sliced native parser must both succeed before normalization.
      raw=text(bytes,true);
      check(/^[\t\r\n ]*[\[{]/.test(raw),'Unknown file format');
      const work={yieldTask:yieldToHost,cancelled:()=>signal.aborted};
      const [result,parsed]=await Promise.all([
        this.queue.codec.run({task:'scanJSON',input:bytes},{session:this.id,revision:generation,signal,priority:2,transfer:true}),
        cooperate(parseSteps(raw),work).catch(error=>{
          if(error instanceof SyntaxError)throw new StorageError('INVALID','Invalid JSON');
          throw error;
        })
      ]);
      await cooperate(validateSteps(parsed,true),work);
      tree=parsed;this.hash=result.hash;this.schema=tree.version;this.format='json';this.profile=undefined;
    }else{
      const opened=await openDocument(bytes,{signal});tree=await opened.materialize();raw=opened.raw;
      this.hash=await sha(bytes);this.format=opened.format;this.profile=opened.profile;this.schema=tree.version;
    }
    this.verifiedText=this.format==='json'?{hash:this.hash,raw}:null;
    this.path=path;this.openGeneration=generation;
    return {tree,raw};
  }
  async checkOpen(){
    const {signal,path}=this;
    signal.throwIfAborted();currentFile(this.vault,this.file,path);
    const {hash}=await readRevision(this.vault,this.file,this.queue.local,signal);
    signal.throwIfAborted();currentFile(this.vault,this.file,path);
    check(this.openGeneration===this.generation&&hash===this.hash,tr("Файл изменён при открытии", "The file changed while Graphite was opening it."),'CONFLICT');
    this.queue.register(this);
  }
  invalidate(){this.preparing?.abort(new StorageError('STALE',tr("Снимок устарел", "The snapshot is out of date.")));}
  save(raw,current,{onEncoded,binary}={}){
    this.invalidate();
    const request=++this.requested;
    this.pending=raw;
    return this.queue.run(this.file,async()=>{
      this.signal.throwIfAborted();check(request===this.requested,tr("Снимок устарел", "The snapshot is out of date."),'STALE');
      check(!this.readOnly&&!this.conflict,tr("Запись приостановлена. Сохраните копию", "Saving paused. Save a copy of your changes."),'CONFLICT');
      const prepare=this.preparing=new AbortController(),signal=prepare.signal,{format,profile}=this;
      this.writing=request;
      try{
        const options={signal,previous:this.cache,session:this.id,revision:request,priority:3,transfer:!!binary,profile};
        const out=this.queue.codec
          ?await this.queue.codec.run({task:'encode',input:binary?new Uint8Array(binary):raw,format,profile},options):await image(raw,format,options);
        signal.throwIfAborted();this.preparing=null;
        check(this.schema!==7||out.schema===7,tr("Снимок устарел", "The snapshot is out of date."),'STALE');
        const upgrade=this.schema!==7&&out.schema===7;
        if(out.projection && current())onEncoded?.(out.projection,exact(out.bytes));
        const json=format==='json'?raw:undefined;
        const result=await this.queue.publish(this.file,this.hash,out.bytes,{kind:upgrade?'web-upgrade':'save',session:this,json,signal:this.signal,current:()=>current()&&format===this.format&&profile===this.profile&&request===this.requested});
        this.verifiedText=json?{hash:result.hash,raw:json}:null;
        this.hash=result.hash;this.schema=out.schema;this.cache=out.cache;this.committed=request;
        this.stats=out.stats;
        if(this.pending===raw)this.pending=null;
        return result;
      }catch(error){if(error.code==='CONFLICT')this.conflict=true;throw error;}
      finally{this.preparing=null;this.writing=0;}
    });
  }
  async changed(){
    const pending=this.queue.jobs.get(this.file);if(pending)await pending.catch(()=>{});
    return (await readRevision(this.vault,this.file,this.queue.local,this.signal)).hash!==this.hash;
  }
  async rescue(raw){
    check(typeof raw==='string'&&raw,tr("Нет снимка восстановления", "No recovery snapshot available"));
    return this.queue.history.prepare(this.file,utf8(raw),null,'unsaved');
  }
  close(){
    this.controller.abort();this.preparing?.abort();this.cache=this.pending=this.verifiedText=null;
    this.onPromote=this.onRefresh=null;
    return this.queue.release(this);
  }
}
module.exports={coordinatorFor,SaveCoordinator,DocumentSession,image};
