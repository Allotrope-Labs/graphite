const { test, expect } = require("bun:test");
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const { createRequire } = require("module");

function harness(saved = {}, options = {}) {
  const filename=options.filename || path.resolve(__dirname,"../src/main.js"),nativeRequire=createRequire(filename);
  const files=new Map(),events=new Map(),opened=[],settings=[];
  class TFolder { constructor(path) {this.path=path;} }
  const layoutReady=[],notices=[];
  let modalOpens=0;
  class Plugin {
    constructor() {this.commands=[];this.cleanups=[];}
    async loadData() {return this.saved || saved;}
    saveData(data) {this.saved=data;}
    registerView(type,create) {this.createView=create;}
    registerExtensions() {}
    addSettingTab(tab) {this.tab=tab;}
    addCommand(command) {this.commands.push(command);}
    registerEvent() {}
    register(callback) {this.cleanups.push(callback);}
  }
  class Setting {
    constructor() {settings.push(this);}
    setName(name) {this.name=name;return this;}
    setDesc() {return this;}
    addSlider(callback) {
      const slider={setLimits:(...limits)=>{this.limits=limits;return slider;},setValue:(value)=>{this.value=value;return slider;},
        setDynamicTooltip:()=>slider,onChange:(fn)=>{this.change=fn;return slider;}};
      callback(slider);return this;
    }
    addToggle(callback) {
      const toggle={setValue:value=>{this.value=value;return toggle;},onChange:fn=>{this.change=fn;return toggle;}};callback(toggle);return this;
    }
    addButton(callback) {
      const button={setButtonText:text=>{this.buttonText=text;return button;},onClick:fn=>{this.click=fn;return button;}};
      callback?.(button);return this;
    }
    addDropdown(callback) {
      const dropdown={addOption:()=>dropdown,setValue:value=>{this.value=value;return dropdown;},
        onChange:fn=>{this.change=fn;return dropdown;}};callback(dropdown);return this;
    }
  }
  const obsidian={Plugin,TFolder,Setting,PluginSettingTab:class {},Modal:class {},TextFileView:class {},Notice:class {constructor(message){notices.push(message);}},Platform:options.platform,
    getLanguage:Object.hasOwn(options,'getLanguage')?options.getLanguage:()=>'ru',
    normalizePath:(value)=>value.replace(/\\/g,"/").replace(/\/+/g,"/")};
  const context={module:{exports:{}},console:options.console || console,performance,setTimeout,clearTimeout,Buffer:options.denyNode?undefined:Buffer,process:options.denyNode?undefined:process,
    crypto,TextEncoder,TextDecoder,Blob,CompressionStream,DecompressionStream,...options.globals,
    require:(name)=>{
      if(name==="obsidian")return obsidian;
      if(name==="./settings/modal"&&options.settingsModal)return {createSettingsModal:()=>options.settingsModal};
      if(options.denyNode)throw new Error(`Node API loaded on mobile: ${name}`);
      return name==="./symbol-recorder"?{SymbolRecorderModal:class {open(){modalOpens+=1;} close(){}}}:nativeRequire(name);
    }};
  vm.runInNewContext(fs.readFileSync(filename,"utf8"),context);
  const plugin=new context.module.exports();
  const root=new TFolder("/");
  plugin.app={vault:{getRoot:()=>root,getAbstractFileByPath:(path)=>files.get(path),create:async(path,data)=>{
    if(files.has(path)) throw new Error("File exists");
    const file={path,data};files.set(path,file);return file;
  },getFiles:()=>[...files.values()].filter(file=>file.path),createFolder:async path=>files.set(path,new TFolder(path)),
    createBinary:(path,data)=>plugin.app.vault.create(path,data.slice(0)),
    readBinary:async file=>typeof file.data==='string'?new TextEncoder().encode(file.data).buffer:file.data.slice(0)
  },workspace:{getMostRecentLeaf(){return this.activeLeaf;},on:(name,callback)=>{events.set(name,callback);return {};},
    getLeaf:()=>({openFile:async(file)=>opened.push(file)}),getLeavesOfType:()=>[],getActiveViewOfType:()=>null,onLayoutReady:fn=>layoutReady.push(fn)}};
  return {plugin,files,events,opened,TFolder,settings,context,notices,ready:()=>layoutReady.forEach(fn=>fn()),modalOpens:()=>modalOpens};
}

test('three-file install: offline setup, installation and Continue use only the bundled asset; opt-in requests just the three JSON feeds',async()=>{
  const {NAME}=require('../src/onboarding/tutorial-asset');
  const {origin,fallback}=require('../resources/cdn.json');
  const calls=[];
  const globals={URL,AbortController,atob,structuredClone,fetch:async url=>{
    calls.push(url);
    if(url.startsWith(origin))throw Error('Simulated outage');
    return Response.json(url.endsWith('/founders.json')?require('../resources/data/founders.json'):url.endsWith('/news.json')?require('../resources/data/news.json'):require('../resources/data/funding.json'));
  }};
  const {plugin,files,opened}=harness({},{filename:path.resolve(__dirname,'../main.js'),denyNode:true,globals});
  await plugin.onload();
  try{
    const {SetupDraft}=require('../src/onboarding/draft'),draft=new SetupDraft(plugin.settingsStore.confirmed);
    draft.edit({onlineContentEnabled:false});
    const {patch,expected}=draft.commit(false,false);
    await plugin.updateSettings(patch,{expected});
    expect(plugin.saved.tutorialOffer).toBe('waiting');
    expect(plugin.funding.value.revision).toBe(3);
    expect(plugin.funding.value.tracks.map(t=>[t.tag,t.raised,t.goal])).toEqual([['#Core',0,350],['#Android',0,1000],['#iPad',0,1500]]);
    expect(plugin.news.value.revision).toBe(require('../resources/data/news.json').revision);
    expect(plugin.news.value.news.map(n=>n.id)).toEqual(['graphite-launch','allotrope-community','wizard-cat']);
    await plugin.updateSettings({tutorialSheetsAutoUpdate:true});
    await plugin.funding.refresh();await plugin.news.refresh();
    const offer=await plugin.tutorialFiles.offer();expect(files.size).toBe(0);
    await offer.accept();expect(opened).toHaveLength(1);
    const installed=files.get(NAME);
    expect(Buffer.compare(Buffer.from(installed.data),fs.readFileSync(path.resolve(__dirname,'../resources/data',NAME)))).toBe(0);
    const view=plugin.createView({});
    const tree=await require('../engine/storage/reader').readDocument(new Uint8Array(installed.data));
    view.engine.load({verifiedGraphiteTree:tree});
    view.bindFoundersLayer();
    expect(plugin.founders.listeners.size).toBe(1);
    expect(plugin.funding.listeners.size).toBe(0);
    view.foundersLayer.clear();
    const resume=await plugin.tutorialFiles.offer();expect(resume.existing).toBe(true);await resume.accept();
    expect(opened[1]).toBe(installed);expect(files.size).toBe(1);expect(calls).toEqual([]);
    expect(plugin.funding.timer).toBeUndefined();expect(plugin.news.timer).toBeUndefined();
    expect(plugin.founders.enabled).toBe(false);expect(calls).toEqual([]);
    const recommendation=new SetupDraft(plugin.settingsStore.confirmed);
    const recommendedCommit=recommendation.commit(true,false);
    expect(calls).toHaveLength(0);
    await plugin.updateSettings(recommendedCommit.patch,{expected:recommendedCommit.expected});
    expect(plugin.settingsStore.confirmed.onlineContentEnabled).toBe(false);
    expect(calls).toEqual([]);
    await plugin.updateSettings({onlineContentEnabled:true});
    expect(plugin.settingsStore.confirmed.onlineContentEnabled).toBe(true);
    for(let i=0;i<50&&(plugin.news.controller||plugin.funding.controller||plugin.founders.controller);i++)await Bun.sleep(1);
    expect(plugin.founders.failed).toBe(false);
    expect(calls.sort()).toEqual([origin,fallback].flatMap(host=>['news','funding','founders'].map(feed=>`${host}/data/${feed}.json`)).sort());
    await plugin.updateSettings({onlineContentEnabled:false});
    await plugin.funding.refresh();await plugin.news.refresh();await plugin.founders.refresh();expect(calls).toHaveLength(6);
  }finally{plugin.onunload();}
});

