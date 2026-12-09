const COMMON_ACTIONS = Object.freeze(["stroke-link","stroke-files","stroke-tags","text-color","stroke-width","quick-highlight"]);
const RECTANGLE_ACTIONS = Object.freeze(["flashcard","callout","markdown-embed"]);
const DEFAULT_ALTERNATIVE_MENUS = Object.freeze({ ellipse: ["stroke-link","stroke-files","stroke-tags"],
  wave: ["quick-highlight","text-color","stroke-width"], rectangle: ["flashcard","callout","markdown-embed"] });
function actionAllowed(id, primitive) {
  return Object.hasOwn(DEFAULT_ALTERNATIVE_MENUS,primitive) &&
    (COMMON_ACTIONS.includes(id) || primitive === "rectangle" && RECTANGLE_ACTIONS.includes(id));
}
function normalizeAlternativeMenus(raw) {
  const result = {};
  for (const primitive of Object.keys(DEFAULT_ALTERNATIVE_MENUS)) {
    const slots = raw?.[primitive], seen = new Set();
    result[primitive] = Array.from({length:3}, (_,index) => {
      const id = Array.isArray(slots) ? slots[index] ?? null : DEFAULT_ALTERNATIVE_MENUS[primitive][index];
      if (!actionAllowed(id,primitive) || seen.has(id)) return null;
      seen.add(id); return id;
    });
  }
  return result;
}
module.exports = { COMMON_ACTIONS, RECTANGLE_ACTIONS, DEFAULT_ALTERNATIVE_MENUS, actionAllowed, normalizeAlternativeMenus };
