const { tr } = require("./i18n");
// Version-pinned defaults also describe legacy files whose field options were
// never serialized. Do not replace these with a mutable plugin preference.
const FIELD_DEFAULTS = Object.freeze({ cellSize: 32, paddingCells: 0, smoothingCells: 2,
  blockingMaxGapCells: 16, clusterXRadiusFast: 64, clusterXRadiusSlow: 24,
  clusterYRadius: 20, fastTimeGapMs: 400, lineTolerancePx: 16 });
const FIELD_KEYS = Object.freeze(Object.keys(FIELD_DEFAULTS).filter(key => key !== "cellSize"));
const LIMITS = Object.freeze({ cellSize: [4,128], paddingCells: [0,64], smoothingCells: [0,32],
  blockingMaxGapCells: [0,128], clusterXRadiusFast: [1,4096], clusterXRadiusSlow: [1,4096],
  clusterYRadius: [1,4096], fastTimeGapMs: [0,60000], lineTolerancePx: [1,4096] });

function normalizeFieldState(raw = {}, fallback = FIELD_DEFAULTS) {
  const state = {};
  for (const key of Object.keys(FIELD_DEFAULTS)) {
    const [min,max] = LIMITS[key];
    const value = Number.isFinite(raw?.[key]) ? raw[key] : fallback?.[key] ?? FIELD_DEFAULTS[key];
    state[key] = Math.max(min, Math.min(max, value));
    if (["paddingCells","smoothingCells","blockingMaxGapCells"].includes(key)) state[key] = Math.round(state[key]);
  }
  return state;
}
function fieldProfile(raw = {}) {
  const state = normalizeFieldState(raw);
  return { version: 1, ...Object.fromEntries(FIELD_KEYS.map(key => [key,state[key]])) };
}
function readFieldProfile(raw) {
  if (!raw || raw.version !== 1 || FIELD_KEYS.some(key => !Number.isFinite(raw[key]) ||
      raw[key] < LIMITS[key][0] || raw[key] > LIMITS[key][1] ||
      (["paddingCells","smoothingCells","blockingMaxGapCells"].includes(key) && !Number.isInteger(raw[key])))) {
    throw new Error(tr("Некорректный или неподдерживаемый профиль полей Graphite; исходный файл не изменён", "The drawing’s field settings are invalid or unsupported. The original file is intact."));
  }
  return fieldProfile(raw);
}
function mergeOptions(state) {
  return { lineTolerancePx: state.lineTolerancePx, bridgeXRadiusPx: state.clusterXRadiusFast,
    bridgeXRadiusSlowPx: state.clusterXRadiusSlow, bridgeYRadiusPx: state.clusterYRadius,
    bridgeTimeGapMs: state.fastTimeGapMs };
}
function installFieldState(document, raw, { rebuild = false } = {}) {
  const state = normalizeFieldState(raw);
  document.fieldProfile = fieldProfile(state);
  for (const key of ["cellSize","paddingCells","smoothingCells","blockingMaxGapCells"]) document[key] = state[key];
  document.canvas.cellSize = state.cellSize;
  document.mergeOptions = mergeOptions(state);
  if (document.grid?.cellSize !== state.cellSize) document.grid = new (require("./vdb-grid").VDBGrid)(state.cellSize);
  if (rebuild) {
    // rebuildIndexesAndGrid constructs a new grid with the current resolution.
    document.rebuildIndexesAndGrid();
  }
  return state;
}
function documentFieldState(document) {
  return normalizeFieldState({ ...document.fieldProfile, cellSize: document.cellSize,
    paddingCells: document.paddingCells, smoothingCells: document.smoothingCells,
    blockingMaxGapCells: document.blockingMaxGapCells });
}
module.exports = { FIELD_DEFAULTS, FIELD_KEYS, normalizeFieldState, fieldProfile, readFieldProfile,
  mergeOptions, installFieldState, documentFieldState };
