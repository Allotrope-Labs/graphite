const { parseFileLink } = require("../../engine/file-links");
const { isGraphite, tagProjection } = require("../obsidian-tags/vault-index");

// Update structured destinations by stable IDs. Projected search offsets are
// intentionally never passed to a JSON text replacement operation.
function updateJSON(raw, changes) {
  const data = JSON.parse(raw);
  if (!data || Array.isArray(data) || typeof data !== "object" || (data.version != null && data.version > 3) ||
      (data.format && data.format !== "graphite")) throw new Error("Неподдерживаемый документ Graphite");
  let changed = false;
  for (const group of data.fileLinks || []) for (const target of group.targets || []) {
    const change = changes.find(item => item.groupId === group.id && item.targetId === target.id &&
      (!item.oldLink || item.oldLink === target.linkText));
    if (change && target.linkText !== change.linkText) { target.linkText = change.linkText; changed = true; }
  }
  return changed ? JSON.stringify(data) : raw;
}

class ReferenceUpdater {
  constructor(app, index, views) { this.app = app; this.index = index; this.views = views; this.restore = []; this.jobs = new Map(); this.events = []; this.closed = false; }
  start() {
    const registry = this.app.metadataCache?.linkUpdaters || this.app.fileManager?.linkUpdaters;
    if (!registry) { this.status = "Обновление ссылок недоступно в этой версии Obsidian"; return false; }
    for (const extension of ["gph", "graphite"]) {
      const previous = registry[extension];
      const updater = {
        iterateReferences: callback => {
          this.iterateReferences(extension, callback);
        },
        iterateReferencesForFile: (path, callback) => { for (const ref of this.index.get(path)?.cache.links || []) callback(ref); },
        applyUpdates: (file, updates) => this.applyUpdates(file, updates),
        renameSubpath: (file, oldPath, newPath) => this.renameSubpath(file, oldPath, newPath)
      };
      registry[extension] = updater;
      this.restore.push(() => { if (registry[extension] === updater) { if (previous) registry[extension] = previous; else delete registry[extension]; } });
    }
    const cache = this.app.metadataCache;
    const manager = this.app.fileManager;
    if (typeof manager?.runAsyncLinkUpdate === "function") {
      const original = manager.runAsyncLinkUpdate, updater = this;
      const wrapped = manager.runAsyncLinkUpdate = function(operation) {
        return original.call(this, references => {
          updater.appendHistoryReferences(references);
          return operation(references);
        });
      };
      this.restore.push(() => { if (manager.runAsyncLinkUpdate === wrapped) manager.runAsyncLinkUpdate = original; });
    }
    if (!cache.linkUpdaters && typeof cache.getBacklinksForFile === "function") {
      const original = cache.getBacklinksForFile, updater = this;
      const wrapped = cache.getBacklinksForFile = function(file) {
        const result = original.call(this, file);
        for (const entry of updater.index.entries.values()) for (const ref of entry.cache.links || []) {
          if (this.getFirstLinkpathDest(ref.link.split("#")[0], entry.path) === file) result.add(entry.path, ref);
        }
        return result;
      };
      this.restore.push(() => { if (cache.getBacklinksForFile === wrapped) cache.getBacklinksForFile = original; });
    }
    const refresh = () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        if (this.closed) return;
        for (const entry of this.index.entries.values()) {
          if (cache.queueFileForLinkResolution) cache.queueFileForLinkResolution(entry.file);
          else cache.resolveLinks?.(entry.path);
        }
        cache.trigger("resolved");
      }, 50);
    };
    for (const name of ["create", "delete", "rename"]) this.events.push(this.app.vault.on(name, refresh));
    this.status = "Файловые references подключены"; return true;
  }
  iterateReferences(extension, callback, includeHistory = false) {
    const live = this.views().filter(view => view.file?.extension === extension), paths = new Set(live.map(view => view.file.path));
    for (const entry of this.index.entries.values()) if (entry.file.extension === extension && !paths.has(entry.path))
      for (const ref of entry.cache.links || []) callback(entry.path, ref);
    const seen = new Set();
    for (const view of live) {
      const states = [view.engine.document, ...(includeHistory ? view.engine.history.entries.flatMap(entry => [entry.before, entry.after]) : [])];
      for (const state of states) for (const ref of tagProjection(state).cache.links || []) {
        const key = JSON.stringify([view.file.path, ref.graphite.groupId, ref.graphite.targetId, ref.link]);
        if (!seen.has(key)) { seen.add(key); callback(view.file.path, ref); }
      }
    }
  }
  appendHistoryReferences(references) {
    if (!Array.isArray(references) || this.closed) return;
    const key = (path, ref) => JSON.stringify([path, ref.graphite?.groupId, ref.graphite?.targetId, ref.link]);
    const seen = new Set(references.map(item => key(item.sourceFile.path, item.reference)));
    for (const extension of ["gph", "graphite"]) this.iterateReferences(extension, (path, reference) => {
      const id = key(path, reference);if (seen.has(id)) return;
      const sourceFile = this.app.vault.getAbstractFileByPath(path), linkpath = reference.link.split("#")[0], cache = this.app.metadataCache;
      const resolved = cache.getLinkpathDest?.(linkpath, path) || [cache.getFirstLinkpathDest(linkpath, path)].filter(Boolean);
      if (sourceFile && resolved.length) {
        references.push({ sourceFile, reference, resolvedFile: resolved[0], resolvedPaths: resolved.map(file => file.path) });seen.add(id);
      }
    }, true);
  }
  changed(file, entry) {
    const cache = this.app.metadataCache;
    if (this.closed || !isGraphite(file)) return;
    if (entry) {
      if (cache.queueFileForLinkResolution) cache.queueFileForLinkResolution(file);
      else { cache.resolveLinks?.(file.path); cache.trigger("resolve", file); cache.trigger("resolved"); }
    }
    else { delete cache.resolvedLinks?.[file.path]; delete cache.unresolvedLinks?.[file.path]; }
  }
  async applyUpdates(file, updates) {
    const changes = updates.flatMap(({ reference, change }) => {
      const parsed = parseFileLink(change), ids = reference?.graphite;
      return parsed && ids ? [{ ...ids, oldLink: reference.link, linkText: parsed.linkText }] : [];
    });
    if (!changes.length || this.closed) return;
    const previous = this.jobs.get(file.path) || Promise.resolve();
    const job = previous.catch(() => {}).then(() => this.apply(file, changes)); this.jobs.set(file.path, job);
    try { await job; } finally { if (this.jobs.get(file.path) === job) this.jobs.delete(file.path); }
  }
  async apply(file, changes) {
    const views = this.views().filter(view => view.file === file);
    for (const view of views) {
      view.cancelPreviewWork();
      view.toolHost?.deactivate();
      if (view.savePromise) await view.savePromise;
    }
    if (views.length) {
      for (const view of views) {
        view.engine.files.rebase((target, group) => {
          const change = changes.find(item => item.targetId === target.id &&
            (!item.oldLink || item.oldLink === target.linkText));
          return change ? { linkText: change.linkText } : {};
        });
        view.markDirty(); view.renderAll();
      }
      await views[0].saveNow();
    } else await this.app.vault.process(file, raw => updateJSON(raw, changes));
    await this.index.read(file);
  }
  async renameSubpath(file, oldPath, newPath) {
    const normalize = value => value.replace(/^#/, "").trim().replace(/\s+/g, " ").toLowerCase();
    const byPath = new Map();
    for (const extension of ["gph", "graphite"]) this.iterateReferences(extension, (path, reference) => {
      const hash = reference.link.indexOf("#"); if (hash < 0) return;
      const linkpath = reference.link.slice(0, hash), subpath = reference.link.slice(hash + 1);
      if (normalize(subpath) !== normalize(oldPath) || this.app.metadataCache.getFirstLinkpathDest(linkpath, path) !== file) return;
      const link = `${linkpath}#${newPath.replace(/^#/, "")}`;
      if (!byPath.has(path)) byPath.set(path, []);
      byPath.get(path).push({ reference, change: `[[${link}]]` });
    }, true);
    for (const [path, updates] of byPath) {
      const source = this.app.vault.getAbstractFileByPath(path);
      if (source) await this.applyUpdates(source, updates);
    }
  }
  close() {
    this.closed = true; clearTimeout(this.timer);
    for (const event of this.events) this.app.vault.offref(event);
    for (const restore of this.restore.reverse()) restore(); this.restore = [];
    for (const entry of this.index.entries.values()) { delete this.app.metadataCache.resolvedLinks[entry.path]; delete this.app.metadataCache.unresolvedLinks[entry.path]; }
  }
}
module.exports = { ReferenceUpdater, updateJSON };
