const { ENTRY_MOTION } = require("./pie-menu-entry");
const FAN_MOTION = { duration: 190, easing: "cubic-bezier(.22,.5,.26,1)", fill: "both" };
const FAN_STAGGER = 46;
const FRONT = Object.freeze({ radial: 1, travel: 1, opacity: 1, content: 1 });
const HIDDEN = Object.freeze({ ...FRONT, travel: 0, opacity: 0 });
const ENTRY_FOLDED = Object.freeze({ ...FRONT, radial: 0 });
const FAN_FOLDED = Object.freeze({ ...FRONT, travel: 0 });

function progressAt(animation, elapsed, motion, linearTimeline = false) {
  const progress = linearTimeline ? null : animation?.effect?.getComputedTiming?.().progress;
  if (typeof progress === "number") return progress;
  const fraction = Math.max(0, Math.min(1, ((animation?.currentTime ?? elapsed) - (motion.delay || 0)) / motion.duration));
  if (fraction === 0 || fraction === 1) return fraction;
  const [x1, y1, x2, y2] = motion.easing.match(/[\d.]+/g).map(Number);
  let lo = 0, hi = 1, t;
  for (let i = 0; i < 16; i++) {
    t = (lo + hi) / 2;
    const x = 3 * x1 * (1 - t) ** 2 * t + 3 * x2 * (1 - t) * t ** 2 + t ** 3;
    if (x < fraction) lo = t; else hi = t;
  }
  return 3 * y1 * (1 - t) ** 2 * t + 3 * y2 * (1 - t) * t ** 2 + t ** 3;
}

function pageState(page, petal, badges) {
  return { badges, petals: new Map([...page.petals.keys()].map(id => [id, petal])) };
}

function petalEffects(page, petal, state) {
  const distance = (state.travel - 1) * page.slideDistance, angle = petal.angle * Math.PI / 180;
  const transform = `translate(${Math.cos(angle) * distance}px, ${Math.sin(angle) * distance}px)`;
  return [
    [petal.revealCircle, { transform: `scale(${state.radial})` }],
    [petal.element, { transform, opacity: state.opacity }],
    [petal.content, { opacity: state.content }]
  ];
}

function effects(page, state) {
  return [[page.badges, { opacity: state.badges }], ...[...page.petals].flatMap(([id, petal]) => petalEffects(page, petal, state.petals.get(id)))];
}

