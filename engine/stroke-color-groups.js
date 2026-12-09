const { createId } = require("./geometry");
const { strokeIdentityIds, resolvesStroke } = require("./stroke-identity");
const { normalizeColor, sameColor } = require("./color-values");
const unique = values => [...new Set((Array.isArray(values) ? values : []).filter(id => typeof id === "string" && id))];
function normalizeStrokeColorGroups(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap(group => {
    const strokeIds = unique(group?.strokeIds);
    if (!group || typeof group.id !== "string" || !group.id || seen.has(group.id) || !strokeIds.length) return [];
    seen.add(group.id); return [{ id: group.id, strokeIds }];
  });
}
function pruneStrokeColorGroups(document) {
  const strokes = require("./retained-content").retainedStrokes(document), claimed = new Set(), retained = new Set(document.retainedStrokeIds || []);
  document.strokeColorGroups = normalizeStrokeColorGroups(document.strokeColorGroups).flatMap(group => {
    const selected = new Set(group.strokeIds), members = strokes.filter(stroke => normalizeColor(stroke.color) && resolvesStroke(stroke, selected) && !strokeIdentityIds(stroke).some(id => claimed.has(id)));
    const strokeIds = unique(members.flatMap(strokeIdentityIds).concat(group.strokeIds.filter(id => retained.has(id)))); strokeIds.forEach(id => claimed.add(id));
    return strokeIds.length ? [{ ...group, strokeIds }] : [];
  });
}
function paint(stroke, color) {
  if (color) stroke.color = normalizeColor(color); else delete stroke.color;
  if (stroke.primitiveSources) stroke.primitiveSources = stroke.primitiveSources.map(source => { const next = { ...source }; paint(next, color); return next; });
  if (stroke.originalStrokes) stroke.originalStrokes = stroke.originalStrokes.map(source => { const next = { ...source }; paint(next, color); return next; });
  if (stroke.symbol) stroke.symbol = { ...stroke.symbol, originalStrokes: (stroke.symbol.originalStrokes || []).map(source => { const next = { ...source }; paint(next, color); return next; }) };
}
class StrokeColorGroups {
  constructor(engine) { this.engine = engine; }
  get all() { return this.engine.document.strokeColorGroups || []; }
  resolve(ids) { const set = new Set(ids); return this.engine.getContentStrokes().filter(stroke => resolvesStroke(stroke, set)); }
  group(stroke) { return this.all.find(group => resolvesStroke(stroke, new Set(group.strokeIds))) || null; }
  selection(ids) {
    const strokes = this.resolve(ids), color = strokes[0]?.color || null;
    return { count: strokes.length, color, mixed: strokes.some(stroke => !sameColor(stroke.color, color)) };
  }
  set(ids, value, { consumeStrokeId, recordHistory = true } = {}) {
    const color = value == null ? null : normalizeColor(value);
    if (!Array.isArray(ids) || value != null && !color) return false;
    const strokes = this.resolve(ids).filter(stroke => stroke.id !== consumeStrokeId);
    if (!strokes.length) return false;
    const document = this.engine.document, wave = document.getContentStrokes().find(stroke => stroke.id === consumeStrokeId && ["wave","ellipse"].includes(stroke.primitive));
    if (!wave && strokes.every(stroke => sameColor(stroke.color, color))) return false;
    const before = recordHistory ? document.captureHistoryState() : null, selected = new Set(strokes.flatMap(strokeIdentityIds)), next = [];
    let retainedId = null;
    for (const group of this.all) {
      if (!group.strokeIds.some(id => selected.has(id))) { next.push(group); continue; }
      const remainder = group.strokeIds.filter(id => !selected.has(id));
      if (remainder.length) next.push({ ...group, strokeIds: remainder });
      else retainedId ||= group.id;
    }
    if (color) next.push({ id: retainedId || createId("stroke-color"), strokeIds: [...selected] });
    document.strokeColorGroups = next;
    for (const stroke of strokes) { paint(stroke, color); this.engine.primitiveCache.delete(stroke); }
    if (wave) document.removeStrokes([wave.id]);
    if (wave) for (const stroke of document.getContentStrokes()) if(stroke.ellipseId===wave.id) delete stroke.ellipseId;
    this.engine.recentGestureStrokes = [];
    if (recordHistory) this.engine.history.record({ label: "text-color", before, after: document.captureHistoryState() });
    return true;
  }
}
module.exports = { StrokeColorGroups, normalizeStrokeColorGroups, pruneStrokeColorGroups };
