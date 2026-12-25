const { tr, localized } = require("../../engine/i18n");
const { FIELD_DEFAULTS } = require("../../engine/field-profile");
const { RECOGNITION_DEFAULTS } = require("../../engine/recognition-options");
const { DEFAULT_SYMBOL_MODE } = require("../../engine/symbol-templates");
const { FACTORY_DEFAULTS } = require("../default-preferences");
const features=require('../features');
const schema = localized(() => {
const CATEGORIES = Object.freeze([
  ["controls",tr("Управление", "Controls"),"sliders-horizontal"], ["appearance",tr("Внешний вид", "Appearance"),"palette"], ["pie",tr("Pie-Menu", "Pie menu"),"pie-chart"],
  ["alternative",tr("Меню фигур", "Shape menus"),"shapes"],
  ["ergonomics",tr("Распознавание", "Recognition"),"wand-2"], ["calibration",tr("Калибровка", "Calibration"),"scan-line",true],
  ["system",tr("Оборудование", "Hardware"),"cpu"], ["vdb",tr("Поля и VDB", "Fields & VDB"),"grid"],
  ['advanced',tr('Дополнительно','Advanced'),'settings-2'], ["storage",tr("Хранение и перенос", "Storage & transfer"),"hard-drive"],
  ["guides",tr("Гайды и начало работы", "Guides & setup"),"book-open"],
  ["network",tr("Сетевые настройки", "Network settings"),"globe"],
  ["about",tr("О плагине", "About"),"info"]
].filter(([id])=>id!=='network'||features.networkSettings).map(([id,label,icon,beta=false]) => Object.freeze({id,label,icon,beta})));
/** @typedef {{id:string,category:string,label:string,description:string,default:*,type:string,
 * scope:string,apply:string,min?:number,max?:number,step?:number,unit?:string,options?:Object,beta?:boolean}} SettingDescriptor */
const descriptors = [];
function setting(id, category, label, description, value, extra = {}) {
  const configured = id.split(".").reduce((object,key) => object?.[key],FACTORY_DEFAULTS);
  descriptors.push(Object.freeze({ id, category, label, description, default: configured === undefined ? value : configured,
    type: typeof value === "boolean" ? "boolean" : typeof value === "number" ? "number" : "select",
    scope: "vault", apply: "presentation", ...extra }));
}
for(const [id,group,label,description] of require('./integrations').integrationOptions())
  setting(id,'advanced',label,description,true,{apply:group==='startup'?'startup':'presentation'});
setting('newDocumentFormat','storage',tr("Формат новых конспектов", "Format for new drawings"),tr("Существующие документы сохраняют свой формат.", "Existing drawings keep their current format."),FACTORY_DEFAULTS.newDocumentFormat,{apply:'new-document',options:require('../storage/formats').names});
setting('viewportMode','storage',tr("Отрисовка холста", "Canvas rendering"),tr("Выбор видимых штрихов.", "Choose which strokes to draw on screen."),'auto',{options:{auto:tr("Автоматически", "Automatic"),full:tr("Весь документ", "Entire drawing"),nodes:tr("По полям", "By field"),strokes:tr("По штрихам", "By stroke"),'strokes-shadow':tr("Проверка границ", "Check boundaries")}});
setting('showRecoveryNotice','storage',tr("Уведомления о резервных копиях", "Backup reminders"),tr("При запуске показывать количество копий, которые нужно проверить.", "At startup, show how many backups need your attention."),FACTORY_DEFAULTS.showRecoveryNotice,{apply:'startup'});
setting("smoothZoom","controls",tr("Плавный зум", "Smooth zoom"),tr("Мягкий разгон и затухание масштаба.", "Ease into and out of each zoom change."),true);
setting("scratchErase","controls",tr("Штриховое удаление", "Scratch out to erase"),tr("Зигзаг по чернилам удаляет затронутые штрихи; доступно Undo.", "Scribble a zigzag over strokes to erase them. Use Undo to bring them back."),RECOGNITION_DEFAULTS.scratchErase,{apply:"next-batch"});
setting("scratchSensitivity","controls",tr("Чувствительность распознавания", "Scratch-out sensitivity"),tr("Насколько легко штриховка включает ластик.", "How easily a scribble triggers the eraser."),FACTORY_DEFAULTS.scratchSensitivity,{min:0,max:100,step:1,unit:"%",apply:"next-gesture"});
setting('beginnerMode','controls',tr("Режим новичка", "Beginner mode"),tr("Контекстные подсказки на холсте.", "Show tips for what you’re doing on the canvas."),true);
setting('menuSide','controls',tr("Сторона новых меню", "Menu side"),tr("Расположение индикаторов и меню штрихов.", "Choose where stroke indicators and menus appear."),'right',{options:{left:tr("Слева", "Left"),right:tr("Справа", "Right")}});
setting('quickSetupEnabled','guides',tr("Включить быстрые настройки", "Show Quick setup"),tr("Кнопка над индикатором масштаба.", "Show a button above the zoom indicator."),false);
setting('onlineContentEnabled','network',tr('Разрешить доступ к сети','Allow network access'),tr('Обновлять новости, суммы сборов и Зал славы через Cloudflare Pages, при сбое — через GitHub Raw.','Update news, funding totals and the Hall of Fame via Cloudflare Pages, with GitHub Raw as a fallback.'),false);
setting('canvasCursorStyle','appearance',tr("Курсор холста", "Canvas cursor"),tr("Вид указателя при письме и перемещении.", "Choose a pointer for writing and panning."),'crosshair',
  {options:{crosshair:tr("Перекрестие", "Crosshair"),'hollow-dot':tr("Полая точка", "Hollow dot"),'filled-dot':tr("Заполненная точка", "Solid dot"),none:tr("Без курсора", "Hidden")}});
setting("smoothScroll","controls",tr("Плавная прокрутка", "Smooth scrolling"),tr("Инерционная прокрутка колёсиком.", "Let the canvas glide when you scroll with the mouse wheel."),true);
for (const [id,label] of [["zoomSpeed",tr("Скорость зума", "Zoom speed")],["scrollSpeed",tr("Скорость прокрутки", "Scroll speed")],["panSpeed",tr("Скорость pan", "Pan speed")]])
  setting(id,"controls",label,tr("Множитель скорости. Pan применяется после распознавания перемещения, без скачка камеры.", "Adjust the speed multiplier. It kicks in once Graphite detects a pan so the canvas won’t jump."),1,{min:.25,max:3,step:.05,unit:"×"});
setting("panInertia","controls",tr("Инерция pan", "Pan momentum"),tr("Продолжать движение камеры после отпускания.", "Let the canvas keep moving after you let go."),true);
for (const [key,label,description,options] of require('../input/input-profile').INPUT_FIELDS)
  setting(`input.${key}`,key === "profile" ? "system" : "controls",label,description,FACTORY_DEFAULTS.input[key],{scope:"device",apply:"idle-input",options});
setting("quickEditEnabled","controls",tr("Быстрое редактирование", "Quick Edit"),tr("Редактировать поля при удержании кнопки пера или назначенной клавиши.", "Hold the pen button or its assigned key to edit fields."),true);
setting("showVdb","vdb",tr("Показывать VDB", "Show VDB fields"),tr("Показывать поля постоянно, в том числе во время письма.", "Keep fields visible, even while you write."),false);
setting("animations","appearance",tr("Анимации", "Animations"),tr("Системное уменьшение движения всегда имеет приоритет.", "Your system’s reduced motion setting always takes priority."),true);
setting("appearance.accent","appearance",tr("Цвет акцента интерфейса", "Interface accent color"),tr("Выделение, селекторы и меню Graphite.", "Used for selections, pickers, and menus in Graphite."),null,{type:"color"});
for(const [page,title]of [["main",tr("Основной режим", "Main page")],["alternative",tr("Альтернативный режим", "Alternate page")]])
  for(const [key,label]of [["selection",tr("Выделенный элемент", "Selected sector")],["separator",tr("Разделяющие линии", "Dividers")],["cursor",tr("Курсор", "Cursor")]])
    setting(`appearance.pie.${page}.${key}`,"appearance",`${label} · ${title}`,tr("Цвет Pie-menu: цвет темы или точный HEX.", "Choose a theme color or enter a hex code for the pie menu."),null,{type:"color",group:`pie-${page}`,inherit:page==="alternative"?`appearance.pie.main.${key}`:key==="selection"?"appearance.accent":undefined});
setting("appearance.baseInk","appearance",tr("Цвет базовых штрихов", "Default ink color"),tr("Цвет обычной рукописи, включая существующие штрихи без собственного цвета.", "The color of ordinary handwriting, including existing strokes without a custom color."),null,{type:"color"});
setting("penDefaults.smoothing","appearance",tr("Сглаживание по умолчанию", "Default smoothing"),tr("Базовое сглаживание и отметка сброса в Pie-menu.", "Default smoothing and reset point in the pie menu."),50,{min:0,max:100,step:5,unit:"%",apply:"next-gesture"});
setting("penDefaults.width","appearance",tr("Толщина по умолчанию", "Default width"),tr("Базовая толщина и отметка сброса в Pie-menu.", "Default stroke width and reset point in the pie menu."),2,{min:.5,max:6,step:.25,unit:tr("px холста", "canvas px"),apply:"next-gesture"});
setting("appearance.quickHighlight.color","appearance",tr("Цвет быстрого выделения", "Quick highlight color"),tr("Цвет для следующего быстрого выделения.", "Color to use the next time you apply Quick highlight."),null,{type:"color",apply:"next-action"});
setting("appearance.quickHighlight.increase","appearance",tr("Утолщение быстрого выделения", "Extra width for Quick highlight"),tr("Насколько утолщать выбранные штрихи.", "How much thicker to make selected strokes."),75,{min:0,max:150,step:15,unit:"%",apply:"next-action"});
setting("appearance.accentInk","appearance",tr("Цвет акцентной ручки", "Accent pen color"),tr("Цвет новых штрихов акцентной ручки.", "The color of new strokes drawn with the accent pen."),null,{type:"color",apply:"next-gesture"});
setting("newCanvasMode","appearance",tr("Бумага новых рисунков", "Paper for new drawings"),tr("Только для новых документов. Бумага существующего рисунка хранится в нём.", "Only applies to new drawings. Existing drawings store their paper settings in the file."),"a4-grid",{apply:"new-document",options:{"a4-grid":tr("Лист с сеткой", "Grid paper"),"free-dots":tr("Свободное полотно", "Freeform canvas")}});
const labels = { automaticFormatting:[tr("Автоформатирование", "Autoformat"),tr("Автоматическая геометрия и символы. Существующие объекты и инструменты доступны независимо.", "Recognize shapes and symbols as you write. You can always use tools and edit existing objects.")],
  recognizeLines:[tr("Распознавать линии", "Recognize lines"),tr("Преобразовывать новые свободные штрихи в линии.", "Turn new freehand strokes into straight lines.")],
  recognizeRectangles:[tr("Распознавать прямоугольники", "Recognize rectangles"),tr("Включая рамки, собранные из нескольких сторон.", "Includes frames drawn one side at a time.")],
  recognizeAngles:[tr("Распознавать углы", "Recognize corners"),tr("Углы и незамкнутые прямоугольные контуры.", "Recognize corners and open rectangular outlines.")],
  recognizeEllipses:[tr("Распознавать эллипсы", "Recognize ellipses"),tr("Преобразовывать замкнутые овальные контуры.", "Turn closed oval outlines into smooth ellipses.")],
  recognizeWaves:[tr("Распознавать волны", "Recognize waves"),tr("Распознавать волнообразные выделяющие жесты.", "Recognize wavy underlines as selection gestures.")],
  geometrySnap:[tr("Привязка геометрии", "Snap to shapes"),tr("Соединять подходящие концы линий и сторон фигур.", "Join nearby line ends and edges of shapes.")],
  gridSnap:[tr("Привязка к сетке", "Snap to grid"),tr("Магнитное выравнивание новых геометрических фигур на бумаге с сеткой.", "Align new shapes with the grid on grid paper.")],
  arrowGestures:[tr("Жест стрелки", "Arrow gesture"),tr("Линия и наконечник распознаются как одна стрелка.", "Recognize a line and an arrowhead as a single arrow.")] };
for (const [id,[label,description]] of Object.entries(labels)) setting(id,"ergonomics",label,description,RECOGNITION_DEFAULTS[id],{apply:"next-batch"});
for (const [id,label] of [["lineSensitivity",tr("Чувствительность линий", "Line sensitivity")],["ellipseSensitivity",tr("Чувствительность эллипсов", "Ellipse sensitivity")]])
  setting(id,"ergonomics",label,tr("Больше — мягче допуски. Применяется к следующему пакету распознавания.", "Higher values allow more variation. Applies to the next group of strokes."),1,{min:.5,max:2,step:.1,apply:"next-batch"});
setting("lineMinVoxels","ergonomics",tr("Минимальная длина линии", "Minimum line length"),tr("Длина в ячейках текущего документа.", "Length in grid cells in the current drawing."),12,{min:4,max:32,step:1,unit:tr("ячеек", "cells"),apply:"next-batch"});
for (const [id,label] of [["rectanglePreset",tr("Прямоугольники", "Rectangles")],["cornerPreset",tr("Углы", "Corners")],["wavePreset",tr("Волны", "Waves")]])
  setting(id,"ergonomics",label,tr("Стандартный пресет сохраняет поведение 0.17.4.", "Standard uses the same tolerance as Graphite 0.17.4."),"standard",{options:{strict:tr("Строго", "Strict"),standard:tr("Стандартно", "Standard"),soft:tr("Мягко", "Relaxed")},apply:"next-batch"});
const pieNumbers = [
  ["minPressure",tr("Порог давления", "Pressure threshold"),.38,.05,.95,.01,""],
  ["intentMinPressure",tr("Минимальный порог Intent Hold", "Intent Hold minimum pressure"),0,0,.95,.01,""],
  ["intentPacketLimit",tr("Пакеты компенсации", "Compensation packets"),4,0,20,1,""],
  ["maxPressure",tr("Давление максимальной скорости", "Pressure for fastest opening"),.95,.06,1,.01,""],
  ["holdDelayMs",tr("Тихая выдержка", "Hold delay"),180,0,2000,10,tr("мс", "ms")], ["slowMs",tr("Заполнение при пороге", "Fill time at threshold"),400,50,2000,10,tr("мс", "ms")],
  ["fastMs",tr("Заполнение при максимуме", "Fill time at maximum pressure"),150,20,2000,10,tr("мс", "ms")],
  ["holdDeadZonePx",tr("Зона тихой выдержки", "Movement during hold"),4.6,0,100,.1,"CSS px"],
  ["loadDeadZonePx",tr("Зона загрузки", "Movement during fill"),12,0,100,.5,"CSS px"], ["menuDeadZonePx",tr("Зона центра меню", "Neutral center"),34,0,96,1,"CSS px"] ];
for (const [key,label,value,min,max,step,unit] of pieNumbers)
  setting(`pieMenu.${key}`,"pie",label,tr("Локальная настройка ввода. Проверяется в тестовом поле; применяется со следующего жеста.", "Applies to your next gesture on this device. Try it on the test pad."),value,{min,max,step,unit,scope:"device",apply:"next-gesture"});
setting("pressureSource","system",tr("Источник давления", "Pressure source"),tr("По умолчанию Pointer Events; Windows native включается явно. При недоступности native используется Pointer Events.", "Pointer Events is the default. If you enable Windows Native and it’s unavailable, Graphite falls back to Pointer Events."),"pointer",{scope:"device",apply:"idle-input",options:{auto:tr("Автоматически", "Automatic"),pointer:"Pointer Events",native:tr("Windows native", "Windows Native")}});
setting("pieMenu.huionFix","system","Huion Fix",tr("Восстановление после ложных отрывов и запоздавших событий кнопки или клавиши.", "Handle brief breaks in pen contact and late button or key presses."),false,{scope:"device",apply:"idle-input"});
setting("pieMenu.mousePressure","pie",tr("Давление для мыши", "Mouse pressure"),tr("Имитация нажима мышью в тестовом поле и на холсте.", "Simulate pen pressure for the mouse on the test pad and canvas."),.85,{min:.1,max:1,step:.01,scope:"device",apply:"next-gesture"});
setting("symbols.mode","ergonomics",tr("Режим форматирования", "Symbol recognition mode"),tr("Преобразовывать символы автоматически или предлагать варианты.", "Replace recognized symbols automatically or suggest matches."),DEFAULT_SYMBOL_MODE,{beta:true,apply:"next-batch",options:{auto:tr("Автоматически", "Automatic"),suggest:tr("Предлагать", "Suggest"),off:tr("Выключено", "Off")}});
setting("symbols.sensitivity","calibration",tr("Чувствительность символов", "Symbol sensitivity"),tr("Порог сходства личных образцов.", "How closely a symbol needs to match your own samples."),.75,{min:.5,max:1,step:.01,apply:"next-batch"});
setting("symbols.gestureMode","calibration",tr("Проверка порядка движений", "Check stroke order"),tr("Учитывать последовательность штрихов личных примеров.", "Compare the order of your strokes with your samples."),"veto",{apply:"next-batch",options:{off:tr("Выключено", "Off"),veto:tr("Проверять", "Require a match"),soft:tr("Мягко", "Relaxed")}});
setting("symbols.standaloneBullets","calibration",tr("Отдельные буллеты", "Standalone bullets"),tr("Распознавать маленькие буллеты вне списка.", "Recognize small bullet points outside lists."),false,{apply:"next-batch"});
for (const [id,label,min,max,step,unit] of [
  ["cellSize",tr("Размер клетки VDB", "VDB cell size"),8,96,8,tr("px холста", "canvas px")], ["paddingCells",tr("Отступ VDB", "VDB padding"),0,8,1,tr("ячеек", "cells")],
  ["smoothingCells",tr("Сглаживание VDB", "VDB smoothing"),0,4,1,tr("ячеек", "cells")], ["blockingMaxGapCells",tr("Максимальная щель", "Maximum gap"),0,16,1,tr("ячеек", "cells")],
  ["clusterXRadiusFast",tr("Радиус X: быстро", "Horizontal radius while writing"),24,120,4,tr("px холста", "canvas px")], ["clusterXRadiusSlow",tr("Радиус X: пауза", "Horizontal radius after a pause"),12,80,2,tr("px холста", "canvas px")],
  ["clusterYRadius",tr("Вертикальный радиус", "Vertical radius"),8,40,2,tr("px холста", "canvas px")], ["fastTimeGapMs",tr("Быстрая пауза", "Fast writing limit"),100,1000,50,tr("мс", "ms")],
  ["lineTolerancePx",tr("Допуск строки", "Baseline tolerance"),8,32,2,tr("px холста", "canvas px")]])
  setting(id,"vdb",label,tr("Значение для новых документов. Существующий рисунок изменяется только отдельной командой ниже.", "Applies to new drawings. To update this drawing, use the rebuild button below."),FIELD_DEFAULTS[id],{min,max,step,unit,apply:"new-document"});
setting('language','appearance',tr("Язык интерфейса", "Interface language"),tr("Язык меню, подсказок и команд Graphite.", "Choose the language for Graphite’s menus, hints, and commands."),FACTORY_DEFAULTS.language,{options:{ru:'Русский',en:'English'}});
// Device storage and validation must retain preferences for the full build.
// Only visible settings participate in search, controls and resets.
const SETTINGS = Object.freeze(descriptors.filter(({id,category})=>{
  if(category==='network')return features.networkSettings;
  if(id==='pressureSource')return features.nativePenPressure;
  if(id==='input.nativeDiagnostics')return features.nativePenPressure && features.developerTools;
  if(id==='isolatedMatchers')return features.nativeSearch || features.nativeGraph;
  return category!=='advanced' || features[id]!==false;
}));
return { CATEGORIES, STORED_SETTINGS:Object.freeze(descriptors), SETTINGS, SETTINGS_BY_ID: new Map(SETTINGS.map(item => [item.id,item])) };
});
module.exports = {
  get CATEGORIES() { return schema().CATEGORIES; },
  get STORED_SETTINGS() { return schema().STORED_SETTINGS; },
  get SETTINGS() { return schema().SETTINGS; },
  get SETTINGS_BY_ID() { return schema().SETTINGS_BY_ID; }
};
