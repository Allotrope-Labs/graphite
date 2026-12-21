const { tr, isLanguage } = require("../../engine/i18n");
const { SCHEMA_VERSION, normalizeSettings } = require("./normalize");
const { DEFAULT_LAYOUT } = require("../pie-layout");
const { normalizeFieldState, FIELD_DEFAULTS } = require("../../engine/field-profile");
const { migrateSymbolSettings } = require("../../engine/symbol-templates");
function migrateSettings(raw, defaultLanguage) {
  if (raw != null && (typeof raw !== "object" || Array.isArray(raw))) throw new Error(tr("Некорректный файл настроек Graphite", "Invalid Graphite settings file"));
  raw ||= {};
  if (raw.settingsVersion != null && (!Number.isInteger(raw.settingsVersion) || raw.settingsVersion < 0)) throw new Error(tr("Некорректная версия настроек Graphite", "Invalid Graphite settings version"));
  if (raw.settingsVersion > SCHEMA_VERSION) throw new Error(tr("Настройки созданы более новой версией Graphite", "These settings were saved by a newer version of Graphite."));
  const input = { ...raw };
  // Decide on the raw vault image, before device overlays or initialize() writes defaults.
  if (raw.onboardingState == null) input.onboardingState = Object.keys(raw).length ? 'completed' : 'required';
  if (!isLanguage(input.language)) input.language = defaultLanguage;
  if (input.canvasCursorStyle === 'outlined-dot') input.canvasCursorStyle = 'filled-dot';
  // Older stores persisted true even when the user never touched the default.
  // From v3, true is an explicit request for permanent field visibility.
  if ((raw.settingsVersion ?? 0) < 3) delete input.showVdb;
  // Only upgrade the old factory profiles. A later explicit empty slot stays empty.
  if ((raw.settingsVersion ?? 0) < 4 && raw.pieLayout?.profiles) {
    const profiles = { ...raw.pieLayout.profiles };
    for (const count of [6, 8]) {
      const profile = profiles[count], defaults = DEFAULT_LAYOUT.profiles[count];
      const oldSettings = defaults.settings.map(id => id === "noti" ? null : id);
      if (JSON.stringify(profile?.settings) === JSON.stringify(oldSettings) &&
          JSON.stringify(profile.tools) === JSON.stringify(defaults.tools)) {
        profiles[count] = { ...profile, settings: defaults.settings };
      }
    }
    input.pieLayout = { ...raw.pieLayout, profiles };
  }
  input.symbols=migrateSymbolSettings(raw.symbols,Object.keys(raw).length>0&&!(raw.settingsVersion>=2));
  if (!Number.isFinite(input.paddingCells) && Number.isFinite(input.paddingPx) && Number.isFinite(input.cellSize) && input.cellSize > 0)
    input.paddingCells = Math.max(0,Math.round(input.paddingPx/input.cellSize));
  input.legacyFieldDefaults = raw.legacyFieldDefaults || normalizeFieldState(input,FIELD_DEFAULTS);
  return normalizeSettings(input);
}
module.exports = { migrateSettings };
