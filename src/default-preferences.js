// Factory preferences for 0.18.0, pinned from the configured 0.17.4 experience.
// Keep this independent of data.json: personal samples, paths and document
// preferences are never part of a factory reset or a distributed default.
// Legacy document reconstruction has its own immutable engine/field-profile
// fallback and must not follow changes to these new-document preferences.
const FACTORY_DEFAULTS = Object.freeze({
  cellSize: 16,
  paddingCells: 1,
  smoothingCells: 3,
  blockingMaxGapCells: 16,
  clusterXRadiusFast: 76,
  clusterXRadiusSlow: 34,
  clusterYRadius: 12,
  fastTimeGapMs: 400,
  lineTolerancePx: 16,
  lineMinVoxels: 6,
  lineSensitivity: 1,
  ellipseSensitivity: 1.3,
  scratchErase: true,
  arrowGestures: true,
  recognitionLanguage: "auto",
  smoothZoom: true,
  smoothScroll: true,
  pressureSource: "pointer",
  penSettings: Object.freeze({ smoothing: 100, width: 2, color: null, penType: "standard" }),
  pieMenu: Object.freeze({
    minPressure: .4,
    maxPressure: .95,
    slowMs: 160,
    fastMs: 110,
    holdDelayMs: 180,
    loadDeadZonePx: 12,
    holdDeadZonePx: 4.4,
    menuDeadZonePx: 27,
    huionFix: false
  })
});
module.exports = { FACTORY_DEFAULTS };
