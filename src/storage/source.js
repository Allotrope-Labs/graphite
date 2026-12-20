const { tr } = require("../../engine/i18n");
const {bytes,utf8,sourceOf,check,LIMITS,MAGIC,equal,sha}=require('../../engine/storage/primitives');
const {openDocument}=require('../../engine/storage/reader');
const {cooperate,yieldToHost}=require('../../engine/cooperative');

// WebCrypto copies the entire input before returning a Promise. Only use
// this sliced path for private, immutable vault and codec buffers.
async function imageHash(data){
  if(data.byteLength<512*1024)return sha(data);
  data=bytes(data);
  let hash;
  try{hash=require('crypto').createHash('sha256');}catch{return sha(data);}
  function* chunks(){
    for(let offset=0;offset<data.length;offset+=262144){
      hash.update(data.subarray(offset,offset+262144));yield;
    }
    return hash.digest('hex');
  }
  return cooperate(chunks(),{budgetMs:1,yieldTask:yieldToHost});
}

function currentFile(vault,file,path=file.path){
  check(file.path===path&&(!vault.getAbstractFileByPath||vault.getAbstractFileByPath(path)===file),
    tr("Файл переименован, заменён или удалён", "The file was renamed, replaced, or deleted."),'CONFLICT');
}
async function readBytes(vault,file,signal){
  const path=file.path;
  signal?.throwIfAborted();currentFile(vault,file,path);
  check(!(file.stat?.size>LIMITS.file),tr("Размер файла превышает лимит", "The file exceeds the size limit."),'LIMIT');
  const data=vault.readBinary?bytes(await vault.readBinary(file)):utf8(await (vault.read||vault.cachedRead).call(vault,file));
  signal?.throwIfAborted();currentFile(vault,file,path);
  check(data.length<=LIMITS.file,tr("Размер файла превышает лимит", "The file exceeds the size limit."),'LIMIT');
  return data;
}

// Desktop readBinary may copy the entire file on the renderer thread. Hash
// the actual bytes as they arrive and only keep a full image for recovery.
async function readRevision(vault,file,local,signal,keep=false){
  if(local?.fs && local.adapter===vault.adapter && local.adapter?.getFullPath && file.stat?.size>=1024*1024){
    let hash;
    try{hash=require('crypto').createHash('sha256');}catch{ /* WebCrypto below */ }
    if(hash)return withSource(vault,file,local,async source=>{
      const limit=524288,data=keep?new Uint8Array(source.size):undefined;
      const scratch=keep?null:new Uint8Array(Math.min(limit,source.size));
      for(let offset=0;offset<source.size;offset+=limit){
        const n=Math.min(limit,source.size-offset);
        const block=await source.read(offset,n,signal,keep?data.subarray(offset,offset+n):scratch.subarray(0,n));
        hash.update(block);
      }
      return {hash:hash.digest('hex'),data};
    },signal);
  }
  const data=await readBytes(vault,file,signal);
  return {hash:await imageHash(data),data:keep?data:undefined};
}
function sameRevision(a,b){return ['dev','ino','size','mtimeNs','ctimeNs'].every(k=>a[k]===b[k]);}

