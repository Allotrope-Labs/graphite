// Opt in only for the editor's versioned requests. Generic packState and
// stableSnapshot callers can edit arbitrary records and always check them.
const pages=new WeakMap();

function fieldRevision(engine) {
  const d=engine.document;
  if(!d.liveFields || d.wetStrokes.length)return;
  let page=pages.get(d);
  if(!page || page.history!==engine.history.revision || page.nodes!==d.nodes || page.count!==d.nodes.length){
    page={history:engine.history.revision,nodes:d.nodes,count:d.nodes.length,edits:[]};
    pages.set(d,page);
  }
  return {page,version:page.edits.length};
}

function invalidateFields(document) { pages.delete(document); }

// Only substitutions and tail insertions have stable dense positions.
// Bound the journal even if the worker or writer is suspended indefinitely.
function recordFields(engine,oldNodes,positions) {
  const d=engine.document,page=pages.get(d);
  if(!page)return;
  if(!positions || page.nodes!==oldNodes || page.history+1!==engine.history.revision ||
      page.edits.length>=256 || d.wetStrokes.length || d.nodes.length<page.count ||
      d.nodes.length>page.count+1 || d.nodes.length>page.count && !positions.includes(page.count) ||
      positions.some(i=>!Number.isInteger(i) || !d.nodes[i]))return invalidateFields(d);
  page.nodes=d.nodes;page.count=d.nodes.length;page.history=engine.history.revision;
  page.edits.push(positions.slice());
}

function changedSlots(nodes,previous,current) {
  if(!current || previous?.page!==current.page || current.page.nodes!==nodes ||
      current.version!==current.page.edits.length || previous.version>current.version)return null;
  const slots=new Set();
  for(let i=previous.version;i<current.version;i++)for(const pos of current.page.edits[i])slots.add(pos);
  return [...slots].sort((a,b)=>a-b);
}

module.exports={fieldRevision,invalidateFields,recordFields,changedSlots};