test('first launch uses the Obsidian interface locale, including legacy hosts, without skipping setup',async()=>{
  const {setLanguage}=require('../engine/i18n');
  const legacy={localStorage:{getItem:key=>key==='language'?'ru':null}};
  try {
    for(const [getLanguage,globals,expected] of [
      [()=>'ru',{},'ru'],[()=>'RU-ru',{},'ru'],[()=>'ru_KZ',{},'ru'],[()=>'en',legacy,'en'],[()=>'fr',legacy,'en'],
      [()=>'russian',{},'en'],[undefined,legacy,'ru'],[undefined,{document:{documentElement:{lang:'ru'}}},'ru'],
      [undefined,{navigator:{language:'ru-RU'}},'en'],[()=>{throw Error('host unavailable');},{},'en']
    ]){
      const {plugin}=harness({},{getLanguage,globals});await plugin.onload();
      expect(plugin.settings.language).toBe(expected);
      expect(plugin.commands.find(command=>command.id==='tool-spacing').name).toBe(expected==='ru'?'Раздвинуть':'Split Tool');
      expect(plugin.onboardingCoordinator.required).toBe(true);
      expect(plugin.saved.onboardingState).toBe('required');expect(plugin.saved).not.toHaveProperty('language');
      plugin.onunload();
    }
  } finally {setLanguage('ru');}
});

test('automatic language follows Obsidian after restart until explicitly selected, even for the same language',async()=>{
  const {setLanguage}=require('../engine/i18n');
  const start=async(saved,code)=>{const {plugin}=harness(saved,{getLanguage:()=>code});await plugin.onload();return plugin;};
  try {
    const first=await start({language:'bad',recognitionLanguage:'auto'},'ru');
    expect(first.settings.language).toBe('ru');expect(first.onboardingCoordinator.required).toBe(false);
    await first.updateSettings({beginnerMode:false});expect(first.saved).not.toHaveProperty('language');
    const second=await start(first.saved,'ja');expect(second.settings.language).toBe('en');
    await second.updateSettings({language:'en'});expect(second.saved.language).toBe('en');
    const manual=await start(second.saved,'ru');expect(manual.settings.language).toBe('en');
    await manual.updateSettings({language:'ru'});expect(manual.saved.recognitionLanguage).toBe('auto');
    const russian=await start(manual.saved,'en');expect(russian.settings.language).toBe('ru');
    await russian.updateSettings({language:null});expect(russian.settings.language).toBe('en');
    expect(russian.saved).not.toHaveProperty('language');
    expect((await start(russian.saved,'ru')).settings.language).toBe('ru');
  } finally {setLanguage('ru');}
});

test('vault language survives reload and relabels registered commands and the settings tab in place',async()=>{
  const {setLanguage}=require('../engine/i18n');
  const {plugin,settings}=harness({recognitionLanguage:'auto',commentVisibility:{'Заметки/Рисунок.gph':true}});
  // Obsidian may namespace and return the very object it receives.
  plugin.addCommand=command=>{
    command.id=`graphite:${command.id}`;command.name=`Graphite: ${command.name}`;
    plugin.commands.push(command);return command;
  };
  try {
    await plugin.onload();
    const original=plugin.commands.map(({id,name})=>[id,name]);
    const scissors=plugin.commands.find(command=>command.id==='graphite:tool-scissors');
    const split=plugin.commands.find(command=>command.id==='graphite:tool-spacing'),callback=split.checkCallback;
    plugin.tab.containerEl={empty(){},isConnected:true};plugin.tab.display();
    expect(scissors.name).toBe('Graphite: Ножницы');expect(split.name).toBe('Graphite: Раздвинуть');
    await plugin.updateSettings({language:'en'});
    expect(split.name).toBe('Graphite: Split Tool');expect(split.checkCallback).toBe(callback);
    expect(scissors.name).toBe('Graphite: Scissors');
    expect(plugin.tab.containerEl.lang).toBe('en');expect(settings.at(-1).buttonText).toBe('Open');
    expect(plugin.saved).toMatchObject({language:'en',recognitionLanguage:'auto',commentVisibility:{'Заметки/Рисунок.gph':true}});
    const saved=plugin.saved;
    await plugin.updateSettings({language:'ru'});
    expect(plugin.commands.map(({id,name})=>[id,name])).toEqual(original);
    expect(settings.at(-1).buttonText).toBe('Открыть');
    const restarted=harness(saved).plugin;await restarted.onload();
    expect(restarted.commands.find(command=>command.id==='tool-scissors').name).toBe('Scissors');
    expect(restarted.commands.find(command=>command.id==='tool-spacing').name).toBe('Split Tool');
    expect(restarted.settings.language).toBe('en');
  } finally {setLanguage('ru');}
});

test('startup checks recovery copies silently unless reminders are enabled and copies need review',async()=>{
  async function start(saved,count){
    const h=harness(saved),{plugin}=h;
    plugin.app.vault.adapter={list:async()=>({files:[]})};
    await plugin.onload();
    let checks=0;
    plugin.migration.history.reconcile=async()=>{checks++;return Array(count);};
    h.ready();await Bun.sleep(0);
    expect(checks).toBe(1);
    return h;
  }
  const initial=await start({},2);
  expect(initial.notices).toEqual([]);
  await initial.plugin.updateSettings({showRecoveryNotice:true});
  const enabled=await start(initial.plugin.saved,2);
  expect(enabled.notices).toHaveLength(1);
  expect(enabled.notices[0]).toContain('Копий для проверки — 2');
  expect((await start(initial.plugin.saved,0)).notices).toEqual([]);
  await enabled.plugin.updateSettings({showRecoveryNotice:false});
  expect((await start(enabled.plugin.saved,2)).notices).toEqual([]);
});

test("file explorer menu creates and opens a Graphite document in the selected folder without overwriting names", async () => {
  const {plugin,files,events,opened,TFolder}=harness();await plugin.onload();
  const folder=new TFolder("Notes");files.set("Notes/Без названия.graphite",{existing:true});
  let title,icon,click;
  const item={setTitle:(value)=>{title=value;return item;},setIcon:(value)=>{icon=value;return item;},onClick:(callback)=>{click=callback;return item;}};
  events.get("file-menu")({addItem:(callback)=>callback(item)},folder);
  expect(title).toBe("Создать файл Graphite");expect(icon).toBe("pencil");
  const file=await click();
  expect(file.path).toBe("Notes/Без названия 1.graphite");
  expect(files.get("Notes/Без названия.graphite")).toEqual({existing:true});
  expect(opened).toEqual([file]);
  const document=await require('../engine/storage/reader').openDocument(file.data);
  expect(document.format).toBe('grph');
  expect(document.profile).toBe('exact');
  expect(document.tree.canvas).toMatchObject({mode:"a4-grid",widthPx:640,marginPx:64});
  expect(document.tree.fieldProfile).toMatchObject({paddingCells:0,clusterYRadius:28});
  expect(document.tree.canvasModeStored).toBe(false);
  await plugin.updateSettings({newDocumentFormat:'json'});
  const sibling=await plugin.createGraphiteFile({parent:folder});
  expect(sibling.path).toBe("Notes/Без названия 2.graphite");
  expect(JSON.parse(sibling.data)).toMatchObject({canvasModeStored:false,fieldProfile:{paddingCells:0,clusterYRadius:28}});
  expect((await plugin.createGraphiteFile()).path).toBe("Без названия.graphite");
  await plugin.updateSettings({newDocumentFormat:'compact'});
  const compact=await plugin.createGraphiteFile();
  expect((await require('../engine/storage/reader').openDocument(compact.data)).profile).toBe('compact');
});

