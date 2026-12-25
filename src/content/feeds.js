const features=require('../features');
const feedNames=Object.freeze([...(features.onlineNews?['news']:[]),...(features.remoteFounders?['founders']:[]),...(features.fundingInterface?['funding']:[])]);

function startFeeds(plugin){
  const {app}=plugin;
  function feed(name,snapshot,parse,validate){
    if(!features.networkSettings){
      const value=parse(snapshot);
      return {value,subscribe(listener){listener(value);return ()=>{};},setEnabled(){},close(){}};
    }
    const {Resource}=require('./resource');
    const resource=new Resource(name,snapshot,parse,{app,validate});
    resource.setEnabled(plugin.settings.onlineContentEnabled);
    return resource;
  }
  if(features.fundingInterface)require('./funding').start(plugin,feed);
  if(features.remoteFounders){
    const {readFounders,founderStrokes}=require('./founders');
    plugin.founders=feed('founders',require('../../resources/data/founders.json'),readFounders,founderStrokes);
  }
  if(features.onlineNews){
    plugin.news=feed('news',require('../../resources/data/news.json'),require('./news').readNews);
    plugin.news.subscribe(()=>{
      for(const {view} of app.workspace.getLeavesOfType('graphite-canvas'))view?.refreshSplashCatalog?.();
    });
  }
}
module.exports={startFeeds,feedNames};
