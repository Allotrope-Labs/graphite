const { normalizeColor } = require("./color-values");
const { COMMENT_COLOR } = require("./comment-ink");

const INK_VERSION = 1;
const BASE_STROKE_WIDTH = 2;
const PEN_WIDTH_MIN = .5;
const PEN_WIDTH_MAX = 6;
const PEN_WIDTH_STEP = .25;

function normalizeInk(raw) {
  if (!raw || typeof raw !== "object" || raw.version !== INK_VERSION) return null;
  return {
    version: INK_VERSION,
    penType: raw.penType === "handwriting" ? "handwriting" : "standard",
    width: typeof raw.width === "number" && Number.isFinite(raw.width)
      ? Math.max(PEN_WIDTH_MIN, Math.min(PEN_WIDTH_MAX, raw.width)) : BASE_STROKE_WIDTH,
    color: normalizeColor(raw.color)
  };
}

function normalizeInkDynamics(raw, pointCount) {
  if (!raw || raw.version !== 1 || raw.profile !== "handwriting-v1" ||
    !["pressure", "velocity"].includes(raw.source) || !Array.isArray(raw.factors) ||
    !Number.isInteger(pointCount) || pointCount < 1 || raw.factors.length !== pointCount ||
    !raw.factors.every(value => typeof value === "number" && Number.isFinite(value))) return null;
  const min = raw.source === "pressure" ? .15 : .25;
  return { version: 1, profile: "handwriting-v1", source: raw.source,
    factors: raw.factors.map(value => Math.max(min, Math.min(1, value))) };
}

function baseStrokeWidth(stroke) {
  const ink = stroke?.ink;
  return ink?.version === INK_VERSION && typeof ink.width === "number" && Number.isFinite(ink.width)
    ? Math.max(PEN_WIDTH_MIN, Math.min(PEN_WIDTH_MAX, ink.width)) : BASE_STROKE_WIDTH;
}
function baseStrokeColor(stroke) { return stroke?.ink?.version === INK_VERSION ? normalizeColor(stroke.ink.color) : null; }

// An explicit null preview removes the assignment and reveals the saved base.
// Never write base color into stroke.color: that field is also a legacy edit scope.
function assignedStrokeColor(stroke, override) {
  return normalizeColor(override === undefined ? stroke?.color : override);
}
function effectiveStrokeColor(stroke, override = undefined) {
  return assignedStrokeColor(stroke, override) || baseStrokeColor(stroke) || (stroke?.comment === true ? COMMENT_COLOR : null);
}

function isHandwriting(stroke) {
  return stroke?.ink?.version === 1 && stroke.ink.penType === "handwriting" &&
    !stroke.primitive && !stroke.symbol && !stroke.arrow && !stroke.ellipse && !stroke.wave;
}

function inheritCanonicalInk(result, sources) {
  const leaves = [], visited = new Set();
  const visit = stroke => {
    if (!stroke || visited.has(stroke)) return;
    visited.add(stroke);
    const originals = stroke.originalStrokes || stroke.symbol?.originalStrokes || stroke.primitiveSources;
    if (originals?.length) for (const source of originals) visit(source);
    else leaves.push(stroke);
  };
  for (const stroke of sources || []) visit(stroke);
  leaves.sort((a, b) => (Number.isFinite(a.createdAt) ? a.createdAt : 0) -
    (Number.isFinite(b.createdAt) ? b.createdAt : 0) || (String(a.id || "") < String(b.id || "") ? -1 : String(a.id || "") > String(b.id || "") ? 1 : 0));
  const ink = normalizeInk(leaves[0]?.ink);
  const next = { ...result };
  if (ink) next.ink = { ...ink, penType: "standard" }; else delete next.ink;
  delete next.inkDynamics;
  return next;
}

module.exports = { INK_VERSION, BASE_STROKE_WIDTH, PEN_WIDTH_MIN, PEN_WIDTH_MAX, PEN_WIDTH_STEP,
  normalizeInk, normalizeInkDynamics, baseStrokeWidth, baseStrokeColor, assignedStrokeColor, effectiveStrokeColor,
  isHandwriting, inheritCanonicalInk };
