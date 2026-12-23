const { tr } = require("../../engine/i18n");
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
      (data.format && data.format !== DOCUMENT_FORMAT)) throw new Error(tr("Неподдерживаемый документ Graphite", "Unsupported Graphite drawing"));
  let changed = false;
  for (const group of data.fileLinks || []) for (const target of group.targets || []) {
    const change = changes.find(item => !item.embedId && item.groupId === group.id && item.targetId === target.id &&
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

function referenceKey(path, ref) {
  const ids = ref.graphite;
  return JSON.stringify([path, ids?.groupId, ids?.targetId, ids?.embedId, ref.link]);
}

function editable(view) {
  return view.documentLoaded !== false && !view.closing && !view.session?.readOnly &&
    (!view.session?.file || view.session.file === view.file);
}

function historyLinks(state) {
  if (!state.fileLinks?.length && !state.markdownEmbeds?.length) return [];
  if (!state.fieldPatch) return tagProjection(state).cache.links || [];
  // A field patch omits unchanged ink, but retains the complete bindings.
  // Only the private rename pass can use those IDs without checking geometry.
  const owners = new Set();
  for (const group of state.fileLinks || []) for (const id of group.sourceStrokeIds) owners.add(id);
  for (const embed of state.markdownEmbeds || []) for (const id of embed.ownerStrokeIds) owners.add(id);
  return tagProjection(state, owners).cache.links || [];
}

class ReferenceUpdater {
  constructor(app, index, views) { this.app = app; this.index = index; this.views = views; this.restore = []; this.jobs = new Map(); this.events = []; this.closed = false; }
  start(options = {}) {
    this.localLinks = options.local ?? false;
    const registry = this.app.metadataCache?.linkUpdaters || this.app.fileManager?.linkUpdaters;
    if (!registry) { this.status = tr("Обновление ссылок недоступно в этой версии Obsidian", "This version of Obsidian can’t update Graphite links"); return false; }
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
      let nativeOperations = 0;
      const wrapped = manager.runAsyncLinkUpdate = function(operation) {
        return original.call(this, async references => {
          updater.appendHistoryReferences(references);
          nativeOperations++;
          try { return await operation(references); }
          finally { nativeOperations--; }
        });
      };
      this.restore.push(() => { if (manager.runAsyncLinkUpdate === wrapped) manager.runAsyncLinkUpdate = original; });
      // Vault.rename bypasses FileManager's reference collection. Capture the
      // original resolution before TFile.path and the basename lookup change.
      // Let Obsidian handle relative paths, ambiguity and the update prompt.
      const vault = this.app.vault;
      if (typeof vault.rename === 'function' && typeof manager.updateAllLinks === 'function') {
        const rename = vault.rename, own = Object.getOwnPropertyDescriptor(vault, 'rename');
        const direct = vault.rename = async function(file, path, ...args) {
          if (updater.closed || nativeOperations || file.path === path ||
              !(file.children || isGraphite(file) || file.extension?.toLowerCase() === 'md'))
            return rename.call(this, file, path, ...args);
          const refs = [];
          updater.appendHistoryReferences(refs, file);
          const result = await rename.call(this, file, path, ...args);
          // Never send projected offsets to Obsidian's plain-text writer if
          // the rename changed the source extension or replaced the file.
          const current = refs.filter(({sourceFile}) => isGraphite(sourceFile) &&
            vault.getAbstractFileByPath(sourceFile.path) === sourceFile);
          if (!updater.closed && current.length) await manager.updateAllLinks(current);
          return result;
        };
        this.restore.push(() => {
          if (vault.rename !== direct) return;
          if (own) Object.defineProperty(vault, 'rename', own); else delete vault.rename;
        });
      }
    }
    this.configureLinks(options);
    const refresh = () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        if (this.closed) return;
        if (!this.localLinks) for (const entry of this.index.entries.values()) {
          if (cache.queueFileForLinkResolution) cache.queueFileForLinkResolution(entry.file);
          else cache.resolveLinks?.(entry.path);
        }
        cache.trigger("resolved");
      }, 50);
    };
    for (const name of ["create", "delete", "rename"]) this.events.push(this.app.vault.on(name, refresh));
    this.status = tr("Файловые references подключены", "File references connected"); return true;
  }
  configureLinks({backlinks=true, local=false}) {
    if (this.closed) return;
    const cache = this.app.metadataCache;
    if (!backlinks) {
      this.restoreBacklinks?.(); this.restoreBacklinks = null;
    } else if (!this.restoreBacklinks && !cache.linkUpdaters && typeof cache.getBacklinksForFile === 'function') {
      const original = cache.getBacklinksForFile, updater = this;
      const own = Object.getOwnPropertyDescriptor(cache, 'getBacklinksForFile');
      const wrapped = cache.getBacklinksForFile = function(file) {
        const result = original.call(this, file);
        if (updater.closed || updater.restoreBacklinks !== restore) return result;
        for (const entry of updater.index.entries.values()) for (const ref of entry.cache.links || []) {
          if (this.getFirstLinkpathDest(ref.link.split('#')[0], entry.path) === file) result.add(entry.path, ref);
        }
        return result;
      };
      const restore = this.restoreBacklinks = () => {
        if (cache.getBacklinksForFile !== wrapped) return;
        if (own) Object.defineProperty(cache,'getBacklinksForFile',own); else delete cache.getBacklinksForFile;
      };
    }
    if (this.localLinks === local) return;
    if (this.localLinks === false) this.clearLinks();
    this.localLinks = local;
    if (!local) for (const entry of this.index.entries.values()) this.changed(entry.file,entry);
  }
  clearLinks() {
    const cache = this.app.metadataCache;
    for (const {path} of this.index.entries.values()) {
      delete cache.resolvedLinks?.[path]; delete cache.unresolvedLinks?.[path];
    }
  }
  iterateReferences(extension, callback, includeHistory = false) {
    const live = this.views().filter(view => view.file?.extension === extension && editable(view)), paths = new Set(live.map(view => view.file.path));
    for (const entry of this.index.entries.values()) if (entry.file.extension === extension && !paths.has(entry.path))
      for (const ref of entry.cache.links || []) callback(entry.path, ref);
    const seen = new Set();
    for (const view of live) {
      const visit = ref => {
        const key = referenceKey(view.file.path, ref);
        if (!seen.has(key)) { seen.add(key); callback(view.file.path, ref); }
      };
      for (const ref of tagProjection(view.engine.document).cache.links || []) visit(ref);
      if (includeHistory) for (const {before, after} of view.engine.history.entries) {
        for (const ref of historyLinks(before)) visit(ref);
        for (const ref of historyLinks(after)) visit(ref);
      }
    }
  }
  appendHistoryReferences(references, moving = null) {
    if (!Array.isArray(references) || this.closed) return;
    const affected = file => !moving || file === moving || moving.children && file.path.startsWith(`${moving.path}/`);
    const seen = new Set(references.map(item => referenceKey(item.sourceFile.path, item.reference)));
    for (const extension of ["gph", "graphite"]) this.iterateReferences(extension, (path, reference) => {
      const id = referenceKey(path, reference);if (seen.has(id)) return;
      const sourceFile = this.app.vault.getAbstractFileByPath(path), linkpath = reference.link.split("#")[0], cache = this.app.metadataCache;
      const resolved = cache.getLinkpathDest?.(linkpath, path) || [cache.getFirstLinkpathDest(linkpath, path)].filter(Boolean);
      if (sourceFile && resolved.length && (affected(sourceFile) || affected(resolved[0]))) {
        references.push({ sourceFile, reference, resolvedFile: resolved[0], resolvedPaths: resolved.map(file => file.path) });seen.add(id);
      }
    }, true);
  }
  changed(file, entry, path=file.path) {
    const cache = this.app.metadataCache;
    if (this.closed || this.localLinks || !/\.(gph|graphite)$/i.test(path)) return;
    if (entry) {
      if (cache.queueFileForLinkResolution) cache.queueFileForLinkResolution(file);
      else { cache.resolveLinks?.(file.path); cache.trigger("resolve", file); cache.trigger("resolved"); }
    }
    else { delete cache.resolvedLinks?.[path]; delete cache.unresolvedLinks?.[path]; }
  }
  async applyUpdates(file, updates) {
    const changes = updates.flatMap(({ reference, change }) => {
      const parsed = parseFileLink(change), ids = reference?.graphite;
      return parsed && ids ? [{ ...ids, oldLink: reference.link, linkText: parsed.linkText }] : [];
    });
    if (!changes.length || this.closed) return;
    const previous = this.jobs.get(file) || Promise.resolve();
    const job = previous.catch(() => {}).then(() => this.apply(file, changes)); this.jobs.set(file, job);
    try { await job; } finally { if (this.jobs.get(file) === job) this.jobs.delete(file); }
  }
  async apply(file, changes) {
    if (this.closed) return;
    const writers = () => this.views().filter(view => view.file === file && editable(view));
    const views = writers();
    const pending = [];
    for (const view of views) {
      if(view.storageBusy||view.session?.conflict)throw Error(tr("Graphite: файл занят или изменён извне", "Graphite: The file is busy or has changed outside Graphite."));
      view.cancelPreviewWork();
      view.embedPicker?.close(); view.reservePanel?.close(); view.markdownEmbeds?.exitReading();
      view.toolHost?.deactivate();
      if (view.saveTask||view.savePromise) pending.push(view.saveTask||view.savePromise);
    }
    if (pending.length) {
      const documents = views.map(view => view.engine.document);
      await Promise.all(pending);
      if (this.closed) return;
      // A save can finish after this tab opened a copy with identical IDs.
      // Resolve the current writer again, or use the closed-file coordinator.
      const current = writers();
      if (current.length !== views.length || current.some((view, i) => view !== views[i] ||
          view.engine.document !== documents[i] || view.storageBusy || view.session?.conflict))
        return this.apply(file, changes);
    }
    if (views.length) {
      for (const view of views) {
        view.engine.files.rebase((target, group) => {
          // Split groups acquire new IDs. The original target survives in
          // both branches of history and must be rebased in each one.
          const change = changes.find(item => !item.embedId && item.targetId === target.id &&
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
    if (this.closed) return;
    this.closed = true; clearTimeout(this.timer);
    this.restoreBacklinks?.(); this.restoreBacklinks = null;
    for (const event of this.events) this.app.vault.offref(event);
    for (const restore of this.restore.reverse()) restore(); this.restore = [];
    if (this.localLinks === false) this.clearLinks();
  }
}
module.exports = { ReferenceUpdater, updateJSON };
