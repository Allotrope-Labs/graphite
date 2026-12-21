const { describe, test, expect } = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const { normalizePenSettings, samePenSettings, snapshotPenInk, PenSettingsQueue, PEN_DEFAULTS } = require("../src/pen-settings");
const { PenSettingsPopover } = require("../src/pen-settings-popover");
const { PenSmoothingPanel } = require("../src/pen-smoothing-panel");
const { StrokeWidthControl } = require("../src/alternative-tools/stroke-width-control");
const { penTypePreviewStroke } = require("../src/pen-type-control");
const { prepareStrokePath } = require("../src/ink-outline");
const { ColorPicker, createPreferenceColorTarget } = require("../src/colors/picker");
const { invalidateThemeColors } = require("../src/colors/theme-palette");
const { PIE_SETTINGS_SECTORS, pieAction } = require("../src/pie-menu");

class Element {
  constructor(doc, tag = "div") {
    this.ownerDocument = doc; this.tagName = tag.toUpperCase(); this.children = []; this.attributes = {}; this.dataset = {}; this.events = new Map(); this.style = { setProperty(key, value) { this[key] = value; } };
    this.className = ""; this.classes = new Set(); this.scrollTop = 0; this.clientHeight = 224; this.scrollHeight = 224;
    this.classList = { add: (...names) => names.forEach(name => this.classes.add(name)), remove: (...names) => names.forEach(name => this.classes.delete(name)), contains: name => this.classes.has(name) || this.className.split(" ").includes(name), toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) };
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  set id(value) { this.setAttribute("id", value); }
  get id() { return this.getAttribute("id") || ""; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  appendChild(child) { child.remove(); child.parentNode = this; this.children.push(child); return child; }
  append(...children) { children.forEach(child => this.appendChild(child)); }
  removeChild(child) { this.children.splice(this.children.indexOf(child), 1); child.parentNode = null; }
  replaceChildren(...children) { this.children.forEach(child => { child.parentNode = null; }); this.children = []; this.append(...children); }
  cloneNode(deep = false) {
    const clone = this.ownerDocument.createElement(this.tagName);
    clone.className = this.className; clone.classes = new Set(this.classes); clone.attributes = { ...this.attributes }; clone.dataset = { ...this.dataset };
    for (const [key, value] of Object.entries(this.style)) if (typeof value !== "function") clone.style[key] = value;
    for (const key of ["textContent", "value", "hidden", "tabIndex"]) clone[key] = this[key];
    if (deep) for (const child of this.children) clone.appendChild(child.cloneNode(true));
    return clone;
  }
  remove() { this.parentNode?.removeChild(this); }
  contains(target) { return this === target || this.children.some(child => child.contains(target)); }
  focus() { this.ownerDocument.activeElement = this; }
  addEventListener(type, listener) { const list = this.events.get(type) || []; list.push(listener); this.events.set(type, list); }
  removeEventListener(type, listener) { this.events.set(type, (this.events.get(type) || []).filter(item => item !== listener)); }
  closest(selector) { const matches = selector.startsWith(".") ? this.classList.contains(selector.slice(1)) : selector.startsWith("[") ? selector === "[data-color-action]" && !!this.dataset.colorAction : this.tagName === selector.toUpperCase(); return matches ? this : this.parentNode?.closest(selector); }
  getBoundingClientRect() {
    if (this.rect) return this.rect;
    const left = parseFloat(this.style.left), top = parseFloat(this.style.top), width = parseFloat(this.style.width);
    if ([left, top, width].every(Number.isFinite)) {
      const height = parseFloat(this.style.height) || (this.classList.contains("graphite-width-control") ? 30 + parseFloat(this.style["--graphite-width-extra"] || 0) : 82);
      return { left, top, right: left + width, bottom: top + height, width, height };
    }
    return { left: 0, top: 0, right: 800, bottom: 800, width: 800, height: 800 };
  }
  setPointerCapture(id) { this.captures ||= new Set(); this.captures.add(id); }
  hasPointerCapture(id) { return this.captures?.has(id) || false; }
  releasePointerCapture(id) { this.captures?.delete(id); }
  getContext() { return null; }
  scrollIntoView() {}
}
test('pen drag reuses the stationary rail but final release respects repositioning',()=>{
  const h=harness(); h.open('width');
  const control=h.host.control;
  let left=100, reads=0;
  control.rail.getBoundingClientRect=()=>{reads++;return {left,width:220,right:left+220};};
  const send=(type,clientX)=>h.host.handlePointer(h.pointer(control.slider,type,{clientX}));
  send('pointerdown',110);
  for(let i=0;i<8;i++)send('pointermove',120+i*10);
  expect(reads).toBe(1);expect(h.writes).toEqual([]);
  left=60;h.host.position(h.host.center);
  send('pointerup',280);expect(h.writes).toEqual([{width:6}]);
  h.host.destroy();
});

function harness(settings = {}) {
  let now = 0, next = 0; const frames = new Map(), listeners = new Map(), timers = new Map();
  const win = { innerWidth: 800, innerHeight: 800, performance: { now: () => now }, requestAnimationFrame: fn => { frames.set(++next, fn); return next; }, cancelAnimationFrame: id => frames.delete(id),
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name), queueMicrotask: fn => fn(), navigator: {},
    setTimeout: (fn, delay) => { timers.set(++next, { fn, at: now + delay }); return next; }, clearTimeout: id => timers.delete(id),
    getComputedStyle: element => ({ ...element.style, color: typeof element.style.color === "string" && element.style.color.startsWith("#") ? element.style.color : "rgb(34, 34, 34)", getPropertyValue: () => "#4488cc" }) };
  const doc = { defaultView: win, addEventListener() {}, removeEventListener() {}, createElement: tag => new Element(doc, tag), createElementNS: (_, tag) => new Element(doc, tag) }; doc.body = new Element(doc);
  const view = { svg: new Element(doc, "svg"), scrollEl: new Element(doc), contentEl: new Element(doc), plugin: { penSettings: normalizePenSettings(settings) }, motionQuery: { matches: true }, isPanPointer: event => event.button === 2 || (event.buttons & 2) !== 0 };
  const writes = [], errors = [];
  const host = new PenSettingsPopover(view, { getSettings: () => view.plugin.penSettings, commit: partial => { writes.push(partial); view.plugin.penSettings = normalizePenSettings({ ...view.plugin.penSettings, ...partial }); }, onError: error => errors.push(error) });
  const pointer = (target, type, extra = {}) => ({ type, target, pointerId: 1, clientX: 400, clientY: 300, button: 0, buttons: type === "pointerup" ? 0 : 1, isPrimary: true, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...extra });
  const key = (code, extra = {}) => ({ code, target: doc.activeElement || view.scrollEl, preventDefault() {}, stopPropagation() {}, ...extra });
  const tick = () => { now += 16; const pending = [...frames.values()]; frames.clear(); for (const fn of pending) fn(now); };
  const advance = ms => { now += ms; for (const [id, timer] of [...timers]) if (timer.at <= now && timers.delete(id)) timer.fn(); };
  const open = id => { host.preview({ settingId: id }, { x: 300, y: 300 }); const element = host.element; host.pin({ x: 700, y: 700 }, id); return element; };
  const recordMotion = () => {
    const animations = [], create = doc.createElement; view.motionQuery.matches = false;
    doc.createElement = tag => {
      const element = create(tag);
      element.getAnimations = () => animations.filter(animation => animation.element === element && !animation.cancelled);
      element.animate = (keyframes, options) => {
        const animation = { element, keyframes, options, effect: { target: element, getKeyframes: () => keyframes }, cancel() { this.cancelled = true; } }; animations.push(animation); return animation;
      };
      return element;
    };
    return animations;
  };
  return { view, doc, win, host, writes, errors, pointer, key, tick, advance, open, frames, listeners, timers, recordMotion };
}

