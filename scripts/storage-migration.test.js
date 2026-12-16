const {test,expect}=require('bun:test');
const {documentFixture}=require('./fixtures/storage/document');
const {fakeVault}=require('./fixtures/storage/vault');
const {Migration,safePath}=require('../src/storage/migration');
const {DocumentSession,image}=require('../src/storage/session');
const {readDocument}=require('../engine/storage/reader');
const {sha,utf8,stringify,text}=require('../engine/storage/primitives');
const {isBinary}=require('../src/storage/source');
const {migrateSettings}=require('../src/settings/migrations');

function setup(vault=fakeVault(),views=[]){
  const app={vault,workspace:{getLeavesOfType:()=>views.map(view=>({view}))}};
  return {app,vault,views,m:new Migration({app})};
}
const raw=()=>`\ufeff ${stringify(documentFixture(10),true)}\n`;
test('storage preferences preserve the choice on upgrade and reject unsupported modes',()=>{
  for(const format of ['grph','json'])expect(migrateSettings(migrateSettings({newDocumentFormat:format})).newDocumentFormat).toBe(format);
  expect(migrateSettings().newDocumentFormat).toBe('grph');
  expect(migrateSettings({settingsVersion:4}).newDocumentFormat).toBe('grph');
  expect(migrateSettings({newDocumentFormat:'zip',viewportMode:'wrong'})).toMatchObject({newDocumentFormat:'grph',viewportMode:'auto'});
});
test('inventory is read-only, excludes service paths, flags invalid files and keeps a byte-exact backup',async()=>{
  const {vault,m}=setup(),source=raw(),file=await vault.create('A.graphite',source);
  await vault.create('B.gph','{');await vault.createBinary('C.GPH',(await image(documentFixture(8),'grph')).bytes);
  for(const path of ['.obsidian/data.gph','A.md','out/a.gph'])await vault.create(path,'{}');
  const batch=await m.plan(m.files('','out'),'grph');
  expect(batch.entries.map(e=>e.status)).toEqual(['planned','failed','skipped']);
  expect(vault.recovery.size).toBe(0);expect(vault.writes).toEqual([]);
  await m.run(batch);expect(batch.entries[0].status).toBe('verified');expect(isBinary(file.data)).toBe(true);
  expect(await readDocument(file.data)).toEqual(documentFixture(10));
  expect(text(await m.history.read((await m.history.list())[0]))).toBe(source);
  await m.run(batch);expect(vault.writes).toEqual(['binary']);
  await m.rollback(batch);expect(text(file.data)).toBe(source);expect(batch.entries[0].status).toBe('restored');
  expect(vault.writes).toEqual(['binary','binary']);
});
test('an empty copy destination never rolls back a verified conversion',async()=>{
  const {vault,m}=setup(),file=await vault.create('A.gph',raw());
  await m.run(await m.plan([file],'grph'));
  const [record]=await m.history.list();
  expect(record.status).toBe('verified');
  for(const path of ['', '  ', null, undefined])await expect(m.restore(record,path)).rejects.toThrow('INVALID');
  expect(vault.writes).toEqual(['binary']);expect(isBinary(file.data)).toBe(true);
  await m.restore(record);expect(isBinary(file.data)).toBe(false);
});
test('cancel after one file, resume on a new instance and preserve changed files on rollback',async()=>{
  const {vault,m}=setup(),a=await vault.create('test/A.gph',raw()),b=await vault.create('test/B.graphite',raw());
  const controller=new AbortController();await m.run(await m.plan(m.files('test'),'grph'),{signal:controller.signal,progress:()=>controller.abort()});
  expect(isBinary(a.data)).toBe(true);expect(isBinary(b.data)).toBe(false);
  const next=setup(vault).m,[batch]=await next.batches();await next.run(batch);
  expect(isBinary(b.data)).toBe(true);expect(vault.writes).toHaveLength(2);
  const changed=(await image({...documentFixture(12),note:'External'},'grph')).bytes;a.data=changed;
  await next.rollback(batch);expect(a.data).toEqual(changed);expect(text(b.data)).toBe(raw());
  expect(batch.entries.map(e=>e.status)).toEqual(['conflict','restored']);
  const record=(await next.history.list()).find(r=>r.id===batch.entries[0].backup);
  const copy=await next.restore(record,'test/Original.graphite');expect(text(copy.data)).toBe(raw());
});
test('interruption after host acceptance and incomplete journal slot resume without publishing twice',async()=>{
  const {vault,m}=setup(),file=await vault.create('A.gph',raw());
  const batch=await m.plan([file],'grph'),write=vault.adapter.write;
  vault.adapter.write=async(path,value)=>{
    if(vault.writes.length&&path.includes('.batch')){await write(path,'{');throw Error('interruption');}
    return write(path,value);
  };
  await expect(m.run(batch)).rejects.toThrow('interruption');vault.adapter.write=write;
  const next=setup(vault).m,[pending]=await next.batches();expect(pending.entries[0].status).toBe('writing');
  await next.run(pending);expect(vault.writes).toHaveLength(1);expect(pending.entries[0].status).toBe('verified');
  await next.rollback(pending);expect(text(file.data)).toBe(raw());
});
test('same-size update inside backup, missing path and corrupt backup halt replacement',async()=>{
  for(const action of ['update','missing','damaged']){
    const {vault,m}=setup(),file=await vault.create('A.graphite',raw()),batch=await m.plan([file],'grph');
    const write=vault.adapter.writeBinary;
    vault.adapter.writeBinary=async(path,bytes)=>{
      if(action==='missing')vault.files.delete(file.path);
      if(action==='update')file.data[file.data.length-1]=32;
      if(action==='damaged')bytes=new ArrayBuffer(3);
      return write(path,bytes);
    };
    await m.run(batch);expect(batch.entries[0].status).toBe(action==='damaged'?'failed':'conflict');expect(vault.writes).toHaveLength(0);
  }
});
test('open document keeps its session across migration, subsequent edit and conversion back to JSON',async()=>{
  const {vault,m,views}=setup(),file=await vault.create('A.graphite',raw());
  const session=new DocumentSession(vault,file);await session.load();await session.checkOpen();
  const view={file,session,dirty:true};views.push(view);
  expect((await m.plan([file],'grph')).entries[0].status).toBe('conflict');view.dirty=false;
  await m.run(await m.plan([file],'grph'));expect(session.format).toBe('grph');expect(await session.changed()).toBe(false);
  const edited={...documentFixture(11),extra:'new'};await session.save(stringify(edited),()=>true);
  await m.run(await m.plan([file],'json'));expect(session.format).toBe('json');expect(await readDocument(file.data)).toEqual(edited);
  expect(view.storageBusy).toBe(false);session.close();
});
test('JSON tree export, import, repeat, collisions, local snapshot and damaged raw export',async()=>{
  const {vault,m}=setup(),source=await vault.create('All/A.gph',raw());
  const imported=await m.importJSON(source.data,'All/A.graphite','grph');expect(isBinary(imported.data)).toBe(true);
  const plan=()=>m.plan(m.files('All'),'export',{destination:'JSON'});await m.run(await plan());
  const target=vault.files.get('JSON/All/A.graphite.json');expect(await readDocument(target.data)).toEqual(documentFixture(10));
  expect((await plan()).entries.map(e=>e.status)).toEqual(['skipped','skipped']);
  target.data=utf8('different');expect((await plan()).entries.map(e=>e.status)).toContain('conflict');
  await expect(m.importJSON(source.data,'All/a.graphite','json')).rejects.toThrow('CONFLICT');
  const copy=await m.exportJSON(imported,'Local.json',{file:imported,documentLoaded:true,getViewData:()=>stringify(documentFixture(11))});
  expect(await readDocument(copy.data)).toEqual(documentFixture(11));
  source.data=utf8('{bad');expect((await m.exportRaw(source,'damaged.bak')).data).toEqual(source.data);
  for(const path of ['../test.gph','/name','C:\\name','Notes/../x','.obsidian/foo','Notes/name.'])expect(()=>safePath(path)).toThrow();
});
test('recovery reconciles before, after and third states and preserves protected copies beyond budget',async()=>{
  const {vault,m}=setup(),history=m.history;
  for(const state of ['old','new','other']){
    const file=await vault.create(state+'.gph',raw());await history.prepare(file,file.data,await sha(utf8('new')));
    if(state!=='old')file.data=utf8(state);
  }
  const file=await vault.create('unsaved.gph',raw());await history.prepare(file,file.data,null,'unsaved');
  expect((await history.reconcile()).map(e=>e.path).sort()).toEqual(['other.gph','unsaved.gph']);
  expect((await history.list()).map(r=>r.status).sort()).toEqual(['prepared','prepared','unchanged','verified']);
  await history.prune(1);expect((await history.list()).map(r=>r.path).sort()).toEqual(['other.gph','unsaved.gph']);
});
