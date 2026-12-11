const { MENU_POPOUT_MOTION, MENU_POPOUT_EXIT_MOTION } = require("./menu-motion");

// Match MENU_POPOUT_MOTION's easing without consulting computed styles. The
// interrupted layer state comes from the animation clock, not a style flush.
function animationProgress(animation, elapsed, motion) {
  const progress = animation?.effect?.getComputedTiming?.().progress;
  if (typeof progress === "number") return progress;
  const fraction = Math.max(0, Math.min(1, (animation?.currentTime ?? elapsed) / motion.duration));
  const [x1, y1, x2, y2] = motion === MENU_POPOUT_MOTION ? [.18, .72, .22, 1] : [.4, 0, .6, 1];
  let lo = 0, hi = 1, t = fraction;
  for (let i = 0; i < 14; i++) {
    t = (lo + hi) / 2;
    const x = 3 * x1 * (1 - t) * (1 - t) * t + 3 * x2 * (1 - t) * t * t + t * t * t;
    if (x < fraction) lo = t; else hi = t;
  }
  return fraction === 0 || fraction === 1 ? fraction : 3 * y1 * (1 - t) * (1 - t) * t + 3 * y2 * (1 - t) * t * t + t * t * t;
}
const OPEN = Object.freeze({ x: 0, y: 0, scale: 1, opacity: 1, chromeX: 1, chromeY: 1, chromeOpacity: 1, contentX: 0, contentY: 0, contentOpacity: 1 });
const transform = (x, y) => `translate3d(${x}px, ${y}px, 0)`;

