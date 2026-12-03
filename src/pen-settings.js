const { normalizeColor, sameColor } = require("../engine/color-values");
const { BASE_STROKE_WIDTH, PEN_WIDTH_MIN, PEN_WIDTH_MAX, PEN_WIDTH_STEP } = require("../engine/ink-style");
const PEN_DEFAULTS = Object.freeze({ smoothing: 50, width: BASE_STROKE_WIDTH, color: null, penType: "standard" });
const PEN_RESET_FIELDS = Object.freeze(["width", "smoothing", "color"]);
const SMOOTHING_STEP = 5;

function normalizePenSettings(raw) {
  const value = raw?.smoothing;
  const width = raw?.width;
  return { smoothing: typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(100, value)) : PEN_DEFAULTS.smoothing,
    width: typeof width === "number" && Number.isFinite(width)
      ? Math.round(Math.max(PEN_WIDTH_MIN, Math.min(PEN_WIDTH_MAX, width)) / PEN_WIDTH_STEP) * PEN_WIDTH_STEP : PEN_DEFAULTS.width,
    color: normalizeColor(raw?.color), penType: raw?.penType === "handwriting" ? "handwriting" : "standard" };
}

function samePenSettings(a, b) {
  a = normalizePenSettings(a); b = normalizePenSettings(b);
  return a.smoothing === b.smoothing && a.width === b.width && a.penType === b.penType && sameColor(a.color, b.color);
}

function snapshotPenInk(settings, penId = "primary-pen") {
  const normalized = normalizePenSettings(settings);
  const color = penId === "primary-pen" ? normalized.color : null;
  return Object.freeze({ version: 1, penType: normalized.penType, width: normalized.width,
    color: color && typeof color === "object" ? Object.freeze({ ...color }) : color });
}

// Optimistic preferences are overlays, never the persistence source of truth.
// Rebase every write after the preceding result so an unsuccessful field cannot
// be resurrected by an unrelated, newer patch in another view.
class PenSettingsQueue {
  constructor({ initial, write, onChange = () => {} }) {
    this.confirmed = normalizePenSettings(initial); this.pending = []; this.write = write;
    this.onChange = onChange; this.running = false;
  }
  get value() { return normalizePenSettings(this.pending.reduce((settings, item) => ({ ...settings, ...item.patch }), this.confirmed)); }
  notify() { this.onChange(this.value); }
  update(partial) {
    const value = this.value, normalized = normalizePenSettings({ ...value, ...partial }), patch = {};
    for (const key of Object.keys(PEN_DEFAULTS)) if (Object.prototype.hasOwnProperty.call(partial || {}, key)) patch[key] = normalized[key];
    if (!Object.keys(patch).length || samePenSettings(value, { ...value, ...patch })) return Promise.resolve(value);
    const promise = new Promise((resolve, reject) => this.pending.push({ patch, resolve, reject }));
    this.notify(); void this.flush(); return promise;
  }
  async flush() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.pending.length) {
        const item = this.pending[0], next = normalizePenSettings({ ...this.confirmed, ...item.patch });
        try {
          await this.write(next);
          this.confirmed = next; this.pending.shift(); this.notify(); item.resolve(this.value);
        } catch (error) {
          this.pending.shift(); this.notify(); item.reject(error);
        }
      }
    } finally { this.running = false; }
  }
}

module.exports = { PEN_DEFAULTS, PEN_RESET_FIELDS, SMOOTHING_STEP, PEN_WIDTH_MIN, PEN_WIDTH_MAX, PEN_WIDTH_STEP,
  normalizePenSettings, samePenSettings, snapshotPenInk, PenSettingsQueue };
