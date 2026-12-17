const { sampleEllipse } = require("../engine/primitives");
const { ELLIPSE_SEGMENTS } = require("../engine/ellipse-growth");
const { MENU_MOTION } = require("./menu-motion");
const { strokePathData } = require("./stroke-path");

// Budget from the beginning of the contact commit, including recognition
// and DOM updates. Leave time for input cleanup, style, paint and compositing.
const START_BUDGET_MS = 1000 / 60 - 5;
const MAX_ACTIVE = 4;

// The fit keeps the rotation and sample order. Interpolating these four
// values reproduces the painted path without a layout or computed-style read.
function currentEllipse({ animation, from, to }) {
  const progress = animation.effect?.getComputedTiming?.().progress;
  if (progress == null) return animation.playState === "finished" ? to : from;
  const ellipse = { rotation: to.rotation };
  for (const key of ["cx", "cy", "rx", "ry"]) ellipse[key] = from[key] + (to[key] - from[key]) * progress;
  return ellipse;
}

class EllipseMotion {
  constructor(view, clock) {
    this.view = view;
    this.clock = clock;
    this.active = new Map();
    this.pending = [];
    this.preferenceChanged = event => { if (event.matches) this.clear(); };
  }

  // Only pen-up and accepted recognition results can start a fit. Loading,
  // history, viewport changes and detached tool previews are ordinary paints.
  render(paint, contact = null, started = this.clock.now()) {
    this.fitting = true;
    this.contact = contact;
    try {
      paint();
      for (const [id, { animation }] of this.active) {
        if (animation.effect.target !== this.view.strokePaths.get(id)) this.stop(id);
      }
      for (const item of this.pending) {
        if (this.active.size >= MAX_ACTIVE || this.clock.now() - started >= START_BUDGET_MS) break;
        if (item.path === this.view.strokePaths.get(item.id)) this.play(item);
      }
    } finally {
      this.pending.length = 0;
      this.fitting = false;
      this.contact = null;
    }
  }

  attach(stroke, path, cached) {
    const { id, ellipse: to } = stroke, prior = this.active.get(id);
    if (prior && prior.to.cx === to.cx && prior.to.cy === to.cy && prior.to.rx === to.rx &&
        prior.to.ry === to.ry && prior.to.rotation === to.rotation) {
      // A worker can replace the SVG element while the same fit is playing.
      prior.animation.effect.target = path;
      prior.to = to;
      return;
    }
    const { motionQuery, preferences, zoom } = this.view;
    let from = cached?.ellipse;
    if (!from && (stroke === this.contact || cached)) from = stroke.ellipseBase;
    if (prior) {
      if (from === prior.to) from = currentEllipse(prior);
      this.stop(id);
    }
    if (!this.fitting || !from || from.rotation !== to.rotation || stroke.manualTransform || stroke.preserveInk ||
        motionQuery?.matches || preferences?.animations === false || !path.animate || this.pending.length >= MAX_ACTIVE ||
        stroke.points.length !== ELLIPSE_SEGMENTS + 1 ||
        to.rx < from.rx || to.ry < from.ry || Math.max(to.rx - from.rx, to.ry - from.ry) * zoom < .25) return;
    this.pending.push({ id, path, from, to, cached });
  }

  play({ id, path, from, to, cached }) {
    // The underlying d is already final. Interpolate to it natively with no
    // per-frame JS, duplicate target parsing or transform of the stroke width.
    const start = from === cached?.ellipse && cached.points.length === ELLIPSE_SEGMENTS + 1
      ? cached.path.getAttribute("d") : strokePathData(sampleEllipse(from));
    let animation;
    try { animation = path.animate([{ offset: 0, d: `path("${start}")` }], MENU_MOTION); }
    catch { return; } // A host without CSS path interpolation shows the final contour.
    if (!this.active.size) this.view.motionQuery?.addEventListener?.("change", this.preferenceChanged);
    this.active.set(id, { animation, from, to });
    animation.onfinish = animation.oncancel = () => {
      if (this.active.get(id)?.animation === animation) this.stop(id);
    };
  }

  stop(id) {
    const { animation } = this.active.get(id);
    this.active.delete(id);
    animation.onfinish = animation.oncancel = null;
    animation.cancel();
    if (!this.active.size) this.view.motionQuery?.removeEventListener?.("change", this.preferenceChanged);
  }

  clear() { for (const id of this.active.keys()) this.stop(id); }
}

module.exports = { EllipseMotion };
