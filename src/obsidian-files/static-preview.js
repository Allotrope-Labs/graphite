const { normalizeStroke } = require("../../engine/geometry");
const { normalizeCanvas } = require("../../engine/paper");
const { resolvesStroke } = require("../../engine/stroke-identity");
const { rectanglePolygon, bounds, overlaps } = require("../../engine/flashcard-geometry");
const { resolveOwner, normalizeFlashcards } = require("../../engine/flashcards");
const { renderCallouts } = require("../callouts/renderer");
const { isComment } = require("../../engine/comment-ink");
const { DOCUMENT_FORMAT, DOCUMENT_VERSION } = require("../../engine/document-format");
const { normalizeHighlights } = require("../../engine/highlights");
const { normalizeStrokeTags } = require("../../engine/stroke-tags");
const { normalizeFileLinks } = require("../../engine/file-links");
const { normalizeStrokeLinks } = require("../../engine/stroke-links");
const { inkPaintedBounds } = require("../ink-outline");
const { widthResolver, previewStroke, previewInkBounds, mergeBounds, boxPolygon,
  highlightCoverage, renderHighlightCoverage, concealmentMask, highlightFilter } = require("../preview-ink");

function staticPreview(doc, raw, sourceIds, { reserveId, commentsVisible = false, baseInk } = {}) {
  // A thumbnail needs normalized ink, not an editable document's VDB raster,
  // node boundaries and topology. Building those here blocks the UI on big files.
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!data || typeof data !== "object" || data.format && data.format !== DOCUMENT_FORMAT || data.version > DOCUMENT_VERSION) throw new Error("Некорректный документ Graphite");
  const payload = reserveId ? data.contentReserves?.find(reserve => reserve.id === reserveId) || {} : data;
  const wet = Array.isArray(payload.wetStrokes) ? payload.wetStrokes : [];
  const nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
  const strokes = Array.isArray(data) ? data : [...wet, ...nodes.flatMap(node => Array.isArray(node?.strokes) ? node.strokes : [])];
  if (!reserveId && !strokes.length && Array.isArray(data.strokes)) strokes.push(...data.strokes);
  const all = strokes.map(normalizeStroke).filter(Boolean), canvas = normalizeCanvas(data.canvas, 32), widthFor = widthResolver(data.strokeWidthModifiers);
  const polygons = normalizeFlashcards(data.flashcards).map(card => rectanglePolygon(resolveOwner(card, all))).filter(Boolean);
  // Whole-file previews show a stable starting viewport, independent of distant
  // ink. Source/backlink thumbnails still frame the selected logical strokes.
  const width = canvas.mode === "a4-grid" ? canvas.widthCells * canvas.cellSize : Math.min(720, canvas.widthCells * canvas.cellSize), height = width * 9 / 16;
  const crop = sourceIds ? null : canvas.mode === "a4-grid" ?
    { minX: 0, minY: 0, maxX: width, maxY: height } :
    { minX: -width / 2, minY: -height / 2, maxX: width / 2, maxY: height / 2 };
  const ids = sourceIds && new Set(sourceIds);
  const isStrokeVisible = stroke => commentsVisible || !isComment(stroke);
  const selected = all.filter(stroke => isStrokeVisible(stroke) && (ids ? resolvesStroke(stroke, ids) : overlaps(inkPaintedBounds(stroke, widthFor(stroke)), crop)));
  const paths = selected.map(stroke => ({ stroke, width: widthFor(stroke), box: previewInkBounds(stroke, widthFor(stroke), polygons) })).filter(item => item.box);
  const coverage = highlightCoverage(normalizeHighlights(data.highlights), { reserveId, concealed: polygons, clip: crop && boxPolygon(crop),
    isFragmentVisible: highlightFilter(all, { sourceIds, isStrokeVisible }) });
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("graphite-static-preview");svg.setAttribute("role", "img");svg.setAttribute("aria-label", sourceIds ? "Рукописный источник Graphite" : canvas.mode === "a4-grid" ? "Начало листа Graphite" : "Область начала координат Graphite");
  const painted = mergeBounds(...paths.map(item => item.box), coverage.bounds);
  if (!painted && !crop) { svg.setAttribute("viewBox", "0 0 120 32"); return svg; }
  const box = crop || painted, pad = crop ? 0 : 6;
  const viewWidth = Math.max(16, box.maxX - box.minX + pad * 2), viewHeight = Math.max(16, box.maxY - box.minY + pad * 2);
  const scale = Math.min(1, (crop ? 320 : 300) / viewWidth, (crop ? 180 : 100) / viewHeight);
  svg.setAttribute("viewBox", `${box.minX - pad} ${box.minY - pad} ${viewWidth} ${viewHeight}`);
  svg.setAttribute("width", String(viewWidth * scale));svg.setAttribute("height", String(viewHeight * scale));
  if (svg.style) svg.style.overflow = "hidden";
  if (crop) svg.classList.add("is-file-preview");
  const create = (tag, attributes = {}) => { const element = doc.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value)); return element; };
  renderCallouts(svg, selected, create, { concealed: polygons, box });
  renderHighlightCoverage(svg, coverage, create);
  const holes = polygons.filter(polygon => paths.some(item => overlaps(inkPaintedBounds(item.stroke, item.width), bounds(polygon))));
  const mask = paths.length && concealmentMask(svg, holes, create, { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad });
  const tagged = new Set(normalizeStrokeTags(data.strokeTags).flatMap(group => group.strokeIds));
  const linked = new Set(normalizeStrokeLinks(data.strokeLinks).concat(normalizeFileLinks(data.fileLinks)).flatMap(group => group.sourceStrokeIds));
  for (const { stroke, width } of paths) {
    const path = create("path", previewStroke(stroke, width, doc.body, { baseInk, tagged: resolvesStroke(stroke, tagged), linked: resolvesStroke(stroke, linked) }));
    if (mask) path.setAttribute("mask", mask);
    svg.appendChild(path);
  }
  return svg;
}
module.exports = { staticPreview };
