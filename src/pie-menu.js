const { PenPressureInput } = require("./pen-pressure");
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

const SECTORS = [
  { id: "top", label: "Трансформация", toolId: "transform", angle: -90, tone: 1 },
  { id: "upper-right", label: "Ножницы", toolId: "scissors", angle: -30, tone: 2 },
  { id: "lower-right", label: "Скрепка", toolId: "paperclip", angle: 30, tone: 3 },
  { id: "bottom", label: "Раздвинуть", toolId: "spacing", angle: 90, tone: 1 },
  { id: "lower-left", label: "Акцентная ручка", labelLines: ["Акцентная", "ручка"], penId: "accent-pen", angle: 150, tone: 3 },
  { id: "upper-left", label: "Перо комментариев", labelLines: ["Перо", "комментариев"], penId: "comment-pen", angle: 210, tone: 2 }
];

function pieSectorForPen(sector, penId) {
  return (sector?.penId === "accent-pen" && penId === "accent-pen") || (sector?.penId === "comment-pen" && penId === "comment-pen")
    ? { ...sector, label: "Основная ручка", labelLines: ["Основная", "ручка"], penId: "primary-pen" }
    : sector;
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
    this.sectorEls = new Map();
    this.pointerEl = null;
    this.activeSector = null;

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
    this.cancelClose();
    this.cancelTick();
    this.cancelComplete();
    this.cancelHoldTimer();
    this.hideCharge(true);
    this.state = "armed";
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
      const sector = this.hitTest(point);
      this.setActiveSector(sector);
      this.updatePointer(point);
      return { open: true, sector: sector ? sector.id : null };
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
    this.pressureInput.stop();
    const point = sample ? this.point(sample) : this.position;
    if (this.state === "open") {
      const sector = this.hitTest(point);
      this.closeMenu(sector);
      return { kind: "menu", selection: sector ? sector.id : null };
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
    this.pointerEl = null;
    this.sectorEls.clear();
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
    this.menuCenter = { ...this.position };
    this.showMenu();
    this.onOpen();
  }

  resetPress() {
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

  buildMenu() {
    if (this.menuEl) return;
    const el = this.doc.createElement("div");
    el.className = "graphite-pie";
    el.setAttribute("aria-hidden", "true");
    const svg = createSvgElement(this.doc, "svg", { viewBox: "-112 -112 224 224", "aria-hidden": "true" });

    SECTORS.forEach((definition) => {
      const sector = pieSectorForPen(definition, this.getPenId());
      const group = createSvgElement(this.doc, "g", {
        class: `graphite-pie-sector tone-${sector.tone}`,
        "data-sector": sector.id,
        ...(sector.toolId ? { "data-tool": sector.toolId } : {}),
        ...(sector.penId ? { "data-pen": sector.penId } : {})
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
        label.setAttribute("aria-label", sector.label);
        sector.labelLines.forEach((line, index) => {
          const span = createSvgElement(this.doc, "tspan", { x: position.x, y: position.y + (index - (sector.labelLines.length - 1) / 2) * 12 });
          span.textContent = line;
          label.appendChild(span);
        });
      } else label.textContent = sector.label;
      group.appendChild(label);
      svg.appendChild(group);
      this.sectorEls.set(sector.id, group);
    });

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
    for (const definition of SECTORS) {
      if (!definition.penId) continue;
      const sector = pieSectorForPen(definition, this.getPenId()), group = this.sectorEls.get(sector.id);
      group.setAttribute("data-pen", sector.penId);
      const label = group.children[1];
      label.setAttribute("aria-label", sector.label);
      sector.labelLines.forEach((line, index) => { label.children[index].textContent = line; });
    }
    this.cancelClose();
    this.menuEl.style.left = `${this.menuCenter.x}px`;
    this.menuEl.style.top = `${this.menuCenter.y}px`;
    this.menuEl.classList.remove("is-open", "is-closing");
    void this.menuEl.offsetWidth;
    this.menuEl.classList.add("is-open");
    this.setActiveSector(null);
    this.updatePointer(this.menuCenter);
  }

  closeMenu(sector) {
    this.setActiveSector(sector);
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

  hitTest(point) {
    if (!this.menuCenter || !point) return null;
    const dx = point.x - this.menuCenter.x;
    const dy = point.y - this.menuCenter.y;
    if (Math.hypot(dx, dy) < this.settings.menuDeadZonePx) return null;
    let angle = Math.atan2(dy, dx) * 180 / Math.PI;
    if (angle < 0) angle += 360;
    const index = Math.floor(((angle + 120) % 360) / 60);
    return pieSectorForPen(SECTORS[index], this.getPenId()) || null;
  }

  setActiveSector(sector) {
    if (this.activeSector === sector) return;
    if (this.activeSector) this.sectorEls.get(this.activeSector.id)?.classList.remove("is-active");
    this.activeSector = sector;
    if (sector) this.sectorEls.get(sector.id)?.classList.add("is-active");
  }

  updatePointer(point) {
    if (!this.pointerEl || !this.menuCenter || !point) return;
    const dx = point.x - this.menuCenter.x;
    const dy = point.y - this.menuCenter.y;
    const distance = Math.hypot(dx, dy);
    const radius = Math.min(OUTER_RADIUS - 6, distance);
    const x = distance > 0 ? dx / distance * radius : 0;
    const y = distance > 0 ? dy / distance * radius : 0;
    this.pointerEl.setAttribute("transform", `translate(${x} ${y})`);
    this.pointerEl.classList.add("is-visible");
  }
}

module.exports = {
  PressurePieMenu,
  PIE_DEFAULTS,
  normalizePieSettings,
  PIE_SECTORS: SECTORS,
  pieSectorForPen,
  pieDurationForPressure: durationForPressure
};
