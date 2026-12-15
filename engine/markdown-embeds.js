const { createId } = require("./geometry");
const { parseFileLink } = require("./file-links");
const { strokeIdentityIds, resolvesStroke } = require("./stroke-identity");
const { resolveOwner } = require("./flashcards");
const { rectanglePolygon } = require("./flashcard-geometry");
const { markdownLayout } = require("./markdown-geometry");
const { retainedIndex } = require("./retained-content");
const { validRect, rectOf, rectPolygon, containsRect, relativeRect, absoluteRect, absolutePoints, relativePoints, pathLength, normalizeFold } = require("./markdown-fold");
const { computeBBox } = require("./geometry");
const { refreshNode } = require("./tools/geometry");

function normalizeTarget(value) {
  const parsed = parseFileLink(typeof value === "string" ? value : value?.linkText);
  if (!parsed || !parsed.linkText.split("#")[0]) return null;
  const raw = value?.locator, hash = parsed.linkText.indexOf("#"), subpath = hash < 0 ? "" : parsed.linkText.slice(hash + 1);
  let locator = { kind: "file" };
  if (raw?.kind === "heading" && typeof raw.heading === "string" && raw.heading) locator = {
    kind: "heading", heading: raw.heading, ancestry: Array.isArray(raw.ancestry) ? raw.ancestry.filter(item => typeof item === "string") : [],
    line: Number.isInteger(raw.line) && raw.line >= 0 ? raw.line : null,
    occurrence: Number.isInteger(raw.occurrence) && raw.occurrence >= 0 ? raw.occurrence : 0,
    duplicates: Number.isInteger(raw.duplicates) && raw.duplicates > 0 ? raw.duplicates : 1 };
  else if (raw?.kind === "block" && typeof raw.id === "string" && raw.id) locator = { kind: "block", id: raw.id.replace(/^\^/, "") };
  else if (subpath.startsWith("^")) locator = { kind: "block", id: subpath.slice(1) };
  else if (subpath) locator = { kind: "heading", heading: subpath, ancestry: [], line: null, occurrence: 0, duplicates: 1 };
  return { linkText: parsed.linkText, locator };
}
function normalizeMarkdownEmbeds(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap(value => {
    const target = normalizeTarget(value?.target), ownerStrokeIds = [...new Set((Array.isArray(value?.ownerStrokeIds) ? value.ownerStrokeIds : []).filter(id => typeof id === "string" && id))];
    if (!target || !ownerStrokeIds.length || typeof value.id !== "string" || !value.id || seen.has(value.id)) return [];
    seen.add(value.id);
    const fold = normalizeFold(value.fold);
    return [{ id: value.id, ownerStrokeIds, target, layout: { width: Number.isFinite(value.layout?.width) && value.layout.width > 0 ? value.layout.width : 320,
      height: Number.isFinite(value.layout?.height) && value.layout.height > 0 ? value.layout.height : 240 }, ...(fold ? { fold } : {}) }];
  });
}
function pruneMarkdownEmbeds(document, index) {
  index ||= retainedIndex(document);
  const claimed = new Set(), retained = new Set(document.retainedStrokeIds || []);
  document.markdownEmbeds = normalizeMarkdownEmbeds(document.markdownEmbeds).filter(embed => {
    const owner = resolveOwner(embed, index.resolve(embed.ownerStrokeIds));
    if (!owner) return embed.ownerStrokeIds.some(id => retained.has(id));
    if (claimed.has(owner.id)) return false;
    claimed.add(owner.id); return true;
  });
}
class MarkdownEmbeds {
  constructor(engine) { this.engine = engine; }
  get all() { return this.engine.document.markdownEmbeds; }
  get(id) { return this.all.find(embed => embed.id === id) || null; }
  owner(embed) { return resolveOwner(embed, this.engine.document.content.resolve(embed?.ownerStrokeIds)); }
  forStroke(stroke) { return this.engine.document.content.groups(stroke,this.all,'ownerStrokeIds')[0] || null; }
  attach(strokeId, value, { analysis } = {}) {
    const target = normalizeTarget(value), owner = this.engine.getContentStrokes().find(stroke => stroke.id === strokeId), polygon = rectanglePolygon(owner);
    if (!target || !polygon) return false;
    const current = this.forStroke(owner);
    if (current && JSON.stringify(current.target) === JSON.stringify(target)) return false;
    if (!current) { analysis ||= this.engine.reserves.analyze(strokeId); if (!this.engine.reserves.valid(analysis)) return false; }
    const document = this.engine.document, before = document.captureHistoryState();
    if (!current) this.engine.reserves.archive(analysis);
    const embed = current ? { ...current, target } : { id: createId("markdown-embed"), ownerStrokeIds: strokeIdentityIds(owner), target,
      layout: markdownLayout(polygon) };
    document.markdownEmbeds = current ? this.all.map(item => item === current ? embed : item) : [...this.all, embed];
    this.engine.reserves.record(current ? "markdown-embed-change" : "markdown-embed-attach", before); return embed;
  }
  remove(id) {
    if (!this.get(id)) return false;
    const document = this.engine.document, before = document.captureHistoryState();
    document.markdownEmbeds = this.all.filter(embed => embed.id !== id);
    this.engine.reserves.record("markdown-embed-remove", before); return true;
  }
  replaceOwner(owner, replacement) {
    const document = this.engine.document;
    document.wetStrokes = document.wetStrokes.map(stroke => stroke === owner ? replacement : stroke);
    document.nodes = document.nodes.map(node => {
      if (!node.strokes.includes(owner)) return node;
      const next = { ...node, strokes: node.strokes.map(stroke => stroke === owner ? replacement : stroke) };
      refreshNode(next); return next;
    });
    document.rebuildIndexesAndGrid();
  }
  setFold(id, collapsed, expanded) {
    const embed = this.get(id), owner = embed && this.owner(embed), polygon = rectanglePolygon(owner);
    if (!polygon || !validRect(collapsed) || !validRect(expanded) || !containsRect(expanded, collapsed)) return false;
    const anchor = rectOf(polygon), sameRect = (a, b) => ["x", "y", "width", "height"].every(key => Math.abs(a[key] - b[key]) < 1e-7);
    if (embed.fold && sameRect(collapsed, anchor) && sameRect(expanded, absoluteRect(embed.fold.expanded, anchor))) return false;
    const original = embed.fold ? { ...embed.fold.original,
      points: absolutePoints(embed.fold.original.points, anchor) } : {
      points: owner.points, ...(Number.isFinite(owner.length) ? { lengthRatio: owner.length / pathLength(owner.points) } : {}),
      ...(typeof owner.manualTransform === "boolean" ? { manualTransform: owner.manualTransform } : {}) };
    const fold = { expanded: relativeRect(expanded, collapsed), original: { ...original, points: relativePoints(original.points, collapsed) } };
    const document = this.engine.document, before = document.captureHistoryState();
    const points = rectPolygon(collapsed).concat(rectPolygon(collapsed)[0]).map((p, i) => ({ ...owner.points[Math.min(i, owner.points.length - 1)], ...p }));
    const replacement = { ...owner, points, bbox: computeBBox(points), manualTransform: true, length: 2 * (collapsed.width + collapsed.height) };
    document.markdownEmbeds = this.all.map(item => item.id === id ? { ...item, fold } : item);
    this.replaceOwner(owner, replacement); this.engine.reserves.record("markdown-embed-fold", before); return this.get(id);
  }
  unfold(id) {
    const embed = this.get(id), owner = embed && this.owner(embed), polygon = rectanglePolygon(owner);
    if (!embed?.fold || !polygon) return false;
    const document = this.engine.document, before = document.captureHistoryState(), original = embed.fold.original;
    const points = absolutePoints(original.points, rectOf(polygon)), replacement = { ...owner, points, bbox: computeBBox(points) };
    if (original.manualTransform === undefined) delete replacement.manualTransform; else replacement.manualTransform = original.manualTransform;
    if (original.lengthRatio === undefined) delete replacement.length; else replacement.length = original.lengthRatio * pathLength(points);
    const { fold, ...normal } = embed;
    document.markdownEmbeds = this.all.map(item => item.id === id ? normal : item);
    this.replaceOwner(owner, replacement); this.engine.reserves.record("markdown-embed-unfold", before); return this.get(id);
  }
}
module.exports = { MarkdownEmbeds, normalizeTarget, normalizeMarkdownEmbeds, pruneMarkdownEmbeds };
