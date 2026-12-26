const {test,expect,beforeAll,afterEach}=require('bun:test');
const {execFileSync}=require('node:child_process');
const {readFileSync,writeFileSync,existsSync,mkdirSync,realpathSync,mkdtempSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {resolve}=require('node:path');
const vm=require('node:vm');
const {build}=require('./build');
const {plan,apply}=require('./switch-edition');
const {runtime}=require('./fixtures/edition');
const {fakeVault}=require('./fixtures/storage/vault');
const {compactFixture}=require('./fixtures/storage/document');
const {NAME}=require('../src/onboarding/tutorial-asset');
const root=resolve(__dirname,'..');
const device='graphite:device-prefs:v1';
const sample={id:'personal-1',symbol:'•',strokes:[[[12,35,.7,1],[14,38,.5,12]]]};
const releaseFiles=['main.js','manifest.json','styles.css'];
let community,current;
const configs=[];
afterEach(()=>{for(const path of configs.splice(0))rmSync(path,{recursive:true,force:true});});
beforeAll(async()=>{
  await build('community');
  community=Object.fromEntries(releaseFiles.map(name=>[name,readFileSync(resolve(root,'dist/community',name),'utf8')]));
  current=Object.fromEntries(releaseFiles.map(name=>[name,readFileSync(resolve(root,name),'utf8')]));
});
function fromTag(ref){
  return Object.fromEntries(releaseFiles.map(name=>[name,execFileSync('git',['show',`${ref}:${name}`],{cwd:root,encoding:'utf8',maxBuffer:16*1024*1024})]));
}
// The host has a settings file, per-vault storage and drawings, but no
// additional runtime files. Every reload gets a fresh JS context.
function host(){
  const vault=fakeVault(),local=new Map(),requests=[],opened=[];
  const config=mkdtempSync(resolve(realpathSync.native(tmpdir()),'graphite-switch-host-'));
  configs.push(config);
  const file=(id,name)=>resolve(config,'plugins',id,name);
  for(const files of [community,current]){
    const {id}=JSON.parse(files['manifest.json']);
    mkdirSync(resolve(config,'plugins',id),{recursive:true});
    for(const name of releaseFiles)writeFileSync(file(id,name),files[name]);
  }
  class Plugin {
    constructor(){this.commands=[];}
    loadData(){const path=file(this.manifest.id,'data.json');return existsSync(path)?JSON.parse(readFileSync(path)):null;}
    saveData(next){writeFileSync(file(this.manifest.id,'data.json'),JSON.stringify(next));}
    registerEvent(){} registerView(id,create){this.createView=create;} registerExtensions(){} addSettingTab(){} addCommand(c){this.commands.push(c.id);}
  }
  const obsidian={Plugin,TextFileView:class{},Modal:class{},PluginSettingTab:class{},Notice:class{},Platform:{isDesktopApp:true,isWin:true},normalizePath:x=>x};
  const manifests=Object.fromEntries([current,community].map(files=>{
    const manifest=JSON.parse(files['manifest.json']);return [manifest.id,manifest];
  }));
  const manager={plugins:{},manifests,enabledPlugins:new Set(),loadingPlugins:new Set(),loadPlugin(){},async enablePlugin(id){return id;},
    async unloadPlugin(id){this.plugins[id].onunload();delete this.plugins[id];}};
  const app={vault,plugins:manager,loadLocalStorage:key=>structuredClone(local.get(key)),saveLocalStorage:(key,value)=>local.set(key,structuredClone(value)),
    workspace:{on:()=>({}),onLayoutReady(){},getActiveViewOfType:()=>null,getLeavesOfType:()=>[],getLeaf:()=>({openFile:file=>opened.push(file)})}};
  function instance(files){
    const context={module:{exports:{}},console,performance,setTimeout,clearTimeout,TextEncoder,TextDecoder,crypto,URL,AbortController,atob,structuredClone,
      Blob,CompressionStream,DecompressionStream,fetch:async url=>{requests.push(url);throw Error('Offline');},
      require:id=>{if(id==='obsidian')return obsidian;throw Error(`Unexpected dependency: ${id}`);}};
    vm.runInNewContext(files['main.js'],context);
    const plugin=new context.module.exports();plugin.app=app;plugin.manifest=JSON.parse(files['manifest.json']);
    manager.plugins[plugin.manifest.id]=plugin;
    return plugin;
  }
  async function load(files){
    const plugin=instance(files);
    await plugin.onload();await Promise.all([plugin.news?.ready,plugin.founders?.ready,plugin.funding?.ready]);
    return plugin;
  }
  return {instance,load,local,vault,requests,opened,config,app,manager,unload:plugin=>manager.unloadPlugin(plugin.manifest.id)};
}

for(const tag of ['1.0.4','1.1.0'])test(`published Full ${tag} → three-file Community → Full 1.1.0`,async()=>{
  const h=host(),full=fromTag(tag),original=await h.load(full);
  try{
    expect(original.manifest.version).toBe(tag);
    await original.updateSettings({pressureSource:'native','input.profile':'huion','input.nativeDiagnostics':true,'pieMenu.huionFix':true,
      'pieLayout.count':8,tutorialSheetsAutoUpdate:true,onlineContentEnabled:false,language:'ru','symbols.mode':'suggest','symbols.enabled':true,
      'symbols.samples':[sample],'symbols.debugSamples':[{...sample,id:'recorded'}],commentVisibility:{'Sample.gph':true}});
    expect(h.local.get(device).values.pressureSource).toBe('native');
    h.local.set('graphite:funding:v1',{feed:structuredClone(original.funding.value)});
    h.local.set('graphite:founders:v1',{feed:structuredClone(original.founders.value)});
    h.local.set('graphite:news:v1',{feed:{...structuredClone(original.news.value),revision:100,news:[...structuredClone(original.news.value.news),
      {id:'external-card',title:'External',action:{type:'external',href:'https://example.org/'}}]}});
  }finally{await h.unload(original);}
  const caches=new Map([...h.local].filter(([key])=>key!==device));
  apply(plan(h.config,'community'));
  const plugin=await h.load(community);
  try{
    expect(plugin.manifest.id).toBe('graphite-community');expect(plugin.manifest.version).toBe(require('../manifest.json').version);
    expect(plugin.settings.pressureSource).toBe('native');expect(plugin.createView({}).pressureMode).toBe('pointer');
    expect(plugin.getPenPressureSource(true)).toBeNull();expect(plugin.funding).toBeUndefined();
    expect(plugin.news.value.revision).toBe(100);expect(plugin.news.value.news.some(n=>n.action.type==='external')).toBe(false);
    expect(plugin.symbolSettings.samples[0].id).toBe(sample.id);expect(plugin.settings.pieLayout.count).toBe(8);
    expect(plugin.defaultSymbolTemplates.length).toBe(require('../default_templates.json').templates.length);
    await plugin.updateSettings({language:'en','input.lower':'F7','pieMenu.intentPacketLimit':3,'penSettings.width':3});
    await plugin.updateSymbolSettings({samples:[...plugin.symbolSettings.samples,{...sample,id:'personal-2'}]});
    await (await plugin.tutorialFiles.offer()).accept();
    const installed=h.opened[0];expect(installed.path).toBe(NAME);
    expect(Buffer.from(installed.data).equals(readFileSync(resolve(root,'resources/data',NAME)))).toBe(true);
    for(const [key,value] of caches)expect(h.local.get(key)).toEqual(value);
  }finally{await h.unload(plugin);}
  apply(plan(h.config,'full'),true);
  const restored=await h.load(tag==='1.1.0'?full:fromTag('1.1.0'));
  try{
    expect(restored.createView({}).pressureMode).toBe('native');
    expect(restored.settings).toMatchObject({language:'en',tutorialSheetsAutoUpdate:true,onlineContentEnabled:false,
      pieMenu:{huionFix:true,intentPacketLimit:3},commentVisibility:{'Sample.gph':true},pieLayout:{count:8},penSettings:{width:3},
      input:{profile:'huion',lower:'F7',nativeDiagnostics:true}});
    expect(restored.symbolSettings.samples.map(s=>s.id)).toEqual(['personal-1','personal-2']);
    expect(restored.symbolSettings.debugSamples[0].id).toBe('recorded');
    expect(restored.news.value.news.at(-1).action.type).toBe('external');
    const offer=await restored.tutorialFiles.offer();expect(offer.existing).toBe(true);await offer.accept();
    expect(h.opened[1]).toBe(h.opened[0]);expect(h.vault.writes).toEqual([]);expect(h.requests).toEqual([]);
  }finally{await h.unload(restored);}
},30000);

test('one owner per app, including released Full, rejected unload and activation before the first settings read completes',async()=>{
  for(const files of [current,fromTag('1.0.4'),fromTag('1.1.0')]){
    const h=host(),{manager}=h,enable=manager.enablePlugin,load=manager.loadPlugin;
    const primary=await h.load(files);
    let closed=0;
    h.app.workspace.getLeavesOfType=()=>[{view:{quickSetup:{close(){closed++;}}}}];
    await expect(h.load(community)).rejects.toThrow('another edition');
    expect(closed).toBe(0);expect(Object.keys(manager.plugins)).toEqual(['graphite']);
    expect(manager.enablePlugin).toBe(enable);expect(primary.funding).toBeTruthy();
    await h.unload(primary);
    const pending=h.load(community);
    expect(await manager.enablePlugin('graphite')).toBe(false);
    expect(await manager.enablePlugin('graph-banner')).toBe('graph-banner');
    const ce=await pending;
    expect(manager.loadPlugin).toBe(load);
    await expect(h.load(current)).rejects.toThrow('another edition');
    expect(Object.keys(manager.plugins)).toEqual(['graphite-community']);
    expect(closed).toBe(1);await h.unload(ce);
    expect(manager.enablePlugin).toBe(enable);
    await h.unload(await h.load(files));
  }
},30000);

test('Community can start and stay active alongside an unrelated graphite task manager',async()=>{
  const h=host(),{manager}=h,enable=manager.enablePlugin,full=manager.manifests.graphite;
  const tasks={manifest:{id:'graphite',name:'Graphite',author:'Real-Fruit-Snacks',version:'0.1.3'}};
  manager.manifests.graphite=tasks.manifest;
  manager.enabledPlugins.add('graphite');manager.loadingPlugins.add('graphite');
  const ce=await h.load(community);
  expect(await manager.enablePlugin('graphite')).toBe('graphite');
  manager.loadingPlugins.clear();manager.plugins.graphite=tasks;
  await h.unload(ce);
  const reloaded=await h.load(community);
  expect(manager.plugins.graphite).toBe(tasks);
  delete manager.plugins.graphite;manager.enabledPlugins.clear();
  manager.manifests.graphite=full;
  expect(await manager.enablePlugin('graphite')).toBe(false);
  await h.unload(reloaded);expect(manager.enablePlugin).toBe(enable);
});

test('a loading or startup-enabled Full still gets priority before its plugin instance exists',()=>{
  for(const state of ['loadingPlugins','enabledPlugins']){
    const h=host();h.manager[state].add('graphite');
    expect(()=>h.instance(community).onload()).toThrow('another edition');
    expect(h.manager.plugins['graphite-community']).toBeUndefined();
  }
});

test('1.5.3 does not await onload: reject synchronously and do not register late after immediate disable',async()=>{
  const h=host(),primary=h.instance(current),pending=primary.onload();
  const other=h.instance(community);
  expect(()=>other.onload()).toThrow('another edition');
  expect(h.manager.plugins['graphite-community']).toBeUndefined();
  await h.unload(primary);await pending;
  expect(primary.commands).toEqual([]);expect(primary.createView).toBeUndefined();
  await h.unload(await h.load(community));
});

test('Full and Community alternate document saves, backup recovery and a suspended setup',async()=>{
  const [full,ce]=await Promise.all([runtime('full'),runtime()]);
  const base=full.normalizeSettings({}),draft=new full.SetupDraft(base);
  draft.edit({pressureSource:'native',tutorialSheetsAutoUpdate:true,'input.profile':'surface'});
  const resumed=new ce.SetupDraft(ce.normalizeSettings({}),draft.serialize());resumed.edit({menuSide:'left'});
  expect(resumed.commit().patch.pressureSource).toBeUndefined();
  expect(new full.SetupDraft(base,resumed.serialize()).commit().patch).toMatchObject({menuSide:'left',pressureSource:'native',tutorialSheetsAutoUpdate:true,'input.profile':'surface'});
  for(const [format,ext] of [['grph','gph'],['compact','graphite'],['json','gph']]){
    const vault=fakeVault(),app={vault,workspace:{getLeavesOfType:()=>[]}};
    const tree=compactFixture();tree.version=7;
    const target={id:'web',kind:'web',alias:'Чернила',url:'https://example.com/A%2FB?One=1#Intro'};
    tree.webLinks=[{id:'site',sourceStrokeIds:['wet','archived'],targets:[target]}];
    const file=await vault.createBinary(`Sample.${ext}`,(await full.image(tree,format)).bytes);
    const expected=await full.readDocument(file.data);
    for(const [writer,reader] of [[ce,full],[full,ce]]){
      const session=new writer.DocumentSession(vault,file);
      try{
        const loaded=await session.load();await session.checkOpen();expect(loaded.tree).toEqual(expected);
        expected.note+='!';await session.save(JSON.stringify(expected),()=>true);
        const saved=await reader.readDocument(file.data);expect(saved).toEqual(expected);
        const engine=new reader.GraphiteEngine();engine.load({verifiedGraphiteTree:saved});
        expect(engine.destinations.selection(['wet'])).toMatchObject([{kind:'web',url:target.url,alias:target.alias}]);
        expect(engine.document.webLinks).toEqual(tree.webLinks);
        await session.rescue(JSON.stringify({...expected,note:'Unsaved'}));
      }finally{await session.close();}
      const migration=new reader.Migration({app});
      const record=(await migration.history.list()).find(r=>r.kind==='unsaved');expect(record).toBeTruthy();
      const copy=await migration.restore(record,`Recovered-${expected.note.length}.graphite`);
      expect(await reader.readDocument(copy.data)).toEqual({...expected,note:'Unsaved'});
      expect(await reader.readDocument(file.data)).toEqual(expected);
    }
  }
},30000);
