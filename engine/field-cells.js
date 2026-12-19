const {cellKey, parseCellKey, dilateCellSet, extractBoundary, fillLCorners, bboxOfStrokes,
  bridgeCellRuns, rasterizeStroke} = require('./geometry');
const {marginCell, paperRegion} = require('./paper');
const {splitByPart} = require('./tools/field-topology');
const {isFieldBarrier}=require('./field-policy');

// A pen append is monotone up to clipping. Maintain each intermediate set
// separately: cells made by a bridge must not feed the same pass a second time.
function insert(target, keys) {
  const added = new Set();
  for (const key of keys) if (!target.has(key)) { target.add(key); added.add(key); }
  return added;
}

function closeAdded(cache, added, r) {
  if (!r) return insert(cache.smooth,added);
  const expanded=insert(cache.dilated,dilateCellSet(added,r));
  const result=new Set();
  next: for (const key of dilateCellSet(expanded,r)) {
    if (cache.smooth.has(key)) continue;
    const [x,y]=parseCellKey(key);
    for(let i=x-r;i<=x+r;i++)for(let j=y-r;j<=y+r;j++)
      if(!cache.dilated.has(cellKey(i,j)))continue next;
    cache.smooth.add(key);result.add(key);
  }
  return result;
}

const axes=[[1,0],[-1,0],[0,1],[0,-1]];
function blockAdded(source, added, pass, gap) {
  const corners=new Set(added);
  for(const key of added){
    const [x,y]=parseCellKey(key);
    for(const [dx,dy] of axes){
      const a=x+dx,b=y+dy,k=cellKey(a,b);
      if(!pass.corners.has(k) && (source.has(cellKey(a+dy,b+dx)) || source.has(cellKey(a-dy,b-dx))))corners.add(k);
    }
  }
  const seeds=insert(pass.corners,corners),bridged=new Set(seeds);
  for(const key of seeds){
    const [x,y]=parseCellKey(key);
    for(const [dx,dy] of axes)for(let distance=1;distance<=gap+1;distance++){
      if(!pass.corners.has(cellKey(x+dx*distance,y+dy*distance)))continue;
      for(let i=1;i<distance;i++)bridged.add(cellKey(x+dx*i,y+dy*i));
      break;
    }
  }
  return insert(pass.cells,bridged);
}

// VDB snapshots may still be in flight to a worker. Share untouched pairs,
// never splice the previous version or sort all the cells of a growing field.
function patchPairs(previous, added, removed = new Set()) {
  if (!added.size && !removed.size) return previous;
  const pairs=previous.slice();
  const at=([x,y])=>{
    let lo=0,hi=pairs.length;
    while(lo<hi){const mid=(lo+hi)>>>1,p=pairs[mid];
      if(p[1]<y || p[1]===y && p[0]<x)lo=mid+1;else hi=mid;}
    return lo;
  };
  for(const key of removed)pairs.splice(at(parseCellKey(key)),1);
  for(const key of added){const pair=parseCellKey(key);pairs.splice(at(pair),0,pair);}
  return pairs;
}

function seedPart(document,strokes,key) {
  const base=document.nodeCellCache.get(key);
  if(!base?.ink || !base.smoothed || base.references.length!==5+strokes.length*2 ||
      base.references[0]!==document.cellSize || base.references[1]!==document.smoothingCells ||
      base.references[2]!==document.blockingMaxGapCells || base.references[3] || !base.references[4] ||
      strokes.some((s,i)=>s.points!==base.references[5+i*2] || s.sketch!==base.references[6+i*2]))return null;
  const r=document.smoothingCells,gap=document.blockingMaxGapCells;
  const cache={ink:new Set(base.ink),smooth:new Set(base.smoothed),
    dilated:r?dilateCellSet(base.ink,r):null,passes:[]};
  let source=cache.smooth;
  if(gap)for(let i=0;i<2;i++){
    // A fixed point terminates the batch pass early. The next append still
    // needs two independently mutable stages, even if they start identical.
    const stage=base.stages?.[i] || base.stages?.at(-1);
    const corners=stage?new Set(stage.corners):fillLCorners(source);
    const cells=stage?new Set(stage.cells):bridgeCellRuns(corners,gap);
    cache.passes.push({corners,cells});source=cells;
  }
  return cache;
}

function seed(document,node) {
  const cache=node.topology ? {parts:new Map()} : seedPart(document,node.strokes,node);
  if(!cache)return null;
  const cells=document.grid.ownerLookup.get(node.id);
  if(!cells)return null;
  Object.assign(cache,{vdb:node.vdb,strokes:node.strokes,topology:node.topology,barriers:document.barrierCells,
    cellSize:document.cellSize,radius:document.smoothingCells,gap:document.blockingMaxGapCells});
  cache.padding=document.nodeBoundaryCells(node,cells,node.vdb.paddingCells);
  cache.boundary=extractBoundary(cache.padding);
  return cache;
}

