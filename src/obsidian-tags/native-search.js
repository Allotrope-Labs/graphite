const {isGraphite}=require('./vault-index');

function wrap(target,key,make) {
  const own=Object.getOwnPropertyDescriptor(target,key), wrapper=make(target[key]);
  target[key]=wrapper;
  return ()=>{
    if(target[key]!==wrapper)return;
    if(own)Object.defineProperty(target,key,own);else delete target[key];
  };
}
class NativeSearch {
  constructor(app,index,matchers){this.app=app;this.index=index;this.matchers=matchers;this.views=new Map();}
  start(){
    const registry=this.app.viewRegistry?.viewByType, bridge=this;
    if(typeof registry?.search==='function')this.restore=wrap(registry,'search',original=>function(...args){
      const view=original.apply(this,args);bridge.attach(view);return view;
    });
    this.event=this.app.workspace.on('layout-change',()=>this.discover());
    this.discover();
  }
  discover(){
    if(this.closed)return;
    const views=new Set(this.app.workspace.getLeavesOfType('search').map(leaf=>leaf.view));
    for(const [view,release] of this.views)if(!views.has(view))release();
    for(const view of views)this.attach(view);
  }
  attach(view){
    if(this.closed||!view?.startSearch||!view.dom?.addResult||this.views.has(view))return;
    const bridge=this;
    const resetSearch=wrap(view,'startSearch',original=>function(...args){
      const result=original.apply(this,args);
      if(bridge.views.has(view))bridge.matchers?.sync(view,[this.searchQuery]);
      return result;
    });
    const resetResult=wrap(view.dom,'addResult',original=>function(file,result,content,...args){
      const entry=bridge.views.has(view)&&isGraphite(file)&&bridge.index.get(file.path);
      return original.call(this,file,result,entry?entry.text:content,...args);
    });
    this.views.set(view,()=>{this.views.delete(view);resetSearch();resetResult();this.matchers?.sync(view,[]);});
    if(view.searchQuery)view.startSearch();
  }
  close(){
    this.closed=true;
    if(this.event)this.app.workspace.offref(this.event);
    this.restore?.();
    const views=[...this.views.keys()];
    for(const release of this.views.values())release();
    for(const view of views)if(view.searchQuery)view.startSearch();
  }
}
module.exports={NativeSearch};
