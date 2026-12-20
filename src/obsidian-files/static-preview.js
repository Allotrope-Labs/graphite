const { tr } = require("../../engine/i18n");
const { normalizeStroke } = require("../../engine/geometry");
const { normalizeCanvas } = require("../../engine/paper");
const { resolvesStroke } = require("../../engine/stroke-identity");
const { bounds, overlaps, rectanglePolygon } = require("../../engine/flashcard-geometry");
const { areaStrokes, previewCardPolygons } = require("../preview-cards");
const { renderCallouts } = require("../callouts/renderer");
const { isComment } = require("../../engine/comment-ink");
const { DOCUMENT_FORMAT, DOCUMENT_VERSION } = require("../../engine/document-format");
const { PARTIAL } = require("../../engine/storage/primitives");
const { normalizeHighlights } = require("../../engine/highlights");
const { normalizeStrokeTags } = require("../../engine/stroke-tags");
const { normalizeFileLinks } = require("../../engine/file-links");
const { normalizeStrokeLinks } = require("../../engine/stroke-links");
const { inkPaintedBounds } = require("../ink-outline");
const { themeKey } = require("../colors/theme-palette");
const { widthResolver, previewStroke, previewInkBounds, mergeBounds, boxPolygon,
  highlightCoverage, renderHighlightCoverage, concealmentMask, highlightFilter } = require("../preview-ink");

// Cache only drawing commands. Never hold a document tree, a live SVG node or
// an id from a mask that can also appear in another thumbnail on this page.
const previewCaches = new WeakMap(), RENDER_REVISION = 1, MAX_BYTES = 2 * 1024 * 1024;
function renderPreviewSnapshot(doc, { tree, fingerprint, sourceStrokeIds, reserveId }, { commentsVisible = false, baseInk } = {}) {
  const options = { protectedView: true, reserveId, commentsVisible, baseInk };
  if (!fingerprint) return staticPreview(doc, tree, sourceStrokeIds, options);
  const palette = doc.body?.ownerDocument?.defaultView?.getComputedStyle ? themeKey(doc.body) : null;
  const key = JSON.stringify([RENDER_REVISION, fingerprint, sourceStrokeIds ? [...sourceStrokeIds].sort() : null,
    reserveId, commentsVisible, baseInk, palette]);
  let cache = previewCaches.get(doc);
  if (!cache) previewCaches.set(doc, cache = { entries: new Map(), bytes: 0 });
  const hit = cache.entries.get(key);
  if (hit) {
    cache.entries.delete(key);cache.entries.set(key, hit);
    return drawPreview(doc, hit.plan);
  }
  const plan = preparePreview(doc, tree, sourceStrokeIds, options);
  const svg = drawPreview(doc, plan);
  const bytes = 2 * (key.length + plan.coverage.d.length + plan.paths.reduce((n, path) => n + path.d.length + 256, 0) +
    plan.callouts.reduce((n, item) => n + item.id.length + 256, 0) + plan.polygons.length * 256 + 256);
  if (bytes <= MAX_BYTES) {
    while (cache.entries.size >= 32 || cache.bytes + bytes > MAX_BYTES) {
      const first = cache.entries.keys().next().value;
      cache.bytes -= cache.entries.get(first).bytes;cache.entries.delete(first);
    }
    cache.entries.set(key, { plan, bytes });cache.bytes += bytes;
  }
  return svg;
}

function staticPreview(doc, raw, sourceIds, options) {
  return drawPreview(doc, preparePreview(doc, raw, sourceIds, options));
}

