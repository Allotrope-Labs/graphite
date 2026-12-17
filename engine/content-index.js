const { strokeIdentityIds } = require('./stroke-identity');
const { StrokeSpatialIndex, visualInk } = require('./stroke-selection');
const { drain } = require('./cooperative');

function append(map, key, value) {
  let values = map.get(key);
  if (!values) map.set(key, values = []);
  values.push(value);
}

function collect(map, ids, rank) {
  const found = new Set();
  for (const id of ids || []) for (const item of map.get(id) || []) found.add(item);
  return [...found].sort((a,b) => rank.get(a) - rank.get(b));
}

// The active document orders wet ink before all saved fields. Separate rank
// ranges allow pen-up to insert into the middle without renumbering the page.
class ContentIndex {
  constructor(wet, nodes, defer = false) {
    this.wet = wet;
    this.nodes = nodes;
    this.nodeCount = nodes.length;
    // Saved fields keep their order across wet appends and local growth. Keep
    // the IDs detached so a deferred grid snapshot survives edits to nodes.
    this.nodeIds = [];
    this.ellipseOffsets = new Map();
    this.wetCount = 0;
    this.direct = new Map();
    this.aliases = new Map();
    this.rank = new Map();
    this.owner = new Map();
    this.byPrimitive = new Map();
    this.metadata = new WeakMap();
    this.lastSavedTime = -Infinity;
    this.latestSavedInk = null;
    this.savedContacts = [];
    if (!defer) drain(this.populate());
  }
  static *build(wet,nodes) {
    return yield* new ContentIndex(wet,nodes,true).populate();
  }
  *populate() {
    for (const stroke of this.wet) {
      this.add(stroke);
      if (this.wetCount%128===0) yield;
    }
    for (const node of this.nodes) {
      const offset = this.nodeIds.length;
      this.nodeIds.push(node.id);
      for (const stroke of node.strokes) {
        this.add(stroke, node);
        if (stroke.primitive === 'ellipse') this.ellipseOffsets.set(node, offset);
        this.lastSavedTime = Math.max(this.lastSavedTime,stroke.createdAt);
        if (!stroke.sketch && (!this.latestSavedInk || stroke.createdAt>this.latestSavedInk.createdAt)) this.latestSavedInk=stroke;
        // The two newest source contacts suffice when every saved item predates
        // the input and bounds its source times. Imported exceptions use a scan.
        if (this.savedContacts) {
          const sources=stroke.originalStrokes;
          for (let i=sources ? Math.max(0,sources.length-2) : -1; i<(sources?.length || 0); i++) {
            const time=i<0 ? stroke.createdAt : sources[i].createdAt;
            if (!Number.isFinite(time) || time>stroke.createdAt) { this.savedContacts=null; break; }
            const list=this.savedContacts;
            if (list.length===2 && time<list[0].time) continue;
            const contact={item:stroke,offset:i,time};
            if (list.length && time<list.at(-1).time) list.splice(list.length-1,0,contact);
            else list.push(contact);
            if (list.length>2) list.shift();
          }
        }
        if (this.rank.size%128===0) yield;
      }
    }
    return this;
  }
  valid(document) {
    return this.wet === document.wetStrokes && this.wetCount === this.wet.length &&
      this.nodes === document.nodes && this.nodeCount === this.nodes.length;
  }
  add(stroke, node) {
    if (node) this.owner.set(stroke, node);
    this.rank.set(stroke, node ? this.rank.size : this.wetCount++ - 2 ** 32);
    append(this.direct, stroke.id, stroke);
    for (const id of strokeIdentityIds(stroke)) append(this.aliases, id, stroke);
    if (stroke.primitive) append(this.byPrimitive, stroke.primitive, stroke);
    this.spatial?.add(stroke);
  }
  find(id) { return this.resolve([id], true)[0]; }
  latestInkAt(time) {
    let last=null;
    const visit=item=>{
      if (!item.sketch && item.createdAt<=time && (!last || item.createdAt>last.createdAt)) last=item;
    };
    for (const item of this.wet) visit(item);
    if (time>=this.lastSavedTime) {
      if (this.latestSavedInk) visit(this.latestSavedInk);
    } else for (const node of this.nodes) for (const item of node.strokes) visit(item);
    return last;
  }
  resolve(ids, exact = false) { return collect(exact ? this.direct : this.aliases, ids, this.rank); }
  primitives(kind) { return collect(this.byPrimitive, [kind], this.rank); }
  prepareSpatial() {
    return this.spatial || drain(this.spatialSteps());
  }
  *spatialSteps() {
    if (this.spatial) return this.spatial;
    // Both source bounds (writing) and displayed ink (symbols and arrows)
    // must survive the broad phase. Callers perform the exact narrow test.
    const spatial = new StrokeSpatialIndex([], 128, stroke => {
      const a = stroke.bbox, b = visualInk(stroke).bbox;
      if (!a) return b;
      return {minX:Math.min(a.minX,b.minX),minY:Math.min(a.minY,b.minY),
        maxX:Math.max(a.maxX,b.maxX),maxY:Math.max(a.maxY,b.maxY)};
    });
    let count=0;
    for (const stroke of this.rank.keys()) {
      spatial.add(stroke);
      if (++count%128===0) yield;
    }
    return this.spatial=spatial;
  }
  query(box, padding = 0) {
    return this.prepareSpatial().query(box,padding).sort((a,b) => this.rank.get(a) - this.rank.get(b));
  }
  groups(stroke, groups, field = 'strokeIds') {
    let index = this.metadata.get(groups);
    if (!index || index.field !== field || index.size !== groups.length) {
      index = { field, size:groups.length, rank:new Map(), aliases:new Map() };
      groups.forEach((group,i) => {
        index.rank.set(group,i);
        for (const id of group[field]) append(index.aliases,id,group);
      });
      this.metadata.set(groups,index);
    }
    return collect(index.aliases,strokeIdentityIds(stroke),index.rank);
  }
  static dependents(nodes, ids) {
    const requested = new Set(ids), result = new Set();
    const matches = item => requested.has(item.targetNodeId) || requested.has(item.fromNodeId) || requested.has(item.toNodeId) ||
      item.groupedNodeIds?.some(id=>requested.has(id)) || item.enclosedNodeIds?.some(id=>requested.has(id)) ||
      item.topology?.parts.some(part=>matches(part.descriptor));
    for (const node of nodes) if (matches(node)) result.add(node);
    return result;
  }
  *referenceSteps() {
    if (this.references) return this.references;
    const refs = new Map();
    const visit = (item,node) => {
      for (const id of [item.targetNodeId,item.fromNodeId,item.toNodeId,
        ...item.groupedNodeIds || [],...item.enclosedNodeIds || []]) if (id) append(refs,id,node);
      for (const part of item.topology?.parts || []) visit(part.descriptor,node);
    };
    for (let i=0;i<this.nodes.length;i++) {
      visit(this.nodes[i],this.nodes[i]);
      if (i%128===127) yield;
    }
    return this.references=refs;
  }
  dependents(ids) {
    const refs = this.references || drain(this.referenceSteps());
    return new Set([...ids].flatMap(id => refs.get(id) || []));
  }
}

