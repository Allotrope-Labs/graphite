const { NOTES_PATH } = require("./icon-resource");
const { drawing } = require("./graph-data");
class NodeDecorator {
  constructor() { this.nodes = new Map(); this.color = 0; this.template = null; }
  reconcile(nodes) {
    const alive = new Set(nodes);
    for (const node of this.nodes.keys()) if (!alive.has(node)) this.release(node);
    for (const node of nodes) this.decorate(node);
  }
  setColor(color) {
    if (color === null || color === this.color) return;
    this.color = color;
    for (const state of this.nodes.values()) if (state.graphic) state.graphic.tint = color;
  }
  decorate(node) {
    if (!drawing(node.id) || this.nodes.has(node)) return;
    const originals = {}, decorator = this;
    for (const name of ["initGraphics", "render", "clearGraphics"]) {
      if (typeof node[name] !== "function") continue;
      const original = originals[name] = node[name];
      node[name] = function(...args) {
        if (name === "clearGraphics") decorator.clear(node);
        const result = original.apply(this, args);
        if (name !== "clearGraphics") decorator.sync(node);
        return result;
      };
    }
    this.nodes.set(node, { originals, wrappers: Object.fromEntries(Object.keys(originals).map(name => [name, node[name]])) });
    this.sync(node);
  }
  sync(node) {
    const state = this.nodes.get(node), circle = node.circle;
    if (!state || !circle || circle.destroyed) return;
    // Use the renderer's own Graphics constructor: never mix PIXI versions.
    if (!state.graphic || state.graphic.parent !== circle) {
      this.clear(node);
      const graphic = state.graphic = this.template?.clone ? this.template.clone() : new circle.constructor();
      graphic.name = "graphite-file-icon"; graphic.eventMode = "none"; graphic.interactive = false;
      // PIXI's native circle is drawn at (100,100), radius 100. Flatten SVG once.
      const doc = node.renderer.containerEl.ownerDocument;
      // Graphics cannot consume Path2D. Sample an SVG path once into small
      // line segments; the retained GPU geometry is reused on every frame.
      if (!this.template) {
      const svg = doc.createElementNS("http://www.w3.org/2000/svg", "path"); svg.setAttribute("d", NOTES_PATH);
      const parts = NOTES_PATH.split(/(?=M)/);
      graphic.lineStyle({ width: 2.25 * 3.1, color: 0xffffff, alpha: 1, cap: "round", join: "round" });
      for (const part of parts) {
        svg.setAttribute("d", part); const length = svg.getTotalLength();
        for (let distance = 0; distance <= Math.ceil(length); distance++) {
          const point = svg.getPointAtLength(Math.min(length, distance));
           const x = 100 + (point.x - 26.8) * 3.1, y = 100 + (point.y - 26.8) * 3.1;
          if (!distance) graphic.moveTo(x, y); else graphic.lineTo(x, y);
        }
      }
      if (graphic.clone) this.template = graphic.clone();
      }
      circle.addChild(graphic);
    }
    const graphic = state.graphic;
    graphic.tint = this.color;
    const scale = node.renderer.scale ?? node.renderer.targetScale ?? 1;
    const diameter = (node.getSize?.() || 8) * 2 * scale * (node.renderer.nodeScale || 1) / (node.renderer.containerEl.ownerDocument.defaultView.devicePixelRatio || 1);
    graphic.alpha = Math.max(0, Math.min(1, (diameter - 12) / 8));
    graphic.visible = graphic.alpha > 0;
  }
  clear(node) { const state = this.nodes.get(node); state?.graphic?.destroy?.(); if (state) state.graphic = null; }
  release(node) {
    const state = this.nodes.get(node); if (!state) return;
    this.clear(node);
    for (const [name, original] of Object.entries(state.originals)) if (node[name] === state.wrappers[name]) node[name] = original;
    this.nodes.delete(node);
  }
  close() {
    for (const node of this.nodes.keys()) this.release(node);
    this.template?.destroy(); this.template = null;
  }
}
module.exports = { NodeDecorator };
