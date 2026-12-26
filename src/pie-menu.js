const { tr, localized } = require("../engine/i18n");
const { PenPressureInput } = require("./pen-pressure");
const { PieSectionButton } = require("./pie-section-button");
const { PieMenuMotion } = require("./pie-menu-motion");
const { PieMenuEntry } = require("./pie-menu-entry");
const { PieMenuColors } = require("./pie-menu-colors");
const { createPieIcon } = require("./pie-menu-icons");
const { showNoti } = require("./noti");
const { normalizePenSettings, PEN_DEFAULTS, PEN_RESET_FIELDS } = require("./pen-settings");
const { colorLabel, sameColor } = require("../engine/color-values");
const { normalizePieLayout, layoutSectors } = require("./pie-layout");
const { FACTORY_DEFAULTS } = require("./default-preferences");
const { applyAppearanceCSS, normalizeAppearance } = require("./appearance");
const SVG_NS = "http://www.w3.org/2000/svg";

const PIE_DEFAULTS = FACTORY_DEFAULTS.pieMenu;
const PAUSE_GRACE_MS = 140;
const STALE_PRESSURE_MS = 80;
const COMPENSATION_MS = 200;
const EXIT_RATIO = .7;
const CLOSE_MS = 220;

const INNER_RADIUS = 34;
const OUTER_RADIUS = 102;
const SECTOR_GAP_DEG = 0;
const RESET_INNER_RADIUS = OUTER_RADIUS + 4;
const RESET_COMPACT_RADIUS = RESET_INNER_RADIUS + 24;
const RESET_EXPANDED_RADIUS = RESET_INNER_RADIUS + 49;
const RESET_LABEL_RADIUS = (RESET_INNER_RADIUS + RESET_EXPANDED_RADIUS) / 2;
// Keep the SVG/client conversion shared by paint, pointer walls and hit testing.
const SVG_SCALE = 220 / 224;
const POINTER_RADIUS = (OUTER_RADIUS - 6) * SVG_SCALE;
const RESET_POINTER_RADIUS = (RESET_EXPANDED_RADIUS - 6) * SVG_SCALE;
// The compact envelope contains every point that can first hover the badge;
// expanding it therefore cannot displace the pointer at that same input point.
const RESET_COMPACT_POINTER_RADIUS = RESET_COMPACT_RADIUS * SVG_SCALE;
const RESET_BEVEL_DEG = 30;
const RESET_BEVEL_SIN = Math.sin(RESET_BEVEL_DEG * Math.PI / 180);
const SECTION_REARM_PX = 8;
const RELEASE_GRACE_MS = 125;
// Opt-in driver recovery covers short driver gaps and replaced IDs.
// A missing button-up must not retain the canvas for the old five seconds.
const HUION_RELEASE_GRACE_MS = 400;
const RELEASE_HOLD_MS = 800;
const RECONTACT_PX = 12;
const HUION_EDGE_SETTLE_MS = 100;
const WEAK_RECONTACT_PRESSURE = .2;
const PIE_GEOMETRY = Object.freeze({ innerRadius: INNER_RADIUS, outerRadius: OUTER_RADIUS,
  scale: SVG_SCALE, resetInnerRadius: RESET_INNER_RADIUS, resetCompactRadius: RESET_COMPACT_RADIUS,
  resetExpandedRadius: RESET_EXPANDED_RADIUS, pointerRadius: POINTER_RADIUS });
let menuSequence = 0;

const SECTORS = layoutSectors(null,"tools");
const SETTINGS_SECTORS = layoutSectors(null,"settings");
// Both pages share these independent targets; a reset never inherits the tool
// or setting action of the sector in front of it. Paths are prepared off input.
const RESET_TARGETS = SETTINGS_SECTORS.filter(sector => PEN_RESET_FIELDS.includes(sector.settingId)).map(sector => Object.freeze({
  id: `reset-${sector.settingId}`, resetId: sector.settingId, sectorId: sector.id,
  get label(){return sector.label;}, get shortLabel(){return sector.shortLabel || sector.label;}, angle: sector.angle,
  compactPath: sectorPath(sector.angle, RESET_INNER_RADIUS, RESET_COMPACT_RADIUS),
  expandedPath: sectorPath(sector.angle, RESET_INNER_RADIUS, RESET_EXPANDED_RADIUS)
}));

function customReset(target, settings, defaults = PEN_DEFAULTS) {
  return target.resetId === "color" ? !sameColor(settings.color, defaults.color)
    : settings[target.resetId] !== defaults[target.resetId];
}

function pieSectorForPen(sector, penId) {
  return (sector?.penId === "accent-pen" && penId === "accent-pen") || (sector?.penId === "comment-pen" && penId === "comment-pen") || (sector?.penId === "highlighter-pen" && penId === "highlighter-pen")
    ? { ...sector, label: tr("Основная ручка", "Main pen"), shortLabel: tr("Основная", "Main"), icon: "pen-line", penId: "primary-pen" }
    : sector;
}

function pieAction(sector) {
  if (!sector || sector.reserved) return null;
  if (sector.actionId === "noti") return { kind: "noti", id: "noti" };
  if (sector.resetId) return { kind: "reset", settingId: sector.resetId, id: sector.resetId };
  if (sector.penId) return { kind: "pen", penId: sector.penId, id: sector.penId };
  if (sector.settingId) return { kind: "setting", settingId: sector.settingId, id: sector.settingId };
  if (sector.toolId) return { kind: "tool", toolId: sector.toolId, id: sector.toolId };
  return null;
}