test("the full plugin lifecycle, indexing and file commands work without any community plugins", async () => {
  for (const bundled of [false, true]) {
    const { plugin, files, ready } = harness({}, bundled ? { filename:path.resolve(__dirname,"../main.js") } : {});
    const file = { path:"Drawing.graphite", extension:"graphite", data:JSON.stringify({...new (require('../engine/document').GraphiteDocument)().serializationData(),
      wetStrokes:[{id:"source",points:[{x:0,y:0},{x:12,y:12}]}],nodes:[],
      fileLinks:[{id:"link",sourceStrokeIds:["source"],targets:[{id:"target",linkText:"Target"}]}]}) };
    files.set(file.path,file);
    Object.assign(plugin.app.vault,{getFiles:()=>[file],cachedRead:async file=>file.data,on:()=>({}),offref(){}});
    plugin.app.workspace.offref = () => {};
    const cache = plugin.app.metadataCache = {resolvedLinks:{},unresolvedLinks:{},linkUpdaters:{},
      getCache:()=>null,getFileCache:()=>null,isUserIgnored:()=>false,trigger(){},on:()=>({}),offref(){}};
    // No app.plugins, no view factories and no core graph/search/backlink leaves.
    await plugin.onload();
    expect(plugin.tagIndex.get(file.path)).toBeUndefined();ready();await plugin.tagIndex.ready;
    expect(plugin.tagIndex.get(file.path).valid).toBe(true);
    expect(cache.getFileCache(file).links[0].link).toBe("Target");
    const references = [];
    cache.linkUpdaters.graphite.iterateReferences((path,reference)=>references.push([path,reference.link]));
    expect(references).toEqual([[file.path,"Target"]]);
    expect((await plugin.createGraphiteFile()).path).toBe("Без названия.graphite");
    expect(plugin.commands.some(command=>command.id==="tool-ink")).toBe(true);
    const index = plugin.tagIndex;
    plugin.onunload();
    expect(index.closed).toBe(true);
    expect(cache.getFileCache(file)).toBeNull();
    expect(cache.linkUpdaters.graphite).toBeUndefined();
  }
});

test('diagnostic and editing commands only run in a ready writable drawing',async()=>{
  const {plugin}=harness();await plugin.onload();let calls=0;
  const view={ready:true,engine:{document:{}},reprocessArrows:()=>calls++};
  for(const id of ['diagnose-pen-input','trace-input','restore-symbol-ink','recognize-arrows']){
    const command=plugin.commands.find(c=>c.id===id);
    plugin.app.workspace.getActiveViewOfType=()=>null;expect(command.checkCallback(false)).toBe(false);
    plugin.app.workspace.getActiveViewOfType=()=>view;
    view.storageBusy=true;expect(command.checkCallback(true)).toBe(false);
    view.storageBusy=false;expect(command.checkCallback(true)).toBe(true);expect(calls).toBe(0);
    if(id==='recognize-arrows')expect(command.checkCallback(false)).toBe(true);
  }
  expect(calls).toBe(1);plugin.onunload();
});

test("field tools register independent commands with active-view availability and no unlock command", async () => {
  const {plugin}=harness(); await plugin.onload();
  let active=null,activated=[],exits=0;
  plugin.app.workspace.getActiveViewOfType=()=>active;
  for(const id of ["transform","scissors","paperclip","spacing"]){
    const command=plugin.commands.find(command=>command.id===`tool-${id}`);
    expect(command.checkCallback(true)).toBe(false);
    active={ready:true,engine:{document:{}},activateTool:id=>activated.push(id),toolHost:{mode:id,deactivate:()=>{exits++;}}};
    expect(command.checkCallback(true)).toBe(true);expect(activated).toHaveLength(0);
    expect(command.checkCallback(false)).toBe(true);expect(activated).toEqual([id]);activated=[];
    active.engine.document.captureInk=true;expect(command.checkCallback(true)).toBe(false);active=null;
  }
  active={toolHost:{mode:"transform",deactivate:()=>{exits++;}}};
  plugin.commands.find(command=>command.id==="tool-ink").checkCallback(false);expect(exits).toBe(1);
  expect(plugin.commands.some(command=>command.id==="tool-accent-pen")).toBe(false);
  expect(plugin.commands.some(command=>command.id.includes("unlock"))).toBe(false);
});

test("the native settings tab contains exactly one launcher and preferences persist through the coordinator", async () => {
  const {plugin,settings}=harness({lineSensitivity:1.6});await plugin.onload();
  expect(plugin.debugSettings.lineSensitivity).toBe(1.6);
  plugin.tab.containerEl={empty(){},createEl(){}};plugin.tab.display();
  expect(settings).toHaveLength(1);expect(settings[0].name).toBe("Открыть настройки плагина");
  expect(settings[0].buttonText).toBe("Открыть");const opened=[];plugin.openSettings=(...args)=>opened.push(args);settings[0].click();expect(opened).toEqual([["controls",{mainWindow:true}]]);
  await plugin.updateSettings({lineSensitivity:0.8});plugin.onunload();
  expect(plugin.saved.lineSensitivity).toBe(0.8);
  const defaults=harness();await defaults.plugin.onload();
  expect(defaults.plugin.debugSettings.lineSensitivity).toBe(1);
});

test("settings opening waits for contact, rereads after a new contact and follows the active window",async()=>{
  const waits=[],opened=[],secondWaits=[];let busy=true,reloads=0;
  const first={defaultView:{setTimeout:fn=>waits.push(fn)}},second={defaultView:{setTimeout:fn=>secondWaits.push(fn)}};
  class SettingsModal{constructor(app,plugin,category){this.category=category;this.doc=app.workspace.activeLeaf.view.containerEl.ownerDocument;}open(){opened.push(this);}selectCategory(value){this.category=value;}}
  const {plugin}=harness({}, {settingsModal:SettingsModal});await plugin.onload();
  const view={svg:{ownerDocument:first},settingsContactBusy:()=>busy};plugin.app.workspace.getLeavesOfType=()=>[{view}];
  plugin.app.workspace.activeLeaf={view:{containerEl:{ownerDocument:first}}};
  plugin.settingsStore.reload=async()=>{reloads++;if(reloads===1)busy=true;};
  const opening=plugin.openSettings("pie");expect(waits).toHaveLength(1);expect(reloads).toBe(0);
  busy=false;waits.shift()();for(let i=0;i<8;i++)await Promise.resolve();expect(waits).toHaveLength(1);expect(opened).toHaveLength(0);
  const coalesced=plugin.openSettings("alternative");await coalesced;
  plugin.app.workspace.activeLeaf={view:{containerEl:{ownerDocument:second}}};waits.shift()();await opening;
  expect(opened).toHaveLength(1);expect(opened[0].category).toBe("alternative");expect(opened[0].doc).toBe(second);expect(reloads).toBe(2);expect(plugin.settingsOpening).toBeNull();
  plugin.settingsModal=null;plugin.onunload();
});

test("unloading while settings wait for contact prevents a late modal from opening",async()=>{
  const waits=[];let opened=0;class SettingsModal{open(){opened++;}}
  const {plugin}=harness({}, {settingsModal:SettingsModal});await plugin.onload();
  const doc={defaultView:{setTimeout:fn=>waits.push(fn)}},view={svg:{ownerDocument:doc},settingsContactBusy:()=>true};
  plugin.app.workspace.getLeavesOfType=()=>[{view}];plugin.app.workspace.activeLeaf={view:{containerEl:{ownerDocument:doc}}};
  const opening=plugin.openSettings();plugin.onunload();waits.shift()();await opening;expect(opened).toBe(0);expect(plugin.settingsOpening).toBeNull();
});

