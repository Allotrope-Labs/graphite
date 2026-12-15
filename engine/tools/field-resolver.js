const { pointToBBoxDistanceSq, bboxOfStrokes, computeBBox, rasterizeStroke, parseCellKey, cellPairs, extractBoundary } = require("../geometry");
const { containsStroke, distanceToPath } = require("./geometry");
const { partNode } = require("./field-topology");
const { visualInk } = require("../stroke-selection");

class FieldResolver {
  constructor(engine) { this.engine = engine; this.interactionCache = new WeakMap(); }

  // Presentation filtering must never change a field's structural membership.
  // Only the direct hit surface is rebuilt from the currently exposed ink.
  interactionNode(node) {
    const filter = this.engine.strokeInteractionFilter;
    if (!filter) return node;
    const strokes = node.strokes.filter(filter);
    if (!strokes.length) return null;
    if (strokes.length === node.strokes.length) return node;
    const document = this.engine.document;
    const references = [node.topology, node.vdb, document.cellSize, document.smoothingCells, document.blockingMaxGapCells,
      document.barrierCells, ...strokes.flatMap(stroke => [stroke, stroke.points])];
    const cached = this.interactionCache.get(node);
    if (cached && references.length === cached.references.length && references.every((item, i) => item === cached.references[i])) return cached.node;
    const ids = new Set(strokes.map(stroke => stroke.id)), parts = node.topology?.parts.filter(part => part.strokeIds.some(id => ids.has(id)));
    const partIds = new Set(parts?.map(part => part.id));
    const visible = { ...node, strokes, bbox: bboxOfStrokes(strokes),
      ...(parts ? { topology: { parts, joins: node.topology.joins.filter(join => partIds.has(join.fromPartId) && partIds.has(join.toPartId)) } } : {}) };
    const cells = document.computeNodeCells(visible), paddingCells = document.fieldPadding(strokes);
    visible.vdb = { cellSize: document.cellSize, paddingCells, cells: cellPairs(cells),
      boundary: cellPairs(extractBoundary(document.nodeBoundaryCells(visible, cells, paddingCells))) };
    this.interactionCache.set(node, { references, node: visible });
    return visible;
  }

  candidates(box, margin) {
    const document = this.engine.document, size = document.cellSize;
    const cols = Math.ceil((box.maxX-box.minX+2*margin)/size)+1;
    const rows = Math.ceil((box.maxY-box.minY+2*margin)/size)+1;
    if (!(cols*rows < 65536) || ![box.minX,box.minY,box.maxX,box.maxY].every(x=>Math.abs(x)+margin < Number.MAX_SAFE_INTEGER*size)) return null;
    return document.grid.queryOwnersInBBox(box,margin);
  }

  needsDirectTest(node) {
    // Tethers occupy no cells. A partially visible field has its own clipped
    // topology which can occupy cells missing from the combined field.
    if (node.topology?.joins.length) return true;
    const filter = this.engine.strokeInteractionFilter;
    return filter && node.strokes.some(filter) && !node.strokes.every(filter);
  }

  at(point, radius = 12) {
    const candidates = [];
    const box = {minX:point.x,maxX:point.x,minY:point.y,maxY:point.y};
    const nearby = this.candidates(box,radius+this.engine.document.cellSize);
    // Barrier clipping may remove a cell through which a real path passes.
    if (nearby) for (const stroke of this.engine.document.content.query(box,radius)) {
      const owner = this.engine.document.content.owner.get(stroke);
      if (owner) nearby.add(owner.id);
    }
    for (const source of this.engine.document.nodes) {
      if (nearby && !nearby.has(source.id) && !this.needsDirectTest(source)) continue;
      const node = this.interactionNode(source); if (!node) continue;
      if (pointToBBoxDistanceSq(point.x, point.y, node.bbox) > (radius + this.engine.document.cellSize * 2) ** 2 &&
          !node.topology?.joins.length) continue;
      let distance = Math.min(...node.strokes.map(stroke => distanceToPath(point, stroke.points)));
      for (const [cx, cy] of node.vdb?.cells || []) {
        const size = node.vdb.cellSize;
        distance = Math.min(distance, Math.sqrt(pointToBBoxDistanceSq(point.x, point.y,
          { minX: cx * size, minY: cy * size, maxX: (cx + 1) * size, maxY: (cy + 1) * size })));
      }
      for (const join of node.topology?.joins || []) distance = Math.min(distance, distanceToPath(point, [join.a, join.b]));
      if (distance <= radius) candidates.push({ node: source, distance });
    }
    return candidates.sort((a, b) => a.distance - b.distance ||
      (a.node.bbox.maxX - a.node.bbox.minX) * (a.node.bbox.maxY - a.node.bbox.minY) -
      (b.node.bbox.maxX - b.node.bbox.minX) * (b.node.bbox.maxY - b.node.bbox.minY)).map(item => item.node);
  }

