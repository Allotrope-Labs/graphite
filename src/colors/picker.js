const { tr } = require("../../engine/i18n");
const { normalizeColor, sameColor, colorLabel } = require("../../engine/color-values");
const { CALLOUT_OPACITY } = require("../../engine/callouts");
const { resolvesStroke } = require("../../engine/stroke-identity");
const { WaveEditSession } = require("../alternative-tools/wave-edit-session");
const { themePalette, resolveColor, themeCSS } = require("./theme-palette");
const { ColorWheel, parseHex, hsvToRGB, rgbToHex, hexToHSV } = require("./wheel");
const { colorIcon } = require("./icons");
const { playMenuEntrance, finishMenuEntrance, finishMenuMotion, MENU_POPOUT_EXIT_MOTION } = require("../menu-motion");
const { PenMenuMotion } = require("../pen-menu-motion");
const CALLOUT_PERCENT = `${Math.round(CALLOUT_OPACITY * 100)}%`;
const EXIT_MOTION = { duration: 120, easing: "cubic-bezier(.2,.7,.2,1)" };
const SURFACE_FIELDS = ["element", "upper", "lower", "wheel", "back", "modeLabel", "switch", "work", "roles", "scrollTrack", "scrollThumb", "fields", "oldSample", "newSample", "inputs", "fix", "error", "readout", "resetButton"];

function createPreferenceColorTarget({ getValue, commit, isValid = () => true, preview = () => {}, cancel = () => {}, onError = () => {} }) {
  return { getValue: () => normalizeColor(getValue()), isValid, preview, cancel, onError,
    commit: value => commit(normalizeColor(value)) };
}