function primeField(document,node) {
  if(node.primitive || node.strokes.length<32)return;
  const cache=seed(document,node);
  if(cache)(document.growingCells ||= new WeakMap()).set(node,cache);
}

// A monotone append to exactly one part can only add to the union. Testing
// against the union retains contributions of overlapping parts and bridges.
// Splits, layer changes and joins go through the complete calculation.
function growingPart(document,node,stroke,topology,cache) {
  const old=node.topology;
  if(!topology || !old || old.parts.length!==topology.parts.length || old.joins.length!==topology.joins.length ||
      marginCell(document.canvas)!==null || node.strokes.some(s=>!!s.sketch!==!!stroke.sketch))return null;
  let changed=-1;
  for(let i=0;i<old.parts.length;i++){
    const part=old.parts[i],next=topology.parts[i];
    if(part.id!==next.id || part.strokeIds.some((id,j)=>id!==next.strokeIds[j]))return null;
    if(next.strokeIds.length!==part.strokeIds.length){
      if(changed!==-1 || next.strokeIds.length!==part.strokeIds.length+1 || next.strokeIds.at(-1)!==stroke.id ||
        part.descriptor.primitive || isFieldBarrier(part.descriptor))return null;
      changed=i;
    }
  }
  if(changed===-1)return null;
  const part=old.parts[changed];
  let growth=cache.parts.get(part.id);
  if(!growth){
    const strokes=splitByPart(node.strokes,[part])[0];
    const field={...part.descriptor,strokes,bbox:bboxOfStrokes(strokes)};
    if(document.ellipseRefs?.length && !document.canExtendPastEllipses(field,stroke))return null;
    growth=seedPart(document,strokes,part);
    if(!growth){
      document.computeNodeCells(field,{},part);
      growth=seedPart(document,strokes,part);
    }
    if(!growth)return null;
    cache.parts.set(part.id,growth);
  }else if(document.ellipseRefs?.length)return null;
  cache.topology=topology;
  return growth;
}

function extendField(document,node,stroke,raster,topology) {
  const caches=document.growingCells ||= new WeakMap();
  let cache=caches.get(node);
  if(!cache || cache.vdb!==node.vdb || cache.strokes!==node.strokes || cache.barriers!==document.barrierCells ||
     cache.topology!==node.topology || cache.cellSize!==document.cellSize || cache.radius!==document.smoothingCells ||
     cache.gap!==document.blockingMaxGapCells)
    cache=seed(document,node);
  if(!cache)return null;
  const part=cache.parts ? growingPart(document,node,stroke,topology,cache) : cache;
  if(!part)return null;
  const ink=insert(part.ink,raster || rasterizeStroke(stroke.points,document.cellSize,stroke.sketch));
  let added=closeAdded(part,ink,document.smoothingCells),source=part.smooth;
  for(const pass of part.passes){
    added=blockAdded(source,added,pass,document.blockingMaxGapCells);source=pass.cells;
  }
  const edge=marginCell(document.canvas),left=paperRegion(node,document.canvas)==='body';
  const clipped=key=>edge!==null && (parseCellKey(key)[0]<edge)!==left;
  const owners=document.grid.ownerLookup.get(node.id),occupied=new Set();
  // Real ink can reclaim a previously clipped smoothed cell at the paper margin.
  for(const key of [...added,...ink])if(!owners.has(key) && (stroke.sketch || !document.barrierCells.has(key)) &&
      (part.ink.has(key)||!clipped(key)))occupied.add(key);
  const expanded=dilateCellSet(occupied,node.vdb.paddingCells);
  for(const key of expanded)if(!stroke.sketch&&document.barrierCells.has(key) ||
      clipped(key)&&!occupied.has(key)&&!owners.has(key))expanded.delete(key);
  const touched=insert(cache.padding,expanded),plus=new Set(),minus=new Set(),check=new Set(touched);
  for(const key of touched){const [x,y]=parseCellKey(key);for(const [dx,dy] of axes)check.add(cellKey(x+dx,y+dy));}
  for(const key of check){
    if(!cache.padding.has(key))continue;
    const [x,y]=parseCellKey(key);
    if(axes.some(([dx,dy])=>!cache.padding.has(cellKey(x+dx,y+dy)))){
      if(!cache.boundary.has(key)){cache.boundary.add(key);plus.add(key);}
    }else if(cache.boundary.delete(key))minus.add(key);
  }
  cache.vdb={...node.vdb,cells:patchPairs(node.vdb.cells,occupied),boundary:patchPairs(node.vdb.boundary,plus,minus)};
  caches.set(node,cache);
  return {cache,occupied,plus,minus};
}

module.exports={extendField,primeField};
