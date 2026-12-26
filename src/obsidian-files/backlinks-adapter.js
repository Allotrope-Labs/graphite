const { tr } = require("../../engine/i18n");
const { renderPreviewSnapshot } = require("./static-preview");
const { wrapHostMethod } = require("../host-method");
class BacklinksAdapter {
  constructor(app, index, preferences, getBaseInk = () => null) { this.app = app; this.index = index; this.preferences = preferences; this.getBaseInk = getBaseInk; this.items = new Map(); this.restore = []; this.closed = false; }
  start() {
    if (this.closed) return this;
    const adapter = this, registry = this.app.viewRegistry?.viewByType;
    if (typeof registry?.backlink === "function") {
      this.restore.push(wrapHostMethod(registry, "backlink", original => function(...args) {
        const view = original.apply(this, args); adapter.attach(view); return view;
      }));
    }
    this.event = this.app.workspace.on("layout-change", () => this.discover()); this.discover(); return this;
  }
  discover() {
    if (this.closed) return;
    const views = new Set(this.app.workspace.getLeavesOfType("backlink").map(leaf => leaf.view));
    for (const [backlinks, state] of this.items) if (!views.has(state.view)) this.release(backlinks);
    for (const view of views) this.attach(view);
  }
  attach(view) {
    if (this.closed) return;
    const backlinks = view?.backlink;
    if (typeof backlinks?.recomputeBacklink !== 'function' || this.items.has(backlinks)) return;
    const host = view.containerEl.ownerDocument.createElement("div");host.className = "graphite-backlinks";view.contentEl.appendChild(host);
    const state = { view, host, revision: 0 };this.items.set(backlinks, state);
    const adapter = this;
    const restore = wrapHostMethod(backlinks, 'recomputeBacklink', original => function(...args) {
      const result = original.apply(this, args);
      if (adapter.items.get(this) === state) void adapter.render(this, args[0]);
      return result;
    });
    // Moving a frame or changing an answer need not change the tag/link index.
    // Drop the old thumbnails as soon as a visible source changes on disk.
    const changed = this.app.vault?.on?.("modify", file => {
      if (this.items.get(backlinks) === state && state.sources?.has(file)) void this.render(backlinks, state.file);
    });
    state.restore = () => {
      restore();
      if (changed) this.app.vault.offref(changed);
    };
    void this.render(backlinks, backlinks.file);
  }
  refresh() { for (const [backlinks] of this.items) void this.render(backlinks, backlinks.file); }
  async render(backlinks, file) {
    const state = this.items.get(backlinks); if (!state || this.closed) return;
    state.controller?.abort();state.controller=new AbortController();
    const {signal}=state.controller;
    const revision = ++state.revision, { host } = state; host.replaceChildren();
    state.file = file;state.sources = new Set();
    host.hidden = true;
    if (!file || backlinks.backlinkCollapsed) return;
    const doc = host.ownerDocument, matches = [];
    for (const entry of this.index.entries.values()) for (const ref of entry.cache.links || []) {
      if (this.app.metadataCache.getFirstLinkpathDest(ref.link.split("#")[0], entry.path) === file && entry.path !== file.path) {
        matches.push({ entry, ref });state.sources.add(entry.file);
      }
    }
    host.hidden = !matches.length;
    if (matches.length) { const title = doc.createElement("h5");title.textContent = `Graphite · ${matches.length}`;host.appendChild(title); }
    for (const { entry, ref } of matches) {
      if(signal.aborted)return;
      const row = doc.createElement("button");row.type = "button";row.className = "graphite-backlink-source";
      const title = doc.createElement("strong"), target = doc.createElement("small");title.textContent = entry.path;target.textContent = `${ref.graphite.reserveId ? tr("В резерве · ", "In saved content · ") : ""}${ref.displayText || ref.link}`;
      row.append(title, target);host.appendChild(row);
      row.addEventListener("click", async event => {
        if (this.closed || signal.aborted) return;
        const leaf = this.app.workspace.getLeaf(event.ctrlKey || event.metaKey);
        await leaf.openFile(entry.file);
        const view = leaf.view;
        if (this.closed || view?.file !== entry.file) return;
        if (ref.graphite.reserveId) { view.reservePanel?.open({ reserveId: ref.graphite.reserveId }); return; }
        const strokes = require("../comments/visibility").selectableInk(view, view.engine.links.resolve(ref.graphite.sourceStrokeIds));
        if (!strokes.length) return;
        const navigation = view.strokeLinks.navigation, box = view.engine.widths.bounds(strokes);
        view.stopSmoothNavigation();view.stopPanInertia();
        const { target } = navigation.cameraPath(box);
        view.setCameraScroll(target.x, target.y);
        navigation.showHighlight(strokes);
      });
      const current = () => !signal.aborted && !this.closed && !backlinks.backlinkCollapsed &&
        this.items.get(backlinks) === state && revision === state.revision && row.isConnected;
      try {
        const snapshot = await require('../storage/source').readPreviewSnapshot(this.app.vault,entry.file,this.index.local,signal,ref.graphite);
        if (!current()) return;
        row.appendChild(renderPreviewSnapshot(doc, snapshot, { commentsVisible: this.preferences?.get(entry.path), baseInk: this.getBaseInk() }));
      } catch {
        if (!current()) return;
        const message = doc.createElement('small');message.textContent = tr("Предпросмотр недоступен", "Preview unavailable");row.appendChild(message);
      }
    }
  }
  release(backlinks) {
    const state = this.items.get(backlinks);if (!state) return;
    this.items.delete(backlinks);state.controller?.abort();state.revision++;state.restore();state.host.remove();
  }
  close() {
    if (this.closed) return;
    this.closed = true;if (this.event) this.app.workspace.offref(this.event);
    for (const backlinks of this.items.keys()) this.release(backlinks);
    for (const restore of this.restore.reverse()) restore();this.restore = [];
  }
}
module.exports = { BacklinksAdapter };
