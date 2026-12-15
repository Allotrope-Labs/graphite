const { packedCost } = require('./immutable-settings');

// A patch excludes unchanged fields. Positions refer to the destination array,
// so non-adjacent merges, splits and changes of order round-trip exactly.
function compactFields(entry) {
  const {before,after} = entry;
  if (!before?.nodes || !after?.nodes || before.fieldPatch || after.fieldPatch) return entry;
  const positions = new Map(before.nodes.map((node,i) => [node.id,i]));
  if (positions.size !== before.nodes.length || new Set(after.nodes.map(n=>n.id)).size !== after.nodes.length) return entry;
  const common = new Set();
  let previous = -1;
  for (const node of after.nodes) {
    const pos = positions.get(node.id);
    if (pos > previous && require('./cooperative').equalValue(node,before.nodes[pos])) { common.add(node.id); previous = pos; }
  }
  if (!common.size) return entry;
  function side(state, other) {
    const nodes = [], offsets = [];
    state.nodes.forEach((node,i) => {
      if (!common.has(node.id)) { nodes.push(node); offsets.push(i); }
    });
    const remove = other.nodes.filter(node => !common.has(node.id)).map(node => node.id);
    return {...state,nodes,fieldPatch:{offsets,remove}};
  }
  return {...entry,before:side(before,after),after:side(after,before)};
}

function expandFields(state,current) {
  if (!state.fieldPatch) return state;
  const {fieldPatch,...snapshot} = state;
  const removed = new Set(fieldPatch.remove);
  const nodes = current.filter(node=>!removed.has(node.id));
  for (const [i,offset] of fieldPatch.offsets.entries()) nodes.splice(offset,0,state.nodes[i]);
  return {...snapshot,nodes};
}

class HistoryStack {
  constructor(limit = 200, maxBytes = 64 * 1024 * 1024) {
    this.limit = limit;
    this.entries = [];
    this.index = 0;
    this.maxBytes=maxBytes;this.bytes=0;this.retained=new Map();
    this.revision = 0;
  }

  retain(value){
    if(!value||typeof value!=="object")return;
    const cached=this.retained.get(value);
    if(cached){cached.refs++;return;}
    const packed = Array.isArray(value) && packedCost(value);
    const values=packed ? [] : Object.values(value),cost=packed || 48+values.reduce((n,v)=>n+(typeof v==="string"?v.length*2:8),0);
    this.retained.set(value,{refs:1,cost});this.bytes+=cost;
    for(const child of values)this.retain(child);
  }
  release(value){
    const cached=this.retained.get(value);if(!cached)return;
    if(--cached.refs)return;
    this.retained.delete(value);this.bytes-=cached.cost;
    if(Array.isArray(value) && packedCost(value))return;
    for(const child of Object.values(value))if(child&&typeof child==="object")this.release(child);
  }

  record(entry) {
    if (!entry) {
      return;
    }
    entry = compactFields(entry);
    this.revision++;
    for(const removed of this.entries.splice(this.index))this.release(removed);
    this.retain(entry);
    this.entries.push(entry);
    while(this.entries.length>1&&(this.entries.length>this.limit||this.bytes>this.maxBytes))this.release(this.entries.shift());
    this.index = this.entries.length;
  }

  // A rename updates both branches, including shared before/after snapshots.
  // Never mutate a retained graph: release must see the original children.
  rebase(map) {
    const states = new Map();
    const rewrite = state => {
      if (!states.has(state)) states.set(state,map(state));
      return states.get(state);
    };
    const replacements = this.entries.map(entry=>{
      const before = rewrite(entry.before), after = rewrite(entry.after);
      return before===entry.before && after===entry.after ? entry : {...entry,before,after};
    });
    if (replacements.every((entry,i)=>entry===this.entries[i])) return;
    for(const entry of replacements)this.retain(entry);
    for(const entry of this.entries)this.release(entry);
    this.entries = replacements;
    this.revision++;
  }

  undo() {
    if (this.index === 0) {
      return null;
    }
    this.revision++;
    this.index -= 1;
    return this.entries[this.index];
  }

  // Materialize the intermediate pen state only when formatting is undone.
  // Keep any later redo entries, including edits made after a preview.
  splitFormatting(count, stroke, raw, formatted) {
    const ink = compactFields({ label:"stroke", before:stroke.before, after:raw });
    const fit = compactFields({ label:this.entries[this.index - 1].label, before:raw, after:formatted });
    this.retain(ink);
    this.retain(fit);
    for (const entry of this.entries.splice(this.index - count, count, ink, fit)) this.release(entry);
    this.index += 2 - count;
    while (this.index > 2 && (this.entries.length > this.limit || this.bytes > this.maxBytes)) {
      this.release(this.entries.shift());
      this.index--;
    }
  }

  redo() {
    if (this.index >= this.entries.length) {
      return null;
    }
    this.revision++;
    const entry = this.entries[this.index];
    this.index += 1;
    return entry;
  }

  clear() {
    this.revision++;
    this.retained.clear();this.bytes=0;
    this.entries.length = 0;
    this.index = 0;
  }

  checkpoint() {
    return { owner: this, entries: this.entries.slice(), index: this.index, revision: this.revision };
  }

  // Retract exactly one speculative input, including the Redo branch and any
  // entries evicted by its memory limit. Intervening edits/Undo invalidate it.
  rollback(checkpoint, entry) {
    if (!entry || checkpoint.owner !== this || this.revision !== checkpoint.revision + 1 || this.index !== this.entries.length ||
        this.entries.at(-1) !== entry) return false;
    // With no earlier history the speculative entry owns the complete table.
    // Avoid recursively releasing all saved page geometry on the button edge.
    if (!checkpoint.entries.length) {
      this.retained.clear(); this.bytes = 0;
      this.entries = []; this.index = 0; this.revision++;
      return true;
    }
    for (const retained of checkpoint.entries) this.retain(retained);
    for (const removed of this.entries) this.release(removed);
    this.entries = checkpoint.entries.slice(); this.index = checkpoint.index;
    this.revision++;
    return true;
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

module.exports = { HistoryStack, expandFields };
