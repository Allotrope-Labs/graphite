const {isGraphite} = require('./vault-index');

// Keep only the queries still in use by each view/engine. In particular a
// search edit must not retain all previous query objects until plugin unload.
class QueryMatchers {
  constructor(app,index) { this.app=app; this.index=index; this.bindings=new Map(); }
  sync(owner,queries) {
    const active=new Set(queries);
    for (const [query,state] of this.bindings) {
      if (active.has(query)) continue;
      if (state.owners.delete(owner) && !state.owners.size) this.release(query,state);
    }
    for (const query of active) {
      if (query?.app!==this.app || typeof query.match!=='function' || typeof query._match!=='function') continue;
      if (this.bindings.has(query)) { this.bindings.get(query).owners.add(owner); continue; }
      const own=Object.getOwnPropertyDescriptor(query,'match'), original=query.match, bridge=this;
      if (own ? !own.writable : !Object.isExtensible(query)) continue;
      const wrapped=function(file,content,...args) {
        const entry=this===query && bridge.bindings.has(query) && isGraphite(file) && bridge.index.get(file.path);
        if (!entry) return original.call(this,file,content,...args);
        const input=Object.create(file,{extension:{value:'md'}});
        return original.call(this,input,entry.text,...args);
      };
      Object.defineProperty(query,'match',own ? {...own,value:wrapped} : {value:wrapped,configurable:true,writable:true});
      this.bindings.set(query,{own,wrapped,owners:new Set([owner])});
    }
  }
  release(query,{own,wrapped}) {
    this.bindings.delete(query);
    if (query.match!==wrapped) return;
    if (own) Object.defineProperty(query,'match',own); else delete query.match;
  }
  close() { for (const [query,state] of this.bindings) this.release(query,state); }
}
module.exports={QueryMatchers};
