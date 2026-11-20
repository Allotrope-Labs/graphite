const { createId } = require("./geometry");
const { strokeIdentityIds, resolvesStroke } = require("./stroke-identity");
const { normalizeTag, tagKey, uniqueTags } = require("./tag-names");
const ids = values => [...new Set((Array.isArray(values) ? values : []).filter(id => typeof id === "string" && id))];

function normalizeStrokeTags(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap(group => {
    if (!group || typeof group.id !== "string" || !group.id || seen.has(group.id)) return [];
    const strokeIds = ids(group.strokeIds), tags = uniqueTags(group.tags);
    if (!strokeIds.length || !tags.length) return [];
    seen.add(group.id); return [{ id: group.id, strokeIds, tags }];
  });
}

function pruneStrokeTags(document) {
  if (!document.strokeTags?.length) return;
  const available = new Set(document.getContentStrokes().flatMap(strokeIdentityIds));
  document.strokeTags = normalizeStrokeTags(document.strokeTags).flatMap(group => {
    const strokeIds = group.strokeIds.filter(id => available.has(id));
    return strokeIds.length ? [{ ...group, strokeIds }] : [];
  });
}

class StrokeTags {
  constructor(engine) { this.engine = engine; }
  get all() { return this.engine.document.strokeTags; }
  get(id) { return this.all.find(group => group.id === id) || null; }
  resolve(selected) { const set = new Set(selected); return this.engine.getContentStrokes().filter(stroke => resolvesStroke(stroke, set)); }
  strokes(group) { return this.resolve(group?.strokeIds || []); }
  groups(stroke) { return this.all.filter(group => resolvesStroke(stroke, new Set(group.strokeIds))); }
  tags(stroke) { return uniqueTags(this.groups(stroke).flatMap(group => group.tags)); }
  selection(selected) {
    const strokes = this.resolve(selected), counts = new Map();
    for (const stroke of strokes) for (const tag of this.tags(stroke)) {
      const key = tagKey(tag), item = counts.get(key) || { tag, count: 0, total: strokes.length };
      item.count++; counts.set(key, item);
    }
    return [...counts.values()];
  }
  edit(selected, transform, { consumeStrokeId, label = "stroke-tags-edit" } = {}) {
    const strokes = this.resolve(selected).filter(stroke => stroke.id !== consumeStrokeId);
    if (!strokes.length) return false;
    const selectedIds = new Set(strokes.flatMap(strokeIdentityIds));
    const changed = strokes.some(stroke => {
      const before = this.tags(stroke).map(tagKey).sort();
      const after = uniqueTags(transform(this.tags(stroke))).map(tagKey).sort();
      return before.join("\n") !== after.join("\n");
    });
    if (!changed) return false;
    const document = this.engine.document, before = document.captureHistoryState(), next = [];
    // Split only touched groups; equal tags never merge unrelated selections.
    for (const group of this.all) {
      const selectedPart = ids(strokes.filter(stroke => resolvesStroke(stroke, new Set(group.strokeIds))).flatMap(strokeIdentityIds));
      if (!selectedPart.length) { next.push(group); continue; }
      const tags = uniqueTags(transform(group.tags));
      if (tags.map(tagKey).sort().join("\n") === group.tags.map(tagKey).sort().join("\n")) { next.push(group); continue; }
      const remainder = group.strokeIds.filter(id => !selectedIds.has(id));
      if (remainder.length) next.push({ ...group, strokeIds: remainder });
      if (tags.length) next.push({ id: remainder.length ? createId("stroke-tags") : group.id, strokeIds: selectedPart, tags });
    }
    const additions = uniqueTags(transform([])), uncovered = strokes.filter(stroke => !this.groups(stroke).length).flatMap(strokeIdentityIds);
    if (uncovered.length && additions.length) next.push({ id: createId("stroke-tags"), strokeIds: ids(uncovered), tags: additions });
    document.strokeTags = next;
    if (consumeStrokeId) {
      document.removeStrokes([consumeStrokeId]);
      for (const stroke of document.getContentStrokes()) if (stroke.ellipseId === consumeStrokeId) delete stroke.ellipseId;
    }
    this.engine.recentGestureStrokes = [];
    this.engine.history.record({ label, before, after: document.captureHistoryState() });
    return true;
  }
  add(selected, value, options) { const tag = normalizeTag(value); return !!tag && this.edit(selected, tags => uniqueTags([...tags, tag]), { ...options, label: "stroke-tags-add" }); }
  remove(selected, value, options) { return this.edit(selected, tags => value ? tags.filter(tag => tagKey(tag) !== tagKey(value)) : [], { ...options, label: "stroke-tags-remove" }); }
  replace(selected, from, value, options) {
    const tag = normalizeTag(value);
    return !!tag && this.edit(selected, tags => tags.some(item => tagKey(item) === tagKey(from)) ? uniqueTags(tags.map(item => tagKey(item) === tagKey(from) ? tag : item)) : tags,
      { ...options, label: "stroke-tags-replace" });
  }
}
module.exports = { StrokeTags, normalizeStrokeTags, pruneStrokeTags };
