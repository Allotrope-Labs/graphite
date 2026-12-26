const {test,expect}=require('bun:test');
const vm=require('vm');
const {resolve}=require('path');
const {readFileSync}=require('fs');
const {build}=require('./build');
const {profile,validateFlags,verifyComposition,standalone,stylesFor}=require('./profiles');

test('all distributed styles avoid unsupported desktop features and cascade overrides',()=>{
  const source=readFileSync(resolve(__dirname,'../styles.css'),'utf8');
  for(const name of standalone?['community']:['full','community','offline','minimal']){
    const css=stylesFor(name,source).replace(/\/\*[\s\S]*?\*\//g,'');
    const issues=css.match(/!\s*important\b|:has\s*\(|(?:^|[;{])\s*(?:scrollbar-(?:color|width)|(?:-webkit-)?(?:clip-path|mask(?:-[\w-]+)?)|column-gap)\s*:/gi);
    expect(issues).toBeNull();
    for(const [,rule] of css.matchAll(/\{([^{}]+)\}/g)){
      if((rule.match(/(?:^|;)\s*color\s*:/gi)||[]).length>1)throw Error(`${name}: duplicate color in ${rule}`);
    }
  }
});

test('platform compilers use the same pinned Bun as the release toolchain',()=>{
  const pkg=require('../package.json');
  expect(pkg.optionalDependencies['@oven/bun-linux-x64-baseline']).toBeDefined();
  for(const [id,version] of Object.entries(pkg.optionalDependencies)){
    if(id.startsWith('@oven/bun-'))expect(`bun@${version}`).toBe(pkg.packageManager);
  }
});

test('new features require an explicit Community decision',()=>{
  const flags=profile('community');
  expect(()=>validateFlags({...flags,newModule:true})).toThrow('newModule');
  expect(()=>validateFlags({...flags,nativeTags:undefined})).toThrow('nativeTags');
  expect(Object.keys(flags).filter(key=>!flags[key]).sort()).toEqual(['developerTools','fundingInterface','nativePenPressure']);
});

for(const name of standalone?['community']:['offline','minimal','community'])test(`${name}: isolated build, load with full preferences, edit settings and unload`,async()=>{
  // In a standalone checkout, test the supplied bundle without replacing it.
  await build(name,standalone);
  const dir=standalone?resolve(__dirname,'..'):resolve(__dirname,'../dist',name),flags=profile(name);
  const bundle=readFileSync(resolve(dir,'main.js'),'utf8');
  verifyComposition(bundle,flags);
  expect(bundle.includes('fetch(url,')).toBe(flags.networkSettings);
  const manifest=JSON.parse(readFileSync(resolve(dir,'manifest.json')));
  expect(manifest.fundingUrl!=null).toBe(name!=='minimal');
  expect(manifest).toMatchObject(name==='community'?
    {id:'graphite-community',name:'Graphite Community Edition',minAppVersion:'1.5.3'}:
    {id:'graphite',name:'Graphite',minAppVersion:'1.5.0'});
  if(standalone)expect(require('../package.json').name).toBe(manifest.id);
  const commands=[],ready=[],requests=[];
  const deviceKey='graphite:device-prefs:v1';
  const local=new Map([[deviceKey,{initialized:true,version:1,values:{pressureSource:'native',input:{nativeDiagnostics:true}}}]]);
  class Plugin {
    loadData(){return this.saved??{onlineContentEnabled:true,tutorialOffer:'pending',nativeGraph:true,nativeSearch:true};}
    saveData(value){this.saved=value;}
    registerEvent(){} registerView(type,create){this.createView=create;} registerExtensions(){} addSettingTab(){} addCommand(c){commands.push(c.id);}
  }
  const obsidian={Plugin,TextFileView:class{},Modal:class{open(){}},PluginSettingTab:class{},Platform:{isDesktopApp:true,isWin:true},normalizePath:x=>x};
  const context={module:{exports:{}},console,performance,setTimeout,clearTimeout,TextEncoder,TextDecoder,crypto,URL,AbortController,atob,structuredClone,
    fetch:async url=>{requests.push(url);return Response.json(require('../resources'+new URL(url).pathname));},require:id=>{if(id==='obsidian')return obsidian;throw Error(id);}};
  vm.runInNewContext(bundle,context);
  const plugin=new context.module.exports();
  plugin.manifest=manifest;
  const bus={on:()=>({}),offref(){}};
  const doc={defaultView:{}};
  plugin.app={loadLocalStorage:key=>local.get(key),saveLocalStorage:(key,value)=>local.set(key,value),
    workspace:{...bus,getActiveViewOfType:()=>null,rootSplit:{doc},getLeavesOfType:()=>[],onLayoutReady:fn=>ready.push(fn)},vault:{...bus,getFiles:()=>[],configDir:'.custom'},
    metadataCache:{...bus,trigger(){},linkUpdaters:{},getCache(){},getFileCache(){},isUserIgnored:()=>false}};
  await plugin.onload();
  try{
    ready.forEach(fn=>fn());await plugin.tagIndex.ready;
    expect(!!plugin.graphAdapter).toBe(flags.nativeGraph);expect(!!plugin.searchAdapter).toBe(flags.nativeSearch);
    expect(!!plugin.backlinksAdapter).toBe(flags.nativeBacklinks);expect(!!plugin.tagBridge).toBe(flags.nativeTags);
    expect(!!plugin.tutorialFiles).toBe(flags.interactiveTutorial);expect(!!plugin.funding).toBe(flags.fundingInterface);
    expect(plugin.isWindowsNativeAvailable()).toBe(flags.nativePenPressure);
    expect(commands.includes('trace-input')).toBe(flags.developerTools);
    expect(commands.includes('record-default-symbols')).toBe(flags.developerTools);
    expect(commands.includes('calibrate-symbols')).toBe(true);
    if(name==='community')expect(commands.sort()).toEqual([...require('./switch-edition').sharedCommands].sort());
    if(!flags.nativePenPressure){
      expect(plugin.settings.pressureSource).toBe('native');
      expect(plugin.createView({}).pressureMode).toBe('pointer');expect(plugin.getPenPressureSource(true)).toBeNull();
    }
    if(name==='minimal'){
      expect(plugin.settings.tutorialOffer).toBe('done');expect(plugin.getPenPressureSource()).toBeNull();
      const view=plugin.createView({});
      view.engine.document.extraData={graphiteTutorial:{id:'graphite.welcome',version:1}};
      view.bindFoundersLayer();
      expect(view.foundersLayer).toBeFalsy();
    }
    await plugin.openSettings('controls',{mainWindow:true});
    const modal=plugin.settingsModal;
    plugin.settingsModal=null;
    const hits=[];
    Object.assign(modal,{results:{replaceChildren(){hits.length=0;}},calibrationButton:{hidden:true},
      el(){},button(parent,label){hits.push(label);return {};}});
    for(const [value,visible] of Object.entries({pressureSource:flags.nativePenPressure,'input.nativeDiagnostics':flags.developerTools,
      onlineContentEnabled:flags.networkSettings,nativeGraph:flags.nativeGraph,installTutorial:flags.interactiveTutorial,beginnerMode:true,
      'pieMenu.intentPacketLimit':!flags.nativePenPressure,'tutorialSheetsAutoUpdate':flags.networkSettings&&flags.developerTools})){
      modal.search={value};modal.searchSettings();expect(hits.length>0).toBe(visible);
    }
    await plugin.updateSettings({'input.profile':'huion'});
    expect(local.get(deviceKey).values).toMatchObject({pressureSource:'native',input:{nativeDiagnostics:true,profile:'huion'}});
    await plugin.updateSettings({onlineContentEnabled:false});await plugin.updateSettings({onlineContentEnabled:true});
    expect(plugin.saved.tutorialOffer).toBe('pending');expect(plugin.saved.onlineContentEnabled).toBe(true);
    expect(requests.sort()).toEqual(flags.networkSettings?['founders','news'].map(key=>`${require('../resources/cdn.json').origin}/data/${key}.json`):[]);
  }finally{plugin.onunload();}
},30000);
