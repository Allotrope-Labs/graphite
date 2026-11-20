// Analytic critically damped motion: ease in from rest, then ease out without
// overshoot. Retargeting preserves velocity instead of restarting each notch.
class SmoothValue {
  constructor(value, now, { decayMs = 55, precision = 0.01 } = {}) {
    this.value = this.target = value;
    this.velocity = 0;
    this.startedAt = now;
    this.decayMs = decayMs;
    this.precision = precision;
  }

  sample(now) {
    const elapsed = Math.max(0, now - this.startedAt), rate = 1 / this.decayMs;
    const offset = this.value - this.target, coefficient = this.velocity + offset * rate;
    const decay = Math.exp(-elapsed * rate);
    const remainder = (offset + coefficient * elapsed) * decay;
    const velocity = (this.velocity - coefficient * elapsed * rate) * decay;
    const done = Math.abs(remainder) < this.precision && Math.abs(velocity) * this.decayMs < this.precision;
    return { value: done ? this.target : this.target + remainder, velocity: done ? 0 : velocity, done };
  }

  retarget(target, now) {
    const current = this.sample(now);
    this.value = current.value;
    this.velocity = current.velocity;
    this.target = target;
    this.startedAt = now;
  }
}

module.exports = { SmoothValue };
