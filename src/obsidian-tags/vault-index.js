const { normalizeTag, tagKey } = require("../../engine/tag-names");
const { tagProjection } = require('../../engine/tag-projection');
const { withSource, isBinary } = require('../storage/source');
const { readProjection } = require('../../engine/storage/reader');
const EXTENSIONS = new Set(["gph", "graphite"]);

function isGraphite(file) { return !!file && EXTENSIONS.has(file.extension?.toLowerCase()); }

async function sameLocalFile(fs,name,before) {
  const after = await fs.stat(name, {bigint:true});
  return ['dev','ino','size','mtimeNs','ctimeNs'].every(key => before[key] === after[key]);
}

// A local readBinary can materialize two more page-sized buffers in Electron.
// The consumer must finish with each block before the next read reuses it.
async function readLocal({fs, adapter}, path, size, current, consume) {
  const name = adapter.getFullPath(path);
  const handle = await fs.open(name, 'r');
  try {
    const before = await handle.stat({bigint:true});
    if (!before.isFile() || before.size !== BigInt(size)) return false;
    const block = new Uint8Array(Math.min(524288, size));
    for (let offset=0; offset<size;) {
      if (!current()) return false;
      const length = Math.min(block.length, size-offset);
      const {bytesRead} = await handle.read(block, 0, length, offset);
      if (!bytesRead || !current() || !consume(block.subarray(0,bytesRead),offset)) return false;
      offset += bytesRead;
    }
    // A rename over the open handle, or an edit behind the read cursor, can
    // precede the vault's next modify event. Recheck the path, not just the fd.
    return await sameLocalFile(fs,name,before) ? {name,before} : null;
  } finally { await handle.close(); }
}

