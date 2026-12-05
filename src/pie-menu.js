const { PenPressureInput } = require("./pen-pressure");
const { PieSectionButton } = require("./pie-section-button");
const { playMenuPageTransition, finishMenuPageTransition } = require("./menu-motion");
const { normalizePenSettings, PEN_DEFAULTS, PEN_RESET_FIELDS } = require("./pen-settings");
const { colorLabel, sameColor } = require("../engine/color-values");
const SVG_NS = "http://www.w3.org/2000/svg";

const PIE_DEFAULTS = Object.freeze({
  minPressure: 0.65,
  maxPressure: 0.95,
  slowMs: 400,
  fastMs: 150,
  holdDelayMs: 350,
  loadDeadZonePx: 12,
  holdDeadZonePx: 4.8,
  menuDeadZonePx: 34
});
const PAUSE_GRACE_MS = 140;
const CLOSE_MS = 220;

const INNER_RADIUS = 30;
const OUTER_RADIUS = 91;
const LABEL_RADIUS = 61;
const SECTOR_GAP_DEG = 5.5;
const RESET_INNER_RADIUS = OUTER_RADIUS + 6;
const RESET_COMPACT_RADIUS = RESET_INNER_RADIUS + 24;
const RESET_EXPANDED_RADIUS = RESET_INNER_RADIUS + 49;
const RESET_LABEL_RADIUS = (RESET_INNER_RADIUS + RESET_EXPANDED_RADIUS) / 2;
// The existing 220 px circle uses a 224-unit viewBox. Keep its geometry and
// directional selection intact, but match the new bounded badges to pixels.
const SVG_SCALE = 220 / 224;
const POINTER_RADIUS = (OUTER_RADIUS - 6) * SVG_SCALE;
const RESET_POINTER_RADIUS = (RESET_EXPANDED_RADIUS - 6) * SVG_SCALE;
// The compact envelope contains every point that can first hover the badge;
// expanding it therefore cannot displace the pointer at that same input point.
const RESET_COMPACT_POINTER_RADIUS = RESET_COMPACT_RADIUS * SVG_SCALE;
const RESET_BEVEL_DEG = 30;
const RESET_BEVEL_SIN = Math.sin(RESET_BEVEL_DEG * Math.PI / 180);
const SECTION_REARM_PX = 8;
// Windows tablet mappings can hide tip contact for the entire button hold.
// Confirm an all-buttons-up release only after the last button edge; hover must
// not move its selection. A separate watchdog bounds missing button releases.
const RELEASE_GRACE_MS = 140;
const RELEASE_HOLD_MS = 5000;

const SECTORS = [
  { id: "top", label: "Трансформация", toolId: "transform", angle: -90, tone: 1 },
  { id: "upper-right", label: "Ножницы", toolId: "scissors", angle: -30, tone: 2 },
  { id: "lower-right", label: "Скрепка", toolId: "paperclip", angle: 30, tone: 3 },
  { id: "bottom", label: "Раздвинуть", toolId: "spacing", angle: 90, tone: 1 },
  { id: "lower-left", label: "Текстовыделитель", labelLines: ["Тексто-", "выделитель"], penId: "highlighter-pen", angle: 150, tone: 3 },
  { id: "upper-left", label: "Перо комментариев", labelLines: ["Перо", "комментариев"], penId: "comment-pen", angle: 210, tone: 2 }
];
const SETTINGS_ITEMS = {
  top: { settingId: "width", label: "Ширина" },
  "upper-right": { settingId: "smoothing", label: "Сглаживание" },
  "lower-right": { settingId: "color", label: "Цвет" },
  bottom: { settingId: "penType", label: "Вид пера" },
  "upper-left": { penId: "accent-pen", label: "Акцентная ручка", labelLines: ["Акцентная", "ручка"] },
  "lower-left": { settingId: "pen-slot-5", label: "Резерв", labelLines: ["Резерв", "Скоро"], reserved: true }
};
const SETTINGS_SECTORS = SECTORS.map(sector => Object.freeze({
  id: sector.id, angle: sector.angle, tone: sector.tone,
  ...SETTINGS_ITEMS[sector.id]
}));
// Both pages share these independent targets; a reset never inherits the tool
// or setting action of the sector in front of it. Paths are prepared off input.
const RESET_TARGETS = SETTINGS_SECTORS.filter(sector => PEN_RESET_FIELDS.includes(sector.settingId)).map(sector => Object.freeze({
  id: `reset-${sector.settingId}`, resetId: sector.settingId, sectorId: sector.id,
  label: sector.label, angle: sector.angle,
  compactPath: sectorPath(sector.angle, RESET_INNER_RADIUS, RESET_COMPACT_RADIUS),
  expandedPath: sectorPath(sector.angle, RESET_INNER_RADIUS, RESET_EXPANDED_RADIUS)
}));
const RESET_BY_SECTOR = new Map(RESET_TARGETS.map(target => [target.sectorId, target]));
const RESET_NEIGHBORS = new Map(RESET_TARGETS.map(target => {
  const index = SECTORS.findIndex(sector => sector.id === target.sectorId);
  return [target.resetId, [-1, 1].map(direction => RESET_BY_SECTOR.get(SECTORS[(index + direction + SECTORS.length) % SECTORS.length].id)?.resetId)];
}));

function customReset(target, settings) {
  return target.resetId === "color" ? !sameColor(settings.color, PEN_DEFAULTS.color)
    : settings[target.resetId] !== PEN_DEFAULTS[target.resetId];
}

function pieSectorForPen(sector, penId) {
  return (sector?.penId === "accent-pen" && penId === "accent-pen") || (sector?.penId === "comment-pen" && penId === "comment-pen") || (sector?.penId === "highlighter-pen" && penId === "highlighter-pen")
    ? { ...sector, label: "Основная ручка", labelLines: ["Основная", "ручка"], penId: "primary-pen" }
    : sector;
}

