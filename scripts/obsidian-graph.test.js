const { test, expect } = require("bun:test");
const { buildGraph, localGraph, removeOrphans } = require("../src/obsidian-graph/graph-data");
const { NodeDecorator } = require("../src/obsidian-graph/node-decorator");
const { NativeGraphAdapter } = require("../src/obsidian-graph/native-graph-adapter");
test('deferred indexing cancels on unload, and toggles release only owned adapters',()=>{
  const {scheduleIntegrations,syncIntegrations}=require('../src/integrations');
  let ready,scans=0;
  const events=new Set(),bus={on(){const ref={};events.add(ref);return ref;},offref(ref){events.delete(ref);}};
  const registry={search(){},backlink(){},graph(){}},original={...registry};
  const app={workspace:{...bus,onLayoutReady:fn=>ready=fn,getLeavesOfType:()=>[]},viewRegistry:{viewByType:registry},
    metadataCache:{...bus,...cache(),trigger(){},linkUpdaters:{},getFileCache(){}},vault:{...bus,getFiles(){scans++;return [];}}};
  const settings=require('../src/settings/migrations').migrateSettings({}),plugin={app,settings};
  const cancelled={app,settings};scheduleIntegrations(cancelled);cancelled.unloading=true;cancelled.tagIndex.close();ready();expect(scans).toBe(0);
  scheduleIntegrations(plugin);expect(events.size).toBe(0);ready();ready();expect(scans).toBe(1);
  const graph=plugin.graphAdapter,rename=app.metadataCache.linkUpdaters.gph;expect(registry.graph).not.toBe(original.graph);
  plugin.settings={...settings,nativeSearch:false,nativeBacklinks:false};syncIntegrations(plugin,settings);
  expect(registry.search).toBe(original.search);expect(registry.backlink).toBe(original.backlink);expect(plugin.graphAdapter).toBe(graph);
  expect(app.metadataCache.linkUpdaters.gph).toBe(rename);expect(plugin.referenceUpdater.localLinks).toBe(true);
  const prev=plugin.settings;plugin.settings=settings;syncIntegrations(plugin,prev);expect(registry.search).not.toBe(original.search);
  expect(app.metadataCache.linkUpdaters.gph).toBe(rename);expect(plugin.referenceUpdater.localLinks).toBe(false);
  for(const key of ['graphAdapter','backlinksAdapter','searchAdapter','matchers','referenceUpdater','tagBridge','tagIndex'])plugin[key].close();
  expect(events.size).toBe(0);expect(registry).toEqual(original);expect(scans).toBe(1);
});
function cache() {
  const paths = ["Source.md", "Drawing.gph", "Other.graphite", "Target.md", "Attachment.pdf", "Orphan.gph"];
  return { vault: { getFiles: () => paths.map(path => ({ path })), getAbstractFileByPath: () => ({ stat: { ctime: 1, mtime: 1 } }) },
    getCachedFiles: () => paths, isUserIgnored: () => false, getTags: () => ({ "#tag": 1 }), getCache: () => ({}),
    resolvedLinks: { "Source.md": { "Drawing.gph": 1 }, "Drawing.gph": { "Target.md": 2, "Other.graphite": 1, "Attachment.pdf": 1 } },
    unresolvedLinks: { "Other.graphite": { Missing: 1 } } };
}
test("drawing classification precedes local depth and orphan filtering with one node per real path", () => {
  const options = { showAttachments: false, showOrphans: false }, data = buildGraph(cache(), options);
  removeOrphans(data);expect(Object.keys(data.nodes).sort()).toEqual(["Drawing.gph", "Missing", "Other.graphite", "Source.md", "Target.md"]);
  expect(data.nodes["Drawing.gph"].type).toBe("");expect(data.nodes["Attachment.pdf"]).toBeUndefined();
  const local = localGraph(data, { localFile: "Source.md", localJumps: 2, localForelinks: true, localBacklinks: false });
  expect(Object.keys(local.nodes).sort()).toEqual(["Drawing.gph", "Other.graphite", "Source.md", "Target.md"]);
});
test("search exclusions, group color and unresolved visibility survive graph assembly", () => {
  const color = { rgb: 12345, a: 1 }, data = buildGraph(cache(), { showOrphans: true, hideUnresolved: true }, path => path === "Other.graphite" ? false : path === "Drawing.gph" ? color : true);
  expect(data.nodes["Drawing.gph"].color).toBe(color);expect(data.nodes.Missing).toBeUndefined();expect(data.nodes["Other.graphite"]).toBeUndefined();
  expect(data.nodes["Drawing.gph"].links["Other.graphite"]).toBeUndefined();
  expect(localGraph(data, { localFile: "Drawing.gph", localJumps: 1, localForelinks: true }).nodes["Drawing.gph"].color).toBe(color);
});
test("decorator keeps native identity and weight, updates theme background color and releases filtered nodes", () => {
  const decorator = new NodeDecorator(), node = { id: "Drawing.gph", weight: 41, initGraphics() {}, render() {}, clearGraphics() {} };
  const render = node.render;decorator.reconcile([node]);expect(node.render).not.toBe(render);expect(node.weight).toBe(41);
  const graphic = { tint: 0, destroy() {} };decorator.nodes.get(node).graphic = graphic;
  decorator.setColor(0x282828);expect(graphic.tint).toBe(0x282828);decorator.setColor(0xfafafa);expect(graphic.tint).toBe(0xfafafa);
  decorator.reconcile([]);expect(node.render).toBe(render);expect(decorator.nodes.size).toBe(0);decorator.close();
});
test("destroyed graph renderers release native wrappers immediately", () => {
  const adapter = new NativeGraphAdapter({}, {}, null);adapter.render = () => 0;
  const engine = { render() {}, setQuery() {}, options: {} }, original = engine.render;
  const renderer = { setData() {}, destroy() { return "destroyed"; }, nodes: [] }, destroy = renderer.destroy;
  adapter.attach({ dataEngine: engine, renderer });expect(engine.render).not.toBe(original);
  expect(renderer.destroy()).toBe("destroyed");expect(engine.render).toBe(original);expect(renderer.destroy).toBe(destroy);
  expect(adapter.engines.size).toBe(0);expect(adapter.restore).toEqual([]);adapter.close();
});
for(const first of [true,false])test(`Graph Banner 2.3 detached views, banner first = ${first}`,()=>{
  const plugins={},events=new Map(),leaves=[];
  const workspace={getLeavesOfType:type=>type==='localgraph'?leaves:[],on(name,fn){events.set(name,fn);return name;},offref:name=>events.delete(name)};
  const app={workspace,plugins:Object.freeze({plugins,loadPlugin(){throw Error('Unexpected loader access');}})};
  const engine={render(){},setQuery(){},options:{}},renderer={setData(){},destroy(){}},view={dataEngine:engine,renderer};
  const before=[engine.render,engine.setQuery,renderer.setData,renderer.destroy];
  const banner={graphViews:[{leaf:{view}},null]};
  if(first)plugins['graph-banner']=banner;
  const adapter=new NativeGraphAdapter(app,{},null);adapter.render=()=>0;adapter.start();
  expect(adapter.engines.size).toBe(first?1:0);
  const refresh=events.get('layout-change');plugins['graph-banner']=banner;refresh();
  const wrapped=engine.render;expect(wrapped).not.toBe(before[0]);refresh();expect(engine.render).toBe(wrapped);
  delete plugins['graph-banner'];refresh();
  expect([engine.render,engine.setQuery,renderer.setData,renderer.destroy]).toEqual(before);
  plugins['graph-banner']=banner;refresh();leaves.push({view});delete plugins['graph-banner'];refresh();
  expect(adapter.engines.size).toBe(1);adapter.close();
  expect([engine.render,engine.setQuery,renderer.setData,renderer.destroy]).toEqual(before);expect(events.size).toBe(0);
});
test('a retained setData delegates during final native render and never redecorates after unload',()=>{
  const adapter=new NativeGraphAdapter({},{}), node={id:'Sheet.graphite', render(){}}, render=node.render;
  const renderer={nodes:[node],setData(value){expect(this).toBe(renderer);return value;}};
  const engine={options:{},setQuery(){},render(){return renderer.setData('native');}};
  adapter.render=()=>renderer.setData('live');adapter.attach({engine,renderer});
  const decorator=adapter.engines.get(engine).decorator,hook=renderer.setData;
  let calls=0;
  const outer=renderer.setData=function(...args){calls++;return hook.apply(this,args);};
  expect(node.render).not.toBe(render);
  adapter.close();adapter.close();
  expect(calls).toBe(1);expect(renderer.setData).toBe(outer);
  expect(renderer.setData('later')).toBe('later');expect(calls).toBe(2);
  expect(node.render).toBe(render);expect(decorator.nodes.size).toBe(0);
  decorator.reconcile([node]);expect(node.render).toBe(render);
});
test('released renderer hooks cannot affect the next attachment of the same engine',()=>{
  const adapter=new NativeGraphAdapter({},{}), engine={options:{},render(){return 'native';},setQuery(){}};
  const renderer={setData(){},destroy(){return 'done';}}, view={engine,renderer};
  adapter.render=()=>42;adapter.attach(view);
  const previousRender=engine.render,previousDestroy=renderer.destroy;
  engine.render=function(...args){return previousRender.apply(this,args);};
  renderer.destroy=function(...args){return previousDestroy.apply(this,args);};
  adapter.release(engine);expect(engine.render()).toBe('native');
  adapter.attach(view);expect(engine.render()).toBe(42);
  expect(previousDestroy.call(renderer)).toBe('done');expect(adapter.engines.size).toBe(1);
  renderer.destroy();expect(adapter.engines.size).toBe(0);adapter.close();
});
test('retained synchronous and pending graph view callbacks cannot revive a closed adapter',async()=>{
  let finish;
  const view={onOpen(){return new Promise(resolve=>{finish=resolve;});},setState(value){return value;}};
  const adapter=new NativeGraphAdapter({},{});adapter.render=()=>0;adapter.watch(view);
  const pending=view.onOpen(),setState=view.setState;
  const outer=view.setState=function(...args){return setState.apply(this,args);};
  adapter.close();
  const render=()=>0;view.engine={render,setQuery(){},options:{}};view.renderer={setData(){}};
  finish();await pending;expect(view.setState).toBe(outer);expect(view.setState(17)).toBe(17);
  expect(view.engine.render).toBe(render);expect(adapter.engines.size).toBe(0);expect(adapter.watchers.size).toBe(0);
});
test('graph refresh belongs to the workspace window and is cancelled before the final render',()=>{
  const h=require('./splash-fixture').fixture(), app={workspace:{containerEl:h.parent}};
  const adapter=new NativeGraphAdapter(app,{});let draws=0;
  const engine={options:{},render(){draws++;},setQuery(){}};
  adapter.render=()=>++draws;adapter.attach({engine,renderer:{setData(){}}});
  adapter.refresh();adapter.refresh();expect(h.timers.size).toBe(1);
  adapter.close();expect(h.timers.size).toBe(0);h.advance(100);
  expect(draws).toBe(2);
});
test('a pending banner view cannot attach after its plugin disappears',async()=>{
  let finish;
  const view={onOpen:()=>new Promise(resolve=>{finish=resolve;})},open=view.onOpen;
  const banner={graphViews:[{leaf:{view}}]},app={workspace:{getLeavesOfType:()=>[]},plugins:{plugins:{'graph-banner':banner}}};
  const adapter=new NativeGraphAdapter(app,{},null);adapter.render=()=>0;adapter.start();
  const pending=view.onOpen();banner.graphViews=[];adapter.discover();
  view.engine={render(){},setQuery(){},options:{}};view.renderer={setData(){}};finish();await pending;
  expect(view.onOpen).toBe(open);expect(adapter.engines.size).toBe(0);expect(adapter.watchers.size).toBe(0);adapter.close();
});
test('legacy Breadcrumbs uses local drawing edges with no loader or cache replacement',()=>{
  const {needsLocalLinks}=require('../src/obsidian-graph/legacy-breadcrumbs');
  const {drawingLinks}=require('../src/obsidian-graph/drawing-links');
  const app={plugins:Object.freeze({manifests:{},plugins:{},loadPlugin(){throw Error('Unexpected plugin load');}})};
  expect(needsLocalLinks(app)).toBe(false);
  app.plugins.manifests.breadcrumbs={version:'3.6.11'};
  expect(needsLocalLinks(app)).toBe(true);app.plugins.plugins.breadcrumbs={};expect(needsLocalLinks(app)).toBe(true);
  delete app.plugins.plugins.breadcrumbs;expect(needsLocalLinks(app)).toBe(true);
  app.plugins.manifests.breadcrumbs.version='4.0';expect(needsLocalLinks(app)).toBe(false);
  const c=cache(), links=c.resolvedLinks=Object.freeze({'Source.md':{'Drawing.gph':1}});
  c.getFirstLinkpathDest=name=>name==='Target'?{path:'Target.md'}:null;
  const index=new Map([['Drawing.gph',{cache:{links:[{link:'Target#Heading'},{link:'Missing'}]}}]]);
  const graph=buildGraph(c,{},undefined,0,path=>drawingLinks(c,index,path));
  expect(graph.nodes['Drawing.gph'].links).toEqual({'Target.md':true,Missing:true});expect(c.resolvedLinks).toBe(links);
});
