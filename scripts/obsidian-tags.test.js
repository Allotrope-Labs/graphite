const { test, expect } = require("bun:test");
const { tagProjection, normalizeTag, VaultTagIndex } = require("../src/obsidian-tags/vault-index");
const { NativeTagBridge } = require("../src/obsidian-tags/native-bridge");

test("tag projection deduplicates Unicode tags and supplies UTF-16 native search positions", () => {
  const projection = tagProjection({ wetStrokes: [{id:"a"}], strokeTags: [{ id: "group", strokeIds: ["a"], tags: ["#Работа/😀", "#РАБОТА/😀", "#two", "#123", "#bad tag"] }] });
  expect(projection.text).toBe("#Работа/😀\n#two");
  for (const entry of projection.cache.tags) expect(projection.text.slice(entry.position.start.offset, entry.position.end.offset)).toBe(entry.tag);
  expect(normalizeTag("123")).toBeNull(); expect(normalizeTag("😀")).toBe("#😀");
  expect(normalizeTag("123/456")).toBe("#123/456"); expect(normalizeTag("a\u200bz")).toBeNull();
  expect(normalizeTag("a§z")).toBe("#a§z");
  expect(tagProjection({wetStrokes:[],strokeTags:[{id:"gone",strokeIds:["a"],tags:["#ghost"]}]}).text).toBe("");
  expect(tagProjection("invalid JSON").cache).toEqual({});
});

test("Vault index rejects stale reads, indexes closed files, and releases event handlers", async () => {
  const file = { path: "closed.gph", extension: "gph" }, events = new Map(), pending = [], changes = [];
  const app = { vault: { on: (key, fn) => { events.set(key, fn); return key; }, offref: key => events.delete(key),
    getFiles: () => [file], getAbstractFileByPath: path => path === file.path ? file : null,
    cachedRead: () => new Promise(resolve => pending.push(resolve)) } };
  const raw = tag => JSON.stringify({ wetStrokes:[{id:"a"}], strokeTags: [{ id:"group", strokeIds: ["a"], tags: [tag] }] });
  const index = new VaultTagIndex(app, (f, entry) => changes.push(entry?.text));
  const start = index.start(), newer = index.read(file);
  pending[1](raw("#new")); await newer; pending[0](raw("#old")); await start;
  expect(index.get(file.path).text).toBe("#new"); expect(changes).toEqual(["#new"]);
  const last = index.read(file); events.get("delete")(file); pending[2](raw("#resurrect")); await last;
  expect(index.get(file.path)).toBeUndefined(); index.close(); expect(events.size).toBe(0);
});

test('a native save indexes the exact persisted snapshot and an external same-length edit supersedes it',async()=>{
  const file={path:'drawing.graphite',extension:'graphite'};
  const d=new (require('../engine').GraphiteEngine)().document;
  d.addWetStroke(d.createStroke([{x:10,y:30}],{id:'a'}));
  d.strokeTags=[{id:'g',strokeIds:['a'],tags:['#one']}];
  d.content.prepareSpatial();
  let raw=d.serialize();
  const index=new VaultTagIndex({vault:{cachedRead:async()=>raw,getAbstractFileByPath:()=>file}});
  const ticket=index.prepareWrite(file,raw,d);
  expect(index.get(file.path)).toBeUndefined();
  d.strokeTags[0].tags[0]='#two';
  await index.read(file);
  expect(index.get(file.path).cache).toBe(ticket.projection.cache);
  expect(index.get(file.path).text).toBe('#one');
  raw=raw.replace('#one','#ext');
  await index.read(file);expect(index.get(file.path).text).toBe('#ext');
});