// Persistent surfaces: the chrome unfolds on its own compositor layer, while
// text/SVG/canvas content keeps its real size. No animated clip or DOM snapshot.
class PenMenuMotion {
  constructor(view, element) {
    this.view = view; this.element = element; this.doc = element.ownerDocument; this.win = this.doc.defaultView;
    this.preference = view.motionQuery; this.animations = []; this.phase = "hidden";
    const content = this.content = this.doc.createElement("div"); content.className = "graphite-pen-menu-content";
    for (const child of [...element.children]) content.appendChild(child);
    const chrome = this.chrome = this.doc.createElement("div"); chrome.className = "graphite-pen-menu-chrome";
    chrome.setAttribute("aria-hidden", "true"); element.append(chrome, content); element.classList.add("graphite-pen-menu-motion");
    this.onMotion = () => { if (this.preference.matches) { if (this.phase === "exit") this.complete?.(); else this.finish(); } };
    this.preference?.addEventListener?.("change", this.onMotion);
  }
  stop() {
    this.element.classList.remove("is-animating");
    this.win.clearTimeout(this.timer); this.timer = null;
    this.complete = null;
    for (const animation of this.animations) { animation.onfinish = animation.oncancel = null; animation.cancel(); }
    this.animations = [];
  }
  run(effects, motion, done) {
    this.element.classList.add("is-animating");
    this.startedAt = this.win.performance.now(); this.motion = motion;
    this.complete = done;
    this.animations = effects.map(({ element, keyframes }) => element.animate(keyframes, motion));
    const last = this.animations.at(-1); last.onfinish = done;
    const settle = () => {
      if (this.doc.visibilityState === "hidden" || !last.playState || last.playState === "finished") done();
      else this.timer = this.win.setTimeout(settle, Math.max(16, motion.duration - (last.currentTime || 0)));
    };
    this.timer = this.win.setTimeout(settle, motion.duration);
  }
  open({ rect, origin, direction, distance = 32, baseTransform = "none" } = {}) {
    const previous = this.phase === "exit" || this.phase === "enter" ? this.sample() : null;
    this.stop(); this.phase = "enter"; this.element.hidden = false;
    this.baseTransform = baseTransform;
    for (const layer of [this.chrome, this.content]) { layer.style.transform = ""; layer.style.opacity = ""; }
    if (!this.element.animate || this.preference?.matches) { this.finish(); return; }
    rect ||= this.element.getBoundingClientRect();
    const cx = (rect.left + rect.right) / 2, cy = (rect.top + rect.bottom) / 2;
    const dx = (origin?.x ?? cx) - cx, dy = (origin?.y ?? cy) - cy;
    let x = direction?.x ?? -dx, y = direction?.y ?? -dy;
    if (x * dx > 0) x = -x; if (y * dy > 0) y = -y;
    const length = Math.hypot(x, y), px = length ? -x * distance / length : 0, py = length ? -y * distance / length : 0;
    const start = this.start = previous || { ...OPEN, x: Number(px.toFixed(3)), y: Number(py.toFixed(3)), chromeX: .3, chromeY: .12,
      chromeOpacity: 0, contentX: px / 5, contentY: py / 5, contentOpacity: 0 };
    this.end = OPEN;
    const fraction = (value, min, max) => max > min ? Math.max(0, Math.min(1, (value - min) / (max - min))) * 100 : 50;
    const growth = `${fraction(origin?.x ?? cx, rect.left, rect.right)}% ${fraction(origin?.y ?? cy, rect.top, rect.bottom)}%`;
    this.chrome.style.transformOrigin = growth;
    this.run([
      { element: this.element, keyframes: [
        { opacity: start.opacity, transform: this.rootTransform(start.scale), translate: `${start.x}px ${start.y}px` },
        { opacity: 1, transform: baseTransform, translate: "0 0" }
      ] },
      { element: this.chrome, keyframes: [{ opacity: start.chromeOpacity, transform: `scale(${start.chromeX}, ${start.chromeY})` }, { opacity: 1, transform: "scale(1, 1)" }] },
      { element: this.content, keyframes: [{ opacity: start.contentOpacity, transform: transform(start.contentX, start.contentY) }, { opacity: 1, transform: "translate3d(0, 0, 0)" }] }
    ], MENU_POPOUT_MOTION, () => this.finish());
  }
  rootTransform(scale) { return `${this.baseTransform && this.baseTransform !== "none" ? `${this.baseTransform} ` : ""}scale(${scale})`; }
  sample() {
    if (!this.animations.length) return { ...OPEN };
    const progress = animationProgress(this.animations[0], this.win.performance.now() - this.startedAt, this.motion), state = {};
    for (const key of Object.keys(OPEN)) state[key] = this.start[key] + (this.end[key] - this.start[key]) * progress;
    return state;
  }
  finish() {
    this.stop();
    for (const layer of [this.chrome, this.content]) { layer.style.transform = ""; layer.style.opacity = ""; }
    if (this.phase !== "hidden") this.phase = "open";
  }
  close(done = () => {}) {
    if (this.phase === "hidden") { done(); return; }
    // Sample our own timeline only. Even an interrupted entrance never walks
    // controls, measures layout, or asks Chromium to flush computed styles.
    const state = this.sample(), translate = `${state.x}px ${state.y}px`;
    this.stop(); this.element.inert = true; this.element.setAttribute("aria-hidden", "true"); this.phase = "exit";
    const finish = () => { this.hide(); done(); };
    if (!this.element.animate || this.preference?.matches) { finish(); return; }
    this.element.style.transformOrigin = "50% 50%";
    this.chrome.style.transform = `scale(${state.chromeX}, ${state.chromeY})`; this.chrome.style.opacity = String(state.chromeOpacity);
    this.content.style.transform = transform(state.contentX, state.contentY); this.content.style.opacity = String(state.contentOpacity);
    this.start = state; this.end = { ...state, opacity: 0, scale: state.scale * .9 };
    this.run([{ element: this.element, keyframes: [
      { opacity: state.opacity, transform: this.rootTransform(state.scale), translate },
      { opacity: 0, transform: this.rootTransform(state.scale * .9), translate }
    ] }], MENU_POPOUT_EXIT_MOTION, finish);
  }
  hide() {
    this.stop(); this.phase = "hidden"; this.element.hidden = true;
    for (const layer of [this.chrome, this.content]) { layer.style.transform = ""; layer.style.opacity = ""; }
  }
  destroy() { this.hide(); this.preference?.removeEventListener?.("change", this.onMotion); }
}

module.exports = { PenMenuMotion };
