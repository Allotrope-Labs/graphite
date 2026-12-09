const { FIELD_DEFAULTS } = require("../../engine/field-profile");
const { RECOGNITION_DEFAULTS } = require("../../engine/recognition-options");
const { FACTORY_DEFAULTS } = require("../default-preferences");
const CATEGORIES = Object.freeze([
  ["controls","Управление","sliders-horizontal"], ["appearance","Внешний вид","palette"], ["pie","Pie-Menu","pie-chart"],
  ["alternative","Альт. меню фигур","shapes"],
  ["ergonomics","Эргономика и форматирование","wand-2"], ["calibration","Калибровка","scan-line"],
  ["system","Система и оборудование","cpu"], ["vdb","VDB и дополнительно","grid"]
].map(([id,label,icon]) => Object.freeze({id,label,icon})));
/** @typedef {{id:string,category:string,label:string,description:string,default:*,type:string,
 * scope:string,apply:string,min?:number,max?:number,step?:number,unit?:string,options?:Object}} SettingDescriptor */
const descriptors = [];
function setting(id, category, label, description, value, extra = {}) {
  const configured = id.split(".").reduce((object,key) => object?.[key],FACTORY_DEFAULTS);
  descriptors.push(Object.freeze({ id, category, label, description, default: configured === undefined ? value : configured,
    type: typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "select",
    scope: "vault", apply: "presentation", ...extra }));
}
setting("smoothZoom","controls","Плавный зум","Мягкий разгон и затухание масштаба.",true);
setting("smoothScroll","controls","Плавная прокрутка","Инерционная прокрутка колёсиком.",true);
for (const [id,label] of [["zoomSpeed","Скорость зума"],["scrollSpeed","Скорость прокрутки"],["panSpeed","Скорость pan"]])
  setting(id,"controls",label,"Множитель скорости. Pan применяется после распознавания перемещения, без скачка камеры.",1,{min:.25,max:3,step:.05,unit:"×"});
setting("panInertia","controls","Инерция pan","Продолжать движение камеры после отпускания.",true);
setting("showHints","appearance","Подсказки на холсте","Показывать справочные подсказки и статус выбранного инструмента.",true);
setting("showVdb","vdb","Показывать VDB","Диагностические границы полей; не изменяет рисунок.",true);
setting("animations","appearance","Анимации","Системное уменьшение движения всегда имеет приоритет.",true);
setting("newCanvasMode","appearance","Бумага новых рисунков","Только для новых документов. Бумага существующего рисунка хранится в нём.","a4-grid",{apply:"new-document",options:{"a4-grid":"Лист с сеткой","free-dots":"Свободное полотно"}});
const labels = { automaticFormatting:["Автоформатирование","Автоматическая геометрия и символы. Существующие объекты и инструменты доступны независимо."],
  recognizeLines:["Распознавать линии","Преобразовывать новые свободные штрихи в линии."],
  recognizeRectangles:["Распознавать прямоугольники","Включая рамки, собранные из нескольких сторон."],
  recognizeAngles:["Распознавать углы","Углы и незамкнутые прямоугольные контуры."],
  recognizeEllipses:["Распознавать эллипсы","Преобразовывать замкнутые овальные контуры."],
  recognizeWaves:["Распознавать волны","Распознавать волнообразные выделяющие жесты."],
  angleSnap:["Выравнивание направлений","Фиксировать направления линий с шагом 45°."],
  geometrySnap:["Привязка геометрии","Соединять подходящие концы линий и сторон фигур."],
  gridSnap:["Привязка к сетке","Магнитное выравнивание новых геометрических фигур на бумаге с сеткой."],
  arrowGestures:["Жест стрелки","Линия и наконечник распознаются как одна стрелка."],
  scratchErase:["Штриховое удаление","Зигзаг по чернилам удаляет затронутые штрихи; доступно Undo."] };
for (const [id,[label,description]] of Object.entries(labels)) setting(id,"ergonomics",label,description,RECOGNITION_DEFAULTS[id],{apply:"next-batch"});
for (const [id,label] of [["lineSensitivity","Чувствительность линий"],["ellipseSensitivity","Чувствительность эллипсов"]])
  setting(id,"ergonomics",label,"Больше — мягче допуски. Применяется к следующему пакету распознавания.",1,{min:.5,max:2,step:.1,apply:"next-batch"});
