const features=require('./features');
const {VaultTagIndex}=require('./obsidian-tags/vault-index');
const {ReferenceUpdater}=require('./obsidian-files/reference-updater');

function close(plugin,key) {
  const instance=plugin[key];
  plugin[key]=null;
  try { instance?.close(); } catch(error) { console.error(`Graphite: closing ${key}`,error); }
}
function start(plugin,key,create,options) {
  try {
    plugin[key]=create();
    if(plugin[key].start(options)===false)close(plugin,key);
  } catch(error) { close(plugin,key);console.error(`Graphite: starting ${key}`,error); }
}
function syncIntegrations(plugin,previous={}) {
  const {app,settings:s,tagIndex:index}=plugin;
  if(!plugin.integrationsReady||plugin.unloading)return;
  const graph=features.nativeGraph&&s.nativeGraph,search=features.nativeSearch&&s.nativeSearch;
  const backlinks=features.nativeBacklinks&&s.nativeBacklinks;
  const local=!backlinks || (features.breadcrumbsCompatibility && s.breadcrumbsCompatibility &&
    require('./obsidian-graph/legacy-breadcrumbs').needsLocalLinks(app));
  if(!plugin.referenceUpdater || previous.nativeBacklinks!==s.nativeBacklinks || local!==plugin.referenceUpdater.localLinks){
    // Keep the rename queue alive when only the link presentation changes.
    if(plugin.referenceUpdater)plugin.referenceUpdater.configureLinks({backlinks,local});
    else start(plugin,'referenceUpdater',()=>new ReferenceUpdater(app,index,()=>app.workspace.getLeavesOfType('graphite-canvas').map(leaf=>leaf.view)),{backlinks,local});
    plugin.graphAdapter?.refresh();
  }
  if(previous.isolatedMatchers!==s.isolatedMatchers){
    close(plugin,'searchAdapter');close(plugin,'graphAdapter');close(plugin,'matchers');
    if(s.isolatedMatchers&&(features.nativeSearch||features.nativeGraph))plugin.matchers=new (require('./obsidian-tags/query-matchers').QueryMatchers)(app,index);
  }
  if(!search)close(plugin,'searchAdapter');
  else if(!plugin.searchAdapter)start(plugin,'searchAdapter',()=>new (require('./obsidian-tags/native-search').NativeSearch)(app,index,plugin.matchers));
  if(!graph)close(plugin,'graphAdapter');
  else if(!plugin.graphAdapter){
    const {drawingLinks}=require('./obsidian-graph/drawing-links');
    start(plugin,'graphAdapter',()=>new (require('./obsidian-graph/native-graph-adapter').NativeGraphAdapter)(app,index,plugin.matchers,
      path=>plugin.referenceUpdater?.localLinks===false ? null : drawingLinks(app.metadataCache,index,path)));
  }
  if(!backlinks)close(plugin,'backlinksAdapter');
  else if(!plugin.backlinksAdapter)start(plugin,'backlinksAdapter',()=>new (require('./obsidian-files/backlinks-adapter').BacklinksAdapter)(app,index,plugin.commentPreferences,()=>plugin.settings.appearance?.baseInk));
}
function scheduleIntegrations(plugin,local){
  const {app}=plugin;
  const index=plugin.tagIndex=new VaultTagIndex(app,(file,entry,path)=>{
    if(plugin.unloading)return;
    plugin.tagBridge?.changed(file,entry);plugin.referenceUpdater?.changed(file,entry,path);
    plugin.graphAdapter?.refresh();plugin.backlinksAdapter?.refresh();
  },local);
  const begin=()=>{
    if(plugin.unloading||plugin.tagIndex!==index||index.closed||plugin.integrationsReady)return;
    plugin.integrationsReady=true;
    if(features.nativeTags)start(plugin,'tagBridge',()=>new (require('./obsidian-tags/native-bridge').NativeTagBridge)(app,index));
    syncIntegrations(plugin);
    index.ready=index.start().catch(error=>console.error('Graphite: indexing drawings',error));
  };
  if(plugin.settings.deferIntegrations&&app.workspace.onLayoutReady)app.workspace.onLayoutReady(begin);
  else begin();
}
module.exports={scheduleIntegrations,syncIntegrations};
