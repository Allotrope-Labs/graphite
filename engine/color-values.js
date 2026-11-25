// Persist semantic roles, never the resolved colors of a particular theme.
const THEME_ROLES = Object.freeze([
  ["accent", "--interactive-accent", "Акцент темы", "Акцент интерфейса"],
  ["red", "--color-red", "Красный темы", "Красный темы"],
  ["orange", "--color-orange", "Оранжевый темы", "Оранжевый темы"],
  ["yellow", "--color-yellow", "Жёлтый темы", "Жёлтый темы"],
  ["green", "--color-green", "Зелёный темы", "Зелёный темы"],
  ["cyan", "--color-cyan", "Бирюзовый темы", "Бирюзовый темы"],
  ["blue", "--color-blue", "Синий темы", "Синий темы"],
  ["purple", "--color-purple", "Фиолетовый темы", "Фиолетовый темы"],
  ["pink", "--color-pink", "Розовый темы", "Розовый темы"],
  ["text", "--text-normal", "Основной", "Основной цвет текста"],
  ["muted", "--text-muted", "Приглушённый", "Приглушённый текст"],
  ["faint", "--text-faint", "Второстепенный", "Второстепенный текст"]
].map(([role, variable, label, description]) => Object.freeze({ role, variable, label, description })));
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
const colorLabel = value => typeof value === "string" ? value.toUpperCase() : THEME_ROLES.find(item => item.role === value?.role)?.label || "Без собственного цвета";
module.exports = { THEME_ROLES, normalizeColor, colorKey, sameColor, colorCSS, colorLabel };
