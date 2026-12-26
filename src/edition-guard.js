const {ids,matchesEdition}=require('./edition-ids');
const owner=Symbol.for('allotrope.graphite.active-edition');

// Reserve before the first await. The two bundles have separate module caches
// but the same Obsidian app. A second vault has its own app and reservation.
function claimEdition(plugin,notify){
  const app=plugin.app,manager=app.plugins;
  const community=require('./edition')==='community';
  const id=community?ids.community:ids.full,other=community?ids.full:ids.community;
  if(plugin.manifest?.id && plugin.manifest.id!==id)throw Error(`Expected plugin ID ${id}`);
  // Check again on each enable: Obsidian can reload manifests during an update.
  const otherInstalled=()=>matchesEdition(other,manager?.plugins?.[other]?.manifest??manager?.manifests?.[other]);
  // Prefer Full in either startup order, including versions predating this guard.
  if(app[owner]||otherInstalled()&&(manager.plugins?.[other]||community&&(
    manager.loadingPlugins?.has(other)||manager.enabledPlugins?.has(other)))){
    notify(other);
    return null;
  }

  // Full 1.0.4/1.1.0 cannot see the reservation and start feeds before they
  // register their view. Reject only an identified Allotrope edition.
  // Leave loadPlugin and the installer alone, including updates to disabled Full.
  const enable=manager?.enablePlugin,own=manager&&Object.hasOwn(manager,'enablePlugin');
  function enableWhileActive(requested,...args){
    if(requested===other&&app[owner]===plugin&&otherInstalled()){notify(other);return Promise.resolve(false);}
    return enable.call(this,requested,...args);
  }
  if(community&&typeof enable==='function')manager.enablePlugin=enableWhileActive;
  app[owner]=plugin;
  return ()=>{
    if(app[owner]===plugin)delete app[owner];
    if(manager?.enablePlugin===enableWhileActive){
      if(own)manager.enablePlugin=enable;
      else delete manager.enablePlugin;
    }
  };
}

// Both hosts cache the instance before load(). 1.5.3 ignores the promise
// returned by onload: throw synchronously or it will save a false enable.
function rejectEdition(plugin){
  const manager=plugin.app.plugins,id=plugin.manifest?.id;
  if(id&&manager?.plugins?.[id]===plugin){
    const removal=manager.enabledPlugins?.has(id)&&manager.disablePluginAndSave
      ?manager.disablePluginAndSave(id):manager.unloadPlugin?.(id);
    removal?.catch(error=>console.error('Graphite: could not clear the rejected edition',error));
  }
  throw Error('Graphite: another edition is active');
}
module.exports={claimEdition,rejectEdition};