test("a separate Settings launcher focuses the main window, waits for its contacts and captures its drawing instead of the active popout",async()=>{
  const opened=[],focuses=[],listeners=new Map(),timers=new Map();let id=0,busy=true,context;
  const main={defaultView:{setTimeout:fn=>{timers.set(++id,fn);return id;},clearTimeout:id=>timers.delete(id),closed:false,
    addEventListener:(key,fn)=>listeners.set(key,fn),removeEventListener:(key,fn)=>{if(listeners.get(key)===fn)listeners.delete(key);},
    focus:()=>focuses.push("dom"),require:name=>{expect(name).toBe("@electron/remote");return {getCurrentWindow:()=>({isMinimized:()=>true,isFocused:()=>false,restore:()=>focuses.push("restore"),focus:()=>focuses.push("native"),webContents:{focus(){focuses.push("contents");context.activeWindow={document:main};listeners.get("focus")();}}})};}}};
  const popout={defaultView:{}},settings={defaultView:{}};
  class SettingsModal{constructor(app,plugin,category,options){Object.assign(this,{category,options});}open(){opened.push({modal:this,doc:context.activeWindow.document});}forceClose(){}}
  const h=harness({}, {settingsModal:SettingsModal,globals:{activeWindow:{document:settings}}});({context}=h);const {plugin}=h;await plugin.onload();
  const mainView={svg:{ownerDocument:main},containerEl:{ownerDocument:main},settingsContactBusy:()=>busy},mainLeaf={view:mainView};
  const popoutView={svg:{ownerDocument:popout},containerEl:{ownerDocument:popout}};
  const workspace=plugin.app.workspace;workspace.activeLeaf={view:popoutView};workspace.rootSplit={doc:main};
  workspace.getMostRecentLeaf=root=>{expect(root).toBe(workspace.rootSplit);return mainLeaf;};
  workspace.getActiveViewOfType=()=>popoutView;workspace.getLeavesOfType=()=>[{view:mainView},{view:popoutView}];
  let reloads=0;plugin.settingsStore.reload=async()=>{reloads++;};
  const opening=plugin.openSettings("controls",{mainWindow:true});expect(opened).toHaveLength(0);expect(focuses).toEqual([]);expect(reloads).toBe(0);
  busy=false;const [timer,callback]=[...timers][0];timers.delete(timer);callback();await opening;
  expect(opened).toHaveLength(1);expect(opened[0].doc).toBe(main);expect(opened[0].modal.options.targetView).toBe(mainView);
  expect(workspace.activeLeaf.view).toBe(popoutView);expect(focuses).toEqual(["dom","restore","native","contents"]);expect(reloads).toBe(1);
  expect(listeners.size).toBe(0);expect(timers.size).toBe(0);plugin.onunload();
});

test("a header request keeps its explicit popout owner and rechecks contact after focus",async()=>{
  const opened=[],timers=new Map(),listeners=new Map();let id=0,busy=false,context,focusCalls=0;
  const main={defaultView:{}},popout={defaultView:{setTimeout:fn=>{timers.set(++id,fn);return id;},clearTimeout:id=>timers.delete(id),
    addEventListener:(key,fn)=>listeners.set(key,fn),removeEventListener:key=>listeners.delete(key),focus(){focusCalls++;busy=true;context.activeWindow={document:popout};listeners.get("focus")();}}};
  class SettingsModal{constructor(app,plugin,category,options){Object.assign(this,{category,options});}open(){opened.push(this);}forceClose(){}}
  const h=harness({}, {settingsModal:SettingsModal,globals:{activeWindow:{document:main}}});({context}=h);const {plugin}=h;await plugin.onload();
  const view={svg:{ownerDocument:popout},containerEl:{ownerDocument:popout},settingsContactBusy:()=>busy};view.leaf={view};
  plugin.app.workspace.activeLeaf={view:{containerEl:{ownerDocument:main}}};plugin.app.workspace.getLeavesOfType=()=>[{view}];
  let reloads=0;plugin.settingsStore.reload=async()=>{reloads++;};
  const opening=plugin.openSettings("controls",{targetView:view});for(let i=0;i<8;i++)await Promise.resolve();
  expect(opened).toHaveLength(0);expect(timers.size).toBe(1);busy=false;
  const [timer,callback]=[...timers][0];timers.delete(timer);callback();await opening;
  expect(opened).toHaveLength(1);expect(opened[0].options.targetView).toBe(view);expect(context.activeWindow.document).toBe(popout);
  expect(reloads).toBe(2);expect(focusCalls).toBe(1);expect(timers.size).toBe(0);expect(listeners.size).toBe(0);plugin.onunload();
});

test("failed focus and unload during focus cannot open settings in the wrong or closed window",async()=>{
  for(const unload of [false,true]){
    const timers=new Map(),listeners=new Map();let id=0,opens=0;
    const main={defaultView:{setTimeout:fn=>{timers.set(++id,fn);return id;},clearTimeout:id=>timers.delete(id),focus(){},
      addEventListener:(key,fn)=>listeners.set(key,fn),removeEventListener:key=>listeners.delete(key)}};
    class SettingsModal{open(){opens++;}}
    const {plugin}=harness({}, {settingsModal:SettingsModal,globals:{activeWindow:{document:{}}}});await plugin.onload();
    plugin.app.workspace.rootSplit={doc:main};const opening=plugin.openSettings("controls",{mainWindow:true});
    for(let i=0;i<32;i++)await Promise.resolve();expect(listeners.size).toBe(1);
    if(unload)plugin.onunload();[...timers.values()][0]();await opening;
    expect(opens).toBe(0);expect(plugin.settingsOpening).toBeNull();expect(listeners.size).toBe(0);expect(timers.size).toBe(0);
    if(!unload)plugin.onunload();
  }
});

test("settings focus renews a real Electron focus event when native focus and the renderer's active window disagree",async()=>{
  const timers=new Map(),listeners=new Map();let id=0,blurred=false,context;
  const main={defaultView:{setTimeout:fn=>{timers.set(++id,fn);return id;},clearTimeout:id=>timers.delete(id),focus(){},
    addEventListener:(key,fn)=>listeners.set(key,fn),removeEventListener:key=>listeners.delete(key),require:()=>({getCurrentWindow:()=>({
      isMinimized:()=>false,isFocused:()=>true,blur(){blurred=true;},focus(){if(blurred){context.activeWindow={document:main};listeners.get("focus")();}},webContents:{focus(){}}
    })})}};
  const h=harness({}, {globals:{activeWindow:{document:{}}}});({context}=h);
  expect(await h.plugin.focusSettingsWindow(main)).toBe(true);expect(blurred).toBe(true);expect(context.activeWindow.document).toBe(main);
  expect(timers.size).toBe(0);expect(listeners.size).toBe(0);
});

test("smooth navigation defaults on, can be switched independently and persists through reload", async () => {
  const {plugin}=harness(); await plugin.onload();
  expect(plugin.debugSettings.smoothZoom).toBe(true); expect(plugin.debugSettings.smoothScroll).toBe(true);
  await plugin.updateSettings({smoothZoom:false});
  expect(plugin.saved.smoothZoom).toBe(false); expect(plugin.saved.smoothScroll).toBe(true);
  await plugin.updateSettings({smoothScroll:false});
  const loaded=harness(plugin.saved); await loaded.plugin.onload();
  expect(loaded.plugin.debugSettings.smoothZoom).toBe(false); expect(loaded.plugin.debugSettings.smoothScroll).toBe(false);
  await plugin.updateSettings({smoothZoom:true});
  expect(plugin.saved.smoothZoom).toBe(true); expect(plugin.saved.smoothScroll).toBe(false);
  plugin.onunload(); loaded.plugin.onunload();
});

test("Huion Fix defaults off, persists independently and updates every open view and test pad", async () => {
  const { plugin } = harness({ customSetting: { keep: true }, pieMenu: { fastMs: 180, slowMs: 400 } }); await plugin.onload();
  expect(plugin.debugSettings.pieMenu.huionFix).toBe(false);
  const applied = [], modal = [];
  plugin.app.workspace.getLeavesOfType = () => [0, 1].map(id => ({ view: { applyPreferences(value) { applied[id] = value.pieMenu; } } }));
  plugin.settingsModal = { refreshRuntime: () => modal.push(plugin.settings.pieMenu.huionFix), forceClose() {} };
  for (const huionFix of [true, false]) {
    await plugin.updatePieSettings({huionFix});
    expect(plugin.saved.pieMenu.huionFix).toBe(huionFix); expect(plugin.saved.pieMenu.fastMs).toBe(180);
    expect(applied.map(pie => pie.huionFix)).toEqual([huionFix, huionFix]); expect(modal.at(-1)).toBe(huionFix);
    const loaded = harness(plugin.saved); await loaded.plugin.onload();
    expect(loaded.plugin.debugSettings.pieMenu.huionFix).toBe(huionFix); loaded.plugin.onunload();
  }
  plugin.updatePieSettings({ huionFix: true }); plugin.updatePieSettings({ slowMs: 500 }); await plugin.settingsSave;
  expect(plugin.saved.pieMenu).toMatchObject({ huionFix: true, fastMs: 180, slowMs: 500 });
  expect(plugin.saved.customSetting).toEqual({ keep: true }); plugin.onunload();
  for (const huionFix of ["true", "false", 1, null]) {
    const loaded = harness({ pieMenu: { huionFix } }); await loaded.plugin.onload();
    expect(loaded.plugin.debugSettings.pieMenu.huionFix).toBe(false); loaded.plugin.onunload();
  }
});

