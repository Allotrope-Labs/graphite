const {createId,bboxOfStrokes,cellPairs,dilateCellSet,extractBoundary,parseCellKey,cellKey} = require('./geometry');
const {shouldMerge,summarizeCluster} = require('./clustering');
const {isFieldContent,isFieldBarrier,fieldContentStrokes,isFieldMark,markOwners} = require('./field-policy');
const {samePaperRegion,paperRegion,marginX} = require('./paper');
const {extendField,primeField} = require('./field-cells');
const {canAutoMerge,inheritTopology} = require('./tools/field-topology');

function descriptor(d,stroke) {
  const primitive=stroke.primitive;
  const node={id:createId('node'),kind:!primitive?'text':primitive==='line'?'line':primitive==='symbol'?'symbol':'shape',
    strokes:[stroke],bbox:{...stroke.bbox},createdAt:stroke.createdAt};
  if(primitive){
    Object.assign(node,{primitive,barrier:isFieldBarrier(stroke),closed:['ellipse','rectangle','checkbox'].includes(primitive)});
    for(const key of ['angle','wave','ellipse','arrow','symbol','length','straightness','speed','speedFactor'])
      if(stroke[key]!=null)node[key]=stroke[key];
  }else Object.assign(node,summarizeCluster(node.strokes,d.mergeOptions));
  if(marginX(d.canvas)!==null)node.paperRegion=paperRegion(node,d.canvas);
  return node;
}

function neighbours(d,s,index) {
  const options=d.mergeOptions, size=d.cellSize, radius=d.getPaddingCells(s.sketch);
  const config={canvas:d.canvas,cellSize:size,barrierCells:d.barrierCells,xRadiusFast:options.bridgeXRadiusPx,
    xRadiusSlow:options.bridgeXRadiusSlowPx,yRadius:options.bridgeYRadiusPx,fastTimeGapMs:options.bridgeTimeGapMs};
  const gap=Math.max(config.xRadiusFast,config.xRadiusSlow,config.yRadius),found=new Set();
  // Only membership matters here. The padded pass below orders owners by
  // raster and document order. A recent neighbour can prove membership
  // before testing distant, densely sampled strokes of that same owner.
  const pending=[];
  for(const other of index.query(s.bbox,gap)){
    const node=index.owner.get(other);
    if(!node || found.has(node) || !isFieldContent(other) || !samePaperRegion(node,s,d.canvas))continue;
    const match=shouldMerge(other,s,config,true);
    if(match===false || node.topology && !fieldContentStrokes(node).includes(other))continue;
    if(match)found.add(node);else pending.push(other);
  }
  for(const other of pending){
    const node=index.owner.get(other);
    if(!found.has(node) && shouldMerge(other,s,config))found.add(node);
  }
  // Padded overlap is measured before blocking. Grid occupancy is a superset,
  // so only ambiguous hits need an exact second check against smoothed ink.
  const fresh=d.computeNodeCells({strokes:[s],bbox:s.bbox},{applyBlocking:false,wetCluster:true});
  const candidates=new Set(found);
  for(const key of dilateCellSet(fresh,2*radius)){
    for(const id of d.grid.cells.get(key)||[]){
      const node=d.nodeIndex.get(id);
      if(node && samePaperRegion(node,s,d.canvas))candidates.add(node);
    }
  }
  const mark=!found.size && isFieldMark(s,size);
  if(!mark && candidates.size===found.size && found.size<=1)return [...found];
  const padded=dilateCellSet(fresh,radius);
  const overlap=new Map();
  for(const node of candidates){
    const strokes=fieldContentStrokes(node).filter(item=>!!item.sketch===!!s.sketch);
    if(!strokes.length)continue;
    const source=strokes.length===node.strokes.length?node:{strokes,bbox:bboxOfStrokes(strokes)};
    const cells=d.growingCells?.get(node);
    const smooth=cells?.smooth && cells.vdb===node.vdb && !d.barrierCells.size && marginX(d.canvas)===null ? cells.smooth :
      d.computeNodeCells(source,{applyBlocking:false});
    let order=0;
    for(const cell of padded){
      const [x,y]=parseCellKey(cell);
      let hit=false,blocked=false;
      for(let i=-radius;i<=radius;i++)for(let j=-radius;j<=radius;j++){
        const near=cellKey(x+i,y+j);
        if(smooth.has(near))hit=true;
        if(!s.sketch&&d.barrierCells.has(near))blocked=true;
      }
      if(hit&&!blocked){found.add(node);overlap.set(node,order);break;}
      order++;
    }
  }
  if(mark && !found.size)for(const owner of markOwners(d,s,fresh))return [owner];
  // Match the full pass: padded contacts in raster order, then proximity
  // contacts in document order. The first protected owner blocks later ones.
  return [...found].sort((a,b)=>(overlap.get(a)??Infinity)-(overlap.get(b)??Infinity) ||
    index.offsets.get(a)-index.offsets.get(b));
}

