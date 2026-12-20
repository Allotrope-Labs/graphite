const { tr } = require("../engine/i18n");
const { SmoothValue } = require("./smooth-value");
const EXPANSION_PX = 52;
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

class SliderControl {
  constructor(view, session, options) {
    this.view = view; this.session = session; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.options = options; this.min = Number.isFinite(options.min) ? options.min : 0;
    this.steps = (options.max - this.min) / options.step;
    this.frame = null; this.expansionFrame = null; this.labelFrame = null; this.expansion = 0; this.defaultLabelExtra = 0;
    this.pointer = null; this.keyboard = false; this.destroyed = false;
    const el = this.element = this.doc.createElement("div"); el.className = "graphite-width-control";
    el.setAttribute("data-graphite-ui", "true");
    const header = this.header = this.doc.createElement("div"); header.className = "graphite-width-header";
    const label = this.doc.createElement("span"); label.textContent = options.label;
    this.readout = this.doc.createElement("span"); this.readout.className = "graphite-width-value"; header.append(label, this.readout);
    this.slider = this.doc.createElement("div"); this.slider.className = "graphite-width-slider"; this.slider.tabIndex = 0;
    for (const [key, value] of Object.entries({ role: "slider", "aria-label": options.label, "aria-valuemin": String(this.min), "aria-valuemax": String(options.max), "aria-orientation": "horizontal" })) this.slider.setAttribute(key, value);
    this.rail = this.doc.createElement("div"); this.rail.className = "graphite-width-rail";
    this.fill = this.doc.createElement("div"); this.fill.className = "graphite-width-fill"; this.rail.appendChild(this.fill);
    const ticks = options.ticks || Array.from({ length: Math.floor(this.steps) + 1 }, (_, i) => ({ value: this.valueAt(i), major: i % (options.majorEvery || 5) === 0 }));
    const marked = new Set();
    for (const item of ticks) {
      const value = typeof item === "number" ? item : item.value;
      if (!Number.isFinite(value) || value < this.min || value > options.max || marked.has(value)) continue;
      marked.add(value);
      const tick = this.doc.createElement("span"); tick.className = `graphite-width-tick${typeof item === "number" || item.major ? " is-major" : ""}`;
      tick.style.left = `${(value - this.min) / (options.max - this.min) * 100}%`; tick.setAttribute("aria-hidden", "true"); this.rail.appendChild(tick);
    }
    if (Number.isFinite(options.defaultValue) && options.defaultValue >= this.min && options.defaultValue <= options.max) {
      const tick = this.defaultTick = this.doc.createElement("span"); tick.className = "graphite-width-tick is-default";
      tick.style.left = `${(options.defaultValue - this.min) / (options.max - this.min) * 100}%`;
      tick.setAttribute("aria-hidden", "true"); this.rail.appendChild(tick);
    }
    this.thumb = this.doc.createElement("div"); this.thumb.className = "graphite-width-thumb"; this.thumb.setAttribute("aria-hidden", "true");
    const svg = this.doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [name, value] of Object.entries({ viewBox: "0 0 20 20", width: "20", height: "20", "shape-rendering": "geometricPrecision" })) svg.setAttribute(name, value);
    for (const [d, width, opacity = "1"] of options.icon || []) {
      const path = this.doc.createElementNS("http://www.w3.org/2000/svg", "path");
      for (const [name, value] of Object.entries({ d, fill: "none", stroke: "currentColor", "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round", opacity })) path.setAttribute(name, value);
      svg.appendChild(path);
    }
    this.thumb.appendChild(svg);
    this.thumbPosition = this.doc.createElement("div"); this.thumbPosition.className = "graphite-width-thumb-position";
    this.thumbPosition.appendChild(this.thumb); this.rail.appendChild(this.thumbPosition); this.slider.appendChild(this.rail);
    const ends = this.ends = this.doc.createElement("div"); ends.className = "graphite-width-ends"; ends.setAttribute("aria-hidden", "true");
    for (const value of [options.format(this.min), options.format(options.max)]) { const span = this.doc.createElement("span"); span.textContent = value; ends.appendChild(span); }
    if (this.defaultTick) {
      const label = this.defaultLabel = this.doc.createElement("span"); label.className = "graphite-width-default-label";
      label.textContent = options.defaultLabel || tr("{0} · по умолчанию", "{0} · Default", options.format(options.defaultValue));
      label.style.left = `${(options.defaultValue - this.min) / (options.max - this.min) * 100}%`; ends.appendChild(label);
    }
    el.append(header, this.slider, ends);
    this.onBlur = () => {
      if (this.suspended) return;
      this.slider.classList.remove("is-pointer-input");
      if (options.cancelOnBlur) this.cancel(); else if (this.keyboard) this.finish("blur");
    };
    this.slider.addEventListener("blur", this.onBlur);
    if (options.cacheRail) {
      this.invalidateRail = () => { if (this.pointer) this.pointer.rect = null; };
    }
    this.motionChange = () => { if (view.motionQuery?.matches) { this.position(this.index, true); this.setExpanded(this.expanded, true); } };
    view.motionQuery?.addEventListener?.("change", this.motionChange);
    this.refresh(); this.setExpanded(false, true);
    if (this.defaultLabel && this.win.ResizeObserver) {
      this.labelObserver = new this.win.ResizeObserver(() => {
        this.invalidateRail?.();
        if (this.labelFrame !== null || this.suspended || this.destroyed) return;
        this.labelFrame = this.win.requestAnimationFrame(() => {
          this.labelFrame = null;
          if (!this.destroyed && this.layoutDefaultLabel(true)) this.options.onLayout?.();
        });
      });
      this.labelObserver.observe(this.element);
      if (options.cacheRail) this.labelObserver.observe(this.rail);
    }
  }
  now() { return this.win.performance.now(); }
  clamp(value) { return Math.max(0, Math.min(this.steps, value)); }
  valueAt(index) { return Number((this.min + this.clamp(index) * this.options.step).toFixed(10)); }
  get extraHeight() { return this.expansion * EXPANSION_PX; }
  get expansionHeight() { return EXPANSION_PX; }
  refresh() {
    if(this.options.getDefault)this.setDefault(this.options.getDefault());
    const state = this.session.state(); this.mixed = state.mixed; this.index = this.clamp((state[this.options.valueKey || "value"] - this.min) / this.options.step);
    this.slider.setAttribute("aria-disabled", String(!state.count));
    this.describe(); this.position(this.index, true);
    this.layoutDefaultLabel();
  }
  setDefault(value) {
    if(!Number.isFinite(value)||value<this.min||value>this.options.max)return;
    if(this.options.defaultValue===value&&this.defaultLabel&&this.defaultTick)return;
    this.options.defaultValue=value;
    const left=`${(value-this.min)/(this.options.max-this.min)*100}%`;
    if(!this.defaultTick){this.defaultTick=this.doc.createElement("span");this.defaultTick.className="graphite-width-tick is-default";this.defaultTick.setAttribute("aria-hidden","true");this.rail.appendChild(this.defaultTick);}
    if(!this.defaultLabel){this.defaultLabel=this.doc.createElement("span");this.defaultLabel.className="graphite-width-default-label";this.ends.appendChild(this.defaultLabel);}
    this.defaultTick.style.left=this.defaultLabel.style.left=left;
    this.defaultLabel.textContent=tr("{0} · по умолчанию", "{0} · Default", this.options.format(value));
  }
  layoutDefaultLabel(force = false) {
    if (!this.defaultLabel || !this.element.isConnected || this.element.hidden) return false;
    const key = `${this.element.style.width}:${this.defaultLabel.textContent}`;
    if (!force && this.defaultLabelLayout === key) return false;
    const ends = this.ends.getBoundingClientRect(), rail = this.rail.getBoundingClientRect();
    if (!(ends.width > 0 && rail.width > 0)) return false;
    this.defaultLabelLayout = key;
    const label = this.defaultLabel, {width,height} = label.getBoundingClientRect();
    const first = this.ends.children[0].getBoundingClientRect(), last = this.ends.children[1].getBoundingClientRect();
    const fraction = (this.options.defaultValue - this.min) / (this.options.max - this.min);
    const ideal = rail.left - ends.left + fraction * rail.width - width / 2;
    const stacked = ideal < first.right - ends.left + 6 || ideal + width > last.left - ends.left - 6;
    this.element.classList.toggle("has-default-label-row", stacked);
    label.style.left = `${Math.max(0, Math.min(ends.width - width, ideal))}px`;
    const offset = stacked ? Math.max(16, first.height + 4, last.height + 4) : 0;
    label.style.top = `${offset}px`;
    const extra = stacked ? offset + Math.max(0, height - 12) : 0;
    if (extra === this.defaultLabelExtra) return false;
    this.defaultLabelExtra = extra;
    this.element.style.setProperty("--graphite-width-default-extra", `${extra}px`);
    return true;
  }
  describe() {
    const value = this.valueAt(this.index);
    this.readout.textContent = this.mixed ? tr("Разные", "Mixed") : this.options.format(value);
    this.element.classList.toggle("is-mixed", this.mixed);
    this.slider.setAttribute("aria-valuenow", String(value));
    this.slider.setAttribute("aria-valuetext", this.options.describe(value, this.mixed));
  }
  setExpanded(expanded, immediate = false) {
    expanded = Boolean(expanded);
    if (this.expanded === expanded && !immediate) return;
    this.expanded = expanded; this.element.classList.toggle("is-adjusting", expanded);
    this.header.setAttribute("aria-hidden", String(!expanded && !this.options.alwaysExpanded));
    const now = this.now(), target = expanded || this.options.alwaysExpanded ? 1 : 0;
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
    if (this.options.onExpansion) { this.options.onExpansion(this); return; }
    const contextual = this.element.closest?.(".graphite-context-menu")?.graphiteMenu;
    if (contextual) contextual.updateControlExpansion(this);
    else this.element.parentNode?.style.setProperty("--graphite-width-menu-offset", `${-extra / 2}px`);
  }
  paint(value) {
    // A zero-width anchor positions the SVG without a full-width translated box
    // extending the menu's scrollable area beyond the end of the rail.
    this.thumbPosition.style.left = `${this.clamp(value) / this.steps * 100}%`;
    this.fill.style.transform = `scaleX(${this.clamp(value) / this.steps})`;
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
    index = this.clamp(Math.round(index));
    if (!this.mixed && index === this.index) return;
    this.index = index; this.mixed = false; this.describe(); this.position(index); this.session.update(this.valueAt(index));
  }
  coordinate(event, initial = false) {
    const rect = this.pointer?.rect || this.rail.getBoundingClientRect(), width = rect.width || rect.right - rect.left;
    if (!(width > 0)) return;
    if (this.pointer && this.options.cacheRail) this.pointer.rect = rect;
    const value = this.clamp(this.pointer?.onThumb ? this.pointer.startIndex + (event.clientX - this.pointer.startX) / width * this.steps : (event.clientX - rect.left) / width * this.steps);
    const next = Math.round(value), hysteresis = Math.min(.12, 2 / width * this.steps);
    if (initial || Math.abs(value - this.index) >= .5 + hysteresis) this.choose(next);
  }
  consume(event) { event.preventDefault(); event.stopPropagation?.(); }
  watchRail(active) {
    if (!this.invalidateRail || !!this.watchingRail === active) return;
    this.watchingRail = active;
    const method = active ? 'addEventListener' : 'removeEventListener';
    this.win[method]?.('resize', this.invalidateRail);
    this.doc[method]?.('scroll', this.invalidateRail, true);
  }
  handlePointer(event) {
    if (this.pointer) {
      this.consume(event);
      if (event.pointerId !== this.pointer.id) return true;
      if (event.type === "pointermove" || event.type === "pointerrawupdate") this.coordinate(event);
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        if (event.type === "pointerup") this.coordinate(event);
        const pointer = this.pointer; this.pointer = null; this.watchRail(false);
        if (event.type === "pointerup") this.finish("pointer"); else this.cancel();
        if (pointer.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id);
      }
      return true;
    }
    if (event.type !== "pointerdown" || !this.element.contains(event.target)) return false;
    this.consume(event);
    if (event.button !== 0 || event.isPrimary === false || !this.session.valid) return true;
    if (!this.slider.contains(event.target)) return true;
    if (this.keyboard) { if (this.options.explicitKeyboardCommit) this.keyboard = false; else this.finish("pointer-start"); }
    this.slider.classList.add("is-pointer-input");
    this.slider.focus?.({ preventScroll: true });
    const onThumb = this.thumb.contains(event.target);
    this.pointer = { id: event.pointerId, onThumb, startX: event.clientX, startIndex: this.index, capture: this.slider };
    this.watchRail(true);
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
    if (event.code === "Enter") { this.consume(event); this.finish("enter"); return true; }
    if (event.code === "Tab") { if (this.keyboard) this.finish("tab"); return false; }
    if (!ADJUST_KEYS.has(event.code)) return false;
    this.consume(event); this.keyboard = true; this.setExpanded(true);
    const forward = ["ArrowRight", "ArrowUp"].includes(event.code);
    this.choose(event.code === "Home" ? 0 : event.code === "End" ? this.steps : forward ? Math.floor(this.index) + 1 : Math.ceil(this.index) - 1); return true;
  }
  keyUp(event) {
    if (!this.keyboard || !ADJUST_KEYS.has(event.code)) return false;
    this.consume(event); if (!this.options.explicitKeyboardCommit) this.finish("keyboard"); return true;
  }
  finish(reason) {
    this.keyboard = false;
    if (this.session.preview !== null) this.session.commit(this.valueAt(this.index));
    this.refreshAfterEdit(); this.setExpanded(false); this.options.onFinish?.(reason);
  }
  refreshAfterEdit() { const state = this.session.state(); this.index = this.clamp((state[this.options.valueKey || "value"] - this.min) / this.options.step); this.mixed = state.mixed; this.describe(); this.position(this.index); }
  cancel() {
    this.watchRail(false);
    const pointer = this.pointer; this.pointer = null; this.keyboard = false; this.session.cancel(); this.refresh(); this.setExpanded(false);
    if (pointer?.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id);
    this.options.onCancel?.();
  }
  suspend() {
    this.watchRail(false);
    this.suspended = true;
    const pointer = this.pointer; this.pointer = null; this.keyboard = false; this.session.cancel();
    if (pointer?.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id);
    for (const key of ["frame", "expansionFrame", "labelFrame"]) { if (this[key] !== null) this.win.cancelAnimationFrame(this[key]); this[key] = null; }
  }
  resume() { this.suspended = false; this.refresh(); this.setExpanded(true, true); }
  destroy() {
    if (this.destroyed) return; this.cancel(); this.destroyed = true;
    this.labelObserver?.disconnect();
    if (this.labelFrame !== null) this.win.cancelAnimationFrame(this.labelFrame); this.labelFrame = null;
    if (this.frame !== null) this.win.cancelAnimationFrame(this.frame); this.frame = null;
    if (this.expansionFrame !== null) this.win.cancelAnimationFrame(this.expansionFrame); this.expansionFrame = null;
    this.paintExpansion(0);
    this.slider.removeEventListener("blur", this.onBlur);
    this.view.motionQuery?.removeEventListener?.("change", this.motionChange); this.element.remove();
  }
}

module.exports = { SliderControl };
