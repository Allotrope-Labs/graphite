const { colorCSS } = require("../engine/color-values");
const { normalizeAppearance, pieColor, PIE_FALLBACKS } = require("./appearance");
const { FAN_STAGGER } = require("./pie-menu-motion");

const PIE_COLOR_DURATION = 320;
const SVG_NS = "http://www.w3.org/2000/svg";

// Runtime, sandbox and appearance preview paint the same leaves. In particular,
// a page switch must reveal the incoming divider color even though that page's
// artwork was prepared before it became visible.
class PieMenuColors {
  constructor(view) {
    this.view = view;
    this.painted = new WeakMap();
    this.wipes = new Map();
    this.tweens = new Set();
    this.onMotion = () => { if (view.motionQuery?.matches) this.finish(); };
    view.motionQuery?.addEventListener?.("change", this.onMotion);
  }
  paint(node, name, value) {
    let values = this.painted.get(node);
    if (!values) this.painted.set(node, values = new Map());
    if (values.get(name) === value) return;
    const previous = values.get(name);
    values.set(name, value);
    node.style.setProperty(name, value);
    return previous;
  }
  color(section, key) {
    return colorCSS(pieColor(this.appearance, section === "settings" ? "alternative" : "main", key)) || PIE_FALLBACKS[key];
  }
  reveal(petal, previous, color, delay = 0) {
    const divider = petal.divider;
    this.wipes.get(divider)?.();
    if (previous === color || !divider.animate || this.view.motionQuery?.matches) return;
    divider.style.stroke = previous;
    const reveal = this.view.doc.createElementNS(SVG_NS, "path");
    for (const [name, value] of Object.entries({ class: "graphite-pie-separator graphite-pie-separator-color-wipe", d: divider.getAttribute("d"), pathLength: 1 })) reveal.setAttribute(name, String(value));
    Object.assign(reveal.style, { stroke: color, strokeDasharray: "1 1", strokeLinecap: "round", pointerEvents: "none" });
    petal.artwork.insertBefore(reveal, petal.rim);
    const animation = reveal.animate([
      { strokeDashoffset: 1, strokeWidth: 1.8 },
      { strokeDashoffset: 0, strokeWidth: 1.8, offset: .85 },
      { strokeDashoffset: 0, strokeWidth: 1 }
    ], { duration: PIE_COLOR_DURATION, delay, easing: "cubic-bezier(.35,0,.35,1)", fill: "both" });
    const finish = () => {
      animation.onfinish = animation.oncancel = null; animation.cancel();
      reveal.remove(); divider.style.stroke = color;
      if (this.wipes.get(divider) === finish) this.wipes.delete(divider);
    };
    this.wipes.set(divider, finish); animation.onfinish = animation.oncancel = finish;
  }
  separator(page, petal, color, immediate) {
    const divider = petal.divider;
    if (immediate) this.wipes.get(divider)?.();
    const previous = this.paint(divider, "stroke", color);
    if (immediate || previous === undefined || page.section !== this.view.section) return;
    this.reveal(petal, previous, color);
  }
  setAppearance(raw, { immediate = false } = {}) {
    if (raw !== this.raw) this.finishTweens();
    this.raw = raw;
    this.appearance = normalizeAppearance(raw);
    immediate ||= !!this.view.motionQuery?.matches;
    if (immediate) this.finish();
    for (const [section, page] of this.view.pages) {
      const selection = this.color(section, "selection"), divider = this.color(section, "separator");
      for (const [id, slot] of page.sectorEls) {
        this.paint(slot.querySelector(".graphite-pie-sector-shape"), "--graphite-pie-accent", selection);
        const content = page.contentEls.get(id), active = content.classList.contains("is-active"), entry = page.labelEls.get(id);
        this.paint(content, "color", active ? selection : "");
        this.paint(entry.detail, "fill", active ? `color-mix(in srgb, ${selection} 55%, var(--graphite-text))` : "");
        this.separator(page, page.petals.get(id), divider, immediate);
        this.paint(entry.icon, "color", entry.item.getAttribute("data-pen") === "accent-pen" ? colorCSS(this.appearance.accentInk) : "");
      }
    }
    const dot = this.view.pointerEl?.querySelector(".graphite-pie-pointer-dot");
    if (dot) this.paint(dot, "fill", this.color(this.view.section, "cursor"));
  }
  tween(node, first, last, delay) {
    if (!node.animate) return;
    const animation = node.animate([first, last], { duration: PIE_COLOR_DURATION, delay, easing: "ease", fill: "backwards" });
    const finish = () => { animation.onfinish = animation.oncancel = null; animation.cancel(); this.tweens.delete(finish); };
    this.tweens.add(finish); animation.onfinish = animation.oncancel = finish;
  }
  switchPage(outgoing) {
    if (!this.appearance || !outgoing || outgoing.section === this.view.section) return;
    this.finish();
    this.setAppearance(this.raw);
    if (this.view.motionQuery?.matches) return;
    const page = this.view.pages.get(this.view.section), previous = this.color(outgoing.section, "separator"), color = this.color(page.section, "separator");
    const stagger = this.view.motion?.segment?.mode === "fan" ? FAN_STAGGER : 0;
    let index = 0;
    for (const petal of page.petals.values()) this.reveal(petal, previous, color, index++ * stagger);
    const from = this.color(outgoing.section, "selection"), to = this.color(page.section, "selection");
    if (from === to) return;
    for (const [id, slot] of page.sectorEls) {
      if (!slot.classList.contains("is-active")) continue;
      const shape = slot.querySelector(".graphite-pie-sector-shape"), content = page.contentEls.get(id), entry = page.labelEls.get(id);
      const fill = color => `color-mix(in srgb, ${color} 16%, var(--graphite-surface))`, delay = [...page.sectorEls.keys()].indexOf(id) * stagger;
      if (slot.getAttribute("data-reserved") !== "true") this.tween(shape, { fill: fill(from) }, { fill: fill(to) }, delay);
      if (slot.getAttribute("aria-pressed") === "true") this.tween(shape, { stroke: from }, { stroke: to }, delay);
      this.tween(content, { color: from }, { color: to }, delay);
      this.tween(entry.detail, { fill: `color-mix(in srgb, ${from} 55%, var(--graphite-text))` }, { fill: `color-mix(in srgb, ${to} 55%, var(--graphite-text))` }, delay);
    }
  }
  finish() {
    for (const finish of [...this.wipes.values()]) finish();
    this.finishTweens();
  }
  finishTweens() { for (const finish of [...this.tweens]) finish(); }
  destroy() {
    this.view.motionQuery?.removeEventListener?.("change", this.onMotion);
    this.finish();
  }
}

module.exports = { PieMenuColors, PIE_COLOR_DURATION };
