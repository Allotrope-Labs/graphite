const { tr } = require("../engine/i18n");
const ACTIONS = Object.freeze({
  transform: { get label() { return tr("Трансформация", "Transform"); }, get shortLabel() { return tr("Трансформ.", "Transform"); }, icon: "move", toolId: "transform" },
  scissors: { get label() { return tr("Ножницы", "Scissors"); }, icon: "scissors", toolId: "scissors" },
  paperclip: { get label() { return tr("Скрепка", "Paperclip"); }, icon: "paperclip", toolId: "paperclip" },
  spacing: { get label() { return tr("Раздвинуть", "Split"); }, icon: "between-horizontal-start", toolId: "spacing" },
  "highlighter-pen": { get label() { return tr("Текстовыделитель", "Highlighter"); }, get shortLabel() { return tr("Маркер", "Highlight"); }, icon: "highlighter", penId: "highlighter-pen" },
  "comment-pen": { get label() { return tr("Перо комментариев", "Whisper Ink"); }, get shortLabel() { return tr("Коммент.", "Whisper Ink"); }, icon: "message-square", penId: "comment-pen" },
  "accent-pen": { get label() { return tr("Акцентная ручка", "Accent pen"); }, get shortLabel() { return tr("Акцент", "Accent"); }, icon: "pen-line", penId: "accent-pen" },
  "primary-pen": { get label() { return tr("Основная ручка", "Main pen"); }, get shortLabel() { return tr("Основная", "Main"); }, icon: "pen-line", penId: "primary-pen" },
  width: { get label() { return tr("Ширина", "Width"); }, icon: "width", settingId: "width" },
  smoothing: { get label() { return tr("Сглаживание", "Smoothing"); }, get shortLabel() { return tr("Сглажив.", "Smooth"); }, icon: "smoothing", settingId: "smoothing" },
  color: { get label() { return tr("Цвет", "Color"); }, icon: "palette", settingId: "color" },
  penType: { get label() { return tr("Вид пера", "Pen type"); }, icon: "pen-tool", settingId: "penType" },
  noti: { label: "Noti", icon: "noti", get description() { return tr("Поздоровайтесь с котом Graphite.", "Say hello to Graphite’s cat."); } }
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
    actionId, ...(ACTIONS[actionId] || { icon: "", reserved: true }),
    get label() { return ACTIONS[actionId]?.label || tr("Пусто", "Empty"); },
    get description() { return ACTIONS[actionId]?.description; },
    get shortLabel() { return ACTIONS[actionId]?.shortLabel; }
  }));
}
module.exports = { PIE_ACTIONS: ACTIONS, DEFAULT_LAYOUT, SIX_IDS, EIGHT_IDS,
  allowedPieAction, normalizePieLayout, layoutSectors };
