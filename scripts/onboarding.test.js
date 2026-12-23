const {test,expect}=require('bun:test');
const {SetupDraft,STEPS,WELCOME}=require('../src/onboarding/draft');
const {migrateSettings}=require('../src/settings/migrations');
const {NAME,TUTORIAL,isTutorial}=require('../src/onboarding/tutorial-asset');
const {openDocument,readDocument}=require('../engine/storage/reader');
const {encodeDocument}=require('../engine/storage/writer');
const {GraphiteDocument}=require('../engine/document');
const tutorialBytes=()=>Bun.file(require('path').resolve(__dirname,'../resources/data',NAME)).bytes();
const {TutorialFiles}=require('../src/onboarding/tutorial-files');
const {fakeVault}=require('./fixtures/storage/vault');
const {coordinatorFor}=require('../src/storage/session');

async function installation(){
  const vault=fakeVault(),opened=[],leaves=[];
  const workspace={getLeavesOfType:()=>leaves,getLeaf:()=>({openFile:async file=>opened.push(file)})};
  const asset=await tutorialBytes();
  const files=new TutorialFiles({app:{vault,workspace}},()=>asset);
  return {files,vault,asset,opened,leaves};
}

test('the offer never modifies namesakes, corrupt slots, or an existing suffixed tutorial',async()=>{
  const {vault,files,asset,opened}=await installation();
  const original=await vault.create(NAME,new GraphiteDocument().serialize());
  await vault.createFolder('Welcome to Graphite! (1).graphite');
  const damaged=asset.slice();damaged[Math.floor(damaged.length/2)]^=7;
  await vault.createBinary('Welcome to Graphite! (2).graphite',damaged);
  const offer=await files.offer();
  expect(offer).toMatchObject({existing:false,path:'Welcome to Graphite! (3).graphite'});
  expect(vault.files.size).toBe(2);
  const pending=offer.accept();await expect(offer.accept()).rejects.toThrow();await pending;
  expect(opened[0].data).toEqual(asset);
  const again=await files.offer();expect(again.existing).toBe(true);await again.accept();
  expect(opened[1]).toBe(opened[0]);expect(vault.files.get(NAME)).toBe(original);
  expect(vault.files.size).toBe(3);expect(vault.writes).toEqual([]);expect(vault.recovery.size).toBe(0);
});

test('only a fresh, explicit settings confirmation can replace a verified tutorial; preserve recovery',async()=>{
  const {vault,asset,files,leaves}=await installation();
  const plan=await files.settingsAction();expect(vault.files.size).toBe(0);
  const file=await plan.confirm();expect(file.data).toEqual(asset);
  await expect(plan.confirm()).rejects.toThrow();
  const queue=coordinatorFor(vault);
  await queue.update(file,tree=>{tree.canvas.height+=100;return true;});
  const edited=file.data;vault.writes.length=0;
  const replacement=await files.settingsAction();expect(replacement.existing).toBe(true);
  expect(file.data).toBe(edited);expect(vault.writes).toEqual([]);
  leaves.push({view:{file}});await expect(replacement.confirm()).rejects.toThrow();leaves.length=0;
  expect(vault.writes).toEqual([]);
  await (await files.settingsAction()).confirm();
  expect(vault.writes).toEqual(['binary']);expect(file.data).toEqual(asset);
  const record=(await queue.history.list()).find(r=>r.kind==='tutorial');
  expect(await queue.history.read(record)).toEqual(edited);
});

test('installation and overwrite refuse stale confirmations, even if the target changes during backup',async()=>{
  const {vault,files,asset,opened}=await installation();
  const add=await files.settingsAction(),file=await vault.createBinary(NAME,asset);
  await expect(add.confirm()).rejects.toThrow();
  const offer=await files.offer(),replace=await files.settingsAction();
  file.data=new Uint8Array([1,2]);
  await expect(offer.accept()).rejects.toThrow();await expect(replace.confirm()).rejects.toThrow();
  expect(opened).toEqual([]);expect(vault.writes).toEqual([]);
  file.data=asset;
  const queue=coordinatorFor(vault);
  await queue.update(file,tree=>{tree.canvas.height+=100;return true;});vault.writes.length=0;
  const backup=queue.history.prepare.bind(queue.history);
  queue.history.prepare=async(...args)=>{const result=await backup(...args);file.data=new Uint8Array([3]);return result;};
  await expect((await files.settingsAction()).confirm()).rejects.toThrow();
  expect(vault.writes).toEqual([]);expect(file.data).toEqual(new Uint8Array([3]));
});