test('binary save validates bytes and discards stale reads during a same-size external edit',async()=>{
  const file={path:'binary.graphite',extension:'graphite'},pending=[];
  const d=new (require('../engine').GraphiteEngine)().document;
  d.addWetStroke(d.createStroke([{x:30,y:40}],{id:'a'}));
  d.strokeTags=[{id:'g',strokeIds:['a'],tags:['#one']}];
  const raw=d.serialize(), bytes=s=>new TextEncoder().encode(s).buffer;
  let textReads=0;
  const index=new VaultTagIndex({vault:{getAbstractFileByPath:()=>file,readBinary:()=>new Promise(resolve=>pending.push(resolve)),
    cachedRead:async()=>{textReads++;return raw.replace('#one','#new');}}});
  const ticket=index.prepareWrite(file,raw,d,bytes(raw));
  const first=index.read(file);pending.shift()(bytes(raw));await first;
  expect(index.get(file.path).cache).toBe(ticket.projection.cache);expect(textReads).toBe(0);
  const next=index.prepareWrite(file,raw,d,bytes(raw));
  const late=index.read(file),newer=index.read(file);
  pending.pop()(bytes(raw.replace('#one','#new')));await newer;pending.shift()(bytes(raw));await late;
  expect(index.get(file.path).text).toBe('#new');expect(next.binary).toBeNull();expect(textReads).toBe(1);
});

test('local verification handles partial reads, replaced files, external edits, cancellation and adapter errors', async()=>{
  const raw=JSON.stringify({padding:'ю'.repeat(300000),wetStrokes:[{id:'a'}],strokeTags:[{id:'g',strokeIds:['a'],tags:['#one']}]});
  const external=raw.replace('#one','#new');
  for (const mode of ['exact','edited','replaced','touched','truncated','error','rename','close','newer']) {
    const file={path:'sheet.graphite'}, adapter={getFullPath:path=>path};
    const bytes=Buffer.from(mode==='edited'?external:raw);
    const stat={isFile:()=>true,dev:1n,ino:1n,mtimeNs:0n,ctimeNs:0n,size:BigInt(bytes.length)};
    let reads=0, closed=0, binary=0, fresh=0;
    const fs={open:async()=>({
      stat:async()=>stat,close:async()=>{closed++;},
      async read(buffer,start,length,offset) {
        reads++;
        if (mode==='error') throw Error('Cannot read local file');
        if (mode==='truncated' && offset>0) return {bytesRead:0};
        if (mode==='close') index.close();
        if (mode==='rename') file.path='other.graphite';
        if (mode==='newer' && reads===1) { bytes.set(Buffer.from(external)); await index.read(file); }
        return {bytesRead:bytes.copy(buffer,start,offset,offset+Math.min(length,96217))};
      }
    }),stat:async()=>({...stat,ino:mode==='replaced'?2n:1n,mtimeNs:mode==='touched'?1n:0n})};
    const vault={adapter,getAbstractFileByPath:()=>file, cachedRead:async()=>raw,
      read:async()=>{fresh++;return external;}, readBinary:async()=>{binary++;return new TextEncoder().encode(raw).buffer;}};
    const index=new VaultTagIndex({vault},undefined,{adapter,fs});
    const ticket=index.prepareWrite(file,raw,{serializationData:()=>JSON.parse(raw)},new TextEncoder().encode(raw).buffer);
    await index.read(file);
    expect(closed).toBe(mode==='newer'?2:1);
    expect(binary).toBe(mode==='error'?1:0);
    if (mode==='close'||mode==='rename') {
      expect(reads).toBe(1);expect(index.get('sheet.graphite')).toBeUndefined();continue;
    }
    const unchanged=mode==='exact'||mode==='error';
    expect(ticket.binary).toBeNull();expect(fresh).toBe(unchanged?0:1);
    expect(index.get(file.path).text).toBe(unchanged?'#one':'#new');
    if (mode==='exact') {expect(reads).toBeGreaterThan(6);expect(index.get(file.path).cache).toBe(ticket.projection.cache);}
  }
});

