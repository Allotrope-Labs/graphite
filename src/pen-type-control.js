const { tr } = require("../engine/i18n");
const { normalizePenSettings } = require("./pen-settings");
const { prepareStrokePath } = require("./ink-outline");
const { pressureFactor } = require("./ink-dynamics");
const { colorCSS } = require("../engine/color-values");
const { PenMenuMotion } = require("./pen-menu-motion");

const SVG_NS = "http://www.w3.org/2000/svg";
const PEN_TYPE_CONTROL_HEIGHT = 98;
const PEN_TYPES = Object.freeze([
  Object.freeze({ id: "standard", get label() { return tr("Стандартное", "Standard"); } }),
  Object.freeze({ id: "handwriting", get label() { return tr("Рукописное", "Handwriting"); } })
]);
// The 65% fixture phase shapes the wave, not smoothing or pressure. Both choices
// receive the exact same centerline and scenario; only their actual renderer differs.
const PEN_PREVIEW_POINTS = Object.freeze(Array.from({ length: 65 }, (_, index) => {
  const u = index / 64;
  return Object.freeze({ x: 5 + u * 154, y: 16 + Math.sin((u * 2.1 + .65) * Math.PI * 2) * 9,
    pressure: .5 + .5 * Math.sin(u * Math.PI * 2 - Math.PI / 2), t: index * 8 });
}));
let nextId = 0;
const previewPaths = new Map();
const PREVIEW_FACTORS = Object.freeze(PEN_PREVIEW_POINTS.map(point => pressureFactor(point.pressure)));

function penTypePreviewStroke(penType, settings) {
  const { width, color } = normalizePenSettings(settings);
  return { points: PEN_PREVIEW_POINTS, ink: { version: 1, penType, width, color },
    inkDynamics: { version: 1, profile: "handwriting-v1", source: "pressure", factors: PREVIEW_FACTORS } };
}