test('bundled Compact GRPH retains its identity through a real editor save',async()=>{
  const file=await openDocument(await tutorialBytes());
  expect([file.format,file.profile]).toEqual(['grph','compact']);
  const tree=await file.materialize();
  expect(tree.graphiteTutorial).toEqual(TUTORIAL);
  expect([tree.nodes.length,tree.strokeLinks.length,tree.flashcards.length]).toEqual([105,2,1]);
  const doc=GraphiteDocument.fromJSON({verifiedGraphiteTree:tree});
  doc.canvasHeight+=128;
  const saved=await encodeDocument(doc.serialize(),{profile:'compact',verify:true});
  const restored=await readDocument(saved.bytes);
  expect(isTutorial(restored)).toBe(true);expect(restored.canvas.height).toBe(tree.canvas.height+128);
});

test('pre-marker Welcome ink enables the Hall of Fame without granting replacement rights',async()=>{
  const {origin}=require('../src/onboarding/founders');
  const {files,vault,asset}=await installation(),tree=await readDocument(asset);
  delete tree.graphiteTutorial;
  const doc=GraphiteDocument.fromJSON({verifiedGraphiteTree:tree});
  expect(origin(doc)).toBeCloseTo(6710.81,2);
  expect(doc.extraData).not.toHaveProperty('graphiteTutorial');
  const legacy=await encodeDocument(doc.serialize(),{profile:'compact',verify:true});
  const original=await vault.createBinary(NAME,legacy.bytes);
  const plan=await files.settingsAction();
  expect(plan).toMatchObject({existing:false,path:'Welcome to Graphite! (1).graphite'});
  await plan.confirm();expect(vault.files.get(NAME)).toBe(original);expect(vault.writes).toEqual([]);
  for(const extraData of [{graphiteTutorial:{...TUTORIAL,version:2}},{graphiteFoundersAuthor:1},{graphiteFoundersAuthor:1,graphiteTutorial:TUTORIAL}]){
    doc.extraData=extraData;
    expect(origin(doc)).toBeNull();
  }
  doc.extraData={};
  const partial={canvas:doc.canvas,content:doc.content,getNode:id=>id==='node_mxyfl9p5_1f_kv6pn2'?null:doc.getNode(id)};
  expect(origin(partial)).toBeNull();
});

test('the welcome page precedes setup, preserves progress on Back and never replaces a saved pen step',()=>{
  const base=migrateSettings({onboardingState:'required'}),draft=new SetupDraft(base);
  expect(draft.step).toBe(WELCOME);
  expect(new SetupDraft(base,{version:1,step:'hardware',visited:'hardware',values:{}}).step).toBe(0);
  draft.step=0;draft.visited=3;draft.edit({'input.profile':'wacom'});
  const saved=draft.serialize();
  expect(new SetupDraft(base,saved).step).toBe(0);
  expect(new SetupDraft(base,saved,true).step).toBe(WELCOME);
  draft.step=WELCOME;
  const resumed=new SetupDraft(base,draft.serialize());
  expect([resumed.step,resumed.visited,resumed.value.input.profile]).toEqual([WELCOME,3,'wacom']);
});

test('first run is decided from the raw vault image and only explicit choices enter the draft',()=>{
  expect(migrateSettings(null).onboardingState).toBe('required');
  expect(migrateSettings({}).onboardingState).toBe('required');
  expect(migrateSettings({settingsVersion:4}).onboardingState).toBe('completed');
  const base=migrateSettings({onboardingState:'required'}),draft=new SetupDraft(base,{version:1,step:'appearance',visited:'online',values:{beginnerMode:false,'input.profile':'huion','pieMenu.huionFix':false,evil:true}});
  expect(STEPS).toEqual(['hardware','basics','appearance','handedness','online']);
  expect(draft.step).toBe(2);expect(draft.value.beginnerMode).toBe(false);expect(draft.value.pieMenu.huionFix).toBe(false);
  expect(Object.keys(draft.values).sort()).toEqual(['beginnerMode','input.profile','pieMenu.huionFix']);
  expect(draft.commit(false,false).patch.onboardingState).toBe('completed');
  expect(draft.commit(false,false).patch.quickSetupEnabled).toBe(true);
});

