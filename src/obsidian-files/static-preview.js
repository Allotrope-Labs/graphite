const { normalizeStroke } = require("../../engine/geometry");
const { normalizeCanvas } = require("../../engine/paper");
const { resolvesStroke } = require("../../engine/stroke-identity");
const { visualInk } = require("../../engine/stroke-selection");
const { rectanglePolygon, fragments, bounds } = require("../../engine/flashcard-geometry");
const { resolveOwner, normalizeFlashcards } = require("../../engine/flashcards");
const { strokePathData } = require("../stroke-path");
const { themeCSS } = require("../colors/theme-palette");
const { renderCallouts } = require("../callouts/renderer");
const { isComment, commentColor, COMMENT_OPACITY } = require("../../engine/comment-ink");

function staticPreview(doc, raw, sourceIds, { reserveId, commentsVisible = false } = {}) {
  // A thumbnail needs normalized ink, not an editable document's VDB raster,
  // node boundaries and topology. Building those here blocks the UI on big files.
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!data || typeof data !== "object" || data.format && data.format !== "graphite" || data.version > 4) throw new Error("Некорректный документ Graphite");
  const payload = reserveId ? data.contentReserves?.find(reserve => reserve.id === reserveId) || {} : data;
  const wet = Array.isArray(payload.wetStrokes) ? payload.wetStrokes : [];
  const nodes = Array.isArray(payload.nodes) ? payload.nodes : [];
  const strokes = Array.isArray(data) ? data : [...wet, ...nodes.flatMap(node => Array.isArray(node?.strokes) ? node.strokes : [])];
  if (!reserveId && !strokes.length && Array.isArray(data.strokes)) strokes.push(...data.strokes);
  const all = strokes.map(normalizeStroke).filter(Boolean), canvas = normalizeCanvas(data.canvas, 32);
  const polygons = normalizeFlashcards(data.flashcards).map(card => rectanglePolygon(resolveOwner(card, all))).filter(Boolean);
  // Whole-file previews show a stable starting viewport, independent of distant
  // ink. Source/backlink thumbnails still frame the selected logical strokes.
  const width = canvas.mode === "a4-grid" ? canvas.widthCells * canvas.cellSize : Math.min(720, canvas.widthCells * canvas.cellSize), height = width * 9 / 16;
  const crop = sourceIds ? null : canvas.mode === "a4-grid" ?
    { minX: 0, minY: 0, maxX: width, maxY: height } :
    { minX: -width / 2, minY: -height / 2, maxX: width / 2, maxY: height / 2 };
  const ids = sourceIds && new Set(sourceIds);
  const selected = all.filter(stroke => (commentsVisible || !isComment(stroke)) && (ids ? resolvesStroke(stroke, ids) :
    stroke.bbox.maxX >= crop.minX && stroke.bbox.minX <= crop.maxX && stroke.bbox.maxY >= crop.minY && stroke.bbox.minY <= crop.maxY));
  const paths = selected.map(stroke => ({ stroke, points: fragments(visualInk(stroke).points, polygons, true) })).filter(item => item.points.length);
  const points = paths.flatMap(item => item.points);
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("graphite-static-preview");svg.setAttribute("role", "img");svg.setAttribute("aria-label", sourceIds ? "Рукописный источник Graphite" : canvas.mode === "a4-grid" ? "Начало листа Graphite" : "Область начала координат Graphite");
  if (!points.length && !crop) { svg.setAttribute("viewBox", "0 0 120 32"); return svg; }
  const box = crop || bounds(points), pad = crop ? 0 : 6;
  const viewWidth = Math.max(16, box.maxX - box.minX + pad * 2), viewHeight = Math.max(16, box.maxY - box.minY + pad * 2);
  const scale = Math.min(1, (crop ? 320 : 300) / viewWidth, (crop ? 180 : 100) / viewHeight);
  svg.setAttribute("viewBox", `${box.minX - pad} ${box.minY - pad} ${viewWidth} ${viewHeight}`);
  svg.setAttribute("width", String(viewWidth * scale));svg.setAttribute("height", String(viewHeight * scale));
  if (svg.style) svg.style.overflow = "hidden";
  if (crop) svg.classList.add("is-file-preview");
  const create = (tag, attributes = {}) => { const element = doc.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value)); return element; };
  renderCallouts(svg, selected, create, { concealed: polygons, box });
  for (const { stroke, points } of paths) {
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");path.setAttribute("d", strokePathData(points));
    path.setAttribute("stroke", themeCSS(doc.body, commentColor(stroke)) || "currentColor");path.setAttribute("fill", "none");path.setAttribute("stroke-width", "2");
    if (isComment(stroke)) path.setAttribute("opacity", String(COMMENT_OPACITY));
    path.setAttribute("stroke-linecap", "round");path.setAttribute("stroke-linejoin", "round");svg.appendChild(path);
  }
  return svg;
}
module.exports = { staticPreview };