test('opening views shares immutable symbol samples and calibration replaces the snapshot',async()=>{
  const {GraphiteEngine}=require('../engine'),{DEFAULT_TEMPLATES}=require('../engine/symbol-catalog');
  const sample=require('../engine/symbol-templates').cleanSample(DEFAULT_TEMPLATES.templates[0]);
  const {plugin}=harness({settingsVersion:2,symbols:{version:2,enabled:false,mode:'off',samples:[sample]}});
  await plugin.onload();
  try{
    const open=()=>new GraphiteEngine({symbols:plugin.runtimeSymbolSettings()}).options.symbols;
    const first=open(),second=open();
    expect(first.samples).toHaveLength(1);expect(Object.isFrozen(first.samples[0])).toBe(true);
    expect(second.samples).toBe(first.samples);expect(second.defaultTemplates).toBe(first.defaultTemplates);
    await plugin.updateSymbolSettings({samples:[]});
    expect(open().samples).toHaveLength(0);expect(first.samples).toHaveLength(1);
  }finally{plugin.onunload();}
});

test("only an explicit calibration command with an empty personal database opens initial recording", async () => {
  const globals={document:{defaultView:{}}};
  const first=harness({},{globals});await first.plugin.onload();first.ready();
  expect(first.modalOpens()).toBe(0);expect(first.plugin.runtimeSymbolSettings()).toMatchObject({mode:"off",enabled:false});
  expect(first.plugin.needsSymbolCalibration()).toBe(false);
  const calibrate=first.plugin.commands.find(command=>command.id==="calibrate-symbols");
  expect(calibrate.checkCallback(true)).toBe(false);expect(calibrate.checkCallback(false)).toBe(false);
  expect(first.plugin.commands.find(command=>command.id==="record-default-symbols").checkCallback(true)).toBe(false);
  await first.plugin.updateSymbolSettings({mode:"auto",enabled:true});
  expect(calibrate.checkCallback(true)).toBe(true);expect(first.modalOpens()).toBe(0);
  const open=first.plugin.openSymbolRecorder.bind(first.plugin);
  let opening;first.plugin.openSymbolRecorder=options=>opening=open(options);
  expect(calibrate.checkCallback(false)).toBe(true);await opening;
  expect(first.modalOpens()).toBe(1);first.plugin.onunload();
  const {CORE_SYMBOLS,DEFAULT_TEMPLATES}=require("../engine/symbol-catalog");
  const {cleanSample}=require("../engine/symbol-templates");
  const samples=CORE_SYMBOLS.flatMap((symbol)=>Array.from({length:7},()=>cleanSample(DEFAULT_TEMPLATES.templates.find((item)=>item.symbol===symbol))));
  const complete=harness({settingsVersion:2,symbols:{version:2,mode:"auto",samples}});await complete.plugin.onload();complete.ready();
  expect(complete.modalOpens()).toBe(0);expect(complete.plugin.runtimeSymbolSettings().enabled).toBe(true);
  let category;class SettingsModal { constructor(app,plugin,id){category=id;} open(){} forceClose(){} }
  const partial=harness({settingsVersion:2,symbols:{version:2,mode:"auto",samples:samples.slice(0,-1)}},{globals,settingsModal:SettingsModal});
  await partial.plugin.onload();expect(partial.plugin.runtimeSymbolSettings().enabled).toBe(false);
  await partial.plugin.openSymbolRecorder();expect(category).toBe("calibration");expect(partial.modalOpens()).toBe(0);
  partial.plugin.onunload();complete.plugin.onunload();
});
test("selected symbols alone gate calibration and runtime category exclusions survive reload",async()=>{
  const {CORE_SYMBOLS,DEFAULT_TEMPLATES}=require("../engine/symbol-catalog"),{cleanSample}=require("../engine/symbol-templates");
  const samples=Array.from({length:7},()=>cleanSample(DEFAULT_TEMPLATES.templates.find(item=>item.symbol==="★")));
  const {plugin}=harness({settingsVersion:2,symbols:{version:2,mode:"auto",samples,disabledSymbols:CORE_SYMBOLS.filter(symbol=>symbol!=="★")}});await plugin.onload();
  expect(plugin.needsSymbolCalibration()).toBe(false);expect(plugin.runtimeSymbolSettings()).toMatchObject({enabled:true,disabledSymbols:CORE_SYMBOLS.filter(symbol=>symbol!=="★"),disabledCategories:[]});
  await plugin.updateSymbolSettings({packs:["math"]});expect(plugin.needsSymbolCalibration()).toBe(true);expect(plugin.runtimeSymbolSettings().enabled).toBe(false);
  await plugin.updateSymbolSettings({packs:[],disabledCategories:["core"]});expect(plugin.needsSymbolCalibration()).toBe(false);
  const reloaded=harness(plugin.saved);await reloaded.plugin.onload();expect(reloaded.plugin.runtimeSymbolSettings().disabledCategories).toEqual(["core"]);expect(reloaded.plugin.symbolSettings.samples).toHaveLength(7);
  plugin.onunload();reloaded.plugin.onunload();
});
test("saved accuracy presets reach real strokes while started wet packets retain their captured tolerances",async()=>{
  const {GraphiteEngine}=require("../engine"),{normalizeRecognition}=require("../engine/recognition-options"),{points}=require("./ink-negative-fixtures");
  const base={settingsVersion:2,cellSize:16,geometrySnap:false,gridSnap:false,arrowGestures:false,scratchErase:false,symbols:{version:2,enabled:false}};
  const cases=[
    ["rectanglePreset","rectangle",points([[0,0],[200,0],[200,120],[0,120],[0,0]],1,40*Math.PI/180)],
    ["cornerPreset","angle",points([[0,0],[200,0],[200,120]],1,28*Math.PI/180).map((point,i)=>({...point,t:i*40}))],
    ["wavePreset","wave",Array.from({length:321},(_,i)=>{const u=i/320;return {x:640*u+24*Math.sin(10*Math.PI*u),y:40*Math.sin(6*Math.PI*u),t:i*8};})]
  ];
  for(const [key,kind,ink]of cases){
    const {plugin}=harness({...base,[key]:"strict"});await plugin.onload();
    const engine=new GraphiteEngine({...base,...normalizeRecognition(plugin.settings),symbols:plugin.runtimeSymbolSettings()});
    plugin.app.workspace.getLeavesOfType=()=>[{view:{engine}}];engine.beginRecognitionBatch();engine.addStroke(ink,{id:"started",deferRecognition:true});
    await plugin.updateSettings({[key]:"soft"});expect(plugin.saved[key],key).toBe("soft");expect(engine.options[key],key).toBe("strict");expect(engine.pendingRecognition[key],key).toBe("soft");engine.endRecognitionBatch();
    const reloaded=harness(plugin.saved);await reloaded.plugin.onload();const resumed=new GraphiteEngine({...base,...normalizeRecognition(reloaded.plugin.settings),symbols:reloaded.plugin.runtimeSymbolSettings()});resumed.load(engine.serialize());
    expect(resumed.options[key],key).toBe("strict");expect(resumed.pendingRecognition[key],key).toBe("soft");resumed.compileWetStrokes();
    expect(resumed.getContentStrokes().find(stroke=>stroke.id==="started").primitive,key).not.toBe(kind);expect(resumed.options[key],key).toBe("soft");
    resumed.addStroke(ink.map(point=>({...point,y:point.y+800})),{id:"next"});resumed.preparePrimitiveStrokes();resumed.compileWetStrokes();
    expect(resumed.getContentStrokes().some(stroke=>stroke.primitive===kind),key).toBe(true);
    plugin.onunload();reloaded.plugin.onunload();
  }
});