test('recommendation respects selected pressure, Huion Fix and explicit values',()=>{
  const base=migrateSettings({onboardingState:'required'}),draft=new SetupDraft(base);
  expect(draft.commit(true,true).patch.pressureSource).toBeUndefined();
  expect(draft.commit(true,false).patch.pressureSource).toBeUndefined();
  expect(draft.commit(true,true).patch.onlineContentEnabled).toBeUndefined();
  draft.edit({pressureSource:'pointer','input.profile':'huion'});
  expect(draft.commit(true,true).patch.pressureSource).toBe('pointer');
  expect(draft.commit(true,true).patch['pieMenu.huionFix']).toBe(true);
  draft.edit({'pieMenu.huionFix':false,'input.profile':'wacom'});
  expect(draft.commit(true,true).patch['pieMenu.huionFix']).toBeUndefined();
  draft.edit({'input.profile':'huion'});
  expect(draft.value.pieMenu.huionFix).toBe(false);
  draft.edit({onlineContentEnabled:true});
  expect(draft.commit(true,true).patch.onlineContentEnabled).toBe(true);
  expect(draft.commit(true,true).patch.tutorialSheetsAutoUpdate).toBeUndefined();
  draft.edit({onlineContentEnabled:false});
  expect(new SetupDraft(base,draft.serialize()).commit(true,true).patch.onlineContentEnabled).toBe(false);
  expect(new SetupDraft(base,draft.serialize()).commit(false,true).patch.onlineContentEnabled).toBe(false);
});

test('replay has no completion or hardware recommendation side effects',()=>{
  const base=migrateSettings({onboardingState:'completed'}),draft=new SetupDraft(base,null,true);
  draft.edit({'input.profile':'huion'});
  const patch=draft.commit(true,true).patch;
  expect(patch).not.toHaveProperty('onboardingState');expect(patch).not.toHaveProperty('quickSetupEnabled');
  expect(patch.pressureSource).toBeUndefined();expect(patch['pieMenu.huionFix']).toBe(true);
  expect(patch.onlineContentEnabled).toBeUndefined();
  for(const enabled of [false,true]) {
    const replay=new SetupDraft(migrateSettings({onlineContentEnabled:enabled,pressureSource:'native'}),null,true);
    expect(replay.commit(true,true).patch).toEqual({});
    replay.edit({onlineContentEnabled:!enabled,pressureSource:'pointer'});
    expect(replay.commit(true,true).patch).toEqual({onlineContentEnabled:!enabled,pressureSource:'pointer'});
  }
});

test('reset restores wizard defaults in the draft only and survives reopening on the same page',()=>{
  const base=migrateSettings({onboardingState:'required',menuSide:'left',onlineContentEnabled:true,
    tutorialSheetsAutoUpdate:true,penDefaults:{width:4},beginnerMode:false,smoothZoom:false});
  const draft=new SetupDraft(base,{version:1,step:'appearance',visited:'online',
    values:{'input.profile':'huion','pieMenu.huionFix':false,pressureSource:'pointer','penDefaults.width':5}});
  draft.reset(true);
  const restored=new SetupDraft(base,draft.serialize());
  expect([restored.step,restored.visited]).toEqual([2,4]);
  expect(restored.value.input.profile).toBe('dual');
  expect(restored.values).toEqual({menuSide:'right',onlineContentEnabled:false,tutorialSheetsAutoUpdate:false,
    'penDefaults.width':2,beginnerMode:true});
  expect(restored.value.smoothZoom).toBe(false);
  expect(restored.commit(false,true).patch).not.toHaveProperty('pressureSource');
  expect(restored.commit(true,true).patch.pressureSource).toBeUndefined();
  expect(base.menuSide).toBe('left');expect(base.penDefaults.width).toBe(4);
  expect(base.onboardingState).toBe('required');
});

test('replay reset leaves unavailable pressure controls and the quick shortcut alone',()=>{
  const base=migrateSettings({pressureSource:'native',quickSetupEnabled:false,menuSide:'left'});
  const draft=new SetupDraft(base,null,true);
  draft.reset(false);
  expect(draft.commit(true,false).patch).toEqual({menuSide:'right'});
  draft.reset(true);
  expect(draft.commit(true,true).patch).toEqual({menuSide:'right',pressureSource:'pointer'});
});
