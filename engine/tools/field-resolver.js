const { pointToBBoxDistanceSq, bboxOfStrokes, rasterizeStroke, parseCellKey, cellPairs, extractBoundary } = require("../geometry");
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
    const cells = document.computeNodeCells(visible), paddingCells = document.getPaddingCells();
    visible.vdb = { cellSize: document.cellSize, paddingCells, cells: cellPairs(cells),
      boundary: cellPairs(extractBoundary(document.nodeBoundaryCells(visible, cells, paddingCells))) };
    this.interactionCache.set(node, { references, node: visible });
    return visible;
  }

  at(point, radius = 12) {
    const candidates = [];
    for (const source of this.engine.document.nodes) {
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
    const containers = document.nodes.flatMap(node => node.topology
      ? node.topology.parts.filter(part => ["ellipse", "rectangle"].includes(part.descriptor.primitive))
        .map(part => partNode(node, part, node.strokes.filter(stroke => part.strokeIds.includes(stroke.id))))
      : [node]).concat(document.getContentStrokes().map(stroke => ({ primitive: stroke.primitive,
        ellipse: stroke.ellipse, strokes: [stroke] }))).filter(node => ["ellipse", "rectangle"].includes(node.primitive));
    let changed = true;
    while (changed) {
      changed = false;
      const shapes = containers.filter(node => node.strokes.every(stroke => selected.has(stroke.id)));
      if (!shapes.length) break;
      const include = stroke => { if (!selected.has(stroke.id)) { selected.add(stroke.id); changed = true; } };
      for (const node of document.nodes) {
        if (node.primitive || node.topology?.joins.length) {
          // Shapes/components are atomic; a paperclipped field includes all its ownership.
          const enclosed = node.primitive
            ? shapes.some(shape => node.strokes.every(stroke => containsStroke(shape, visualInk(stroke))))
            : node.strokes.some(stroke => shapes.some(shape => containsStroke(shape, visualInk(stroke))));
          if (enclosed) node.strokes.forEach(include);
        } else {
          const parts = node.topology?.parts || [{ strokeIds: node.strokes.map(stroke => stroke.id), descriptor: {} }];
          for (const part of parts) {
            const strokes = node.strokes.filter(stroke => part.strokeIds.includes(stroke.id));
            if (part.descriptor.primitive) {
              if (shapes.some(shape => strokes.every(stroke => containsStroke(shape, visualInk(stroke))))) strokes.forEach(include);
            } else for (const stroke of strokes) if (shapes.some(shape => containsStroke(shape, visualInk(stroke)))) include(stroke);
          }
        }
      }
      for (const stroke of document.wetStrokes) if (shapes.some(shape => containsStroke(shape, visualInk(stroke)))) include(stroke);
    }
    return { nodeIds: nodes.map(node => node.id), strokeIds: [...selected],
      bbox: bboxOfStrokes(document.getContentStrokes().filter(stroke => selected.has(stroke.id)).map(visualInk)) };
  }

  nearest(a, b) {
    const size = this.engine.document.cellSize;
    const cells = node => [...new Set(node.strokes.flatMap(stroke => [...rasterizeStroke(stroke.points, size)]))]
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