test("three symbol modes persist without disabling primitives or requiring calibration when off", async () => {
  const {plugin,ready,modalOpens}=harness({symbols:{enabled:false},lineSensitivity:1.6,arrowGestures:true});
  await plugin.onload();ready();
  expect(modalOpens()).toBe(0);expect(plugin.needsSymbolCalibration()).toBe(false);
  expect(plugin.runtimeSymbolSettings().enabled).toBe(false);
  expect(plugin.symbolSettings.mode).toBe("off");
  for (const mode of ["auto", "suggest", "off"]) {
    await plugin.updateSymbolSettings({mode,enabled:mode!=="off"});
    expect(plugin.saved.symbols.enabled).toBe(mode !== "off");
    expect(plugin.saved.symbols.mode).toBe(mode);
    expect(plugin.runtimeSymbolSettings().mode).toBe(mode);
    expect(plugin.commands.find(command=>command.id==="calibrate-symbols").checkCallback(true)).toBe(mode!=="off");
    const reloaded=harness(plugin.saved);await reloaded.plugin.onload();
    expect(reloaded.plugin.symbolSettings.mode).toBe(mode);reloaded.plugin.onunload();
  }
  expect(plugin.saved.lineSensitivity).toBe(1.6);expect(plugin.saved.arrowGestures).toBe(true);
  const {GraphiteEngine}=require("../engine");
  const engine=new GraphiteEngine({...plugin.debugSettings,cellSize:16,symbols:plugin.runtimeSymbolSettings()});
  engine.addStroke([{x:0,y:0},{x:300,y:0}]);engine.preparePrimitiveStrokes();
  expect(engine.getWetStrokes()[0].primitive).toBe("line");
  plugin.onunload();
});

test("template and slider writes preserve each other and unrelated saved data", async () => {
  const {plugin}=harness({customSetting:{keep:true}});await plugin.onload();
  const {cleanSample}=require("../engine/symbol-templates");
  const sample=cleanSample(require("../default_templates.json").templates[0]);
  const change=plugin.updateSymbolSettings({samples:[sample]});
  plugin.setDebugSettings({lineSensitivity:1.7});
  await change;await plugin.settingsSave;plugin.onunload();
  expect(plugin.saved.customSetting).toEqual({keep:true});
  expect(plugin.saved.lineSensitivity).toBe(1.7);expect(plugin.saved.symbols.samples[0].id).toBe(sample.id);
});

test("pen smoothing defaults to 50%, preserves zero across restart and shares updates without engine reconfiguration", async () => {
  for (const penSettings of [undefined, {}, { smoothing: "0" }, { smoothing: null }]) {
    const { plugin } = harness({ penSettings }); await plugin.onload(); expect(plugin.penSettings.smoothing).toBe(50); plugin.onunload();
  }
  const { plugin } = harness({ customSetting: { keep: true }, symbols: { enabled: false } }); await plugin.onload();
  const refreshed = [0, 0], views = refreshed.map((_, i) => ({ refreshPenSettings() { refreshed[i]++; },
    applyDebugSettings() { throw new Error("Pen settings must not reconfigure the engine"); } }));
  plugin.app.workspace.getLeavesOfType = () => views.map(view => ({ view }));
  let modalRefreshes = 0, saves = 0; plugin.pieSettingsModal = { refreshPenSettings() { modalRefreshes++; }, close() {} };
  const save = plugin.saveData.bind(plugin); plugin.saveData = data => { saves++; save(data); };
  expect(await plugin.updatePenSettings({ smoothing: 0 })).toBe(true);
  expect(plugin.saved.penSettings).toEqual({ smoothing: 0, width: 2, color: null, penType: "standard" }); expect(refreshed).toEqual([1, 1]); expect(modalRefreshes).toBe(1); expect(saves).toBe(1);
  expect(await plugin.updatePenSettings({ smoothing: 0 })).toBe(false); expect(saves).toBe(1);
  const reloaded = harness(plugin.saved); await reloaded.plugin.onload(); expect(reloaded.plugin.penSettings.smoothing).toBe(0);
  expect(plugin.saved.customSetting).toEqual({ keep: true });
  plugin.app.workspace.getLeavesOfType = () => []; plugin.setDebugSettings({ lineSensitivity: 1.2 }); await plugin.settingsSave;
  expect(plugin.saved.penSettings.smoothing).toBe(0); expect(plugin.saved.symbols.enabled).toBe(false);
  plugin.onunload(); reloaded.plugin.onunload();
});

test('slow pen confirmation shows one shared status through an overlapping failure',async()=>{
  const timers=new Map(), writes=[];
  const {plugin}=harness({},{globals:{setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);}}});
  await plugin.onload();
  const views=[{penSaveStatus:{}},{penSaveStatus:{}}];
  plugin.app.workspace.getLeavesOfType=()=>views.map(view=>({view}));
  plugin.saveData=data=>new Promise((resolve,reject)=>writes.push({resolve(){plugin.saved=data;resolve();},reject}));
  const first=plugin.updatePenSettings({width:4}), second=plugin.updatePenSettings({smoothing:25}).catch(error=>error);
  for(let i=0;i<24;i++)await Promise.resolve();
  const delayed=[...timers].filter(([,ms])=>ms===300);
  expect(delayed).toHaveLength(1);delayed[0][0]();
  expect(views.every(view=>view.penSaveStatus.textContent.includes('Сохраняем'))).toBe(true);
  writes[0].resolve();await first;
  for(let i=0;i<24;i++)await Promise.resolve();
  expect(views[0].penSaveStatus.textContent).toBe('Сохраняем настройки пера…');
  writes[1].reject(Error('disk full'));expect((await second).message).toBe('disk full');
  expect(views.every(view=>view.penSaveStatus.textContent==='')).toBe(true);
  expect(plugin.penSettings).toMatchObject({width:4,smoothing:50});plugin.onunload();
});

test("pen settings failure rolls back to the last confirmed value and never overwrites a newer revision", async () => {
  const { plugin } = harness(); await plugin.onload(); let refreshes = 0;
  plugin.app.workspace.getLeavesOfType = () => [{ view: { refreshPenSettings() { refreshes++; } } }];
  plugin.saveData = async () => { throw new Error("disk full"); };
  await expect(plugin.updatePenSettings({ smoothing: 0 })).rejects.toThrow("disk full");
  expect(plugin.penSettings.smoothing).toBe(50); expect(refreshes).toBe(0);
  const writes = [], pending = [];
  plugin.saveData = data => new Promise((resolve, reject) => { writes.push(data); pending.push({ resolve: () => { plugin.saved = data; resolve(); }, reject }); });
  const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); };
  const first = plugin.updatePenSettings({ smoothing: 25 }); const firstError = first.catch(error => error); await flush();
  const second = plugin.updatePenSettings({ smoothing: 75 });
  pending[0].reject(new Error("first failed")); await flush();
  expect((await firstError).message).toBe("first failed"); expect(plugin.penSettings.smoothing).toBe(50);
  pending[1].resolve(); await second; expect(plugin.confirmedPenSettings.smoothing).toBe(75);
  const third = plugin.updatePenSettings({ smoothing: 100 }); const thirdError = third.catch(error => error); await flush();
  pending[2].reject(new Error("last failed")); await thirdError;
  expect(plugin.penSettings.smoothing).toBe(75); expect(plugin.confirmedPenSettings.smoothing).toBe(75);
  expect(writes.map(data => data.penSettings.smoothing)).toEqual([25, 75, 100]); plugin.onunload();
});

test("a queued unrelated save cannot resurrect a failed pen preference and confirms newer settings actually saved", async () => {
  const { plugin } = harness(); await plugin.onload(); let fail, first = true;
  plugin.saveData = data => {
    if (first) { first = false; return new Promise((_, reject) => { fail = reject; }); }
    plugin.saved = data;
  };
  const change = plugin.updatePenSettings({ smoothing: 0 }).catch(error => error);
   for (let i = 0; i < 24; i++) await Promise.resolve();
  plugin.setDebugSettings({ lineSensitivity: 1.4 }); fail(new Error("failed"));
  await change; await plugin.settingsSave;
  expect(plugin.penSettings.smoothing).toBe(50); expect(plugin.saved.penSettings.smoothing).toBe(50); expect(plugin.saved.lineSensitivity).toBe(1.4);
  expect(plugin.confirmedPenSettings.smoothing).toBe(50); plugin.onunload();
});

