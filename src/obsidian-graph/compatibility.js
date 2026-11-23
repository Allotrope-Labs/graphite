const { drawing } = require("./graph-data");

// Breadcrumbs 3.6 checks Object.keys(resolvedLinks).length against the Markdown
// file count while loading. Keep per-path resolution available, but exclude
// Graphite from that legacy enumeration until its loader has completed.
class GraphCompatibility {
  constructor(app) { this.app = app;this.pending = 0;this.closed = false; }
  start() {
    const manager = this.app.plugins, compatibility = this;
    if (typeof manager?.loadPlugin !== "function") return this;
    this.original = manager.loadPlugin;
    this.wrapped = manager.loadPlugin = async function(id, ...args) {
      if (compatibility.closed || id !== "breadcrumbs" || !/^3\.6\./.test(this.manifests?.[id]?.version || ""))
        return compatibility.original.call(this, id, ...args);
      compatibility.enter();
      try { return await compatibility.original.call(this, id, ...args); }
      finally { compatibility.leave(); }
    };
    return this;
  }
  enter() {
    if (this.pending++) return;
    const cache = this.app.metadataCache;
    this.links = cache.resolvedLinks;
    this.facade = new Proxy(this.links, { ownKeys: target => Reflect.ownKeys(target).filter(key => typeof key !== "string" || !drawing(key)) });
    cache.resolvedLinks = this.facade;
  }
  leave() {
    if (this.pending && --this.pending) return;
    if (this.app.metadataCache.resolvedLinks === this.facade) this.app.metadataCache.resolvedLinks = this.links;
    this.facade = null;this.links = null;
  }
  close() {
    this.closed = true;this.pending = 0;this.leave();
    if (this.wrapped && this.app.plugins?.loadPlugin === this.wrapped) this.app.plugins.loadPlugin = this.original;
  }
}
module.exports = { GraphCompatibility };
