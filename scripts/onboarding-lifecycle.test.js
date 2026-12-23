const {test,expect}=require('bun:test');
const {OnboardingCoordinator}=require('../src/onboarding/coordinator');
const {mountScreen}=require('../src/onboarding/screen');
const {fixture}=require('./splash-fixture');
const {makeView}=require('./view-fixture');
const {fakeVault}=require('./fixtures/storage/vault');
const {GraphiteEngine}=require('../engine');
const {SettingsStore}=require('../src/settings/store');
const {createSettingFixture}=require('./settings-control-fixture');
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

async function openWelcome(saved=null){
  const {coordinator,plugin}=setup(),{doc,parent,advance}=fixture();
  const target={plugin,leaf:{},contentEl:parent,file:{path:'A.graphite'}};
  plugin.app.workspace={getActiveViewOfType:()=>target};plugin.settings=plugin.settingsStore.confirmed;
  coordinator.ui={screen:mountScreen,setIcon(){},Setting:createSettingFixture(doc)};
  coordinator.storage.read=async()=>saved;
  await coordinator.initialize();coordinator.defer(target,target.file);
  return {coordinator,target,doc,advance};
}

test('first welcome keeps the backdrop mounted for 300 ms and only then takes focus',async()=>{
  const {coordinator,target,doc,advance}=await openWelcome(),screen=target.setupScreen;
  advance(299);
  expect(screen.containerEl.isConnected).toBe(true);expect(screen.contentEl.hidden).toBe(true);
  expect(screen.welcome).toBeFalsy();expect(doc.activeElement).toBeFalsy();
  advance(1);
  expect(screen.contentEl.hidden).toBe(false);expect(screen.welcome.isConnected).toBe(true);
  expect(doc.activeElement).toBe(screen.title);
  coordinator.mount(target);
  expect(target.setupScreen.welcome.isConnected).toBe(true);
  coordinator.destroy();
});

test('closing before the welcome cancels its focus and preserves the delay for the next open',async()=>{
  const {coordinator,target,doc,advance}=await openWelcome();
  advance(60);coordinator.detach(target);advance(300);
  expect(doc.activeElement).toBeFalsy();expect(doc.listenerCount()).toBe(0);
  coordinator.defer(target,target.file);
  expect(target.setupScreen.contentEl.hidden).toBe(true);
  advance(300);expect(doc.activeElement).toBe(target.setupScreen.title);
  coordinator.destroy();
});

test('a saved draft on the welcome page resumes immediately with its existing choices',async()=>{
  const {coordinator,target}=await openWelcome({version:1,step:'welcome',values:{'input.profile':'wacom'}});
  expect(target.setupScreen.welcome.isConnected).toBe(true);
  expect(target.setupScreen.draft.value.input.profile).toBe('wacom');
  coordinator.destroy();
});

test('welcome recommends network access without enabling it',async()=>{
  const {coordinator,target,advance}=await openWelcome();advance(300);
  expect(target.setupScreen.welcome.querySelector('.graphite-welcome-network')).toBeFalsy();
  expect(/(?:сети|network access)/i.test(target.setupScreen.recommendNote.textContent)).toBe(true);
  expect(coordinator.store.confirmed.onlineContentEnabled).toBe(false);
  expect(target.setupScreen.draft.commit(false,true).patch).not.toHaveProperty('onlineContentEnabled');
  target.setupScreen.contentEl.append=(...nodes)=>nodes.forEach(node=>target.setupScreen.contentEl.appendChild(node));
  target.setupScreen.draft.step=4;target.setupScreen.render(false);
  expect(target.setupScreen.page.querySelectorAll('.setting-item-name').map(node=>node.textContent)
    .some(text=>text==='Разрешить доступ к сети'||text==='Allow network access')).toBe(true);
  expect(target.setupScreen.page.querySelectorAll('.checkbox-container')).toHaveLength(2);
  const page=target.setupScreen.page;
  expect(page.querySelector('.graphite-setup-advice').textContent).toMatch(/новости проекта|project news/i);
  expect(page.querySelector('.setting-item-description').textContent).not.toMatch(/сборов|funding/i);
  expect(page.querySelector('.graphite-setting-help').textContent).toContain('funding.json');
  expect(target.setupScreen.page.querySelectorAll('.graphite-development-label')).toHaveLength(1);
  coordinator.destroy();
});

