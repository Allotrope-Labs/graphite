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
for(const format of ['json','grph']){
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
    await view.onLoadFile(file);expect(view.session.format).toBe(format);expect(view.session.readOnly).toBe(false);
    view.engine.addStroke([{x:10,y:20,pressure:.54321,t:12},{x:50,y:100,pressure:.998,t:15}],{id:'added'});
    view.markDirty();await view.saveNow();expect(view.dirty).toBe(false);
    expect((await readDocument(file.data)).wetStrokes[0].id).toBe('added');
    const history=view.session.queue.history;
    await view.onUnloadFile(file);await view.onLoadFile(file);
    expect(view.engine.getWetStrokes()[0].points[0].pressure).toBe(.54321);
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
