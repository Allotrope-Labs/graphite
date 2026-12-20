const { tr } = require("../engine/i18n");
const { SliderControl } = require("./slider-control");
const { PenTypeControl, PEN_TYPE_CONTROL_HEIGHT } = require("./pen-type-control");
const { STROKE_WIDTH_ICON } = require("./stroke-width-icon");
const { ColorPicker, createPreferenceColorTarget } = require("./colors/picker");
const { normalizePenSettings, PEN_DEFAULTS, PEN_RESET_FIELDS, SMOOTHING_STEP } = require("./pen-settings");
const { PEN_WIDTH_MIN, PEN_WIDTH_MAX, PEN_WIDTH_STEP } = require("../engine/ink-style");
const { PenMenuMotion } = require("./pen-menu-motion");
const { PIE_RESET_PREVIEW_GAP } = require("./pie-menu");

const SETTING_CONFIG = Object.freeze({
  smoothing: { get label() { return tr("Сглаживание", "Smoothing"); }, min: 0, max: 100, step: SMOOTHING_STEP, majorEvery: 5,
    format: value => `${value}%`, describe: value => tr("Сглаживание {0} процентов", "Smoothing: {0} percent", value),
    icon: [["M2 12L4 6L6 14L8 8", "1.3"], ["M8 8C11 1 12 19 18 6", "1.8"]] },
  width: { get label() { return tr("Ширина", "Width"); }, min: PEN_WIDTH_MIN, max: PEN_WIDTH_MAX, step: PEN_WIDTH_STEP, defaultValue: 2,
    ticks: [.5, 1, 2, 3, 4, 5, 6],
    format: value => `${Number(value.toFixed(2))} px`,
    describe: value => tr("Ширина пера {0} пикселя", "Pen width: {0} {0:pixel|pixels}", Number(value.toFixed(2))),
    icon: STROKE_WIDTH_ICON }
});
const SETTINGS = new Set(["smoothing", "width", "penType", "color"]);
const isTextInput = event => /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "") || event.target?.isContentEditable;