// A source and any descriptors referring to it are valid only inside consume.
// Always validate the pathname too, since a replacement may leave the old fd valid.
async function withSource(vault,file,local,consume,signal){
  const path=file.path;
  if(!local?.fs||local.adapter!==vault.adapter||!local.adapter.getFullPath){
    const result=await consume(sourceOf(await readBytes(vault,file,signal)));
    signal?.throwIfAborted();currentFile(vault,file,path);return result;
  }
  currentFile(vault,file,path);signal?.throwIfAborted();
  const name=local.adapter.getFullPath(path),handle=await local.fs.open(name,'r');
  try{
    const before=await handle.stat({bigint:true}),size=Number(before.size);
    check(before.isFile()&&Number.isSafeInteger(size)&&size<=LIMITS.file,tr("Недоступный источник", "Source unavailable"),'LIMIT');
    const result=await consume({size,async read(offset,n,abort=signal,target){
      check(Number.isSafeInteger(offset)&&Number.isSafeInteger(n)&&offset>=0&&n>=0&&offset+n<=size,tr("Неверный диапазон", "Invalid range"));
      const data=target??new Uint8Array(n);
      for(let done=0;done<n;){
        abort?.throwIfAborted();signal?.throwIfAborted();currentFile(vault,file,path);
        const {bytesRead}=await handle.read(data,done,Math.min(524288,n-done),offset+done);
        check(bytesRead>0,tr("Неполное чтение", "Couldn’t read all the requested data."),'IO');done+=bytesRead;
      }
      return data;
    }});
    check(sameRevision(before,await handle.stat({bigint:true}))&&sameRevision(before,await local.fs.stat(name,{bigint:true}))&&
      local.adapter===vault.adapter,tr("Файл изменён во время чтения", "The file changed while Graphite was reading it."),'CONFLICT');
    currentFile(vault,file,path);signal?.throwIfAborted();return result;
  }finally{await handle.close();}
}
const isBinary=b=>equal(b.subarray(0,8),MAGIC);
async function readPreview(vault,file,local,signal,scope){
  return (await readPreviewSnapshot(vault,file,local,signal,scope)).tree;
}
function readPreviewSnapshot(vault,file,local,signal,{sourceStrokeIds,reserveId}={}){
  const ids=sourceStrokeIds && [...new Set(sourceStrokeIds)];
  return withSource(vault,file,local,async source=>{
    const opened=await openDocument(source,{signal,fingerprint:true});
    const tree=opened.format==='json'?opened.tree:await new GeometryReader(opened).ensureGeometry({sourceStrokeIds:ids,reserveId},signal);
    return {tree,sourceStrokeIds:ids,reserveId,fingerprint:opened.fingerprint};
  },signal);
}

// Never resolve a preview by ID alone. Concealment needs all frame owners,
// and highlight visibility needs the comment status of each anchor.
class GeometryReader {
  constructor(file){this.file=file;this.jobs=new Map();}
  ensureGeometry({sourceStrokeIds,reserveId}={},signal){
    signal?.throwIfAborted();
    const key=JSON.stringify([reserveId,sourceStrokeIds]);
    if(this.jobs.has(key)&&this.jobs.get(key).signal===signal)return this.jobs.get(key).job;
    const job=this.read(sourceStrokeIds,reserveId,signal);
    this.jobs.set(key,{job,signal});
    const release=()=>{if(this.jobs.get(key)?.job===job)this.jobs.delete(key);};
    job.then(release,release);return job;
  }
  async read(ids,reserveId,signal){
    const {resolvesStroke}=require('../../engine/stroke-identity');
    const {fragmentVisible}=require('../../engine/highlights');
    const tree=this.file.tree;
    const area=reserveId?tree.contentReserves?.find(r=>r.id===reserveId):tree;
    check(area,tr("Неизвестный резерв", "Saved content not found"));
    const owners=new Set(),required=new Set(ids||[]);
    for(const card of tree.flashcards||[])for(const id of card.ownerStrokeIds||[])owners.add(id);
    for(const id of owners)required.add(id);
    for(const mark of tree.highlights||[])for(const fragment of mark.fragments||[]){
      if(!fragmentVisible(fragment,{reserveId}))continue;
      for(const id of fragment.anchor?.strokeIds||[])required.add(id);
    }
    // Keep enough geometry to distinguish an archived frame from a missing
    // frame. Only the requested placement contributes visible ink.
    return this.file.materialize({signal,withSamples:false,select:(s,where)=>where===area
      ? !ids||resolvesStroke(s,required) : owners.size>0&&resolvesStroke(s,owners)});
  }
}
module.exports={currentFile,readBytes,readRevision,withSource,isBinary,readPreview,readPreviewSnapshot,GeometryReader,imageHash};
