const { tr } = require("./i18n");
const legacyDefaults = require("./symbol-vectors.json");
const legacyReturnArrow = {symbol:"↵",pack:"arrows",strokes:[
  [[100,0],[100,65],[90,80],[0,80]],[[30,50],[0,80],[30,110]]
]};
// Keep old leftward recordings recognizable; the displayed "result" arrow
// and the recorder's current canon turn down and RIGHT.
const returnArrow={...legacyReturnArrow,strokes:legacyReturnArrow.strokes.map(path=>path.map(([x,y])=>[100-x,y]))};
const integral=legacyDefaults.templates.find(item=>item.symbol==="∫");
const doubleIntegral={symbol:"∬",pack:"math",strokes:[
  ...integral.strokes,...integral.strokes.map(path=>path.map(([x,y])=>[x+45,y]))
]};

const CORE_STEPS = [
  { get title() { return tr("Буллеты", "Bullets"); }, symbols: ["◦", "•"] },
  { get title() { return tr("Стрелки и переходы", "Arrows and transitions"); }, symbols: ["→", "⇒"] },
  { get title() { return tr("Акценты", "Emphasis"); }, symbols: ["★", "*", "Δ"] },
  { get title() { return tr("Структура", "Structure"); }, symbols: ["#", "{", "}"] }
];
const CORE_SYMBOLS = CORE_STEPS.flatMap((step) => step.symbols);
const PACKS = [
  { id: "arrows", get title() { return tr("Стрелки", "Arrows"); }, symbols: ["←", "↑", "↓", "↵"] },
  { id: "math", get title() { return tr("Математика", "Math"); }, symbols: ["≈", "≠", "∫", "∬", "∑", "∠", "√", "∞"] },
  { id: "logic", get title() { return tr("Логика", "Logic"); }, symbols: ["∀", "∅", "⇔"] }
];
const SYMBOL_CATEGORIES = [{id:"core",get title() { return tr("Базовые", "Basics"); },symbols:CORE_SYMBOLS}]
  .concat(["math","arrows","logic"].map(id=>{
    const pack=PACKS.find(pack=>pack.id===id);
    return {id,get title(){return pack.title;},symbols:pack.symbols,optional:true};
  }));
const ALL_SYMBOLS = CORE_SYMBOLS.concat(PACKS.flatMap(pack=>pack.symbols));
const active = new Set(ALL_SYMBOLS);
const defaults = {...legacyDefaults,templates:legacyDefaults.templates.filter(item=>active.has(item.symbol)).concat(returnArrow,legacyReturnArrow,doubleIntegral)};
// Legacy entries are kept only for loading/restoring existing documents and
// personal recordings. Recognition and recorder menus use the strict allowlist.
const CATALOG = new Map(legacyDefaults.templates.concat(returnArrow,doubleIntegral).map((item) => [item.symbol, {
  symbol: item.symbol, pack: item.pack, rotationInvariant: false, maxRotation: Math.PI / 12,
  geometric: item.symbol === "•"
}]));

function enabledSymbols(settings = {}) {
  const disabled=new Set(settings?.disabledSymbols||[]);
  return new Set(SYMBOL_CATEGORIES.filter(category=>categoryEnabled(settings,category.id))
    .flatMap(category=>category.symbols).filter(symbol=>!disabled.has(symbol)));
}
function categoryEnabled(settings, id) {
  const category=SYMBOL_CATEGORIES.find(item=>item.id===id);
  return !!category&&(category.optional?(settings?.packs||[]).includes(id):!(settings?.disabledCategories||[]).includes(id));
}

module.exports = { CORE_STEPS, CORE_SYMBOLS, PACKS, SYMBOL_CATEGORIES, CATALOG, ALL_SYMBOLS, enabledSymbols, categoryEnabled, DEFAULT_TEMPLATES: defaults };