class ColorPicker {
  constructor(view) {
    this.view = view; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.exits = new Map(); this.motionPreference = view.motionQuery;
    this.blocked = new Map(); this.interactive = true;
    this.onMotion = () => { if (this.view.motionQuery?.matches) { this.stopInertia(); this.clearExits(); } };
    this.motionPreference?.addEventListener?.("change", this.onMotion);
    this.onPointer = event => this.pointer(event);
    for (const name of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"]) this.doc.addEventListener(name, this.onPointer, true);
    this.onBlur = () => this.close(false);
    this.win.addEventListener("blur", this.onBlur);
    this.onWheel = event => {
      if (!this.session || !this.interactive || !this.element.contains(event.target)) return;
      event.preventDefault(); event.stopImmediatePropagation(); this.stopInertia();
      const list = this.scroller(event.target);
      list.scrollTop += event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? list.clientHeight : 1);
      this.updateScrollIndicator();
    };
    this.doc.addEventListener("wheel", this.onWheel, { capture: true, passive: false });
  }
  el(tag, cls, text, parent) { const el = this.doc.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; parent?.appendChild(el); return el; }
  button(text, action, parent, cls = "graphite-alternative-slot") {
    const el = this.el("button", cls, text, parent); el.type = "button"; el.dataset.colorAction = action;
    el.addEventListener("click", event => {
      event.preventDefault(); event.stopImmediatePropagation();
      // Some pen drivers emit a detail=0 compatibility click after pointerup.
      // The owned pointer already performed the action; keep click for AT only.
      if (event.detail || event.pointerType || this.clickGuard?.button === el && this.win.performance.now() - this.clickGuard.at < 750) return;
      this.action(action);
    }); return el;
  }
  openInk(edit, parent) {
    if (!edit?.valid || edit.allows && !edit.allows("text-color")) return false;
    if (this.session?.edit === edit) { this.close(); return true; }
    return this.open({ edit, sourceIds: [...edit.sourceIds], parent });
  }
  fromWave(stroke, edit) {
    const scope=this.view.alternativeMenu?.scope;
    edit = scope?.shapeId===stroke?.id ? scope : edit?.shapeId ? null : edit;
    edit ||= this.view.widthSession?.valid && !this.view.widthSession.owner && this.view.widthSession.waveId===stroke?.id
      ? this.view.widthSession : WaveEditSession.fromWave(this.view, stroke);
    return this.openInk(edit, this.view.alternativeMenu?.menuEl);
  }
  openCallout(strokeId, parent) {
    const owner = this.view.engine.getContentStrokes().find(stroke => stroke.id === strokeId);
    if (!owner || owner.primitive !== "rectangle") return false;
    if (this.session?.strokeId === strokeId) { this.close(); return true; }
    return this.open({ strokeId, parent, points: owner.points });
  }
  openTarget(target, { anchor, viewport, entranceOrigin, entranceDirection, preview = false, reuse = false, label = tr("Цвет основной ручки", "Main pen color"), onClose } = {}) {
    if (!target || typeof target.getValue !== "function" || typeof target.commit !== "function" || target.isValid?.() === false) return false;
    // Keep a numeric copy. Neither a mutable Pie center nor DOM replacement can
    // move the pinned palette between preview and the first editing contact.
    const rect = anchor && Object.freeze({ left: anchor.left ?? anchor.x, right: anchor.right ?? anchor.x,
      top: anchor.top ?? anchor.y, bottom: anchor.bottom ?? anchor.y, width: anchor.width ?? 0, height: anchor.height ?? 0 });
    const origin = entranceOrigin && Object.freeze({ x: entranceOrigin.x, y: entranceOrigin.y });
    const direction = entranceDirection && Object.freeze({ x: entranceDirection.x, y: entranceDirection.y });
    return this.open({ target, anchor: rect, viewport, entranceOrigin: origin, entranceDirection: direction, preview, reuse, label, onClose });
  }
  setInteractive(value) {
    this.interactive = Boolean(value);
    if (!this.element) return;
    this.element.inert = !this.interactive;
    if (this.interactive) { this.element.removeAttribute("aria-hidden"); this.switch.focus?.({ preventScroll: true }); }
    else this.element.setAttribute("aria-hidden", "true");
  }
  open(context) {
    finishMenuMotion(context.parent);
    this.close(false, { preserveExits: Boolean(context.entranceOrigin) }); this.view.tagPicker?.close(false); this.view.filePicker?.close(false); this.view.embedPicker?.close(false);
    if (!context.target) { this.view.pauseRecognition(); this.view.strokeLinks?.hideHover(); }
    this.session = { ...context, document: this.view.engine?.document };
    this.view.beginnerHint?.invalidate();
    this.interactive = !context.preview;
    if (context.parent && context.parent === this.view.alternativeMenu?.menuEl) this.view.alternativeMenu.pinned = true;
    this.selected = new Set(context.sourceIds || []);
    const state = this.state(); this.value = state.color; this.mixed = state.mixed; this.before = state.color;
    this.draft = undefined; this.fieldDirty = false; this.hsv = hexToHSV(resolveColor(this.view.contentEl, state.color), this.hsv?.h || 0);
    const reusable = context.reuse && this.preferenceSurface;
    if (reusable) {
      this.exits.delete(reusable.element); Object.assign(this, reusable.fields); this.element.hidden = false;
    } else {
      this.createSurface(context);
      if (context.reuse) this.retainPreferenceSurface();
    }
    const element = this.element;
    if (reusable && !reusable.contentKey) {
      this.error.textContent = ""; for (const input of Object.values(this.inputs)) input.removeAttribute("aria-invalid");
    }
    if (!element.parentNode) (this.view.overlayHost || this.doc.body).appendChild(element);
    const mode = this.view.plugin?.colorEditorMode || "theme";
    this.renderRoles();
    const surface = context.reuse && this.preferenceSurface, contentKey = JSON.stringify([mode, this.value, this.hsv, this.roles.paletteKey]);
    if (!surface || surface.contentKey !== contentKey) { this.setMode(mode); this.updateFields(); if (surface) surface.contentKey = contentKey; }
    else this.mode = mode;
    this.alignToParent();
    if (context.reuse) this.preferenceSurface.motion.open({ rect: this.preferenceSurface.rect, origin: context.entranceOrigin, direction: context.entranceDirection, baseTransform: "translateY(-100%)" });
    else playMenuEntrance(this.view, element, { origin: context.entranceOrigin, direction: context.entranceDirection, popout: Boolean(context.entranceOrigin) });
    this.setInteractive(!context.preview); return true;
  }
  retainPreferenceSurface() {
    this.element.classList.add("graphite-pen-settings-color");
    const motion = new PenMenuMotion(this.view, this.element); this.element.penMenuMotion = motion;
    const fields = {}; for (const key of SURFACE_FIELDS) fields[key] = this[key];
    this.preferenceSurface = { element: this.element, fields, motion };
  }
  preparePreferenceSurface(value) {
    if (this.preferenceSurface || this.session) return;
    this.createSurface({ label: tr("Цвет основной ручки", "Main pen color") }); this.retainPreferenceSurface();
    this.element.hidden = true; this.element.inert = true; this.element.setAttribute("aria-hidden", "true"); (this.view.overlayHost || this.doc.body).appendChild(this.element);
    this.session = { reuse: true }; this.value = this.before = normalizeColor(value); this.mixed = false; this.draft = undefined;
    this.hsv = hexToHSV(resolveColor(this.view.contentEl, value));
    this.renderRoles(); this.setMode(this.view.plugin?.colorEditorMode || "theme"); this.updateFields();
    if (this.drawFrame) this.win.cancelAnimationFrame(this.drawFrame); this.drawFrame = null;
    if (this.mode === "hex") this.wheel.draw(this.hsv);
    this.preferenceSurface.contentKey = JSON.stringify([this.mode, this.value, this.hsv, this.roles.paletteKey]);
    this.session = null; this.element = null;
  }
  createSurface(context) {
    const element = this.element = this.el("div", "graphite-color-picker");
    element.tabIndex = -1;
    const label = context.label || (context.strokeId ? tr("Заливка", "Fill") : tr("Цвет штрихов", "Stroke color"));
    element.setAttribute("role", "dialog"); element.setAttribute("aria-label", label); element.setAttribute("data-graphite-ui", "true");
    const surface = this.el("div", "graphite-color-surface", null, element);
    const upper = this.upper = this.el("div", "graphite-color-upper", null, surface);
    this.wheel = new ColorWheel(this.doc); upper.appendChild(this.wheel.canvas);
    const commitOnBlur = event => { if (!this.suppressBlur && !event.relatedTarget?.closest?.(".graphite-color-modes")) this.commitField(); };
    this.wheel.canvas.addEventListener("blur", commitOnBlur);
    const lower = this.lower = this.el("div", "graphite-color-lower", null, surface);
    const heading = this.el("div", "graphite-color-heading", null, lower);
    this.back = this.button("←", "back", heading); this.back.setAttribute("aria-label", tr("Назад", "Back")); this.back.hidden = !context.parent;
    this.el("strong", "", label, heading);
    this.button("×", "close", heading).setAttribute("aria-label", tr("Закрыть редактор цвета", "Close color picker"));
    const modes = this.el("div", "graphite-color-modes", null, lower);
    this.modeLabel = this.el("span", "graphite-color-mode-label", null, modes);
    this.switch = this.button("", "switch", modes, "graphite-color-switch"); this.switch.setAttribute("role", "switch"); this.switch.setAttribute("aria-label", tr("Точный HEX вместо цветов темы", "Use a fixed hex color instead of a theme color")); this.el("span", "graphite-color-switch-thumb", null, this.switch);
    for (const mode of ["theme", "hex"]) {
      const icon = this.el("span", `graphite-color-mode-icon is-${mode}`, null, this.switch);
      icon.setAttribute("aria-hidden", "true"); icon.appendChild(colorIcon(this.doc, mode));
      icon.title = mode === "theme" ? tr("Цвета темы", "Theme colors") : tr("Точный HEX · не экранная пипетка", "Fixed hex color · This doesn’t sample colors from your screen");
    }
    const work = this.work = this.el("div", "graphite-color-work", null, lower);
    this.roles = this.el("div", "graphite-color-roles", null, work); this.roles.setAttribute("role", "group"); this.roles.setAttribute("aria-label", tr("Цвета темы", "Theme colors"));
    this.scrollTrack = this.el("div", "graphite-tag-scroll-track", null, work); this.scrollTrack.setAttribute("aria-hidden", "true");
    this.scrollThumb = this.el("div", "graphite-tag-scroll-thumb", null, this.scrollTrack);
    this.roles.addEventListener("scroll", () => this.updateScrollIndicator());
    this.fields = this.el("div", "graphite-color-fields", null, work);
    const samples = this.el("div", "graphite-color-samples", null, this.fields);
    this.oldSample = this.el("span", "graphite-color-sample", tr("До", "Before"), samples); this.newSample = this.el("span", "graphite-color-sample", tr("Сейчас", "Now"), samples);
    this.inputs = {};
    for (const [label, names] of [["HEX", ["hex"]], ["RGB", ["r", "g", "b"]], ["HSV", ["h", "s", "v"]]]) {
      const row = this.el("div", "graphite-color-field-row", null, this.fields); this.el("span", "", label, row);
      for (const name of names) {
        const input = this.inputs[name] = this.el("input", "", null, row); input.type = "text"; input.inputMode = name === "hex" ? "text" : "numeric"; input.spellcheck = false;
        input.setAttribute("aria-label", { hex: "HEX", r: tr("Красный 0–255", "Red, 0–255"), g: tr("Зелёный 0–255", "Green, 0–255"), b: tr("Синий 0–255", "Blue, 0–255"), h: tr("Оттенок 0–359", "Hue, 0–359"), s: tr("Насыщенность 0–100%", "Saturation, 0–100%"), v: tr("Яркость 0–100%", "Brightness, 0–100%") }[name]);
        input.addEventListener("input", () => this.input(name));
        input.addEventListener("blur", commitOnBlur);
      }
      if (label === "HEX") this.button("⧉", "copy", row).setAttribute("aria-label", tr("Копировать HEX", "Copy hex code"));
    }
    this.fix = this.button(tr("Зафиксировать HEX", "Use fixed hex color"), "fix", this.fields);
    this.error = this.el("small", "graphite-color-error", null, this.fields); this.error.setAttribute("aria-live", "polite");
    this.readout = this.el("div", "graphite-color-readout", null, lower); this.readout.setAttribute("aria-live", "polite");
    this.resetButton = this.button(context.strokeId ? tr("Убрать заливку", "Remove fill") : tr("Вернуть обычный цвет", "Restore default color"), "reset", lower);
    element.addEventListener("click", event => event.stopPropagation());
    element.addEventListener("focusout", event => {
      if (!this.session?.target || !this.interactive) return;
      // Chromium runs microtasks between blur/focusout and focusin. During that
      // gap activeElement is body even when the next control is in this dialog.
      if (element.contains(event.relatedTarget)) return;
      const session = this.session;
      this.win.clearTimeout(this.focusTimer);
      this.focusTimer=this.win.setTimeout(() => { this.focusTimer=null;if (this.session === session && !this.element.contains(this.doc.activeElement)) this.close(Boolean(session.entranceOrigin)); },0);
    });
  }
  state() {
    if (this.session.target) return { color: normalizeColor(this.session.target.getValue()), mixed: false };
    if (this.session.strokeId) return { color: this.owner()?.callout?.color || null, mixed: false };
    return this.view.engine.colors.selection(this.session.sourceIds);
  }
  owner() { return this.view.engine.getContentStrokes().find(stroke => stroke.id === this.session?.strokeId); }
  get valid() { return !!this.session && (!this.session.alternativeScope || this.session.alternativeScope.allows(this.session.alternativeAction)) &&
    (this.session.target ? this.session.target.isValid?.() !== false : this.session.document === this.view.engine.document &&
      (this.session.strokeId ? this.owner()?.primitive==="rectangle" && this.owner()?.points === this.session.points && this.view.isStrokeVisible?.(this.owner())!==false :
        this.session.edit.valid && (!this.session.edit.allows || this.session.edit.allows("text-color")))); }
  colorFor(stroke) { return this.session && !this.session.target && !this.session.strokeId && this.draft !== undefined && resolvesStroke(stroke, this.selected) ? this.draft : undefined; }
  calloutColorFor(stroke) { return this.session?.strokeId === stroke.id && this.draft !== undefined ? this.draft : undefined; }
  renderRoles() {
    if (!this.session) return;
    const scrollTop = this.roles.scrollTop;
    const palette = themePalette(this.view.contentEl), key = JSON.stringify([palette.map(item => [item.hex, item.missing]), this.value, this.mixed, Boolean(this.session.strokeId)]);
    if (this.roles.paletteKey === key) return;
    this.roles.paletteKey = key; this.roles.replaceChildren();
    for (const item of palette) {
      const button = this.button(item.label, `role:${item.role}`, this.roles, "graphite-color-role");
      const chosen = !this.mixed && sameColor(item.value, this.value);
      button.setAttribute("aria-pressed", String(chosen)); button.dataset.state = chosen ? "full" : "none";
      if (item.missing) button.setAttribute("aria-description", tr("Используется основной цвет текста: роль недоступна в текущей теме", "Your theme doesn’t define this color. Using the default text color instead."));
      const check = this.el("span", "graphite-color-check", chosen ? "✓" : "", button); check.setAttribute("aria-hidden", "true");
      const sample = this.el("span", "graphite-color-chip", null, button); sample.style.backgroundColor = item.hex;
      if (this.session.strokeId) { const paper = this.el("span", "graphite-color-paper-chip", null, button); paper.style.setProperty("--sample-color", item.hex); }
    }
    this.roles.scrollTop = scrollTop; this.updateScrollIndicator(); this.describe();
  }
  describe() {
    const current = this.draft === undefined ? this.value : this.draft;
    this.readout.textContent = this.mixed && this.draft === undefined ? tr("Разные цвета", "Mixed colors") : `${colorLabel(current)}${current?.kind === "theme" ? tr(" · Связан с темой", " · Follows your theme") : ""}`;
    const hex = resolveColor(this.view.contentEl, this.draft ?? this.value);
    this.oldSample.style.backgroundColor = themeCSS(this.view.contentEl, this.before) || "var(--text-normal)"; this.newSample.style.backgroundColor = hex;
    if (this.session.strokeId) {
      this.oldSample.style.backgroundColor = "var(--background-primary)"; this.newSample.style.backgroundColor = "var(--background-primary)";
      const before = themeCSS(this.view.contentEl, this.before) || "var(--text-normal)";
      this.oldSample.style.backgroundImage = `linear-gradient(color-mix(in srgb, ${before} ${CALLOUT_PERCENT}, transparent), color-mix(in srgb, ${before} ${CALLOUT_PERCENT}, transparent))`;
      this.newSample.style.backgroundImage = `linear-gradient(color-mix(in srgb, ${hex} ${CALLOUT_PERCENT}, transparent), color-mix(in srgb, ${hex} ${CALLOUT_PERCENT}, transparent))`;
    }
    this.fix.hidden = this.value?.kind !== "theme"; this.switch.setAttribute("aria-checked", String(this.mode === "hex"));
    this.resetButton.hidden = !this.value && !this.mixed;
  }
  setMode(mode) {
    const focused = this.doc.activeElement;
    this.mode = mode; if (this.view.plugin) this.view.plugin.colorEditorMode = mode;
    if (this.session?.reuse && this.preferenceSurface) this.preferenceSurface.contentKey = null;
    this.stopInertia();
    const hex = mode === "hex"; this.element.classList.toggle("is-hex", hex); this.roles.hidden = hex; this.roles.inert = hex;
    if (!hex && this.drawFrame) { this.win.cancelAnimationFrame(this.drawFrame); this.drawFrame = null; }
    this.fields.hidden = !hex; this.fields.inert = !hex; this.upper.inert = !hex; this.upper.setAttribute("aria-hidden", String(!hex));
    this.modeLabel.textContent = hex ? tr("Точный HEX", "Fixed hex color") : tr("Цвета темы", "Theme colors"); this.describe();
    this.updateScrollIndicator();
    if ((hex && this.roles.contains(focused)) || (!hex && (this.fields.contains(focused) || this.upper.contains(focused)))) this.switch.focus?.({ preventScroll: true });
    if (hex) this.drawWheel();
  }
  alignToParent() {
    if (!this.session || !this.element) return;
    if (!this.valid) { this.close(false); return; }
    const bounds = this.session.viewport || this.view.scrollEl.getBoundingClientRect();
    const surface = this.session.reuse && this.preferenceSurface;
    const placementKey = surface && JSON.stringify([bounds.left, bounds.top, bounds.right, bounds.bottom, this.win.innerWidth, this.win.innerHeight, this.session.anchor, this.mode, this.roles.paletteKey]);
    if (surface && surface.placementKey === placementKey) return;
    // Content/theme/viewport changes can change the lower block's height. Read
    // its real layout once, without a previous entrance/exit scaling the rect.
    if (surface) surface.motion.finish();
    const viewport = { left: Math.max(0, bounds.left), top: Math.max(0, bounds.top),
      right: Math.min(bounds.right, this.win.innerWidth || bounds.right), bottom: Math.min(bounds.bottom, this.win.innerHeight || bounds.bottom) };
    const parent = this.session.parent;
    if(parent && !this.session.anchor) parent.style.translate='';
    const rect = this.session.anchor || parent?.getBoundingClientRect() || { right: viewport.left + 12, top: viewport.top + 260, bottom: viewport.bottom - 12, width: 0 };
    const compact = viewport.right - viewport.left < (rect.width || 216) + 302;
    if (parent) parent.style.visibility = compact ? "hidden" : "";
    this.back.hidden = !parent;
    const width = Math.max(0, Math.min(280, viewport.right - viewport.left - 16)), height = 364;
    const preferred = this.session.anchor ? rect.right + 8 + width <= viewport.right - 8 ? rect.right + 8 : rect.left - width - 8 : compact ? rect.left || viewport.left + 8 : rect.right + 6;
    const left = parent && !this.session.anchor ? require('../menu-placement').alignChild(this,rect,width,viewport,compact)
      : Math.max(viewport.left + 8, Math.min(viewport.right - width - 8, preferred));
    // Reserve the upper block once. Its growth never moves the lower controls.
    const top = Math.max(viewport.top + Math.min(234, Math.max(0, viewport.bottom - viewport.top - height - 16)) + 8,
      Math.min(viewport.bottom - height - 8, rect.top));
    this.element.style.width = `${width}px`; this.element.style.left = `${left}px`;
    const disk = Math.max(0, Math.min(216, width - 16, top - viewport.top - 24));
    this.wheel.canvas.style.width = this.wheel.canvas.style.height = `${disk}px`;
    this.upper.style.setProperty("--graphite-color-wheel-height", `${disk ? disk + 8 : 0}px`);
    const lowerHeight = Math.max(0, viewport.bottom - top - 24);
    this.element.classList.toggle("is-short", lowerHeight < 356); this.lower.style.maxHeight = `${lowerHeight}px`;
    // One bottom-anchored surface grows upwards. Lower controls keep their Y.
    const lower = this.lower.getBoundingClientRect();
    this.element.style.top = `${Math.min(viewport.bottom - 8, top + (lower.height ?? lower.bottom - lower.top) + 16)}px`;
    this.updateScrollIndicator();
    if (surface) { surface.placementKey = placementKey; surface.rect = this.element.getBoundingClientRect(); }
  }
  updateFields(skip) {
    const rgb = hsvToRGB(this.hsv.h, this.hsv.s, this.hsv.v), values = { hex: rgbToHex(rgb).toUpperCase(), r: rgb[0], g: rgb[1], b: rgb[2], h: Math.floor(this.hsv.h) % 360, s: Math.round(this.hsv.s * 100), v: Math.round(this.hsv.v * 100) };
    for (const [key, input] of Object.entries(this.inputs)) if (key !== skip && !(skip && this.doc.activeElement === input)) input.value = String(values[key]);
    this.drawWheel(); this.describe();
  }
  drawWheel() {
    if (this.mode !== "hex") return;
    if (this.drawFrame) return;
    this.drawFrame = this.win.requestAnimationFrame(() => { this.drawFrame = null; if (this.session && this.mode === "hex") this.wheel.draw(this.hsv); });
  }
  input(name) {
    if (!this.interactive || !this.valid) return;
    this.fieldDirty = true; this.fieldName = name;
    let hex;
    if (name === "hex") hex = parseHex(this.inputs.hex.value);
    else {
      const names = "rgb".includes(name) ? ["r", "g", "b"] : ["h", "s", "v"], values = names.map(key => this.inputs[key].value.trim());
      if (values.every(value => /^\d+(\.\d+)?%?$/.test(value))) {
        const nums = values.map(parseFloat), max = names[0] === "r" ? [255, 255, 255] : [359, 100, 100];
        if (nums.every((n, i) => n >= 0 && n <= max[i])) {
          if (names[0] === "r") hex = rgbToHex(nums);
          else { this.hsv = { h: nums[0], s: nums[1] / 100, v: nums[2] / 100 }; hex = rgbToHex(hsvToRGB(this.hsv.h, this.hsv.s, this.hsv.v)); }
        }
      }
    }
    this.fieldValid = !!hex; this.inputs[name].setAttribute("aria-invalid", String(!hex));
    this.error.textContent = hex ? "" : tr("Введите HEX, RGB 0–255 или HSV 0–359 / 0–100%. Без альфа-канала.", "Enter a hex code, RGB (0–255), or HSV (0–359°, 0–100%, 0–100%). Leave out the alpha channel.");
    if (!hex) { this.draft = undefined; this.refreshPreview(); return; }
    if (name === "hex" || !"hsv".includes(name)) this.hsv = hexToHSV(hex, this.hsv.h);
    this.preview(hex); this.updateFields(name);
  }
  preview(color) {
    if (!this.interactive || !this.valid) return;
    this.draft = color;
    if (!this.previewFrame) this.previewFrame = this.win.requestAnimationFrame(() => { this.previewFrame = null; if (this.session) this.refreshPreview(); });
  }
  refreshPreview() {
    if (this.session?.target) this.session.target.preview?.(this.draft,{continuous:!!this.press?.kind});
    else this.view.refreshColors?.();
  }
  commitField() { if (this.fieldDirty && this.fieldValid) this.commit(this.draft); }
  commit(value) {
    if (!this.interactive) return false;
    if (!this.valid) { this.close(false); return false; }
    if (this.session.target) return this.commitTarget(value);
    this.view.cancelPreviewWork();
    this.draft = undefined; this.fieldDirty = false; this.error.textContent = "";
    if (this.previewFrame) this.win.cancelAnimationFrame(this.previewFrame); this.previewFrame = null;
    const edit = this.session.edit, fade = edit && this.view.captureStrokeFade(edit.waveId);
    const changed = this.session.strokeId ? this.view.engine.setCallout(this.session.strokeId, value == null ? null : { color: value }) : this.view.engine.setStrokeColor(this.session.sourceIds, value, { consumeStrokeId: edit.waveId });
    if (edit && changed) {
      edit.waveId = null;
      edit.didCommit?.();
      edit.members = edit.targets.map(stroke => ({ id: stroke.id, points: stroke.points, symbol: stroke.symbol, arrow: stroke.arrow }));
    }
    const state = this.state(); this.value = state.color; this.mixed = state.mixed;
    this.hsv = hexToHSV(resolveColor(this.view.contentEl, this.value), this.hsv.h);
    for (const input of Object.values(this.inputs)) input.removeAttribute("aria-invalid");
    this.updateFields();
    if (changed) { this.view.renderAll(); this.view.playStrokeFade(fade); this.view.markDirty(); void this.view.saveNow(); }
    else this.view.refreshColors();
    const focusedRole = this.doc.activeElement?.dataset?.colorAction;
    this.renderRoles();
    if (focusedRole?.startsWith("role:")) [...this.roles.children].find(button => button.dataset.colorAction === focusedRole)?.focus?.({ preventScroll: true });
    this.view.alternativeMenu?.controls.forEach(control => control.refresh?.());
    this.view.alternativeMenu?.refreshLabels();
    this.view.flashcards?.refreshMenuActions(); this.view.strokeLinks?.refreshMenu(); return changed;
  }
  commitTarget(value) {
    const target = this.session.target, next = normalizeColor(value), changed = !sameColor(this.value, next) || target.shouldCommit?.(next) === true;
    this.draft = undefined; this.fieldDirty = false; this.error.textContent = "";
    if (this.previewFrame) this.win.cancelAnimationFrame(this.previewFrame); this.previewFrame = null;
    target.cancel?.();
    this.value = next; this.mixed = false;
    const update = () => {
      if (this.session?.target !== target) return;
      const focusedRole = this.doc.activeElement?.dataset?.colorAction;
      this.hsv = hexToHSV(resolveColor(this.view.contentEl, this.value), this.hsv.h);
      for (const input of Object.values(this.inputs)) input.removeAttribute("aria-invalid");
      this.updateFields(); this.renderRoles();
      if (focusedRole?.startsWith("role:")) [...this.roles.children].find(button => button.dataset.colorAction === focusedRole)?.focus?.({ preventScroll: true });
    };
    update();
    if (changed) {
      const sequence = this.targetSequence = (this.targetSequence || 0) + 1;
      const failed = error => {
        target.onError?.(error);
        if (this.session?.target === target && this.targetSequence === sequence) { this.value = normalizeColor(target.getValue()); update(); }
      };
      try { Promise.resolve(target.commit(next)).then(() => {
        if (this.session?.target === target && this.targetSequence === sequence) { this.value = normalizeColor(target.getValue()); update(); }
      }, failed); } catch (error) { failed(error); }
    }
    return changed;
  }
  refreshTarget() {
    if (!this.session?.target || !this.valid) return;
    if (this.draft !== undefined || this.fieldDirty || this.press) return;
    const state = this.state(); if(sameColor(this.value,state.color))return;this.value = state.color; this.mixed = false;
    this.hsv = hexToHSV(resolveColor(this.view.contentEl, this.value), this.hsv.h); this.updateFields(); this.renderRoles();
  }
  cancel() {
    this.draft = undefined; this.fieldDirty = false; this.error.textContent = "";
    this.hsv = hexToHSV(resolveColor(this.view.contentEl, this.value), this.hsv.h);
    for (const input of Object.values(this.inputs)) input.removeAttribute("aria-invalid");
    this.updateFields(); if (this.session?.target) this.session.target.cancel?.(); else this.view.refreshColors();
  }
  action(action) {
    if (!this.session || !this.interactive || !this.valid) return;
    if (action.startsWith("mode:") || action === "switch") { this.setMode(action === "switch" ? this.mode === "hex" ? "theme" : "hex" : action.slice(5)); return; }
    if (action.startsWith("role:")) { this.commit({ kind: "theme", role: action.slice(5) }); this.hsv = hexToHSV(resolveColor(this.view.contentEl, this.value), this.hsv.h); this.updateFields(); }
    if (action === "fix") this.commit(rgbToHex(hsvToRGB(this.hsv.h, this.hsv.s, this.hsv.v)));
    if (action === "reset") { this.commit(null); if (this.session?.strokeId) this.close(); }
    if (action === "copy") void this.win.navigator.clipboard?.writeText(rgbToHex(hsvToRGB(this.hsv.h, this.hsv.s, this.hsv.v)).toUpperCase());
    if (action === "close" || action === "back") { this.commitField(); this.close(); }
  }
  pointer(event) {
    this.pointerResults ||= new WeakMap();
    if (this.pointerResults.has(event)) return this.pointerResults.get(event);
    const handled = this.pointerEvent(event); this.pointerResults.set(event, handled); return handled;
  }
  pointerEvent(event) {
    if (this.blocked.has(event.pointerId)) {
      event.preventDefault(); event.stopImmediatePropagation();
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        const capture = this.blocked.get(event.pointerId); this.blocked.delete(event.pointerId);
        if (capture?.hasPointerCapture?.(event.pointerId)) capture.releasePointerCapture(event.pointerId);
      }
      return true;
    }
    if (!this.interactive) return false;
    if (this.fieldPointer) {
      const pointer = this.fieldPointer;
      if (event.pointerId !== pointer.id) { event.preventDefault(); event.stopImmediatePropagation(); if (event.type === "pointerdown") this.swallow(event); return true; }
      event.stopImmediatePropagation();
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) { this.fieldPointer = null; if (event.type !== "pointerup" && this.session) this.cancel(); }
      return true;
    }
    if (this.press) {
      const press = this.press;
      if (press.id !== event.pointerId) { if (!this.session?.target) press.invalid = true; event.preventDefault(); event.stopImmediatePropagation(); if (this.session?.target && event.type === "pointerdown") this.swallow(event); return true; }
      event.preventDefault(); event.stopImmediatePropagation();
      const samples = [...(event.getCoalescedEvents?.() || []), event], now = this.win.performance.now();
      for (const sample of samples) if (Math.hypot(sample.clientX - press.x, sample.clientY - press.y) > 5) press.moved = true;
      if (this.view.isPanPointer?.(event)) { const preference = this.session?.target; this.release(); this.close(Boolean(this.session?.entranceOrigin)); if (!preference) this.view.onPointerDown(event); return !preference; }
      if (press.scroll && press.moved && ["pointermove", "pointerrawupdate"].includes(event.type) && event.clientY !== press.lastY) {
        const old = press.scroll.scrollTop; press.scroll.scrollTop -= event.clientY - press.lastY;
        press.samples.push({ time: now, position: press.scroll.scrollTop }); press.samples = press.samples.filter(sample => now - sample.time <= 80);
        if (old === press.scroll.scrollTop) press.samples = [{ time: now, position: old }];
        this.updateScrollIndicator();
      }
      press.lastY = event.clientY;
      if (press.kind && ["pointermove", "pointerrawupdate", "pointerup"].includes(event.type) && this.session) {
        this.hsv = this.wheel.update(event, this.hsv, press.kind, press.wheelRect); this.preview(rgbToHex(hsvToRGB(this.hsv.h, this.hsv.s, this.hsv.v))); this.updateFields();
      }
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        this.press = null;
        if (press.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
        if (event.type !== "pointerup" || press.invalid) { if (this.session) this.cancel(); }
        else if (press.kind && this.session) this.commit(this.draft);
        else if (press.outside) {
          const tap = !press.moved && now - press.time <= 250;
          if (tap) this.commitField();
          this.close(true, { parents: tap });
        }
        else if (press.scroll && press.moved) this.inertia(press.samples.filter(sample => now - sample.time <= 80), press.scroll);
        else if (!press.moved && now - press.time <= 250 && press.action) this.action(press.action);
      }
      return true;
    }
    if (!this.session || event.type !== "pointerdown") return false;
    if (!this.valid) { this.close(false); return false; }
    if (this.view.isPanPointer?.(event)) { this.close(Boolean(this.session.entranceOrigin)); return false; }
    if (this.session.parent?.contains(event.target)) {
      if (event.target.closest?.(".graphite-width-control")) this.close(false); else this.cancel();
      return false;
    }
    const inside = this.element.contains(event.target);
    if (inside) { if (this.element.penMenuMotion) this.element.penMenuMotion.finish(); else finishMenuEntrance(this.element); }
    if (this.session.target && !inside) { event.preventDefault(); event.stopImmediatePropagation(); this.swallow(event); this.close(Boolean(this.session.entranceOrigin)); return true; }
    if (event.button !== 0 || event.isPrimary === false) { if (inside) { event.preventDefault(); event.stopImmediatePropagation(); } return inside; }
    this.stopInertia();
    if (inside && /^(INPUT|SELECT)$/.test(event.target.tagName)) { if (this.session.target) this.fieldPointer = { id: event.pointerId }; event.stopImmediatePropagation(); return true; }
    const action = inside ? event.target.closest?.("[data-color-action]")?.dataset.colorAction : null;
    this.suppressBlur = !!action; this.win.queueMicrotask(() => { this.suppressBlur = false; });
    // A captured wheel contact keeps its geometry. Reading its live DOM rect
    // after each preview write forces layout before every raw pointer sample.
    const wheelRect = event.target === this.wheel.canvas && this.mode === "hex" ? this.wheel.canvas.getBoundingClientRect() : null;
    const kind = wheelRect ? this.wheel.hit(event,wheelRect) : null;
    const scroll = inside && !kind ? this.scroller(event.target) : null;
    if (inside && !action && !kind && !scroll) { event.stopImmediatePropagation(); return true; }
    event.preventDefault(); event.stopImmediatePropagation();
    const now = this.win.performance.now(), button = inside ? event.target.closest?.("button") : null;
    this.clickGuard = { button, at: now };
    if (inside) { this.suppressBlur = true; (button || this.element).focus?.({ preventScroll: true }); this.suppressBlur = false; }
    this.press = { id: event.pointerId, x: event.clientX, y: event.clientY, lastY: event.clientY, time: now, action, kind, outside: !inside,
      scroll, wheelRect, samples: [{ time: now, position: scroll?.scrollTop || 0 }] };
    // A stable surface owns capture, even when a role row or SVG is replaced.
    try { this.element.setPointerCapture(event.pointerId); this.press.capture = this.element; } catch {}
    if (kind) { this.hsv = this.wheel.update(event, this.hsv, kind, wheelRect); this.preview(rgbToHex(hsvToRGB(this.hsv.h, this.hsv.s, this.hsv.v))); this.updateFields(); }
    return true;
  }
  swallow(event) {
    const capture = this.view.svg;
    this.blocked.set(event.pointerId, capture);
    try { capture?.setPointerCapture?.(event.pointerId); } catch {}
  }
  releaseBlocked() {
    for (const [id, capture] of this.blocked) if (capture?.hasPointerCapture?.(id)) capture.releasePointerCapture(id);
    this.blocked.clear();
  }
  scroller(target) { return this.lower.scrollHeight > this.lower.clientHeight ? this.lower : this.mode === "theme" && this.roles.contains(target) ? this.roles : this.lower; }
  updateScrollIndicator() {
    if (!this.scrollTrack) return;
    const height = this.roles.clientHeight || 224, total = Math.max(height, this.roles.children.length * 32);
    this.scrollTrack.hidden = this.mode === "hex" || total <= height;
    const thumb = Math.max(24, height * height / total);
    this.scrollTrack.style.height = `${height}px`; this.scrollThumb.style.height = `${thumb}px`;
    this.scrollThumb.style.transform = `translateY(${Math.min(height - thumb, Math.max(0, this.roles.scrollTop) / (total - height || 1) * (height - thumb))}px)`;
  }
  inertia(samples, scroll = this.roles) {
    if (this.view.motionQuery?.matches || samples.length < 2) return;
    const first = samples[0], last = samples.at(-1); let velocity = (last.position - first.position) / Math.max(1, last.time - first.time), previous = this.win.performance.now();
    const step = time => {
      this.scrollFrame = null; if (!this.session) return;
      const dt = Math.min(32, time - previous); previous = time;
      const before = scroll.scrollTop; scroll.scrollTop += velocity * dt; velocity *= Math.exp(-dt / 140); this.updateScrollIndicator();
      if (before !== scroll.scrollTop && Math.abs(velocity) > .015) this.scrollFrame = this.win.requestAnimationFrame(step);
    };
    this.scrollFrame = this.win.requestAnimationFrame(step);
  }
  stopInertia() { if (this.scrollFrame != null) this.win.cancelAnimationFrame(this.scrollFrame); this.scrollFrame = null; }
  keyDown(event) {
    if (!this.session || !this.interactive) return false;
    if (event.isComposing) return true;
    if ((event.ctrlKey || event.metaKey) && ["KeyZ", "KeyY"].includes(event.code) && !/^(INPUT|TEXTAREA)$/.test(event.target?.tagName || "")) { this.close(false); return false; }
    if (event.code === "Escape") { event.preventDefault(); event.stopPropagation(); if (this.press || this.draft !== undefined || this.fieldDirty) { this.release(); this.cancel(); } else this.close(); return true; }
    if (require('../input/key-bindings').lowerKey(event,this.view.input)) { this.close(Boolean(this.session.entranceOrigin)); return false; }
    if (this.element.contains(event.target)) {
      if (event.target === this.wheel.canvas && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.code)) {
        event.preventDefault(); const step = ["ArrowLeft", "ArrowDown"].includes(event.code) ? -1 : 1;
        if (event.shiftKey) this.hsv.s = Math.max(0, Math.min(1, this.hsv.s + step / 100));
        else if (event.altKey) this.hsv.v = Math.max(0, Math.min(1, this.hsv.v + step / 100));
        else this.hsv.h = (this.hsv.h + step + 360) % 360;
        this.preview(rgbToHex(hsvToRGB(this.hsv.h, this.hsv.s, this.hsv.v))); this.updateFields(); this.fieldDirty = this.fieldValid = true; return true;
      }
      if (event.code === "Enter" && (event.target.tagName === "INPUT" || event.target === this.wheel.canvas)) { event.preventDefault(); this.commitField(); return true; }
      if (event.code === "Enter" && event.target?.dataset?.colorAction) { event.preventDefault(); this.action(event.target.dataset.colorAction); return true; }
      if (event.target === this.switch && ["ArrowLeft", "ArrowRight"].includes(event.code)) { event.preventDefault(); this.setMode(event.code === "ArrowLeft" ? "theme" : "hex"); return true; }
      if (this.roles.contains(event.target) && ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.code)) {
        event.preventDefault(); const buttons = [...this.roles.children], index = buttons.indexOf(event.target);
        const next = event.code === "Home" ? 0 : event.code === "End" ? buttons.length - 1 : (index + (event.code === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length;
        buttons[next]?.focus?.({ preventScroll: true }); buttons[next]?.scrollIntoView?.({ block: "nearest" }); return true;
      }
      event.stopPropagation(); return true;
    }
    return false;
  }
  refreshTheme() { if (!this.session) return; this.renderRoles(); if (this.draft === undefined && this.value?.kind === "theme") { this.hsv = hexToHSV(resolveColor(this.view.contentEl, this.value), this.hsv.h); this.updateFields(); } }
  release() { const press = this.press; this.press = null; if (press?.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id); }
  captureExit(element, clone = false) {
    if (!element || this.view.motionQuery?.matches) return null;
    const style = this.win.getComputedStyle(element);
    if (element.hidden || style.visibility === "hidden" || style.display === "none") return null;
    const rect = element.getBoundingClientRect(), shell = clone ? element.cloneNode(true) : element;
    if (!shell.animate) return null;
    if (!clone) {
      // Freeze a partially expanded HEX block before its live dialog is retired.
      const upper = this.win.getComputedStyle(this.upper);
      this.upper.style.height = upper.height; this.upper.style.opacity = upper.opacity;
    }
    return { element: shell, rect, opacity: style.opacity || "1", clipPath: style.clipPath || "none", picker: !clone, popout: !clone && Boolean(this.session?.entranceOrigin) };
  }
  playExit({ element, rect, opacity, clipPath, picker, popout }) {
    element.inert = true; element.setAttribute("aria-hidden", "true"); element.removeAttribute("role");
    element.classList.add("graphite-menu-exit"); element.setAttribute("data-graphite-ui", "true");
    // Bake the viewport rectangle into the shell, including ancestor/anchor
    // transforms. Logical menus and their width controls can now be destroyed.
    Object.assign(element.style, { position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`, right: "auto", bottom: "auto",
      width: `${rect.width ?? rect.right - rect.left}px`, height: `${rect.height ?? rect.bottom - rect.top}px`,
      maxWidth: "none", maxHeight: "none", margin: "0", transform: "none", transformOrigin: "50% 50%", translate: "0 0", scale: "1", clipPath, boxSizing: "border-box", zIndex: popout ? "10001" : picker ? "1010" : "1009" });
    this.doc.body.appendChild(element);
    const motion = popout ? MENU_POPOUT_EXIT_MOTION : { ...EXIT_MOTION, fill: "forwards" };
    const frames = popout ? [{ opacity, transform: "scale(1)" }, { opacity: 0, transform: "scale(.9)" }] : [{ opacity, translate: "0 0" }, { opacity: 0, translate: require('../menu-placement').childMotion(element) }];
    const animation = element.animate(frames, motion);
    let timer;
    const finish = () => {
      if (this.exits.get(element) !== finish) return;
      this.exits.delete(element); this.win.clearTimeout(timer);
      animation.onfinish = animation.oncancel = null; element.remove(); animation.cancel();
    };
    this.exits.set(element, finish); animation.onfinish = animation.oncancel = finish;
    const settle = () => {
      // Hidden Electron windows may suspend finish events. Visible windows keep
      // their full animation timeline even when a wall-clock timeout fires first.
      if (this.doc.visibilityState === "hidden" || !animation.playState || animation.playState === "finished") finish();
      else timer = this.win.setTimeout(settle, Math.max(16, motion.duration - (animation.currentTime || 0)));
    };
    timer = this.win.setTimeout(settle, motion.duration);
  }
  clearExits() { for (const finish of [...this.exits.values()]) finish(); }
  close(resume = true, { parents = false, preserveExits = false } = {}) {
    this.win.clearTimeout(this.focusTimer);this.focusTimer=null;
    if (!preserveExits && !(resume && this.session?.entranceOrigin)) this.clearExits();
    if (!this.session) return;
    const { parent, edit, target, onClose, reuse } = this.session, view = this.view;
    const surface = reuse && this.preferenceSurface;
    if (surface && (this.fieldDirty || this.draft !== undefined || this.error.textContent)) surface.contentKey = null;
    const alternative = parent && parent === view.alternativeMenu?.menuEl;
    const links = parent && parent === view.strokeLinks?.menu?.element;
    const frame = parent && parent === view.flashcards?.menu?.element;
    const exits = resume && !surface ? [this.captureExit(this.element), parents && (alternative || links || frame) && this.captureExit(parent, true)].filter(Boolean) : [];
    finishMenuEntrance(this.element);
    this.session = null; this.draft = undefined; this.fieldDirty = false; this.fieldPointer = null;
    this.view.beginnerHint?.invalidate();
    this.stopInertia();
    this.release(); if (parent) { parent.style.visibility = ""; parent.style.translate=''; }
    if (this.drawFrame) this.win.cancelAnimationFrame(this.drawFrame); this.drawFrame = null;
    if (this.previewFrame) this.win.cancelAnimationFrame(this.previewFrame); this.previewFrame = null;
    if (surface) {
      const finish = () => { this.exits.delete(surface.element); surface.motion.hide(); };
      if (resume) { this.exits.set(surface.element, finish); surface.motion.close(finish); } else finish();
    } else this.element?.remove();
    this.element = null; target?.cancel?.(); if (!target) this.view.refreshColors?.();
    if (parents) {
      // Clear child ownership before invoking parents' onClose callbacks.
      // This picker already captured the parent before restoring compact-mode
      // visibility. Retire it without creating a second (or hidden) exit shell.
      if (alternative) { view.alternativeMenu.releasePointer(); view.alternativeMenu.close({ animate: false }); }
      if (links) view.strokeLinks.closeMenu(false, { animate: false });
      if (frame) view.flashcards.closeMenu(false, { animate: false });
      view.scrollEl.focus?.({ preventScroll: true });
    } else if (parent?.graphiteMenu) parent.graphiteMenu.restoreLauncher();
    else parent?.querySelector?.("button")?.focus?.({ preventScroll: true });
    // Outside dismissal moves both shells together; Back returns to the parent.
    for (const exit of exits) {
      if(parents)exit.element.graphiteChild=false;
      this.playExit(exit);
    }
    onClose?.();
    if (!target && resume && !view.widthSession && !edit?.closed && view.ready) view.resumeRecognition();
  }
  destroy() {
    this.close(false);
    this.releasePreferenceSurface();
    this.releaseBlocked();
    this.motionPreference?.removeEventListener?.("change", this.onMotion);
    for (const name of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"]) this.doc.removeEventListener(name, this.onPointer, true);
    this.win.removeEventListener("blur", this.onBlur);
    this.doc.removeEventListener("wheel", this.onWheel, true);
  }
  releasePreferenceSurface() {
    const surface = this.preferenceSurface; if (!surface) return;
    if (this.session?.reuse) this.close(false);
    this.exits.get(surface.element)?.(); surface.motion.destroy(); surface.element.remove(); this.preferenceSurface = null;
    for (const key of SURFACE_FIELDS) if (this[key] === surface.fields[key]) this[key] = null;
  }
}
module.exports = { ColorPicker, createPreferenceColorTarget };
