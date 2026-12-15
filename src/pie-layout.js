const ACTIONS = Object.freeze({
  transform: { label: "Трансформация", shortLabel: "Трансформ.", icon: "move", toolId: "transform" },
  scissors: { label: "Ножницы", icon: "scissors", toolId: "scissors" },
  paperclip: { label: "Скрепка", icon: "paperclip", toolId: "paperclip" },
  spacing: { label: "Раздвинуть", icon: "between-horizontal-start", toolId: "spacing" },
  "highlighter-pen": { label: "Текстовыделитель", shortLabel: "Маркер", icon: "highlighter", penId: "highlighter-pen" },
  "comment-pen": { label: "Перо комментариев", shortLabel: "Коммент.", icon: "message-square", penId: "comment-pen" },
  "accent-pen": { label: "Акцентная ручка", shortLabel: "Акцент", icon: "pen-line", penId: "accent-pen" },
  "primary-pen": { label: "Основная ручка", shortLabel: "Основная", icon: "pen-line", penId: "primary-pen" },
  width: { label: "Ширина", icon: "width", settingId: "width" },
  smoothing: { label: "Сглаживание", shortLabel: "Сглажив.", icon: "smoothing", settingId: "smoothing" },
  color: { label: "Цвет", icon: "palette", settingId: "color" },
  penType: { label: "Вид пера", icon: "pen-tool", settingId: "penType" },
  noti: { label: "Noti", icon: "noti", description: "Say hello to Graphite’s cat." }
});
const SIX_IDS = ["top","upper-right","lower-right","bottom","lower-left","upper-left"];
const EIGHT_IDS = ["top","upper-right","right","lower-right","bottom","lower-left","left","upper-left"];
const DEFAULT_LAYOUT = Object.freeze({ count: 6, profiles: {
  6: { tools: ["transform","scissors","paperclip","spacing","highlighter-pen","comment-pen"],
    settings: ["width","smoothing","color","penType","noti","accent-pen"] },
  8: { tools: ["transform","scissors",null,"paperclip","spacing","highlighter-pen",null,"comment-pen"],
    settings: ["width","smoothing",null,"color","penType","noti",null,"accent-pen"] }
} });
function allowedPieAction(id) { return typeof id === "string" && Object.hasOwn(ACTIONS,id); }
function normalizePieLayout(raw) {
  const profiles = {};
  for (const count of [6,8]) {
    profiles[count] = {};
    for (const page of ["tools","settings"]) {
      const input = raw?.profiles?.[count]?.[page];
      profiles[count][page] = Array.from({ length: count }, (_, index) => {
        const id = Array.isArray(input) ? input[index] ?? null : DEFAULT_LAYOUT.profiles[count][page][index];
        return allowedPieAction(id) ? id : null;
      });
    }
  }
  return { count: raw?.count === 8 ? 8 : 6, profiles };
}
function layoutSectors(layout, page = "tools") {
  layout = normalizePieLayout(layout);
  const ids = layout.count === 8 ? EIGHT_IDS : SIX_IDS;
  return layout.profiles[layout.count][page].map((actionId,index) => ({
    id: ids[index], angle: -90 + index * 360 / layout.count, halfAngle: 180 / layout.count,
    tone: layout.count === 6 ? [1,2,3,1,3,2][index] : index % 3 + 1,
    actionId, ...(ACTIONS[actionId] || { label: "Пусто", icon: "", reserved: true })
  }));
}
module.exports = { PIE_ACTIONS: ACTIONS, DEFAULT_LAYOUT, SIX_IDS, EIGHT_IDS,
  allowedPieAction, normalizePieLayout, layoutSectors };
