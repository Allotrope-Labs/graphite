const { INPUT_DEFAULTS } = require('./input-profile');
function mapped(event, code) {
  return event.code === code || (!event.code && code === 'Space' && event.key === ' ');
}
function reserved(event, allowControl=false) {
  const el = event.target;
  return event.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
    el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName || '') ||
    el?.closest?.("input, textarea, select, [contenteditable='true'], .modal-container, .menu, .cm-editor") ||
    (!allowControl && mapped(event,'Space') && (el?.closest?.("button, a, [role='button']") || /^(BUTTON|A)$/.test(el?.tagName || '')));
}
function lowerKey(event, input = INPUT_DEFAULTS) { return mapped(event,input.lower) && !reserved(event,true); }
module.exports={ mapped, reserved, lowerKey };
