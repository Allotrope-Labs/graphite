const RECOGNITION_DEFAULTS = Object.freeze({ automaticFormatting: true, recognizeLines: true,
  recognizeRectangles: true, recognizeAngles: true, recognizeEllipses: true, recognizeWaves: true,
  angleSnap: true, geometrySnap: true, gridSnap: true, rectanglePreset: "standard",
  cornerPreset: "standard", wavePreset: "standard", lineSensitivity: 1,
  ellipseSensitivity: 1, lineMinVoxels: 12, arrowGestures: true, scratchErase: false });
function normalizeRecognition(raw = {}) {
  const value = {};
  for (const [key, fallback] of Object.entries(RECOGNITION_DEFAULTS)) {
    const item = raw?.[key];
    value[key] = typeof fallback === "boolean" ? typeof item === "boolean" ? item : fallback
      : typeof fallback === "string" ? ["strict","standard","soft"].includes(item) ? item : fallback
      : Number.isFinite(item) ? Math.max(key === "lineMinVoxels" ? 1 : .5,
        Math.min(key === "lineMinVoxels" ? 64 : 2, item)) : fallback;
  }
  return value;
}
function recognitionFor(stroke, options) {
  if (!stroke?.recognitionProfile) return options;
  const profile = normalizeRecognition(stroke.recognitionProfile);
  return { ...options, ...profile, automaticFormatting: options.automaticFormatting ?? profile.automaticFormatting };
}
function primitiveEnabled(kind, options) {
  if (kind === "arrow") return options.arrowGestures !== false;
  if (options.automaticFormatting === false) return false;
  const key = { line: "recognizeLines", rectangle: "recognizeRectangles", angle: "recognizeAngles",
    "open-rectangle": "recognizeAngles", ellipse: "recognizeEllipses", wave: "recognizeWaves", arrow: "arrowGestures" }[kind];
  return !key || options[key] !== false;
}
const presetFactor = preset => preset === "strict" ? .8 : preset === "soft" ? 1.2 : 1;
module.exports = { RECOGNITION_DEFAULTS, normalizeRecognition, recognitionFor, primitiveEnabled, presetFactor };