class PenTypeControl {
  constructor(view, session, { getSettings = () => ({}), exitOwner, onFinish = () => {}, onCancel = () => {} } = {}) {
    this.view = view; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView; this.session = session;
    this.getSettings = getSettings; this.exitOwner = exitOwner || this; this.onFinish = onFinish; this.onCancel = onCancel;
    this.opened = false; this.pointer = null; this.keyboard = false; this.destroyed = false;
    const root = this.element = this.doc.createElement("div"); root.className = "graphite-pen-type-control";
    root.style.height = `${PEN_TYPE_CONTROL_HEIGHT}px`;
    root.setAttribute("data-graphite-ui", "true");
    const label = this.doc.createElement("span"); label.className = "graphite-pen-type-label"; label.textContent = tr("Вид пера", "Pen type");
    const button = this.button = this.doc.createElement("button"); button.type = "button"; button.className = "graphite-pen-type-button";
    button.setAttribute("aria-haspopup", "listbox"); button.setAttribute("aria-expanded", "false"); button.setAttribute("aria-label", tr("Вид пера", "Pen type"));
    this.readout = this.doc.createElement("span"); this.readout.className = "graphite-pen-type-name";
    const chevron = this.doc.createElementNS(SVG_NS, "svg");
    for (const [name, value] of Object.entries({ class: "graphite-pen-type-chevron", viewBox: "0 0 20 20", width: "18", height: "18", "aria-hidden": "true", focusable: "false" })) chevron.setAttribute(name, value);
    const arrow = this.doc.createElementNS(SVG_NS, "path");
    for (const [name, value] of Object.entries({ d: "M6 8L10 12L14 8", fill: "none", stroke: "currentColor", "stroke-width": "1.5", "stroke-linecap": "round", "stroke-linejoin": "round" })) arrow.setAttribute(name, value);
    chevron.appendChild(arrow);
    this.selectedPreview = this.createPreview(); button.append(this.readout, chevron, this.selectedPreview.svg);
    const list = this.list = this.doc.createElement("div"); list.className = "graphite-pen-type-list"; list.setAttribute("role", "listbox"); list.setAttribute("aria-label", tr("Вид пера", "Pen type")); list.tabIndex = -1; list.hidden = true;
    list.id = `graphite-pen-types-${++nextId}`; button.setAttribute("aria-controls", list.id);
    this.options = PEN_TYPES.map(item => {
      const option = this.doc.createElement("div"); option.className = "graphite-pen-type-option"; option.id = `${list.id}-${item.id}`;
      option.dataset.penType = item.id; option.setAttribute("role", "option"); option.tabIndex = -1;
      const text = this.doc.createElement("span"); text.className = "graphite-pen-type-name"; text.textContent = item.label;
      const check = this.doc.createElement("span"); check.className = "graphite-pen-type-check"; check.textContent = "✓"; check.setAttribute("aria-hidden", "true");
      const preview = this.createPreview(); option.append(text, check, preview.svg); list.appendChild(option);
      return { ...item, element: option, preview };
    });
    root.append(label, button, list);
    // Screen-reader/keyboard synthetic clicks have no pointer contact to own.
    this.onClick = event => {
      event.preventDefault(); event.stopPropagation?.();
      if (!this.interactive || event.detail || event.pointerType || this.win.performance.now() - (this.lastPointerAt ?? -Infinity) < 750) return;
      const option = this.options.find(item => item.element.contains(event.target));
      if (option) this.commit(option.id); else if (button.contains(event.target)) this.toggle();
    };
    root.addEventListener("click", this.onClick);
    this.onBlur = event => { if (this.interactive && !root.contains(event.relatedTarget)) { this.cancel(); } };
    root.addEventListener("focusout", this.onBlur);
    this.interactive = true; this.refresh();
    this.listMotion = new PenMenuMotion(view, list);
  }
  createPreview() {
    const svg = this.doc.createElementNS(SVG_NS, "svg"), path = this.doc.createElementNS(SVG_NS, "path");
    for (const [name, value] of Object.entries({ class: "graphite-pen-type-preview", viewBox: "0 0 164 32", width: "164", height: "32", preserveAspectRatio: "xMidYMid meet", "aria-hidden": "true", focusable: "false" })) svg.setAttribute(name, value);
    for (const [name, value] of Object.entries({ "stroke-linecap": "round", "stroke-linejoin": "round", "fill-rule": "nonzero" })) path.setAttribute(name, value);
    svg.appendChild(path); return { svg, path };
  }
  paintPreview(preview, type) {
    const stroke = penTypePreviewStroke(type, this.getSettings()), key = `${type}:${stroke.ink.width}`;
    const paintKey = `${key}:${JSON.stringify(stroke.ink.color)}`;
    if (preview.paintKey === paintKey) return;
    preview.paintKey = paintKey;
    let rendered = previewPaths.get(key);
    if (!rendered) { rendered = prepareStrokePath(stroke, stroke.ink.width); previewPaths.set(key, rendered); }
    const color = colorCSS(stroke.ink.color) || "currentColor";
    for (const [name, value] of Object.entries({ d: rendered.d, fill: rendered.outline ? color : "none", stroke: rendered.outline ? "none" : color, "stroke-width": stroke.ink.width })) preview.path.setAttribute(name, value);
  }
  refresh() {
    const state = this.session.state(); this.value = state.value === "handwriting" ? "handwriting" : "standard";
    const selected = this.options.find(item => item.id === this.value);
    this.readout.textContent = selected.label; this.paintPreview(this.selectedPreview, this.value);
    this.button.setAttribute("aria-label", tr("Вид пера: {0}", "Pen type: {0}", selected.label));
    this.index = this.opened ? this.index : this.options.indexOf(selected);
    for (const option of this.options) { option.element.setAttribute("aria-selected", String(option.id === this.value)); this.paintPreview(option.preview, option.id); }
    this.describeActive();
  }
  describeActive() {
    this.list.setAttribute("aria-activedescendant", this.options[this.index].element.id);
    for (let i = 0; i < this.options.length; i++) this.options[i].element.classList.toggle("is-focused", this.opened && i === this.index);
  }
  setInteractive(value) { this.interactive = Boolean(value); this.button.tabIndex = value ? 0 : -1; }
  open() {
    if (!this.interactive || this.opened) return;
    this.element.penMenuMotion?.finish();
    this.opened = true; this.index = this.options.findIndex(item => item.id === this.value); this.list.hidden = false; this.list.inert = false; this.list.removeAttribute("aria-hidden");
    this.button.setAttribute("aria-expanded", "true"); this.element.classList.add("is-open"); this.describeActive(); this.list.focus?.({ preventScroll: true });
    const rect = this.button.getBoundingClientRect();
    this.listMotion.open({ origin: { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 },
      direction: { x: 0, y: this.element.classList.contains("is-list-above") ? -1 : 1 }, distance: 20 });
  }
  closeList({ animate = true, focus = true } = {}) {
    if (this.opened) { if (animate) this.listMotion.close(); else this.listMotion.hide(); }
    this.opened = false; this.button.setAttribute("aria-expanded", "false"); this.element.classList.remove("is-open");
    if (focus) this.button.focus?.({ preventScroll: true });
  }
  toggle() { if (this.opened) this.closeList(); else this.open(); }
  consume(event) { event.preventDefault(); event.stopPropagation?.(); }
  handlePointer(event) {
    if (!this.interactive) return false;
    if (this.pointer) {
      this.consume(event); if (event.pointerId !== this.pointer.id) return true;
      const pointer = this.pointer;
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 7) pointer.moved = true;
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        this.pointer = null; if (pointer.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id);
        if (event.type === "pointerup" && !pointer.moved) { this.lastPointerAt = this.win.performance.now(); if (pointer.option) this.commit(pointer.option.id); else this.toggle(); }
        else if (event.type !== "pointerup") this.cancel();
      }
      return true;
    }
    if (event.type !== "pointerdown" || !this.element.contains(event.target)) return false;
    this.consume(event); if (event.button !== 0 || event.isPrimary === false) return true;
    const option = this.opened && this.options.find(item => item.element.contains(event.target));
    if (!option && !this.button.contains(event.target)) return true;
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, option, capture: this.element };
    try { this.element.setPointerCapture(event.pointerId); } catch {}
    return true;
  }
  commit(type) {
    this.session.update(type); this.session.commit(type); this.keyboard = false; this.closeList({ focus: false }); this.onFinish("selection");
  }
  keyDown(event) {
    if (!this.interactive || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.code === "Escape" && this.opened) { this.consume(event); this.closeList(); return true; }
    if (event.code === "Enter") { this.consume(event); if (this.opened) this.commit(this.options[this.index].id); else this.open(); return true; }
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.code)) return false;
    this.consume(event); this.keyboard = true; if (!this.opened) this.open();
    this.index = event.code === "Home" ? 0 : event.code === "End" ? this.options.length - 1 : (this.index + (["ArrowDown", "ArrowRight"].includes(event.code) ? 1 : this.options.length - 1)) % this.options.length;
    this.describeActive(); return true;
  }
  keyUp() { return false; }
  suspend() { this.interactive = false; this.closeList({ focus: false }); const pointer = this.pointer; this.pointer = null; this.keyboard = false; this.session.cancel(); if (pointer?.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id); }
  resume() { this.refresh(); }
  cancel() { const pointer = this.pointer; this.pointer = null; if (pointer?.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id); this.session.cancel(); this.onCancel(); }
  destroy() { if (this.destroyed) return; this.destroyed = true; this.listMotion.destroy(); this.cancel(); this.element.removeEventListener("click", this.onClick); this.element.removeEventListener("focusout", this.onBlur); this.element.remove(); }
}

module.exports = { PenTypeControl, PEN_TYPES, PEN_PREVIEW_POINTS, PEN_TYPE_CONTROL_HEIGHT, penTypePreviewStroke };
