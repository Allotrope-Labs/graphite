const { primitiveEnabled } = require('../engine/recognition-options');
const { DEFAULT_ALTERNATIVE_MENUS } = require('./alternative-layout');
const { normalizePenSettings } = require('./pen-settings');
const {singleButton,INPUT_DEFAULTS}=require('./input/input-profile');
const {bindingLabel}=require('./input/binding-codes');

const shapes = { ellipse:'Эллипс', wave:'Волна', rectangle:'Прямоугольник' };
const families = { ellipse:['сослаться','ссылки'], wave:['форматировать','стиль'], rectangle:['структурировать','структура'] };
const join = parts => parts.filter(Boolean).join(' · ');
let serial = 0;

// Only the configured slots are relevant here. Availability for an actual
// shape is decided once by the menu, including late recognition results.
function writingHint(registry, options, compact, pie) {
  const parts = [];
  for (const [primitive, name] of Object.entries(shapes)) {
    if (!primitiveEnabled(primitive, options)) continue;
    const slots = registry?.menus.get(primitive)?.slots || [];
    const ids = [...new Set(slots.map(slot => slot.toolId).filter(id => registry.tools.has(id)))];
    if (!ids.length) continue;
    const family = Object.keys(families).find(key => ids.every(id => DEFAULT_ALTERNATIVE_MENUS[key].includes(id)));
    const action = ids.length === 1 ? registry.tools.get(ids[0]).label :
      family ? families[family][Number(compact)] : 'меню действий';
    parts.push(`${compact && primitive === 'rectangle' ? 'Рамка' : name} — ${action}`);
  }
  return join(parts) || (pie ? 'Удерживайте перо с нажимом для Pie-Menu' : '');
}

function pieHint(pie, compact, key, button) {
  const page = pie.section === 'tools' ? 'Основной режим' : 'Альтернативный режим';
  if (pie.pendingRelease || pie.cancelSelection) return `Pie-Menu · ${page}`;
  if (pie.sectionButton?.isHeld) return pie.sectionButton.keyHeld ? `Отпустите ${key}` : 'Сначала отпустите кнопку пера';
  if (pie.activeReset) {
    const defaults = normalizePenSettings(pie.getPenDefaults?.());
    const reset = { width:`ширину ${Number(defaults.width.toFixed(2))} px`, smoothing:`сглаживание ${defaults.smoothing}%`, color:'цвет по умолчанию' };
    return `Отпустите перо — вернуть ${reset[pie.activeReset.resetId]}`;
  }
  const sector = pie.activeSector;
  if (!sector || sector.reserved) return compact ? `${key} — сменить раздел · Центр — отмена` :
    `${page} · ${button} или ${key} — сменить раздел · Отрыв в центре отменяет выбор`;
  if (!sector.settingId) return `${sector.label} · Отпустите перо для выбора`;
  const next = sector.settingId === 'color' ? 'выберите цвет' : sector.settingId === 'penType' ? 'выберите вид пера' : 'настройте ползунок';
  return `${sector.label} · Отпустите перо, затем ${next}`;
}

function blocked(view) {
  return !view.ready || view.closing || view.loadedFile !== view.file || view.inputBlocked() ||
    view.session?.conflict || view.engine.document.captureInk;
}

function hintText(view, base, compact) {
  if (blocked(view)) return '';
  const pie = view.pieMenu, panel = view.smoothingPanel, menu = view.alternativeMenu;
  const input=view.input || INPUT_DEFAULTS, key=bindingLabel(input.lower), single=singleButton(input);
  const button=single?'Боковая кнопка пера':'Нижняя кнопка пера';
  if (pie?.isPresenting) return pieHint(pie,compact,key,button);
  if (pie?.isCharging) return 'Удерживайте перо для открытия Pie-Menu';
  if (panel?.pinned) {
    if (panel.settingId === 'color') return 'Выберите цвет · Esc — отменить';
    if (panel.settingId === 'penType') return 'Выберите вид пера · Esc — закрыть';
    return 'Перетащите ползунок и отпустите · Enter — применить · Esc — отменить';
  }
  if (view.filePicker?.session || view.tagPicker?.session || view.embedPicker?.session || view.colorPicker?.session ||
      view.reservePanel?.session || view.flashcards?.menu || view.strokeLinks?.menu || view.markdownEmbeds?.reading) return '';
  if (view.panState) return 'Отпустите кнопку для завершения перемещения';
  if (view.panInertia || view.zoomMotion || view.zoomPreview || view.wheelScroll || view.strokeLinks?.navigation?.motion) return '';
  if (view.foldEditor?.session) return 'Рамка · Перетащите ручку · Esc — отменить';
  if (view.toolHost?.mode || view.toolHost?.adapter) return '';
  if (view.sketchMode) return `Эскиз · ${single?'Двойной клик':'Верхняя кнопка пера'} или ${bindingLabel(input.upper)} — вернуться к письму`;
  const shape = shapes[menu?.target?.stroke.primitive] || 'Фигура';
  if (menu?.isOpen) {
    if (menu.hintCovered) return '';
    const labels = [...new Set(menu.buttons.map(item => item.hintLabel).filter(Boolean))];
    return labels.length ? join([shape, ...labels.slice(0, compact ? 1 : 3)]) : '';
  }
  const gesture = compact ? key : `${button} или ${key}`;
  if (view.symbolSuggestion?.target) return `${gesture} — принять символ`;
  if (menu?.target) return `${shape} · ${gesture} — открыть меню`;
  return base;
}

