const { THEME_ROLES, normalizeColor, colorCSS } = require("../../engine/color-values");
let roleCache = new WeakMap();
let resolvedCache = new WeakMap();
function roleMissing(element, value) {
  if (value?.kind !== "theme" || !element?.ownerDocument) return false;
  let cached = roleCache.get(element);
  if (!cached) { cached = new Map(); roleCache.set(element, cached); }
  if (!cached.has(value.role)) {
    const win = element.ownerDocument.defaultView, variable = THEME_ROLES.find(item => item.role === value.role)?.variable;
    const raw = variable && win.getComputedStyle(element).getPropertyValue(variable).trim();
    cached.set(value.role, !raw || !!win.CSS?.supports && !win.CSS.supports("color", raw));
  }
  return cached.get(value.role);
}
function themeCSS(element, value) { return roleMissing(element, value) ? "var(--text-normal)" : colorCSS(value); }
function invalidateThemeColors() { roleCache = new WeakMap(); resolvedCache = new WeakMap(); }
// Probe in the canvas's document/context. CSS variable aliases and style settings
// are resolved by the browser, including popout windows and theme overrides.
function resolveColor(element, value) {
  value = normalizeColor(value);
  if (typeof value === "string") return value;
  let cached = resolvedCache.get(element);
  if (!cached) { cached = new Map(); resolvedCache.set(element, cached); }
  const key = value?.role || "default";
  if (cached.has(key)) return cached.get(key);
  const hex = resolveComputedColor(element, value); cached.set(key, hex); return hex;
}
function resolveComputedColor(element, value) { return resolveCSSColor(element,themeCSS(element,value)||"var(--text-normal)"); }
function resolveCSSColor(element, color) {
  const doc = element.ownerDocument, win = doc.defaultView;
  const probe = doc.createElement("span");
  probe.style.position = "absolute"; probe.style.visibility = "hidden";
  probe.style.color = color;
  element.appendChild(probe);
  const computed = win.getComputedStyle(probe).color; probe.remove();
  const channels = computed.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (channels) return `#${channels.slice(1, 4).map(n => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, "0")).join("")}`;
  const exact = normalizeColor(computed); if (exact) return exact;
  // Modern themes may use oklch(), lab() or display-p3. Canvas converts the
  // browser-computed CSS color into the editor's sRGB HEX representation.
  const canvas = doc.createElement("canvas"); canvas.width = canvas.height = 1;
  const ctx = canvas.getContext?.("2d", { willReadFrequently: true });
  if (ctx) { ctx.fillStyle = computed; ctx.fillRect(0, 0, 1, 1); return `#${[...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map(n => n.toString(16).padStart(2, "0")).join("")}`; }
  return "#808080";
}
function themePalette(element) {
  return THEME_ROLES.map(item => ({ ...item, value: { kind: "theme", role: item.role }, hex: resolveColor(element, { kind: "theme", role: item.role }),
    missing: roleMissing(element, { kind: "theme", role: item.role }) }));
}
function themeKey(element) {
  const style = element.ownerDocument.defaultView.getComputedStyle(element);
  return JSON.stringify([themePalette(element).map(item => [item.hex, item.missing]), style.color, style.backgroundColor, style.fontFamily, style.fontSize,
    ...["--background-primary", "--background-secondary", "--background-modifier-border", "--tag-color", "--tag-background", "--link-color", "--text-accent"]
      .map(name => style.getPropertyValue(name))]);
}
module.exports = { resolveColor, resolveCSSColor, themePalette, themeCSS, invalidateThemeColors, themeKey };
