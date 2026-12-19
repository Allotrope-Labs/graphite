const { INPUT_DEFAULTS } = require('./input-profile');
const { physicalCode, modified, composing, numpadNavigation } = require('./binding-codes');
function mapped(event, code) {
  // Once held, the physical release still belongs to us after a Num Lock,
  // modifier, focus or composition change.
  return physicalCode(event) === code && (event.type==='keyup' || !numpadNavigation(event) && !composing(event));
}
function reserved(event, allowControl=false) {
  const el = event.target;
  return composing(event) || modified(event) ||
    el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName || '') ||
    el?.closest?.("input, textarea, select, [contenteditable='true'], .modal-container, .menu, .cm-editor") ||
    (!allowControl && mapped(event,'Space') && (el?.closest?.("button, a, [role='button']") || /^(BUTTON|A)$/.test(el?.tagName || '')));
}
function lowerKey(event, input = INPUT_DEFAULTS) { return mapped(event,input.lower) && !reserved(event,true); }
module.exports={ mapped, reserved, lowerKey };
