// Private Obsidian integration lives only here. Capability checks are deliberate:
// extension registration alone does not make JSON drawings Markdown search inputs.
class NativeTagBridge {
  constructor(app, index) { this.app = app; this.index = index; this.restore = []; this.closed = false; }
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
    return true;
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
    for (const restore of this.restore.reverse()) restore();
    this.restore = [];
    this.app.metadataCache?.trigger("finished");
  }
}

module.exports = { NativeTagBridge };
