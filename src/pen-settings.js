const PEN_DEFAULTS = Object.freeze({ smoothing: 50 });
const SMOOTHING_STEP = 5;

function normalizePenSettings(raw) {
  const value = raw?.smoothing;
  return { smoothing: typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(100, value)) : PEN_DEFAULTS.smoothing };
}

module.exports = { PEN_DEFAULTS, SMOOTHING_STEP, normalizePenSettings };
