const { StrokeSpatialIndex, visualInk } = require('../engine/stroke-selection');
const { parseCellKey } = require('../engine/geometry');

function include(box, other) {
  if (!other) return;
  box.minX = Math.min(box.minX, other.minX); box.maxX = Math.max(box.maxX, other.maxX);
  box.minY = Math.min(box.minY, other.minY); box.maxY = Math.max(box.maxY, other.maxY);
}

// Keep the document order independent of bucket traversal and scroll direction.
// Bounds include ink, occupied cells, tethers, bindings and their targets.
class NodeViewport {
  constructor(document, defer = false) {
    this.document = document;
    this.order = new Map(); this.boxes = new Map(); this.pinned = [];
    this.index = new StrokeSpatialIndex([],512,node=>this.boxes.get(node));
    if (!defer) require('../engine/cooperative').drain(this.populate());
  }

  *populate() {
    for (const [i,node] of this.document.nodes.entries()) {
      this.add(node,i);
      if (i%64===63) yield;
    }
    return this;
  }

  add(node,position) {
    this.order.set(node,position);
    if (node.renderMode === 'text' || !node.bbox) this.pinned.push(node);
    else { this.boxes.set(node,this.bounds(node)); this.index.add(node); }
  }

  remove(node) {
    if (this.boxes.has(node)) this.index.remove(node);
    else this.pinned=this.pinned.filter(item=>item!==node);
    this.boxes.delete(node);this.order.delete(node);
  }

  append({node,stroke,created,cells,surface,oldMode}) {
    if (created || !this.order.has(node)) return this.add(node,this.document.content.offsets.get(node));
    if (surface==='replace' || oldMode==='text') {
      const order=this.order.get(node);
      this.remove(node);return this.add(node,order);
    }
    const previous=this.boxes.get(node);
    if (!previous) return;
    const box={...previous},size=node.vdb.cellSize,padding=node.vdb.paddingCells;
    include(box,visualInk(stroke).bbox);
    for(const key of cells){
      const [x,y]=parseCellKey(key);
      include(box,{minX:(x-padding)*size,minY:(y-padding)*size,maxX:(x+1+padding)*size,maxY:(y+1+padding)*size});
    }
    this.boxes.set(node,box);this.index.relocate(node,previous);
  }

  bounds(node) {
    const box = {...node.bbox};
    for (const stroke of node.strokes) include(box,visualInk(stroke).bbox);
    for (const join of node.topology?.joins || []) for (const {x,y} of [join.a,join.b])
      include(box,{minX:x,maxX:x,minY:y,maxY:y});
    for (const id of [node.targetNodeId,node.fromNodeId,node.toNodeId,...node.groupedNodeIds||[],...node.enclosedNodeIds||[]])
      include(box,this.document.nodeIndex.get(id)?.bbox);
    const size = node.vdb?.cellSize || this.document.cellSize;
    for (const pairs of [node.vdb?.cells,node.vdb?.boundary]) for (const [x,y] of pairs || []) {
      box.minX=Math.min(box.minX,x*size); box.minY=Math.min(box.minY,y*size);
      box.maxX=Math.max(box.maxX,(x+1)*size); box.maxY=Math.max(box.maxY,(y+1)*size);
    }
    if (node.alignment) {
      if (Number.isFinite(node.alignment.top)) box.minY = Math.min(box.minY,node.alignment.top);
      if (Number.isFinite(node.alignment.bottom)) box.maxY = Math.max(box.maxY,node.alignment.bottom);
    }
    return box;
  }

  relocate(nodes) {
    for (const node of nodes) {
      const previous=this.boxes.get(node);
      if (!previous) continue;
      this.boxes.set(node,this.bounds(node));
      this.index.relocate(node,previous);
    }
  }

  query(view, box, extra = []) {
    if (!box || !Object.values(box).every(Number.isFinite) || box.maxY<=box.minY || box.maxX<=box.minX) return this.document.nodes.slice();
    const margin = Math.max(128, 640/view.zoom,box.maxY-box.minY,box.maxX-box.minX);
    const found = new Set([...this.pinned,...this.index.query(box,margin)]);
    const keep = id => { const node = this.document.nodeIndex.get(id); if (node) found.add(node); };
    for (const id of view.toolHost?.selectedIds || []) keep(id);
    for (const id of extra) keep(id);
    for (const card of view.flashcards?.cards || []) {
      if (view.flashcards.transitions.has(card.id) || view.flashcards.isOpen(card.id) ||
          (card.box.minX<=box.maxX && card.box.maxX>=box.minX && card.box.minY<=box.maxY && card.box.maxY>=box.minY)) {
        for (const node of this.index.query(card.box,16)) found.add(node);
      }
    }
    for (const stroke of this.document.content.resolve(view.engine.editingInkIds)) {
      const owner = this.document.content.owner.get(stroke); if (owner) found.add(owner);
    }
    return [...found].sort((a,b)=>this.order.get(a)-this.order.get(b));
  }
}

module.exports = { NodeViewport };
