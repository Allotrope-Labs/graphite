const { SETTINGS } = require("./schema");
const { normalizePenSettings } = require("../pen-settings");
const { normalizeSymbolSettings } = require("../../engine/symbol-templates");
const { normalizePieSettings } = require("../pie-menu");
const { normalizePieLayout } = require("../pie-layout");
const { normalizeAlternativeMenus } = require("../alternative-layout");
const { normalizeFieldState } = require("../../engine/field-profile");
const { FACTORY_DEFAULTS } = require("../default-preferences");
const SCHEMA_VERSION = 2;
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const get = (object,path) => path.split(".").reduce((value,key) => value?.[key], object);
function put(object,path,value) {
  const parts = path.split("."); let current = object;
  for (const key of parts.slice(0,-1)) current = current[key] = { ...(current[key] || {}) };
  current[parts.at(-1)] = value; return object;
}
function normalizeSettings(raw = {}) {
  const result = { ...FACTORY_DEFAULTS, ...raw };
  for (const descriptor of SETTINGS) {
    const value = get(raw,descriptor.id), fallback = descriptor.default;
    const normalized = descriptor.type === "boolean" ? typeof value === "boolean" ? value : fallback
      : descriptor.type === "number" ? Number.isFinite(value) ? Math.max(descriptor.min,Math.min(descriptor.max,value)) : fallback
      : Object.hasOwn(descriptor.options,value) ? value : fallback;
    put(result,descriptor.id,normalized);
  }
  // Existing documents use document-compatible bounds; defaults use UI bounds.
  result.pieMenu = normalizePieSettings(result.pieMenu);
  result.pieMenu.fastMs = Math.min(result.pieMenu.fastMs,result.pieMenu.slowMs);
  result.pieLayout = normalizePieLayout(raw.pieLayout);
  result.alternativeMenus = normalizeAlternativeMenus(raw.alternativeMenus);
  result.penSettings = normalizePenSettings(raw.penSettings);
  result.symbols = normalizeSymbolSettings(raw.symbols);
  for(const key of ["showHints","angleSnap"])result[key]=typeof raw[key]==="boolean"?raw[key]:true;
  result.commentVisibility = Object.fromEntries(Object.entries(raw.commentVisibility || {}).filter(([path,value]) => path && typeof value === "boolean"));
  result.settingsVersion = SCHEMA_VERSION;
  result.legacyFieldDefaults = normalizeFieldState(raw.legacyFieldDefaults || raw);
  return result;
}
function applyPatch(base,patch) {
  const next = { ...base };
  for (const [path,value] of Object.entries(patch)) {
    if (["settingsVersion","legacyFieldDefaults","__proto__","constructor","prototype"].includes(path.split(".")[0]) ||
        path.split(".").some(key => ["__proto__","constructor","prototype"].includes(key))) continue;
    put(next,path,clone(value));
  }
  return normalizeSettings(next);
}
module.exports = { SCHEMA_VERSION, clone, get, put, normalizeSettings, applyPatch };
