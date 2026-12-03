const INK_DYNAMICS_VERSION = 1;
const INK_DYNAMICS_PROFILE = "handwriting-v1";
// Give light contact a fuller hairline while keeping strong pressure unchanged.
const PRESSURE_NODES = Object.freeze([[0, .30], [.32, .43], [.65, .92], [1, 1]].map(Object.freeze));
const MOUSE_PROFILE = Object.freeze({ minFactor: .35, maxFactor: 1, startFactor: .65,
  slowSpeed: 80, fastSpeed: 800, tauMs: 40, pauseMs: 250 });
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Fritsch-Butland weighted harmonic interior derivatives and the PCHIP endpoint
// limiter. These derivatives are shared by adjacent Hermite intervals (C1).
const h = PRESSURE_NODES.slice(1).map(([x], i) => x - PRESSURE_NODES[i][0]);
const delta = h.map((length, i) => (PRESSURE_NODES[i + 1][1] - PRESSURE_NODES[i][1]) / length);
function endpointSlope(h0, h1, d0, d1) {
  const slope = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
  if (Math.sign(slope) !== Math.sign(d0)) return 0;
  return Math.sign(d0) !== Math.sign(d1) && Math.abs(slope) > Math.abs(3 * d0) ? 3 * d0 : slope;
}
const PRESSURE_SLOPES = Object.freeze([endpointSlope(h[0], h[1], delta[0], delta[1]),
  ...[1, 2].map(i => {
    const a = delta[i - 1], b = delta[i];
    if (!a || !b || Math.sign(a) !== Math.sign(b)) return 0;
    const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
    return (w1 + w2) / (w1 / a + w2 / b);
  }), endpointSlope(h[2], h[1], delta[2], delta[1])]);

function pressureFactor(pressure) {
  if (!Number.isFinite(pressure)) return 1;
  const x = clamp(pressure, 0, 1);
  for (const [node, factor] of PRESSURE_NODES) if (x === node) return factor;
  const i = x < .32 ? 0 : x < .65 ? 1 : 2;
  const t = (x - PRESSURE_NODES[i][0]) / h[i], t2 = t * t, t3 = t2 * t;
  const y = (2 * t3 - 3 * t2 + 1) * PRESSURE_NODES[i][1] + (t3 - 2 * t2 + t) * h[i] * PRESSURE_SLOPES[i]
    + (-2 * t3 + 3 * t2) * PRESSURE_NODES[i + 1][1] + (t3 - t2) * h[i] * PRESSURE_SLOPES[i + 1];
  return clamp(y, PRESSURE_NODES[i][1], PRESSURE_NODES[i + 1][1]);
}

function velocityFactor(speed) {
  const fraction = clamp((speed - MOUSE_PROFILE.slowSpeed) / (MOUSE_PROFILE.fastSpeed - MOUSE_PROFILE.slowSpeed), 0, 1);
  return MOUSE_PROFILE.maxFactor + (MOUSE_PROFILE.minFactor - MOUSE_PROFILE.maxFactor) * fraction;
}

function terminalSample(sample) {
  return sample?.terminal === true || sample?.tip === false ||
    ["pointerup", "pointercancel", "lostpointercapture", "blur"].includes(sample?.type) ||
    (["pointermove", "pointerrawupdate"].includes(sample?.type) && sample.pressure === 0 && sample.buttons === 0 && sample.tip !== true);
}

class InkDynamicsSession {
  constructor(options = {}) {
    if (typeof options === "string") options = { pointerType: options };
    this.source = options.source === "velocity" || options.pointerType === "mouse" ? "velocity" : "pressure";
    this.pointerId = options.pointerId ?? null;
    this.factor = this.source === "velocity" ? MOUSE_PROFILE.startFactor : 1;
    this.factors = [];
    this.lastMotion = null;
    this.lastSeenTime = -Infinity;
    this.sealed = false;
  }

  // Call on every original/coalesced CSS-coordinate sample BEFORE positional
  // smoothing or distance rejection. No recognition point is read or modified.
  input(sample, pressureSample = undefined) {
    if (this.sealed || !sample || (this.pointerId !== null && sample.pointerId != null && sample.pointerId !== this.pointerId)) return this.factor;
    if (this.source === "pressure") {
      const reading = pressureSample === undefined ? sample : pressureSample;
      if (reading && reading.valid !== false && !terminalSample(reading) && Number.isFinite(reading.pressure)) this.factor = pressureFactor(reading.pressure);
      return this.factor;
    }
    if (terminalSample(sample)) return this.factor;
    const x = sample.clientX, y = sample.clientY, time = sample.timeStamp;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(time) || time < this.lastSeenTime) return this.factor;
    this.lastSeenTime = time;
    if (!this.lastMotion || sample.move === true) {
      this.lastMotion = { x, y, time };
      this.factor = MOUSE_PROFILE.startFactor;
      return this.factor;
    }
    const previous = this.lastMotion, duration = time - previous.time;
    if (x === previous.x && y === previous.y) return this.factor;
    // Keep the anchor for duplicate clocks: the next positive interval measures
    // all motion since it. Never invent a polling interval or divide by zero.
    if (duration <= 0) return this.factor;
    this.lastMotion = { x, y, time };
    if (duration > MOUSE_PROFILE.pauseMs) this.factor = MOUSE_PROFILE.startFactor;
    else {
      const target = velocityFactor(Math.hypot(x - previous.x, y - previous.y) * 1000 / duration);
      this.factor += (target - this.factor) * -Math.expm1(-duration / MOUSE_PROFILE.tauMs);
    }
    return this.factor;
  }

  update(sample, pressureSample) { return this.input(sample, pressureSample); }

  // Exactly one call per accepted point, including a duplicated legacy tap end.
  // The point parameter makes acceptance explicit; it is deliberately untouched.
  accept(point, factor = this.factor) {
    if (this.sealed) throw new Error("Cannot append factors to a sealed ink session");
    const value = Number.isFinite(factor) ? clamp(factor, this.source === "pressure" ? PRESSURE_NODES[0][1] : MOUSE_PROFILE.minFactor, 1) : this.factor;
    this.factors.push(value);
    return value;
  }

  snapshot() {
    return { version: INK_DYNAMICS_VERSION, profile: INK_DYNAMICS_PROFILE, source: this.source, factors: this.factors.slice() };
  }

  seal() { this.sealed = true; return this.snapshot(); }
}

module.exports = { INK_DYNAMICS_VERSION, INK_DYNAMICS_PROFILE, PRESSURE_NODES, PRESSURE_SLOPES,
  MOUSE_PROFILE, pressureFactor, velocityFactor, terminalSample, InkDynamicsSession };
