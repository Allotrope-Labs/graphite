const {test,expect}=require('bun:test');
const {OnboardingCoordinator}=require('../src/onboarding/coordinator');
const {makeView}=require('./view-fixture');
const {fakeVault}=require('./fixtures/storage/vault');
const {GraphiteEngine}=require('../engine');
const {SettingsStore}=require('../src/settings/store');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function setup({fail=false,completed=false}={}){
  let disk=completed?{onboardingState:'completed'}:{};const events=[];
  const store=new SettingsStore({initial:disk,read:async()=>disk,write:async value=>{if(fail)throw Error('disk full');disk=JSON.parse(JSON.stringify(value));}});
  const plugin={settingsStore:store,unloading:false,isWindowsNativeAvailable:()=>true,updateSettings:(patch,options)=>store.update(patch,options)};
  const app={loadLocalStorage:async()=>null,saveLocalStorage:async()=>{}};plugin.app=app;
  const ui={screen:(view,owner,isOwner)=>{
    events.push(['mount',view.id,isOwner]);
    return {ownerDoc:view.contentEl.ownerDocument,busy:v=>events.push(['busy',view.id,v]),
      destroy(){this.closed=true;},leave:()=>events.push(['leave',view.id]),flourish:()=>events.push(['flourish',view.id]),
      failure:e=>events.push(['failure',e.message]),warnLocal(){}};
  }};
  const coordinator=new OnboardingCoordinator(plugin,ui,{read:async()=>null,write:async()=>{}});
  return {coordinator,plugin,events,setDisk:value=>{disk=value;}};
}
function view(id,file){return {id,file,contentEl:{ownerDocument:{}},closing:false,settingsContactBusy:()=>false,
  onWindowBlur(){},syncQuickSetup(){},restoreSetupFocus(){this.focused=true;},
  async resumeSetupOpen(intent){this.resumed=intent;this.documentLoaded=true;}};}

test('pending views share one owner, transfer and release only current files',async()=>{
  const {coordinator,events}=setup(),file={path:'A.graphite'},a=view('a',file),b=view('b',file);
  expect(coordinator.defer(a,file)).toBe(true);expect(coordinator.defer(b,file)).toBe(true);
  expect(coordinator.ownerView).toBe(a);expect(coordinator.draft.values).toEqual({});
  coordinator.transfer(b);expect(coordinator.ownerView).toBe(b);expect(events.filter(e=>e[0]==='mount'&&e[2])).toHaveLength(2);
  const stale=view('stale',file);coordinator.defer(stale,file);stale.file={path:'B.graphite'};
  coordinator.draft.edit({beginnerMode:false});
  expect(await coordinator.finish(b,false)).toBe(true);
  expect(coordinator.required).toBe(false);expect(a.documentLoaded).toBe(true);expect(b.documentLoaded).toBe(true);
  expect(stale.resumed).toBeUndefined();
});

test('a failed final write keeps the wizard and explicit draft retryable',async()=>{
  const {coordinator,events}=setup({fail:true}),target=view('target',{path:'A.graphite'});
  coordinator.defer(target,target.file);coordinator.draft.edit({menuSide:'left'});
  expect(await coordinator.finish(target,false)).toBe(false);
  expect(coordinator.required).toBe(true);expect(coordinator.ownerView).toBe(target);
  expect(coordinator.draft.values.menuSide).toBe('left');expect(events.some(e=>e[0]==='failure'&&e[1]==='disk full')).toBe(true);
  expect(events.some(([name])=>name==='leave'||name==='flourish')).toBe(false);
  expect(coordinator.quickTip.pending).toBe(false);expect(target.resumed).toBeUndefined();
});

for(const recommended of [false,true])test(`completion waits for card exit and flourish before opening (recommendations: ${recommended})`,async()=>{
  const {coordinator,plugin}=setup(),target=view('a',{});
  const leaving=deferred(),left=deferred(),drawing=deferred(),drawn=deferred();
  coordinator.defer(target,target.file);
  const screen=target.setupScreen;
  screen.leave=()=>{leaving.resolve();return left.promise;};
  let flourishing=false;
  screen.flourish=()=>{flourishing=true;drawing.resolve();return drawn.promise;};
  const finished=coordinator.finish(target,recommended);
  await leaving.promise;
  expect(plugin.settingsStore.confirmed.onboardingState).toBe('completed');
  expect(plugin.settingsStore.confirmed.pressureSource).toBe(recommended?'native':'pointer');
  expect(coordinator.required).toBe(true);expect(target.resumed).toBeUndefined();expect(flourishing).toBe(false);
  left.resolve();await drawing.promise;
  expect(target.resumed).toBeUndefined();expect(screen.closed).toBeFalsy();
  drawn.resolve();expect(await finished).toBe(true);
  expect(screen.closed).toBe(true);expect(target.resumed.file).toBe(target.file);
  expect(coordinator.quickTip.pending).toBe(true);
  expect(coordinator.quickTip.resumed.get(target)).toBe(target.file);
});