test("failed width and color writes rebase newer pen fields across views and unrelated saves", async () => {
  const { plugin } = harness({ customSetting: { keep: true } }); await plugin.onload();
  const visible = [null, null];
  plugin.app.workspace.getLeavesOfType = () => visible.map((_, i) => ({ view: {
    refreshPenSettings() { visible[i] = { ...plugin.penSettings }; },
    applyDebugSettings() {}
  } }));
  const writes = [], pending = [];
  plugin.saveData = data => new Promise((resolve, reject) => {
    writes.push(data); pending.push({ resolve: () => { plugin.saved = data; resolve(); }, reject });
  });
  const flush = async () => { for (let i = 0; i < 16; i++) await Promise.resolve(); };
  const failedWidth = plugin.updatePenSettings({ width: 5 }).catch(error => error); await flush();
  const color = plugin.updatePenSettings({ color: "#2255aa" });
  const type = plugin.updatePenSettings({ penType: "handwriting" });
  plugin.setDebugSettings({ lineSensitivity: 1.4 });
  expect(plugin.penSettings).toMatchObject({ width: 2, color: null, penType: "standard" });
  pending[0].reject(new Error("width failed")); await flush();
  expect((await failedWidth).message).toBe("width failed");
  expect(writes[1].penSettings).toEqual({ smoothing: 50, width: 2, color: "#2255aa", penType: "standard" });
  pending[1].resolve(); await flush();
  await color;expect(writes[2].penSettings).toEqual({ smoothing: 50, width: 2, color: "#2255aa", penType: "handwriting" });
  pending[2].resolve(); await type;await flush();
  pending[3].resolve();await plugin.settingsSave;
  expect(plugin.saved.penSettings).toEqual({ smoothing: 50, width: 2, color: "#2255aa", penType: "handwriting" });
  expect(plugin.saved.customSetting).toEqual({ keep: true }); expect(plugin.saved.lineSensitivity).toBe(1.4);
  const failedColor = plugin.updatePenSettings({ color: "#aa5533" }).catch(error => error); await flush();
  const width = plugin.updatePenSettings({ width: 4.25 });
  pending[4].reject(new Error("color failed")); await flush();
  expect((await failedColor).message).toBe("color failed");
  expect(writes[5].penSettings).toEqual({ smoothing: 50, width: 4.25, color: "#2255aa", penType: "handwriting" });
  pending[5].resolve(); await width;
  expect(plugin.confirmedPenSettings).toEqual(plugin.saved.penSettings);
  expect(visible).toEqual([plugin.saved.penSettings, plugin.saved.penSettings]); plugin.onunload();
});

test("Pie reset defaults persist one field across restart and failed resets restore the saved field in every view", async () => {
  const { PEN_DEFAULTS } = require("../src/pen-settings");
  const initial = { smoothing: 75, width: 4, color: { kind: "theme", role: "blue" }, penType: "handwriting" };
  for (const id of ["width", "smoothing", "color"]) {
    const { plugin } = harness({ penSettings: initial }); await plugin.onload();
    const visible = [initial, initial];
    plugin.app.workspace.getLeavesOfType = () => visible.map((_, i) => ({ view: { refreshPenSettings() { visible[i] = { ...plugin.penSettings }; } } }));
    let modalState = initial; plugin.pieSettingsModal = { refreshPenSettings() { modalState = { ...plugin.penSettings }; }, close() {} };
    const save = plugin.saveData.bind(plugin); plugin.saveData = async () => { throw new Error("disk full"); };
    await expect(plugin.updatePenSettings({ [id]: PEN_DEFAULTS[id] })).rejects.toThrow("disk full");
    expect(plugin.penSettings).toEqual(initial); expect(visible).toEqual([initial, initial]); expect(modalState).toEqual(initial);
    plugin.saveData = save; await plugin.updatePenSettings({ [id]: PEN_DEFAULTS[id] });
    const expected = { ...initial, [id]: PEN_DEFAULTS[id] };
    expect(plugin.saved.penSettings).toEqual(expected); expect(visible).toEqual([expected, expected]); expect(modalState).toEqual(expected);
    const restored = harness(plugin.saved); await restored.plugin.onload(); expect(restored.plugin.penSettings).toEqual(expected);
    plugin.onunload(); restored.plugin.onunload();
  }
});

test("gesture verification mode defaults to veto and persists through settings and runtime",async()=>{
  const {plugin}=harness({symbols:{enabled:false}});await plugin.onload();
  expect(plugin.runtimeSymbolSettings().gestureMode).toBe("veto");
  for(const mode of ["soft","off","veto"]){
    await plugin.updateSymbolSettings({gestureMode:mode});
    expect(plugin.saved.symbols.gestureMode).toBe(mode);
    expect(plugin.runtimeSymbolSettings().gestureMode).toBe(mode);
    const reloaded=harness(plugin.saved);await reloaded.plugin.onload();
    expect(reloaded.plugin.runtimeSymbolSettings().gestureMode).toBe(mode);
    reloaded.plugin.onunload();
  }
  plugin.onunload();
  expect(require("../engine/symbol-templates").normalizeSymbolSettings({gestureMode:"invalid"}).gestureMode).toBe("veto");
});

test("standalone bullets are opt-in and persist through UI, runtime and reload",async()=>{
  const {plugin}=harness({symbols:{enabled:false}});await plugin.onload();
  expect(plugin.runtimeSymbolSettings().standaloneBullets).toBe(false);
  for(const enabled of [true,false]){
    await plugin.updateSymbolSettings({standaloneBullets:enabled});expect(plugin.saved.symbols.standaloneBullets).toBe(enabled);
    expect(plugin.runtimeSymbolSettings().standaloneBullets).toBe(enabled);
    const loaded=harness(plugin.saved);await loaded.plugin.onload();
    expect(loaded.plugin.runtimeSymbolSettings().standaloneBullets).toBe(enabled);loaded.plugin.onunload();
  }
  plugin.onunload();
});

for (const bundled of [false, true]) {
  test(`default symbol library is available offline and separate from calibration (${bundled ? "bundle" : "source"})`, async () => {
    const { cleanSample, exportSamples, importSamples } = require("../engine/symbol-templates");
    const library = require("../default_templates.json"), dir = ".obsidian/plugins/graphite";
    const defaults = importSamples(JSON.stringify(library), "default");
    const personal = cleanSample({ ...library.templates[0], id: "personal" });
    const recorded = cleanSample({ ...library.templates[1], id: "recorded" }, "recorded");
    // Hand-authored seeds have no persisted IDs; import assigns fresh ones.
    const geometry = samples => samples.map(({ symbol, strokes, cellSize, source }) => ({ symbol, strokes, cellSize, source }));
    for (const [file, expected, failed] of [
      [undefined, defaults, false], ["{", defaults, true], [new Error("read failed"), defaults, true],
      [exportSamples([recorded], true), [{ ...recorded, source: "default" }], false], [exportSamples([], true), [], false]
    ]) {
      const errors = [], reads = [];
      const { plugin, notices } = harness({ symbols: { version: 2, samples: [personal] } }, {
        filename: path.resolve(__dirname, bundled ? "../main.js" : "../src/main.js"), denyNode: bundled,
        console: { ...console, error: (...args) => errors.push(args) }
      });
      plugin.manifest = { id: "graphite", dir };
      plugin.app.vault.adapter = { exists: async () => file !== undefined, read: async name => {
        reads.push(name); if (file instanceof Error) throw file; return file;
      } };
      try {
        await plugin.onload();
        expect(reads).toEqual(file === undefined ? [] : [`${dir}/default_templates.json`]);
        expect(geometry(plugin.runtimeSymbolSettings().defaultTemplates)).toEqual(geometry(expected));
        expect(plugin.symbolSettings.samples).toEqual([personal]);
        expect(plugin.symbolSettings.debugSamples).toEqual([]);
        expect(errors).toHaveLength(failed ? 1 : 0);
        expect(notices.filter(text => text.includes("default_templates.json"))).toHaveLength(failed ? 1 : 0);
      } finally { plugin.onunload(); }
    }
  });
}