function tutorialHarness(disk={onboardingState:'completed',tutorialOffer:'waiting'}){
  const {plugin}=setup({completed:true}),workspace=plugin.app.workspace={getActiveViewOfType(){return this.activeLeaf.view;}};
  const store=plugin.settingsStore=new SettingsStore({initial:disk,read:async()=>disk,write:async data=>{disk=data;},onChange:value=>{plugin.settings=value;}});
  plugin.updateSettings=(...args)=>store.update(...args);
  plugin.settings=store.confirmed;
  const coordinator=plugin.onboardingCoordinator=new OnboardingCoordinator(plugin,{setIcon(){}},{});
  let opens=0;
  plugin.tutorialFiles={offer:async()=>({path:'Welcome to Graphite!.graphite',existing:false,accept:async()=>{opens++;}})};
  function pane(id,initialized){
    const {doc,parent}=fixture();
    const v=view(id,{path:id+'.graphite'});v.leaf={view:v};workspace.activeLeaf=v.leaf;
    Object.assign(v,{ready:true,plugin,app:plugin.app,documentLoaded:true,loadedFile:v.file,engine:{document:{canvasModeStored:initialized}},
      contentEl:parent,scrollEl:doc.createElement('div'),bottomBar:doc.createElement('div'),syncQuickSetup:()=>coordinator.tutorial.sync(v)});
    v.syncQuickSetup();return v;
  }
  return {plugin,coordinator,store,pane,disk:()=>disk,opens:()=>opens};
}

test('offer waits for paper and splash exit, follows the active drawing, and survives restart until a deliberate second decline',async()=>{
  const h=tutorialHarness(),v=h.pane('blank',false);
  expect(v.tutorialOffer).toBeUndefined();
  v.splashScreen={blocksInput:true};v.engine.document.canvasModeStored=true;v.syncQuickSetup();
  expect(v.tutorialOffer).toBeUndefined();v.splashScreen.blocksInput=false;v.syncQuickSetup();
  const card=v.tutorialOffer;await card.ready;
  expect(h.disk().tutorialOffer).toBe('pending');expect(v.bottomBar.inert).toBe(true);
  expect(require('../src/quick-setup/button').available(v)).toBe(false);
  expect(card.containerEl.emit('keydown',{key:'Escape'}).defaultPrevented).toBe(true);
  card.containerEl.click();card.no.click();expect(card.armed).toBe(true);
  expect(h.disk().tutorialOffer).toBe('pending');expect(h.opens()).toBe(0);
  const other=h.pane('other',false);await other.tutorialOffer.ready;
  expect(card.closed).toBe(true);expect(v.tutorialOffer).toBeNull();expect(other.tutorialOffer.armed).toBeFalsy();
  h.coordinator.destroy();expect(other.tutorialOffer).toBeNull();
  const resumed=tutorialHarness(h.disk()),active=resumed.pane('next',false),screen=active.tutorialOffer;
  await screen.ready;screen.no.click();expect(active.tutorialOffer).toBe(screen);
  screen.no.click();await resumed.coordinator.tutorial.decision;
  expect(active.tutorialOffer).toBeNull();expect(resumed.disk().tutorialOffer).toBe('done');expect(resumed.opens()).toBe(0);
  expect(resumed.pane('later',true).tutorialOffer).toBeUndefined();resumed.coordinator.destroy();
});