function updateEnclosures(d,node,created,removed) {
  const cache=d._ellipseGroups;
  if(!cache)return;
  const {saved,mixed,boxes}=cache;
  for(const old of removed||[]){
    const group=saved.byFirst.get(old.strokes.find(s=>!s.sketch));
    if(group)saved.remove(group);
    if(boxes.has(old)){mixed.remove(old);boxes.delete(old);}
  }
  if(node.strokes.some(s=>s.sketch) && (node.topology || node.strokes.some(s=>!s.sketch))){
    const cells=d.computeNodeCells(node,{applyBarriers:false,applyEllipseClip:false});
    if(boxes.has(node))mixed.remove(node);
    boxes.set(node,require('./content-index').groupBounds({strokes:node.strokes,vdb:{cellSize:d.cellSize,cells:cellPairs(cells)}}));
    mixed.add(node);
  }
  if(!removed && node.strokes.at(-1).sketch)return;
  const groups=d.getEllipseContentGroups([],[node]);
  if(!groups.length)return;
  const first=groups[0].strokes[0];
  if(created || !saved.byFirst.has(first))require('./cooperative').drain(saved.populate(groups));
  else {
    const group=saved.byFirst.get(first);
    const additions=removed?groups[0].strokes:[node.strokes.at(-1)];
    for(const {ellipseId:owner} of additions)if(owner){
      const list=saved.owned.get(owner)||[];
      if(!list.includes(group))list.push(group);
      saved.owned.set(owner,list);
    }
    group.strokes=groups[0].strokes;
    saved.relocate(group,groups[0].vdb);
  }
  saved.wake([saved.byFirst.get(first)]);
}

// Evaluate the edges from the new stroke in the same order as mergeFieldSteps.
// A third field must be allowed to join every member already chosen. Only
// after resolving the edges does document order determine the surviving ID.
function joinedFields(adjacent,index,separations) {
  if(adjacent.length<2)return adjacent;
  const group=[adjacent[0]];
  for(let i=1;i<adjacent.length;i++)if(canAutoMerge(group,adjacent[i],separations))group.push(adjacent[i]);
  return group.sort((a,b)=>index.offsets.get(a)-index.offsets.get(b));
}

function joinFields(d,index,group,incoming,retain) {
  const [primary,...removed]=group,ids=new Set(group.map(n=>n.id));
  const idMap=new Map(removed.map(n=>[n.id,primary.id]));
  const dependents=index.dependents(ids);
  for(const node of group)dependents.delete(node);
  for(const node of [...group,...dependents]){
    retain(node);
    index.indexReferences(node,index.references,true);
  }
  const all=group.concat(incoming),strokes=all.flatMap(n=>n.strokes);
  const topology=inheritTopology(all,d.cellSize,d);
  const merged={id:primary.id,kind:all.some(n=>n.kind==='text')?'text':'drawing',strokes,
    bbox:bboxOfStrokes(strokes),createdAt:Math.min(...all.map(n=>n.createdAt??Date.now())),
    ...summarizeCluster(strokes,d.mergeOptions)};
  if(marginX(d.canvas)!==null)merged.paperRegion=paperRegion(primary,d.canvas);
  if(topology)merged.topology=topology;
  for(const key of Object.keys(primary))if(!Object.hasOwn(merged,key))delete primary[key];
  Object.assign(primary,merged);
  const changed=[primary,...dependents];
  require('./retained-content').remapMergedFields(changed,idMap,ids);
  for(const node of changed)index.indexReferences(node);
  for(const node of removed){d.grid.unregisterOwner(node.id);d.nodeIndex.delete(node.id);}
  index.absorb(primary,removed);
  d.growingCells?.delete(primary);
  return removed;
}

