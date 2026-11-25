const { normalizeColor, sameColor } = require("./color-values");
const { rectanglePolygon } = require("./flashcard-geometry");
const CALLOUT_OPACITY = .12;
function normalizeCallout(value, stroke) {
  const color = normalizeColor(value?.color);
  return color && rectanglePolygon(stroke) ? { color, opacity: CALLOUT_OPACITY } : null;
}
function setRectangleCallout(engine, id, style) {
  const stroke = engine.getContentStrokes().find(item => item.id === id);
  if (!rectanglePolygon(stroke)) return false;
  const next = style == null ? null : normalizeCallout(style, stroke);
  if (style != null && !next || !next && !stroke.callout || next && stroke.callout && sameColor(next.color, stroke.callout.color)) return false;
  const before = engine.document.captureHistoryState();
  if (next) stroke.callout = next; else delete stroke.callout;
  engine.primitiveCache.delete(stroke);
  engine.history.record({ label: next ? "callout-color" : "callout-remove", before, after: engine.document.captureHistoryState() });
  return true;
}
module.exports = { CALLOUT_OPACITY, normalizeCallout, setRectangleCallout };
