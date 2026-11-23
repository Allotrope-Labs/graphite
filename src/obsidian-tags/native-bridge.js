const { isGraphite } = require("./vault-index");

// Private Obsidian integration lives only here. Capability checks are deliberate:
// extension registration alone does not make JSON drawings Markdown search inputs.
class NativeTagBridge {
  constructor(app, index) { this.app = app; this.index = index; this.restore = []; this.views = new WeakSet(); this.prototypes = new WeakSet(); this.closed = false; }
  wrap(object, name, make) {
    const original = object?.[name];
    if (typeof original !== "function") return false;
    const own = Object.getOwnPropertyDescriptor(object, name), wrapper = make(original);
    object[name] = wrapper;
    this.restore.push(() => { if (object[name] === wrapper) { if (own) Object.defineProperty(object, name, own); else delete object[name]; } });
    return true;
  }
  start() {
    const bridge = this, cache = this.app.metadataCache;
    if (!cache || !["getCache", "getFileCache", "isUserIgnored", "trigger"].every(name => typeof cache[name] === "function")) return false;
    this.wrap(cache, "getCache", original => function(path) { return (!bridge.closed && bridge.index.get(path)?.cache) || original.call(this, path); });
    this.wrap(cache, "getFileCache", original => function(file) { return (!bridge.closed && bridge.index.get(file?.path)?.cache) || original.call(this, file); });
    this.wrap(cache, "iterateFileCache", original => function(callback) {
      if (bridge.closed) return original.call(this, callback);
      const seen = new Set();
      original.call(this, (path, metadata) => { seen.add(path); callback(path, bridge.index.get(path)?.cache ?? metadata); });
      for (const [path, entry] of bridge.index.entries) if (!seen.has(path) && !cache.isUserIgnored(path)) callback(path, entry.cache);
    });
    if (!cache.iterateFileCache) this.wrap(cache, "getTags", original => function(...args) {
      const result = original.apply(this, args);
      for (const entry of bridge.index.entries.values()) if (!cache.isUserIgnored(entry.path)) for (const { tag } of entry.cache.tags || []) {
        const parts = tag.split("/");
        while (parts.length) { const name = parts.join("/"); result[name] = (result[name] || 0) + 1; parts.pop(); }
      }
      return result;
    });
    this.wrap(this.app.viewRegistry?.viewByType, "search", original => function(...args) {
      const view = original.apply(this, args); if (!bridge.closed) bridge.attach(view); return view;
    });
    for (const leaf of this.app.workspace.getLeavesOfType("search")) {
      this.attach(leaf.view);
      if (!leaf.view?.startSearch) void leaf.loadIfDeferred?.().then(() => { if (!bridge.closed) bridge.attach(leaf.view); });
    }
    this.layoutEvent = this.app.workspace.on("layout-change", () => {
      for (const leaf of this.app.workspace.getLeavesOfType("search")) this.attach(leaf.view);
    });
    return true;
  }
  attach(view) {
    if (!view?.startSearch || !view.dom?.addResult || this.views.has(view)) return;
    this.views.add(view);
    const bridge = this;
    this.wrap(view, "startSearch", original => function(...args) {
      const result = original.apply(this, args);
      if (!bridge.closed) bridge.attachMatcher(this.searchQuery);
      return result;
    });
    this.wrap(view.dom, "addResult", original => function(file, result, content, ...args) {
      const entry = !bridge.closed && isGraphite(file) && bridge.index.get(file.path);
      return original.call(this, file, result, entry ? entry.text : content, ...args);
    });
    this.attachMatcher(view.searchQuery);
    if (view.searchQuery) view.startSearch();
  }
  attachMatcher(query) {
    if (!query || typeof query.match !== "function" || typeof query._match !== "function") return;
    const prototype = Object.getPrototypeOf(query);
    if (this.prototypes.has(prototype)) return;
    this.prototypes.add(prototype);
    const bridge = this;
    this.wrap(prototype, "match", original => function(file, content) {
      const entry = !bridge.closed && this.app === bridge.app && isGraphite(file) && bridge.index.get(file.path);
      if (!entry) return original.call(this, file, content);
      // A local input facade selects the native Markdown matcher branch. The real
      // TFile is never mutated and remains the result, queue and navigation owner.
      const input = Object.create(file);
      Object.defineProperty(input, "extension", { value: "md" });
      return original.call(this, input, entry.text);
    });
  }
  changed(file, entry) {
    if (this.closed) return;
    this.app.metadataCache?.trigger("changed", file, entry?.text || "", entry?.cache || {});
    // The native tag pane listens to the end-of-index batch, not to changed.
    clearTimeout(this.finishedTimer);
    this.finishedTimer = setTimeout(() => { this.finishedTimer = null; if (!this.closed) this.app.metadataCache.trigger("finished"); }, 50);
  }
  close() {
    this.closed = true;
    clearTimeout(this.finishedTimer); this.finishedTimer = null;
    if (this.layoutEvent) this.app.workspace.offref(this.layoutEvent);
    for (const restore of this.restore.reverse()) restore();
    this.restore = [];
    this.app.metadataCache?.trigger("finished");
    for (const leaf of this.app.workspace.getLeavesOfType("search")) leaf.view?.startSearch?.();
  }
}

module.exports = { NativeTagBridge };
