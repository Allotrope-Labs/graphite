const { tr, localized } = require("./i18n");
// Persist semantic roles, never the resolved colors of a particular theme.
const themeRoles = localized(() => [
  ["accent", "--interactive-accent", tr("Акцент темы", "Theme accent"), tr("Акцент интерфейса", "Interface accent")],
  ["red", "--color-red", tr("Красный темы", "Theme red")],
  ["orange", "--color-orange", tr("Оранжевый темы", "Theme orange")],
  ["yellow", "--color-yellow", tr("Жёлтый темы", "Theme yellow")],
  ["green", "--color-green", tr("Зелёный темы", "Theme green")],
  ["cyan", "--color-cyan", tr("Бирюзовый темы", "Theme cyan")],
  ["blue", "--color-blue", tr("Синий темы", "Theme blue")],
  ["purple", "--color-purple", tr("Фиолетовый темы", "Theme purple")],
  ["pink", "--color-pink", tr("Розовый темы", "Theme pink")],
  ["text", "--text-normal", tr("Основной", "Default"), tr("Основной цвет текста", "Normal text")],
  ["muted", "--text-muted", tr("Приглушённый", "Muted"), tr("Приглушённый текст", "Muted text")],
  ["faint", "--text-faint", tr("Второстепенный", "Faint"), tr("Второстепенный текст", "Faint text")]
]);
const THEME_ROLES = Object.freeze(themeRoles().map(([role,variable],i) => Object.freeze({
  role, variable, get label(){return themeRoles()[i][2];}, get description(){return themeRoles()[i][3] ?? this.label;}
})));
const roles = new Set(THEME_ROLES.map(item => item.role));
function normalizeColor(value) {
  if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  return value?.kind === "theme" && roles.has(value.role) ? { kind: "theme", role: value.role } : null;
}
function colorKey(value) { const color = normalizeColor(value); return typeof color === "string" ? color : color ? `theme:${color.role}` : ""; }
const sameColor = (a, b) => colorKey(a) === colorKey(b);
function colorCSS(value) {
  const color = normalizeColor(value);
  return typeof color === "string" ? color : color ? `var(${THEME_ROLES.find(item => item.role === color.role).variable}, var(--text-normal))` : null;
}
const colorLabel = value => typeof value === "string" ? value.toUpperCase() : THEME_ROLES.find(item => item.role === value?.role)?.label || tr("Без собственного цвета", "No custom color");
module.exports = { THEME_ROLES, normalizeColor, colorKey, sameColor, colorCSS, colorLabel };