// Pie's contact only previews. Drafts are owned by a fresh contact, and shared
// preferences are the only commit target. This host never edits a drawing.
class PenSettingsPopover {
  constructor(view, { getSettings = () => ({}), getDefaults = () => PEN_DEFAULTS, commit = () => {}, onError = () => {}, colorPicker } = {}) {
    this.view = view; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.getSettings = getSettings; this.getDefaults = getDefaults; this.commit = commit; this.onError = onError; this.colorPicker = colorPicker;
    this.state = "hidden"; this.draft = null; this.blocked = new Map(); this.settingId = null; this.destroyed = false;
    this.controls = new Map();
    this.onWindowBlur = () => this.reset(); this.win.addEventListener?.("blur", this.onWindowBlur);
    // Build the small, bounded control pool off the pointer dispatch path.
    this.warmup = this.win.requestIdleCallback?.(() => {
      this.warmup = null; if (this.destroyed) return;
      for (const id of ["width", "smoothing", "penType"]) this.controlFor(id);
      this.ensureColorPicker().preparePreferenceSurface(normalizePenSettings(this.getSettings()).color);
    }, { timeout: 1000 });
  }
  get pinned() { return this.state === "pinned" || this.state === "adjusting"; }
  save(partial) { try { return Promise.resolve(this.commit(partial)).catch(error => { this.onError(error); throw error; }); } catch (error) { this.onError(error); return Promise.reject(error); } }
  resetSetting(settingId) {
    if (this.destroyed || !PEN_RESET_FIELDS.includes(settingId)) return Promise.resolve(false);
    this.close();
    return this.save({ [settingId]: normalizePenSettings(this.getDefaults())[settingId] });
  }
  preview(sector, center) {
    if (this.destroyed || this.pinned) return;
    const settingId = sector?.settingId;
    if (!center || !SETTINGS.has(settingId)) { this.close(); return; }
    if (this.state === "preview" && this.settingId === settingId) return;
    // Pie keeps one center object per contact. A new contact must refresh the
    // viewport even when it opens at the same coordinates after a pane move.
    if (!this.bounds || this.boundsCenter !== center) { this.bounds = this.viewport(); this.boundsCenter = center; }
    this.close();
    this.settingId = settingId; this.sector = { ...sector }; this.center = Object.freeze({ x: center.x, y: center.y }); this.state = "preview";
    if (settingId === "color") { this.makeColor(); return; }
    const entry = this.controlFor(settingId), control = this.control = entry.control;
    this.entry = entry; this.session = control.session;
    const element = this.element = control.element;
    element.hidden = false; element.inert = true; element.setAttribute("aria-hidden", "true");
    if (control.slider) control.slider.tabIndex = -1; else control.setInteractive(false);
    // A retained control may still own focus. Making it inert can deliver blur
    // synchronously, so keep its old session suspended until it is a preview.
    control.resume();
    this.position(this.center);
    entry.motion.open({ rect: entry.rect, origin: this.center, direction: this.entranceDirection() });
  }
  controlFor(settingId) {
    let entry = this.controls.get(settingId); if (entry) return entry;
    const session = this.makeSession(settingId); entry = {};
    const finished = reason => { if (this.session === session && reason !== "pointer-start") { this.close(); this.view.scrollEl.focus?.({ preventScroll: true }); } };
    const cancelled = () => { if (this.session === session) this.close(); };
    if (settingId === "penType") {
      entry.control = new PenTypeControl(this.view, session, { getSettings: this.getSettings, onFinish: finished, onCancel: cancelled });
    } else {
      const config=SETTING_CONFIG[settingId];
      entry.control = new SliderControl(this.view, session, { ...config, getDefault:()=>normalizePenSettings(this.getDefaults())[settingId], describe:value=>`${config.describe(value)}${value===normalizePenSettings(this.getDefaults())[settingId]?tr(", по умолчанию", ", default"):""}`, explicitKeyboardCommit: true, cancelOnBlur: true, alwaysExpanded: true,
        cacheRail: true, onExpansion: () => {}, onLayout: () => { if (this.entry === entry) this.position(this.center); }, onFinish: finished, onCancel: cancelled });
    }
    const element = entry.control.element;
    element.classList.add("graphite-smoothing-panel", "graphite-pen-settings-popover", `graphite-pen-${settingId === "penType" ? "type" : settingId}-panel`);
    element.inert = true; element.setAttribute("aria-hidden", "true");
    if (entry.control.slider) entry.control.slider.tabIndex = -1; else entry.control.setInteractive(false);
    entry.control.suspend(); entry.motion = new PenMenuMotion(this.view, element); element.penMenuMotion = entry.motion;
    element.hidden = true; (this.view.overlayHost || this.doc.body).appendChild(element); this.controls.set(settingId, entry); return entry;
  }
  entranceDirection() {
    const angle = (this.sector.angle ?? { width: -90, smoothing: -30, color: 30, penType: 90 }[this.settingId]) * Math.PI / 180;
    return { x: Math.round(Math.cos(angle) * 1e6) / 1e6, y: Math.round(Math.sin(angle) * 1e6) / 1e6 };
  }
  makeSession(settingId) {
    const session = { valid: true, preview: null,
      state: () => ({ count: 1, value: session.preview ?? normalizePenSettings(this.getSettings())[settingId] }),
      update: value => { if (this.session === session) { this.draft = session.preview = value; this.state = "adjusting"; } },
      cancel: () => { session.preview = null; if (this.session === session) this.draft = null; },
      commit: value => { if (this.session === session) { this.draft = session.preview = value; void this.save({ [settingId]: value }).catch(() => {}); } }
    };
    return session;
  }
  ensureColorPicker() {
    if (!this.colorPicker && this.view.colorPicker?.doc === this.doc) this.colorPicker = this.view.colorPicker;
    if (!this.colorPicker) {
      // The settings test pad intentionally has no engine or document edits.
      const pickerView = this.view.contentEl ? this.view : Object.assign(Object.create(this.view), { contentEl: this.view.scrollEl });
      this.colorPicker = new ColorPicker(pickerView); this.ownsColorPicker = true;
    }
    return this.colorPicker;
  }
  makeColor() {
    this.ensureColorPicker();
    const target = createPreferenceColorTarget({ getValue: () => normalizePenSettings(this.getSettings()).color,
      commit: value => this.save({ color: value }), isValid: () => !this.destroyed && this.settingId === "color",
      onError: () => {}, preview: value => { this.draft = value === undefined ? null : value; }, cancel: () => { this.draft = null; } });
    this.colorTarget = target;
    const radius = this.previewGap() === PIE_RESET_PREVIEW_GAP ? PIE_RESET_PREVIEW_GAP : 91;
    this.colorPicker.openTarget(target, { anchor: { left: this.center.x - radius, right: this.center.x + radius, top: this.center.y, bottom: this.center.y + 91 }, viewport: this.bounds, entranceOrigin: this.center, entranceDirection: this.entranceDirection(), preview: true, reuse: true,
      onClose: () => { if (this.colorTarget === target) { this.state = "hidden"; this.settingId = null; this.element = null; this.colorTarget = null; this.draft = null; } } });
    this.element = this.colorPicker.element; this.element?.classList.add("graphite-pen-settings-color");
  }
  viewport() {
    const rect = this.view.scrollEl.getBoundingClientRect();
    return { left: Math.max(0, rect.left), top: Math.max(0, rect.top), right: Math.min(rect.right, this.win.innerWidth || rect.right), bottom: Math.min(rect.bottom, this.win.innerHeight || rect.bottom) };
  }
  previewGap() {
    const settings = normalizePenSettings(this.getSettings());
    return PEN_RESET_FIELDS.includes(this.settingId) && settings[this.settingId] !== normalizePenSettings(this.getDefaults())[this.settingId] ? PIE_RESET_PREVIEW_GAP : 99;
  }
  position(center) {
    this.control.invalidateRail?.();
    const rect = this.bounds, inset = 8, width = Math.min(272, Math.max(0, rect.right - rect.left - 2 * inset)), gap = this.previewGap();
    this.element.style.width = `${width}px`;
    this.control.layoutDefaultLabel?.();
    const baseHeight = this.settingId === "penType" ? PEN_TYPE_CONTROL_HEIGHT : 82;
    const height = baseHeight + (this.control.defaultLabelExtra || 0);
    let x, y;
    if (this.settingId === "width") { x = center.x - width / 2; y = center.y - gap - baseHeight; if (y < rect.top + inset) y = center.y + gap; }
    else if (this.settingId === "penType") { x = center.x - width / 2; y = center.y + gap; if (y + height > rect.bottom - inset) y = center.y - gap - height; }
    else { x = center.x + gap; y = center.y - baseHeight; if (x + width > rect.right - inset) x = center.x - gap - width; }
    const scale = this.win.devicePixelRatio || 1, snap = value => Math.round(value * scale) / scale;
    this.top = snap(Math.max(rect.top + inset, Math.min(rect.bottom - height - inset, y)));
    const left = snap(Math.max(rect.left + inset, Math.min(rect.right - width - inset, x)));
    Object.assign(this.element.style, { width: `${width}px`, left: `${left}px`, top: `${this.top}px` });
    this.entry.rect = { left, right: left + width, top: this.top, bottom: this.top + height, width, height };
    if (this.settingId === "penType") {
      const below = rect.bottom - inset - (this.top + height) - 6, above = this.top - rect.top - inset - 6;
      const listAbove = below < 154 && above > below;
      this.element.classList.toggle("is-list-above", listAbove);
      this.control.list.style.maxHeight = `${Math.max(0, listAbove ? above : below)}px`;
    }
    if (this.control.paintExpansion) this.control.paintExpansion(this.control.expansion);
  }
  pin(center, settingId = this.settingId || "smoothing") {
    if (this.destroyed) return;
    if (this.pinned) { if (this.settingId === settingId) return; this.close(); }
    if (this.state !== "preview" || this.settingId !== settingId) this.preview({ settingId }, center);
    if (!this.element) return;
    this.state = "pinned";
    this.view.beginnerHint?.invalidate();
    if (settingId === "color") { this.colorPicker.setInteractive(true); return; }
    // Finish only expansion, not entrance, without replacing or repositioning DOM.
    this.control.setExpanded?.(true, true); this.element.inert = false; this.element.removeAttribute("aria-hidden");
    this.element.setAttribute("role", "dialog"); this.element.setAttribute("aria-label", settingId === "smoothing" ? tr("Сглаживание пера", "Pen smoothing") : settingId === "width" ? tr("Ширина пера", "Pen width") : tr("Вид пера", "Pen type"));
    if (this.control.slider) { this.control.slider.tabIndex = 0; this.control.slider.focus?.({ preventScroll: true }); }
    else { this.control.setInteractive(true); this.control.button.focus?.({ preventScroll: true }); }
  }
  refresh() {
    if (this.settingId === "color") this.colorPicker?.refreshTarget();
    else if (this.control && this.draft === null && !this.control.pointer && !this.control.keyboard) { this.control.refresh(); this.position(this.center); }
  }
  consume(event) { event.preventDefault(); event.stopImmediatePropagation?.(); event.stopPropagation?.(); }
  swallow(event) { const capture = this.view.svg; this.blocked.set(event.pointerId, capture); try { capture?.setPointerCapture?.(event.pointerId); } catch {} }
  handlePointer(event) {
    if (this.blocked.has(event.pointerId)) {
      this.consume(event);
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) { const capture = this.blocked.get(event.pointerId); this.blocked.delete(event.pointerId); if (capture?.hasPointerCapture?.(event.pointerId)) capture.releasePointerCapture(event.pointerId); }
      return true;
    }
    if (this.colorPicker?.blocked?.has(event.pointerId)) return this.colorPicker.pointer(event);
    if (!this.pinned) return false;
    if (this.settingId === "color") return this.colorPicker.pointer(event);
    const pointer = this.control.pointer;
    if (pointer && event.pointerId !== pointer.id) { this.consume(event); if (event.type === "pointerdown") this.swallow(event); return true; }
    if (this.view.isPanPointer?.(event)) { this.close(); this.view.scrollEl.focus?.({ preventScroll: true }); return false; }
    if (pointer) { this.consume(event); return this.control.handlePointer(event); }
    if (event.type !== "pointerdown") return false;
    this.consume(event);
    if (event.button !== 0 || event.isPrimary === false) { this.swallow(event); return true; }
    if (!this.element.contains(event.target)) { this.swallow(event); this.close(); return true; }
    this.entry.motion.finish();
    if (this.control.handlePointer(event) && this.control.pointer) this.state = "adjusting";
    return true;
  }
  keyDown(event) {
    if (!this.pinned || event.isComposing) return false;
    if (require('./input/key-bindings').lowerKey(event,this.view.input) && !isTextInput(event)) { this.close(); this.view.scrollEl.focus?.({ preventScroll: true }); return false; }
    if (this.settingId === "color") return this.colorPicker.keyDown(event);
    if (event.code === "Escape") { if (this.settingId === "penType" && this.control.opened) return this.control.keyDown(event); this.consume(event); this.close(); return true; }
    if (event.code === "Tab") { if (this.settingId !== "penType" || !this.control.opened) { this.close(); return false; } }
    return this.control.keyDown(event);
  }
  keyUp(event) { return this.pinned && this.settingId !== "color" ? this.control.keyUp(event) : false; }
  close(immediate = false) {
    if (this.pinned) this.view.beginnerHint?.invalidate();
    const color = this.settingId === "color", element = this.element, control = this.control, entry = this.entry;
    this.state = "hidden"; this.settingId = null; this.element = this.control = this.session = this.colorTarget = this.entry = null; this.draft = null; this.top = undefined;
    if (color) { this.colorPicker?.close(!immediate); return; }
    if (!element) return;
    control.suspend(); if (immediate) entry.motion.hide(); else entry.motion.close();
  }
  reset() {
    this.close(true); this.bounds = this.boundsCenter = null;
    for (const entry of this.controls.values()) { entry.motion.hide(); entry.control.listMotion?.hide(); }
    this.colorPicker?.clearExits();
    this.colorPicker?.releaseBlocked();
    for (const [id, capture] of this.blocked) if (capture?.hasPointerCapture?.(id)) capture.releasePointerCapture(id);
    this.blocked.clear();
  }
  destroy() { if (this.destroyed) return; this.destroyed = true; this.win.cancelIdleCallback?.(this.warmup); this.reset(); for (const entry of this.controls.values()) { entry.motion.destroy(); entry.control.destroy(); } this.controls.clear(); if (this.ownsColorPicker) this.colorPicker.destroy(); else this.colorPicker?.releasePreferenceSurface?.(); this.win.removeEventListener?.("blur", this.onWindowBlur); }
}

module.exports = { PenSettingsPopover, SETTING_CONFIG };