// Pie alone owns this timeline. Only the selected page is painted at rest;
// the fixed hole, pointer and directions never rotate. Entry uses a radial clip;
// page changes slide full-size leaves and their icons out over the intact page.
class PieMenuMotion {
  constructor(view) {
    this.view = view; this.win = view.win; this.doc = view.doc;
    this.states = new Map(); this.animations = []; this.trails = [];
  }
  paint(states) {
    this.states = states;
    for (const [page, state] of states) for (const [element, style] of effects(page, state)) Object.assign(element.style, style);
  }
  sample() {
    if (!this.segment) return new Map(this.states);
    const { tracks, startedAt } = this.segment, states = new Map([...this.states].map(([page, state]) =>
      [page, { badges: state.badges, petals: new Map(state.petals) }]));
    for (const track of tracks) {
      const progress = progressAt(track.animation, this.view.now() - startedAt, track.motion, track.linearTimeline), state = states.get(track.page);
      const sample = {};
      for (const key of Object.keys(track.start)) sample[key] = track.start[key] + (track.end[key] - track.start[key]) * progress;
      if (track.id) state.petals.set(track.id, sample); else state.badges = sample.badges;
    }
    return states;
  }
  stopAnimations() {
    this.win.clearTimeout(this.timer); this.timer = null; this.segment = null;
    for (const animation of this.animations) { animation.onfinish = animation.oncancel = null; animation.cancel(); }
    this.animations = [];
    this.view.entryReveal?.hide();
  }
  stop() {
    this.stopAnimations();
    this.preference?.removeEventListener?.("change", this.onMotion); this.preference = null;
  }
  retireTrail(layer) {
    for (const animation of layer.animations) { animation.onfinish = animation.oncancel = null; animation.cancel(); }
    layer.animations = []; layer.active = false; layer.element.classList.remove("is-visible");
    this.trails = this.trails.filter(trail => trail !== layer);
  }
  clearTrails() { for (const layer of [...this.trails]) this.retireTrail(layer); }
  compactTrails() {
    const index = this.trails.findLastIndex(layer => layer.animations.length && layer.animations.every(animation => animation.playState === "finished"));
    if (index < 0) return;
    const layer = this.trails[index];
    for (const previous of this.trails.slice(0, index)) this.retireTrail(previous);
    for (const [element, style] of effects(layer, pageState(layer, FRONT, 1))) Object.assign(element.style, style);
    for (const animation of layer.animations) animation.cancel();
    layer.animations = []; layer.base = true;
  }
  canAnimate() {
    return [...this.view.pages.values(), ...this.view.transitionLayers].every(page =>
      effects(page, pageState(page, FRONT, 1)).every(([element]) => typeof element.animate === "function"));
  }
  archive(page, state, segment) {
    if ([...state.petals.values()].every(petal => petal.opacity === 0 || petal.travel === 0 || petal.radial === 0)) return;
    const complete = [...state.petals.values()].every(petal => petal.travel === 1 && petal.radial === 1 && petal.opacity === 1);
    // A fully painted leaf set hides the older stack, so it becomes the new
    // base. The prebuilt reference pool stays bounded even under button spam.
    if (complete) this.clearTrails();
    let layer = this.view.transitionLayers.find(layer => !layer.active);
    if (!layer) { layer = this.trails.find(trail => !trail.base) || this.trails[0]; this.retireTrail(layer); }
    layer.base = complete; layer.active = true; layer.section = page.section;
    layer.element.setAttribute("data-section", page.section); layer.element.classList.add("is-visible");
    for (const [id, petal] of layer.petals) {
      const source = page.petals.get(id);
      petal.artwork.setAttribute("href", `#${source.artwork.getAttribute("id")}`);
      petal.sectorSlot.setAttribute("clip-path", `url(#${source.sectorId})`);
    }
    layer.badgeArtwork.setAttribute("href", `#${page.badgeArtwork.getAttribute("id")}`);
    const sampled = effects(layer, state);
    for (const [element, style] of sampled) Object.assign(element.style, style);
    this.view.trailLayer.appendChild(layer.element); this.trails.push(layer);
    if (!segment || complete) return;
    const initial = effects(layer, segment.start.get(page)), target = effects(layer, segment.end.get(page));
    const elapsed = this.view.now() - segment.startedAt;
    const tracks = segment.tracks.filter(track => track.page === page);
    const timings = [tracks.find(track => !track.id), ...[...layer.petals.keys()].flatMap(id => Array(3).fill(tracks.find(track => track.id === id)))];
    for (let i = 0; i < sampled.length; i++) {
      const [element] = sampled[i], track = timings[i];
      const animation = element.animate([initial[i][1], target[i][1]], track.motion);
      animation.currentTime = track.animation?.currentTime ?? elapsed;
      layer.animations.push(animation);
    }
  }
  finish() {
    this.stop();
    this.clearTrails();
    const states = new Map();
    for (const page of this.view.pages.values()) {
      const active = page.section === this.view.section;
      page.element.setAttribute("data-active", String(active));
      states.set(page, pageState(page, active ? FRONT : HIDDEN, active ? 1 : 0));
      if (!active) page.element.parentNode?.prepend(page.element);
    }
    this.paint(states);
  }
  run(end, mode, overlay = null) {
    const start = new Map(this.states), tracks = [];
    this.segment = { start, end, mode, overlay, tracks, duration: mode === "entry" ? ENTRY_MOTION.duration : FAN_MOTION.duration + (this.view.sectors().length-1) * FAN_STAGGER, startedAt: this.view.now() };
    const compositeEntry = mode === "entry" && this.view.entryReveal?.canAnimate();
    let reveal = null;
    const animate = (page, id, first, last, initial, target, motion) => {
      // Entry changes only the active reveal circles and badges. Animating
      // hidden pages and constant opacity/transforms still creates SVG effects
      // and style work on Chromium, without contributing a single pixel.
      if (mode === "entry") {
        const changing = initial.map(([, style], i) => Object.keys(style).some(key => style[key] !== target[i][1][key]));
        initial = initial.filter((_, i) => changing[i]); target = target.filter((_, i) => changing[i]);
        if (!initial.length) return;
      }
      const animations = initial.map(([element, style], i) => element.animate([style, target[i][1]], motion));
      this.animations.push(...animations);
      tracks.push({ page, id, start: first, end: last, motion, animation: animations[id && mode === "fan" ? 1 : 0] });
    };
    for (const [page, first] of start) {
      const last = end.get(page);
      const motion = mode === "entry" ? ENTRY_MOTION : FAN_MOTION;
      animate(page, null, { badges: first.badges }, { badges: last.badges }, [[page.badges, { opacity: first.badges }]], [[page.badges, { opacity: last.badges }]], motion);
      const order = [...page.petals.keys()];
      for (const id of order) {
        const petal = page.petals.get(id);
        const timing = mode === "entry" || page !== overlay ? motion : { ...motion, delay: order.indexOf(id) * FAN_STAGGER };
        if (compositeEntry && first.petals.get(id).radial !== last.petals.get(id).radial) {
          if (!reveal) {
            const animations = this.view.entryReveal.open(page, motion);
            this.animations.push(...animations); reveal = animations[0];
          }
          tracks.push({ page, id, start: first.petals.get(id), end: last.petals.get(id), motion, animation: reveal, linearTimeline: true });
          continue;
        }
        animate(page, id, first.petals.get(id), last.petals.get(id), petalEffects(page, petal, first.petals.get(id)), petalEffects(page, petal, last.petals.get(id)), timing);
      }
    }
    if(mode==="fan"&&this.view.smoothTrailExit)this.animations.push(this.view.trailLayer.animate([{opacity:1},{opacity:1,offset:.65},{opacity:0}],{duration:this.segment.duration,easing:"linear",fill:"both"}));
    const complete = () => { this.paint(end); this.finish(); }, completed = new Set();
    for (const animation of this.animations) {
      animation.onfinish = () => { completed.add(animation); if (completed.size === this.animations.length) complete(); };
      animation.oncancel = () => this.finish();
    }
    const settle = () => {
      const running = this.animations.filter(animation => animation.playState && animation.playState !== "finished");
      if (this.doc.visibilityState === "hidden") this.finish();
      else if (!running.length) complete();
      else this.timer = this.win.setTimeout(settle, Math.max(16, ...running.map(animation => {
        const timing = animation.effect?.getTiming?.();
        return (timing?.delay || 0) + (timing?.duration || this.segment.duration) - (animation.currentTime || 0);
      })));
    };
    this.timer = this.win.setTimeout(settle, this.segment.duration);
  }
  prepare(states) {
    if (this.view.motionQuery?.matches || [...states].some(([page, state]) => effects(page, state).some(([element]) => !element.animate))) { this.finish(); return false; }
    this.paint(states);
    this.preference = this.view.motionQuery;
    this.onMotion = () => { if (this.preference?.matches) { this.view.cancelEntryFade(); this.finish(); } };
    this.preference?.addEventListener?.("change", this.onMotion);
    return true;
  }
  open() {
    this.stop();
    this.clearTrails();
    const start = new Map(), end = new Map();
    for (const page of this.view.pages.values()) {
      const active = page.section === this.view.section;
      start.set(page, pageState(page, active ? ENTRY_FOLDED : HIDDEN, 0));
      end.set(page, pageState(page, active ? FRONT : HIDDEN, active ? 1 : 0));
    }
    if (this.prepare(start)) this.run(end, "entry");
  }
  play(incoming) {
    const sampled = this.sample(), segment = this.segment;
    if (this.view.motionQuery?.matches || !this.canAnimate()) { this.finish(); return; }
    this.compactTrails();
    for (const element of [...this.view.pageLayer.children]) {
      const page = [...this.view.pages.values()].find(page => page.element === element);
      if (page) this.archive(page, sampled.get(page), segment);
    }
    this.stop();
    const start = new Map(), end = new Map();
    for (const page of this.view.pages.values()) {
      const active = page === incoming;
      start.set(page, pageState(page, active ? FAN_FOLDED : HIDDEN, 0));
      end.set(page, pageState(page, active ? FRONT : HIDDEN, active ? 1 : 0));
    }
    if (!this.prepare(start)) return;
    incoming.element.parentNode.appendChild(incoming.element);
    // Every tap launches a new forward fan. Older leaves keep moving below it
    // through SVG references instead of retracting or snapping to an endpoint.
    this.run(end, "fan", incoming);
  }
  destroy() { this.stop(); this.clearTrails(); this.states.clear(); }
}

module.exports = { PieMenuMotion, FAN_STAGGER };