test('large closed files use the same tag, file and Markdown projection across split UTF-8 packets',async()=>{
  const data={padding:'a'.repeat(524288-13)+'😀'+' '.repeat(8*1024*1024),nodes:[{strokes:[{id:'frame',originIds:['old']}]}],
    strokeTags:[{id:'g',strokeIds:['old'],tags:['#Работа/😀']}],
    fileLinks:[{id:'f',sourceStrokeIds:['frame'],targets:[{id:'t',linkText:'Тема',alias:'А'}]}],
    contentReserves:[{id:'r',wetStrokes:[{id:'inside'}]}],
    markdownEmbeds:[{id:'m',ownerStrokeIds:['inside'],target:{linkText:'Old#^b',locator:{kind:'block',id:'b'}}}]};
  const bytes=Buffer.from(JSON.stringify(data)), expected=tagProjection(data);
  expect(bytes[524287]).toBe(0xf0);expect(expected.cache.links).toHaveLength(2);
  const stat={size:BigInt(bytes.length),isFile:()=>true},file={path:'large.graphite',stat:{size:bytes.length}};
  const adapter={getFullPath:path=>path},fs={stat:async()=>stat,open:async()=>({stat:async()=>stat,close:async()=>{},
    read:async(target,start,n,offset)=>({bytesRead:bytes.copy(target,start,offset,offset+n)})})};
  for(const worker of ['../engine/worker.js','../engine-worker.js','unavailable']) {
    let fallback=0;
    const vault={adapter,getAbstractFileByPath:()=>file,cachedRead:async()=>{fallback++;return JSON.stringify(data);}};
    const index=new VaultTagIndex({vault},undefined,{adapter,fs,createWorker(){
      if(worker==='unavailable')throw Error('No Worker');
      return require('../engine/background').createWorker(require.resolve(worker));
    }});
    try {
      await index.read(file);
      expect(fallback).toBe(worker==='unavailable'?1:0);
      const {path,file:owner,revision,...actual}=index.get(file.path);
      expect(owner).toBe(file);expect(actual).toEqual(expected);
    } finally { index.close(); }
  }
},15000);

test('a same-size replacement during worker parsing supersedes the read even before the vault reports it',async()=>{
  const size=8388608,file={path:'replace.graphite',stat:{size}},adapter={getFullPath:path=>path};
  const stamp={size:BigInt(size),ino:1n,mtimeNs:1n,isFile:()=>true};
  const raw=JSON.stringify({wetStrokes:[{id:'s'}],strokeTags:[{id:'g',strokeIds:['s'],tags:['#old']}]});
  const changes=[],listeners={};
  let replaced=false;
  const fs={stat:async()=>replaced?{...stamp,ino:2n}:stamp,open:async()=>({stat:async()=>stamp,close:async()=>{},read:async(b,i,n)=>({bytesRead:n})})};
  const vault={adapter,getAbstractFileByPath:()=>file,cachedRead:async()=>raw,read:async()=>raw.replace('#old','#new')};
  const index=new VaultTagIndex({vault},(_,entry)=>changes.push(entry.text),{fs,adapter,createWorker:()=>({
    on:(key,f)=>listeners[key]=f,terminate(){},postMessage(message){
      if(message.chunk)return;
      replaced=true;
      listeners.message({projection:tagProjection(raw)});
    }
  })});
  try {await index.read(file);expect(changes).toEqual(['#new']);expect(index.get(file.path).text).toBe('#new');}
  finally {index.close();}
});

