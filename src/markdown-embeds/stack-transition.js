const { bounds, overlaps } = require("../../engine/flashcard-geometry");
let serial = 0;

// Keep the old opaque overlap briefly above the newly raised live page, then
// sweep it away. Only the clipping edge moves: neither page moves or fades.
class StackTransition {
  constructor(renderer) { this.renderer = renderer; this.active = null; }
  stop(item = null) {
    const active = this.active;
    if (!active || item && !active.geometry.has(item)) return;
    this.active = null; active.motion.cancel(); active.ghost.remove(); for (const clip of active.clips) clip.remove();
  }
  sync(item) {
    const geometry = this.active?.geometry.get(item);
    if (geometry && geometry !== this.signature(item)) this.stop();
  }
  signature(item) { return JSON.stringify([item.polygon, this.renderer.view.zoom, item.resolution]); }
  raise(item, { animate = true } = {}) {
    const r = this.renderer, ordered = r.orderedItems(), index = ordered.indexOf(item), box = bounds(item.polygon);
    const above = ordered.slice(index + 1).filter(entry => r.isReading(entry) && !entry.inaccessible && overlaps(bounds(entry.polygon), box));
    const enabled = animate && above.length && !item.foldMotion && !r.doc.hidden && !r.view.motionQuery?.matches && item.group.animate;
    if (!enabled) { this.stop(); r.place(item, true); return; }
    // An interrupted sweep becomes part of the next snapshot at its exact
    // visible progress, so switching back does not flash the completed order.
    const previous = this.active, retained = previous && above.includes(previous.item);
    if (previous) {
      previous.rect.style.transform = r.win.getComputedStyle?.(previous.rect)?.transform || "";
      this.active = null; previous.motion.cancel();
    }
    const copies = above.map(entry => {
      const group = entry.group.cloneNode(true), originals = [entry.group, ...entry.group.querySelectorAll("*")], nodes = [group, ...group.querySelectorAll("*")];
      group.removeAttribute("data-embed-id");
      const scroll = [];
      for (let n = 0; n < nodes.length; n++) {
        const node = nodes[n], source = originals[n]; node.style.pointerEvents = "none";
        if (source.scrollTop || source.scrollLeft) scroll.push([node, source.scrollTop, source.scrollLeft]);
        if (node.matches(".graphite-markdown-embed")) node.inert = true;
        if (node.matches("input, button, a, [tabindex]")) node.tabIndex = -1;
        if (source === entry.frame) node.style.stroke = r.win.getComputedStyle?.(source)?.stroke || source.style.stroke;
      }
      group.style.transform = r.win.getComputedStyle?.(entry.group)?.transform || "";
      return { group, scroll };
    });
    previous?.ghost.remove();
    if (previous && !retained) for (const clip of previous.clips) clip.remove();
    r.place(item, true);
    const id = `graphite-stack-clip-${++serial}`, clip = r.svg("clipPath", { id, clipPathUnits: "userSpaceOnUse" });
    const padding = 4 + Math.max(...[item, ...above].map(entry => parseFloat(entry.frame?.style.strokeWidth) || 0)) / r.view.zoom;
    const intersections = above.map(entry => { const b = bounds(entry.polygon); return { minX: Math.max(box.minX, b.minX), minY: Math.max(box.minY, b.minY), maxX: Math.min(box.maxX, b.maxX), maxY: Math.min(box.maxY, b.maxY) }; });
    const area = { minX: Math.min(...intersections.map(b => b.minX)) - padding, minY: Math.min(...intersections.map(b => b.minY)) - padding,
      maxX: Math.max(...intersections.map(b => b.maxX)) + padding, maxY: Math.max(...intersections.map(b => b.maxY)) + padding };
    const rect = r.svg("rect", { x: area.minX, y: area.minY, width: area.maxX - area.minX, height: area.maxY - area.minY });
    clip.appendChild(rect); r.defs.appendChild(clip);
    const pageClip = r.svg("clipPath", { id: `${id}-page`, clipPathUnits: "userSpaceOnUse" });
    pageClip.appendChild(r.svg("polygon", { points: item.polygon.map(p => `${p.x},${p.y}`).join(" ") })); r.defs.appendChild(pageClip);
    const ghost = r.svg("g", { class: "graphite-markdown-stack-ghost", "aria-hidden": "true", "pointer-events": "none", "clip-path": `url(#${id}-page)` });
    const sweep = r.svg("g", { "clip-path": `url(#${id})` }); ghost.appendChild(sweep);
    for (const copy of copies) sweep.appendChild(copy.group);
    item.group.appendChild(ghost);
    for (const copy of copies) for (const [node, top, left] of copy.scroll) { node.scrollTop = top; node.scrollLeft = left; }
    // Reveal from the selected page's exposed side toward the covering pages.
    const center = above.reduce((sum, entry) => { const b = bounds(entry.polygon); return { x: sum.x + (b.minX + b.maxX) / 2, y: sum.y + (b.minY + b.maxY) / 2 }; }, { x: 0, y: 0 });
    const dx = center.x / above.length - (box.minX + box.maxX) / 2, dy = center.y / above.length - (box.minY + box.maxY) / 2;
    const horizontal = Math.abs(dx) >= Math.abs(dy), edge = horizontal ? (dx >= 0 ? area.maxX : area.minX) : (dy >= 0 ? area.maxY : area.minY);
    rect.style.transformOrigin = "0 0";
    // A singular zero-scale matrix is discrete in Chromium. Keep the final
    // sliver outside the page so the entire sweep remains interpolatable.
    const scale = .0001, shift = edge * (1 - scale);
    const motion = rect.animate([{ transform: "matrix(1,0,0,1,0,0)" }, { transform: horizontal ? `matrix(${scale},0,0,1,${shift},0)` : `matrix(1,0,0,${scale},0,${shift})` }],
      { duration: 240, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" });
    const active = this.active = { item, motion, ghost, clip, pageClip, rect, clips: [...(retained ? previous.clips : []), clip, pageClip],
      geometry: new Map([...(retained ? previous.geometry : []), ...[item, ...above].map(entry => [entry, this.signature(entry)])]) };
    motion.onfinish = () => { if (this.active === active) this.stop(); };
  }
}
module.exports = { StackTransition };
