const { normalizeTag, tagKey } = require("../../engine/tag-names");
const { normalizeStrokeTags } = require("../../engine/stroke-tags");
const { strokeIdentityIds } = require("../../engine/stroke-identity");
const EXTENSIONS = new Set(["gph", "graphite"]);

function isGraphite(file) { return !!file && EXTENSIONS.has(file.extension?.toLowerCase()); }

function tagProjection(raw) {
  let data;
  try { data = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return { text: "", cache: {}, groups: [] }; }
  const strokes = [...(Array.isArray(data?.wetStrokes) ? data.wetStrokes : []),
    ...(Array.isArray(data?.nodes) ? data.nodes.flatMap(node => Array.isArray(node?.strokes) ? node.strokes : []) : [])];
  const available = new Set(strokes.filter(stroke => stroke && typeof stroke.id === "string").flatMap(strokeIdentityIds));
  const groups = normalizeStrokeTags(data?.strokeTags).flatMap(group => {
    const strokeIds = group.strokeIds.filter(id => available.has(id));
    return strokeIds.length ? [{ ...group, strokeIds }] : [];
  });
  const tags = new Map();
  for (const group of groups) {
    if (!Array.isArray(group?.strokeIds) || !group.strokeIds.some(id => typeof id === "string" && id)) continue;
    for (const value of Array.isArray(group.tags) ? group.tags : []) {
      const tag = normalizeTag(value);
      if (tag && !tags.has(tagKey(tag))) tags.set(tagKey(tag), tag);
    }
  }
  const entries = [], lines = [];
  let offset = 0;
  for (const tag of tags.values()) {
    const line = lines.length;
    entries.push({ tag, position: { start: { line, col: 0, offset }, end: { line, col: tag.length, offset: offset + tag.length } } });
    lines.push(tag); offset += tag.length + 1;
  }
  return { text: lines.join("\n"), cache: entries.length ? { tags: entries } : {}, groups };
}

class VaultTagIndex {
  constructor(app, onChange = () => {}) {
    this.app = app; this.onChange = onChange; this.entries = new Map();
    this.revisions = new Map(); this.events = []; this.closed = false;
    this.cachedCatalog = null;
  }
  async start() {
    const vault = this.app.vault;
    const listen = (name, callback) => this.events.push(vault.on(name, callback));
    this.metadataEvent = this.app.metadataCache?.on?.("changed", () => { this.cachedCatalog = null; });
    listen("create", file => { this.cachedCatalog = null; if (isGraphite(file)) void this.read(file); });
    listen("modify", file => { if (isGraphite(file)) void this.read(file); });
    listen("rename", (file, oldPath) => {
      this.cachedCatalog = null;
      this.remove(oldPath, file);
      if (file.children) for (const path of this.entries.keys()) if (path.startsWith(`${oldPath}/`)) this.remove(path, file);
      if (isGraphite(file)) void this.read(file);
      else if (file.children) this.rescan();
    });
    listen("delete", file => {
      this.cachedCatalog = null;
      this.remove(file.path, file);
      if (file.children) for (const path of this.entries.keys()) if (path.startsWith(`${file.path}/`)) this.remove(path, file);
    });
    await this.rescan();
  }
  async rescan() {
    const files = this.app.vault.getFiles().filter(isGraphite);
    let cursor = 0;
    await Promise.all(Array.from({ length: Math.min(4, files.length) }, async () => {
      while (!this.closed && cursor < files.length) await this.read(files[cursor++]);
    }));
  }
  async read(file) {
    const path = file.path, revision = (this.revisions.get(path) || 0) + 1;
    this.revisions.set(path, revision);
    try {
      const raw = await this.app.vault.cachedRead(file);
      if (this.closed || this.revisions.get(path) !== revision || file.path !== path ||
          this.app.vault.getAbstractFileByPath(path) !== file) return;
      const entry = { ...tagProjection(raw), file, path, revision };
      const previous = this.entries.get(path);
      this.entries.set(path, entry);
      if (!previous || previous.text !== entry.text) { this.cachedCatalog = null; this.onChange(file, entry); }
    } catch (error) { if (!this.closed && this.revisions.get(path) === revision) console.error(`Graphite: tag index could not read ${path}`, error); }
  }
  remove(path, file) {
    this.revisions.set(path, (this.revisions.get(path) || 0) + 1);
    this.cachedCatalog = null;
    if (this.entries.delete(path)) this.onChange(file, null);
  }
  get(path) { return this.entries.get(path); }
  catalog() {
    if (this.cachedCatalog) return this.cachedCatalog.slice();
    const tags = new Map();
    this.app.metadataCache?.iterateFileCache?.((_path, cache) => {
      for (const item of cache.tags || []) if (normalizeTag(item.tag)) tags.set(tagKey(item.tag), item.tag);
      const frontmatter = cache.frontmatter?.tags;
      for (const value of Array.isArray(frontmatter) ? frontmatter : typeof frontmatter === "string" ? frontmatter.split(/[,\s]+/) : []) {
        const tag = normalizeTag(value); if (tag) tags.set(tagKey(tag), tag);
      }
    });
    for (const entry of this.entries.values()) for (const item of entry.cache.tags || []) if (!tags.has(tagKey(item.tag))) tags.set(tagKey(item.tag), item.tag);
    this.cachedCatalog = [...tags.values()].sort((a, b) => a.localeCompare(b));
    return this.cachedCatalog.slice();
  }
  close() {
    this.closed = true;
    for (const event of this.events) this.app.vault.offref(event);
    if (this.metadataEvent) this.app.metadataCache.offref(this.metadataEvent);
    this.events = []; this.entries.clear(); this.revisions.clear();
  }
}

module.exports = { VaultTagIndex, isGraphite, normalizeTag, tagKey, tagProjection };
