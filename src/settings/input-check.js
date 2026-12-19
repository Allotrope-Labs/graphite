const { InputCapabilities } = require('../input/input-trace');
const { mapped } = require('../input/key-bindings');
const { singleButton } = require('../input/input-profile');

// This pad only observes local DOM events. It works without an open drawing,
// never creates a stroke or history entry, and does not retain the helper.
function mountInputCheck(modal, panel) {
  const group = modal.el('section', panel, 'graphite-settings-group');
  modal.el('h4', group, 'graphite-settings-group-title', 'Диагностика');
  const actions = modal.el('div', group, 'graphite-input-check-actions');
  modal.button(actions, 'Проверить перо', () => start('pen'));
  modal.button(actions, 'Проверить сенсорный экран', () => start('touch'));
  modal.button(actions, 'Записать события', () => {
    modal.afterClose = () => modal.plugin.inputDiagnosticCommand(true);
    modal.close();
  });
  modal.el('p', group, 'graphite-settings-help', 'Проверки проходят в тестовом поле. Запись закроет настройки и соберёт события на активном холсте за 15 секунд.');
  const pad = modal.el('div', group, 'graphite-input-check-pad');
  pad.tabIndex = 0;
  pad.setAttribute('role', 'group');
  const output = modal.el('p', group, 'graphite-settings-help');
  output.setAttribute('role', 'status');
  let capabilities, mode;
  const release = () => {
    for (const id of capabilities?.active.keys() || []) {
      if (pad.hasPointerCapture?.(id)) pad.releasePointerCapture(id);
    }
    capabilities = null;
    pad.hidden = output.hidden = true;
  };
  const show = () => {
    const native = modal.plugin.penPressureSource?.status || (modal.plugin.isWindowsNativeAvailable?.() ? 'выключен' : 'недоступен');
    const text = `${capabilities.summary()} · Windows Native: ${native}`;
    if (output.textContent !== text) output.textContent = text;
  };
  function start(kind) {
    release();
    mode = kind;
    capabilities = new InputCapabilities();
    pad.hidden = output.hidden = false;
    pad.textContent = mode === 'pen'
      ? 'Проведите линию с нажимом, нажмите кнопки в воздухе и при касании. Попробуйте обратный наконечник.'
      : 'Коснитесь поля одним, двумя и тремя пальцами одновременно. Ниже показан максимум касаний.';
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
    const input = modal.store.confirmed.input;
    if (!capabilities || mode !== 'pen' || event.isComposing || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
        !(mapped(event, input.lower) || mapped(event, input.upper))) return;
    event.preventDefault();
    capabilities.observe(event, input);
    show();
  });
  release();
  return { suspend: release, destroy: release };
}

function controlsHelp(input) {
  const buttons = singleButton(input)
    ? 'Боковая кнопка: клик — действие, двойной клик — эскиз, удержание — быстрое редактирование. Перемещайте холст двумя пальцами или с клавишей ' + input.lower + '.'
    : `Нижняя кнопка или ${input.lower} — действие у фигуры, с движением — перемещение холста. Верхняя кнопка или ${input.upper} — эскиз или быстрое редактирование.`;
  return `${buttons} В открытом Pie кнопка или ${input.lower} меняет страницу. Для старого назначения Space выберите его в списке или перенастройте драйвер на F9.`;
}

module.exports = { mountInputCheck, controlsHelp };