// Re-fitting the owner's lines invalidates individual line targets, including
// ones inside a paperclip part. Keep the reference to the field itself.
function hasLineTarget(node,id) {
  return node.targetNodeId===id && node.targetLineId!==null ||
    node.topology?.parts.some(part=>hasLineTarget(part.descriptor,id));
}

function refreshLineTargets(index,node,retain) {
  const affected=[];
  for(const other of index.dependents([node.id]))if(hasLineTarget(other,node.id)){
    retain(other);affected.push(other);
  }
  if(affected.length)require('./retained-content').editNodeReferences(affected,item=>{
    if(item.targetNodeId===node.id)item.targetLineId=null;
  });
}

// Called inside the contact transaction. No yield is permitted between
// moving the owner, indexing its new surface and recording the undo patch.
function publish(d,stroke,retain=()=>{},promote=()=>{}) {
  const index=d.content;
  if(!stroke.primitive&&!stroke.sketch&&!stroke.preserveInk&&!stroke.manualTransform&&!stroke.writingText)
    stroke.recognitionPending=true;
  const adjacent=isFieldContent(stroke)?neighbours(d,stroke,index):[];
  const group=joinedFields(adjacent,index,d.separations),target=group[0],multiple=group.length>1;
  if(stroke.primitive==='wave' && target){
    const anchor=require('./tools/field-topology').waveTargetStroke(stroke,fieldContentStrokes(target),d.cellSize,d);
    if(anchor)stroke.waveTargetStrokeId=anchor.id;
  }
  // A protected owner may absorb fresh handwriting. Use the same part
  // selection as the batch merge, without re-clustering unrelated fields.
  const composite=target && (target.topology || target.autoMergeLocked || target.primitive ||
    stroke.primitive || target.strokes.some(s=>s.primitive || !!s.sketch!==!!stroke.sketch));
  const incoming=(multiple || composite) && descriptor(d,stroke);
  const complex=target && (d.contentReserves.some(r=>multiple ? require('./content-index').ContentIndex.dependents(r.nodes||[],group.map(n=>n.id)).size :
      r.nodes?.some(n=>hasLineTarget(n,target.id))) || (multiple || composite) && (
    !d.canUpdateFields(group) || !canAutoMerge(group,incoming,d.separations,new Set([incoming.id])) ||
    multiple && group.some(n=>n.strokes.some(s=>index.direct.get(s.id)?.length!==1)))) ||
    stroke.primitive==='arrow' || d.wetStrokes.at(-1)!==stroke;
  if(complex)promote();
  const raster=d.grid.ownerLookup.get(stroke.id);
  const node=complex||!target?incoming||descriptor(d,stroke):target;
  const created=node!==target;
  const oldVdb=node.vdb,oldBox=node.bbox,oldMode=node.renderMode;
  let removed;
  if(!complex && multiple)removed=joinFields(d,index,group,incoming,retain);
  else if(!complex){
    retain(node,created);
    // retain() consults d.content for history offsets. Finish those lookups
    // before popping the wet stroke makes the index temporarily incomplete.
    if(!created)refreshLineTargets(index,node,retain);
  }
  if(d.wetStrokes.at(-1)===stroke)d.wetStrokes.pop();
  else d.wetStrokes.splice(d.wetStrokes.indexOf(stroke),1);
  d.wetIndex.delete(stroke.id);d.grid.unregisterOwner(stroke.id);
  d.wetComponents=d.wetFieldCache=null;
  if(complex){
    d.addNode(node);
    d.mergeContentNodesByFieldOverlap({...d.mergeOptions,newNodeIds:new Set([node.id])});
    return null;
  }
  let delta;
  if(created){d.nodes.push(node);d.nodeIndex.set(node.id,node);}
  else if(!removed){
    const topology=composite && inheritTopology([node,incoming],d.cellSize,d);
    if((!composite || node.topology && !stroke.primitive) && d.smoothingCells<=8 && d.blockingMaxGapCells<=48 &&
        (!index.byPrimitive.has('ellipse') || d.canExtendPastEllipses(node,stroke)))
      delta=extendField(d,node,stroke,raster,topology);
    const kind=node.kind==='text'||!stroke.primitive?'text':'drawing';
    const createdAt=Math.min(node.createdAt??stroke.createdAt,stroke.createdAt);
    const strokes=node.strokes.concat(stroke),bbox=bboxOfStrokes([node,stroke]);
    const merged={id:node.id,kind,strokes,bbox,createdAt,...summarizeCluster(strokes,d.mergeOptions)};
    if(marginX(d.canvas)!==null)merged.paperRegion=paperRegion(node,d.canvas);
    if(topology)merged.topology=topology;
    if(node.autoMergeLocked)merged.autoMergeLocked=true;
    if(!topology && (node.targetNodeId || node.fromNodeId || node.toNodeId || node.groupedNodeIds || node.enclosedNodeIds))index.references=null;
    // The incoming ink has no OCR result. As in mergeFieldSteps a mixed
    // group drops recognition and both explicit render modes.
    for(const key of Object.keys(node))if(key!=='vdb' && !Object.hasOwn(merged,key))delete node[key];
    Object.assign(node,merged);
    if(delta)delta.cache.strokes=node.strokes;
  }
  const previous=index.publish(stroke,node);
  if(isFieldBarrier(stroke)){
    d.rebuildIndexesAndGrid();return null;
  }
  const cells=delta?.occupied || d.computeNodeCells(node);
  if(delta)node.vdb=delta.cache.vdb;
  else {
    const paddingCells=d.fieldPadding(node.strokes);
    node.vdb={cellSize:d.cellSize,paddingCells,cells:cellPairs(cells),
      boundary:cellPairs(extractBoundary(d.nodeBoundaryCells(node,cells,paddingCells)))};
    if(!created)d.grid.unregisterOwner(node.id);
  }
  d.nodeFieldCache.delete(node);
  d.grid.registerCells(node.id,cells);
  d.orderGridOwners(cells,index);
  updateEnclosures(d,node,created,removed);
  return {node,created,stroke,cells,previous,removed,oldVdb,oldBox,oldMode,
    surface:delta?'delta':'replace',boundaryAdded:delta?.plus,boundaryRemoved:delta?.minus};
}

