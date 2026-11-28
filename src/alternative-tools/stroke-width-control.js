const { SmoothValue } = require("../smooth-value");
const { STROKE_WIDTH_MAX, STROKE_WIDTH_STEP } = require("../../engine/stroke-width-modifiers");
const EXPANSION_PX = 52;
const clamp = value => Math.max(0, Math.min(10, value));
const ADJUST_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

// CSS `ease`: cubic-bezier(.25, .1, .25, 1). One shared progress drives both
// height and translation, keeping the rail fixed throughout the easing curve.
function ease(progress) {
  if (progress <= 0 || progress >= 1) return progress;
  let low = 0, high = 1, t = progress;
  for (let i = 0; i < 14; i++) {
    t = (low + high) / 2;
    const x = .75 * t * (1 - t) + t * t * t;
    if (x < progress) low = t; else high = t;
  }
  return .3 * t * (1 - t) * (1 - t) + 3 * t * t * (1 - t) + t * t * t;
}

class StrokeWidthControl {
  constructor(view, session) {
    this.view = view; this.session = session; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.frame = null; this.expansionFrame = null; this.expansion = 0;
    this.pointer = null; this.keyboard = false; this.destroyed = false;
    const el = this.element = this.doc.createElement("div"); el.className = "graphite-width-control";
    el.setAttribute("data-graphite-ui", "true");
    const header = this.header = this.doc.createElement("div"); header.className = "graphite-width-header";
    const label = this.doc.createElement("span"); label.textContent = "Толщина штрихов";
    this.readout = this.doc.createElement("span"); this.readout.className = "graphite-width-value"; header.append(label, this.readout);
    this.slider = this.doc.createElement("div"); this.slider.className = "graphite-width-slider"; this.slider.tabIndex = 0;
    for (const [key, value] of Object.entries({ role: "slider", "aria-label": "Толщина штрихов", "aria-valuemin": "0", "aria-valuemax": String(STROKE_WIDTH_MAX), "aria-orientation": "horizontal" })) this.slider.setAttribute(key, value);
    this.rail = this.doc.createElement("div"); this.rail.className = "graphite-width-rail";
    this.fill = this.doc.createElement("div"); this.fill.className = "graphite-width-fill"; this.rail.appendChild(this.fill);
    for (let i = 0; i <= 10; i++) {
      const tick = this.doc.createElement("span"); tick.className = `graphite-width-tick${i % 5 === 0 ? " is-major" : ""}`;
      tick.style.left = `${i * 10}%`; tick.setAttribute("aria-hidden", "true"); this.rail.appendChild(tick);
    }
    this.thumb = this.doc.createElement("div"); this.thumb.className = "graphite-width-thumb"; this.thumb.setAttribute("aria-hidden", "true");
    const svg = this.doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [name, value] of Object.entries({ viewBox: "0 0 20 20", width: "20", height: "20", "shape-rendering": "geometricPrecision" })) svg.setAttribute(name, value);
    // Open up the vertical contour at icon size: the source aspect ratio left
    // only 3px for the entire wave. Keep both stroke caps inside the viewBox.
    for (const [d, width, opacity] of [
      ["M2 12.91Q2.6 9.61 3.7 7.09Q4.67 6.07 6.39 6.01C7.38 6.16 8.8 9.04 10 11.02", "1.5", "1"],
      ["M10 11.02C11.34 13.48 12.57 14.86 13.86 14.68Q14.93 14.68 16.2 12.91Q17.13 9.55 18 5.32", "3", "1"],
      ["M10.5 3.5V16.5", "1", ".5"]
    ]) {
      const path = this.doc.createElementNS("http://www.w3.org/2000/svg", "path");
      for (const [name, value] of Object.entries({ d, fill: "none", stroke: "currentColor", "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round", opacity })) path.setAttribute(name, value);
      svg.appendChild(path);
    }
    this.thumb.appendChild(svg);
    this.thumbPosition = this.doc.createElement("div"); this.thumbPosition.className = "graphite-width-thumb-position";
    this.thumbPosition.appendChild(this.thumb); this.rail.appendChild(this.thumbPosition); this.slider.appendChild(this.rail);
    const ends = this.ends = this.doc.createElement("div"); ends.className = "graphite-width-ends"; ends.setAttribute("aria-hidden", "true");
    for (const value of ["+0%", `+${STROKE_WIDTH_MAX}%`]) { const span = this.doc.createElement("span"); span.textContent = value; ends.appendChild(span); }
    el.append(header, this.slider, ends);
    this.onBlur = () => { this.slider.classList.remove("is-pointer-input"); if (this.keyboard) this.finish(); };
    this.slider.addEventListener("blur", this.onBlur);
    this.motionChange = () => { if (view.motionQuery?.matches) { this.position(this.index, true); this.setExpanded(this.expanded, true); } };
    view.motionQuery?.addEventListener?.("change", this.motionChange);
    this.refresh(); this.setExpanded(false, true);
  }
  now() { return this.win.performance.now(); }
  get extraHeight() { return this.expansion * EXPANSION_PX; }
  get expansionHeight() { return EXPANSION_PX; }
  refresh() {
    const state = this.session.state(); this.mixed = state.mixed; this.index = state.increase / STROKE_WIDTH_STEP;
    this.slider.setAttribute("aria-disabled", String(!state.count));
    this.describe(); this.position(this.index, true);
  }
  describe() {
    const increase = Math.round(this.index * STROKE_WIDTH_STEP);
    this.readout.textContent = this.mixed ? "Разные" : `+${increase}%`;
    this.element.classList.toggle("is-mixed", this.mixed);
    this.slider.setAttribute("aria-valuenow", String(increase));
    this.slider.setAttribute("aria-valuetext", this.mixed ? "Разная толщина. Выберите общую толщину" : this.index ? `На ${increase} процентов толще исходного` : "Исходная толщина");
  }
  setExpanded(expanded, immediate = false) {
    expanded = Boolean(expanded);
    if (this.expanded === expanded && !immediate) return;
    this.expanded = expanded; this.element.classList.toggle("is-adjusting", expanded);
    this.header.setAttribute("aria-hidden", String(!expanded));
    const now = this.now(), target = expanded ? 1 : 0;
    if (this.expansionFrame !== null) this.win.cancelAnimationFrame(this.expansionFrame);
    this.expansionFrame = null;
    if (immediate || this.view.motionQuery?.matches) { this.paintExpansion(target); return; }
    const from = this.expansion;
    const step = () => {
      this.expansionFrame = null; if (this.destroyed) return;
      const p = Math.min(1, (this.now() - now) / 180), eased = ease(p);
      this.paintExpansion(from + (target - from) * eased);
      if (p < 1) this.expansionFrame = this.win.requestAnimationFrame(step);
    };
    this.expansionFrame = this.win.requestAnimationFrame(step);
  }
  paintExpansion(value) {
    // Chromium lays out on 1/64px units. Keep the half-height translation on
    // that same grid so the rail does not drift even by a layout rounding unit.
    const extra = Math.round(value * EXPANSION_PX * 32) / 32;
    this.expansion = extra / EXPANSION_PX;
    this.element.classList.toggle("has-revealed-labels", value > 0);
    this.element.style.setProperty("--graphite-width-extra", `${extra}px`);
    this.element.style.setProperty("--graphite-width-label-opacity", String(value));
    // Layout and menu translation share one frame. The track's screen Y is fixed.
    const contextual = this.element.closest?.(".graphite-context-menu")?.graphiteMenu;
    if (contextual) contextual.updateControlExpansion(this);
    else this.element.parentNode?.style.setProperty("--graphite-width-menu-offset", `${-extra / 2}px`);
  }
  paint(value) {
    // A zero-width anchor positions the SVG without a full-width translated box
    // extending the menu's scrollable area beyond the end of the rail.
    this.thumbPosition.style.left = `${clamp(value) * 10}%`;
    this.fill.style.transform = `scaleX(${clamp(value) / 10})`;
  }
  position(index, immediate = false) {
    const now = this.now();
    if (immediate || this.view.motionQuery?.matches) {
      if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
      this.frame = null; this.motion = new SmoothValue(index, now, { decayMs: 18, precision: .006 }); this.paint(index); return;
    }
    const current = this.motion.sample(now);
    if (current.done && current.value === index) { this.paint(index); return; }
    if ((index - current.value) * current.velocity < 0) this.motion.velocity = 0;
    this.motion.retarget(index, now);
    this.settleAt = now + 140;
    // Keep reversals responsive; the short analytic tail locks into the detent.
    if ((index - current.value) * this.motion.velocity < 0) this.motion.velocity = 0;
    if (this.frame !== null) return;
    const step = () => {
      this.frame = null; if (this.destroyed) return;
      const time = this.now(), sample = this.motion.sample(time), done = sample.done || time >= this.settleAt;
      this.paint(done ? this.motion.target : sample.value);
      if (done) this.motion = new SmoothValue(this.motion.target, time, { decayMs: 18, precision: .006 });
      if (!done) this.frame = this.win.requestAnimationFrame(step);
    };
    this.frame = this.win.requestAnimationFrame(step);
  }
  choose(index) {
    index = clamp(Math.round(index));
    if (!this.mixed && index === this.index) return;
    this.index = index; this.mixed = false; this.describe(); this.position(index); this.session.update(index * STROKE_WIDTH_STEP);
  }
  coordinate(event, initial = false) {
    const rect = this.rail.getBoundingClientRect(), width = rect.width || rect.right - rect.left;
    if (!(width > 0)) return;
    const value = clamp(this.pointer?.onThumb ? this.pointer.startIndex + (event.clientX - this.pointer.startX) / width * 10 : (event.clientX - rect.left) / width * 10);
    const next = Math.round(value), hysteresis = Math.min(.12, 2 / width * 10);
    if (initial || Math.abs(value - this.index) >= .5 + hysteresis) this.choose(next);
  }
  consume(event) { event.preventDefault(); event.stopPropagation?.(); }
  handlePointer(event) {
    if (this.pointer) {
      this.consume(event);
      if (event.pointerId !== this.pointer.id) return true;
      if (event.type === "pointermove" || event.type === "pointerrawupdate") this.coordinate(event);
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        if (event.type === "pointerup") this.coordinate(event);
        const pointer = this.pointer; this.pointer = null;
        if (event.type === "pointerup") this.finish(); else this.cancel();
        if (pointer.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id);
      }
      return true;
    }
    if (event.type !== "pointerdown" || !this.element.contains(event.target)) return false;
    this.consume(event);
    if (event.button !== 0 || event.isPrimary === false || !this.session.valid) return true;
    if (!this.slider.contains(event.target)) return true;
    if (this.keyboard) this.finish();
    this.slider.classList.add("is-pointer-input");
    this.slider.focus?.({ preventScroll: true });
    const onThumb = this.thumb.contains(event.target);
    this.pointer = { id: event.pointerId, onThumb, startX: event.clientX, startIndex: this.index, capture: this.slider };
    this.setExpanded(true);
    try { this.slider.setPointerCapture(event.pointerId); } catch {}
    if (!onThumb) this.coordinate(event, true);
    return true;
  }
  keyDown(event) {
    if (this.doc.activeElement !== this.slider && !this.element.contains(event.target)) return false;
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    this.slider.classList.remove("is-pointer-input");
    if (event.code === "Escape" && (this.keyboard || this.pointer)) { this.consume(event); this.cancel(); return true; }
    if (event.code === "Enter") { this.consume(event); this.finish(); return true; }
    if (event.code === "Tab") { if (this.keyboard) this.finish(); return false; }
    if (!ADJUST_KEYS.has(event.code)) return false;
    this.consume(event); this.keyboard = true; this.setExpanded(true);
    const forward = ["ArrowRight", "ArrowUp"].includes(event.code);
    this.choose(event.code === "Home" ? 0 : event.code === "End" ? 10 : forward ? Math.floor(this.index) + 1 : Math.ceil(this.index) - 1); return true;
  }
  keyUp(event) {
    if (!this.keyboard || !ADJUST_KEYS.has(event.code)) return false;
    this.consume(event); this.finish(); return true;
  }
  finish() { this.keyboard = false; if (this.session.preview !== null) this.session.commit(Math.round(this.index * STROKE_WIDTH_STEP)); this.refreshAfterEdit(); this.setExpanded(false); }
  refreshAfterEdit() { const state = this.session.state(); this.index = state.increase / STROKE_WIDTH_STEP; this.mixed = state.mixed; this.describe(); this.position(this.index); }
  cancel() {
    const pointer = this.pointer; this.pointer = null; this.keyboard = false; this.session.cancel(); this.refresh(); this.setExpanded(false);
    if (pointer?.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id);
  }
  destroy() {
    if (this.destroyed) return; this.cancel(); this.destroyed = true;
    if (this.frame !== null) this.win.cancelAnimationFrame(this.frame); this.frame = null;
    if (this.expansionFrame !== null) this.win.cancelAnimationFrame(this.expansionFrame); this.expansionFrame = null;
    this.paintExpansion(0);
    this.view.motionQuery?.removeEventListener?.("change", this.motionChange); this.element.remove();
  }
}

module.exports = { StrokeWidthControl };
