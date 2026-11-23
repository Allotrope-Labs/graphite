const { createId } = require("./geometry");
const { strokeIdentityIds, resolvesStroke } = require("./stroke-identity");
const ids = values => [...new Set((Array.isArray(values) ? values : []).filter(value => typeof value === "string" && value))];

// The stored text is Obsidian's link destination, not markup and not a second
// cached absolute path. Resolution always uses the drawing's current path.
function parseFileLink(value) {
  if (typeof value !== "string") return null;
  let text = value.trim(), alias = "";
  const wiki = /^!?\[\[([\s\S]+)\]\]$/.exec(text);
  const markdown = /^!?\[([^\]]*)\]\(([^\n]+)\)$/.exec(text);
  if (wiki) { const parts = wiki[1].split("|"); text = parts.shift().trim(); alias = parts.join("|").trim(); }
  else if (markdown) { alias = markdown[1]; text = markdown[2].replace(/^<|>$/g, ""); try { text = decodeURI(text); } catch {} }
  if (!text || /[\r\n\u0000]/.test(text) || /^[a-z][a-z\d+.-]*:/i.test(text)) return null;
  return { linkText: text, alias };
}
const targetKey = target => target.linkText;
function normalizeTargets(raw) {
  const keys = new Set(), seen = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap(item => {
    const parsed = parseFileLink(item?.linkText);
    if (!parsed || typeof item.id !== "string" || !item.id || seen.has(item.id) || keys.has(parsed.linkText)) return [];
    keys.add(parsed.linkText); seen.add(item.id);
    return [{ id: item.id, linkText: parsed.linkText, alias: typeof item.alias === "string" ? item.alias : parsed.alias }];
  });
}
function normalizeFileLinks(raw) {
  const seen = new Set();
  return (Array.isArray(raw) ? raw : []).flatMap(group => {
    if (!group || typeof group.id !== "string" || !group.id || seen.has(group.id)) return [];
    const sourceStrokeIds = ids(group.sourceStrokeIds), targets = normalizeTargets(group.targets);
    if (!sourceStrokeIds.length || !targets.length) return [];
    seen.add(group.id); return [{ id: group.id, sourceStrokeIds, targets }];
  });
}
function pruneFileLinks(document) {
  if (!document.fileLinks?.length) return;
  const available = new Set(document.getContentStrokes().flatMap(strokeIdentityIds));
  document.fileLinks = normalizeFileLinks(document.fileLinks).flatMap(group => {
    const sourceStrokeIds = group.sourceStrokeIds.filter(id => available.has(id));
    return sourceStrokeIds.length ? [{ ...group, sourceStrokeIds }] : [];
  });
}

class FileLinks {
  constructor(engine) { this.engine = engine; }
  get all() { return this.engine.document.fileLinks || []; }
  get(id) { return this.all.find(group => group.id === id) || null; }
  resolve(selected) { const set = new Set(selected); return this.engine.getContentStrokes().filter(stroke => resolvesStroke(stroke, set)); }
  sources(group) { return this.resolve(group?.sourceStrokeIds || []); }
  groups(stroke) { return this.all.filter(group => resolvesStroke(stroke, new Set(group.sourceStrokeIds))); }
  selection(selected) {
    const strokes = this.resolve(selected), result = new Map();
    for (const stroke of strokes) for (const group of this.groups(stroke)) for (const target of group.targets) {
      const key = targetKey(target), item = result.get(key) || { ...target, targetIds: [], count: 0, total: strokes.length, members: new Set() };
      if (!item.targetIds.includes(target.id)) item.targetIds.push(target.id);
      item.members.add(stroke.id); item.count = item.members.size; result.set(key, item);
    }
    return [...result.values()].map(({ members, ...item }) => item);
  }
  edit(selected, transform, { consumeStrokeId, label = "file-links-edit" } = {}) {
    const strokes = this.resolve(selected).filter(stroke => stroke.id !== consumeStrokeId);
    if (!strokes.length) return false;
    const selectedIds = new Set(strokes.flatMap(strokeIdentityIds)), next = [];
    let changed = false;
    const apply = targets => normalizeTargets(transform(targets.map(target => ({ ...target }))));
    for (const group of this.all) {
      const part = strokes.filter(stroke => resolvesStroke(stroke, new Set(group.sourceStrokeIds)));
      if (!part.length) { next.push(group); continue; }
      const targets = apply(group.targets);
      if (JSON.stringify(targets) === JSON.stringify(group.targets)) { next.push(group); continue; }
      changed = true;
      const remainder = group.sourceStrokeIds.filter(id => !selectedIds.has(id));
      if (remainder.length) next.push({ ...group, sourceStrokeIds: remainder });
      if (targets.length) next.push({ id: remainder.length ? createId("file-links") : group.id,
        sourceStrokeIds: ids(part.flatMap(strokeIdentityIds)), targets });
    }
    const uncovered = strokes.filter(stroke => !this.groups(stroke).length), additions = apply([]);
    if (uncovered.length && additions.length) {
      changed = true; next.push({ id: createId("file-links"), sourceStrokeIds: ids(uncovered.flatMap(strokeIdentityIds)), targets: additions });
    }
    if (!changed) return false;
    const document = this.engine.document, before = document.captureHistoryState();
    document.fileLinks = next;
    if (consumeStrokeId) {
      document.removeStrokes([consumeStrokeId]);
      for (const stroke of document.getContentStrokes()) if (stroke.ellipseId === consumeStrokeId) delete stroke.ellipseId;
    }
    this.engine.recentGestureStrokes = [];
    this.engine.history.record({ label, before, after: document.captureHistoryState() });
    return true;
  }
  add(selected, value, options) {
    const target = typeof value === "string" ? parseFileLink(value) : parseFileLink(value?.linkText);
    if (!target) return false;
    target.id = createId("file-target"); if (typeof value?.alias === "string") target.alias = value.alias;
    return this.edit(selected, targets => targets.some(item => targetKey(item) === targetKey(target)) ? targets : [...targets, target],
      { ...options, label: "file-links-add" });
  }
  remove(selected, targetId, options) {
    const keys = new Set(typeof targetId === "object" ? targetId.targetIds || [targetId.id] : [targetId]);
    return this.edit(selected, targets => targets.filter(target => !keys.has(target.id)), { ...options, label: "file-links-remove" });
  }
  replace(selected, targetId, value, options) {
    const target = typeof value === "string" ? parseFileLink(value) : parseFileLink(value?.linkText);
    if (!target) return false;
    if (typeof value?.alias === "string") target.alias = value.alias;
    const keys = new Set(typeof targetId === "object" ? targetId.targetIds || [targetId.id] : [targetId]);
    return this.edit(selected, targets => targets.map(item => keys.has(item.id) ? { ...target, id: item.id } : item),
      { ...options, label: "file-links-replace" });
  }
  // External renames rebase every snapshot, rather than creating an undoable
  // drawing edit which could resurrect a destination that no longer exists.
  rebase(update) {
    const apply = state => { if (state?.fileLinks) state.fileLinks = state.fileLinks.map(group => ({ ...group,
      targets: group.targets.map(target => ({ ...target, ...update(target, group) })) })); };
    apply(this.engine.document);
    for (const entry of this.engine.history.entries) { apply(entry.before); apply(entry.after); }
  }
}
module.exports = { FileLinks, normalizeFileLinks, pruneFileLinks, parseFileLink };
