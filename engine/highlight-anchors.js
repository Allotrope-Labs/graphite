const { createId } = require("./geometry");
const { inkSources } = require("./ink-sources");
const { strokeIdentityIds } = require("./stroke-identity");
const { distanceToPath } = require("./tools/geometry");
const { HIGHLIGHT_NIB, IDENTITY, nibPolygon, pointAt, polygonsBounds, polygonsIntersect } = require("./highlight-geometry");

// Index only lineage, never current overlap. In particular a free fragment has
// no lookup key, so writing later cannot silently capture it.
function sourceIndex(document) {
  const byId = new Map();
  const add = (stroke,placement,node = null) => {
    for (const id of strokeIdentityIds(stroke)) {
      const owners = byId.get(id) || [];
      owners.push({ stroke,node,placement }); byId.set(id,owners);
    }
  };
  for (const stroke of document.wetStrokes) add(stroke,{ kind:"active" });
  for (const node of document.nodes) for (const stroke of node.strokes) add(stroke,{ kind:"active" },node);
  for (const reserve of document.contentReserves || []) {
    const placement = { kind:"reserve",reserveId:reserve.id };
    for (const stroke of reserve.wetStrokes) add(stroke,placement);
    for (const node of reserve.nodes) for (const stroke of node.strokes) add(stroke,placement,node);
  }
  return byId;
}

function resolveAnchor(fragment,index) {
  if (!fragment.anchor) return [];
  return [...new Set(fragment.anchor.strokeIds.flatMap(id => index.get(id) || []))];
}

function reconcileHighlights(document) {
  if (!document.highlights?.length) return false;
  const index = sourceIndex(document); let changed = false;
  const next = document.highlights.map(mark => {
    let markChanged = false;
    const fragments = mark.fragments.map(fragment => {
      if (!fragment.anchor) return fragment;
      const owners = resolveAnchor(fragment,index);
      const placement = owners.find(owner => owner.placement.kind === "active")?.placement || owners[0]?.placement;
      if (placement && placement.kind === fragment.placement.kind && placement.reserveId === fragment.placement.reserveId) return fragment;
      changed = markChanged = true;
      // Matrices already describe world coordinates. Losing an owner leaves
      // those coordinates intact and permanently drops the anchor.
      return Object.freeze({ ...fragment, anchor:placement ? fragment.anchor : null,
        placement:Object.freeze(placement || { kind:"active" }) });
    });
    return markChanged ? Object.freeze({ ...mark,fragments:Object.freeze(fragments) }) : mark;
  });
  if (changed) { document.highlights = next; document.highlightRevision = (document.highlightRevision || 0)+1; }
  return changed;
}

function ownershipFields(document, sketch = false) {
  const fields = document.nodes.map(node => ({ node,strokes:node.strokes,bbox:node.bbox,cells:node.vdb?.cells,size:node.vdb?.cellSize,
    primitive:node.primitive,ellipse:node.ellipse }))
    .concat(document.wetStrokes.map(stroke => ({ strokes:[stroke],bbox:stroke.bbox,primitive:stroke.primitive,ellipse:stroke.ellipse })));
  return fields.flatMap(field => {
    const strokes = field.strokes.filter(stroke => !!stroke.sketch === sketch);
    if (!strokes.length) return [];
    if (strokes.length !== field.strokes.length) {
      // Don't attach through the opposite side of a manually clipped field.
      field = { ...field, strokes, cells: null };
    }
    let box = field.bbox && {...field.bbox};
    for (const [x,y] of field.cells || []) {
      if (!box) box = {minX:x*field.size,minY:y*field.size,maxX:(x+1)*field.size,maxY:(y+1)*field.size};
      else { box.minX=Math.min(box.minX,x*field.size);box.minY=Math.min(box.minY,y*field.size);
        box.maxX=Math.max(box.maxX,(x+1)*field.size);box.maxY=Math.max(box.maxY,(y+1)*field.size); }
    }
    return {...field,coverageBox:box,leaves:inkSources(field.strokes)};
  });
}

function footprintTouchesField(polygon,field) {
  const box = polygonsBounds([polygon]), target = field.coverageBox || field.bbox;
  if (target && (box.maxX < target.minX || box.minX > target.maxX || box.maxY < target.minY || box.minY > target.maxY)) return false;
  if (["rectangle","ellipse"].includes(field.primitive)) {
    const {containsStroke} = require("./tools/geometry");
    if (containsStroke(field,{points:polygon})) return true;
  }
  if (field.cells?.length) {
    const size = field.size;
    for (const [x,y] of field.cells) {
      const left = x*size, top = y*size;
      if (left > box.maxX || left+size < box.minX || top > box.maxY || top+size < box.minY) continue;
      if (polygonsIntersect(polygon,[{x:left,y:top},{x:left+size,y:top},{x:left+size,y:top+size},{x:left,y:top+size}])) return true;
    }
    return false;
  }
  const { pathTouchesPolygons } = require("./highlight-geometry");
  return field.strokes.some(stroke => pathTouchesPolygons(stroke.points,[polygon]));
}

