const { createId, bboxOfStrokes } = require("./geometry");
const { strokeIdentityIds, resolvesStroke } = require("./stroke-identity");
const { visualInk } = require("./stroke-selection");
const { BASE_STROKE_WIDTH, baseStrokeWidth } = require("./ink-style");

const STROKE_WIDTH_MAX = 150;
const STROKE_WIDTH_STEP = 15;
const uniqueIds = values => [...new Set((Array.isArray(values) ? values : []).filter(id => typeof id === "string" && id))];

function normalizeStrokeWidthModifiers(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap(group => {
    if (!group || typeof group.id !== "string" || !group.id || seen.has(group.id) || !Number.isFinite(group.increase)) return [];
    // Keep saved percentages exact, including values from the previous 10% UI.
    const increase = Math.max(0, Math.min(STROKE_WIDTH_MAX, Math.round(group.increase))), strokeIds = uniqueIds(group.strokeIds);
    if (!increase || !strokeIds.length) return [];
    seen.add(group.id); return [{ id: group.id, strokeIds, increase }];
  });
}

// Called after completed replacements/deletions, never during a wet -> node transfer.
// A malformed file may address the same live stroke through different aliases.
// First valid group wins the entire logical stroke, deterministically.
function pruneStrokeWidthModifiers(document) {
  if (!document.strokeWidthModifiers?.length) return;
  const strokes = require("./retained-content").retainedStrokes(document), claimed = new Set(), retained = new Set(document.retainedStrokeIds || []);
  document.strokeWidthModifiers = normalizeStrokeWidthModifiers(document.strokeWidthModifiers).flatMap(group => {
    const selected = new Set(group.strokeIds), members = strokes.filter(stroke =>
      resolvesStroke(stroke, selected) && !strokeIdentityIds(stroke).some(id => claimed.has(id)));
    const strokeIds = uniqueIds(members.flatMap(strokeIdentityIds).concat(group.strokeIds.filter(id => retained.has(id))));
    for (const id of strokeIds) claimed.add(id);
    return strokeIds.length ? [{ ...group, strokeIds }] : [];
  });
}

function paintedBounds(strokes, widthFor = baseStrokeWidth) {
  return bboxOfStrokes(strokes.map(stroke => {
    const box = visualInk(stroke).bbox, radius = widthFor(stroke) / 2;
    return { bbox: { minX: box.minX - radius, minY: box.minY - radius, maxX: box.maxX + radius, maxY: box.maxY + radius } };
  }));
}

class StrokeWidthModifiers {
  constructor(engine) { this.engine = engine; this.groups = null; this.index = new Map(); }
  get all() { return this.engine.document.strokeWidthModifiers || []; }
  get(id) { return this.all.find(group => group.id === id) || null; }
  resolve(ids) { const selected = new Set(ids); return this.engine.getContentStrokes().filter(stroke => resolvesStroke(stroke, selected)); }
  group(stroke) {
    if (this.groups !== this.all) {
      this.groups = this.all; this.index = new Map();
      for (const group of this.all) for (const id of group.strokeIds) if (!this.index.has(id)) this.index.set(id, group);
    }
    for (const id of strokeIdentityIds(stroke)) if (this.index.has(id)) return this.index.get(id);
    return null;
  }
  increase(stroke) { return this.group(stroke)?.increase || 0; }
  width(stroke) { return baseStrokeWidth(stroke) * (1 + this.increase(stroke) / 100); }
  bounds(strokes) { return paintedBounds(strokes, stroke => this.width(stroke)); }
  selection(ids) {
    const strokes = this.resolve(ids), values = strokes.map(stroke => this.increase(stroke)).sort((a, b) => a - b);
    return { count: strokes.length, mixed: values.some(value => value !== values[0]), increase: values[Math.floor(values.length / 2)] || 0 };
  }
  set(ids, increase, { consumeStrokeId, recordHistory = true } = {}) {
    if (!Array.isArray(ids) || !Number.isInteger(increase) || increase < 0 || increase > STROKE_WIDTH_MAX) return false;
    const strokes = this.resolve(ids).filter(stroke => stroke.id !== consumeStrokeId);
    if (!strokes.length || strokes.every(stroke => this.increase(stroke) === increase)) return false;
    const document = this.engine.document, before = recordHistory ? document.captureHistoryState() : null;
    const selected = new Set(strokes.flatMap(strokeIdentityIds)), next = [];
    let retainedId = null;
    for (const group of this.all) {
      if (!group.strokeIds.some(id => selected.has(id))) { next.push(group); continue; }
      const remainder = group.strokeIds.filter(id => !selected.has(id));
      if (remainder.length) next.push({ ...group, strokeIds: remainder });
      else if (!retainedId) retainedId = group.id;
    }
    if (increase) next.push({ id: retainedId || createId("stroke-width"), strokeIds: [...selected], increase });
    document.strokeWidthModifiers = next;
    const wave = document.getContentStrokes().find(stroke => stroke.id === consumeStrokeId && ["wave","ellipse"].includes(stroke.primitive));
    if (wave) document.removeStrokes([wave.id]);
    if (wave) for (const stroke of document.getContentStrokes()) if(stroke.ellipseId===wave.id) delete stroke.ellipseId;
    this.engine.recentGestureStrokes = [];
    if (recordHistory) this.engine.history.record({ label: "stroke-width", before, after: document.captureHistoryState() });
    return true;
  }
}

module.exports = { BASE_STROKE_WIDTH, STROKE_WIDTH_MAX, STROKE_WIDTH_STEP, StrokeWidthModifiers, normalizeStrokeWidthModifiers, pruneStrokeWidthModifiers, paintedBounds };
