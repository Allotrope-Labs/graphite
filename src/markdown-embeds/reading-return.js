const DURATION_MS = 320;

// Returning to the writing preview is independent of reading input/inertia:
// tools are available immediately while each page scrolls back to its origin.
class ReadingReturn {
  constructor(renderer) {
    this.renderer = renderer; this.win = renderer.win; this.pages = new Map(); this.frame = null;
  }
  start(item, page, smooth) {
    this.finish(item);
    const origin = { top: 0, left: 0 }, elements = new Set([item.content, ...page.scrollElements,
      ...[...item.content.querySelectorAll("*")].filter(element => element.scrollTop || element.scrollLeft)]);
    const positions = [...elements].filter(element => item.content.contains(element))
      .map(element => ({ element, target: origin, top: element.scrollTop, left: element.scrollLeft }));
    const entry = { item, positions, started: this.win.performance.now() }; this.pages.set(item, entry);
    if (!smooth || this.renderer.closed || this.renderer.doc.hidden || !this.renderer.scroll.canAnimate() ||
      !positions.some(p => Math.abs(p.top - p.target.top) > .5 || Math.abs(p.left - p.target.left) > .5)) { this.finish(item); return; }
    item.host.classList.add("is-returning");
    if (this.frame !== null) return;
    const step = time => {
      this.frame = null;
      const r = this.renderer, v = r.view;
      if (r.closed || r.doc.hidden || !r.scroll.canAnimate() || v.app?.workspace && !require('../active-view').isActive(v)) { this.finish(); return; }
      for (const [item, entry] of this.pages) {
        const t = Math.max(0, Math.min(1, (time - entry.started) / DURATION_MS)), eased = 1 - (1 - t) ** 3;
        for (const p of entry.positions) if (item.content.contains(p.element)) {
          p.element.scrollTop = p.top + (p.target.top - p.top) * eased;
          p.element.scrollLeft = p.left + (p.target.left - p.left) * eased;
        }
        if (t === 1) this.finish(item);
      }
      if (this.pages.size) this.frame = this.win.requestAnimationFrame(step);
    };
    this.frame = this.win.requestAnimationFrame(step);
  }
  finish(item = null) {
    for (const [key, entry] of this.pages) if (!item || item === key) {
      for (const p of entry.positions) if (key.content.contains(p.element)) { p.element.scrollTop = p.target.top; p.element.scrollLeft = p.target.left; }
      key.host.classList.remove("is-returning"); this.pages.delete(key);
    }
    if (!this.pages.size && this.frame !== null) { this.win.cancelAnimationFrame(this.frame); this.frame = null; }
  }
}
module.exports = { ReadingReturn };
