const { themeCSS } = require("../colors/theme-palette");
const { solidPaint } = require('../ink-paints');

// Keep the page's paper and frame in its own stacking group. The persisted
// stroke stays in the drawing and is restored when this presentation ends.
class EmbedSurface {
  constructor(renderer) { this.renderer = renderer; }
  sync(item) {
    const r = this.renderer, v = r.view;
    r.stack?.sync(item);
    if (!item.foldGeometry && !r.isReading(item)) { this.clear(item); return; }
    const path = v.strokePaths.get(item.owner.id);
    if (item.frameOwnerPath !== path) {
      item.frameOwnerPath?.classList.remove("graphite-embed-owner"); item.frameOwnerPath = path;
    }
    path?.classList.add("graphite-embed-owner");
    if (!item.frame) {
      item.paper = r.svg("polygon", { class: "graphite-markdown-paper", "pointer-events": "none", "aria-hidden": "true" });
      item.frame = r.svg("path", { class: "graphite-stroke graphite-markdown-frame", "pointer-events": "none", "aria-hidden": "true" });
      item.group.insertBefore(item.paper, item.group.firstChild); item.group.appendChild(item.frame);
    }
    item.paper.setAttribute("points", item.polygon.map(p => `${p.x},${p.y}`).join(" "));
    item.frame.setAttribute("d", v.pathData(item.polygon) + " Z");
    v.styleCommentInk?.(item.frame, item.owner);
    const style = path && r.win.getComputedStyle?.(path), width = parseFloat(style?.strokeWidth) || v.strokeWidth(item.owner);
    item.frameStroke = solidPaint(style?.stroke) || "var(--text-normal)";
    if (!r.isReading(item)) item.surfaceFocused = false;
    item.frame.style.stroke = this.focusStroke(item);
    // The FLIP transform is deliberately non-uniform. Scale the outline only
    // with canvas zoom, never with the expanding/shrinking page's aspect ratio.
    item.frameWidth = width;
    this.updateZoom(item);
    const color = item.owner.callout && themeCSS(v.contentEl, item.owner.callout.color);
    item.paper.style.fill = color ? `color-mix(in srgb, ${color} 12%, var(--background-primary))` : "var(--background-primary)";
    const foreground = r.isReading(item) || item.foldOpen || item.foldMotion || item.foldGeometry?.preview;
    item.paper.classList.toggle("is-recessed", !foreground);
  }
  updateZoom(item) {
    const zoom = this.renderer.view.zoom;
    item.frame.style.strokeWidth = String(item.frameWidth * zoom);
    if (item.surfaceZoom !== zoom) this.stopFocus(item);
    item.surfaceZoom = zoom;
  }
  stopFocus(item) {
    item.focusMotion?.cancel(); item.focusMotion = null;
  }
  focusStroke(item) {
    return item.surfaceFocused ? `color-mix(in srgb, ${item.frameStroke} 35%, var(--interactive-accent))` : item.frameStroke;
  }
  focus(item, { animate = true } = {}) {
    const r = this.renderer;
    for (const entry of r.items.values()) {
      const focused = entry === item;
      if (!!entry.surfaceFocused === focused) continue;
      // Sample an interrupted transition before cancelling it, so rapid focus
      // switches continue smoothly from the currently visible frame color.
      const from = entry.frame && (r.win.getComputedStyle?.(entry.frame)?.stroke || entry.frame.style.stroke);
      this.stopFocus(entry); entry.surfaceFocused = focused;
      if (!entry.frame) continue;
      const stroke = this.focusStroke(entry); entry.frame.style.stroke = stroke;
      if (!animate || entry.foldMotion || r.doc.hidden || r.view.motionQuery?.matches || !entry.frame.animate) continue;
      // Focus blends in and stays until the next page takes over. Page geometry,
      // outline thickness and opaque paper remain unchanged throughout.
      // Resolve CSS variables before giving the color to WAAPI: Chromium treats
      // a variable-bearing SVG paint keyframe as a discrete change.
      const to = r.win.getComputedStyle?.(entry.frame)?.stroke || stroke;
      const motion = entry.frame.animate([{ stroke: from }, { stroke: to }], { duration: 200, easing: "cubic-bezier(.4,0,.2,1)" });
      entry.focusMotion = motion;
      motion.onfinish = () => { if (entry.focusMotion === motion) this.stopFocus(entry); };
    }
  }
  clear(item) {
    this.renderer.stack?.stop(item);
    this.stopFocus(item); item.surfaceFocused = false;
    item.paper?.remove(); item.paper = null; item.frame?.remove(); item.frame = null;
    item.frameOwnerPath?.classList.remove("graphite-embed-owner"); item.frameOwnerPath = null;
  }
}
module.exports = { EmbedSurface };
