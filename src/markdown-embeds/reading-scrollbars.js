const THICKNESS = 10, MIN_THUMB = 24;

// Reading controls overlay the existing page. Native scrollbar gutters would
// narrow paragraphs and increase nested code/table heights on every mode switch.
class PageScrollbars {
  constructor(renderer) {
    this.renderer = renderer; this.doc = renderer.doc; this.win = renderer.win;
    this.entries = new Map(); this.frame = null;
  }
  start(item) {
    this.stop(); this.item = item;
    this.layer = this.doc.createElement("div"); this.layer.className = "graphite-markdown-scrollbars";
    this.layer.setAttribute("aria-hidden", "true"); item.host.appendChild(this.layer);
    this.onScroll = () => this.schedule(); item.content.addEventListener("scroll", this.onScroll, true);
    if (this.win.ResizeObserver) {
      this.resizeObserver = new this.win.ResizeObserver(() => this.schedule());
      this.resizeObserver.observe(item.content);
    }
    if (this.win.MutationObserver) {
      this.mutationObserver = new this.win.MutationObserver(() => this.schedule());
      this.mutationObserver.observe(item.content, { childList: true, subtree: true, characterData: true, attributes: true });
    }
    this.refresh();
  }
  schedule() {
    if (!this.item || this.frame !== null) return;
    this.frame = this.win.requestAnimationFrame(() => { this.frame = null; this.refresh(); });
  }
  refresh() {
    const item = this.item; if (!item || !this.renderer.isReading(item)) return;
    if (this.body !== item.content.firstElementChild) {
      if (this.body) this.resizeObserver?.unobserve(this.body);
      this.body = item.content.firstElementChild; if (this.body) this.resizeObserver?.observe(this.body);
    }
    const scale = this.renderer.view.zoom * item.textBox.scale; if (!(scale > 0)) return;
    const host = item.host.getBoundingClientRect(), root = item.content.getBoundingClientRect(), used = new Set();
    for (const element of [item.content, ...item.content.querySelectorAll("*")]) {
      const overX = element.scrollWidth > element.clientWidth, overY = element.scrollHeight > element.clientHeight;
      if (!overX && !overY) continue;
      const style = this.win.getComputedStyle(element);
      const x = overX && /auto|scroll/.test(style.overflowX), y = overY && /auto|scroll/.test(style.overflowY);
      if (!x && !y) continue;
      const rect = element.getBoundingClientRect(), left = rect.left + (element.clientLeft || 0) * scale, top = rect.top + (element.clientTop || 0) * scale;
      let clip = { left: root.left, top: root.top, right: root.right, bottom: root.bottom };
      for (let parent = element.parentNode; parent && item.content.contains(parent) && parent !== item.content; parent = parent.parentNode) {
        const css = this.win.getComputedStyle(parent), box = parent.getBoundingClientRect();
        if (/hidden|clip|auto|scroll/.test(css.overflowX)) { clip.left = Math.max(clip.left, box.left); clip.right = Math.min(clip.right, box.right); }
        if (/hidden|clip|auto|scroll/.test(css.overflowY)) { clip.top = Math.max(clip.top, box.top); clip.bottom = Math.min(clip.bottom, box.bottom); }
      }
      for (const axis of ["x", "y"]) {
        if (!(axis === "x" ? x : y)) continue;
        const horizontal = axis === "x", length = Math.max(0, (horizontal ? element.clientWidth : element.clientHeight) - (x && y ? THICKNESS : 0));
        const total = horizontal ? element.scrollWidth : element.scrollHeight, client = horizontal ? element.clientWidth : element.clientHeight;
        if (!length) continue;
        const box = { left: horizontal ? left : left + element.clientWidth * scale - THICKNESS * scale,
          top: horizontal ? top + element.clientHeight * scale - THICKNESS * scale : top };
        box.right = box.left + (horizontal ? length : THICKNESS) * scale;
        box.bottom = box.top + (horizontal ? THICKNESS : length) * scale;
        if (box.right <= clip.left || box.left >= clip.right || box.bottom <= clip.top || box.top >= clip.bottom) continue;
        let axes = this.entries.get(element);
        if (!axes) { this.entries.set(element, axes = new Map()); this.resizeObserver?.observe(element); }
        let entry = axes.get(axis);
        if (!entry) {
          const track = this.doc.createElement("div"), thumb = this.doc.createElement("div");
          track.className = `graphite-markdown-scroll-track is-${axis}`; thumb.className = "graphite-markdown-scroll-thumb";
          track.appendChild(thumb); this.layer.appendChild(track); axes.set(axis, entry = { element, axis, track, thumb, controls: this });
        }
        used.add(entry);
        const size = Math.min(length, Math.max(MIN_THUMB, length * client / total)), max = total - client, travel = length - size;
        const offset = Math.max(0, Math.min(max, horizontal ? element.scrollLeft : element.scrollTop)) / max * travel;
        Object.assign(entry, { start: horizontal ? box.left : box.top, scale, max, travel, offset, size });
        Object.assign(entry.track.style, { left: `${(box.left - host.left) / scale}px`, top: `${(box.top - host.top) / scale}px`,
          width: `${(box.right - box.left) / scale}px`, height: `${(box.bottom - box.top) / scale}px`,
          clipPath: `inset(${Math.max(0, clip.top - box.top) / scale}px ${Math.max(0, box.right - clip.right) / scale}px ${Math.max(0, box.bottom - clip.bottom) / scale}px ${Math.max(0, clip.left - box.left) / scale}px)` });
        Object.assign(entry.thumb.style, { left: horizontal ? `${offset}px` : "0", top: horizontal ? "0" : `${offset}px`,
          width: horizontal ? `${size}px` : "100%", height: horizontal ? "100%" : `${size}px` });
      }
    }
    for (const [element, axes] of this.entries) {
      for (const [axis, entry] of axes) if (!used.has(entry)) { entry.track.remove(); axes.delete(axis); }
      if (!axes.size) { this.entries.delete(element); if (element !== item.content && element !== this.body) this.resizeObserver?.unobserve(element); }
    }
  }
  hit(event) {
    this.refresh();
    for (const axes of this.entries.values()) for (const entry of axes.values()) if (entry.track.contains(event.target)) {
      if (!entry.travel) return null;
      const position = ((entry.axis === "x" ? event.clientX : event.clientY) - entry.start) / entry.scale;
      return { ...entry, grab: position >= entry.offset && position <= entry.offset + entry.size ? position - entry.offset : entry.size / 2 };
    }
    return null;
  }
  drag(bar, event) {
    const position = ((bar.axis === "x" ? event.clientX : event.clientY) - bar.start) / bar.scale;
    bar.element[bar.axis === "x" ? "scrollLeft" : "scrollTop"] = Math.max(0, Math.min(bar.max, (position - bar.grab) / bar.travel * bar.max));
    this.renderer.scroll.positions.delete(bar.element); this.refresh();
  }
  target(target) {
    for (const axes of this.entries.values()) for (const entry of axes.values()) if (entry.track.contains(target)) return entry.element;
    return null;
  }
  stop() {
    if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
    this.frame = null; this.item?.content.removeEventListener("scroll", this.onScroll, true);
    this.resizeObserver?.disconnect(); this.resizeObserver = null; this.mutationObserver?.disconnect(); this.mutationObserver = null;
    this.layer?.remove(); this.layer = null; this.item = null; this.body = null; this.entries.clear();
  }
}
class ReadingScrollbars {
  constructor(renderer) { this.renderer = renderer; this.pages = new Map(); }
  start(item) {
    if (this.pages.has(item.embed.id)) return;
    const page = new PageScrollbars(this.renderer); this.pages.set(item.embed.id, page); page.start(item);
  }
  schedule() { for (const page of this.pages.values()) page.schedule(); }
  refresh() { for (const page of this.pages.values()) page.refresh(); }
  hit(event) {
    for (const page of this.pages.values()) if (page.item.host.contains(event.target)) return page.hit(event);
    return null;
  }
  drag(bar, event) { bar.controls.drag(bar, event); }
  target(target) {
    for (const page of this.pages.values()) { const element = page.target(target); if (element) return element; }
    return null;
  }
  stop(item = null) {
    if (item) { this.pages.get(item.embed.id)?.stop(); this.pages.delete(item.embed.id); return; }
    for (const page of this.pages.values()) page.stop(); this.pages.clear();
  }
}
module.exports = { ReadingScrollbars };
