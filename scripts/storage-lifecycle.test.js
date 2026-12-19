const {test,expect}=require('bun:test');
const {fakeVault}=require('./fixtures/storage/vault');
const {makeView}=require('./view-fixture');
const {DocumentSession,image}=require('../src/storage/session');
const {GraphiteEngine}=require('../engine');
const {readDocument}=require('../engine/storage/reader');
const {sha,text,utf8}=require('../engine/storage/primitives');
const {ToolHost}=require('../src/tools');
async function open(vault,file){const s=new DocumentSession(vault,file);await s.load();await s.checkOpen();return s;}
function page(){const engine=new GraphiteEngine();engine.setCanvas({mode:'free-dots'});return engine.serialize();}
test('compact profile follows autosaves, reopen and a closed-file reference update',async()=>{
  const {compactFixture}=require('./fixtures/storage/document');
  const {openDocument}=require('../engine/storage/reader');
  const {stringify,equalTree}=require('../engine/storage/primitives');
  const {codecJob}=require('../engine/storage/jobs');
  const vault=fakeVault(),file=await vault.createBinary('small.gph',(await image(page(),'compact')).bytes);
  const session=await open(vault,file);expect(session.profile).toBe('compact');
  session.queue.codec={run:(message,options)=>codecJob(message,options?.previous)};
  const doc=compactFixture();doc.extension.zero=-0;
  await session.save(stringify(doc),()=>true);expect(session.stats.compacted).toBe(1);
  const saved=await readDocument(file.data);await session.close();
  const reopened=await open(vault,file);expect(reopened.profile).toBe('compact');
  saved.note='edited';await reopened.save(stringify(saved),()=>true);await reopened.close();
  await session.queue.update(file,tree=>{tree.fileLinks[0].targets[0].linkText='Moved';return true;});
  const final=await openDocument(file.data);expect(final.profile).toBe('compact');
  saved.fileLinks[0].targets[0].linkText='Moved';expect(equalTree(saved,await final.materialize())).toBe(true);
});
test('an unavailable worker still compares byte sizes and ignores a superseded queued save',async()=>{
  const {StorageCodec}=require('../src/storage/codec');
  const {compactFixture}=require('./fixtures/storage/document');
  const codec=new StorageCodec(()=>{throw Error('No worker');});
  const vault=fakeVault(),file=await vault.createBinary('compact.gph',(await image(page(),'compact')).bytes);
  const session=await open(vault,file);session.queue.codec=codec;
  try{
    expect(await codec.probe()).toBe(false);
    const input=JSON.stringify(compactFixture()),plan=await codec.run({task:'compare',input,format:'compact'});
    expect(plan.sizes.json).toBe(utf8(input).length);expect(plan.sizes.compact).toBeLessThan(plan.sizes.grph);
    const prior=session.save(page(),()=>true),latest=session.save(input,()=>true);
    await expect(prior).rejects.toThrow('STALE');await latest;
    expect(vault.writes).toEqual(['binary']);expect(await sha(file.data)).toBe(plan.after);
    expect(session.profile).toBe('compact');expect(session.committed).toBe(2);
  }finally{codec.close();await session.close();}
});
test('cooperative UTF-8 and ASCII saves preserve Unicode, escaped literals, byte ranges and validated JSON tokens',async()=>{
  const {asciiJSON,encodeUtf8,serializeSteps}=require('../engine/serialization');
  const {drain}=require('../engine/cooperative');
  const {codecJob}=require('../engine/storage/jobs');
  const {imageHash}=require('../src/storage/source');
  const tree={...JSON.parse(page()),'λ':'Текст 🖊️\\u044f\n\t\"\\Ω\ud800\u2028\ufeff',extra:['a'.repeat(524289),'𝒜']};
  const blocks=[],plain=drain(serializeSteps(tree,blocks)),ascii=drain(asciiJSON(blocks));
  expect(plain===JSON.stringify(tree)).toBe(true);expect(/[^\x00-\x7f]/.test(ascii)).toBe(false);
  expect(JSON.stringify(JSON.parse(ascii))===plain).toBe(true);
  const binary=drain(encodeUtf8(blocks));expect(text(binary)===ascii).toBe(true);
  const padded=utf8(`bad\ufeff${ascii.slice(0,-1)},"zero":-0}bad`),input=padded.subarray(3,-3);
  const out=await codecJob({task:'encode',format:'json',input});
  expect(out.bytes).toBe(input);expect(Object.is((await readDocument(out.bytes)).zero,-0)).toBe(true);
  for(const data of [binary,input,new DataView(input.buffer,input.byteOffset,input.byteLength)])expect(await imageHash(data)).toBe(await sha(data));
  await expect(codecJob({task:'encode',format:'json',input:padded})).rejects.toThrow();
});
test('desktop revision checks cover short reads, optional recovery bytes, cancellation and path replacement',async()=>{
  const {readRevision}=require('../src/storage/source');
  const vault=fakeVault(),file=await vault.create('local.graphite',page()+' '.repeat(1048576));
  const hash=await sha(file.data),controller=new AbortController();let inode=1n,closed=0,cancel=false;
  vault.adapter.getFullPath=x=>x;
  const stat=async()=>({isFile:()=>true,size:BigInt(file.data.length),ino:inode});
  const local={adapter:vault.adapter,fs:{stat,open:async()=>({stat,close:async()=>closed++,read:async(b,start,n,pos)=>{
    expect(n).toBeLessThanOrEqual(524288);const bytesRead=Math.min(n,90003);
    b.set(file.data.subarray(pos,pos+bytesRead),start);if(cancel)controller.abort();return {bytesRead};
  }})}};
  const revision=await readRevision(vault,file,local,null,true);
  expect(revision.hash).toBe(hash);expect(await sha(revision.data)).toBe(hash);
  expect(await readRevision(vault,file,local)).toEqual({hash,data:undefined});
  local.fs.stat=async()=>({...await stat(),ino:2n});
  await expect(readRevision(vault,file,local)).rejects.toThrow('CONFLICT');
  cancel=true;await expect(readRevision(vault,file,local,controller.signal)).rejects.toThrow();
  vault.adapter={};expect((await readRevision(vault,file,local)).hash).toBe(hash);expect(closed).toBe(4);
});
test('verified JSON with BOM detects a same-length external change inside the atomic host callback',async()=>{
  const vault=fakeVault(),raw=page(),file=await vault.create('bom.graphite','\ufeff'+raw),s=await open(vault,file);
  expect(s.verifiedText.raw).toBe(raw);
  const next=raw+' ',write=vault.process.bind(vault);
  vault.process=(f,fn)=>write(f,()=>fn(text(f.data)));
  await s.save(next,()=>true);expect(text(file.data)).toBe(next);
  const external=next.replace('free-dots','a4-grid  ');
  vault.process=(f,fn)=>{f.data=utf8(external);return write(f,fn);};
  await expect(s.save(raw,()=>true)).rejects.toThrow('CONFLICT');
  expect(text(file.data)).toBe(external);expect(vault.writes).toEqual(['text']);expect(s.verifiedText.raw).toBe(next);
  await s.close();expect(s.verifiedText).toBeNull();
});
test('large JSON uses one parsed tree, validates raw tokens and checks the disk again before publication',async()=>{
  const {codecJob}=require('../engine/storage/jobs');
  const vault=fakeVault(),doc=require('./fixtures/storage/document').documentFixture(5);
  const raw=JSON.stringify(doc)+' '.repeat(1024*1024);
  const file=await vault.create('large.graphite','\ufeff'+raw);
  const session=new DocumentSession(vault,file);
  session.queue.codec={run:({task,input},options)=>{
    expect(options.transfer).toBe(true);
    return codecJob({task,input:structuredClone(input,{transfer:[input.buffer]})});
  }};
  const loaded=await session.load();
  expect(loaded.raw).toBe(raw);expect(loaded.tree).toEqual(doc);expect(session.hash).toBe(await sha(file.data));
  file.data=utf8('\ufeff'+raw.replace('archived','modified'));
  await expect(session.checkOpen()).rejects.toThrow('CONFLICT');expect(session.readOnly).toBe(true);
  await session.close();
  for(const [input,error] of [
    [raw.replace('"wet"','"wet","\\u0069d":"wet"'),'Duplicate'],
    [raw.replace('"wet"','"wet","overflow":1e400'),'NUMBER'],
    [raw.replace('"wet"','"wet",'),'INVALID'],
    [raw.replace('"next"','"field"'),'duplicate stroke'],
    [raw.replace('"version":6','"version":8'),'UNSUPPORTED']
  ]){
    file.data=utf8(input);const s=new DocumentSession(vault,file);
    try{await expect(s.load()).rejects.toThrow(error);expect(s.readOnly).toBe(true);}finally{await s.close();}
  }
  expect(vault.writes).toEqual([]);
});
test('writer conflict refreshes stale replicas and promotes only a reader of the current disk revision',async()=>{
  const vault=fakeVault(),file=await vault.create('handoff.gph',page());
  const writer=await open(vault,file),stale=await open(vault,file);
  const before=file.data.length;
  file.data=utf8(text(file.data).replace('free-dots','a4-grid  '));expect(file.data.length).toBe(before);
  const current=await open(vault,file);
  const events=[];stale.onPromote=()=>events.push('stale promoted');stale.onRefresh=()=>events.push('reload');
  current.onPromote=()=>events.push('promote');
  writer.conflict=true;
  await writer.close();
  expect(events).toEqual(['reload','promote']);expect(stale.readOnly).toBe(true);expect(current.readOnly).toBe(false);
  await stale.close();await current.close();expect(vault.writes).toEqual([]);
});
test('a replica closing during conflict verification cannot claim ownership over a newly opened tab',async()=>{
  const vault=fakeVault(),file=await vault.create('race.graphite',page());
  const owner=await open(vault,file),reader=await open(vault,file);
  const read=vault.readBinary;let unblock;
  vault.readBinary=()=>new Promise(resolve=>{unblock=()=>resolve(read(file));});
  owner.conflict=true;const closing=owner.close();vault.readBinary=read;
  await reader.close();const next=await open(vault,file);
  unblock();await closing;
  expect(next.readOnly).toBe(false);expect(reader.readOnly).toBe(true);await next.close();
});
for(const format of ['json','grph','compact']){
  test(`FileView ${format} snapshots a large page while moving a field and publishes only committed positions`,async()=>{
    const vault=fakeVault(),v=makeView({fileView:true});v.app={vault,workspace:{activeLeaf:v.leaf}};
    const file=v.file=await vault.createBinary('moving.graphite',(await image(page(),format)).bytes);
    await v.onLoadFile(file);
    const e=v.engine,d=e.document;
    for(const [id,x] of [['left',30],['right',700]])e.addStroke([{x,y:20},{x:x+14,y:38}],{id,preserveInk:true});
    d.extraData.filler='a'.repeat(550000);d.needsCooperativeSave=()=>true;
    const {codecJob}=require('../engine/storage/jobs');
    const images=[];
    v.session.queue.codec={run:async(message,opts)=>{
      expect(opts.transfer).toBe(true);
      const copy=structuredClone(message,{transfer:[message.input.buffer]});
      images.push(JSON.parse(text(copy.input)).nodes.map(n=>n.strokes[0].points[0].x));
      return codecJob(copy);
    }};
    v.markDirty();
    const session=e.tools.beginTransform([d.nodes[0].id]);
    v.toolHost.gesture={session};
    session.update({dx:125,dy:0});
    expect(d.content.find('left').points[0].x).toBe(155);
    await v.saveNow();
    expect(v.lastSaveError).toBeNull();expect(images).toEqual([[30,700]]);
    expect((await readDocument(file.data)).nodes[0].strokes[0].points[0].x).toBe(30);
    session.commit();v.toolHost.gesture=null;v.markDirty();await v.saveNow();
    expect(images).toEqual([[30,700],[155,700]]);
    await v.onUnloadFile(file);await v.onLoadFile(file);
    expect(v.engine.document.content.find('left').points[0].x).toBe(155);
    await v.onUnloadFile(file);
  });
  test(`FileView ${format} transfers each large revision once and reopens pending ink with exact pressure`,async()=>{
    const {codecJob}=require('../engine/storage/jobs');
    const vault=fakeVault(),v=makeView({fileView:true});v.app={vault,workspace:{activeLeaf:v.leaf}};
    const file=v.file=await vault.createBinary('transfer.graphite',(await image(page(),format)).bytes);
    await v.onLoadFile(file);
    const d=v.engine.document,s=v.session,images=[],tags=[];
    s.queue.codec={run:async(message,opts)=>{
      const {input}=message;
      expect(opts.transfer).toBe(true);
      const copy=structuredClone(message,{transfer:[input.buffer]});
      expect(input.byteLength).toBe(0);
      if(message.task==='encode'){
        const data=text(copy.input);expect(data===v.preparedSerialized.data).toBe(true);
        images.push(JSON.parse(data).stage);
        if(images.length===1){d.extraData.stage='B';v.markDirty();}
      }
      return codecJob(copy);
    }};
    v.plugin.tagIndex={prepareImage:(f,projection,binary)=>{const tag={binary,projection};tags.push(tag);return tag;},read:async()=>{}};
    d.extraData.label='Тест 🖊️\\u042b';d.extraData.filler='a'.repeat(550000);d.extraData.stage='A';d.needsCooperativeSave=()=>true;
    const points=[{x:10.4,y:20.5,t:13,pressure:.47293},{x:13.2,y:29.1,t:27,pressure:.9981}];
    v.engine.addStroke(points,{id:'pending',deferRecognition:true});v.markDirty();await v.saveNow();
    expect(v.lastSaveError).toBeNull();expect(v.dirty).toBe(false);expect(images).toEqual(['A','B']);
    expect(tags).toHaveLength(2);expect(tags.every(t=>t.projection && t.binary===null)).toBe(true);
    const saved=await readDocument(file.data);expect(saved.label).toBe(d.extraData.label);expect(saved.stage).toBe('B');
    expect(saved.nodes[0].strokes[0].recognitionPending).toBe(true);expect(saved.recognitionProfile).toBeTruthy();
    await v.onUnloadFile(file);await v.onLoadFile(file);
    expect(v.engine.document.content.find('pending').points).toEqual(points);expect(v.engine.hasRecognitionInput()).toBe(true);
    expect(v.engine.document.content.pending.size).toBe(1);expect(v.dirty).toBe(false);
    await v.onUnloadFile(file);expect(vault.writes).toHaveLength(2);
  });
  for(const timing of ['writing','confirmed'])test(`Huion retracts a ${timing} dot from ${format} on disk and after reopen`,async()=>{
    const vault=fakeVault(),v=makeView({fileView:true});v.app={vault,workspace:{activeLeaf:v.leaf}};
    const file=v.file=await vault.createBinary('dot.graphite',(await image(page(),format)).bytes);
    await v.onLoadFile(file);
    v.plugin.debugSettings.pieMenu={huionFix:true};
    const pen={pointerId:12,pointerType:'pen',isPrimary:true,clientX:220,clientY:220,button:0,buttons:1,pressure:.1,
      timeStamp:1,target:v.svg,type:'pointerdown',preventDefault(){},stopPropagation(){}};
    v.onPointerDown(pen);v.onPointerEnd({...pen,type:'pointerup',buttons:0,pressure:0,timeStamp:2});
    const ink=v.recentPanInk;
    expect(ink).toBeTruthy();expect(v.engine.getContentStrokes()).toHaveLength(1);
    const retract=()=>{expect(v.retractPanInk(pen,ink,ink.at+70)).toBe(true);expect(v.dirty).toBe(true);};
    const write=format==='json'?'process':'modifyBinary',original=vault[write].bind(vault);
    let seen=false;
    vault[write]=async(...args)=>{
      await original(...args);
      if(!seen){
        seen=true;expect((await readDocument(file.data)).nodes[0].strokes).toHaveLength(1);
        if(timing==='writing')retract();
      }
    };
    await v.saveNow();expect(seen).toBe(true);expect(v.lastSaveError).toBeNull();
    if(timing==='confirmed'){expect(v.dirty).toBe(false);retract();}
    await v.onUnloadFile(file);expect(vault.writes).toHaveLength(2);
    expect((await readDocument(file.data)).nodes).toHaveLength(0);
    await v.onLoadFile(file);expect(v.engine.getContentStrokes()).toHaveLength(0);
    expect(v.dirty).toBe(false);await v.onUnloadFile(file);
  });
  test(`FileView ${format} keeps schema 7 after undo during the first web publication, with a verified v6 backup`,async()=>{
    const vault=fakeVault(),view=makeView({fileView:true});view.app={vault,workspace:{activeLeaf:view.leaf}};
    const original=(await image(page(),format)).bytes;
    const file=view.file=await vault.createBinary('website.gph',original);
    await view.onLoadFile(file);
    const session=view.session,engine=view.engine,stroke=engine.addStroke([{x:10,y:20},{x:12,y:24}]);
    engine.destinations.add([stroke.id],'https://example.org/');view.markDirty();
    const publish=session.queue.publish.bind(session.queue);let once=true;
    session.queue.publish=async(...args)=>{const result=await publish(...args);if(once){once=false;engine.undo();view.markDirty();}return result;};
    await view.saveNow();expect(view.dirty).toBe(false);expect(session.schema).toBe(7);
    const tree=await readDocument(file.data);expect(tree.version).toBe(7);expect(tree.webLinks).toBeUndefined();
    const backup=(await session.queue.history.list()).find(item=>item.kind==='web-upgrade');
    await session.queue.history.prune(0);
    expect(await session.queue.history.read(backup)).toEqual(original);
    await expect(session.save(page(),()=>true)).rejects.toThrow('STALE');
    engine.redo();view.markDirty();await view.saveNow();expect((await readDocument(file.data)).webLinks).toHaveLength(1);
    await view.onUnloadFile(file);
  });
  test(`FileView ${format} load, edit, verify, reopen and clean unload`,async()=>{
    const vault=fakeVault(),view=makeView({fileView:true});view.app={vault,workspace:{activeLeaf:view.leaf}};
    const file=view.file=await vault.createBinary('A.gph',(await image(page(),format)).bytes);
    await view.onLoadFile(file);expect(require('../src/storage/formats').modeOf(view.session)).toBe(format);expect(view.session.readOnly).toBe(false);
    view.engine.addStroke([{x:10,y:20,pressure:.54321,t:12},{x:50,y:100,pressure:.998,t:15}],{id:'added'});
    view.markDirty();await view.saveNow();expect(view.dirty).toBe(false);
    const saved=await readDocument(file.data);
    expect(saved.wetStrokes).toHaveLength(0);expect(saved.nodes[0].strokes[0].id).toBe('added');
    const history=view.session.queue.history;
    await view.onUnloadFile(file);await view.onLoadFile(file);
    expect(view.engine.getContentStrokes()[0].points[0].pressure).toBe(.54321);
    await view.onUnloadFile(file);expect(vault.writes).toEqual([format==='json'?'text':'binary']);
    const records=await history.list();expect(records.length).toBe(1);expect(records[0].status).toBe('verified');
    expect((await readDocument(await history.read(records[0]))).wetStrokes.length).toBe(0);
  });
  test(`${format} second owner, failed backup and same-size external edit never overwrite`,async()=>{
    const vault=fakeVault(),file=await vault.createBinary('A.gph',(await image(page(),format)).bytes);
    const a=await open(vault,file),b=await open(vault,file),raw=page().replace('free-dots','a4-grid');
    expect(b.readOnly).toBe(true);await expect(b.save(raw,()=>true)).rejects.toThrow('CONFLICT');
    const write=vault.adapter.writeBinary;vault.adapter.writeBinary=async()=>{throw Error('full');};
    await expect(a.save(raw,()=>true)).rejects.toThrow('full');expect(a.cache).toBeUndefined();
    vault.adapter.writeBinary=write;file.data[file.data.length-2]^=1;
    const hash=await sha(file.data);await expect(a.save(raw,()=>true)).rejects.toThrow('CONFLICT');
    expect(await sha(file.data)).toBe(hash);expect(a.conflict).toBe(true);expect(vault.writes.length).toBe(0);
    a.close();b.close();
  });
}
test('an edit during disk I/O is saved after the previous confirmed revision',async()=>{
  const vault=fakeVault(),v=makeView({fileView:true});v.app={vault,workspace:{activeLeaf:v.leaf}};
  const f=v.file=await vault.create('page.graphite',page());await v.onLoadFile(f);
  const process=vault.process.bind(vault);
  vault.process=async(file,fn)=>{await process(file,fn);if(vault.writes.length===1){v.engine.document.extraData.note='B';v.markDirty();}};
  v.engine.document.extraData.note='A';v.markDirty();await v.saveNow();
  expect(JSON.parse(text(f.data)).note).toBe('B');expect(v.dirty).toBe(false);expect(vault.writes.length).toBe(2);
});
test('continuous handwriting publishes a stable first snapshot and coalesces later edits before unload',async()=>{
  const vault=fakeVault(),v=makeView({fileView:true});v.app={vault,workspace:{activeLeaf:v.leaf}};
  const file=v.file=await vault.create('continuous.graphite',page());await v.onLoadFile(file);
  const d=v.engine.document,session=v.session,images=[];
  const write=session.save.bind(session),serialize=d.serializeSteps.bind(d);
  let release,started;const blocked=new Promise(resolve=>{release=resolve;}),ready=new Promise(resolve=>{started=resolve;});
  session.save=(raw,current)=>{images.push(JSON.parse(raw));return write(raw,current);};
  const publish=session.queue.publish.bind(session.queue);
  session.queue.publish=async(...args)=>{if(images.length===1){started();await blocked;}return publish(...args);};
  const add=i=>{v.engine.addStroke([{x:10+i*2,y:20},{x:14+i*2,y:35}],{id:`ink-${i}`,preserveInk:true});v.markDirty();};
  add(0);d.needsCooperativeSave=()=>true;
  d.serializeSteps=function*(blocks,snapshot){
    if(!images.length){add(1);d.nodes[0].strokes[0].comment=true;v.markDirty();}
    yield* [];return yield* serialize(blocks,snapshot);
  };
  const task=v.saveNow();await ready;
  expect(images[0].nodes[0].strokes.map(s=>s.id)).toEqual(['ink-0']);
  expect(images[0].nodes[0].strokes[0].comment).toBeUndefined();
  for(let i=2;i<42;i++)add(i);
  expect(session.requested).toBe(1);expect(v.dirty).toBe(true);
  const close=v.onUnloadFile(file);release();await Promise.all([task,close]);
  expect(images).toHaveLength(2);expect(session.committed).toBe(2);expect(vault.writes).toHaveLength(2);
  const strokes=(await readDocument(file.data)).nodes.flatMap(n=>n.strokes);
  expect(strokes).toHaveLength(42);expect(strokes[0].comment).toBe(true);expect(v.session).toBeNull();
});
test('conflict during autosave preserves external bytes and recovers the latest local page on close',async()=>{
  const vault=fakeVault(),v=makeView({fileView:true});v.app={vault,workspace:{activeLeaf:v.leaf}};
  const file=v.file=await vault.create('conflict.graphite',page());await v.onLoadFile(file);
  const history=v.session.queue.history,other=page().replace('free-dots','a4-grid');file.data=utf8(other);
  v.engine.addStroke([{x:12,y:34}],{id:'local'});v.markDirty();
  const log=console.error;console.error=()=>{};
  try{await v.saveNow();}finally{console.error=log;}
  expect(v.dirty).toBe(true);expect(v.session.conflict).toBe(true);
  await v.onUnloadFile(file);expect(text(file.data)).toBe(other);expect(vault.writes).toHaveLength(0);
  const rescue=(await history.list()).find(r=>r.kind==='unsaved');
  expect((await readDocument(await history.read(rescue))).nodes[0].strokes[0].id).toBe('local');
});
test('partial history before a gesture retains unrelated fields',()=>{
  const before={fieldPatch:{offsets:[1],remove:['b']},nodes:[{id:'b',old:true}]};
  const raw=ToolHost.prototype.stableData.call({gesture:{session:{before}}},'{"nodes":[{"id":"a"},{"id":"b"}]}');
  expect(JSON.parse(raw)).toEqual({nodes:[{id:'a'},{id:'b',old:true}]});
});
test('range projection, reserve backlink and closed-file rename use the same binary source',async()=>{
  const tree=require('./fixtures/storage/document').documentFixture();
  const {VaultTagIndex}=require('../src/obsidian-tags/vault-index');
  const {ReferenceUpdater}=require('../src/obsidian-files/reference-updater');
  const {readPreview}=require('../src/storage/source');
  const vault=fakeVault(),app={vault},file=await vault.createBinary('closed.gph',(await image(tree,'grph')).bytes);
  let bytes=0,closed=0,ino=1n;
  const stat=async()=>({isFile:()=>true,size:BigInt(file.data.length),ino});
  const local={adapter:vault.adapter,fs:{stat,open:async()=>({stat,close:async()=>closed++,read:async(b,start,length,pos)=>{
    const n=Math.min(83,length);bytes+=n;b.set(file.data.subarray(pos,pos+n),start);return {bytesRead:n};
  }})}};
  vault.adapter.getFullPath=x=>x;
  const index=new VaultTagIndex(app,()=>{},local);await index.read(file);
  expect(bytes).toBeLessThan(file.data.length);expect(closed).toBe(1);
  const entry=index.get(file.path);expect(entry.text).toContain('#sample');
  const ref=entry.cache.links[0];expect(ref.graphite.reserveId).toBe('reserve');
  const preview=await readPreview(vault,file,local,undefined,ref.graphite);
  expect(preview.contentReserves[0].wetStrokes.map(s=>s.id)).toEqual(['archived']);expect(preview.wetStrokes).toHaveLength(0);
  const updater=new ReferenceUpdater(app,index,()=>[]);
  await updater.applyUpdates(file,[{reference:ref,change:'[[Changed#Title]]'}]);
  tree.fileLinks[0].targets[0].linkText='Changed#Title';
  expect(await readDocument(file.data)).toEqual(tree);expect(vault.writes).toEqual(['binary']);
  local.fs.stat=async()=>({...await stat(),ino:2n});
  await expect(readPreview(vault,file,local)).rejects.toThrow('CONFLICT');expect(closed).toBe(4);
});
