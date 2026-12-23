const { tr } = require("../../engine/i18n");
const { InputCapabilities } = require('../input/input-trace');
const { mapped } = require('../input/key-bindings');
const { modified, composing, numpadNavigation } = require('../input/binding-codes');

// This pad only observes local DOM events. It works without an open drawing,
// never creates a stroke or history entry, and does not retain the helper.
function mountInputCheck(modal, group) {
  const actions = modal.el('div', group, 'graphite-input-check-actions');
  modal.button(actions, tr("Проверить перо", "Test pen"), () => start('pen'));
  modal.button(actions, tr("Проверить сенсорный экран", "Test touchscreen"), () => start('touch'));
  if(require('../features').developerTools)modal.button(actions, tr("Записать события", "Record input"), () => {
    modal.afterClose = () => modal.plugin.inputDiagnosticCommand(true);
    modal.close();
  });
  if(require('../features').developerTools)modal.el('p', group, 'graphite-settings-help', tr("Проверки проходят в тестовом поле. Запись закроет настройки и соберёт события на активном холсте за 15 секунд.", "Try your pen or touchscreen on the test pad. Recording closes settings and captures 15 seconds of input on the active canvas."));
  const pad = modal.el('div', group, 'graphite-input-check-pad');
  pad.tabIndex = 0;
  pad.setAttribute('role', 'group');
  const output = modal.el('p', group, 'graphite-settings-help');
  output.setAttribute('role', 'status');
  let capabilities, mode, input;
  const release = () => {
    for (const id of capabilities?.active.keys() || []) {
      if (pad.hasPointerCapture?.(id)) pad.releasePointerCapture(id);
    }
    capabilities = null;
    pad.hidden = output.hidden = true;
  };
  const show = () => {
    const native = modal.plugin.penPressureSource?.status || (modal.plugin.isWindowsNativeAvailable?.() ? tr("выключен", "off") : tr("недоступен", "unavailable"));
    const text = capabilities.summary(input) + (require('../features').nativePenPressure ? ` · Windows Native: ${native}` : '');
    if (output.textContent !== text) output.textContent = text;
  };
  function start(kind) {
    release();
    mode = kind;
    input = modal.store.confirmed.input;
    capabilities = new InputCapabilities();
    pad.hidden = output.hidden = false;
    pad.textContent = mode === 'pen'
      ? tr("Проведите линию с нажимом, нажмите кнопки в воздухе и при касании. Попробуйте обратный наконечник.", "Draw a line with varying pressure. Press the buttons while hovering and while touching the pad. Try the eraser end, too.")
      : tr("Коснитесь поля одним, двумя и тремя пальцами одновременно. Ниже показан максимум касаний.", "Touch the pad with one finger, then two, then three at once. The highest count appears below.");
    pad.focus();
    show();
  }
  const observe = event => {
    if (!capabilities || event.pointerType !== mode) return;
    if (event.cancelable) event.preventDefault();
    if (event.type === 'pointerdown') {
      try { pad.setPointerCapture(event.pointerId); } catch { /* The host may have taken this gesture. */ }
    }
    if (event.type === 'lostpointercapture' && pad.hasPointerCapture?.(event.pointerId)) return;
    capabilities.observe(event);
    show();
  };
  for (const type of ['pointerdown','pointerrawupdate','pointermove','pointerup','pointercancel','lostpointercapture'])
    pad.addEventListener(type, observe);
  pad.addEventListener('contextmenu', event => event.preventDefault());
  for (const type of ['keydown', 'keyup']) pad.addEventListener(type, event => {
    if (!capabilities || mode !== 'pen' || modified(event) || composing(event) || numpadNavigation(event) ||
        !(mapped(event, input.lower) || mapped(event, input.upper))) return;
    event.preventDefault();
    capabilities.observe(event, input);
    show();
  });
  release();
  return { suspend: release, destroy: release, syncInput(next) {
    if (capabilities && (next.profile!==input.profile || next.lower!==input.lower || next.upper!==input.upper)) release();
  } };
}

module.exports = { mountInputCheck };
