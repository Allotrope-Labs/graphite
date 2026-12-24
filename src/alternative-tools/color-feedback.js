const { solidPaint } = require('../ink-paints');
const TEXT_COLOR_MS = 160 / 1.75;
const WAVE_FADE_MS = 180 / 1.75;

class ColorFeedback {
  constructor(view, svg) {
    this.view = view;
    this.svg = svg;
    this.animations = new Set();
    this.layer = null;
  }

  style(element) {
    const style = element?.ownerDocument?.defaultView?.getComputedStyle(element);
    return style && {stroke:solidPaint(style.stroke), fill:solidPaint(style.fill), opacity:style.opacity};
  }

  capture(stroke, targets) {
    const paths = targets.map(target => {
      const path = this.view.strokePaths.get(target.id), style = this.style(path);
      return { id: target.id, stroke: style?.stroke, fill: style?.fill };
    });
    const ids = new Set(targets.map(target => target.id));
    const text = [];
    for (const node of this.view.engine.getNodes()) {
      if (node.renderMode !== "text" || !node.strokes.some(item => ids.has(item.id))) continue;
      const layer = this.view.renderedNodes.get(node.id)?.nodeLayer;
      text.push({ id: node.id, colors: [...(layer?.children || [])].map(element => this.style(element)?.fill) });
    }
    return { wave: stroke ? this.view.createStrokePath(stroke, true) : null, paths, text };
  }

  animate(element, keyframes, duration, cleanup = () => {}) {
    if (!element?.animate) { cleanup(); return; }
    const animation = element.animate(keyframes, { duration, easing: "ease-out" });
    this.animations.add(animation);
    const win = element.ownerDocument?.defaultView;
    let timer;
    const finish = () => {
      if (!this.animations.delete(animation)) return;
      win?.clearTimeout?.(timer);
      animation.onfinish = animation.oncancel = null;
      cleanup();
    };
    animation.onfinish = animation.oncancel = finish;
    timer = win?.setTimeout?.(() => { animation.cancel(); finish(); }, duration);
  }

  play({ wave, paths, text }) {
    if (this.view.motionQuery?.matches) return;
    for (const previous of paths) {
      const path = this.view.strokePaths.get(previous.id), style = this.style(path);
      if (!path || !previous.stroke || !style || previous.stroke === style.stroke) continue;
      const from = { stroke: previous.stroke }, to = { stroke: style.stroke };
      if (previous.fill !== "none" && style.fill !== "none") { from.fill = previous.fill; to.fill = style.fill; }
      this.animate(path, [from, to], TEXT_COLOR_MS);
    }
    for (const previous of text) {
      const layer = this.view.renderedNodes.get(previous.id)?.nodeLayer;
      [...(layer?.children || [])].forEach((element, index) => {
        const from = previous.colors[index], to = this.style(element)?.fill;
        if (from && to && from !== to) this.animate(element, [{ fill: from }, { fill: to }], TEXT_COLOR_MS);
      });
    }
    this.fade(wave);
  }

  fade(wave) {
    if (!wave || this.view.motionQuery?.matches) return;
    if (!this.layer) {
      this.layer = this.svg("g", { class: "graphite-color-feedback", "aria-hidden": "true", "pointer-events": "none" });
      const foreground = this.view.markdownEmbeds?.foregroundLayer;
      if (foreground?.parentNode) foreground.parentNode.insertBefore(this.layer, foreground);
      else this.view.svg.appendChild(this.layer);
    }
    this.layer.appendChild(wave);
    const opacity = wave.style.opacity || this.style(wave)?.opacity || 1;
    // A copied comment may carry its own opacity. Let the resting CSS state
    // take over after the fade, without overriding the animated value.
    wave.style.opacity = "";
    wave.classList.add("is-fading");
    this.animate(wave, [{ opacity: Number(opacity) }, { opacity: 0 }], WAVE_FADE_MS, () => wave.parentNode?.removeChild(wave));
  }

  clear() {
    for (const animation of [...this.animations]) {
      const finish = animation.oncancel;
      animation.onfinish = animation.oncancel = null;
      animation.cancel(); finish?.();
    }
    this.layer?.parentNode?.removeChild(this.layer);
    this.layer = null;
  }
}

module.exports = { ColorFeedback, TEXT_COLOR_MS, WAVE_FADE_MS };
