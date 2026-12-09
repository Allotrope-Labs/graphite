const { SCHEMA_VERSION, normalizeSettings } = require("./normalize");
const { normalizeFieldState, FIELD_DEFAULTS } = require("../../engine/field-profile");
const { migrateSymbolSettings } = require("../../engine/symbol-templates");
function migrateSettings(raw) {
  if (raw != null && (typeof raw !== "object" || Array.isArray(raw))) throw new Error("Некорректный файл настроек Graphite");
  raw ||= {};
  if (raw.settingsVersion != null && (!Number.isInteger(raw.settingsVersion) || raw.settingsVersion < 0)) throw new Error("Некорректная версия настроек Graphite");
  if (raw.settingsVersion > SCHEMA_VERSION) throw new Error("Настройки созданы более новой версией Graphite");
  const input = { ...raw };
  input.symbols=migrateSymbolSettings(raw.symbols,Object.keys(raw).length>0&&!(raw.settingsVersion>=2));
  if (!Number.isFinite(input.paddingCells) && Number.isFinite(input.paddingPx) && Number.isFinite(input.cellSize) && input.cellSize > 0)
    input.paddingCells = Math.max(0,Math.round(input.paddingPx/input.cellSize));
  input.legacyFieldDefaults = raw.legacyFieldDefaults || normalizeFieldState(input,FIELD_DEFAULTS);
  return normalizeSettings(input);
}
module.exports = { migrateSettings };
