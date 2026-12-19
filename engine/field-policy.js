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

module.exports = { isFieldBarrier, isFieldContent, fieldContentStrokes };