describe("pen preferences", () => {
  test("normalizes each field, accepts all fractional stops, and isolates snapshots by role", () => {
    expect(normalizePenSettings()).toEqual(PEN_DEFAULTS);
    for (let width = .5; width <= 6; width += .25) expect(normalizePenSettings({ width }).width).toBe(width);
    expect(normalizePenSettings({ smoothing: 0, width: 200, color: "#AABBCC", penType: "handwriting" })).toEqual({ smoothing: 0, width: 6, color: "#aabbcc", penType: "handwriting" });
    expect(normalizePenSettings({ width: "3", penType: "native", color: "rgba(0,0,0,.5)" })).toEqual(PEN_DEFAULTS);
    expect(normalizePenSettings({ width: .63 }).width).toBe(.75);
    const source = { width: 3.25, color: { kind: "theme", role: "blue" }, penType: "handwriting" }, primary = snapshotPenInk(source);
    source.color.role = "red"; source.width = 6;
    expect(primary).toEqual({ version: 1, width: 3.25, color: { kind: "theme", role: "blue" }, penType: "handwriting" }); expect(Object.isFrozen(primary.color)).toBe(true);
    for (const role of ["accent-pen", "comment-pen"]) expect(snapshotPenInk(source, role).color).toBeNull();
    expect(samePenSettings({ width: 3 }, { width: 3.1 })).toBe(true); expect(samePenSettings({ color: "#ffffff" }, {})).toBe(false);
  });
  test("explicit Pie actions cannot collide with tool directions", () => {
    const byId = new Map(PIE_SETTINGS_SECTORS.map(item => [item.id, item]));
    for (const [slot, setting] of [["top", "width"], ["upper-right", "smoothing"], ["lower-right", "color"], ["bottom", "penType"]]) expect(pieAction(byId.get(slot))).toEqual({ kind: "setting", id: setting, settingId: setting });
    expect(pieAction(byId.get("upper-left"))).toEqual({ kind: "pen", id: "accent-pen", penId: "accent-pen" });
    expect(pieAction(byId.get("lower-left"))).toEqual({ kind: "noti", id: "noti" });
  });
  test("failed writes rebase later patches without reviving a failed field", async () => {
    const writes = [], states = []; let finish;
    const queue = new PenSettingsQueue({ initial: {}, write: value => { writes.push(value); return new Promise((resolve, reject) => { finish = { resolve, reject }; }); }, onChange: value => states.push(value) });
    const failed = queue.update({ width: 5 }).catch(error => error);
    const later = queue.update({ color: "#112233" }); expect(queue.value.width).toBe(5); expect(queue.value.color).toBe("#112233");
    finish.reject(new Error("disk")); expect((await failed).message).toBe("disk");
    expect(queue.value).toEqual({ ...PEN_DEFAULTS, color: "#112233" }); expect(writes[1]).toEqual({ ...PEN_DEFAULTS, color: "#112233" });
    finish.resolve(); await later; expect(queue.pending.length).toBe(0); expect(queue.confirmed).toEqual({ ...PEN_DEFAULTS, color: "#112233" }); expect(states.at(-1)).toEqual(queue.value);
  });
});