// Short names fit inside the ring; the accessible description stays unabbreviated.
const sectorColors = localized(() => ({
  accent:tr("Акцент", "Accent"), red:tr("Красный", "Red"), orange:tr("Оранжевый", "Orange"),
  yellow:tr("Жёлтый", "Yellow"), green:tr("Зелёный", "Green"), cyan:tr("Бирюзовый", "Cyan"),
  blue:tr("Синий", "Blue"), purple:tr("Фиолетовый", "Purple"), pink:tr("Розовый", "Pink")
}));
const compactColors = localized(() => ({
  orange:tr("Оранж.", "Orange"), cyan:tr("Бирюз.", "Cyan"), purple:tr("Фиолет.", "Purple"),
  muted:tr("Приглуш.", "Muted"), faint:tr("Второст.", "Faint")
}));
function settingSectorLabel(definition, settings) {
  const normalized = normalizePenSettings(settings);
  const detail = definition.settingId === "width" ? `${normalized.width} px` : definition.settingId === "smoothing" ? `${normalized.smoothing}%`
    : definition.settingId === "penType" ? normalized.penType === "handwriting" ? tr("Рукописное", "Handwriting") : tr("Стандартное", "Standard")
    : definition.settingId === "color" ? normalized.color ? sectorColors()[normalized.color.role] || colorLabel(normalized.color) : tr("Основной", "Default") : null;
  const compact = definition.settingId === "color" ? compactColors()[normalized.color?.role] : null;
  return detail ? { ...definition, detail: compact || detail, description: detail } : definition;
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

// Automatic uses Pointer Events. An explicit Native selection keeps its
// pressure semantics even when the helper cannot start or disconnects.
function effectivePressureSource(saved) {
  return require('./features').nativePenPressure ? saved || FACTORY_DEFAULTS.pressureSource : 'pointer';
}
function supportsIntentHold(saved) {
  const mode=effectivePressureSource(saved);
  return mode === 'pointer' || mode === 'auto';
}

function normalizePieSettings(input) {
  const settings = input || {};
  const minPressure = clampNumber(settings.minPressure, 0.05, 0.95, PIE_DEFAULTS.minPressure);
  const intentMinPressure = clampNumber(settings.intentMinPressure ?? PIE_DEFAULTS.intentMinPressure, 0, minPressure, PIE_DEFAULTS.intentMinPressure);
  const maxPressure = clampNumber(settings.maxPressure, minPressure + 0.01, 1, PIE_DEFAULTS.maxPressure);
  const slowMs = clampNumber(settings.slowMs, 50, 2000, PIE_DEFAULTS.slowMs);
  const fastMs = clampNumber(settings.fastMs, 20, 2000, PIE_DEFAULTS.fastMs);
  const holdDelayMs = clampNumber(settings.holdDelayMs, 0, 2000, PIE_DEFAULTS.holdDelayMs);
  const loadDeadZonePx = clampNumber(settings.loadDeadZonePx, 0, 100, PIE_DEFAULTS.loadDeadZonePx);
  const holdDeadZonePx = clampNumber(settings.holdDeadZonePx, 0, 100, PIE_DEFAULTS.holdDeadZonePx);
  const menuDeadZonePx = clampNumber(settings.menuDeadZonePx, 0, OUTER_RADIUS - 6, PIE_DEFAULTS.menuDeadZonePx);
  return {
    minPressure,
    intentMinPressure,
    intentPacketLimit: Math.round(clampNumber(settings.intentPacketLimit, 0, 20, PIE_DEFAULTS.intentPacketLimit)),
    maxPressure,
    slowMs,
    fastMs,
    holdDelayMs,
    loadDeadZonePx,
    holdDeadZonePx,
    menuDeadZonePx,
    mousePressure: clampNumber(settings.mousePressure,.1,1,PIE_DEFAULTS.mousePressure),
    huionFix: settings.huionFix === true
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

function sectorPath(centerDeg, innerRadius, outerRadius, gap = SECTOR_GAP_DEG, halfAngle = 30) {
  const start = centerDeg - halfAngle + gap;
  const end = centerDeg + halfAngle - gap;
  const outerStart = polar(start, outerRadius);
  const outerEnd = polar(end, outerRadius);
  const innerStart = polar(start, innerRadius);
  const innerEnd = polar(end, innerRadius);
  return `M ${innerStart.x} ${innerStart.y} L ${outerStart.x} ${outerStart.y} ` +
    `A ${outerRadius} ${outerRadius} 0 0 1 ${outerEnd.x} ${outerEnd.y} ` +
    `L ${innerEnd.x} ${innerEnd.y} A ${innerRadius} ${innerRadius} 0 0 0 ${innerStart.x} ${innerStart.y} Z`;
}

function annulusPath(inner, outer) {
  return `M 0 ${-outer} A ${outer} ${outer} 0 1 1 0 ${outer} A ${outer} ${outer} 0 1 1 0 ${-outer} Z ` +
    `M 0 ${-inner} A ${inner} ${inner} 0 1 0 0 ${inner} A ${inner} ${inner} 0 1 0 0 ${-inner} Z`;
}


function dividerPath(angle, inner = INNER_RADIUS + 3.5, outer = OUTER_RADIUS) {
  const first = polar(angle, inner), last = polar(angle, outer);
  return `M ${first.x} ${first.y} L ${last.x} ${last.y}`;
}

function sectorRimPath(angle, radius = OUTER_RADIUS - .5, halfAngle = 30) {
  const first = polar(angle - halfAngle, radius), last = polar(angle + halfAngle, radius);
  return `M ${first.x} ${first.y} A ${radius} ${radius} 0 0 1 ${last.x} ${last.y}`;
}

function createSvgElement(doc, tag, attributes = {}) {
  const element = doc.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

function sectorIcon(doc, sector, setIcon, position) {
  const icon = createPieIcon(doc, sector, setIcon);
  const size = sector.icon === "noti" ? 44 : 19;
  if (sector.icon === "noti") icon.setAttribute("data-noti", "true");
  icon.setAttribute("width", size);
  icon.setAttribute("height", size);
  icon.setAttribute("x", position.x - size / 2);
  icon.setAttribute("y", position.y - size / 2);
  return icon;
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
    this.onReleasePending = typeof options.onReleasePending === "function" ? options.onReleasePending : () => {};
    this.onResume = typeof options.onResume === "function" ? options.onResume : () => {};
    this.onPresentationEnd = typeof options.onPresentationEnd === "function" ? options.onPresentationEnd : () => {};
    this.onHintChange = options.onHintChange;
    this.input = options.input || require('./input/input-profile').INPUT_DEFAULTS;
    this.getPenSettings = options.getPenSettings || (() => null);
    this.getPenDefaults = options.getPenDefaults || (() => PEN_DEFAULTS);
    this.setIcon = options.setIcon;
    this.geometry = PIE_GEOMETRY;
    this.onSettingPreview = options.onSettingPreview || (() => {});
    this.motionQuery = options.motionQuery||this.win.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.sectionButton = new PieSectionButton(() => {
      if (this.pendingRelease) this.pendingRelease.taps++;
      else this.toggleSection();
    }, () => this.now());
    this.settings = normalizePieSettings(options.settings);
    this.getPressureMode = options.getPressureMode;
    this.layout = normalizePieLayout(options.layout);
    this.pressureInput = new PenPressureInput(this.win, sample => {
      const result = this.moveSample(sample);
      this.lastPressureSource=sample.source||"pointer";
      this.onPressure(this.pressure, this.lastPressureSource);
      return result;
    }, () => this.cancel(), options.nativePressure, () => this.fallbackToPointerPressure());

    this.layer = this.doc.createElement("div");
    this.layer.className = "graphite-pie-layer";
    this.layer.setAttribute("aria-hidden", "true");
    (options.overlayHost || this.doc.body).appendChild(this.layer);
    this.setAppearance(options.appearance);
    this.appearanceMotion=()=>this.layer.classList.toggle("graphite-no-animations",!!this.motionQuery?.matches);
    this.motionQuery?.addEventListener?.("change",this.appearanceMotion);this.appearanceMotion();

    this.state = "idle";
    this.presentationEnded = true;
    this.anchor = null;
    this.position = null;
    this.menuCenter = null;
    this.pressure = 0;
    this.progress = 0;
    this.belowSince = 0;
    this.tickId = null;
    this.pointerFrame = null;
    this.lastTick = 0;
    this.closeTimer = null;
    this.completeTimer = null;
    this.holdTimer = null;
    this.holdAnchor = null;
    this.chargeEl = null;
    this.chargeRing = null;
    this.chargeLength = 0;
    this.menuEl = null;
    this.entryReveal = null;
    this.menuDefs = null;
    this.pageEl = null;
    this.pages = new Map();
    this.transitionLayers = [];
    this.motion = new PieMenuMotion(this);
    this.section = "tools";
    this.sectionGuard = null;
    this.cancelSelection = false;
    this.pointerId = null;
    this.pendingRelease = null;
    this.releaseTimer = null;
    this.releasePresentationTimer = null;
    this.sectorEls = new Map();
    this.sectorContentEls = new Map();
    this.labelEls = new Map();
    this.resetBadgeEls = new Map();
    this.pointerEl = null;
    this.activeSector = null;
    this.activeReset = null;
    this.resetNavigation = false;
    this.colors = new PieMenuColors(this);

    this.tick = this.tick.bind(this);
    // Prepare the reusable SVG pool off the pressure/entry frame when the
    // renderer is idle. buildMenu remains the synchronous fallback.
    this.prepareMenuId = this.win.requestIdleCallback?.(() => {
      this.prepareMenuId = null;
      this.buildMenu();
    }, { timeout: 1000 }) ?? null;
  }

  get isOpen() {
    return this.state === "open";
  }

  get isPresenting() {
    return this.isOpen && !this.presentationEnded;
  }

  get isCharging() {
    return this.state === "charging";
  }

  get isActive() {
    return !this.pendingRelease?.passive && (this.state === "armed" || this.state === "holding" ||
      this.state === "charging" || this.state === "open");
  }

  get stateName() {
    return this.state;
  }

  setSettings(settings) {
    const next = normalizePieSettings(settings);
    if (this.pendingRelease && (this.nextSettings || this.settings).huionFix !== next.huionFix) {
      this.pendingRelease.cancelSelection = true;
      this.sectionButton.reset({ preserveRelease: true });
      this.confirmRelease();
    }
    if (this.isActive || this.pendingRelease) { this.nextSettings = next; return; }
    this.settings = next; this.nextSettings = null;
  }

  setAppearance(appearance, options = {}) {
    this.appearance = normalizeAppearance(appearance);
    applyAppearanceCSS(this.layer, this.appearance);
    this.colors?.setAppearance(this.appearance, { ...options, immediate: options.immediate || !this.isPresenting });
  }

  sectors(section = this.section) { return layoutSectors(this.layout,section); }

  setLayout(layout) {
    const next = normalizePieLayout(layout);
    if (JSON.stringify(next) === JSON.stringify(this.layout)) {this.nextLayout=null;return;}
    this.nextLayout = next;
    if (!this.isActive && !this.pendingRelease) this.applyQueuedSettings();
  }

  applyQueuedSettings() {
    if (this.nextSettings) { this.settings = this.nextSettings; this.nextSettings = null; }
    if (!this.nextLayout) return;
    this.layout = this.nextLayout; this.nextLayout = null;
    this.cancelClose(); this.colors.finish(); this.motion.destroy();
    this.entryReveal?.destroy?.(); this.menuEl?.remove(); this.menuEl = null;
    this.pages.clear(); this.transitionLayers = [];
    this.sectorEls.clear(); this.sectorContentEls.clear(); this.labelEls.clear(); this.resetBadgeEls.clear();
    this.onLayoutApplied?.();
  }

  get releaseGraceMs() { return this.settings.huionFix ? HUION_RELEASE_GRACE_MS : RELEASE_GRACE_MS; }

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
    this.cancelPointerFrame();
    this.applyQueuedSettings();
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
    this.pointerType = sample.pointerType;
    this.timeHold = this.pointerType==='pen' && require('./input/input-profile').singleButton(this.input) &&
      (sample.buttons & 1) && !(sample.pressure>0);
    this.pressure = this.holdPressure(sample);
    this.lastPressureSource="pointer";
    this.intent = null;
    this.exitPressure = this.settings.minPressure;
    this.progress = 0;
    this.belowSince = 0;
    this.setActiveSector(null);
    const pointerHold = this.pointerType === 'pen' && supportsIntentHold(this.getPressureMode?.()) &&
      !this.pressureInput.nativeSource && !this.timeHold && this.settings.holdDelayMs > 0 && this.settings.intentPacketLimit > 0;
    if (pointerHold && (sample.isPrimary === false || sample.buttons === 0 || (sample.buttons & 34) ||
        sample.tip === false || sample.barrel || sample.eraser || sample.button > 0)) {
      this.resetPress();
      return;
    }
    if (pointerHold && (sample.buttons & 1) && sample.pointerId != null && Number.isFinite(sample.pressure) && sample.pressure >= 0) {
      this.intent = { samples: 0, readyAt: this.now() + this.settings.holdDelayMs, peak: this.pressure, weakened: false };
    }
    this.pressureInput.start(sample, { tipOnly: !!this.intent });
    this.updatePressure(this.pressure);
  }

  move(sample) {
    if (this.pressureInput.pointerId !== null) return this.pressureInput.update(sample);
    return this.moveSample(sample);
  }

  holdPressure(sample) {
    if (this.pointerType==='mouse') return this.settings.mousePressure;
    if (sample.pressure>0) this.timeHold=false;
    return this.timeHold ? this.settings.minPressure : pressureValue(sample.pressure);
  }

  moveSample(sample) {
    if (this.state === "idle" || this.state === "closing") return null;
    const point = this.point(sample);
    const pressure = this.holdPressure(sample);
    if (this.state === "armed" || this.state === "holding") {
      const radius = this.intent || this.state === 'holding' ? this.settings.holdDeadZonePx : this.settings.loadDeadZonePx;
      if (this.distance(point, this.holdAnchor || this.anchor) > radius) {
        this.resetPress();
        return { startInk: true };
      }
      this.position = point;
      this.updatePressure(pressure);
      return this.state === 'holding' ? { holding: true } : {};
    }

    if (this.state === "charging") {
      if (this.distance(point, this.holdAnchor || this.anchor) > this.settings.loadDeadZonePx) {
        this.resetPress();
        return { startInk: true };
      }
      this.position = point;
      this.updateChargePosition();
      this.updatePressure(pressure);
      return this.isCharging ? { charging: true } : {};
    }

    if (this.state === "open") {
      this.position = point;
      const sector = this.hitTest(point, true);
      this.setActiveSector(sector);
      // Hit testing, reset arming and release use every packet. Only the SVG
      // transform can wait for the last position before the next paint.
      if (this.pointerFrame === null) this.pointerFrame = this.win.requestAnimationFrame(() => {
        this.pointerFrame = null;
        this.updatePointer(this.position);
      });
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
    this.intent = null;
    this.exitPressure = this.settings.minPressure;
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

    // Count pointerdown and accepted readings, not DOM deliveries. Once the
    // stream is established, silence cannot re-enable compensation mid-stroke.
    if (this.intent && ++this.intent.samples > this.settings.intentPacketLimit) {
      this.intent = null;
      this.exitPressure = this.settings.minPressure;
      if (this.state === 'armed') this.cancelHoldTimer();
      if (this.isCharging && pressure < this.exitPressure) {
        this.cancelTick();
        this.hideCharge(true);
        this.state = 'armed';
        this.holdAnchor = null;
        this.progress = 0;
        this.belowSince = 0;
      }
    }

    if (this.state === "armed") {
      if (pressure >= this.settings.minPressure) this.startHolding();
      else if (this.intent) this.scheduleCompensation();
      return;
    }

    if (this.state === "holding") {
      if (pressure < this.exitPressure) this.cancelHolding();
      return;
    }

    if (this.state === "charging") {
      if (this.intent) {
        if (pressure < this.exitPressure) this.exitPressure = this.settings.minPressure;
        else if (pressure >= this.settings.minPressure) this.exitPressure = this.holdExitPressure(this.settings.minPressure);
      }
      this.updatePressureState();
      this.ensureTick();
    }
  }

  release(sample) {
    const passive = this.pendingRelease?.passive === true;
    this.cancelPendingRelease();
    this.pressureInput.stop();
    const point = sample ? this.point(sample) : this.position;
    if (this.state === "open") {
      let sector = this.sectionButton.isHeld || this.cancelSelection ? null : this.hitTest(point);
      // Unlike a normal directional selection, a reset must first be hovered.
      // The release may leave an expanded badge, but cannot activate a new one.
      if (sector?.resetId && this.activeReset !== sector) sector = null;
      if (passive && !sector?.reserved) sector = null;
      const section = this.section;
      const action = pieAction(sector);
      this.closeMenu(sector);
      if (action?.kind === "noti") {
        const origin = polar(sector.angle, (INNER_RADIUS + OUTER_RADIUS) / 2 * SVG_SCALE);
        this.dismissNoti?.();
        this.dismissNoti = showNoti(this, { x: this.menuCenter.x + origin.x, y: this.menuCenter.y + origin.y }, sector.angle);
      }
      return { kind: "menu", section, ...(passive ? { passive: true } : {}), selection: action?.kind === "pen" || action?.kind === "tool" ? sector.id : null,
        settingId: sector && !sector.reserved ? sector.settingId || null : null,
        resetId: sector?.resetId || null,
        penId: sector && !sector.reserved ? sector.penId || null : null, action, item: sector };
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
    if (this.pendingRelease?.passive) this.sectionButton.reset({ preserveRelease: true });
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
    this.cancelPointerFrame();
    this.dismissNoti?.();
    this.motionQuery?.removeEventListener?.("change",this.appearanceMotion);
    this.colors.destroy();
    if (this.prepareMenuId !== null) this.win.cancelIdleCallback(this.prepareMenuId);
    this.prepareMenuId = null;
    this.onSettingPreview(null);
    this.cancelPendingRelease();
    this.finishSectionTransition();
    this.motion.destroy();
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
    this.entryReveal = null;
    this.menuDefs = null;
    this.pageEl = null;
    this.pageLayer = null;
    this.trailLayer = null;
    this.pointerEl = null;
    this.sectorEls.clear();
    this.sectorContentEls.clear();
    this.labelEls.clear();
    this.resetBadgeEls.clear();
    this.pages.clear();
    this.transitionLayers = [];
    this.activeSector = this.activeReset = null;
    this.resetNavigation = false;
    this.state = "idle";
  }

  scheduleCompensation() {
    const intent = this.intent;
    this.cancelHoldTimer();
    // Tiny digitizer jitter is harmless. A measured retreat from the peak
    // vetoes compensation for this contact, even if the stream then freezes.
    intent.peak = Math.max(intent.peak, this.pressure);
    if (intent.peak - this.pressure >= .01 || (!this.pressure && intent.peak)) intent.weakened = true;
    const { minPressure, intentMinPressure } = this.settings;
    if (intent.weakened || this.pressure < intentMinPressure || intentMinPressure >= minPressure) return;

    // Solve the linear ramp for the last real reading. One wake-up, even
    // when Chromium sends no more packets. Every new sample renews freshness.
    const now = this.now();
    const rampStart = Math.max(intent.readyAt, now + STALE_PRESSURE_MS);
    const crossing = rampStart + COMPENSATION_MS * ((minPressure - this.pressure) / (minPressure - intentMinPressure));
    this.holdTimer = this.win.setTimeout(() => {
      this.holdTimer = null;
      if (this.intent !== intent || this.state !== 'armed' || this.pressureInput.pointerId !== this.pointerId) return;
      this.startHolding(true);
    }, Math.ceil(crossing - now));
  }

  holdExitPressure(threshold) {
    return this.intent ? Math.max(this.settings.intentMinPressure, threshold * EXIT_RATIO) : threshold;
  }

  startHolding(compensated = false) {
    if (this.state !== "armed") return;
    this.cancelHoldTimer();
    this.state = "holding";
    this.holdAnchor = { ...(this.intent ? this.anchor : this.position || this.anchor) };
    const threshold = compensated ? this.pressure : this.settings.minPressure;
    this.exitPressure = this.holdExitPressure(threshold);
    this.progress = 0;
    const delay = this.intent ? this.intent.readyAt - this.now() : this.settings.holdDelayMs;
    if (this.intent && delay <= 0) return this.finishHolding();
    this.holdTimer = this.win.setTimeout(() => {
      this.holdTimer = null;
      this.finishHolding();
    }, Math.ceil(delay));
  }

  finishHolding() {
    if (this.state !== "holding") return;
    if (this.pressure < this.exitPressure) {
      this.cancelHolding();
      return;
    }
    this.startCharging();
  }

  cancelHolding() {
    this.cancelHoldTimer();
    if (this.intent) this.intent.weakened = true;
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
    this.onHintChange?.();
    this.progress = 0;
    this.belowSince = 0;
    this.buildCharge();
    this.chargeEl.classList.remove("is-complete", "is-paused");
    this.updateChargePosition();
    this.updateRing();
    this.chargeEl.classList.remove("is-immediate");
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

    if (this.pressure < this.exitPressure) {
      if (!this.belowSince) this.belowSince = now;
      if (now - this.belowSince > PAUSE_GRACE_MS) {
        this.hideCharge();
        if (this.intent) this.intent.weakened = true;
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
    if (this.pressure >= this.exitPressure) {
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
    this.onHintChange?.();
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
    for (const target of RESET_TARGETS) if (customReset(target, settings, normalizePenSettings(this.getPenDefaults?.()))) {
      const start = target.angle - 30, end = target.angle + 30;
      for (const angle of [start, end, ...[-90, 0, 90, 180].filter(angle => angle >= start && angle <= end)]) {
        const point = polar(angle, RESET_EXPANDED_RADIUS);
        bounds.left = Math.min(bounds.left, point.x); bounds.right = Math.max(bounds.right, point.x);
        bounds.top = Math.min(bounds.top, point.y); bounds.bottom = Math.max(bounds.bottom, point.y);
      }
    }
    const fit = (value, size, before, after) => !Number.isFinite(size) ? value : size < before + after ? size / 2 : Math.max(before, Math.min(size - after, value));
    this.menuCenter = { x: fit(this.position.x, this.win.innerWidth, 8 - bounds.left * SVG_SCALE, bounds.right * SVG_SCALE + 8),
      y: fit(this.position.y, this.win.innerHeight, 8 - bounds.top * SVG_SCALE, bounds.bottom * SVG_SCALE + 8) };
    this.resetNavigation = false;
    this.sectionGuard = this.distance(this.position, this.menuCenter) >= this.settings.menuDeadZonePx ? { ...this.position } : null;
    this.showMenu();
    this.onOpen();
  }

  resetPress() {
    this.intent = null;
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
    if (this.isCharging) this.onHintChange?.();
    if (!this.chargeEl) return;
    this.cancelComplete();
    if (immediate) this.chargeEl.classList.add("is-immediate");
    this.chargeEl.classList.remove("is-visible", "is-paused", "is-complete");
  }

  buildPage(section) {
    const element = createSvgElement(this.doc, "g", { class: "graphite-pie-page", "data-section": section, "aria-hidden": "true" });
    const clip = createSvgElement(this.doc, "g", { "clip-path": `url(#${this.holeId})` });
    const ring = createSvgElement(this.doc, "g", { class: "graphite-pie-ring", id: `${this.holeId}-${section}-ring` });
    clip.appendChild(ring); element.appendChild(clip);
    const surfaces = createSvgElement(this.doc, "g"); ring.appendChild(surfaces);
    const page = { element, ring, section, innerRadius: INNER_RADIUS, revealRadius: OUTER_RADIUS + .5,
      slideDistance: OUTER_RADIUS - INNER_RADIUS + 8, petals: new Map(),
      sectorEls: new Map(), contentEls: new Map(), labelEls: new Map(), resetBadgeEls: new Map() };
    const settings = normalizePenSettings(this.getPenSettings());
    const sectors = this.sectors(section);
    sectors.forEach((definition) => {
      const sector = settingSectorLabel(pieSectorForPen(definition, this.getPenId()), settings);
      const group = createSvgElement(this.doc, "g", {
        class: `graphite-pie-sector tone-${sector.tone}`,
        "data-sector": sector.id,
        ...(sector.toolId ? { "data-tool": sector.toolId } : {}),
        ...(sector.settingId ? { "data-setting": sector.settingId } : {}),
        ...(sector.reserved ? { "data-reserved": "true", "aria-disabled": "true" } : {})
      });
      group.appendChild(createSvgElement(this.doc, "path", { class: "graphite-pie-sector-shape", d: sectorPath(sector.angle, INNER_RADIUS, OUTER_RADIUS,0,sector.halfAngle) }));
      const petal = createSvgElement(this.doc, "g", { class: "graphite-pie-petal" });
      const artwork = createSvgElement(this.doc, "g", { id: `${this.holeId}-${section}-${sector.id}-artwork` });
      petal.appendChild(artwork);
      const revealClip = createSvgElement(this.doc, "clipPath", { id: `${this.holeId}-${section}-${sector.id}`, clipPathUnits: "userSpaceOnUse" });
      const revealCircle = createSvgElement(this.doc, "circle", { class: "graphite-pie-reveal-circle", r: page.revealRadius });
      revealClip.appendChild(revealCircle); this.menuDefs.appendChild(revealClip);
      const sectorId = `${this.holeId}-${section}-${sector.id}-slot`;
      const sectorClip = createSvgElement(this.doc, "clipPath", { id: sectorId, clipPathUnits: "userSpaceOnUse" });
      const sectorClipPath=createSvgElement(this.doc,"path",{d:sectorPath(sector.angle,INNER_RADIUS,page.revealRadius,0,sector.halfAngle)});sectorClip.appendChild(sectorClipPath);
      this.menuDefs.appendChild(sectorClip);
      // The slot stays fixed while the entire leaf (including its icon) slides
      // out from behind the central hole. No moving mask replaces its artwork.
      const sectorSlot = createSvgElement(this.doc, "g", { "clip-path": `url(#${sectorId})` });
      const slot = createSvgElement(this.doc, "g", { "clip-path": `url(#${this.holeId}-${section}-${sector.id})` });
      artwork.appendChild(group); slot.appendChild(petal); sectorSlot.appendChild(slot); surfaces.appendChild(sectorSlot);
      const divider = createSvgElement(this.doc, "path", { class: "graphite-pie-separator", d: dividerPath(sector.angle - sector.halfAngle) });
      const collar=createSvgElement(this.doc,"path",{class:"graphite-pie-inner-collar",d:sectorPath(sector.angle,INNER_RADIUS,INNER_RADIUS+2,0,sector.halfAngle)});artwork.appendChild(collar);
      artwork.appendChild(divider);
      const rim = createSvgElement(this.doc, "path", { class: "graphite-pie-rim", d: sectorRimPath(sector.angle,OUTER_RADIUS-.5,sector.halfAngle) });
      artwork.appendChild(rim);
      const item = createSvgElement(this.doc, "g", { class: "graphite-pie-sector-content", "data-sector": sector.id,
        ...(sector.reserved ? { "data-reserved": "true" } : {}) });
      const position = polar(sector.angle,(INNER_RADIUS+OUTER_RADIUS)/2);
      const iconPosition = createSvgElement(this.doc, "g", { class: "graphite-pie-icon-position" });
      iconPosition.classList.toggle("is-noti", sector.icon === "noti");
      const icon = sectorIcon(this.doc, sector, this.setIcon, position);
      iconPosition.appendChild(icon); item.appendChild(iconPosition);
      const label = createSvgElement(this.doc, "text", {
        class: "graphite-pie-label", x: position.x, y: position.y + (sector.detail ? 6 : sector.id === "top" ? 8 : 11)
      });
      const detail = createSvgElement(this.doc, "text", { class: "graphite-pie-label-detail", x: position.x, y: position.y + 20 });
      item.appendChild(label); item.appendChild(detail);
      const content = createSvgElement(this.doc, "g", { class: "graphite-pie-petal-content" });
      content.appendChild(item); artwork.appendChild(content);
      // The normal outer rim is also the moving front: one identical stroke
      // travels with the artwork, with no brighter animation-only overlay.
      page.petals.set(sector.id, { element: petal, artwork, content, divider, rim, collar, sectorClipPath, revealCircle, sectorId, angle: sector.angle });
      page.sectorEls.set(sector.id, group); page.contentEls.set(sector.id, item);
      page.labelEls.set(sector.id, { label, detail, icon, iconPosition, item, iconId: sector.icon });
    });
    page.badges = createSvgElement(this.doc, "g", { class: "graphite-pie-resets" }); element.appendChild(page.badges);
    page.badgeArtwork = createSvgElement(this.doc, "g", { id: `${this.holeId}-${section}-resets` }); page.badges.appendChild(page.badgeArtwork);
    for (const target of RESET_TARGETS) {
      const group = createSvgElement(this.doc, "g", { class: "graphite-pie-reset", "data-reset": target.resetId,
        "aria-label": tr("Сбросить: {0}", "Reset {0}", target.label) });
      const shape = createSvgElement(this.doc, "path", { class: "graphite-pie-reset-shape", d: target.compactPath });
      shape.style.d = `path("${target.compactPath}")`;
      group.appendChild(shape);
      const iconPoint = polar(target.angle, (RESET_INNER_RADIUS + RESET_COMPACT_RADIUS) / 2);
      const resetIcon = createPieIcon(this.doc, { icon: "x" }, this.setIcon);
      resetIcon.setAttribute("class", "graphite-pie-icon graphite-pie-reset-icon");
      for (const [name, value] of Object.entries({ x: iconPoint.x - 8, y: iconPoint.y - 8, width: 16, height: 16 })) resetIcon.setAttribute(name, value);
      group.appendChild(resetIcon);
      const position = polar(target.angle, RESET_LABEL_RADIUS + (target.angle === -90 ? 0 : target.angle < 0 ? -2 : 2));
      const label = createSvgElement(this.doc, "text", { class: "graphite-pie-reset-label", x: position.x, y: position.y - 6 });
      label.textContent = tr("Сбросить", "Reset"); group.appendChild(label);
      const detail = createSvgElement(this.doc, "text", { class: "graphite-pie-reset-label graphite-pie-reset-detail", x: position.x, y: position.y + 7 });
      detail.textContent = target.shortLabel; group.appendChild(detail);
      const available = customReset(target, settings, normalizePenSettings(this.getPenDefaults?.()));
      group.setAttribute("aria-hidden", String(!available));
      page.badgeArtwork.appendChild(group);
      page.resetBadgeEls.set(target.resetId, { target, group, shape, available, wasAvailable: available });
    }
    this.refreshPage(page, settings);
    return page;
  }

  buildTransitionLayer(index) {
    const element = createSvgElement(this.doc, "g", { class: "graphite-pie-trail", "aria-hidden": "true" });
    const page = { element, section: null, slideDistance: OUTER_RADIUS - INNER_RADIUS + 8, petals: new Map(), animations: [] };
    for (const sector of this.sectors("tools")) {
      const sectorSlot = createSvgElement(this.doc, "g"), revealId = `${this.holeId}-trail-${index}-${sector.id}`;
      const revealClip = createSvgElement(this.doc, "clipPath", { id: revealId, clipPathUnits: "userSpaceOnUse" });
      const revealCircle = createSvgElement(this.doc, "circle", { class: "graphite-pie-reveal-circle", r: OUTER_RADIUS + .5 });
      revealClip.appendChild(revealCircle); this.menuDefs.appendChild(revealClip);
      const slot = createSvgElement(this.doc, "g", { "clip-path": `url(#${revealId})` });
      const petal = createSvgElement(this.doc, "g", { class: "graphite-pie-petal" });
      const content = createSvgElement(this.doc, "g", { class: "graphite-pie-petal-content" });
      const artwork = createSvgElement(this.doc, "use"); content.appendChild(artwork); petal.appendChild(content);
      slot.appendChild(petal); sectorSlot.appendChild(slot); element.appendChild(sectorSlot);
      page.petals.set(sector.id, { element: petal, artwork, content, revealCircle, sectorSlot, angle: sector.angle });
    }
    page.badges = createSvgElement(this.doc, "g", { class: "graphite-pie-resets" });
    page.badgeArtwork = createSvgElement(this.doc, "use"); page.badges.appendChild(page.badgeArtwork); element.appendChild(page.badges);
    return page;
  }

  refreshPage(page, settings = normalizePenSettings(this.getPenSettings())) {
    const sectors = this.sectors(page.section);
    for (const definition of sectors) {
      const sector = settingSectorLabel(pieSectorForPen(definition, this.getPenId()), settings);
      const entry = page.labelEls.get(sector.id), group = page.sectorEls.get(sector.id);
      const description = [sector.label, sector.description || sector.detail].filter(Boolean).join(" · ");
      group.setAttribute("aria-label", description); entry.item.setAttribute("aria-label", description);
      for (const element of [group, entry.item]) {
        if (sector.penId) element.setAttribute("data-pen", sector.penId); else element.removeAttribute("data-pen");
      }
      entry.label.textContent = sector.shortLabel || sector.label;
      entry.item.setAttribute("data-detail", String(Boolean(sector.detail)));
      entry.label.setAttribute("y", polar(sector.angle,(INNER_RADIUS+OUTER_RADIUS)/2).y + (sector.detail ? 6 : sector.id === "top" ? 8 : 11));
      entry.detail.textContent = sector.detail || "";
      if (sector.icon !== entry.iconId) {
        entry.iconPosition.classList.toggle("is-noti", sector.icon === "noti");
        const icon = sectorIcon(this.doc, sector, this.setIcon, polar(sector.angle,(INNER_RADIUS+OUTER_RADIUS)/2));
        entry.iconPosition.insertBefore(icon, entry.icon); entry.icon.remove(); entry.icon = icon; entry.iconId = sector.icon;
      }
    }
    for (const badge of page.resetBadgeEls.values()) {
      badge.available = customReset(badge.target, settings, normalizePenSettings(this.getPenDefaults?.())); badge.wasAvailable ||= badge.available;
      badge.group.setAttribute("aria-hidden", String(!badge.available));
    }
  }

  usePage(page) {
    this.pageEl = page.element;
    this.sectorEls = page.sectorEls; this.sectorContentEls = page.contentEls;
    this.labelEls = page.labelEls; this.resetBadgeEls = page.resetBadgeEls;
  }

  buildMenu() {
    if (this.prepareMenuId !== null) this.win.cancelIdleCallback(this.prepareMenuId);
    this.prepareMenuId = null;
    if (this.menuEl) return;
    const el = this.doc.createElement("div");
    el.className = "graphite-pie";
    el.setAttribute("aria-hidden", "true");
    const svg = createSvgElement(this.doc, "svg", { viewBox: "-112 -112 224 224", "aria-hidden": "true" });
    this.holeId = `graphite-pie-hole-${++menuSequence}`;
    const defs = createSvgElement(this.doc, "defs"), clip = createSvgElement(this.doc, "clipPath", { id: this.holeId, clipPathUnits: "userSpaceOnUse" });
    clip.appendChild(createSvgElement(this.doc, "path", { d: annulusPath(INNER_RADIUS, 240), "clip-rule": "evenodd" }));
    defs.appendChild(clip); this.menuDefs = defs;
    svg.appendChild(defs);
    const fixedClip = createSvgElement(this.doc, "g", { "clip-path": `url(#${this.holeId})` }); svg.appendChild(fixedClip);
    this.trailLayer = createSvgElement(this.doc, "g", { class: "graphite-pie-trails" }); fixedClip.appendChild(this.trailLayer);
    this.pageLayer = createSvgElement(this.doc, "g", { class: "graphite-pie-pages" }); fixedClip.appendChild(this.pageLayer);
    for (const section of ["settings", "tools"]) {
      const page = this.buildPage(section); this.pages.set(section, page); this.pageLayer.appendChild(page.element);
    }
    // Reuse lightweight SVG references when a new fan covers one still moving.
    // No page clones, artwork copies or input-time DOM allocation are needed.
    for (let i = 0; i < 32; i++) {
      const layer = this.buildTransitionLayer(i); this.transitionLayers.push(layer); this.trailLayer.appendChild(layer.element);
    }
    this.usePage(this.pages.get(this.section));
    this.motion.finish();

    const pointer = createPiePointer(this.doc);
    svg.appendChild(pointer);
    this.pointerEl = pointer;

    el.appendChild(svg);
    this.layer.appendChild(el);
    this.menuEl = el;
    this.entryReveal = new PieMenuEntry(this);
    this.colors.setAppearance(this.appearance, { immediate: true });
  }

  showMenu() {
    this.buildMenu();
    this.setActiveSector(null);
    this.resetNavigation = false;
    for (const page of this.pages.values()) {
      this.refreshPage(page);
      for (const badge of page.resetBadgeEls.values()) badge.wasAvailable = badge.available;
    }
    this.colors.setAppearance(this.appearance, { immediate: true });
    this.usePage(this.pages.get(this.section));
    this.motion.finish();
    this.menuEl.setAttribute("data-section", this.section);
    this.cancelClose();
    const scale = this.win.devicePixelRatio || 1;
    this.menuEl.style.left = `${Math.round((this.menuCenter.x - 110) * scale) / scale + 110}px`;
    this.menuEl.style.top = `${Math.round((this.menuCenter.y - 110) * scale) / scale + 110}px`;
    this.menuEl.classList.remove("is-open", "is-closing");
    this.menuEl.classList.add("is-open");
    this.presentationEnded = false;
    this.setActiveSector(null);
    this.updatePointer(this.position);
    this.motion.open();
  }

  closeMenu(sector) {
    this.cancelPointerFrame();
    this.onHintChange?.();
    this.colors.finish();
    this.cancelPendingRelease();
    this.sectionButton.cancel();
    this.finishSectionTransition();
    this.setActiveSector(sector);
    this.resetNavigation = false;
    if (!this.menuEl) {
      this.state = "idle";
      this.endPresentation();
      return;
    }
    this.state = "closing";
    this.menuEl.classList.remove("is-open");
    this.menuEl.classList.add("is-closing");
    this.endPresentation();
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
    const sectors = this.sectors(), step = 360/sectors.length;
    const index = Math.floor(((angle + 90 + step/2) % 360) / step);
    const target = RESET_TARGETS.find(item => Math.abs(((angle-item.angle+540)%360)-180) <= 30 + 1e-7);
    const badge = target && this.resetBadgeEls.get(target.resetId);
    if (badge?.wasAvailable && distance > OUTER_RADIUS * SVG_SCALE) {
      // A shared update may remove a badge during this contact. Its former
      // outer band must not suddenly expose an unrelated tool underneath.
      if (!badge.available) return null;
      const delta = Math.abs(((angle - target.angle + 540) % 360) - 180);
      // Once a compact badge has been entered, follow the expanded outer ring
      // across neighboring badges and its visual gutters. Only real motion
      // may activate a new reset; release still requires the hovered target.
      const hovered = this.activeReset === target || moving && this.resetNavigation;
      return radius >= RESET_INNER_RADIUS * SVG_SCALE && (hovered || distance <= RESET_COMPACT_RADIUS * SVG_SCALE) && delta < 30 - 1e-7 ? target : null;
    }
    const sector = pieSectorForPen(sectors[index], this.getPenId());
    return sector || null;
  }

  pointerLimit(angle) {
    let limit = POINTER_RADIUS;
    for (const badge of this.resetBadgeEls.values()) {
      if (!badge.available) continue;
      const delta = ((angle - badge.target.angle + 540) % 360) - 180;
      // Badge sides extend the selector's exact 60-degree boundaries. Taking
      // the outermost envelope also joins available neighbors without a dip.
      const excess = Math.max(0, Math.abs(delta) - 30);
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
    if (this.pendingRelease?.passive && (!require('./input/key-bindings').mapped(event,this.input.lower) || event.ctrlKey || event.metaKey ||
        event.altKey || event.shiftKey || event.isComposing || event.target?.isContentEditable ||
        /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || ""))) this.cancel();
    const down = this.sectionButton.keyHeld;
    const consumed = this.sectionButton.keyDown(event, this.isOpen && this.canAcceptReleaseButton(),this.input.lower);
    if (down !== this.sectionButton.keyHeld) this.onHintChange?.();
    if (consumed && this.pendingRelease) {
      this.pendingRelease.cancelSelection = true;
      if (!this.settings.huionFix) {
        if (!down) this.sectionButton.cancel();
        return true;
      }
      this.pendingRelease.button = true;
      if (!down && this.sectionButton.keyHeld) this.scheduleRelease();
    }
    return consumed;
  }
  keyUp(event) {
    const held = this.sectionButton.isHeld;
    const consumed = this.sectionButton.keyUp(event);
    if (held !== this.sectionButton.isHeld) this.onHintChange?.();
    if (consumed && held && !this.sectionButton.isHeld && this.pendingRelease && this.settings.huionFix) this.scheduleRelease();
    return consumed;
  }

  handleContextMenu(event) {
    if (!this.isOpen || event.pointerType !== "pen") return false;
    if (require('./input/input-profile').singleButton(this.input) || this.input.profile!=='huion' && !this.settings.huionFix) {
      this.sectionButton.consume(event);return true;
    }
    if (this.pendingRelease) {
      if (!this.settings.huionFix) { this.sectionButton.consume(event); return true; }
      // Windows also emits contextmenu for a pressure hold's real tip-up. It
      // can copy an associated button, but cannot create recovery or a new tap
      // in the absence of physical/mapped button evidence on this interruption.
      if (!this.canAcceptReleaseButton() || !this.pendingRelease.button) {
        this.sectionButton.consume(event); return true;
      }
      // contextmenu uses its own ID on Windows; associate by the frozen endpoint.
      if (this.distance(this.point(event), this.point(this.pendingRelease.sample)) > RECONTACT_PX) return false;
      this.pendingRelease.button = this.pendingRelease.cancelSelection = true;
      this.scheduleReleasePresentation();
    }
    return this.sectionButton.contextMenu(event, true);
  }

  canAcceptReleaseButton() {
    const pending = this.pendingRelease;
    return !this.settings.huionFix || !pending || this.now() < pending.deadline && !pending.hoverMoved && (!pending.passive || pending.presentationHeld);
  }

  isUnpairedSelection(pending) {
    return !pending.passive && !pending.button && !pending.taps && !this.sectionButton.isHeld &&
      !pending.cancelSelection && !pending.rangeLost;
  }

  scheduleRelease(waitForButton = true) {
    if (this.releaseTimer !== null) this.win.clearTimeout(this.releaseTimer);
    const pending = this.pendingRelease;
    if (!pending) return;
    const held = this.settings.huionFix && waitForButton && this.sectionButton.isHeld;
    const deadline = Math.min((pending.rangeLost && !pending.button ? pending.startedAt : this.now()) + this.releaseGraceMs,
      pending.startedAt + RELEASE_HOLD_MS);
    // A delayed key/barrel down promotes this short wait to full recovery.
    // Hover can only shorten it, never restart it from the latest packet.
    const at = this.isUnpairedSelection(pending) ? pending.startedAt + HUION_EDGE_SETTLE_MS
      : held ? pending.startedAt + RELEASE_HOLD_MS : deadline;
    pending.deadline = at;
    this.releaseTimer = this.win.setTimeout(() => this.confirmRelease(), Math.max(0, at - this.now()));
    this.scheduleReleasePresentation();
  }

  scheduleReleasePresentation() {
    const pending = this.pendingRelease;
    if (this.releasePresentationTimer !== null) this.win.clearTimeout(this.releasePresentationTimer);
    this.releasePresentationTimer = null;
    if (pending?.presentationHeld) {
      const visualAt = pending.button ? pending.deadline
        : Math.min(pending.deadline, pending.startedAt + HUION_EDGE_SETTLE_MS);
      this.releasePresentationTimer = this.win.setTimeout(() => this.endReleasePresentation(), Math.max(0, visualAt - this.now()));
    }
  }

  endReleasePresentation() {
    if (this.releasePresentationTimer !== null) this.win.clearTimeout(this.releasePresentationTimer);
    this.releasePresentationTimer = null;
    if (!this.pendingRelease?.presentationHeld) return;
    this.pendingRelease.presentationHeld = false;
    this.menuEl?.classList.remove("is-open");
    this.menuEl?.classList.add("is-closing");
    this.endPresentation();
  }

  endPresentation() {
    if (this.presentationEnded) return;
    this.colors.finish();
    this.presentationEnded = true;
    this.onPresentationEnd();
  }

  cancelPendingRelease({ resuming = false } = {}) {
    if (this.releaseTimer !== null) this.win.clearTimeout(this.releaseTimer);
    this.releaseTimer = null;
    if (!resuming) this.endReleasePresentation();
    if (this.releasePresentationTimer !== null) this.win.clearTimeout(this.releasePresentationTimer);
    this.releasePresentationTimer = null;
    this.pendingRelease = null;
  }

  confirmRelease() {
    const pending = this.pendingRelease;
    if (!pending) return;
    this.cancelSelection ||= pending.cancelSelection;
    if (this.sectionButton.isHeld) this.sectionButton.reset({ preserveRelease: true });
    // A queued key tap without a renewed physical contact is a real lift,
    // not a page change. Its trailing key-up still belongs to this button.
    this.sectionButton.cancel();
    this.onRelease(this.release(pending.sample));
  }

  canResumeRelease(event, changedPointer = false) {
    const pending = this.pendingRelease;
    if (!pending) return false;
    if (this.now() >= pending.deadline || pending.hoverMoved) return false;
    if (!this.settings.huionFix) {
      // Ordinary input only tolerates a short gap on a button already paired
      // with this tip contact. A later key cannot establish that association.
      return !changedPointer && pending.button && pending.stationary && this.now() - pending.startedAt <= RELEASE_GRACE_MS &&
        this.distance(this.point(event), this.point(pending.sample)) <= RECONTACT_PX;
    }
    // Once presentation ends, this ticket is terminal. No later contact or
    // delayed key/context packet can make an already hidden Pie reappear.
    if (pending.passive && !pending.presentationHeld) return false;
    // A real hover followed by a light new landing is an independent stroke.
    // Zero/unavailable force with an explicit contact bit remains valid input.
    if (!pending.taps && !this.sectionButton.isHeld && !pending.rangeLost && pending.hoverSince !== null &&
        this.now() - pending.hoverSince >= HUION_EDGE_SETTLE_MS &&
        event.pressure > 0 && event.pressure < WEAK_RECONTACT_PRESSURE) return false;
    if (changedPointer && !pending.rangeLost) return false;
    if (!pending.button) return false;
    if (!changedPointer) return true;
    // A replacement driver stream can begin at a displaced coordinate before
    // converging to the real pen position. Require
    // retirement, a button paired to this interruption and a bounded endpoint.
    const radius = pending.rangeLost ? RESET_EXPANDED_RADIUS * SVG_SCALE : RECONTACT_PX;
    return pending.stationary && this.distance(this.point(event), this.point(pending.sample)) <= radius;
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
      if (!this.canAcceptReleaseButton() && barrel) {
        // This is new input, not a page request for the hidden menu. Retire the
        // old ticket before the host routes the button to Pan/alternative input.
        pending.cancelSelection = true;
        this.confirmRelease();
        return false;
      }
      if (this.settings.huionFix && event.type === "pointerout" && event.relatedTarget === null && event.buttons === 0 &&
          event.pressure === 0 && pending.stationary) {
        // Retirement during a button edge can precede a new pointer ID. Keep
        // the original Huion recovery window, measured from tip-up.
        const unpaired = this.isUnpairedSelection(pending);
        pending.rangeLost = true;
        pending.cancelSelection = true;
        if (unpaired) this.scheduleRelease();
        button.consume(event);
        return true;
      }
      if (event.type === "pointercancel" || (event.type === "pointerout" && event.relatedTarget === null) ||
          event.button === 5 || (event.buttons & 32) !== 0) {
        if (pending.passive) this.cancel();
        else this.cancelPendingRelease();
        return false;
      }
      // An orphan button-up is only a trailing packet, not evidence of a new
      // physical press associated with this gap.
      if (this.settings.huionFix && ((event.buttons & 2) !== 0 || event.type === "pointerdown" && event.button === 2)) {
        pending.button = pending.cancelSelection = true;
      }
      if (contactPacket && tipContact) {
        if (this.canResumeRelease(event)) {
          const { taps, passive } = pending;
          // A completed press may still produce one release-edge gap. Consume
          // that association, rather than reusing its age on every quick lift.
          if (!button.isHeld && !taps && button.lastCommit) button.lastCommit.recoveryUsed = true;
          // The driver interruption can hide real motion on either button edge.
          // The same pen's renewed tip contact, not proximity to its old point,
          // continues Pie. Select a queued page change at this current position.
          this.position = this.point(event);
          this.cancelPendingRelease({ resuming: true });
          if (passive) {
            // Recovery restores the same DOM/timeline, without a fresh entry
            // animation, forced layout or a document/ink rendering pass.
            this.menuEl?.classList.remove("is-closing");
            this.menuEl?.classList.add("is-open");
            this.onResume();
          }
          for (let i = 0; i < taps; i++) this.toggleSection();
          // The host consumes/re-captures this tip-down as the same Pie contact.
          return false;
        }
        this.confirmRelease();
        return false;
      }
      if (contactPacket || event.type === "pointerup" || event.type === "lostpointercapture") {
        if (contactPacket && !tipContact && !barrel) {
          pending.hoverSince ??= this.now();
          if (this.distance(this.point(event), this.point(pending.sample)) > RECONTACT_PX) {
            pending.stationary = false;
            pending.hoverMoved = true;
            // Recovery is terminal here. Commit the frozen tip-up sector,
            // never the sector under the pen as it moves away in the air.
            if (this.isUnpairedSelection(pending)) {
              button.consume(event);
              this.confirmRelease();
              return true;
            }
            this.endReleasePresentation();
          }
        }
        if (barrel && this.settings.huionFix) {
          const held = button.isHeld;
          button.pointer(event, true);
          if (held !== button.isHeld) this.scheduleRelease();
        }
        button.rememberPointerTime(event);
        button.consume(event);
        return true;
      }
    }
    const recent = button.lastCommit && !button.lastCommit.recoveryUsed &&
      (button.lastCommit.sources.has("key") || button.lastCommit.sources.has("button")) &&
      this.now() - button.lastCommit.at <= RELEASE_GRACE_MS;
    const lostAfterButton = event.type === "lostpointercapture" && !button.captureTail && (button.isHeld || recent);
    if ((event.type === "pointerup" && event.button === 0 || lostAfterButton) &&
        event.buttons === 0 && event.pressure === 0) {
      const point = this.point(releasePoint);
      const sector = this.hitTest(point);
      const passive = !sector || sector.reserved || sector.resetId && this.activeReset !== sector;
      this.pendingRelease = { sample: { clientX: point.x, clientY: point.y, pressure: 0 }, startedAt: this.now(),
        button: button.isHeld || Boolean(recent), taps: 0,
        passive: Boolean(passive),
        presentationHeld: Boolean(passive && this.settings.huionFix),
        hoverSince: null, hoverMoved: false,
        stationary: this.distance(this.position || point, point) <= RECONTACT_PX, rangeLost: false,
        cancelSelection: this.cancelSelection || button.isHeld || event.type === "lostpointercapture" };
      button.rememberPointerTime(event);
      // Native all-buttons-up without a mapping still confirms a simultaneous
      // physical lift. A later mapped/native press may extend this short grace.
      this.scheduleRelease(button.keyHeld);
      if (passive) {
        // Relinquish contact/capture immediately. Huion presentation alone spans
        // the bounded driver gap (100ms without a current edge), not canvas input.
        this.setActiveSector(null);
        if (!this.pendingRelease.presentationHeld) {
          this.menuEl?.classList.remove("is-open");
          this.menuEl?.classList.add("is-closing");
          this.endPresentation();
        }
        this.onReleasePending();
      }
      button.consume(event);
      return true;
    }
    return false;
  }

  handleButtonPointer(event, releasePoint = event) {
    if (event.pointerId !== this.pointerId) {
      if (this.isOpen) {
        if (this.pendingRelease?.passive && event.pointerType === "pen" && event.isPrimary !== false && this.sectionButton.isStalePointer(event)) {
          this.sectionButton.consume(event);
          return true;
        }
        const contact = ["pointerdown", "pointermove", "pointerrawupdate"].includes(event.type) &&
          (event.type === "pointerdown" && event.button === 0 || (event.buttons & 1) !== 0 || event.pressure > 0);
        const pending = this.pendingRelease;
        const independentTip = pending && this.isUnpairedSelection(pending) && event.type === "pointerdown" &&
          event.button === 0 && !(event.buttons & 2);
        if ((pending?.passive || independentTip) && contact && event.pointerType === "pen" && event.isPrimary !== false &&
            !this.sectionButton.isStalePointer(event) && !this.canResumeRelease(event, true)) {
          // A new independent contact takes over immediately. The old timeout
          // must never clear its capture or publish a delayed selection.
          this.confirmRelease();
          return false;
        }
        if (!contact || event.pointerType !== "pen" || event.isPrimary === false || this.sectionButton.isStalePointer(event) ||
            !this.canResumeRelease(event, true)) return false;
      } else if ((!this.sectionButton.isHeld && !this.sectionButton.nativeSeen) || event.pointerType !== "pen") return false;
      this.pointerId = event.pointerId;
    }
    if (this.handleReleasePointer(event, releasePoint)) return true;
    if (!this.isOpen && !this.sectionButton.isHeld && !this.sectionButton.nativeSeen) return false;
    const held = this.sectionButton.isHeld;
    const consumed = this.sectionButton.pointer(event, this.isOpen);
    if (held !== this.sectionButton.isHeld) this.onHintChange?.();
    if (!consumed && this.isOpen && event.type === "pointerup" && this.sectionButton.isTipUp(event) && held) this.cancelSelection = true;
    return consumed;
  }

  finishSectionTransition() {
    // Ordinary pen strokes arm and reset Pie without opening it. Reordering
    // the hidden SVG pages here invalidates their styles on every stroke.
    // buildMenu and showMenu set the initial page explicitly.
    if (this.motion.segment) this.motion.finish();
  }

  toggleSection() {
    if (!this.isOpen) return false;
    const outgoing = this.pages.get(this.section);
    if (this.activeReset) this.setActiveSector(null);
    this.resetNavigation = false;
    this.section = this.section === "tools" ? "settings" : "tools";
    const incoming = this.pages.get(this.section); this.usePage(incoming);
    this.menuEl.setAttribute("data-section", this.section);
    // Ordinary sectors follow the stationary pointer onto the new page. Keep
    // guards for an inset opening or a reset that still needs a fresh hover.
    const sector = this.hitTest(this.position);
    if (sector?.resetId) this.sectionGuard = { ...this.position };
    this.setActiveSector(sector?.resetId ? null : sector);
    this.motion.play(incoming);
    this.colors.switchPage(outgoing);
    this.onSectionChange(this.section);
    this.onHintChange?.();
    return true;
  }

  setActiveSector(sector) {
    const reset = sector?.resetId ? sector : null;
    if (reset) sector = null;
    if (reset) this.resetNavigation = true;
    else if (this.state !== "open") this.resetNavigation = false;
    if (this.activeSector === sector && this.activeReset === reset) return;
    const previousId = this.activeSector?.id;
    this.colors.finishTweens();
    if (this.activeReset) this.setResetActive(this.activeReset, false);
    this.activeSector = sector;
    this.activeReset = reset;
    this.onHintChange?.();
    // Both artwork sources share the hovered direction. Their <use> trails
    // keep that highlight while being covered, and follow new hover normally.
    // Switching sections therefore never clears and reapplies the same hover.
    for (const page of this.pages.values()) {
      for (const elements of [page.sectorEls,page.contentEls]) {
        if (previousId !== sector?.id) elements.get(previousId)?.classList.remove('is-active');
        elements.get(sector?.id)?.classList.add('is-active');
      }
    }
    this.colors.setAppearance(this.appearance, { immediate: !this.isPresenting });
    if (reset) this.setResetActive(reset, true);
    this.onSettingPreview(sector?.settingId && this.state === "open" ? sector : null, this.menuCenter);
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
      const available = customReset(badge.target, settings, normalizePenSettings(this.getPenDefaults?.()));
      if (available === badge.available) continue;
      if (!available && this.activeReset === badge.target) {
        this.setActiveSector(null);
        this.resetNavigation = false;
        this.sectionGuard = this.position && { ...this.position };
      }
    }
    for (const page of this.pages.values()) this.refreshPage(page, settings);
    this.colors.setAppearance(this.appearance, { immediate: !this.isPresenting });
  }

  cancelPointerFrame() {
    if (this.pointerFrame === null) return;
    this.win.cancelAnimationFrame(this.pointerFrame);
    this.pointerFrame = null;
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

// Only artwork and its visual timeline are shared with the runtime. This view
// has no pressure input, dispatch, engine or document-backed pen.
function createPiePointer(doc) {
  const pointer=createSvgElement(doc,"g",{class:"graphite-pie-pointer"});
  for(const [part,r]of [["disc",7.5],["dot",3],["ring",8]])pointer.appendChild(createSvgElement(doc,"circle",{class:`graphite-pie-pointer-${part}`,r}));
  return pointer;
}
function createPieLayoutPreview(container,{layout,section="tools",setIcon,motionQuery,selected=0,pointer=false}={}) {
  const doc=container.ownerDocument,element=doc.createElement("div");
  element.className="graphite-pie graphite-layout-pie is-open";element.setAttribute("data-section",section);
  const svg=createSvgElement(doc,"svg",{viewBox:"-112 -112 224 224",role:"group","aria-label":tr("Секторы раскладки Pie", "Pie menu sectors")});
  const defs=createSvgElement(doc,"defs"),holeId=`graphite-pie-editor-${++menuSequence}`;
  const clip=createSvgElement(doc,"clipPath",{id:holeId,clipPathUnits:"userSpaceOnUse"});
  clip.appendChild(createSvgElement(doc,"path",{d:annulusPath(INNER_RADIUS,240),"clip-rule":"evenodd"}));defs.appendChild(clip);svg.appendChild(defs);
  const renderer={doc,win:doc.defaultView,setIcon,holeId,menuDefs:defs,motionQuery,section,smoothTrailExit:true,now:()=>doc.defaultView.performance.now(),getPenSettings:()=>PEN_DEFAULTS,getPenId:()=>"primary-pen",
    layout:normalizePieLayout(layout),pages:new Map(),transitionLayers:[],sectors:PressurePieMenu.prototype.sectors,refreshPage:PressurePieMenu.prototype.refreshPage};
  renderer.trailLayer=createSvgElement(doc,"g",{class:"graphite-pie-trails"});svg.appendChild(renderer.trailLayer);
  renderer.pageLayer=createSvgElement(doc,"g",{class:"graphite-pie-pages"});svg.appendChild(renderer.pageLayer);
  for(const name of ["tools","settings"]){const page=PressurePieMenu.prototype.buildPage.call(renderer,name);renderer.pages.set(name,page);renderer.pageLayer.appendChild(page.element);}
  for(let i=0;i<8;i++){const layer=PressurePieMenu.prototype.buildTransitionLayer.call(renderer,i);renderer.transitionLayers.push(layer);renderer.trailLayer.appendChild(layer.element);}
  const motion=renderer.motion=new PieMenuMotion(renderer);motion.finish();
  if(pointer){const cursor=createPiePointer(doc);cursor.classList.add("is-visible");svg.appendChild(cursor);renderer.pointerEl=cursor;}
  element.appendChild(svg);container.appendChild(element);
  const preview={element,svg,slots:[],contents:[],renderer,motion};
  let appearance;
  const colors=new PieMenuColors(renderer),setAppearance=(raw,options)=>{appearance=raw;colors.setAppearance(raw,options);};
  const select=index=>{if(selected!==index)colors.finishTweens();selected=index;for(const [i,slot]of preview.slots.entries()){slot.setAttribute("aria-pressed",String(i===index));slot.classList.toggle("is-active",i===index);}
    for(const [i,content]of preview.contents.entries())content.classList.toggle("is-active",i===index);if(appearance)setAppearance(appearance);};
  const update=(layout,index=selected,nextSection=renderer.section)=>{
    const outgoing=renderer.pages.get(renderer.section),changed=renderer.section!==nextSection;renderer.layout=normalizePieLayout(layout);renderer.section=nextSection;element.setAttribute("data-section",nextSection);
    for(const [name,page]of renderer.pages){
      renderer.refreshPage(page);const active=name===nextSection;page.element.setAttribute("aria-hidden",String(!active));
      renderer.sectors(name).forEach((sector,i)=>{
        const slot=page.sectorEls.get(sector.id),content=page.contentEls.get(sector.id);
        slot.setAttribute("role","button");slot.setAttribute("tabindex",active?"0":"-1");slot.removeAttribute("aria-disabled");
        for(const node of [slot,content]){if(sector.reserved)node.setAttribute("data-reserved","true");else node.removeAttribute("data-reserved");}
        for(const [key,value]of [["data-tool",sector.toolId],["data-setting",sector.settingId]]){if(value)slot.setAttribute(key,value);else slot.removeAttribute(key);}
        slot.setAttribute("aria-label",tr("Слот {0}: {1}", "Slot {0}: {1}", i+1, sector.reserved?tr("Пусто", "Empty"):sector.label));
      });
    }
    const page=renderer.pages.get(nextSection);preview.page=page;preview.slots=[...page.sectorEls.values()];preview.contents=[...page.contentEls.values()];select(index);
    if(appearance)setAppearance(appearance);
    if(changed){motion.play(page);colors.switchPage(outgoing);}
  };
  const finishCount=()=>require("./menu-motion").finishMenuPageTransition(element);
  const transitionCount=previous=>{
    finishCount();if(motionQuery?.matches||!element.animate)return;
    const prior=previous.renderer.sectors(previous.renderer.section),next=renderer.sectors(renderer.section),effects=[],page=preview.page;
    // Chromium does not implement inert on SVGElement. Keep the retired SVG
    // inside its inert HTML surface so its old slots cannot receive focus.
    const snapshot=require("./menu-motion").cloneMenuSurface(previous.element),old=snapshot.element;
    old.style.transform="";
    element.prepend(old);snapshot.restoreScroll();
    effects.push({element:old,keyframes:[{opacity:1},{opacity:0,offset:.85},{opacity:0}]});
    for(const sector of next){
      const from=prior.find(item=>item.id===sector.id)||{angle:sector.angle,halfAngle:0},petal=page.petals.get(sector.id),slot=page.sectorEls.get(sector.id);
      for(const [node,path]of [[slot.querySelector("path"),(a,h)=>sectorPath(a,INNER_RADIUS,OUTER_RADIUS,0,h)],[petal.sectorClipPath,(a,h)=>sectorPath(a,INNER_RADIUS,page.revealRadius,0,h)],[petal.collar,(a,h)=>sectorPath(a,INNER_RADIUS,INNER_RADIUS+2,0,h)],[petal.divider,(a,h)=>dividerPath(a-h)],[petal.rim,(a,h)=>sectorRimPath(a,OUTER_RADIUS-.5,h)]]){
        effects.push({element:node,keyframes:[{d:`path("${path(from.angle,from.halfAngle)}")`},{d:`path("${path(sector.angle,sector.halfAngle)}")`}]});
      }
      const start=polar(from.angle,68),end=polar(sector.angle,68);
      effects.push({element:page.contentEls.get(sector.id),keyframes:[{translate:`${start.x-end.x}px ${start.y-end.y}px`,opacity:from.halfAngle?1:0},{translate:"0px 0px",opacity:1}]});
    }
    require("./menu-motion").playMenuPageTransition(renderer,element,effects,()=>old.remove());
  };
  Object.assign(preview,{select,update,setAppearance,transitionCount,finish:()=>colors.finish(),finishMotion:()=>{colors.finish();finishCount();motion.finish();},destroy:()=>{colors.destroy();finishCount();motion.destroy();element.remove();}});
  update(layout,selected);return preview;
}

module.exports = {
  createPieLayoutPreview,
  PressurePieMenu,
  PIE_DEFAULTS,
  PIE_GEOMETRY,
  supportsIntentHold,
  effectivePressureSource,
  normalizePieSettings,
  PIE_SECTORS: SECTORS,
  PIE_SETTINGS_SECTORS: SETTINGS_SECTORS,
  pieAction,
  PIE_RELEASE_GRACE_MS: RELEASE_GRACE_MS,
  PIE_HUION_RELEASE_GRACE_MS: HUION_RELEASE_GRACE_MS,
  PIE_RELEASE_HOLD_MS: RELEASE_HOLD_MS,
  PIE_RESET_PREVIEW_GAP: RESET_COMPACT_RADIUS + 8,
  pieSectorForPen,
  pieDurationForPressure: durationForPressure
};