function* publishLegacy(d) {
  // Use the ordinary batch clusterer on import, without the formatting pass.
  // This preserves source paths, drafts and captured recognition preferences.
  const pending=d.wetStrokes.slice(), ids=new Set();
  if(!pending.length)return;
  const groups=yield* require('./clustering').clusterSteps(pending.filter(s=>!s.primitive),{
    xRadiusFast:d.mergeOptions.bridgeXRadiusPx,xRadiusSlow:d.mergeOptions.bridgeXRadiusSlowPx,
    yRadius:d.mergeOptions.bridgeYRadiusPx,fastTimeGapMs:d.mergeOptions.bridgeTimeGapMs,
    grid:d.grid,barrierCells:d.barrierCells,canvas:d.canvas,cellSize:d.cellSize});
  for(const stroke of pending)if(stroke.primitive)groups.push([stroke]);
  for(const strokes of groups){
    const node=descriptor(d,strokes[0]);
    for(const s of strokes)if(!s.primitive&&!s.sketch&&!s.manualTransform&&!s.preserveInk&&!s.writingText)s.recognitionPending=true;
    if(strokes.length>1)Object.assign(node,{strokes,bbox:bboxOfStrokes(strokes)},summarizeCluster(strokes,d.mergeOptions));
    ids.add(node.id);d.nodes.push(node);yield;
  }
  d.wetStrokes=[];
  yield* d.rebuildGridSteps();
  yield* d.mergeFieldSteps({...d.mergeOptions,newNodeIds:ids});
}

