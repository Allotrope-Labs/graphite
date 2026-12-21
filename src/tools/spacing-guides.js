const GUIDE_EASING = "cubic-bezier(.16,1,.3,1)";
const GUIDE_MOTION = Object.freeze({ crosshair: 240, reveal: 280, settle: 130 });

// Only the crosshair and initial line reveal animate. Orientation and distance
// always follow the current gesture without interpolation.
class SpacingGuides {
  constructor(host, start) {
    this.host = host; this.view = host.view; this.start = start;
    this.win = this.view.svg.ownerDocument.defaultView; this.effects = new Map(); this.angle = null;
    const node = (tag, attrs, parent) => { const element = host.svg(tag, attrs); parent?.appendChild(element); return element; };
    this.root = node("g", { class: "graphite-spacing-guides", "pointer-events": "none", "aria-hidden": "true" }, this.view.toolGroup);
    this.crosshair = node("g", { class: "graphite-spacing-crosshair" }, this.root);
    this.arms = [-1, 1].flatMap(sign => [
      node("line", { class: "graphite-spacing-guide is-crosshair", x1:sign * 3, y1:0, x2:sign * 14, y2:0 }, this.crosshair),
      node("line", { class: "graphite-spacing-guide is-crosshair", x1:0, y1:sign * 3, x2:0, y2:sign * 14 }, this.crosshair)
    ]);
    this.lines = ["origin", "moving"].map(kind => {
      const position = node("g", { class: `graphite-spacing-position is-${kind}` }, this.root);
      const rotation = node("g", { class: "graphite-spacing-rotation" }, position);
      const reveal = node("g", { class: "graphite-spacing-reveal", opacity:0 }, rotation);
      const line = node("line", { class:`graphite-spacing-guide is-${kind}`, x1:0, y1:0, x2:0, y2:0 }, reveal);
      return { position, rotation, reveal, line };
    });
    this.preference = this.view.motionQuery;
    this.onMotion = () => { if (this.preference.matches) this.finish(); };
    this.preference?.addEventListener?.("change", this.onMotion);
    this.layout();
    for (const arm of this.arms) this.animate(arm, [{ opacity:0, transform:"scale(.05)" }, { opacity:1, transform:"scale(1)" }], GUIDE_MOTION.crosshair);
  }

  animate(element, frames, duration) {
    this.stop(element);
    if (!element.animate || this.view.motionQuery?.matches) return;
    const animation = element.animate(frames, { duration, easing:GUIDE_EASING, fill:"both" });
    const entry = { animation };
    const finish = () => { if (this.effects.get(element) === entry) this.stop(element); };
    animation.onfinish = animation.oncancel = finish;
    this.effects.set(element, entry);
    // Also retire effects when a hidden view's animation timeline stops ticking.
    entry.timer = this.win.setTimeout(finish, duration + 50);
  }

  stop(element) {
    const effect = this.effects.get(element); if (!effect) return;
    this.effects.delete(element); this.win.clearTimeout(effect.timer);
    effect.animation.onfinish = effect.animation.oncancel = null; effect.animation.cancel();
  }

  finish() { for (const element of [...this.effects.keys()]) this.stop(element); }

  layout() {
    const { view, start } = this, zoom = view.zoom, origin = view.canvasOrigin;
    const key = [zoom, origin.x, origin.y, view.surfaceWidth, view.surfaceHeight, view.scrollEl.clientWidth, view.scrollEl.clientHeight].join(":");
    // Pointer frames move only the small transform groups. Re-measure and rewrite
    // separator geometry only when the canvas or viewport actually changes.
    if (key === this.layoutKey) return;
    this.layoutKey = key;
    const rect = view.svg.getBoundingClientRect();
    this.root.setAttribute("transform", `translate(${start.x} ${start.y}) scale(${1 / zoom})`);
    const width = Math.max(view.surfaceWidth || 0, (rect.width || rect.right - rect.left) / zoom);
    const height = Math.max(view.surfaceHeight || 0, (rect.height || rect.bottom - rect.top) / zoom);
    // Symmetric reach covers the canvas in either separator orientation.
    const reach = Math.hypot(Math.max(Math.abs(start.x - origin.x), Math.abs(origin.x + width - start.x)),
      Math.max(Math.abs(start.y - origin.y), Math.abs(origin.y + height - start.y))) * zoom + 32;
    for (const { line } of this.lines) { line.setAttribute("x1", -reach); line.setAttribute("x2", reach); }
    this.revealReach = reach;
    const viewport = view.scrollEl.getBoundingClientRect();
    const x = rect.left + (start.x - origin.x) * zoom, y = rect.top + (start.y - origin.y) * zoom;
    this.visibleReach = Math.min(reach, Math.hypot(Math.max(Math.abs(x - viewport.left), Math.abs(viewport.right - x)),
      Math.max(Math.abs(y - viewport.top), Math.abs(viewport.bottom - y))) + 16);
  }

  update(session) {
    this.layout();
    if (!session.direction) return;
    const angle = ["left", "right"].includes(session.direction) ? 90 : 0;
    if (angle !== this.angle) for (const { rotation } of this.lines) rotation.style.transform = `rotate(${angle}deg)`;
    if (this.angle === null) {
      this.crosshair.classList.add("is-settled");
      this.animate(this.crosshair, [{ opacity:1, transform:"scale(1)" }, { opacity:0, transform:"scale(.65)" }], GUIDE_MOTION.settle);
      for (const { reveal } of this.lines) {
        reveal.setAttribute("opacity", 1);
        const span = this.revealReach, end = Math.max(0, span - this.visibleReach);
        this.animate(reveal, [{ opacity:0, clipPath:`inset(-8px ${span}px -8px ${span}px)` },
          { opacity:1, clipPath:`inset(-8px ${end}px -8px ${end}px)` }], GUIDE_MOTION.reveal);
      }
    }
    this.angle = angle;
    const { dx, dy } = session.transform;
    // Translation is never eased: the divider and ink use the same latest delta.
    this.lines[1].position.style.transform = `translate(${dx * this.view.zoom}px, ${dy * this.view.zoom}px)`;
  }

  destroy() {
    this.finish(); this.preference?.removeEventListener?.("change", this.onMotion); this.root.remove();
  }
}

module.exports = { SpacingGuides, GUIDE_MOTION };