class VaultTagIndex {
  constructor(app, onChange = () => {}, local = null) {
    this.app = app; this.onChange = onChange; this.entries = new Map();
    this.local = local;
    this.projectionQueue = Promise.resolve();
    this.revisions = new Map(); this.events = []; this.closed = false;
    this.writes = new WeakMap();
    this.cachedCatalog = null;
  }
  async start() {
    const vault = this.app.vault;
    const listen = (name, callback) => this.events.push(vault.on(name, callback));
    this.metadataEvent = this.app.metadataCache?.on?.("changed", () => { this.cachedCatalog = null; });
    listen("create", file => { this.cachedCatalog = null; if (isGraphite(file)) void this.read(file); });
    listen("modify", file => {
      if (!isGraphite(file)) return;
      const saved=this.writes.get(file)?.deref();
      const task=this.read(file);
      if (saved) saved.pending=task;
    });
    listen("rename", (file, oldPath) => {
      this.cachedCatalog = null;
      this.remove(oldPath, file);
      if (file.children) for (const path of this.entries.keys()) if (path.startsWith(`${oldPath}/`)) this.remove(path, file);
      if (isGraphite(file)) void this.read(file);
      else if (file.children) this.rescan();
    });
    listen("delete", file => {
      this.cachedCatalog = null;
      this.remove(file.path, file);
      if (file.children) for (const path of this.entries.keys()) if (path.startsWith(`${file.path}/`)) this.remove(path, file);
    });
    await this.rescan();
  }
  async rescan() {
    const files = this.app.vault.getFiles().filter(isGraphite);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, files.length) }, async () => {
      while (!this.closed && cursor < files.length) await this.read(files[cursor++]);
    }));
  }
  prepareWrite(file, raw, document, binary=null) {
    // The open view owns this snapshot for exactly as long as its last text.
    // Neither a failed save nor an external edit may publish speculative tags.
    const index = document._content;
    const projection = tagProjection(document.serializationData(),index?.valid(document) ? index.aliases : null);
    return this.prepareImage(file,projection,binary,raw);
  }
  // FileView's codec computed this projection from the serialized revision.
  // The live document may already be newer. read() verifies the bytes before
  // publishing any tags or backlinks, including on a competing modify event.
  prepareImage(file,projection,binary,raw=null) {
    const snapshot = {path:file.path,raw,projection,binary};
    this.writes.set(file,new WeakRef(snapshot));
    return snapshot;
  }
  async projectLocal(path, size, current) {
    if (!current() || this.local.adapter!==this.app.vault.adapter) return null;
    const worker=this.local.createWorker();
    let stopped=false, finish;
    const result=new Promise(resolve=>{ finish=projection=>{ stopped=true; resolve(projection); }; });
    const cancel=()=>finish(null);
    this.activeProjection={path,cancel};
    const timeout=setTimeout(cancel,30000);
    try {
      worker.on('message',message=>finish(message.projection));
      worker.on('error',cancel);
      worker.on('exit',cancel);
      const valid=()=>!stopped && current() && this.local.adapter===this.app.vault.adapter;
      // postMessage takes a snapshot of the scratch block synchronously.
      const complete=await readLocal(this.local,path,size,valid,chunk=>{
        worker.postMessage({operation:'indexTags',chunk});
        return true;
      });
      if (!complete || !valid()) return null;
      worker.postMessage({operation:'indexTags'});
      const projection=await result;
      // Parsing can outlast a replacement on disk, before the modify event.
      if (!projection || !current() || this.local.adapter!==this.app.vault.adapter ||
          !await sameLocalFile(this.local.fs,complete.name,complete.before)) return null;
      return current() && this.local.adapter===this.app.vault.adapter ? projection : null;
    } finally {
      clearTimeout(timeout);
      this.activeProjection=null;
      worker.terminate();
    }
  }
  async read(file) {
    const path = file.path, revision = (this.revisions.get(path) || 0) + 1;
    this.revisions.set(path, revision);
    if (this.activeProjection?.path===path) this.activeProjection.cancel();
    try {
      const saved = this.writes.get(file)?.deref();
      const current=()=>!this.closed && this.revisions.get(path)===revision && file.path===path &&
        this.app.vault.getAbstractFileByPath(path)===file;
      let projection, readFresh=false;
      if (saved?.path===path && saved.binary && this.app.vault.readBinary) {
        const {Buffer}=require('buffer');
        const expected=Buffer.from(saved.binary);
        let equal;
        try {
          if (this.local && this.local.adapter===this.app.vault.adapter) {
            try { equal=!!await readLocal(this.local,path,expected.length,current,(block,offset)=>
              expected.compare(block,0,block.length,offset,offset+block.length)===0); }
            catch { /* Local reads are optional. Retry through the Vault API. */ }
            if (!current()) return;
            if (this.local.adapter!==this.app.vault.adapter) equal=undefined;
          }
          if (equal===undefined) {
            const actual=Buffer.from(await this.app.vault.readBinary(file));
            if (!current()) return;
            equal=actual.length===expected.length;
            let deadline=performance.now()+3;
            for (let i=0;equal && i<expected.length;i+=262144) {
              const end=Math.min(i+262144,expected.length);
              equal=expected.compare(actual,i,end,i,end)===0;
              if (performance.now()>=deadline) {
                await new Promise(resolve=>require('timers').setTimeout(resolve,0));
                if (!current()) return;
                deadline=performance.now()+3;
              }
            }
          }
        } finally { if (current()) saved.binary=null; }
        if (equal) projection=saved.projection;
        else readFresh=true;
      }
      const vault=this.app.vault;
      if(!projection&&vault.readBinary&&(!readFresh||file.stat?.size!=null)){
        const project=async()=>{
          if(!current())return null;
          const large=this.local?.createWorker&&file.stat?.size>=8*1024*1024;
          return withSource(vault,file,this.local,async source=>{
            if(large&&!isBinary(await source.read(0,Math.min(8,source.size))))return null;
            return readProjection(source);
          });
        };
        const task=this.projectionQueue.then(project);
        this.projectionQueue=task.catch(()=>{});
        try{projection=await task;}catch(error){
          if(!current())return;
          if(!this.local||error.code==='CONFLICT')throw error;
          projection=await withSource(vault,file,null,source=>readProjection(source));
        }
        if(!current())return;
      }
      if (!projection && this.local?.createWorker && file.stat?.size>=8*1024*1024) {
        // Bound peak memory during a rescan to one large JSON parse at a time.
        const size=file.stat.size;
        const task=this.projectionQueue.then(()=>this.projectLocal(path,size,current)).catch(()=>null);
        this.projectionQueue=task.then(()=>{});
        projection=await task;
        if (!current()) return;
        if (!projection) readFresh=true;
      }
      if (!projection) {
        if(vault.readBinary&&!saved)projection=await withSource(vault,file,null,source=>readProjection(source));
        else{
          const raw = readFresh && vault.read ? await vault.read(file) : await vault.cachedRead(file);
          projection = saved?.path === path && saved.raw === raw ? saved.projection : tagProjection(raw);
        }
        if (!current()) return;
      }
      const entry = { ...projection, file, path, revision };
      const previous = this.entries.get(path);
      this.entries.set(path, entry);
      if (!previous || previous.text !== entry.text || JSON.stringify(previous.fileLinks) !== JSON.stringify(entry.fileLinks) || JSON.stringify(previous.cache.links) !== JSON.stringify(entry.cache.links)) {
        this.cachedCatalog = null; this.onChange(file, entry);
      }
    } catch (error) { if (!this.closed && this.revisions.get(path) === revision){this.remove(path,file);console.error(`Graphite: tag index could not read ${path}`, error);} }
  }
  remove(path, file) {
    if (this.activeProjection?.path===path) this.activeProjection.cancel();
    this.revisions.set(path, (this.revisions.get(path) || 0) + 1);
    this.cachedCatalog = null;
    if (this.entries.delete(path)) this.onChange(file, null, path);
  }
  get(path) { return this.entries.get(path); }
  catalog() {
    if (this.cachedCatalog) return this.cachedCatalog.slice();
    const tags = new Map();
    const add = (_path, cache) => {
      if (!cache) return;
      for (const item of cache.tags || []) if (normalizeTag(item.tag)) tags.set(tagKey(item.tag), item.tag);
      const frontmatter = cache.frontmatter?.tags;
      for (const value of Array.isArray(frontmatter) ? frontmatter : typeof frontmatter === "string" ? frontmatter.split(/[,\s]+/) : []) {
        const tag = normalizeTag(value); if (tag) tags.set(tagKey(tag), tag);
      }
    };
    if (this.app.metadataCache?.iterateFileCache) this.app.metadataCache.iterateFileCache(add);
    else for (const path of this.app.metadataCache?.getCachedFiles?.() || []) add(path, this.app.metadataCache.getCache(path));
    for (const entry of this.entries.values()) for (const item of entry.cache.tags || []) if (!tags.has(tagKey(item.tag))) tags.set(tagKey(item.tag), item.tag);
    this.cachedCatalog = [...tags.values()].sort((a, b) => a.localeCompare(b));
    return this.cachedCatalog.slice();
  }
  close() {
    this.closed = true;
    this.activeProjection?.cancel();
    for (const event of this.events) this.app.vault.offref(event);
    if (this.metadataEvent) this.app.metadataCache.offref(this.metadataEvent);
    this.events = []; this.entries.clear(); this.revisions.clear();
  }
}

module.exports = { VaultTagIndex, isGraphite, normalizeTag, tagKey, tagProjection };
