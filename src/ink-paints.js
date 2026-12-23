// SVG paints each stroke separately, even where strokes overlap. Animating
// the stops instead of inherited stroke/fill opacity keeps the style work
// proportional to the palette, not to the number of mounted paths.
let serial = 0;
const BASE = 'var(--graphite-base-ink, var(--text-normal))';
const COLORS = {
  base: BASE,
  link: 'var(--graphite-link-color)',
  tag: 'var(--tag-color, var(--text-accent))',
  erase: 'var(--color-red, #ea6962)'
};

class InkPaints {
  constructor(view, svg) {
    this.svg = svg;
    this.prefix = `graphite-ink-${++serial}-`;
    this.defs = svg('defs', {class:'graphite-ink-paints'});
    this.custom = new Map();
    this.next = 0;
    // Keep paint definitions outside the group transformed during zoom.
    view.svg.appendChild(this.defs);
    this.roles = Object.entries(COLORS).map(([key, color]) => {
      const paint = this.add(key, color);
      if (key === 'link') this.linkStop = paint.stop;
      return [key, paint.value];
    });
    this.bind(view.nodeGroup);
    this.bind(view.wetGroup);
  }

  bind(group) {
    group.classList.add('graphite-ink-palette');
    for (const [key, value] of this.roles) group.style.setProperty(`--graphite-paint-${key}`, value);
  }

  add(key, color) {
    const id = this.prefix + key;
    // A horizontal/vertical line has an empty objectBoundingBox. A solid
    // user-space gradient also paints these and zero-length round caps.
    // Coincident endpoints paint the last stop as a solid color. This also
    // avoids a viewport-dependent gradient shader during continuous zoom.
    const gradient = this.svg('linearGradient', {id, gradientUnits:'userSpaceOnUse', x2:0});
    const stop = this.svg('stop', {'stop-color': color});
    gradient.appendChild(stop);
    this.defs.appendChild(gradient);
    return {gradient, stop, value:`url(#${id}) ${color}`};
  }

  color(css, draft = false) {
    // A wheel drag can preview thousands of colors on the same selection.
    if (draft) {
      this.draft ||= this.add('draft', css);
      if (this.draft.stop.getAttribute('stop-color') !== css) this.draft.stop.setAttribute('stop-color', css);
      return `url(#${this.prefix}draft) ${css}`;
    }
    let entry = this.custom.get(css);
    if (!entry) {
      entry = this.add(this.next++, css);
      this.custom.set(css, entry);
    }
    return entry.value;
  }

  reset() {
    for (const {gradient} of this.custom.values()) gradient.remove();
    this.custom.clear();
  }
}

// CSSOM serializes the resolved solid fallback after the local paint URL.
// Canvas palettes, frame focus and color interpolation need that color alone.
function solidPaint(value) {
  return value?.startsWith('url(') ? value.replace(/^url\(["']?[^)]*#graphite-ink-\d+-[\w-]+["']?\)\s+/, '') : value;
}

module.exports = {InkPaints, solidPaint};
