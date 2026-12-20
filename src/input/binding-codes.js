const { tr } = require("../../engine/i18n");
// Persist physical codes. Display labels must never be used to match a key:
// for example, both A and Ф on a standard keyboard produce KeyA.
const labels = {
  get Space() { return tr("Пробел", "Space"); }, Backquote:'`', Minus:'-', Equal:'=', BracketLeft:'[', BracketRight:']',
  Backslash:'\\', Semicolon:';', Quote:"'", Comma:',', Period:'.', Slash:'/', IntlBackslash:'ISO \\',
  NumpadAdd:'Num +', NumpadSubtract:'Num -', NumpadMultiply:'Num *', NumpadDivide:'Num /',
  NumpadDecimal:'Num .', NumpadComma:'Num ,', NumpadEqual:'Num ='
};
for (let i=1; i<=24; i++) labels[`F${i}`]=`F${i}`;
for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') labels[`Key${letter}`]=letter;
for (let i=0; i<10; i++) {
  labels[`Digit${i}`]=String(i);
  labels[`Numpad${i}`]=`Num ${i}`;
}
const BINDING_CODES=Object.freeze(labels);
function bindingLabel(code) { return Object.hasOwn(BINDING_CODES,code) ? BINDING_CODES[code] : '—'; }
function physicalCode(event) { return event.code || (event.key===' ' ? 'Space' : ''); }
function modified(event) { return event.ctrlKey || event.altKey || event.metaKey || event.shiftKey; }
function composing(event) { return event.isComposing || event.keyCode===229 || event.key==='Dead' || event.key==='Process'; }
function numpadNavigation(event) {
  return /^Numpad(?:[0-9]|Decimal|Comma)$/.test(event.code) &&
    (event.getModifierState?.('NumLock')===false || /^(?:Arrow\w+|PageUp|PageDown|Home|End|Clear|Insert|Delete)$/.test(event.key));
}
module.exports={BINDING_CODES,bindingLabel,physicalCode,modified,composing,numpadNavigation};