  selection(nodeIds) {
    const document = this.engine.document, nodes = nodeIds.map(id => document.getNode(id)).filter(Boolean), selected = new Set();
    for (const node of nodes) for (const stroke of node.strokes) selected.add(stroke.id);
    // Freeze enclosure membership at gesture start; it is deliberately directional.
    const index = document.content;
    const container = item => item.primitive === 'ellipse' || item.primitive === 'rectangle';
    let changed = true;
    while (changed) {
      changed = false;
      // Only a selected owner can contribute a shape. Revisit the owners after
      // each expansion, including newly selected wet or paperclipped frames.
      const ink = index.resolve(selected,true), owners = new Set(), shapes = [];
      for (const stroke of ink) {
        const node = index.owner.get(stroke);
        if (node) owners.add(node);
        if (container(stroke)) shapes.push({primitive:stroke.primitive,ellipse:stroke.ellipse,strokes:[stroke]});
      }
      for (const node of owners) {
        if (!node.topology) {
          if (container(node) && node.strokes.every(s=>selected.has(s.id))) shapes.push(node);
        } else for (const part of node.topology.parts) if (container(part.descriptor)) {
          const strokes=node.strokes.filter(s=>part.strokeIds.includes(s.id));
          if (strokes.length && strokes.every(s=>selected.has(s.id))) shapes.push(partNode(node,part,strokes));
        }
      }
      if (!shapes.length) break;
      const nearby = new Set();
      for (const shape of shapes) {
        let box;
        if (shape.primitive==='rectangle') box=computeBBox(shape.strokes[0].points);
        else if (shape.ellipse) {
          const {cx,cy,rx,ry}=shape.ellipse, r=Math.max(Math.abs(rx),Math.abs(ry))*1.000001;
          box={minX:cx-r,maxX:cx+r,minY:cy-r,maxY:cy+r};
        }
        if (box) for (const stroke of index.query(box,1e-6)) nearby.add(stroke);
      }
      // Empty displayed paths satisfy Array.every for a rectangle. Retain that
      // legacy behavior even when their default bbox lies outside the frame.
      const candidate = s => nearby.has(s) || !s.points.length || ((s.symbol || s.arrow) && !visualInk(s).points.length);
      const encloses = (shape, stroke) => !!shape.strokes[0]?.sketch === !!stroke.sketch && containsStroke(shape, visualInk(stroke));
      const include = stroke => { if (!selected.has(stroke.id)) { selected.add(stroke.id); changed = true; } };
      for (const node of document.nodes) {
        if (!node.strokes.some(candidate)) continue;
        if (node.primitive || node.topology?.joins.length) {
          // Shapes/components are atomic; a paperclipped field includes all its ownership.
          const enclosed = node.primitive
            ? shapes.some(shape => node.strokes.every(stroke => encloses(shape, stroke)))
            : node.strokes.some(stroke => shapes.some(shape => encloses(shape, stroke)));
          if (enclosed) node.strokes.forEach(include);
        } else {
          const parts = node.topology?.parts || [{ strokeIds: node.strokes.map(stroke => stroke.id), descriptor: {} }];
          for (const part of parts) {
            const strokes = node.strokes.filter(stroke => part.strokeIds.includes(stroke.id));
            if (part.descriptor.primitive) {
              if (shapes.some(shape => strokes.every(stroke => encloses(shape, stroke)))) strokes.forEach(include);
            } else for (const stroke of strokes) if (shapes.some(shape => encloses(shape, stroke))) include(stroke);
          }
        }
      }
      for (const stroke of document.wetStrokes) if (candidate(stroke) && shapes.some(shape => encloses(shape, stroke))) include(stroke);
    }
    return { nodeIds: nodes.map(node => node.id), strokeIds: [...selected],
      bbox: bboxOfStrokes(index.resolve(selected,true).map(visualInk)) };
  }

  nearest(a, b) {
    const size = this.engine.document.cellSize;
    const cells = node => [...new Set(node.strokes.flatMap(stroke => [...rasterizeStroke(stroke.points, size, stroke.sketch)]))]
      .map(key => { const [x, y] = parseCellKey(key); return { x: (x + 0.5) * size, y: (y + 0.5) * size }; });
    let best = { distance: Infinity };
    const aCells = cells(a), bCells = cells(b);
    const consider = (p,q) => {
      const distance = Math.hypot(p.x - q.x, p.y - q.y);
      if (distance < best.distance) best = { distance, a: p, b: q };
    };
    if (aCells.length * bCells.length < 4096) {
      for (const p of aCells) for (const q of bCells) consider(p,q);
      return best;
    }
    // Exact nearest-cell search. Original B order breaks equal-distance ties,
    // so bridge endpoints remain identical to the exhaustive nested loop.
    const build = (items,depth = 0) => {
      if (!items.length) return null;
      const axis = depth % 2 ? "y" : "x";
      items.sort((a,b) => a.point[axis] - b.point[axis] || a.index - b.index);
      const middle = items.length >> 1, item = items[middle];
      return { ...item, axis, left:build(items.slice(0,middle),depth + 1), right:build(items.slice(middle + 1),depth + 1) };
    };
    const tree = build(bCells.map((point,index) => ({ point,index })));
    for (const p of aCells) {
      let nearest = null, distance = best.distance;
      const visit = branch => {
        if (!branch) return;
        const next = Math.hypot(p.x - branch.point.x, p.y - branch.point.y);
        if (next < distance || next === distance && nearest && branch.index < nearest.index) {
          distance = next; nearest = branch;
        }
        const delta = p[branch.axis] - branch.point[branch.axis];
        visit(delta < 0 ? branch.left : branch.right);
        if (Math.abs(delta) <= distance) visit(delta < 0 ? branch.right : branch.left);
      };
      visit(tree);
      if (nearest) best = { distance, a:p, b:nearest.point };
      if (best.distance === 0) break;
    }
    return best;
  }
}

module.exports = { FieldResolver };
