const { STORED_SETTINGS } = require("./schema");
const { normalizeInput } = require('../input/input-profile');
const { normalizePenSettings } = require("../pen-settings");
const { normalizeSymbolSettings } = require("../../engine/symbol-templates");
const { normalizePieSettings } = require("../pie-menu");
const { normalizePieLayout } = require("../pie-layout");
const { normalizeAlternativeMenus } = require("../alternative-layout");
const { normalizeFieldState } = require("../../engine/field-profile");
const { FACTORY_DEFAULTS } = require("../default-preferences");
const { normalizeColor } = require("../../engine/color-values");
const { normalizeAppearance } = require("../appearance");
const { freezeSettings } = require("../../engine/immutable-settings");
const SCHEMA_VERSION = 5;
const normalizedSettings = new WeakSet();
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const get = (object,path) => path.split(".").reduce((value,key) => value?.[key], object);
function put(object,path,value) {
  const parts = path.split("."); let current = object;
  for (const key of parts.slice(0,-1)) current = current[key] = { ...(current[key] || {}) };
  current[parts.at(-1)] = value; return object;
}
function normalizeSettings(raw = {}, previous) {
  if(!previous||!normalizedSettings.has(previous))previous=undefined;
  const result = { ...FACTORY_DEFAULTS, ...raw };
  for (const descriptor of STORED_SETTINGS) {
    const value = get(raw,descriptor.id), fallback = descriptor.default;
    const normalized = descriptor.type === "color" ? normalizeColor(value) || fallback
      : descriptor.type === "boolean" ? typeof value === "boolean" ? value : fallback
      : descriptor.type === "number" ? Number.isFinite(value) ? Math.max(descriptor.min,Math.min(descriptor.max,value)) : fallback
      : Object.hasOwn(descriptor.options,value) ? value : fallback;
    put(result,descriptor.id,normalized);
  }
  // Existing documents use document-compatible bounds; defaults use UI bounds.
  const reuse = (key, normalize) => previous && raw[key] === previous[key] ? previous[key] : normalize(raw[key]);
  result.input = reuse('input',normalizeInput);
  result.pieMenu = reuse("pieMenu",value=>{const next=normalizePieSettings(value);next.fastMs=Math.min(next.fastMs,next.slowMs);return next;});
  result.pieLayout = reuse("pieLayout",normalizePieLayout);
  result.alternativeMenus = reuse("alternativeMenus",normalizeAlternativeMenus);
  result.penSettings = reuse("penSettings",normalizePenSettings);
  result.penDefaults = reuse("penDefaults",value=>normalizePenSettings({...value||raw.penSettings,color:null,penType:"standard"}));
  result.appearance = reuse("appearance",()=>normalizeAppearance(result.appearance));
  // Migration already owns normalized samples. The symbol normalizer only
  // reuses arrays registered in its WeakMap and frozen during validation.
  result.symbols = reuse("symbols",value=>normalizeSymbolSettings(value,previous?.symbols ?? value));
  for(const key of ["showHints","angleSnap"])result[key]=typeof raw[key]==="boolean"?raw[key]:true;
  result.commentVisibility = reuse("commentVisibility",value=>Object.fromEntries(Object.entries(value || {}).filter(([path,value]) => path && typeof value === "boolean")));
  result.settingsVersion = SCHEMA_VERSION;
  // Installation metadata is deliberately outside SETTINGS (including factory resets).
  result.onboardingState = raw.onboardingState === 'required' ? 'required' : 'completed';
  result.tutorialOffer = require('../features').interactiveTutorial && ['waiting','pending'].includes(raw.tutorialOffer) ? raw.tutorialOffer : 'done';
  for (const key of ['onlineContentEnabled','tutorialSheetsAutoUpdate']) result[key] = raw[key] === true;
  result.legacyFieldDefaults = previous?.legacyFieldDefaults || normalizeFieldState(raw.legacyFieldDefaults || raw);
  for(const key of ["pieMenu","pieLayout","alternativeMenus","penSettings","penDefaults","appearance","symbols","commentVisibility","legacyFieldDefaults"])freezeSettings(result[key]);
  normalizedSettings.add(result);return Object.freeze(result);
}
function applyPatch(base,patch) {
  const next = { ...base };
  for (const [path,value] of Object.entries(patch)) {
    if (["settingsVersion","legacyFieldDefaults","__proto__","constructor","prototype"].includes(path.split(".")[0]) ||
        path.split(".").some(key => ["__proto__","constructor","prototype"].includes(key))) continue;
    put(next,path,clone(value));
  }
  return normalizeSettings(next,base);
}
module.exports = { SCHEMA_VERSION, clone, get, put, normalizeSettings, applyPatch };
