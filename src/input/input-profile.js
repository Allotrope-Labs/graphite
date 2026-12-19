// No device probing: a profile describes interpretation, never transport.
const PROFILES = Object.freeze({ dual:"Универсальный · две кнопки", huion:"Huion", wacom:"Wacom",
  surface:"Microsoft Surface", single:"Однокнопочное перо" });
const KEYS = Object.freeze(Object.fromEntries([...Array.from({length:24}, (_,i)=>`F${i+1}`), "Space"].map(code=>[code,code])));
const INPUT_DEFAULTS = Object.freeze({profile:"dual", lower:"F9", upper:"F8", eraser:true,
  pan:true, pinch:true, inertia:true, undo:true, redo:true, palm:true, nativeDiagnostics:false});
const INPUT_FIELDS = [
  ["profile","Профиль устройства","Surface и однокнопочное перо: клик — действие, двойной клик — эскиз, удержание — быстрое редактирование.",PROFILES],
  ["lower","Нижняя кнопка пера","Назначьте ту же клавишу в драйвере. Двигайте перо или мышь без нажатия ЛКМ. Для старого профиля выберите Space.",KEYS],
  ["upper","Верхняя кнопка пера","Клик переключает эскиз, удержание 250 мс включает быстрое редактирование.",KEYS],
  ["eraser","Аппаратный ластик","Обратный наконечник стирает штрихи при касании, без зигзага."],
  ["nativeDiagnostics","Диагностика Windows Native","Только на время записи отчёта: дополнительно проверить сигналы HID Windows. Для обычной работы достаточно Pointer Events."],
  ["pan","Навигация двумя пальцами","Перемещать холст вслед за двумя пальцами."],
  ["pinch","Масштабирование","Сводить и разводить два пальца для изменения масштаба."],
  ["inertia","Инерция жестов","Продолжать перемещение и масштабирование после отпускания."],
  ["undo","Тап двумя пальцами","Отменить последнее изменение."],
  ["redo","Тап тремя пальцами","Повторить отменённое изменение."],
  ["palm","Защита от ладони","Игнорировать широкие касания и касания сразу после письма."]
];
function singleButton(input) { return input.profile === "surface" || input.profile === "single"; }
function normalizeInput(input) {
  const next = {...INPUT_DEFAULTS};
  for (const [key,,,options] of INPUT_FIELDS) {
    const value = input?.[key];
    if (options ? typeof value === 'string' && Object.hasOwn(options,value) : typeof value === 'boolean') next[key]=value;
  }
  if (next.lower===next.upper) { next.lower=INPUT_DEFAULTS.lower; next.upper=INPUT_DEFAULTS.upper; }
  return Object.freeze(next);
}
module.exports = { INPUT_DEFAULTS, INPUT_FIELDS, normalizeInput, singleButton };
