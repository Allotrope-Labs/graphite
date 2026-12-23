const { tr } = require("../../engine/i18n");
const {check,bytes,exact}=require('../../engine/storage/primitives');
const {readBytes,imageHash}=require('./source');
const idPattern=/^\d+-[0-9a-f-]+$/;
const protectedKinds=new Set(['migration','rollback','unsaved','web-upgrade']);

class RecoveryStore {
  constructor(vault){
    this.vault=vault;this.adapter=vault.adapter;
    this.root=vault.configDir ? `${vault.configDir}/graphite-recovery` : null;
  }
  async init(){
    const a=this.adapter;
    check(this.root&&a?.writeBinary&&a.readBinary&&a.write&&a.read&&a.exists&&a.mkdir,tr("Резервирование недоступно", "Backups are unavailable."),'IO');
    if(!await a.exists(this.root))try{await a.mkdir(this.root);}catch(e){if(!await a.exists(this.root))throw e;}
  }
  path(id,ext){check(this.root&&idPattern.test(id),tr("Неизвестная копия", "Unknown backup"));return `${this.root}/${id}.${ext}`;}
  async record(info,status){
    const entry={...info,status},raw=JSON.stringify(entry),a=this.adapter;
    // Separate immutable prepared record and completion receipt. A crash
    // while publishing a receipt cannot erase the original recovery data.
    const path=this.path(entry.id,status==='prepared'?'json':'done');
    await a.write(path,raw);check(await a.read(path)===raw,tr("Не удалось проверить журнал", "Couldn’t verify the log."),'IO');
    return entry;
  }
  async prepare(file,data,after,kind='save',operation,sourceHash){
    await this.init();
    const id=`${Date.now()}-${crypto.randomUUID()}`,path=this.path(id,'bak');
    const info={id,kind,path:file.path,before:sourceHash??await imageHash(data),after,size:data.length,time:Date.now(),operation};
    await this.adapter.writeBinary(path,exact(data));await this.read(info);
    return this.record(info,'prepared');
  }
  async read(entry){
    const data=bytes(await this.adapter.readBinary(this.path(entry.id,'bak')));
    check(data.length===entry.size&&await imageHash(data)===entry.before,tr("Повреждена резервная копия", "The backup is damaged."),'HASH');return data;
  }
  async list(){
    const a=this.adapter;if(!this.root||!a?.list||!await a.exists(this.root))return [];
    const paths=new Set((await a.list(this.root)).files),entries=[];
    for(const path of paths){
      if(!path.endsWith('.json'))continue;
      const id=path.split('/').pop().slice(0,-5);if(!idPattern.test(id))continue;
      try{
        const info=JSON.parse(await a.read(this.path(id,'json')));
        if(info.id!==id||typeof info.path!=='string'||!paths.has(this.path(id,'bak')))continue;
        if(paths.has(this.path(id,'done')))try{
          const done=JSON.parse(await a.read(this.path(id,'done')));
          if(done.id===id&&done.before===info.before&&done.after===info.after)info.status=done.status;
        }catch{/* Reconcile the durable prepared record below. */}
        entries.push(info);
      }catch(error){console.warn('Graphite: recovery record',id,error);}
    }
    return entries.sort((a,b)=>b.time-a.time);
  }
  async reconcile(){
    const pending=[];
    for(const e of await this.list())if(e.status==='prepared'){
      let hash;
      try{
        await this.read(e);
        const file=this.vault.getAbstractFileByPath(e.path);
        if(file)hash=await imageHash(await readBytes(this.vault,file));
        if(e.kind!=='unsaved'&&hash&&hash===e.after){await this.record(e,'verified');continue;}
        if(e.kind!=='unsaved'&&hash===e.before){await this.record(e,'unchanged');continue;}
      }catch{/* The copy remains available even when the source is gone. */}
      pending.push(e);
    }
    return pending;
  }
  async prune(budget=512*1024*1024){
    if(!this.adapter.remove)return;
    let total=0;const counts=new Map();
    for(const entry of await this.list()){
      if(protectedKinds.has(entry.kind)||entry.kind!=='save'||!['unchanged','verified'].includes(entry.status))continue;
      const count=counts.get(entry.path)||0;counts.set(entry.path,count+1);
      if(count<2&&total+entry.size<=budget){total+=entry.size;continue;}
      for(const ext of ['bak','done','json'])await this.adapter.remove(this.path(entry.id,ext));
    }
  }
}
module.exports={RecoveryStore};
