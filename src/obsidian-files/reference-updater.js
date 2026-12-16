const { parseFileLink } = require("../../engine/file-links");
const { isGraphite, tagProjection } = require("../obsidian-tags/vault-index");
const { DOCUMENT_FORMAT, DOCUMENT_VERSION } = require("../../engine/document-format");

// Update structured destinations by stable IDs. Projected search offsets are
// intentionally never passed to a JSON text replacement operation.
function updateJSON(raw, changes) {
  const {parseJSON,stringify}=require('../../engine/storage/primitives');
  const data=parseJSON(raw);
  return updateTree(data,changes)?stringify(data):raw;
}
function updateTree(data,changes){
  if (!data || Array.isArray(data) || typeof data !== "object" || (data.version != null && data.version > DOCUMENT_VERSION) ||
      (data.format && data.format !== DOCUMENT_FORMAT)) throw new Error("Неподдерживаемый документ Graphite");
  let changed = false;
  for (const group of data.fileLinks || []) for (const target of group.targets || []) {
    const change = changes.find(item => item.groupId === group.id && item.targetId === target.id &&
      (!item.oldLink || item.oldLink === target.linkText));
    if (change && target.linkText !== change.linkText) { target.linkText = change.linkText; changed = true; }
  }
  for (const embed of data.markdownEmbeds || []) {
    const change = changes.find(item => item.embedId === embed.id && (!item.oldLink || item.oldLink === embed.target?.linkText));
    if (change) { const previous = JSON.stringify(embed.target); rebaseEmbed(embed, change.linkText, change.locatorRename); if (previous !== JSON.stringify(embed.target)) changed = true; }
  }
  return changed;
}

function rebaseEmbed(embed, linkText, rename) {
  const previous = embed.target.linkText.split("#").slice(1).join("#"), subpath = linkText.split("#").slice(1).join("#");
  const locator = { ...embed.target.locator };
  if (previous !== subpath) {
    if (locator.kind === "heading") locator.heading = subpath;
    if (locator.kind === "block") locator.id = subpath.replace(/^\^/, "");
  }
  if (rename && locator.kind === "heading") {
    const normalize = value => value.replace(/^#/, "").trim().replace(/\s+/g, " ").toLowerCase();
    locator.ancestry = (locator.ancestry || []).map(value => normalize(value) === normalize(rename.oldPath) ? rename.newPath.replace(/^#/, "") : value);
  }
  embed.target = { ...embed.target, linkText, locator };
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
    const live = this.views().filter(view => view.file?.extension === extension && view.documentLoaded!==false && !view.session?.readOnly), paths = new Set(live.map(view => view.file.path));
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
    const views = this.views().filter(view => view.file === file && view.documentLoaded!==false && !view.session?.readOnly);
    for (const view of views) {
      if(view.storageBusy||view.session?.conflict)throw Error('Graphite: файл занят или изменён извне');
      view.cancelPreviewWork();
      view.embedPicker?.close(); view.reservePanel?.close(); view.markdownEmbeds?.exitReading();
      view.toolHost?.deactivate();
      if (view.saveTask||view.savePromise) await (view.saveTask||view.savePromise);
    }
    if (views.length) {
      for (const view of views) {
        view.engine.files.rebase((target, group) => {
          // Split groups acquire new IDs. The original target survives in
          // both branches of history and must be rebased in each one.
          const change = changes.find(item => item.targetId === target.id &&
            (!item.oldLink || item.oldLink === target.linkText));
          return change ? { linkText: change.linkText } : {};
        });
        const rewrite = values => values.map(value => {
            const change = changes.find(item => item.embedId === value.id && (!item.oldLink || item.oldLink === value.target.linkText));
            if (!change) return value;
            const embed = { ...value }; rebaseEmbed(embed, change.linkText, change.locatorRename); return embed;
        });
        const d=view.engine.document;
        d.markdownEmbeds=rewrite(d.markdownEmbeds || []);
        view.engine.history.rebase(state=>state.markdownEmbeds?.length ? {...state,markdownEmbeds:rewrite(state.markdownEmbeds)} : state);
        view.markDirty(); view.renderAll();
      }
      await views[0].saveNow();
      if(views[0].dirty&&views[0].lastSaveError)throw views[0].lastSaveError;
    } else if(this.app.vault.readBinary){
      await require('../storage/session').coordinatorFor(this.app.vault).update(file,tree=>updateTree(tree,changes));
    } else await this.app.vault.process(file, raw => updateJSON(raw, changes));
    await this.index.read(file);
  }
  async renameSubpath(file, oldPath, newPath) {
    const normalize = value => value.replace(/^#/, "").trim().replace(/\s+/g, " ").toLowerCase();
    const byPath = new Map();
    for (const extension of ["gph", "graphite"]) this.iterateReferences(extension, (path, reference) => {
      const hash = reference.link.indexOf("#"); if (hash < 0) return;
      const linkpath = reference.link.slice(0, hash), subpath = reference.link.slice(hash + 1);
      const ancestor = reference.graphite.embedId && reference.graphite.locator?.ancestry?.some(value => normalize(value) === normalize(oldPath));
      if (normalize(subpath) !== normalize(oldPath) && !ancestor || this.app.metadataCache.getFirstLinkpathDest(linkpath, path) !== file) return;
      const link = normalize(subpath) === normalize(oldPath) ? `${linkpath}#${newPath.replace(/^#/, "")}` : reference.link;
      if (!byPath.has(path)) byPath.set(path, []);
      byPath.get(path).push({ reference: { ...reference, graphite: { ...reference.graphite, locatorRename: { oldPath, newPath } } }, change: `[[${link}]]` });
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