test('closing the owner during card exit skips its flourish and releases the remaining view',async()=>{
  const {coordinator,events}=setup(),a=view('a',{}),b=view('b',{}),leaving=deferred(),left=deferred();
  coordinator.defer(a,a.file);coordinator.defer(b,b.file);
  a.setupScreen.leave=()=>{leaving.resolve();return left.promise;};
  const finished=coordinator.finish(a,true);await leaving.promise;
  coordinator.detach(a);left.resolve();await finished;
  expect(events.some(([name])=>name==='flourish')).toBe(false);
  expect(a.resumed).toBeUndefined();expect(b.resumed.file).toBe(b.file);
  expect(coordinator.pendingViews.size).toBe(0);
});

test('finishing a replay keeps the loaded document and does not queue another tip',async()=>{
  const {coordinator,plugin,events}=setup({completed:true}),target=view('a',{}),document={};
  target.documentLoaded=true;target.loadedFile=target.file;target.engine={document};
  coordinator.replay(target,document);coordinator.draft.edit({menuSide:'left'});
  await coordinator.finish(target,true);
  expect(events.filter(([event])=>['leave','flourish'].includes(event))).toEqual([['leave','a'],['flourish','a']]);
  expect(target.engine.document).toBe(document);expect(target.resumed).toBeUndefined();expect(target.focused).toBe(true);
  expect(plugin.settingsStore.confirmed.menuSide).toBe('left');expect(plugin.settingsStore.confirmed.quickSetupEnabled).toBe(false);
  expect(coordinator.quickTip.pending).toBe(false);
});

test('replay dismissal restores focus without changing confirmed settings',async()=>{
  const {coordinator,plugin}=setup({completed:true});const target=view('target',{path:'A.graphite'});
  target.documentLoaded=true;target.loadedFile=target.file;target.engine={document:{}};
  const before=plugin.settingsStore.confirmed;
  coordinator.replay(target,target.engine.document);
  expect(coordinator.draft.replay).toBe(true);coordinator.cancel(target);
  expect(target.focused).toBe(true);expect(coordinator.ownerView).toBeFalsy();expect(plugin.settingsStore.confirmed).toBe(before);
});

test('double submission waits for one write; closing the owner never reopens it',async()=>{
  const {coordinator,plugin}=setup(),gate=deferred(),a=view('a',{}),b=view('b',{});
  let writes=0;plugin.settingsStore.write=async()=>{writes++;await gate.promise;};
  coordinator.defer(a,a.file);coordinator.defer(b,b.file);
  const saving=coordinator.finish(a,true);
  expect(coordinator.finish(a,false)).toBe(saving);
  coordinator.detach(a);expect(coordinator.ownerView).toBe(b);
  expect(b.resumed).toBeUndefined();expect(plugin.settingsStore.confirmed.onboardingState).toBe('required');
  gate.resolve();await saving;
  expect(writes).toBe(1);expect(a.resumed).toBeUndefined();expect(b.resumed.file).toBe(b.file);
});

test('external conflict rebases untouched settings and asks before overwriting an explicit choice',async()=>{
  const {coordinator,plugin,setDisk}=setup(),a=view('a',{});
  coordinator.defer(a,a.file);coordinator.draft.edit({menuSide:'right'});
  setDisk({onboardingState:'required',menuSide:'left',beginnerMode:false});
  expect(await coordinator.finish(a,false)).toBe(false);
  expect(coordinator.draft.value.menuSide).toBe('right');expect(coordinator.draft.value.beginnerMode).toBe(false);
  expect(await coordinator.finish(a,false)).toBe(true);
  expect(plugin.settingsStore.confirmed.menuSide).toBe('right');expect(plugin.settingsStore.confirmed.beginnerMode).toBe(false);
});

for(const fileView of [true,false])test(`${fileView?'FileView':'TextFileView'} defers opening until settings commit`,async()=>{
  const {coordinator}=setup(),v=makeView({fileView}),vault=fakeVault();
  const engine=new GraphiteEngine();engine.setCanvas({mode:'free-dots'});
  const raw=engine.serialize(),file=v.file=await vault.create('setup.graphite',raw);
  v.app={vault,workspace:{activeLeaf:v.leaf}};v.plugin.onboardingCoordinator=coordinator;
  v.documentLoaded=false;v.contentEl.empty=()=>{};
  let mounts=0,opening;v.mountEditor=()=>{mounts++;v.deferredEditor=false;};
  const resume=v.resumeSetupOpen.bind(v);v.resumeSetupOpen=intent=>opening=resume(intent);
  const before=v.engine.document;
  await v.onOpen();await v.onLoadFile(file);
  if(!fileView)v.setViewData(raw,true);
  expect(v.session).toBeFalsy();expect(mounts).toBe(0);expect(v.documentLoaded).toBe(false);
  expect(v.engine.document).toBe(before);expect(v.inputBlocked()).toBe(true);
  await coordinator.finish(v,false);await opening;
  expect(mounts).toBe(1);expect(v.loadedFile).toBe(file);expect(v.documentLoaded).toBe(true);
  expect(v.engine.document.canvas.mode).toBe('free-dots');expect(vault.writes).toEqual([]);
  await v.onUnloadFile(file);
});
