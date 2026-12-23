const {test,expect}=require('bun:test');
const vm=require('vm');
const {resolve}=require('path');
const {readFileSync}=require('fs');
const {build}=require('./build');
const {profile,verifyComposition}=require('./profiles');

for(const name of ['offline','minimal'])test(`${name}: isolated build, load with full preferences, edit settings and unload`,async()=>{
  await build(name);
  const dir=resolve(__dirname,'../dist',name),flags=profile(name);
  const bundle=readFileSync(resolve(dir,'main.js'),'utf8');
  verifyComposition(bundle,flags);
  expect(bundle).not.toContain('fetch(url,');
  expect(JSON.parse(readFileSync(resolve(dir,'manifest.json'))).fundingUrl!=null).toBe(flags.fundingInterface);
  const commands=[],ready=[],requests=[];
  const deviceKey='graphite-files:device-prefs:v1';
  const local=new Map([[deviceKey,{initialized:true,version:1,values:{pressureSource:'native',input:{nativeDiagnostics:true}}}]]);
  class Plugin {
    loadData(){return this.saved??{onlineContentEnabled:true,tutorialOffer:'pending',nativeGraph:true,nativeSearch:true};}
    saveData(value){this.saved=value;}
    registerEvent(){} registerView(type,create){this.createView=create;} registerExtensions(){} addSettingTab(){} addCommand(c){commands.push(c.id);}
  }
  const obsidian={Plugin,TextFileView:class{},Modal:class{open(){}},PluginSettingTab:class{},Platform:{isDesktopApp:true,isWin:true},normalizePath:x=>x};
  const context={module:{exports:{}},console,performance,setTimeout,clearTimeout,TextEncoder,TextDecoder,crypto,URL,AbortController,atob,structuredClone,
    fetch:(...args)=>{requests.push(args);throw Error('Offline');},require:id=>{if(id==='obsidian')return obsidian;throw Error(id);}};
  vm.runInNewContext(bundle,context);
  const plugin=new context.module.exports();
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
    expect(commands.includes('calibrate-symbols')).toBe(true);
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
      onlineContentEnabled:false,nativeGraph:flags.nativeGraph,installTutorial:flags.interactiveTutorial,beginnerMode:true})){
      modal.search={value};modal.searchSettings();expect(hits.length>0).toBe(visible);
    }
    await plugin.updateSettings({'input.profile':'huion'});
    expect(local.get(deviceKey).values).toMatchObject({pressureSource:'native',input:{nativeDiagnostics:true,profile:'huion'}});
    await plugin.updateSettings({onlineContentEnabled:false});await plugin.updateSettings({onlineContentEnabled:true});
    expect(plugin.saved.tutorialOffer).toBe('pending');expect(plugin.saved.onlineContentEnabled).toBe(true);
    expect(requests).toEqual([]);
  }finally{plugin.onunload();}
},30000);
