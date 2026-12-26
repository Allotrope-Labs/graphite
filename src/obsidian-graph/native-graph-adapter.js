const { tr } = require("../../engine/i18n");
const { buildGraph, localGraph, removeOrphans, drawing } = require("./graph-data");
const { NodeDecorator } = require("./node-decorator");
const { wrapHostMethod } = require("../host-method");

class NativeGraphAdapter {
  constructor(app, index, matchers, linksFor) {
    this.linksFor = linksFor;
    this.app = app; this.index = index; this.matchers = matchers;
    this.restore = []; this.engines = new Map(); this.watchers = new Map(); this.events = []; this.closed = false;
    this.bannerViews = new Set();
    this.status = tr("Ожидание Graph", "Waiting for Graph view");
  }
  wrap(object, name, make, restorers = this.restore) {
    if (typeof object?.[name] !== "function") return;
    restorers.push(wrapHostMethod(object, name, make));
  }
  start() {
    if (this.closed) return this;
    const adapter = this, registry = this.app.viewRegistry?.viewByType;
    for (const type of ["graph", "localgraph"]) this.wrap(registry, type, original => function(...args) {
      const view = original.apply(this, args); adapter.watch(view); return view;
    });
    const listen = (owner, name, callback) => { if (owner?.on) this.events.push([owner, owner.on(name, callback)]); };
    listen(this.app.workspace, "layout-change", () => this.discover());
    listen(this.app.workspace, "css-change", () => this.refresh());
    listen(this.app.metadataCache, "resolved", () => this.refresh());
    listen(this.app.vault, "delete", () => this.refresh());
    this.discover(); return this;
  }
  discover() {
    if (this.closed) return;
    const visible = new Set(), banners = this.app.plugins?.plugins?.['graph-banner']?.graphViews;
    for (const type of ["graph", "localgraph"]) for (const leaf of this.app.workspace.getLeavesOfType(type)) {
      if (leaf.view) visible.add(leaf.view);
    }
    // Graph Banner keeps detached local graph leaves. A disabled banner may
    // disappear without destroying its renderer, or rejoin the workspace.
    const next = new Set();
    if (typeof banners?.[Symbol.iterator] === 'function') for (const item of banners) {
      const view = item?.leaf?.view;
      if (view && !view.renderer?.destroyed) next.add(view);
    }
    for (const view of this.bannerViews) if (!next.has(view) && !visible.has(view)) {
      this.unwatch(view);
      for (const [engine, state] of this.engines) if (state.view === view) this.release(engine);
    }
    this.bannerViews = next;
    for (const view of new Set([...visible,...next])) this.watch(view);
  }
  watch(view) {
    if (!view || this.closed || view.renderer?.destroyed) return;
    if (this.attach(view)) return;
    if (this.watchers.has(view)) return;
    const adapter = this, restore = [];this.watchers.set(view, restore);
    const ready = () => { if (adapter.watchers.get(view) === restore) adapter.attach(view); };
    for (const name of ["onOpen", "onload", "setState"]) this.wrap(view, name, original => function(...args) {
      const result = original.apply(this, args);
      if (result?.then) result.then(ready).catch(() => {});
      ready(); return result;
    }, restore);
    this.wrap(view, "onClose", original => function(...args) { adapter.unwatch(view);return original.apply(this, args); }, restore);
  }
  unwatch(view) {
    const restore = this.watchers.get(view);if (!restore) return;
    for (const undo of restore.reverse()) undo();this.watchers.delete(view);
  }
  attach(view) {
    if (this.closed || !view || view.renderer?.destroyed) return false;
    const engine = view.dataEngine || view.engine, renderer = view.renderer;
    if (!engine || !renderer || this.engines.has(engine)) return !!engine && this.engines.has(engine);
    if (!["render", "setQuery"].every(name => typeof engine[name] === "function") || typeof renderer.setData !== "function" || !engine.options) {
      this.status = tr("Эта версия Graph не поддерживает адаптер Graphite", "This version of Graph view doesn’t support Graphite integration"); return false;
    }
    const adapter = this, decorator = new NodeDecorator(), restore = [];
    this.unwatch(view);
    const state = { view, renderer, decorator, restore };
    this.engines.set(engine, state);
    // A native method can synchronously close or replace this very attachment.
    const current = () => !adapter.closed && adapter.engines.get(engine) === state;
    this.wrap(engine, "setQuery", original => function(...args) {
      // setQuery starts its asynchronous matcher queue immediately. Attach its
      // query instances before the first queued drawing is matched.
      const result = original.apply(this, args);
      if (current()) adapter.prepareQueries(this);
      return result;
    }, restore);
    this.wrap(engine, "render", original => function(...args) {
      if (!current()) return original.apply(this, args);
      try { return adapter.render(this); }
      catch (error) {
        adapter.status = `Graphite Graph: ${error.message}`;
        console.error("Graphite: native Graph adapter", error);
        return original.apply(this, args);
      }
    }, restore);
    this.wrap(renderer, "setData", original => function(...args) {
      const result = original.apply(this, args);
      if (current()) decorator.reconcile(this.nodes || []);
      return result;
    }, restore);
    this.wrap(renderer, "destroy", original => function(...args) {
      adapter.release(engine); return original.apply(this, args);
    }, restore);
    this.prepareQueries(engine); engine.render();
    this.status = tr("Нативный Graph подключён", "Connected to Obsidian’s Graph view"); return true;
  }
  prepareQueries(engine) {
    if (!this.closed) this.matchers?.sync(engine, (engine.searchQueries || []).map(item=>item.query));
  }
  render(engine) {
    const { options, renderer, searchQueries: queries, fileFilter = {} } = engine;
    this.prepareQueries(engine);
    const match = (path, type) => {
      if (!queries) return true;
      if (type === "tag") return queries.every(item => item.color || item.query.matchTag(path));
      if (type === "attachment") return queries.every(item => item.color || item.query.matchFilename(path));
      if (type === "unresolved") return true;
      if (path === options.localFile) return true;
      if (!drawing(path)) return Object.hasOwn(fileFilter, path) ? fileFilter[path] : !engine.hasFilter;
      const file = this.app.vault.getAbstractFileByPath(path), entry = this.index.get(path);
      if (!file) return false;
      let color = null;
      for (const item of queries) {
        const result = item.query.match(file, entry?.text || "");
        if (!result && !item.color) return false;
        if (result && item.color) { color = item.color; break; }
      }
      return color || true;
    };
    const local = engine.view.getViewType?.() === "localgraph";
    if (local && !options.localFile) { renderer.setData({ nodes: {} }); return 0; }
    if (local) engine.progression = 0;
    let data = buildGraph(this.app.metadataCache, options, match, engine.progression, this.linksFor, this.index.entries?.keys());
    const count = data.numLinks;
    if (options.localFile) data = localGraph(data, options);
    if (!options.showOrphans) removeOrphans(data);
    const doc = renderer.containerEl.ownerDocument, css = doc.defaultView.getComputedStyle(renderer.containerEl);
    const color = css.getPropertyValue("--graphite-graph-color").trim() || css.getPropertyValue("--interactive-accent").trim();
    const accent = this.cssColor(doc, color);
    this.engines.get(engine)?.decorator.setColor(this.cssColor(doc, css.getPropertyValue("--background-primary").trim()));
    for (const [path, item] of Object.entries(data.nodes)) if (drawing(path) && !item.color && accent !== null) item.color = { rgb: accent, a: 1 };
    if (data.nodes[engine.currentFocusFile]) data.nodes[engine.currentFocusFile].type = "focused";
    renderer.setData(data); return count;
  }
  cssColor(doc, value) {
    if (!value) return null;
    const canvas = doc.createElement("canvas"), context = canvas.getContext("2d");
    context.fillStyle = value; context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data; return r << 16 | g << 8 | b;
  }
  refresh() {
    if (this.closed || this.timer != null || !this.engines.size) return;
    // This batch serves all graph windows. A popout can close before it fires.
    this.timerWindow = this.app.workspace?.containerEl?.ownerDocument?.defaultView ?? window;
    this.timer = this.timerWindow.setTimeout(() => {
      this.timer = null;
      if (this.closed) return;
      for (const [engine, { renderer }] of this.engines) if (!renderer.destroyed) engine.render();
    }, 50);
  }
  release(engine) {
    const state = this.engines.get(engine);if (!state) return;
    this.engines.delete(engine);
    for (const restore of state.restore.reverse()) restore();
    state.decorator.close();this.matchers?.sync(engine,[]);
  }
  close() {
    if(this.closed)return;
    this.closed = true;
    if (this.timer != null) this.timerWindow.clearTimeout(this.timer);
    this.timer = this.timerWindow = null;
    this.bannerViews.clear();
    for (const [owner, event] of this.events) owner.offref(event);
    const engines = [...this.engines.keys()];
    for (const engine of engines) this.release(engine);
    for (const view of this.watchers.keys()) this.unwatch(view);
    for (const restore of this.restore.reverse()) restore();
    for (const engine of engines) engine.render();
    this.engines.clear(); this.restore = [];
  }
}
module.exports = { NativeGraphAdapter };