describe("settings contact ownership", () => {
  test("configured base values move default ticks and labels, and each reset uses the latest base", async () => {
    const h=harness({width:4,smoothing:75});let defaults=normalizePenSettings({width:3.25,smoothing:65});h.host.getDefaults=()=>defaults;
    h.open("width");const control=h.host.control;
    expect(control.options.defaultValue).toBe(3.25);expect(control.defaultLabel.textContent).toBe("3.25 px · по умолчанию");
    const left=control.defaultTick.style.left;defaults={...defaults,width:4};h.host.refresh();
    expect(control.defaultTick.style.left).not.toBe(left);expect(control.defaultTick.style.left).toBe(control.defaultLabel.style.left);
    expect(control.slider.getAttribute("aria-valuetext")).toContain("по умолчанию");
    await h.host.resetSetting("width");expect(h.writes.at(-1)).toEqual({width:4});
    h.open("smoothing");expect(h.host.control.defaultLabel.textContent).toBe("65% · по умолчанию");
    defaults={...defaults,smoothing:35};await h.host.resetSetting("smoothing");expect(h.writes.at(-1)).toEqual({smoothing:35});h.host.destroy();
  });
  test("default labels colliding with endpoint text get a bounded lower row and extend the menu downwards", () => {
    const h=harness();let value=50;h.host.getDefaults=()=>({...PEN_DEFAULTS,smoothing:value});h.open("smoothing");
    const c=h.host.control,top=h.host.top,rect=(left,width,height=12)=>({left,right:left+width,top:0,bottom:height,width,height});
    c.element.isConnected=true;c.ends.getBoundingClientRect=()=>rect(100,250);c.rail.getBoundingClientRect=()=>rect(113,224);
    c.ends.children[0].getBoundingClientRect=()=>rect(100,14);c.ends.children[1].getBoundingClientRect=()=>rect(326,24);c.defaultLabel.getBoundingClientRect=()=>rect(0,90);
    for(value of [50,100,0,75,50]){
      h.host.refresh();const stacked=value!==50;expect(c.element.classList.contains("has-default-label-row")).toBe(stacked);
      expect(c.defaultLabelExtra).toBe(stacked?16:0);expect(h.host.entry.rect.height).toBe(stacked?98:82);expect(h.host.top).toBe(top);
      const left=parseFloat(c.defaultLabel.style.left);expect(left).toBeGreaterThanOrEqual(0);expect(left+90).toBeLessThanOrEqual(250);
    }
    c.ends.children[0].getBoundingClientRect=()=>rect(100,14,24);value=100;h.host.refresh();
    expect(c.defaultLabel.style.top).toBe("28px");expect(c.defaultLabelExtra).toBe(28);expect(h.host.entry.rect.height).toBe(110);expect(h.host.top).toBe(top);
    expect(h.writes).toHaveLength(0);h.host.destroy();expect(h.frames.size).toBe(0);
  });
  test("reopening a focused retained slider ignores blur from preparing its noninteractive preview", () => {
    for(const id of ["smoothing","width"]){
      const h=harness();h.open(id);const control=h.host.control,element=h.host.element;h.host.close(true);
      let tabIndex=control.slider.tabIndex;
      Object.defineProperty(control.slider,"tabIndex",{get:()=>tabIndex,set:value=>{
        tabIndex=value;
        if(value===-1&&h.doc.activeElement===control.slider){h.doc.activeElement=h.doc.body;for(const listener of control.slider.events.get("blur"))listener();}
      }});
      h.host.preview({settingId:id},{x:300,y:300});
      expect(h.host.state).toBe("preview");expect(h.host.element).toBe(element);expect(control.suspended).toBe(false);
      h.host.pin({x:300,y:300},id);expect(h.host.pinned).toBe(true);expect(h.doc.activeElement).toBe(control.slider);
      expect(h.writes).toHaveLength(0);h.host.destroy();expect(h.frames.size).toBe(0);
    }
  });
  test("preference field focus transfers stay open and delayed external focus checks are cancelled on close", () => {
    const h=harness();h.open("color");const picker=h.host.colorPicker;picker.setMode("hex");
    const focusout=picker.element.events.get("focusout")[0],session=picker.session;
    h.doc.activeElement=h.doc.body;focusout({relatedTarget:picker.inputs.hex});h.advance(1);expect(picker.session).toBe(session);
    focusout({relatedTarget:null});expect(picker.focusTimer).not.toBeNull();picker.inputs.r.focus();h.advance(1);expect(picker.session).toBe(session);
    focusout({relatedTarget:null});h.host.destroy();expect(picker.focusTimer).toBeNull();expect(h.timers.size).toBe(0);expect(h.frames.size).toBe(0);
  });
  test("reset saves only the selected default and discards any panel draft; invalid or destroyed targets do nothing", async () => {
    for (const id of ["width", "smoothing", "color"]) {
      const initial = { width: 4, smoothing: 75, color: { kind: "theme", role: "blue" }, penType: "handwriting" }, h = harness(initial);
      h.open("width"); h.host.keyDown(h.key("ArrowRight")); expect(h.host.draft).toBe(4.25);
      await h.host.resetSetting(id);
      expect(h.writes).toEqual([{ [id]: PEN_DEFAULTS[id] }]); expect(h.view.plugin.penSettings).toEqual({ ...initial, [id]: PEN_DEFAULTS[id] });
      expect(h.host.state).toBe("hidden"); expect(h.host.draft).toBeNull();
      await h.host.resetSetting("penType"); await h.host.resetSetting("__proto__"); expect(h.writes).toHaveLength(1);
      h.host.destroy(); await h.host.resetSetting(id); expect(h.writes).toHaveLength(1);
    }
  });
  test("non-default setting previews leave the compact reset band clear on their preferred side", () => {
    const h = harness({ width: 4, smoothing: 75, color: "#112233" });
    for (const [settingId, angle] of [["width", -90], ["smoothing", -30], ["color", 30]]) {
      h.host.preview({ settingId, angle }, { x: 350, y: 350 });
      const element = h.host.element, left = parseFloat(element.style.left), top = parseFloat(element.style.top);
      if (settingId === "width") expect(top + 82).toBeLessThanOrEqual(350 - 121);
      else if (settingId === "smoothing") expect(left).toBeGreaterThanOrEqual(350 + 121);
      else expect(h.host.colorPicker.session.anchor.right).toBeGreaterThanOrEqual(350 + 121);
    }
    h.host.destroy();
  });
  test("warm sector switching allocates no DOM, clones nothing, reads no styles/layout and schedules no render frames", () => {
    const h = harness(), animations = h.recordMotion(), center = { x: 300, y: 300 }, ids = ["width", "smoothing", "penType", "color"];
    for (const settingId of ids) h.host.preview({ settingId }, center);
    h.host.close(); h.advance(300); h.tick();
    const elements = h.doc.body.children.slice(), descendants = element => [element, ...element.children.flatMap(descendants)];
    const fail = operation => () => { throw new Error(`warm switch performed ${operation}`); };
    h.doc.createElement = fail("DOM creation"); h.doc.createElementNS = fail("SVG creation"); h.win.getComputedStyle = fail("computed style read");
    for (const root of [...elements, h.view.scrollEl, h.view.contentEl]) for (const element of descendants(root)) {
      element.cloneNode = fail("cloning"); element.getAnimations = fail("animation subtree scan"); element.getBoundingClientRect = fail("layout read");
    }
    const times = [];
    for (let i = 0; i < 120; i++) {
      const start = performance.now(); h.host.preview({ settingId: ids[i % ids.length] }, center); times.push(performance.now() - start);
      expect(h.doc.body.children).toEqual(elements); expect(h.timers.size).toBeLessThanOrEqual(4); expect(h.frames.size).toBe(0);
    }
    for (const animation of animations) for (const frame of animation.keyframes) expect(Object.keys(frame).every(key => ["transform", "translate", "opacity"].includes(key))).toBe(true);
    if (process.env.GRAPHITE_MENU_BENCH) { times.sort((a, b) => a - b); console.log(JSON.stringify({ menuSwitchCpuMs: { p50: times[60], p95: times[114], max: times.at(-1) }, retainedSurfaces: elements.length })); }
    h.host.destroy(); expect(h.timers.size).toBe(0); expect(h.doc.body.children).toHaveLength(0);
  });
  test("idle warmup builds controls before the first preview and destroy cancels pending warmup", () => {
    const h = harness(), tasks = new Map(); h.host.destroy();
    h.win.requestIdleCallback = callback => { tasks.set(1, callback); return 1; }; h.win.cancelIdleCallback = id => tasks.delete(id);
    const host = new PenSettingsPopover(h.view), callback = tasks.get(1); tasks.delete(1); callback();
    expect(host.controls.size).toBe(3); expect(h.doc.body.children).toHaveLength(4); expect(h.doc.body.children.every(element => element.hidden)).toBe(true);
    const palette = host.colorPicker.preferenceSurface.element; expect(host.colorPicker.session).toBeNull(); expect(h.frames.size).toBe(0);
    const width = host.controls.get("width").control; host.preview({ settingId: "width" }, { x: 300, y: 300 }); expect(host.control).toBe(width);
    host.preview({ settingId: "color" }, { x: 300, y: 300 }); expect(host.element).toBe(palette);
    host.destroy(); expect(h.doc.body.children).toHaveLength(0);
    const pending = new PenSettingsPopover(h.view); expect(tasks.size).toBe(1); pending.destroy(); expect(tasks.size).toBe(0);
  });
  test("a new Pie contact refreshes bounds at the same center while sector switches reuse them", () => {
    const h = harness(), center = { x: 300, y: 300 }; let reads = 0;
    h.view.scrollEl.getBoundingClientRect = () => { reads++; return { left: 0, top: 0, right: 800, bottom: 800 }; };
    h.host.preview({ settingId: "width" }, center); h.host.preview({ settingId: "smoothing" }, center); expect(reads).toBe(1);
    h.host.preview(null, center); h.host.preview({ settingId: "width" }, center); expect(reads).toBe(1);
    h.host.close(); h.host.preview({ settingId: "width" }, { ...center }); expect(reads).toBe(2);
    h.host.reset(); h.host.preview({ settingId: "width" }, center); expect(reads).toBe(3); h.host.destroy();
  });
  test("reopening during an exit preserves each layer's sampled state without style or layout reads", () => {
    for (const settingId of ["width", "color"]) {
      const h = harness(), animations = h.recordMotion(), center = { x: 300, y: 300 };
      h.host.preview({ settingId }, center); const element = h.host.element, motion = element.penMenuMotion;
      animations[0].effect.getComputedTiming = () => ({ progress: .4 }); h.host.close();
      const exit = animations.find(animation => animation.options.duration === 180); exit.effect.getComputedTiming = () => ({ progress: .5 });
      const atExit = motion.sample();
      h.win.getComputedStyle = element.getBoundingClientRect = () => { throw new Error("retarget flushed styles/layout"); };
      h.host.preview({ settingId }, center); const reopened = animations.filter(animation => animation.element === element).at(-1);
      expect(exit.cancelled).toBe(true); expect(motion.sample()).toEqual(atExit); expect(reopened.keyframes[0].opacity).toBe(.5);
      expect(reopened.keyframes[0].transform).toEndWith("scale(0.95)"); expect(h.host.colorPicker?.exits.size || 0).toBe(0);
      reopened.effect.getComputedTiming = () => ({ progress: .25 }); const halfway = motion.sample(); h.host.close();
      const nextExit = animations.filter(animation => animation.options.duration === 180).at(-1);
      expect(nextExit.keyframes[0].opacity).toBe(halfway.opacity); expect(motion.chrome.style.opacity).toBe(String(halfway.chromeOpacity));
      h.host.destroy(); expect(h.timers.size).toBe(0);
    }
  });
  test("pen width reuses the modifier's exact three-path icon including opacity", () => {
    const h = harness(); h.open("width");
    const modifier = new StrokeWidthControl(h.view, { state: () => ({ count: 1, increase: 0 }), cancel() {} });
    const paths = control => control.thumb.children[0].children.map(path => path.attributes);
    expect(paths(h.host.control)).toEqual(paths(modifier));
    expect(paths(h.host.control)).toHaveLength(3); expect(paths(h.host.control).map(path => path["stroke-width"])).toEqual(["1.5", "3", "1"]);
    expect(paths(h.host.control)[2].opacity).toBe(".5"); modifier.destroy(); h.host.destroy();
  });
  test("each pen popover travels away from Pie, including viewport flips, without replaying on pin", () => {
    for (const settingId of ["width", "smoothing", "penType", "color"]) for (const center of [{ x: 300, y: 300 }, { x: 760, y: 45 }, { x: 40, y: 755 }]) {
      const h = harness(), animations = h.recordMotion(); h.host.preview({ settingId }, center);
      const element = h.host.element, entrance = animations.find(animation => animation.element === element);
      const [x, y] = entrance.keyframes[0].translate.split(" ").map(parseFloat), rect = element.getBoundingClientRect();
      expect(x * ((rect.left + rect.right) / 2 - center.x) + y * ((rect.top + rect.bottom) / 2 - center.y)).toBeLessThan(0);
      expect(Math.hypot(x, y)).toBeCloseTo(32, 2); expect(entrance.keyframes.at(-1).translate).toBe("0 0");
      const motion = element.penMenuMotion, chrome = animations.find(animation => animation.element === motion.chrome);
      expect(chrome.keyframes[0].transform).toBe("scale(0.3, 0.12)"); expect(chrome.keyframes.at(-1).transform).toBe("scale(1, 1)");
      for (const animation of animations) for (const frame of animation.keyframes) expect(Object.keys(frame).every(key => ["transform", "translate", "opacity"].includes(key))).toBe(true);
      expect(entrance.options.duration).toBe(260);
      h.host.pin({ x: 400, y: 400 }, settingId); expect(animations.filter(animation => animation.element === element)).toHaveLength(1);
      h.host.destroy(); expect(entrance.cancelled).toBe(true); expect(h.timers.size).toBe(0);
    }
  });
  test("pen-type list moves out from its selector both below and above, with no preference writes", () => {
    for (const [center, above] of [[{ x: 300, y: 250 }, false], [{ x: 300, y: 500 }, true]]) {
      const h = harness(), animations = h.recordMotion(); h.host.preview({ settingId: "penType" }, center); h.host.pin(center, "penType");
      const control = h.host.control; expect(control.element.classList.contains("graphite-pen-type-panel")).toBe(true);
      expect(control.element.classList.contains("is-list-above")).toBe(above);
      h.host.keyDown(h.key("Enter"));
      const entrance = animations.find(animation => animation.element === control.list);
      expect(entrance.keyframes[0].translate).toBe(above ? "0px 20px" : "0px -20px");
      const chrome = animations.find(animation => animation.element === control.listMotion.chrome);
      expect(chrome.keyframes[0].transform).toBe("scale(0.3, 0.12)"); expect(chrome.keyframes.at(-1).transform).toBe("scale(1, 1)");
      expect(control.button.getAttribute("aria-expanded")).toBe("true"); expect(h.writes).toEqual([]);
      h.host.keyDown(h.key("Escape")); expect(entrance.cancelled).toBe(true); expect(h.host.pinned).toBe(true);
      h.host.destroy(); expect(h.timers.size).toBe(0);
    }
  });
  test("settings keep each Pie sector's bearing and expand fully before the popout starts", () => {
    for (const [settingId, angle, from] of [["width", -90, "0px 32px"], ["smoothing", -30, "-27.713px 16px"],
      ["color", 30, "-27.713px -16px"], ["penType", 90, "0px -32px"]]) {
      const h = harness(), animations = h.recordMotion();
      h.host.preview({ settingId, angle }, { x: 300, y: 300 });
      const entrance = animations.find(animation => animation.element === h.host.element);
      expect(entrance.keyframes[0].translate).toBe(from);
      if (h.host.control?.slider) expect(h.host.control.extraHeight).toBe(h.host.control.expansionHeight);
      h.host.destroy(); expect(h.timers.size).toBe(0);
    }
  });
  test("rapid sector switches reuse a bounded pool and finish centered exits while the next is live", () => {
    const h = harness(), animations = h.recordMotion(), controls = [];
    for (const settingId of ["width", "smoothing", "color", "penType", "color", "width", "smoothing"]) {
      if (h.host.control) controls.push(h.host.control);
      h.host.preview({ settingId }, { x: 300, y: 300 });
      const live = h.host.element;
      h.host.preview({ settingId }, { x: 700, y: 700 }); expect(h.host.element).toBe(live);
    }
    const exits = animations.filter(animation => animation.options.duration === 180);
    expect(exits).toHaveLength(6); expect(controls.every(control => !control.destroyed)).toBe(true);
    expect(h.host.controls.size).toBe(3); expect(h.doc.body.children).toHaveLength(4);
    for (const exit of exits.filter(exit => !exit.cancelled)) {
      expect(exit.element.parentNode).toBe(h.doc.body);
      expect(exit.element.inert).toBe(true); expect(exit.element.getAttribute("aria-hidden")).toBe("true");
      expect(exit.element.classList.contains("graphite-pen-menu-motion")).toBe(true);
      expect(exit.keyframes[0].opacity).toBe(1); expect(exit.keyframes.at(-1).opacity).toBe(0); expect(exit.keyframes.at(-1).transform).toEndWith("scale(0.9)");
    }
    expect(h.host.settingId).toBe("smoothing"); expect(h.writes).toEqual([]);
    h.advance(179); expect(exits.filter(exit => !exit.cancelled).every(exit => !exit.element.hidden)).toBe(true);
    h.advance(1); expect(exits.every(exit => exit.cancelled)).toBe(true);
    expect(h.doc.body.children.filter(element => !element.hidden)).toEqual([h.host.element]);
    h.host.destroy(); expect(h.timers.size).toBe(0); expect(h.frames.size).toBe(0); expect(h.doc.body.children).toHaveLength(0);
  });
  test("switching during unfolding samples its own timeline without cloning or style/layout reads", () => {
    const h = harness(), animations = h.recordMotion(); h.host.preview({ settingId: "width" }, { x: 300, y: 300 });
    const element = h.host.element, control = h.host.control, entrance = animations[0];
    const motion = element.penMenuMotion;
    element.cloneNode = () => { throw new Error("switch cloned a menu"); };
    element.getAnimations = () => { throw new Error("switch walked menu animations"); };
    h.win.getComputedStyle = () => { throw new Error("switch flushed computed styles"); };
    element.getBoundingClientRect = () => { throw new Error("switch measured outgoing panel"); };
    entrance.effect.getComputedTiming = () => ({ progress: .4 });
    h.host.preview({ settingId: "smoothing" }, { x: 300, y: 300 });
    const exit = animations.find(animation => animation.options.duration === 180), shell = exit.element;
    expect(entrance.cancelled).toBe(true); expect(control.destroyed).toBe(false); expect(shell).toBe(element); expect(element.parentNode).toBe(h.doc.body);
    expect(motion.chrome.style.transform).toBe("scale(0.58, 0.47200000000000003)"); expect(motion.chrome.style.opacity).toBe("0.4");
    expect(exit.keyframes[0].translate).toBe("0px 19.2px"); expect(shell.classList.contains("graphite-pen-menu-motion")).toBe(true);
    expect(h.host.element.inert).toBe(true); expect(h.writes).toEqual([]);
    h.host.destroy(); expect(exit.cancelled).toBe(true); expect(h.timers.size).toBe(0);
  });
  test("pen-type list retargets its persistent surface and releases the live contact on selection", () => {
    const h = harness(), animations = h.recordMotion(); h.open("penType"); const control = h.host.control;
    h.host.keyDown(h.key("Enter")); h.host.keyDown(h.key("Escape"));
    const first = animations.find(animation => animation.options.duration === 180);
    expect(control.list.inert).toBe(true); expect(control.button.getAttribute("aria-expanded")).toBe("false");
    expect(first.element).toBe(control.list);
    h.host.keyDown(h.key("Enter")); expect(first.cancelled).toBe(true);
    h.host.handlePointer(h.pointer(control.options[1].element, "pointerdown"));
    h.host.handlePointer(h.pointer(control.options[1].element, "pointerup"));
    const exits = animations.filter(animation => animation.options.duration === 180);
    expect(exits).toHaveLength(3); expect(h.host.state).toBe("hidden"); expect(control.pointer).toBeNull();
    expect(control.element.hasPointerCapture(1)).toBe(false); expect(h.writes).toEqual([{ penType: "handwriting" }]);
    for (const exit of exits) { expect(exit.element.inert).toBe(true); expect(exit.element.classList.contains("graphite-pen-menu-motion")).toBe(true); }
    const descendants = element => [element, ...element.children.flatMap(descendants)], ids = descendants(h.doc.body).map(element => element.getAttribute("id")).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    h.host.destroy(); expect(exits.every(exit => exit.cancelled)).toBe(true); expect(h.doc.body.children).toHaveLength(0);
    expect(h.timers.size).toBe(0); expect(h.frames.size).toBe(0);
  });
  test("reduced motion, hidden-window fallback and destroy retire simultaneous panel, list and palette exits", () => {
    for (const cleanup of ["reduced-motion", "hidden", "destroy"]) {
      const h = harness(), listeners = new Set();
      h.view.motionQuery = { matches: false, addEventListener: (_, listener) => listeners.add(listener), removeEventListener: (_, listener) => listeners.delete(listener) };
      const animations = h.recordMotion();
      h.host.preview({ settingId: "width" }, { x: 300, y: 300 });
      h.host.preview({ settingId: "color" }, { x: 300, y: 300 });
      h.host.preview({ settingId: "penType" }, { x: 300, y: 300 }); h.host.pin({ x: 300, y: 300 }, "penType");
      h.host.keyDown(h.key("Enter")); h.host.close();
      const exits = animations.filter(animation => animation.options.duration === 180); expect(exits).toHaveLength(4);
      if (cleanup === "reduced-motion") { h.view.motionQuery.matches = true; for (const listener of [...listeners]) listener(); }
      else if (cleanup === "hidden") { h.doc.visibilityState = "hidden"; for (const exit of exits) { exit.playState = "running"; exit.currentTime = 10; } h.advance(180); }
      else h.host.destroy();
      expect(exits.every(exit => exit.cancelled && exit.element.hidden)).toBe(true);
      expect(h.timers.size).toBe(0); expect(h.frames.size).toBe(0); expect(h.host.colorPicker.exits.size).toBe(0);
      h.host.destroy(); expect(listeners.size).toBe(0); expect(h.doc.body.children).toHaveLength(0);
    }
  });
  test("width preview pins the same DOM and location, preserves exact .25 pointer commits", () => {
    const h = harness(), { host, pointer, writes } = h;
    expect(new PenSmoothingPanel(h.view, {}).preview).toBe(PenSettingsPopover.prototype.preview);
    host.preview({ settingId: "width" }, { x: 300, y: 300 }); const element = host.element, position = { ...element.style };
    expect(host.handlePointer(pointer(host.control.slider, "pointerdown"))).toBe(false); expect(writes).toEqual([]);
    host.pin({ x: 700, y: 700 }, "width"); expect(host.element).toBe(element); expect(element.style.top).toBe(position.top); expect(element.style.left).toBe(position.left);
    const control = host.control; control.rail.rect = { left: 100, right: 320, width: 220 };
    expect(control.slider.getAttribute("aria-valuemin")).toBe("0.5"); expect(control.defaultLabel.textContent).toContain("2 px");
    host.handlePointer(pointer(control.slider, "pointerdown", { clientX: 170 })); expect(writes).toEqual([]); expect(control.readout.textContent).toBe("2.25 px");
    host.handlePointer(pointer(control.slider, "pointerup", { clientX: 170 })); expect(writes).toEqual([{ width: 2.25 }]); expect(host.state).toBe("hidden");
  });
  test("width keyboard requires Enter, cancel/blur restore drafts, modifier/smoothing remain integral", () => {
    const h = harness({smoothing:50}); h.open("width"); h.host.keyDown(h.key("ArrowRight")); expect(h.host.draft).toBe(2.25); h.host.keyUp(h.key("ArrowRight")); expect(h.writes).toEqual([]); h.host.keyDown(h.key("Escape")); expect(h.writes).toEqual([]);
    h.open("width"); h.host.keyDown(h.key("Home")); h.host.keyDown(h.key("Enter")); expect(h.writes).toEqual([{ width: .5 }]);
    h.open("smoothing"); h.host.keyDown(h.key("End")); h.host.keyDown(h.key("Enter")); expect(h.writes[1]).toEqual({ smoothing: 100 });
    h.open("width"); h.host.keyDown(h.key("ArrowRight")); h.listeners.get("blur")(); expect(h.host.state).toBe("hidden"); expect(h.writes.length).toBe(2);
  });
  test("outside contacts are fully swallowed, second pointer cannot hijack, cancel never commits", () => {
    const h = harness(); h.open("width"); h.host.handlePointer(h.pointer(h.view.svg, "pointerdown")); expect(h.host.state).toBe("hidden"); expect(h.host.handlePointer(h.pointer(h.view.svg, "pointermove"))).toBe(true); expect(h.host.handlePointer(h.pointer(h.view.svg, "pointerup"))).toBe(true);
    h.open("width"); const slider = h.host.control.slider; h.host.handlePointer(h.pointer(slider, "pointerdown"));
    h.host.handlePointer(h.pointer(slider, "pointerdown", { pointerId: 2 })); expect(h.host.control.pointer.id).toBe(1);
    h.host.handlePointer(h.pointer(slider, "pointerup", { pointerId: 2 })); h.host.handlePointer(h.pointer(slider, "pointercancel")); expect(h.writes).toEqual([]);
  });
  test("pen type uses actual renderers and successful release/keyboard confirmation only", () => {
    const h = harness({ width: 3.25, color: "#2277aa" }); h.open("penType"); const control = h.host.control;
    for (const item of control.options) { const stroke = penTypePreviewStroke(item.id, h.view.plugin.penSettings), rendered = prepareStrokePath(stroke, 3.25); expect(item.preview.path.getAttribute("d")).toBe(rendered.d); expect(item.preview.path.getAttribute("stroke")).toBe(rendered.outline ? "none" : "#2277aa"); expect(item.preview.path.getAttribute("fill")).toBe(rendered.outline ? "#2277aa" : "none"); }
    h.host.handlePointer(h.pointer(control.button, "pointerdown")); expect(control.opened).toBe(false); h.host.handlePointer(h.pointer(control.button, "pointerup")); expect(control.opened).toBe(true); expect(h.writes).toEqual([]);
    h.host.handlePointer(h.pointer(control.options[1].element, "pointerdown")); h.host.handlePointer(h.pointer(control.options[1].element, "pointercancel")); expect(h.writes).toEqual([]);
    h.open("penType"); h.host.keyDown(h.key("ArrowDown")); expect(h.writes).toEqual([]); h.host.keyDown(h.key("Enter")); expect(h.writes).toEqual([{ penType: "handwriting" }]);
  });
  test("F9 yields to pan, Space leaves the panel open, Escape closes the list first and popouts stay in view", () => {
    const h = harness(); h.view.scrollEl.rect = { left: 200, top: 100, right: 500, bottom: 500, width: 300, height: 400 };
    h.host.preview({ settingId: "penType" }, { x: 490, y: 480 }); h.host.pin({ x: 490, y: 480 }, "penType");
    expect(parseFloat(h.host.element.style.left)).toBeGreaterThanOrEqual(208); expect(parseFloat(h.host.element.style.left) + parseFloat(h.host.element.style.width)).toBeLessThanOrEqual(492);
    h.host.keyDown(h.key("Enter")); h.host.keyDown(h.key("Escape")); expect(h.host.pinned).toBe(true); expect(h.host.control.opened).toBe(false);
    expect(h.host.keyDown(h.key("Space"))).toBe(false); expect(h.host.pinned).toBe(true);
    expect(h.host.keyDown(h.key("F9"))).toBe(false); expect(h.host.state).toBe("hidden");
  });
  test("remapping the lower key releases F9 and preserves typing in the palette", () => {
    for (const lower of ["Space", "F13"]) {
      const h = harness(); h.view.input = { lower }; h.open("color");
      const picker = h.host.colorPicker; picker.setMode("hex");
      h.host.keyDown(h.key("F9", { target: picker.wheel.canvas })); expect(h.host.pinned).toBe(true);
      h.host.keyDown(h.key(lower, { target: picker.inputs.hex })); expect(h.host.pinned).toBe(true);
      expect(h.host.keyDown(h.key(lower, { target: picker.wheel.canvas }))).toBe(false);
      expect(picker.session).toBeNull(); expect(h.host.state).toBe("hidden"); expect(h.writes).toEqual([]);
      h.host.destroy();
    }
  });
});

