// Factory preferences for new installations and explicit resets.
// Keep this independent of data.json: personal samples, paths and document
// preferences are never part of a factory reset or a distributed default.
// Legacy document reconstruction has its own immutable engine/field-profile
// fallback and must not follow changes to these new-document preferences.
const { APPEARANCE_DEFAULTS } = require("./appearance");
const { DEFAULT_SCRATCH_SENSITIVITY } = require("../engine/scratch-sensitivity");
const FACTORY_DEFAULTS = Object.freeze({
  language: 'en',
  newDocumentFormat: 'grph',
  viewportMode: 'auto',
  showRecoveryNotice: false,
  appearance: APPEARANCE_DEFAULTS,
  cellSize: 16,
  paddingCells: 0,
  smoothingCells: 3,
  blockingMaxGapCells: 16,
  clusterXRadiusFast: 76,
  clusterXRadiusSlow: 34,
  clusterYRadius: 28,
  fastTimeGapMs: 400,
  lineTolerancePx: 16,
  lineMinVoxels: 6,
  lineSensitivity: 1,
  ellipseSensitivity: 1.3,
  scratchErase: true,
  scratchSensitivity: DEFAULT_SCRATCH_SENSITIVITY,
  arrowGestures: true,
  recognitionLanguage: "auto",
  smoothZoom: true,
  canvasCursorStyle: 'crosshair',
  beginnerMode: true,
  menuSide: 'right',
  quickSetupEnabled: false,
  onlineContentEnabled: false,
  tutorialSheetsAutoUpdate: false,
  smoothScroll: true,
  pressureSource: "pointer",
  input: require('./input/input-profile').INPUT_DEFAULTS,
  penDefaults: Object.freeze({ smoothing: 50, width: 2, color: null, penType: "standard" }),
  penSettings: Object.freeze({ smoothing: 50, width: 2, color: null, penType: "standard" }),
  pieMenu: Object.freeze({
    mousePressure: .85,
    minPressure: .38,
    intentMinPressure: 0,
    intentPacketLimit: 4,
    maxPressure: .95,
    slowMs: 160,
    fastMs: 110,
    holdDelayMs: 180,
    loadDeadZonePx: 12,
    holdDeadZonePx: 4.6,
    menuDeadZonePx: 27,
    huionFix: false
  })
});
module.exports = { FACTORY_DEFAULTS };
