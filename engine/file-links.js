const { createId } = require("./geometry");
const { strokeIdentityIds, resolvesStroke } = require("./stroke-identity");
const { webQuery } = require('./web-links');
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
const targetKey = target => target.kind === 'web' ? `web:${target.url}` : `file:${target.linkText}`;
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
function pruneFileLinks(document, index) {
  if (!document.fileLinks?.length) return;
  const available = index || require("./retained-content").retainedIds(document);
  document.fileLinks = normalizeFileLinks(document.fileLinks).flatMap(group => {
    const sourceStrokeIds = group.sourceStrokeIds.filter(id => available.has(id));
    return sourceStrokeIds.length ? [{ ...group, sourceStrokeIds }] : [];
  });
}

class FileLinks {
  constructor(engine) { this.engine = engine; }
  get all() { return this.engine.document.fileLinks || []; }
  get(id) { return this.all.find(group => group.id === id) || null; }
  resolve(selected) { return this.engine.document.content.resolve(selected); }
  sources(group) { return this.resolve(group?.sourceStrokeIds || []); }
  groups(stroke) { return this.engine.document.content.groups(stroke,this.all,'sourceStrokeIds'); }
  selection(selected) {
    const strokes = this.resolve(selected), result = new Map();
    for (const stroke of strokes) for (const group of this.groups(stroke)) for (const target of group.targets) {
      const key = targetKey(target), item = result.get(key) || { ...target, targetIds: [], count: 0, total: strokes.length, members: new Set() };
      if (!item.targetIds.includes(target.id)) item.targetIds.push(target.id);
      item.members.add(stroke.id); item.count = item.members.size; result.set(key, item);
    }
    return [...result.values()].map(({ members, ...item }) => item);
  }
  prepare(strokes, transform) {
    const selectedIds = new Set(strokes.flatMap(strokeIdentityIds)), next = [];
    let changed = false;
    const apply = targets => this.normalize(transform(targets.map(target => ({ ...target }))));
    for (const group of this.all) {
      const sources = new Set(group.sourceStrokeIds);
      const part = strokes.filter(stroke => resolvesStroke(stroke, sources));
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
    return changed ? next : this.all;
  }
  normalize(targets) { return normalizeTargets(targets); }
  edit(selected, transform, { consumeStrokeId, label = 'file-links-edit' } = {}) {
    const strokes = this.resolve(selected).filter(stroke => stroke.id !== consumeStrokeId);
    if (!strokes.length) return false;
    return this.commit(this.prepare(strokes,transform),this.engine.document.webLinks,consumeStrokeId,label);
  }
  commit(files,web,consumeStrokeId,label) {
    if (files === this.engine.document.fileLinks && web === this.engine.document.webLinks) return false;
    const document = this.engine.document, before = document.captureHistoryState();
    document.fileLinks = files;
    document.webLinks = web;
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
    const rewrite = links => links.map(group=>({...group,
      targets:group.targets.map(target=>({...target,...update(target,group)}))}));
    const d=this.engine.document;
    d.fileLinks=rewrite(d.fileLinks);
    this.engine.history.rebase(state=>state.fileLinks?.length ? {...state,fileLinks:rewrite(state.fileLinks)} : state);
  }
}

class WebGroups extends FileLinks {
  get all() { return this.engine.document.webLinks; }
  normalize(targets) { return targets; }
}

// Both branches are prepared before touching the document. In particular a
// cross-kind replacement only follows members which actually had the old URL.
class Destinations {
  constructor(engine) { this.engine = engine; this.web = new WebGroups(engine); }
  selection(ids) {
    return [...this.engine.files.selection(ids),...this.web.selection(ids)]
      .map(target => ({...target,kind:target.kind || 'file',key:targetKey(target)}));
  }
  add(ids,value,options) { return this.change(ids,null,value,options); }
  remove(ids,old,options) { return this.change(ids,old,null,options); }
  replace(ids,old,value,options) { return this.change(ids,old,value,options); }
  change(selected,old,value,{consumeStrokeId}={}) {
    const {files,document} = this.engine;
    let strokes = files.resolve(selected).filter(stroke => stroke.id !== consumeStrokeId);
    if (!strokes.length || (!old && !value)) return false;
    const branch = target => target.kind === 'web' ? this.web : files;
    const next = new Map([[files,files.all],[this.web,this.web.all]]);
    const matches = target => targetKey(target) === targetKey(old) && (old.targetIds || [old.id]).includes(target.id);
    if (old) {
      const source = branch(old);
      strokes = strokes.filter(stroke => source.groups(stroke).some(group => group.targets.some(matches)));
      if (!strokes.length) return false;
      next.set(source,source.prepare(strokes,targets => targets.filter(target => !matches(target))));
    }
    if (value != null) {
      const text = typeof value === 'string' ? value : value.url ?? value.linkText;
      const parsed = webQuery(text) || parseFileLink(text);
      if (!parsed || parsed.error || (value.kind === 'web' && parsed.kind !== 'web')) return false;
      if (old && targetKey(old) === targetKey(parsed)) return false;
      const dest = branch(parsed);
      if (dest === this.web && Object.hasOwn(document.extraData,'webLinks')) return false;
      const alias = value.alias ?? parsed.alias;
      if (typeof alias !== 'string' || dest === this.web && /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/.test(alias)) return false;
      const target = {...parsed,alias,id:createId(dest === files ? 'file-target' : 'web-target')};
      const missing = strokes.filter(stroke => !dest.groups(stroke).some(group => group.targets.some(t => targetKey(t) === targetKey(target))));
      if (old && dest === branch(old) && missing.length === strokes.length) {
        // A replacement in the same list keeps both its position and its ID.
        next.set(dest,dest.prepare(strokes,targets=>targets.map(item=>matches(item)?{...item,...parsed,alias}:item)));
      }
      // Adding one group for the missing members avoids duplicating a target
      // on overlapping groups with other assignments.
      else if (missing.length) next.set(dest,[...next.get(dest),{id:createId(dest === files ? 'file-links' : 'web-links'),
        sourceStrokeIds:ids(missing.flatMap(strokeIdentityIds)),targets:[target]}]);
    }
    return files.commit(next.get(files),next.get(this.web),consumeStrokeId,`file-links-${!old?'add':value?'replace':'remove'}`);
  }
}
module.exports = { FileLinks, Destinations, normalizeFileLinks, pruneFileLinks, parseFileLink, targetKey };
