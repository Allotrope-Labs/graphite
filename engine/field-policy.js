// Recognition and field ownership are independent: glyphs and waves keep
// their fitted geometry while participating in the ordinary ink field.
const CONTENT_PRIMITIVES = new Set(["symbol", "wave", "checkbox"]);
const BARRIER_PRIMITIVES = new Set(["line", "angle", "open-rectangle", "rectangle", "ellipse"]);

function isFieldBarrier(item) {
  if (!item) return false;
  if (CONTENT_PRIMITIVES.has(item.primitive) || item.primitive === "arrow") return false;
  return BARRIER_PRIMITIVES.has(item.primitive) || item.kind === "line" || item.barrier === true;
}

function isFieldContent(stroke) {
  return !isFieldBarrier(stroke) && (!stroke.primitive || CONTENT_PRIMITIVES.has(stroke.primitive));
}

function fieldContentStrokes(node) {
  if (node.topology) {
    const groups=require('./tools/field-topology').splitByPart(node.strokes,node.topology.parts);
    return node.topology.parts.flatMap((part,i)=>fieldContentStrokes({...part.descriptor,strokes:groups[i]}));
  }
  if (node.primitive) return CONTENT_PRIMITIVES.has(node.primitive) ? node.strokes : [];
  if (isFieldBarrier(node) || ![undefined, "text", "drawing", "symbol", "shape"].includes(node.kind)) return [];
  return node.strokes.filter(isFieldContent);
}

function isFieldMark(stroke, cellSize) {
  if (stroke.primitive === 'wave') return true;
  if (stroke.primitive) return stroke.primitive === 'symbol' && ['•', '◦'].includes(stroke.symbol?.value);
  // A stationary tip may produce many samples, including a little drift.
  const b = stroke.bbox;
  return b && Math.max(b.maxX - b.minX, b.maxY - b.minY) <= cellSize / 4;
}

// Normal clustering deliberately ignores gap fill. A detached mark, however,
// belongs to the field under it. Use the clipped grid, not the field's bbox,
// and choose just one owner so a mark cannot bridge unrelated layers.
function* markOwners(d, stroke, cells, self) {
  const { samePaperRegion } = require('./paper');
  const { bboxOfStrokes, strokeSeparation } = require('./geometry');
  const seen = new Set([self]);
  const eligible = node => node && !seen.has(node) && samePaperRegion(node, stroke, d.canvas);
  const layer = node => fieldContentStrokes(node).filter(s => !!s.sketch === !!stroke.sketch);
  const partial = new Map();
  for (const key of cells) {
    if (!stroke.sketch && d.barrierCells.has(key)) continue;
    for (const id of d.grid.cells.get(key) || []) {
      const node = d.nodeIndex.get(id);
      if (!eligible(node)) continue;
      if (!partial.has(node)) {
        const strokes = layer(node);
        if (!strokes.length) { seen.add(node); continue; }
        // A paperclip can also contain arrows, barriers or the other layer.
        partial.set(node, strokes.length === node.strokes.length ? null :
          d.computeNodeCells({ strokes, bbox: bboxOfStrokes(strokes) }));
      }
      if (partial.get(node) && !partial.get(node).has(key)) continue;
      seen.add(node);
      yield node;
    }
  }
  if (stroke.primitive !== 'wave' || stroke.sketch) return;
  // Use the same oriented strip as the wave menu, but only direct hits, not
  // the transitive selection used for assigning a colour.
  const region = require('./alternative-targets').waveRegion(stroke, d.cellSize);
  if (!region) return;
  const { barrierBlocksPair } = require('./clustering');
  const index = d.content, distances = new Map();
  for (const other of index.query(region.box)) {
    const node = index.owner.get(other);
    if (!eligible(node) || other.sketch || other.primitive === 'wave' || !isFieldContent(other) ||
        !samePaperRegion(other, stroke, d.canvas) || barrierBlocksPair(stroke, other, d) ||
        !region.matches(other) || node.topology && !layer(node).includes(other)) continue;
    const distance = strokeSeparation(stroke, other).distance;
    if (distance < (distances.get(node) ?? Infinity)) distances.set(node, distance);
  }
  yield* [...distances.keys()].sort((a,b) => distances.get(a) - distances.get(b));
}

module.exports = { isFieldBarrier, isFieldContent, fieldContentStrokes, isFieldMark, markOwners };