// Only the private worker document uses the recognizers' transient wet list.
// Remove each eligible path from its owner while it is being fitted. Group
// results by original field, preserving order and identity even when several
// source paths collapse to one glyph. Cancelled workers discard this document.
function* recognizeFields(engine,options) {
  const d=engine.document, index=yield* d.contentSteps();
  const pending=new Set(index.pending);
  engine.lastSymbolChange=0;
  if(!pending.size)return 0;
  const owners=new Map(), retained=[], originals=d.nodes;
  const {pruneTopology,remapNodeReferences}=require('./tools/field-topology');
  const partial=(node,strokes)=>{
    const part={...node,strokes,bbox:bboxOfStrokes(strokes)};
    pruneTopology(part);
    return part;
  };
  for(const node of originals){
    const keep=[];
    for(const s of node.strokes){
      if(pending.has(s))owners.set(s.id,node);
      else keep.push(s);
    }
    if(keep.length)retained.push(keep.length===node.strokes.length?node:partial(node,keep));
    if(retained.length%64===0)yield;
  }
  d.nodes=retained;
  d.wetStrokes=[...pending].sort((a,b)=>a.createdAt-b.createdAt);
  yield* d.rebuildGridSteps();
  engine.deferredBulletIds=new Set();
  engine.recentGestureStrokes=[];
  if(engine.options.automaticFormatting!==false)yield* engine.preparePrimitiveSteps(options);
  const replacements=new Map(), remap=new Map(), extra=[];
  for(const s of d.wetStrokes){
    const owner=owners.get(s.id);
    if(!s.primitive && !s.preserveInk && !s.manualTransform && (!options.final || engine.deferredBulletIds.has(s.id)))
      s.recognitionPending=true;
    else delete s.recognitionPending;
    if(!owner){extra.push(descriptor(d,s));continue;}
    replacements.set(s.id,s);
    for(const source of s.symbol?.originalStrokes || s.originalStrokes || []){
      const prior=owners.get(source.id);
      if(prior && prior!==owner)remap.set(prior.id,owner.id);
    }
  }
  const remaining=new Map(d.nodes.map(node=>[node.id,node])), next=[], newFields=new Set();
  let structural=false;
  for(const node of originals){
    const rest=remaining.get(node.id);
    // An assembly can finish in a retained shape, taking the incoming ID.
    // Only the actual pending objects were detached for replay. Treating the
    // updated shape as pending too would discard it along with the donor.
    if(!node.strokes.some(s=>pending.has(s))){if(rest)next.push(rest);continue;}
    const raw=[],fitted=[];
    for(const s of node.strokes){
      const result=pending.has(s)?replacements.get(s.id):s;
      if(!result){structural=true;continue;}
      if(result.primitive && pending.has(s)){fitted.push(result);structural=true;}
      else raw.push(result);
    }
    if(raw.length){
      const part=raw.length===node.strokes.length?{...node,strokes:raw}:partial(node,raw);
      if(raw.length!==node.strokes.length && !part.topology)Object.assign(part,summarizeCluster(raw,d.mergeOptions));
      next.push(part);remap.delete(node.id);
    }
    for(const [i,s] of fitted.entries()){
      const field=descriptor(d,s);
      if(!i && !raw.length){field.id=node.id;remap.delete(node.id);}
      else newFields.add(field.id);
      next.push(field);
    }
    yield;
  }
  d.nodes=next.concat(extra);
  d.wetStrokes=[];
  if(remap.size)remapNodeReferences(require('./retained-content').retainedNodes(d),remap);
  yield* d.rebuildGridSteps();
  if(structural||extra.length)yield* d.mergeFieldSteps({...d.mergeOptions,newNodeIds:newFields});
  return Number(structural||extra.length>0);
}

module.exports={publish,publishLegacy,primeField,recognizeFields};
