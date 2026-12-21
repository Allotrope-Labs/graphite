const { rectOf, rectPolygon, absoluteRect } = require("../../engine/markdown-fold");

class FoldPresentation {
  constructor(renderer) { this.renderer = renderer; }
  geometry(embed, polygon) {
    const preview = this.renderer.foldPreview;
    if (preview?.id === embed.id) return { collapsed: preview.collapsed, expanded: preview.expanded, preview: true, open: preview.stage === "expanded" };
    if (!embed.fold) return null;
    const collapsed = rectOf(polygon);
    return { collapsed, expanded: absoluteRect(embed.fold.expanded, collapsed), open: !!this.renderer.items.get(embed.id)?.foldOpen };
  }
  layout(item, fold) {
    const box = fold.open ? fold.expanded : fold.collapsed;
    item.foldGeometry = fold;
    item.polygon = rectPolygon(box); item.textBox = { ...box, scale: 1 }; item.contentScale = 1;
    item.contentLayout = { width: box.width, height: box.height };
    item.host.classList.toggle("is-folded", !fold.open);
    item.host.classList.toggle("is-foldable", true);
    item.host.classList.toggle("is-fold-preview", !!fold.preview);
    if (!item.foldCaption) {
      item.foldCaption = this.renderer.doc.createElementNS("http://www.w3.org/1999/xhtml", "div");
      item.foldCaption.className = "graphite-markdown-fold-caption"; item.host.appendChild(item.foldCaption);
    }
    this.title(item);
  }
  title(item) {
    if (!item.foldCaption) return;
    const name = item.sourceTitle?.fullName || item.embed.target.linkText.split("#")[0].split(/[\\/]/).at(-1).replace(/\.md$/i, "") + ".md";
    item.foldCaption.textContent = name; item.foldCaption.setAttribute('aria-description', item.result?.path || item.embed.target.linkText);
  }
  capture(item) {
    if (!item?.textBox || item.inaccessible) return null;
    const source = { ...item.textBox }, rect = item.foreign.getBoundingClientRect(), canvas = this.renderer.view.svg.getBoundingClientRect(), v = this.renderer.view;
    const from = rect.width > 0 && rect.height > 0 ? { x: v.canvasOrigin.x + (rect.left - canvas.left) / v.zoom,
      y: v.canvasOrigin.y + (rect.top - canvas.top) / v.zoom, width: rect.width / v.zoom, height: rect.height / v.zoom } : source;
    const foreign = item.foreign.cloneNode(true);
    const originals = [item.foreign, ...item.foreign.querySelectorAll("*")], copies = [foreign, ...foreign.querySelectorAll("*")];
    const scroll = originals.flatMap((node, i) => copies[i] && (node.scrollTop || node.scrollLeft) ? [{ node: copies[i], top: node.scrollTop, left: node.scrollLeft }] : []);
    foreign.setAttribute("aria-hidden", "true"); foreign.setAttribute("pointer-events", "none");
    foreign.classList.add("graphite-markdown-fold-ghost");
    for (const host of foreign.querySelectorAll(".graphite-markdown-embed")) host.inert = true;
    for (const input of foreign.querySelectorAll("input, button, a, [tabindex]")) input.tabIndex = -1;
    return { source, from, foreign, scroll };
  }
  stop(item) {
    item.foldMotion?.cancel(); item.foldMotion = null;
    for (const motion of item.foldEffects || []) motion.cancel(); item.foldEffects = [];
    item.foldGhost?.remove(); item.foldGhost = null;
    this.renderer.place(item);
  }
  animate(item, from, { fade = false, snapshot = null } = {}) {
    const r = this.renderer, to = item.textBox;
    this.stop(item);
    if (!from || !to || r.doc.hidden || r.view.motionQuery?.matches || !item.group.animate) return;
    const sx = from.width / to.width, sy = from.height / to.height;
    const start = `matrix(${sx},0,0,${sy},${from.x - sx * to.x},${from.y - sy * to.y})`;
    const frames = fade ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: start }, { transform: "matrix(1,0,0,1,0,0)" }];
    const target = fade && item.foreign.animate ? item.foreign : item.group;
    const motion = target.animate(frames, { duration: 240, easing: "cubic-bezier(.4,0,.2,1)" });
    item.foldMotion = motion;
    if (snapshot) {
      const ghost = r.svg("g", { "aria-hidden": "true", "pointer-events": "none" });
      if (!fade) {
        const source = snapshot.source, x = to.width / source.width, y = to.height / source.height;
        ghost.setAttribute("transform", `matrix(${x} 0 0 ${y} ${to.x - x * source.x} ${to.y - y * source.y})`);
      }
      ghost.appendChild(snapshot.foreign); item.group.insertBefore(ghost, item.frame || null); item.foldGhost = ghost;
      for (const p of snapshot.scroll) { p.node.scrollTop = p.top; p.node.scrollLeft = p.left; }
      const options = { duration: 240, easing: "cubic-bezier(.4,0,.2,1)", fill: "forwards" };
      if (ghost.animate) item.foldEffects.push(ghost.animate([{ opacity: 1 }, { opacity: 0 }], options));
      if (!fade && item.foreign.animate) item.foldEffects.push(item.foreign.animate([{ opacity: 0 }, { opacity: 1 }], options));
    }
    r.place(item);
    motion.onfinish = () => { if (item.foldMotion === motion) this.stop(item); };
  }
  clear(item) {
    this.stop(item); item.foldGeometry = null; item.foldOpen = false;
    item.host.classList.remove("is-folded", "is-foldable", "is-fold-preview");
    item.foldCaption?.remove(); item.foldCaption = null;
    this.renderer.place(item);
  }
}
module.exports = { FoldPresentation };