function anchorAt(point,nib,fields) {
  const polygon = nibPolygon(point,nib); let closest = null;
  for (const field of typeof fields.query === "function" ? fields.query(polygonsBounds([polygon])) : fields) {
    if (!footprintTouchesField(polygon,field)) continue;
    for (const leaf of field.leaves) {
      const distance = distanceToPath(point,leaf.points);
      if (!closest || distance < closest.distance || distance === closest.distance && leaf.id < closest.leaf.id) closest = { leaf,distance };
    }
  }
  return closest ? Object.freeze({ kind:"source",strokeIds:Object.freeze(strokeIdentityIds(closest.leaf)) }) : null;
}

function fragmentHighlight(points,document,nib = HIGHLIGHT_NIB) {
  return require("./cooperative").drain(fragmentHighlightSteps(points,document,nib));
}

function* fragmentHighlightSteps(points,document,nib = HIGHLIGHT_NIB, sketch = false) {
  const fields = ownershipFields(document, sketch), runs = [];
  // A bounded broad phase keeps a long marker independent of distant fields.
  const size = Math.max(64,document.cellSize*4), buckets = new Map(), overflow = [];
  const range = box => [Math.floor(box.minX/size),Math.floor(box.minY/size),Math.floor(box.maxX/size),Math.floor(box.maxY/size)];
  for (const field of fields) {
    const box = field.coverageBox;if (!box) continue;
    const [x,y,right,bottom] = range(box);
    if ((right-x+1)*(bottom-y+1)>2048) {overflow.push(field);continue;}
    for (let cx=x;cx<=right;cx++) for (let cy=y;cy<=bottom;cy++) {
      const key=`${cx},${cy}`;if (!buckets.has(key)) buckets.set(key,[]);buckets.get(key).push(field);
    }
    yield;
  }
  fields.query = box => {
    const found = new Set(overflow), [x,y,right,bottom] = range(box);
    for (let cx=x;cx<=right;cx++) for (let cy=y;cy<=bottom;cy++) for (const field of buckets.get(`${cx},${cy}`) || []) found.add(field);
    return found;
  };
  const key = anchor => anchor?.strokeIds.join("\0") || "";
  const append = (from,to,anchor) => {
    const previous = runs.at(-1);
    if (previous && previous.interval[1] === from && key(previous.anchor) === key(anchor)) previous.interval[1] = to;
    else runs.push({ interval:[from,to],anchor });
  };
  if (!fields.length) return [Object.freeze({id:createId("highlight-fragment"),interval:Object.freeze([0,points.length-1]),anchor:null,
    transform:IDENTITY,placement:Object.freeze({kind:"active"})})];
  let work = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[i+1];
    if (!b || b.move) {
      // Adjacent sweeps already own their endpoints. Only an isolated subpath
      // needs a tap footprint; a free duplicate would remain after its owner moves.
      if (!i || a.move) append(i,i,anchorAt(a,nib,fields));
      continue;
    }
    // Ownership may split at sub-sample positions; coverage stays exact because
    // fragments retain intervals on the original straight sweep.
    const count = Math.max(1,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/Math.max(1,Math.min(nib.width,nib.height)/2)));
    for (let step = 0; step < count; step++) {
      append(i+step/count,i+(step+1)/count,anchorAt(pointAt(points,i+(step+.5)/count),nib,fields));
      if (++work%64===0) yield;
    }
  }
  return runs.map(run => Object.freeze({ id:createId("highlight-fragment"),interval:Object.freeze(run.interval),anchor:run.anchor,
    transform:IDENTITY,placement:Object.freeze({kind:"active"}) }));
}

function ownedFragmentIds(highlights,selectedIds,index) {
  const selected = new Set(selectedIds), result = new Set();
  for (const mark of highlights) for (const fragment of mark.fragments) {
    if (!fragment.anchor) continue;
    const matches = fragment.anchor.strokeIds.some(id => selected.has(id)) || index && resolveAnchor(fragment,index)
      .some(owner => strokeIdentityIds(owner.stroke).some(id => selected.has(id)));
    if (matches) result.add(fragment.id);
  }
  return result;
}

module.exports = { sourceIndex,resolveAnchor,reconcileHighlights,fragmentHighlight,fragmentHighlightSteps,ownedFragmentIds,anchorAt,footprintTouchesField };