function pieAction(sector) {
  if (!sector || sector.reserved) return null;
  if (sector.resetId) return { kind: "reset", settingId: sector.resetId, id: sector.resetId };
  if (sector.penId) return { kind: "pen", penId: sector.penId, id: sector.penId };
  if (sector.settingId) return { kind: "setting", settingId: sector.settingId, id: sector.settingId };
  if (sector.toolId) return { kind: "tool", toolId: sector.toolId, id: sector.toolId };
  return null;
}

function settingSectorLabel(definition, settings) {
  const normalized = normalizePenSettings(settings);
  const detail = definition.settingId === "width" ? `${normalized.width} px` : definition.settingId === "smoothing" ? `${normalized.smoothing}%`
    : definition.settingId === "penType" ? normalized.penType === "handwriting" ? "Рукописное" : "Стандартное"
    : definition.settingId === "color" ? normalized.color ? colorLabel(normalized.color).replace(/ темы$/, "") : "Основной" : null;
  return detail ? { ...definition, labelLines: [definition.label, detail] } : definition;
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function pressureValue(value) {
  const pressure = Number(value);
  return Number.isFinite(pressure) ? clamp01(pressure) : 0;
}

function normalizePieSettings(input) {
  const settings = input || {};
  const minPressure = clampNumber(settings.minPressure, 0.05, 0.95, PIE_DEFAULTS.minPressure);
  const maxPressure = clampNumber(settings.maxPressure, minPressure + 0.01, 1, PIE_DEFAULTS.maxPressure);
  const slowMs = clampNumber(settings.slowMs, 50, 2000, PIE_DEFAULTS.slowMs);
  const fastMs = clampNumber(settings.fastMs, 20, 2000, PIE_DEFAULTS.fastMs);
  const holdDelayMs = clampNumber(settings.holdDelayMs, 0, 2000, PIE_DEFAULTS.holdDelayMs);
  const loadDeadZonePx = clampNumber(settings.loadDeadZonePx, 0, 100, PIE_DEFAULTS.loadDeadZonePx);
  const holdDeadZonePx = clampNumber(settings.holdDeadZonePx, 0, 100, PIE_DEFAULTS.holdDeadZonePx);
  const menuDeadZonePx = clampNumber(settings.menuDeadZonePx, 0, OUTER_RADIUS - 6, PIE_DEFAULTS.menuDeadZonePx);
  return {
    minPressure,
    maxPressure,
    slowMs,
    fastMs,
    holdDelayMs,
    loadDeadZonePx,
    holdDeadZonePx,
    menuDeadZonePx
  };
}

function durationForPressure(pressure, settings = PIE_DEFAULTS) {
  const t = clamp01((pressure - settings.minPressure) /
    Math.max(0.0001, settings.maxPressure - settings.minPressure));
  return settings.slowMs + (settings.fastMs - settings.slowMs) * t;
}

function polar(angleDeg, radius) {
  const angle = angleDeg * Math.PI / 180;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

function sectorPath(centerDeg, innerRadius, outerRadius) {
  const start = centerDeg - 30 + SECTOR_GAP_DEG;
  const end = centerDeg + 30 - SECTOR_GAP_DEG;
  const outerStart = polar(start, outerRadius);
  const outerEnd = polar(end, outerRadius);
  const innerStart = polar(start, innerRadius);
  const innerEnd = polar(end, innerRadius);
  return `M ${innerStart.x} ${innerStart.y} L ${outerStart.x} ${outerStart.y} ` +
    `A ${outerRadius} ${outerRadius} 0 0 1 ${outerEnd.x} ${outerEnd.y} ` +
    `L ${innerEnd.x} ${innerEnd.y} A ${innerRadius} ${innerRadius} 0 0 0 ${innerStart.x} ${innerStart.y} Z`;
}

function createSvgElement(doc, tag, attributes = {}) {
  const element = doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

class PressurePieMenu {
  constructor(container, options = {}) {
    this.container = container;
    this.doc = container.ownerDocument || document;
    this.win = this.doc.defaultView || window;
    this.onOpen = typeof options.onOpen === "function" ? options.onOpen : () => {};
    this.onPressure = typeof options.onPressure === "function" ? options.onPressure : () => {};
    this.getPenId = typeof options.getPenId === "function" ? options.getPenId : () => "primary-pen";
    this.onSectionChange = typeof options.onSectionChange === "function" ? options.onSectionChange : () => {};
    this.onRelease = typeof options.onRelease === "function" ? options.onRelease : () => {};
    this.getPenSettings = options.getPenSettings || (() => null);
    this.onSettingPreview = options.onSettingPreview || (() => {});
    this.motionQuery = this.win.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.sectionButton = new PieSectionButton(() => {
      if (this.pendingRelease) this.pendingRelease.taps++;
      else this.toggleSection();
    }, () => this.now());
    this.settings = normalizePieSettings(options.settings);
    this.pressureInput = new PenPressureInput(this.win, sample => {
      const result = this.moveSample(sample);
      this.onPressure(this.pressure, sample.source || "pointer");
      return result;
    }, () => this.cancel(), options.nativePressure, () => this.fallbackToPointerPressure());

    this.layer = this.doc.createElement("div");
    this.layer.className = "graphite-pie-layer";
    this.layer.setAttribute("aria-hidden", "true");
    this.doc.body.appendChild(this.layer);

    this.state = "idle";
    this.anchor = null;
    this.position = null;
    this.menuCenter = null;
    this.pressure = 0;
    this.progress = 0;
    this.belowSince = 0;
    this.tickId = null;
    this.lastTick = 0;
    this.closeTimer = null;
    this.completeTimer = null;
    this.holdTimer = null;
    this.holdAnchor = null;
    this.chargeEl = null;
    this.chargeRing = null;
    this.chargeLength = 0;
    this.menuEl = null;
    this.pageEl = null;
    this.section = "tools";
    this.sectionGuard = null;
    this.cancelSelection = false;
    this.pointerId = null;
    this.pendingRelease = null;
    this.releaseTimer = null;
    this.sectorEls = new Map();
    this.resetBadgeEls = new Map();
    this.pointerEl = null;
    this.activeSector = null;
    this.activeReset = null;
    this.resetNavigation = false;

    this.tick = this.tick.bind(this);
  }

  get isOpen() {
    return this.state === "open";
  }

  get isCharging() {
    return this.state === "charging";
  }

  get isActive() {
    return this.state === "armed" || this.state === "holding" ||
      this.state === "charging" || this.state === "open";
  }

  get stateName() {
    return this.state;
  }

  setSettings(settings) {
    this.settings = normalizePieSettings(settings);
  }

  point(sample) {
    return { x: Number(sample.clientX) || 0, y: Number(sample.clientY) || 0 };
  }

  distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  now() {
    return this.win.performance?.now?.() ?? Date.now();
  }

  arm(sample) {
    this.cancelPendingRelease();
    this.finishSectionTransition();
    if (!this.sectionButton.isHeld) this.sectionButton.reset();
    this.cancelClose();
    this.cancelTick();
    this.cancelComplete();
    this.cancelHoldTimer();
    this.hideCharge(true);
    this.state = "armed";
    this.section = "tools";
    this.sectionGuard = null;
    this.cancelSelection = false;
    this.pointerId = sample.pointerId ?? null;
    this.anchor = this.point(sample);
    this.position = { ...this.anchor };
    this.menuCenter = null;
    this.holdAnchor = null;
    this.pressure = pressureValue(sample.pressure);
    this.progress = 0;
    this.belowSince = 0;
    this.setActiveSector(null);
    this.pressureInput.start(sample);
    if (this.pressure >= this.settings.minPressure) this.startHolding();
  }

  move(sample) {
    if (this.pressureInput.pointerId !== null) return this.pressureInput.update(sample);
    return this.moveSample(sample);
  }

  moveSample(sample) {
    if (this.state === "idle" || this.state === "closing") return null;
    const point = this.point(sample);
    const pressure = pressureValue(sample.pressure);
    if (this.state === "armed") {
      if (this.distance(point, this.anchor) > this.settings.loadDeadZonePx) {
        this.resetPress();
        return { startInk: true };
      }
      this.position = point;
      this.pressure = pressure;
      if (pressure >= this.settings.minPressure) {
        this.startHolding();
        return { holding: true };
      }
      return {};
    }

    if (this.state === "holding") {
      if (this.distance(point, this.holdAnchor || this.anchor) > this.settings.holdDeadZonePx) {
        this.resetPress();
        return { startInk: true };
      }
      this.position = point;
      this.pressure = pressure;
      if (pressure < this.settings.minPressure) {
        this.cancelHolding();
        return {};
      }
      return { holding: true };
    }

    if (this.state === "charging") {
      if (this.distance(point, this.holdAnchor || this.anchor) > this.settings.loadDeadZonePx) {
        this.resetPress();
        return { startInk: true };
      }
      this.position = point;
      this.pressure = pressure;
      this.updateChargePosition();
      this.updatePressureState();
      this.ensureTick();
      return { charging: true };
    }

    if (this.state === "open") {
      this.position = point;
      const sector = this.hitTest(point, true);
      this.setActiveSector(sector);
      this.updatePointer(point);
      return { open: true, sector: sector && !sector.resetId ? sector.id : null, resetId: sector?.resetId || null };
    }

    return null;
  }

  updatePointerPressure(sample) {
    this.pressureInput.update(sample);
  }

  fallbackToPointerPressure() {
    if (!this.isActive || this.isOpen) return;
    this.cancelTick();
    this.cancelHoldTimer();
    this.hideCharge();
    this.state = "armed";
    this.holdAnchor = null;
    this.pressure = 0;
    this.progress = 0;
    this.belowSince = 0;
    this.onPressure(0, "pointer");
  }

  updatePressure(value) {
    if (this.state === "idle" || this.state === "closing" || this.state === "open") return;
    const pressure = pressureValue(value);
    this.pressure = pressure;

    if (this.state === "armed") {
      if (pressure >= this.settings.minPressure) this.startHolding();
      return;
    }

    if (this.state === "holding") {
      if (pressure < this.settings.minPressure) this.cancelHolding();
      return;
    }

    if (this.state === "charging") {
      this.updatePressureState();
      this.ensureTick();
    }
  }

  release(sample) {
    this.cancelPendingRelease();
    this.pressureInput.stop();
    const point = sample ? this.point(sample) : this.position;
    if (this.state === "open") {
      let sector = this.sectionButton.isHeld || this.cancelSelection ? null : this.hitTest(point);
      // Unlike a normal directional selection, a reset must first be hovered.
      // The release may leave an expanded badge, but cannot activate a new one.
      if (sector?.resetId && this.activeReset !== sector) sector = null;
      const section = this.section;
      this.closeMenu(sector);
      return { kind: "menu", section, selection: sector && !sector.reserved && !sector.settingId && !sector.resetId ? sector.id : null,
        settingId: sector && !sector.reserved ? sector.settingId || null : null,
        resetId: sector?.resetId || null,
        penId: sector && !sector.reserved ? sector.penId || null : null, action: pieAction(sector), item: sector };
    }
    if (this.state === "charging") {
      this.cancelTick();
      this.hideCharge();
      this.resetPress();
      return { kind: "charged", selection: null };
    }
    if (this.state === "holding") {
      this.resetPress();
      return { kind: "holding", selection: null };
    }
    if (this.state === "armed") {
      this.resetPress();
      return { kind: "armed", selection: null };
    }
    this.resetPress();
    return { kind: "idle", selection: null };
  }

  cancel() {
    this.onSettingPreview(null);
    this.cancelPendingRelease();
    this.sectionButton.cancel();
    this.pressureInput.stop();
    this.cancelTick();
    this.hideCharge();
    if (this.state === "open") {
      this.closeMenu(null);
      this.state = "closing";
      return;
    }
    this.resetPress();
  }

  destroy() {
    this.onSettingPreview(null);
    this.cancelPendingRelease();
    this.finishSectionTransition();
    this.sectionButton.reset();
    this.pressureInput.destroy();
    this.cancelTick();
    this.cancelComplete();
    this.cancelHoldTimer();
    if (this.closeTimer !== null) {
      this.win.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    this.layer.remove();
    this.chargeEl = null;
    this.chargeRing = null;
    this.menuEl = null;
    this.pageEl = null;
    this.pointerEl = null;
    this.sectorEls.clear();
    this.resetBadgeEls.clear();
    this.activeSector = this.activeReset = null;
    this.resetNavigation = false;
    this.state = "idle";
  }

  startHolding() {
    if (this.state !== "armed") return;
    this.cancelHoldTimer();
    this.state = "holding";
    this.holdAnchor = { ...(this.position || this.anchor) };
    this.progress = 0;
    this.holdTimer = this.win.setTimeout(() => {
      this.holdTimer = null;
      this.finishHolding();
    }, this.settings.holdDelayMs);
  }

  finishHolding() {
    if (this.state !== "holding") return;
    if (this.pressure < this.settings.minPressure) {
      this.cancelHolding();
      return;
    }
    this.startCharging();
  }

  cancelHolding() {
    this.cancelHoldTimer();
    this.holdAnchor = null;
    if (this.state === "holding") this.state = "armed";
    this.progress = 0;
  }

  cancelHoldTimer() {
    if (this.holdTimer !== null) {
      this.win.clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
  }

  startCharging() {
    if (this.state !== "holding") return;
    this.cancelComplete();
    this.state = "charging";
    this.progress = 0;
    this.belowSince = 0;
    this.buildCharge();
    this.chargeEl.classList.remove("is-complete", "is-paused");
    this.updateChargePosition();
    this.updateRing();
    void this.chargeEl.offsetWidth;
    this.chargeEl.classList.add("is-visible");
    this.ensureTick();
  }

  ensureTick() {
    if (this.tickId !== null) return;
    this.lastTick = 0;
    this.tickId = this.win.requestAnimationFrame(this.tick);
  }

  cancelTick() {
    if (this.tickId !== null) {
      this.win.cancelAnimationFrame(this.tickId);
      this.tickId = null;
    }
  }

  tick(now) {
    this.tickId = null;
    if (this.state !== "charging") return;

    if (!this.lastTick) this.lastTick = now;
    const delta = Math.min(64, Math.max(0, now - this.lastTick));
    this.lastTick = now;

    if (this.pressure < this.settings.minPressure) {
      if (!this.belowSince) this.belowSince = now;
      if (now - this.belowSince > PAUSE_GRACE_MS) {
        this.hideCharge();
        this.state = "armed";
        this.holdAnchor = null;
        this.progress = 0;
        return;
      }
    } else {
      this.belowSince = 0;
      this.progress = Math.min(1, this.progress + delta / durationForPressure(this.pressure, this.settings));
      this.updateRing();
      if (this.progress >= 1) {
        this.openMenu();
        return;
      }
    }

    this.tickId = this.win.requestAnimationFrame(this.tick);
  }

  updatePressureState() {
    if (this.pressure >= this.settings.minPressure) {
      this.belowSince = 0;
      this.chargeEl?.classList.remove("is-paused");
      return;
    }
    if (!this.belowSince) this.belowSince = this.now();
    this.chargeEl?.classList.add("is-paused");
  }

  openMenu() {
    this.pressureInput.stop();
    this.state = "open";
    this.cancelTick();
    this.progress = 1;
    this.updateRing();
    if (this.chargeEl) {
      this.chargeEl.classList.add("is-complete");
      this.cancelComplete();
      this.completeTimer = this.win.setTimeout(() => {
        this.completeTimer = null;
        this.chargeEl?.classList.remove("is-visible", "is-complete");
      }, 200);
    }
    const settings = normalizePenSettings(this.getPenSettings());
    const bounds = { left: -OUTER_RADIUS, right: OUTER_RADIUS, top: -OUTER_RADIUS, bottom: OUTER_RADIUS };
    for (const target of RESET_TARGETS) if (customReset(target, settings)) {
      const start = target.angle - 30 + SECTOR_GAP_DEG, end = target.angle + 30 - SECTOR_GAP_DEG;
      for (const angle of [start, end, ...[-90, 0, 90, 180].filter(angle => angle >= start && angle <= end)]) {
        const point = polar(angle, RESET_EXPANDED_RADIUS);
        bounds.left = Math.min(bounds.left, point.x); bounds.right = Math.max(bounds.right, point.x);
        bounds.top = Math.min(bounds.top, point.y); bounds.bottom = Math.max(bounds.bottom, point.y);
      }
    }
    const fit = (value, size, before, after) => !Number.isFinite(size) ? value : size < before + after ? size / 2 : Math.max(before, Math.min(size - after, value));
    this.menuCenter = { x: fit(this.position.x, this.win.innerWidth, 8 - bounds.left, bounds.right + 8),
      y: fit(this.position.y, this.win.innerHeight, 8 - bounds.top, bounds.bottom + 8) };
    this.resetNavigation = false;
    this.sectionGuard = this.distance(this.position, this.menuCenter) >= this.settings.menuDeadZonePx ? { ...this.position } : null;
    this.showMenu();
    this.onOpen();
  }

  resetPress() {
    this.cancelPendingRelease();
    this.sectionButton.cancel();
    this.finishSectionTransition();
    this.pressureInput.stop();
    this.cancelTick();
    this.cancelHoldTimer();
    this.hideCharge();
    this.state = "idle";
    this.anchor = null;
    this.position = null;
    this.menuCenter = null;
    this.holdAnchor = null;
    this.pressure = 0;
    this.progress = 0;
    this.belowSince = 0;
    this.setActiveSector(null);
    this.sectionGuard = null;
  }

  cancelClose() {
    if (this.closeTimer !== null) {
      this.win.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    this.menuEl?.classList.remove("is-closing");
    if (this.state === "closing") this.state = "idle";
  }

  cancelComplete() {
    if (this.completeTimer !== null) {
      this.win.clearTimeout(this.completeTimer);
      this.completeTimer = null;
    }
  }

  buildCharge() {
    if (this.chargeEl) return;
    const el = this.doc.createElement("div");
    el.className = "graphite-pie-charge";
    const svg = createSvgElement(this.doc, "svg", { viewBox: "-32 -32 64 64", "aria-hidden": "true" });
    svg.appendChild(createSvgElement(this.doc, "circle", { class: "graphite-pie-charge-track", r: 23 }));
    const ring = createSvgElement(this.doc, "circle", {
      class: "graphite-pie-charge-ring",
      r: 23,
      transform: "rotate(-90)"
    });
    this.chargeLength = 2 * Math.PI * 23;
    ring.style.strokeDasharray = String(this.chargeLength);
    ring.style.strokeDashoffset = String(this.chargeLength);
    svg.appendChild(ring);
    el.appendChild(svg);
    this.layer.appendChild(el);
    this.chargeEl = el;
    this.chargeRing = ring;
  }

  updateChargePosition() {
    if (!this.chargeEl || !this.position) return;
    this.chargeEl.style.left = `${this.position.x}px`;
    this.chargeEl.style.top = `${this.position.y}px`;
  }

  updateRing() {
    if (!this.chargeRing) return;
    this.chargeRing.style.strokeDashoffset = String(this.chargeLength * (1 - this.progress));
  }

  hideCharge(immediate = false) {
    if (!this.chargeEl) return;
    this.cancelComplete();
    this.chargeEl.classList.remove("is-visible", "is-paused", "is-complete");
    if (immediate) {
      this.chargeEl.style.opacity = "0";
      void this.chargeEl.offsetWidth;
      this.chargeEl.style.opacity = "";
    }
  }

  buildPage() {
    const page = createSvgElement(this.doc, "g", { class: "graphite-pie-page", "data-section": this.section });
    this.sectorEls.clear();
    this.resetBadgeEls.clear();
    const settings = normalizePenSettings(this.getPenSettings());
    const sectors = this.section === "settings" ? SETTINGS_SECTORS : SECTORS;
    sectors.forEach((definition) => {
      const sector = this.section === "tools" ? pieSectorForPen(definition, this.getPenId())
        : settingSectorLabel(pieSectorForPen(definition, this.getPenId()), settings);
      const group = createSvgElement(this.doc, "g", {
        class: `graphite-pie-sector tone-${sector.tone}`,
        "data-sector": sector.id,
        ...(sector.toolId ? { "data-tool": sector.toolId } : {}),
        ...(sector.penId ? { "data-pen": sector.penId } : {}),
        ...(sector.settingId ? { "data-setting": sector.settingId } : {}),
        ...(sector.reserved ? { "data-reserved": "true", "aria-disabled": "true" } : {})
      });
      group.appendChild(createSvgElement(this.doc, "path", { d: sectorPath(sector.angle, INNER_RADIUS, OUTER_RADIUS) }));
      const position = polar(sector.angle, LABEL_RADIUS);
      const label = createSvgElement(this.doc, "text", {
        class: "graphite-pie-label",
        x: position.x,
        y: position.y,
        ...(sector.id === "top" && sector.toolId ? { textLength: 68, lengthAdjust: "spacingAndGlyphs" } : {})
      });
      if (sector.labelLines) {
        label.setAttribute("aria-label", sector.reserved ? `${sector.label} — скоро` : sector.label);
        sector.labelLines.forEach((line, index) => {
          const span = createSvgElement(this.doc, "tspan", { x: position.x, y: position.y + (index - (sector.labelLines.length - 1) / 2) * 12 });
          if (sector.reserved && index > 0) span.setAttribute("class", "graphite-pie-label-detail");
          span.textContent = line;
          label.appendChild(span);
        });
      } else label.textContent = sector.label;
      group.appendChild(label);
      page.appendChild(group);
      this.sectorEls.set(sector.id, group);
    });
    for (const target of RESET_TARGETS) {
      const group = createSvgElement(this.doc, "g", { class: "graphite-pie-reset", "data-reset": target.resetId,
        "aria-label": `Сбросить: ${target.label}` });
      const shape = createSvgElement(this.doc, "path", { class: "graphite-pie-reset-shape", d: target.compactPath });
      shape.style.d = `path("${target.compactPath}")`;
      group.appendChild(shape);
      const cross = polar(target.angle, (RESET_INNER_RADIUS + RESET_COMPACT_RADIUS) / 2);
      group.appendChild(createSvgElement(this.doc, "path", { class: "graphite-pie-reset-cross",
        d: `M ${cross.x - 3} ${cross.y - 3} l 6 6 M ${cross.x + 3} ${cross.y - 3} l -6 6` }));
      const position = polar(target.angle, RESET_LABEL_RADIUS);
      const label = createSvgElement(this.doc, "text", { class: "graphite-pie-reset-label", x: position.x, y: position.y,
        ...(target.resetId === "smoothing" ? { textLength: 50, lengthAdjust: "spacingAndGlyphs" } : {}) });
      label.textContent = target.label; group.appendChild(label);
      const available = customReset(target, settings);
      group.style.display = available ? "" : "none"; group.setAttribute("aria-hidden", String(!available));
      page.appendChild(group);
      this.resetBadgeEls.set(target.resetId, { target, group, shape, available, wasAvailable: available });
    }
    return page;
  }

  buildMenu() {
    if (this.menuEl) return;
    const el = this.doc.createElement("div");
    el.className = "graphite-pie";
    el.setAttribute("aria-hidden", "true");
    const svg = createSvgElement(this.doc, "svg", { viewBox: "-112 -112 224 224", "aria-hidden": "true" });
    this.pageEl = this.buildPage();
    svg.appendChild(this.pageEl);

    const pointer = createSvgElement(this.doc, "g", { class: "graphite-pie-pointer" });
    pointer.appendChild(createSvgElement(this.doc, "circle", { class: "graphite-pie-pointer-ring", r: 8 }));
    pointer.appendChild(createSvgElement(this.doc, "circle", { class: "graphite-pie-pointer-dot", r: 3 }));
    svg.appendChild(pointer);
    this.pointerEl = pointer;

    el.appendChild(svg);
    this.layer.appendChild(el);
    this.menuEl = el;
  }

  showMenu() {
    this.buildMenu();
    this.finishSectionTransition();
    this.setActiveSector(null);
    this.resetNavigation = false;
    this.pageEl.remove();
    this.pageEl = this.buildPage();
    this.pointerEl.parentNode.insertBefore(this.pageEl, this.pointerEl);
    this.menuEl.setAttribute("data-section", this.section);
    this.cancelClose();
    this.menuEl.style.left = `${this.menuCenter.x}px`;
    this.menuEl.style.top = `${this.menuCenter.y}px`;
    this.menuEl.classList.remove("is-open", "is-closing");
    void this.menuEl.offsetWidth;
    this.menuEl.classList.add("is-open");
    this.setActiveSector(null);
    this.updatePointer(this.position);
  }

  closeMenu(sector) {
    this.cancelPendingRelease();
    this.sectionButton.cancel();
    this.finishSectionTransition();
    this.setActiveSector(sector);
    this.resetNavigation = false;
    if (!this.menuEl) {
      this.state = "idle";
      return;
    }
    this.state = "closing";
    this.menuEl.classList.remove("is-open");
    this.menuEl.classList.add("is-closing");
    if (this.closeTimer !== null) this.win.clearTimeout(this.closeTimer);
    this.closeTimer = this.win.setTimeout(() => {
      this.closeTimer = null;
      this.menuEl?.classList.remove("is-closing");
      if (this.state === "closing") this.state = "idle";
    }, CLOSE_MS);
  }

  hitTest(point, moving = false) {
    if (!this.menuCenter || !point) return null;
    const dx = point.x - this.menuCenter.x;
    const dy = point.y - this.menuCenter.y;
    if (this.sectionGuard) {
      if (Math.hypot(dx, dy) >= this.settings.menuDeadZonePx && this.distance(point, this.sectionGuard) < SECTION_REARM_PX) return null;
      this.sectionGuard = null;
    }
    const distance = Math.hypot(dx, dy);
    // Disarm only inside the base wall, where both envelopes contain the pen.
    // Clearing at a badge's inner radius would snap an inward bevel crossing.
    if (distance <= POINTER_RADIUS) this.resetNavigation = false;
    const degrees = Math.atan2(dy, dx) * 180 / Math.PI;
    // Selection and the visible pointer share one geometric wall. Beyond a
    // badge the pen stays against its outer arc instead of losing the target.
    const radius = Math.min(distance, this.pointerLimit(degrees));
    if (distance < this.settings.menuDeadZonePx) return null;
    let angle = degrees;
    if (angle < 0) angle += 360;
    const index = Math.floor(((angle + 120) % 360) / 60);
    const target = RESET_BY_SECTOR.get(SECTORS[index]?.id);
    const badge = target && this.resetBadgeEls.get(target.resetId);
    if (badge?.wasAvailable && distance > OUTER_RADIUS) {
      // A shared update may remove a badge during this contact. Its former
      // outer band must not suddenly expose an unrelated tool underneath.
      if (!badge.available) return null;
      const delta = Math.abs(((angle - target.angle + 540) % 360) - 180);
      // Once a compact badge has been entered, follow the expanded outer ring
      // across neighboring badges and its visual gutters. Only real motion
      // may activate a new reset; release still requires the hovered target.
      const hovered = this.activeReset === target || moving && this.resetNavigation;
      return radius >= RESET_INNER_RADIUS * SVG_SCALE && (hovered || distance <= RESET_COMPACT_RADIUS * SVG_SCALE) && delta <= 30 - SECTOR_GAP_DEG ? target : null;
    }
    return pieSectorForPen((this.section === "settings" ? SETTINGS_SECTORS : SECTORS)[index], this.getPenId()) || null;
  }

  pointerLimit(angle) {
    let limit = POINTER_RADIUS;
    for (const badge of this.resetBadgeEls.values()) {
      if (!badge.available) continue;
      const delta = ((angle - badge.target.angle + 540) % 360) - 180;
      const neighbors = RESET_NEIGHBORS.get(badge.target.resetId);
      // Adjacent badges share the outer arc, even through their visual gutter.
      // Only an ordinary neighbor receives a sloping return to the Pie circle.
      const adjacent = this.resetBadgeEls.get(neighbors[delta < 0 ? 0 : 1])?.available;
      const halfArc = adjacent ? 30 + SECTOR_GAP_DEG : 30 - SECTOR_GAP_DEG;
      const excess = Math.max(0, Math.abs(delta) - halfArc);
      if (excess >= RESET_BEVEL_DEG) continue;
      const outer = this.resetNavigation ? RESET_POINTER_RADIUS : RESET_COMPACT_POINTER_RADIUS;
      // Intersect the pointer ray with a straight bevel from the badge arc to
      // the base circle. Its endpoints and the shared arcs use client pixels.
      const bevel = excess === 0 ? outer : outer * POINTER_RADIUS * RESET_BEVEL_SIN /
        (POINTER_RADIUS * Math.sin((RESET_BEVEL_DEG - excess) * Math.PI / 180) + outer * Math.sin(excess * Math.PI / 180));
      limit = Math.max(limit, bevel);
    }
    return limit;
  }

  keyDown(event) {
    const down = this.sectionButton.spaceDown;
    const consumed = this.sectionButton.keyDown(event, this.isOpen);
    if (consumed && this.pendingRelease) {
      this.pendingRelease.button = true;
      this.pendingRelease.cancelSelection = true;
      if (!down && this.sectionButton.spaceDown) this.scheduleRelease();
    }
    return consumed;
  }
  keyUp(event) {
    const held = this.sectionButton.isHeld;
    const consumed = this.sectionButton.keyUp(event);
    if (consumed && held && !this.sectionButton.isHeld && this.pendingRelease) this.scheduleRelease();
    return consumed;
  }

  scheduleRelease(waitForButton = true) {
    if (this.releaseTimer !== null) this.win.clearTimeout(this.releaseTimer);
    const held = waitForButton && this.sectionButton.isHeld;
    this.releaseTimer = this.win.setTimeout(() => {
      if (held) this.sectionButton.reset({ preserveRelease: true });
      this.confirmRelease();
    }, held ? RELEASE_HOLD_MS : RELEASE_GRACE_MS);
  }

  cancelPendingRelease() {
    if (this.releaseTimer !== null) this.win.clearTimeout(this.releaseTimer);
    this.releaseTimer = null;
    this.pendingRelease = null;
  }

  confirmRelease() {
    const pending = this.pendingRelease;
    if (!pending) return;
    this.cancelPendingRelease();
    this.cancelSelection ||= pending.cancelSelection;
    // A queued Space tap without a renewed physical contact is a real lift,
    // not a page change. Its trailing key-up still belongs to this button.
    this.sectionButton.cancel();
    this.onRelease(this.release(pending.sample));
  }

  handleReleasePointer(event, releasePoint) {
    if (!this.isOpen || event.pointerType !== "pen") return false;
    const button = this.sectionButton;
    if (["pointerdown", "pointermove", "pointerrawupdate", "pointerup"].includes(event.type) &&
        button.isStalePointer(event)) { button.consume(event); return true; }
    const contactPacket = ["pointerdown", "pointermove", "pointerrawupdate"].includes(event.type);
    // Force can be zero or unavailable while the tip is still touching. A
    // reported tip-down/contact bit is sufficient to resume a mapped button's
    // interrupted DOM contact; barrel-only hover is not.
    const tipContact = event.type === "pointerdown" && event.button === 0 || (event.buttons & 1) !== 0 || event.pressure > 0;
    const barrel = (event.buttons & 2) !== 0 || event.button === 2;
    const pending = this.pendingRelease;
    if (pending) {
      if (event.type === "pointercancel" || (event.type === "pointerout" && event.relatedTarget === null) ||
          event.button === 5 || (event.buttons & 32) !== 0) {
        this.cancelPendingRelease();
        return false;
      }
      if (barrel) pending.button = pending.cancelSelection = true;
      if (contactPacket && tipContact) {
        if (pending.button) {
          const taps = pending.taps;
          // The driver interruption can hide real motion on either button edge.
          // The same pen's renewed tip contact, not proximity to its old point,
          // continues Pie. Select a queued page change at this current position.
          this.position = this.point(event);
          this.cancelPendingRelease();
          for (let i = 0; i < taps; i++) this.toggleSection();
          // The host consumes/re-captures this tip-down as the same Pie contact.
          return false;
        }
        this.confirmRelease();
        return false;
      }
      if (contactPacket || event.type === "pointerup" || event.type === "lostpointercapture") {
        if (barrel) {
          const held = button.isHeld;
          button.pointer(event, true);
          if (held !== button.isHeld) this.scheduleRelease();
        }
        button.rememberPointerTime(event);
        button.consume(event);
        return true;
      }
    }
    const recent = button.lastCommit && this.now() - button.lastCommit.at <= RELEASE_GRACE_MS;
    const lostAfterButton = event.type === "lostpointercapture" && !button.captureTail && (button.isHeld || recent);
    if ((event.type === "pointerup" && event.button === 0 || lostAfterButton) &&
        event.buttons === 0 && event.pressure === 0) {
      const point = this.point(releasePoint);
      this.pendingRelease = { sample: { clientX: point.x, clientY: point.y, pressure: 0 },
        button: button.isHeld || Boolean(recent), taps: 0,
        cancelSelection: this.cancelSelection || button.isHeld || event.type === "lostpointercapture" };
      button.rememberPointerTime(event);
      // Native all-buttons-up without a mapping still confirms a simultaneous
      // physical lift. A later mapped/native press may extend this short grace.
      this.scheduleRelease(button.spaceDown);
      button.consume(event);
      return true;
    }
    return false;
  }

  handleButtonPointer(event, releasePoint = event) {
    if (event.pointerId !== this.pointerId) {
      if (this.isOpen || (!this.sectionButton.isHeld && !this.sectionButton.nativeSeen) || event.pointerType !== "pen") return false;
      this.pointerId = event.pointerId;
    }
    if (this.handleReleasePointer(event, releasePoint)) return true;
    if (!this.isOpen && !this.sectionButton.isHeld && !this.sectionButton.nativeSeen) return false;
    const held = this.sectionButton.isHeld;
    const consumed = this.sectionButton.pointer(event, this.isOpen);
    if (!consumed && this.isOpen && event.type === "pointerup" && this.sectionButton.isTipUp(event) && held) this.cancelSelection = true;
    return consumed;
  }

  finishSectionTransition() { if (this.menuEl) finishMenuPageTransition(this.menuEl); }

  toggleSection() {
    if (!this.isOpen) return false;
    this.finishSectionTransition();
    this.setActiveSector(null);
    this.resetNavigation = false;
    const outgoing = this.pageEl, direction = this.section === "tools" ? 1 : -1;
    this.section = this.section === "tools" ? "settings" : "tools";
    this.pageEl = this.buildPage();
    outgoing.parentNode.insertBefore(this.pageEl, this.pointerEl);
    outgoing.setAttribute("aria-hidden", "true");
    this.menuEl.setAttribute("data-section", this.section);
    // Ordinary sectors follow the stationary pointer onto the new page. Keep
    // guards for an inset opening or a reset that still needs a fresh hover.
    const sector = this.hitTest(this.position);
    if (sector?.resetId) this.sectionGuard = { ...this.position };
    else this.setActiveSector(sector);
    // The pointer and anchor never rotate. Retiring an interrupted page also
    // retires its inert outgoing surface, using the selectors' shared timeline.
    playMenuPageTransition(this, this.menuEl, [
      { element: outgoing, keyframes: [{ opacity: 1, transform: "rotate(0deg) scale(1)" }, { opacity: 0, transform: `rotate(${-direction * 9}deg) scale(.94)` }] },
      { element: this.pageEl, keyframes: [{ opacity: 0, transform: `rotate(${direction * 9}deg) scale(.94)` }, { opacity: 1, transform: "rotate(0deg) scale(1)" }] }
    ], () => outgoing.remove());
    this.onSectionChange(this.section);
    return true;
  }

  setActiveSector(sector) {
    const reset = sector?.resetId ? sector : null;
    if (reset) sector = null;
    if (reset) this.resetNavigation = true;
    else if (this.state !== "open") this.resetNavigation = false;
    if (this.activeSector === sector && this.activeReset === reset) return;
    if (this.activeSector) this.sectorEls.get(this.activeSector.id)?.classList.remove("is-active");
    if (this.activeReset) this.setResetActive(this.activeReset, false);
    this.activeSector = sector;
    this.activeReset = reset;
    if (sector) this.sectorEls.get(sector.id)?.classList.add("is-active");
    if (reset) this.setResetActive(reset, true);
    this.onSettingPreview(this.section === "settings" && this.state === "open" ? sector : null, this.menuCenter);
  }

  setResetActive(target, active) {
    const badge = this.resetBadgeEls.get(target.resetId);
    if (!badge) return;
    badge.group.classList.toggle("is-active", active);
    const path = active ? target.expandedPath : target.compactPath;
    badge.shape.setAttribute("d", path); badge.shape.style.d = `path("${path}")`;
  }

  refreshPenSettings() {
    const settings = normalizePenSettings(this.getPenSettings());
    for (const badge of this.resetBadgeEls.values()) {
      const available = customReset(badge.target, settings);
      if (available === badge.available) continue;
      if (!available && this.activeReset === badge.target) {
        this.setActiveSector(null);
        this.resetNavigation = false;
        this.sectionGuard = this.position && { ...this.position };
      }
      badge.available = available; badge.group.style.display = available ? "" : "none";
      badge.wasAvailable ||= available;
      badge.group.setAttribute("aria-hidden", String(!available));
    }
    if (this.section === "settings") for (const definition of SETTINGS_SECTORS) {
      const sector = settingSectorLabel(definition, settings), label = this.sectorEls.get(definition.id)?.children[1];
      if (label?.children[1] && sector.labelLines) label.children[1].textContent = sector.labelLines[1];
    }
  }

  updatePointer(point) {
    if (!this.pointerEl || !this.menuCenter || !point) return;
    const dx = point.x - this.menuCenter.x;
    const dy = point.y - this.menuCenter.y;
    const distance = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;
    const radius = Math.min(distance, this.pointerLimit(angle));
    const svgRadius = radius / SVG_SCALE;
    const x = distance > 0 ? dx / distance * svgRadius : 0;
    const y = distance > 0 ? dy / distance * svgRadius : 0;
    this.pointerEl.setAttribute("transform", `translate(${x} ${y})`);
    this.pointerEl.classList.add("is-visible");
  }
}

module.exports = {
  PressurePieMenu,
  PIE_DEFAULTS,
  normalizePieSettings,
  PIE_SECTORS: SECTORS,
  PIE_SETTINGS_SECTORS: SETTINGS_SECTORS,
  pieAction,
  PIE_RELEASE_GRACE_MS: RELEASE_GRACE_MS,
  PIE_RELEASE_HOLD_MS: RELEASE_HOLD_MS,
  PIE_RESET_PREVIEW_GAP: RESET_COMPACT_RADIUS + 8,
  pieSectorForPen,
  pieDurationForPressure: durationForPressure
};