function preparePreview(doc, raw, sourceIds, { reserveId, commentsVisible = false, baseInk, protectedView = false } = {}) {
  // A thumbnail needs normalized ink, not an editable document's VDB raster,
  // node boundaries and topology. Building those here blocks the UI on big files.
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!data || typeof data !== "object" || data.format && data.format !== DOCUMENT_FORMAT || data.version > DOCUMENT_VERSION) throw new Error(tr("Некорректный документ Graphite", "Invalid Graphite drawing"));
  const protectedPreview = protectedView || !!data[PARTIAL];
  const payload = reserveId ? data.contentReserves?.find(reserve => reserve.id === reserveId) : data;
  if (protectedPreview && !payload) throw Error(tr("Неизвестный резерв", "Saved content not found"));
  const strokes = Array.isArray(payload) ? payload : areaStrokes(payload || {});
  if (!reserveId && !data[PARTIAL] && !strokes.length && Array.isArray(data.strokes)) strokes.push(...data.strokes);
  const all = strokes.map(s => normalizeStroke(s)).filter(Boolean), canvas = normalizeCanvas(data.canvas, 32), widthFor = widthResolver(data.strokeWidthModifiers);
  if (protectedPreview && all.length !== strokes.length) throw Error(tr("Неполная геометрия Graphite", "Some stroke data is missing from this drawing."));
  const polygons = previewCardPolygons(data, payload, all, protectedPreview);
  // Whole-file previews show a stable starting viewport, independent of distant
  // ink. Source/backlink thumbnails still frame the selected logical strokes.
  const width = canvas.mode === "a4-grid" ? canvas.widthPx : Math.min(720, canvas.widthCells * canvas.cellSize), height = width * 9 / 16;
  const crop = sourceIds ? null : canvas.mode === "a4-grid" ?
    { minX: 0, minY: 0, maxX: width, maxY: height } :
    { minX: -width / 2, minY: -height / 2, maxX: width / 2, maxY: height / 2 };
  const ids = sourceIds && new Set(sourceIds);
  const isStrokeVisible = stroke => commentsVisible || !isComment(stroke);
  const selected = all.filter(stroke => isStrokeVisible(stroke) && (ids ? resolvesStroke(stroke, ids) : overlaps(inkPaintedBounds(stroke, widthFor(stroke)), crop)));
  const paths = selected.map(stroke => ({ stroke, width: widthFor(stroke), box: previewInkBounds(stroke, widthFor(stroke), polygons) })).filter(item => item.box);
  const coverage = highlightCoverage(normalizeHighlights(data.highlights), { reserveId, concealed: polygons, clip: crop && boxPolygon(crop),
    isFragmentVisible: highlightFilter(all, { sourceIds, isStrokeVisible, requireOwner: protectedPreview }) });
  const painted = mergeBounds(...paths.map(item => item.box), coverage.bounds);
  const tagged = new Set(normalizeStrokeTags(data.strokeTags).flatMap(group => group.strokeIds));
  const web = data.version === 7 && Array.isArray(data.webLinks) ? data.webLinks : [];
  const linked = new Set(normalizeStrokeLinks(data.strokeLinks).concat(normalizeFileLinks(data.fileLinks),web).flatMap(group => group.sourceStrokeIds));
  const callouts = selected.filter(s => s.callout).map(s => ({ id: s.id, primitive: s.primitive, points: rectanglePolygon(s),
    createdAt: s.createdAt, callout: s.callout }));
  const holes = polygons.filter(polygon => paths.some(item => overlaps(inkPaintedBounds(item.stroke, item.width), bounds(polygon))));
  return { label: sourceIds ? tr("Рукописный источник Graphite", "Handwritten link source in Graphite") : canvas.mode === "a4-grid" ? tr("Начало листа Graphite", "Top of the Graphite page") : tr("Область начала координат Graphite", "Graphite canvas near the origin"),
    box: crop || painted, crop: !!crop, coverage: { d: coverage.d }, polygons, holes, callouts,
    paths: paths.map(({stroke,width}) => previewStroke(stroke, width, doc.body,
      { baseInk, tagged: resolvesStroke(stroke, tagged), linked: resolvesStroke(stroke, linked) })) };
}

function drawPreview(doc, { label, box, crop, coverage, polygons, holes, callouts, paths }) {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.classList.add("graphite-static-preview");svg.setAttribute("role", "img");svg.setAttribute("aria-label", label);
  if (!box) { svg.setAttribute("viewBox", "0 0 120 32"); return svg; }
  const pad = crop ? 0 : 6;
  const viewWidth = Math.max(16, box.maxX - box.minX + pad * 2), viewHeight = Math.max(16, box.maxY - box.minY + pad * 2);
  const scale = Math.min(1, (crop ? 320 : 300) / viewWidth, (crop ? 180 : 100) / viewHeight);
  svg.setAttribute("viewBox", `${box.minX - pad} ${box.minY - pad} ${viewWidth} ${viewHeight}`);
  svg.setAttribute("width", String(viewWidth * scale));svg.setAttribute("height", String(viewHeight * scale));
  if (svg.style) svg.style.overflow = "hidden";
  if (crop) svg.classList.add("is-file-preview");
  const create = (tag, attributes = {}) => { const element = doc.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value)); return element; };
  renderCallouts(svg, callouts, create, { concealed: polygons, box });
  renderHighlightCoverage(svg, coverage, create);
  const mask = paths.length && concealmentMask(svg, holes, create, { minX: box.minX - pad, minY: box.minY - pad, maxX: box.maxX + pad, maxY: box.maxY + pad });
  for (const attributes of paths) {
    const path = create("path", attributes);
    if (mask) path.setAttribute("mask", mask);
    svg.appendChild(path);
  }
  return svg;
}
module.exports = { staticPreview, renderPreviewSnapshot };
