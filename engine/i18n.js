// Obsidian loads a separate plugin bundle per vault. Workers receive the same
// language with their jobs. Keep this module independent of the DOM and host.
let language = 'en';
function isLanguage(value) { return value === 'ru' || value === 'en'; }
function setLanguage(value) { language = isLanguage(value) ? value : 'en'; }
function getLanguage() { return language; }
function locale() { return language === 'en' ? 'en-US' : 'ru-RU'; }

// Interpolate after selecting the message, never by matching rendered text:
// note titles, tags and paths may themselves contain either language or braces.
function tr(ru, en, ...values) {
  const message = language === 'en' ? en : ru;
  if (!values.length) return message;
  return message.replace(/\{(\d+)(?::([^{}|]*)\|([^{}|]*))?\}/g, (_, index, one, other) =>
    one === undefined ? String(values[index]) : Number(values[index]) === 1 ? one : other);
}

// Build large, static catalogs once per language, even when a module was
// imported before the vault preferences were loaded.
function localized(build) {
  const cache = new Map();
  return () => {
    if (!cache.has(language)) cache.set(language, build());
    return cache.get(language);
  };
}
module.exports = { tr, isLanguage, setLanguage, getLanguage, locale, localized };
