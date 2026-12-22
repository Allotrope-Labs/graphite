const { baseStrokeWidth, assignedStrokeColor, effectiveStrokeColor } = require("../engine/ink-style");
const { normalizeStrokeWidthModifiers } = require("../engine/stroke-width-modifiers");
const { strokeIdentityIds } = require("../engine/stroke-identity");
const { isComment, COMMENT_OPACITY } = require("../engine/comment-ink");
const { area, overlaps } = require("../engine/flashcard-geometry");
const { highlightPolygons } = require("./highlights/renderer");
const { compoundPath, polygonsBounds, HIGHLIGHT_COLOR, HIGHLIGHT_OPACITY } = require("../engine/highlight-geometry");
const { prepareStrokePath, inkPaintedBounds } = require("./ink-outline");
const { themeCSS } = require("./colors/theme-palette");
const { colorCSS } = require("../engine/color-values");
let maskSerial = 0;

function widthResolver(raw) {
  const index = new Map();
  for (const group of normalizeStrokeWidthModifiers(raw)) for (const id of group.strokeIds) if (!index.has(id)) index.set(id, group.increase);
  return stroke => {
    const id = strokeIdentityIds(stroke).find(id => index.has(id));
    return baseStrokeWidth(stroke) * (1 + (index.get(id) || 0) / 100);
  };
}

function previewStrokeColor(stroke, context, { tagged = false, linked = false, override, baseInk } = {}) {
  if (linked && !assignedStrokeColor(stroke,override)) return "var(--graphite-link-color, var(--link-color, var(--text-accent)))";
  const color = effectiveStrokeColor(stroke, override);
  return color ? themeCSS(context, color) : tagged ? "var(--tag-color, var(--text-accent))" :
    colorCSS(baseInk) || context?.style?.getPropertyValue?.("--graphite-base-ink") || "var(--graphite-base-ink, var(--text-normal))";
}

function previewStroke(stroke, width, context, options = {}) {
  const prepared = prepareStrokePath(stroke, width), color = previewStrokeColor(stroke, context, options);
  return { d: prepared.d, fill: prepared.outline || ["•", "■"].includes(stroke.symbol?.value) ? color : "none",
    stroke: prepared.outline ? "none" : color, "stroke-width": width,
    "fill-rule": "nonzero", "stroke-linecap": "round", "stroke-linejoin": "round",
    ...(isComment(stroke) ? { opacity: COMMENT_OPACITY } : {}) };
}

function boxPolygon(box) {
  return [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }];
}

// Subtract convex concealment polygons without touching saved points/factors.
// Each outside piece has disjoint interior; the shared coverage compositor still
// applies opacity exactly once after all visible marker pieces are combined.
function halfPlane(points, a, b, sign, inside) {
  const distance = p => sign * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  const result = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length], dp = distance(p), dq = distance(q);
    const keepP = inside ? dp >= 0 : dp <= 0, keepQ = inside ? dq >= 0 : dq <= 0;
    if (keepP) result.push(p);
    if (keepP !== keepQ) { const t = dp / (dp - dq); result.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }); }
  }
  return result;
}

function visiblePolygons(polygons, concealed = []) {
  let pieces = polygons;
  for (const hole of concealed) {
    if (hole.length < 3 || Math.abs(area(hole)) < 1e-10) continue;
    const holeBox = polygonsBounds([hole]), sign = Math.sign(area(hole));
    pieces = pieces.flatMap(polygon => {
      if (!overlaps(polygonsBounds([polygon]), holeBox)) return [polygon];
      let remainder = polygon; const outside = [];
      for (let i = 0; i < hole.length && remainder.length >= 3; i++) {
        const a = hole[i], b = hole[(i + 1) % hole.length];
        const piece = halfPlane(remainder, a, b, sign, false);
        if (piece.length >= 3 && Math.abs(area(piece)) > 1e-10) outside.push(piece);
        remainder = halfPlane(remainder, a, b, sign, true);
      }
      return outside;
    });
  }
  return pieces;
}

function previewInkBounds(stroke, width, concealed = []) {
  return polygonsBounds(visiblePolygons([boxPolygon(inkPaintedBounds(stroke, width))], concealed));
}

function mergeBounds(...boxes) {
  const valid = boxes.filter(Boolean);
  return valid.length ? { minX: Math.min(...valid.map(box => box.minX)), minY: Math.min(...valid.map(box => box.minY)),
    maxX: Math.max(...valid.map(box => box.maxX)), maxY: Math.max(...valid.map(box => box.maxY)) } : null;
}

function highlightCoverage(marks, { concealed = [], clip, ...options } = {}) {
  let polygons = visiblePolygons(marks.flatMap(mark => highlightPolygons(mark, options)), concealed);
  if (clip) for (let i = 0; i < clip.length; i++) polygons = polygons.map(polygon => halfPlane(polygon, clip[i], clip[(i + 1) % clip.length], Math.sign(area(clip)), true))
    .filter(polygon => polygon.length >= 3 && Math.abs(area(polygon)) > 1e-10);
  return { polygons, d: compoundPath(polygons), bounds: polygonsBounds(polygons) };
}

function renderHighlightCoverage(parent, coverage, create) {
  if (!coverage.d) return null;
  const path = create("path", { class: "graphite-preview-highlights", d: coverage.d, fill: HIGHLIGHT_COLOR,
    opacity: HIGHLIGHT_OPACITY, stroke: "none", "fill-rule": "nonzero", "pointer-events": "none" });
  parent.appendChild(path); return path;
}

function concealmentMask(parent, polygons, create, box) {
  if (!polygons.length) return null;
  const b = box || { minX: -1000000, minY: -1000000, maxX: 1000000, maxY: 1000000 }, id = `graphite-preview-mask-${++maskSerial}`;
  const defs = create("defs"), mask = create("mask", { id, maskUnits: "userSpaceOnUse", x: b.minX, y: b.minY,
    width: Math.max(1, b.maxX - b.minX), height: Math.max(1, b.maxY - b.minY), style: "mask-type:luminance" });
  mask.appendChild(create("rect", { x: b.minX, y: b.minY, width: Math.max(1, b.maxX - b.minX), height: Math.max(1, b.maxY - b.minY), fill: "white" }));
  for (const polygon of polygons) mask.appendChild(create("polygon", { points: polygon.map(p => `${p.x},${p.y}`).join(" "), fill: "black" }));
  defs.appendChild(mask); parent.appendChild(defs); return `url(#${id})`;
}

// Source IDs are optional: whole-file previews also retain free marks. Anchored
// comment-only fragments follow comment visibility, even in an archived reserve.
function highlightFilter(strokes, { sourceIds, isStrokeVisible = () => true, requireOwner = false } = {}) {
  const selected = sourceIds && new Set(sourceIds), owners = new Map();
  for (const stroke of strokes) for (const id of strokeIdentityIds(stroke)) {
    if (!owners.has(id)) owners.set(id, []); owners.get(id).push(stroke);
  }
  return fragment => {
    const ids = fragment.anchor?.strokeIds || [], resolved = [...new Set(ids.flatMap(id => owners.get(id) || []))];
    if (requireOwner && ids.length && !resolved.length) return false;
    if (selected && !ids.some(id => selected.has(id)) && !resolved.some(stroke => strokeIdentityIds(stroke).some(id => selected.has(id)))) return false;
    return !resolved.length || resolved.some(isStrokeVisible);
  };
}

module.exports = { widthResolver, previewStrokeColor, previewStroke, previewInkBounds, mergeBounds, boxPolygon,
  visiblePolygons, highlightCoverage, renderHighlightCoverage, concealmentMask, highlightFilter };
