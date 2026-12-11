const { staticPreview } = require("./static-preview");
class BacklinksAdapter {
  constructor(app, index, preferences, getBaseInk = () => null) { this.app = app; this.index = index; this.preferences = preferences; this.getBaseInk = getBaseInk; this.items = new Map(); this.restore = []; this.closed = false; }
  start() {
    const adapter = this, registry = this.app.viewRegistry?.viewByType;
    if (typeof registry?.backlink === "function") {
      const original = registry.backlink, wrapped = registry.backlink = function(...args) {
        const view = original.apply(this, args); adapter.attach(view); return view;
      };
      this.restore.push(() => { if (registry.backlink === wrapped) registry.backlink = original; });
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
    const backlinks = view.backlink;
    if (!backlinks?.recomputeBacklink || this.items.has(backlinks)) return;
    const host = view.containerEl.ownerDocument.createElement("div");host.className = "graphite-backlinks";view.contentEl.appendChild(host);
    const state = { view, host, revision: 0 };this.items.set(backlinks, state);
    const original = backlinks.recomputeBacklink, adapter = this;
    const wrapped = backlinks.recomputeBacklink = function(...args) { const result = original.apply(this, args);void adapter.render(this, args[0]);return result; };
    state.restore = () => { if (backlinks.recomputeBacklink === wrapped) backlinks.recomputeBacklink = original; };
    void this.render(backlinks, backlinks.file);
  }
  refresh() { for (const [backlinks] of this.items) void this.render(backlinks, backlinks.file); }
  async render(backlinks, file) {
    const state = this.items.get(backlinks); if (!state || this.closed) return;
    const revision = ++state.revision, { host } = state; host.replaceChildren();
    host.hidden = true;
    if (!file || backlinks.backlinkCollapsed) return;
    const doc = host.ownerDocument, matches = [];
    for (const entry of this.index.entries.values()) for (const ref of entry.cache.links || []) {
      if (this.app.metadataCache.getFirstLinkpathDest(ref.link.split("#")[0], entry.path) === file && entry.path !== file.path) matches.push({ entry, ref });
    }
    host.hidden = !matches.length;
    if (matches.length) { const title = doc.createElement("h5");title.textContent = `Graphite · ${matches.length}`;host.appendChild(title); }
    for (const { entry, ref } of matches) {
      const row = doc.createElement("button");row.type = "button";row.className = "graphite-backlink-source";
      const title = doc.createElement("strong"), target = doc.createElement("small");title.textContent = entry.path;target.textContent = `${ref.graphite.reserveId ? "В резерве · " : ""}${ref.displayText || ref.link}`;
      row.append(title, target);host.appendChild(row);
      row.addEventListener("click", async event => {
        const leaf = this.app.workspace.getLeaf(event.ctrlKey || event.metaKey);
        await leaf.openFile(entry.file);
        const view = leaf.view;
        if (ref.graphite.reserveId) { view.reservePanel?.open({ reserveId: ref.graphite.reserveId }); return; }
        const strokes = require("../comments/visibility").selectableInk(view, view.engine.links.resolve(ref.graphite.sourceStrokeIds));
        if (!strokes.length) return;
        const navigation = view.strokeLinks.navigation, box = view.engine.widths.bounds(strokes);
        navigation.reserve(box);
        view.setCameraScroll(Math.max(0, ((box.minX + box.maxX) / 2 - view.canvasOrigin.x) * view.zoom - view.scrollEl.clientWidth / 2),
          Math.max(0, ((box.minY + box.maxY) / 2 - view.canvasOrigin.y) * view.zoom - view.scrollEl.clientHeight / 2));
        navigation.showHighlight(strokes);
      });
      try {
        const raw = await this.app.vault.cachedRead(entry.file);
        if (this.closed || this.items.get(backlinks) !== state || revision !== state.revision || !row.isConnected) return;
        row.appendChild(staticPreview(doc, raw, ref.graphite.sourceStrokeIds, { reserveId: ref.graphite.reserveId, commentsVisible: this.preferences?.get(entry.path), baseInk: this.getBaseInk() }));
      } catch { /* The path remains usable when a preview is unavailable. */ }
    }
  }
  release(backlinks) {
    const state = this.items.get(backlinks);if (!state) return;
    state.revision++;state.restore();state.host.remove();this.items.delete(backlinks);
  }
  close() {
    this.closed = true;if (this.event) this.app.workspace.offref(this.event);
    for (const backlinks of this.items.keys()) this.release(backlinks);
    for (const restore of this.restore.reverse()) restore();this.restore = [];
  }
}
module.exports = { BacklinksAdapter };
