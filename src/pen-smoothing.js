const { normalizePenSettings, PEN_DEFAULTS } = require("./pen-settings");

// 1€ Filter (Casiez, Roussel, Vogel, CHI 2012), independently implemented from
// the equations: https://gery.casiez.net/1euro/. A shared vector cutoff makes
// the 2D extension rotation-invariant, unlike per-axis cutoffs. Estimate speed
// from consecutive raw samples: using filtered-position lag as motion raises
// the cutoff with sample rate and lets hand tremor through while writing.
const FILTER_PROFILE = Object.freeze({ minCutoff: .8, beta: .016, derivativeCutoff: 2 });
const GAP_MS = 250;
const alpha = (seconds, cutoff) => 1 / (1 + 1 / (2 * Math.PI * cutoff * seconds));

class PenSmoothing {
  constructor(smoothing = PEN_DEFAULTS.smoothing, options = {}) {
    this.influence = normalizePenSettings({ smoothing }).smoothing / 100;
    this.profile = { ...FILTER_PROFILE, ...options };
    for (const key of ["minCutoff", "derivativeCutoff"])
      if (!(this.profile[key] > 0) || !Number.isFinite(this.profile[key])) this.profile[key] = FILTER_PROFILE[key];
    if (!(this.profile.beta >= 0) || !Number.isFinite(this.profile.beta)) this.profile.beta = FILTER_PROFILE.beta;
    this.reset();
  }
  reset() {
    this.initialized = false; this.time = null; this.period = 1000 / 120;
    this.dx = this.dy = 0;
  }
  update(point, time = point?.t, zoom = 1) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    const timed = Number.isFinite(time);
    if (point.move) this.reset();
    if (this.initialized && timed && this.time !== null && time < this.time) return null;
    // A coalesced endpoint and its event envelope must never advance the filter
    // twice. Equal/missing timestamps with real movement use the last period;
    // coarse-clock devices still draw, without a zero dt or an invented future.
    if (this.initialized && (!timed || time === this.time) && point.x === this.rawX && point.y === this.rawY) return null;
    const elapsed = timed && this.time !== null ? time - this.time : 0;
    if (!this.initialized || elapsed > GAP_MS) {
      this.x = point.x; this.y = point.y; this.dx = this.dy = 0; this.initialized = true;
    } else if (this.influence) {
      const dt = Math.max(.000001, (elapsed > 0 ? elapsed : this.period) / 1000);
      const derivativeAlpha = alpha(dt, this.profile.derivativeCutoff);
      const dx = this.dx + derivativeAlpha * ((point.x - this.rawX) / dt - this.dx);
      const dy = this.dy + derivativeAlpha * ((point.y - this.rawY) / dt - this.dy);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
      this.dx = dx; this.dy = dy;
      const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
      const cutoff = this.profile.minCutoff + this.profile.beta * Math.hypot(this.dx, this.dy) * scale;
      const positionAlpha = alpha(dt, cutoff);
      this.x += positionAlpha * (point.x - this.x);
      this.y += positionAlpha * (point.y - this.y);
    } else { this.x = point.x; this.y = point.y; }
    if (elapsed > 0 && elapsed <= GAP_MS) this.period = elapsed;
    if (timed) this.time = time;
    this.rawX = point.x; this.rawY = point.y;
    if (!this.influence) return point;
    return { ...point, x: point.x + (this.x - point.x) * this.influence,
      y: point.y + (this.y - point.y) * this.influence };
  }
}

module.exports = { PenSmoothing, FILTER_PROFILE };