class BeginnerHint {
  constructor(view) {
    this.view = view;
    const doc = view.contentEl.ownerDocument;
    this.win = doc.defaultView;
    this.element = doc.createElement('div');
    this.element.id = `graphite-beginner-${++serial}`;
    this.element.className = 'graphite-beginner-hint';
    this.element.hidden = true;
    view.bottomBar.appendChild(this.element);
    this.frame = null;
    this.motion = view.motionQuery;
    this.onMotion = () => { if (this.motion.matches && this.animation) this.showLatest(); };
    this.motion?.addEventListener?.('change', this.onMotion);
  }

  invalidate() {
    if (this.frame !== null || !this.view || this.view.preferences?.beginnerMode === false) return;
    this.frame = this.win.requestAnimationFrame(() => { this.frame = null; this.sync(); });
  }

  sync(reconfigure = false) {
    const view = this.view;
    if (!view) return;
    if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
    this.frame = null;
    const enabled = view.preferences?.beginnerMode !== false && !view.closing;
    const compact = view.viewportSize?.width < 620;
    if (reconfigure || compact !== this.compact) this.base = undefined;
    this.compact = compact;
    if (enabled) this.base ??= writingHint(view.alternativeMenu?.registry, view.engine.options || {}, compact, !!view.pieMenu);
    const text = enabled ? hintText(view, this.base, compact) : '';
    // Never leave old instructions over a blocking surface or a disabled view.
    const immediate = !enabled || this.motion?.matches || !this.element.animate ||
      (!text && (this.element.hidden || !view.navigationBusy || blocked(view)));
    if (text === this.text && !(immediate && this.animation)) return;
    if (!!text !== !!this.text) this.describe(!!text);
    this.text = text;
    if (immediate) return this.showLatest();
    if (this.element.hidden) this.showLatest();
    this.fade(this.element.textContent === text);
  }

  showLatest() {
    this.cancelFade();
    if (this.element.textContent !== this.text) this.element.textContent = this.text;
    if (this.element.hidden !== !this.text) this.element.hidden = !this.text;
  }

  fade(entering) {
    // While fading out, coalesce sector changes into one swap at zero opacity.
    // Reverse from the same point on the symmetric easing curve if needed.
    if (this.animation && this.entering === entering) return;
    const progress = this.animation ? (this.animation.currentTime || 0) / this.duration : 1;
    this.cancelFade();
    this.entering = entering;
    this.duration = entering ? 150 : 90;
    // The empty keyframe inherits the theme's opacity, including forced colors.
    const animation = this.animation = this.element.animate([{opacity:0}, {}], {
      duration:this.duration, easing:'ease-in-out', direction:entering ? 'normal' : 'reverse', fill:'both'
    });
    if (progress < 1) animation.currentTime = (1 - progress) * this.duration;
    animation.onfinish = () => {
      if (this.animation !== animation) return;
      if (entering) return this.cancelFade();
      this.showLatest();
      if (this.text) this.fade(true);
    };
    animation.oncancel = () => { if (this.animation === animation) this.showLatest(); };
  }

  cancelFade() {
    if (!this.animation) return;
    this.animation.onfinish = this.animation.oncancel = null;
    this.animation.cancel();
    this.animation = null;
  }

  describe(visible) {
    const canvas = this.view.scrollEl, key = 'aria-describedby';
    const ids = (canvas.getAttribute(key) || '').split(/\s+/).filter(id => id && id !== this.element.id);
    if (visible) ids.push(this.element.id);
    if (ids.length) canvas.setAttribute(key, ids.join(' '));
    else canvas.removeAttribute(key);
  }

  destroy() {
    if (!this.view) return;
    if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
    this.motion?.removeEventListener?.('change', this.onMotion);
    this.cancelFade();
    this.describe(false);
    this.element.remove();
    this.view = null;
  }
}

module.exports = { BeginnerHint, hintText, writingHint };