describe("preference color target", () => {
  test("captured wheel drags reuse contact geometry and paint every frame without layout reads or writes", () => {
    const h=harness(),previews=[],picker=new ColorPicker(h.view);
    picker.openTarget(createPreferenceColorTarget({getValue:()=>"#ff0000",preview:value=>previews.push(value),commit(){throw Error("cancelled wheel wrote preferences");}}));picker.setMode("hex");h.tick();
    picker.wheel.canvas.rect={left:0,top:0,width:216,height:216,right:216,bottom:216};
    picker.pointer(h.pointer(picker.wheel.canvas,"pointerdown",{clientX:206,clientY:108}));
    picker.wheel.canvas.getBoundingClientRect=()=>{throw Error("wheel contact forced layout");};
    for(let i=0;i<12;i++){picker.pointer(h.pointer(picker.wheel.canvas,"pointerrawupdate",{clientX:108+Math.cos(i/12*Math.PI*2)*98,clientY:108+Math.sin(i/12*Math.PI*2)*98}));h.tick();expect(previews.at(-1)).toBe(picker.draft);}
    expect(new Set(previews).size).toBe(12);picker.pointer(h.pointer(picker.wheel.canvas,"pointercancel"));picker.destroy();h.host.destroy();expect(h.frames.size).toBe(0);
  });
  test("idle preparation leaves a generic picker session alone and document surfaces retain their lifecycle", () => {
    const h = harness(), picker = new ColorPicker(h.view), target = createPreferenceColorTarget({ getValue: () => null, commit() {} });
    picker.openTarget(target); const generic = picker.element;
    picker.preparePreferenceSurface(null); expect(picker.element).toBe(generic); expect(picker.preferenceSurface).toBeUndefined();
    picker.close(false); expect(generic.parentNode).toBeNull();
    picker.preparePreferenceSurface(null); const preference = picker.preferenceSurface.element, retainedWheel = picker.wheel;
    expect(preference.hidden).toBe(true); expect(picker.session).toBeNull(); expect(h.frames.size).toBe(0);
    picker.openTarget(target); const next = picker.element;
    expect(next).not.toBe(preference); expect(next.penMenuMotion).toBeUndefined();
    picker.close(false); expect(next.parentNode).toBeNull(); expect(preference.parentNode).toBe(h.doc.body);
    picker.releasePreferenceSurface(); expect(picker.preferenceSurface).toBeNull(); expect(picker.wheel).not.toBe(retainedWheel); picker.destroy(); h.host.destroy();
  });
  test("a host in a new document prepares its own palette rather than reusing the old window's picker", () => {
    const h = harness(), old = harness(), shared = new ColorPicker(old.view); h.view.colorPicker = shared;
    h.open("color"); expect(h.host.colorPicker).not.toBe(shared); expect(h.host.element.ownerDocument).toBe(h.doc);
    h.host.destroy(); shared.destroy(); old.host.destroy();
  });
  test("theme invalidation refreshes a reused palette even when the saved semantic value is unchanged", () => {
    const h = harness({ color: { kind: "theme", role: "blue" } }); let color = "rgb(17, 34, 51)";
    h.win.getComputedStyle = () => ({ color, getPropertyValue: () => "#4488cc" });
    h.open("color"); const picker = h.host.colorPicker, element = picker.element;
    expect(picker.inputs.hex.value).toBe("#112233"); h.host.close();
    color = "rgb(68, 85, 102)"; invalidateThemeColors(); h.open("color");
    expect(picker.element).toBe(element); expect(picker.inputs.hex.value).toBe("#445566"); expect(picker.newSample.style.backgroundColor).toBe("#445566");
    expect(picker.roles.children.every(button => button.children.at(-1).style.backgroundColor === "#445566")).toBe(true); h.host.destroy();
  });
  test("changed palette content remeasures untransformed layout rather than reusing a stale height", () => {
    const h = harness(), animations = h.recordMotion(), center = { x: 300, y: 300 };
    h.host.preview({ settingId: "color" }, center); const picker = h.host.colorPicker, element = picker.element;
    h.host.close(); const exit = animations.find(animation => animation.options.duration === 180); exit.effect.getComputedTiming = () => ({ progress: .5 });
    const previousTop = element.style.top; h.view.plugin.penSettings.color = "#112233"; let reads = 0;
    picker.lower.getBoundingClientRect = () => { expect(exit.cancelled).toBe(true); expect(element.penMenuMotion.animations).toHaveLength(0); reads++; return { height: 250 }; };
    h.host.preview({ settingId: "color" }, center);
    expect(reads).toBe(1); expect(element.style.top).not.toBe(previousTop); expect(picker.resetButton.hidden).toBe(false); h.host.destroy();
  });
  test("theme-only palettes never rasterize the hidden wheel; reuse restores a cancelled invalid field", () => {
    const h = harness(); h.open("color"); const picker = h.host.colorPicker, wheel = picker.wheel;
    let draws = 0; wheel.draw = () => { draws++; };
    h.tick(); expect(draws).toBe(0); expect(h.frames.size).toBe(0);
    picker.setMode("hex"); picker.setMode("theme"); h.tick(); expect(draws).toBe(0);
    picker.setMode("hex"); h.tick(); expect(draws).toBe(1);
    picker.inputs.hex.value = "#invalid"; picker.input("hex"); expect(picker.error.textContent).not.toBe("");
    h.host.close(); h.open("color"); expect(picker.wheel).toBe(wheel);
    expect(picker.inputs.hex.value).not.toBe("#invalid"); expect(picker.error.textContent).toBe(""); expect(picker.inputs.hex.getAttribute("aria-invalid")).toBeNull();
    h.host.destroy(); expect(h.frames.size).toBe(0);
  });
  test("Pie palette dismissal fades and shrinks about its center while outside contacts stay owned", () => {
    for (const dismissal of ["outside", "Escape", "F9", "close"]) {
      const h = harness(), animations = h.recordMotion(); h.open("color");
      const picker = h.host.colorPicker, element = picker.element, position = { left: element.style.left, top: element.style.top };
      if (dismissal === "outside") h.host.handlePointer(h.pointer(h.view.svg, "pointerdown"));
      else if (dismissal === "close") picker.action("close");
      else h.host.keyDown(h.key(dismissal));
      const exit = animations.find(animation => animation.options.duration === 180);
      expect(picker.session).toBeNull(); expect(h.host.state).toBe("hidden"); expect(exit.element).toBe(element);
      expect(element.style.left).toBe(position.left); expect(element.style.top).toBe(position.top);
      expect(element.classList.contains("graphite-pen-menu-motion")).toBe(true);
      expect(exit.keyframes.at(-1).transform).toBe("translateY(-100%) scale(0.9)"); expect(exit.keyframes.at(-1).opacity).toBe(0);
      if (dismissal === "outside") {
        expect(h.host.handlePointer(h.pointer(h.view.svg, "pointermove"))).toBe(true);
        expect(h.host.handlePointer(h.pointer(h.view.svg, "pointerup"))).toBe(true); expect(picker.blocked.size).toBe(0);
      }
      expect(h.writes).toEqual([]); h.advance(180); expect(element.hidden).toBe(true); expect(exit.cancelled).toBe(true);
      h.host.destroy(); expect(h.timers.size).toBe(0);
    }
  });
  test("preview explicitly gates document-level events, pins immutable anchor and never needs engine", async () => {
    const h = harness(), picker = new ColorPicker(h.view), commits = []; let value = null;
    const target = createPreferenceColorTarget({ getValue: () => value, commit: next => { value = next; commits.push(next); } }), anchor = { x: 300, y: 300 };
    picker.openTarget(target, { anchor, preview: true }); const element = picker.element, top = element.style.top, left = element.style.left;
    anchor.x = 700; anchor.y = 700; picker.action("role:blue"); expect(commits).toEqual([]); expect(picker.pointer(h.pointer(picker.roles.children[0], "pointerdown"))).toBe(false);
    picker.setInteractive(true); expect(picker.element).toBe(element); expect(element.style.top).toBe(top); expect(element.style.left).toBe(left);
    picker.action("role:blue"); await Promise.resolve(); expect(commits).toEqual([{ kind: "theme", role: "blue" }]); expect(picker.colorFor({ id: "unrelated" })).toBeUndefined();
    picker.setMode("hex"); picker.inputs.hex.value = "#abc"; picker.input("hex"); expect(commits.length).toBe(1); picker.keyDown(h.key("Escape")); expect(commits.length).toBe(1);
    picker.destroy();
  });
  test("popover color owns outside tails; valid HEX commit preserves null reset and has no history effects", async () => {
    const h = harness(); h.open("color"); const picker = h.host.colorPicker; picker.setMode("hex"); picker.inputs.hex.value = "#c0ffee"; picker.input("hex"); picker.commitField(); await Promise.resolve(); expect(h.writes).toEqual([{ color: "#c0ffee" }]);
    picker.action("reset"); await Promise.resolve(); expect(h.writes[1]).toEqual({ color: null });
    h.host.handlePointer(h.pointer(h.view.svg, "pointerdown")); expect(h.host.state).toBe("hidden"); expect(h.host.handlePointer(h.pointer(h.view.svg, "pointermove"))).toBe(true); expect(h.host.handlePointer(h.pointer(h.view.svg, "pointerup"))).toBe(true); h.host.destroy();
  });
  test("failed persistence restores saved color and does not resurrect older drafts", async () => {
    const h = harness(); let saved = "#112233", reject;
    const picker = new ColorPicker(h.view), failures = [];
    const target = createPreferenceColorTarget({ getValue: () => saved, commit: () => new Promise((_, fail) => { reject = fail; }), onError: error => failures.push(error) });
    picker.openTarget(target); picker.commit("#aabbcc"); reject(new Error("disk")); await Promise.resolve(); await Promise.resolve(); expect(picker.value).toBe(saved); expect(failures.length).toBe(1); picker.destroy();
  });
});