test('an older inked page needs no paper prompt; failed promotion and opening never cause a second installation',async()=>{
  const h=tutorialHarness(),vault=h.plugin.app.vault=fakeVault();
  const {NAME}=require('../src/onboarding/tutorial-asset');
  const data=await Bun.file(require('path').resolve(__dirname,'../resources/data',NAME)).bytes();
  const {TutorialFiles}=require('../src/onboarding/tutorial-files');
  h.plugin.tutorialFiles=new TutorialFiles(h.plugin,()=>data);
  const workspace=h.plugin.app.workspace;
  workspace.getLeavesOfType=()=>[];
  workspace.getLeaf=()=>({openFile:async()=>{throw Error('tab closed');}});
  const write=h.store.write;h.store.write=async()=>{throw Error('disk full');};
  const v=h.pane('legacy',false);v.engine.hasContent=()=>true;v.syncQuickSetup();
  const screen=v.tutorialOffer;
  try{
    await screen.ready;
    expect(h.disk().tutorialOffer).toBe('waiting');expect(screen.plan.existing).toBe(false);
    h.store.write=write;screen.yes.click();await h.coordinator.tutorial.decision;await screen.ready;
    expect(screen.plan.existing).toBe(true);expect(h.disk().tutorialOffer).toBe('pending');
    const file=vault.files.get(NAME);expect(file.data).toEqual(data);
    let opened;workspace.getLeaf=()=>({openFile:async next=>{opened=next;}});
    screen.yes.click();await h.coordinator.tutorial.decision;
    expect(opened).toBe(file);expect(vault.files.size).toBe(1);expect(vault.writes).toEqual([]);
    expect(h.disk().tutorialOffer).toBe('done');expect(v.engine.document.canvasModeStored).toBe(false);
  }finally{h.coordinator.destroy();}
});

test('a failed open or settings write leaves the offer recoverable; one action per click sequence',async()=>{
  const h=tutorialHarness(),v=h.pane('existing',true),screen=v.tutorialOffer;
  await screen.ready;let count=0;
  screen.plan.accept=async()=>{count++;throw Error('open failed');};
  screen.yes.click();screen.yes.click();await h.coordinator.tutorial.decision;await screen.ready;
  expect(count).toBe(1);expect(screen.message.textContent).toContain('open failed');expect(h.disk().tutorialOffer).toBe('pending');
  const write=h.store.write;h.store.write=async()=>{throw Error('disk full');};
  screen.no.click();screen.no.click();await h.coordinator.tutorial.decision;await screen.ready;
  expect(screen.closed).toBeFalsy();expect(h.disk().tutorialOffer).toBe('pending');
  h.store.write=write;screen.yes.click();await h.coordinator.tutorial.decision;
  expect(h.opens()).toBe(1);expect(h.disk().tutorialOffer).toBe('done');expect(screen.closed).toBe(true);
  h.coordinator.destroy();
});

test('pending views share one owner, transfer and release only current files',async()=>{
  const {coordinator,events}=setup(),file={path:'A.graphite'},a=view('a',file),b=view('b',file);
  expect(coordinator.defer(a,file)).toBe(true);expect(coordinator.defer(b,file)).toBe(true);
  expect(coordinator.ownerView).toBe(a);expect(coordinator.draft.values).toEqual({});
  coordinator.transfer(b);expect(coordinator.ownerView).toBe(b);expect(events.filter(e=>e[0]==='mount'&&e[2])).toHaveLength(2);
  const stale=view('stale',file);coordinator.defer(stale,file);stale.file={path:'B.graphite'};
  coordinator.draft.edit({beginnerMode:false});
  expect(await coordinator.finish(b,false)).toBe(true);
  expect(coordinator.required).toBe(false);expect(a.documentLoaded).toBe(true);expect(b.documentLoaded).toBe(true);
  expect(coordinator.store.confirmed.tutorialOffer).toBe('waiting');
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
  expect(plugin.settingsStore.confirmed.pressureSource).toBe('pointer');
  expect(plugin.settingsStore.confirmed.onlineContentEnabled).toBe(false);
  expect(coordinator.required).toBe(true);expect(target.resumed).toBeUndefined();expect(flourishing).toBe(false);
  left.resolve();await drawing.promise;
  expect(target.resumed).toBeUndefined();expect(screen.closed).toBeFalsy();
  drawn.resolve();expect(await finished).toBe(true);
  expect(screen.closed).toBe(true);expect(target.resumed.file).toBe(target.file);
  expect(coordinator.quickTip.pending).toBe(true);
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
  expect(plugin.settingsStore.confirmed.tutorialOffer).toBe('done');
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
  v.app={vault,workspace:{getActiveViewOfType:()=>v}};v.plugin.onboardingCoordinator=coordinator;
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
  expect(coordinator.quickTip.eligible(v)).toBe(true);
  expect(v.engine.document.canvas.mode).toBe('free-dots');expect(vault.writes).toEqual([]);
  await v.onUnloadFile(file);
});