test('closing or replacing a large file cancels its active index worker and skips obsolete queued reads',async()=>{
  for (const action of ['close','replace','failure']) {
    const size=8388608,file={path:'test.graphite',stat:{size}},adapter={getFullPath:path=>path};
    const stat={size:BigInt(size),isFile:()=>true};
    const fs={stat:async()=>stat,open:async()=>({stat:async()=>stat,close:async()=>{},read:async(b,i,n)=>({bytesRead:n})})};
    let started,stops=0,fallback=0,owner=file;
    const processing=new Promise(resolve=>{started=resolve;}),listeners={};
    const vault={adapter,getAbstractFileByPath:()=>owner,cachedRead:async()=>{fallback++;return '{}';}};
    const index=new VaultTagIndex({vault},undefined,{fs,adapter,createWorker:()=>({on:(k,f)=>listeners[k]=f,
      postMessage:message=>{if(!message.chunk)started();},terminate:()=>stops++})});
    const pending=index.read(file);
    await processing;
    if(action==='failure')listeners.error(Error('worker stopped'));
    else if(action==='replace') {owner={...file};index.remove(file.path,file);}
    else {const queued=index.read(file);index.close();await queued;}
    await pending;
    listeners.message({projection:tagProjection({})});
    expect(stops).toBe(1);expect(fallback).toBe(action==='failure'?1:0);
    expect(!!index.get(file.path)).toBe(action==='failure');
    index.close();
  }
});

test("native bridge scopes matcher inputs, keeps real result files and restores hooks", () => {
  const real = { path: "note.gph", name: "note.gph", extension: "gph" }, markdown = { path: "md.md", extension: "md" };
  const entry = tagProjection({ wetStrokes:[{id:"a"}], strokeTags: [{ id:"group", strokeIds: ["a"], tags: ["#work"] }] });
  const cache = { getCache: () => ({ original: true }), getFileCache: () => ({ original: true }),
    iterateFileCache: cb => cb("md.md", {}), isUserIgnored: () => false, trigger() {} };
  const index = { entries: new Map([[real.path, entry]]), get(path) { return this.entries.get(path); } };
  let output;
  class Query { constructor(app) { this.app = app; } _match() {} match(file, text) { return { file, text, cache: this.app.metadataCache.getFileCache(file) }; } }
  const view = { startSearch() { this.searchQuery = new Query(app); }, dom: { addResult: (...args) => { output = args; } } };
  const app = { metadataCache: cache, viewRegistry: { viewByType: { search: () => view } }, workspace: {
    getLeavesOfType: () => [{ view }], on: () => ({}), offref() {} } };
  const original = Query.prototype.match, bridge = new NativeTagBridge(app, index);
  const matchers=new (require('../src/obsidian-tags/query-matchers').QueryMatchers)(app,index);
  const search=new (require('../src/obsidian-tags/native-search').NativeSearch)(app,index,matchers);
  bridge.start();search.start(); view.startSearch(); const result = view.searchQuery.match(real, "JSON");
  expect(Query.prototype.match).toBe(original);expect(new Query(app).match(real,'JSON').text).toBe('JSON');
  const first=view.searchQuery;view.startSearch();expect(first.match).toBe(original);
  expect(real.extension).toBe("gph"); expect(result.file.path).toBe(real.path); expect(result.text).toBe("#work"); expect(result.cache).toEqual(entry.cache);
  view.dom.addResult(real, {}, "JSON"); expect(output[0]).toBe(real); expect(output[2]).toBe("#work");
  expect(view.searchQuery.match(markdown, "markdown").text).toBe("markdown");
  search.close();expect(matchers.bindings.size).toBe(0);expect(cache.getCache(real.path)).toEqual(entry.cache);
  bridge.close(); expect(Query.prototype.match).toBe(original); expect(cache.getCache(real.path)).toEqual({ original: true });
});

test("native tag pane gets one finished event after an index batch and no delayed event after unload", async () => {
  const events = [], app = { metadataCache:{trigger:(...args)=>events.push(args)}, workspace:{getLeavesOfType:()=>[]} };
  const bridge = new NativeTagBridge(app, {});
  bridge.changed({path:"a.gph"},{text:"#one",cache:{}}); bridge.changed({path:"b.gph"},{text:"#two",cache:{}});
  await new Promise(resolve=>setTimeout(resolve,70));
  expect(events.filter(([name])=>name==="finished")).toHaveLength(1);
  bridge.changed({path:"c.gph"},null);bridge.close();const count=events.length;
  await new Promise(resolve=>setTimeout(resolve,70));expect(events.length).toBe(count);
});
