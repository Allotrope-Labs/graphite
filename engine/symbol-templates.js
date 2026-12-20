const { tr } = require("./i18n");
const { CATALOG, ALL_SYMBOLS, PACKS, SYMBOL_CATEGORIES, enabledSymbols } = require("./symbol-catalog");
const { freezeSettings } = require("./immutable-settings");

const MIN_EXAMPLES = 7;
const DEFAULT_SYMBOL_MODE = "off";
const normalizedSettings = new WeakMap();

function cleanSample(raw, source = "personal") {
  if (!raw || !CATALOG.has(raw.symbol) || !Array.isArray(raw.strokes) || raw.strokes.length < 1 || raw.strokes.length > 12) return null;
  let count = 0;
  const strokes = raw.strokes.map((stroke) => {
    if (!Array.isArray(stroke) || !stroke.length || stroke.length > 4096) return null;
    return stroke.map((point) => {
      count += 1;
      const x = Array.isArray(point) ? point[0] : point?.x, y = Array.isArray(point) ? point[1] : point?.y;
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1e7 || Math.abs(y) > 1e7) return null;
      const pressure = Array.isArray(point) ? point[2] : point.pressure;
      return [x, y, Math.max(0, Math.min(1, Number.isFinite(pressure) ? pressure : 0.5)),
        Number.isFinite(Array.isArray(point) ? point[3] : point.t) ? (Array.isArray(point) ? point[3] : point.t) : 0];
    });
  });
  if (count > 8192 || strokes.some((stroke) => !stroke || stroke.some((point) => !point))) return null;
  if (raw.symbol !== "•") {
    const points = strokes.flat(), xs = points.map((point) => point[0]), ys = points.map((point) => point[1]);
    if (Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 1) return null;
  }
  return { id: typeof raw.id === "string" ? raw.id : `sample_${Date.now()}_${Math.random().toString(36).slice(2)}`,
    symbol: raw.symbol, strokes, source, cellSize: Number.isFinite(raw.cellSize) && raw.cellSize >= 4 ? raw.cellSize : 32 };
}

function normalizeSymbolSettings(raw = {}, previous) {
  if (!raw || typeof raw !== "object") raw = {};
  const trusted=previous&&normalizedSettings.get(previous);
  // Older preferences can opt in with just an enabled flag.
  const mode = raw.enabled === false ? "off" : ["auto", "suggest", "off"].includes(raw.mode) ? raw.mode
    : raw.enabled === true ? "auto" : DEFAULT_SYMBOL_MODE;
  const value = { version: 2, enabled: mode !== "off", mode,
    standaloneBullets: raw.standaloneBullets === true,
    gestureMode: ["off","veto","soft"].includes(raw.gestureMode) ? raw.gestureMode : "veto",
    sensitivity: Number.isFinite(raw.sensitivity) ? Math.max(.5,Math.min(1,raw.sensitivity)) : .75,
    packs: PACKS.filter(pack=>Array.isArray(raw.packs)&&raw.packs.includes(pack.id)).map(pack=>pack.id),
    disabledCategories: SYMBOL_CATEGORIES.filter(category=>!category.optional&&Array.isArray(raw.disabledCategories)&&raw.disabledCategories.includes(category.id)).map(category=>category.id),
    disabledSymbols: ALL_SYMBOLS.filter(symbol=>Array.isArray(raw.disabledSymbols)&&raw.disabledSymbols.includes(symbol)),
    greek: Array.isArray(raw.greek) ? raw.greek.filter((id) => CATALOG.get(id)?.pack === "greek") : [],
    samples: trusted && raw.samples === trusted.samples ? trusted.samples : (Array.isArray(raw.samples) ? raw.samples : []).slice(0, 5000).map((item) => cleanSample(item)).filter(Boolean),
      debugSamples: trusted && raw.debugSamples === trusted.debugSamples ? trusted.debugSamples : (Array.isArray(raw.debugSamples) ? raw.debugSamples : []).slice(0, 5000).map((item) => cleanSample(item, "recorded")).filter(Boolean) };
  freezeSettings(value.samples);freezeSettings(value.debugSamples);
  normalizedSettings.set(value,{samples:value.samples,debugSamples:value.debugSamples});return value;
}

// Call only at persisted-data boundaries: an unversioned runtime value is not
// evidence of legacy storage. Old settings and wet snapshots used all 28 signs.
function migrateSymbolSettings(raw = {}, legacy = false) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) raw={};
  return normalizeSymbolSettings(legacy&&!(raw.version>=2)?{...raw,packs:PACKS.map(pack=>pack.id)}:raw);
}

function sampleCounts(samples = []) {
  const counts = new Map();
  for (const sample of samples) counts.set(sample.symbol, (counts.get(sample.symbol) || 0) + 1);
  return counts;
}

function missingCalibration(settings) {
  const counts = sampleCounts(settings?.samples);
  return [...enabledSymbols(settings)].filter((symbol) => (counts.get(symbol) || 0) < MIN_EXAMPLES);
}

function importSamples(text, source = "personal") {
  const raw = JSON.parse(text);
  if (raw?.version !== 1 || !["graphite-templates", "graphite-personal-templates"].includes(raw.format) || !Array.isArray(raw.templates) || raw.templates.length > 5000) {
    throw new Error(tr("Ожидается JSON-база Graphite версии 1.", "Choose a Graphite symbol library in JSON format (version 1)."));
  }
  const samples = raw.templates.map((item) => cleanSample(item, source));
  if (samples.some((sample) => !sample)) throw new Error(tr("В базе есть неизвестный символ или некорректные точки.", "The library contains an unknown symbol or invalid stroke points."));
  return samples;
}

function exportSamples(samples, debug = false) {
  return JSON.stringify({ format: debug ? "graphite-templates" : "graphite-personal-templates", version: 1,
    provenance: "Recorded pen samples", templates: samples.map((sample) => ({ ...sample, pack: CATALOG.get(sample.symbol)?.pack })) }, null, 2);
}

module.exports = { MIN_EXAMPLES, DEFAULT_SYMBOL_MODE, cleanSample, normalizeSymbolSettings, migrateSymbolSettings, sampleCounts, missingCalibration, importSamples, exportSamples };
