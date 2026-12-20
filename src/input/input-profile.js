const { tr, localized } = require("../../engine/i18n");
// No device probing: a profile describes interpretation, never transport.
const PROFILES = Object.freeze({ get dual() { return tr("Универсальный · две кнопки", "Universal · Two buttons"); }, huion:"Huion", wacom:"Wacom",
  surface:"Microsoft Surface", get single() { return tr("Однокнопочное перо", "Single-button pen"); } });
const { BINDING_CODES } = require('./binding-codes');
const INPUT_DEFAULTS = Object.freeze({profile:"dual", lower:"F9", upper:"F8", eraser:true,
  pan:true, pinch:true, inertia:true, undo:true, redo:true, palm:true, nativeDiagnostics:false});
const fields = localized(() => [
  ["profile",tr("Профиль устройства", "Device profile"),tr("Выберите свой планшет или тип пера. Профиль определяет, как Graphite реагирует на нажатия и удержание кнопок пера.", "Choose your tablet or pen type. This tells Graphite how to handle button presses and holds."),PROFILES],
  ["lower",tr("Нижняя кнопка пера", "Lower pen button"),tr("Подтверждение действия, переключение раздела Pie и перемещение холста.", "Confirm actions, switch pie menu pages, and pan the canvas."),BINDING_CODES],
  ["upper",tr("Верхняя кнопка пера", "Upper pen button"),tr("Клик переключает эскиз, удержание 250 мс включает быстрое редактирование.", "Press to toggle sketch mode. Hold for 250 ms to use Quick Edit."),BINDING_CODES],
  ["eraser",tr("Аппаратный ластик", "Pen eraser"),tr("Обратный наконечник стирает штрихи при касании, без зигзага.", "Flip your pen over and touch a stroke to erase it. No need to scribble it out.")],
  ["nativeDiagnostics",tr("Диагностика Windows Native", "Windows Native diagnostics"),tr("Только на время записи отчёта: дополнительно проверить сигналы HID Windows. Для обычной работы достаточно Pointer Events.", "Include Windows HID signals when recording a diagnostic report. For everyday writing, Pointer Events is enough.")],
  ["pan",tr("Навигация двумя пальцами", "Two-finger pan"),tr("Перемещать холст вслед за двумя пальцами.", "Drag two fingers to move around the canvas.")],
  ["pinch",tr("Масштабирование", "Zoom"),tr("Сводить и разводить два пальца для изменения масштаба.", "Pinch or spread two fingers to zoom out or in.")],
  ["inertia",tr("Инерция жестов", "Gesture momentum"),tr("Продолжать перемещение и масштабирование после отпускания.", "Let the canvas keep moving or zooming briefly after you lift your fingers.")],
  ["undo",tr("Тап двумя пальцами", "Two-finger tap"),tr("Отменить последнее изменение.", "Undo the last change.")],
  ["redo",tr("Тап тремя пальцами", "Three-finger tap"),tr("Повторить отменённое изменение.", "Redo the last change you undid.")],
  ["palm",tr("Защита от ладони", "Palm rejection"),tr("Игнорировать широкие касания и касания сразу после письма.", "Ignore broad touches and touches just after you lift your pen.")]
]);
function singleButton(input) { return input.profile === "surface" || input.profile === "single"; }
function normalizeInput(input) {
  const next = {...INPUT_DEFAULTS};
  for (const [key,,,options] of fields()) {
    const value = input?.[key];
    if (options ? typeof value === 'string' && Object.hasOwn(options,value) : typeof value === 'boolean') next[key]=value;
  }
  if (next.lower===next.upper) { next.lower=INPUT_DEFAULTS.lower; next.upper=INPUT_DEFAULTS.upper; }
  return Object.freeze(next);
}
module.exports = { INPUT_DEFAULTS, get INPUT_FIELDS() { return fields(); }, PROFILES, normalizeInput, singleButton };
