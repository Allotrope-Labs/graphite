const { tr } = require("../engine/i18n");
const { cleanSymbolPaths } = require("../engine/symbols");
const { computeBBox } = require("../engine/geometry");
const { INPUT_DEFAULTS, singleButton } = require('./input/input-profile');
const { bindingLabel } = require('./input/binding-codes');
const SVG_NS = "http://www.w3.org/2000/svg";
const SIZE = 24;
const PADDING = 8;

// An independent, click-through confirmation indicator. It owns no menu and
// receives only candidates which have already passed the recognition guards.
class SymbolSuggestionIndicator {
  constructor(surface, onHide) {
    this.onHide = onHide;
    this.doc = surface.ownerDocument;
    this.element = this.doc.createElement("div");
    this.element.className = "graphite-symbol-suggestion";
    this.indicator = this.doc.createElement("div");
    this.indicator.className = "graphite-symbol-suggestion-indicator";
    this.icon = this.doc.createElementNS(SVG_NS, "svg");
    this.icon.setAttribute("viewBox", "0 0 24 24");
    this.indicator.appendChild(this.icon);
    this.element.appendChild(this.indicator);
    surface.appendChild(this.element);
    this.reset();
  }

  get isAvailable() { return Boolean(this.target); }

  reset() {
    this.sequence = 0;
    this.lastTargetSequence = 0;
    this.recentStrokes = new Map();
    this.hide();
  }

  strokeCompleted(stroke) {
    this.sequence++;
    if (stroke?.id) this.recentStrokes.set(stroke.id, this.sequence);
    for (const [id, sequence] of this.recentStrokes) {
      if (this.sequence - sequence >= 2) this.recentStrokes.delete(id);
    }
    if (this.target && this.sequence - this.target.sequence >= 2) this.hide();
  }

  sync(suggestions) {
    let next = null;
    for (const suggestion of suggestions) {
      const sequence = Math.max(0, ...suggestion.strokeIds.map(id => this.recentStrokes.get(id) || 0));
      if (!sequence || this.sequence - sequence >= 2 || sequence < this.lastTargetSequence ||
          (sequence === this.lastTargetSequence && !this.target)) continue;
      if (!next || sequence > next.sequence) next = { suggestion, sequence };
    }
    if (!next) { this.hide(); return; }
    if (this.target?.suggestion.match.symbol !== next.suggestion.match.symbol) this.renderIcon(next.suggestion.match.symbol);
    this.target = next;
    this.lastTargetSequence = next.sequence;
    this.element.classList.add("is-visible");
    this.element.setAttribute("aria-hidden", "false");
    this.updateLabel();
    if (this.viewport) this.updateViewport(this.viewport);
  }

  updateLabel(input=this.input || INPUT_DEFAULTS) {
    this.input=input;
    if (!this.target) return;
    const button=singleButton(input)?tr("боковая", "side"):tr("нижняя", "lower");
    this.element.setAttribute('aria-label',tr("Заменить на {0}: {1} кнопка пера или {2}", "Replace with {0}: press the {1} pen button or {2}", this.target.suggestion.match.symbol, button, bindingLabel(input.lower)));
  }

  renderIcon(symbol) {
    while (this.icon.firstChild) this.icon.removeChild(this.icon.firstChild);
    const paths = cleanSymbolPaths(symbol, { minX: 0, minY: 0, maxX: 100, maxY: 100 }, 32);
    const box = computeBBox(paths.flat()), width = box.maxX - box.minX, height = box.maxY - box.minY;
    const scale = 16 / Math.max(1, width, height), cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;
    for (const points of paths) {
      const path = this.doc.createElementNS(SVG_NS, "path");
      path.setAttribute("d", points.map((point, i) => `${i ? "L" : "M"}${12 + (point.x - cx) * scale},${12 + (point.y - cy) * scale}`).join(" "));
      path.setAttribute("fill", symbol === "•" ? "currentColor" : "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "1.6");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      this.icon.appendChild(path);
    }
  }

  updateViewport({ zoom, origin }) {
    this.viewport = { zoom, origin: { ...origin } };
    if (!this.target) return;
    const box = this.target.suggestion.bbox;
    this.element.style.left = `${require('./menu-placement').indicatorX(box,origin,zoom,SIZE,this.side)}px`;
    this.element.style.top = `${(box.maxY - origin.y) * zoom + PADDING}px`;
  }

  hide() {
    if (this.target) this.onHide?.();
    this.target = null;
    this.element.classList.remove("is-visible");
    this.element.setAttribute("aria-hidden", "true");
  }

  destroy() { this.reset(); this.element.remove(); }
}

module.exports = { SymbolSuggestionIndicator };