setting("lineMinVoxels","ergonomics","Минимальная длина линии","Длина в ячейках текущего документа.",12,{min:4,max:32,step:1,unit:"ячеек",apply:"next-batch"});
for (const [id,label] of [["rectanglePreset","Прямоугольники"],["cornerPreset","Углы"],["wavePreset","Волны"]])
  setting(id,"ergonomics",label,"Стандартный пресет сохраняет поведение 0.17.4.","standard",{options:{strict:"Строго",standard:"Стандартно",soft:"Мягко"},apply:"next-batch"});
const pieNumbers = [
  ["minPressure","Порог давления",.65,.05,.95,.01,""], ["maxPressure","Давление максимальной скорости",.95,.06,1,.01,""],
  ["holdDelayMs","Тихая выдержка",350,0,2000,10,"мс"], ["slowMs","Заполнение при пороге",400,50,2000,10,"мс"],
  ["fastMs","Заполнение при максимуме",150,20,2000,10,"мс"],
  ["holdDeadZonePx","Зона тихой выдержки",4.8,0,100,.1,"CSS px"],
  ["loadDeadZonePx","Зона загрузки",12,0,100,.5,"CSS px"], ["menuDeadZonePx","Зона центра меню",34,0,96,1,"CSS px"] ];
for (const [key,label,value,min,max,step,unit] of pieNumbers)
  setting(`pieMenu.${key}`,"pie",label,"Локальная настройка ввода. Проверяется в тестовом поле; применяется со следующего жеста.",value,{min,max,step,unit,scope:"device",apply:"next-gesture"});
setting("pressureSource","system","Источник давления","По умолчанию Pointer Events; Windows native включается явно. При недоступности native используется Pointer Events.","pointer",{scope:"device",apply:"idle-input",options:{auto:"Автоматически",pointer:"Pointer Events",native:"Windows native"}});
setting("pieMenu.huionFix","system","Huion Fix","Восстановление после ложных отрывов и запоздавших событий кнопки/Space.",false,{scope:"device",apply:"idle-input"});
setting("symbols.mode","calibration","Режим символов","Незавершённая калибровка не мешает письму и геометрии.","auto",{apply:"next-batch",options:{auto:"Автоматически",suggest:"Предлагать",off:"Выключено"}});
setting("symbols.sensitivity","calibration","Чувствительность символов","Порог сходства личных образцов.",.75,{min:.5,max:1,step:.01,apply:"next-batch"});
setting("symbols.gestureMode","calibration","Проверка порядка движений","Учитывать последовательность штрихов личных примеров.","veto",{apply:"next-batch",options:{off:"Выключено",veto:"Проверять",soft:"Мягко"}});
setting("symbols.standaloneBullets","calibration","Отдельные буллеты","Распознавать маленькие буллеты вне списка.",false,{apply:"next-batch"});
for (const [id,label,min,max,step,unit] of [
  ["cellSize","Размер клетки VDB",8,96,8,"px холста"], ["paddingCells","Отступ VDB",0,8,1,"ячеек"],
  ["smoothingCells","Сглаживание VDB",0,4,1,"ячеек"], ["blockingMaxGapCells","Максимальная щель",0,16,1,"ячеек"],
  ["clusterXRadiusFast","Радиус X: быстро",24,120,4,"px холста"], ["clusterXRadiusSlow","Радиус X: пауза",12,80,2,"px холста"],
  ["clusterYRadius","Вертикальный радиус",8,40,2,"px холста"], ["fastTimeGapMs","Быстрая пауза",100,1000,50,"мс"],
  ["lineTolerancePx","Допуск строки",8,32,2,"px холста"]])
  setting(id,"vdb",label,"Значение для новых документов. Существующий рисунок изменяется только отдельной командой ниже.",FIELD_DEFAULTS[id],{min,max,step,unit,apply:"new-document"});
module.exports = { CATEGORIES, SETTINGS: Object.freeze(descriptors), SETTINGS_BY_ID: new Map(descriptors.map(item => [item.id,item])) };
