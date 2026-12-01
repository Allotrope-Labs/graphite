class HistoryStack {
  constructor(limit = 200, maxBytes = 64 * 1024 * 1024) {
    this.limit = limit;
    this.entries = [];
    this.index = 0;
    this.maxBytes=maxBytes;this.bytes=0;this.retained=new Map();
  }

  retain(value){
    if(!value||typeof value!=="object")return;
    const cached=this.retained.get(value);
    if(cached){cached.refs++;return;}
    const values=Object.values(value),cost=48+values.reduce((n,v)=>n+(typeof v==="string"?v.length*2:8),0);
    this.retained.set(value,{refs:1,cost});this.bytes+=cost;
    for(const child of values)this.retain(child);
  }
  release(value){
    const cached=this.retained.get(value);if(!cached)return;
    if(--cached.refs)return;
    this.retained.delete(value);this.bytes-=cached.cost;
    for(const child of Object.values(value))if(child&&typeof child==="object")this.release(child);
  }

  record(entry) {
    if (!entry) {
      return;
    }
    for(const removed of this.entries.splice(this.index))this.release(removed);
    this.retain(entry);
    this.entries.push(entry);
    while(this.entries.length>1&&(this.entries.length>this.limit||this.bytes>this.maxBytes))this.release(this.entries.shift());
    this.index = this.entries.length;
  }

  undo() {
    if (this.index === 0) {
      return null;
    }
    this.index -= 1;
    return this.entries[this.index];
  }

  redo() {
    if (this.index >= this.entries.length) {
      return null;
    }
    const entry = this.entries[this.index];
    this.index += 1;
    return entry;
  }

  clear() {
    this.retained.clear();this.bytes=0;
    this.entries.length = 0;
    this.index = 0;
  }

  canUndo() {
    return this.index > 0;
  }

  canRedo() {
    return this.index < this.entries.length;
  }

  get undoCount() {
    return this.index;
  }

  get redoCount() {
    return this.entries.length - this.index;
  }
}

module.exports = { HistoryStack };
