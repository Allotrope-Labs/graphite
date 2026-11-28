const { SmoothValue } = require("../smooth-value");

const VELOCITY_WINDOW_MS = 80, VELOCITY_WEIGHT_MS = 24, DECAY_MS = 140, REMAINDER_PX = .01;

// Reading scroll stays local to the nested DOM scrollers. Fractional requests
// survive rounded scroll getters, but only movement blocked by a real boundary
// passes to the next ancestor. Nothing is ever handed to the canvas camera.
class ReadingScroll {
  constructor(renderer) {
    this.renderer = renderer; this.win = renderer.win; this.frame = null; this.motion = null; this.positions = new WeakMap();
  }
  canAnimate() {
    const view = this.renderer.view;
    return !(view.motionQuery ||= this.win.matchMedia?.("(prefers-reduced-motion: reduce)"))?.matches;
  }
  active(session) {
    const { renderer } = this, { view } = renderer;
    return !renderer.closed && renderer.reading === session && !renderer.doc.hidden &&
      (!view.app?.workspace || view.app.workspace.activeLeaf === view.leaf) && this.canAnimate();
  }
  stop({ reset = false } = {}) {
    if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
    this.frame = null; this.motion = null;
    if (reset) this.positions = new WeakMap();
  }
  position(target, axis, delta) {
    const key = axis === "x" ? "scrollLeft" : "scrollTop", size = axis === "x" ? "scrollWidth" : "scrollHeight",
      client = axis === "x" ? "clientWidth" : "clientHeight", actual = target[key] || 0;
    const stored = this.positions.get(target) || {}, previous = stored[axis];
    const start = previous?.actual === actual ? previous.value : actual;
    const max = Number.isFinite(target[size]) ? Math.max(0, target[size] - target[client]) : Infinity;
    const value = Math.max(0, Math.min(max, start + delta));
    target[key] = value;
    stored[axis] = { value, actual: target[key] || 0 }; this.positions.set(target, stored);
    return value - start;
  }
  scroll(targets, dx, dy) {
    const requested = { x: dx, y: dy }, item = this.renderer.readingItem(targets[0]);
    for (const target of targets) {
      if (!item?.content.contains(target)) continue;
      const style = target === item.content ? null : this.win.getComputedStyle(target);
      if (!style || /auto|scroll/.test(style.overflowX)) dx -= this.position(target, "x", dx);
      if (!style || /auto|scroll/.test(style.overflowY)) dy -= this.position(target, "y", dy);
    }
    return { x: requested.x - dx, y: requested.y - dy };
  }
  wheel(targets, x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || (!x && !y)) return;
    if (this.renderer.view.smoothScroll === false || !this.canAnimate()) { this.stop(); this.scroll(targets, x, y); return; }
    const now = this.win.performance.now();
    let motion = this.motion;
    if (motion?.kind !== "wheel" || motion.targets.length !== targets.length || motion.targets.some((target, i) => target !== targets[i])) {
      this.stop();
      motion = this.motion = { kind: "wheel", session: this.renderer.reading, targets,
        x: new SmoothValue(0, now), y: new SmoothValue(0, now), appliedX: 0, appliedY: 0 };
    }
    motion.x.retarget(motion.x.target + x, now); motion.y.retarget(motion.y.target + y, now);
    if (this.frame !== null) return;
    const step = timestamp => {
      this.frame = null;
      if (this.motion !== motion || !this.active(motion.session) || this.renderer.view.smoothScroll === false) { this.stop(); return; }
      const time = Number.isFinite(timestamp) ? timestamp : this.win.performance.now(), nextX = motion.x.sample(time), nextY = motion.y.sample(time);
      const dx = nextX.value - motion.appliedX, dy = nextY.value - motion.appliedY, moved = this.scroll(motion.targets, dx, dy);
      motion.appliedX = nextX.value; motion.appliedY = nextY.value;
      // A blocked axis loses its backlog immediately, so reversing a wheel at
      // the edge responds on the next frame instead of paying back hidden travel.
      if (Math.abs(moved.x - dx) > .01) { motion.x = new SmoothValue(0, time); motion.appliedX = 0; nextX.done = true; }
      if (Math.abs(moved.y - dy) > .01) { motion.y = new SmoothValue(0, time); motion.appliedY = 0; nextY.done = true; }
      if (nextX.done && nextY.done) this.stop(); else this.frame = this.win.requestAnimationFrame(step);
    };
    this.frame = this.win.requestAnimationFrame(step);
  }
  sample(press, x, y, time = this.win.performance.now()) {
    press.samples.push({ x, y, time });
    while (press.samples.length > 2 && press.samples[1].time < time - VELOCITY_WINDOW_MS) press.samples.shift();
  }
  coast(press) {
    this.stop();
    const now = this.win.performance.now(), samples = press.samples;
    if (!this.canAnimate() || samples.length < 2 || now - samples.at(-1).time >= VELOCITY_WINDOW_MS) return;
    const recent = samples.concat({ ...samples.at(-1), time: now });
    let vx = 0, vy = 0, weights = 0;
    for (let i = 1; i < recent.length; i++) {
      const before = recent[i - 1], after = recent[i], duration = after.time - before.time;
      if (duration <= 0 || after.time <= now - VELOCITY_WINDOW_MS) continue;
      const start = Math.max(before.time, now - VELOCITY_WINDOW_MS);
      const weight = Math.exp((after.time - now) / VELOCITY_WEIGHT_MS) - Math.exp((start - now) / VELOCITY_WEIGHT_MS);
      vx += (after.x - before.x) / duration * weight; vy += (after.y - before.y) / duration * weight; weights += weight;
    }
    if (!weights) return;
    const scale = this.renderer.view.zoom * this.renderer.items.get(press.embedId)?.textBox.scale;
    if (!(scale > 0)) return;
    vx /= -weights * scale; vy /= -weights * scale;
    const speed = Math.hypot(vx, vy);
    if (speed * scale * DECAY_MS < REMAINDER_PX) return;
    if (speed * scale > 4) { vx *= 4 / (speed * scale); vy *= 4 / (speed * scale); }
    const motion = this.motion = { kind: "coast", session: this.renderer.reading, targets: press.scrollTargets };
    let appliedX = 0, appliedY = 0;
    const step = timestamp => {
      this.frame = null;
      if (this.motion !== motion || !this.active(motion.session)) { this.stop(); return; }
      const elapsed = Math.max(0, (Number.isFinite(timestamp) ? timestamp : this.win.performance.now()) - now), decay = Math.exp(-elapsed / DECAY_MS);
      const distance = DECAY_MS * (1 - decay), x = vx * distance, y = vy * distance;
      const dx = vx ? x - appliedX : 0, dy = vy ? y - appliedY : 0, moved = this.scroll(motion.targets, dx, dy);
      appliedX = x; appliedY = y;
      if (Math.abs(moved.x - dx) > .01) vx = 0;
      if (Math.abs(moved.y - dy) > .01) vy = 0;
      if (Math.hypot(vx, vy) * scale * DECAY_MS * decay > REMAINDER_PX) this.frame = this.win.requestAnimationFrame(step);
      else this.stop();
    };
    this.frame = this.win.requestAnimationFrame(step);
  }
}
module.exports = { ReadingScroll };