function enclosureBounds(stroke) {
  const base = stroke.ellipseBase || stroke.ellipse;
  const r = Math.max(base.rx,base.ry) * 1.000001;
  const box = { minX:base.cx-r, maxX:base.cx+r, minY:base.cy-r, maxY:base.cy+r };
  for (const {x,y} of stroke.originalStrokes?.[0]?.points || []) include(box,x,y);
  return box;
}

function include(box,x,y) {
  box.minX = Math.min(box.minX,x); box.maxX = Math.max(box.maxX,x);
  box.minY = Math.min(box.minY,y); box.maxY = Math.max(box.maxY,y);
}

function groupBounds(group) {
  const box = {minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
  for (const stroke of group.strokes) {
    const b=visualInk(stroke).bbox;
    include(box,b.minX,b.minY); include(box,b.maxX,b.maxY);
  }
  const size=group.vdb.cellSize;
  for (const [x,y] of group.vdb.cells) {
    include(box,x*size,y*size); include(box,(x+1)*size,(y+1)*size);
  }
  return box;
}

function overlaps(a,b) {
  return a.minX<=b.maxX && a.maxX>=b.minX && a.minY<=b.maxY && a.maxY>=b.minY;
}

// The VDB of a group can extend beyond all its paths. Index both extents and
// explicitly bound ink, including ink which has left its original enclosure.
class EllipseGroups {
  constructor(groups) {
    this.owned = new Map();
    this.memberships = new Map();
    this.rank = new Map();
    const boxes = this.boxes = new Map();
    this.spatial = new StrokeSpatialIndex([],128,group => boxes.get(group));
    if (groups) drain(this.populate(groups));
  }
  static *build(groups) {
    return yield* new EllipseGroups().populate(groups);
  }
  *populate(groups) {
    for (const group of groups) {
      this.rank.set(group,this.rank.size);
      for (const stroke of group.strokes) {
        if (stroke.ellipse) append(this.memberships,stroke,group);
        if (stroke.ellipseId) append(this.owned,stroke.ellipseId,group);
      }
      this.boxes.set(group,groupBounds(group));
      this.spatial.add(group);
      if (this.rank.size%32===0) yield;
    }
    return this;
  }
  relocate(group, vdb) {
    const previous=this.boxes.get(group);
    group.vdb=vdb;
    this.boxes.set(group,groupBounds(group));
    this.spatial.relocate(group,previous);
  }
  wake(groups) {
    if (!this.settled) return;
    for (const stroke of this.memberships.keys()) {
      if (!this.settled.has(stroke)) continue;
      const box=enclosureBounds(stroke);
      if (groups.some(group=>overlaps(box,this.boxes.get(group)) || group.strokes.some(s=>s.ellipseId===stroke.id)))
        this.settled.delete(stroke);
    }
  }
  affected(stroke,grown) {
    const box=enclosureBounds(stroke);
    for (const other of grown) {
      if (other.ellipseId===stroke.id || overlaps(box,visualInk(other).bbox)) return true;
      for (const group of this.memberships.get(other) || []) if (overlaps(box,this.boxes.get(group))) return true;
    }
    return false;
  }
  query(stroke, grown) {
    const box = enclosureBounds(stroke);
    const found = new Set(this.spatial.query(box));
    for (const group of this.owned.get(stroke.id) || []) found.add(group);
    // The index still covers the old paths, siblings and VDB. Only a newly
    // overlapping path can introduce another group during the same pass.
    for (const item of grown) {
      const groups = this.memberships.get(item);
      if (groups && overlaps(box, visualInk(item).bbox)) for (const group of groups) found.add(group);
    }
    return [...found].sort((a,b)=>this.rank.get(a)-this.rank.get(b));
  }
}

module.exports = { ContentIndex, EllipseGroups, groupBounds };