test("bundled plugin uses Pointer Events on non-Windows hosts without loading Node or Electron APIs", async () => {
  const filename = path.resolve(__dirname, "../main.js");
  for (const platform of [{ isMobileApp: true, isIosApp: true }, { isMobileApp: true, isAndroidApp: true },
    { isDesktopApp: true, isMacOS: true }, { isDesktopApp: true, isLinux: true },
    ...["isMobileApp", "isIosApp", "isAndroidApp"].map(flag => ({ isDesktopApp: true, isWin: true, [flag]: true }))]) {
    const { plugin } = harness({ pressureSource: "native" }, { filename, platform, denyNode: true });
    await plugin.onload();
    expect(plugin.isWindowsNativeAvailable()).toBe(false);
    for (const pressureSource of ["native", "auto", "pointer"]) {
      await plugin.updateSettings({ pressureSource });
      expect(plugin.getPenPressureSource()).toBeNull();
      expect(plugin.getPenPressureSource()).toBeNull();
      expect(plugin.penPressureSource).toBeUndefined();
    }
    const file = await plugin.createGraphiteFile();
    const opened=await require('../engine/storage/reader').openDocument(file.data);
    expect(opened.format).toBe('grph');expect(opened.tree.canvas.mode).toBe('a4-grid');
    plugin.onunload();
  }
});

test("Windows plugin load never launches the helper and unload cancels queued startup before other cleanup failures", async () => {
  const errors = [], { plugin } = harness({}, { filename: path.resolve(__dirname, "../main.js"),
    platform: { isDesktopApp: true, isWin: true }, console: { ...console, error: (...args) => errors.push(args) } });
  await plugin.onload();
  expect(plugin.getPenPressureSource()).toBeNull();
  for (const profile of ['wacom','surface','huion','single','dual']) {
    await plugin.updateSettings({'input.profile':profile});
    expect(plugin.settings.input.profile).toBe(profile);
    expect(plugin.getPenPressureSource()).toBeNull();expect(plugin.getPenPressureSource(true)).toBeNull();
    expect(plugin.penPressureSource).toBeUndefined();
  }
  await plugin.updateSettings({'input.nativeDiagnostics':true});
  expect(plugin.getPenPressureSource()).toBeNull();
  expect(plugin.getPenPressureSource(true).pendingStart).toBeNull();
  const diagnostic=plugin.getPenPressureSource(true),done=diagnostic.retain();
  expect(diagnostic.status).toBe('queued');done();expect(diagnostic.status).toBe('idle');
  await plugin.updateSettings({'input.nativeDiagnostics':false});
  expect(plugin.getPenPressureSource(true)).toBeNull();
  await plugin.updateSettings({ pressureSource: "native" });
  const source = plugin.getPenPressureSource();
  expect(source.status).toBe("idle"); expect(source.child).toBeNull(); expect(source.pendingStart).toBeNull();
  let launches = 0, queued;
  source.launch = () => { launches++; throw new Error("Cancelled launch must not execute"); };
  source.scheduleStart = callback => { queued = callback; return () => {}; };
  source.retain(); expect(source.status).toBe("queued"); expect(launches).toBe(0);
  plugin.searchAdapter = { close() { throw new Error("Unrelated cleanup failed"); } };
  plugin.settingsModal = { forceClose() { throw new Error('Modal already detached'); } };
  let settingsClosed = false;
  plugin.pieSettingsModal = { close() { settingsClosed = true; } };
  plugin.onunload();
  queued();
  expect(source.closed).toBe(true); expect(launches).toBe(0); expect(source.child).toBeNull();
  expect(source.shutdownHandlers).toHaveLength(0); expect(source.pendingStart).toBeNull();
  expect(settingsClosed).toBe(true); expect(errors).toHaveLength(2);
  expect(plugin.cleanups).toHaveLength(1); expect(() => plugin.cleanups[0]()).not.toThrow();
});

test("Windows Native source is opt-in and auto/pointer modes never prepare a helper", async () => {
  for (const bundled of [false, true]) for (const pressureSource of ["pointer", "auto"]) {
    const { plugin } = harness({ pressureSource }, { filename: path.resolve(__dirname, bundled ? "../main.js" : "../src/main.js"),
      platform: { isDesktopApp: true, isWin: true }, denyNode: bundled });
    await plugin.onload();
    expect(plugin.debugSettings.pressureSource).toBe(pressureSource);
    expect(plugin.isWindowsNativeAvailable()).toBe(true);
    expect(plugin.getPenPressureSource()).toBeNull();
    expect(plugin.penPressureSource).toBeUndefined();
    await plugin.updateSettings({ pressureSource: "native" });
    const source = plugin.getPenPressureSource();
    expect(source.status).toBe("idle"); expect(source.child).toBeNull(); expect(source.pendingStart).toBeNull();
    await plugin.updateSettings({ pressureSource });
    expect(plugin.getPenPressureSource()).toBeNull(); expect(source.status).toBe("idle");
    await plugin.updateSettings({ pressureSource: "native" });
    expect(plugin.getPenPressureSource()).toBe(source);
    plugin.onunload();
  }
});

test.skipIf(process.platform !== "win32")("three-file install compiles its readable Windows source and cleans compiler intermediates", async () => {
  const root = fs.mkdtempSync(path.join(require("os").tmpdir(), "Graphite catalogue "));
  const compilerTemp = fs.mkdtempSync(path.join(require("os").tmpdir(), "Graphite compiler "));
  let plugin, child;
  try {
    for (const file of ["main.js", "manifest.json", "styles.css"]) fs.copyFileSync(path.join(__dirname, "..", file), path.join(root, file));
    expect(fs.readdirSync(root).sort()).toEqual(["main.js", "manifest.json", "styles.css"]);
    ({ plugin } = harness({}, { filename: path.join(root, "main.js"), platform: { isDesktopApp: true, isWin: true } }));
    plugin.manifest = { id: "graphite", dir: root };
    plugin.app.vault.adapter = { getFullPath: value => value };
    await plugin.onload();
    expect(plugin.runtimeSymbolSettings().defaultTemplates).toHaveLength(require("../default_templates.json").templates.length);
    await plugin.updateSettings({ pressureSource: "native" });
    const source = plugin.getPenPressureSource();
    expect(plugin.getPenPressureSource()).toBe(source); expect(source.child).toBeNull();
    const launch = source.launch();
    const lines = launch.input.split("\n");
    expect(Number(lines.shift())).toBe(process.pid);
    for (const name of ["Lifetime.cs", "Program.cs"]) {
      const count = Number(lines.shift());
      expect(lines.splice(0, count).join("\n")).toBe(fs.readFileSync(path.join(__dirname, "../native/pen-pressure-helper", name), "utf8").replace(/\r\n?/g, "\n"));
    }
    source.spawn = (file, args, options) => require("child_process").spawn(file, args, {
      ...options, env: { ...process.env, TEMP: compilerTemp, TMP: compilerTemp }
    });
    const started = performance.now();
    const release = source.retain();
    expect(source.status).toBe("queued"); expect(source.child).toBeNull();
    const secondRelease = source.retain();
    const deadline = Date.now() + 5000;
    while (["queued", "starting"].includes(source.status) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
    child = source.child; expect(child).not.toBeNull();
    expect(source.status).toBe("ready");
    console.log(`Graphite source compilation + Raw Input ready: ${Math.round(performance.now() - started)} ms`);
    expect(child.spawnfile).toBe(path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"));
    expect(fs.readdirSync(root).sort()).toEqual(["main.js", "manifest.json", "styles.css"]);
    expect(fs.readdirSync(compilerTemp)).toEqual([]);
    const exited = new Promise(resolve => child.once("close", resolve));
    secondRelease(); release(); plugin.onunload();
    await exited;
    expect(source.child).toBeNull(); expect(source.closed).toBe(true);
    expect(() => process.kill(child.pid, 0)).toThrow();
    expect(fs.readdirSync(root).sort()).toEqual(["main.js", "manifest.json", "styles.css"]);
    expect(fs.readdirSync(compilerTemp)).toEqual([]);
  } finally {
    plugin?.onunload();
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once("close", resolve)); child.kill(); await exited;
    }
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(compilerTemp, { recursive: true, force: true });
  }
}, 10000);
