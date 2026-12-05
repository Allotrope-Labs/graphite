const { describe, test, expect } = require("bun:test");
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const { createRequire } = require("module");
const { ENGINE_DEFAULTS } = require("../engine");

class Element {
  constructor() {
    this.children = []; this.attributes = {}; this.style = {}; this.classes = new Set(); this.dataset = {};
    this.style.setProperty = (key,value) => { this.style[key]=value; };
    this.style.getPropertyValue = key => this.style[key] || "";
    this.classList = {
      add: (...names) => names.forEach((name) => this.classes.add(name)),
      remove: (...names) => names.forEach((name) => this.classes.delete(name)),
      contains: (name) => this.classes.has(name),
      toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name)
    };
    this.scrollTop = 0; this.scrollLeft = 0; this.clientHeight = 800; this.clientWidth = 800; this.events = {};
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] === undefined ? null : String(this.attributes[name]); }
  hasAttribute(name) { return this.attributes[name] !== undefined || name.startsWith("data-") && this.dataset[name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())] !== undefined; }
  removeAttribute(name) { delete this.attributes[name]; }
  appendChild(child) { if (child.parentNode) child.parentNode.removeChild(child); this.children.push(child); child.parentNode = this; return child; }
  append(...children) { for (const child of children) this.appendChild(child); }
  prepend(...children) { for (const child of children.reverse()) this.insertBefore(child,this.firstChild); }
  replaceChildren(...children) { this.empty(); this.append(...children); }
  cloneNode(deep = false) {
    const clone = this.ownerDocument?.createElement(this.tagName || "div") || new Element();
    clone.className = this.className; clone.classes = new Set(this.classes); clone.attributes = { ...this.attributes }; clone.dataset = { ...this.dataset };
    for (const [key, value] of Object.entries(this.style)) if (typeof value !== "function") clone.style[key] = value;
    for (const key of ["textContent", "value", "hidden", "tabIndex"]) clone[key] = this[key];
    if (deep) for (const child of this.children) clone.appendChild(child.cloneNode(true));
    return clone;
  }
  insertBefore(child, sibling) { if (sibling && sibling.parentNode !== this) throw new Error("insertBefore reference must be a child"); if (child === sibling) return child; if (child.parentNode) child.parentNode.removeChild(child);
    this.children.splice(sibling ? this.children.indexOf(sibling) : this.children.length,0,child);child.parentNode=this;return child; }
  removeChild(child) { this.children.splice(this.children.indexOf(child),1); child.parentNode = null; }
  remove() { this.parentNode?.removeChild(this); }
  focus() { if(this.ownerDocument)this.ownerDocument.activeElement=this; }
  get firstChild() { return this.children[0]; }
  contains(target) { return target === this || this.children.some(child => child.contains(target)); }
  getBoundingClientRect() { return { left:0, top:0, right:800, bottom:1000 }; }
  matches(selector) { return selector.split(",").some(raw => { const part = raw.trim(); return part === "*" || (part.startsWith("[") ? this.hasAttribute(part.slice(1, -1)) : part.startsWith(".") ? this.classes.has(part.slice(1)) || this.className?.split(" ").includes(part.slice(1)) : this.tagName === part.toUpperCase()); }); }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector); }
  setPointerCapture(id) { this.pointerId = id; }
  hasPointerCapture(id) { return this.pointerId === id; }
  releasePointerCapture() { this.pointerId = null; }
  createEl(tag, options = {}) {
    const element = new Element(); element.ownerDocument = this.ownerDocument; element.tagName = tag; element.textContent = options.text;
    if (options.cls) element.classList.add(...options.cls.split(" "));
    return this.appendChild(element);
  }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  addEventListener(name, handler) { this.events[name]=handler; }
  removeEventListener(name, handler) { if (this.events[name] === handler) delete this.events[name]; }
  empty() { while (this.firstChild) this.removeChild(this.firstChild); }
}

function recordAnimations(document, ...factories) {
  const animations = [];
  for (const name of factories) {
    const create = document[name];
    document[name] = (...args) => {
      const element = create(...args);
      element.getAnimations = () => animations.filter(animation => animation.element === element && !animation.cancelled);
      element.animate = (keyframes, options) => {
        const animation = { element, keyframes, options, effect: { target: element, getKeyframes: () => keyframes }, cancel() { this.cancelled = true; } };
        animations.push(animation); return animation;
      };
      return element;
    };
  }
  return animations;
}

function harness(mode = "free-dots") {
  const frames = new Map(); let frameId = 0;
  const timers = new Map(); let timerId = 0, now = 0;
  const sourcePath = path.resolve(__dirname,"../src/main.js");
  const nativeRequire = createRequire(sourcePath);
  const context = {
    module:{exports:{}}, console, performance:{now:()=>now},
    setTimeout:(fn,delay) => { timers.set(++timerId,{fn,at:now+delay});return timerId; },
    clearTimeout:id => timers.delete(id),
    requestAnimationFrame: (fn) => { frames.set(++frameId,fn); return frameId; },
    cancelAnimationFrame: (id) => frames.delete(id),
    document: { createElementNS: () => { const element=new Element();element.ownerDocument=context.document;return element; },
      defaultView:{getComputedStyle:element=>({getPropertyValue:()=>"#222222",stroke:element.style["--graphite-stroke-color"]||"#222222",
        fill:element.classList.contains("graphite-symbol-filled")?element.style["--graphite-stroke-color"]||"#222222":element.attributes.fill||"none",
        overflowX: element.style.overflowX || element.style.overflow || "visible", overflowY: element.style.overflowY || element.style.overflow || "visible"})} },
    require: (name) => name === "obsidian" ? { Modal:class {}, Plugin:class {}, TextFileView:class {}, Notice:class {} }
      : name === "../src/legacy-settings.js" ? { DEFAULT_DEBUG_SETTINGS:ENGINE_DEFAULTS, GraphiteDebugSettingsTab:class {} }
      : name === "./symbol-recorder" ? { SymbolRecorderModal:class {} }
      : nativeRequire(name)
  };
  vm.runInNewContext(fs.readFileSync(sourcePath,"utf8") + "\nmodule.exports.GraphiteView = GraphiteView;",context);
  // Legacy geometry/recognition fixtures intentionally exercise the 0% bypass.
  // The pen smoothing integration group below tests the real 50% default.
  const view = new context.module.exports.GraphiteView({}, {penSettings:{smoothing:0},debugSettings:{...ENGINE_DEFAULTS,cellSize:16,smoothingCells:0,blockingMaxGapCells:0,scratchErase:true}});
  if (mode) view.engine.setCanvas({mode});
  view.ready = true;
  for (const key of ["svg","scrollEl","surfaceEl","debugGroup","nodeGroup","wetGroup","activeGroup","hintEl","toolGroup","toolStatusEl"]) view[key] = new Element();
  view.startTimer = () => {}; view.cancelTimer = () => { view.cancelPreviewWork(); };
  const tick = (elapsed=0) => { now+=elapsed; const pending = Array.from(frames.values()); frames.clear(); pending.forEach((fn) => fn()); };
  const event = (x,y,type="pointermove") => ({ clientX:x,clientY:y,timeStamp:Date.now(),pressure:0.5,pointerId:1,isPrimary:true,button:0,type,preventDefault(){} });
  const gesture = [[0,32],[12,68],[24,32],[36,68],[48,32],[60,68],[72,32],[84,68],[96,32]];
  const draw = () => {
    view.onPointerDown(event(...gesture[0],"pointerdown"));
    for (const point of gesture.slice(1)) view.onPointerMove(event(...point));
    tick();
  };
  const settle = async () => { await view.fallbackTask; await Promise.resolve(); };
  const advance = ms => {
    now += ms;
    for (const [id,timer] of [...timers].sort((a,b) => a[1].at-b[1].at)) {
      if (timer.at <= now && timers.delete(id)) timer.fn();
    }
  };
  const { ToolHost } = require("../src/tools");
  view.toolHost = new ToolHost(view, { svg: (tag, attrs) => { const el = new Element();
    for (const [key,value] of Object.entries(attrs)) el.setAttribute(key,value); return el; },
    requestFrame: context.requestAnimationFrame, cancelFrame: context.cancelAnimationFrame });
  const attachPie = (options = {}) => {
    const win = { ...context, addEventListener() {}, removeEventListener() {}, requestAnimationFrame:callback=>context.requestAnimationFrame(()=>callback(now)) };
    const doc = { createElement:()=>new Element(), createElementNS:()=>new Element(), defaultView:win, body:new Element() };
    const container = new Element(); container.ownerDocument = doc;
    view.pieMenu = new (require("../src/pie-menu").PressurePieMenu)(container, {
      settings:{holdDelayMs:0,fastMs:20}, onOpen:()=>view.enterPieMode(), getPenId:()=>view.penId,
      onRelease: result => view.finishPieRelease(result), getPenSettings: () => view.plugin.penSettings,
      onReleasePending: () => view.finishPieRelease(), onResume: () => view.resumePieContact(),
      onSettingPreview: (sector, center) => view.smoothingPanel?.preview(sector, center), ...options
    });
    return view.pieMenu;
  };
  const attachAlternative = () => {
    const doc = context.document;
    doc.createElement = tag => { const el = new Element(); el.ownerDocument = doc; el.tagName = tag.toUpperCase(); el.value = ""; return el; };
    doc.defaultView = { ...doc.defaultView, performance: context.performance, setTimeout: context.setTimeout, clearTimeout: context.clearTimeout,
      requestAnimationFrame: fn => context.requestAnimationFrame(() => fn(now)), cancelAnimationFrame: context.cancelAnimationFrame };
    view.svg.ownerDocument = doc;
    view.surfaceEl.ownerDocument = doc;
    const { createAlternativeActionRegistry } = require("../src/alternative-actions");
    const { AlternativeActionMenu } = require("../src/alternative-menu");
    const registry = createAlternativeActionRegistry();
    view.alternativeMenu = new AlternativeActionMenu(view.surfaceEl, { registry, view,
      onSelect: (tool, context) => require("../src/alternative-tools").runAlternativeTool(tool, { ...context, view, engine: view.engine }) });
    return view.alternativeMenu;
  };
  const attachSuggestion = () => {
    view.surfaceEl.ownerDocument = { createElement: () => new Element(), createElementNS: () => new Element() };
    view.symbolSuggestion = new (require("../src/symbol-suggestion").SymbolSuggestionIndicator)(view.surfaceEl);
    return view.symbolSuggestion;
  };
  const attachLinks = () => {
    const doc=context.document;
    doc.createElement=()=>{const element=new Element();element.ownerDocument=doc;return element;};
    doc.body=new Element();doc.defaultView={...doc.defaultView,performance:context.performance,
      setTimeout:context.setTimeout,clearTimeout:context.clearTimeout,
      requestAnimationFrame:fn=>context.requestAnimationFrame(()=>fn(now)),cancelAnimationFrame:context.cancelAnimationFrame};
    view.svg.ownerDocument=doc;
    for(const layer of [view.debugGroup,view.nodeGroup,view.wetGroup,view.activeGroup,view.toolGroup])view.svg.appendChild(layer);
    view.strokeLinks=new (require("../src/stroke-links/controller").StrokeLinkController)(view,(tag,attrs)=>{
      const el=doc.createElementNS("http://www.w3.org/2000/svg",tag);for(const [key,value]of Object.entries(attrs))el.setAttribute(key,value);return el;
    });
    return view.strokeLinks;
  };
  const attachFlashcards = () => {
    if (!view.strokeLinks) attachLinks();
    const doc = context.document; doc.createElementNS = (_,tag) => { const element=new Element();element.ownerDocument=doc;element.tagName=tag.toUpperCase();return element; };
    doc.addEventListener=()=>{};doc.removeEventListener=()=>{};
    doc.defaultView.requestAnimationFrame=fn=>context.requestAnimationFrame(()=>fn(now));
    doc.defaultView.cancelAnimationFrame=context.cancelAnimationFrame;
    view.contentEl=new Element();view.contentEl.ownerDocument=doc;
    view.scrollEl.ownerDocument=doc;
    view.surfaceEl.ownerDocument=doc;
    view.flashcards=new (require("../src/flashcards/controller").FlashcardController)(view,(tag,attrs)=>{
      const el=doc.createElementNS("http://www.w3.org/2000/svg",tag);for(const [key,value]of Object.entries(attrs||{}))el.setAttribute(key,value);return el;
    });
    view.engine.eraseTargetFilter=stroke=>view.isStrokeVisible(stroke)&&!view.flashcards.protects(stroke);
    return view.flashcards;
  };
  const attachPicker = () => {
    if (!view.strokeLinks) attachLinks();
    const doc=context.document;
    doc.createElement=tag=>{const element=new Element();element.ownerDocument=doc;element.tagName=tag.toUpperCase();element.value="";
      element.getBoundingClientRect=()=>({left:0,top:0,right:264,bottom:330,width:264,height:330});return element;};
    view.scrollEl.getBoundingClientRect=()=>({left:0,top:0,right:800,bottom:1000,width:800,height:1000});
    doc.addEventListener=()=>{}; doc.removeEventListener=()=>{};
    view.plugin.tagIndex={catalog:()=>["#one","#two"]};
    view.saveNow=()=>{};
    view.tagPicker=new (require("../src/stroke-tags/picker").StrokeTagPicker)(view);
    return view.tagPicker;
  };
  const attachColors = () => {
    if (!view.strokeLinks) attachLinks();
    const doc = context.document;
    doc.createElement = tag => { const element = new Element(); element.ownerDocument = doc; element.tagName = tag.toUpperCase(); element.value = ""; if (tag === "canvas") element.getContext = () => null; return element; };
    doc.body ||= new Element(); doc.addEventListener ||= () => {}; doc.removeEventListener ||= () => {};
    doc.defaultView.addEventListener ||= () => {}; doc.defaultView.removeEventListener ||= () => {}; doc.defaultView.queueMicrotask = fn => fn();
    const computed = doc.defaultView.getComputedStyle;
    doc.defaultView.getComputedStyle = element => ({ ...computed(element), color: element.style.color?.startsWith("#") ? element.style.color : "rgb(224, 82, 82)", getPropertyValue: () => "#e05252" });
    view.contentEl ||= new Element(); view.contentEl.ownerDocument = doc; view.scrollEl.ownerDocument = doc; view.saveNow = () => {};
    view.colorPicker = new (require("../src/colors/picker").ColorPicker)(view); return view.colorPicker;
  };
  const attachSpacingUI = () => {
    if (!view.strokeLinks) attachLinks();
    const doc = context.document;
    doc.createElement = tag => { const el = new Element(); el.ownerDocument = doc; el.tagName = tag.toUpperCase(); return el; };
    doc.addEventListener ||= () => {}; doc.removeEventListener ||= () => {};
    view.saveNow = () => {};
  };
  return { view, tick, event, draw, frames, advance, settle, timers, attachPie, attachAlternative, attachSuggestion, attachLinks, attachPicker, attachFlashcards, attachColors, attachSpacingUI, document:context.document,
    clock: { setTimeout: context.setTimeout, clearTimeout: context.clearTimeout } };
}

describe("saved pen appearance and marker input", () => {
  function setup(settings = {}) {
    const h = harness(); h.attachColors();
    const { view, document: doc, event } = h;
    view.plugin.penSettings = { smoothing: 0, width: 3.25, color: "#4477aa", penType: "handwriting", ...settings };
    view.createInkPressure();
    view.highlightGroup = doc.createElementNS("http://www.w3.org/2000/svg", "g");
    view.svg.insertBefore(view.highlightGroup, view.nodeGroup);
    view.highlightRenderer = new (require("../src/highlights/renderer").HighlightRenderer)(view);
    let time = 0;
    const pointer = (x, y, type = "pointermove", extra = {}) => ({ ...event(x, y, type),
      pointerType: "pen", buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : .5,
      timeStamp: time += 16, ...extra });
    return { ...h, pointer };
  }
  test("one contact freezes appearance and factors while settings change in another view", () => {
    const { view, pointer, tick } = setup();
    view.onPointerDown(pointer(20, 20, "pointerdown", { pressure: 0 }));
    expect(view.activePath.classList.contains("graphite-ink-outline")).toBe(true);
    expect(view.activePath.style["--graphite-stroke-width"]).toBe("3.25");
    expect(view.activePath.style["--graphite-stroke-color"]).toBe("#4477aa");
    view.plugin.penSettings = { smoothing: 100, width: 6, color: "#ffffff", penType: "standard" };
    view.onPointerMove(pointer(40, 40, "pointermove", { pressure: .32 }));
    view.onPointerMove(pointer(65, 22, "pointermove", { pressure: .65 }));
    view.onPointerMove(pointer(90, 45, "pointermove", { pressure: 1 })); tick();
    const live = view.activePath.attributes.d;
    view.onPointerEnd(pointer(90, 45, "pointerup"));
    const stroke = view.engine.getWetStrokes()[0];
    expect(stroke.ink).toEqual({ version: 1, penType: "handwriting", width: 3.25, color: "#4477aa" });
    expect(stroke.inkDynamics.factors).toEqual([.30, .43, .92, 1]);
    expect(stroke.color).toBeUndefined(); expect(view.engine.colors.group(stroke)).toBeNull();
    expect(view.strokePaths.get(stroke.id).attributes.d).toBe(live);
    view.refreshStrokeWidths(); expect(view.strokePaths.get(stroke.id).attributes.d).toBe(live);
    const loaded = new (require("../engine").GraphiteEngine)(); loaded.load(view.getViewData());
    expect(loaded.getWetStrokes()[0].inkDynamics).toEqual(stroke.inkDynamics);
    view.inkPressure.destroy();
  });
  test("standard and handwriting admit identical coalesced geometry and preserve role colors", () => {
    const draw = penType => {
      const h = setup({ penType, smoothing: 50 }); h.view.penId = "accent-pen";
      h.view.onPointerDown(h.pointer(20, 20, "pointerdown"));
      h.view.onPointerMove(h.pointer(80, 45, "pointermove", { getCoalescedEvents: () => [
        h.pointer(40, 40, "pointermove", { timeStamp: 20, pressure: .32 }),
        h.pointer(60, 22, "pointermove", { timeStamp: 24, pressure: .65 })], timeStamp: 30 }));
      h.view.onPointerEnd(h.pointer(100, 50, "pointerup", { timeStamp: 50 }));
      h.view.inkPressure.destroy(); return h.view.engine.getWetStrokes()[0];
    };
    const standard = draw("standard"), handwriting = draw("handwriting");
    expect(handwriting.points).toEqual(standard.points);
    expect(handwriting.ink.color).toBeNull(); expect(handwriting.color).toEqual({ kind: "theme", role: "red" });
    expect(handwriting.inkDynamics.factors.length).toBe(handwriting.points.length);
  });
  test("highlighter-only input has one compositor, one Undo, roundtrips, and cancels without ink", async () => {
    const { view, pointer, tick } = setup(); expect(view.selectPen("highlighter-pen")).toBe(true);
    view.onPointerDown(pointer(30, 40, "pointerdown"));
    expect(view.activePath).toBeNull(); expect(view.activeErasePoints).toBeNull();
    view.onPointerMove(pointer(220, 40)); tick();
    const live = view.highlightRenderer.d;
    await view.onPointerEnd(pointer(220, 40, "pointerup"));
    expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.getHighlights()).toHaveLength(1);
    expect(view.engine.history.undoCount).toBe(1); expect(view.highlightRenderer.d).toBe(live);
    expect(view.highlightGroup.children).toHaveLength(1); expect(view.dirty).toBe(true);
    const saved = view.getViewData(), loaded = new (require("../engine").GraphiteEngine)(); loaded.load(saved);
    expect(loaded.getHighlights()).toEqual(view.engine.getHighlights()); expect(loaded.hasContent()).toBe(true);
    await view.undo(); expect(view.highlightRenderer.d).toBe("");
    await view.redo(); expect(view.highlightRenderer.d).toBe(live);
    view.onPointerDown(pointer(60, 60, "pointerdown")); view.onPointerMove(pointer(200, 80)); tick();
    view.onPointerEnd(pointer(200, 80, "pointercancel"));
    expect(view.highlightRenderer.d).toBe(live); expect(view.engine.getHighlights()).toHaveLength(1);
    expect(view.engine.history.undoCount).toBe(1); view.inkPressure.destroy();
  });
  test("a rapid next contact flushes a completed marker before opening an ordinary transaction", async () => {
    const { view, pointer } = setup({ penType: "standard" }); view.selectPen("highlighter-pen");
    view.onPointerDown(pointer(30, 40, "pointerdown")); view.onPointerMove(pointer(100, 40));
    const pending = view.onPointerEnd(pointer(100, 40, "pointerup"));
    view.selectPen("primary-pen"); view.onPointerDown(pointer(300, 200, "pointerdown"));
    expect(view.engine.getHighlights()).toHaveLength(1);
    view.onPointerEnd(pointer(330, 225, "pointerup")); await pending;
    expect(view.engine.history.undoCount).toBe(2); await view.undo(); expect(view.engine.getHighlights()).toHaveLength(1);
    await view.undo(); expect(view.engine.hasContent()).toBe(false); view.inkPressure.destroy();
  });
  test("document replacement and clear synchronously abandon pending marker coverage", () => {
    for (const action of ["load", "clear"]) {
      const { view } = setup(); let abandoned = false;
      const iterator = (function* () { try { yield; throw new Error("Abandoned marker must not advance"); } finally { abandoned = true; } })();
      iterator.next();
      view.pendingHighlight = { document: view.engine.document, points: [{ x: 20, y: 30 }, { x: 100, y: 30 }], iterator };
      view.syncHighlights(); expect(view.highlightRenderer.d.length).toBeGreaterThan(0);
      if (action === "load") view.setViewData(new (require("../engine").GraphiteEngine)().serialize());
      else view.clear();
      expect(abandoned).toBe(true); expect(view.pendingHighlight).toBeNull();
      expect(view.highlightRenderer.d).toBe(""); expect(view.engine.getHighlights()).toHaveLength(0);
      expect(view.engine.history.undoCount).toBe(0); view.inkPressure.destroy();
    }
  });
  test("clearing view coverage removes settled marks without mutating the document and redraw restores it", async () => {
    const { view, pointer } = setup(); view.selectPen("highlighter-pen");
    view.onPointerDown(pointer(30, 40, "pointerdown"));
    await view.onPointerEnd(pointer(100, 40, "pointerup"));
    const coverage = view.highlightRenderer.d, saved = view.engine.serialize();
    expect(coverage.length).toBeGreaterThan(0); view.clear();
    expect(view.highlightRenderer.d).toBe(""); expect(view.highlightRenderer.path.getAttribute("d")).toBe("");
    expect(view.engine.serialize()).toBe(saved); expect(view.engine.history.undoCount).toBe(1);
    view.renderAll(); expect(view.highlightRenderer.d).toBe(coverage); view.inkPressure.destroy();
  });
  test("marker-only unsaved documents resume autosave after navigation, tools and a cancelled contact", async () => {
    const { view, pointer } = setup(); view.selectPen("highlighter-pen");
    view.onPointerDown(pointer(30, 40, "pointerdown"));
    await view.onPointerEnd(pointer(100, 40, "pointerup"));
    expect(view.engine.getWetStrokes()).toHaveLength(0); expect(view.needsSaveTimer).toBe(true);
    let resumed = 0; view.startTimer = () => { resumed++; };
    view.timerFrame = 42;
    view.startPanning({ ...pointer(200, 200, "pointerdown", { buttons: 2, button: 2 }), stopPropagation() {} });
    expect(view.panState.resumeTimer).toBe(true); view.stopPanning(); expect(resumed).toBe(1);
    view.navigationResumeTimer = true; view.resumeNavigationWork(); expect(resumed).toBe(2);
    view.panInertiaResumeTimer = true; view.stopPanInertia(); expect(resumed).toBe(3);
    view.alternativeResumeTimer = true; view.resumeAfterAlternativePress(); expect(resumed).toBe(4);
    view.activateTool("transform"); expect(resumed).toBe(5);
    view.toolHost.deactivate(); expect(resumed).toBe(6);
    view.onPointerDown(pointer(40, 60, "pointerdown"));
    view.onPointerEnd(pointer(60, 80, "pointercancel")); expect(resumed).toBe(7);
    expect(view.engine.history.undoCount).toBe(1); view.inkPressure.destroy();
  });
  test("a marker-only save timer interrupted by pan reaches save without recognition", async () => {
    const { view, pointer, advance, document: doc } = setup();
    for (const key of ["timerEl", "timerRing", "timerText"]) view[key] = doc.createElement("div");
    const prototype = Object.getPrototypeOf(view);
    view.startTimer = prototype.startTimer.bind(view); view.cancelTimer = prototype.cancelTimer.bind(view);
    let saved = null; view.saveNow = () => { saved = view.getViewData(); view.dirty = false; };
    view.selectPen("highlighter-pen");
    view.onPointerDown(pointer(30, 40, "pointerdown"));
    await view.onPointerEnd(pointer(100, 40, "pointerup"));
    expect(view.saveTimeout).not.toBeNull();
    view.startPanning({ ...pointer(200, 200, "pointerdown", { buttons: 2, button: 2 }), stopPropagation() {} });
    expect(view.saveTimeout).toBeNull(); view.stopPanning(); expect(view.saveTimeout).not.toBeNull();
    advance(10051);
    expect(JSON.parse(saved).highlights).toHaveLength(1); expect(view.dirty).toBe(false);
    expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(1);
    view.cancelTimer(); view.inkPressure.destroy();
  });
});

describe("pen smoothing integration", () => {
  const { PenSmoothing } = require("../src/pen-smoothing");
  function setup() {
    const h = harness(); h.attachColors(); const { view, document: doc, event } = h;
    view.leaf = {}; view.app = { workspace: { activeLeaf: view.leaf } };
    doc.defaultView.innerWidth = 800; doc.defaultView.innerHeight = 1000;
    delete view.plugin.penSettings;
    const writes = [];
    view.plugin.updatePenSettings = async partial => { writes.push(partial); view.plugin.penSettings = partial; view.refreshPenSettings(); };
    view.createSmoothingPanel();
    const pie = h.attachPie({ getPenSettings: () => view.plugin.penSettings });
    let t = 0;
    const pen = (x, y, type = "pointermove", extra = {}) => ({ ...event(x, y, type), timeStamp: t += 8.25, pointerType: "pen",
      buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : .5, target: view.svg, stopPropagation() {}, stopImmediatePropagation() {}, ...extra });
    const key = code => ({ code, key: code === "Space" ? " " : code, target: doc.activeElement || view.scrollEl, preventDefault() {}, stopPropagation() {} });
    const open = () => {
      view.onPointerDown(pen(300, 300, "pointerdown", { pressure: 1 })); h.advance(0); h.tick(16); h.tick(32);
      expect(pie.isOpen).toBe(true); view.onKeyDown(key("Space")); view.onKeyUp(key("Space"));
      view.onPointerMove(pen(356, 267)); expect(view.smoothingPanel.state).toBe("preview");
    };
    const pin = () => { open(); view.onPointerEnd(pen(356, 267, "pointerup")); h.advance(require("../src/pie-menu").PIE_RELEASE_GRACE_MS); expect(view.smoothingPanel.state).toBe("pinned"); };
    const rail = () => { const control = view.smoothingPanel.control; control.rail.getBoundingClientRect = () => ({ left: 400, right: 600, width: 200 }); return control; };
    return { ...h, doc, pie, pen, key, writes, open, pin, rail };
  }
  test("real default 50% filters every coalesced sample once, excludes rawupdate and persists the displayed geometry", () => {
    for (const penId of ["primary-pen", "accent-pen", "comment-pen"]) {
      const { view, event, tick } = harness(); view.selectPen(penId); delete view.plugin.penSettings;
      view.engine.configure({ scratchErase: false, arrowGestures: false });
      const sample = (i, type = "pointermove") => ({ ...event(100 + i * 2, 100 + Math.sin(i * .6) * 4, type), timeStamp: i * 8.125, pressure: .5 });
      view.onPointerDown(sample(0, "pointerdown")); const reference = new PenSmoothing(); reference.update(view.getPoint(sample(0)));
      const expected = [view.getPoint(sample(0))];
      const packet = { ...sample(4), getCoalescedEvents: () => [1, 2, 3, 4].map(i => sample(i)) };
      for (let i = 1; i <= 4; i++) expected.push(reference.update(view.getPoint(sample(i))));
      view.onPointerMove(packet); tick();
      expect(view.activePoints).toEqual(expected);
      view.onPointerRawUpdate({ ...sample(4, "pointerrawupdate"), clientX: 999, clientY: 999 });
      expect(view.activePoints).toEqual(expected);
      view.onPointerEnd(sample(5, "pointerup")); expected.push(reference.update(view.getPoint(sample(5))));
      const stroke = view.engine.getContentStrokes()[0];
      expect(stroke.points).toEqual(expected); expect(stroke.points.at(-1).x).not.toBe(sample(5).clientX);
      expect(view.createStrokePath(stroke).getAttribute("d")).toBe(view.pathData(expected, true));
      const loaded = new (require("../engine").GraphiteEngine)(); loaded.load(view.getViewData());
      expect(loaded.getContentStrokes()[0].points).toEqual(expected);
      expect(view.activeSmoothing).toBeNull(); expect(view.activeErasePoints).toBeNull();
    }
  });
  test("sample batching, envelope copies and pre-distance filtering produce identical ink", () => {
    const outputs = [];
    for (const batched of [false, true]) {
      const { view, event } = harness(); delete view.plugin.penSettings; view.engine.configure({ scratchErase: false });
      const point = i => ({ ...event(80 + i * .18, 60 + Math.sin(i * .5) * .3), timeStamp: i * 8.25 });
      view.onPointerDown({ ...point(0), type: "pointerdown" });
      if (batched) view.onPointerMove({ ...point(20), getCoalescedEvents: () => Array.from({ length: 20 }, (_, i) => point(i + 1)) });
      else for (let i = 1; i <= 20; i++) view.onPointerMove(point(i));
      outputs.push(view.activePoints.map(p => ({ ...p }))); expect(view.activeSmoothing.time).toBe(165);
      const count = view.activePoints.length; view.onPointerMove(point(20)); expect(view.activePoints).toHaveLength(count);
    }
    expect(outputs[0]).toEqual(outputs[1]); expect(outputs[0].length).toBeLessThan(10);
  });
  test("settings are snapshotted per contact; zero/capture bypass and cancellation release all state", () => {
    const { view, event } = harness(); delete view.plugin.penSettings;
    view.onPointerDown({ ...event(50, 50, "pointerdown"), timeStamp: .25 });
    expect(view.activeSmoothing.influence).toBe(.5); view.plugin.penSettings = { smoothing: 100 }; view.refreshPenSettings();
    expect(view.activeSmoothing.influence).toBe(.5); view.abortActiveStroke(); expect(view.activeSmoothing).toBeNull();
    for (const capture of [false, true]) {
      view.plugin.penSettings = { smoothing: capture ? 100 : 0 }; view.engine.document.captureInk = capture;
      view.onPointerDown({ ...event(50, 50, "pointerdown"), timeStamp: .25 });
      view.onPointerMove({ ...event(60, 70), timeStamp: 8.5 });
      expect(view.activePoints.at(-1)).toMatchObject({ x: 60, y: 70, t: 8.5 });
      expect(view.activeSmoothing.influence).toBe(0); view.abortActiveStroke();
      expect(view.activeErasePoints).toBeNull(); expect(view.activeSmoothing).toBeNull();
    }
  });
  test("scratch erase preview and pen-up use the same temporary raw trajectory at 0/50/100%", () => {
    for (const smoothing of [0, 50, 100]) {
      const { view, event, tick } = harness(); view.plugin.penSettings = { smoothing };
      const target = view.engine.addStroke([{ x: 0, y: 50 }, { x: 96, y: 50 }], { preserveInk: true }); view.renderAll();
      const path = view.strokePaths.get(target.id), scratch = [[0, 32], [12, 68], [24, 32], [36, 68], [48, 32], [60, 68], [72, 32], [84, 68], [96, 32]];
      const p = (i, type) => ({ ...event(...scratch[i], type), timeStamp: i * 12.25 });
      view.onPointerDown(p(0, "pointerdown"));
      for (let i = 1; i < scratch.length; i++) view.onPointerMove(p(i)); tick();
      expect(path.classList.contains("graphite-erase-target")).toBe(true);
      expect(view.activeErasePoints.map(({ x, y }) => [x, y])).toEqual(scratch);
      const raw = view.activeErasePoints;
      view.onPointerEnd(p(8, "pointerup"));
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.activeErasePoints).toBeNull();
      expect(view.getViewData()).not.toContain("erasePoints"); expect(raw).toHaveLength(9);
      view.engine.undo(); expect(view.engine.getContentStrokes()[0].id).toBe(target.id);
    }
  });
  test("preview cannot edit; real release pins the same surface and separate contact commits once", async () => {
    const { view, pie, pen, open, rail, writes, advance, tick } = setup();
    const before = view.getViewData(), origin = { x: 300, y: 300 }; open(); tick(200);
    const panel = view.smoothingPanel, element = panel.element, control = rail(), position = [element.style.left, element.style.top];
    expect(element.inert).toBe(true); expect(control.readout.textContent).toBe("50%"); expect(control.slider.tabIndex).toBe(-1);
    view.onPointerMove(pen(600, 150, "pointermove", { target: control.slider })); expect(control.readout.textContent).toBe("50%"); expect(writes).toHaveLength(0);
    view.onPointerEnd(pen(356, 267, "pointerup")); advance(require("../src/pie-menu").PIE_RELEASE_GRACE_MS);
    expect(panel.element).toBe(element); expect([element.style.left, element.style.top]).toEqual(position); expect(pie.menuCenter).toEqual(origin);
    expect(element.inert).toBe(false); expect(control.header.getAttribute("aria-hidden")).toBe("false");
    expect(control.slider.getAttribute("role")).toBe("slider"); expect(control.slider.getAttribute("aria-valuenow")).toBe("50");
    view.onPointerDown(pen(550, 240, "pointerdown", { target: control.slider }));
    expect(control.readout.textContent).toBe("75%"); expect(writes).toHaveLength(0); expect(panel.state).toBe("adjusting");
    view.onPointerEnd(pen(600, 240, "pointerup", { target: control.slider })); await Promise.resolve();
    expect(writes).toEqual([{ smoothing: 100 }]); expect(panel.state).toBe("hidden"); expect(view.plugin.penSettings.smoothing).toBe(100);
    expect(view.toolHost.mode).toBeNull(); expect(view.penId).toBe("primary-pen"); expect(view.drawing).toBe(false);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(0); expect(control.slider.hasPointerCapture(1)).toBe(false);
  });
  test("leaving the sector/page retires preview and returning to settings restores it without pointer motion", () => {
    const { view, pie, pen, open, key, tick } = setup(); open(); const old = view.smoothingPanel.element;
    view.onKeyDown(key("Space")); view.onKeyUp(key("Space")); expect(view.smoothingPanel.state).toBe("hidden"); expect(old.hidden).toBe(true); expect(old.inert).toBe(true);
    view.onKeyDown(key("Space")); view.onKeyUp(key("Space"));
    expect(view.smoothingPanel.state).toBe("preview"); expect(view.smoothingPanel.element).toBe(old);
    expect(pie.activeSector.settingId).toBe("smoothing");
    view.onPointerMove(pen(356, 267)); expect(view.smoothingPanel.state).toBe("preview");
    view.onPointerMove(pen(370, 258)); expect(view.smoothingPanel.state).toBe("preview");
    view.onPointerMove(pen(300, 300)); expect(view.smoothingPanel.state).toBe("hidden"); tick(300); expect(pie.menuCenter).toEqual({ x: 300, y: 300 });
  });
  test("Escape, cancel, capture loss, blur, resize, file reload, clear and destroy cancel drafts and frames", () => {
    for (const ending of ["Escape", "pointercancel", "lostpointercapture", "blur", "resize", "reload", "clear", "destroy"]) {
      const { view, pen, key, pin, rail, writes, tick } = setup(); pin(); const control = rail();
      view.onPointerDown(pen(570, 240, "pointerdown", { target: control.slider })); expect(control.readout.textContent).toBe("85%");
      if (ending === "Escape") view.onKeyDown(key("Escape"));
      else if (ending === "blur") view.onWindowBlur();
      else if (ending === "resize") view.onViewportResize();
      else if (ending === "reload") view.setViewData(view.getViewData());
      else if (ending === "clear") view.clear();
      else if (ending === "destroy") view.smoothingPanel.destroy();
      else view.onPointerEnd(pen(570, 240, ending, { target: control.slider }));
      tick(300); expect(writes).toHaveLength(0); expect(view.smoothingPanel.state).toBe("hidden");
      expect(control.slider.hasPointerCapture(1)).toBe(false); expect(control.frame).toBeNull(); expect(control.expansionFrame).toBeNull();
      expect(view.activeSmoothing).toBeNull(); expect(view.engine.getContentStrokes()).toHaveLength(0);
    }
  });
  test("outside dismissal owns the entire contact; a second pointer cannot steal a drag", async () => {
    const { view, pen, pin, rail, writes } = setup(); pin();
    view.onPointerDown(pen(50, 600, "pointerdown")); expect(view.smoothingPanel.state).toBe("hidden"); expect(view.svg.hasPointerCapture(1)).toBe(true);
    view.onPointerMove(pen(70, 620)); view.onPointerEnd(pen(70, 620, "pointerup")); expect(view.drawing).toBe(false); expect(view.engine.getContentStrokes()).toHaveLength(0);
    pin(); const control = rail(); view.onPointerDown(pen(550, 240, "pointerdown", { target: control.slider }));
    view.onPointerDown(pen(400, 240, "pointerdown", { target: control.slider, pointerId: 2 }));
    view.onPointerEnd(pen(400, 240, "pointerup", { target: control.slider, pointerId: 2 }));
    expect(control.pointer.id).toBe(1); expect(control.readout.textContent).toBe("75%");
    view.onPointerEnd(pen(550, 240, "pointerup", { target: control.slider })); await Promise.resolve(); expect(writes).toEqual([{ smoothing: 75 }]);
  });
  test("keyboard supports draft detents, Home/End, Enter commit and blur/Escape rollback", async () => {
    const { view, pin, rail, key, writes } = setup(); pin(); let control = rail();
    for (const code of ["ArrowRight", "ArrowRight", "Home", "End", "ArrowLeft"]) { view.onKeyDown(key(code)); view.onKeyUp(key(code)); }
    expect(control.readout.textContent).toBe("95%"); expect(writes).toHaveLength(0);
    view.onKeyDown(key("Enter")); await Promise.resolve(); expect(writes).toEqual([{ smoothing: 95 }]);
    for (const finish of ["Escape", "blur"]) {
      pin(); control = rail(); view.onKeyDown(key("Home"));
      if (finish === "blur") control.onBlur(); else view.onKeyDown(key("Escape"));
      expect(writes).toHaveLength(1); expect(view.plugin.penSettings.smoothing).toBe(95); expect(view.smoothingPanel.state).toBe("hidden");
    }
  });
  test("Space and the lower pen button cancel adjustment and hand off to existing pan", () => {
    for (const source of ["Space", "button"]) {
      const { view, pen, pin, rail, key, writes } = setup(); pin(); const control = rail();
      view.onPointerDown(pen(550, 240, "pointerdown", { target: control.slider }));
      if (source === "Space") view.onKeyDown(key("Space"));
      else view.onPointerRawUpdate(pen(550, 240, "pointerrawupdate", { button: 2, buttons: 3, target: control.slider }));
      expect(view.smoothingPanel.state).toBe("hidden"); expect(control.pointer).toBeNull(); expect(writes).toHaveLength(0);
      view.onPointerMove(pen(550, 280, "pointermove", { button: -1, buttons: source === "Space" ? 0 : 2 }));
      expect(view.panState).not.toBeNull(); expect(view.drawing).toBe(false);
    }
  });
  test("position clamps to narrow panes, stays fixed during adjustment and reduced motion schedules no slider frames", () => {
    const { view, pin, rail, pen, tick, frames } = setup();
    view.scrollEl.getBoundingClientRect = () => ({ left: 540, right: 790, top: 600, bottom: 990 });
    view.motionQuery = { matches: true }; pin(); const control = rail(), element = view.smoothingPanel.element;
    expect(parseFloat(element.style.left)).toBeGreaterThanOrEqual(548);
    expect(parseFloat(element.style.left) + parseFloat(element.style.width)).toBeLessThanOrEqual(782);
    expect(parseFloat(element.style.top)).toBeGreaterThanOrEqual(608);
    const position = [element.style.left, element.style.top]; view.onPointerDown(pen(550, 240, "pointerdown", { target: control.slider })); tick(200);
    expect([element.style.left, element.style.top]).toEqual(position); expect(control.frame).toBeNull(); expect(control.expansionFrame).toBeNull();
    view.smoothingPanel.reset(); tick(300); expect(frames.size).toBe(0);
  });
});

describe("comment pen and view visibility", () => {
  const keyboard = (view, code) => view.onKeyDown({ code, key: code, preventDefault() {}, stopPropagation() {}, target: view.scrollEl });
  function setup() {
    const h = harness(); h.attachColors(); const { view, document: doc } = h;
    for (const target of [doc, doc.defaultView]) {
      target.events = {};
      target.addEventListener = (name, fn) => { (target.events[name] ||= new Set()).add(fn); };
      target.removeEventListener = (name, fn) => target.events[name]?.delete(fn);
    }
    doc.defaultView.innerWidth = 800; doc.defaultView.innerHeight = 1000;
    doc.body.ownerDocument = doc;
    const parent = doc.createElement("div"), control = view.commentControl = new (require("../src/comments/control").CommentControl)(view, parent);
    control.button.getBoundingClientRect = () => ({ left: 84, right: 114, top: 954, bottom: 984, width: 30, height: 30 });
    const create = doc.createElement;
    doc.createElement = tag => { const el = create(tag); if (tag === "div") el.getBoundingClientRect = () => ({ width: 240, height: 72 }); return el; };
    const add = (id = "comment", x = 40, extra = {}) => view.engine.addStroke([{ x, y: 60 }, { x: x + 20, y: 80 }], { id, preserveInk: true, comment: true, ...extra });
    const emit = (target, name, extra = {}) => {
      const event = { target, pointerId: 3, isPrimary: true, pointerType: name === "click" && extra.detail === 0 ? "" : "mouse", clientX: 96, clientY: 968, button: 0, buttons: 0,
        preventDefault() { this.prevented = true; }, stopPropagation() {}, ...extra };
      const handlers = target.events?.[name]; if (typeof handlers === "function") handlers(event); else for (const fn of handlers || []) fn(event);
      return event;
    };
    return { ...h, control, add, emit };
  }
  test("comment pen follows ordinary input, recognition, history and reload with muted half-opacity throughout", () => {
    const { view, event, tick, control } = setup();
    view.selectPen("comment-pen"); expect(view.commentsVisible).toBe(true); expect(view.commentVisibility).toBe(false);
    expect(view.toolHost.mode).toBeNull(); expect(view.toolStatusEl.hidden).toBe(true);
    view.onPointerDown(event(40, 90, "pointerdown"));
    expect(view.activePath.style.opacity).toBe("0.5"); expect(view.activePath.style["--graphite-stroke-color"]).toContain("--text-muted");
    view.onPointerMove(event(200, 90)); tick(); view.onPointerEnd(event(400, 90, "pointerup"));
    let stroke = view.engine.getContentStrokes()[0]; expect(stroke.comment).toBe(true); expect(stroke.color).toBeUndefined();
    expect(view.strokePaths.get(stroke.id).style.opacity).toBe("0.5"); expect(control.button.hidden).toBe(false);
    view.engine.preparePrimitiveStrokes(); view.engine.compileWetStrokes(); view.renderAll();
    stroke = view.engine.getContentStrokes()[0]; expect(stroke).toMatchObject({ primitive: "line", comment: true });
    expect(view.createStrokePath(stroke, true).style.opacity).toBe("0.5");
    const loaded = new (require("../engine").GraphiteEngine)(); loaded.load(view.getViewData()); expect(loaded.getContentStrokes()[0].comment).toBe(true);
    view.selectPen("primary-pen"); expect(view.strokePaths.get(stroke.id).classList.contains("is-comment-hidden")).toBe(true);
    view.toggleComments(); expect(view.strokePaths.get(stroke.id).style.display).toBe("");
    expect(view.strokePaths.get(stroke.id).style.opacity).toBe("0.5"); expect(view.nodeGroup.children).toHaveLength(view.engine.getNodes().length);
  });
  test("all Pie transitions and field-tool exits preserve the specified pen independently from manual visibility", () => {
    const { view } = setup(); view.leaf = {}; view.app = { workspace: { activeLeaf: view.leaf } };
    const { PIE_SETTINGS_SECTORS, pieSectorForPen } = require("../src/pie-menu"), accent = PIE_SETTINGS_SECTORS.find(sector => sector.penId === "accent-pen");
    for (const [initial, sector, expected] of [["primary-pen", "upper-left", "comment-pen"], ["accent-pen", "upper-left", "comment-pen"],
      ["comment-pen", "upper-left", "primary-pen"], ["primary-pen", accent, "accent-pen"],
      ["accent-pen", accent, "primary-pen"], ["comment-pen", accent, "accent-pen"],
      ["primary-pen", "lower-left", "highlighter-pen"], ["highlighter-pen", "lower-left", "primary-pen"]]) {
      view.selectPen(initial); view.applyPieSelection(typeof sector === "string" ? sector : pieSectorForPen(sector, initial)); expect(view.penId).toBe(expected);
    }
    view.selectPen("comment-pen");
    for (const id of ["transform", "scissors", "paperclip", "spacing"]) {
      view.activateTool(id); keyboard(view, "Escape"); expect(view.penId).toBe("comment-pen"); expect(view.commentsVisible).toBe(true);
    }
    keyboard(view, "Escape"); expect(view.penId).toBe("comment-pen");
    expect(view.toggleComments()).toBe(false); expect(view.engine.history.undoCount).toBe(0);
  });
  test("spacing previews hidden comments structurally, commits once and resumes the selected comment pen", () => {
    const { view, event, tick, add } = setup(); add("comment", 140); view.engine.compileWetStrokes(); view.renderAll();
    const before = view.getViewData(), history = view.engine.history.undoCount;
    view.activateTool("spacing"); view.onPointerDown(event(100, 30, "pointerdown")); view.onPointerMove(event(130, 30)); tick();
    expect(view.toolHost.livePreview.movingIds.has("comment")).toBe(true);
    expect(view.strokePaths.get("comment").classList.contains("is-comment-hidden")).toBe(true);
    expect(view.getViewData()).toBe(before);
    view.onPointerEnd(event(140, 30, "pointerup"));
    expect(view.engine.getContentStrokes()[0]).toMatchObject({ comment: true, bbox: { minX: 180 } });
    expect(view.engine.history.undoCount).toBe(history + 1); expect(view.toolHost.mode).toBeNull();
    view.selectPen("comment-pen"); view.activateTool("spacing");
    view.onPointerDown(event(100, 30, "pointerdown")); view.onPointerMove(event(130, 30)); tick();
    expect(view.strokePaths.get("comment").style.opacity).toBe("0.5");
    view.onPointerEnd(event(145, 30, "pointerup"));
    expect(view.penId).toBe("comment-pen"); expect(view.commentsVisible).toBe(true); expect(view.commentVisibility).toBe(false);
    view.onPointerDown(event(20, 250, "pointerdown")); view.onPointerEnd(event(40, 260, "pointerup"));
    expect(view.engine.getContentStrokes().at(-1).comment).toBe(true);
  });
  test("pan, Space and the lower pen button preserve forced showing while shared changes wait for pan/tool completion", () => {
    const { view, event, tick, add } = setup(); add(); view.leaf = {}; view.app = { workspace: { activeLeaf: view.leaf } };
    view.selectPen("comment-pen"); keyboard(view, "Space");
    view.onPointerDown({ ...event(200, 200, "pointerdown"), pointerType: "mouse", buttons: 1, stopPropagation() {} });
    expect(view.panState).not.toBeNull(); view.stopPanning(false);
    view.onKeyUp({ code: "Space", preventDefault() {}, stopPropagation() {} });
    view.onPointerDown({ ...event(200, 200, "pointerdown"), pointerType: "pen", button: 2, buttons: 2, stopPropagation() {} });
    expect(view.panState).not.toBeNull(); view.onPointerEnd({ ...event(200, 200, "pointerup"), pointerType: "pen", buttons: 0, stopPropagation() {} });
    expect(view.penId).toBe("comment-pen"); expect(view.commentsVisible).toBe(true); expect(view.commentVisibility).toBe(false);
    view.selectPen("primary-pen"); view.file = { path: "A.gph" }; let visible = false;
    view.plugin.commentPreferences = { get: () => visible }; view.refreshCommentVisibility();
    view.startPanning({ ...event(200, 200, "pointerdown"), pointerType: "mouse", button: 2, buttons: 2, stopPropagation() {} });
    visible = true; view.refreshCommentVisibility(); expect(view.commentsVisible).toBe(false); expect(view.pendingCommentVisibility).toBe(true);
    view.stopPanning(false); expect(view.commentsVisible).toBe(true); expect(view.pendingCommentVisibility).toBe(false);
    view.activateTool("spacing"); view.onPointerDown(event(0, 0, "pointerdown")); view.onPointerMove(event(20, 0)); tick();
    visible = false; view.refreshCommentVisibility(); expect(view.commentsVisible).toBe(true); expect(view.pendingCommentVisibility).toBe(true);
    keyboard(view, "Escape"); expect(view.pendingCommentVisibility).toBe(false); expect(view.commentsVisible).toBe(false);
  });
  test("manual state is shared per file, forced showing stays local and toggles leave content, camera and history untouched", () => {
    const first = setup(), second = setup(), views = [first.view, second.view];
    const plugin = { app: { workspace: { getLeavesOfType: () => views.map(view => ({ view })) } }, persistSettings: async () => {} };
    plugin.commentPreferences = new (require("../src/comments/preferences").CommentPreferences)(plugin);
    for (const view of views) { view.plugin.commentPreferences = plugin.commentPreferences; view.file = { path: "A.gph" }; }
    for (const h of [first, second]) { h.add(); h.view.renderAll(); h.view.dirty = false; h.view.refreshCommentVisibility(); }
    const before = views.map(view => [view.engine.serialize(), view.engine.history.undoCount, view.changeVersion, view.zoom, view.surfaceWidth, view.surfaceHeight, view.scrollEl.scrollLeft, view.scrollEl.scrollTop]);
    first.view.selectPen("comment-pen"); expect(first.view.commentsVisible).toBe(true); expect(second.view.commentsVisible).toBe(false);
    second.view.toggleComments(); expect(views.every(view => view.commentsVisible)).toBe(true);
    second.view.toggleComments(); expect(first.view.commentsVisible).toBe(true); expect(second.view.commentsVisible).toBe(false);
    first.view.selectPen("accent-pen"); expect(first.view.commentsVisible).toBe(false);
    for (const [i, view] of views.entries()) {
      expect([view.engine.serialize(), view.engine.history.undoCount, view.changeVersion, view.zoom, view.surfaceWidth, view.surfaceHeight, view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual(before[i]);
      expect(view.dirty).toBe(false);
    }
  });
  test("loading identical content at a new path refreshes its own visibility and never duplicates compiled DOM", () => {
    const { view, add } = setup(); add(); view.engine.compileWetStrokes(); view.file = { path: "A.gph" };
    view.plugin.commentPreferences = { get: path => path === "B.gph" }; view.refreshCommentVisibility();
    const raw = view.getViewData(); view.file = { path: "B.gph" }; view.setViewData(raw);
    expect(view.commentsVisible).toBe(true); expect(view.nodeGroup.children).toHaveLength(1);
    expect(view.strokePaths.get("comment").style.display).toBe("");
    view.file = { path: "A.gph" }; view.setViewData(raw);
    expect(view.commentsVisible).toBe(false); expect(view.nodeGroup.children).toHaveLength(1);
    expect(view.strokePaths.get("comment").classList.contains("is-comment-hidden")).toBe(true);
  });
  test("theme changes replace compiled layers without duplicate ink or changing comment visibility and history", () => {
    const { view, add, tick, document: doc } = setup(); add(); view.engine.compileWetStrokes(); view.renderAll();
    const before = view.getViewData(), history = view.engine.history.undoCount;
    const oldLayer = view.nodeGroup.children[0], computed = doc.defaultView.getComputedStyle; let color = "#222222";
    doc.defaultView.getComputedStyle = element => ({ ...computed(element), color, getPropertyValue: () => color });
    view.requestThemeRefresh(); tick(); color = "#dddddd"; view.requestThemeRefresh(); tick();
    expect(view.nodeGroup.children).toHaveLength(view.engine.getNodes().length); expect(view.debugGroup.children).toHaveLength(view.engine.getNodes().length);
    expect(oldLayer.parentNode).toBeNull(); expect(view.strokePaths.get("comment").classList.contains("is-comment-hidden")).toBe(true);
    view.toggleComments(); expect(view.nodeGroup.children).toHaveLength(1); expect(view.strokePaths.get("comment").style.opacity).toBe("0.5");
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(history);
  });
  test("mixed OCR falls back to visible handwriting and neither wet nor compiled VDB reveals hidden regions", () => {
    const { view, add } = setup(), { createStroke, bboxOfStrokes } = require("../engine/geometry");
    add("wet-comment", 600); view.renderAll(); expect(view.wetPreviewLayer).toBeNull();
    const ordinary = createStroke([{ x: 20, y: 20 }, { x: 40, y: 40 }], { id: "ordinary" });
    const comment = createStroke([{ x: 300, y: 20 }, { x: 320, y: 40 }], { id: "compiled-comment", comment: true });
    view.engine.document.addNode({ id: "mixed", kind: "text", renderMode: "text", recognizedText: "public secret", strokes: [ordinary, comment], bbox: bboxOfStrokes([ordinary, comment]) });
    const before = view.getViewData(); view.renderAll();
    const rendered = view.renderedNodes.get("mixed"); expect(rendered.nodeLayer.querySelectorAll("text")).toHaveLength(0);
    expect(view.strokePaths.get(comment.id).classList.contains("is-comment-hidden")).toBe(true);
    expect(rendered.debugLayer.children.every(cell => Number(cell.getAttribute("x")) < 100)).toBe(true);
    view.toggleComments(); expect(view.wetPreviewLayer).not.toBeNull();
    expect(view.strokePaths.get(comment.id).style.opacity).toBe("0.5"); expect(view.getViewData()).toBe(before);
  });
  test("automatically attached comments stay outside hidden transform overlays but move and scale with the parent", () => {
    const { view, event, tick } = setup(); view.engine.configure({ cellSize: 8 });
    for (const [id, x, comment, time] of [["ordinary", 100, false, 1000], ["attached", 120, true, 2500]]) {
      view.engine.addStroke([{ x, y: 100, t: time }, { x: x + 8, y: 115, t: time + 50 }], { id, comment, preserveInk: true });
      view.engine.compileWetStrokes();
    }
    expect(view.engine.getNodes()).toHaveLength(1); view.renderAll(); view.refreshCommentVisibility();
    const node = view.engine.getNodes()[0], before = view.getViewData(), history = view.engine.history.undoCount;
    const extent = parent => Math.max(...parent.children.flatMap(child => child.getAttribute("class") === "graphite-tool-field"
      ? [Number(child.getAttribute("x")) + Number(child.getAttribute("width"))] : child.children.length ? [extent(child)] : [-Infinity]));
    view.activateTool("transform"); view.onPointerDown(event(104, 108, "pointerdown"));
    expect(view.toolHost.gesture.session.selection.strokeIds).toEqual(["ordinary", "attached"]);
    expect(view.toolHost.bbox.maxX).toBe(108); expect(extent(view.toolGroup)).toBe(112);
    view.onPointerMove(event(144, 118)); tick();
    expect(view.toolHost.bbox.maxX).toBe(148); expect(view.getViewData()).toBe(before);
    expect(view.strokePaths.get("attached").classList.contains("is-comment-hidden")).toBe(true);
    view.onPointerEnd(event(144, 118, "pointerup"));
    expect(view.engine.getContentStrokes().find(stroke => stroke.id === "attached").bbox.minX).toBe(160);
    expect(view.engine.history.undoCount).toBe(history + 1); expect(extent(view.toolGroup)).toBe(152);
    view.toolHost.deactivate(); view.toggleComments();
    view.activateTool("transform"); view.toolHost.selectedIds = [node.id]; view.toolHost.updateBBox(); view.toolHost.render();
    expect(view.toolHost.bbox.maxX).toBe(168); expect(extent(view.toolGroup)).toBe(168);
    view.toolHost.deactivate(); view.toggleComments();
    view.activateTool("transform"); view.toolHost.selectedIds = [node.id]; view.toolHost.updateBBox(); view.toolHost.render();
    const box = { ...view.toolHost.bbox }, anchor = { x: box.maxX, y: box.maxY };
    view.onPointerDown(event(box.minX, box.minY, "pointerdown"));
    view.onPointerMove(event(anchor.x + 2 * (box.minX - anchor.x), anchor.y + 2 * (box.minY - anchor.y))); tick();
    expect(view.toolHost.gesture.session.transform.scale).toBe(2);
    view.onPointerEnd(event(anchor.x + 2 * (box.minX - anchor.x), anchor.y + 2 * (box.minY - anchor.y), "pointerup"));
    expect(view.engine.getContentStrokes().find(stroke => stroke.id === "attached").bbox.minX).toBe(anchor.x + 2 * (160 - anchor.x));
    expect(view.engine.history.undoCount).toBe(history + 2);
    view.engine.undo(); view.renderAll(); expect(view.engine.getNodes()).toHaveLength(1);
    view.engine.redo(); view.renderAll(); expect(view.engine.getNodes()).toHaveLength(1);
  });
  test("rapid toggles reuse ordinary, comment and OCR DOM with bounded VDB variants and immediate interaction filtering", () => {
    const { view, add, control } = setup(), { createStroke, bboxOfStrokes } = require("../engine/geometry");
    const ordinary = createStroke([{ x: 20, y: 20 }, { x: 40, y: 40 }], { id: "ordinary" });
    const comment = createStroke([{ x: 300, y: 20 }, { x: 320, y: 40 }], { id: "compiled-comment", comment: true });
    const ocr = createStroke([{ x: 500, y: 20 }, { x: 540, y: 40 }], { id: "ocr-comment", comment: true });
    view.engine.document.addNode({ id: "mixed", kind: "text", strokes: [ordinary, comment], bbox: bboxOfStrokes([ordinary, comment]) });
    view.engine.document.addNode({ id: "ocr", kind: "text", renderMode: "text", recognizedText: "comment", strokes: [ocr], bbox: ocr.bbox });
    add("wet-comment", 700); view.renderAll(); view.refreshCommentVisibility();
    const mixed = view.renderedNodes.get("mixed"), text = view.renderedNodes.get("ocr"), glyph = text.comments[0].path;
    const paths = new Map(view.strokePaths), before = view.getViewData(), history = view.engine.history.undoCount;
    const compute = view.engine.document.computeNodeCells.bind(view.engine.document); let rasterizations = 0;
    view.engine.document.computeNodeCells = (...args) => { rasterizations++; return compute(...args); };
    view.renderAll = () => { throw new Error("visibility must not rebuild the drawing"); };
    for (let i = 0; i < 12; i++) {
      view.toggleComments();
      expect(view.renderedNodes.get("mixed")).toBe(mixed); expect(view.renderedNodes.get("ocr")).toBe(text);
      expect(text.comments[0].path).toBe(glyph); expect(glyph.textContent).toBe("comment");
      for (const [id, path] of paths) expect(view.strokePaths.get(id)).toBe(path);
      expect(view.strokePaths.get(comment.id).getAttribute("aria-hidden")).toBe(view.commentsVisible ? null : "true");
      expect(view.engine.strokeInteractionFilter(comment)).toBe(view.commentsVisible);
      expect(view.engine.eraseTargetFilter(comment)).toBe(view.commentsVisible);
      expect(glyph.style.opacity).toBe("0.5");
      expect(control.slash.style.strokeDashoffset).toBe(view.commentsVisible ? "1" : "0");
      expect(mixed.commentBatches[0].group.classList.contains("is-comment-hidden")).toBe(!view.commentsVisible);
    }
    expect(rasterizations).toBe(0); expect(mixed.commentDebug.size).toBe(2); expect(text.commentDebug.size).toBe(2);
    expect(view.nodeGroup.children).toHaveLength(2); expect(view.debugGroup.children).toHaveLength(2);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(history);
    expect(control.slash.getAttribute("pathLength")).toBe("1"); expect(control.slash.getAttribute("stroke-dasharray")).toBe("1 1");
    expect(control.slash.style.display).toBeUndefined();
  });
  test("comment runs share fade surfaces, settle offscreen ink immediately and preserve stroke order through history", () => {
    const { view, add } = setup();
    const first = add("first", 40), second = add("second", 70);
    const ordinary = view.engine.addStroke([{ x: 110, y: 60 }, { x: 130, y: 80 }], { id: "ordinary", preserveInk: true });
    const last = add("last", 160);
    const separator = view.engine.addStroke([{ x: 210, y: 60 }, { x: 230, y: 80 }], { id: "separator", preserveInk: true });
    const offscreen = add("offscreen", 20000);
    view.renderAll(); view.refreshCommentVisibility();
    expect(view.wetCommentBatches).toHaveLength(3);
    expect(view.strokePaths.get(first.id).parentNode).toBe(view.strokePaths.get(second.id).parentNode);
    expect(view.strokePaths.get(ordinary.id).parentNode).toBe(view.wetGroup);
    expect(view.strokePaths.get(last.id).parentNode).not.toBe(view.strokePaths.get(first.id).parentNode);
    view.toggleComments();
    expect(view.strokePaths.get(offscreen.id).commentBatch.group.classList.contains("graphite-comment-motion")).toBe(false);
    expect(view.strokePaths.get(first.id).commentBatch.group.classList.contains("graphite-comment-motion")).toBe(true);
    for (const stroke of [first, second, last, offscreen]) {
      const path = view.strokePaths.get(stroke.id); expect(path.style.opacity).toBe("0.5");
      expect(path.classList.contains("graphite-comment-motion")).toBe(false);
    }
    const order = () => {
      const ids = new Map([...view.strokePaths].map(([id, path]) => [path, id]));
      const walk = parent => parent.children.flatMap(path => ids.has(path) ? [ids.get(path)] : walk(path));
      return walk(view.wetGroup);
    };
    expect(order()).toEqual([first.id, second.id, ordinary.id, last.id, separator.id, offscreen.id]);
    view.engine.undo(); view.renderAll(); view.engine.redo(); view.renderAll();
    expect(order()).toEqual([first.id, second.id, ordinary.id, last.id, separator.id, offscreen.id]);
    view.clear(); expect(view.wetGroup.children).toHaveLength(0); expect(view.wetCommentBatches).toBeNull();
  });
  test("callouts reuse their geometry and hidden tagged ink cannot leave a stale backdrop after a visibility change", () => {
    const { view } = setup();
    const owner = view.engine.addStroke([[20, 20], [220, 20], [220, 160], [20, 160], [20, 20]].map(([x, y]) => ({ x, y })), { comment: true });
    view.engine.setCallout(owner.id, { color: "#13579b" }); view.engine.tags.add([owner.id], "#comment"); view.renderAll(); view.refreshCommentVisibility();
    const layer = view.calloutLayer, polygon = view.commentCallouts[0]; expect(polygon).toBeDefined();
    expect(polygon.classList.contains("is-comment-hidden")).toBe(true);
    view.toggleComments(); const backdrop = view.tagBackdrops;
    expect(view.calloutLayer).toBe(layer); expect(view.commentCallouts[0]).toBe(polygon); expect(polygon.classList.contains("is-comment-hidden")).toBe(false);
    expect(backdrop).toBeDefined(); view.toggleComments(); expect(backdrop.classList.contains("is-comment-hidden")).toBe(true);
    view.toggleComments(); expect(view.tagBackdrops).toBe(backdrop); expect(view.tagBackdropVariants.size).toBe(2);
  });
  test("a shared preference change waits for the current stroke and also flushes after cancellation", () => {
    const { view, event, add } = setup(); add(); view.file = { path: "A.gph" }; let visible = false;
    view.plugin.commentPreferences = { get: () => visible }; view.refreshCommentVisibility();
    view.onPointerDown(event(200, 200, "pointerdown")); visible = true; view.refreshCommentVisibility();
    expect(view.pendingCommentVisibility).toBe(true); expect(view.commentsVisible).toBe(false);
    view.onPointerEnd(event(220, 210, "pointerup")); expect(view.pendingCommentVisibility).toBe(false); expect(view.commentsVisible).toBe(true);
    view.onPointerDown(event(300, 200, "pointerdown")); visible = false; view.refreshCommentVisibility(); view.abortActiveStroke();
    expect(view.pendingCommentVisibility).toBe(false); expect(view.commentsVisible).toBe(false);
  });
  test("HUD presence counts offscreen and compiled ink, excludes reserves, and follows delete/Undo", () => {
    const { view, control, add } = setup(); const comment = add("comment", 100000); view.renderAll(); expect(control.button.hidden).toBe(false);
    view.engine.compileWetStrokes(); view.renderAll(); expect(control.button.hidden).toBe(false);
    view.engine.eraseTargetFilter = () => true;
    const before = view.engine.document.captureHistoryState(); view.engine.document.removeStrokes([comment.id]);
    view.engine.history.record({ label: "erase", before, after: view.engine.document.captureHistoryState() }); view.renderAll(); expect(control.button.hidden).toBe(true);
    view.engine.undo(); view.renderAll(); expect(control.button.hidden).toBe(false);
    view.engine.document.removeStrokes([comment.id]); view.engine.document.contentReserves = [{ wetStrokes: [comment], nodes: [] }];
    control.sync(); expect(control.button.hidden).toBe(true);
  });
  test("hidden mixed link/tag scopes shrink hits and menus; a hidden target remains distinct from a deleted target", () => {
    const { view, add, event } = setup();
    const source = view.engine.addStroke([{ x: 20, y: 20 }, { x: 40, y: 40 }], { id: "source", preserveInk: true });
    const hidden = add("hidden", 300), target = add("target", 500);
    const link = view.engine.links.create([source.id, hidden.id], [target.id]); view.engine.tags.add([source.id, hidden.id], "#mixed"); view.renderAll();
    expect(view.strokeLinks.hit(event(310, 70))).toBeNull(); expect(view.strokeLinks.hit(event(30, 30)).id).toBe(link.id);
    expect(view.strokeLinks.editScopes.every(scope => !scope.ids.includes(hidden.id))).toBe(true);
    view.strokeLinks.preview.open(link, { left: 0, right: 40, top: 20, bottom: 40 });
    expect(view.strokeLinks.preview.element.children.at(-1).textContent).toContain("Цель скрыта");
    expect(view.strokeLinks.preview.element.classList.contains("is-broken")).toBe(false);
    view.toggleComments(); expect(view.strokeLinks.hit(event(310, 70)).id).toBe(link.id);
  });
  test("hiding a comment frame keeps closed-card answers concealed and disables owner contacts", () => {
    const { view, attachFlashcards, event } = setup(), cards = attachFlashcards();
    const frame = view.engine.addStroke([[20, 20], [220, 20], [220, 160], [20, 160], [20, 20]].map(([x, y]) => ({ x, y })), { comment: true });
    const answer = view.engine.addStroke([{ x: 60, y: 60 }, { x: 160, y: 80 }], { preserveInk: true });
    const record = view.engine.flashcards.create(frame.id); view.renderAll();
    expect(cards.cards.some(card => card.id === record.id)).toBe(true);
    expect(cards.concealedPolygons()).toHaveLength(1); expect(cards.exposed(answer)).toBeNull(); expect(cards.protects(answer)).toBe(true);
    expect(cards.begin(event(100, 90, "pointerdown"))).toBe(false); expect(cards.isOpen(record.id)).toBe(false);
    const guard = cards.renderer.guards.get(record.id); expect(guard.frame.classList.contains("is-comment-hidden")).toBe(true);
    view.toggleComments(); expect(cards.exposed(answer)).toBeNull(); expect(cards.isOpen(record.id)).toBe(false);
    expect(cards.renderer.guards.get(record.id).frame.style.opacity).toBe("0.5");
  });
  test("comment tooltip uses delayed mouse/pen hover, immediate focus, hoverable gap and Escape dismissal", () => {
    const { view, control, add, emit, advance } = setup(); add(); view.renderAll(); const button = control.button;
    expect(button.getAttribute("title")).toBeNull(); expect(button.disabled).toBeUndefined();
    emit(button, "pointerenter"); advance(449); expect(control.tooltip).toBeNull(); advance(1);
    expect(control.tooltip.textContent).toBe("Показать комментарии"); expect(button.getAttribute("aria-describedby")).toBe(control.id);
    emit(button, "pointerleave"); control.tooltip.onpointerenter(); advance(140); expect(control.tooltip).not.toBeNull();
    control.tooltip.onpointerleave(); advance(140); expect(control.tooltip).toBeNull();
    emit(button, "focus"); expect(control.tooltip).not.toBeNull();
    const escape = { code: "Escape", preventDefault() {}, stopPropagation() {} }; expect(control.keyDown(escape)).toBe(true); expect(control.tooltip).toBeNull();
    emit(button, "blur"); emit(button, "pointerenter", { pointerType: "pen" }); advance(450); expect(control.tooltip).not.toBeNull();
    expect(parseFloat(control.tooltip.style.left)).toBeGreaterThanOrEqual(8); expect(parseFloat(control.tooltip.style.top)).toBeGreaterThanOrEqual(8);
    view.contentEl.getBoundingClientRect = () => ({ left: 500, right: 780, top: 100, bottom: 500 });
    control.button.getBoundingClientRect = () => ({ left: 680, right: 710, top: 454, bottom: 484 });
    view.onViewportResize(); expect(parseFloat(control.tooltip.style.left)).toBeGreaterThanOrEqual(508); expect(parseFloat(control.tooltip.style.top)).toBeGreaterThanOrEqual(108);
  });
  test("HUD accepts keyboard and taps, rejects drag/cancel/busy/forced activation, and destroys all listeners and timers", () => {
    const { view, control, add, emit, advance, document: doc, timers } = setup(); add(); view.renderAll(); const button = control.button;
    emit(button, "click", { detail: 0 }); expect(view.commentsVisible).toBe(true);
    const press = () => emit(button, "pointerdown", { buttons: 1 });
    press(); emit(doc, "pointermove", { clientX: 120 }); emit(button, "click", { detail: 1 }); expect(view.commentsVisible).toBe(true);
    press(); emit(doc, "pointercancel"); emit(button, "click", { detail: 1 }); expect(view.commentsVisible).toBe(true);
    press(); emit(doc, "pointerup"); emit(doc, "lostpointercapture"); emit(button, "click", { detail: 1 }); expect(view.commentsVisible).toBe(false);
    press(); emit(doc, "lostpointercapture"); emit(button, "click", { detail: 1 }); expect(view.commentsVisible).toBe(false);
    press(); emit(doc, "pointerrawupdate", { getCoalescedEvents: () => [{ clientX: 120, clientY: 968 }] });
    emit(doc, "pointerup"); emit(button, "click", { detail: 1 }); expect(view.commentsVisible).toBe(false);
    press(); emit(doc, "pointercancel", { pointerId: 4 }); emit(doc, "pointerup"); emit(button, "click", { detail: 1 }); expect(view.commentsVisible).toBe(true);
    emit(button, "click", { detail: 0 }); expect(view.commentsVisible).toBe(false);
    view.selectPen("comment-pen"); expect(button.getAttribute("aria-disabled")).toBe("true"); emit(button, "focus");
    expect(control.tooltip.textContent).toContain("на время работы пером"); emit(button, "click", { detail: 0 }); expect(view.commentVisibility).toBe(false);
    view.selectPen("primary-pen"); view.drawing = true; emit(button, "click", { detail: 0 }); expect(view.commentsVisible).toBe(false); view.drawing = false;
    const key = { target: button, code: "Space", preventDefault() {}, stopPropagation() {} }; expect(control.keyDown(key)).toBe(true); expect(view.spaceHeld).toBe(false);
    emit(button, "pointerenter"); control.destroy(); advance(1000); expect(control.tooltip).toBeNull(); expect(button.parentNode).toBeNull(); expect(timers.size).toBe(0);
    expect(Object.values(doc.events).every(handlers => handlers.size === 0)).toBe(true);
    expect(Object.values(doc.defaultView.events).every(handlers => handlers.size === 0)).toBe(true);
  });
  test("pen taps activate both HUD buttons on tip-up without click and consume their compatibility click exactly once", () => {
    for (const kind of ["comments", "zoom"]) {
      const h = setup(), { view, control, add, emit, document: doc } = h;
      add(); view.renderAll(); const disposers = []; let resets = 0;
      view.register = remove => disposers.push(remove);
      view.requestZoom = zoom => { expect(zoom).toBe(1); resets++; };
      view.zoomEl = doc.createElement("button"); view.zoomEl.classList.add("graphite-hud-button");
      view.zoomEl.getBoundingClientRect = control.button.getBoundingClientRect;
      view.bindZoomControl();
      const button = kind === "comments" ? control.button : view.zoomEl;
      const value = () => kind === "comments" ? view.commentsVisible : resets;
      const before = view.getViewData(), history = view.engine.history.undoCount;
      const send = (target, type, extra = {}) => emit(target, type, { type, pointerType: "pen", buttons: type === "pointerdown" ? 1 : 0, ...extra });
      const down = send(button, "pointerdown"); expect(down.prevented).toBe(true);
      send(doc, "pointerup", { target: button });
      expect(value()).toBe(kind === "comments" ? true : 1);
      send(doc, "lostpointercapture", { target: button });
      send(button, "click", { detail: 1 });
      emit(button, "click", { pointerType: undefined, pointerId: undefined, detail: 1 });
      expect(value()).toBe(kind === "comments" ? true : 1);
      // A following real pen tap is independent even when the driver reuses ID.
      send(button, "pointerdown"); send(doc, "pointerup", { target: button });
      expect(value()).toBe(kind === "comments" ? false : 2);
      emit(button, "click", { detail: 0 });
      expect(value()).toBe(kind === "comments" ? true : 3);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(history);
      control.destroy(); for (const dispose of disposers) dispose();
    }
  });
  test("HUD pen input rejects drag, cancellation, capture loss, barrel and outside release", () => {
    for (const kind of ["comments", "zoom"]) for (const finish of ["drag", "cancel", "capture", "barrel", "outside", "blur"]) {
      const { view, control, add, emit, document: doc } = setup(); add(); view.renderAll(); let resets = 0;
      const disposers = []; view.register = remove => disposers.push(remove); view.requestZoom = () => resets++;
      view.zoomEl = doc.createElement("button"); view.zoomEl.getBoundingClientRect = control.button.getBoundingClientRect; view.bindZoomControl();
      const button = kind === "comments" ? control.button : view.zoomEl;
      const send = (target, type, extra = {}) => emit(target, type, { type, pointerType: "pen", buttons: type === "pointerdown" ? 1 : 0, ...extra });
      send(button, "pointerdown", finish === "barrel" ? { button: 2, buttons: 2 } : {});
      if (finish === "drag") send(doc, "pointerrawupdate", { clientX: 120 });
      if (finish === "cancel") send(doc, "pointercancel");
      if (finish === "capture") send(doc, "lostpointercapture");
      if (finish === "blur") emit(doc.defaultView, "blur");
      send(doc, "pointerup", { target: button, ...(finish === "outside" ? { clientX: 130 } : {}) });
      send(button, "click", { detail: 1 });
      expect(view.commentsVisible).toBe(false); expect(resets).toBe(0);
      control.destroy(); for (const dispose of disposers) dispose();
    }
  });
  test("a fresh HUD pen tap is not swallowed by the previous canvas pan contact", () => {
    const { view, control, add, emit, document: doc } = setup(); add(); view.renderAll();
    view.panContact = { pointerId: 3, tip: true, x: 96, y: 968, releasedAt: null, hoverAt: null };
    emit(control.button, "pointerdown", { type: "pointerdown", pointerType: "pen", buttons: 1 });
    expect(view.panContact).toBeNull();
    emit(doc, "pointerup", { type: "pointerup", pointerType: "pen", target: control.button });
    expect(view.commentsVisible).toBe(true); expect(view.drawing).toBe(false); control.destroy();
  });
  test("moving a live view to a popout rebinds tooltip, keyboard and pointer cleanup to its new document", () => {
    const { view, control, add, emit, document: oldDoc, timers } = setup(); add(); view.renderAll();
    emit(control.button, "focus"); const oldTooltip = control.tooltip;
    const doc = { ...oldDoc, body: new Element(), events: {}, defaultView: { ...oldDoc.defaultView, events: {} } };
    for (const target of [doc, doc.defaultView]) {
      target.addEventListener = (name, fn) => { (target.events[name] ||= new Set()).add(fn); };
      target.removeEventListener = (name, fn) => target.events[name]?.delete(fn);
    }
    doc.createElement = tag => { const el = oldDoc.createElement(tag); el.ownerDocument = doc; return el; };
    doc.body.ownerDocument = doc; control.button.ownerDocument = doc; view.contentEl.ownerDocument = doc;
    control.sync(); expect(oldTooltip.parentNode).toBeNull(); expect(control.doc).toBe(doc); expect(control.win).toBe(doc.defaultView);
    expect(Object.values(oldDoc.events).every(handlers => handlers.size === 0)).toBe(true);
    expect(Object.values(oldDoc.defaultView.events).every(handlers => handlers.size === 0)).toBe(true);
    emit(control.button, "focus"); expect(control.tooltip.parentNode).toBe(doc.body);
    emit(doc, "keydown", { target: control.button, code: "Escape" }); expect(control.tooltip).toBeNull();
    emit(control.button, "pointerdown", { buttons: 1 }); emit(doc, "pointerup"); emit(doc, "lostpointercapture");
    emit(control.button, "click", { detail: 1 }); expect(view.commentsVisible).toBe(true);
    control.destroy(); expect(timers.size).toBe(0); expect(Object.values(doc.events).every(handlers => handlers.size === 0)).toBe(true);
    expect(Object.values(doc.defaultView.events).every(handlers => handlers.size === 0)).toBe(true);
  });
  test("popout adoption rebinds canvas motion, keyboard, cursor and Pie without changing the selected pen", () => {
    const { view, control, add, emit, event, tick, document: oldDoc } = setup(); add();
    view.leaf = {}; view.app = { workspace: { activeLeaf: view.leaf } }; view.selectPen("comment-pen");
    view.canvasInputEvents = []; view.canvasInputDocument = oldDoc;
    view.registerCanvasEvent("document", "pointermove", e => view.onPointerMove(e), { capture: true });
    view.registerCanvasEvent("window", "keydown", e => view.onKeyDown(e), { capture: true });
    const doc = { ...oldDoc, body: new Element(), events: {}, defaultView: { ...oldDoc.defaultView, events: {} } };
    for (const target of [doc, doc.defaultView]) {
      target.addEventListener = (name, fn) => { (target.events[name] ||= new Set()).add(fn); };
      target.removeEventListener = (name, fn) => target.events[name]?.delete(fn);
    }
    for (const name of ["createElement", "createElementNS"]) doc[name] = (...args) => { const el = oldDoc[name](...args); el.ownerDocument = doc; return el; };
    for (const el of [doc.body, view.contentEl, view.svg, view.scrollEl, control.button]) el.ownerDocument = doc;
    const before = view.getViewData(); view.bindCanvasDocument();
    expect(view.canvasInputDocument).toBe(doc); expect(view.pieMenu.doc).toBe(doc); expect(view.canvasCursor.doc).toBe(doc);
    expect(Object.values(oldDoc.events).every(handlers => handlers.size === 0)).toBe(true);
    expect(Object.values(oldDoc.defaultView.events).every(handlers => handlers.size === 0)).toBe(true);
    view.onPointerDown({ ...event(100, 200, "pointerdown"), target: view.svg, pointerType: "pen", buttons: 1 });
    emit(doc, "pointermove", { target: view.svg, pointerId: 1, clientX: 140, clientY: 220, pointerType: "pen", buttons: 1, pressure: .5 }); tick();
    expect(view.activePoints.length).toBeGreaterThan(1); expect(view.activePath.style.opacity).toBe("0.5");
    view.abortActiveStroke(); expect(view.getViewData()).toBe(before);
    emit(doc.defaultView, "keydown", { code: "Space", target: view.scrollEl }); expect(view.spaceHeld).toBe(true);
    view.onKeyUp({ code: "Space", preventDefault() {}, stopPropagation() {} }); expect(view.penId).toBe("comment-pen");
    for (const entry of view.canvasInputEvents) entry.target.removeEventListener(entry.type, entry.handler, entry.options);
    view.canvasCursor.destroy(); view.pieMenu.destroy(); view.inkPressure.destroy(); view.smoothingPanel.destroy(); control.destroy();
    expect(Object.values(doc.events).every(handlers => handlers.size === 0)).toBe(true);
    expect(Object.values(doc.defaultView.events).every(handlers => handlers.size === 0)).toBe(true);
  });
});

describe("shared menu entrance lifecycle", () => {
  const { playMenuEntrance, finishMenuEntrance } = require("../src/menu-motion");
  test("launcher-based entrances travel outward from actual transformed rectangles", () => {
    const { view, document, timers, attachColors } = harness(); attachColors();
    const animations = recordAnimations(document, "createElement"), element = document.createElement("div");
    element.style.transform = "translateY(-100%)";
    for (const [rect, expected] of [
      [{ left: 300, right: 500, top: 100, bottom: 200 }, "0px 7px"],
      [{ left: 300, right: 500, top: 600, bottom: 700 }, "0px -7px"],
      [{ left: 600, right: 800, top: 350, bottom: 450 }, "-7px 0px"],
      [{ left: 0, right: 200, top: 350, bottom: 450 }, "7px 0px"],
      [{ left: 300, right: 500, top: 350, bottom: 450 }, "0 0"]
    ]) {
      element.getBoundingClientRect = () => rect;
      playMenuEntrance(view, element, { origin: { x: 400, y: 400 } });
      expect(animations.at(-1).keyframes[0].translate).toBe(expected); expect(element.style.transform).toBe("translateY(-100%)");
    }
    finishMenuEntrance(element); expect(timers.size).toBe(0);
  });
  test("popouts grow from the launcher-facing edge and settle without changing anchored layout transforms", () => {
    const { view, document, timers, attachColors } = harness(); attachColors();
    const animations = recordAnimations(document, "createElement"), element = document.createElement("div");
    element.style.transform = "translateY(-100%)";
    element.getBoundingClientRect = () => ({ left: 500, right: 780, top: 300, bottom: 664 });
    const computed = document.defaultView.getComputedStyle;
    document.defaultView.getComputedStyle = target => ({ ...computed(target), transform: "matrix(1, 0, 0, 1, 0, -364)" });
    playMenuEntrance(view, element, { origin: { x: 400, y: 250 }, direction: { x: Math.sqrt(3) / 2, y: .5 }, popout: true });
    const entrance = animations[0];
    expect(entrance.keyframes[0]).toEqual({ opacity: 0, translate: "-27.713px -16px", transform: "matrix(1, 0, 0, 1, 0, -364) scale(.96)", transformOrigin: "0% 0%", clipPath: "inset(0% 84% 84% 0% round 8px)" });
    expect(entrance.keyframes.at(-1)).toEqual({ opacity: 1, translate: "0 0", transform: "matrix(1, 0, 0, 1, 0, -364)", transformOrigin: "0% 0%", clipPath: "inset(-48px -48px -48px -48px round 8px)" });
    expect(entrance.options.duration).toBe(260); expect(entrance.options.fill).toBe("both");
    expect(element.style.transform).toBe("translateY(-100%)");
    finishMenuEntrance(element); expect(entrance.cancelled).toBe(true); expect(timers.size).toBe(0);
  });
  test("unfolding boundaries stay anchored to whichever side or corner faces the launcher", () => {
    const { view, document, timers, attachColors } = harness(); attachColors();
    const animations = recordAnimations(document, "createElement"), element = document.createElement("div");
    element.getBoundingClientRect = () => ({ left: 300, right: 500, top: 300, bottom: 400 });
    for (const [origin, folded] of [
      [{ x: 400, y: 200 }, "inset(0% 42% 84% 42% round 8px)"],
      [{ x: 400, y: 500 }, "inset(84% 42% 0% 42% round 8px)"],
      [{ x: 200, y: 350 }, "inset(42% 84% 42% 0% round 8px)"],
      [{ x: 600, y: 350 }, "inset(42% 0% 42% 84% round 8px)"],
      [{ x: 200, y: 500 }, "inset(84% 84% 0% 0% round 8px)"]
    ]) {
      playMenuEntrance(view, element, { origin, popout: true }); expect(animations.at(-1).keyframes[0].clipPath).toBe(folded);
    }
    finishMenuEntrance(element); expect(animations.every(animation => animation.cancelled)).toBe(true); expect(timers.size).toBe(0);
  });
  test("retargeting retires only the previous entrance and preserves positioning transforms", () => {
    const { view, document, advance, timers, attachColors } = harness(); attachColors();
    const animations = recordAnimations(document, "createElement"), element = document.createElement("div");
    element.style.transform = "translateY(-100%)"; element.style.setProperty("--graphite-width-menu-offset", "-26px");
    playMenuEntrance(view, element); const first = animations[0];
    playMenuEntrance(view, element, { unfold: true }); const second = animations[1];
    expect(first.cancelled).toBe(true); expect(first.onfinish).toBeNull(); expect(timers.size).toBe(1);
    expect(second.keyframes[0].clipPath).toBe("inset(-48px -48px 100% -48px)"); expect(second.keyframes[0].transform).toBeUndefined();
    expect(second.keyframes[1].clipPath).toBe("inset(-48px -48px -48px -48px)");
    expect(element.style.transform).toBe("translateY(-100%)"); expect(element.style["--graphite-width-menu-offset"]).toBe("-26px");
    advance(160); expect(second.cancelled).toBe(true); expect(timers.size).toBe(0);
    finishMenuEntrance(element); expect(timers.size).toBe(0);
  });
  test("visible entrances retain their final frame and hidden windows have bounded cleanup", () => {
    for (const hidden of [false, true]) {
      const { view, document, advance, timers, attachColors } = harness(); attachColors();
      const animations = recordAnimations(document, "createElement"), element = document.createElement("div");
      document.visibilityState = hidden ? "hidden" : "visible"; playMenuEntrance(view, element);
      const animation = animations[0]; animation.playState = "running"; animation.currentTime = 150; advance(160);
      expect(!!animation.cancelled).toBe(hidden);
      if (!hidden) { expect(timers.size).toBe(1); animation.currentTime = 160; animation.onfinish(); }
      expect(animation.cancelled).toBe(true); expect(animation.onfinish).toBeNull(); expect(timers.size).toBe(0);
    }
  });
  test("reduced motion settles every active surface and close unregisters temporary listeners", () => {
    const { view, document, timers, attachColors } = harness(); attachColors();
    const listeners = new Set(); view.motionQuery = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
    const animations = recordAnimations(document, "createElement"), a = document.createElement("div"), b = document.createElement("div");
    playMenuEntrance(view, a); playMenuEntrance(view, b, { unfold: true }); expect(listeners.size).toBe(2);
    view.motionQuery.matches = true; for (const listener of [...listeners]) listener();
    expect(animations.every(animation => animation.cancelled)).toBe(true); expect(timers.size).toBe(0); expect(listeners.size).toBe(0);
    playMenuEntrance(view, a); expect(animations).toHaveLength(2);
    view.motionQuery.matches = false; playMenuEntrance(view, a); finishMenuEntrance(a);
    expect(listeners.size).toBe(0); expect(timers.size).toBe(0); expect(animations.at(-1).cancelled).toBe(true);
  });
});

describe("shared root menu exit lifecycle", () => {
  const { playMenuEntrance, playMenuExit, finishMenuExits } = require("../src/menu-motion");
  test("a 100 ms opacity-only snapshot freezes screen geometry, scroll and a partly revealed entrance", () => {
    const { view, document, attachColors, advance, timers } = harness(); attachColors();
    const animations = recordAnimations(document, "createElement"), element = document.createElement("div"), list = document.createElement("div"), input = document.createElement("input");
    element.append(list, input); document.body.appendChild(element); element.setAttribute("role", "dialog"); input.setAttribute("id", "live-field");
    list.scrollTop = 73; list.scrollLeft = 12; input.value = "current draft"; input.checked = true;
    element.style.transform = "translateY(-26px)"; element.setPointerCapture(7);
    element.getBoundingClientRect = () => ({ left: 420, top: 118, right: 716, bottom: 350, width: 296, height: 232 });
    const computed = document.defaultView.getComputedStyle;
    document.defaultView.getComputedStyle = target => ({ ...computed(target), opacity: ".46", clipPath: "inset(0px 0px 40% 0px)" });
    playMenuEntrance(view, element, { unfold: true }); const entrance = animations[0], shell = playMenuExit(view, element), exit = animations.at(-1);
    expect(entrance.cancelled).toBe(true); expect(shell).not.toBe(element); expect(shell.parentNode).toBe(document.body);
    expect(shell.inert).toBe(true); expect(shell.getAttribute("aria-hidden")).toBe("true"); expect(shell.getAttribute("role")).toBeNull();
    expect(shell.getAttribute("data-graphite-ui")).toBe("true"); expect(shell.pointerId).toBeUndefined(); expect(shell.events).toEqual({});
    expect(shell.style.left).toBe("420px"); expect(shell.style.top).toBe("118px"); expect(shell.style.height).toBe("232px");
    expect(shell.style.transform).toBe("none"); expect(shell.style.translate).toBe("0 0"); expect(shell.style.clipPath).toBe("inset(0px 0px 40% 0px)");
    expect(shell.style.pointerEvents).toBe("none"); expect(shell.children[0].scrollTop).toBe(73); expect(shell.children[0].scrollLeft).toBe(12);
    expect(shell.children[1].value).toBe("current draft"); expect(shell.children[1].checked).toBe(true); expect(shell.children[1].getAttribute("id")).toBeNull();
    expect(exit.options).toEqual({ duration: 100, easing: "cubic-bezier(.2,.7,.2,1)", fill: "forwards" });
    expect(exit.keyframes).toEqual([{ opacity: ".46" }, { opacity: 0 }]); expect(element.style.transform).toBe("translateY(-26px)");
    advance(99); expect(shell.parentNode).toBe(document.body); advance(1);
    expect(shell.parentNode).toBeNull(); expect(exit.cancelled).toBe(true); expect(timers.size).toBe(0);
  });
  test("retargeting, explicit cleanup and reduced motion retire exits and their temporary listeners", () => {
    const { view, document, attachColors, timers } = harness(); attachColors();
    const listeners = new Set(); view.motionQuery = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
    const animations = recordAnimations(document, "createElement"), first = document.createElement("div"), second = document.createElement("div");
    const a = playMenuExit(view, first), b = playMenuExit(view, second);
    expect(a.parentNode).toBeNull(); expect(animations[0].cancelled).toBe(true); expect(listeners.size).toBe(1); expect(timers.size).toBe(1);
    view.motionQuery.matches = true; for (const listener of [...listeners]) listener();
    expect(b.parentNode).toBeNull(); expect(animations[1].cancelled).toBe(true); expect(listeners.size).toBe(0); expect(timers.size).toBe(0);
    expect(playMenuExit(view, first)).toBeUndefined(); expect(animations).toHaveLength(2);
    view.motionQuery.matches = false; playMenuExit(view, first); finishMenuExits(view); finishMenuExits(view);
    expect(listeners.size).toBe(0); expect(timers.size).toBe(0); expect(document.body.children).toHaveLength(0);
    first.hidden = true; expect(playMenuExit(view, first)).toBeUndefined();
    first.hidden = false; document.defaultView.getComputedStyle = () => ({ visibility: "hidden" });
    expect(playMenuExit(view, first)).toBeUndefined(); expect(animations).toHaveLength(3);
  });
  test("visible exits keep the last frame and hidden windows still clean up promptly", () => {
    for (const hidden of [false, true]) {
      const { view, document, attachColors, advance, timers } = harness(); attachColors();
      const animations = recordAnimations(document, "createElement"), element = document.createElement("div");
      document.visibilityState = hidden ? "hidden" : "visible"; const shell = playMenuExit(view, element), exit = animations[0];
      exit.playState = "running"; exit.currentTime = 90; advance(100); expect(!!exit.cancelled).toBe(hidden);
      if (!hidden) { expect(shell.parentNode).toBe(document.body); expect(timers.size).toBe(1); exit.onfinish(); }
      expect(exit.cancelled).toBe(true); expect(exit.onfinish).toBeNull(); expect(exit.oncancel).toBeNull(); expect(shell.parentNode).toBeNull(); expect(timers.size).toBe(0);
    }
  });
});

describe("sectioned context menu shell", () => {
  function setup() {
    const h = harness(); h.attachColors(); const actions = [];
    const shell = new (require("../src/context-menu").ContextMenu)(h.view, {
      label: "Редактор", onAction: action => actions.push(action), onClose: () => shell.destroy({ preserveContact: true })
    });
    shell.setPage("root", { title: "Штрихи", groups: [{ items: [{ action: "files", label: "Файлы", next: true }, { action: "color", label: "Цвет" }] }] });
    shell.setPage("files", { title: "Файлы", groups: [{ items: [{ action: "add", label: "Добавить ссылку" }] }] });
    shell.showPage("root");
    const pointer = (target, type = "pointerdown", extra = {}) => ({ ...h.event(100, 200, type), target, pointerType: "pen", buttons: type === "pointerup" ? 0 : 1, stopPropagation() {}, stopImmediatePropagation() {}, ...extra });
    const key = (code, extra = {}) => ({ code, target: h.document.activeElement, preventDefault() {}, stopPropagation() {}, ...extra });
    return { ...h, shell, actions, pointer, key };
  }
  test("pages restore scroll and launcher focus; refreshing rows preserves the active control DOM", () => {
    const { shell, document } = setup(), launcher = shell.entries[0].element;
    shell.body.scrollTop = 73; shell.showPage("files", { launcher: "files" }); shell.body.scrollTop = 26;
    shell.back(); expect(shell.body.scrollTop).toBe(73); expect(document.activeElement === launcher).toBe(true);
    shell.showPage("files", { launcher: "files" }); expect(shell.body.scrollTop).toBe(26);
    const button = shell.entries[0].element; button.focus();
    shell.setPage("files", { title: "Файлы", groups: [{ items: [{ action: "add", label: "Добавить ещё" }] }] });
    expect(shell.entries[0].element === button).toBe(true); expect(document.activeElement === button).toBe(true); expect(shell.body.scrollTop).toBe(26);
    shell.back(); const control = document.createElement("div"), slider = document.createElement("div"); control.appendChild(slider);
    shell.setPage("root", { title: "Штрихи", groups: [{ items: [{ action: "files", label: "Файлы" }, { control }] }] }); slider.focus();
    shell.setPage("root", { title: "Штрихи", groups: [{ items: [{ action: "files", label: "Ссылки" }, { control }] }] });
    expect(document.activeElement === slider).toBe(true); expect(shell.element.contains(slider)).toBe(true);
  });
  test("wheel and pen scroll move the list without activating rows or moving the canvas", () => {
    const { shell, actions, pointer, advance, view } = setup(), row = shell.entries[0].element, before = view.getViewData();
    shell.onWheel({ target: row, deltaY: 2, deltaMode: 1, preventDefault() {}, stopImmediatePropagation() {} }); expect(shell.body.scrollTop).toBe(64);
    shell.handlePointer(pointer(row)); advance(20); shell.handlePointer(pointer(row, "pointerrawupdate", { clientY: 160 })); advance(20);
    shell.handlePointer(pointer(row, "pointerup", { clientY: 160 })); expect(shell.body.scrollTop).toBe(104); expect(actions).toEqual([]);
    expect(view.getViewData()).toBe(before); expect(view.scrollEl.scrollTop).toBe(0); shell.destroy(); expect(shell.frame).toBeNull();
  });
  test("cancel, lost capture, raw excursions, a second pointer and long presses cannot activate rows", () => {
    for (const kind of ["pointercancel", "lostpointercapture", "raw", "second", "long"]) for (const pointerType of ["pen", "touch", "mouse"]) {
      const { shell, pointer, advance, actions } = setup(), row = shell.entries[0].element;
      shell.handlePointer(pointer(row, "pointerdown", { pointerType }));
      if (kind === "raw") shell.handlePointer(pointer(row, "pointerrawupdate", { getCoalescedEvents: () => [{ clientX: 150, clientY: 200 }] }));
      if (kind === "second") { shell.handlePointer(pointer(row, "pointerdown", { pointerId: 2, isPrimary: false })); shell.handlePointer(pointer(row, "pointerup", { pointerId: 2 })); expect(shell.pointer.id).toBe(1); }
      if (kind === "long") advance(351);
      shell.handlePointer(pointer(row, kind.startsWith("pointer") || kind === "lostpointercapture" ? kind : "pointerup"));
      expect(actions).toEqual([]); expect(shell.pointer).toBeNull(); shell.destroy();
    }
  });
  test("closing outside owns the full contact until release and never invokes a row", () => {
    const { shell, view, pointer, actions } = setup();
    expect(shell.handlePointer(pointer(view.svg))).toBe(true); expect(shell.destroyed).toBe(true); expect(shell.pointer.id).toBe(1);
    expect(shell.handlePointer(pointer(view.svg, "pointermove", { clientY: 300 }))).toBe(true);
    expect(shell.handlePointer(pointer(view.svg, "pointerup"))).toBe(true); expect(shell.pointer).toBeNull(); expect(actions).toEqual([]);
  });
  test("fading outside dismissal retires input immediately, retains only its closing contact and removes the snapshot on reopen", () => {
    for (const pointerType of ["pen", "touch", "mouse"]) {
      const { shell, view, document, pointer, actions, timers } = setup();
      const animations = recordAnimations(document, "createElement"); shell.element.animate = () => ({});
      shell.handlePointer(pointer(view.svg, "pointerdown", { pointerType }));
      const exit = animations[0]; expect(exit.options.duration).toBe(100); expect(shell.destroyed).toBe(true); expect(shell.element.parentNode).toBeNull();
      expect(exit.element.inert).toBe(true); expect(shell.pointer.id).toBe(1);
      shell.handlePointer(pointer(view.svg, "pointerup", { pointerType })); expect(shell.pointer).toBeNull(); expect(shell.element.pointerId).toBeNull();
      expect(shell.handlePointer(pointer(view.svg, "pointerdown", { pointerType }))).toBe(false); expect(actions).toEqual([]);
      const next = new (require("../src/context-menu").ContextMenu)(view, { label: "Другой объект" });
      expect(exit.cancelled).toBe(true); expect(exit.element.parentNode).toBeNull(); next.destroy(); expect(timers.size).toBe(0);
    }
  });
  test("short contacts activate once, compatibility clicks are ignored, AT and keyboard retain access", () => {
    const { shell, pointer, actions, advance, key, document } = setup(), row = shell.entries[0].element;
    const down = pointer(row); shell.handlePointer(down); shell.handlePointer(down); shell.handlePointer(pointer(row, "pointerup")); expect(actions).toEqual(["files"]);
    const click = () => shell.element.events.click({ target: row, detail: 0, preventDefault() {}, stopPropagation() {} });
    click(); expect(actions).toHaveLength(1); advance(751); click(); expect(actions).toHaveLength(2);
    shell.keyDown(key("ArrowDown")); expect(document.activeElement === shell.entries[1].element).toBe(true);
    shell.keyDown(key("Enter")); expect(actions.at(-1)).toBe("color"); shell.showPage("files", { launcher: "files" });
    shell.keyDown(key("Escape", { isComposing: true })); expect(shell.page).toBe("files");
    shell.keyDown(key("Escape")); expect(shell.page).toBe("root"); expect(document.activeElement === row).toBe(true);
    shell.keyDown(key("Escape")); expect(shell.destroyed).toBe(true);
  });
  test("measured placement remains inside a narrow low pane and follows pane movement", () => {
    const { shell, view } = setup(); let left = 140;
    view.scrollEl.getBoundingClientRect = () => ({ left, right: left + 220, top: 70, bottom: 250, width: 220, height: 180 });
    shell.element.getBoundingClientRect = () => ({ width: 296, height: 500 }); shell.anchor = { right: 1000, bottom: 1000 }; shell.position();
    expect(shell.element.style.width).toBe("204px"); expect(shell.element.style.maxHeight).toBe("164px");
    expect(parseFloat(shell.element.style.left)).toBe(148); expect(parseFloat(shell.element.style.top)).toBe(78);
    left = 300; shell.resize(); expect(parseFloat(shell.element.style.left)).toBe(308);
  });
  test("unfolding aligns the measured header divider above the cursor, clamps pane edges and never replays on updates", () => {
    const { view, document, timers, attachColors } = harness(); attachColors();
    const animations = recordAnimations(document, "createElement"), shell = new (require("../src/context-menu").ContextMenu)(view, { label: "Штрихи", unfold: true });
    const control = { expansionHeight: 52, extraHeight: 0 };
    view.scrollEl.getBoundingClientRect = () => ({ left: 100, right: 1000, top: 40, bottom: 740, width: 900, height: 700 });
    shell.element.getBoundingClientRect = () => ({ top: (parseFloat(shell.element.style.top) || 0) - control.extraHeight / 2, width: 296, height: 180 + control.extraHeight });
    let headerHeight = 50;
    shell.header.getBoundingClientRect = () => ({ bottom: shell.element.getBoundingClientRect().top + headerHeight });
    shell.anchor = { right: 350, bottom: 280 };
    shell.setPage("root", { title: "Штрихи", controls: [control], groups: [{ items: [{ action: "files", label: "Файлы" }] }] });
    shell.setPage("files", { title: "Файлы", groups: [{ items: [{ action: "add", label: "Добавить" }] }] }); shell.showPage("root");
    const entrance = animations[0]; expect(shell.element.style.top).toBe("215px"); expect(entrance.options.duration).toBe(160);
    expect(shell.header.getBoundingClientRect().bottom).toBe(280 - 12 + 1 - 4);
    expect(entrance.keyframes[0].clipPath).toBe("inset(-48px -48px 100% -48px)"); expect(entrance.keyframes[0].translate).toBeUndefined();
    shell.body.scrollTop = 37; headerHeight = 78; shell.showPage("files"); expect(shell.element.style.top).toBe("187px");
    headerHeight = 50; shell.back(); shell.resize();
    expect(shell.body.scrollTop).toBe(37);
    expect(animations.filter(animation => animation.keyframes[0].clipPath)).toEqual([entrance]);
    expect(animations.filter(animation => animation.options.duration === 220)).toHaveLength(6);
    control.extraHeight = 52; shell.updateControlExpansion(); shell.resize();
    expect(shell.element.style.top).toBe("215px"); expect(shell.element.style["--graphite-width-menu-offset"]).toBe("-26px");
    expect(shell.header.getBoundingClientRect().bottom).toBeLessThan(280 - 12 + 1 - 4);
    control.extraHeight = 0; shell.updateControlExpansion(); document.defaultView.devicePixelRatio = 2;
    shell.anchor.bottom = 280.3; shell.position(); expect(shell.element.style.top).toBe("215.5px");
    expect(shell.header.getBoundingClientRect().bottom).toBe(265.5);
    control.extraHeight = 0; shell.anchor.bottom = -100; shell.position(); expect(shell.element.style.top).toBe("74px");
    shell.anchor.bottom = 2000; shell.position(); expect(shell.element.style.top).toBe("526px");
    shell.destroy({ animate: false }); expect(entrance.cancelled).toBe(true); expect(timers.size).toBe(0);
  });
});

describe("context menu page motion", () => {
  function setup({ reduced = false, short = false } = {}) {
    const h = harness(); h.attachColors(); const { view, document } = h, listeners = new Set(), actions = [];
    view.motionQuery = { matches: reduced, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
    const animations = recordAnimations(document, "createElement"), shell = new (require("../src/context-menu").ContextMenu)(view, {
      label: "Штрихи", unfold: true, onAction: action => actions.push(action), onClose: () => shell.destroy({ preserveContact: true })
    });
    let paneHeight = short ? 240 : 700, presented = null, saves = 0;
    view.saveNow = () => { saves++; };
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: paneHeight, width: 900, height: paneHeight });
    const control = { expansionHeight: 52, extraHeight: 0, handlePointer: () => false, keyDown: () => false }, heights = { root: 344, files: 188 }, headers = { root: 70, files: 48 };
    shell.element.getBoundingClientRect = () => {
      const live = !!shell.pageTransition, left = parseFloat(shell.element.style.left) || 0, top = ((live ? presented?.top : null) ?? (parseFloat(shell.element.style.top) || 0)) - (shell.controls.includes(control) ? control.extraHeight / 2 : 0),
        width = parseFloat(shell.element.style.width) || 296, height = (live ? presented?.height : null) ?? Math.min(heights[shell.page], parseFloat(shell.element.style.maxHeight) || Infinity);
      return { left, top, right: left + width, bottom: top + height, width, height };
    };
    shell.surface.getBoundingClientRect = () => ({ width: 280, height: shell.element.getBoundingClientRect().height - 16 });
    shell.header.getBoundingClientRect = () => ({ bottom: shell.element.getBoundingClientRect().top + headers[shell.page] });
    const computed = document.defaultView.getComputedStyle, painted = new Map();
    document.defaultView.getComputedStyle = element => ({ ...computed(element), borderLeftWidth: "1px", borderTopWidth: "1px", borderBottomWidth: "1px", paddingLeft: "7px", paddingTop: "7px", paddingBottom: "7px", ...painted.get(element) });
    shell.element.style.transform = "translateY(var(--graphite-width-menu-offset, 0px))";
    shell.anchor = { right: 100, bottom: 300 };
    shell.setPage("root", { title: "Штрихи", controls: [control], groups: [{ items: [{ action: "files", label: "Файлы", next: true }, { action: "color", label: "Цвет" }] }] });
    shell.setPage("files", { title: "Файлы", groups: [{ items: [{ action: "add", label: "Добавить" }] }] });
    shell.showPage("root"); h.advance(160);
    return { ...h, shell, animations, listeners, actions, control, heights, painted, saves: () => saves,
      present: value => { presented = value; }, resize: height => { paneHeight = height; shell.resize(); } };
  }
  const pageEffects = h => h.animations.filter(animation => animation.options.duration === 220 && !animation.cancelled);
  const finish = h => { for (const animation of pageEffects(h)) animation.onfinish?.(); };
  test("forward and Back overlap in opposite directions while measured height and top share one duration", () => {
    const h = setup(), { shell, document, view, animations, timers, saves } = h, launcher = shell.entries[0].element,
      before = view.getViewData(), undo = view.engine.history.undoCount, rootPage = shell.pages.get("root").element;
    shell.body.scrollTop = 73; shell.showPage("files", { launcher: "files" });
    const [geometry, incoming, outgoing] = pageEffects(h);
    expect(geometry.keyframes).toEqual([{ height: "344px", maxHeight: "344px", top: "215px" }, { height: "188px", maxHeight: "344px", top: "237px" }]);
    expect(incoming.element).toBe(shell.surface); expect(incoming.keyframes).toEqual([{ translate: "100% 0" }, { translate: "0% 0" }]);
    expect(outgoing.keyframes).toEqual([{ translate: "0% 0", opacity: 1 }, { translate: "-24% 0", opacity: .65 }]);
    expect([geometry, incoming, outgoing].every(animation => animation.options.duration === 220 && animation.options.fill === "both")).toBe(true);
    expect(outgoing.element.inert).toBe(true); expect(outgoing.element.getAttribute("aria-hidden")).toBe("true"); expect(outgoing.element.getAttribute("role")).toBeNull();
    expect(outgoing.element.style.left).toBe("-8px"); expect(outgoing.element.style.top).toBe("-8px"); expect(outgoing.element.parentNode).toBe(shell.viewport);
    expect(outgoing.element.querySelectorAll(".graphite-context-body")[0].scrollTop).toBe(73);
    expect(rootPage.parentNode).toBe(shell.body); expect(rootPage.hidden).toBe(true); expect(document.activeElement).toBe(shell.entries[0].element);
    expect(shell.surface.style.height).toBe("172px"); expect(shell.element.style.transform).toBe("translateY(var(--graphite-width-menu-offset, 0px))");
    shell.position(); expect(pageEffects(h)).toHaveLength(3); finish(h);
    expect(shell.pageTransition).toBeNull(); expect(outgoing.element.parentNode).toBeNull(); expect(shell.surface.style.height).toBe(""); expect(shell.element.style.height).toBeUndefined();
    expect(timers.size).toBe(0); expect(h.listeners.size).toBe(0);
    shell.body.scrollTop = 26; shell.back(); const reverse = pageEffects(h);
    expect(reverse[0].keyframes[0].height).toBe("188px"); expect(reverse[0].keyframes[1].height).toBe("344px");
    expect(reverse[1].keyframes[0].translate).toBe("-100% 0"); expect(reverse[2].keyframes[1].translate).toBe("24% 0");
    expect(shell.body.scrollTop).toBe(73); expect(document.activeElement).toBe(launcher); finish(h);
    expect(animations.filter(animation => animation.options.duration === 160)).toHaveLength(1);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(0);
    shell.destroy({ animate: false }); expect(timers.size).toBe(0);
  });
  test("rapid reversals start from the painted geometry and keep a bounded set of visual pages", () => {
    const h = setup(), { shell, painted, present, timers } = h;
    shell.showPage("files", { launcher: "files" }); const first = pageEffects(h), staleFinish = first[0].onfinish;
    present({ top: 226, height: 266 }); painted.set(shell.surface, { translate: "43% 0" });
    shell.back(); present(null); const reverse = pageEffects(h), frozen = reverse[2].element;
    expect(first.every(animation => animation.cancelled && animation.onfinish === null)).toBe(true);
    expect(reverse[0].keyframes[0].height).toBe("266px"); expect(reverse[0].keyframes[0].top).toBe("226px");
    expect(frozen.querySelectorAll(".graphite-context-surface").at(-1).style.translate).toBe("43% 0");
    staleFinish(); expect(pageEffects(h)).toHaveLength(3); painted.clear();
    for (let i = 0; i < 16; i++) { shell.showPage(i % 2 ? "root" : "files"); expect(pageEffects(h)).toHaveLength(3); expect(timers.size).toBe(1); }
    expect(shell.element.querySelectorAll(".graphite-menu-snapshot").length).toBeLessThanOrEqual(2);
    finish(h); expect(shell.element.querySelectorAll(".graphite-menu-snapshot")).toHaveLength(0); expect(timers.size).toBe(0); shell.destroy({ animate: false });
  });
  test("refreshing the active page, resizing and reduced motion settle without replaying entrances or losing rows", () => {
    const h = setup(), { shell, view, document, animations, timers, listeners } = h;
    shell.showPage("files", { launcher: "files" }); const row = shell.entries[0].element; shell.body.scrollTop = 26;
    const count = animations.length; shell.setPage("files", { title: "Файлы", groups: [{ items: [{ action: "add", label: "Добавить ещё" }] }] });
    expect(shell.pageTransition).toBeNull(); expect(animations).toHaveLength(count); expect(shell.entries[0].element).toBe(row); expect(document.activeElement).toBe(row); expect(shell.body.scrollTop).toBe(26);
    shell.back(); h.resize(240); expect(shell.pageTransition).toBeNull(); expect(shell.element.style.maxHeight).toBe("172px"); expect(shell.element.style.top).toBe("34px");
    shell.showPage("files"); expect(pageEffects(h)).toHaveLength(3);
    view.motionQuery.matches = true; for (const listener of [...listeners]) listener();
    expect(shell.pageTransition).toBeNull(); expect(listeners.size).toBe(0); expect(timers.size).toBe(0);
    const reducedCount = animations.length; shell.back(); shell.showPage("files"); expect(animations).toHaveLength(reducedCount); expect(shell.page).toBe("files"); shell.destroy({ animate: false });
  });
  test("low panes animate between clamped heights and restore the destination max-height after Back", () => {
    const h = setup({ short: true }), { shell } = h; shell.showPage("files"); const forward = pageEffects(h)[0];
    expect(forward.keyframes[0].height).toBe("172px"); expect(forward.keyframes[1].height).toBe("188px"); expect(forward.keyframes[1].top).toBe("44px"); finish(h);
    shell.back(); const reverse = pageEffects(h)[0];
    expect(reverse.keyframes[0].height).toBe("188px"); expect(reverse.keyframes[1].height).toBe("172px"); expect(reverse.keyframes[0].maxHeight).toBe("188px");
    finish(h); expect(shell.element.style.maxHeight).toBe("172px"); expect(shell.element.style.top).toBe("34px"); shell.destroy({ animate: false });
  });
  test("inactive width labels cannot cancel a page slide; active expansion keeps its positioning transform", () => {
    const h = setup(), { shell, control } = h;
    control.extraHeight = 26; shell.updateControlExpansion(control); expect(shell.element.style["--graphite-width-menu-offset"]).toBe("-13px");
    shell.showPage("files"); const effects = pageEffects(h); control.extraHeight = 0; shell.updateControlExpansion(control);
    expect(pageEffects(h)).toEqual(effects); expect(shell.element.style["--graphite-width-menu-offset"]).toBe("0px"); finish(h);
    shell.back(); control.extraHeight = 26; shell.updateControlExpansion(control);
    expect(shell.pageTransition).toBeNull(); expect(shell.element.style["--graphite-width-menu-offset"]).toBe("-13px");
    expect(shell.element.style.transform).toBe("translateY(var(--graphite-width-menu-offset, 0px))"); shell.destroy({ animate: false });
  });
  test("IME, unrelated keys and a held contact do not turn an interrupted page into an action", () => {
    const h = setup(), { shell, event, actions, document } = h, root = shell.entries[0].element;
    shell.handlePointer({ ...event(100, 200, "pointerdown"), target: root, pointerType: "pen" }); shell.showPage("files");
    shell.handlePointer({ ...event(100, 200, "pointerup"), target: root, pointerType: "pen" }); expect(actions).toEqual([]); expect(shell.pointer).toBeNull();
    expect(shell.keyDown({ code: "Escape", isComposing: true, target: document.activeElement })).toBe(false); expect(pageEffects(h)).toHaveLength(3);
    expect(shell.keyDown({ code: "KeyA", target: document.activeElement })).toBe(false); expect(pageEffects(h)).toHaveLength(3);
    shell.keyDown({ code: "Escape", target: document.activeElement, preventDefault() {} }); expect(shell.page).toBe("root"); expect(pageEffects(h)[1].keyframes[0].translate).toBe("-100% 0");
    shell.destroy({ animate: false }); expect(h.timers.size).toBe(0); expect(h.listeners.size).toBe(0);
  });
  test("visible timelines keep the last frame, hidden windows and cancellation clean up every effect", () => {
    for (const kind of ["visible", "hidden", "cancel"]) {
      const h = setup(), { shell, document, advance, timers, listeners } = h; shell.showPage("files"); const effects = pageEffects(h);
      for (const animation of effects) { animation.playState = "running"; animation.currentTime = 210; }
      document.visibilityState = kind === "hidden" ? "hidden" : "visible";
      if (kind === "cancel") effects[1].oncancel(); else advance(220);
      if (kind === "visible") { expect(effects.every(animation => !animation.cancelled)).toBe(true); expect(timers.size).toBe(1); finish(h); }
      expect(effects.every(animation => animation.cancelled && animation.onfinish === null && animation.oncancel === null)).toBe(true);
      expect(shell.pageTransition).toBeNull(); expect(shell.surface.style.flex).toBe(""); expect(timers.size).toBe(0); expect(listeners.size).toBe(0); shell.destroy({ animate: false });
    }
  });
  test("wheel, pen scrolling and keyboard navigation settle motion without selecting a row or changing the document", () => {
    for (const kind of ["wheel", "pen", "touch", "mouse", "keyboard"]) {
      const h = setup(), { shell, view, document, event, actions, timers } = h, before = view.getViewData(); shell.showPage("files"); const row = shell.entries[0].element;
      if (kind === "wheel") shell.onWheel({ target: row, deltaY: 10, preventDefault() {}, stopImmediatePropagation() {} });
      else if (kind === "keyboard") shell.keyDown({ code: "Tab", target: document.activeElement, preventDefault() {} });
      else {
        const pointer = (type, y) => ({ ...event(100, y, type), target: row, pointerType: kind });
        shell.handlePointer(pointer("pointerdown", 200)); shell.handlePointer(pointer("pointerrawupdate", 170)); shell.handlePointer(pointer("pointercancel", 170));
      }
      expect(shell.pageTransition).toBeNull(); expect(actions).toEqual([]); expect(view.getViewData()).toBe(before); expect(timers.size).toBe(0); shell.destroy({ animate: false });
    }
  });
  test("closing mid-slide freezes the painted page and retires live motion before the inert exit fades", () => {
    const h = setup(), { shell, document, painted, present, animations, timers, listeners, advance, view } = h;
    shell.showPage("files"); const effects = pageEffects(h); present({ top: 226, height: 266 }); painted.set(shell.surface, { translate: "43% 0" }); shell.body.scrollTop = 19;
    shell.destroy(); const exit = animations.at(-1), copy = exit.element;
    expect(exit.options.duration).toBe(100); expect(copy.style.height).toBe("266px"); expect(copy.style.top).toBe("226px");
    expect(copy.querySelectorAll(".graphite-context-surface").at(-1).style.translate).toBe("43% 0");
    expect(copy.querySelectorAll(".graphite-context-body").at(-1).scrollTop).toBe(19);
    expect(effects.every(animation => animation.cancelled)).toBe(true); expect(shell.element.parentNode).toBeNull(); expect(shell.pageTransition).toBeNull(); expect(copy.inert).toBe(true);
    expect(listeners.size).toBe(1); expect(timers.size).toBe(1); advance(100); expect(copy.parentNode).toBeNull(); expect(listeners.size).toBe(0); expect(timers.size).toBe(0);
    const next = new (require("../src/context-menu").ContextMenu)(view, { label: "Другой объект" }); next.destroy({ animate: false }); expect(document.body.children).toHaveLength(0);
  });
  test("child editors settle the parent before measuring it and retain its live DOM and page", () => {
    for (const kind of ["color", "tags", "reserve"]) {
      const h = setup(), { shell, view, document, timers } = h; shell.showPage("files"); const row = shell.entries[0].element, root = shell.pages.get("root").element;
      if (kind === "color") {
        const { createStroke } = require("../engine/geometry"), stroke = createStroke([{ x: 20, y: 65 }, { x: 20, y: 80 }], { id: "page-color-child" }); view.engine.document.addWetStroke(stroke);
        const edit = new (require("../src/alternative-tools/wave-edit-session").WaveEditSession)(view, [stroke.id]);
        view.colorPicker.openInk(edit, shell.element); expect(view.colorPicker.session.parent).toBe(shell.element); view.colorPicker.close(false); edit.close(false);
      }
      else if (kind === "tags") {
        const { createStroke } = require("../engine/geometry"), stroke = createStroke([{ x: 20, y: 65 }, { x: 20, y: 80 }], { id: "page-child" }); view.engine.document.addWetStroke(stroke);
        view.plugin.tagIndex = { catalog: () => [] }; const picker = new (require("../src/stroke-tags/picker").StrokeTagPicker)(view);
        picker.open([stroke.id], { parent: shell.element }); expect(picker.session.parent).toBe(shell.element); picker.destroy();
      } else { const panel = new (require("../src/pen-panel").PenPanel)(view); panel.create(shell.element, "Резервы"); panel.destroy(); }
      expect(shell.pageTransition).toBeNull(); expect(shell.page).toBe("files"); expect(shell.entries[0].element).toBe(row); expect(root.parentNode).toBe(shell.body);
      expect(shell.element.parentNode).toBe(document.body); shell.destroy({ animate: false }); expect(timers.size).toBe(0);
    }
  });
});

describe("stroke width control and contextual editing", () => {
  function setup({ compiled = false, mixed = false } = {}) {
    const h = harness(), { view } = h; h.attachLinks(); const menu = h.attachAlternative();
    view.engine.configure({ symbols: { enabled: false }, arrowGestures: false });
    const { createStroke, bboxOfStrokes } = require("../engine/geometry");
    const a = createStroke([{ x: 20, y: 65 }, { x: 20, y: 80 }], { id: "width-a", preserveInk: true });
    const b = createStroke([{ x: 60, y: 65 }, { x: 60, y: 80 }], { id: "width-b", preserveInk: true });
    if (compiled) view.engine.document.addNode({ id: "width-node", kind: "text", strokes: [a, b], bbox: bboxOfStrokes([a, b]) });
    else for (const stroke of [a, b]) view.engine.document.addWetStroke(stroke);
    if (mixed) view.engine.widths.set([a.id], 50);
    const wave = createStroke(Array.from({ length: 81 }, (_, i) => ({ x: i, y: 100 + 5 * Math.sin(i * Math.PI / 10) })), { id: "width-wave" });
    wave.primitive = "wave"; view.engine.document.addWetStroke(wave); menu.strokeCompleted(wave); view.renderAll();
    let saves = 0; view.saveNow = () => { saves++; }; view.app = { workspace: { activeLeaf: view.leaf } };
    const pen = (x, y, type = "pointermove", target = view.svg, extra = {}) => ({ ...h.event(x, y, type), pointerType: "pen", buttons: type === "pointerup" ? 0 : 1, target, stopPropagation() {}, ...extra });
    const open = () => {
      menu.open(); const control = menu.controls[0];
      control.rail.getBoundingClientRect = () => ({ left: 100, top: 20, right: 300, bottom: 22, width: 200, height: 2 }); return control;
    };
    return { ...h, menu, a, b, wave, pen, open, saves: () => saves };
  }
  test("inline control has eleven marks and opening/pressing current thumb is inert", () => {
    const { view, open, menu, pen, saves } = setup(), before = view.getViewData(), count = view.engine.history.undoCount, control = open();
    expect(menu.buttons[2].control).toBe(control); expect(control.element.tagName).toBe("DIV");
    expect(control.rail.children.filter(child => child.className?.includes("graphite-width-tick"))).toHaveLength(11);
    expect(control.slider.getAttribute("role")).toBe("slider"); expect(control.readout.textContent).toBe("+0%");
    expect(control.slider.getAttribute("aria-valuemax")).toBe("150"); expect(control.header.getAttribute("aria-hidden")).toBe("true");
    expect(control.ends.children.map(child => child.textContent)).toEqual(["+0%", "+150%"]);
    view.onPointerDown(pen(100, 20, "pointerdown", control.thumb)); view.onPointerEnd(pen(100, 20, "pointerup", control.slider));
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
    menu.close(); expect(view.widthSession).toBeNull();
  });
  test("the Alt surface enters like the file catalog once per open and settles before its child is measured", () => {
    const { view, menu, open, document, timers, advance, attachColors } = setup();
    const picker = attachColors();
    const animations = recordAnimations(document, "createElement"); let entrance;
    menu.menuEl.animate = (keyframes, options) => entrance = { keyframes, options, cancel() { this.cancelled = true; } };
    const control = open(), before = view.getViewData(), undo = view.engine.history.undoCount;
    expect(entrance.options).toEqual({ duration: 160, easing: "cubic-bezier(.2,.7,.2,1)" });
    expect(entrance.keyframes).toEqual([{ opacity: 0, translate: "0 7px" }, { opacity: 1, translate: "0 0" }]);
    menu.open(); menu.refreshLabels(); menu.positionMenu(); expect(entrance.cancelled).toBeUndefined();
    picker.openInk(control.session, menu.menuEl);
    expect(entrance.cancelled).toBe(true); expect(animations.filter(animation => animation.element === picker.element)).toHaveLength(1);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo);
    picker.destroy(); menu.close(); advance(100); expect(timers.size).toBe(0);
    view.motionQuery = { matches: true }; open(); expect(entrance.cancelled).toBe(true); menu.close(); expect(timers.size).toBe(0);
  });
  test("the Alt-menu fades without delaying a new writing contact or retaining its width session", () => {
    const { view, menu, open, document, advance, timers, pen, saves } = setup();
    const animations = recordAnimations(document, "createElement"); menu.menuEl.animate = (keyframes, options) => ({ cancel() {} });
    const control = open(), edit = control.session, before = view.getViewData(), undo = view.engine.history.undoCount;
    menu.menuEl.getBoundingClientRect = () => ({ left: 100, top: 180, width: 256, height: 140 });
    menu.close(); const exit = animations.at(-1);
    expect(exit.options.duration).toBe(100); expect(exit.keyframes).toEqual([{ opacity: "1" }, { opacity: 0 }]);
    expect(menu.isOpen).toBe(false); expect(menu.menuEl.hidden).toBe(true); expect(control.destroyed).toBe(true); expect(edit.closed).toBe(true); expect(view.widthSession).toBeNull();
    expect(exit.element.children.some(child => child.className === "graphite-width-control")).toBe(true);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(0);
    view.onPointerDown(pen(600, 600, "pointerdown")); expect(view.drawing).toBe(true); expect(view.pressMode).toBe("ink");
    expect(exit.element.parentNode).toBe(document.body); view.onPointerEnd(pen(600, 600, "pointerup"));
    advance(100); expect(exit.cancelled).toBe(true); expect(exit.element.parentNode).toBeNull(); advance(250); expect(timers.size).toBe(0);
    open(); menu.close(); const retired = animations.at(-1); open();
    expect(retired.cancelled).toBe(true); expect(retired.element.parentNode).toBeNull();
    menu.close(); const last = animations.at(-1); menu.destroy();
    expect(last.cancelled).toBe(true); expect(last.element.parentNode).toBeNull(); expect(timers.size).toBe(0);
  });
  test("ink menu close snapshots an expanded slider before cancellation and never keeps the live control or input", () => {
    const { view, open, menu, pen, document, tick, timers, advance, saves } = setup(); open().session.commit(40); menu.close();
    const animations = recordAnimations(document, "createElement");
    view.strokeLinks.openMenu(null, view.strokeLinks.editCandidates(pen(20, 72)), { clientY: 300 });
    const parent = view.strokeLinks.menu, control = parent.control, before = view.getViewData(), undo = view.engine.history.undoCount;
    control.rail.getBoundingClientRect = () => ({ left: 100, top: 20, right: 300, bottom: 22, width: 200, height: 2 });
    view.strokeLinks.menuPointer(pen(200, 20, "pointerdown", control.slider)); tick(90);
    const extra = control.extraHeight; expect(extra).toBeGreaterThan(0); expect(control.slider.pointerId).toBe(1);
    view.strokeLinks.closeMenu(); const exit = animations.at(-1), copied = exit.element.querySelectorAll(".graphite-width-control")[0];
    expect(exit.options.duration).toBe(100); expect(copied.style["--graphite-width-extra"]).toBe(`${extra}px`);
    expect(control.extraHeight).toBe(0); expect(parent.element.style["--graphite-width-menu-offset"]).toBe("0px");
    expect(parent.element.parentNode).toBeNull(); expect(control.slider.pointerId).toBeNull(); expect(control.destroyed).toBe(true); expect(view.widthSession).toBeNull(); expect(view.strokeLinks.menu).toBeNull();
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(1);
    view.onPointerDown(pen(600, 600, "pointerdown")); expect(view.drawing).toBe(true); view.onPointerEnd(pen(600, 600, "pointerup"));
    view.strokeLinks.destroy(); expect(exit.cancelled).toBe(true); expect(exit.element.parentNode).toBeNull(); advance(350); expect(timers.size).toBe(0);
  });
  test("wet and compiled ink preview without serialization, commit once at final up, and reset reversibly", () => {
    for (const compiled of [false, true]) {
      const { view, open, pen, a, wave, saves, menu } = setup({ compiled }), before = view.getViewData(), count = view.engine.history.undoCount, control = open();
      const path = view.strokePaths.get(a.id), points = a.points;
      view.onPointerDown(pen(200, 20, "pointerdown", control.slider));
      expect(path.style["--graphite-stroke-width"]).toBe("3.5"); expect(view.getViewData()).toBe(before); expect(saves()).toBe(0);
      view.onPointerMove(pen(260, 20, "pointermove", view.svg));
      view.onPointerEnd(pen(300, 20, "pointerup", view.svg));
      expect(view.engine.widths.increase(a)).toBe(150); expect(view.strokePaths.get(a.id)).toBe(path); expect(path.style["--graphite-stroke-width"]).toBe("5");
      expect(view.engine.getContentStrokes().some(stroke => stroke.id === wave.id)).toBe(false);
      expect(view.engine.history.undoCount).toBe(count + 1); expect(saves()).toBe(1); expect(a.points).toBe(points); expect(menu.isOpen).toBe(true);
      view.onPointerDown(pen(100, 20, "pointerdown", control.slider)); view.onPointerEnd(pen(100, 20, "pointerup", control.slider));
      expect(view.engine.widths.all).toEqual([]); expect(menu.isOpen).toBe(true); expect(view.widthSession.valid).toBe(true); expect(path.style["--graphite-stroke-width"]).toBe("2");
      view.onPointerDown(pen(140, 20, "pointerdown", control.slider)); view.onPointerEnd(pen(140, 20, "pointerup", control.slider));
      expect(view.engine.widths.increase(a)).toBe(30); expect(saves()).toBe(3);
    }
  });
  test("cancel, lost capture, Escape and return to start cannot consume wave or save", () => {
    for (const kind of ["pointercancel", "lostpointercapture", "Escape", "roundtrip", "blur", "close"]) {
      const { view, open, pen, menu, saves } = setup(), before = view.getViewData(), control = open();
      view.onPointerDown(pen(200, 20, "pointerdown", control.slider));
      if (kind === "Escape") view.onKeyDown({ code: "Escape", target: control.slider, preventDefault() {}, stopPropagation() {} });
      else if (kind === "blur") view.onWindowBlur();
      else if (kind === "close") menu.close();
      else view.onPointerEnd(pen(kind === "roundtrip" ? 100 : 200, 20, kind === "roundtrip" ? "pointerup" : kind, control.slider));
      expect(view.getViewData()).toBe(before); expect(saves()).toBe(0); expect(view.strokePaths.get("width-a").style["--graphite-stroke-width"]).toBe("2");
    }
  });
  test("mixed selection stays mixed until an explicit choice; keyboard repeats are one operation", () => {
    const { view, open, saves } = setup({ mixed: true }), before = view.getViewData(), control = open(); expect(control.readout.textContent).toBe("Разные"); expect(view.getViewData()).toBe(before);
    control.slider.focus(); const key = code => ({ code, target: control.slider, preventDefault() {}, stopPropagation() {} });
    view.onKeyDown(key("ArrowRight")); view.onKeyDown({ ...key("ArrowRight"), repeat: true }); expect(saves()).toBe(0);
    view.onKeyUp(key("ArrowRight")); expect(saves()).toBe(1); expect(view.engine.widths.selection(["width-a", "width-b"]).mixed).toBe(false);
    expect(view.engine.widths.selection(["width-a", "width-b"]).increase).toBe(75);
  });
  test("pointer adjustment keeps its focus without keyboard decoration until the next keyboard input", () => {
    const {view,open,pen,document}=setup(),control=open();
    view.onPointerDown(pen(200,20,"pointerdown",control.slider));
    expect(control.slider.classList.contains("is-pointer-input")).toBe(true);expect(control.expanded).toBe(true);
    view.onPointerEnd(pen(200,20,"pointerup",control.slider));
    expect(document.activeElement).toBe(control.slider);expect(control.expanded).toBe(false);
    expect(control.slider.classList.contains("is-pointer-input")).toBe(true);
    const key={code:"ArrowRight",target:control.slider,preventDefault(){},stopPropagation(){}};
    view.onKeyDown(key);expect(control.slider.classList.contains("is-pointer-input")).toBe(false);
    view.onKeyUp(key);expect(document.activeElement).toBe(control.slider);
  });
  test("color uses the frozen scope after width consumed the wave", () => {
    const { view, open, pen, menu, a, saves } = setup(), control = open();
    view.onPointerDown(pen(200, 20, "pointerdown", control.slider)); view.onPointerEnd(pen(200, 20, "pointerup", control.slider));
    const target = menu.buttons[1].element; view.onPointerDown(pen(10, 10, "pointerdown", target)); view.onPointerEnd(pen(10, 10, "pointerup", target));
    expect(a.color).toBe("#e05252"); expect(view.engine.widths.increase(a)).toBe(75); expect(saves()).toBe(2); expect(menu.isOpen).toBe(true);
  });
  test("quick highlight works by pointer or Enter, including after wave consumption, and undoes in one step", async () => {
    for (const mode of ["pointer", "keyboard", "consumed"]) {
      const { view, open, pen, menu, a, b, wave, saves, document } = setup({ compiled: true }), control = open();
      if (mode === "consumed") control.session.commit(30);
      const { createStroke } = require("../engine/geometry"), later = createStroke([{ x: 40, y: 65 }, { x: 40, y: 80 }], { id: "later", preserveInk: true });
      view.engine.document.addWetStroke(later); view.renderAll();
      const before = view.getViewData(), count = view.engine.history.undoCount, saved = saves(), target = menu.buttons[0].element;
      if (mode === "keyboard") {
        target.focus(); view.onKeyDown({ code: "Enter", target, preventDefault() {}, stopPropagation() {} });
      } else {
        view.onPointerDown(pen(10, 10, "pointerdown", target)); view.onPointerEnd(pen(10, 10, "pointerup", target));
      }
      for (const stroke of [a, b]) {
        expect(stroke.color).toEqual({ kind: "theme", role: "red" }); expect(view.engine.widths.width(stroke)).toBe(3.5);
        expect(view.strokePaths.get(stroke.id).style["--graphite-stroke-color"]).toBe("var(--color-red, var(--text-normal))");
        expect(view.strokePaths.get(stroke.id).style["--graphite-stroke-width"]).toBe("3.5");
      }
      expect(later.color).toBeUndefined(); expect(view.engine.widths.increase(later)).toBe(0);
      expect(view.engine.getContentStrokes().some(stroke => stroke.id === wave.id)).toBe(false);
      expect(view.engine.history.undoCount).toBe(count + 1); expect(saves()).toBe(saved + 1);
      expect(menu.isOpen).toBe(false); expect(view.widthSession).toBeNull(); expect(document.activeElement).not.toBe(control.slider);
      expect(view.drawing).toBe(false);
      await view.undo(); expect(JSON.parse(view.getViewData())).toEqual(JSON.parse(before));
      await view.redo();
      for (const stroke of view.engine.widths.resolve([a.id, b.id])) {
        expect(stroke.color).toEqual({ kind: "theme", role: "red" }); expect(view.engine.widths.increase(stroke)).toBe(75);
      }
    }
  });
  test("width-only double taps require expanded ink contact; empty space remains writable", () => {
    const { view, open, menu, pen, advance, a, saves } = setup(); open().session.commit(40); menu.close();
    const tap = (x, y) => { view.onPointerDown(pen(x, y, "pointerdown")); advance(30); view.onPointerEnd(pen(x, y, "pointerup")); };
    const count = view.engine.getContentStrokes().length; tap(40, 72); expect(view.engine.getContentStrokes()).toHaveLength(count + 1);
    tap(25, 72); advance(80); tap(25, 72); expect(view.strokeLinks.menu?.control).toBeDefined();
    expect(view.strokeLinks.menu.sourceIds).toContain(a.id); expect(view.strokeLinks.menu.control.readout.textContent).toBe("+40%"); expect(saves()).toBe(1);
    const control = view.strokeLinks.menu.control; control.session.commit(0); expect(view.strokeLinks.menu).not.toBeNull(); expect(control.session.valid).toBe(true);
    control.session.commit(80); expect(view.engine.widths.increase(a)).toBe(80);
  });
  test("ink double taps use the second release cursor height for pen, touch and mouse, with a geometry fallback for programmatic opens", () => {
    for (const pointerType of ["pen", "touch", "mouse"]) {
      const { view, open, menu, pen, advance, document, saves } = setup(); open().session.commit(40); menu.close();
      const animations = recordAnimations(document, "createElement"), create = document.createElement;
      document.createElement = (...args) => {
        const element = create(...args), rect = element.getBoundingClientRect;
        element.getBoundingClientRect = () => element.className?.includes("graphite-context-menu") ? { top: parseFloat(element.style.top) || 0, width: 296, height: 120 } :
          element.className === "graphite-context-header" ? { bottom: (parseFloat(element.closest(".graphite-context-menu").style.top) || 0) + 32 } : rect.call(element);
        return element;
      };
      view.svg.getBoundingClientRect = () => ({ left: 0, right: 800, top: 200, bottom: 1200, width: 800, height: 1000 });
      const undo = view.engine.history.undoCount, before = view.getViewData();
      const tap = y => { view.onPointerDown(pen(25, y, "pointerdown", view.svg, { pointerType })); advance(30); view.onPointerEnd(pen(25, y + 1, "pointerup", view.svg, { pointerType })); };
      tap(272); advance(80); tap(273);
      const root = view.strokeLinks.menu, entrance = animations.find(animation => animation.element === root.element);
      expect(root.cursorY).toBe(274); expect(root.shell.anchor.bottom).toBe(274); expect(root.element.style.top).toBe("227px");
      expect(root.shell.header.getBoundingClientRect().bottom).toBe(274 - 12 + 1 - 4);
      expect(entrance.keyframes[0].clipPath).toBe("inset(-48px -48px 100% -48px)");
      const session = root.session; view.strokeLinks.refreshMenu(); root.shell.resize();
      expect(root.session).toBe(session); expect(root.element.style.top).toBe("227px"); expect(animations.filter(animation => animation.element === root.element)).toHaveLength(1);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(1);
      view.strokeLinks.closeMenu(); expect(entrance.cancelled).toBe(true);
      view.strokeLinks.openMenu(null, view.strokeLinks.editCandidates(pen(25, 272)));
      expect(view.strokeLinks.menu.cursorY).toBeNull(); expect(view.strokeLinks.menu.shell.anchor.bottom).toBe(view.strokeLinks.menu.box.bottom);
      const fallback = animations.find(animation => animation.element === view.strokeLinks.menu.element);
      expect(fallback.keyframes[0].translate).toBe("0 7px"); expect(fallback.keyframes[0].clipPath).toBeUndefined();
      view.strokeLinks.closeMenu();
    }
  });
  test("rapid retargets keep fixed thumb size; reduced motion and teardown leave no animation frame", () => {
    const { open, tick, frames, view, menu } = setup(), control = open();
    control.choose(10); tick(30); const first = control.motion.sample(30).value; expect(first).toBeGreaterThan(0); expect(first).toBeLessThan(10);
    control.choose(0); tick(150); expect(control.thumbPosition.style.left).toBe("0%");
    view.motionQuery = { matches: true }; control.choose(10); expect(control.thumbPosition.style.left).toBe("100%");
    expect(control.thumb.style.transform).toBeUndefined(); menu.close(); expect(control.frame).toBeNull(); expect(control.destroyed).toBe(true);
  });
  test("labels expand only during adjustment, reverse smoothly, and collapse on every end path", () => {
    for (const kind of ["pointerup", "pointercancel", "lostpointercapture", "Escape", "blur", "close"]) {
      const { view, open, pen, tick, menu } = setup(), control = open();
      expect(control.expanded).toBe(false); expect(control.extraHeight).toBe(0);
      view.onPointerDown(pen(200, 20, "pointerdown", control.slider)); tick(90);
      expect(control.expanded).toBe(true); expect(control.extraHeight).toBeCloseTo(41.71875);
      expect(control.header.getAttribute("aria-hidden")).toBe("false");
      expect(control.element.classList.contains("has-revealed-labels")).toBe(true);
      if (kind === "Escape") view.onKeyDown({ code: "Escape", target: control.slider, preventDefault() {}, stopPropagation() {} });
      else if (kind === "blur") view.onWindowBlur();
      else if (kind === "close") menu.close();
      else view.onPointerEnd(pen(200, 20, kind, control.slider));
      expect(control.expanded).toBe(false);
      if (!control.destroyed) { expect(control.extraHeight).toBeCloseTo(41.71875); tick(90); expect(control.extraHeight).toBeCloseTo(8.25); }
      tick(180);
      expect(control.extraHeight).toBe(0); expect(control.expansionFrame).toBeNull();
      expect(control.header.getAttribute("aria-hidden")).toBe("true");
      expect(control.element.classList.contains("has-revealed-labels")).toBe(false);
      expect(menu.menuEl.style["--graphite-width-menu-offset"]).toBe("0px");
      menu.close();
    }
  });
  test("double-tap thickness uses the same expanding control, keeps its frozen session and cancels cleanly", () => {
    for (const end of ["pointerup", "pointercancel", "lostpointercapture", "Escape", "close"]) {
      const { view, open, menu, pen, tick, saves } = setup(); open().session.commit(40); menu.close();
      const controller = view.strokeLinks; controller.openMenu(null, controller.editCandidates(pen(20, 72)));
      const parent = controller.menu, control = parent.control, before = view.getViewData(), undo = view.engine.history.undoCount, saved = saves();
      control.rail.getBoundingClientRect = () => ({ left: 100, right: 300, top: 20, bottom: 22, width: 200, height: 2 });
      const maxHeight = parseFloat(parent.element.style.maxHeight), top = parent.element.style.top;
      controller.menuPointer(pen(200, 20, "pointerdown", control.slider)); tick(90);
      expect(control.extraHeight).toBeCloseTo(41.71875); expect(control.header.getAttribute("aria-hidden")).toBe("false");
      expect(parent.element.style["--graphite-width-menu-offset"]).toBe("-20.859375px");
      expect(parseFloat(parent.element.style.maxHeight)).toBeCloseTo(maxHeight + control.extraHeight); expect(parent.element.style.top).toBe(top);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(saved);
      if (end === "Escape") controller.keyDown({ code: "Escape", target: control.slider, preventDefault() {}, stopPropagation() {} });
      else if (end === "close") controller.closeMenu();
      else controller.menuPointer(pen(200, 20, end, control.slider));
      tick(180); expect(control.extraHeight).toBe(0); expect(control.expansionFrame).toBeNull();
      expect(parent.element.style["--graphite-width-menu-offset"]).toBe("0px");
      if (end !== "close") { expect(controller.menu).toBe(parent); expect(parent.session.valid).toBe(true); }
      if (end === "pointerup") { expect(view.engine.widths.selection(parent.sourceIds).increase).toBe(75); expect(saves()).toBe(saved + 1); }
      else { expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(saved); }
      controller.closeMenu();
    }
  });
  test("contextual keyboard expansion reserves pane edges and reduced motion settles both layout and animation", () => {
    const { view, open, menu, pen, tick, saves } = setup(); open().session.commit(40); menu.close();
    const controller = view.strokeLinks; controller.openMenu(null, controller.editCandidates(pen(20, 72)));
    const parent = controller.menu, control = parent.control, { shell } = parent;
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 340, bottom: 220, width: 340, height: 220 });
    parent.element.getBoundingClientRect = () => ({ width: 296, height: 120 + control.extraHeight });
    shell.anchor = { right: 1000, bottom: 1000 }; shell.position();
    expect(parent.element.style.top).toBe("66px"); expect(parent.element.style.maxHeight).toBe("152px");
    const key = code => ({ code, target: control.slider, preventDefault() {}, stopPropagation() {} }); control.slider.focus();
    controller.keyDown(key("ArrowRight")); tick(90); const top = parent.element.style.top; shell.resize();
    expect(parent.element.style.top).toBe(top); expect(control.extraHeight).toBeCloseTo(41.71875);
    view.motionQuery = { matches: true }; control.motionChange();
    expect(control.extraHeight).toBe(52); expect(control.expansionFrame).toBeNull(); expect(parent.element.style.maxHeight).toBe("204px");
    expect(parent.element.style["--graphite-width-menu-offset"]).toBe("-26px");
    view.onKeyUp(key("ArrowRight")); expect(control.extraHeight).toBe(0); expect(parent.element.style.maxHeight).toBe("152px");
    expect(parent.element.style["--graphite-width-menu-offset"]).toBe("0px"); expect(saves()).toBe(2);
    controller.closeMenu();
  });
  test("legacy off-grid values survive opening and thumb taps; arrows choose adjacent new stops", () => {
    const { view, open, menu, pen, a, b, saves } = setup();
    view.engine.widths.set([a.id, b.id], 50); const control = open(), count = view.engine.history.undoCount;
    expect(control.readout.textContent).toBe("+50%"); expect(control.slider.getAttribute("aria-valuenow")).toBe("50");
    view.onPointerDown(pen(100 + 200 / 3, 20, "pointerdown", control.thumb));
    view.onPointerEnd(pen(100 + 200 / 3, 20, "pointerup", control.slider));
    expect(view.engine.widths.increase(a)).toBe(50); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
    view.motionQuery = { matches: true };
    const key = code => ({ code, target: control.slider, preventDefault() {}, stopPropagation() {} });
    view.onKeyDown(key("ArrowLeft")); expect(control.extraHeight).toBe(52); expect(control.expansionFrame).toBeNull();
    view.onKeyUp(key("ArrowLeft")); expect(control.extraHeight).toBe(0); expect(view.engine.widths.increase(a)).toBe(45);
    view.onKeyDown(key("ArrowRight")); view.onKeyUp(key("ArrowRight")); expect(view.engine.widths.increase(a)).toBe(60);
    menu.close(); expect(control.expansionFrame).toBeNull();
  });
  test("Space and native barrel cancel preview and enter navigation without applying width", () => {
    for (const kind of ["space", "barrel"]) {
      const { view, open, pen, saves, menu } = setup(), before = view.getViewData(), control = open();
      view.onPointerDown(pen(200, 20, "pointerdown", control.slider));
      if (kind === "space") view.onKeyDown({ code: "Space", target: control.slider, preventDefault() {}, stopPropagation() {} });
      else view.onPointerMove(pen(200, 20, "pointermove", control.slider, { buttons: 3, button: 2 }));
      expect(menu.isOpen).toBe(false); expect(view.widthSession).toBeNull(); expect(view.getViewData()).toBe(before); expect(saves()).toBe(0);
    }
  });
  test("secondary pointers cannot steal preview or start ink", () => {
    const { view, open, pen, saves } = setup(), control = open();
    view.onPointerDown(pen(200, 20, "pointerdown", control.slider));
    view.onPointerDown(pen(300, 20, "pointerdown", view.svg, { pointerId: 2, isPrimary: false }));
    view.onPointerEnd(pen(300, 20, "pointerup", view.svg, { pointerId: 2, isPrimary: false }));
    expect(control.pointer.id).toBe(1); expect(view.drawing).toBe(false); expect(saves()).toBe(0);
    view.onPointerEnd(pen(200, 20, "pointerup", view.svg)); expect(saves()).toBe(1);
  });
  test("double tap composes identical tags, links and width while preserving link navigation", () => {
    const { view, open, menu, pen, advance, a, b } = setup(); open().session.commit(40); menu.close();
    const target = view.engine.addStroke([{ x: 400, y: 400 }, { x: 420, y: 430 }], { preserveInk: true });
    const link = view.engine.links.create([a.id, b.id], [target.id]); view.engine.tags.add([a.id, b.id], "#width"); view.renderAll();
    let navigated = 0; view.strokeLinks.navigation.navigate = id => { expect(id).toBe(link.id); navigated++; };
    const tap = () => { view.onPointerDown(pen(24, 72, "pointerdown")); advance(30); view.onPointerEnd(pen(24, 72, "pointerup")); };
    tap(); advance(400); expect(navigated).toBe(1); tap(); advance(40); tap();
    expect(view.strokeLinks.menu.scopes).toHaveLength(1); expect(view.strokeLinks.menu.control.readout.textContent).toBe("+40%");
    expect(view.strokeLinks.menu.buttons.map(item => item.action)).toEqual(["link-menu", "files-menu", "tags", "color"]);
  });
  test("overlapping semantic scopes offer an explicit choice without unioning memberships", () => {
    const { view, open, menu, pen, a, b } = setup(); open().session.commit(40); menu.close();
    view.engine.tags.add([a.id], "#partial"); view.renderAll(); const controller = view.strokeLinks;
    controller.openMenu(null, controller.editCandidates(pen(20, 72)));
    expect(controller.menu.chooser).toBeDefined(); expect(controller.menu.control).toBeUndefined();
    const width = controller.menu.scopes.find(scope => scope.facets.some(facet => facet.kind === "width"));
    controller.menu.chooser.value = width.key; controller.menu.chooser.events.change();
    expect(controller.menu.sourceIds.sort()).toEqual([a.id, b.id].sort());
    const tags = controller.menu.scopes.find(scope => scope.facets.some(facet => facet.kind === "tags"));
    controller.menu.chooser.value = tags.key; controller.menu.chooser.events.change(); expect(controller.menu.sourceIds).toEqual([a.id]);
  });
  test("overlap chooser stays in the Tab cycle while native selection keys and IME remain available", () => {
    const { view, open, menu, pen, a, saves, document } = setup(); open().session.commit(40); menu.close();
    view.engine.tags.add([a.id], "#partial"); view.renderAll(); const controller = view.strokeLinks;
    controller.openMenu(null, controller.editCandidates(pen(20, 72))); const parent = controller.menu, { chooser, shell } = parent;
    const before = view.getViewData(), undo = view.engine.history.undoCount, saved = saves();
    const key = (code, extra = {}) => ({ code, target: document.activeElement, preventDefault() {}, stopPropagation() {}, ...extra });
    expect(document.activeElement).toBe(chooser);
    expect(controller.keyDown(key("ArrowDown", { preventDefault() { throw Error("native select key was prevented"); } }))).toBe(false);
    expect(controller.keyDown(key("Tab"))).toBe(true); expect(document.activeElement).toBe(shell.closeButton);
    controller.keyDown(key("Tab")); expect(document.activeElement).toBe(chooser);
    chooser.value = parent.scopes.find(scope => scope.facets.some(facet => facet.kind === "width")).key; chooser.events.change();
    controller.keyDown(key("Tab")); expect(document.activeElement).toBe(shell.entries[0].element);
    controller.keyDown(key("Tab", { shiftKey: true })); expect(document.activeElement).toBe(chooser);
    controller.keyDown(key("Escape", { isComposing: true })); expect(controller.menu).toBe(parent);
    controller.keyDown(key("Escape")); expect(controller.menu).toBeNull();
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(saved);
  });
  test("a second primary device over thickness cannot steal a menu-row contact or start a width preview", () => {
    const { view, open, menu, pen, saves } = setup(); open().session.commit(40); menu.close();
    const controller = view.strokeLinks; controller.openMenu(null, controller.editCandidates(pen(20, 72)));
    const parent = controller.menu, row = parent.buttons.find(item => item.action === "color").element, control = parent.control;
    const before = view.getViewData(), undo = view.engine.history.undoCount, saved = saves();
    controller.menuPointer(pen(200, 20, "pointerdown", row));
    controller.menuPointer(pen(300, 20, "pointerdown", control.slider, { pointerId: 2, pointerType: "touch", isPrimary: true }));
    expect(parent.shell.pointer.invalid).toBe(true); expect(control.pointer).toBeNull(); expect(parent.session.preview).toBeNull();
    controller.menuPointer(pen(300, 20, "pointerup", control.slider, { pointerId: 2, pointerType: "touch" }));
    controller.menuPointer(pen(200, 20, "pointerup", row));
    expect(parent.shell.pointer).toBeNull(); expect(view.colorPicker?.session).toBeUndefined();
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(saved);
  });
  test("a partial overlap cannot acquire another group's link actions, even when semantic hit-testing found a link first", () => {
    const { view, open, menu, pen, a, b } = setup(); open().session.commit(40); menu.close();
    const target = view.engine.addStroke([{ x: 400, y: 400 }, { x: 420, y: 430 }], { preserveInk: true });
    const link = view.engine.links.create([a.id], [target.id]); view.renderAll(); const controller = view.strokeLinks;
    controller.openMenu(link.id, controller.editCandidates(pen(20, 72))); expect(controller.menu.control).toBeUndefined();
    const scope = controller.menu.scopes.find(item => item.facets.some(facet => facet.kind === "width"));
    controller.menu.chooser.value = scope.key; controller.menu.chooser.events.change();
    expect(controller.menu.buttons.some(item => item.action === "link-menu")).toBe(false); expect(controller.selectionLink([a.id, b.id])).toBeUndefined();
    controller.selectAction("remove", controller.menu.linkId); expect(view.engine.links.get(link.id)).not.toBeNull();
  });
  test("double-tap editing offers file links only on sources with stroke or file destinations", () => {
    for (const kind of ["width", "tags", "color", "combined", "link", "files"]) {
      const { view, menu, pen, advance, a, b } = setup(); menu.close();
      if (["width", "combined"].includes(kind)) view.engine.widths.set([a.id, b.id], 40);
      if (["tags", "combined"].includes(kind)) view.engine.tags.add([a.id, b.id], "#editable");
      if (["color", "combined"].includes(kind)) view.engine.setStrokeColor([a.id, b.id], "#13579b");
      if (kind === "files") view.engine.files.add([a.id, b.id], "Target");
      if (kind === "link") {
        const target = view.engine.addStroke([{ x: 400, y: 400 }, { x: 420, y: 430 }], { preserveInk: true });
        view.engine.links.create([a.id, b.id], [target.id]);
      }
      view.renderAll(); const before = view.getViewData(), count = view.engine.history.undoCount;
      const tap = () => { view.onPointerDown(pen(24, 72, "pointerdown")); advance(30); view.onPointerEnd(pen(24, 72, "pointerup")); };
      tap(); advance(40); tap();
      expect(view.strokeLinks.menu).not.toBeNull();
      expect(view.strokeLinks.menu.buttons.some(item => item.action === "files-menu")).toBe(["link", "files"].includes(kind));
      expect(view.strokeLinks.menu.buttons.at(-1).action).toBe("color");
      const section = view.strokeLinks.menu.control.element.parentNode;
      expect(section.children.at(-2)).toBe(view.strokeLinks.menu.buttons.at(-1).element);
      expect(section.children.at(-1)).toBe(view.strokeLinks.menu.control.element);
      expect(view.strokeLinks.menu.control.header.getAttribute("aria-hidden")).toBe("true");
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count);
    }
  });
  test("clear, reload, Undo and changed target geometry cancel an uncommitted edit", async () => {
    for (const kind of ["clear", "reload", "undo", "geometry"]) {
      const { view, open, pen, a, saves } = setup(), before = view.getViewData(), control = open();
      view.onPointerDown(pen(200, 20, "pointerdown", control.slider));
      if (kind === "clear") view.clear();
      else if (kind === "reload") { view.lastSerializedData = null; view.setViewData(before); }
      else if (kind === "undo") await view.undo();
      else { a.points = a.points.map(point => ({ ...point, x: point.x + 10 })); view.onPointerEnd(pen(200, 20, "pointerup", control.slider)); }
      expect(view.engine.widths.all).toEqual([]); expect(saves()).toBe(0); expect(control.session.preview).toBeNull();
    }
  });
  test("reset keeps legacy handwriting visible until the editor closes, then restores rendered text", () => {
    const { view, open, menu, a, b } = setup({ compiled: true });
    const node = view.engine.getNodes()[0]; node.renderMode = "text"; node.recognizedText = "word";
    view.engine.widths.set([a.id, b.id], 40); view.renderAll();
    const control = open(); control.session.commit(0);
    expect(view.strokePaths.has(a.id)).toBe(true); expect(view.nodeHasLinkedInk(node)).toBe(true);
    menu.close();
    expect(view.widthSession).toBeNull(); expect(view.engine.editingInkIds).toEqual([]);
    expect(view.strokePaths.has(a.id)).toBe(false);
    expect(view.renderedNodes.get(node.id).nodeLayer.firstChild.textContent).toBe("word");
  });
  test("external geometry changes close both editor types without retaining a background-work lock", () => {
    for (const contextual of [false, true]) {
      const { view, open, menu, a, pen } = setup();
      if (contextual) {
        open().session.commit(40); menu.close();
        view.strokeLinks.openMenu(null, view.strokeLinks.editCandidates(pen(20, 72)));
      } else open();
      const control = contextual ? view.strokeLinks.menu.control : menu.controls[0]; control.choose(8);
      a.points = a.points.map(point => ({ ...point, x: point.x + 10 })); view.renderAll();
      expect(control.destroyed).toBe(true); expect(control.session.preview).toBeNull(); expect(view.widthSession).toBeNull();
      expect(view.engine.widths.increase(a)).toBe(contextual ? 40 : 0);
    }
  });
  test("a tag picker shares its parent editor without swallowing slider keys or outside draft confirmation", () => {
    const { view, open, menu, a, b, pen, attachPicker } = setup(); open().session.commit(40); menu.close();
    view.engine.tags.add([a.id, b.id], "#width"); view.renderAll(); const picker = attachPicker();
    view.strokeLinks.openMenu(null, view.strokeLinks.editCandidates(pen(20, 72)));
    const controller = view.strokeLinks; controller.selectAction("tags", controller.menu.linkId);
    const control = controller.menu.control; control.slider.focus();
    const key = { code: "End", target: control.slider, preventDefault() {}, stopPropagation() {} };
    view.onKeyDown(key); view.onKeyUp(key); expect(view.engine.widths.increase(a)).toBe(150); expect(picker.session).not.toBeNull();
    picker.input.focus(); picker.input.value = "#outside-width";
    const down = pen(500, 500, "pointerdown", view.scrollEl), up = pen(500, 500, "pointerup", view.scrollEl);
    down.stopImmediatePropagation = up.stopImmediatePropagation = () => {};
    expect(controller.menuPointer(down)).toBe(false); picker.handlePointer(down); picker.handlePointer(up);
    expect(view.engine.tags.tags(a)).toContain("#outside-width"); expect(picker.session).toBeNull(); expect(controller.menu).toBeNull();
  });
  test("pane resize keeps the selected stroke scope, child editor and frozen width session", () => {
    for (const child of ["tags", "color"]) {
      const h = setup(), { view, open, menu, a, b, pen, saves } = h; open().session.commit(40); menu.close();
      h.attachColors(); h.attachPicker(); view.engine.tags.add([a.id, b.id], "#width"); view.renderAll();
      const controller = view.strokeLinks; controller.openMenu(null, controller.editCandidates(pen(20, 72))); controller.selectAction(child, controller.menu.linkId);
      const parent = controller.menu, session = parent.session, picker = child === "tags" ? view.tagPicker : view.colorPicker, editor = picker.session;
      const before = view.getViewData(), saved = saves(), undo = view.engine.history.undoCount;
      for (const [width, height] of [[340, 420], [240, 220], [900, 700]]) {
        view.scrollEl.clientWidth = width; view.scrollEl.clientHeight = height;
        view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: height, width, height }); view.onViewportResize();
        expect(controller.menu === parent).toBe(true); expect(parent.session === session).toBe(true); expect(session.valid).toBe(true); expect(picker.session === editor).toBe(true);
        expect(parent.element.style.visibility).toBe(width < 600 ? "hidden" : ""); expect(parent.sourceIds).toEqual([a.id, b.id]);
      }
      expect(view.getViewData()).toBe(before); expect(saves()).toBe(saved); expect(view.engine.history.undoCount).toBe(undo);
    }
  });
});

describe("shared color picker", () => {
  function setup({ compiled = false, catalogs = false, motion = false } = {}) {
    const h = harness(), { view } = h; h.attachLinks();
    const menu = h.attachAlternative();
    if (catalogs) h.attachPicker();
    const picker = h.attachColors();
    const animations = motion ? recordAnimations(h.document, "createElement", "createElementNS") : [];
    const { createStroke } = require("../engine/geometry");
    const a = createStroke([{ x: 20, y: 65 }, { x: 20, y: 80 }], { id: "color-a" }), b = createStroke([{ x: 60, y: 65 }, { x: 60, y: 80 }], { id: "color-b" });
    const wave = createStroke(Array.from({ length: 81 }, (_, i) => ({ x: i, y: 100 + 5 * Math.sin(i * Math.PI / 10) })), { id: "color-wave" }); wave.primitive = "wave";
    if (compiled) view.engine.document.addNode({ id: "color-node", kind: "text", strokes: [a, b], bbox: require("../engine/geometry").bboxOfStrokes([a, b]) });
    else for (const stroke of [a, b]) view.engine.document.addWetStroke(stroke);
    view.engine.document.addWetStroke(wave);
    menu.strokeCompleted(wave); view.renderAll(); menu.open();
    let saves = 0; view.saveNow = () => { saves++; }; view.app = { workspace: { activeLeaf: view.leaf } };
    if (catalogs) view.filePicker = new (require("../src/stroke-files/picker").StrokeFilePicker)(view);
    picker.fromWave(wave, view.widthSession);
    const event = (type, target = picker.element, x = 10, y = 10, extra = {}) => ({ ...h.event(x, y, type), target, pointerType: "pen", buttons: type === "pointerup" ? 0 : 1, stopPropagation() {}, stopImmediatePropagation() {}, ...extra });
    return { ...h, picker, menu, a, b, wave, event, animations, saves: () => saves };
  }
  test("opening/mode switches are UI-only; role commit consumes wave once and leaves frozen scope", () => {
    const { view, picker, menu, wave, a, saves } = setup(), before = view.getViewData(), count = view.engine.history.undoCount;
    expect(picker.roles.children.slice(0, 9).map(button => button.textContent)).toEqual(["Акцент темы", "Красный темы", "Оранжевый темы", "Жёлтый темы", "Зелёный темы", "Бирюзовый темы", "Синий темы", "Фиолетовый темы", "Розовый темы"]);
    expect(picker.roles.children.every(button => !button.title && !button.getAttribute("title"))).toBe(true);
    expect(picker.mode).toBe("theme"); picker.setMode("hex"); picker.setMode("theme");
    expect(view.getViewData()).toBe(before); expect(saves()).toBe(0); expect(view.engine.history.undoCount).toBe(count);
    picker.action("role:red"); expect(a.color).toEqual({ kind: "theme", role: "red" }); expect(view.engine.getContentStrokes().some(s => s.id === wave.id)).toBe(false);
    expect(menu.isOpen).toBe(true); expect(picker.session.edit.valid).toBe(true); expect(saves()).toBe(1);
    picker.action("role:red"); expect(saves()).toBe(1); picker.action("role:blue"); expect(saves()).toBe(2);
    picker.setMode("hex"); picker.close(); picker.openInk(view.widthSession, menu.menuEl); expect(picker.mode).toBe("hex");
  });
  test("inactive tag and file catalogs cannot unpin the shared color/width parent", () => {
    const { picker, menu, view, a, saves } = setup({ catalogs: true });
    expect(menu.pinned).toBe(true);
    view.tagPicker.close(false); view.filePicker.close(false);
    picker.action("role:red");
    expect(menu.isOpen).toBe(true); expect(menu.pinned).toBe(true); expect(picker.session.edit.valid).toBe(true);
    picker.action("role:blue"); expect(a.color).toEqual({ kind: "theme", role: "blue" }); expect(saves()).toBe(2);
    picker.close(); view.tagPicker.close(false); view.filePicker.close(false);
    expect(menu.pinned).toBe(true); expect(view.widthSession.valid).toBe(true);
  });
  test("pen pointerup plus a detail-zero compatibility click toggles once without confirming a field", () => {
    const { picker, event, a, saves } = setup();
    const tap = () => { picker.pointer(event("pointerdown", picker.switch)); picker.pointer(event("pointerup", picker.switch));
      picker.switch.events.click({ detail: 0, preventDefault() {}, stopImmediatePropagation() {} }); };
    tap(); expect(picker.mode).toBe("hex");
    picker.inputs.hex.value = "#123456"; picker.input("hex");
    tap(); expect(picker.mode).toBe("theme"); expect(picker.draft).toBe("#123456"); expect(a.color).toBeUndefined(); expect(saves()).toBe(0);
  });
  test("scrolling roles and wheel scrolling never assigns a color or moves the canvas", () => {
    const { picker, view, event, advance, tick, saves } = setup(), camera = [view.scrollEl.scrollLeft, view.scrollEl.scrollTop];
    picker.roles.clientHeight = 224;
    const row = picker.roles.children[0];
    picker.pointer(event("pointerdown", row, 30, 200)); advance(20);
    picker.pointer(event("pointerrawupdate", row, 30, 180)); picker.pointer(event("pointermove", row, 30, 180)); advance(20);
    picker.pointer(event("pointerrawupdate", row, 30, 140));
    picker.pointer(event("pointermove", row, 30, 140)); picker.pointer(event("pointerup", row, 30, 140));
    const released = picker.roles.scrollTop; tick(16);
    expect(picker.roles.scrollTop).toBeGreaterThan(released); expect(saves()).toBe(0);
    picker.onWheel({ target: row, deltaY: 1, deltaMode: 1, preventDefault() {}, stopImmediatePropagation() {} });
    expect(picker.scrollFrame).toBeNull(); expect(picker.scrollTrack.hidden).toBe(false);
    expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual(camera); expect(view.engine.history.undoCount).toBe(0);
  });
  test("a short color panel scrolls its controls without assigning a role, toggling the mode or cancelling IME", () => {
    const { picker, event, advance, saves } = setup(); picker.lower.scrollHeight = 400; picker.lower.clientHeight = 160;
    const row = picker.roles.children[0]; picker.pointer(event("pointerdown", row, 30, 160)); advance(20);
    picker.pointer(event("pointerrawupdate", row, 30, 100)); picker.pointer(event("pointerup", row, 30, 100));
    expect(picker.lower.scrollTop).toBe(60); expect(picker.roles.scrollTop).toBe(0); expect(saves()).toBe(0);
    picker.setMode("hex"); picker.onWheel({ target: picker.readout, deltaY: 1, deltaMode: 1, preventDefault() {}, stopImmediatePropagation() {} });
    expect(picker.lower.scrollTop).toBe(92);
    picker.pointer(event("pointerdown", picker.switch, 30, 160)); picker.pointer(event("pointermove", picker.switch, 30, 100)); picker.pointer(event("pointerup", picker.switch, 30, 100));
    expect(picker.mode).toBe("hex"); expect(picker.lower.scrollTop).toBe(152); expect(saves()).toBe(0);
    picker.inputs.hex.value = "#123456"; picker.input("hex");
    picker.keyDown({ code: "Escape", target: picker.inputs.hex, isComposing: true, preventDefault() { throw Error("IME was prevented"); } });
    expect(picker.draft).toBe("#123456"); expect(picker.session).not.toBeNull();
  });
  test("repeated recolors and pending previews undo to the previous HEX or theme on wet and compiled ink", async () => {
    for (const compiled of [false, true]) {
      const { picker, view, a, b, wave } = setup({ compiled, catalogs: true });
      picker.commit("#13579b"); picker.action("role:green"); picker.commit("#2468ac");
      picker.setMode("hex"); picker.inputs.hex.value = "#ffffff"; picker.input("hex");
      const check = expected => { for (const id of [a.id, b.id]) {
        expect(view.engine.getContentStrokes().find(stroke => stroke.id === id).color).toEqual(expected);
        expect(view.strokePaths.get(id).style["--graphite-stroke-color"]).toBe(typeof expected === "string" ? expected : "var(--color-green, var(--text-normal))");
      } };
      await view.undo(); check({ kind: "theme", role: "green" }); expect(picker.session).toBeNull();
      await view.undo(); check("#13579b"); await view.redo(); check({ kind: "theme", role: "green" });
      await view.redo(); check("#2468ac"); expect(view.engine.getContentStrokes().some(stroke => stroke.id === wave.id)).toBe(false);
    }
  });
  test("document Undo and Redo consume their shortcut once while field Undo remains native", () => {
    const { picker, view, a } = setup(); picker.commit("#13579b"); picker.action("role:green"); picker.commit("#2468ac");
    const key = (code, shiftKey = false) => {
      const event = { code, shiftKey, ctrlKey: true, target: view.scrollEl, preventDefault() {}, stopImmediatePropagation() { this.stopped = true; }, stopPropagation() {} };
      view.onKeyDown(event); expect(event.stopped).toBe(true);
    };
    key("KeyZ"); expect(view.engine.colors.selection([a.id]).color).toEqual({ kind: "theme", role: "green" });
    key("KeyZ"); expect(view.engine.colors.selection([a.id]).color).toBe("#13579b");
    key("KeyZ", true); expect(view.engine.colors.selection([a.id]).color).toEqual({ kind: "theme", role: "green" });
    key("KeyY"); expect(view.engine.colors.selection([a.id]).color).toBe("#2468ac");
  });
  test("theme-to-HEX requires explicit assignment; refresh theme never dirties", () => {
    const { view, picker, a, saves } = setup(); picker.action("role:red"); const count = view.engine.history.undoCount;
    picker.setMode("hex"); expect(a.color).toEqual({ kind: "theme", role: "red" }); picker.refreshTheme(); expect(saves()).toBe(1); expect(view.engine.history.undoCount).toBe(count);
    picker.action("fix"); expect(a.color).toBe("#e05252"); expect(view.engine.history.undoCount).toBe(count + 1);
    picker.setMode("theme"); expect(a.color).toBe("#e05252");
  });
  test("valid fields preview only, Escape cancels, Enter commits once, invalid alpha cannot commit", () => {
    const { view, picker, a, saves, tick } = setup(); picker.setMode("hex"); const before = view.getViewData();
    picker.inputs.hex.value = "#1a2"; picker.input("hex"); tick(); expect(view.getViewData()).toBe(before); expect(a.color).toBeUndefined();
    picker.keyDown({ code: "Escape", target: picker.inputs.hex, preventDefault() {}, stopPropagation() {} }); expect(picker.draft).toBeUndefined(); expect(saves()).toBe(0);
    picker.inputs.hex.value = "#12345678"; picker.input("hex"); picker.commitField(); expect(saves()).toBe(0);
    picker.inputs.hex.value = "#1a2"; picker.input("hex"); picker.keyDown({ code: "Enter", target: picker.inputs.hex, preventDefault() {}, stopPropagation() {} });
    expect(a.color).toBe("#11aa22"); expect(saves()).toBe(1); picker.commitField(); expect(saves()).toBe(1);
    expect(picker.inputs.hex.value).toBe("#11AA22");
  });
  test("drag commits final pointerup, cancellation restores and outside contact is swallowed", () => {
    const { view, picker, a, event, saves } = setup(); picker.setMode("hex"); picker.wheel.canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 216, height: 216 });
    const before = view.getViewData(); picker.pointer(event("pointerdown", picker.wheel.canvas, 108, 10)); picker.pointer(event("pointermove", view.svg, 206, 108));
    expect(view.getViewData()).toBe(before); picker.pointer(event("pointercancel", view.svg, 206, 108)); expect(saves()).toBe(0);
    picker.pointer(event("pointerdown", picker.wheel.canvas, 108, 10)); picker.pointer(event("pointerup", view.svg, 108, 206));
    expect(saves()).toBe(1); expect(a.color).toBeDefined(); expect(Math.round(picker.hsv.h)).toBe(180);
    picker.inputs.hex.value = "#abc"; picker.input("hex"); picker.pointer(event("pointerdown", view.svg, 700, 700)); picker.pointer(event("pointerup", view.svg, 700, 700));
    expect(a.color).toBe("#aabbcc"); expect(picker.session).toBeNull(); expect(saves()).toBe(2); expect(view.engine.getContentStrokes()).toHaveLength(2);
  });
  test("outside short taps close the wave parent and its frozen session without changing the document", () => {
    for (const pointerType of ["mouse", "pen", "touch"]) {
      const { view, picker, menu, event, saves } = setup(), before = view.getViewData(), count = view.engine.history.undoCount;
      const edit = view.widthSession, control = menu.controls[0], element = picker.element;
      picker.pointer(event("pointerdown", view.svg, 700, 700, { pointerType }));
      expect(element.pointerId).toBe(1); expect(menu.isOpen).toBe(true);
      picker.pointer(event("pointerup", element, 700, 700, { pointerType }));
      expect(picker.press).toBeNull(); expect(element.pointerId).toBeNull(); expect(picker.session).toBeNull();
      expect(menu.isOpen).toBe(false); expect(menu.menuEl.hidden).toBe(true); expect(menu.pinned).toBe(false);
      expect(control.destroyed).toBe(true); expect(edit.closed).toBe(true); expect(view.widthSession).toBeNull(); expect(view.engine.editingInkIds).toEqual([]);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0); expect(view.drawing).toBe(false);
    }
  });
  test("outside dismissal commits a field once then animates inert palette and parent shells at their screen positions", () => {
    const { view, picker, menu, event, a, saves, animations, advance, timers, document } = setup({ motion: true });
    const element = picker.element, edit = view.widthSession, count = view.engine.history.undoCount;
    element.getBoundingClientRect = () => ({ left: 310, top: 80, right: 590, bottom: 660, width: 280, height: 580 });
    menu.menuEl.getBoundingClientRect = () => ({ left: 48, top: 220, right: 304, bottom: 400, width: 256, height: 180 });
    picker.setMode("hex"); picker.inputs.hex.value = "#abc"; picker.input("hex");
    picker.pointer(event("pointerdown", view.svg, 700, 700)); picker.pointer(event("pointerup", element, 700, 700));
    expect(a.color).toBe("#aabbcc"); expect(saves()).toBe(1); expect(view.engine.history.undoCount).toBe(count + 1);
    expect(edit.closed).toBe(true); expect(picker.session).toBeNull(); expect(menu.isOpen).toBe(false); expect(picker.exits.size).toBe(2);
    const shells = [...picker.exits.keys()], parent = shells.find(shell => shell !== element);
    expect(element.parentNode).toBe(document.body); expect(element.style.left).toBe("310px"); expect(element.style.top).toBe("80px");
    expect(element.style.transform).toBe("none"); expect(element.style.height).toBe("580px");
    expect(parent).not.toBe(menu.menuEl); expect(parent.style.left).toBe("48px"); expect(parent.style.top).toBe("220px"); expect(parent.style.width).toBe("256px");
    expect(parent.children.some(child => child.className === "graphite-width-control")).toBe(true);
    expect(menu.menuEl.children.some(child => child.className === "graphite-width-control")).toBe(false);
    for (const shell of shells) {
      expect(shell.inert).toBe(true); expect(shell.getAttribute("aria-hidden")).toBe("true"); expect(shell.getAttribute("role")).toBeNull();
    }
    const exits = animations.filter(animation => shells.includes(animation.element) && animation.options.duration === 120);
    expect(exits).toHaveLength(2);
    for (const exit of exits) {
      expect(exit.options.duration).toBe(120); expect(exit.options.easing).toBe("cubic-bezier(.2,.7,.2,1)");
      expect(exit.keyframes).toEqual([{ opacity: "1", translate: "0 0" }, { opacity: 0, translate: "0 5px" }]);
    }
    expect(document.activeElement).toBe(view.scrollEl); advance(120);
    expect(picker.exits.size).toBe(0); expect(shells.every(shell => shell.parentNode === null)).toBe(true); expect(timers.size).toBe(0);
    expect(picker.pointer(event("pointerup", view.svg, 700, 700))).toBe(false); expect(saves()).toBe(1);
  });
  test("outside taps close a semantic editing parent without confirming an invalid field", () => {
    const { view, picker, menu, event, a, saves } = setup();
    picker.close(false); menu.close(); view.engine.tags.add([a.id], "#color-edit"); view.renderAll();
    const scope = view.strokeLinks.editScopes.find(scope => scope.ids.includes(a.id)); view.strokeLinks.openMenu(scope.key);
    const parent = view.strokeLinks.menu, edit = parent.session; view.strokeLinks.selectAction("color", parent.linkId);
    picker.setMode("hex"); picker.inputs.hex.value = "#12345678"; picker.input("hex");
    const before = view.getViewData(), count = view.engine.history.undoCount;
    picker.pointer(event("pointerdown", view.svg, 700, 700)); picker.pointer(event("pointerup", view.svg, 700, 700));
    expect(view.strokeLinks.menu).toBeNull(); expect(parent.element.parentNode).toBeNull(); expect(parent.control.destroyed).toBe(true);
    expect(edit.closed).toBe(true); expect(view.widthSession).toBeNull(); expect(picker.session).toBeNull(); expect(a.color).toBeUndefined();
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
  });
  test("outside dismissal retires compact parents without flashing them, while back preserves the parent session", () => {
    const { view, picker, menu, event, document, advance } = setup(); recordAnimations(document, "createElement");
    picker.close(false); picker.openInk(view.widthSession, menu.menuEl);
    const computed = document.defaultView.getComputedStyle;
    document.defaultView.getComputedStyle = element => ({ ...computed(element), visibility: element.style.visibility || "visible" });
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 340, bottom: 500 }); picker.alignToParent();
    picker.action("back"); expect(menu.isOpen).toBe(true); expect(view.widthSession.valid).toBe(true); expect(menu.menuEl.style.visibility).toBe("");
    picker.openInk(view.widthSession, menu.menuEl); expect(picker.exits.size).toBe(0); expect(menu.menuEl.style.visibility).toBe("hidden");
    picker.pointer(event("pointerdown", view.svg, 320, 490)); picker.pointer(event("pointerup", view.svg, 320, 490));
    expect(menu.isOpen).toBe(false); expect(menu.menuEl.style.visibility).toBe(""); expect(picker.exits.size).toBe(1); advance(120); expect(picker.exits.size).toBe(0);
  });
  test("reopening a parent retires the previous chain's visual shells immediately", () => {
    const { view, picker, menu, event, document, timers } = setup({ motion: true });
    picker.pointer(event("pointerdown", view.svg, 700, 700)); picker.pointer(event("pointerup", view.svg, 700, 700));
    const shells = [...picker.exits.keys()]; expect(shells).toHaveLength(2);
    menu.open(); expect(picker.exits.size).toBe(0); expect(shells.every(shell => shell.parentNode === null)).toBe(true); expect(timers.size).toBe(0);
    expect(menu.isOpen).toBe(true); expect(view.widthSession.valid).toBe(true); expect(document.body.children).toHaveLength(0);
  });
  test("color exit shells settle on timeline finish, reopen, reduced motion, and destroy", () => {
    const { view, picker, menu, document, advance, timers } = setup(); picker.destroy();
    const listeners = new Set(); view.motionQuery = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
    const animated = view.colorPicker = new (require("../src/colors/picker").ColorPicker)(view), animations = recordAnimations(document, "createElement");
    animated.openInk(view.widthSession, menu.menuEl); animated.close(); let exit = animations.at(-1);
    exit.playState = "running"; exit.currentTime = 30; advance(120); expect(animated.exits.size).toBe(1);
    exit.onfinish(); expect(animated.exits.size).toBe(0); expect(timers.size).toBe(0); expect(exit.cancelled).toBe(true);
    animated.openInk(view.widthSession, menu.menuEl); animated.close(); exit = animations.at(-1);
    animated.openInk(view.widthSession, menu.menuEl); expect(exit.cancelled).toBe(true); expect(exit.element.parentNode).toBeNull(); expect(animated.exits.size).toBe(0);
    animated.close(); view.motionQuery.matches = true; for (const listener of listeners) listener();
    expect(animated.exits.size).toBe(0); expect(timers.size).toBe(0);
    animated.openInk(view.widthSession, menu.menuEl); const count = animations.length; animated.close(); expect(animations).toHaveLength(count); expect(animated.exits.size).toBe(0);
    view.motionQuery.matches = false; animated.openInk(view.widthSession, menu.menuEl); animated.close(); exit = animations.at(-1); animated.destroy();
    expect(exit.cancelled).toBe(true); expect(animated.exits.size).toBe(0); expect(timers.size).toBe(0); expect(listeners.size).toBe(0);
  });
  test("the parent color launcher toggles only its child and width retains the same frozen scope", () => {
    const { view, picker, menu, event } = setup(), edit = view.widthSession, parent = menu.menuEl;
    const launcher = menu.buttons.find(item => menu.registry.toolFor(item.slot)?.id === "text-color");
    const down = event("pointerdown", launcher.element, 100, 100), up = event("pointerup", launcher.element, 100, 100);
    expect(picker.pointer(down)).toBe(false); menu.handlePointer(down); menu.handlePointer(up);
    expect(picker.session).toBeNull(); expect(menu.isOpen).toBe(true); expect(view.widthSession).toBe(edit); expect(edit.valid).toBe(true);
    menu.handlePointer(down); menu.handlePointer(up); expect(picker.session.parent).toBe(parent); expect(picker.session.edit).toBe(edit);
    expect(picker.pointer(event("pointerdown", menu.controls[0].thumb))).toBe(false);
    expect(picker.session).toBeNull(); expect(menu.isOpen).toBe(true); expect(view.widthSession).toBe(edit);
  });
  test("mixed opening remains mixed and color groups are hittable throughout bounding box", () => {
    const { view, picker, a, b, event } = setup(); picker.close(); view.engine.setStrokeColor([a.id], "#ff0000");
    picker.openInk(view.widthSession, view.alternativeMenu.menuEl); expect(picker.mixed).toBe(true); picker.setMode("hex"); expect(b.color).toBeUndefined();
    picker.action("role:cyan"); picker.close(); view.alternativeMenu.close(); view.renderAll();
    const point = event("pointerdown", view.svg, 40, 72), candidates = view.strokeLinks.editCandidates(point);
    expect(candidates.some(item => item.scope.facets.some(f => f.kind === "color"))).toBe(true);
    const data = view.getViewData(); view.onPointerDown(point); view.onPointerEnd(event("pointerup", view.svg, 40, 72));
    view.onPointerDown(point); view.onPointerEnd(event("pointerup", view.svg, 40, 72)); expect(view.strokeLinks.menu).not.toBeNull(); expect(view.getViewData()).toBe(data);
  });
  test("outside holds and raw excursions never confirm fields, and another pointer cannot steal the contact", () => {
    for (const reason of ["hold", "raw", "cancel", "lost"]) {
      const { view, picker, menu, a, event, saves, advance } = setup(); picker.setMode("hex");
      picker.inputs.hex.value = "#abc"; picker.input("hex");
      picker.pointer(event("pointerdown", view.svg, 700, 700));
      let swallowed = 0;
      expect(picker.pointer(event("pointerdown", view.svg, 50, 50, { pointerId: 2, stopImmediatePropagation() { swallowed++; } }))).toBe(true);
      expect(swallowed).toBe(1); expect(picker.press.id).toBe(1);
      if (reason === "hold") advance(251);
      if (reason === "raw") picker.pointer(event("pointerrawupdate", view.svg, 700, 700, { getCoalescedEvents: () => [{ clientX: 720, clientY: 700 }] }));
      picker.pointer(event(reason === "cancel" ? "pointercancel" : reason === "lost" ? "lostpointercapture" : "pointerup", view.svg, 700, 700));
      expect(a.color).toBeUndefined(); expect(saves()).toBe(0); expect(menu.isOpen).toBe(true); expect(view.widthSession.valid).toBe(true);
      if (picker.session) expect(picker.draft).toBeUndefined();
    }
  });
  test("mode focus transfer preserves a draft; compact back restores parent and frozen scope", () => {
    const { view, picker, menu, a, saves } = setup(); picker.setMode("hex");
    picker.inputs.hex.focus(); picker.inputs.hex.value = "#abc"; picker.input("hex");
    picker.setMode("theme");
    expect(picker.doc.activeElement).toBe(picker.switch); expect(picker.draft).toBe("#aabbcc"); expect(saves()).toBe(0);
    picker.setMode("hex"); expect(picker.inputs.hex.value).toBe("#abc"); expect(a.color).toBeUndefined();
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 340, bottom: 500 }); picker.alignToParent();
    expect(menu.menuEl.style.visibility).toBe("hidden"); expect(picker.back.hidden).toBe(false);
    picker.cancel(); picker.action("back"); expect(menu.menuEl.style.visibility).toBe(""); expect(menu.isOpen).toBe(true);
    expect(view.widthSession.valid).toBe(true); expect(saves()).toBe(0);
  });
  test("theme notifications coalesce, ignore unchanged colors and never save; native field Undo stays local", () => {
    const { view, picker, tick, saves } = setup();
    const before = view.getViewData(), count = view.engine.history.undoCount; let renders = 0;
    const render = view.renderAll.bind(view); view.renderAll = () => { renders++; render(); };
    view.requestThemeRefresh(); view.requestThemeRefresh(); tick(); expect(renders).toBe(1);
    view.requestThemeRefresh(); tick(); expect(renders).toBe(1);
    expect(view.getViewData()).toBe(before); expect(saves()).toBe(0); expect(view.engine.history.undoCount).toBe(count);
    const key = { code: "KeyZ", ctrlKey: true, preventDefault() { throw new Error("native field Undo was prevented"); }, stopPropagation() {} };
    expect(picker.keyDown({ ...key, target: picker.inputs.hex })).toBe(true); expect(picker.session).not.toBeNull();
    expect(picker.keyDown({ ...key, target: picker.switch })).toBe(false); expect(picker.session).toBeNull();
  });
});

describe("Markdown embeds on the canvas", () => {
  test("comment-owned Markdown pages retire on hiding and reappear with half-opacity frames without changing document data", async () => {
    const { view, frame, idle } = setup(); frame.comment = true;
    const embed = view.engine.embeds.attach(frame.id, "Source");
    view.engine.embeds.setFold(embed.id, { x: 140, y: 120, width: 160, height: 60 }, { x: 80, y: 80, width: 360, height: 240 });
    view.renderAll(); await idle(); expect(view.markdownEmbeds.items.has(embed.id)).toBe(false);
    const before = view.getViewData(), history = view.engine.history.undoCount;
    view.toggleComments(); await idle(); const item = view.markdownEmbeds.items.get(embed.id);
    expect(item.frame.style.opacity).toBe("0.5"); expect(view.markdownEmbeds.enterReading(embed.id)).toBe(true);
    view.toggleComments(); await idle(); expect(view.markdownEmbeds.items.has(embed.id)).toBe(false); expect(item.group.parentNode).toBeNull();
    view.toggleComments(); await idle(); expect(view.markdownEmbeds.items.get(embed.id).frame.style.opacity).toBe("0.5");
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(history);
  });
  test("archived comments stay out of the HUD until restoration and keep color and half-opacity in restoration previews", async () => {
    const { view, frame, ink, idle } = setup(); ink.comment = true; ink.color = "#13579b";
    const embed = view.engine.embeds.attach(frame.id, "Source"), reserve = view.engine.reserves.all[0]; view.renderAll(); await idle();
    expect(view.engine.getContentStrokes().some(stroke => stroke.comment)).toBe(false);
    const panel = view.reservePanel; panel.open({ reserveId: reserve.id });
    const previewPaths = () => panel.previewLayer.children[1].children;
    expect(previewPaths()).toHaveLength(0); panel.close(); view.toggleComments(); panel.open({ reserveId: reserve.id });
    expect(previewPaths()).toHaveLength(1); expect(previewPaths()[0].getAttribute("opacity")).toBe("0.5");
    expect(previewPaths()[0].getAttribute("stroke")).toBe("#13579b");
    panel.action("restore"); expect(view.engine.embeds.get(embed.id)).toBeNull();
    expect(view.engine.getContentStrokes().find(stroke => stroke.id === ink.id)).toMatchObject({ comment: true, color: "#13579b" });
    expect(view.strokePaths.get(ink.id).style.opacity).toBe("0.5");
    view.engine.undo(); view.renderAll(); expect(view.engine.getContentStrokes().some(stroke => stroke.comment)).toBe(false);
    view.engine.redo(); view.renderAll(); expect(view.strokePaths.get(ink.id).style.opacity).toBe("0.5");
  });
  test("initial menu cleanup tolerates controllers that have not been constructed", () => {
    const { view } = harness(); view.colorPicker = { close() { throw new Error("inactive panel closed"); } };
    expect(() => view.closeAlternativePanels()).not.toThrow();
    const parent = new Element(), closed = []; view.alternativeMenu = { menuEl: parent };
    view.embedPicker = { session: { parent }, close: () => closed.push("embed") };
    view.closeAlternativePanels(); expect(closed).toEqual(["embed"]);
  });
  test("complex frames keep six root rows and preserve their panel across toggle, replacement, detach and reserve navigation", async () => {
    const { view, frame, idle, document, saves } = setup(), id = `rectangle:${frame.id}`;
    const analysis = view.engine.reserves.analyze(frame.id), embed = view.engine.embeds.attach(frame.id, "Source#Section", { analysis });
    view.engine.embeds.setFold(embed.id, { x: 100, y: 100, width: 180, height: 50 }, { x: 60, y: 60, width: 360, height: 240 });
    const card = view.engine.flashcards.create(frame.id); view.engine.setCallout(frame.id, { color: { kind: "theme", role: "yellow" } }); view.renderAll(); await idle();
    const cards = view.flashcards; cards.openMenu(card.id); const menu = cards.menu, shell = menu.shell, before = view.getViewData(), undo = view.engine.history.undoCount;
    expect(menu.buttons.map(row => row.action)).toEqual(["read", "toggle", "embed-menu", "card-menu", "callout", "reserves"]);
    expect(menu.buttons[0].element.disabled).toBe(true); expect(shell.subtitle.textContent).toBe("Source · Section");
    view.app.workspace.activeLeaf = view.leaf;
    view.onKeyDown({ code: "Space", target: menu.buttons[1].element, isComposing: true, preventDefault() { throw Error("IME was prevented"); } });
    expect(cards.menu === menu).toBe(true); expect(view.spaceHeld).toBe(false);
    cards.action("card-menu", card.id); cards.action("toggle", card.id);
    expect(cards.menu === menu).toBe(true); expect(shell.page).toBe("card"); expect(menu.buttons[0].label).toBe("Скрыть ответ");
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(0);
    shell.back(); expect(document.activeElement === menu.buttons.find(row => row.action === "card-menu").element).toBe(true);
    shell.body.scrollTop = 31; cards.action("embed-menu", card.id);
    expect(menu.buttons.map(row => row.action)).toEqual(["edit-source", "embed", "fold", "unfold", "remove-embed"]);
    expect(menu.buttons.find(row => row.action === "remove-embed").description).toContain("размером с плашку");
    cards.action("embed", card.id, true); await idle(); expect(view.embedPicker.session.parent === menu.element).toBe(true);
    view.embedPicker.close(false); expect(shell.page).toBe("embed"); expect(document.activeElement === menu.buttons.find(row => row.action === "embed").element).toBe(true);
    shell.back(); expect(shell.body.scrollTop).toBe(31); view.strokeLinks.navigation.reserve = () => {}; cards.action("reserves", card.id);
    const panel = view.reservePanel; expect(panel.navigation.querySelectorAll("strong")[0].textContent).toBe("Резервы рамки");
    panel.select(view.engine.reserves.all[0].id);
    const modes = panel.list.querySelectorAll("button").filter(button => ["replace", "beside"].includes(button.dataset.action));
    expect(modes.map(button => button.textContent)).toEqual(["Вместо встраивания", "Рядом с рамкой"]);
    expect(modes.map(button => button.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
    expect(panel.footer.querySelectorAll("button").map(button => button.dataset.action)).toEqual(["restore", "delete"]);
    panel.action("delete"); expect(panel.footer.querySelectorAll("button").map(button => button.dataset.action)).toEqual(["confirm-delete", "replace"]);
    panel.action("replace"); panel.action("back"); expect(cards.menu === menu).toBe(true); expect(document.activeElement === menu.buttons.find(row => row.action === "reserves").element).toBe(true);
    cards.action("card-menu", card.id); cards.action("remove", card.id);
    expect(cards.menu === menu).toBe(true); expect(menu.id).toBe(id); expect(shell.page).toBe("root"); expect(view.engine.getContentStrokes().find(stroke => stroke.id === frame.id).callout).toBeDefined(); expect(view.engine.embeds.get(embed.id)).not.toBeNull();
  });
  test("resizing a frame keeps its embed page and editor, and restores the parent after a compact reserve panel", async () => {
    const { view, frame, idle, saves } = setup(); view.engine.embeds.attach(frame.id, "Source", { analysis: view.engine.reserves.analyze(frame.id) }); view.renderAll();
    const cards = view.flashcards, id = `rectangle:${frame.id}`; cards.openMenu(id); cards.action("embed-menu", id); cards.action("embed", id); await idle();
    const menu = cards.menu, session = view.embedPicker.session, before = view.getViewData(), undo = view.engine.history.undoCount;
    menu.element.getBoundingClientRect = () => { const left = parseFloat(menu.element.style.left) || 0, top = parseFloat(menu.element.style.top) || 0, width = parseFloat(menu.element.style.width) || 296; return { left, top, right: left + width, bottom: top + 180, width, height: 180 }; };
    const resize = (width, height) => { view.scrollEl.clientWidth = width; view.scrollEl.clientHeight = height; view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: height, width, height }); view.onViewportResize(); };
    resize(240, 220); expect(cards.menu === menu).toBe(true); expect(menu.shell.page).toBe("embed"); expect(view.embedPicker.session === session).toBe(true); expect(menu.element.style.visibility).toBe("hidden");
    view.embedPicker.close(false); menu.shell.back(); cards.action("reserves", id);
    const panel = view.reservePanel; expect(panel.element.classList.contains("is-short")).toBe(true); expect(panel.scroller(panel.footer)).toBe(panel.element);
    resize(900, 700); expect(cards.menu === menu).toBe(true); expect(panel.element.classList.contains("is-short")).toBe(false); expect(menu.element.style.visibility).toBe("");
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(0);
  });
  test("embed and reserve surfaces share one entrance per open and retire animation state on back, reopen, reduced motion and destroy", async () => {
    const { view, frame, document, idle, advance, timers, saves } = setup(), listeners = new Set();
    view.reservePanel.destroy();
    view.motionQuery = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
    const panel = view.reservePanel = new (require("../src/content-reserves/panel").ContentReservePanel)(view);
    const animations = recordAnimations(document, "createElement"), picker = view.embedPicker, before = view.getViewData(), undo = view.engine.history.undoCount;
    picker.open(frame.id); const embedElement = picker.element, embedEntry = animations.find(animation => animation.element === embedElement);
    expect(animations.filter(animation => animation.element === embedElement)).toHaveLength(1);
    expect(embedEntry.options.duration).toBe(160); expect(embedEntry.keyframes[0].translate).toBe("0 7px");
    await picker.choose("Source"); await idle(); picker.catalog(); picker.alignToParent();
    expect(animations.filter(animation => animation.element === embedElement)).toHaveLength(1);
    picker.close(false); expect(embedEntry.cancelled).toBe(true); advance(250);
    panel.open({ strokeId: frame.id }); const first = panel.element, entry = animations.at(-1);
    expect(entry.keyframes).toEqual(embedEntry.keyframes); expect(entry.options).toEqual(embedEntry.options);
    panel.position(); panel.renderList(); expect(animations.at(-1)).toBe(entry);
    panel.close(false); const exit = animations.at(-1);
    expect(entry.cancelled).toBe(true); expect(exit.options.duration).toBe(120); expect(first.inert).toBe(true); expect(first.getAttribute("role")).toBeNull();
    panel.open({ strokeId: frame.id }); expect(exit.cancelled).toBe(true); expect(first.parentNode).toBeNull();
    const secondEntry = animations.at(-1); view.motionQuery.matches = true; for (const listener of [...listeners]) listener();
    expect(secondEntry.cancelled).toBe(true); expect(panel.exits.size).toBe(0); expect(timers.size).toBe(0);
    panel.close(false); const count = animations.length; panel.open({ strokeId: frame.id }); expect(animations).toHaveLength(count);
    panel.destroy(); expect(listeners.size).toBe(0); expect(timers.size).toBe(0);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves()).toBe(0);
  });
  test("a live frame-label refresh keeps its color editor aligned when the root grows near a pane edge", async () => {
    const h = setup(), { view, frame, idle } = h, picker = h.attachColors();
    view.engine.embeds.attach(frame.id, "Source", { analysis: view.engine.reserves.analyze(frame.id) });
    const card = view.engine.flashcards.create(frame.id); view.renderAll(); await idle();
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 700, width: 900, height: 700 });
    const cards = view.flashcards; cards.openMenu(card.id); const menu = cards.menu;
    menu.element.getBoundingClientRect = () => {
      const left = parseFloat(menu.element.style.left) || 0, top = parseFloat(menu.element.style.top) || 0,
        height = menu.buttons.find(row => row.action === "callout").description ? 432 : 400;
      return { left, top, right: left + 296, bottom: top + height, width: 296, height };
    };
    menu.shell.anchor = { right: 100, bottom: 500 }; cards.positionMenu(); cards.action("callout", card.id);
    picker.lower.getBoundingClientRect = () => ({ height: 340 }); picker.alignToParent();
    const session = picker.session, parentTop = parseFloat(menu.element.style.top), childTop = parseFloat(picker.element.style.top);
    picker.action("role:red");
    expect(cards.menu).toBe(menu); expect(picker.session).toBe(session);
    const shift = parseFloat(menu.element.style.top) - parentTop; expect(shift).toBe(-32);
    expect(parseFloat(picker.element.style.top) - childTop).toBe(shift);
  });
  function setup({ IntersectionObserver } = {}) {
    const h = harness(), { view, document: doc } = h; h.attachFlashcards();
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 1000, width: 800, height: 1000 });
    doc.createElement = tag => { const element = new Element(); element.ownerDocument = doc; element.tagName = tag.toUpperCase(); element.value = ""; return element; };
    let text = "# Section\nContent\n## Nested\nDetails\n# Other\nEnd", saves = 0, closed = 0;
    const file = { path: "Notes/Source.md", basename: "Source", extension: "md", stat: { mtime: 1, size: 100 } }, listeners = [];
    const on = (name, callback) => { const ref = { name, callback }; listeners.push(ref); return ref; }, offref = ref => listeners.splice(listeners.indexOf(ref), 1);
    view.app = { vault: { on, offref, getFiles: () => [file], cachedRead: async () => text, getAbstractFileByPath: path => path === file.path ? file : null },
      metadataCache: { on, offref, getFileCache: () => ({}), getFirstLinkpathDest: link => ["Source", file.path].includes(link) ? file : null, fileToLinktext: () => "Source" },
      workspace: { openLinkText: (...args) => opened.push(args), setActiveLeaf() {} } };
    const opened = []; view.file = { path: "Drawing.gph" }; view.saveNow = () => { saves++; };
    view.createMarkdownPreview = () => ({ render: async (value, element, sourcePath) => { element.textContent = value; element.sourcePath = sourcePath; }, close() { closed++; } });
    const svg = (tag, attrs = {}) => { const element = doc.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value); return element; };
    if (IntersectionObserver) doc.defaultView.IntersectionObserver = IntersectionObserver;
    view.markdownEmbeds = new (require("../src/markdown-embeds/renderer").MarkdownEmbedRenderer)(view, svg);
    view.embedPicker = new (require("../src/markdown-embeds/picker").MarkdownEmbedPicker)(view);
    view.reservePanel = new (require("../src/content-reserves/panel").ContentReservePanel)(view);
    const { createStroke } = require("../engine/geometry"), frame = createStroke([{ x: 100, y: 100 }, { x: 400, y: 100 }, { x: 400, y: 300 }, { x: 100, y: 300 }, { x: 100, y: 100 }], { id: "embed-frame" });
    frame.primitive = "rectangle"; view.engine.document.addWetStroke(frame);
    const ink = createStroke([{ x: 150, y: 150 }, { x: 200, y: 170 }], { id: "reserved-ink", preserveInk: true }); view.engine.document.addWetStroke(ink); view.renderAll();
    const pen = (type, target, x = 10, y = 10, extra = {}) => ({ ...h.event(x, y, type), pointerType: "pen", target, stopImmediatePropagation() {}, stopPropagation() {}, ...extra });
    const idle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
    return { ...h, frame, ink, file, opened, pen, idle, saves: () => saves, closed: () => closed, change: value => { text = value; file.stat.mtime++; view.markdownEmbeds.invalidateSource(); } };
  }
  test("spacing carries Markdown surfaces and owned reserves through pressure preview, direction change, render, cancel and commit", async () => {
    for (const end of ["pointercancel","pointerup"]) {
      const {view,frame,ink,event,tick,idle}=setup(),embed=view.engine.embeds.attach(frame.id,"Source");view.renderAll();await idle();
      const renderer=view.markdownEmbeds,item=renderer.items.get(embed.id),before=view.getViewData(),count=view.engine.history.undoCount;
      const {host}=item,content=item.content;view.activateTool("spacing");
      // Emulate the pen/Pie arbitration state as well as actual SVG contact.
      view.onPointerDown({...event(50,50,"pointerdown"),pointerType:"pen"});view.drawing=true;view.activePointerId=1;view.pressMode="tool";
      view.onPointerMove(event(110,50));tick();expect(item.polygon[0].x).toBe(160);expect(item.polygon[0].y).toBe(100);
      view.renderAll();expect(renderer.items.get(embed.id)).toBe(item);expect(item.polygon[0].x).toBe(160);expect(item.host).toBe(host);expect(item.content).toBe(content);
      view.onPointerMove(event(50,130));tick();expect(item.polygon[0].x).toBe(100);expect(item.polygon[0].y).toBe(180);
      expect(view.getViewData()).toBe(before);expect(view.engine.reserves.all[0].wetStrokes[0].bbox.minX).toBe(ink.bbox.minX);
      view.onPointerEnd(event(50,150,end));
      expect(item.polygon[0].x).toBe(100);expect(item.polygon[0].y).toBe(end==="pointerup"?200:100);
      expect(view.engine.reserves.all[0].wetStrokes[0].bbox.minY).toBe(end==="pointerup"?250:150);
      expect(view.engine.history.undoCount).toBe(count+(end==="pointerup"?1:0));
      if(end==="pointercancel"){expect(view.getViewData()).toBe(before);view.toolHost.deactivate();}
      else expect(view.toolHost.mode).toBeNull();
    }
  });
  function scroller(element, { width = 300, height = 160, totalWidth = 2000, totalHeight = 2000, round = false } = {}) {
    let left = element.scrollLeft, top = element.scrollTop;
    Object.assign(element, { clientWidth: width, clientHeight: height, scrollWidth: totalWidth, scrollHeight: totalHeight }); element.style.overflow = "auto";
    const clamp = (value, max) => Math.max(0, Math.min(max, round ? Math.round(value) : value));
    Object.defineProperty(element, "scrollLeft", { get: () => left, set: value => { left = clamp(value, totalWidth - width); }, configurable: true });
    Object.defineProperty(element, "scrollTop", { get: () => top, set: value => { top = clamp(value, totalHeight - height); }, configurable: true });
    return element;
  }
  function addEmbedFrame(h, id, x, y = 100) {
    const { createStroke } = require("../engine/geometry"), frame = createStroke([
      { x, y }, { x: x + 300, y }, { x: x + 300, y: y + 200 }, { x, y: y + 200 }, { x, y }
    ], { id });
    frame.primitive = "rectangle"; h.view.engine.document.addWetStroke(frame); return frame;
  }
  function selectionText(h, item, value = "zero alpha beta gamma delta end ".repeat(150)) {
    const doc = h.document, node = doc.createElement("span"), ranges = [], selection = { anchorNode: null, focusNode: null,
      get rangeCount() { return this.anchorNode && this.focusNode ? 1 : 0; },
      get isCollapsed() { return this.anchorNode === this.focusNode && this.anchorOffset === this.focusOffset; },
      getRangeAt() { return { getClientRects: () => {
        if (this.anchorNode !== node || this.focusNode !== node) return [];
        const start = Math.min(this.anchorOffset, this.focusOffset), end = Math.max(this.anchorOffset, this.focusOffset), rects = [];
        for (let offset = start; offset < end;) {
          const next = Math.min(end, (Math.floor(offset / 32) + 1) * 32), left = (offset % 32 * 10 - item.content.scrollLeft) * scale(),
            top = (Math.floor(offset / 32) * 20 - item.content.scrollTop) * scale(), width = (next - offset) * 10 * scale(), height = 16 * scale();
          rects.push({ left, right: left + width, top: top + 2 * scale(), bottom: top + 18 * scale(), width, height }); offset = next;
        }
        return rects;
      } }; },
      setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset) {
        Object.assign(this, { anchorNode, anchorOffset, focusNode, focusOffset }); ranges.push([anchorNode, anchorOffset, focusNode, focusOffset]);
      }, removeAllRanges() { this.anchorNode = this.focusNode = null; }
    };
    node.nodeType = 3; node.data = value; item.content.appendChild(node); node.parentElement = item.content;
    doc.getSelection = () => selection;
    const scale = () => h.view.zoom * item.textBox.scale;
    item.content.getBoundingClientRect = () => ({ left: 0, top: 0, right: item.content.clientWidth * scale(), bottom: item.content.clientHeight * scale() });
    doc.caretPositionFromPoint = (x, y) => ({ offsetNode: node, offset: Math.max(0, Math.min(value.length,
      Math.floor((y / scale() + item.content.scrollTop) / 20) * 32 + Math.round((x / scale() + item.content.scrollLeft) / 10))) });
    doc.createRange = () => ({ setStart(node, offset) { this.offset = offset; }, setEnd() {}, getClientRects() {
      const left = (this.offset % 32 * 10 - item.content.scrollLeft) * scale(), top = (Math.floor(this.offset / 32) * 20 - item.content.scrollTop) * scale();
      return [{ left, right: left + 10 * scale(), top: top + 2 * scale(), bottom: top + 18 * scale() }];
    } });
    return { node, ranges, selection, scale };
  }
  test("fold setup previews both stages, resizes edges independently, clamps expanded movement, and commits only once", async () => {
    const h = setup(), { view, frame, idle, pen, saves } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    view.app.workspace.activeLeaf = view.leaf;
    view.foldEditor = new (require("../src/markdown-embeds/fold-editor").FoldEditor)(view);
    const editor = view.foldEditor, before = view.getViewData(), count = view.engine.history.undoCount;
    expect(editor.open(embed.id)).toBe(true); expect(editor.layer.children).toHaveLength(9);
    expect(editor.controls.children).toEqual([editor.confirm, editor.back, editor.cancel]);
    expect(editor.controls.querySelectorAll(".graphite-fold-hint")).toHaveLength(0);
    expect(view.markdownEmbeds.items.get(embed.id).group.parentNode).toBe(view.markdownEmbeds.foregroundLayer);
    expect(view.markdownEmbeds.items.get(embed.id).foldCaption.textContent).toBe("Source.md");
    const start = { ...editor.session.collapsed }, x = start.x + start.width, y = start.y + start.height / 2;
    view.onPointerDown(pen("pointerdown", view.svg, x, y)); view.onPointerMove(pen("pointermove", view.svg, x + 60, y + 100)); view.onPointerEnd(pen("pointerup", view.svg, x + 60, y + 100));
    expect(editor.session.collapsed.width).toBe(start.width + 60); expect(editor.session.collapsed.height).toBe(start.height);
    expect(view.getViewData()).toBe(before); expect(view.drawing).toBe(false); expect(editor.accept()).toBe(true);
    expect(editor.session.stage).toBe("expanded"); expect(editor.layer.children).toHaveLength(10);
    const expanded = { ...editor.session.expanded }, middle = { x: expanded.x + expanded.width / 2, y: expanded.y + expanded.height / 2 };
    editor.pointer(pen("pointerdown", view.svg, middle.x, middle.y)); editor.pointer(pen("pointermove", view.svg, middle.x + 1000, middle.y + 1000)); editor.pointer(pen("pointerup", view.svg, middle.x + 1000, middle.y + 1000));
    expect(require("../engine/markdown-fold").containsRect(editor.session.expanded, editor.session.collapsed)).toBe(true);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
    expect(editor.accept()).toBe(true); expect(editor.session).toBeNull(); expect(view.engine.history.undoCount).toBe(count + 1); expect(saves()).toBe(1);
    expect(view.engine.embeds.get(embed.id).fold).toBeTruthy(); expect(view.markdownEmbeds.items.get(embed.id).host.classList.contains("is-folded")).toBe(true);
  });
  test("fold cancellation, lost capture, invalidated source geometry and blur keep previews out of document history", async () => {
    for (const reason of ["escape", "blur", "changed", "cancel"]) {
      const { view, frame, idle, pen, saves } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      view.app.workspace.activeLeaf = view.leaf; view.foldEditor = new (require("../src/markdown-embeds/fold-editor").FoldEditor)(view);
      const editor = view.foldEditor, before = view.getViewData(), count = view.engine.history.undoCount; editor.open(embed.id);
      const original = { ...editor.session.collapsed };
      editor.pointer(pen("pointerdown", view.svg, original.x + 40, original.y + 20)); editor.pointer(pen("pointermove", view.svg, original.x + 100, original.y + 80));
      editor.pointer(pen("lostpointercapture", view.svg)); expect(editor.session.collapsed).toEqual(original); expect(editor.gesture).toBeNull();
      editor.accept();
      if (reason === "escape") view.onKeyDown({ code: "Escape", target: view.scrollEl, preventDefault() {}, stopPropagation() {} });
      else if (reason === "blur") view.onWindowBlur();
      else if (reason === "changed") { const current = view.engine.embeds.get(embed.id); current.layout = { ...current.layout, width: 350 }; editor.refresh(); }
      else editor.close();
      expect(editor.session).toBeNull(); expect(view.markdownEmbeds.foldPreview).toBeNull(); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
      if (reason !== "changed") expect(view.getViewData()).toBe(before);
    }
  });
  test("folded pages open explicitly, animate from their anchor, remain transient, and expose reconfigure/revert menu actions", async () => {
    const h = setup(), { view, frame, idle, document, tick } = h, other = addEmbedFrame(h, "other-fold", 500);
    const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source"));
    for (let i = 0; i < embeds.length; i++) view.engine.embeds.setFold(embeds[i].id, { x: 100 + i * 400, y: 100, width: 160, height: 50 }, { x: 60 + i * 400, y: 60, width: 320, height: 240 });
    view.renderAll(); await idle(); const r = view.markdownEmbeds, item = r.items.get(embeds[0].id), second = r.items.get(embeds[1].id), before = view.getViewData(), count = view.engine.history.undoCount;
    const motions = []; item.group.animate = (frames, options) => { const motion = { frames, options, cancel() {} }; motions.push(motion); return motion; };
    expect(r.enterReading(embeds[0].id)).toBe(true); expect(item.textBox.width).toBe(320); expect(item.textBox.scale).toBe(1);
    expect(r.isReading(second)).toBe(false); expect(second.host.classList.contains("is-folded")).toBe(true);
    expect(motions[0].frames[0].transform).toContain("matrix(0.5,0,0,");
    scroller(item.content); item.content.scrollTop = 100; r.exitReading(); tick(400);
    expect(item.textBox.width).toBe(160); expect(item.content.scrollTop).toBe(0); expect(motions).toHaveLength(2);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count);
    view.flashcards.openMenu(`rectangle:${frame.id}`);
    view.flashcards.action("embed-menu", `rectangle:${frame.id}`);
    expect(view.flashcards.menu.buttons.find(b => b.action === "fold").label).toBe("Изменить размеры");
    expect(view.flashcards.menu.buttons.find(b => b.action === "unfold").label).toBe("Сделать обычным");
    view.flashcards.action("unfold", `rectangle:${frame.id}`); expect(view.engine.embeds.get(embeds[0].id).fold).toBeUndefined();
    expect(view.engine.embeds.owner(view.engine.embeds.get(embeds[0].id)).bbox).toEqual(frame.bbox);
  });
  test("folded layout and scroll units stay readable at every zoom, reduced motion skips transitions, and flashcard concealment blocks opening", async () => {
    const { view, frame, idle, pen } = setup(), embed = view.engine.embeds.attach(frame.id, "Source");
    view.engine.embeds.setFold(embed.id, { x: 140, y: 120, width: 160, height: 60 }, { x: 80, y: 80, width: 360, height: 260 });
    view.motionQuery = { matches: true }; view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id), before = view.getViewData();
    item.group.animate = () => { throw Error("reduced motion started an animation"); };
    for (const zoom of [.25, 1, 4]) {
      view.zoom = zoom; r.updateResolution(); expect(r.enterReading(embed.id)).toBe(true);
      const matrix = item.foreign.getAttribute("transform").slice(7,-1).split(" ").map(Number);
      expect(Number(item.foreign.getAttribute("width")) * matrix[0]).toBe(360); expect(item.textBox.scale).toBe(1); expect(item.foldMotion).toBeNull();
      scroller(item.content); r.pointer(pen("pointerdown", item.content, 220*zoom, 180*zoom));
      r.pointer(pen("pointermove", item.content, 220*zoom - 20, 180*zoom - 30));
      r.pointer(pen("pointerup", item.content, 220*zoom - 20, 180*zoom - 30));
      expect(item.content.scrollTop).toBeCloseTo(30/zoom, 8); r.exitReading(); expect(item.content.scrollTop).toBe(0);
    }
    const card = view.engine.flashcards.create(frame.id); view.renderAll();
    expect(item.host.getAttribute("aria-hidden")).toBe("true"); expect(item.host.inert).toBe(true); expect(r.enterReading(embed.id)).toBe(false);
    view.flashcards.revealed.add(card.id); view.flashcards.transitions.clear(); r.syncVisibility(); expect(r.enterReading(embed.id)).toBe(true);
    view.flashcards.revealed.delete(card.id); r.syncVisibility();
    expect(r.reading).toBeNull(); expect(item.foldOpen).toBe(false); expect(item.host.inert).toBe(true); expect(item.group.getAttribute("mask")).toContain("graphite-embed-mask");
    expect(item.foldGhost).toBeNull();
  });
  test("reading pages sit above canvas content, keep live DOM when raised, and return to the passive layer on exit", async () => {
    const h = setup(), { view, frame, idle, document } = h, other = addEmbedFrame(h, "overlap-frame", 260);
    const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source")); view.renderAll(); await idle();
    const r = view.markdownEmbeds, [first, second] = embeds.map(embed => r.items.get(embed.id)), before = view.getViewData(), count = view.engine.history.undoCount;
    const page = first.content.firstChild, title = first.sourceTitle;
    scroller(first.content); const nested = document.createElement("pre"); scroller(nested); first.content.appendChild(nested);
    expect(r.enterReading(embeds[0].id)).toBe(true);
    const layers = [...view.svg.children], front = layers.indexOf(r.foregroundLayer);
    for (const layer of [view.nodeGroup, view.wetGroup, view.activeGroup, view.flashcards.renderer.layer]) expect(front).toBeGreaterThan(layers.indexOf(layer));
    expect(front).toBeLessThan(layers.indexOf(view.toolGroup));
    expect([...r.foregroundLayer.children]).toEqual([second.group, first.group]);
    for (const item of [first, second]) {
      expect(item.paper.parentNode).toBe(item.group); expect(item.group.firstChild).toBe(item.paper);
      expect(item.group.children.at(-1)).toBe(item.frame); expect(item.paper.style.display).toBe("");
      expect(item.paper.style.fill).toBe("var(--background-primary)");
      expect(view.strokePaths.get(item.owner.id).classList.contains("graphite-embed-owner")).toBe(true);
    }
    first.content.scrollTop = 150; first.content.scrollLeft = 70; nested.scrollTop = 90; nested.scrollLeft = 110;
    expect(r.enterReading(embeds[1].id)).toBe(true); expect(r.enterReading(embeds[0].id)).toBe(true);
    expect(first.content.firstChild).toBe(page); expect(first.sourceTitle).toBe(title);
    expect([first.content.scrollTop, first.content.scrollLeft, nested.scrollTop, nested.scrollLeft]).toEqual([150, 70, 90, 110]);
    expect(document.activeElement).toBe(first.content); expect(r.reading.id).toBe(embeds[0].id);
    view.renderAll(); expect([...r.foregroundLayer.children]).toEqual([second.group, first.group]);
    r.exitReading({ smooth: false }); expect(r.foregroundLayer.children).toHaveLength(0);
    expect(first.group.parentNode).toBe(r.layer); expect(second.group.parentNode).toBe(r.layer);
    expect(first.frame).toBeNull(); expect(first.paper).toBeNull(); expect(second.frame).toBeNull();
    expect(view.strokePaths.get(frame.id).classList.contains("graphite-embed-owner")).toBe(false);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(view.dirty).toBe(false);
    r.destroy(); expect(r.foregroundLayer.parentNode).toBeNull();
  });
  test("single interactions on exposed rear pages raise their paper and frame, matching geometric hits, focus and scrolling to visual order", async () => {
    for (const folded of [false, true]) for (const pointerType of ["pen", "mouse", "touch"]) {
      const h = setup(), { view, frame, idle, pen, advance, document, saves } = h, other = addEmbedFrame(h, "rear-page", 260);
      const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source"));
      if (folded) for (let n = 0; n < 2; n++) view.engine.embeds.setFold(embeds[n].id,
        { x: 120 + 300*n, y: 120, width: 160, height: 50 }, { x: 60 + 200*n, y: 60, width: 360, height: 260 });
      view.renderAll(); await idle(); const r = view.markdownEmbeds, items = embeds.map(embed => r.items.get(embed.id));
      r.enterReading(embeds[0].id); if (folded) r.enterReading(embeds[1].id);
      items.forEach(item => scroller(item.content)); view.smoothScroll = false;
      const before = view.getViewData(), count = view.engine.history.undoCount;
      const tap = (item, x) => { r.pointer(pen("pointerdown", item.content, x, 160, { pointerType })); r.pointer(pen("pointerup", item.content, x, 160, { pointerType })); };
      for (const index of [0, 1, 0, 1]) {
        const item = items[index], x = index ? 520 : 150;
        tap(item, x);
        expect([...r.foregroundLayer.children].at(-1)).toBe(item.group); expect(r.reading.id).toBe(item.embed.id); expect(document.activeElement).toBe(item.content);
        expect(item.group.children.at(-1)).toBe(item.frame); expect(item.group.firstChild).toBe(item.paper); expect(item.paper.style.display).toBe("");
        expect(r.tapItem(pen("pointerdown", view.svg, 320, 160, { pointerType }))).toBe(item);
        r.pointer(pen("pointerdown", view.svg, 320, 160, { pointerType })); expect(r.pointerContact.embedId).toBe(item.embed.id);
        r.pointer(pen("pointermove", view.svg, 320, 130, { pointerType })); r.pointer(pen("pointerup", view.svg, 320, 130, { pointerType }));
        expect(item.content.scrollTop).toBeGreaterThan(0); view.renderAll(); expect([...r.foregroundLayer.children].at(-1)).toBe(item.group);
        advance(400);
      }
      expect(items.every(item => r.isReading(item))).toBe(true); expect(view.getViewData()).toBe(before);
      expect(view.engine.history.undoCount).toBe(count); expect(view.dirty).toBe(false); expect(saves()).toBe(0); expect(view.drawing).toBe(false);
      r.exitReading({ smooth: false });
    }
  });
  test("cancelled, long, drifting, secondary, link and scrollbar contacts cannot collapse an expanded reading page", async () => {
    for (const reason of ["cancel", "lost", "long", "raw", "secondary", "middle", "bar", "link"]) {
      const h = setup(), { view, frame, idle, pen, advance, opened, document } = h, other = addEmbedFrame(h, "front-page", 260);
      const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source"));
      for (let n = 0; n < embeds.length; n++) view.engine.embeds.setFold(embeds[n].id, { x: 120 + n*300, y: 120, width: 160, height: 50 }, { x: 60 + n*200, y: 60, width: 360, height: 260 });
      view.renderAll(); await idle();
      const r = view.markdownEmbeds, [rear, front] = embeds.map(embed => r.items.get(embed.id)); r.enterReading(embeds[0].id); r.enterReading(embeds[1].id);
      const target = reason === "link" ? rear.content.appendChild(document.createElement("a")) : rear.content;
      if (reason === "link") target.setAttribute("data-href", "Other");
      if (reason === "bar") { r.onScrollbar = () => ({}); r.dragScrollbar = () => {}; }
      const extra = reason === "middle" ? { pointerType: "mouse", button: 1, buttons: 4 } : {};
      for (let n = 0; n < 2; n++) {
        r.pointer(pen("pointerdown", target, 150, 160, extra));
        if (reason === "long") advance(300);
        if (reason === "raw") r.pointer(pen("pointerrawupdate", target, 150, 160, { getCoalescedEvents: () => [{ clientX: 190, clientY: 160 }] }));
        if (reason === "secondary") r.pointer(pen("pointerdown", target, 150, 160, { pointerId: 2, isPrimary: false }));
        r.pointer(pen(reason === "cancel" ? "pointercancel" : reason === "lost" ? "lostpointercapture" : "pointerup", target, 150, 160, extra)); advance(80);
      }
      expect([...r.foregroundLayer.children].at(-1)).toBe(rear.group); expect(r.isReading(rear)).toBe(true); expect(rear.foldOpen).toBe(true); expect(front.foldOpen).toBe(true);
      expect(opened.length).toBe(reason === "link" ? 2 : 0); expect(view.drawing).toBe(false); r.exitReading({ smooth: false });
    }
  });
  test("standalone secondary or eraser contacts cannot activate a rear page or start Shift selection", async () => {
    for (const folded of [false, true]) for (const extra of [{ isPrimary: false }, { pointerType: "mouse", isPrimary: false, shiftKey: true }, { pointerType: "mouse", buttons: 33, shiftKey: true }]) {
      const h = setup(), { view, frame, idle, pen } = h, other = addEmbedFrame(h, "secondary-front", 260);
      const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source"));
      if (folded) view.engine.embeds.setFold(embeds[0].id, { x: 120, y: 120, width: 160, height: 50 }, { x: 60, y: 60, width: 360, height: 260 });
      view.renderAll(); await idle();
      const r = view.markdownEmbeds, rear = r.items.get(embeds[0].id), front = r.items.get(embeds[1].id); r.enterReading(front.embed.id);
      const before = view.getViewData(); r.pointer(pen("pointerdown", rear.content, 150, 160, extra));
      expect(r.reading.id).toBe(front.embed.id); expect(r.foregroundLayer.children.at(-1)).toBe(front.group); expect(r.nativePointer).toBeFalsy();
      if (folded) expect(rear.foldOpen).not.toBe(true);
      r.pointer(pen("pointerup", rear.content, 150, 160, extra)); expect(view.getViewData()).toBe(before); expect(view.drawing).toBe(false); r.exitReading({ smooth: false });
    }
  });
  test("raising a reading page animates the opaque overlap, preserves live content and scrolling, and cleans up presentation snapshots", async () => {
    for (const reason of ["finish", "switch", "blur", "hidden", "zoom", "geometry", "conceal", "retire", "reset", "destroy"]) {
      const h = setup(), { view, frame, idle, document, saves } = h, other = addEmbedFrame(h, "stack-front", 260);
      const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source"));
      recordAnimations(document, "createElementNS", "createElement"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, [a, b] = embeds.map(embed => r.items.get(embed.id));
      r.enterReading(a.embed.id); r.stack.stop();
      const page = a.content.firstChild, title = a.sourceTitle, before = view.getViewData(), count = view.engine.history.undoCount;
      b.content.scrollTop = 140; b.content.scrollLeft = 45;
      const nested = b.content.appendChild(document.createElement("pre")); nested.scrollTop = 60; nested.scrollLeft = 80;
      r.focusReading(b); const active = r.stack.active;
      expect(active).not.toBeNull(); expect(active.motion.element).toBe(active.rect); expect(active.motion.options.duration).toBe(240);
      expect(active.ghost.parentNode).toBe(b.group); expect(active.ghost.getAttribute("aria-hidden")).toBe("true");
      expect(active.pageClip.firstChild.getAttribute("points")).toBe(b.polygon.map(p => `${p.x},${p.y}`).join(" "));
      expect(active.ghost.querySelectorAll(".graphite-markdown-embed").every(host => host.inert)).toBe(true);
      expect(active.motion.keyframes.every(keyframe => !Object.hasOwn(keyframe, "opacity"))).toBe(true);
      expect(active.motion.keyframes[1].transform).not.toContain("matrix(0,");
      expect(a.content.firstChild).toBe(page); expect(a.sourceTitle).toBe(title);
      expect([b.content.scrollTop, b.content.scrollLeft, nested.scrollTop, nested.scrollLeft]).toEqual([140, 45, 60, 80]);
      expect(b.group.style.transform).toBeUndefined(); expect(b.group.style.opacity).toBeUndefined();
      r.focusReading(b); expect(r.stack.active).toBe(active);
      if (reason === "finish") active.motion.onfinish();
      else if (reason === "switch") { r.focusReading(a); expect(r.stack.active).not.toBe(active); active.motion.onfinish(); expect(r.stack.active).not.toBeNull(); }
      else if (reason === "blur" || reason === "hidden") { document.hidden = reason === "hidden"; r.suspendReading(); }
      else if (reason === "zoom") { view.zoom = 2; r.updateResolution(); }
      else if (reason === "geometry") { b.polygon = b.polygon.map(p => ({ x: p.x + 20, y: p.y })); r.surface.sync(b); }
      else if (reason === "conceal") { view.engine.flashcards.create(frame.id); view.flashcards.sync(); r.syncVisibility(); }
      else if (reason === "retire") r.retire(a.embed.id, a);
      else r[reason]();
      expect(active.motion.cancelled).toBe(true); expect(active.ghost.parentNode).toBeNull();
      if (reason !== "switch") { expect(active.clip.parentNode).toBeNull(); expect(active.pageClip.parentNode).toBeNull(); }
      if (reason !== "switch") expect(r.stack.active).toBeNull();
      expect(view.drawing).toBe(false); expect(view.dirty).toBe(false); expect(saves()).toBe(0);
      if (reason !== "conceal") { expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); }
      if (reason !== "destroy") r.exitReading({ smooth: false });
      expect(active.clip.parentNode).toBeNull(); expect(active.pageClip.parentNode).toBeNull();
    }
  });
  test("non-overlapping pages and reduced or disabled motion raise immediately without overlap snapshots", async () => {
    for (const reason of ["separate", "reduced", "disabled"]) {
      const h = setup(), { view, frame, idle, document } = h, other = addEmbedFrame(h, "stack-other", reason === "separate" ? 500 : 260);
      const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source")); recordAnimations(document, "createElementNS", "createElement"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, b = r.items.get(embeds[1].id); r.enterReading(embeds[0].id); r.stack.stop();
      if (reason === "reduced") view.motionQuery = { matches: true };
      r.focusReading(b, { animate: reason !== "disabled" }); expect(r.stack.active).toBeNull(); expect(r.isFront(b)).toBe(true); r.exitReading({ smooth: false });
    }
  });
  test("fold frames share the page's animated geometry, hide the saved anchor, and restore it after unfolding or disposal", async () => {
    for (const dispose of ["unfold", "reset", "destroy"]) {
      const { view, frame, idle, document } = setup(), embed = view.engine.embeds.attach(frame.id, "Source");
      const collapsed = { x: 140, y: 120, width: 160, height: 60 }, expanded = { x: 80, y: 80, width: 360, height: 260 };
      view.engine.embeds.setFold(embed.id, collapsed, expanded); const animations = recordAnimations(document, "createElementNS", "createElement"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id), ownerPath = view.strokePaths.get(frame.id), before = view.getViewData(), count = view.engine.history.undoCount;
      const geometry = box => view.pathData(require("../engine/markdown-fold").rectPolygon(box)) + " Z";
      expect(item.frame.getAttribute("d")).toBe(geometry(collapsed)); expect(ownerPath.classList.contains("graphite-embed-owner")).toBe(true);
      r.enterReading(embed.id); expect(item.frame.getAttribute("d")).toBe(geometry(expanded)); expect(item.frame.parentNode).toBe(item.group);
      expect(item.foldMotion.element).toBe(item.group); expect(item.group.children.at(-1)).toBe(item.frame);
      expect(item.frame.style.vectorEffect).toBe("non-scaling-stroke"); expect(item.paper.style.display).toBe("");
      expect(item.foldGhost.parentNode).toBe(item.group); item.foldMotion.onfinish(); expect(item.foldGhost).toBeNull();
      expect(item.group.parentNode).toBe(r.foregroundLayer); r.exitReading();
      expect(item.frame.getAttribute("d")).toBe(geometry(collapsed)); expect(item.foldMotion.element).toBe(item.group); expect(item.group.parentNode).toBe(r.foregroundLayer);
      expect(item.paper.style.display).toBe(""); expect(item.frame.style.vectorEffect).toBe("non-scaling-stroke");
      item.foldMotion.onfinish(); expect(item.group.parentNode).toBe(r.layer); expect(item.foldGhost).toBeNull();
      expect(item.paper.style.display).toBe("none");
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(animations.some(a => a.options.duration === 240)).toBe(true);
      if (dispose === "unfold") { view.engine.embeds.unfold(embed.id); view.renderAll(); }
      else r[dispose]();
      expect(item.frame).toBeNull(); expect(ownerPath.classList.contains("graphite-embed-owner")).toBe(false);
    }
  });
  test("concealing a fold anchor collapses its whole foreground page and discards expanded snapshots beyond the card", async () => {
    const { view, frame, idle, document } = setup(), embed = view.engine.embeds.attach(frame.id, "Source");
    view.engine.embeds.setFold(embed.id, { x: 140, y: 120, width: 160, height: 60 }, { x: 80, y: 80, width: 360, height: 260 });
    const card = view.engine.flashcards.create(frame.id); view.flashcards.revealed.add(card.id); view.flashcards.transitions.clear();
    recordAnimations(document, "createElementNS", "createElement"); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id); expect(r.enterReading(embed.id)).toBe(true); expect(item.foldGhost).not.toBeNull();
    const motion = item.foldMotion; view.flashcards.revealed.delete(card.id); view.flashcards.transitions.clear(); r.syncVisibility();
    expect(motion.cancelled).toBe(true); expect(item.foldGhost).toBeNull(); expect(item.foldMotion).toBeNull(); expect(item.foldOpen).toBe(false);
    expect(item.group.parentNode).toBe(r.layer); expect(item.host.inert).toBe(true); expect(item.host.getAttribute("aria-hidden")).toBe("true");
    expect(item.group.getAttribute("mask")).toContain("graphite-embed-mask"); expect(r.enterReading(embed.id)).toBe(false);
  });
  test("concealment also discards an expanded snapshot while its page is already closing", async () => {
    const { view, frame, idle, document } = setup(), embed = view.engine.embeds.attach(frame.id, "Source");
    view.engine.embeds.setFold(embed.id, { x: 140, y: 120, width: 160, height: 60 }, { x: 80, y: 80, width: 360, height: 260 });
    const card = view.engine.flashcards.create(frame.id); view.flashcards.revealed.add(card.id); view.flashcards.transitions.clear();
    recordAnimations(document, "createElementNS", "createElement"); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id); r.enterReading(embed.id); item.foldMotion.onfinish(); r.collapseReading(item);
    const motion = item.foldMotion; expect(r.isReading(item)).toBe(false); expect(item.foldGhost).not.toBeNull();
    view.flashcards.revealed.delete(card.id); view.flashcards.transitions.clear(); r.syncVisibility();
    expect(motion.cancelled).toBe(true); expect(item.foldGhost).toBeNull(); expect(item.group.parentNode).toBe(r.layer);
    expect(item.host.inert).toBe(true); expect(item.host.getAttribute("aria-hidden")).toBe("true"); expect(r.reading.pages.size).toBe(0);
    r.exitReading({ smooth: false });
  });
  test("foreground reading and fold frames stay in the canvas zoom group through preview, commit and reentry", async () => {
    const { view, frame, idle } = setup(), embed = view.engine.embeds.attach(frame.id, "Source");
    view.engine.embeds.setFold(embed.id, { x: 140, y: 120, width: 160, height: 60 }, { x: 80, y: 80, width: 360, height: 260 }); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id); r.enterReading(embed.id); const before = JSON.parse(view.getViewData()), count = view.engine.history.undoCount;
    for (const zoom of [2, .5, 1]) {
      view.beginZoomPreview({ x: 250, y: 200 }); view.previewZoom(zoom);
      expect(r.foregroundLayer.parentNode).toBe(view.zoomGroup); expect(item.group.parentNode).toBe(r.foregroundLayer);
      expect(view.zoomGroup.children.indexOf(r.foregroundLayer)).toBeGreaterThan(view.zoomGroup.children.indexOf(view.flashcards.renderer.layer));
      expect(item.frame.getAttribute("d")).toBe(view.pathData(item.polygon) + " Z");
      expect(Number(item.frame.style.strokeWidth)).toBeCloseTo(view.strokeWidth(item.owner) * zoom, 8); view.commitZoomPreview();
      expect(r.foregroundLayer.parentNode).toBe(view.zoomGroup); expect(item.group.parentNode).toBe(r.foregroundLayer);
    }
    // A zoom-out may allocate more blank canvas without changing the content.
    const after = JSON.parse(view.getViewData()); delete before.canvas; delete after.canvas;
    expect(after).toEqual(before); expect(view.engine.history.undoCount).toBe(count); expect(view.dirty).toBe(false); r.exitReading({ smooth: false });
  });
  test("moving a fold preview beyond a concealed source cannot reveal its content outside the flashcard", async () => {
    const { view, frame, idle } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"), card = view.engine.flashcards.create(frame.id);
    view.renderAll(); await idle(); const r = view.markdownEmbeds, item = r.items.get(embed.id), before = view.getViewData();
    for (const stage of ["collapsed", "expanded"]) {
      r.setFoldPreview({ id: embed.id, stage, collapsed: { x: 500, y: 400, width: 160, height: 50 }, expanded: { x: 450, y: 350, width: 320, height: 240 } });
      expect(item.group.parentNode).toBe(r.foregroundLayer); expect(item.host.getAttribute("aria-hidden")).toBe("true");
      expect(item.group.style.visibility).toBe("hidden"); expect(item.host.inert).toBe(true);
    }
    view.flashcards.revealed.add(card.id); view.flashcards.transitions.clear(); r.syncVisibility(); expect(item.group.style.visibility).toBe("");
    r.setFoldPreview(null); expect(item.frame).toBeNull(); expect(item.group.parentNode).toBe(r.layer); expect(view.getViewData()).toBe(before);
  });
  test("double taps collapse expanded embeds independently, including the last page, while keeping the reading session available", async () => {
    for (const pointerType of ["mouse", "pen", "touch"]) {
      const h = setup(), { view, frame, idle, pen, advance, document, tick, saves } = h, other = addEmbedFrame(h, "collapse-neighbor", 500);
      const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source"));
      for (let n = 0; n < 2; n++) view.engine.embeds.setFold(embeds[n].id, { x: 130 + n*380, y: 130, width: 160, height: 50 }, { x: 80 + n*380, y: 80, width: 320, height: 240 });
      recordAnimations(document, "createElementNS", "createElement"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, items = embeds.map(embed => r.items.get(embed.id)), before = view.getViewData(), count = view.engine.history.undoCount;
      r.enterReading(embeds[0].id); r.enterReading(embeds[1].id); items.forEach(item => item.foldMotion?.onfinish());
      const session = r.reading, exit = r.exitButton;
      const tap = (item, x) => { r.pointer(pen("pointerdown", item.content, x, 210, { pointerType })); r.pointer(pen("pointerup", item.content, x, 210, { pointerType })); };
      for (let index = 0; index < 2; index++) {
        const item = items[index], x = 220 + 380*index; scroller(item.content); item.content.scrollTop = 140;
        tap(item, x); expect(item.foldOpen).toBe(true); advance(80); tap(item, x);
        expect(item.foldOpen).toBe(false); expect(r.isReading(item)).toBe(false); expect(item.host.inert).toBe(true);
        expect(item.foldMotion.options.duration).toBe(240); expect(item.group.parentNode).toBe(r.foregroundLayer); expect(item.paper.style.display).toBe("");
        expect(r.reading).toBe(session); expect(r.exitButton).toBe(exit); expect(r.reading.pages.size).toBe(1 - index);
        item.foldMotion.onfinish(); tick(400); r.sync(); expect(item.content.scrollTop).toBe(0); expect(item.group.parentNode).toBe(r.layer);
      }
      expect(r.reading.keepAlive).toBe(true); expect(r.inkHoles.children).toHaveLength(0); expect(r.scrollbars.pages.size).toBe(0);
      const item = items[0]; r.pointer(pen("pointerdown", view.svg, 200, 150, { pointerType })); r.pointer(pen("pointerup", view.svg, 200, 150, { pointerType }));
      expect(r.isReading(item)).toBe(false); expect(item.foldOpen).toBe(false); advance(80);
      r.pointer(pen("pointerdown", view.svg, 200, 150, { pointerType })); r.pointer(pen("pointerup", view.svg, 200, 150, { pointerType }));
      expect(r.isReading(item)).toBe(true); expect(item.foldOpen).toBe(true); expect(r.reading.keepAlive).toBe(false); expect(r.reading).toBe(session);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0); expect(view.dirty).toBe(false);
      r.collapseReading(item); item.foldMotion.onfinish();
      for (let n = 0; n < 2; n++) { r.pointer(pen("pointerdown", view.svg, 760, 700, { pointerType })); r.pointer(pen("pointerup", view.svg, 760, 700, { pointerType })); advance(80); }
      expect(r.reading).toBeNull(); expect(r.exitButton).toBeNull(); expect(view.drawing).toBe(false);
    }
  });
  test("collapsed plaques need two taps to open in an existing reading session, and invalid pairs cannot open them", async () => {
    for (const pointerType of ["pen", "mouse", "touch"]) for (const zoom of [.5, 1, 2]) {
      const h = setup(), { view, frame, idle, pen, advance, saves } = h, other = addEmbedFrame(h, "double-open", 500);
      const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source"));
      for (let n = 0; n < 2; n++) view.engine.embeds.setFold(embeds[n].id,
        { x: 130 + n*380, y: 130, width: 160, height: 50 }, { x: 80 + n*380, y: 80, width: 320, height: 240 });
      view.markdownEmbeds.viewport = () => ({ minX: 0, minY: 0, maxX: 1000, maxY: 1000 });
      view.zoom = zoom; view.renderAll(); await idle(); const r = view.markdownEmbeds, item = r.items.get(embeds[1].id); r.enterReading(embeds[0].id);
      const before = view.getViewData(), count = view.engine.history.undoCount, session = r.reading;
      const send = (type, x = 600, y = 150, extra = {}) => {
        const event = pen(type, view.svg, x*zoom, y*zoom, { pointerType, ...extra }); r.pointer(event);
        if (type === "pointerdown") view.onPointerDown(event); else if (type === "pointerup") view.onPointerEnd(event);
      };
      for (const reason of ["cancel", "lost", "long", "raw", "secondary", "distant", "late", "outside"]) {
        r.cancelTap(); send("pointerdown"); send("pointerup");
        expect(item.foldOpen).not.toBe(true); expect(r.reading.id).toBe(embeds[0].id); expect(r.reading.pages.size).toBe(1);
        advance(reason === "late" ? 351 : 80); send("pointerdown", reason === "distant" ? 645 : reason === "outside" ? 760 : 600, reason === "outside" ? 700 : 150);
        if (reason === "long") advance(251);
        if (reason === "raw") send("pointerrawupdate", 600, 150, { getCoalescedEvents: () => [{ clientX: 650*zoom, clientY: 150*zoom }] });
        if (reason === "secondary") send("pointerdown", 600, 150, { pointerId: 2, isPrimary: false });
        send(reason === "cancel" ? "pointercancel" : reason === "lost" ? "lostpointercapture" : "pointerup", reason === "distant" ? 645 : reason === "outside" ? 760 : 600, reason === "outside" ? 700 : 150);
        expect(item.foldOpen).not.toBe(true); expect(r.reading).toBe(session); expect(item.content.scrollTop).toBe(0); expect(view.drawing).toBe(false);
      }
      r.cancelTap(); send("pointerdown"); send("pointerup"); expect(item.foldOpen).not.toBe(true); advance(80); send("pointerdown");
      expect(item.foldOpen).not.toBe(true); send("pointerup"); expect(item.foldOpen).toBe(true); expect(r.reading.pages.size).toBe(2); expect(r.reading.id).toBe(embeds[1].id);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0); expect(view.dirty).toBe(false);
      r.exitReading({ smooth: false });
    }
  });
  test("wheel, nested drag, links, selection and keyboard focus activate the interacted page without resetting live state", async () => {
    const h = setup(), { view, frame, idle, document, pen, opened } = h, other = addEmbedFrame(h, "interaction-neighbor", 450);
    const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source")); view.renderAll(); await idle();
    const r = view.markdownEmbeds, [a, b] = embeds.map(embed => r.items.get(embed.id)); r.enterReading(embeds[0].id);
    for (const item of [a, b]) scroller(item.content); view.smoothScroll = false;
    const code = document.createElement("pre"); scroller(code); b.content.appendChild(code); code.scrollLeft = 50; a.content.scrollTop = 80;
    const before = view.getViewData(), count = view.engine.history.undoCount;
    r.wheel({ target: code, deltaX: 20, deltaY: 25, preventDefault() {} });
    expect(r.reading.id).toBe(b.embed.id); expect(r.foregroundLayer.children.at(-1)).toBe(b.group); expect(document.activeElement).toBe(b.content);
    expect(code.scrollLeft).toBe(70); expect(code.scrollTop).toBe(25); expect(a.content.scrollTop).toBe(80);
    const link = document.createElement("a"); link.setAttribute("data-href", "Other"); a.content.appendChild(link);
    r.pointer(pen("pointerdown", link, 210, 180)); expect(r.foregroundLayer.children.at(-1)).toBe(a.group);
    r.pointer(pen("pointerup", link, 210, 180)); expect(opened).toEqual([["Other", "Notes/Source.md", false]]);
    r.pointer(pen("pointerdown", code, 520, 190)); r.pointer(pen("pointermove", code, 500, 170)); r.pointer(pen("pointerup", code, 500, 170));
    expect(r.reading.id).toBe(b.embed.id); expect(code.scrollLeft).toBe(90); expect(code.scrollTop).toBe(45);
    r.pointer(pen("pointerdown", a.content, 210, 180, { pointerType: "mouse", shiftKey: true }));
    expect(r.reading.id).toBe(a.embed.id); expect(r.foregroundLayer.children.at(-1)).toBe(a.group); r.pointer(pen("pointerup", a.content, 210, 180, { pointerType: "mouse" }));
    b.host.events.focusin(); expect(r.reading.id).toBe(b.embed.id); expect(r.foregroundLayer.children.at(-1)).toBe(b.group);
    r.keyDown({ code: "ArrowDown", target: a.content, preventDefault() {} }); expect(r.foregroundLayer.children.at(-1)).toBe(a.group);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(view.dirty).toBe(false); r.exitReading({ smooth: false });
  });
  test("an empty reading session survives viewport retirement and suspension, and still owns explicit exit input", async () => {
    for (const exit of ["outside", "escape", "button", "remove"]) {
      const h = setup(), { view, frame, idle, pen, advance, document, saves } = h, other = addEmbedFrame(h, "offscreen-collapsed", 500), embed = view.engine.embeds.attach(frame.id, "Source");
      const neighbor = view.engine.embeds.attach(other.id, "Source");
      view.engine.embeds.setFold(neighbor.id, { x: 500, y: 130, width: 160, height: 50 }, { x: 460, y: 80, width: 320, height: 240 });
      view.engine.embeds.setFold(embed.id, { x: 130, y: 130, width: 160, height: 50 }, { x: 80, y: 80, width: 320, height: 240 });
      view.renderAll(); await idle(); const r = view.markdownEmbeds, item = r.items.get(embed.id); r.enterReading(embed.id); r.collapseReading(item);
      const session = r.reading, before = view.getViewData(), count = view.engine.history.undoCount;
      r.viewport = () => ({ minX: 1000, minY: 1000, maxX: 1800, maxY: 1800 }); r.sync();
      expect(r.reading).toBe(session); expect(r.items.get(embed.id)).toBe(item); expect(r.reading.pages.size).toBe(0); expect(r.items.has(neighbor.id)).toBe(false);
      document.hidden = true; r.suspendReading(); r.sync(); expect(r.reading).toBe(session); document.hidden = false; r.sync();
      const send = type => { const event = pen(type, view.svg, 600, 600); r.pointer(event);
        if (type === "pointerdown") view.onPointerDown(event); else view.onPointerEnd(event); };
      send("pointerdown"); send("pointerup"); expect(view.drawing).toBe(false); expect(r.reading).toBe(session);
      if (exit === "outside") { advance(80); send("pointerdown"); send("pointerup"); }
      else if (exit === "escape") r.keyDown({ code: "Escape", target: view.scrollEl, preventDefault() {} });
      else if (exit === "button") r.exitButton.events.click();
      else { view.engine.embeds.remove(embed.id); r.sync(); }
      expect(r.reading).toBeNull(); expect(r.exitButton).toBeNull(); expect(view.nodeGroup.getAttribute("mask")).toBeNull();
      expect(view.drawing).toBe(false); expect(view.dirty).toBe(false); expect(saves()).toBe(0);
      if (exit !== "remove") { expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); }
    }
  });
  test("ordinary double taps stay in reading, and tilted frame surfaces follow owner geometry, style and path replacements", async () => {
    const { view, frame, idle, document, pen, advance } = setup();
    frame.points = [{ x: 250, y: 80 }, { x: 400, y: 230 }, { x: 250, y: 380 }, { x: 100, y: 230 }, { x: 250, y: 80 }];
    const embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id); r.enterReading(embed.id);
    const before = view.getViewData(), count = view.engine.history.undoCount, page = item.content.firstChild, ownerPath = view.strokePaths.get(frame.id);
    expect(item.frame.getAttribute("d")).toBe(view.pathData(item.polygon) + " Z");
    expect(item.paper.getAttribute("points")).toBe(item.polygon.map(p => `${p.x},${p.y}`).join(" "));
    for (let n = 0; n < 2; n++) { r.pointer(pen("pointerdown", item.content, 250, 230)); r.pointer(pen("pointerup", item.content, 250, 230)); advance(80); }
    expect(r.isReading(item)).toBe(true); expect(item.content.firstChild).toBe(page); expect(item.foldOpen).toBeUndefined();
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count);
    const replacement = document.createElementNS("http://www.w3.org/2000/svg", "path"), computed = document.defaultView.getComputedStyle;
    document.defaultView.getComputedStyle = element => element === replacement ? { ...computed(element), stroke: "rgb(12, 34, 56)", strokeWidth: "4.5px" } : computed(element);
    view.strokePaths.set(frame.id, replacement); view.zoom = 2; r.updateResolution();
    expect(ownerPath.classList.contains("graphite-embed-owner")).toBe(false); expect(replacement.classList.contains("graphite-embed-owner")).toBe(true);
    expect(item.frameStroke).toBe("rgb(12, 34, 56)"); expect(item.frame.style.stroke).toBe(r.surface.focusStroke(item)); expect(item.frame.style.strokeWidth).toBe("9");
    r.exitReading({ smooth: false }); expect(replacement.classList.contains("graphite-embed-owner")).toBe(false); expect(item.paper).toBeNull(); expect(item.frame).toBeNull();
  });
  test("focus blends into a stable frame accent without moving the page or changing its opacity or outline width", async () => {
    for (const reason of ["finish", "next", "pointer", "wheel", "blur", "zoom", "hidden", "reduced", "destroy"]) {
      const h = setup(), { view, frame, idle, document, pen } = h, other = addEmbedFrame(h, "focus-neighbor", 450);
      const computed = document.defaultView.getComputedStyle, resolvedAccent = "rgb(80, 140, 200)";
      document.defaultView.getComputedStyle = element => ({ ...computed(element), stroke: element.style.stroke?.includes("color-mix(") ? resolvedAccent : element.style.stroke || computed(element).stroke });
      const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source")), animations = recordAnimations(document, "createElementNS", "createElement"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, [a, b] = embeds.map(embed => r.items.get(embed.id)); r.enterReading(embeds[0].id); r.enterReading(embeds[1].id);
      const motion = b.focusMotion, before = view.getViewData(), count = view.engine.history.undoCount, width = b.frame.style.strokeWidth;
      expect(motion.element).toBe(b.frame); expect(motion.options.duration).toBe(200); expect(motion.keyframes).toHaveLength(2);
      expect(motion.keyframes[1]).toEqual({ stroke: resolvedAccent }); expect(b.surfaceFocused).toBe(true); expect(a.surfaceFocused).toBe(false);
      expect(animations.every(animation => animation.element === a.frame || animation.element === b.frame)).toBe(true);
      expect(motion.keyframes.every(frame => Object.keys(frame).join() === "stroke")).toBe(true);
      expect(b.paper.style.display).toBe(""); expect(b.paper.style.fill).toBe("var(--background-primary)");
      const accent = b.frame.style.stroke; expect(accent).toContain("var(--interactive-accent)");
      if (reason === "finish") motion.onfinish();
      else if (reason === "next") {
        const computed = document.defaultView.getComputedStyle;
        document.defaultView.getComputedStyle = element => element === b.frame && b.focusMotion === motion ? { ...computed(element), stroke: "rgb(40, 70, 90)" } : computed(element);
        r.enterReading(a.embed.id); expect(a.focusMotion).not.toBeNull(); expect(b.surfaceFocused).toBe(false);
        expect(b.focusMotion.keyframes).toEqual([{ stroke: "rgb(40, 70, 90)" }, { stroke: b.frameStroke }]);
      }
      else if (reason === "pointer" || reason === "wheel") {
        if (reason === "pointer") { r.pointer(pen("pointerdown", b.content, 530, 180)); r.pointer(pen("pointerup", b.content, 530, 180)); }
        else r.wheel({ target: b.content, deltaY: 10, preventDefault() {} });
        expect(b.focusMotion).toBe(motion); expect(motion.cancelled).not.toBe(true); motion.onfinish();
      }
      else if (reason === "zoom") { view.zoom = 2; r.updateResolution(); }
      else if (reason === "reduced") { view.motionQuery = { matches: true }; r.enterReading(a.embed.id); expect(a.focusMotion).toBeNull(); }
      else if (reason === "destroy") r.destroy();
      else { if (reason === "hidden") document.hidden = true; r.suspendReading(); }
      expect(motion.cancelled).toBe(true); if (reason !== "next") expect(b.focusMotion).toBeNull();
      if (["finish", "pointer", "wheel", "blur", "hidden", "zoom"].includes(reason)) { expect(b.surfaceFocused).toBe(true); expect(b.frame.style.stroke).toBe(accent); }
      if (reason !== "destroy" && reason !== "zoom") expect(b.frame.style.strokeWidth).toBe(width);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(view.dirty).toBe(false);
      if (reason !== "destroy") r.exitReading({ smooth: false });
      expect(b.surfaceFocused).toBe(false);
    }
  });
  test("fold controls swallow cancelled, secondary and raw-drift confirmation contacts and retain keyboard access", async () => {
    const { view, frame, idle, pen, document } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    view.app.workspace.activeLeaf = view.leaf; view.foldEditor = new (require("../src/markdown-embeds/fold-editor").FoldEditor)(view);
    const editor = view.foldEditor, before = view.getViewData(); editor.open(embed.id);
    for (const reason of ["cancel", "raw", "second"]) {
      editor.pointer(pen("pointerdown", editor.confirm));
      if (reason === "raw") editor.pointer(pen("pointerrawupdate", editor.confirm, 10, 10, { getCoalescedEvents: () => [{ clientX: 60, clientY: 10 }] }));
      if (reason === "second") editor.pointer(pen("pointerdown", editor.confirm, 10, 10, { pointerId: 2 }));
      editor.pointer(pen(reason === "cancel" ? "pointercancel" : "pointerup", editor.confirm)); expect(editor.session.stage).toBe("collapsed");
    }
    const key = (code, extra = {}) => ({ code, target: document.activeElement, preventDefault() {}, stopPropagation() {}, ...extra });
    editor.keyDown(key("Tab")); expect(document.activeElement).toBe(editor.cancel);
    editor.keyDown(key("Tab", { shiftKey: true })); expect(document.activeElement).toBe(editor.confirm);
    const width = editor.session.collapsed.width; editor.keyDown(key("ArrowRight", { altKey: true, shiftKey: true })); expect(editor.session.collapsed.width).toBe(width + 10);
    editor.keyDown(key("Enter")); expect(editor.session.stage).toBe("expanded");
    editor.keyDown(key("Escape")); expect(editor.session).toBeNull(); expect(view.getViewData()).toBe(before);
  });
  test("catalog and review drafts cancel without history, explicit confirmation archives once, and sourcePath is the note", async () => {
    const { view, frame, idle, saves } = setup(), picker = view.embedPicker, before = view.getViewData(), count = view.engine.history.undoCount;
    picker.open(frame.id); expect(picker.doc.activeElement).toBe(picker.element);
    await picker.choose("Source"); expect(picker.confirm.disabled).toBe(false); expect(view.markdownEmbeds.items.has("markdown-draft")).toBe(true);
    expect(view.getViewData()).toBe(before); picker.close(); expect(view.getViewData()).toBe(before); expect(view.markdownEmbeds.items.size).toBe(0);
    picker.open(frame.id, null, { keyboard: true }); expect(picker.doc.activeElement).toBe(picker.input);
    await picker.choose("Source"); expect(picker.confirm.textContent).toBe("Сохранить в резерв и встроить"); await picker.commit(); await idle();
    expect(saves()).toBe(1); expect(view.engine.history.undoCount).toBe(count + 1); expect(view.engine.reserves.all).toHaveLength(1);
    const item = [...view.markdownEmbeds.items.values()][0]; expect(item.content.firstChild.sourcePath).toBe("Notes/Source.md"); expect(item.host.inert).toBe(true);
    picker.open(frame.id); await idle(); await picker.commit(); expect(saves()).toBe(1); expect(view.engine.history.undoCount).toBe(count + 1);
  });
  test("raw drift, cancellation, secondary pointers, disabled commits and source changes never select under a held pen", async () => {
    for (const reason of ["raw", "cancel", "lost", "second", "changed"]) {
      const { view, frame, pen, change, idle, saves } = setup(), picker = view.embedPicker; picker.open(frame.id); await picker.choose("Source");
      const target = picker.confirm; picker.handlePointer(pen("pointerdown", target));
      if (reason === "raw") picker.handlePointer(pen("pointerrawupdate", target, 10, 10, { getCoalescedEvents: () => [{ clientX: 50, clientY: 10 }] }));
      if (reason === "second") picker.handlePointer(pen("pointerdown", target, 10, 10, { pointerId: 2 }));
      if (reason === "changed") { change("# Section\nChanged content"); await idle(); }
      picker.handlePointer(pen(reason === "cancel" ? "pointercancel" : reason === "lost" ? "lostpointercapture" : "pointerup", target)); await idle();
      expect(saves()).toBe(0); expect(view.engine.embeds.all).toHaveLength(0);
    }
  });
  test("outside contact is swallowed, compact Back restores parent, and block input resolves within the selected note", async () => {
    const { view, frame, pen, file, change } = setup(), picker = view.embedPicker, parent = picker.doc.createElement("div");
    parent.getBoundingClientRect = () => ({ left: 20, top: 100, right: 236, bottom: 220, width: 216, height: 120 });
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 340, bottom: 500, width: 340, height: 500 });
    picker.open(frame.id, parent); expect(parent.style.visibility).toBe("hidden"); expect(picker.backButton.getAttribute("aria-label")).toBe("Назад");
    let swallowed = 0; const outside = type => pen(type, view.svg, 700, 700, { stopImmediatePropagation() { swallowed++; } });
    picker.handlePointer(outside("pointerdown")); picker.handlePointer(outside("pointerup")); expect(swallowed).toBe(2); expect(picker.session).toBeNull(); expect(parent.style.visibility).toBe(""); expect(view.drawing).toBe(false);
    change("# Section\nBlock ^block\n# Other\nEnd");
    view.app.metadataCache.getFileCache = () => ({ blocks: { block: { position: { start: { offset: 10, line: 1 }, end: { offset: 22, line: 1 } } } } });
    picker.open(frame.id); await picker.choose("Source"); picker.input.value = "#^block"; picker.chooseSubtarget(); for (let i = 0; i < 12; i++) await Promise.resolve();
    expect(picker.target.locator).toEqual({ kind: "block", id: "block" }); expect(picker.result.file).toBe(file);
  });
  test("the shared file tree shows only Markdown branches, reuses search rows, and offers recent sources without editing the drawing", async () => {
    const { view, frame, file, saves } = setup(), picker = view.embedPicker, before = view.getViewData();
    const files = [file, { path: "Attachments/Image.png", basename: "Image", extension: "png" },
      ...Array.from({ length: 500 }, (_, i) => ({ path: `More/Note ${i}.md`, basename: `Note ${i}`, extension: "md" }))];
    let reads = 0; view.app.vault.getFiles = () => { reads++; return files; };
    view.app.vault.getRoot = () => ({ children: [{ path: "Empty", children: [] }, { path: "Attachments", children: [] }] });
    view.app.metadataCache.fileToLinktext = target => target === file ? "Source" : target.path;
    picker.open(frame.id);
    expect(picker).toBeInstanceOf(require("../src/stroke-files/picker").StrokeFilePicker);
    expect(picker.filtered).toEqual(["folder:More", "folder:Notes"]); expect(picker.hint.hidden).toBe(true);
    picker.toggleFolder("folder:More"); expect(picker.filtered).toHaveLength(502); expect(picker.rows.children.length).toBeLessThan(30);
    picker.input.value = "Source"; picker.refresh(); const row = picker.rows.children.find(row => row.dataset.tag === "Source");
    expect(row.children[1].children[1].textContent).toBe(file.path); picker.refresh(); expect(picker.rows.children).toContain(row); expect(reads).toBe(2);
    await picker.choose("Source"); picker.removeTag("__catalog"); expect(picker.input.value).toBe("Source"); expect(picker.mode).toBe("catalog");
    expect(view.getViewData()).toBe(before); expect(saves()).toBe(0);
    await picker.choose("Source"); await picker.commit(); picker.open(frame.id); picker.catalog();
    expect(picker.filtered[0]).toBe("recent:Source"); expect(picker.byLink.get(picker.filtered[0]).description).toContain("Недавно");
    expect(saves()).toBe(1); picker.close();
  });
  test("section rows preserve duplicate locators, canvas previews and Back stay transient, and a failed subtarget can be corrected", async () => {
    const { view, frame, change, idle, saves } = setup(), picker = view.embedPicker;
    change("# Parent\n## Duplicate\nfirst\n## Duplicate\nsecond\n# End"); const before = view.getViewData();
    picker.open(frame.id); await picker.choose("Source"); expect(picker.filtered).toEqual(["__whole", "__heading:0", "__heading:1", "__heading:2", "__heading:3"]);
    const duplicates = [...picker.byLink.values()].filter(item => item.name === "Duplicate");
    expect(duplicates.map(item => item.description)).toEqual(["Parent / Строка 2", "Parent / Строка 4"]);
    picker.list.scrollTop = 72; const firstRow = picker.rows.firstChild;
    picker.toggle(duplicates[1].key); expect(picker.rows.firstChild).toBe(firstRow); expect(picker.list.scrollTop).toBe(72);
    await idle(); expect(picker.target.locator).toMatchObject({ kind: "heading", line: 3, occurrence: 1, duplicates: 2 }); expect(picker.list.scrollTop).toBe(72);
    expect(picker.result.renderText).toBe("## Duplicate\nsecond"); expect(picker.selection[0].linkText).toBe("__heading:2");
    picker.removeTag("__preview"); expect(view.markdownEmbeds.draft).toBeNull(); picker.removeTag("__preview"); expect(view.markdownEmbeds.draft.target).toBe(picker.target);
    await picker.choose("#Missing"); expect(picker.confirm.disabled).toBe(true); expect(picker.hint.classList.contains("is-error")).toBe(true);
    picker.input.value = "#End"; picker.chooseSubtarget(); await idle(); expect(picker.target.locator.heading).toBe("End"); expect(picker.confirm.disabled).toBe(false);
    picker.removeTag("__catalog"); expect(view.markdownEmbeds.draft).toBeNull(); expect(picker.assignedViewport.style.height).toBe("0px");
    expect(view.getViewData()).toBe(before); expect(saves()).toBe(0); picker.close();
  });
  test("keyboard and IME use the file-menu navigation and cannot confirm a composition or compatibility click", async () => {
    const { view, frame, idle, pen, advance, saves } = setup(), picker = view.embedPicker, before = view.getViewData(); picker.open(frame.id, null, { keyboard: true });
    const key = (code, target = picker.input, extra = {}) => ({ code, target, preventDefault() {}, stopPropagation() {}, ...extra });
    picker.input.value = "Source"; picker.input.events.compositionstart(); picker.keyDown(key("Enter")); picker.keyDown(key("Escape"));
    expect(picker.session).not.toBeNull(); expect(picker.mode).toBe("catalog"); picker.input.events.compositionend();
    picker.keyDown(key("ArrowDown")); const folder = picker.doc.activeElement; expect(folder.dataset.tag).toBe("folder:Notes");
    picker.keyDown(key("ArrowRight", folder)); const row = picker.rows.children.find(row => row.dataset.tag === "Source");
    picker.keyDown(key("Enter", row)); await idle(); expect(picker.mode).toBe("review");
    picker.input.value = "#Nested"; picker.keyDown(key("Enter")); await idle(); expect(picker.target.locator.heading).toBe("Nested");
    const click = detail => ({ detail, target: picker.confirm, preventDefault() {}, stopImmediatePropagation() {} });
    picker.handlePointer(pen("pointerdown", picker.confirm)); picker.handlePointer(pen("pointercancel", picker.confirm)); picker.element.events.click(click(1));
    expect(saves()).toBe(0); expect(view.getViewData()).toBe(before);
    advance(800); picker.element.events.click(click(0)); await idle(); expect(saves()).toBe(1); expect(picker.session).toBeNull();
  });
  test("frame launchers toggle the shared child menu, compact Back and blur restore the parent without saving", async () => {
    const { view, frame, idle, pen, saves } = setup(), picker = view.embedPicker;
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 340, bottom: 500, width: 340, height: 500 });
    const frameId = `rectangle:${frame.id}`; view.flashcards.openMenu(frameId); const parent = view.flashcards.menu.element;
    parent.getBoundingClientRect = () => ({ left: 20, top: 100, right: 236, bottom: 220, width: 216, height: 120 });
    view.flashcards.action("embed", frameId); expect(parent.style.visibility).toBe("hidden");
    await picker.choose("Source"); picker.removeTag("__back"); expect(picker.mode).toBe("catalog"); expect(picker.session).not.toBeNull();
    picker.removeTag("__back"); expect(parent.style.visibility).toBe(""); expect(view.flashcards.menu.element).toBe(parent);
    view.flashcards.action("embed", frameId); view.flashcards.action("embed", frameId); expect(picker.session).toBeNull(); expect(view.flashcards.menu.element).toBe(parent);
    view.flashcards.action("embed", frameId); await picker.choose("Source"); const shell = picker.element;
    picker.handlePointer(pen("pointerdown", picker.confirm)); view.onWindowBlur(); await idle();
    expect(picker.session).toBeNull(); expect(picker.pointer).toBeNull(); expect(shell.pointerId).toBeNull(); expect(parent.style.visibility).toBe("");
    expect(view.markdownEmbeds.draft).toBeNull(); expect(saves()).toBe(0); expect(view.engine.embeds.all).toHaveLength(0);
  });
  test("Space leaves note selection for the shared pan gesture and never activates a focused confirmation", async () => {
    const { view, frame, idle, saves } = setup(), picker = view.embedPicker, before = view.getViewData();
    picker.open(frame.id); await picker.choose("Source"); picker.confirm.focus();
    const event = { code: "Space", key: " ", target: picker.confirm, preventDefault() {}, stopPropagation() {} };
    view.onKeyDown(event); expect(picker.session).toBeNull(); expect(view.spaceHeld).toBe(true); expect(view.markdownEmbeds.draft).toBeNull();
    let prevented = 0; view.onKeyPress({ ...event, target: view.scrollEl, preventDefault() { prevented++; } }); expect(prevented).toBe(1);
    view.onKeyPress({ ...event, target: { tagName: "INPUT" }, preventDefault() { prevented++; } }); expect(prevented).toBe(1);
    view.onKeyUp(event); await idle(); expect(saves()).toBe(0); expect(view.getViewData()).toBe(before);
  });
  test("reading scroll and link taps are transient, mask only local ink, and return to the page origin on exit", async () => {
    const { view, frame, pen, idle, opened, tick } = setup(); const embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id), before = view.getViewData(); expect(renderer.enterReading(embed.id)).toBe(true);
    const page = item.content.firstChild, title = page.firstChild;
    expect(title.className).toBe("graphite-markdown-source"); expect(title.children[0].textContent).toBe("Source");
    expect(title.children[1].textContent).toBe("Source.md"); expect(title.children[1].getAttribute("aria-hidden")).toBe("true");
    expect(title.title).toBe("Notes/Source.md"); expect(item.content.contains(title)).toBe(true);
    expect(view.nodeGroup.getAttribute("mask")).toContain("graphite-reading"); expect(item.host.inert).toBe(false);
    renderer.pointer(pen("pointerdown", item.content, 10, 100)); renderer.pointer(pen("pointermove", item.content, 10, 60)); renderer.pointer(pen("pointerup", item.content, 10, 60)); expect(item.content.scrollTop).toBe(40);
    const link = item.doc?.createElement("a") || view.svg.ownerDocument.createElement("a"); link.setAttribute("data-href", "Other"); item.content.appendChild(link);
    renderer.pointer(pen("pointerdown", link)); renderer.pointer(pen("pointerup", link)); expect(opened).toEqual([["Other", "Notes/Source.md", false]]);
    renderer.wheel({ target: item.content, deltaY: 30, deltaX: 0, preventDefault() {}, stopPropagation() {} });
    renderer.exitReading(); tick(400); expect(item.content.scrollTop).toBe(0); expect(view.nodeGroup.getAttribute("mask")).toBeNull(); expect(item.host.inert).toBe(true); expect(view.getViewData()).toBe(before);
  });
  test("reading activates every visible page with independent nested scroll, pointer ownership, links and keyboard targets", async () => {
    const h = setup(), { view, frame, idle, pen, tick, saves, opened } = h, other = addEmbedFrame(h, "second-frame", 450);
    const embeds = [frame, other].map(owner => view.engine.embeds.attach(owner.id, "Source")); view.renderAll(); await idle();
    const r = view.markdownEmbeds, items = embeds.map(embed => r.items.get(embed.id)), nested = items.map((item, i) => {
      scroller(item.content); item.content.scrollTop = 5 + i;
      item.host.getBoundingClientRect = item.content.getBoundingClientRect = () => ({ left: i * 350, top: 0, right: i * 350 + 300, bottom: 160 });
      const code = h.document.createElement("pre"); scroller(code, { width: 150, height: 40, totalWidth: 1000, totalHeight: 40 });
      code.getBoundingClientRect = () => ({ left: i * 350 + 20, top: 40, right: i * 350 + 170, bottom: 80 });
      item.content.appendChild(code); code.scrollLeft = 10 + i; return code;
    });
    const before = view.getViewData(), count = view.engine.history.undoCount; expect(r.enterReading(embeds[0].id)).toBe(true);
    expect(r.reading.pages.size).toBe(2); expect(r.inkHoles.children).toHaveLength(2); expect(r.scrollbars.pages.size).toBe(2);
    for (const item of items) { expect(item.host.inert).toBe(false); expect(item.host.classList.contains("is-reading")).toBe(true); expect(item.content.tabIndex).toBe(0); }
    view.smoothScroll = false;
    r.wheel({ target: nested[1], deltaX: 40, deltaY: 20, preventDefault() {} });
    expect(nested.map(code => code.scrollLeft)).toEqual([10, 51]); expect(items.map(item => item.content.scrollTop)).toEqual([5, 26]);
    r.pointer(pen("pointerdown", items[0].content, 230, 190));
    r.pointer(pen("pointermove", items[1].content, 220, 160)); r.pointer(pen("pointerup", items[1].content, 220, 160));
    expect(items.map(item => item.content.scrollTop)).toEqual([35, 26]); expect(r.reading.id).toBe(embeds[0].id);
    r.keyDown({ code: "ArrowDown", target: items[1].content, preventDefault() {} }); expect(items.map(item => item.content.scrollTop)).toEqual([35, 66]);
    const entry = r.scrollbars.pages.get(embeds[1].id).entries.get(nested[1]).get("x");
    r.pointer(pen("pointerdown", entry.thumb, 385, 75)); r.pointer(pen("pointermove", view.svg, 405, 75)); r.pointer(pen("pointerup", view.svg, 405, 75));
    expect(nested[1].scrollLeft).toBeGreaterThan(51); expect(nested[0].scrollLeft).toBe(10); expect(r.reading.id).toBe(embeds[1].id);
    const link = h.document.createElement("a"); link.setAttribute("data-href", "Other"); items[0].content.appendChild(link);
    r.pointer(pen("pointerdown", link)); r.pointer(pen("pointerup", link)); expect(opened).toEqual([["Other", "Notes/Source.md", false]]);
    r.exitReading(); expect(r.reading).toBeNull(); expect(r.scrollbars.pages.size).toBe(0); expect(r.inkHoles.children).toHaveLength(0);
    expect(view.nodeGroup.getAttribute("mask")).toBeNull(); tick(400);
    expect(items.map(item => item.content.scrollTop)).toEqual([0, 0]); expect(nested.map(code => code.scrollLeft)).toEqual([0, 0]);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0); expect(view.drawing).toBe(false);
  });
  test("held canvas pans enroll newly visible pages before pen-up and losing one page preserves the others", async () => {
    const h = setup(), { view, frame, idle, pen, advance, change } = h, second = addEmbedFrame(h, "second-frame", 500), third = addEmbedFrame(h, "third-frame", 1000);
    const embeds = [frame, second, third].map(owner => view.engine.embeds.attach(owner.id, "Source"));
    let viewport = { minX: 0, minY: 0, maxX: 850, maxY: 1000 }; view.flashcards.viewport = () => viewport; view.renderAll(); await idle();
    const r = view.markdownEmbeds, first = r.items.get(embeds[0].id), middle = r.items.get(embeds[1].id); r.enterReading(embeds[0].id);
    expect(r.items.has(embeds[2].id)).toBe(false); expect(r.reading.pages.size).toBe(2);
    scroller(middle.content); middle.content.scrollTop = 80; view.maybeGrow = () => {};
    r.pointer(pen("pointerdown", middle.content, 650, 200, { button: 2, buttons: 2 })); change("# New\nUpdated after navigation"); await idle();
    viewport = { minX: 450, minY: 0, maxX: 1400, maxY: 1000 }; advance(16);
    r.pointer(pen("pointermove", middle.host, 630, 200, { buttons: 2 })); await idle();
    const last = r.items.get(embeds[2].id); expect(last).toBeTruthy(); expect(last.content.firstChild.textContent).toContain("Updated after navigation");
    expect(first.host.inert).toBe(true); expect(r.isReading(middle)).toBe(true); expect(r.isReading(last)).toBe(true); expect(r.reading.pages.size).toBe(2);
    expect(middle.content.firstChild.textContent).toContain("Content"); expect(middle.content.scrollTop).toBe(80); expect(view.panState).not.toBeNull();
    advance(100); r.pointer(pen("pointerup", middle.host, 630, 200, { buttons: 0 })); await idle();
    expect(r.items.has(embeds[0].id)).toBe(false); expect(r.reading.pages.size).toBe(2); expect(r.hasContact).toBe(false);
    r.retire(embeds[1].id, middle); expect(r.isReading(last)).toBe(true); expect(r.reading.pages.size).toBe(1);
    r.checkReadingViewport({ minX: 2000, minY: 2000, maxX: 3000, maxY: 3000 }); expect(r.reading).toBeNull(); expect(view.nodeGroup.getAttribute("mask")).toBeNull();
  });
  test("held canvas pans cross empty gaps and enroll the next page before release", async () => {
    for (const pointerType of ["mouse", "pen"]) {
      const h = setup(), { view, frame, idle, pen, advance, saves } = h, distant = addEmbedFrame(h, "distant-frame", 2000);
      const embeds = [frame, distant].map(owner => view.engine.embeds.attach(owner.id, "Source"));
      let viewport = { minX: 0, minY: 0, maxX: 800, maxY: 1000 }; view.flashcards.viewport = () => viewport; view.renderAll(); await idle();
      const r = view.markdownEmbeds, first = r.items.get(embeds[0].id), before = view.getViewData(), count = view.engine.history.undoCount;
      r.enterReading(embeds[0].id); const extra = { pointerType, button: 2, buttons: 2 };
      r.pointer(pen("pointerdown", first.content, 250, 200, extra)); const capture = view.panState.captureTarget;
      viewport = { minX: 900, minY: 0, maxX: 1700, maxY: 1000 }; advance(16);
      r.pointer(pen("pointermove", capture, 230, 200, extra));
      expect(r.reading.pages.size).toBe(0); expect(r.exitButton).not.toBeNull(); expect(r.hasContact).toBe(true); expect(view.panState).not.toBeNull();
      r.syncVisibility(); expect(r.reading.pages.size).toBe(0);
      viewport = { minX: 1800, minY: 0, maxX: 2600, maxY: 1000 }; advance(16);
      r.pointer(pen("pointermove", capture, 210, 200, extra)); await idle();
      const next = r.items.get(embeds[1].id); expect(next).toBeTruthy(); expect(next.content.firstChild.textContent).toContain("Content");
      expect(r.isReading(next)).toBe(true); expect(next.host.inert).toBe(false); expect(r.reading.id).toBe(embeds[1].id); expect(r.scrollbars.pages.size).toBe(1);
      advance(100); r.pointer(pen("pointerup", capture, 210, 200, { ...extra, buttons: 0 })); await idle();
      expect(r.isReading(next)).toBe(true); expect(r.hasContact).toBe(false); expect(view.panState).toBeNull(); expect(r.items.has(embeds[0].id)).toBe(false);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
    }
  });
  test("concealing one page cancels only its contact and restores its scroll while other pages keep reading", async () => {
    const h = setup(), { view, frame, idle, pen } = h, second = addEmbedFrame(h, "second-frame", 450);
    const embeds = [frame, second].map(owner => view.engine.embeds.attach(owner.id, "Source")); view.renderAll(); await idle();
    const r = view.markdownEmbeds, first = r.items.get(embeds[0].id), other = r.items.get(embeds[1].id); scroller(first.content); scroller(other.content);
    const card = view.engine.flashcards.create(frame.id); view.flashcards.sync(); view.flashcards.revealed.add(card.id); view.flashcards.completeReveals(); r.syncVisibility();
    r.enterReading(embeds[0].id); r.pointer(pen("pointerdown", first.content, 230, 190)); r.pointer(pen("pointermove", first.content, 230, 160));
    view.flashcards.revealed.delete(card.id); view.flashcards.transitions.clear(); r.syncVisibility();
    expect(r.reading.pages.size).toBe(1); expect(first.host.inert).toBe(true); expect(first.host.getAttribute("aria-hidden")).toBe("true"); expect(first.content.scrollTop).toBe(0);
    expect(r.canvasPointer?.cancelled).toBe(true); expect(first.host.hasPointerCapture(1)).toBe(false); expect(r.isReading(other)).toBe(true);
    const up = pen("pointerup", other.content, 500, 160); r.pointer(up); view.onPointerEnd(up); expect(r.ownsInput(up)).toBe(true); expect(view.drawing).toBe(false);
    view.flashcards.revealed.add(card.id); r.syncVisibility(); expect(r.isReading(first)).toBe(true); expect(r.reading.pages.size).toBe(2);
    r.exitReading(); expect(r.inkHoles.children).toHaveLength(0);
  });
  test("exiting reading smoothly returns root and nested scrolling to the page origin and cleans up on reentry or disposal", async () => {
    for (const finish of ["animation", "reenter", "reset", "hidden", "reduced"]) {
      const h = setup(), { view, frame, idle, tick } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const code = h.document.createElement("pre"); scroller(code); item.content.appendChild(code);
      item.content.scrollTop = 7; item.content.scrollLeft = 9; code.scrollTop = 14; code.scrollLeft = 12;
      r.enterReading(embed.id); item.content.scrollTop = 807; item.content.scrollLeft = 409; code.scrollTop = 414; code.scrollLeft = 412;
      if (finish === "reduced") view.motionQuery = { matches: true };
      const before = view.getViewData(), count = view.engine.history.undoCount; r.exitReading();
      expect(r.reading).toBeNull(); expect(item.host.inert).toBe(true); expect(r.scroll.motion).toBeNull(); expect(view.nodeGroup.getAttribute("mask")).toBeNull();
      if (finish !== "reduced") {
         expect(item.content.scrollTop).toBe(807); expect(item.content.scrollLeft).toBe(409);
         expect(code.scrollTop).toBe(414); expect(code.scrollLeft).toBe(412); expect(r.returns.frame).not.toBeNull(); tick(80);
         expect(item.content.scrollTop).toBeGreaterThan(0); expect(item.content.scrollTop).toBeLessThan(807);
         expect(item.content.scrollLeft).toBeGreaterThan(0); expect(item.content.scrollLeft).toBeLessThan(409);
         expect(code.scrollTop).toBeGreaterThan(0); expect(code.scrollTop).toBeLessThan(414);
         expect(code.scrollLeft).toBeGreaterThan(0); expect(code.scrollLeft).toBeLessThan(412);
      }
      if (finish === "reenter") { expect(r.enterReading(embed.id)).toBe(true); r.exitReading({ smooth: false }); }
      else if (finish === "reset") r.reset();
      else if (finish === "hidden") { h.document.hidden = true; r.suspendReading(); }
      else tick(400);
        expect([item.content.scrollTop, item.content.scrollLeft, code.scrollTop, code.scrollLeft]).toEqual([0, 0, 0, 0]);
        expect(r.returns.pages.size).toBe(0); expect(r.returns.frame).toBeNull();
      expect(item.host.classList.contains("is-returning")).toBe(false); expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count);
    }
  });
  test("double tap inside an embed enters reading and double tap outside exits without ink or history at every zoom", async () => {
    for (const pointerType of ["pen", "mouse", "touch"]) for (const zoom of [.25, 1, 4]) {
      const { view, frame, pen, idle, advance, tick, saves } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.zoom = zoom; view.renderAll(); await idle();
      const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id), before = view.getViewData(), count = view.engine.history.undoCount;
      const tap = (x, y) => {
        for (const type of ["pointerdown", "pointerup"]) {
          const event = pen(type, view.svg, x * zoom, y * zoom, { pointerType }); renderer.pointer(event);
          if (type === "pointerdown") view.onPointerDown(event); else view.onPointerEnd(event);
        }
      };
      tap(230, 190); expect(renderer.reading).toBeFalsy(); expect(view.getViewData()).toBe(before);
      advance(80); tap(230, 190); expect(renderer.reading?.id).toBe(embed.id); expect(item.host.inert).toBe(false);
      item.content.scrollTop = 90;
      tap(500, 400); expect(renderer.reading?.id).toBe(embed.id); expect(view.drawing).toBe(false);
      advance(80); tap(500, 400); expect(renderer.reading).toBeNull(); tick(400); expect(item.content.scrollTop).toBe(0);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
      expect(view.nodeGroup.getAttribute("mask")).toBeNull();
    }
  });
  test("entry double taps reject drift, cancellation, long, distant, interrupted and stale contacts while handwriting remains intact", async () => {
    for (const reason of ["raw", "cancel", "lost", "second", "long", "late", "distant", "changed", "pan", "outside"]) {
      const { view, frame, pen, idle, advance } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const renderer = view.markdownEmbeds;
      const send = (type, x = 230, extra = {}) => {
        const event = pen(type, view.svg, x, 190, extra); renderer.pointer(event);
        if (type === "pointerdown") view.onPointerDown(event);
        else if (type === "pointerrawupdate") view.onPointerRawUpdate(event);
        else if (type === "pointermove") view.onPointerMove(event);
        else view.onPointerEnd(event);
      };
      send("pointerdown"); send("pointerup"); advance(reason === "late" ? 351 : 50); send("pointerdown", reason === "distant" ? 280 : 230);
      if (reason === "raw") send("pointerrawupdate", 230, { getCoalescedEvents: () => [{ clientX: 260, clientY: 190 }] });
      if (reason === "second") renderer.pointer(pen("pointerdown", view.svg, 230, 190, { pointerId: 2, isPrimary: false }));
      if (reason === "long") advance(251);
      if (reason === "changed") { frame.points[0].x += 1; view.renderAll(); }
      if (reason === "pan") send("pointerrawupdate", 230, { buttons: 2 });
      if (reason === "outside") send("pointermove", 500);
      send(reason === "cancel" ? "pointercancel" : reason === "lost" ? "lostpointercapture" : "pointerup", reason === "distant" ? 280 : 230);
      expect(renderer.reading).toBeFalsy();
    }
    const { view, frame, pen, idle } = setup(); view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const before = view.engine.getContentStrokes().length;
    view.onPointerDown(pen("pointerdown", view.svg, 210, 190)); view.onPointerMove(pen("pointermove", view.svg, 260, 210)); view.onPointerEnd(pen("pointerup", view.svg, 280, 215));
    expect(view.engine.getContentStrokes()).toHaveLength(before + 1); expect(view.engine.getWetStrokes().at(-1).points[0].x).toBe(210);
  });
  test("outside reading taps use the actual polygon and reject invalid pairs without drawing", async () => {
    for (const reason of ["raw", "cancel", "lost", "second", "long", "late", "distant", "inside", "changed"]) {
      const { view, frame, pen, idle, advance } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const renderer = view.markdownEmbeds; renderer.enterReading(embed.id); const before = view.getViewData();
      const send = (type, x = 500, y = 400, extra = {}) => {
        const event = pen(type, view.svg, x, y, extra); renderer.pointer(event);
        if (type === "pointerdown") view.onPointerDown(event); else if (type === "pointerup") view.onPointerEnd(event);
      };
      send("pointerdown"); send("pointerup"); advance(reason === "late" ? 351 : 50);
      send("pointerdown", reason === "distant" ? 550 : 500);
      if (reason === "raw") send("pointerrawupdate", 500, 400, { getCoalescedEvents: () => [{ clientX: 540, clientY: 400 }] });
      if (reason === "second") send("pointerdown", 500, 400, { pointerId: 2, isPrimary: false });
      if (reason === "long") advance(251);
      if (reason === "changed") { frame.points[0].x += 1; }
      send(reason === "cancel" ? "pointercancel" : reason === "lost" ? "lostpointercapture" : "pointerup", reason === "inside" ? 230 : reason === "distant" ? 550 : 500, reason === "inside" ? 190 : 400);
      expect(renderer.reading?.id).toBe(embed.id); if (reason !== "changed") expect(view.getViewData()).toBe(before); expect(view.drawing).toBe(false);
    }
    const { view, frame, pen, idle, advance } = setup();
    frame.points = [{ x: 250, y: 80 }, { x: 400, y: 230 }, { x: 250, y: 380 }, { x: 100, y: 230 }, { x: 250, y: 80 }];
    const embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle(); const renderer = view.markdownEmbeds; renderer.enterReading(embed.id);
    for (let i = 0; i < 2; i++) { renderer.pointer(pen("pointerdown", view.svg, 110, 90)); renderer.pointer(pen("pointerup", view.svg, 110, 90)); advance(50); }
    expect(renderer.reading).toBeNull();
  });
  test("embedded frame double taps still open management and concealed content cannot enter reading", async () => {
    const { view, frame, pen, idle, advance } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds;
    const tap = (x, y) => {
      const down = pen("pointerdown", view.svg, x, y), up = pen("pointerup", view.svg, x, y);
      renderer.pointer(down); view.onPointerDown(down); renderer.pointer(up); view.onPointerEnd(up); advance(50);
    };
    tap(100, 190); tap(100, 190); expect(view.flashcards.menu).toBeTruthy(); expect(renderer.reading).toBeFalsy();
    view.flashcards.closeMenu(); const card = view.engine.flashcards.create(frame.id); view.renderAll();
    expect(renderer.items.get(embed.id).host.getAttribute("aria-hidden")).toBe("true");
    tap(230, 190); expect(view.flashcards.isOpen(card.id)).toBe(true); expect(renderer.reading).toBeFalsy();
    view.flashcards.completeReveals(); renderer.syncVisibility(); tap(230, 190); tap(230, 190); expect(renderer.reading?.id).toBe(embed.id);
  });
  test("reading contacts on masked ink stay inside the embed and do not prime outside exit", async () => {
    const { view, frame, pen, idle, advance } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id), before = view.getViewData(); renderer.enterReading(embed.id);
    for (const [x, y] of [[500, 400], [230, 190], [500, 400]]) {
      for (const type of ["pointerdown", "pointerup"]) {
        const event = pen(type, view.svg, x, y); renderer.pointer(event);
        if (type === "pointerdown") view.onPointerDown(event); else view.onPointerEnd(event);
      }
      advance(50);
    }
    expect(renderer.reading?.id).toBe(embed.id); expect(item.content.scrollTop).toBe(0); expect(view.getViewData()).toBe(before);
  });
  test("Markdown stays vertically upright for every frame traversal and after rotation", async () => {
    const { view, frame, idle } = setup(), original = frame.points.slice(0, 4);
    const embed = view.engine.embeds.attach(frame.id, "Source");
    for (const angle of [0, .4, Math.PI / 2, Math.PI, 4.5]) for (let start = 0; start < 4; start++) for (const direction of [-1, 1]) {
      const polygon = original.map((_, i) => original[(start + i * direction + 4) % 4]).map(p => ({ ...p,
        x: 250 + (p.x - 250) * Math.cos(angle) - (p.y - 200) * Math.sin(angle), y: 200 + (p.x - 250) * Math.sin(angle) + (p.y - 200) * Math.cos(angle) }));
      frame.points = polygon.concat(polygon[0]); view.renderAll(); await idle();
      const item = view.markdownEmbeds.items.get(embed.id), matrix = item.foreign.getAttribute("transform").slice(7, -1).split(" ").map(Number);
      expect(matrix[0]).toBeGreaterThan(0); expect(matrix[3]).toBe(matrix[0]); expect(matrix[1]).toBe(0); expect(matrix[2]).toBe(0);
      expect(Number(item.foreign.getAttribute("width")) / item.resolution).toBe(300); expect(Number(item.foreign.getAttribute("height")) / item.resolution).toBe(200);
      expect(matrix[0] * item.resolution).toBeCloseTo(item.textBox.scale, 8);
    }
  });
  test("HTML text renders at screen density through zoom previews and frame scaling without changing logical layout or document state", async () => {
    const { view, frame, idle, pen } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id), before = view.getViewData(), count = view.engine.history.undoCount;
    for (const zoom of [.25, .8, 1, 1.25, 2, 4]) {
      view.zoom = zoom; r.updateResolution(); const density = Math.max(1, zoom), matrix = item.foreign.getAttribute("transform").slice(7, -1).split(" ").map(Number);
      expect(item.resolution).toBe(density); expect(item.host.style.zoom).toBe(String(density));
      expect(item.host.style.width).toBe("300px"); expect(item.host.style.height).toBe("200px");
      expect(Number(item.foreign.getAttribute("width")) * matrix[0]).toBeCloseTo(300, 8); expect(Number(item.foreign.getAttribute("height")) * matrix[3]).toBeCloseTo(200, 8);
      expect(item.group.getAttribute("mask")).toBeNull(); expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count);
    }
    view.surfaceWidth = 2000; view.surfaceHeight = 2000; view.applyZoom(2); expect(item.resolution).toBe(2);
    view.beginZoomPreview({ x: 250, y: 200 }); view.previewZoom(3); expect(item.resolution).toBe(3); view.commitZoomPreview(); expect(item.resolution).toBe(3);
    // The fake SVG has a fixed screen rect even after commit grows its origin.
    view.flashcards.viewport = () => ({ minX: 0, minY: 0, maxX: 800, maxY: 1000 });
    expect(r.enterReading(embed.id)).toBe(true); r.pointer(pen("pointerdown", item.content, 230, 190)); view.zoom = 4; r.updateResolution(); expect(item.resolution).toBe(3);
    r.pointer(pen("pointerup", item.content, 230, 190)); expect(item.resolution).toBe(4); expect(r.pendingResolution).toBe(false);
  });
  test("small embeds show moderately reduced content without hints, preserve normal layouts and keep reading coordinates correct at every zoom", async () => {
    for (const [width, height] of [[90, 55], [180, 100], [260, 150], [550, 450]]) {
      const { view, frame, idle, pen, tick } = setup(); frame.points = [{ x: 100, y: 100 }, { x: 100 + width, y: 100 }, { x: 100 + width, y: 100 + height }, { x: 100, y: 100 + height }, { x: 100, y: 100 }];
      const embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id), before = view.getViewData(), count = view.engine.history.undoCount;
      const scale = width < 260 || height < 150 ? Math.max(.65, Math.min(width / 260, height / 150)) : 1;
      expect(item.contentScale).toBe(scale); expect(item.host.children).toEqual([item.content]); expect(item.host.classList.contains("is-small")).toBe(false);
      for (const zoom of [.5, 1, 2.5, 4]) {
        view.zoom = zoom; r.updateResolution(); const matrix = item.foreign.getAttribute("transform").slice(7, -1).split(" ").map(Number);
        expect(Number(item.foreign.getAttribute("width")) * matrix[0]).toBeCloseTo(width, 8);
        expect(Number(item.foreign.getAttribute("height")) * matrix[3]).toBeCloseTo(height, 8);
        expect(parseFloat(item.host.style.width)).toBeCloseTo(width / scale, 8); expect(item.textBox.scale).toBeCloseTo(scale, 8);
        scroller(item.content); r.enterReading(embed.id); expect(item.content.getAttribute("title")).toBeNull(); expect(r.exitButton.textContent).toBe("К письму");
        const x = (100 + width / 2) * zoom, y = (100 + height / 2) * zoom;
        r.pointer(pen("pointerdown", item.content, x, y)); r.pointer(pen("pointermove", item.content, x - 12, y - 18));
        expect(item.content.scrollLeft * zoom * scale).toBeCloseTo(12, 7); expect(item.content.scrollTop * zoom * scale).toBeCloseTo(18, 7);
        r.pointer(pen("pointercancel", item.content, x - 12, y - 18)); r.exitReading(); tick(400);
        expect([item.content.scrollLeft, item.content.scrollTop]).toEqual([0, 0]);
      }
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count);
    }
  });
  test("flashcard masks are active only while concealed or transitioning and never leave text in an offscreen mask after reveal", async () => {
    const { view, frame, idle } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id); expect(item.group.getAttribute("mask")).toBeNull();
    const card = view.engine.flashcards.create(frame.id); view.renderAll(); expect(item.group.getAttribute("mask")).toContain("graphite-embed-mask");
    view.flashcards.revealed.add(card.id); view.flashcards.transitions.set(card.id, { kind: "reveal", point: { x: 200, y: 200 }, radius: 500, started: 0, duration: 400 }); r.syncVisibility();
    expect(item.group.getAttribute("mask")).toContain("graphite-embed-mask"); expect(item.host.inert).toBe(true);
    view.flashcards.transitions.clear(); r.syncVisibility(); expect(item.group.getAttribute("mask")).toBeNull(); expect(r.enterReading(embed.id)).toBe(true);
  });
  test("pen drags scroll both axes in screen directions at every zoom without moving the canvas", async () => {
    for (const zoom of [.25, 1, 4]) {
      const { view, frame, pen, idle, tick } = setup();
      frame.points = [{ x: 250, y: 80 }, { x: 400, y: 230 }, { x: 250, y: 380 }, { x: 100, y: 230 }, { x: 250, y: 80 }];
      const embed = view.engine.embeds.attach(frame.id, "Source"); view.zoom = zoom; view.renderAll(); await idle();
      const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id), before = view.getViewData(); renderer.enterReading(embed.id);
      const scale = zoom * item.textBox.scale, x = 250 * zoom, y = 200 * zoom;
      renderer.pointer(pen("pointerdown", item.content, x, y));
      renderer.pointer(pen("pointermove", item.content, x - 12, y - 18));
      renderer.pointer(pen("pointerrawupdate", item.content, x - 20, y - 30));
      renderer.pointer(pen("pointerup", item.content, x - 20, y - 30));
      expect(item.content.scrollLeft).toBeCloseTo(20 / scale, 6); expect(item.content.scrollTop).toBeCloseTo(30 / scale, 6);
      renderer.pointer(pen("pointerdown", item.content, x, y)); renderer.pointer(pen("pointermove", item.content, x + 10, y)); renderer.pointer(pen("pointerup", item.content, x + 10, y));
      expect(item.content.scrollLeft).toBeCloseTo(10 / scale, 6); expect(item.content.scrollTop).toBeCloseTo(30 / scale, 6);
      expect(view.scrollEl.scrollTop).toBe(0); expect(view.scrollEl.scrollLeft).toBe(0); expect(view.getViewData()).toBe(before);
      renderer.exitReading(); tick(400); expect(item.content.scrollLeft).toBe(0); expect(item.content.scrollTop).toBe(0);
    }
  });
  test("pen scrolling reaches nested wide code and passes only unconsumed movement to the embed", async () => {
    const { view, frame, pen, idle, tick } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id), code = view.svg.ownerDocument.createElement("pre");
    let left = 0, top = 0; code.style.overflow = "auto"; code.clientWidth = 100; code.scrollWidth = 120; code.clientHeight = 100; code.scrollHeight = 110;
    Object.defineProperty(code, "scrollLeft", { get: () => left, set: value => { left = Math.max(0, Math.min(20, value)); } });
    Object.defineProperty(code, "scrollTop", { get: () => top, set: value => { top = Math.max(0, Math.min(10, value)); } });
    item.content.appendChild(code); renderer.enterReading(embed.id);
    renderer.pointer(pen("pointerdown", code, 230, 190)); renderer.pointer(pen("pointermove", code, 200, 165)); renderer.pointer(pen("pointerup", code, 200, 165));
    expect(code.scrollLeft).toBe(20); expect(code.scrollTop).toBe(10); expect(item.content.scrollLeft).toBe(10); expect(item.content.scrollTop).toBe(15);
    renderer.exitReading(); tick(400); expect(code.scrollLeft).toBe(0); expect(code.scrollTop).toBe(0); expect(item.content.scrollLeft).toBe(0); expect(item.content.scrollTop).toBe(0);
  });
  test("source updates wait for pen-up; concealed and transitioning cards remove DOM focus and share the reveal mask", async () => {
    const { view, frame, change, idle, pen } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id); view.drawing = true; change("# Section\nUpdated"); await idle();
    expect(item.content.firstChild.textContent).toContain("Content"); view.drawing = false; renderer.flush(); await idle(); expect(item.content.firstChild.textContent).toContain("Updated");
    const card = view.engine.flashcards.create(frame.id); view.renderAll(); expect(item.host.getAttribute("aria-hidden")).toBe("true"); expect(renderer.enterReading(embed.id)).toBe(false);
    view.flashcards.revealed.add(card.id); view.flashcards.transitions.set(card.id, { kind: "reveal", point: { x: 200, y: 200 }, radius: 500, started: 0, duration: 400 });
    const texture = { mask: { factor: 1.5, canvas: { toDataURL: () => "data:image/png;base64,test" } } }; view.flashcards.renderer.items.set(card.id, { texture }); renderer.syncVisibility();
    expect(item.mask.children.at(-1).getAttribute("mask")).toContain("aperture"); expect(item.host.inert).toBe(true);
    view.flashcards.transitions.clear(); renderer.syncVisibility(); expect(renderer.enterReading(embed.id)).toBe(true);
    renderer.pointer(pen("pointerdown", item.content)); renderer.exitReading(); expect(item.host.hasPointerCapture(1)).toBe(false);
  });
  test("virtualization and cancelled asynchronous previews unload components and cannot revive a draft", async () => {
    const { view, frame, idle, closed } = setup(), picker = view.embedPicker;
    let resolve; const cachedRead = view.app.vault.cachedRead; view.app.vault.cachedRead = () => new Promise(done => { resolve = done; });
    picker.open(frame.id); const loading = picker.choose("Source"); picker.close(); resolve("# Late\nLate"); await loading; expect(picker.session).toBeNull(); expect(view.markdownEmbeds.items.size).toBe(0);
    view.app.vault.cachedRead = cachedRead; view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle(); expect(view.markdownEmbeds.items.size).toBe(1);
    view.flashcards.viewport = () => ({ minX: 2000, minY: 2000, maxX: 3000, maxY: 3000 }); view.markdownEmbeds.sync(); expect(view.markdownEmbeds.items.size).toBe(0); expect(closed()).toBeGreaterThan(0);
  });
  test("a staged source revision is discarded before flush and offscreen reading retirement cannot reenter sync", async () => {
    const { view, frame, change, idle } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id), original = item.content.firstChild;
    let release; view.createMarkdownPreview = () => ({ render: (text, element) => { element.textContent = text; return new Promise(done => { release = done; }); }, close() {} });
    change("# Staged\nOld revision"); await idle(); view.drawing = true; release(); await idle(); expect(item.staged).toBeTruthy();
    change("# Latest\nNew revision"); view.drawing = false; renderer.flush(); expect(item.content.firstChild).toBe(original); await idle(); release(); await idle();
    expect(item.content.firstChild.textContent).toContain("New revision"); expect(item.staged).toBeNull();
    renderer.enterReading(embed.id); renderer.pendingRefresh = true;
    view.flashcards.viewport = () => ({ minX: 2000, minY: 2000, maxX: 3000, maxY: 3000 }); renderer.sync();
    expect(renderer.items.size).toBe(0); expect(renderer.reading).toBeNull(); expect(view.nodeGroup.getAttribute("mask")).toBeNull();
  });
  test("reading exits only when its upright content is completely outside any viewport edge, including rotated frames", async () => {
    for (const angle of [0, Math.PI / 4]) for (const edge of ["left", "right", "top", "bottom"]) {
      const { view, frame, idle, saves } = setup();
      frame.points = frame.points.map(p => ({ ...p, x: 250 + (p.x - 250) * Math.cos(angle) - (p.y - 200) * Math.sin(angle),
        y: 200 + (p.x - 250) * Math.sin(angle) + (p.y - 200) * Math.cos(angle) }));
      const embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id), before = view.getViewData(), count = view.engine.history.undoCount, b = item.textBox;
      expect(r.enterReading(embed.id)).toBe(true);
      const viewport = { minX: b.x - 800, maxX: b.x + b.width + 800, minY: b.y - 1000, maxY: b.y + b.height + 1000 };
      const key = { left: "minX", right: "maxX", top: "minY", bottom: "maxY" }[edge];
      const boundary = { left: b.x + b.width, right: b.x, top: b.y + b.height, bottom: b.y }[edge], direction = ["left", "top"].includes(edge) ? 1 : -1;
      viewport[key] = boundary - direction * .01; view.flashcards.viewport = () => viewport; r.syncVisibility();
      expect(r.reading?.id).toBe(embed.id); expect(item.host.inert).toBe(false);
      viewport[key] = boundary; r.syncVisibility();
      expect(r.reading).toBeNull(); expect(item.host.inert).toBe(true); expect(item.host.classList.contains("is-reading")).toBe(false);
      expect(r.exitButton).toBeNull(); expect(view.nodeGroup.getAttribute("mask")).toBeNull();
      viewport[key] = boundary - direction * 10; r.syncVisibility(); expect(r.reading).toBeNull();
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
    }
  });
  test("offscreen checks run during reading contacts and reset nested scroll, selection and masks without waiting for release", async () => {
    for (const contact of ["scroll", "hold", "selection"]) {
      const h = setup(), { view, frame, idle, pen, advance, tick, saves } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content);
      const nested = h.document.createElement("pre"); scroller(nested); item.content.appendChild(nested);
      item.content.scrollTop = 10; item.content.scrollLeft = 20; nested.scrollTop = 30; nested.scrollLeft = 40;
      const { selection } = selectionText(h, item); r.enterReading(embed.id); const before = view.getViewData(), count = view.engine.history.undoCount;
      r.pointer(pen("pointerdown", item.content, 60, 17)); if (contact === "selection") advance(450);
      if (contact === "scroll") { r.pointer(pen("pointermove", item.content, 40, 37)); } else expect(r.selection[contact === "hold" ? "timer" : "active"]).not.toBeNull();
      item.content.scrollTop = 100; item.content.scrollLeft = 110; nested.scrollTop = 120; nested.scrollLeft = 130;
      view.flashcards.viewport = () => ({ minX: 2000, minY: 2000, maxX: 2800, maxY: 3000 }); r.sync();
      expect(r.reading).toBeNull(); expect(r.canvasPointer?.cancelled).toBe(true); expect(item.host.hasPointerCapture(1)).toBe(false);
      expect([item.content.scrollLeft, item.content.scrollTop, nested.scrollLeft, nested.scrollTop]).toEqual([0, 0, 0, 0]);
      expect(selection.anchorNode).toBeNull(); expect(r.selection.timer).toBeNull(); expect(r.selection.frame).toBeNull(); expect(r.scroll.motion).toBeNull();
      expect(view.nodeGroup.getAttribute("mask")).toBeNull(); expect(item.host.inert).toBe(true);
      const move = pen("pointermove", view.svg, 40, 37, { buttons: 2 }); r.pointer(move); view.onPointerMove(move);
      expect(r.ownsInput(move)).toBe(true); expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull();
      const up = pen("pointerup", view.svg, 40, 37, { buttons: 0 }); r.pointer(up); view.onPointerEnd(up); tick(500);
      expect(r.ownsInput(up)).toBe(true); expect(r.hasContact).toBe(false); expect(r.items.size).toBe(0);
      expect(view.drawing).toBe(false); expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
    }
  });
  test("panning out of reading keeps the held pan and its final release owned until the offscreen embed can retire", async () => {
    for (const pointerType of ["mouse", "pen"]) for (const releaseButton of [false, true]) {
      const { view, frame, idle, pen, advance, saves } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); r.enterReading(embed.id);
      view.surfaceWidth = view.surfaceHeight = 4000; view.scrollEl.scrollWidth = view.scrollEl.scrollHeight = 4000; view.maybeGrow = () => {}; view.setCameraScroll(800, 900);
      const before = view.getViewData(), count = view.engine.history.undoCount, extra = { pointerType, button: 2, buttons: 2 };
      view.onPointerDown(pen("pointerdown", item.content, 250, 200, extra)); const capture = view.panState.captureTarget;
      view.flashcards.viewport = () => ({ minX: 2000, minY: 2000, maxX: 2800, maxY: 3000 }); r.sync();
      expect(r.reading.pages.size).toBe(0); expect(r.exitButton).not.toBeNull(); expect(view.panState).not.toBeNull(); expect(r.hasContact).toBe(true);
      expect(capture.hasPointerCapture(1)).toBe(true); expect(item.host.inert).toBe(true); expect(r.inkHoles.children).toHaveLength(0);
      advance(16); view.onPointerMove(pen("pointermove", capture, 220, 180, extra)); expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual([830, 920]);
      if (releaseButton) {
        view.onPointerMove(pen("pointermove", capture, 220, 180, { ...extra, button: 0, buttons: 1 }));
        expect(view.panState).toBeNull(); expect(r.canvasPointer?.cancelled).toBe(true);
        view.onPointerRawUpdate(pen("pointerrawupdate", capture, 210, 170, extra));
        expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull();
      }
      advance(100); const up = pen("pointerup", capture, 220, 180, { ...extra, buttons: 0 }); r.pointer(up); view.onPointerEnd(up);
      expect(r.ownsInput(up)).toBe(true); expect(view.panState).toBeNull(); expect(r.hasContact).toBe(false); expect(capture.hasPointerCapture(1)).toBe(false); expect(r.items.size).toBe(0);
      expect(r.reading).toBeNull(); expect(r.exitButton).toBeNull(); expect(view.nodeGroup.getAttribute("mask")).toBeNull();
      expect(view.alternativeButton.press).toBeNull(); expect(view.drawing).toBe(false); expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
    }
  });
  test("the reading intersection observer follows compositor motion and disconnects on exit and disposal", async () => {
    const observers = [], IntersectionObserver = class {
      constructor(callback, options) { this.callback = callback; this.options = options; this.targets = new Set(); observers.push(this); }
      observe(target) { this.targets.add(target); }
      disconnect() { this.targets.clear(); }
    };
    const { view, frame, idle } = setup({ IntersectionObserver }), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id), observer = observers[0]; r.enterReading(embed.id);
    expect(observer.options.root).toBe(view.scrollEl); expect(observer.targets.has(item.foreign)).toBe(true);
    // A compositor translation changes geometry without any canvas scroll event.
    view.flashcards.viewport = () => ({ minX: 2000, minY: 2000, maxX: 2800, maxY: 3000 });
    r.doc.hidden = true; observer.callback(); expect(r.reading?.id).toBe(embed.id); r.doc.hidden = false;
    const coast = {}; view.panInertia = coast; observer.callback(); expect(r.reading).toBeNull(); expect(view.panInertia).toBe(coast); expect(observer.targets.size).toBe(0);
    view.panInertia = null; view.flashcards.viewport = () => ({ minX: 0, minY: 0, maxX: 800, maxY: 1000 });
    r.sync(); await idle(); expect(r.enterReading(embed.id)).toBe(true); expect(observer.targets.size).toBe(1); r.destroy(); expect(observer.targets.size).toBe(0);
    expect(() => observer.callback()).not.toThrow(); expect(r.reading).toBeNull();
  });
  test("Shift mouse selection owns its whole contact and a second pointer cancels pen link activation", async () => {
    const { view, frame, idle, pen, opened } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id); renderer.enterReading(embed.id);
    for (const type of ["pointerdown", "pointermove", "pointerup"]) {
      const event = pen(type, type === "pointerdown" ? item.content : view.svg, 10, 10, { pointerType: "mouse", shiftKey: true });
      expect(renderer.pointer(event)).toBe(true); expect(renderer.ownsInput(event)).toBe(true);
    }
    const link = view.svg.ownerDocument.createElement("a"); link.setAttribute("data-href", "Other"); item.content.appendChild(link);
    renderer.pointer(pen("pointerdown", link)); renderer.pointer(pen("pointerdown", item.content, 10, 10, { pointerType: "mouse", pointerId: 2 })); renderer.pointer(pen("pointerup", link));
    expect(opened).toEqual([]); renderer.exitReading();
  });
  test("Shift mouse selection resolves browser Selection endpoints even when foreignObject native dragging collapses", async () => {
    const { view, frame, idle, pen, document: doc } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id), ranges = []; renderer.enterReading(embed.id);
    doc.caretPositionFromPoint = x => ({ offsetNode: item.content.firstChild, offset: Math.round(x / 10) });
    doc.getSelection = () => ({ setBaseAndExtent: (...args) => ranges.push(args) });
    renderer.pointer(pen("pointerdown", item.content, 100, 100, { pointerType: "mouse", shiftKey: true }));
    renderer.pointer(pen("pointermove", view.svg, 240, 100, { pointerType: "mouse" }));
    renderer.pointer(pen("pointerup", view.svg, 300, 100, { pointerType: "mouse" }));
    expect(ranges.at(-1)).toEqual([item.content.firstChild, 10, item.content.firstChild, 30]); expect(renderer.nativeSelection).toBeNull(); expect(renderer.nativePointer).toBeNull();
    expect(item.content.scrollTop).toBe(0); expect(view.drawing).toBe(false);
  });
  test("holding text selects a word with pen, touch or mouse and drags either endpoint without links, ink or inertia", async () => {
    for (const pointerType of ["pen", "touch", "mouse"]) {
      const h = setup(), { view, frame, idle, pen, advance, tick, opened } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { node, ranges } = selectionText(h, item); r.enterReading(embed.id);
      const before = view.getViewData(), count = view.engine.history.undoCount, link = h.document.createElement("a"); link.setAttribute("data-href", "Other"); item.content.appendChild(link);
      r.pointer(pen("pointerdown", link, 60, 10, { pointerType })); advance(449); expect(r.nativePointer).toBeFalsy(); advance(1);
      expect(ranges.at(-1)).toEqual([node, 5, node, 10]); expect(r.pointerContact).toBeNull(); expect(r.hasContact).toBe(true); expect(item.host.hasPointerCapture(1)).toBe(true);
      tick(16); expect(item.content.scrollTop).toBe(0); // a stationary hold never starts edge scrolling
      r.pointer(pen("pointerrawupdate", view.svg, 190, 10, { pointerType })); expect(ranges.at(-1)).toEqual([node, 5, node, 19]);
      r.pointer(pen("pointermove", view.svg, 20, 10, { pointerType })); expect(ranges.at(-1)).toEqual([node, 10, node, 2]);
      const up = pen("pointerup", link, 20, 10, { pointerType }); r.pointer(up); view.onPointerEnd(up); tick(16);
      item.content.events.click({ target: link, detail: 1, preventDefault() {}, stopImmediatePropagation() {} });
      expect(opened).toEqual([]); expect(r.scroll.motion).toBeNull(); expect(r.selection.frame).toBeNull(); expect(r.selection.timer).toBeNull(); expect(item.host.hasPointerCapture(1)).toBe(false);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(h.saves()).toBe(0); expect(view.drawing).toBe(false);
      expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual([0, 0]);
    }
  });
  test("hold recognises Unicode words and caretRange fallback, and ignores whitespace and blank margins", async () => {
    for (const sample of [{ text: "ноль привет мир", x: 70, range: [5, 11] }, { text: "zero alpha beta", x: 43, range: null }, { text: "zero alpha beta", x: 70, y: 19, range: null }]) {
      const h = setup(), { view, frame, idle, pen, advance, document: doc } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { node, ranges } = selectionText(h, item, sample.text); r.enterReading(embed.id);
      const caret = doc.caretPositionFromPoint; doc.caretRangeFromPoint = (x, y) => { const point = caret(x, y); return { startContainer: point.offsetNode, startOffset: point.offset }; }; doc.caretPositionFromPoint = undefined;
      r.pointer(pen("pointerdown", item.content, sample.x, sample.y || 10)); advance(450);
      expect(ranges.at(-1) || null).toEqual(sample.range ? [node, sample.range[0], node, sample.range[1]] : null);
      r.suspendReading(); expect(r.selection.timer).toBeNull();
    }
  });
  test("a short pen, touch or mouse tap outside the selected text clears the local selection while reading, ink, history and camera stay intact", async () => {
    for (const pointerType of ["pen", "touch", "mouse"]) for (const area of ["text-before", "text-after", "whitespace", "gap", "image", "outside"]) {
      const h = setup(), { view, frame, idle, pen, advance } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { selection } = selectionText(h, item); r.enterReading(embed.id);
      r.pointer(pen("pointerdown", item.content, 60, 10, { pointerType })); advance(450); r.pointer(pen("pointerup", item.content, 60, 10, { pointerType }));
      expect(selection.anchorNode).not.toBeNull(); const before = view.getViewData(), count = view.engine.history.undoCount;
      const image = h.document.createElement("img"); item.content.appendChild(image);
      const [target, x, y] = area === "outside" ? [view.svg, 500, 400] : area === "text-before" ? [item.content, 20, 10] : area === "text-after" ? [item.content, 120, 10] : area === "whitespace" ? [item.content, 43, 10] : [area === "image" ? image : item.content, 60, 19];
      const down = pen("pointerdown", target, x, y, { pointerType }); r.pointer(down); view.onPointerDown(down); expect(selection.anchorNode).not.toBeNull();
      const up = pen("pointerup", area === "outside" ? view.svg : item.host, x, y, { pointerType }); r.pointer(up); view.onPointerEnd(up);
      expect(selection.anchorNode).toBeNull(); expect(selection.focusNode).toBeNull(); expect(r.reading?.id).toBe(embed.id);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(h.saves()).toBe(0); expect(view.drawing).toBe(false);
      expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual([0, 0]); expect(item.content.scrollTop).toBe(0); expect(r.ownsInput(up)).toBe(true);
    }
  });
  test("taps within the selected text keep forward and backward selections through the caretRange fallback; another editor stays untouched", async () => {
    for (const area of ["text", "other-editor"]) for (const reverse of [false, true]) {
      const h = setup(), { view, frame, idle, pen, document: doc } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { node, selection } = selectionText(h, item); r.enterReading(embed.id);
      const caret = doc.caretPositionFromPoint; doc.caretPositionFromPoint = undefined;
      doc.caretRangeFromPoint = (x, y) => { const hit = caret(x, y); return { startContainer: hit.offsetNode, startOffset: hit.offset }; };
      const anchor = area === "other-editor" ? doc.createElement("span") : node, start = reverse ? 10 : 5, end = reverse ? 5 : 10; selection.setBaseAndExtent(anchor, start, anchor, end);
      const x = area === "other-editor" ? 43 : 60;
      r.pointer(pen("pointerdown", item.content, x, 10)); r.pointer(pen("pointerup", item.host, x, 10));
      expect(selection.anchorNode).toBe(anchor); expect(selection.anchorOffset).toBe(start); expect(selection.focusNode).toBe(anchor); expect(selection.focusOffset).toBe(end);
    }
  });
  test("wrapped selections keep taps on their actual highlighted lines but clear unselected text inside the overall range bounds at every zoom", async () => {
    for (const zoom of [.5, 1, 2]) for (const reverse of [false, true]) for (const sample of [
      { x: 240, y: 10, keep: true }, { x: 30, y: 30, keep: true }, { x: 30, y: 10, keep: false }, { x: 240, y: 30, keep: false }
    ]) {
      const h = setup(), { view, frame, idle, pen } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); view.zoom = zoom; r.updateResolution();
      const { node, selection } = selectionText(h, item); r.enterReading(embed.id);
      selection.setBaseAndExtent(node, reverse ? 38 : 20, node, reverse ? 20 : 38);
      const x = sample.x * zoom, y = sample.y * zoom;
      r.pointer(pen("pointerdown", item.content, x, y)); expect(selection.rangeCount).toBe(1);
      r.pointer(pen("pointerup", item.host, x, y)); expect(selection.rangeCount).toBe(sample.keep ? 1 : 0);
      expect(r.isReading(item)).toBe(true); expect(view.dirty).toBe(false); r.exitReading({ smooth: false });
    }
  });
  test("scrolls, invalid contacts and taps that start or finish over selected text cannot accidentally clear a selection", async () => {
    for (const reason of ["drag", "raw", "cancel", "lost", "second", "long", "right", "middle", "barrel", "changed", "start-selected", "end-selected"]) {
      const h = setup(), { view, frame, idle, pen, advance } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { node, selection } = selectionText(h, item); r.enterReading(embed.id); selection.setBaseAndExtent(node, 5, node, 10);
      const extra = reason === "right" ? { pointerType: "mouse", button: 2, buttons: 2 } : reason === "middle" ? { pointerType: "mouse", button: 1, buttons: 4 } : {};
      const x = reason === "start-selected" || reason === "end-selected" ? 60 : 120;
      r.pointer(pen("pointerdown", item.content, x, reason === "start-selected" ? 16 : reason === "end-selected" ? 19 : 10, extra));
      if (reason === "drag") { r.pointer(pen("pointermove", item.content, 43, 50)); r.pointer(pen("pointermove", item.content, 43, 19)); }
      if (reason === "raw") r.pointer(pen("pointerrawupdate", item.content, 43, 19, { getCoalescedEvents: () => [{ clientX: 90, clientY: 19 }] }));
      if (reason === "second") r.pointer(pen("pointerdown", item.content, 43, 19, { pointerId: 2 }));
      if (reason === "barrel") r.pointer(pen("pointerrawupdate", item.content, 43, 19, { buttons: 2 }));
      if (reason === "long") advance(251);
      if (reason === "changed") frame.points[0].x++;
      r.pointer(pen(reason === "cancel" ? "pointercancel" : reason === "lost" ? "lostpointercapture" : "pointerup", item.host, x, reason === "end-selected" ? 16 : reason === "start-selected" ? 19 : 10, extra));
      expect(selection.anchorNode).toBe(node); expect(selection.focusNode).toBe(node); expect(r.reading?.id).toBe(embed.id);
    }
  });
  test("scroll drift, raw excursions, cancellation, multiple contacts and stale or inactive sessions cannot activate a hold", async () => {
    for (const reason of ["drag", "raw", "cancel", "lost", "second", "barrel", "control", "right", "changed", "hidden", "inactive", "blur", "exit", "retire"]) {
      const h = setup(), { view, frame, idle, pen, advance } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { ranges } = selectionText(h, item); r.enterReading(embed.id);
      const control = h.document.createElement("button"); item.content.appendChild(control);
      r.pointer(pen("pointerdown", reason === "control" ? control : item.content, 60, 10, reason === "right" ? { button: 2, buttons: 2 } : {}));
      if (reason === "drag") r.pointer(pen("pointermove", item.content, 60, 30));
      if (reason === "raw") r.pointer(pen("pointerrawupdate", item.content, 60, 10, { getCoalescedEvents: () => [{ clientX: 90, clientY: 10 }] }));
      if (reason === "second") r.pointer(pen("pointerdown", item.content, 60, 10, { pointerId: 2 }));
      if (reason === "barrel") r.pointer(pen("pointerrawupdate", item.content, 60, 10, { buttons: 2 }));
      if (reason === "cancel" || reason === "lost") r.pointer(pen(reason === "cancel" ? "pointercancel" : "lostpointercapture", item.content, 60, 10));
      if (reason === "changed") frame.points[0].x++;
      if (reason === "hidden") h.document.hidden = true;
      if (reason === "inactive") view.app.workspace.activeLeaf = {};
      if (reason === "blur") view.onWindowBlur();
      if (reason === "exit") r.exitReading();
      if (reason === "retire") r.retire(embed.id, item);
      advance(500); expect(ranges).toEqual([]); expect(r.nativePointer).toBeFalsy(); expect(r.selection.timer).toBeNull();
      r.suspendReading();
    }
  });
  test("selection autoscrolls both axes under a stationary pointer, at every zoom, and stops on release", async () => {
    for (const small of [false, true]) for (const zoom of [.25, 1, 4]) for (const direction of [-1, 1]) {
      const h = setup(), { view, frame, idle, pen, advance, tick } = h;
      if (small) frame.points = frame.points.map(point => ({ ...point, x: 100 + (point.x - 100) * .6, y: 100 + (point.y - 100) * .5 }));
      const embed = view.engine.embeds.attach(frame.id, "Source"); view.zoom = zoom; view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { ranges, scale } = selectionText(h, item); r.enterReading(embed.id);
      r.pointer(pen("pointerdown", item.content, 60 * scale(), 10 * scale())); advance(450); expect(r.nativePointer).toBe(1);
      item.content.scrollLeft = item.content.scrollTop = 300;
      const x = direction > 0 ? Math.min(300 * scale(), 800) - 1 : 1, y = direction > 0 ? Math.min(160 * scale(), 1000) - 1 : 1;
      r.pointer(pen("pointermove", view.svg, x, y)); tick(); expect(r.selection.frame).not.toBeNull(); tick(16); const first = { x: item.content.scrollLeft, y: item.content.scrollTop }, calls = ranges.length;
      tick(16); expect((item.content.scrollLeft - first.x) * direction).toBeGreaterThan(0); expect((item.content.scrollTop - first.y) * direction).toBeGreaterThan(0);
      expect(ranges.length).toBeGreaterThan(calls); expect(r.selection.frame).not.toBeNull();
      r.pointer(pen("pointerup", view.svg, x, y)); const end = [item.content.scrollLeft, item.content.scrollTop]; tick(50);
      expect([item.content.scrollLeft, item.content.scrollTop]).toEqual(end); expect(r.selection.frame).toBeNull(); expect(r.scroll.motion).toBeNull();
      expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual([0, 0]); r.exitReading(); tick(400); expect([item.content.scrollLeft, item.content.scrollTop]).toEqual([0, 0]);
    }
  });
  test("nested selection edges scroll wide code locally and pass only boundary remainders to the viewport", async () => {
    const h = setup(), { view, frame, idle, pen, advance, tick } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content, { totalWidth: 500 }); const { node } = selectionText(h, item);
    const code = h.document.createElement("pre"); scroller(code, { width: 100, height: 40, totalWidth: 120, totalHeight: 40 }); item.content.appendChild(code); code.appendChild(node); node.parentElement = code;
    code.getBoundingClientRect = () => ({ left: 0, top: 0, right: 100, bottom: 40 }); r.enterReading(embed.id);
    r.pointer(pen("pointerdown", code, 60, 10)); advance(450); r.pointer(pen("pointermove", view.svg, 99, 10)); tick(16);
    expect(code.scrollLeft).toBeGreaterThan(0); expect(item.content.scrollLeft).toBe(0); tick(32); expect(code.scrollLeft).toBe(20); expect(item.content.scrollLeft).toBeGreaterThan(0);
    r.pointer(pen("pointermove", view.svg, 150, 80)); tick(16); const left = item.content.scrollLeft; tick(32); expect(item.content.scrollLeft).toBe(left);
    r.exitReading(); tick(400); expect(code.scrollLeft).toBe(0); expect(item.content.scrollLeft).toBe(0);
  });
  test("selection autoscroll cancels immediately on lifecycle changes, secondary input and bounds, retaining reading on blur", async () => {
    for (const reason of ["cancel", "lost", "second", "barrel", "blur", "hidden", "inactive", "changed", "exit", "retire", "reset", "destroy", "bounds"]) {
      const h = setup(), { view, frame, idle, pen, advance, tick } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); selectionText(h, item); r.enterReading(embed.id);
      r.pointer(pen("pointerdown", item.content, 60, 10)); advance(450); r.pointer(pen("pointermove", view.svg, 299, 159)); tick(16); expect(item.content.scrollTop).toBeGreaterThan(0);
      if (reason === "cancel" || reason === "lost") r.pointer(pen(reason === "cancel" ? "pointercancel" : "lostpointercapture", item.content, 299, 159));
      if (reason === "second") r.pointer(pen("pointerdown", item.content, 299, 159, { pointerId: 2 }));
      if (reason === "barrel") r.pointer(pen("pointerrawupdate", item.content, 299, 159, { buttons: 2 }));
      if (reason === "blur") view.onWindowBlur();
      if (reason === "hidden") h.document.hidden = true;
      if (reason === "inactive") view.app.workspace.activeLeaf = {};
      if (reason === "changed") frame.points[0].x++;
      if (["exit", "reset", "destroy"].includes(reason)) r[reason === "exit" ? "exitReading" : reason]();
      if (reason === "retire") r.retire(embed.id, item);
      if (reason === "bounds") { item.content.scrollLeft = 1700; item.content.scrollTop = 1840; }
      if (reason === "exit") tick(400);
      const position = [item.content.scrollLeft, item.content.scrollTop]; tick(32); tick(32);
      expect([item.content.scrollLeft, item.content.scrollTop]).toEqual(position); expect(r.selection.frame).toBeNull();
      if (reason === "blur") expect(r.reading?.id).toBe(embed.id); r.suspendReading();
    }
  });
  test("hold selection defers source refreshes and reduced-motion still allows deliberate edge scrolling without coast", async () => {
    const h = setup(), { view, frame, idle, pen, advance, tick, change } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); selectionText(h, item); r.enterReading(embed.id); view.motionQuery = { matches: true };
    r.pointer(pen("pointerdown", item.content, 60, 10)); change("# New\nUpdated during a hold"); await idle(); advance(450);
    expect(r.nativePointer).toBe(1); expect(item.content.firstChild.textContent).toContain("Content");
    r.pointer(pen("pointermove", view.svg, 299, 159)); tick(16); expect(item.content.scrollTop).toBeGreaterThan(0); expect(item.content.scrollTop).toBeLessThan(8);
    r.pointer(pen("pointerup", view.svg, 299, 159)); await idle(); expect(item.content.firstChild.textContent).toContain("Updated during a hold");
    expect(r.selection.frame).toBeNull(); expect(r.scroll.motion).toBeNull();
  });
  test("Shift drag also autoscrolls and resolves its endpoint inside the visible pane instead of neighbouring editors or scrollbar gutters", async () => {
    const h = setup(), { view, frame, idle, pen, tick } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.zoom = 2; view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { ranges, node } = selectionText(h, item); r.enterReading(embed.id);
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 200 });
    view.scrollEl.clientWidth = 388; view.scrollEl.clientHeight = 188;
    const caret = h.document.caretPositionFromPoint, points = []; h.document.caretPositionFromPoint = (x, y) => { points.push([x, y]); return caret(x, y); };
    r.pointer(pen("pointerdown", item.content, 120, 20, { pointerType: "mouse", shiftKey: true }));
    r.pointer(pen("pointermove", view.svg, 900, 800, { pointerType: "mouse" })); tick(16); const top = item.content.scrollTop; tick(16);
    expect(item.content.scrollTop).toBeGreaterThan(top); expect(points.at(-1)).toEqual([387, 187]); expect(ranges.at(-1)[0]).toBe(node); expect(ranges.at(-1)[1]).toBe(6);
    r.pointer(pen("pointermove", item.content, 200, 100, { pointerType: "mouse" })); expect(r.selection.frame).toBeNull();
    r.pointer(pen("pointerup", item.content, 200, 100, { pointerType: "mouse" })); expect(r.selection.active).toBeNull();
  });
  test("a held word remains the fixed end when selection crosses paragraphs in either document direction", async () => {
    const h = setup(), { view, frame, idle, pen, advance, document: doc } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { node, ranges } = selectionText(h, item); r.enterReading(embed.id);
    const before = doc.createElement("span"), after = doc.createElement("span"); item.content.append(before, after); before.nodeType = after.nodeType = 3; before.data = after.data = "another paragraph";
    before.compareDocumentPosition = other => other === node ? 4 : 0; after.compareDocumentPosition = other => other === node ? 2 : 0;
    const caret = doc.caretPositionFromPoint; doc.caretPositionFromPoint = (x, y) => x < 30 ? { offsetNode: before, offset: 3 } : x > 200 ? { offsetNode: after, offset: 7 } : caret(x, y);
    r.pointer(pen("pointerdown", item.content, 60, 10)); advance(450);
    r.pointer(pen("pointermove", view.svg, 230, 70)); expect(ranges.at(-1)).toEqual([node, 5, after, 7]);
    r.pointer(pen("pointermove", view.svg, 20, 70)); expect(ranges.at(-1)).toEqual([node, 10, before, 3]);
    r.pointer(pen("pointerup", view.svg, 20, 70)); expect(r.selection.frame).toBeNull();
  });
  test("themed scrollbar thumbs drag both axes with pen or mouse without native focus scrolling or release inertia", async () => {
    for (const pointerType of ["pen", "mouse"]) for (const axis of ["x", "y"]) {
      const { view, frame, idle, pen, tick } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id); scroller(item.content);
      item.content.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 160 }); renderer.enterReading(embed.id);
      const track = renderer.scrollbars.pages.get(embed.id).entries.get(item.content).get(axis).track;
      const before = view.getViewData(), start = axis === "x" ? [10, 155] : [295, 10], end = axis === "x" ? [70, 155] : [295, 70];
      renderer.pointer(pen("pointerdown", track, ...start, { pointerType })); expect(renderer.pointerContact.bar.axis).toBe(axis); expect(item.host.hasPointerCapture(1)).toBe(true);
      renderer.pointer(pen("pointermove", view.svg, ...end, { pointerType })); renderer.pointer(pen("pointerup", view.svg, ...end, { pointerType })); tick(16);
      expect(item.content[axis === "x" ? "scrollLeft" : "scrollTop"]).toBeGreaterThan(0); expect(renderer.scroll.motion).toBeNull(); expect(item.host.hasPointerCapture(1)).toBe(false);
      expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual([0, 0]); expect(view.getViewData()).toBe(before);
      renderer.exitReading(); tick(400); expect(item.content.scrollLeft).toBe(0); expect(item.content.scrollTop).toBe(0);
    }
  });
  test("overlay scrollbars preserve the page DOM and target nested scrolling at every zoom, then dispose on exit", async () => {
    for (const zoom of [.25, 1, 4]) {
      const { view, frame, idle, pen, tick, saves } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id), stage = item.content.firstChild;
      view.zoom = zoom; r.updateResolution(); scroller(item.content);
      const nested = view.svg.ownerDocument.createElement("pre"); scroller(nested, { width: 150, height: 40, totalWidth: 1000, totalHeight: 40 }); item.content.appendChild(nested);
      item.host.getBoundingClientRect = item.content.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300 * zoom, bottom: 160 * zoom });
      nested.getBoundingClientRect = () => ({ left: 20 * zoom, top: 40 * zoom, right: 170 * zoom, bottom: 80 * zoom });
      item.content.scrollTop = 7; nested.scrollLeft = 12; const before = view.getViewData(), count = view.engine.history.undoCount, transform = item.foreign.getAttribute("transform");
      r.enterReading(embed.id); const bars = r.scrollbars.pages.get(embed.id), entry = bars.entries.get(nested).get("x"), root = bars.entries.get(item.content).get("y");
      expect(item.content.firstChild).toBe(stage); expect(item.content.children).toEqual([stage, nested]); expect(bars.layer.parentNode).toBe(item.host);
      expect(item.foreign.getAttribute("transform")).toBe(transform); expect(root.track.style.left).toBe("290px");
      expect(entry.track.style.left).toBe("20px"); expect(entry.track.style.top).toBe("70px"); expect(entry.track.style.width).toBe("150px");
      expect(r.scrollTargets(entry.thumb, item)).toEqual([nested, item.content]);
      r.pointer(pen("pointerdown", entry.thumb, 25 * zoom, 75 * zoom));
      r.pointer(pen("pointermove", view.svg, 55 * zoom, 75 * zoom)); r.pointer(pen("pointerup", view.svg, 55 * zoom, 75 * zoom));
      expect(nested.scrollLeft).toBeGreaterThan(12); expect(item.content.scrollTop).toBe(7); expect(r.scroll.motion).toBeNull();
      const layer = bars.layer; bars.schedule(); r.exitReading(); tick(400);
      expect(layer.parentNode).toBeNull(); expect(bars.layer).toBeNull(); expect(bars.entries.size).toBe(0); expect(bars.frame).toBeNull();
      expect(nested.scrollLeft).toBe(0); expect(item.content.scrollTop).toBe(0); expect(item.content.firstChild).toBe(stage);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
    }
  });
  test("overlay bars follow DOM changes and coalesced scroll/resize events without leaving observers or frames after exit", async () => {
    const { view, frame, idle, tick, document: doc } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const resize = [], mutations = [];
    doc.defaultView.ResizeObserver = class {
      constructor(callback) { this.callback = callback; this.targets = new Set(); resize.push(this); }
      observe(element) { this.targets.add(element); }
      unobserve(element) { this.targets.delete(element); }
      disconnect() { this.targets.clear(); }
    };
    doc.defaultView.MutationObserver = class {
      constructor(callback) { this.callback = callback; mutations.push(this); }
      observe(element) { this.target = element; }
      disconnect() { this.target = null; }
    };
    const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); r.enterReading(embed.id); const bars = r.scrollbars.pages.get(embed.id);
    expect(resize[0].targets.has(item.content)).toBe(true); expect(mutations[0].target).toBe(item.content);
    const nested = doc.createElement("pre"); scroller(nested); item.content.appendChild(nested);
    resize[0].callback(); const frameId = bars.frame; mutations[0].callback(); item.content.events.scroll();
    expect(bars.frame).toBe(frameId); tick(); expect(bars.entries.has(nested)).toBe(true);
    nested.remove(); mutations[0].callback(); tick(); expect(bars.entries.has(nested)).toBe(false); expect(resize[0].targets.has(nested)).toBe(false);
    resize[0].callback(); r.exitReading(); tick(); expect(resize[0].targets.size).toBe(0); expect(mutations[0].target).toBeNull(); expect(bars.frame).toBeNull();
    expect(item.content.events.scroll).toBeUndefined(); resize[0].callback(); mutations[0].callback(); expect(bars.frame).toBeNull();
  });
  test("pen and mouse coast in every direction and at every zoom without canvas or drawing edits", async () => {
    for (const pointerType of ["pen", "mouse"]) for (const direction of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]) for (const zoom of [.25, 1, 4]) {
      const { view, frame, idle, pen, advance, tick, saves } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.zoom = zoom; view.renderAll(); await idle();
      const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id); scroller(item.content); item.content.scrollLeft = item.content.scrollTop = 500;
      renderer.enterReading(embed.id); const before = view.getViewData(), count = view.engine.history.undoCount, [x, y] = direction;
      renderer.pointer(pen("pointerdown", item.content, 230, 190, { pointerType })); advance(16);
      renderer.pointer(pen("pointerrawupdate", item.content, 230 - x * 12, 190 - y * 12, { pointerType })); advance(16);
      renderer.pointer(pen("pointermove", item.content, 230 - x * 24, 190 - y * 24, { pointerType })); advance(4);
      renderer.pointer(pen("pointerup", item.content, 230 - x * 24, 190 - y * 24, { pointerType }));
      const left = item.content.scrollLeft, top = item.content.scrollTop; expect(renderer.scroll.motion?.kind).toBe("coast"); tick(16);
      if (x) expect((item.content.scrollLeft - left) * x).toBeGreaterThan(0); else expect(item.content.scrollLeft).toBe(left);
      if (y) expect((item.content.scrollTop - top) * y).toBeGreaterThan(0); else expect(item.content.scrollTop).toBe(top);
      expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual([0, 0]); expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
      renderer.exitReading(); tick(400); expect(item.content.scrollLeft).toBe(0); expect(item.content.scrollTop).toBe(0); expect(renderer.scroll.frame).toBeNull();
    }
  });
  test("reading coasts stop on cancellation, a held release, reduced motion, another contact, blur and retirement", async () => {
    for (const reason of ["cancel", "lost", "second", "pause", "reduce", "new", "wheel", "blur", "retire"]) {
      const { view, frame, idle, pen, advance, tick } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id); scroller(item.content); renderer.enterReading(embed.id);
      if (reason === "reduce") view.motionQuery = { matches: true };
      renderer.pointer(pen("pointerdown", item.content, 230, 190)); advance(16); renderer.pointer(pen("pointermove", item.content, 200, 150));
      if (reason === "second") renderer.pointer(pen("pointerdown", item.content, 210, 160, { pointerId: 2 }));
      advance(reason === "pause" ? 100 : 4); renderer.pointer(pen(reason === "cancel" ? "pointercancel" : reason === "lost" ? "lostpointercapture" : "pointerup", item.content, 200, 150));
      if (reason === "new") renderer.pointer(pen("pointerdown", item.content, 230, 190));
      if (reason === "wheel") renderer.wheel({ target: item.content, deltaY: 80, preventDefault() {}, stopPropagation() {} });
      if (reason === "blur") view.onWindowBlur();
      if (reason === "retire") renderer.retire(embed.id, item);
      const top = item.content.scrollTop; tick(16);
      if (reason === "wheel") expect(renderer.scroll.motion?.kind).toBe("wheel");
      else { expect(renderer.scroll.motion).toBeNull(); expect(item.content.scrollTop).toBe(top); }
      if (reason === "blur") expect(renderer.reading?.id).toBe(embed.id);
    }
  });
  test("wheel smoothing accumulates notches, normalizes both axes and Shift, and respects reduced motion and settings", async () => {
    const { view, frame, idle, tick } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id); scroller(item.content); renderer.enterReading(embed.id);
    const wheel = extra => renderer.wheel({ target: item.content, deltaX: 0, deltaY: 120, preventDefault() {}, stopPropagation() {}, ...extra });
    wheel(); expect(item.content.scrollTop).toBe(0); tick(16); expect(item.content.scrollTop).toBeGreaterThan(0); expect(item.content.scrollTop).toBeLessThan(120);
    wheel(); tick(2000); expect(item.content.scrollTop).toBeCloseTo(240, 6); expect(renderer.scroll.frame).toBeNull();
    wheel({ deltaX: 3, deltaY: 2, deltaMode: 1 }); tick(2000); expect(item.content.scrollLeft).toBeCloseTo(48, 6); expect(item.content.scrollTop).toBeCloseTo(272, 6);
    wheel({ deltaY: 1, deltaMode: 2, shiftKey: true }); tick(2000); expect(item.content.scrollLeft).toBeCloseTo(208, 6);
    wheel({ deltaX: 1, deltaY: 1, deltaMode: 2 }); tick(2000); expect(item.content.scrollLeft).toBeCloseTo(508, 6); expect(item.content.scrollTop).toBeCloseTo(432, 6);
    view.smoothScroll = false; wheel({ deltaY: 30 }); expect(item.content.scrollTop).toBeCloseTo(462, 6); expect(renderer.scroll.motion).toBeNull();
    view.smoothScroll = true; view.motionQuery = { matches: true }; wheel({ deltaY: -20 }); expect(item.content.scrollTop).toBeCloseTo(442, 6); expect(renderer.scroll.motion).toBeNull();
  });
  test("rounded nested scroll bounds keep fractional motion local, stop blocked axes, and reverse without hidden wheel backlog", async () => {
    const { view, frame, idle, tick, pen, advance } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id), code = view.svg.ownerDocument.createElement("pre"), inline = view.svg.ownerDocument.createElement("code");
    scroller(item.content, { totalWidth: 300, round: true }); scroller(code, { width: 100, height: 40, totalWidth: 300, totalHeight: 40, round: true });
    inline.clientWidth = 100; inline.scrollWidth = 300; code.appendChild(inline); item.content.appendChild(code); renderer.enterReading(embed.id);
    renderer.wheel({ target: inline, deltaX: 100, deltaY: 80, preventDefault() {}, stopPropagation() {} });
    for (let i = 0; i < 80; i++) tick(16);
    expect(code.scrollLeft).toBe(100); expect(item.content.scrollTop).toBe(80); expect(item.content.scrollLeft).toBe(0); expect(inline.scrollLeft).toBe(0);
    renderer.pointer(pen("pointerdown", code, 230, 190)); advance(16); renderer.pointer(pen("pointermove", code, 210, 170)); advance(4); renderer.pointer(pen("pointerup", code, 210, 170));
    for (let i = 0; i < 100; i++) tick(16);
    expect(code.scrollLeft).toBe(200); expect(item.content.scrollTop).toBeGreaterThan(100); expect(renderer.scroll.motion).toBeNull();
    const wheel = x => renderer.wheel({ target: inline, deltaX: x, deltaY: 0, preventDefault() {}, stopPropagation() {} });
    wheel(500); tick(16); expect(renderer.scroll.motion).toBeNull(); wheel(-30); tick(16); expect(code.scrollLeft).toBeLessThan(200); tick(2000); expect(code.scrollLeft).toBe(170);
    renderer.exitReading(); tick(400); expect(code.scrollLeft).toBe(0); expect(item.content.scrollTop).toBe(0);
  });
  test("unrelated keys, barrel and mouse buttons, tool shortcuts and focus changes keep reading active", async () => {
    const { view, frame, idle, pen, tick, saves } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"), card = view.engine.flashcards.create(frame.id);
    view.flashcards.revealed.add(card.id); view.renderAll(); await idle(); const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id);
    scroller(item.content); renderer.enterReading(embed.id); const before = view.getViewData(), count = view.engine.history.undoCount;
    const key = (code, extra = {}) => view.onKeyDown({ code, target: view.scrollEl, preventDefault() {}, stopPropagation() {}, ...extra });
    for (const code of ["KeyA", "KeyT", "Enter", "Space", "ArrowDown", "PageDown", "Tab"]) { key(code); expect(renderer.reading?.id).toBe(embed.id); }
    for (const code of ["KeyZ", "KeyY"]) key(code, { ctrlKey: true });
    let prevented = 0; renderer.keyPress({ code: "Space", target: view.scrollEl, preventDefault() { prevented++; }, stopPropagation() {} }); expect(prevented).toBe(1);
    renderer.keyPress({ key: " ", target: view.svg.ownerDocument.createElement("input"), preventDefault() { prevented++; } }); expect(prevented).toBe(1);
    for (const pointerType of ["mouse", "pen"]) {
      const down = pen("pointerdown", item.content, 230, 190, { pointerType, button: 2, buttons: 2 });
      renderer.pointer(down); view.onPointerDown(down); const up = pen("pointerup", view.svg, 230, 190, { pointerType, button: 2, buttons: 0 }); renderer.pointer(up); view.onPointerEnd(up);
      expect(renderer.reading?.id).toBe(embed.id); expect(view.panState).toBeNull(); expect(view.drawing).toBe(false);
    }
    for (const type of ["pointermove", "pointerrawupdate"]) {
      const event = pen(type, view.svg, 700, 500, { buttons: 2 });
      if (type === "pointermove") view.onPointerMove(event); else view.onPointerRawUpdate(event);
      expect(view.panState?.mode).toBe("button"); expect(renderer.reading?.id).toBe(embed.id);
      view.onPointerEnd(pen("pointerup", view.svg, 700, 500, { buttons: 0 })); expect(view.panState).toBeNull();
    }
    expect(view.activateTool("transform")).toBe(false); expect(view.toolHost.activate("transform")).toBe(false); expect(view.toolHost.mode).toBeNull();
    view.onWindowBlur(); tick(32); expect(renderer.reading?.id).toBe(embed.id); expect(view.flashcards.isOpen(card.id)).toBe(true); expect(item.host.inert).toBe(false);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves()).toBe(0);
    key("Escape"); expect(renderer.reading).toBeNull(); expect(view.nodeGroup.getAttribute("mask")).toBeNull();
  });
  test("right mouse and pen barrel drag the canvas inside or outside reading without scrolling text, links, ink or Undo", async () => {
    for (const pointerType of ["mouse", "pen"]) for (const inside of [false, true]) {
      const { view, frame, idle, pen, advance, tick, opened, saves } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); r.enterReading(embed.id);
      item.content.scrollTop = 70; item.content.scrollLeft = 40;
      view.surfaceWidth = view.surfaceHeight = 4000; view.scrollEl.scrollWidth = view.scrollEl.scrollHeight = 4000; view.maybeGrow = () => {};
      view.setCameraScroll(800, 900); const before = view.getViewData(), count = view.engine.history.undoCount;
      const link = view.svg.ownerDocument.createElement("a"); link.setAttribute("data-href", "Other"); item.content.appendChild(link);
      const target = inside ? link : view.svg, extra = { pointerType, button: 2, buttons: 2 };
      const down = pen("pointerdown", target, 250, 200, extra); r.pointer(down); view.onPointerDown(down);
      expect(view.panState?.mode).toBe("button"); expect(r.hasContact).toBe(true); expect(view.alternativeButton.press).toBeNull();
      advance(16); const move = pen("pointermove", view.svg, 213, 177, extra); r.pointer(move); view.onPointerMove(move);
      expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual([837, 923]);
      expect([item.content.scrollLeft, item.content.scrollTop]).toEqual([40, 70]);
      advance(100); const up = pen("pointerup", view.svg, 213, 177, { ...extra, buttons: 0 }); r.pointer(up); view.onPointerEnd(up);
      expect(view.panState).toBeNull(); expect(r.hasContact).toBe(false); expect(r.reading?.id).toBe(embed.id);
      expect(r.ownsInput(up)).toBe(true); expect(item.host.classList.contains("is-reading")).toBe(true);
      item.content.events.click({ target: link, detail: 1, preventDefault() {}, stopImmediatePropagation() {} });
      expect(opened).toEqual([]); expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count);
      expect(saves()).toBe(0); expect(view.drawing).toBe(false); expect(r.scroll.motion).toBeNull();
      r.exitReading(); tick(400); expect([item.content.scrollLeft, item.content.scrollTop]).toEqual([0, 0]);
      expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual([837, 923]);
    }
  });
  test("an in-contact barrel switch reuses scroll or selection capture, cancels hold and defers source refresh until navigation ends", async () => {
    for (const selected of [false, true]) {
      const h = setup(), { view, frame, idle, pen, advance, change } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { node, selection, ranges } = selectionText(h, item); r.enterReading(embed.id);
      view.surfaceWidth = view.surfaceHeight = 4000; view.scrollEl.scrollWidth = view.scrollEl.scrollHeight = 4000; view.maybeGrow = () => {}; view.setCameraScroll(800, 900);
      r.pointer(pen("pointerdown", item.content, 60, 10)); if (selected) advance(450);
      expect(item.host.hasPointerCapture(1)).toBe(true);
      let releases = 0; const release = item.host.releasePointerCapture; item.host.releasePointerCapture = id => { releases++; release.call(item.host, id); };
      const start = pen("pointerrawupdate", item.content, 60, 10, { button: 2, buttons: 2 }); r.pointer(start); view.onPointerRawUpdate(start);
      expect(view.panState.captureTarget).toBe(item.host); expect(releases).toBe(0); expect(r.pointerContact).toBeNull(); expect(r.nativePointer).toBeNull();
      expect(r.selection.timer).toBeNull(); expect(r.selection.frame).toBeNull();
      const rangeCount = ranges.length, stage = item.content.firstChild; change("# Revised\nUpdated after navigation"); await idle();
      expect(item.content.firstChild).toBe(stage); expect(r.pendingRefresh).toBe(true);
      advance(16); view.onPointerRawUpdate(pen("pointerrawupdate", item.host, 40, 5, { buttons: 2 }));
      expect([view.scrollEl.scrollLeft, view.scrollEl.scrollTop]).toEqual([820, 905]); expect(item.content.scrollTop).toBe(0);
      view.onPointerEnd(pen("lostpointercapture", view.svg, 40, 5)); expect(view.panState).not.toBeNull();
      advance(100); view.onPointerEnd(pen("pointerup", item.host, 40, 5, { button: 2, buttons: 0 })); await idle();
      expect(view.panState).toBeNull(); expect(releases).toBe(1); expect(item.content.firstChild.textContent).toContain("Updated after navigation");
      expect(ranges.length).toBe(rangeCount); if (selected) expect(selection.anchorNode).toBe(node);
      expect(r.reading?.id).toBe(embed.id); expect(r.hasContact).toBe(false); expect(view.drawing).toBe(false);
    }
  });
  test("reading navigation cancellation, capture loss, focus loss and exit release capture without starting coast or clearing text selection", async () => {
    for (const reason of ["cancel", "lost", "blur", "hidden", "exit", "retire", "changed", "document", "inactive", "second"]) {
      const h = setup(), { view, frame, idle, pen, advance, tick } = h, embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
      const r = view.markdownEmbeds, item = r.items.get(embed.id); scroller(item.content); const { node, selection } = selectionText(h, item); r.enterReading(embed.id);
      selection.setBaseAndExtent(node, 5, node, 10); view.maybeGrow = () => {};
      r.pointer(pen("pointerdown", item.content, 60, 10, { button: 2, buttons: 2 })); const capture = view.panState.captureTarget;
      advance(16); r.pointer(pen("pointermove", capture, 40, 5, { buttons: 2 }));
      if (reason === "blur") view.onWindowBlur();
      else if (reason === "hidden") { h.document.hidden = true; r.suspendReading(); }
      else if (reason === "exit") r.exitReading();
      else if (reason === "retire") r.retire(embed.id, item);
      else if (["changed", "document", "inactive", "second"].includes(reason)) {
        if (reason === "changed") frame.points[0].x++;
        if (reason === "document") view.engine.document = view.engine.document.constructor.fromJSON(view.getViewData());
        if (reason === "inactive") view.app.workspace.activeLeaf = {};
        if (reason === "second") r.pointer(pen("pointerdown", capture, 45, 10, { pointerId: 2, isPrimary: false }));
        view.onPointerMove(pen("pointermove", capture, 30, 4, { buttons: 2 }));
        expect(view.panState).toBeNull();
        view.onPointerEnd(pen("pointerup", capture, 30, 4, { buttons: 0 }));
      }
      else view.onPointerEnd(pen(reason === "cancel" ? "pointercancel" : "lostpointercapture", capture, 40, 5));
      tick(50); expect(view.panState).toBeNull(); expect(view.panInertia).toBeNull(); expect(view.panInertiaFrame).toBeNull();
      expect(r.hasContact).toBe(false); expect(capture.hasPointerCapture(1)).toBe(false);
      if (!["exit", "retire", "changed"].includes(reason)) { expect(r.reading?.id).toBe(embed.id); expect(selection.anchorNode).toBe(node); }
      else expect(r.reading).toBeNull();
      const up = pen("pointerup", view.svg, 40, 5, { buttons: 0 }); r.pointer(up); view.onPointerEnd(up); expect(view.drawing).toBe(false);
    }
  });
  test("nested axis restrictions pass hidden overflow onward and release inertia follows a recent reversal", async () => {
    const { view, frame, idle, pen, advance, tick } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id), nested = view.svg.ownerDocument.createElement("div");
    scroller(item.content); scroller(nested); nested.style.overflowX = "hidden"; nested.style.overflowY = "auto"; item.content.appendChild(nested); renderer.enterReading(embed.id);
    renderer.scrollContent(renderer.scrollTargets(nested, item), 20, 30); expect(nested.scrollLeft).toBe(0); expect(nested.scrollTop).toBe(30); expect(item.content.scrollLeft).toBe(20); expect(item.content.scrollTop).toBe(0);
    renderer.pointer(pen("pointerdown", item.content, 230, 190)); advance(16); renderer.pointer(pen("pointermove", item.content, 230, 150));
    advance(40); renderer.pointer(pen("pointermove", item.content, 230, 185)); advance(4); renderer.pointer(pen("pointerup", item.content, 230, 185));
    const top = item.content.scrollTop; tick(16); expect(item.content.scrollTop).toBeLessThan(top);
  });
  test("native selection and scrollbar contacts defer source updates and link dragging never activates a compatibility click", async () => {
    const { view, frame, idle, pen, opened, change } = setup(), embed = view.engine.embeds.attach(frame.id, "Source"); view.renderAll(); await idle();
    const renderer = view.markdownEmbeds, item = renderer.items.get(embed.id); scroller(item.content);
    item.content.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 160 }); renderer.enterReading(embed.id);
    const track = renderer.scrollbars.pages.get(embed.id).entries.get(item.content).get("y").track;
    expect(renderer.pointer(pen("pointerdown", track, 295, 100, { pointerType: "mouse" }))).toBe(true); expect(renderer.pointerContact.bar.axis).toBe("y");
    change("# Changed\nUpdated while selecting"); await idle(); expect(item.content.firstChild.textContent).toContain("Content");
    renderer.pointer(pen("pointerup", view.svg, 295, 100, { pointerType: "mouse" })); await idle(); expect(item.content.firstChild.textContent).toContain("Updated while selecting");
    const link = view.svg.ownerDocument.createElement("a"); link.setAttribute("data-href", "Other"); item.content.appendChild(link);
    renderer.pointer(pen("pointerdown", link, 230, 190, { pointerType: "mouse" })); renderer.pointer(pen("pointermove", view.svg, 200, 160, { pointerType: "mouse" })); renderer.pointer(pen("pointerup", view.svg, 200, 160, { pointerType: "mouse" }));
    item.content.events.click({ target: link, detail: 1, preventDefault() {}, stopImmediatePropagation() {} }); expect(opened).toEqual([]);
    renderer.pointer(pen("pointerdown", link, 230, 190, { pointerType: "mouse" })); renderer.pointer(pen("pointerup", link, 230, 190, { pointerType: "mouse", ctrlKey: true }));
    expect(opened).toEqual([["Other", "Notes/Source.md", true]]);
  });
});

describe("flashcards on the canvas",()=>{
  function canvasContexts(document) {
    const contexts=[];
    for(const name of ["createElement","createElementNS"]) {
      const create=document[name];document[name]=(...args)=>{
        const el=create(...args);
        if(args.at(-1)==="canvas") {
          const calls=[],ctx=new Proxy({calls,globalAlpha:1,createRadialGradient:()=>({addColorStop(){}}),
            getImageData:()=>({data:[180,180,170,255]}),createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)})},
          {get:(target,key)=>key in target?target[key]:(...values)=>calls.push([key,...values])});
          el.getContext=()=>ctx;contexts.push(ctx);
        }
        return el;
      };
    }
    return contexts;
  }
  function setup(mode="free-dots") {
    const h=harness(mode),{view}=h,cards=h.attachFlashcards(),{createStroke}=require("../engine/geometry");
    view.engine.configure({symbols:{enabled:false},arrowGestures:false}); view.saveNow=()=>{};
    const shape=createStroke([{x:100,y:100},{x:400,y:100},{x:400,y:300},{x:100,y:300},{x:100,y:100}],{id:"frame"});shape.primitive="rectangle";shape.barrier=true;
    view.engine.document.addWetStroke(shape);
    const answer=createStroke([{x:150,y:150},{x:350,y:250}],{id:"answer",preserveInk:true});view.engine.document.addWetStroke(answer);
    const card=view.engine.flashcards.create(shape.id);view.renderAll();
    const pen=(x,y,type="pointermove",extra={})=>({...h.event(x,y,type),pointerType:"pen",buttons:type==="pointerup"?0:1,stopPropagation(){},...extra});
    const tap=(x=200,y=200)=>{view.onPointerDown(pen(x,y,"pointerdown"));h.advance(30);view.onPointerEnd(pen(x,y,"pointerup"));};
    return {...h,cards,shape,answer,card,pen,tap};
  }
  test("tap reveals immediately without ink, history, save or compilation; revealed dots are ordinary handwriting",()=>{
    const {view,cards,card,tap,advance}=setup(),before=view.getViewData(),undo=view.engine.history.undoCount;let saves=0;view.saveNow=()=>saves++;
    tap();expect(cards.isOpen(card.id)).toBe(true);expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(undo);expect(saves).toBe(0);
    expect(view.activeGroup.children).toHaveLength(0);expect(view.drawing).toBe(false);
    tap();expect(cards.isOpen(card.id)).toBe(true);expect(view.engine.getContentStrokes()).toHaveLength(3);
    cards.hide(card.id,false);expect(cards.isOpen(card.id)).toBe(false);expect(cards.controls.get(card.id).close.hidden).toBe(true);
    expect(saves).toBe(0);
  });
  test("ordinary saved rectangles share the frame menu and keep their interior writable", () => {
    const { view, cards, card, shape, tap, advance } = setup();
    view.engine.flashcards.remove(card.id); view.engine.setCallout(shape.id, { color: { kind: "theme", role: "orange" } }); view.renderAll();
    const before = view.engine.getContentStrokes().length; tap(240, 190); expect(view.engine.getContentStrokes()).toHaveLength(before + 1);
    const count = view.engine.history.undoCount; tap(200, 100); advance(40); tap(200, 100);
    expect(cards.menu?.id).toBe(`rectangle:${shape.id}`); expect(cards.menu.buttons.map(item => item.action)).toEqual(["embed", "create", "callout"]);
    expect(view.engine.history.undoCount).toBe(count);
    cards.action("remove-callout", `rectangle:${shape.id}`); expect(shape.callout).toBeUndefined(); expect(view.engine.flashcards.all).toHaveLength(0);
    view.engine.undo(); view.renderAll(); expect(view.engine.getContentStrokes().find(s => s.id === shape.id).callout).toBeDefined();
    const raw = view.getViewData(); view.engine.load(raw); view.renderAll(); cards.resume();
    tap(200, 100); advance(40); tap(200, 100); expect(cards.menu?.id).toBe(`rectangle:${shape.id}`);
  });
  test("frame menus align their divider as descriptions change, fade once on close and retire the snapshot on reopen or teardown", () => {
    const { view, cards, card, document, timers } = setup(), animations = recordAnimations(document, "createElement"), create = document.createElement;
    let headerHeight = 50;
    document.createElement = (...args) => {
      const element = create(...args), rect = element.getBoundingClientRect;
      element.getBoundingClientRect = () => element.className?.includes("graphite-context-menu") ? { top: parseFloat(element.style.top) || 0, width: 296, height: 220 } :
        element.className === "graphite-context-header" ? { bottom: (parseFloat(element.closest(".graphite-context-menu").style.top) || 0) + headerHeight } : rect.call(element);
      return element;
    };
    const before = view.getViewData(), undo = view.engine.history.undoCount; let saves = 0; view.saveNow = () => saves++;
    cards.openMenu(card.id, null, { clientY: 300 }); const menu = cards.menu, entrance = animations.find(animation => animation.element === menu.element);
    expect(menu.element.style.left).toBe("416px");
    expect(menu.element.style.top).toBe("235px"); expect(menu.shell.header.getBoundingClientRect().bottom).toBe(285);
    headerHeight = 78; cards.refreshMenuActions(); menu.shell.resize();
    expect(menu.element.style.top).toBe("207px"); expect(menu.shell.header.getBoundingClientRect().bottom).toBe(285);
    expect(animations.filter(animation => animation.element === menu.element)).toHaveLength(1);
    cards.closeMenu(); const exit = animations.at(-1);
    expect(entrance.cancelled).toBe(true); expect(exit.options.duration).toBe(100); expect(exit.keyframes.at(-1)).toEqual({ opacity: 0 });
    expect(menu.element.parentNode).toBeNull(); expect(cards.menu).toBeNull(); expect(cards.handleUI({ type: "pointerdown", button: 0, target: view.svg })).toBe(false);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo); expect(saves).toBe(0);
    cards.openMenu(card.id); expect(exit.cancelled).toBe(true); expect(exit.element.parentNode).toBeNull(); expect(cards.menu.cursorY).toBeNull();
    const fallback = animations.find(animation => animation.element === cards.menu.element); expect(fallback.keyframes[0].translate).toBe("0 7px");
    cards.closeMenu(); const last = animations.at(-1); cards.destroy();
    expect(last.cancelled).toBe(true); expect(last.element.parentNode).toBeNull(); expect(timers.size).toBe(0);
  });
  test("CallOut picker is inert until assignment and does not alter flashcard reveal", () => {
    const h = setup(), { view, cards, card, shape, tap } = h;
    const picker = h.attachColors(); tap(); expect(cards.isOpen(card.id)).toBe(true);
    cards.openMenu(card.id); cards.action("callout", card.id);
    const data = view.getViewData(), count = view.engine.history.undoCount;
    expect(picker.session.strokeId).toBe(shape.id); expect(view.getViewData()).toBe(data);
    expect(picker.element.getAttribute("aria-label")).toBe("Заливка");
    picker.action("role:green"); expect(shape.callout.color).toEqual({ kind: "theme", role: "green" });
    expect(cards.menu.buttons.at(-1).action).toBe("callout"); expect(cards.menu.buttons.at(-1).label).toBe("Заливка");
    expect(cards.isOpen(card.id)).toBe(true); expect(cards.menu).not.toBeNull(); expect(view.engine.history.undoCount).toBe(count + 1);
    picker.close(); cards.action("remove", card.id); expect(shape.callout).toBeDefined();
  });
  test("outside CallOut taps close the frame menu with matching motion and preserve the revealed answer", () => {
    const h = setup(), { view, cards, card, shape, tap, document, advance, timers } = h, picker = h.attachColors();
    const animations = recordAnimations(document, "createElement"); tap(); cards.openMenu(card.id); cards.action("callout", card.id);
    const parent = cards.menu.element, before = view.getViewData(), count = view.engine.history.undoCount;
    let saves = 0; view.saveNow = () => saves++;
    const pointer = type => ({ ...h.event(700, 700, type), target: view.svg, pointerType: "touch", stopImmediatePropagation() {} });
    picker.pointer(pointer("pointerdown")); picker.pointer(pointer("pointerup"));
    expect(picker.session).toBeNull(); expect(cards.menu).toBeNull(); expect(parent.parentNode).toBeNull(); expect(cards.isOpen(card.id)).toBe(true);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(count); expect(saves).toBe(0); expect(shape.callout).toBeUndefined();
    const exits = animations.filter(animation => picker.exits.has(animation.element) && animation.options.duration === 120); expect(exits).toHaveLength(2);
    for (const exit of exits) { expect(exit.options.duration).toBe(120); expect(exit.keyframes.at(-1)).toEqual({ opacity: 0, translate: "0 5px" }); }
    advance(120); expect(picker.exits.size).toBe(0); expect(timers.size).toBe(0);
  });
  test("coincident rectangle frames require an explicit owner choice", () => {
    const { view, cards, card, shape, tap, advance } = setup();
    view.engine.flashcards.remove(card.id);
    view.engine.document.addWetStroke({ ...shape, id: "other-frame", points: shape.points.map(p => ({ ...p })) }); view.renderAll();
    tap(200, 100); advance(40); tap(200, 100);
    expect(cards.menu.buttons).toHaveLength(2); expect(cards.menu.buttons.every(item => item.action.startsWith("choose:"))).toBe(true);
    expect(cards.menu.cursorY).toBe(100);
    cards.action("choose:rectangle:other-frame", cards.menu.id); expect(cards.menu.id).toBe("rectangle:other-frame");
    expect(cards.menu.cursorY).toBe(100); expect(cards.menu.shell.anchor.bottom).toBe(100);
    expect(cards.menu.buttons.map(item => item.action)).toEqual(["embed", "create", "callout"]);
  });
  test("concealed drags, coalesced excursions, cancelled and long contacts cannot reveal or create hidden ink",()=>{
    for(const kind of ["drag","raw","cancel","lost","long"]) {
      const {view,cards,card,pen,advance}=setup(),before=view.getViewData();
      view.onPointerDown(pen(200,200,"pointerdown"));
      if(kind==="drag"){view.onPointerMove(pen(250,200));view.onPointerMove(pen(200,200));}
      if(kind==="raw")view.onPointerRawUpdate(pen(200,200,"pointerrawupdate",{getCoalescedEvents:()=>[pen(250,200)]}));
      if(kind==="long")advance(300);
      view.onPointerEnd(pen(200,200,kind==="cancel"?"pointercancel":kind==="lost"?"lostpointercapture":"pointerup"));
      expect(cards.isOpen(card.id)).toBe(false);expect(view.getViewData()).toBe(before);expect(view.drawing).toBe(false);
    }
  });
  test("pointerout caused by capture from a child ink path does not cancel a flashcard tap",()=>{
    const {view,cards,card,pen,advance}=setup();
    view.onPointerDown(pen(200,200,"pointerdown"));
    view.onPointerEnd(pen(200,200,"pointerout",{relatedTarget:view.svg}));
    expect(cards.contact).not.toBeNull();expect(view.pressMode).toBe("flashcard");
    advance(30);view.onPointerEnd(pen(200,200,"pointerup"));
    expect(cards.isOpen(card.id)).toBe(true);expect(view.engine.getContentStrokes()).toHaveLength(2);
  });
  test("hidden cards outrank link/tag boxes and remove concealed ink from semantic selection",()=>{
    const {view,cards,card,answer,tap,pen}=setup();
    view.engine.tags.add([answer.id],"#answer");view.engine.widths.set([answer.id],50);view.renderAll();
    expect(view.strokeLinks.hit(pen(200,200))).toBeNull();expect(cards.selectable([answer])).toEqual([]);expect(cards.protects(answer)).toBe(true);
    expect(view.strokeLinks.editCandidates(pen(200,200))).toEqual([]);
    tap();expect(view.strokeLinks.hit(pen(200,200))?.tagOnly).toBe(true);expect(cards.selectable([answer])).toHaveLength(1);expect(cards.protects(answer)).toBe(false);
    cards.hide(card.id,false);expect(view.strokeLinks.sourceBoxes).toEqual([]);
  });
  test("partial exit preserves reveal, full exit closes it, and same-data save echoes preserve it",()=>{
    const {view,cards,card,tap}=setup();tap();const before=view.getViewData();view.setViewData(before);expect(cards.isOpen(card.id)).toBe(true);
    const bounds=view.svg.getBoundingClientRect;view.svg.getBoundingClientRect=()=>({left:-200,top:0,right:600,bottom:1000});cards.updateViewport();expect(cards.isOpen(card.id)).toBe(true);
    view.svg.getBoundingClientRect=()=>({left:-500,top:0,right:300,bottom:1000});cards.updateViewport();expect(cards.isOpen(card.id)).toBe(false);
    view.svg.getBoundingClientRect=bounds;cards.updateViewport();expect(cards.isOpen(card.id)).toBe(false);
  });
  test("many offscreen cards share one layout snapshot while retaining every compositor guard",()=>{
    const {view,cards,card}=setup(),{createStroke}=require("../engine/geometry");
    for(let i=0;i<120;i++) {
      const y=2000+i*100,stroke=createStroke([{x:100,y},{x:400,y},{x:400,y:y+80},{x:100,y:y+80},{x:100,y}],{id:`far-${i}`});
      stroke.primitive="rectangle";view.engine.document.addWetStroke(stroke);
      view.engine.document.flashcards.push({id:`card-${i}`,ownerStrokeIds:[stroke.id],createdAt:i});
    }
    view.renderAll();let reads=0;
    for(const element of [view.svg,view.scrollEl]) {
      const rect=element.getBoundingClientRect.bind(element);element.getBoundingClientRect=()=>{reads++;return rect();};
    }
    cards.updateViewport();
    expect(reads).toBe(2);expect(cards.renderer.guards.size).toBe(121);expect(cards.controls.size).toBe(121);
    expect([...cards.renderer.items.keys()]).toEqual([card.id]);
    for(const [id,guard]of cards.renderer.guards)if(id!==card.id)expect(guard.polygon.style.display).toBe("");
    view.svg.getBoundingClientRect=()=>({left:0,top:-2000,right:800,bottom:-1000});cards.updateViewport();
    expect(cards.renderer.items.has("card-0")).toBe(true);expect(cards.renderer.items.has(card.id)).toBe(false);
  });
  test("zoom preserves idle and dispersing card-local dust through preview, commit and pan",()=>{
    for(const mode of ["free-dots","a4-grid"])for(const reduced of [false,true])for(const revealing of reduced?[false]:[false,true]) {
      const h=zoomHarness(mode),{view}=h,cards=h.attachFlashcards(),{createStroke}=require("../engine/geometry");
      view.motionQuery={matches:reduced};view.saveNow=()=>{};
      const frame=createStroke([{x:200,y:150},{x:320,y:150},{x:320,y:240},{x:200,y:240},{x:200,y:150}],{id:"dust-frame"});
      frame.primitive="rectangle";view.engine.document.addWetStroke(frame);
      view.engine.document.flashcards=[{id:"dust-card",ownerStrokeIds:[frame.id],createdAt:0}];view.renderAll();
      view.setSurfaceHeight(20000);
      view.setCameraScroll(-view.canvasOrigin.x,-view.canvasOrigin.y);
      cards.updateViewport();
      const renderer=cards.renderer,before=view.getViewData(),history=view.engine.history.undoCount;
      if(revealing) {
        const item=renderer.items.get("dust-card");item.ctx=new Proxy({}, {get:()=>()=>{}});item.texture.mask={canvas:{},factor:1};
        h.advance(50000);cards.reveal("dust-card",{x:260,y:195});h.advance(88);
      }
      const sample=()=>{
        if(cards.viewportPending)cards.updateViewport();
        const dots=[],viewport=cards.viewport(),scroll=view.scrollEl.getBoundingClientRect();
        const ctx=new Proxy({globalAlpha:1,arc(x,y,radius){
          dots.push({x,y,radius,color:this.fillStyle,opacity:this.globalAlpha,
            screenX:scroll.left+(x-viewport.minX)*view.zoom,screenY:scroll.top+(y-viewport.minY)*view.zoom,screenRadius:radius*view.zoom});
        }},{get:(target,key)=>key in target?target[key]:()=>{}});
        const item=renderer.items.get("dust-card");expect(item.crop).toEqual(item.card.box);
        if(revealing) {expect(cards.isOpen("dust-card")).toBe(true);expect(cards.transitions.has("dust-card")).toBe(true);}
        item.ctx=ctx;renderer.paint(revealing?50088:50000);return dots.slice();
      };
      const compare=(a,b)=>{
        expect(a.length).toBeGreaterThan(revealing?3:8);expect(b).toHaveLength(a.length);
        expect(b.map(({x,y,radius,color,opacity})=>({x,y,radius,color,opacity})))
          .toEqual(a.map(({x,y,radius,color,opacity})=>({x,y,radius,color,opacity})));
        const viewport=cards.viewport(),scroll=view.scrollEl.getBoundingClientRect();
        for(const dot of b) {
          expect((dot.screenX-scroll.left)/view.zoom+viewport.minX).toBeCloseTo(dot.x,8);
          expect((dot.screenY-scroll.top)/view.zoom+viewport.minY).toBeCloseTo(dot.y,8);
          expect(dot.screenRadius).toBeCloseTo(dot.radius*view.zoom,8);
        }
      };
      const initial=sample();
      const anchor=()=>{const viewport=cards.viewport(),scroll=view.scrollEl.getBoundingClientRect();return {
        x:scroll.left+(260-viewport.minX)*view.zoom,y:scroll.top+(195-viewport.minY)*view.zoom};};
      for(const zoom of revealing?[]:[2,.25,4,1]) {
        view.setZoom(zoom,anchor());
        // Narrow A4 paper clamps the cursor anchor near its top at 25%; move
        // the camera so the entire card remains in view for the count check.
        const center=anchor();view.setCameraScroll(view.scrollEl.scrollLeft-view.cameraOffset.x+center.x-440,
          view.scrollEl.scrollTop-view.cameraOffset.y+center.y-360);
        compare(initial,sample());
      }
      view.beginZoomPreview(anchor());
      for(const zoom of [1.2,.25,4,1]) {view.previewZoom(zoom);compare(initial,sample());}
      view.commitZoomPreview();compare(initial,sample());
      cards.updateViewport();compare(initial,sample());
      const viewport=cards.viewport(),panned=sample();
      view.setCameraScroll(view.scrollEl.scrollLeft-view.cameraOffset.x,view.scrollEl.scrollTop-view.cameraOffset.y+36);
      const after=cards.viewport(),moved=sample();compare(panned,moved);
      expect(moved[0].screenY-panned[0].screenY).toBeCloseTo((viewport.minY-after.minY)*view.zoom,8);
      expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(history);
    }
  });
  test("nested cards reveal parent first and closing a parent resets descendants",()=>{
    const {view,cards,card,tap}=setup(),{createStroke}=require("../engine/geometry");
    const child=createStroke([{x:150,y:150},{x:250,y:150},{x:250,y:250},{x:150,y:250},{x:150,y:150}],{id:"child"});child.primitive="rectangle";
    view.engine.document.addWetStroke(child);const record=view.engine.flashcards.create(child.id);view.renderAll();
    tap();expect(cards.isOpen(card.id)).toBe(true);expect(cards.isOpen(record.id)).toBe(false);
    tap();expect(cards.isOpen(record.id)).toBe(true);cards.hide(card.id,false);expect(cards.isOpen(record.id)).toBe(false);
  });
  test("camera packets coalesce into one layout and static coverage is not repainted for idle dust",()=>{
    const {cards,card,view,tick}=setup(),renderer=cards.renderer,item=renderer.items.get(card.id);
    const context=()=>new Proxy({globalAlpha:1,globalCompositeOperation:"source-over"},{get:(target,key)=>key in target?target[key]:()=>{}});
    item.ctx=context();item.coverCtx=context();renderer.invalidate();tick();
    const coverage=renderer.metrics.coveragePaints,dust=renderer.metrics.dustPaints;let layouts=0;
    const layout=cards.layout.bind(cards);cards.layout=()=>{layouts++;return layout();};
    for(let i=0;i<100;i++) {cards.requestViewport();view.setCameraScroll(0,0);}
    expect(layouts).toBe(0);expect(renderer.metrics.dustPaints).toBe(dust);
    tick(17);expect(layouts).toBe(1);expect(renderer.metrics.dustPaints).toBe(dust);
    tick(17);expect(renderer.metrics.dustPaints).toBe(dust+1);expect(renderer.metrics.coveragePaints).toBe(coverage);
    for(let i=0;i<60;i++)tick(1000/60);
    expect(renderer.metrics.dustPaints-dust).toBeLessThanOrEqual(31);
    expect(renderer.metrics.coveragePaints).toBe(coverage);
    view.motionQuery={matches:true};cards.onMotion();tick(34);expect(renderer.frame).toBeNull();
  });
  test("a transition does not promote unrelated cards from 30fps to display-rate dust",()=>{
    const {cards,view,tick}=setup(),{createStroke}=require("../engine/geometry");
    const frame=createStroke([{x:450,y:100},{x:750,y:100},{x:750,y:300},{x:450,y:300},{x:450,y:100}],{id:"second-frame"});frame.primitive="rectangle";
    view.engine.document.addWetStroke(frame);const second=view.engine.flashcards.create(frame.id);view.renderAll();
    for(const item of cards.renderer.items.values()) {item.ctx=new Proxy({}, {get:()=>()=>{}});item.coverCtx=new Proxy({}, {get:()=>()=>{}});item.texture.mask={canvas:{},factor:1};}
    cards.renderer.invalidate();tick();cards.reveal(second.id);const baseline=cards.renderer.metrics.dustPaints;
    tick(16);tick(16);expect(cards.renderer.metrics.dustPaints-baseline).toBe(2);
    tick(16);expect(cards.renderer.metrics.dustPaints-baseline).toBe(4);
  });
  test("viewport edge motion reuses surfaces and overscan instead of resetting Canvas dimensions",()=>{
    const {cards,card,view,tick}=setup(),renderer=cards.renderer,item=renderer.items.get(card.id);
    item.ctx=new Proxy({}, {get:()=>()=>{}});item.coverCtx=new Proxy({}, {get:()=>()=>{}});tick();
    const resizes=renderer.metrics.resizes,allocations=renderer.metrics.allocations,canvas=item.canvas;
    const rect=view.svg.getBoundingClientRect;
    for(let i=0;i<20;i++) {view.svg.getBoundingClientRect=()=>({left:-110-i,top:0,right:690-i,bottom:1000});cards.updateViewport();}
    expect(renderer.metrics.resizes).toBe(resizes);expect(item.canvas).toBe(canvas);
    view.svg.getBoundingClientRect=()=>({left:-500,top:0,right:300,bottom:1000});cards.updateViewport();
    expect(renderer.items.has(card.id)).toBe(false);expect(renderer.pool.length).toBe(1);
    view.svg.getBoundingClientRect=rect;cards.updateViewport();
    expect(renderer.items.get(card.id).canvas).toBe(canvas);expect(renderer.metrics.allocations).toBe(allocations);
    expect(renderer.items.get(card.id).foreign.style.visibility).toBe("");
    expect(item.surfaceReady).toBe(true);expect(item.fallback.getAttribute("d")).toBe(item.outline+item.fallbackHole);
    tick();expect(renderer.items.get(card.id).foreign.style.visibility).toBe("");
  });
  test("active texture retention avoids the 24-entry eviction cliff and unrelated ink does not rebuild palettes",()=>{
    const {cards,view,document,tick}=setup(),{createStroke}=require("../engine/geometry");
    cards.renderer.items.clear();cards.renderer.pool.length=0;canvasContexts(document);
    for(let i=0;i<30;i++) {
      const x=420+i%6*55,y=100+Math.floor(i/6)*55;
      const frame=createStroke([{x,y},{x:x+40,y},{x:x+40,y:y+40},{x,y:y+40},{x,y}],{id:`cache-frame-${i}`});frame.primitive="rectangle";
      view.engine.document.addWetStroke(frame);view.engine.document.flashcards.push({id:`cache-card-${i}`,ownerStrokeIds:[frame.id],createdAt:0});
    }
    view.renderAll();const renderer=cards.renderer;
    const flush=()=>{for(let i=0;i<20&&[...renderer.items.values()].some(item=>item.textureTask);i++)tick(17);};flush();
    const builds=renderer.metrics.textureBuilds;expect([...renderer.items.values()].some(item=>item.textureTask)).toBe(false);
    const textures=[...renderer.items.values()].map(item=>item.texture);
    cards.sync();cards.sync();flush();expect(renderer.metrics.textureBuilds).toBe(builds);
    expect([...renderer.items.values()].map(item=>item.texture)).toEqual(textures);
    const distant=createStroke([{x:5000,y:5000},{x:5010,y:5020}],{id:"unrelated"});view.engine.document.addWetStroke(distant);view.syncWetPaths();flush();
    expect(renderer.metrics.textureBuilds).toBe(builds);expect(renderer.cache.size).toBeLessThanOrEqual(24);
  });
  test("cold answer textures yield across frames, retain opaque coverage and cancel obsolete preparation",()=>{
    const {cards,view,card,answer,tick,document}=setup(),renderer=cards.renderer;
    renderer.items.clear();renderer.pool.length=0;canvasContexts(document);
    answer.points=Array.from({length:30000},(_,i)=>({x:150+i%200,y:150+i%80}));
    answer.color="#e05252";renderer.color=value=>value==="#e05252"?[224,82,82]:[100,100,100];
    view.renderAll();const item=renderer.items.get(card.id),built=renderer.metrics.textureBuilds;
    expect(item.texture.placeholder).toBe(true);expect(item.textureTask).toBeDefined();
    expect(item.foreign.style.visibility).toBe("hidden");expect(item.fallback.getAttribute("d")).toBe(item.outline);
    tick();expect(renderer.metrics.textureBuilds).toBe(built+1);expect(item.texture.placeholder).toBe(true);
    expect(item.foreign.style.visibility).toBe("");expect(item.coverCtx.calls.some(call=>call[0]==="fillRect")).toBe(true);
    let frames=1;while(item.textureTask&&frames<40){tick(17);frames++;}
    expect(frames).toBeGreaterThan(2);expect(item.textureTask).toBeNull();expect(item.texture.palette.dominant[0]).toBe("rgb(224,82,82)");
    const cover=renderer.metrics.coveragePaints;tick(34);tick(34);expect(renderer.metrics.coveragePaints).toBe(cover);
    cards.sync();expect(item.textureTask).toBeDefined();
    view.svg.getBoundingClientRect=()=>({left:-1000,top:0,right:-200,bottom:1000});cards.updateViewport();
    expect(item.textureTask).toBeNull();expect(renderer.items.size).toBe(0);
  });
  test("Canvas resolution is stable when a neighbor enters and both layers share a strict pixel budget",()=>{
    const {cards,view,card}=setup(),renderer=cards.renderer,{createStroke}=require("../engine/geometry");
    const initial=renderer.items.get(card.id),size=[initial.canvas.width,initial.canvas.height];
    for(let i=0;i<45;i++) {
      const x=410+i%6*60,y=110+Math.floor(i/6)*70;
      const frame=createStroke([{x,y},{x:x+45,y},{x:x+45,y:y+45},{x,y:y+45},{x,y}],{id:`budget-frame-${i}`});frame.primitive="rectangle";
      view.engine.document.addWetStroke(frame);view.engine.document.flashcards.push({id:`budget-${i}`,ownerStrokeIds:[frame.id],createdAt:0});
    }
    view.renderAll();expect([initial.canvas.width,initial.canvas.height]).toEqual(size);
    // Many crossing cards stress the budget without opaque-parent culling.
    for(let i=0;i<16;i++) {
      const x=i*3,y=40-i*2;
      const frame=createStroke([{x,y},{x:x+700,y},{x:x+700,y:y+650},{x,y:y+650},{x,y}],{id:`pressure-${i}`});frame.primitive="rectangle";
      view.engine.document.addWetStroke(frame);view.engine.document.flashcards.push({id:`pressure-card-${i}`,ownerStrokeIds:[frame.id],createdAt:0});
    }
    view.renderAll();const pixels=()=>[...renderer.items.values()].reduce((sum,item)=>sum+item.canvas.width*item.canvas.height+item.coverCanvas.width*item.coverCanvas.height,0);
    expect(pixels()).toBeLessThanOrEqual(4*1024*1024);
    const resizes=renderer.metrics.resizes;cards.updateViewport();cards.updateViewport();expect(renderer.metrics.resizes).toBe(resizes);
    for(const item of renderer.items.values())expect([item.coverCanvas.width,item.coverCanvas.height]).toEqual([item.canvas.width,item.canvas.height]);
    renderer.destroy();expect(initial.canvas.width).toBe(1);expect(renderer.pool.length).toBe(0);
  });
  test("streamed texture clipping preserves color weights for pen lifts, crossings and isolated dots",()=>{
    const {cards,card,view,answer}=setup(),renderer=cards.renderer,{createStroke}=require("../engine/geometry");
    const {fragments}=require("../engine/flashcard-geometry");
    answer.points=[{x:30,y:150},{x:600,y:250},{x:180,y:180,move:true},{x:200,y:200},
      {x:250,y:240,move:true},{x:250,y:240},{x:300,y:270,move:true}];answer.color="#ff0000";
    const other=createStroke([{x:200,y:160},{x:205,y:165}],{id:"palette-other"});other.color="#0000ff";
    view.engine.document.addWetStroke(other);renderer.color=value=>value==="#ff0000"?[255,0,0]:value==="#0000ff"?[0,0,255]:[30,30,30];
    view.renderAll();const texture=renderer.items.get(card.id).texture;
    expect(texture.palette.dominant[0]).toBe("rgb(255,0,0)");
    const weight=stroke=>{
      const points=fragments(stroke.points,[cards.cards[0].basePolygon]);let result=0;
      for(let i=0;i<points.length;i++) {
        const a=points[i],b=points[i+1]&&!points[i+1].move?points[i+1]:a;
        result+=Math.max(stroke.width||2,Math.hypot(b.x-a.x,b.y-a.y))*(stroke.width||2);
      }
      return result;
    };
    expect(texture.palette.accents).toHaveLength(1);expect(texture.palette.accents[0].weight).toBeCloseTo(weight(other),8);
    const red=texture.palette.dominant[0];answer.color="#0000ff";other.color="#ff0000";view.renderAll();
    const swapped=renderer.items.get(card.id).texture;
    expect(swapped.palette.accents[0].color).toBe(red);expect(swapped.palette.accents[0].weight).toBeCloseTo(weight(other),8);
  });
  test("idle reveal-mask preparation is chunked and suspension cancels the pending callback",()=>{
    const {cards,card,view,document,tick}=setup(),renderer=cards.renderer,idles=new Map();let next=0;
    canvasContexts(document);renderer.items.clear();renderer.pool.length=0;
    document.defaultView.requestIdleCallback=fn=>{idles.set(++next,fn);return next;};
    document.defaultView.cancelIdleCallback=id=>idles.delete(id);
    view.renderAll();tick();const item=renderer.items.get(card.id);expect(idles.size).toBe(1);
    const run=()=>{const [id,fn]=idles.entries().next().value;idles.delete(id);fn({timeRemaining:()=>0});};
    run();expect(item.texture.mask).toBeFalsy();expect(item.texture.maskJob).toBeDefined();expect(idles.size).toBe(1);
    renderer.suspend();expect(idles.size).toBe(0);
    renderer.prepareIdle();for(let i=0;i<260&&idles.size;i++)run();
    expect(item.texture.mask).toBeTruthy();expect(item.texture.maskJob).toBeNull();expect(idles.size).toBe(0);
    const uploads=item.texture.mask.canvas.getContext().calls.filter(call=>call[0]==="putImageData");expect(uploads).toHaveLength(1);
  });
  test("staggered transition frames reserve dust retained by skipped cards within the shared budget",()=>{
    const {cards,view,card,tick}=setup(),{createStroke}=require("../engine/geometry"),renderer=cards.renderer;
    for(let i=0;i<3;i++) {
      const x=110+i*5,y=90-i*5,frame=createStroke([{x,y},{x:x+600,y},{x:x+600,y:y+650},{x,y:y+650},{x,y}],{id:`dust-budget-${i}`});frame.primitive="rectangle";
      view.engine.document.addWetStroke(frame);view.engine.document.flashcards.push({id:`dust-budget-card-${i}`,ownerStrokeIds:[frame.id],createdAt:0});
    }
    view.renderAll();for(const item of renderer.items.values()) {item.ctx=new Proxy({}, {get:()=>()=>{}});item.coverCtx=new Proxy({}, {get:()=>()=>{}});item.texture.mask={canvas:{},factor:1};}
    renderer.invalidate();tick();cards.reveal(card.id);
    for(let i=0;i<20;i++) {
      tick(16);expect([...renderer.items.values()].filter(item=>!item.cleared).reduce((sum,item)=>sum+(item.particleCount||0),0)).toBeLessThanOrEqual(2400);
    }
  });
  test("completing a reveal before its first paint removes the fallback and releases both surfaces",()=>{
    const {cards,card,view,document,tick}=setup(),renderer=cards.renderer;
    renderer.items.clear();renderer.pool.length=0;canvasContexts(document);view.renderAll();
    const item=renderer.items.get(card.id);cards.reveal(card.id);cards.completeReveals();tick(16);
    expect(item.fallback.style.display).toBe("none");expect(item.foreign.style.visibility).toBe("hidden");
    expect(item.canvas.width).toBe(1);expect(item.coverCanvas.width).toBe(1);expect(cards.isOpen(card.id)).toBe(true);
    cards.hide(card.id,false);expect(item.fallback.style.display).toBe("");expect(item.foreign.style.visibility).toBe("");
    expect(item.coverClosed).toBe(true);
    tick(16);expect(item.foreign.style.visibility).toBe("");expect(item.coverCanvas.width).toBeGreaterThan(1);
  });
  test("window blur retains the colored closed cover and closes a revealed card before suspending",()=>{
    const {cards,card,view,document,tick}=setup(),renderer=cards.renderer;
    renderer.items.clear();renderer.pool.length=0;canvasContexts(document);view.renderAll();tick(34);
    const item=renderer.items.get(card.id),texture=item.texture;
    const covered=()=>{
      expect(item.foreign.style.visibility).toBe("");expect(item.fallback.getAttribute("d")).toBe(item.outline+item.fallbackHole);
      expect(item.coverCtx.calls.filter(call=>call[0]==="drawImage").at(-1)?.[1]).toBe(texture.canvas);
    };
    covered();view.onWindowBlur();expect(cards.suspended).toBe(true);expect(renderer.frame).toBeNull();covered();
    cards.resume();tick(34);cards.reveal(card.id);tick(400);tick(16);
    expect(item.foreign.style.visibility).toBe("hidden");
    view.onWindowBlur();expect(cards.isOpen(card.id)).toBe(false);expect(renderer.frame).toBeNull();covered();
    cards.resume();tick(34);covered();expect(renderer.frame).not.toBeNull();
  });
  test("refresh and Undo/Redo keep painted coverage visible while save is pending",async()=>{
    const {cards,card,view,answer,document,tick}=setup("a4-grid"),renderer=cards.renderer;
    view.applyCanvasLayout();renderer.items.clear();renderer.pool.length=0;canvasContexts(document);view.renderAll();tick(34);
    const item=renderer.items.get(card.id),size=[item.canvas.width,item.canvas.height];
    view.engine.setStrokeColor([answer.id],"#e05252");view.renderAll();tick(34);
    const visible=()=>{expect(item.foreign.style.visibility).toBe("");expect(item.fallback.getAttribute("d")).toBe(item.outline+item.fallbackHole);};
    visible();renderer.invalidate();cards.updateViewport();visible();tick(34);
    for(let i=0;i<4;i++) {view.renderAll();visible();tick(34);}
    for(const action of ["undo","redo"]) {
      let saved;view.saveNow=()=>new Promise(resolve=>{saved=resolve;});
      const pending=view[action]();visible();expect([item.canvas.width,item.canvas.height]).toEqual(size);
      expect(cards.suspended).toBe(false);expect(renderer.frame).not.toBeNull();
      tick(34);visible();saved();await pending;tick(34);visible();
    }
  });
  test("visibility suspension closes partial masks and preserves colored coverage through geometry refresh",()=>{
    for(const reduced of [false,true]) {
      const {cards,card,view,shape,document,tick}=setup(),renderer=cards.renderer;
      renderer.items.clear();renderer.pool.length=0;canvasContexts(document);view.motionQuery={matches:reduced};view.renderAll();tick(34);
      const item=renderer.items.get(card.id);item.texture.mask={canvas:{},factor:1};
      cards.reveal(card.id);tick(80);document.hidden=true;cards.onVisibility();
      expect(cards.isOpen(card.id)).toBe(false);expect(cards.suspended).toBe(true);expect(renderer.frame).toBeNull();
      expect(item.surfaceReady).toBe(true);expect(item.coverClosed).toBe(true);expect(item.foreign.style.visibility).toBe("");
      expect(item.coverCtx.calls.filter(call=>call[0]==="drawImage").at(-1)[1]).toBe(item.texture.canvas);
      const resizes=renderer.metrics.resizes;shape.points=shape.points.map(p=>({...p}));view.renderAll();
      expect(renderer.metrics.resizes).toBe(resizes);expect(item.foreign.style.visibility).toBe("");
      shape.points=shape.points.map(p=>({...p,x:p.x+25}));view.renderAll();
      expect(item.foreign.style.visibility).toBe("");expect(item.surfaceReady).toBe(true);expect(renderer.frame).toBeNull();
      document.hidden=false;cards.onVisibility();tick(34);
      expect(cards.suspended).toBe(false);expect(item.foreign.style.visibility).toBe("");
      if(reduced)expect(renderer.frame).toBeNull();else expect(renderer.frame).not.toBeNull();
    }
  });
  test("opaque parents suppress child allocation but revealing parents prepare the child before exposing it",()=>{
    const {cards,card,view}=setup(),{createStroke}=require("../engine/geometry");
    const child=createStroke([{x:150,y:150},{x:250,y:150},{x:250,y:250},{x:150,y:250},{x:150,y:150}],{id:"culled-child"});child.primitive="rectangle";
    view.engine.document.addWetStroke(child);const nested=view.engine.flashcards.create(child.id);view.renderAll();
    expect(cards.renderer.items.has(nested.id)).toBe(false);expect(cards.renderer.guards.has(nested.id)).toBe(true);
    const parent=cards.renderer.items.get(card.id);parent.ctx=new Proxy({}, {get:()=>()=>{}});parent.texture.mask={canvas:{},factor:1};
    cards.reveal(card.id);expect(cards.renderer.items.has(nested.id)).toBe(true);
    cards.hide(card.id,false);expect(cards.renderer.items.has(nested.id)).toBe(false);
    expect(cards.isOpen(nested.id)).toBe(false);
  });
  test("persistent controls remove only metadata and survive smooth-zoom reparenting",()=>{
    const {view,cards,shape,card}=setup();
    const root=new Element();view.svg.appendChild(root);for(const group of [view.debugGroup,view.nodeGroup,view.wetGroup,view.activeGroup,cards.renderer.layer,view.toolGroup])root.appendChild(group);
    view.renderAll();expect(cards.renderer.layer.parentNode).toBe(root);
    cards.action("remove",card.id);expect(view.engine.flashcards.all).toEqual([]);expect(view.engine.getContentStrokes().some(s=>s.id===shape.id)).toBe(true);
    expect(cards.controls.size).toBe(0);expect(cards.renderer.items.size).toBe(0);expect(view.strokePaths.get(shape.id).classList.contains("graphite-flashcard-owner")).toBe(false);
  });
  test("double taps use a screen-sized frame hitbox at every zoom, without revealing, saving or making ink",()=>{
    for(const zoom of [.25,1,4]) for(const open of [false,true]) {
      const {view,cards,card,tap,advance}=setup();view.zoom=zoom;cards.sync();
      if(open)cards.reveal(card.id);
      const before=view.getViewData(),history=view.engine.history.undoCount;
      let saves=0;view.saveNow=()=>saves++;
      // Eight CSS pixels outside the line is still an easy target.
      tap(250*zoom,100*zoom-8);expect(cards.menu).toBeNull();expect(cards.isOpen(card.id)).toBe(open);
      advance(100);tap(250*zoom+2,100*zoom-7);
      expect(cards.menu?.id).toBe(card.id);expect(cards.isOpen(card.id)).toBe(open);
      expect(cards.menu.cursorY).toBe(100*zoom-7);expect(cards.menu.shell.anchor.bottom).toBe(100*zoom-7);
      expect(cards.menu.shell.anchor.right + 6).toBe(400*zoom+16);
      expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(history);expect(saves).toBe(0);
      const control=cards.controls.get(card.id);expect(control.group.children).toHaveLength(1);expect(control.menu).toBeUndefined();
      cards.action("toggle",card.id);expect(cards.isOpen(card.id)).toBe(!open);
    }
  });
  test("frame double taps reject long, drifting, cancelled, distant and interrupted pairs",()=>{
    for(const kind of ["long","drag","raw","cancel","lost","late","distant","interior","pan"]) {
      const {view,cards,card,tap,pen,advance}=setup();tap(250,100);
      if(kind==="late")advance(360);
      if(kind==="interior"){tap();expect(cards.isOpen(card.id)).toBe(true);}
      if(kind==="pan"){view.startPanning(pen(250,100,"pointerdown",{button:2,buttons:2}));view.stopPanning();}
      const x=kind==="distant"?320:250;
      view.onPointerDown(pen(x,100,"pointerdown"));
      if(kind==="long")advance(300);
      if(kind==="drag"){view.onPointerMove(pen(280,100));view.onPointerMove(pen(x,100));}
      if(kind==="raw")view.onPointerRawUpdate(pen(x,100,"pointerrawupdate",{getCoalescedEvents:()=>[pen(280,100)]}));
      view.onPointerEnd(pen(x,100,kind==="cancel"?"pointercancel":kind==="lost"?"lostpointercapture":"pointerup"));
      expect(cards.menu).toBeNull();
    }
  });
  test("frame taps outrank linked frames, but frame drags on open cards remain ordinary strokes",()=>{
    const {view,cards,card,shape,answer,tap,pen}=setup();
    view.engine.links.create([shape.id],[answer.id]);view.renderAll();
    tap(250,100);expect(view.strokeLinks.pending).toBeNull();tap(250,100);expect(cards.menu?.id).toBe(card.id);
    cards.closeMenu();cards.reveal(card.id);
    const before=view.engine.getContentStrokes().length;
    view.onPointerDown(pen(250,100,"pointerdown"));view.onPointerMove(pen(280,130));view.onPointerEnd(pen(300,150,"pointerup"));
    expect(cards.menu).toBeNull();expect(view.engine.getContentStrokes()).toHaveLength(before+1);
  });
  test("a closed parent blocks the frame menu of its nested child",()=>{
    const {view,cards,card,tap}=setup(),{createStroke}=require("../engine/geometry");
    const child=createStroke([{x:150,y:150},{x:250,y:150},{x:250,y:250},{x:150,y:250},{x:150,y:150}],{id:"nested-frame"});child.primitive="rectangle";
    view.engine.document.addWetStroke(child);const record=view.engine.flashcards.create(child.id);view.renderAll();
    tap(200,150);expect(cards.isOpen(card.id)).toBe(true);expect(cards.menu).toBeNull();
    tap(200,150);expect(cards.menu).toBeNull();tap(200,150);expect(cards.menu?.id).toBe(record.id);
  });
  test("pan, tool and Pie contacts take precedence; raw pen pressure can open Pie without revealing",()=>{
    for(const [x,y] of [[200,200],[250,100]]) for(const mode of ["space","button","tool","pressure","hold"]) {
      const {view,cards,card,pen,advance,attachPie,tick}=setup(),before=view.getViewData();
      if(mode==="space")view.spaceHeld=true;
      if(mode==="tool")view.toolHost.activate("scissors");
      if(mode==="pressure"||mode==="hold")attachPie();
      view.onPointerDown(pen(x,y,"pointerdown",mode==="button"?{button:2,buttons:2}:mode==="hold"?{pressure:1}:{}));
      if(mode==="pressure") {view.onPointerRawUpdate(pen(x,y,"pointerrawupdate",{pressure:1}));advance(1);tick(1);tick(100);advance(100);}
      if(mode==="hold") {advance(360);tick(1);tick(100);advance(100);}
      if(mode==="pressure"||mode==="hold") {expect(view.pressMode).toBe("pie");expect(cards.contact).toBeNull();}
      view.onPointerEnd(pen(x,y,"pointerup"));
      expect(cards.isOpen(card.id)).toBe(false);expect(view.getViewData()).toBe(before);
    }
  });
  test("frame hit testing follows rotated edges rather than the bounding box",()=>{
    const {cards,shape,view,pen}=setup();
    shape.points=[{x:250,y:50},{x:400,y:200},{x:250,y:350},{x:100,y:200},{x:250,y:50}];
    view.renderAll();expect(cards.frameHit(pen(100,50))).toBeNull();
    expect(cards.frameHit(pen(325,120))?.owner.id).toBe(shape.id);
    expect(cards.frameHit(pen(325,100))).toBeNull();
  });
  test("menu Space transfers focus to canvas pan; UI cancellation does not activate controls",()=>{
    const {view,cards,card,pen,document}=setup();
    cards.openMenu(card.id);view.app={workspace:{activeLeaf:view.leaf}};
    const target=cards.menu.buttons[0].button;target.tagName="BUTTON";
    view.onKeyDown({code:"Space",key:" ",target,preventDefault(){},stopPropagation(){}});
    expect(cards.menu).toBeNull();expect(view.spaceHeld).toBe(true);expect(document.activeElement).toBe(view.scrollEl);
    view.spaceHeld=false;
    cards.reveal(card.id);const close=cards.controls.get(card.id).close,e=type=>pen(400,100,type,{target:close,stopImmediatePropagation(){}});
    cards.handleUI(e("pointerdown"));cards.handleUI(e("pointercancel"));expect(cards.isOpen(card.id)).toBe(true);
    cards.handleUI(e("pointerdown"));cards.handleUI(e("pointerup"));expect(cards.isOpen(card.id)).toBe(false);
  });
  test("closing fades Canvas and scroll fallback together, keeps the frame opaque, and preserves a partial reveal",()=>{
    const {cards,card,tick,view}=setup(),item=cards.renderer.items.get(card.id),operations=[];
    item.ctx=new Proxy({globalAlpha:1,globalCompositeOperation:"source-over"},{get(target,key) {
      return key in target?target[key]:(...args)=>operations.push({key,args,alpha:target.globalAlpha,composite:target.globalCompositeOperation});
    }});
    item.texture.mask={canvas:{},factor:1};
    cards.reveal(card.id);tick(400);expect(cards.transitions.size).toBe(0);
    const before=view.getViewData(),history=view.engine.history.undoCount;
    cards.hide(card.id);expect(item.group.style.opacity).toBe("0");expect(item.fallback.style.display).toBe("");
    expect(item.frame.style.opacity).toBeUndefined();expect(item.frame.parentNode).not.toBe(item.group);
    expect(cards.transitions.get(card.id).duration).toBe(260);
    tick(130);expect(Number(item.group.style.opacity)).toBeCloseTo(.5,5);
    tick(130);expect(item.group.style.opacity).toBe("1");expect(cards.transitions.size).toBe(0);
    expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(history);
    cards.reveal(card.id,{x:180,y:170});tick(80);
    const radius=operations.filter(op=>op.key==="drawImage"&&op.composite==="destination-out").at(-1).args[3];
    cards.hide(card.id);cards.renderer.paint(cards.win.performance.now());expect(item.group.style.opacity).toBe("1");
    const aperture=operations.filter(op=>op.key==="drawImage"&&op.composite==="destination-out").at(-1);
    expect(aperture.args[3]).toBe(radius);expect(aperture.alpha).toBe(1);
    tick(130);expect(operations.filter(op=>op.key==="drawImage"&&op.composite==="destination-out").at(-1).alpha).toBeCloseTo(.5,5);
    tick(130);expect(cards.transitions.size).toBe(0);
  });
  test("dust uses the delayed coverage mask during a 400ms reveal and interrupted closing preserves positions and opacity",()=>{
    const {cards,card,tick,advance,view,document}=setup(),item=cards.renderer.items.get(card.id),operations=[];
    const {hash,particlesInRect}=require("../src/flashcards/dust"),point={x:180,y:170};
    const {revealContour,maskOpacity,dustMaskRadius}=require("../src/flashcards/reveal");
    item.ctx=new Proxy({globalAlpha:1,globalCompositeOperation:"source-over"},{get(target,key) {
      return key in target?target[key]:(...args)=>operations.push({key,args,alpha:target.globalAlpha,composite:target.globalCompositeOperation});
    }});
    item.texture.mask={canvas:{},factor:1};
    const sample=()=>{
      operations.length=0;cards.renderer.paint(document.defaultView.performance.now());
      return operations.filter(op=>op.key==="arc").map(op=>({x:op.args[0],y:op.args[1],radius:op.args[2],opacity:op.alpha}));
    };
    const before=view.getViewData(),history=view.engine.history.undoCount,closed=sample();
    cards.reveal(card.id,point);const transition=cards.transitions.get(card.id);
    expect(transition.duration).toBe(400);expect(sample()).toEqual(closed);
    advance(88);const moved=sample(),box=item.card.box,rect={minX:0,minY:0,maxX:box.maxX-box.minX,maxY:box.maxY-box.minY};
    const idle=new Map([...particlesInRect(hash(card.id),rect,.088)].map(p=>[p.radius,p]));
    const contour=revealContour(card.id),radius=dustMaskRadius(transition,88);
    expect(moved.length).toBeGreaterThan(20);
    let partial=0,delayed=0;
    for(const p of moved) {
      const source=idle.get(p.radius);if(!source)continue;
      const x=source.x+box.minX,y=source.y+box.minY;
      expect(Math.hypot(p.x-point.x,p.y-point.y)).toBeGreaterThan(Math.hypot(x-point.x,y-point.y));
      const alpha=1-maskOpacity(contour,(p.x-point.x)/radius,(p.y-point.y)/radius);
      expect(p.opacity).toBeCloseTo(source.opacity*alpha,12);
      const coverageRadius=dustMaskRadius(transition,133);
      const coverageAlpha=1-maskOpacity(contour,(p.x-point.x)/coverageRadius,(p.y-point.y)/coverageRadius);
      expect(alpha).toBeGreaterThanOrEqual(coverageAlpha);
      if(alpha>0&&alpha<1)partial++;
      if(alpha>coverageAlpha)delayed++;
    }
    expect(partial).toBeGreaterThan(0);expect(delayed).toBeGreaterThan(0);
    const aperture=operations.findIndex(op=>op.key==="drawImage"&&op.composite==="destination-out");
    expect(aperture).toBeGreaterThan(0);expect(operations.findIndex(op=>op.key==="arc")).toBeGreaterThan(aperture);
    expect(operations.filter(op=>op.key==="arc").every(op=>op.composite==="source-over")).toBe(true);
    cards.hide(card.id);expect(sample()).toEqual(moved);
    tick(260);const returned=sample(),rest=[...particlesInRect(hash(card.id),rect,.348)]
      .map(p=>({x:p.x+box.minX,y:p.y+box.minY,radius:p.radius,opacity:p.opacity}));
    expect(returned).toEqual(rest);expect(cards.transitions.size).toBe(0);
    cards.reveal(card.id,point);tick(399);expect(cards.transitions.has(card.id)).toBe(true);
    expect(sample().every(p=>p.opacity===0)).toBe(true);
    tick(1);expect(cards.transitions.size).toBe(0);expect(sample()).toEqual([]);
    expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(history);
  });
  test("new cards fade in from the first render without an opaque flash or a second history entry",()=>{
    for(const reduced of [false,true]) {
      const h=setup(),{cards,card,shape,view,document,tick}=h;
      view.motionQuery={matches:reduced};view.engine.flashcards.remove(card.id);view.renderAll();
      const create=document.createElementNS;
      cards.renderer.pool.length=0;
      document.createElementNS=(ns,tag)=>{const element=create(ns,tag);if(tag==="canvas")element.getContext=()=>new Proxy({}, {get:()=>()=>{}});return element;};
      const {createAlternativeActionRegistry}=require("../src/alternative-actions"),{runAlternativeTool}=require("../src/alternative-tools");
      const registry=createAlternativeActionRegistry(),tool=registry.tools.get("flashcard"),history=view.engine.history.undoCount;
      const record=runAlternativeTool(tool,{view,engine:view.engine,stroke:shape});
      const item=cards.renderer.items.get(record.id);
      expect(cards.isOpen(record.id)).toBe(false);expect(item.group.style.opacity).toBe(reduced?"1":"0");
      expect(item.frame.parentNode).not.toBe(item.group);expect(view.engine.history.undoCount).toBe(history+1);
      tick(180);expect(Number(item.group.style.opacity)).toBeCloseTo(reduced?1:.5,5);
      tick(180);expect(item.group.style.opacity).toBe("1");expect(cards.transitions.size).toBe(0);
      expect(view.engine.history.undoCount).toBe(history+1);
    }
  });
  test("Undo and Redo keep current reveal state for ordinary edits, empty history and temporarily removed cards",async()=>{
    const {view,cards,card,tap,tick}=setup("a4-grid");view.applyCanvasLayout();tap();tick(400);
    // An empty undo or redo must not behave like a document reload.
    view.engine.history.clear();await view.undo();await view.redo();expect(cards.isOpen(card.id)).toBe(true);
    tap();expect(view.engine.getContentStrokes()).toHaveLength(3);
    await view.undo();expect(cards.isOpen(card.id)).toBe(true);expect(view.engine.getContentStrokes()).toHaveLength(2);
    await view.redo();expect(cards.isOpen(card.id)).toBe(true);expect(view.engine.getContentStrokes()).toHaveLength(3);
    cards.hide(card.id,false);await view.undo();await view.redo();expect(cards.isOpen(card.id)).toBe(false);
    cards.reveal(card.id);cards.action("remove",card.id);expect(cards.cards).toHaveLength(0);
    await view.undo();expect(cards.isOpen(card.id)).toBe(true);
    await view.redo();expect(cards.cards).toHaveLength(0);
    await view.undo();expect(cards.isOpen(card.id)).toBe(true);
    // Removing the frame itself also retains the per-view state when restored.
    view.engine.setStrokeColor([cards.cards[0].owner.id],"#e05252");
    const before=view.engine.document.captureHistoryState();view.engine.document.removeStrokes([cards.cards[0].owner.id]);
    view.engine.history.record({label:"erase",before,after:view.engine.document.captureHistoryState()});view.renderAll();
    await view.undo();expect(cards.isOpen(card.id)).toBe(true);
    cards.reset();expect(cards.historyRevealed.size).toBe(0);expect(cards.isOpen(card.id)).toBe(false);
  });
  test("Undo does not restart an in-progress reveal or returning veil",async()=>{
    const {view,cards,card,tick}=setup("a4-grid"),item=cards.renderer.items.get(card.id);view.applyCanvasLayout();
    item.ctx=new Proxy({}, {get:()=>()=>{}});item.texture.mask={canvas:{},factor:1};
    view.engine.setStrokeColor([card.ownerStrokeIds[0]],"#e05252");
    cards.reveal(card.id);tick(80);const transition=cards.transitions.get(card.id);
    await view.undo();expect(cards.isOpen(card.id)).toBe(true);expect(cards.transitions.get(card.id)).toBe(transition);
    tick(320);cards.hide(card.id);tick(80);const close=cards.transitions.get(card.id);
    await view.redo();expect(cards.isOpen(card.id)).toBe(false);expect(cards.transitions.get(card.id)).toBe(close);
  });
  test("compiled answer palettes survive staged full renders, Undo/Redo and wet-to-compiled replacement",async()=>{
    const {view,cards,card,answer}=setup("a4-grid");view.applyCanvasLayout();
    cards.renderer.color=value=>/^#[0-9a-f]{6}$/i.test(value)?value.slice(1).match(/../g).map(n=>parseInt(n,16)):[220,220,220];
    view.engine.setStrokeColor([answer.id],"#e05252");view.engine.compileWetStrokes();view.renderAll();
    const palette=()=>cards.renderer.items.get(card.id).texture.palette.dominant[0];
    expect(palette()).toBe("rgb(224,82,82)");
    const originalSync=cards.sync.bind(cards);let partial=0;
    cards.sync=(...args)=>{if(!view.strokePaths.has(answer.id))partial++;return originalSync(...args);};
    view.renderAll();expect(partial).toBe(0);expect(palette()).toBe("rgb(224,82,82)");
    view.engine.setStrokeColor([answer.id],"#527de0");view.renderAll();expect(palette()).toBe("rgb(82,125,224)");
    await view.undo();expect(palette()).toBe("rgb(224,82,82)");
    await view.redo();expect(palette()).toBe("rgb(82,125,224)");expect(partial).toBe(0);
  });
  test("scratch erase protects crossing hidden strokes as whole objects, but permits exposed strokes and frame deletion",()=>{
    const {view,cards,card}=setup(),{createStroke}=require("../engine/geometry");
    const target=createStroke([{x:50,y:200},{x:140,y:200}],{id:"crossing",preserveInk:true});view.engine.document.addWetStroke(target);view.renderAll();
    const scratch=Array.from({length:129},(_,i)=>{const u=i/16,side=Math.min(7,Math.floor(u)),t=u-side;
      return {x:40+side*12+12*t,y:180+(side%2?40*(1-t):40*t),t:i*5};});
    expect(view.engine.previewErase(scratch).some(s=>s.id===target.id)).toBe(false);
    cards.reveal(card.id);expect(view.engine.previewErase(scratch).some(s=>s.id===target.id)).toBe(true);
    cards.hide(card.id,false);expect(cards.protects(view.engine.flashcards.owner(card))).toBe(false);
    view.engine.document.removeStrokes([target.id]);expect(view.engine.flashcards.get(card.id)).not.toBeNull();
  });
  test("detached previews conceal answers, closing cancels delayed links, and frame moves invalidate semantic hit boxes",()=>{
    const {view,cards,card,answer,tap,pen,advance}=setup(),{createStroke}=require("../engine/geometry");
    const source=createStroke([{x:500,y:180},{x:530,y:200}],{id:"source"});view.engine.document.addWetStroke(source);
    const link=view.engine.links.create([source.id],[answer.id]);view.renderAll();
    view.strokeLinks.preview.open(link,{left:500,right:530,top:180,bottom:200});
    const content=view.strokeLinks.preview.element.children.at(-1);
    expect(content.firstChild).toBeUndefined(); expect(content.textContent).toContain("Цель скрыта");
    tap();view.strokeLinks.begin(pen(510,190,"pointerdown"));view.strokeLinks.finishContact(pen(510,190,"pointerup"));
    expect(view.strokeLinks.pending).not.toBeNull();cards.hide(card.id,false);expect(view.strokeLinks.pending).toBeNull();
    let navigated=0;view.strokeLinks.navigation.navigate=()=>navigated++;advance(400);expect(navigated).toBe(0);
    view.engine.tags.add([answer.id],"#hidden");view.renderAll();expect(view.strokeLinks.sourceBoxes.some(b=>b.link.tagOnly)).toBe(false);
    const owner=view.engine.flashcards.owner(card);owner.points=owner.points.map(p=>({...p,x:p.x+500}));
    owner.bbox={...owner.bbox,minX:owner.bbox.minX+500,maxX:owner.bbox.maxX+500};cards.sync();
    expect(view.strokeLinks.sourceBoxes.some(b=>b.link.tagOnly)).toBe(true);
  });
  test("transform preview follows owner geometry without document, history or VDB work; cancel restores coverage",()=>{
    const {view,cards,card,shape}=setup();view.engine.widths.set([shape.id],100);view.renderAll();
    const before=view.getViewData(),history=view.engine.history.undoCount,grid=view.engine.document.grid.cells;
    cards.sync({movingIds:new Set([shape.id]),transform:{dx:80,dy:40,scale:2}});
    expect(cards.renderer.guards.get(card.id).frame.style["--graphite-stroke-width"]).toBe("2");
    expect(cards.cards[0].box).toEqual({minX:280,minY:240,maxX:880,maxY:640});
    expect(cards.hiddenAt({x:500,y:400})?.id).toBe(card.id);expect(cards.hiddenAt({x:150,y:150})).toBeNull();
    expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(history);expect(view.engine.document.grid.cells).toBe(grid);
    cards.sync();expect(cards.hiddenAt({x:150,y:150})?.id).toBe(card.id);
    expect(cards.renderer.guards.get(card.id).frame.style["--graphite-stroke-width"]).toBe("4");
  });
  test("reduced motion and suspension stop scheduling; repeated reveal, close, removal and destruction release controls",()=>{
    const {view,cards,card,frames,tick}=setup();view.motionQuery={matches:true};
    for(let i=0;i<30;i++){cards.reveal(card.id);expect(cards.transitions.size).toBe(0);cards.hide(card.id);}
    expect(cards.controls.size).toBe(1);expect(cards.renderer.items.size).toBe(1);
    cards.reset();expect(cards.renderer.frame).toBeNull();expect(cards.revealed.size).toBe(0);
    cards.resume();tick();expect(cards.renderer.frame).toBeNull();
    const controls=cards.controlsLayer;cards.destroy();expect(controls.parentNode).toBeNull();expect(cards.renderer.items.size).toBe(0);expect(cards.renderer.cache.size).toBe(0);
  });
  test("offscreen closing transitions are retired instead of keeping an invisible animation loop alive",()=>{
    const {view,cards,card}=setup();cards.reveal(card.id);cards.hide(card.id);
    // The fake DOM has no Canvas context; stage the transition a browser retains.
    cards.transitions.set(card.id,{kind:"hide",started:0,duration:260});
    expect(cards.transitions.size).toBe(1);
    view.svg.getBoundingClientRect=()=>({left:-900,top:0,right:-100,bottom:1000});cards.updateViewport();
    expect(cards.transitions.size).toBe(0);expect(cards.renderer.items.size).toBe(0);
    const guard=cards.renderer.guards.get(card.id);
    expect(guard.polygon.style.display).toBe("");expect(guard.polygon.attributes.fill).toBeDefined();
    expect(guard.group.parentNode).toBe(cards.renderer.layer);expect(guard.frame).toBeDefined();
  });
});

describe("file picker and combined navigation",()=>{
  function setup() {
    const h=harness(),{view}=h;h.attachPicker();h.attachAlternative();
    view.engine.configure({symbols:{enabled:false},arrowGestures:false});
    const a=view.engine.addStroke([{x:100,y:100},{x:120,y:110}],{preserveInk:true});
    const b=view.engine.addStroke([{x:400,y:100},{x:420,y:110}],{preserveInk:true});
    const files=[{path:"Notes/Target.md",basename:"Target",extension:"md"},{path:"Other.gph",basename:"Other",extension:"gph"}],opened=[];
    view.file={path:"Drawing.gph"};view.app={vault:{getFiles:()=>files},metadataCache:{fileToLinktext:file=>file.path,getFirstLinkpathDest:()=>null},workspace:{activeLeaf:view.leaf,openLinkText:(...args)=>opened.push(args)}};
    const picker=view.filePicker=new (require("../src/stroke-files/picker").StrokeFilePicker)(view);
    view.renderAll();
    const pointer=(target,type="pointerdown",y=200)=>({...h.event(200,y,type),target,pointerType:"pen",stopImmediatePropagation(){},stopPropagation(){}});
    return {...h,picker,a,b,pointer,opened};
  }
  test("pen scroll never assigns a file; multi-target creation and cancellation preserve confirmed changes",()=>{
    const {view,picker,a,pointer,document}=setup();picker.open([a.id]);
    expect(document.activeElement).toBe(picker.element);
    let row=picker.rows.firstChild;picker.handlePointer(pointer(row));picker.handlePointer(pointer(row,"pointermove",240));picker.handlePointer(pointer(row,"pointerup",240));
    expect(view.engine.files.all).toHaveLength(0);
    picker.composing=true;picker.input.value="[[Notes/Target#Heading|Alias]]";picker.keyDown({code:"Enter",target:picker.input,preventDefault(){},stopPropagation(){}});
    expect(view.engine.files.all).toHaveLength(0);picker.composing=false;
    picker.apply("[[Notes/Target#Heading|Alias]]");picker.apply("Other.gph");picker.apply("Other.gph");
    expect(view.engine.files.selection([a.id])).toHaveLength(2);expect(picker.session).not.toBeNull();
    picker.close();expect(view.engine.files.selection([a.id])).toHaveLength(2);
  });
  test("one destination navigates directly; combined internal and file destinations require a choice",()=>{
    const {view,a,b,opened}=setup();view.engine.files.add([a.id],"Other.gph");view.renderAll();
    const id=`file:${view.engine.files.all[0].id}`;expect(view.strokeLinks.navigate(id)).toBe(true);expect(opened[0][0]).toBe("Other.gph");
    const link=view.engine.links.create([a.id],[b.id]);view.renderAll();view.strokeLinks.navigate(link.id);
    expect(view.strokeLinks.menu.choices.map(item=>item.label)).toEqual(["На этом холсте","Other.gph"]);expect(opened).toHaveLength(1);
  });
  test("file catalog toggles full assignments and fills partial ones while typed Enter remains add-only",()=>{
    const {view,picker,a,b,pointer}=setup();view.engine.files.add([a.id],"Other.gph");picker.open([a.id,b.id]);
    const row=()=>picker.rows.children.find(row=>row.dataset.tag==="Other.gph");
    expect(row().dataset.state).toBe("partial");const original=row();
    const tap=()=>{picker.handlePointer(pointer(row()));picker.handlePointer(pointer(row(),"pointerup"));};
    tap();expect(row()).toBe(original);expect(row().dataset.state).toBe("full");
    expect(view.engine.files.selection([a.id,b.id])[0]).toMatchObject({count:2,total:2});
    const undo=view.engine.history.undoCount;picker.apply("Other.gph");expect(view.engine.history.undoCount).toBe(undo);
    tap();expect(row().dataset.state).toBe("none");expect(view.engine.files.selection([a.id,b.id])).toEqual([]);
    expect(picker.session).not.toBeNull();view.engine.undo();picker.refresh();expect(row().dataset.state).toBe("full");
    picker.keyDown({code:"Enter",target:row(),preventDefault(){},stopPropagation(){}});
    expect(view.engine.files.selection([a.id,b.id])).toEqual([]);
  });
  test("editor launcher buttons toggle file and tag catalogs without edits or replacing their parent session",()=>{
    const {view,picker,a,pointer}=setup(),links=view.strokeLinks;
    view.engine.files.add([a.id],"Other.gph");view.engine.tags.add([a.id],"#one");view.renderAll();
    const id=`file:${view.engine.files.all[0].id}`;links.openMenu(id);
    const menu=links.menu,width=menu.session,control=menu.control;
    for(const action of ["add-file","tags"]) {
      if(action==="add-file")links.selectAction("files-menu",id);else menu.shell.back();
      const target=action==="tags"?view.tagPicker:picker,button=menu.buttons.find(item=>item.action===action).element;
      const tap=()=>{links.menuPointer(pointer(button));links.menuPointer(pointer(button,"pointerup"));};
      tap();expect(target.session?.parent).toBe(menu.element);target.input.value="discard";
      const before=view.engine.serialize(),undo=view.engine.history.undoCount;
      tap();expect(target.session).toBeNull();expect(links.menu).toBe(menu);expect(menu.session).toBe(width);expect(menu.control).toBe(control);
      expect(view.engine.serialize()).toBe(before);expect(view.engine.history.undoCount).toBe(undo);
      const enter=()=>{button.focus();view.onKeyDown({code:"Enter",target:button,preventDefault(){},stopPropagation(){}});};
      enter();expect(target.session?.parent).toBe(menu.element);expect(target.input.value).toBe("");enter();expect(target.session).toBeNull();
    }
  });
  test("tag and file catalogs share row geometry, responsive placement and stable sessions across pane resizes",()=>{
    const { view, picker: files, a, document } = setup(), tags = view.tagPicker, parent = document.createElement("div");
    document.body.appendChild(parent); let width = 900, height = 700;
    view.scrollEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: height, width, height });
    parent.getBoundingClientRect = () => ({ left: 20, top: 150, right: 236, bottom: 250, width: 216, height: 100 });
    const before = view.getViewData(), undo = view.engine.history.undoCount;
    tags.open([a.id], { parent }); const layout = tags.pickerLayout(view.scrollEl.getBoundingClientRect()), listHeight = tags.list.style.height;
    expect(tags.element.style.width).toBe("320px"); expect(tags.rows.children[1].style.top).toBe("48px");
    expect(tags.rows.firstChild.className).toContain("graphite-catalog-row"); expect(tags.rows.firstChild.children[1].children[0].textContent).toBe("#one");
    expect(tags.rows.firstChild.getAttribute("aria-description")).toBe("Добавить выбранным штрихам");
    const placement = [tags.element.style.left, tags.element.style.top]; tags.close(false);
    files.open([a.id], { parent }); expect(files.pickerLayout(view.scrollEl.getBoundingClientRect())).toEqual(layout);
    expect(files.list.style.height).toBe(listHeight); expect([files.element.style.left, files.element.style.top]).toEqual(placement);
    const session = files.session; files.input.value = "other"; files.refresh();
    width = 240; height = 220; files.alignToParent(); expect(files.session).toBe(session); expect(parent.style.visibility).toBe("hidden");
    expect(files.element.style.width).toBe("224px"); expect(files.element.style.maxHeight).toBe("204px"); expect(files.input.value).toBe("other");
    width = 900; height = 700; files.alignToParent(); expect(files.session).toBe(session); expect(parent.style.visibility).toBe("");
    files.close(false); expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo);
  });
  test("replacement launcher toggles only its own destination and switching between file and tag catalogs remains possible",()=>{
    const {view,picker,a}=setup(),links=view.strokeLinks;
    view.engine.files.add([a.id],"First");view.engine.files.add([a.id],"Second");view.engine.tags.add([a.id],"#one");view.renderAll();
    const id=`file:${view.engine.files.all[0].id}`;links.openMenu(id);
    const [first,second]=view.engine.files.selection([a.id]);
    links.selectAction("replace-file",id,first);const session=picker.session;
    links.selectAction("replace-file",id,second);expect(picker.session).not.toBe(session);expect(picker.replacing.id).toBe(second.id);
    const undo=view.engine.history.undoCount;links.selectAction("replace-file",id,{...second});expect(picker.session).toBeNull();
    links.selectAction("add-file",id);links.selectAction("tags",id);expect(picker.session).toBeNull();expect(view.tagPicker.session).not.toBeNull();
    links.selectAction("add-file",id);expect(view.tagPicker.session).toBeNull();expect(picker.session).not.toBeNull();
    links.selectAction("add-file",id);expect(picker.session).toBeNull();expect(view.engine.history.undoCount).toBe(undo);
    expect(view.engine.files.selection([a.id]).map(target=>target.linkText)).toEqual(["First","Second"]);
  });
  test("removing the last file hides its launcher unless a stroke destination remains",()=>{
    for(const internal of [false,true]) {
      const {view,a,b}=setup(),links=view.strokeLinks;
      view.engine.files.add([a.id],"Other.gph");if(internal)view.engine.links.create([a.id],[b.id]);view.renderAll();
      links.openMenu(`file:${view.engine.files.all[0].id}`);const session=links.menu.session;links.selectAction("files-menu",links.menu.linkId);
      const item=links.menu.buttons.find(item=>item.action==="remove-file");links.selectAction(item.action,links.menu.linkId,item.target);
      if(internal)links.menu.shell.back();
      expect(links.menu.buttons.some(item=>item.action==="files-menu")).toBe(internal);
      expect(links.menu.session).toBe(session);expect(session.valid).toBe(true);
      expect(links.menu.buttons.at(-1).action).toBe("color");expect(links.menu.control.element.parentNode.children.at(-2)).toBe(links.menu.buttons.at(-1).element);
    }
  });
  test("ellipse launcher taps close and reopen both catalogs with frozen sources after the ellipse has been consumed",()=>{
    for(const type of ["stroke-files","stroke-tags"])for(const committed of [false,true]) {
      const {view,picker,a,pointer}=setup(),menu=view.alternativeMenu,{createStroke}=require("../engine/geometry");
      const shape=createStroke([{x:80,y:80},{x:150,y:80},{x:150,y:140},{x:80,y:140},{x:80,y:80}],{id:"toggle-ellipse"});
      shape.primitive="ellipse";shape.ellipse=shape.ellipseBase={cx:115,cy:110,rx:45,ry:40,rotation:0};view.engine.document.addWetStroke(shape);view.renderAll();
      menu.target={stroke:shape,menuId:"ellipse"};menu.open();const button=menu.buttons.find(item=>item.slot.toolId===type).element;
      const tap=()=>{menu.handlePointer(pointer(button));menu.handlePointer(pointer(button,"pointerup"));};
      const target=type==="stroke-files"?picker:view.tagPicker;tap();expect(target.session.sourceIds).toEqual([a.id]);
      if(committed)target.apply(type==="stroke-files"?"Other.gph":"#one");
      const before=view.engine.serialize(),undo=view.engine.history.undoCount;target.input.value="discard";tap();
      view.renderAll();
      expect(target.session).toBeNull();expect(menu.isOpen).toBe(true);expect(menu.pinned).toBe(true);
      expect(view.engine.serialize()).toBe(before);expect(view.engine.history.undoCount).toBe(undo);
      const enter=()=>{button.focus();view.onKeyDown({code:"Enter",target:button,preventDefault(){},stopPropagation(){}});};
      enter();expect(target.session.sourceIds).toEqual([a.id]);expect(target.input.value).toBe("");expect(menu.pinned).toBe(true);
      expect(target.session.ellipseId).toBe(committed?null:shape.id);expect(view.engine.serialize()).toBe(before);
      enter();expect(target.session).toBeNull();view.renderAll();expect(menu.isOpen).toBe(true);
      const other=menu.buttons.find(item=>item.slot.toolId===(type==="stroke-files"?"stroke-tags":"stroke-files")).element;
      menu.handlePointer(pointer(other));menu.handlePointer(pointer(other,"pointerup"));
      expect((type==="stroke-files"?view.tagPicker:picker).session.sourceIds).toEqual([a.id]);
      expect(view.engine.serialize()).toBe(before);menu.close();expect(menu.pickerContext).toBeNull();expect(menu.pinned).toBe(false);
    }
  });
  test("file filtering reuses the catalog and rows and invalidates them on vault changes",()=>{
    const {view,picker,a}=setup(),events=new Map(),removed=[];let reads=0,resolves=0;
    const files=view.app.vault.getFiles();
    view.app.vault.getFiles=()=>{reads++;return files;};
    view.app.vault.on=(name,fn)=>{events.set(name,fn);return name;};view.app.vault.offref=name=>removed.push(name);
    view.app.metadataCache.fileToLinktext=file=>{resolves++;return file.path;};
    picker.open([a.id]);const row=picker.rows.firstChild;
    for(let i=0;i<10;i++)picker.refresh();
    expect(reads).toBe(1);expect(resolves).toBe(2);expect(picker.rows.firstChild).toBe(row);
    files.push({path:"New.md",basename:"New",extension:"md"});events.get("create")();
    expect(picker.filtered).toContain("New.md");expect(reads).toBe(2);
    picker.close(false);expect(removed.sort()).toEqual(["create","delete","rename"]);
    picker.open([a.id]);expect(reads).toBe(3);
  });
  function placementSetup({left=200,top=200,width=900,height=700,animated=false}={}) {
    const h=setup(),{picker,view,document}=h,animations=animated?recordAnimations(document,"createElement"):[],create=document.createElement;
    const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
    view.scrollEl.getBoundingClientRect=()=>rect(100,80,width,height);
    const assignedHeight=()=>{
      const animation=picker.animations.get(picker.assignedViewport);
      if(!animation)return parseFloat(picker.assignedViewport?.style.height)||0;
      const from=parseFloat(animation.keyframes[0].height),to=parseFloat(animation.keyframes[1].height);
      return from+(to-from)*Math.min(1,(animation.currentTime||0)/animation.options.duration);
    };
    document.createElement=(...args)=>{
      const element=create(...args),measure=element.getBoundingClientRect;
      element.getBoundingClientRect=()=>{
        if(element===picker.assigned)return rect(0,0,304,picker.assigned.hidden?0:Math.min(64,picker.chips.size*24));
        if(element===picker.assignedViewport)return rect(0,0,304,assignedHeight());
        if(element===picker.list){const box=picker.element.getBoundingClientRect(),height=parseFloat(element.style.height)||240;return rect(box.left+8,box.bottom-8-height,box.width-16,height);}
        if(element!==picker.element)return measure();
        const height=16+(parseFloat(picker.header.style.height)||72)+assignedHeight()+(parseFloat(picker.list.style.height)||240);
        return rect(parseFloat(element.style.left)||0,(parseFloat(element.style.top)||0)-(element.style.transform==="none"?0:height),parseFloat(element.style.width)||264,height);
      };
      return element;
    };
    const parent=document.createElement("div");document.body.appendChild(parent);
    parent.getBoundingClientRect=()=>{
      const [dx=0,dy=0]=(parent.style.translate||"").split(" ").map(value=>parseFloat(value)||0);
      return rect(left+dx,top+dy,216,120);
    };
    picker.open([h.a.id],{parent});return {...h,parent,animations};
  }
  test("file catalog opens beside its parent without empty chip space and grows upward without moving the list",()=>{
    for(const top of [180,220,350]) {
      const {picker,parent}=placementSetup({top}),before=picker.element.getBoundingClientRect(),menu=parent.getBoundingClientRect();
      expect(before.left).toBe(menu.right+6);expect(before.top).toBe(top);expect(before.top).toBe(menu.top);
      expect(picker.assignedViewport.style.height).toBe("0px");
      for(const target of ["Other.gph","Notes/Target.md","Third","Fourth"])picker.apply(target);
      const grown=picker.element.getBoundingClientRect();expect(grown.height).toBe(before.height+64);
      expect(grown.top).toBe(before.top-64);expect(grown.bottom).toBe(before.bottom);
      for(const target of ["Other.gph","Notes/Target.md","Third","Fourth"])picker.removeTag(target);
      expect(picker.assignedViewport.style.height).toBe("0px");expect(picker.element.getBoundingClientRect()).toEqual(before);
    }
  });
  test("taller file catalog shifts upward alone at the bottom edge and preserves its parent height",()=>{
    const {view,picker,parent,a,b}=placementSetup({left:700,top:650});
    const check=()=>{
      const menu=parent.getBoundingClientRect(),box=picker.element.getBoundingClientRect();
      expect(box.left).toBe(menu.right+6);expect(box.top).toBeLessThan(menu.top);expect(menu.top).toBe(650);
      expect(menu.height).toBe(120);expect(parent.style.maxHeight).toBeUndefined();expect(picker.list.style.height).toBe("288px");
      expect(menu.left).toBeGreaterThanOrEqual(108);expect(box.right).toBeLessThanOrEqual(992);
      expect(box.top).toBeGreaterThanOrEqual(88);expect(box.bottom).toBeLessThanOrEqual(772);
      return box;
    };
    const first=check();expect(first.top).toBeLessThan(650);expect(parent.style.translate).not.toBe("0px 0px");
    picker.alignToParent();expect(check()).toEqual(first);
    const link=view.engine.links.create([a.id],[b.id]);view.renderAll();picker.close(false);
    expect(parent.style.translate).toBe("");expect(parent.getBoundingClientRect().left).toBe(700);
    view.strokeLinks.openMenu(link.id);const actual=view.strokeLinks.menu.element;
    actual.getBoundingClientRect=parent.getBoundingClientRect;picker.open([a.id],{parent:actual});
    let aligned=0;const align=picker.alignToParent.bind(picker);picker.alignToParent=()=>{aligned++;align();};
    const fixedTop=picker.element.getBoundingClientRect().top;
    view.strokeLinks.refreshFileTargets();expect(aligned).toBe(1);expect(picker.element.getBoundingClientRect().top).toBe(fixedTop);
    picker.close(false);
  });
  test("file catalog clamping leaves the ellipse action menu and its anchor at their original vertical positions",()=>{
    const {view,picker,parent,a}=placementSetup({top:100});picker.close(false);
    const menu=view.alternativeMenu;menu.isOpen=true;menu.target={stroke:{}};
    menu.element.getBoundingClientRect=()=>({left:180,right:204,top:620,bottom:644,width:24,height:24});
    menu.menuEl.getBoundingClientRect=()=>{
      const [dx=0,dy=0]=(menu.menuEl.style.translate||"").split(" ").map(value=>parseFloat(value)||0);
      const left=180+(parseFloat(menu.menuEl.style.left)||0)+dx,top=620+(parseFloat(menu.menuEl.style.top)||0)+dy;
      return {left,right:left+216,top,bottom:top+120,width:216,height:120};
    };
    menu.positionMenu();const before=menu.menuEl.getBoundingClientRect(),anchor=menu.element.getBoundingClientRect();
    picker.open([a.id],{parent:menu.menuEl});
    expect(picker.element.getBoundingClientRect().top).toBeLessThan(before.top);
    expect(menu.menuEl.getBoundingClientRect().top).toBe(before.top);
    menu.positionMenu();expect(menu.menuEl.getBoundingClientRect().top).toBe(before.top);expect(menu.element.getBoundingClientRect()).toEqual(anchor);
    expect(menu.menuEl.style.maxHeight).toBeUndefined();picker.close(false);expect(parent.style.translate).toBe("");
  });
  test("narrow file catalog replaces the parent at its location with Back and restores visibility",()=>{
    const {picker,parent}=placementSetup({left:150,top:200,width:340}),box=picker.element.getBoundingClientRect();
    expect(box.top).toBe(200);expect(box.left).toBe(112);expect(parent.style.visibility).toBe("hidden");
    expect(picker.navigation.children.some(child=>child.dataset.removeTag==="__back")).toBe(true);
    picker.removeTag("__back");expect(picker.session).toBeNull();expect(parent.style.visibility).toBe("");
  });
  test("file chips animate the real window height like tags while the catalog stays fixed through growth and delayed shrink",()=>{
    for(const width of [340,900]) {
      const {picker,parent,advance,timers}=placementSetup({width,animated:true});advance(160);
      const before=picker.element.getBoundingClientRect(),list=picker.list.getBoundingClientRect(),translate=parent.style.translate;
      expect(picker.assignedViewport.getBoundingClientRect().height).toBe(0);
      picker.apply("Other.gph");const grow=picker.animations.get(picker.assignedViewport);
      expect(grow.keyframes).toEqual([{height:"0px"},{height:"24px"}]);
      for(const time of [0,50,125,249,250]) {
        grow.currentTime=time;picker.alignToParent();const box=picker.element.getBoundingClientRect();
        expect(box.height).toBeCloseTo(before.height+24*time/250);expect(box.bottom).toBe(before.bottom);
        expect(picker.list.getBoundingClientRect()).toEqual(list);expect(parent.style.translate).toBe(translate);
      }
      advance(250);picker.removeTag("Other.gph");advance(99);
      expect(picker.assignedViewport.style.height).toBe("24px");advance(1);
      const shrink=picker.animations.get(picker.assignedViewport);
      expect(shrink.keyframes).toEqual([{height:"24px"},{height:"0px"}]);
      for(const time of [0,125,250]) {
        shrink.currentTime=time;expect(picker.list.getBoundingClientRect()).toEqual(list);
        expect(picker.element.getBoundingClientRect().bottom).toBe(before.bottom);
      }
      advance(250);expect(picker.element.getBoundingClientRect()).toEqual(before);
      expect(picker.assignedViewport.style.height).toBe("0px");expect(timers.size).toBe(0);
    }
  });
  test("file chip resize retargets from the visible height and reduced motion clears all space on last removal",()=>{
    const {view,picker,advance,timers}=placementSetup({animated:true});advance(160);
    const list=picker.list.getBoundingClientRect();picker.apply("Other.gph");picker.apply("Second");advance(250);
    picker.removeTag("Second");advance(100);const shrink=picker.animations.get(picker.assignedViewport);shrink.currentTime=125;
    picker.apply("Second");const grow=picker.animations.get(picker.assignedViewport);
    expect(shrink.cancelled).toBe(true);expect(grow.keyframes).toEqual([{height:"36px"},{height:"48px"}]);
    expect(picker.list.getBoundingClientRect()).toEqual(list);advance(250);
    view.motionQuery={matches:true};picker.removeTag("Second");picker.removeTag("Other.gph");
    expect(picker.assignedViewport.style.height).toBe("0px");expect(picker.assigned.hidden).toBe(true);
    expect(picker.animations.size).toBe(0);expect(picker.resizeTimer).toBeNull();expect(timers.size).toBe(0);
    expect(picker.list.getBoundingClientRect()).toEqual(list);
  });
  function motionSetup() {
    const h=setup(),{view,picker,document}=h;
    const animations=recordAnimations(document,"createElement"),create=document.createElement;
    document.createElement=(...args)=>{
      const element=create(...args),rect=element.getBoundingClientRect;
      element.getBoundingClientRect=()=>{
        if(!element.dataset.tag)return rect();
        const animation=picker.animations.get(element),offset=animation?.keyframes[0].transform?.match(/translateY\(([-.\d]+)px\)/);
        const dy=offset?Number(offset[1])*(1-Math.min(1,(animation.currentTime||0)/animation.options.duration)):0;
        const scroll=element.parentNode===picker.rows?picker.list.scrollTop:0,top=(parseFloat(element.style.top)||0)-scroll+dy;
        return {left:0,right:304,width:304,top,bottom:top+46,height:46};
      };
      return element;
    };
    picker.open([h.a.id]);picker.list.clientHeight=240;
    return {...h,animations};
  }
  test("file menu closes without holding pointer capture and removes its inert exit on reopen or destroy",()=>{
    const {picker,a,pointer,animations,advance,timers,document}=motionSetup(),element=picker.element;
    const entry=animations.find(animation=>animation.element===element && animation.options.duration===160);
    expect(entry.options.duration).toBe(160);expect(entry.keyframes[0].translate).toBe("0 7px");
    picker.handlePointer(pointer(picker.rows.firstChild));expect(element.pointerId).toBe(1);
    picker.close(false);
    expect(entry.cancelled).toBe(true);
    expect(picker.session).toBeNull();expect(picker.pointer).toBeNull();expect(element.pointerId).toBeNull();
    expect(element.parentNode).toBe(document.body);expect(element.inert).toBe(true);expect(element.getAttribute("role")).toBeNull();
    const exit=picker.animations.get(element);expect(exit.options.duration).toBe(120);
    picker.open([a.id]);expect(exit.cancelled).toBe(true);expect(element.parentNode).toBeNull();
    expect(animations.at(-1).element).toBe(picker.element);expect(animations.at(-1).options.duration).toBe(160);
    picker.close(false);const shell=animations.at(-1).element;advance(120);
    expect(shell.parentNode).toBeNull();expect(picker.animations.size).toBe(0);expect(timers.size).toBe(0);
    picker.open([a.id]);picker.destroy();
    expect(picker.animations.size).toBe(0);expect(timers.size).toBe(0);expect(document.body.children).toHaveLength(0);
  });
  test("folder motion retargets live row positions, reuses retiring children, and never restarts on scroll",()=>{
    const {view,picker,animations,advance,timers}=motionSetup();advance(160);
    const folder=picker.rows.firstChild,other=picker.rows.children.find(row=>row.dataset.tag==="Other.gph");folder.focus();
    picker.toggleFolder("folder:Notes",true);
    const child=picker.rows.children.find(row=>row.dataset.tag==="Notes/Target.md"),move=picker.animations.get(other);
    expect(move.keyframes[0].transform).toBe("translateY(-48px)");
    expect(view.svg.ownerDocument.activeElement).toBe(folder);expect(folder.getAttribute("aria-expanded")).toBe("true");
    move.currentTime=90;picker.toggleFolder("folder:Notes",false);
    const reverse=picker.animations.get(other);
    expect(move.cancelled).toBe(true);expect(reverse.keyframes[0].transform).toBe("translateY(24px)");
    expect(child.parentNode).toBe(picker.rowExitLayer);expect(child.disabled).toBe(true);expect(child.getAttribute("aria-hidden")).toBe("true");
    picker.toggleFolder("folder:Notes",true);
    expect(picker.rows.children.find(row=>row.dataset.tag==="Notes/Target.md")).toBe(child);
    expect(child.disabled).toBe(false);expect(child.getAttribute("aria-hidden")).toBeNull();expect(picker.leavingRows.size).toBe(0);
    const count=animations.length;picker.renderRows();picker.refresh();expect(animations).toHaveLength(count);
    picker.toggleFolder("folder:Notes",false);expect(picker.leavingRows.size).toBe(1);
    picker.list.events.scroll();expect(picker.leavingRows.size).toBe(0);expect(picker.rowExitLayer).toBeNull();
    advance(180);expect(picker.animations.size).toBe(0);expect(timers.size).toBe(0);
  });
  test("file selection feedback commits immediately and duplicate typed input does not restart it",()=>{
    const {view,picker,a,animations}=motionSetup(),row=picker.rows.children.find(row=>row.dataset.tag==="Other.gph");
    picker.toggle("Other.gph");const feedback=picker.animations.get(row.firstChild);
    expect(feedback).toBeDefined();expect(row.dataset.state).toBe("full");
    expect(view.engine.files.selection([a.id]).map(item=>item.linkText)).toEqual(["Other.gph"]);
    const count=animations.length;picker.apply("Other.gph");expect(animations).toHaveLength(count);
    picker.toggle("Other.gph");expect(feedback.cancelled).toBe(true);expect(row.dataset.state).toBe("none");
    expect(view.engine.files.selection([a.id])).toEqual([]);picker.close(false);picker.close(false);
    expect(picker.animations.size).toBe(0);
  });
  test("animated expansion of ten thousand files keeps motion and DOM bounded to the virtual viewport",()=>{
    const {view,picker,animations,advance}=motionSetup();advance(160);
    view.app.vault.getFiles=()=>Array.from({length:10000},(_,i)=>({path:`Big/File${i}.md`,basename:`File${i}`,extension:"md"}));
    picker.files=null;picker.refresh();const count=animations.length;
    picker.toggleFolder("folder:Big",true);
    expect(picker.filtered).toHaveLength(10001);expect(picker.rows.children.length).toBeLessThanOrEqual(12);
    expect(animations.length-count).toBeLessThanOrEqual(12);
    const entered=animations.length;picker.list.scrollTop=48000;picker.renderRows();
    expect(animations).toHaveLength(entered);expect(picker.rows.children.length).toBeLessThanOrEqual(12);
    picker.toggleFolder("folder:Big",false);
    expect(picker.rows.children).toHaveLength(1);expect(picker.leavingRows.size).toBeLessThanOrEqual(6);
    advance(180);expect(picker.leavingRows.size).toBe(0);expect(picker.animations.size).toBe(0);
  });
  test("switching to reduced motion settles tree exits and menu shells and unregisters its listener",()=>{
    const h=setup(),{view,picker,a,document,timers}=h,listeners=new Set();picker.destroy();
    view.motionQuery={matches:false,addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)};
    const reduced=view.filePicker=new (require("../src/stroke-files/picker").StrokeFilePicker)(view),animations=recordAnimations(document,"createElement");
    reduced.open([a.id]);reduced.toggleFolder("folder:Notes",true);reduced.toggleFolder("folder:Notes",false);
    expect(reduced.animations.size).toBeGreaterThan(0);
    view.motionQuery.matches=true;for(const listener of [...listeners])listener();
    expect(reduced.animations.size).toBe(0);expect(reduced.leavingRows.size).toBe(0);expect(timers.size).toBe(0);
    const count=animations.length;reduced.toggleFolder("folder:Notes",true);reduced.toggle("Other.gph");reduced.close(false);
    expect(animations).toHaveLength(count);expect(document.body.children).toHaveLength(0);
    view.motionQuery.matches=false;reduced.open([a.id]);reduced.close(false);view.motionQuery.matches=true;for(const listener of [...listeners])listener();
    expect(document.body.children).toHaveLength(0);expect(timers.size).toBe(0);reduced.destroy();expect(listeners.size).toBe(0);
  });
  test("Markdown previews render from the destination path and release pending renderers exactly once",async()=>{
    const {view,a}=setup(),preview=view.strokeLinks.preview,rendered=[];
    const destination={path:"Notes/Target.md",extension:"md"};
    view.app.metadataCache.getFirstLinkpathDest=()=>destination;view.app.metadataCache.getFileCache=()=>({});
    view.app.vault.cachedRead=async()=>"# Heading\n**Bold** and [[Relative]]";
    view.createMarkdownPreview=()=>{
      const renderer={closed:0,close(){this.closed++;},render(text,element,path){this.text=text;this.path=path;return new Promise(resolve=>{this.finish=resolve;});}};
      rendered.push(renderer);return renderer;
    };
    view.engine.files.add([a.id],"Notes/Target");const link={id:"file:test",fileOnly:true,sourceStrokeIds:[a.id]},box={left:100,right:120,top:100,bottom:120};
    preview.open(link,box);await Promise.resolve();
    expect(rendered).toHaveLength(1);expect(rendered[0].text).toContain("**Bold**");expect(rendered[0].path).toBe(destination.path);
    preview.close();expect(rendered[0].closed).toBe(1);
    preview.open(link,box);await Promise.resolve();rendered[0].finish();await Promise.resolve();
    expect(rendered[0].closed).toBe(1);expect(preview.renderers.size).toBe(1);
    rendered[1].finish();await Promise.resolve();preview.close();expect(rendered[1].closed).toBe(1);
  });
  test("pen raw hover opens both file types after a transient failed hit and a source refresh",async()=>{
    for(const extension of ["md","gph"]) {
      const {view,a,advance,event}=setup(),links=view.strokeLinks;
      const destination={path:`Target.${extension}`,extension};
      view.app.metadataCache.getFirstLinkpathDest=()=>destination;view.app.metadataCache.getFileCache=()=>({});
      view.app.vault.cachedRead=async()=>extension==="md"?"# Target\n**Body**":view.engine.serialize();
      view.engine.files.add([a.id],destination.path);view.renderAll();
      const id=`file:${view.engine.files.all[0].id}`,raw=()=>({...event(110,105,"pointerrawupdate"),pointerType:"pen",buttons:0});
      view.onPointerRawUpdate(raw());const hit=links.hoverHit;
      links.hoverHit=()=>null;advance(450);expect(links.preview.element).toBeNull();links.hoverHit=hit;
      view.onPointerRawUpdate(raw());advance(200);
      view.engine.document.flashcards=[];view.renderAll();advance(450);await Promise.resolve();
      expect(links.preview.linkId).toBe(id);
      const slot=links.preview.element.firstChild.children[1];expect(slot.children).toHaveLength(1);
      if(extension==="md") {
        expect(slot.firstChild.className).toBe("graphite-file-snippet markdown-rendered");
        expect(slot.firstChild.textContent).toBe("# Target\n**Body**");
      } else {
        expect(slot.firstChild.classList.contains("graphite-static-preview")).toBe(true);
        expect(slot.firstChild.getAttribute("viewBox")).toBeTruthy();
      }
    }
  });
  test("combined editor replaces or removes one target and cancellation leaves the old address intact",()=>{
    const {view,picker,a}=setup();view.engine.files.add([a.id],"First");view.engine.files.add([a.id],"Second");view.renderAll();
    const id=`file:${view.engine.files.all[0].id}`;view.strokeLinks.openMenu(id);
    let target=view.engine.files.selection([a.id])[0];picker.open([a.id],{parent:view.strokeLinks.menu.element,target});picker.close(false);
    expect(view.engine.files.selection([a.id]).map(t=>t.linkText)).toEqual(["First","Second"]);
    picker.open([a.id],{parent:view.strokeLinks.menu.element,target});picker.apply("Replacement");
    expect(view.engine.files.selection([a.id]).map(t=>t.linkText)).toEqual(["Replacement","Second"]);
    expect(view.strokeLinks.menu.shell.pages.get("files").entries.filter(row=>row.action==="replace-file").map(row=>row.target.linkText)).toEqual(["Replacement","Second"]);
    target=view.engine.files.selection([a.id])[0];view.strokeLinks.selectAction("remove-file",id,target);
    expect(view.engine.files.selection([a.id]).map(t=>t.linkText)).toEqual(["Second"]);
    expect(view.strokeLinks.menu.shell.pages.get("files").entries.filter(row=>row.action==="replace-file").map(row=>row.target.linkText)).toEqual(["Second"]);
  });
  test("file assignments update the current page without closing or rebuilding its picker or width session",()=>{
    const {view,picker,a,b,pointer}=setup(),links=view.strokeLinks;
    const link=view.engine.links.create([a.id],[b.id]);view.engine.tags.add([a.id],"#one");view.renderAll();links.openMenu(link.id);
    const menu=links.menu,control=menu.control,widthSession=menu.session;
    links.selectAction("files-menu",link.id);links.selectAction("add-file",link.id);const session=picker.session,element=picker.element;
    const rows=()=>menu.shell.pages.get("files").entries.filter(row=>row.action==="replace-file").map(row=>row.target.linkText);
    const tap=()=>{const row=picker.rows.children.find(row=>row.dataset.tag==="Other.gph");picker.handlePointer(pointer(row));picker.handlePointer(pointer(row,"pointerup"));};
    tap();expect(rows()).toEqual(["Other.gph"]);
    expect(menu.shell.page).toBe("files");expect(menu.shell.pages.get("link").entries.find(item=>item.action==="append").label).toBe("Добавить штрихи к связи");
    tap();expect(rows()).toEqual([]);
    picker.apply("Notes/Target");expect(rows()).toEqual(["Notes/Target"]);
    const remove=menu.buttons.find(item=>item.action==="remove-file");links.selectAction(remove.action,link.id,remove.target);
    expect(rows()).toEqual([]);expect(picker.selection).toEqual([]);
    expect(links.menu).toBe(menu);expect(menu.control).toBe(control);expect(menu.session).toBe(widthSession);
    expect(picker.session).toBe(session);expect(picker.element).toBe(element);
  });
  test("the current file is excluded and self-links cannot be added or used as replacement, including subpaths and aliases",()=>{
    const {view,picker,a}=setup(),source={path:"Folder/Drawing.gph",basename:"Drawing",extension:"gph"};
    view.file=source;view.app.vault.getFiles().push(source);
    view.app.metadataCache.getFirstLinkpathDest=path=>["Drawing","./Drawing.gph","../Folder/Drawing.gph","Folder/Drawing.gph"].includes(path)?source:null;
    picker.open([a.id]);expect(picker.files.some(item=>item.file===source)).toBe(false);
    const undo=view.engine.history.undoCount;
    for(const value of ["Drawing","[[Drawing#Heading|Self]]","[Self](./Drawing.gph)","../Folder/Drawing.gph#^block","[[#Heading]]","Folder/Drawing.gph"]) {
      expect(picker.apply(value)).toBe(false);expect(picker.hint.classList.contains("is-error")).toBe(true);
    }
    expect(view.engine.files.all).toEqual([]);expect(view.engine.history.undoCount).toBe(undo);
    expect(picker.apply("Other.gph")).toBe(true);const target=view.engine.files.selection([a.id])[0];
    picker.open([a.id],{target});expect(picker.apply("Drawing")).toBe(false);
    expect(view.engine.files.selection([a.id]).map(item=>item.linkText)).toEqual(["Other.gph"]);expect(picker.session).not.toBeNull();
  });
  test("folder tree supports pen and keyboard navigation, searches collapsed branches and preserves its cached rows",()=>{
    const {view,picker,a,pointer,document}=setup();let reads=0;
    const paths=["z10/Deep/Target.md","z2/Other.md","A.md"],files=paths.map(path=>({path,basename:path.split("/").pop().replace(/\.[^.]+$/,""),extension:"md"}));
    view.app.vault.getFiles=()=>{reads++;return files;};
    view.app.vault.getRoot=()=>({children:[{path:"Empty",children:[]}]});
    picker.open([a.id]);const root=[...picker.filtered];
    expect(root).toEqual(["folder:Empty","folder:z2","folder:z10","A.md"]);expect(picker.list.getAttribute("role")).toBe("tree");
    const folder=picker.rows.children.find(row=>row.dataset.tag==="folder:z10");
    picker.handlePointer(pointer(folder));picker.handlePointer(pointer(folder,"pointerup"));
    expect(folder.getAttribute("aria-expanded")).toBe("true");expect(view.engine.files.all).toEqual([]);
    const deep=picker.rows.children.find(row=>row.dataset.tag==="folder:z10/Deep");deep.focus();
    const key=code=>({code,target:document.activeElement,preventDefault(){},stopPropagation(){}});
    picker.keyDown(key("ArrowRight"));picker.keyDown(key("ArrowRight"));
    expect(document.activeElement.dataset.tag).toBe("z10/Deep/Target.md");
    expect(document.activeElement.getAttribute("aria-level")).toBe("3");
    picker.keyDown(key("ArrowLeft"));expect(document.activeElement).toBe(deep);
    picker.keyDown(key("ArrowLeft"));expect(deep.getAttribute("aria-expanded")).toBe("false");
    picker.toggle("folder:z10");expect(picker.filtered).toEqual(root);
    picker.input.value="target";picker.refresh();expect(picker.filtered).toEqual(["folder:z10","folder:z10/Deep","z10/Deep/Target.md"]);
    picker.toggle("folder:z10");expect(picker.filtered).toEqual(["folder:z10"]);
    picker.toggle("folder:z10");expect(picker.filtered).toContain("z10/Deep/Target.md");
    picker.input.value="";picker.refresh();expect(picker.filtered).toEqual(root);expect(picker.rows.children.find(row=>row.dataset.tag==="folder:z10")).toBe(folder);
    expect(reads).toBe(1);picker.close(false);picker.open([a.id]);expect(picker.filtered).toEqual(root);
  });
  test("large nested catalogs render only visible rows and rebuild only after vault changes",()=>{
    const {view,picker,a}=setup(),events=new Map();let reads=0;
    const files=Array.from({length:10000},(_,i)=>({path:`Notes/Group${Math.floor(i/100)}/File${i}.md`,basename:`File${i}`,extension:"md"}));
    view.app.vault.getFiles=()=>{reads++;return files;};view.app.vault.on=(name,fn)=>{events.set(name,fn);return name;};view.app.vault.offref=()=>{};
    picker.open([a.id]);expect(picker.filtered).toEqual(["folder:Notes"]);
    picker.toggle("folder:Notes");expect(picker.filtered).toHaveLength(101);expect(picker.rows.children.length).toBeLessThan(30);
    const tree=picker.tree;for(let i=0;i<10;i++)picker.refresh();expect(picker.tree).toBe(tree);expect(reads).toBe(1);
    files.push({path:"New/Created.md",basename:"Created",extension:"md"});events.get("create")();
    expect(reads).toBe(2);expect(picker.filtered).toContain("folder:New");
    picker.input.value="Created";picker.refresh();expect(picker.filtered).toEqual(["folder:New","New/Created.md"]);
  });
});

describe("stroke tag picker and semantic ink",()=>{
  function setup() {
    const h=harness(),{view}=h,picker=h.attachPicker();
    view.engine.configure({symbols:{enabled:false},arrowGestures:false});
    const a=view.engine.addStroke([{x:100,y:100},{x:120,y:110}],{preserveInk:true});
    const b=view.engine.addStroke([{x:400,y:100},{x:420,y:110}],{preserveInk:true});
    view.renderAll();picker.open([a.id]);
    const pointer=(target,type="pointerdown",x=200,y=200)=>({...h.event(x,y,type),target,pointerType:"pen",stopImmediatePropagation(){},stopPropagation(){}});
    const key=(code,target=picker.input)=>({code,target,preventDefault(){},stopPropagation(){}});
    return {...h,picker,a,b,pointer,key};
  }
  test("catalog rows toggle tags while Enter remains add-only and the picker preserves ink",()=>{
    const {view,picker,a,key,pointer,document}=setup();
    expect(document.activeElement).toBe(picker.element);expect(document.activeElement).not.toBe(picker.input);
    picker.input.value="#new";picker.keyDown(key("Enter"));
    expect(picker.session).not.toBeNull();expect(view.engine.tags.tags(a)).toEqual(["#new"]);
    const row=picker.rows.children.find(el=>el.dataset.tag==="#two");
    picker.handlePointer(pointer(row));picker.handlePointer(pointer(row,"pointerup"));
    expect(view.engine.tags.tags(a)).toEqual(["#new","#two"]);expect(picker.input.value).toBe("");
    const undo=view.engine.history.undoCount;picker.apply("#TWO");expect(view.engine.history.undoCount).toBe(undo);
    const tap=()=>{const row=picker.rows.children.find(el=>el.dataset.tag==="#two");picker.handlePointer(pointer(row));picker.handlePointer(pointer(row,"pointerup"));};
    tap();expect(view.engine.tags.tags(a)).toEqual(["#new"]);expect(view.engine.history.undoCount).toBe(undo+1);
    tap();expect(view.engine.tags.tags(a)).toEqual(["#new","#two"]);expect(view.engine.history.undoCount).toBe(undo+2);
    picker.input.value="#TWO";picker.keyDown(key("Enter"));expect(view.engine.history.undoCount).toBe(undo+2);
    expect(picker.session).not.toBeNull();expect(view.engine.getContentStrokes()).toHaveLength(2);
    expect(view.strokePaths.get(a.id).classList.contains("graphite-stroke-tag")).toBe(true);
  });
  test("partial catalog tags fill the selection before toggling off, without changing other strokes",()=>{
    const {view,picker,a,b,pointer}=setup();picker.close();view.engine.tags.add([a.id],"#one");picker.open([a.id,b.id]);
    const row=()=>picker.rows.children.find(el=>el.dataset.tag==="#one");
    expect(row().dataset.state).toBe("partial");
    picker.handlePointer(pointer(row()));picker.handlePointer(pointer(row(),"pointerup"));
    expect(row().dataset.state).toBe("full");expect(view.engine.tags.tags(a)).toEqual(["#one"]);expect(view.engine.tags.tags(b)).toEqual(["#one"]);
    picker.keyDown({code:"Enter",target:row(),preventDefault(){},stopPropagation(){}});
    expect(row().dataset.state).toBe("none");expect(view.engine.tags.tags(a)).toEqual([]);expect(view.engine.tags.tags(b)).toEqual([]);
  });
  test("tag menu entrance and inert exits clean up on rapid reopen, reduced motion and destroy without replaying on refresh",()=>{
    const { view, picker, a, document, timers } = setup(); picker.destroy(); const listeners = new Set();
    view.motionQuery = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
    const tags = view.tagPicker = new (require("../src/stroke-tags/picker").StrokeTagPicker)(view), animations = recordAnimations(document, "createElement");
    tags.open([a.id]); const first = tags.element, entry = animations.at(-1), before = view.getViewData(), undo = view.engine.history.undoCount;
    expect(entry.keyframes[0].translate).toBe("0 7px"); expect(entry.options.duration).toBe(160);
    tags.refresh(); tags.alignToParent(); expect(animations).toHaveLength(1);
    tags.close(false); const exit = animations.at(-1); expect(entry.cancelled).toBe(true); expect(exit.options.duration).toBe(120);
    expect(first.inert).toBe(true); expect(first.getAttribute("role")).toBeNull();
    tags.open([a.id]); expect(exit.cancelled).toBe(true); expect(first.parentNode).toBeNull();
    tags.apply("#one"); const row = tags.rows.children.find(row => row.dataset.tag === "#one");
    expect(tags.animations.get(row.firstChild).options.duration).toBe(140);
    view.motionQuery.matches = true; for (const listener of [...listeners]) listener();
    expect(tags.animations.size).toBe(0); expect(timers.size).toBe(0); tags.removeTag("#one");
    expect(view.engine.history.undoCount).toBe(undo + 2); tags.close(false); expect(document.body.children).toHaveLength(0);
    const count = animations.length; tags.open([a.id]); expect(animations).toHaveLength(count); tags.destroy();
    expect(listeners.size).toBe(0); expect(timers.size).toBe(0); expect(view.getViewData()).toBe(before);
  });
  test("48px tag rows keep keyboard focus visible and large catalogs bounded to the virtual viewport",()=>{
    const { view, picker, a, key, document } = setup(); picker.close(false);
    view.plugin.tagIndex.catalog = () => Array.from({ length: 10000 }, (_, i) => `#tag-${String(i).padStart(5, "0")}`);
    picker.open([a.id]); picker.list.clientHeight = 240; picker.keyDown(key("ArrowDown"));
    expect(document.activeElement.dataset.tag).toBe("#tag-00000"); picker.keyDown(key("End", picker.list));
    expect(picker.list.scrollTop).toBe(10000 * 48 - 240); expect(document.activeElement.dataset.tag).toBe("#tag-09999");
    expect(picker.rows.children.length).toBeLessThanOrEqual(15); picker.keyDown(key("Home", picker.list));
    expect(picker.list.scrollTop).toBe(0); expect(document.activeElement.dataset.tag).toBe("#tag-00000");
    expect(picker.rows.style.height).toBe("480000px"); expect(view.engine.tags.all).toHaveLength(0);
  });
  test("the whole assigned chip, its label and its decorative cross all remove one tag",()=>{
    for(const part of ["chip","name","cross"]) {
      const {view,picker,a,pointer}=setup();picker.apply("#one");picker.apply("#two");
      const chip=picker.assigned.children[0],target=part==="chip"?chip:chip.children[part==="name"?0:1],undo=view.engine.history.undoCount;
      expect(chip.tagName).toBe("BUTTON");expect(chip.querySelectorAll("button")).toHaveLength(0);
      picker.handlePointer(pointer(target));picker.handlePointer(pointer(target,"pointerup"));
      expect(view.engine.tags.tags(a)).toEqual(["#two"]);expect(view.engine.history.undoCount).toBe(undo+1);
      expect(picker.session).not.toBeNull();expect(picker.input.value).toBe("");
      view.engine.undo();expect(view.engine.tags.tags(a)).toEqual(["#one","#two"]);
    }
  });
  test("tag animations keep catalog rows stable, retire chips in 100ms, and clean up rapid toggles and close",()=>{
    const {view,picker,a,document,advance,timers}=setup(),animations=recordAnimations(document,"createElement");
    const row=picker.rows.children.find(row=>row.dataset.tag==="#one");row.focus();picker.apply("#one");
    const first=picker.assigned.firstChild,appear=animations.find(animation=>animation.element===first);
    expect(appear.options.duration).toBe(100);expect(appear.keyframes[0].opacity).toBe(0);expect(appear.keyframes.at(-1).opacity).toBe(1);
    expect(picker.rows.children.find(item=>item.dataset.tag==="#one")).toBe(row);expect(document.activeElement).toBe(row);
    picker.apply("#two");expect(picker.assigned.firstChild).toBe(first);
    const before=view.engine.serialize(),undo=view.engine.history.undoCount,count=animations.length;
    picker.refresh();picker.apply("#ONE");expect(view.engine.serialize()).toBe(before);expect(view.engine.history.undoCount).toBe(undo);
    expect(animations).toHaveLength(count);
    picker.removeTag("#one");const exit=animations.at(-1);
    expect(exit.element).toBe(first);expect(exit.options.duration).toBe(100);expect(exit.keyframes.at(-1).opacity).toBe(0);
    expect(first.parentNode).toBe(picker.assignedViewport);expect(first.disabled).toBe(true);expect(first.dataset.removeTag).toBeUndefined();
    expect(first.attributes["aria-hidden"]).toBe("true");expect(picker.assigned.children.map(chip=>chip.dataset.removeTag)).toEqual(["#two"]);
    picker.apply("#one");expect(exit.cancelled).toBe(true);expect(first.parentNode).toBeNull();expect(picker.leavingChips.size).toBe(0);
    expect(picker.assigned.children.map(chip=>chip.dataset.removeTag)).toEqual(["#two","#one"]);
    picker.removeTag("#one");advance(100);expect(picker.leavingChips.size).toBe(0);expect(picker.animations.size).toBe(0);
    picker.removeTag("#two");picker.close();expect(picker.animations.size).toBe(0);expect(picker.leavingChips.size).toBe(0);
    expect(animations.every(animation=>animation.cancelled||animation.onfinish===null)).toBe(true);
    expect(timers.size).toBe(0);
  });
  test("reduced-motion tag edits commit immediately without animations or leaving chips",()=>{
    const {view,picker,a,document}=setup(),animations=recordAnimations(document,"createElement");view.motionQuery={matches:true};
    picker.apply("#one");const chip=picker.assigned.firstChild;picker.removeTag("#one");
    expect(view.engine.tags.tags(a)).toEqual([]);expect(animations).toHaveLength(0);
    expect(chip.parentNode).toBeNull();expect(picker.leavingChips.size).toBe(0);expect(picker.assigned.hidden).toBe(true);
  });
  function sizePicker(picker) {
    const rect=(top,height)=>({left:0,right:264,width:264,top,bottom:top+height,height});
    const chipHeight=()=>picker.assigned.hidden?0:Math.min(64,picker.chips.size*30);
    const height=()=>{const a=picker.animations.get(picker.assignedViewport);
      if(!a)return parseFloat(picker.assignedViewport.style.height)||0;
      const from=parseFloat(a.keyframes[0].height),to=parseFloat(a.keyframes[1].height);
      return from+(to-from)*Math.min(1,(a.currentTime||0)/a.options.duration);};
    const header=()=>parseFloat(picker.header.style.height),list=()=>parseFloat(picker.list.style.height);
    picker.element.getBoundingClientRect=()=>{const h=16+header()+height()+list();return rect(parseFloat(picker.element.style.top)-h,h);};
    picker.assignedViewport.getBoundingClientRect=()=>rect(picker.element.getBoundingClientRect().top+8+header(),height());
    picker.assigned.getBoundingClientRect=()=>rect(picker.assignedViewport.getBoundingClientRect().top,chipHeight());
    picker.list.getBoundingClientRect=()=>rect(parseFloat(picker.element.style.top)-8-list(),list());
    picker.assignedViewport.style.height=`${chipHeight()}px`;
  }
  test("one animated chip viewport keeps the catalog, border and parent aligned throughout entry and delayed exit",()=>{
    const {picker,a,document,advance,timers}=setup();picker.close();recordAnimations(document,"createElement");picker.open([a.id]);sizePicker(picker);
    const bottom=picker.element.getBoundingClientRect().bottom,list=picker.list.getBoundingClientRect(),top=picker.element.style.top;
    picker.apply("#one");const grow=picker.animations.get(picker.assignedViewport);
    expect(grow.options).toEqual({duration:250,easing:"cubic-bezier(.4,0,.2,1)"});expect(grow.keyframes).toEqual([{height:"0px"},{height:"30px"}]);
    expect(picker.animations.has(picker.element)).toBe(false);expect(picker.resizeTimer).toBeNull();
    expect(picker.animations.get(picker.assigned.firstChild).options.duration).toBe(100);
    for(const time of [0,1,50,125,249,250]) {
      grow.currentTime=time;picker.position();const box=picker.element.getBoundingClientRect();
      expect(box.bottom).toBe(bottom);expect(picker.list.getBoundingClientRect()).toEqual(list);
      expect(box.bottom-list.bottom).toBe(8);expect(picker.element.style.top).toBe(top);expect(picker.element.style.height).toBeUndefined();
    }
    advance(250);expect(picker.animations.size).toBe(0);expect(picker.assignedViewport.style.height).toBe("30px");
    picker.removeTag("#one");expect(picker.resizeHold).not.toBeNull();expect(picker.assignedViewport.style.height).toBe("30px");
    advance(99);expect(picker.animations.has(picker.assignedViewport)).toBe(false);advance(1);
    const shrink=picker.animations.get(picker.assignedViewport);expect(shrink.keyframes).toEqual([{height:"30px"},{height:"0px"}]);
    for(const time of [0,125,250]){shrink.currentTime=time;expect(picker.list.getBoundingClientRect()).toEqual(list);expect(picker.element.getBoundingClientRect().bottom).toBe(bottom);}
    advance(250);expect(picker.assignedViewport.style.height).toBe("0px");expect(timers.size).toBe(0);
  });
  test("rapid removals wait for the last chip, close cancels both stages, and reduced motion skips the delay",()=>{
    for(const finish of ["resize","close-wait","close-resize","reduced"]) {
      const {view,picker,a,document,advance,timers}=setup();picker.close();
      view.engine.tags.add([a.id],"#one");view.engine.tags.add([a.id],"#two");
      const animations=recordAnimations(document,"createElement");picker.open([a.id]);
      sizePicker(picker);
      picker.removeTag("#one");advance(50);picker.removeTag("#two");advance(50);
      expect(animations.some(a=>a.element===picker.assignedViewport)).toBe(false);
      if(finish==="close-wait")picker.close();
      else if(finish==="reduced") {view.motionQuery={matches:true};picker.apply("#one");expect(picker.resizeHold).toBeNull();expect(picker.resizeTimer).toBeNull();}
      else {advance(50);expect(animations.filter(a=>a.element===picker.assignedViewport)).toHaveLength(1);if(finish==="close-resize")picker.close();}
      advance(250);expect(picker.animations.size).toBe(0);expect(picker.resizeTimer).toBeNull();expect(timers.size).toBe(0);
      if(picker.session)expect(picker.element.style.height).toBeUndefined();
    }
  });
  test("adding during shrink retargets from the visible size and cancels a pending shrink when height recovers",()=>{
    const {view,picker,a,document,advance,timers}=setup();picker.close();
    view.engine.tags.add([a.id],"#one");view.engine.tags.add([a.id],"#two");recordAnimations(document,"createElement");picker.open([a.id]);
    sizePicker(picker);
    picker.removeTag("#two");advance(100);const shrink=picker.animations.get(picker.assignedViewport);advance(50);
    shrink.currentTime=125;picker.apply("#two");const grow=picker.animations.get(picker.assignedViewport);
    expect(shrink.cancelled).toBe(true);expect(grow.keyframes.map(frame=>frame.height)).toEqual(["45px","60px"]);
    expect(picker.resizeTimer).toBeNull();advance(100);expect(picker.animations.get(picker.assignedViewport)).toBe(grow);
    advance(150);expect(picker.animations.size).toBe(0);expect(timers.size).toBe(0);
    picker.removeTag("#two");expect(picker.resizeTimer).not.toBeNull();advance(50);picker.apply("#three");
    expect(picker.resizeTimer).toBeNull();expect(picker.resizeHold).toBeNull();expect(picker.animations.has(picker.assignedViewport)).toBe(false);
    advance(100);expect(picker.animations.size).toBe(0);expect(timers.size).toBe(0);
  });
  test("chips keep their visible position when deleting a row clamps the assigned area's scroll offset",()=>{
    const {picker,a,document,advance}=setup();picker.close();recordAnimations(document,"createElement");picker.open([a.id]);sizePicker(picker);
    picker.apply("#one");picker.apply("#two");advance(250);const second=picker.assigned.children[1];
    for(const chip of picker.assigned.children){
      Object.defineProperty(chip,"offsetTop",{get:()=>picker.assigned.children.indexOf(chip)*27});chip.offsetLeft=0;
      chip.getBoundingClientRect=()=>{const r=picker.assigned.getBoundingClientRect(),top=r.top+chip.offsetTop-picker.assigned.scrollTop;
        return {...r,top,bottom:top+23,height:23};};
    }
    picker.assigned.scrollTop=27;const remove=picker.assigned.removeChild.bind(picker.assigned);
    picker.assigned.removeChild=child=>{remove(child);picker.assigned.scrollTop=0;};
    picker.removeTag("#one");expect(picker.assigned.scrollTop).toBe(0);expect(second.offsetTop).toBe(0);
    expect(picker.animations.has(second)).toBe(false);advance(100);advance(250);
  });
  test("compact and viewport-edge placement reserve chip space once without animating the parent or recentering",()=>{
    for(const width of [340,800]) {
      const {view,picker,a,document,advance}=setup();picker.close();recordAnimations(document,"createElement");
      const parent=document.createElement("div");document.body.appendChild(parent);
      parent.getBoundingClientRect=()=>({left:10,right:226,top:150,bottom:250,width:216,height:100});
      view.scrollEl.getBoundingClientRect=()=>({left:0,right:width,top:0,bottom:600,width,height:600});
      picker.open([a.id],{parent});sizePicker(picker);
      const anchor=picker.element,top=anchor.style.top,translate=parent.style.translate,listHeight=picker.list.style.height;
      expect(parent.style.visibility==="hidden").toBe(width===340);
      for(const tag of ["#one","#two","#three"]){picker.apply(tag);advance(250);expect(anchor.style.top).toBe(top);expect(parent.style.translate).toBe(translate);expect(picker.list.style.height).toBe(listHeight);}
      picker.removeTag("#one");advance(100);advance(250);
      expect(anchor.style.top).toBe(top);expect(parent.style.translate).toBe(translate);expect(picker.animations.has(parent)).toBe(false);expect(picker.animations.has(anchor)).toBe(false);
    }
  });
  test("tag placement includes navigation, the first-tag clear action and chip growth within short panes",()=>{
    for(const height of [220,420]) {
      const {view,picker,a,document}=setup();picker.close();view.motionQuery={matches:true};
      const parent=document.createElement("div");document.body.appendChild(parent);
      parent.getBoundingClientRect=()=>({left:40,right:264,top:20,bottom:120,width:224,height:100});
      view.scrollEl.getBoundingClientRect=()=>({left:32,right:372,top:32,bottom:32+height,width:340,height});
      const create=document.createElement;
      document.createElement=(...args)=>{
        const element=create(...args),original=element.getBoundingClientRect;
        element.getBoundingClientRect=()=>{
          if(element===picker.assigned)return {height:Math.min(64,picker.chips.size*30)};
          if(element!==picker.element)return original();
          const content=16+49+parseFloat(picker.header.style.height)+(parseFloat(picker.assignedViewport.style.height)||0)+
            parseFloat(picker.list.style.height)+43;
          const h=Math.min(content,parseFloat(element.style.maxHeight)),bottom=parseFloat(element.style.top)||0;
          return {left:40,right:304,width:264,top:bottom-h,bottom,height:h};
        };
        return element;
      };
      picker.open([a.id],{parent});const bottom=picker.element.getBoundingClientRect().bottom;
      expect(picker.clearButton.hidden).toBe(true);
      for(const tag of [null,"#one","#two","#three"]) {
        if(tag)picker.apply(tag);
        const box=picker.element.getBoundingClientRect();
        expect(box.top).toBeGreaterThanOrEqual(40);expect(box.bottom).toBeLessThanOrEqual(32+height-8);
        expect(box.bottom).toBe(bottom);
      }
      expect(picker.clearButton.hidden).toBe(false);
    }
  });
  test("a visible animation is not forced to its endpoint before the last frame, while hidden cleanup remains bounded",()=>{
    for(const hidden of [false,true]) {
      const {picker,a,document,advance,timers}=setup();picker.close();recordAnimations(document,"createElement");picker.open([a.id]);sizePicker(picker);
      document.visibilityState=hidden?"hidden":"visible";picker.apply("#one");const animation=picker.animations.get(picker.assignedViewport);
      animation.playState="running";animation.currentTime=230;advance(250);
      expect(picker.animations.has(picker.assignedViewport)).toBe(!hidden);
      if(!hidden){animation.currentTime=250;animation.onfinish();}
      expect(picker.animations.size).toBe(0);expect(timers.size).toBe(0);
    }
  });
  test("shrinking waits for the actual exit endpoint if the last chip frame arrives after its timeout",()=>{
    const {picker,a,document,advance,timers}=setup();picker.close();recordAnimations(document,"createElement");picker.open([a.id]);sizePicker(picker);
    picker.apply("#one");advance(250);document.visibilityState="visible";
    const chip=picker.assigned.firstChild;picker.removeTag("#one");const exit=picker.animations.get(chip);
    exit.playState="running";exit.currentTime=90;advance(100);
    expect(picker.resizeHold).not.toBeNull();expect(picker.animations.has(picker.assignedViewport)).toBe(false);
    exit.currentTime=100;exit.onfinish();advance(16);
    expect(picker.animations.get(picker.assignedViewport).keyframes).toEqual([{height:"30px"},{height:"0px"}]);
    advance(250);expect(picker.animations.size).toBe(0);expect(timers.size).toBe(0);
  });
  test("new catalog tags sort once and existing scrolled rows move smoothly without a second refresh snap",()=>{
    const {view,picker,a,document,advance}=setup();picker.close();recordAnimations(document,"createElement");
    let catalog=Array.from({length:40},(_,i)=>`#tag-${String(i).padStart(2,"0")}`);view.plugin.tagIndex.catalog=()=>[...catalog];
    picker.open([a.id]);picker.list.scrollTop=320;picker.renderRows();
    const row=picker.rows.children.find(row=>row.dataset.tag==="#tag-12");row.focus();
    for(const child of picker.rows.children)child.getBoundingClientRect=()=>({top:parseFloat(child.style.top)-picker.list.scrollTop});
    picker.rows.getBoundingClientRect=()=>({top:-picker.list.scrollTop});
    picker.apply("#aaa");const slide=picker.animations.get(row);
    expect(slide.keyframes).toEqual([{transform:"translateY(-48px)"},{transform:"none"}]);
    expect(picker.filtered[0]).toBe("#aaa");expect(picker.list.scrollTop).toBe(320);expect(document.activeElement).toBe(row);
    catalog=[...catalog,"#aaa"].sort();picker.refresh();
    expect(picker.animations.get(row)).toBe(slide);expect(slide.cancelled).toBeUndefined();
    expect(picker.rows.children.find(item=>item.dataset.tag==="#tag-12")).toBe(row);expect(picker.list.scrollTop).toBe(320);
    advance(160);expect(picker.animations.size).toBe(0);
  });
  test("tag edits fade only a successfully consumed ellipse and Undo restores it atomically",async()=>{
    for(const action of ["add","chip","ellipse"]) {
      const {view,picker,a,document,attachAlternative}=setup(),{createStroke}=require("../engine/geometry");
      const animations=recordAnimations(document,"createElementNS");picker.close();attachAlternative();
      const shape=createStroke([{x:80,y:80},{x:140,y:80},{x:140,y:130},{x:80,y:130},{x:80,y:80}],{id:"service-ellipse"});
      shape.primitive="ellipse";shape.ellipse=shape.ellipseBase={cx:110,cy:105,rx:45,ry:35,rotation:0};view.engine.document.addWetStroke(shape);
      if(action!=="add")view.engine.tags.add([a.id],"#one");view.renderAll();picker.open([a.id],{ellipseId:shape.id});
      const undo=view.engine.history.undoCount;
      if(action==="add") {
        expect(picker.apply("bad tag")).toBe(false);expect(animations).toHaveLength(0);
        picker.apply("#one");
      } else if(action==="chip") {
        picker.apply("#one");expect(animations).toHaveLength(0);expect(picker.session.ellipseId).toBe(shape.id);
        picker.removeTag("#one");
      } else if(action==="ellipse") {picker.close();picker.fromEllipse(shape);}
      const fade=animations.find(animation=>animation.keyframes[0].opacity===1);
      expect(fade.options.duration).toBe(180/1.75);expect(fade.keyframes.at(-1).opacity).toBe(0);
      expect(fade.element.parentNode).toBe(view.colorFeedback.layer);expect(view.engine.getContentStrokes().some(s=>s.id===shape.id)).toBe(false);
      expect(view.engine.serialize()).not.toContain(shape.id);expect(view.engine.history.undoCount).toBe(undo+1);
      await view.undo();expect(fade.cancelled).toBe(true);expect(view.colorFeedback.layer).toBeNull();
      expect(view.engine.getContentStrokes().some(s=>s.id===shape.id)).toBe(true);
    }
  });
  test("outside confirmation waits for a completed short tap, rejects invalid drafts and respects IME",()=>{
    const {view,picker,a,pointer,key,advance}=setup();picker.input.value="#outside";
    picker.handlePointer(pointer(view.svg));picker.handlePointer(pointer(view.svg,"pointercancel"));
    expect(view.engine.tags.all).toHaveLength(0);expect(picker.session).not.toBeNull();
    picker.handlePointer(pointer(view.svg));picker.handlePointer(pointer(view.svg,"pointermove",220));picker.handlePointer(pointer(view.svg,"pointerup",200));
    expect(view.engine.tags.all).toHaveLength(0);
    picker.input.value="bad tag";picker.handlePointer(pointer(view.svg));picker.handlePointer(pointer(view.svg,"pointerup"));
    expect(picker.session).not.toBeNull();expect(picker.hint.classList.contains("is-error")).toBe(true);
    picker.input.value="#outside";picker.composing=true;picker.keyDown(key("Enter"));expect(view.engine.tags.all).toHaveLength(0);picker.composing=false;
    picker.handlePointer(pointer(view.svg));advance(251);picker.handlePointer(pointer(view.svg,"pointerup"));expect(view.engine.tags.all).toHaveLength(0);
    picker.handlePointer(pointer(view.svg));picker.handlePointer(pointer(view.svg,"pointerup"));
    expect(picker.session).toBeNull();expect(view.engine.tags.tags(a)).toEqual(["#outside"]);expect(view.engine.getContentStrokes()).toHaveLength(2);
  });
  test("list drags never select a row, cancellation and Escape preserve committed tags",()=>{
    const {view,picker,a,pointer,key,advance}=setup();const row=picker.rows.children[0];
    picker.handlePointer(pointer(row));advance(20);picker.handlePointer(pointer(row,"pointermove",200,160));advance(10);picker.handlePointer(pointer(row,"pointerup",200,160));
    expect(view.engine.tags.all).toHaveLength(0);picker.apply("#one");picker.input.value="#discard";picker.keyDown(key("Escape"));
    expect(view.engine.tags.tags(a)).toEqual(["#one"]);expect(picker.frame).toBeNull();expect(picker.pointer).toBeNull();
  });
  test("a short tap outside both menus confirms the draft even on a non-SVG target",()=>{
    const {view,picker,a,pointer,document}=setup();picker.input.focus();picker.input.value="#outside-ui";
    expect(document.activeElement).toBe(picker.input);
    picker.handlePointer(pointer(view.scrollEl));expect(document.activeElement).toBe(picker.element);
    picker.handlePointer(pointer(view.scrollEl,"pointerup"));
    expect(picker.session).toBeNull();expect(view.engine.tags.tags(a)).toEqual(["#outside-ui"]);
    expect(view.engine.getContentStrokes()).toHaveLength(2);
  });
  test("outside focus transfer finishes native composition before confirming the completed contact",()=>{
    const {view,picker,a,pointer}=setup();picker.input.focus();picker.composing=true;picker.input.value="#composed";
    const focus=picker.element.focus.bind(picker.element);picker.element.focus=()=>{focus();picker.input.events.compositionend();};
    picker.handlePointer(pointer(view.svg));picker.handlePointer(pointer(view.svg,"pointerup"));
    expect(picker.session).toBeNull();expect(view.engine.tags.tags(a)).toEqual(["#composed"]);
  });
  test("compact picker restores its parent when the picker was its next sibling",()=>{
    const {view,picker,a,document}=setup();picker.close();
    const parent=document.createElement("div");document.body.appendChild(parent);
    Object.defineProperty(parent,"nextSibling",{get:()=>document.body.children[document.body.children.indexOf(parent)+1]||null});
    const insert=document.body.insertBefore.bind(document.body);
    document.body.insertBefore=(child,next)=>{if(next&&next.parentNode!==document.body)throw Error("Detached insertion anchor");return insert(child,next);};
    view.scrollEl.getBoundingClientRect=()=>({left:0,top:0,right:340,bottom:1000,width:340,height:1000});
    picker.open([a.id],{parent});expect(parent.style.visibility).toBe("hidden");expect(parent.parentNode===document.body).toBe(true);
    expect(document.body.children.includes(picker.element)).toBe(true);
    expect(()=>picker.close()).not.toThrow();expect(parent.parentNode).toBe(document.body);
    expect(parent.style.visibility).toBe("");expect(picker.session).toBeNull();
  });
  test("tag picker shares file top anchoring and moves the pair horizontally without lifting its parent",()=>{
    for(const left of [10,650]) {
      const {view,picker,a,document}=setup();picker.close();const parent=document.createElement("div");document.body.appendChild(parent);
      parent.getBoundingClientRect=()=>{const [dx=0,dy=0]=(parent.style.translate||"").split(" ").map(value=>parseFloat(value)||0);return {left:left+dx,right:left+216+dx,top:400+dy,bottom:500+dy,width:216,height:100};};
      picker.open([a.id],{parent});const box=parent.getBoundingClientRect();
      expect(parseFloat(picker.element.style.left)-box.right).toBe(6);
      expect(parseFloat(picker.element.style.top)-picker.placementHeight).toBe(box.top);expect(box.top).toBe(400);
      expect(picker.element.style.width).toBe("320px");
      expect(parseFloat(picker.element.style.left)+320).toBeLessThanOrEqual(792);expect(box.left).toBeGreaterThanOrEqual(8);
    }
  });
  test("list inertia advances independently, stops on a new contact and respects reduced motion",()=>{
    const {view,picker,a,pointer,advance,tick}=setup();
    const before=view.engine.serialize(),camera=[view.scrollEl.scrollLeft,view.scrollEl.scrollTop];
    picker.handlePointer(pointer(picker.list,"pointerdown",200,300));advance(20);
    picker.handlePointer(pointer(picker.list,"pointermove",200,280));advance(20);
    picker.handlePointer(pointer(picker.list,"pointermove",200,250));
    picker.handlePointer(pointer(picker.list,"pointerup",200,250));
    const released=picker.list.scrollTop;expect(picker.frame).not.toBeNull();tick(16);
    expect(picker.list.scrollTop).toBeGreaterThan(released);expect(view.engine.serialize()).toBe(before);
    expect([view.scrollEl.scrollLeft,view.scrollEl.scrollTop]).toEqual(camera);expect(view.engine.tags.tags(a)).toEqual([]);
    picker.handlePointer(pointer(picker.list));expect(picker.frame).toBeNull();picker.handlePointer(pointer(picker.list,"pointercancel"));
    view.motionQuery={matches:true};picker.inertia([{time:0,position:0},{time:20,position:20}]);expect(picker.frame).toBeNull();
  });
  test("tag-only taps share the link contact owner without navigating or drawing; double tap opens editing",()=>{
    const {view,picker,a,event,advance}=setup();picker.apply("#one");picker.close();let navigated=0;view.strokeLinks.navigation.navigate=()=>navigated++;
    const tap=()=>{const rect=view.svg.getBoundingClientRect(),x=rect.left+(110-view.canvasOrigin.x)*view.zoom,y=rect.top+(105-view.canvasOrigin.y)*view.zoom;
      const e=type=>({...event(x,y,type),target:view.svg,pointerType:"pen",buttons:type==="pointerdown"?1:0,stopPropagation(){}});
      view.onPointerDown(e("pointerdown"));view.onPointerEnd(e("pointerup"));};
    const undo=view.engine.history.undoCount;tap();advance(350);expect(navigated).toBe(0);expect(view.engine.history.undoCount).toBe(undo);
    tap();advance(100);tap();expect(view.strokeLinks.menu.buttons.map(item=>item.action)).toEqual(["tags","color"]);
    expect(view.engine.getContentStrokes()).toHaveLength(2);expect(view.engine.tags.tags(a)).toEqual(["#one"]);
  });
  test("lower-button navigation from the tag picker discards drafts without activating a chip or leaving a contact",()=>{
    for(const source of ["space","native"]) {
      const {view,picker,a,document,event}=setup();picker.apply("#one");const before=view.engine.serialize();picker.input.value="#discard";
      view.leaf={};view.app={workspace:{activeLeaf:view.leaf}};
      const chip=picker.assigned.querySelectorAll("button")[0];document.activeElement=chip;
      const pen=(type,extra={})=>({...event(250,250,type),target:chip,pointerType:"pen",stopPropagation(){},stopImmediatePropagation(){},...extra});
      if(source==="space") {
        const space={code:"Space",key:" ",target:chip,preventDefault(){},stopPropagation(){}};
        view.onKeyDown(space);view.onPointerMove(pen("pointermove",{buttons:0}));view.onKeyUp(space);
      }else {
        picker.handlePointer(pen("pointerdown",{button:2,buttons:2}));view.onPointerEnd(pen("pointerup",{button:2,buttons:0}));
      }
      expect(picker.session).toBeNull();expect(view.strokeLinks.menu).toBeNull();expect(picker.pointer).toBeNull();
      expect(view.alternativeButton.press).toBeNull();expect(view.panState).toBeNull();expect(view.engine.serialize()).toBe(before);
      expect(view.engine.tags.tags(a)).toEqual(["#one"]);
    }
  });
  test("tag and link styles refresh cached paths and preserve hand ink in text nodes and previews",()=>{
    const {view,picker,a,b}=setup();picker.close();view.engine.links.create([a.id],[b.id]);view.renderAll();
    const original=view.strokePaths.get(a.id);view.engine.tags.add([a.id],"#theme");view.renderAll();
    expect(view.strokePaths.get(a.id)).toBe(original);expect(original.classList.contains("graphite-stroke-tag")).toBe(true);
    expect(original.classList.contains("graphite-stroke-link")).toBe(true);
    view.engine.compileWetStrokes();const node=view.engine.getNodes().find(node=>node.strokes.some(stroke=>stroke.id===a.id));
    node.renderMode="text";node.recognizedText="text";view.renderAll();
    expect(view.nodeHasLinkedInk(node)).toBe(true);
    expect(view.createStrokePath(a,true).classList.contains("graphite-stroke-tag")).toBe(true);
    view.engine.tags.remove([a.id]);view.renderAll();expect(view.strokePaths.get(a.id).classList.contains("graphite-stroke-tag")).toBe(false);
    expect(view.strokePaths.get(a.id).classList.contains("graphite-stroke-link")).toBe(true);
  });
  test("tag hover shows separate noninteractive chips with no text separator",()=>{
    const {view,picker,a}=setup();picker.apply("#one");picker.apply("#two");picker.close();
    const link=view.strokeLinks.owners.get(a.id);view.strokeLinks.preview.open(link,{left:100,right:120,top:100,bottom:110});
    const header=view.strokeLinks.preview.element.children[0];
    expect(header.className).toBe("graphite-preview-tags");expect(header.children.map(chip=>chip.textContent)).toEqual(["#one","#two"]);
    expect(header.children.every(chip=>chip.className==="graphite-tag-chip"&&chip.tagName==="SPAN")).toBe(true);
    expect(header.querySelectorAll("button")).toHaveLength(0);
  });
  test("one binding backdrop spans compiled and wet ink and stays separate from equal-tag bindings",()=>{
    const {view,picker,a,b}=setup();picker.close();
    view.engine.tags.add([a.id,b.id],"#one");view.engine.compileWetStrokes();
    const c=view.engine.addStroke([{x:600,y:100},{x:620,y:110}],{preserveInk:true});
    view.engine.tags.add([a.id,b.id,c.id],"#two");view.renderAll();
    expect(view.tagBackdrops.parentNode).toBe(view.svg);expect(view.tagBackdrops.children[0].attributes.d.match(/M/g)).toHaveLength(2);
    expect(view.tagBackdrops.children[0].attributes.d).toContain("H620");
    expect(view.svg.children.indexOf(view.tagBackdrops)).toBeLessThan(view.svg.children.indexOf(view.nodeGroup));
    expect(view.nodeGroup.children.every(layer=>!layer.children.some(child=>child.attributes.class==="graphite-tag-backdrops"))).toBe(true);
    const before=view.engine.serialize();view.syncTagBackdrops({movingIds:new Set([b.id]),transform:{dx:100,dy:50}});
    expect(view.tagBackdrops.children[0].attributes.d).toContain("H520");expect(view.engine.serialize()).toBe(before);
  });
});

describe("stroke link interactions",()=>{
  function setup(mode="a4-grid",zoom=1) {
    const h=zoomHarness(mode),{view,event}=h;view.setZoom(zoom);view.engine.configure({symbols:{enabled:false}});
    const links=h.attachLinks();
    const pen=(x,y,type="pointermove",extra={})=>({...event(x,y,type),pointerType:"pen",buttons:0,
      pressure:0,target:view.svg,stopPropagation(){},...extra});
    const ink=(id,points)=>{const s=require("../engine/geometry").createStroke(points.map(([x,y])=>view.getPoint(pen(x,y))),{id,createdAt:1000});
      s.preserveInk=true;view.engine.document.addWetStroke(s);return s;};
    const a=ink("a",[[230,250],[250,250]]),b=ink("b",[[400,400],[430,400]]),c=ink("c",[[520,500],[550,500]]);
    const draw=points=>{view.onPointerDown(pen(...points[0],"pointerdown",{buttons:1,pressure:.5}));
      for(const point of points.slice(1))view.onPointerMove(pen(...point,"pointermove",{buttons:1,pressure:.5}));
      view.onPointerEnd(pen(...points.at(-1),"pointerup"));};
    const tap=(x=240,y=250)=>draw([[x,y]]);
    const create=()=>{const link=view.engine.links.create([a.id],[b.id]);view.renderAll();return link;};
    return {...h,links,pen,ink,a,b,c,draw,tap,create};
  }
  test("single tap waits for the double-tap interval with no ink, history or save; different letters share one double tap",()=>{
    for(const zoom of [.5,1,2]){
      const {view,links,create,tap,advance}=setup("a4-grid",zoom),link=create(),before=view.getViewData(),undo=view.engine.history.undoCount;
      let navigated=0;links.navigation.navigate=()=>navigated++;
      tap();advance(349);expect(navigated).toBe(0);expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(undo);
      advance(1);expect(navigated).toBe(1);tap(231);advance(100);tap(249);advance(400);
      expect(navigated).toBe(1);expect(links.menu.linkId).toBe(link.id);expect(view.getViewData()).toBe(before);
      expect(view.engine.history.undoCount).toBe(undo);expect(view.activeGroup.children).toHaveLength(0);
    }
  });
  test("second contact can become handwriting, keeping initial and coalesced points and cancelling navigation",()=>{
    const {view,links,create,tap,pen,advance}=setup();create();let navigated=0;links.navigation.navigate=()=>navigated++;
    tap();advance(100);view.onPointerDown(pen(240,250,"pointerdown",{buttons:1,pressure:.5}));
    view.onPointerMove(pen(270,280,"pointermove",{buttons:1,pressure:.5,getCoalescedEvents:()=>[pen(243,252),pen(260,270)]}));
    expect(view.activePoints[0]).toMatchObject({x:120,y:166});
    expect(view.activePoints).toHaveLength(3);
    view.onPointerEnd(pen(280,290,"pointerup"));advance(500);
    expect(navigated).toBe(0);expect(links.menu).toBeNull();expect(view.engine.getContentStrokes()).toHaveLength(4);
    expect(view.engine.getContentStrokes().at(-1).points[0]).toMatchObject({x:120,y:166});
  });
  test("raw excursions and long contacts are never misread as a tap, and blur cancels uncommitted ink",()=>{
    for(const reason of ["raw","long","blur","cancel","capture"]){
      const {view,links,create,pen,advance}=setup();create();let navigated=0;links.navigation.navigate=()=>navigated++;
      const before=view.getViewData();view.onPointerDown(pen(240,250,"pointerdown",{buttons:1,pressure:.5}));
      if(reason==="raw")view.onPointerRawUpdate(pen(260,250,"pointerrawupdate",{buttons:1,pressure:.5}));
      if(reason==="long")advance(251);
      if(reason==="blur")view.onWindowBlur();
      else view.onPointerEnd(pen(240,250,reason==="cancel"?"pointercancel":reason==="capture"?"lostpointercapture":"pointerup"));
      advance(600);expect(navigated).toBe(0);
      if(["blur","cancel","capture"].includes(reason))expect(view.getViewData()).toBe(before);
      else expect(view.engine.getContentStrokes()).toHaveLength(4);
    }
  });
  test("creation through the ellipse action is transactional; misses and cancellation retain original ink",async()=>{
    const {view,a,b,ink,draw,document}=setup(),animations=recordAnimations(document,"createElementNS"),shape=ink("ellipse",[[200,200],[280,300]]);
    const center=view.getPoint({clientX:240,clientY:250});shape.primitive="ellipse";
    shape.ellipse=shape.ellipseBase={cx:center.x,cy:center.y,rx:50,ry:35,rotation:0};view.renderAll();
    const before=view.getViewData(),history=view.engine.history.undoCount;
    const tool=require("../src/alternative-tools").ALTERNATIVE_TOOL_DEFINITIONS.find(t=>t.id==="stroke-link");
    expect(require("../src/alternative-tools").runAlternativeTool(tool,{view,engine:view.engine,stroke:shape})).toBe(true);
    expect(view.toolHost.mode).toBe("stroke-link");expect(view.strokePaths.get(a.id).classList.contains("graphite-stroke-link")).toBe(true);
    draw([[650,600],[700,600]]);expect(view.toolHost.mode).toBe("stroke-link");expect(view.engine.history.undoCount).toBe(history);
    expect(view.colorFeedback.animations.size).toBe(0);
    view.toolHost.deactivate();expect(view.getViewData()).toBe(before);expect(view.strokePaths.get(a.id).classList.contains("graphite-stroke-link")).toBe(false);
    view.activateTool("stroke-link",{sourceIds:[a.id],ellipseId:shape.id});draw([[390,410],[440,410]]);
    expect(view.toolHost.mode).toBeNull();expect(view.engine.links.all).toHaveLength(1);
    expect(view.engine.links.all[0].targetStrokeIds).toEqual([b.id]);expect(view.engine.getContentStrokes().some(s=>s.id===shape.id)).toBe(false);
    expect(view.engine.history.undoCount).toBe(history+1);expect(view.toolGroup.children).toHaveLength(0);
    const fade=animations.find(animation=>animation.keyframes[0].opacity===1);
    expect(fade.options.duration).toBe(180/1.75);expect(fade.element.parentNode).toBe(view.colorFeedback.layer);
    expect(view.engine.serialize()).not.toContain('"id":"ellipse"');
    await view.undo();expect(fade.cancelled).toBe(true);expect(view.colorFeedback.layer).toBeNull();
    expect(view.engine.getContentStrokes().some(stroke=>stroke.id===shape.id)).toBe(true);expect(view.engine.links.all).toHaveLength(0);
  });
  test("append keeps the source fixed and the session active with one undo per new selection",()=>{
    const {view,links,a,b,c,create,draw}=setup(),link=create(),history=view.engine.history.undoCount;
    links.selectAction("append",link.id);draw([[510,510],[560,510]]);
    expect(view.toolHost.mode).toBe("stroke-link");expect(view.engine.links.get(link.id).targetStrokeIds).toEqual([b.id,c.id]);
    expect(view.engine.links.get(link.id).sourceStrokeIds).toEqual([a.id]);expect(view.engine.history.undoCount).toBe(history+1);
    draw([[510,510],[560,510]]);expect(view.engine.history.undoCount).toBe(history+1);
    view.toolHost.deactivate();expect(view.engine.links.get(link.id).targetStrokeIds).toEqual([b.id,c.id]);
  });
  test("choosing a link tool keeps the menu fade through synchronous mode cleanup", () => {
    const { view, links, create, document, advance, timers } = setup(), link = create(), animations = recordAnimations(document, "createElement");
    links.openMenu(link.id, null, { clientY: 250 }); links.menu.shell.showPage("link");
    const before = view.getViewData(), undo = view.engine.history.undoCount;
    links.selectAction("append", link.id); const exit = animations.at(-1);
    expect(exit.options.duration).toBe(100); expect(exit.element.parentNode).toBe(document.body);
    expect(links.menu).toBeNull(); expect(view.toolHost.mode).toBe("stroke-link"); expect(view.widthSession).toBeNull();
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(undo);
    advance(100); expect(exit.cancelled).toBe(true); expect(exit.element.parentNode).toBeNull(); expect(timers.size).toBe(0);
  });
  test("the contextual link mode reuses Space/native exit ownership, keeps draft context through pan and cancels Pie gestures",()=>{
    for(const source of ["space","native"]){
      const h=setup(),{view,a,pen,advance}=h,before=view.getViewData(),space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
      view.activateTool("stroke-link",{sourceIds:[a.id],ellipseId:"draft-ellipse"});
      const press=()=>source==="space"?view.onKeyDown(space):view.onPointerRawUpdate(pen(600,500,"pointerrawupdate",{button:2,buttons:2}));
      const release=()=>source==="space"?view.onKeyUp(space):view.onPointerMove(pen(600,500));
      view.onPointerMove(pen(600,500));press();advance(60);release();
      expect(view.toolHost.mode).toBe("stroke-link");expect(view.toolHost.adapter.sourceIds).toEqual([a.id]);
      advance(80);press();advance(60);release();expect(view.toolHost.mode).toBeNull();expect(view.getViewData()).toBe(before);
      view.activateTool("stroke-link",{sourceIds:[a.id],ellipseId:"draft-ellipse"});h.attachPie();
      view.onPointerDown(pen(600,500,"pointerdown",{buttons:1,pressure:.5}));expect(view.toolHost.busy).toBe(true);
      view.enterPieMode();expect(view.toolHost.busy).toBe(false);expect(view.toolHost.mode).toBe("stroke-link");
      view.abortActiveStroke();expect(view.getViewData()).toBe(before);
    }
  });
  test("hover waiting and a delayed single tap are cleared by Undo and source removal",async()=>{
    const {view,links,create,tap,pen,advance}=setup(),link=create();let navigated=0;links.navigation.navigate=()=>navigated++;
    view.onPointerMove(pen(240,250));await view.undo();advance(500);expect(links.preview.element).toBeNull();
    await view.redo();tap();view.engine.document.removeStrokes(["a"]);view.renderAll();advance(500);
    expect(navigated).toBe(0);expect(view.engine.links.get(link.id)).toBeNull();
  });
  test("edit menu consumes the complete outside contact; delete removes only the link and keyboard append works",()=>{
    const {view,links,create,pen,draw,document}=setup(),link=create(),before=view.getViewData();links.openMenu(link.id);
    draw([[700,550],[730,580]]);expect(links.menu).toBeNull();expect(links.pointer).toBeNull();expect(view.getViewData()).toBe(before);
    links.openMenu(link.id);links.selectAction("link-menu",link.id);const remove=links.menu.buttons.find(item=>item.action==="remove").element;
    view.onPointerDown(pen(240,260,"pointerdown",{target:remove,buttons:1}));view.onPointerEnd(pen(240,260,"pointerup",{target:remove}));
    expect(view.engine.links.all).toHaveLength(0);expect(view.engine.getContentStrokes()).toHaveLength(3);
    view.engine.undo();view.renderAll();links.openMenu(link.id);links.selectAction("link-menu",link.id);document.activeElement=links.menu.buttons.find(item=>item.action==="append").element;
    view.onKeyDown({code:"Enter",preventDefault(){}});expect(view.toolHost.mode).toBe("stroke-link");
  });
  test("hover uses a fixed anchor, survives its corridor and preview, then closes after 140ms",()=>{
    const {view,links,create,pen,advance}=setup();create();
    view.onPointerMove(pen(230,250));advance(300);view.onPointerMove(pen(243,250));advance(200);
    expect(links.preview.element).toBeNull();advance(250);expect(links.preview.element).toBeTruthy();
    const preview=links.preview,box=preview.bounds,source=preview.sourceBox;
    view.onPointerMove(pen((source.left+source.right)/2,(box.bottom+source.top)/2));advance(200);
    expect(preview.element).toBeTruthy();view.onPointerMove(pen(box.left+10,box.top+10,"pointermove",{target:preview.element}));advance(200);
    expect(preview.element).toBeTruthy();view.onPointerMove(pen(800,650));advance(139);expect(preview.element).toBeTruthy();
    advance(1);expect(preview.element).toBeNull();
  });
  test("link and tag hover and taps cover the entire source bounding box",()=>{
    for(const type of ["link","tag"])for(const zoom of [.5,1,2]) {
      const {view,links,ink,b,pen,advance}=setup("a4-grid",zoom);
      const source=ink("outline",[[260,280],[340,280],[340,360],[260,360],[260,280]]);
      const id=type==="link"?view.engine.links.create([source.id],[b.id]).id:(view.engine.tags.add([source.id],"#hover"),`tag:${view.engine.tags.all[0].id}`);
      view.renderAll();const center=pen(300,320);expect(links.hit(center)?.id).toBe(id);expect(links.hoverHit(center)?.id).toBe(id);
      view.onPointerMove(center);advance(450);expect(links.preview.linkId).toBe(id);
      view.onPointerMove(pen(320,340));advance(200);expect(links.preview.linkId).toBe(id);
      view.onPointerMove(pen(700,600));advance(140);expect(links.preview.element).toBeNull();
    }
  });
  test("single and double taps in the empty space between source strokes work for links, tags and both at every zoom",()=>{
    for(const type of ["link","tag","both"])for(const compiled of [false,true])for(const zoom of [.5,1,2]) {
      const {view,links,ink,b,pen,tap,advance}=setup("a4-grid",zoom);
      const left=ink("left",[[260,280],[260,360]]),right=ink("right",[[340,280],[340,360]]),sources=[left.id,right.id];
      const link=type!=="tag"?view.engine.links.create(sources,[b.id]):null;
      if(type!=="link")view.engine.tags.add(sources,"#box-tap");
      const id=link?.id||`tag:${view.engine.tags.all[0].id}`;
      if(compiled)view.engine.compileWetStrokes();view.renderAll();
      const before=view.getViewData(),undo=view.engine.history.undoCount;let navigated=0,saves=0;
      links.navigation.navigate=target=>{expect(target).toBe(id);navigated++;};view.saveNow=()=>{saves++;};
      expect(links.hit(pen(300,320))?.id).toBe(id);expect(links.hit(pen(347,320))).toBeNull();
      tap(300,320);advance(349);expect(navigated).toBe(0);expect(links.pending?.id).toBe(id);
      advance(1);expect(navigated).toBe(type==="tag"?0:1);
      if(type==="tag")expect(view.strokePaths.get(left.id).classList.contains("graphite-tag-tap")).toBe(true);
      tap(290,310);advance(80);tap(310,330);advance(400);
      expect(links.menu?.linkId).toBe(id);expect(navigated).toBe(type==="tag"?0:1);
      expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(undo);expect(saves).toBe(0);
      expect(view.activeGroup.children).toHaveLength(0);
    }
  });
  test("overlapping link and tag boxes choose the nearest source ink without requiring an ink hit",()=>{
    const {view,links,ink,b,pen}=setup();
    const a=ink("link-outline",[[260,280],[340,280],[340,360],[260,360],[260,280]]);
    const c=ink("tag-outline",[[280,300],[360,300],[360,380],[280,380],[280,300]]);
    const link=view.engine.links.create([a.id],[b.id]);view.engine.tags.add([c.id],"#overlap");view.renderAll();
    const tagId=`tag:${view.engine.tags.all[0].id}`;
    for(const [x,y,id]of [[305,310,tagId],[330,350,link.id]]) {
      expect(links.hit(pen(x,y))?.id).toBe(id);expect(links.hoverHit(pen(x,y))?.id).toBe(id);
    }
  });
  test("a drag starting inside an empty source box remains handwriting, and releasing outside the box cancels a tap",()=>{
    for(const type of ["link","tag"]) {
      const {view,links,ink,b,pen,draw,advance}=setup(),source=ink("outline",[[260,280],[340,280],[340,360],[260,360],[260,280]]);
      if(type==="link")view.engine.links.create([source.id],[b.id]);else view.engine.tags.add([source.id],"#box-drag");
      view.renderAll();let navigated=0;links.navigation.navigate=()=>navigated++;
      const before=view.engine.getContentStrokes().length;
      draw([[300,320],[310,325],[325,335]]);advance(500);
      expect(navigated).toBe(0);expect(links.menu).toBeNull();expect(view.engine.getContentStrokes()).toHaveLength(before+1);
      view.onPointerDown(pen(344,320,"pointerdown",{buttons:1,pressure:.5}));
      view.onPointerEnd(pen(348,320,"pointerup"));advance(500);
      expect(navigated).toBe(0);expect(links.pending).toBeNull();expect(links.menu).toBeNull();
    }
  });
  test("Space-mapped and native lower buttons dismiss semantic editing and pan without activating a focused action",()=>{
    for(const type of ["link","tag"])for(const source of ["space","native","mouse"]) {
      const {view,links,a,create,tap,pen,advance}=setup();
      const id=type==="link"?create().id:(view.engine.tags.add([a.id],"#pan"),view.renderAll(),`tag:${view.engine.tags.all[0].id}`);
      tap();advance(80);tap();expect(links.menu?.linkId).toBe(id);
      const button=links.menu.buttons[0].element,before=view.getViewData();
      const space={code:"Space",key:" ",target:button,preventDefault(){},stopPropagation(){}};
      if(source==="space") {
        view.onKeyDown(space);expect(links.menu).toBeNull();
        view.onPointerMove(pen(270,250,"pointermove",{buttons:0}));advance(20);view.onPointerMove(pen(300,250));view.onKeyUp(space);
      } else {
        const input=(x,type,extra={})=>pen(x,250,type,{pointerType:source==="mouse"?"mouse":"pen",button:2,buttons:2,target:button,...extra});
        view.onPointerDown(input(240,"pointerdown"));expect(links.menu).toBeNull();
        advance(20);view.onPointerMove(input(280,"pointermove"));
        view.onPointerEnd(input(280,"pointerup",{button:2,buttons:0}));
      }
      advance(600);expect(links.menu).toBeNull();expect(view.tagPicker?.session).toBeFalsy();
      expect(view.toolHost.mode).toBeNull();expect(links.contact).toBeNull();expect(links.pending).toBeNull();
      expect(view.panState).toBeNull();expect(view.alternativeButton.press).toBeNull();expect(view.getViewData()).toBe(before);
    }
  });
  test("previews use current target geometry/colors and scroll large selections; broken links remain editable",()=>{
    const {view,links,create,ink}=setup(),link=create();
    const huge=ink("huge",[[100,100],[10100,10100]]);huge.color="#e05252";view.engine.links.append(link.id,[huge.id]);view.renderAll();
    links.preview.open(view.engine.links.get(link.id),links.sourceBox(link.id));
    const content=links.preview.element.firstChild,svg=content.firstChild;
    expect(svg.children).toHaveLength(2);expect(svg.children[1].attributes.stroke).toBe("#e05252");
    expect(parseFloat(svg.attributes.width)).toBeGreaterThan(parseFloat(content.style.maxWidth));
    view.engine.document.removeStrokes(["b","huge"]);view.renderAll();
    links.preview.open(view.engine.links.get(link.id),links.sourceBox(link.id));expect(links.preview.element.firstChild.textContent).toContain("Цель удалена");
    links.openMenu(link.id);expect(links.menu.buttons.map(item=>item.action)).toEqual(["link-menu","files-menu","color"]);
  });
  test("semantic source styling updates cached wet and compiled paths and unlink restores the original color",()=>{
    for(const compiled of [false,true]){
      const {view,a,b}=setup();a.color="#e05252";if(compiled)view.engine.compileWetStrokes();view.renderAll();
      const path=view.strokePaths.get(a.id),link=view.engine.links.create([a.id],[b.id]);view.renderAll();
      expect(view.strokePaths.get(a.id)).toBe(path);expect(path.classList.contains("graphite-stroke-link")).toBe(true);
      expect(view.strokePaths.get(b.id).classList.contains("graphite-stroke-link")).toBe(false);expect(a.color).toBe("#e05252");
      view.engine.links.remove(link.id);view.renderAll();expect(path.classList.contains("graphite-stroke-link")).toBe(false);
      expect(path.style["--graphite-stroke-color"]).toBe("#e05252");
    }
  });
  test("hidden recognized handwriting is excluded until a linked node switches back to visible ink",()=>{
    const {view,a,b}=setup();view.engine.compileWetStrokes();
    const node=view.engine.getNodes().find(n=>n.strokes.some(s=>s.id===a.id));node.renderMode="text";node.recognizedText="word";view.renderAll();
    expect(view.engine.links.visibleStrokes().some(s=>s.id===a.id)).toBe(false);expect(view.strokePaths.has(a.id)).toBe(false);
    const link=view.engine.links.create([a.id],[b.id]);view.renderAll();expect(view.strokePaths.has(a.id)).toBe(true);
    expect(view.engine.links.visibleStrokes().some(s=>s.id===a.id)).toBe(true);
    view.engine.links.remove(link.id);view.renderAll();expect(view.strokePaths.has(a.id)).toBe(false);
  });
  test("navigation highlights visible independent strokes separately below ink and moves only to the primary group",()=>{
    const {view,links,create,ink,tick}=setup(),link=create();
    links.navigation.navigate(link.id);expect(links.navigation.motion).toBeNull();expect(links.navigation.highlight.children).toHaveLength(1);
    expect(view.svg.children.indexOf(links.navigation.highlight)).toBeLessThan(view.svg.children.indexOf(view.nodeGroup));
    const distant=ink("distant",[[400,5000],[420,5000]]);view.engine.links.append(link.id,[distant.id]);view.renderAll();
    links.navigation.navigate(link.id);expect(links.navigation.motion).toBeNull();expect(links.navigation.highlight.children).toHaveLength(2);
    view.engine.document.removeStrokes(["b"]);view.renderAll();links.navigation.navigate(link.id);
    expect(links.navigation.motion).toBeTruthy();const duration=links.navigation.motion.duration;tick(duration);
    expect(links.navigation.motion).toBeNull();expect(links.navigation.visible(distant.bbox)).toBe(true);expect(links.navigation.highlight).toBeTruthy();
  });
  test("new input, blur and reduced motion cancel camera work without a delayed highlight",()=>{
    for(const action of ["ink","blur","reduced"]){
      const {view,links,a,ink,pen,tick}=setup(),far=ink("far",[[400,5000],[420,5000]]),link=view.engine.links.create([a.id],[far.id]);view.renderAll();
      if(action==="reduced")view.motionQuery={matches:true};links.navigation.navigate(link.id);
      if(action==="reduced"){expect(links.navigation.motion).toBeNull();expect(links.navigation.highlight).toBeTruthy();continue;}
      tick(40);if(action==="ink")view.onPointerDown(pen(600,500,"pointerdown",{buttons:1,pressure:.5}));else view.onWindowBlur();
      const top=view.scrollEl.scrollTop;tick(1000);expect(view.scrollEl.scrollTop).toBe(top);expect(links.navigation.motion).toBeNull();
      expect(links.navigation.highlight).toBeNull();
    }
  });
  test("free-canvas navigation handles negative targets at different zooms without changing scale",()=>{
    for(const zoom of [.5,2]){
      const {view,links,a,tick}=setup("free-dots",zoom),{createStroke}=require("../engine/geometry");
      const target=createStroke([{x:-4000,y:-3000},{x:-3980,y:-2990}],{id:"negative"});target.preserveInk=true;view.engine.document.addWetStroke(target);
      const link=view.engine.links.create([a.id],[target.id]);view.renderAll();links.navigation.navigate(link.id);tick(1000);
      expect(links.navigation.visible(target.bbox)).toBe(true);expect(view.zoom).toBe(zoom);
    }
  });
});

describe("independent symbol suggestion indicator", () => {
  function setup() {
    const h = zoomHarness(), { view } = h;
    const indicator = h.attachSuggestion(); h.attachAlternative();
    view.engine.configure({ symbols: { enabled: true, mode: "suggest" } });
    const template = require("../engine/symbol-catalog").DEFAULT_TEMPLATES.templates.find(s => s.symbol === "✓");
    const points = template.strokes[0].map(([x,y]) => ({ x: 200 + x*.5, y: 200 + y*.5 }));
    const stroke = view.engine.addStroke(points, { createdAt: 1000 });
    indicator.strokeCompleted(stroke); view.alternativeMenu.strokeCompleted(stroke);
    view.engine.preparePrimitiveStrokes(); view.syncWetPaths();
    const space = { code: "Space", key: " ", preventDefault() {}, stopPropagation() {} };
    return { ...h, indicator, stroke, space };
  }

  test("renders a vector-only indicator under the ink box; Space confirms directly and undo restores ink", async () => {
    const { view, indicator, stroke, space, advance } = setup();
    expect(indicator.isAvailable).toBe(true);
    expect(indicator.element.children).toHaveLength(1);
    expect(indicator.icon.children.length).toBeGreaterThan(0);
    expect(view.alternativeMenu.isOpen).toBe(false);
    const box = stroke.bbox, original = stroke.points;
    expect(indicator.element.style.left).toBe(`${(box.maxX-view.canvasOrigin.x)*view.zoom-24}px`);
    expect(indicator.element.style.top).toBe(`${(box.maxY-view.canvasOrigin.y)*view.zoom+8}px`);
    view.onKeyDown(space); advance(600); view.onKeyUp(space);
    expect(view.engine.getContentStrokes()[0].symbol.value).toBe("✓");
    expect(indicator.isAvailable).toBe(false); expect(view.alternativeMenu.isOpen).toBe(false);
    await view.undo();
    expect(view.engine.getContentStrokes()[0].points).toEqual(original);
    expect(indicator.isAvailable).toBe(false);
  });

  test("native lower pen button confirms without a menu; movement pans without confirmation", () => {
    for (const move of [false, true]) {
      const { view, indicator, event } = setup();
      const pen = (x, buttons, type="pointermove") => ({ ...event(x,300,type), pointerType:"pen", buttons,
        button:-1, target:view.svg, pressure:0, stopPropagation() {} });
      view.onPointerMove(pen(400, 2));
      if (move) view.onPointerMove(pen(460, 2));
      view.onPointerMove(pen(move ? 460 : 400, 0));
      expect(Boolean(view.engine.getContentStrokes()[0].symbol)).toBe(!move);
      expect(view.alternativeMenu.isOpen).toBe(false);
      if (!move) expect(indicator.isAvailable).toBe(false);
    }
  });

  test("second completed stroke expires the offer and Escape dismisses without changing ink", () => {
    const { view, indicator, stroke } = setup();
    indicator.strokeCompleted({id:"later-1"}); view.syncAlternativeMenu(); expect(indicator.isAvailable).toBe(true);
    indicator.strokeCompleted({id:"later-2"}); view.syncAlternativeMenu(); expect(indicator.isAvailable).toBe(false);
    view.renderAll(); expect(indicator.isAvailable).toBe(false);
    const second=setup(); second.view.onKeyDown({code:"Escape",preventDefault(){},stopPropagation(){}});
    expect(second.indicator.isAvailable).toBe(false); second.view.renderAll(); expect(second.indicator.isAvailable).toBe(false);
    expect(view.engine.getContentStrokes()[0].points).toEqual(stroke.points);
  });

  test("a newer alternative action replaces the suggestion and remains the lower-button target", () => {
    const { view, indicator, space } = setup();
    const {createStroke}=require("../engine/geometry");
    const content=createStroke([{x:610,y:610},{x:630,y:620}],{id:"content",createdAt:10000});
    content.preserveInk=true;view.engine.document.addWetStroke(content);
    const rectangle=view.engine.addStroke([[500,500],[740,500],[740,740],[500,740],[500,500]].map(([x,y])=>({x,y})),{createdAt:11000});
    indicator.strokeCompleted(rectangle); view.alternativeMenu.strokeCompleted(rectangle);
    view.syncWetPaths();
    expect(indicator.isAvailable).toBe(false);expect(view.alternativeMenu.isAvailable).toBe(true);
    view.onKeyDown(space);view.onKeyUp(space);
    expect(view.alternativeMenu.isOpen).toBe(true);
    expect(view.engine.getContentStrokes().some(stroke=>stroke.symbol)).toBe(false);
  });

  test("new adjacent handwriting invalidates confirmation of the older suggestion", () => {
    const { view, indicator, stroke, space } = setup();
    const { createStroke }=require("../engine/geometry"), box=stroke.bbox;
    const neighbour=createStroke([{x:box.maxX+2,y:box.minY},{x:box.maxX+15,y:box.maxY}],{createdAt:1500});
    view.engine.document.addWetStroke(neighbour);
    view.onKeyDown(space);view.onKeyUp(space);
    expect(view.engine.getContentStrokes().some(stroke=>stroke.symbol)).toBe(false);
    expect(indicator.isAvailable).toBe(false);
  });

  test("worker preview shows suggestions even when it changes no document geometry", async () => {
    const { view, indicator } = setup(); indicator.reset();
    indicator.strokeCompleted(view.engine.getContentStrokes()[0]);
    const suggestions=view.engine.getSymbolSuggestions().map(({points,...item})=>item);
    view.engine.symbolSuggestions=[];
    view.runBackground=()=>Promise.resolve({ changed:0, symbolChanged:0, symbolSuggestions:suggestions });
    await view.prepareVdbPreview();
    expect(indicator.isAvailable).toBe(true);
    expect(view.engine.getContentStrokes()[0].symbol).toBeUndefined();
  });
});

describe("alternative action menu", () => {
  function setup(mode = "a4-grid", withContent = true) {
    const h = zoomHarness(mode), { view, event } = h, menu = h.attachAlternative();
    const pen = (x, y, type = "pointermove", extra = {}) => ({ ...event(x, y, type),
      pointerType: "pen", target: view.svg, buttons: 0, button: -1, pressure: 0, stopPropagation() {}, ...extra });
    const space = { code: "Space", key: " ", preventDefault() {}, stopPropagation() {} };
    const draw = points => {
      view.onPointerDown(pen(...points[0], "pointerdown", { button: 0, buttons: 1, pressure: .5 }));
      for (const point of points.slice(1)) view.onPointerMove(pen(...point, "pointermove", { buttons: 1, pressure: .5 }));
      view.onPointerEnd(pen(...points.at(-1), "pointerup", { button: 0 }));
    };
    const addInk = (points, screen = true) => {
      const {createStroke}=require("../engine/geometry");
      const stroke=createStroke(points.map(([x,y])=>screen?view.getPoint(pen(x,y)):{x,y}),{createdAt:Date.now()-10000});
      stroke.preserveInk=true;view.engine.document.addWetStroke(stroke);return stroke;
    };
    if(withContent)addInk([[230,250],[238,255]]);
    const rectangle = (offset = 0) => {
      if(offset&&withContent)addInk([[230+offset,250],[238+offset,255]]);
      draw([[140+offset,180],[340+offset,180],[340+offset,340],[140+offset,340],[140+offset,180]]);
    };
    return { ...h, menu, pen, space, draw, rectangle, addInk };
  }

  test("a recognised shape has a click-through indicator which expires only after the second completed stroke", () => {
    const {view,menu,rectangle,draw,pen}=setup();
    rectangle();
    expect(menu.target.stroke.primitive).toBe("rectangle");expect(menu.element.classList.contains("is-visible")).toBe(true);
    const box=menu.target.stroke.bbox;
    expect(menu.element.style.left).toBe(`${(box.maxX-view.canvasOrigin.x)*view.zoom-24}px`);
    expect(menu.element.style.top).toBe(`${(box.maxY-view.canvasOrigin.y)*view.zoom+8}px`);
    // Drawing at the indicator is ordinary ink; it is never an open button.
    const x=parseFloat(menu.element.style.left)+view.svg.getBoundingClientRect().left+8;
    const y=parseFloat(menu.element.style.top)+view.svg.getBoundingClientRect().top+8;
    draw([[x,y],[x+8,y+4]]);expect(menu.isOpen).toBe(false);expect(menu.isAvailable).toBe(true);
    view.onPointerDown(pen(500,500,"pointerdown",{button:0,buttons:1,pressure:.5}));
    expect(menu.isAvailable).toBe(true);
    view.onPointerMove(pen(515,505,"pointermove",{buttons:1,pressure:.5}));
    expect(menu.isAvailable).toBe(true);
    view.onPointerEnd(pen(515,505,"pointerup",{button:0}));
    expect(menu.isAvailable).toBe(false);view.renderAll();expect(menu.isAvailable).toBe(false);
  });

  test("short Space opens three slots on release without ink or camera motion; another tap closes", () => {
    const {view,menu,rectangle,space,advance}=setup();rectangle();
    const before=view.getViewData(),top=view.scrollEl.scrollTop;
    view.onKeyDown(space);expect(view.panState).toBeNull();expect(menu.isOpen).toBe(false);
    advance(80);view.onKeyUp(space);
    expect(menu.isOpen).toBe(true);expect(menu.buttons.map(item=>item.element.textContent)).toEqual(["Создать флеш-карточку","Добавить заливку","Встроить заметку"]);
    expect(view.scrollEl.scrollTop).toBe(top);expect(view.getViewData()).toBe(before);
    view.onKeyDown(space);advance(80);view.onKeyUp(space);expect(menu.isOpen).toBe(false);
  });

  test("slow clicks tolerate pen tremor with a stationary camera throughout the press and release", () => {
    for(const duration of [120,360,700,1500])for(const source of ["space","button"]){
      const {view,menu,rectangle,space,pen,advance}=setup();rectangle();
      view.scrollEl.scrollTop=800;view.onPointerMove(pen(400,300));const before=view.getViewData();let panCalls=0;
      const panBy=view.panBy.bind(view);view.panBy=(x,y)=>{panCalls++;return panBy(x,y);};
      if(source==="space")view.onKeyDown(space);
      else view.onPointerRawUpdate(pen(400,300,"pointerrawupdate",{button:2,buttons:2}));
      for(let i=0;i<8;i++){
        advance(duration/8);
        view.onPointerRawUpdate(pen(400+(i%2?7:-7),300+(i%3?5:-5),"pointerrawupdate",{buttons:source==="space"?0:2}));
        expect(view.scrollEl.scrollTop).toBe(800);expect(view.panState).toBeNull();
        if(source==="space"&&i===4)view.onKeyDown({...space,repeat:true});
      }
      expect(view.alternativeButton.press.panning).toBe(false);
      expect(view.scrollEl.scrollTop).toBe(800);
      if(source==="space")view.onKeyUp(space);
      else view.onPointerMove(pen(411,306,"pointermove",{buttons:0}));
      expect(menu.isOpen,`${source}:${duration}`).toBe(true);expect(view.scrollEl.scrollTop).toBe(800);expect(panCalls).toBe(0);
      expect(view.panState).toBeNull();expect(view.panInertiaFrame).toBeNull();expect(view.panInertia).toBeNull();
      expect(view.getViewData()).toBe(before);
    }
  });

  test("wider tremor and modest directed click drift stay stationary for both button sources", () => {
    for(const source of ["space","button"])for(const stream of ["pointermove","pointerrawupdate"]){
      const {view,menu,rectangle,space,pen,advance,tick}=setup();rectangle();tick();view.scrollEl.scrollTop=800;
      const send=(x,y,buttons)=>{
        const packet=pen(x,y,stream,{buttons,button:buttons===2?2:-1});
        if(stream==="pointerrawupdate")view.onPointerRawUpdate(packet);else view.onPointerMove(packet);
      };
      view.onPointerMove(pen(400,300));
      if(source==="space")view.onKeyDown(space);else send(400,300,2);
      const points=[[4,0],[8,0],[12,0],[8,0],[4,0],[0,0],[18,0],[-18,0],[18,0],[-18,0],[18,0]];
      for(const [x,y] of points){
        advance(16);send(400+x,300+y,source==="space"?0:2);
        expect(view.panState).toBeNull();expect(view.scrollEl.scrollTop).toBe(800);
      }
      if(source==="space")view.onKeyUp(space);else send(418,300,0);
      expect(menu.isOpen).toBe(true);expect(view.panInertiaFrame).toBeNull();
      tick(500);expect(view.scrollEl.scrollTop).toBe(800);
    }
  });

  test("a brief excursion and a stationary hold cannot move the camera or promote a click by timeout", () => {
    for(const sustained of [false,true]){
      const {view,menu,rectangle,space,pen,advance}=setup();rectangle();view.scrollEl.scrollTop=800;
      view.onPointerMove(pen(400,300));view.onKeyDown(space);
      view.onPointerRawUpdate(pen(420,300,"pointerrawupdate"));expect(view.panState).toBeNull();
      expect(view.scrollEl.scrollLeft).toBe(0);expect(view.alternativeButton.press.panning).toBe(false);
      advance(20);
      if(!sustained)view.onPointerRawUpdate(pen(403,302,"pointerrawupdate"));
      advance(60);
      if(sustained){
        expect(view.panState).toBeNull();
        view.onPointerRawUpdate(pen(425,325,"pointerrawupdate"));
        expect(view.panState.mode).toBe("space");
        expect(view.scrollEl.scrollTop).toBe(800);
      }else {
        expect(view.alternativeButton.press.panning).toBe(false);
        expect(view.scrollEl.scrollTop).toBe(800);
      }
      view.onKeyUp(space);expect(menu.isOpen).toBe(!sustained);
    }
  });

  test("a stale hover position and loss of hover range do not reject a stationary button click", () => {
    for(const leave of [false,true]){
      const {view,menu,rectangle,space,pen,advance}=setup();rectangle();
      view.onPointerMove(pen(100,100));advance(500);view.onKeyDown(space);
      view.onPointerMove(pen(400,300));expect(view.alternativeButton.press.panning).toBe(false);
      if(leave)view.onPointerEnd(pen(400,300,"pointerout",{relatedTarget:null}));
      advance(600);view.onKeyUp(space);expect(menu.isOpen).toBe(true);expect(view.panState).toBeNull();
    }
  });

  test("fractional drag starts from its commitment point and eases to 1:1 without replay at any zoom", () => {
    for(const mode of ["a4-grid","free-dots"])for(const zoom of [.5,1,2])for(const source of ["space","button"])
      for(const stream of ["pointermove","pointerrawupdate"]){
      const {view,menu,rectangle,space,pen,advance}=setup(mode);rectangle();view.setZoom(zoom);view.setSurfaceHeight(12000);
      view.scrollEl.scrollTop=800;if(mode==="free-dots")view.scrollEl.scrollLeft=1200;
      view.onPointerMove(pen(400,300));const before=view.getViewData(),deltas=[];
      const panBy=view.panBy.bind(view);view.panBy=(x,y)=>{deltas.push({x,y});return panBy(x,y);};
      if(source==="space")view.onKeyDown(space);
      else view.onPointerRawUpdate(pen(400,300,"pointerrawupdate",{button:2,buttons:2}));
       advance(500);let state,committedAt,previousTop=800,previousGain=0;
      for(let i=1;i<=112;i++){
        advance(8);
        const packet=pen(400+i*.25,300+i*.125,stream,{buttons:source==="space"?0:2});
        if(stream==="pointerrawupdate")view.onPointerRawUpdate(packet);else view.onPointerMove(packet);
        const moved=previousTop-view.scrollEl.scrollTop;
        if(!state){
          expect(view.scrollEl.scrollTop).toBe(800);
          if(view.panState){state=view.panState;committedAt=i;}
        }else {
          expect(view.panState).toBe(state);
          const gain=moved/.125;
          expect(gain).toBeGreaterThanOrEqual(previousGain-1e-9);expect(gain).toBeLessThanOrEqual(1+1e-9);
          previousGain=gain;
        }
        previousTop=view.scrollEl.scrollTop;
      }
      expect(view.alternativeButton.press.panning).toBe(true);
      expect(committedAt).toBeLessThan(64);expect(previousGain).toBeCloseTo(1,8);
      expect(deltas.filter(delta=>delta.x||delta.y)).toHaveLength(112-committedAt);
      for(const delta of deltas){expect(Math.abs(delta.x)).toBeLessThanOrEqual(.25);expect(Math.abs(delta.y)).toBeLessThanOrEqual(.125);}
      if(source==="space")view.onKeyUp(space);else view.onPointerMove(pen(428,314,"pointermove",{buttons:0}));
      expect(menu.isOpen).toBe(false);expect(view.panInertiaFrame).not.toBeNull();expect(view.getViewData()).toBe(before);
      view.stopPanInertia();
    }
  });

  test("a coherent run after prolonged tremor commits early and ramps up without a camera discontinuity", () => {
    const {view,menu,rectangle,space,pen,advance}=setup();rectangle();view.scrollEl.scrollTop=800;
    view.onPointerMove(pen(400,300));view.onKeyDown(space);
    for(let i=0;i<80;i++){advance(8);view.onPointerMove(pen(400,300+(i%2?0:4)));}
    expect(view.panState).toBeNull();expect(view.scrollEl.scrollTop).toBe(800);
    for(let i=1;i<=4;i++){
      advance(8);view.onPointerMove(pen(400,300+i*4));
      expect(view.scrollEl.scrollTop).toBe(800);expect(view.alternativeButton.press.panning).toBe(i===4);
    }
    const state=view.panState;let previous=800,previousDelta=0;
    for(let i=1;i<=8;i++){
      advance(8);view.onPointerMove(pen(400,316+i*2));
      const delta=previous-view.scrollEl.scrollTop;
      expect(delta).toBeGreaterThan(previousDelta-1e-9);expect(delta).toBeLessThanOrEqual(2);
      if(i===1)expect(delta).toBeLessThan(.25);
      previous=view.scrollEl.scrollTop;previousDelta=delta;
    }
    expect(previousDelta).toBe(2);view.onPointerMove(pen(400,300));expect(view.panState).toBe(state);
    view.onKeyUp(space);expect(menu.isOpen).toBe(false);
    view.stopPanInertia();
  });

  test("small click drift never reaches the camera, including after release and later animation frames", () => {
    const {view,menu,rectangle,space,pen,advance,tick,frames}=setup();rectangle();tick();view.scrollEl.scrollTop=800;
    view.onPointerMove(pen(400,300));view.onKeyDown(space);
    for(let i=1;i<=5;i++){advance(8);view.onPointerMove(pen(400+i,300+i));}
    expect(view.scrollEl.scrollTop).toBe(800);expect(view.panState).toBeNull();view.onKeyUp(space);
    expect(menu.isOpen).toBe(true);
    expect(view.panInertiaFrame).toBeNull();expect(view.panInertia).toBeNull();expect(frames.size).toBe(0);
    tick(500);expect(view.scrollEl.scrollTop).toBe(800);
  });

  test("a sustained drag reaches ordinary speed and has the same relative inertia trajectory", () => {
    const positions=[];
    for(const alternative of [false,true]){
      const {view,menu,rectangle,space,pen,advance,tick}=setup();rectangle();tick();view.scrollEl.scrollTop=800;
      if(!alternative)menu.hide();
      view.onPointerMove(pen(400,300));view.onKeyDown(space);view.onPointerMove(pen(400,300));
      for(let i=1;i<=40;i++){advance(8);view.onPointerMove(pen(400,300+i*3));}
      const top=view.scrollEl.scrollTop;view.onKeyUp(space);
      const frames=[];
      for(const elapsed of [8,16,32,64,128,256,512]){tick(elapsed);frames.push(view.scrollEl.scrollTop-top);}
      positions.push(frames);expect(menu.isOpen).toBe(false);
    }
    for(let i=0;i<positions[0].length;i++)expect(positions[1][i]).toBeCloseTo(positions[0][i],8);
  });

  test("a click during either inertia implementation opens the menu on its first release without waiting", () => {
    for(const source of ["space","button"])for(const compositor of [false,true])for(const delay of [0,80,500]){
      const {view,menu,rectangle,space,pen,advance,tick}=setup();rectangle();tick();view.scrollEl.scrollTop=800;
      let animation;
      if(compositor)view.surfaceEl.animate=()=>animation={currentTime:0,onfinish:null,cancelled:false,cancel(){this.cancelled=true;}};
      view.onPointerMove(pen(400,300));view.onKeyDown(space);
      for(let i=1;i<=10;i++){advance(8);view.onPointerMove(pen(400,300+i*6));}
      view.onKeyUp(space);expect(Boolean(view.panInertia||view.panInertiaFrame!==null)).toBe(true);
      tick(delay);
      if(source==="space")view.onKeyDown(space);
      else view.onPointerRawUpdate(pen(400,360,"pointerrawupdate",{button:2,buttons:2}));
      expect(view.panInertiaFrame).toBeNull();expect(view.panInertia).toBeNull();
      if(compositor)expect(animation.cancelled).toBe(true);
      const top=view.scrollEl.scrollTop;
      advance(40);
      if(source==="space")view.onKeyUp(space);
      else view.onPointerRawUpdate(pen(400,360,"pointerrawupdate",{buttons:0}));
      expect(menu.isOpen,`${source}:${compositor}:${delay}`).toBe(true);
      tick(1000);expect(view.scrollEl.scrollTop).toBe(top);expect(view.panState).toBeNull();
    }
  });

  test("a new drag during inertia remains a drag and does not open the menu when released", () => {
    for(const source of ["space","button"]){
      const {view,menu,rectangle,space,pen,advance}=setup();rectangle();view.scrollEl.scrollTop=800;
      view.onPointerMove(pen(400,300));view.onKeyDown(space);
      for(let i=1;i<=10;i++){advance(8);view.onPointerMove(pen(400,300+i*6));}
      view.onKeyUp(space);expect(view.panInertiaFrame).not.toBeNull();
      if(source==="space")view.onKeyDown(space);
      else view.onPointerMove(pen(400,360,"pointermove",{button:2,buttons:2}));
      expect(view.panInertiaFrame).toBeNull();
      for(let i=1;i<=8;i++){
        advance(8);view.onPointerMove(pen(400,360+i*4,"pointermove",{buttons:source==="space"?0:2}));
      }
      expect(view.alternativeButton.press.panning).toBe(true);
      if(source==="space")view.onKeyUp(space);else view.onPointerMove(pen(400,392,"pointermove",{buttons:0}));
      expect(menu.isOpen).toBe(false);expect(view.panInertiaFrame).not.toBeNull();view.stopPanInertia();
    }
  });

  test("raw motion and divergent regular packets share one stream for both camera and intent", () => {
    const {view,menu,rectangle,space,pen,advance}=setup();rectangle();view.scrollEl.scrollTop=800;
    let raw=false,anchor=pen(400,300,"pointermove",{timeStamp:0});
    view.canvasCursor={getPanAnchor:()=>anchor,hasRecentRawMotion:()=>raw};
    view.onPointerMove(anchor);view.onKeyDown(space);
    for(let i=1;i<=5;i++){
      advance(8);raw=true;anchor=pen(400,300+i,"pointerrawupdate",{timeStamp:i*8});
      view.onPointerRawUpdate(anchor);expect(view.scrollEl.scrollTop).toBe(800);
      view.onPointerMove(pen(600,600,"pointermove",{timeStamp:i*8+1}));
      expect(view.scrollEl.scrollTop).toBe(800);expect(view.alternativeButton.press.panning).toBe(false);
    }
    view.onKeyUp(space);expect(menu.isOpen).toBe(true);expect(view.panInertiaFrame).toBeNull();
  });

  test("switching input streams rebases motion without a false drag or deferred camera jump", () => {
    const {view,menu,rectangle,space,pen,advance}=setup();rectangle();view.scrollEl.scrollTop=800;
    view.onPointerMove(pen(400,300,"pointermove",{timeStamp:0}));view.onKeyDown(space);
    advance(8);view.onPointerMove(pen(400.1,300.1,"pointermove",{timeStamp:8}));
    expect(view.scrollEl.scrollTop).toBe(800);
    advance(8);view.onPointerRawUpdate(pen(600,500,"pointerrawupdate",{timeStamp:16}));
    // The raw stream has a different origin, not 200 px of user movement.
    expect(view.scrollEl.scrollTop).toBe(800);expect(view.alternativeButton.press.panning).toBe(false);
    advance(8);view.onPointerRawUpdate(pen(600.1,500.1,"pointerrawupdate",{timeStamp:24}));
    expect(view.scrollEl.scrollTop).toBe(800);
    // An older queued packet must change neither intent nor camera position.
    view.onPointerRawUpdate(pen(900,900,"pointerrawupdate",{timeStamp:20}));
    expect(view.scrollEl.scrollTop).toBe(800);expect(view.alternativeButton.press.panning).toBe(false);
    view.onKeyUp(space);expect(menu.isOpen).toBe(true);expect(view.panInertiaFrame).toBeNull();
  });

  test("a sparse displaced release neither opens a menu nor replays tentative motion", () => {
    const {view,menu,rectangle,pen}=setup();rectangle();view.scrollEl.scrollTop=800;
    view.onPointerMove(pen(400,300,"pointermove",{button:2,buttons:2}));
    view.onPointerMove(pen(400,324,"pointermove",{buttons:0}));
    expect(menu.isOpen).toBe(false);expect(view.scrollEl.scrollTop).toBe(800);
    expect(view.panState).toBeNull();expect(view.panInertiaFrame).toBeNull();
  });

  test("a native click uses its raw endpoint when the release packet has divergent regular coordinates", () => {
    const {view,menu,rectangle,pen,advance}=setup();rectangle();view.scrollEl.scrollTop=800;
    view.onPointerRawUpdate(pen(400,300,"pointerrawupdate",{buttons:2,button:2,timeStamp:0}));
    advance(8);view.onPointerRawUpdate(pen(401,301,"pointerrawupdate",{buttons:2,timeStamp:8}));
    view.onPointerMove(pen(800,800,"pointermove",{buttons:0,timeStamp:9}));
    expect(menu.isOpen).toBe(true);expect(view.scrollEl.scrollTop).toBe(800);expect(view.panState).toBeNull();
  });

  test("coalesced and individually delivered motion have matching recognition, onset and inertia", () => {
    const results=[];
    for(const batched of [false,true]){
      const {view,menu,rectangle,space,pen,advance,tick}=setup();rectangle();tick();view.scrollEl.scrollTop=800;
      view.onPointerMove(pen(400,300,"pointermove",{timeStamp:0}));view.onKeyDown(space);
      const packets=Array.from({length:16},(_,i)=>pen(400,302+i*2,"pointermove",{timeStamp:8+i*8}));
      if(batched){advance(128);view.onPointerMove({...packets.at(-1),getCoalescedEvents:()=>packets});}
      else for(const packet of packets){advance(8);view.onPointerMove(packet);}
      expect(view.alternativeButton.press.panning).toBe(true);
      const positions=[view.scrollEl.scrollTop];view.onKeyUp(space);
      for(const elapsed of [8,16,32,64,128]){tick(elapsed);positions.push(view.scrollEl.scrollTop);}
      results.push(positions);expect(menu.isOpen).toBe(false);
    }
    for(let i=0;i<results[0].length;i++)expect(results[1][i]).toBeCloseTo(results[0][i],8);
  });

  test("release during the speed ramp uses camera velocity rather than the suppressed pen velocity", () => {
    const {view,menu,rectangle,space,pen,advance,tick}=setup();rectangle();tick();view.scrollEl.scrollTop=800;
    view.onPointerMove(pen(400,300));view.onKeyDown(space);
    for(let i=1;i<=4;i++){advance(8);view.onPointerMove(pen(400,300+i*4));}
    expect(view.scrollEl.scrollTop).toBe(800);expect(view.panState).not.toBeNull();
    advance(8);view.onPointerMove(pen(400,317));
    const moved=800-view.scrollEl.scrollTop;expect(moved).toBeGreaterThan(0);expect(moved).toBeLessThan(.01);
    view.onKeyUp(space);tick(8);
    expect(800-view.scrollEl.scrollTop).toBeLessThan(.02);expect(menu.isOpen).toBe(false);
    view.stopPanInertia();
  });

  test("switching streams during a pan rebases both directions without adding motion or another ease-in", () => {
    const {view,menu,rectangle,space,pen,advance}=setup();rectangle();view.scrollEl.scrollTop=800;
    view.onPointerMove(pen(400,300,"pointermove",{timeStamp:0}));view.onKeyDown(space);
    for(let i=1;i<=8;i++){advance(8);view.onPointerMove(pen(400,300+i*4,"pointermove",{timeStamp:i*8}));}
    const state=view.panState,top=view.scrollEl.scrollTop;
    advance(8);view.onPointerRawUpdate(pen(700,600,"pointerrawupdate",{timeStamp:72}));
    expect(view.scrollEl.scrollTop).toBe(top);
    advance(8);view.onPointerRawUpdate(pen(700,601,"pointerrawupdate",{timeStamp:80}));
    expect(view.scrollEl.scrollTop).toBe(top-1);
    view.onPointerRawUpdate(pen(900,900,"pointerrawupdate",{timeStamp:76}));expect(view.scrollEl.scrollTop).toBe(top-1);
    advance(100);view.onPointerMove(pen(1000,900,"pointermove",{timeStamp:180}));
    expect(view.scrollEl.scrollTop).toBe(top-1);
    advance(8);view.onPointerMove(pen(1000,902,"pointermove",{timeStamp:188}));
    expect(view.scrollEl.scrollTop).toBe(top-3);expect(view.panState).toBe(state);
    view.onKeyUp(space);expect(menu.isOpen).toBe(false);view.stopPanInertia();
  });

  test("empty rectangles offer flashcards and retain the fading click-through indicator", () => {
    const {view,menu,rectangle,draw}=setup("a4-grid",false);rectangle();
    expect(menu.isAvailable).toBe(true);expect(menu.element.classList.contains("is-visible")).toBe(true);
    draw([[230,250],[238,255]]);
    expect(menu.isAvailable).toBe(true);expect(menu.element.classList.contains("is-visible")).toBe(true);
    expect(menu.element.attributes["aria-hidden"]).toBe("false");menu.open();
    const left=menu.element.style.left,top=menu.element.style.top;
    menu.hide();expect(menu.isAvailable).toBe(false);expect(menu.open()).toBe(false);
    expect(menu.element.classList.contains("is-visible")).toBe(false);expect(menu.menuEl.hidden).toBe(true);
    // Keep the visual at its last position for CSS fade-out, without an active context.
    expect(menu.element.style.left).toBe(left);expect(menu.element.style.top).toBe(top);
    expect(menu.element.attributes["aria-hidden"]).toBe("true");
    view.syncWetPaths();expect(menu.isAvailable).toBe(false);
  });

  test("interaction rules use real contours, exclude source strokes and ignore pen-up jumps", () => {
    const {createAlternativeActionRegistry}=require("../src/alternative-actions"),{createStroke}=require("../engine/geometry");
    const registry=createAlternativeActionRegistry();
    const stroke=(points,id)=>createStroke(points.map(([x,y,move])=>({x,y,...(move?{move:true}:{})})),{id});
    const rect=stroke([[0,0],[100,0],[100,100],[0,100],[0,0]],"rectangle");rect.primitive="rectangle";
    const ellipse=stroke(Array.from({length:73},(_,i)=>[50+50*Math.cos(i*Math.PI/36),50+30*Math.sin(i*Math.PI/36)]),"ellipse");
    ellipse.primitive="ellipse";ellipse.ellipse={cx:50,cy:50,rx:50,ry:30,rotation:0};
    expect(registry.resolve(rect,{strokes:[rect]}).slots[0].toolId).toBe("flashcard");
    const enabled=(shape,ink)=>shape.primitive==="rectangle" ? require("../engine/alternative-targets").rectangleHasTargets(shape,{strokes:[shape,...ink]}) : Boolean(registry.resolve(shape,{strokes:[shape,...ink],cellSize:16}));
    for(const shape of [rect,ellipse]){
      expect(enabled(shape,[])).toBe(false);
      expect(enabled(shape,[stroke([[45,45],[55,55]],"inside")])).toBe(true);
      expect(enabled(shape,[stroke([[-10,50],[110,50]],"crossing")])).toBe(true);
      expect(enabled(shape,[stroke([[-10,50],[110,50,true]],"jump")])).toBe(false);
      expect(enabled(shape,[stroke([[200,200],[210,210]],"outside")])).toBe(false);
      shape.primitiveSources=[stroke([[45,45],[55,55]],"source")];
      expect(enabled(shape,[shape.primitiveSources[0]])).toBe(false);
    }
    expect(enabled(rect,[stroke([[0,0],[100,0]],"border")])).toBe(false);
    expect(enabled(ellipse,[stroke([[2,21],[5,22]],"bbox-corner")])).toBe(false);
    // A diamond-shaped rectangle must not use its axis-aligned bounding box.
    const diamond=stroke([[50,0],[100,50],[50,100],[0,50],[50,0]],"diamond");diamond.primitive="rectangle";
    expect(enabled(diamond,[stroke([[2,2],[5,5]],"bbox-only")])).toBe(false);
  });

  test("wave interactions are limited to nearby ink above its actual path, including rotated and reversed waves", () => {
    const {createAlternativeActionRegistry}=require("../src/alternative-actions"),{createStroke}=require("../engine/geometry");
    const registry=createAlternativeActionRegistry();
    for(const angle of [0,.5])for(const reverse of [false,true]){
      const project=([x,y])=>({x:x*Math.cos(angle)-y*Math.sin(angle),y:x*Math.sin(angle)+y*Math.cos(angle)});
      const points=Array.from({length:101},(_,i)=>[i*2,8*Math.sin(i*Math.PI/10)]);
      const shape=createStroke((reverse?points.toReversed():points).map(project),{id:"wave"});
      shape.primitive="wave";shape.wave={baseline:{dx:Math.cos(angle),dy:Math.sin(angle)}};
      const enabled=vertices=>{
        const ink=createStroke(vertices.map(project),{id:"ink"});
        return Boolean(registry.resolve(shape,{strokes:[shape,ink],cellSize:16}));
      };
      expect(Boolean(registry.resolve(shape,{strokes:[shape],cellSize:16}))).toBe(false);
      expect(enabled([[80,-20],[85,-25]])).toBe(true);
      expect(enabled([[80,25],[85,30]])).toBe(false);
      expect(enabled([[80,-100],[85,-110]])).toBe(false);
      expect(enabled([[300,-20],[310,-25]])).toBe(false);
    }
  });

  test("deliberate movement after any hold and key repeats commits to pan and cannot open a menu", () => {
    for(const action of ["move","hold","repeat"]){
      const {view,menu,rectangle,space,pen,advance}=setup();rectangle();
      view.scrollEl.scrollTop=800;view.onPointerMove(pen(400,300));
      const before=view.getViewData();view.onKeyDown(space);
      if(action!=="move") {advance(250);if(action==="repeat")view.onKeyDown({...space,repeat:true});}
      view.onPointerMove(pen(430,350));
      expect(view.panState.mode).toBe("space");expect(view.scrollEl.scrollTop).toBe(800);
      advance(8);view.onPointerMove(pen(430,354));expect(view.scrollEl.scrollTop).toBeLessThan(800);
      expect(view.scrollEl.scrollTop).toBeGreaterThan(796);
      view.onKeyUp(space);expect(menu.isOpen).toBe(false);expect(view.panState).toBeNull();
      expect(view.getViewData()).toBe(before);
    }
  });

  test("native barrel transitions support hover taps and drags, including release during tip contact", () => {
    for(const drag of [false,true]){
      const {view,menu,rectangle,pen,advance}=setup();rectangle();view.scrollEl.scrollTop=800;
      view.onPointerRawUpdate(pen(400,300,"pointerrawupdate",{button:2,buttons:2}));
      expect(menu.isOpen).toBe(false);expect(view.alternativeButton.press.panning).toBe(false);
      if(drag){
        view.onPointerRawUpdate(pen(420,330,"pointerrawupdate",{buttons:3}));expect(view.scrollEl.scrollTop).toBe(800);
        advance(8);view.onPointerRawUpdate(pen(420,334,"pointerrawupdate",{buttons:3}));
        expect(view.scrollEl.scrollTop).toBeLessThan(800);expect(view.scrollEl.scrollTop).toBeGreaterThan(796);
      }
      advance(50);view.onPointerMove(pen(drag?420:400,drag?330:300,"pointermove",{buttons:1}));
      expect(menu.isOpen).toBe(!drag);expect(view.panState).toBeNull();
      view.onPointerEnd(pen(420,330,"pointerup",{button:0}));expect(view.engine.getContentStrokes()).toHaveLength(2);
    }
  });

  test("Space mapping and simultaneous native packets have a single release owner", () => {
    const {view,menu,rectangle,pen,space,advance}=setup();rectangle();
    view.onPointerMove(pen(400,300));
    view.onKeyDown(space);view.onPointerRawUpdate(pen(400,300,"pointerrawupdate",{button:2,buttons:2}));
    advance(50);view.onKeyUp(space);expect(menu.isOpen).toBe(true);
    // A queued native down packet after key-up must not create another tap.
    view.onPointerMove(pen(400,300,"pointermove",{buttons:2}));
    expect(view.alternativeButton.press).toBeNull();expect(view.panState).toBeNull();
    view.onPointerMove(pen(400,300,"pointermove",{buttons:0}));expect(menu.isOpen).toBe(true);
  });

  test("Huion Fix rebases a reacquired primary pen in a pending or active Space gesture without turning pan into a tap", () => {
    for(const held of [false,true]){
      const {view,menu,rectangle,pen,space,advance}=setup();view.plugin.debugSettings.pieMenu={huionFix:true};rectangle();view.scrollEl.scrollTop=800;
      view.onPointerMove(pen(400,300));view.onKeyDown(space);
      if(held)advance(250);
      view.onPointerMove(pen(600,400,"pointermove",{pointerId:22}));
      view.onPointerMove(pen(620,430,"pointermove",{pointerId:22}));
      expect(view.panState.pointerId).toBe(22);expect(view.scrollEl.scrollTop).toBe(800);
      advance(8);view.onPointerMove(pen(620,434,"pointermove",{pointerId:22}));
      expect(view.scrollEl.scrollTop).toBeLessThan(800);expect(view.scrollEl.scrollTop).toBeGreaterThan(796);
      view.onKeyUp(space);expect(menu.isOpen).toBe(false);expect(view.panState).toBeNull();
    }
  });

  test("ellipse, wave and a four-contact rectangle activate through real recognition", () => {
    for(const primitive of ["ellipse","wave","rectangle"]){
      const {view,menu,draw}=setup();view.engine.configure({scratchErase:false,arrowGestures:false});
      if(primitive==="ellipse")draw(Array.from({length:81},(_,i)=>[300+110*Math.cos(i*Math.PI/40),300+80*Math.sin(i*Math.PI/40)]));
      else if(primitive==="wave")draw(Array.from({length:161},(_,i)=>[100+i*4,300+48*Math.sin(i*6*Math.PI/160)]));
      else for(const side of [[[140,180],[340,180]],[[340,180],[340,340]],[[340,340],[140,340]],[[140,340],[140,180]]])draw(side);
      expect(menu.target?.stroke.primitive,primitive).toBe(primitive);
      expect(menu.element.classList.contains("is-visible"),primitive).toBe(true);
    }
  });

  test("worker recognition updates recent input context without reactivating expired indicators", async () => {
    const {view,menu,tick,addInk}=setup(),{createStroke}=require("../engine/geometry");
    const {BackgroundEngine}=require("../engine/background"),background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
    try{
      addInk([[300,280],[310,290]],false);
      const shape=createStroke(Array.from({length:81},(_,i)=>({x:300+110*Math.cos(i*Math.PI/40),y:300+80*Math.sin(i*Math.PI/40)})),{id:"worker-ellipse"});
      shape.pendingPrimitive=true;view.engine.document.addWetStroke(shape);menu.strokeCompleted(shape);
      view.runBackground=operation=>background.run(operation,view.engine.options,{
        wetStrokes:view.engine.getWetStrokes(),nodes:view.engine.getNodes(),canvas:view.engine.document.canvas});
      await view.prepareVdbPreview({symbols:false});tick();expect(menu.target?.stroke.primitive).toBe("ellipse");
      menu.strokeCompleted({id:"next"});menu.strokeCompleted({id:"second"});
      await view.prepareVdbPreview({symbols:false});tick();expect(menu.isAvailable).toBe(false);
    }finally{background.close();}
  });

  test("contact and lift while Space is pending do not ink, while an eraser cannot start an alternative pan", () => {
    const {view,menu,rectangle,pen,space,advance}=setup();rectangle();const before=view.getViewData();
    view.onKeyDown(space);
    view.onPointerDown(pen(140,180,"pointerdown",{button:0,buttons:1,pressure:.5}));
    view.onPointerEnd(pen(140,180,"pointerup",{button:0}));
    view.onPointerEnd(pen(140,180,"lostpointercapture"));advance(40);view.onKeyUp(space);
    expect(menu.isOpen).toBe(true);expect(view.getViewData()).toBe(before);
    menu.close();view.onKeyDown(space);
    view.onPointerDown(pen(400,300,"pointerdown",{button:5,buttons:32}));
    view.onPointerMove(pen(430,350,"pointermove",{buttons:32}));
    advance(300);view.onKeyUp(space);expect(menu.isOpen).toBe(false);expect(view.panState).toBeNull();
  });

  test("outside dismissal consumes the entire contact, and rectangle CallOut launch is inert", () => {
    for(const where of ["outside","slot"]){
      const {view,menu,rectangle,pen}=setup();rectangle();menu.open();const before=view.getViewData();
      const target=where==="slot"?menu.buttons[1].element:view.svg;
      view.onPointerDown(pen(400,300,"pointerdown",{button:0,buttons:1,target}));
      view.onPointerMove(pen(400,300,"pointermove",{buttons:1,target}));
      view.onPointerEnd(pen(400,300,"pointerup",{button:0,target}));
      expect(menu.isOpen).toBe(where==="slot");expect(view.drawing).toBe(false);expect(view.getViewData()).toBe(before);
      expect(menu.pointer).toBeNull();
    }
  });

  test("a new shape replaces the context, while pan/zoom and compilation retain its current bbox", () => {
    for(const mode of ["a4-grid","free-dots"]){
      const {view,menu,rectangle}=setup(mode);rectangle();const first=menu.target.stroke.id;
      rectangle(300);expect(menu.target.stroke.id).not.toBe(first);const id=menu.target.stroke.id;
      view.setZoom(2);const box=menu.target.stroke.bbox;
      expect(menu.element.style.left).toBe(`${(box.maxX-view.canvasOrigin.x)*2-24}px`);
      view.engine.compileWetStrokes();view.renderAll();expect(menu.target.stroke.id).toBe(id);
      view.engine.document.removeStrokes([id]);view.renderAll();expect(menu.isAvailable).toBe(false);
    }
  });

  test("delayed recognition and worker replacements activate only recent input, not old loaded shapes", () => {
    const {view,menu,addInk}=setup(),{createStroke}=require("../engine/geometry");
    addInk([[45,45],[55,55]],false);
    const shape=createStroke([{x:0,y:0},{x:100,y:100}],{id:"late"});
    view.engine.document.addWetStroke(shape);menu.strokeCompleted(shape);view.syncWetPaths();expect(menu.isAvailable).toBe(false);
    const recognised={...shape,primitive:"ellipse"};
    view.engine.document.wetStrokes=view.engine.document.wetStrokes.map(stroke=>stroke.id===shape.id?recognised:stroke);view.syncWetPaths();
    expect(menu.target.stroke).toBe(recognised);
    menu.strokeCompleted({id:"one"});view.syncWetPaths();expect(menu.isAvailable).toBe(true);
    menu.strokeCompleted({id:"two"});view.syncWetPaths();expect(menu.isAvailable).toBe(false);
    menu.reset();view.syncWetPaths();expect(menu.isAvailable).toBe(false);
  });

  test("custom bindings, menus and tools work through the same slots and receive shape context", () => {
    const {view,menu,pen}=setup(),{createStroke}=require("../engine/geometry");let selected;
    menu.registry.registerTool({id:"custom",label:"Custom",run:context=>{selected=context;}})
      .registerMenu({id:"custom-menu",slots:[{id:"custom-slot",toolId:"custom"}]})
      .bindPrimitive("custom-shape","custom-menu");
    const shape=createStroke([{x:20,y:20},{x:200,y:200}],{id:"custom-ink"});shape.primitive="custom-shape";
    view.engine.document.addWetStroke(shape);menu.strokeCompleted(shape);view.syncWetPaths();menu.open();
    expect(menu.buttons[0].element.textContent).toBe("Custom");const target=menu.buttons[0].element;
    view.onPointerDown(pen(400,300,"pointerdown",{button:0,buttons:1,target}));
    view.onPointerEnd(pen(400,300,"pointerup",{button:0,target}));
    expect(selected.stroke).toBe(shape);expect(selected.view).toBe(view);expect(selected.slot.id).toBe("custom-slot");
    expect(menu.isOpen).toBe(false);expect(view.drawing).toBe(false);
  });

  test("the wave color action resolves connected ink, saves once and redraws wet and compiled paths through undo/redo", async () => {
    const {view,menu,addInk,pen,document}=setup("free-dots",false);
    const animations=[],createElement=document.createElementNS;
    document.createElementNS=()=>{
      const element=createElement();element.animate=(keyframes,options)=>{
        const animation={keyframes,options,element,cancel(){this.cancelled=true;}};animations.push(animation);return animation;
      };return element;
    };
    const {createStroke,bboxOfStrokes}=require("../engine/geometry");
    const {TEST_TEXT_COLOR}=require("../src/alternative-tools");
    const first=addInk([[40,80],[40,20]],false);
    const crossing=createStroke([{x:35,y:25},{x:160,y:25}],{id:"crossing",createdAt:1000});
    const untouched=createStroke([{x:200,y:25},{x:220,y:30}],{id:"untouched",createdAt:1000});
    view.engine.document.addNode({id:"compiled",kind:"text",strokes:[crossing,untouched],bbox:bboxOfStrokes([crossing,untouched])});
    const wave=createStroke(Array.from({length:81},(_,i)=>({x:i,y:100+5*Math.sin(i*Math.PI/10)})),{id:"wave"});
    wave.primitive="wave";view.engine.document.addWetStroke(wave);menu.strokeCompleted(wave);view.renderAll();
    const previous=view.strokePaths.get(first.id),otherPath=view.strokePaths.get(untouched.id);
    let saves=0;view.saveNow=async()=>{saves++;};
    menu.open();expect(menu.buttons[0].element.textContent).toBe("Быстро выделить");expect(menu.buttons[1].element.textContent).toBe("Изменить цвет");expect(menu.buttons[2].control).toBeDefined();
    const target=menu.buttons[1].element;
    view.onPointerDown(pen(400,300,"pointerdown",{button:0,buttons:1,target}));
    view.onPointerEnd(pen(400,300,"pointerup",{button:0,target}));
    expect(menu.isOpen).toBe(true);expect(view.drawing).toBe(false);expect(view.toolHost.mode).toBeNull();
    expect(first.color).toBe(TEST_TEXT_COLOR);expect(crossing.color).toBe(TEST_TEXT_COLOR);
    expect(untouched.color).toBeUndefined();expect(view.engine.getContentStrokes().some(stroke=>stroke.id===wave.id)).toBe(false);
    expect(view.strokePaths.get(first.id)).not.toBe(previous);
    for(const id of [first.id,crossing.id])expect(view.strokePaths.get(id).style["--graphite-stroke-color"]).toBe(TEST_TEXT_COLOR);
    expect(view.strokePaths.get(untouched.id)).toBe(otherPath);
    expect(view.engine.history.undoCount).toBe(1);expect(saves).toBe(1);
    expect(menu.isAvailable).toBe(true);
    const fade=animations.find(animation=>animation.keyframes[0].opacity===1);
    expect(fade.options.duration).toBe(180 / 1.75);expect(fade.keyframes.at(-1).opacity).toBe(0);
    expect(fade.element.parentNode).toBe(view.colorFeedback.layer);
    const recolors=animations.filter(animation=>animation.keyframes[0].stroke);
    expect(recolors).toHaveLength(2);
    expect(recolors.every(animation=>animation.options.duration===160 / 1.75&&animation.keyframes.at(-1).stroke===TEST_TEXT_COLOR)).toBe(true);
    await view.undo();expect(view.strokePaths.get(first.id).style["--graphite-stroke-color"]).toBeUndefined();
    expect(view.engine.getContentStrokes().some(stroke=>stroke.id===wave.id)).toBe(true);
    expect(animations.every(animation=>animation.cancelled)).toBe(true);expect(view.colorFeedback.layer).toBeNull();
    await view.redo();expect(view.strokePaths.get(first.id).style["--graphite-stroke-color"]).toBe(TEST_TEXT_COLOR);
    expect(view.engine.getContentStrokes().some(stroke=>stroke.id===wave.id)).toBe(false);
  });

  test("blur, Escape, cancellation, clear, undo and close cancel pending opens and timers", async () => {
    for(const reason of ["blur","escape","cancel","clear","undo","close"]){
      const {view,menu,rectangle,space,advance,pen,timers}=setup();rectangle();view.onKeyDown(space);
      if(reason==="blur")view.onWindowBlur();
      else if(reason==="escape")view.onKeyDown({code:"Escape",preventDefault(){}});
      else if(reason==="cancel")view.onPointerEnd(pen(140,180,"pointercancel"));
      else if(reason==="clear")view.clear();
      else if(reason==="undo")await view.undo();
      else {menu.element.remove=()=>{};await view.onClose();}
      advance(1000);view.onKeyUp(space);expect(menu.isOpen,reason).toBe(false);
      expect(view.alternativeButton.press,reason).toBeNull();expect(timers.size,reason).toBe(0);
    }
  });
});

describe("short color feedback", () => {
  test("gesture fade removes its temporary path on time even when animation finish events are suspended", () => {
    const {view,document,attachLinks,advance,timers}=harness();attachLinks();
    recordAnimations(document,"createElementNS");
    const stroke=require("../engine/geometry").createStroke([{x:0,y:10},{x:20,y:10}],{id:"ellipse"});
    view.engine.document.addWetStroke(stroke);const path=view.captureStrokeFade(stroke.id);view.playStrokeFade(path);
    expect(view.colorFeedback.animations.size).toBe(1);expect(path.parentNode).toBe(view.colorFeedback.layer);
    advance(103);expect(view.colorFeedback.animations.size).toBe(0);expect(path.parentNode).toBeNull();expect(timers.size).toBe(0);
  });
  test("filled ink and recognized text interpolate and the faded gesture is removed on completion", () => {
    const {ColorFeedback}=require("../src/alternative-tools/color-feedback"),animations=[];
    const doc={defaultView:{getComputedStyle:element=>({stroke:element.stroke,fill:element.fill})}};
    const element=(stroke,fill)=>{
      const el=new Element();el.ownerDocument=doc;el.stroke=stroke;el.fill=fill;
      el.animate=(keyframes,options)=>{const animation={keyframes,options,cancel(){}};animations.push(animation);return animation;};
      return el;
    };
    const old=element("black","black"),oldText=element("none","black"),nodeLayer=new Element();nodeLayer.appendChild(oldText);
    const view={strokePaths:new Map([["ink",old]]),engine:{getNodes:()=>[{id:"text",renderMode:"text",strokes:[{id:"ink"}]}]},
      renderedNodes:new Map([["text",{nodeLayer}]]),svg:new Element(),createStrokePath:()=>element("black","none")};
    const feedback=new ColorFeedback(view,()=>new Element()),captured=feedback.capture({id:"wave"},[{id:"ink"}]);
    view.strokePaths.set("ink",element("red","red"));nodeLayer.children[0]=element("none","red");
    feedback.play(captured);
    expect(animations.map(animation=>animation.options.duration)).toEqual([160 / 1.75,160 / 1.75,180 / 1.75]);
    expect(animations[0].keyframes).toEqual([{stroke:"black",fill:"black"},{stroke:"red",fill:"red"}]);
    expect(animations[1].keyframes).toEqual([{fill:"black"},{fill:"red"}]);
    for(const animation of animations)animation.onfinish();
    expect(feedback.animations.size).toBe(0);expect(feedback.layer.children).toHaveLength(0);
    expect(captured.wave.parentNode).toBeNull();feedback.clear();expect(view.svg.children).toHaveLength(0);
  });

  test("reduced motion leaves no temporary wave or animation", () => {
    const {view}=harness(),{createStroke}=require("../engine/geometry");
    view.motionQuery={matches:true};
    const wave=createStroke([{x:0,y:10},{x:20,y:10}],{id:"wave"});wave.primitive="wave";
    const feedback=view.captureColorFeedback(wave,[]);view.playColorFeedback(feedback);
    expect(view.colorFeedback.layer).toBeNull();expect(view.colorFeedback.animations.size).toBe(0);
    view.engine.document.addWetStroke(wave);expect(view.captureStrokeFade(wave.id)).toBeNull();view.playStrokeFade(null);
    expect(view.colorFeedback.layer).toBeNull();expect(view.colorFeedback.animations.size).toBe(0);
  });
});

describe("field tool view integration", () => {
  function addField(view, id, x, y = 50, width = 60) {
    const { createStroke, bboxOfStrokes } = require("../engine/geometry");
    const strokes = [createStroke([{x,y},{x:x+width,y:y+20}], {id:`${id}-ink`,createdAt:1000})];
    return view.engine.document.addNode({id,kind:"text",strokes,bbox:bboxOfStrokes(strokes),createdAt:1000});
  }
  function keyboard(view, code) {
    view.leaf = {}; view.app = {workspace:{activeLeaf:view.leaf}};
    view.onKeyDown({code,preventDefault(){},stopPropagation(){}});
  }

  test("tool routing precedes calibration, previews once per frame, saves only committed state and supports undo", async () => {
    const {view,event,tick,frames} = harness();
    addField(view,"field",40); view.renderAll();
    let saves=0,calibrations=0;
    view.saveNow=async()=>{saves++;};
    view.plugin.needsSymbolCalibration=()=>true; view.plugin.openSymbolRecorder=()=>{calibrations++;};
    view.activateTool("transform");
    view.onPointerDown(event(70,60,"pointerdown"));
    view.onPointerMove(event(80,70)); view.onPointerMove(event(90,80));
    expect(frames.size).toBe(1); expect(view.engine.document.getNode("field").bbox.minX).toBe(40);
    tick(); expect(view.engine.document.getNode("field").bbox.minX).toBe(40);
    expect(view.toolHost.bbox.minX).toBe(60);
    expect(view.renderedNodes.get("field").nodeLayer.attributes.transform).toBe("matrix(1 0 0 1 20 20)");
    expect(JSON.parse(view.getViewData()).nodes[0].bbox.minX).toBe(40);
    expect(view.engine.history.undoCount).toBe(0); expect(calibrations).toBe(0);
    view.onPointerEnd(event(100,90,"pointerup"));
    expect(view.engine.document.getNode("field").bbox.minX).toBe(70);
    expect(view.engine.history.undoCount).toBe(1); expect(saves).toBe(1);
    expect(view.engine.getWetStrokes()).toHaveLength(0); expect(view.toolGroup.children.length).toBeGreaterThan(0);
    await view.undo(); expect(view.engine.document.getNode("field").bbox.minX).toBe(40);
    await view.redo(); expect(view.engine.document.getNode("field").bbox.minX).toBe(70);
  });

  test("uniform corner scaling keeps its opposite corner fixed", () => {
    const {view,event,tick}=harness(); addField(view,"field",40);
    view.activateTool("transform"); view.onPointerDown(event(70,60,"pointerdown")); view.onPointerEnd(event(70,60,"pointerup"));
    view.onPointerDown(event(100,70,"pointerdown")); view.onPointerMove(event(160,90)); tick();
    expect(view.engine.document.getNode("field").bbox).toEqual({minX:40,minY:50,maxX:100,maxY:70});
    expect(view.toolHost.bbox).toEqual({minX:40,minY:50,maxX:160,maxY:90});
    expect(view.renderedNodes.get("field").nodeLayer.attributes.transform).toBe("matrix(2 0 0 2 -40 -50)");
    expect(view.toolHost.transformOverlay.handles.every(handle=>handle.attributes.width===9)).toBe(true);
    view.onPointerEnd(event(160,90,"pointerup"));
    expect(view.engine.document.getNode("field").bbox).toEqual({minX:40,minY:50,maxX:160,maxY:90});
    expect(view.engine.history.undoCount).toBe(1);
  });

  test("scaled preview and release preserve visual width and modifier identity", () => {
    for (const finish of ["pointerup", "pointercancel"]) {
      const { view, event, tick } = harness(); const node = addField(view, "field", 40), stroke = node.strokes[0];
      view.engine.widths.set([stroke.id], 60); const group = view.engine.widths.all[0].id; view.renderAll(); view.saveNow = () => {};
      view.activateTool("transform"); view.onPointerDown(event(70, 60, "pointerdown")); view.onPointerEnd(event(70, 60, "pointerup"));
      view.onPointerDown(event(100, 70, "pointerdown")); view.onPointerMove(event(160, 90)); tick();
      expect(view.strokePaths.get(stroke.id).style["--graphite-stroke-width"]).toBe("1.6");
      view.onPointerEnd(event(160, 90, finish));
      expect(view.strokePaths.get(stroke.id).style["--graphite-stroke-width"]).toBe("3.2");
      expect(view.engine.widths.all[0].id).toBe(group); expect(view.engine.widths.all[0].increase).toBe(60);
    }
  });

  test("overlap taps cycle layers without geometry/history changes, while a drag moves the chosen layer", () => {
    const {view,event,tick}=harness();
    for(const id of ["a","b","c"])addField(view,id,40);
    view.renderAll();view.saveNow=()=>{};view.activateTool("transform");
    const before=view.getViewData();
    const tap=(x=70,y=60)=>{view.onPointerDown(event(70,60,"pointerdown"));view.onPointerEnd(event(x,y,"pointerup"));};
    for(const id of ["a","b","c","a"]){
      tap(72,61);expect(view.toolHost.selectedIds).toEqual([id]);
      expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(0);
    }
    view.onPointerDown(event(70,60,"pointerdown"));view.onPointerMove(event(73,60));tick();
    expect(view.toolHost.bbox.minX).toBe(40);
    view.onPointerMove(event(100,80));tick();
    expect(view.toolHost.selectedIds).toEqual(["a"]);expect(view.toolHost.bbox.minX).toBe(70);
    view.onPointerEnd(event(110,80,"pointerup"));
    expect(view.engine.document.getNode("a").bbox.minX).toBe(80);
    expect(view.engine.document.getNode("b").bbox.minX).toBe(40);
    expect(view.engine.history.undoCount).toBe(1);
  });

  test("only true overlaps defer transforms; Alt, nearby fields and handles do not cycle selection", () => {
    for(const zoom of [.5,1,2]){
      const {view,event,tick}=harness();view.zoom=zoom;
      addField(view,"a",40);addField(view,"nearby",40,65);view.renderAll();view.saveNow=()=>{};
      const point=(x,y,type)=>({...event(x*zoom,y*zoom,type),altKey:true});
      view.activateTool("transform");
      expect(view.engine.tools.resolver.at({x:70,y:60},14/zoom).length).toBeGreaterThan(1);
      expect(view.engine.tools.resolver.at({x:70,y:60},0).map(node=>node.id)).toEqual(["a"]);
      view.onPointerDown(point(70,60,"pointerdown"));view.onPointerEnd(point(70,60,"pointerup"));
      view.onPointerDown(point(70,60,"pointerdown"));
      expect(view.toolHost.selectedIds).toEqual(["a"]);
      view.onPointerMove(point(70+.5/zoom,60));tick();
      expect(view.toolHost.bbox.minX).toBeCloseTo(40+.5/zoom);
      view.onPointerEnd(point(70+.5/zoom,60,"pointerup"));
      expect(view.engine.history.undoCount).toBe(1);
    }
    const {view,event,tick}=harness();addField(view,"a",40);addField(view,"b",40);view.renderAll();view.saveNow=()=>{};
    view.activateTool("transform");view.onPointerDown(event(70,60,"pointerdown"));view.onPointerEnd(event(70,60,"pointerup"));
    view.onPointerDown(event(100,70,"pointerdown"));view.onPointerMove(event(101,70));tick();
    expect(view.toolHost.bbox.maxX).toBeGreaterThan(100);
    view.onPointerEnd(event(101,70,"pointerup"));expect(view.toolHost.selectedIds).toEqual(["a"]);
  });

  test("a coalesced excursion or cancelled overlap contact cannot become a layer-selection tap", () => {
    for(const end of ["pointerup","pointercancel","lostpointercapture"]){
      const {view,event}=harness();addField(view,"a",40);addField(view,"b",40);view.renderAll();
      view.activateTool("transform");
      view.onPointerDown(event(70,60,"pointerdown"));view.onPointerEnd(event(70,60,"pointerup"));
      view.onPointerDown(event(70,60,"pointerdown"));
      view.onPointerMove({...event(70,60),getCoalescedEvents:()=>[event(90,60),event(70,60)]});
      view.onPointerEnd(event(70,60,end));
      expect(view.toolHost.selectedIds).toEqual(["a"]);expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("many visual preview frames perform no geometry work or full renders and commit only the final pointer position", () => {
    for(const text of [false,true]){
      const {view,event,tick,frames}=harness();addField(view,"field",40);addField(view,"stationary",300);
      if(text)view.engine.document.setNodeText("field","hello");
      view.engine.document.rebuildIndexesAndGrid();view.renderAll();
      const document=view.engine.document,nodes=document.nodes,node=document.getNode("field"),vdb=node.vdb,points=node.strokes[0].points;
      const moving=view.renderedNodes.get("field"),stationary=view.renderedNodes.get("stationary"),before=view.getViewData();
      let rebuilds=0,computations=0,renders=0;
      const rebuild=document.rebuildIndexesAndGrid.bind(document),compute=document.computeNodeCells.bind(document),render=view.renderAll.bind(view);
      document.rebuildIndexesAndGrid=()=>{rebuilds++;return rebuild();};
      document.computeNodeCells=(...args)=>{computations++;return compute(...args);};
      view.renderAll=()=>{renders++;return render();};view.saveNow=()=>{};
      view.activateTool("transform");view.onPointerDown(event(70,60,"pointerdown"));
      const overlay=view.toolHost.transformOverlay;
      for(let i=1;i<=20;i++){view.onPointerMove(event(70+i*2.25,60+i*.5));tick();}
      expect(rebuilds).toBe(0);expect(computations).toBe(0);expect(renders).toBe(0);
      expect(document.nodes).toBe(nodes);expect(node.vdb).toBe(vdb);expect(node.strokes[0].points).toBe(points);
      expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(0);
      expect(view.toolHost.transformOverlay).toBe(overlay);expect(view.renderedNodes.get("field")).toBe(moving);
      expect(moving.nodeLayer.attributes.transform).toBe("matrix(1 0 0 1 45 10)");
      expect(moving.debugLayer.attributes.transform).toBe(moving.nodeLayer.attributes.transform);
      expect(overlay.fieldLayer.attributes.transform).toBe(moving.nodeLayer.attributes.transform);
      if(text)expect(moving.nodeLayer.children[0].textContent).toBe("hello");
      view.onPointerEnd(event(122.75,82.5,"pointerup"));
      expect(rebuilds).toBe(1);expect(computations).toBe(1);expect(renders).toBe(1);expect(frames.size).toBe(0);
      expect(document.getNode("field").bbox.minX).toBe(92.75);expect(document.getNode("field").bbox.minY).toBe(72.5);
      expect(view.engine.history.undoCount).toBe(1);expect(view.renderedNodes.get("stationary")).toBe(stationary);
      expect(moving.nodeLayer.attributes.transform).toBeUndefined();expect(view.toolHost.transformPreview).toBeNull();
    }
  });

  test("cancel and an identity release leave geometry, VDB, grid and SVG identities intact", () => {
    for(const finish of ["cancel","identity"]){
      const {view,event,tick}=harness();addField(view,"field",40);view.renderAll();
      const document=view.engine.document,nodes=document.nodes,node=nodes[0],vdb=node.vdb,rendered=view.renderedNodes.get("field"),before=view.getViewData();
      let rebuilds=0;const rebuild=document.rebuildIndexesAndGrid.bind(document);
      document.rebuildIndexesAndGrid=()=>{rebuilds++;return rebuild();};
      view.activateTool("transform");view.onPointerDown(event(70,60,"pointerdown"));view.onPointerMove(event(120,90));tick();
      if(finish==="cancel")view.onPointerEnd(event(120,90,"pointercancel"));
      else view.onPointerEnd(event(70,60,"pointerup"));
      expect(rebuilds).toBe(0);expect(document.nodes).toBe(nodes);expect(node.vdb).toBe(vdb);
      expect(view.getViewData()).toBe(before);expect(view.renderedNodes.get("field")).toBe(rendered);
      expect(rendered.nodeLayer.attributes.transform).toBeUndefined();expect(rendered.debugLayer.attributes.transform).toBeUndefined();
      expect(view.engine.history.undoCount).toBe(0);expect(view.toolHost.selectedIds).toEqual(["field"]);
    }
  });

  test("a binding spanning moving and stationary fields keeps one live backdrop through preview, cancel and commit", () => {
    for(const finish of ["cancel","commit"]) {
      const {view,event,tick}=harness();addField(view,"field",40);addField(view,"stationary",300);
      view.engine.tags.add(["field-ink","stationary-ink"],"#spanning");view.renderAll();view.saveNow=()=>{};
      const path=()=>view.tagBackdrops.children[0].attributes.d,initial=path(),before=view.getViewData();
      expect(path().match(/M/g)).toHaveLength(1);
      view.activateTool("transform");view.onPointerDown(event(70,60,"pointerdown"));view.onPointerMove(event(170,90));tick();
      expect(path()).not.toBe(initial);expect(path()).toStartWith("M140 46");expect(path().match(/M/g)).toHaveLength(1);
      expect(view.getViewData()).toBe(before);
      view.onPointerEnd(event(170,90,finish==="cancel"?"pointercancel":"pointerup"));
      expect(path()).toStartWith(finish==="cancel"?"M40 46":"M140 46");
      expect(view.engine.history.undoCount).toBe(finish==="cancel"?1:2);
      expect(view.engine.tags.all).toHaveLength(1);
    }
  });

  test("partial enclosure uses temporary stroke layers, freezes ownership, and never splits the live document during preview", () => {
    for(const finish of ["cancel","identity","commit"]){
      const {view,event,tick}=harness(),{createStroke,bboxOfStrokes}=require("../engine/geometry");
      const strokes=[createStroke([{x:20,y:20},{x:40,y:35}],{id:"inside"}),createStroke([{x:150,y:20},{x:170,y:35}],{id:"outside"})];
      view.engine.document.addNode({id:"word",kind:"text",strokes,bbox:bboxOfStrokes(strokes),recognizedText:"word",renderMode:"text"});
      const box=createStroke([{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100},{x:0,y:0}],{id:"box-ink"});box.primitive="rectangle";box.barrier=true;
      view.engine.document.addNode({id:"box",kind:"shape",primitive:"rectangle",barrier:true,strokes:[box],bbox:box.bbox});
      addField(view,"stationary",400);view.engine.document.rebuildIndexesAndGrid();view.renderAll();
      const document=view.engine.document,nodes=document.nodes,before=view.getViewData(),source=view.renderedNodes.get("word"),stationary=view.renderedNodes.get("stationary");
      const pathEntries=[...view.pathCache],vdbs=nodes.map(node=>node.vdb);
      let rebuilds=0,computations=0;const rebuild=document.rebuildIndexesAndGrid.bind(document),compute=document.computeNodeCells.bind(document);
      document.rebuildIndexesAndGrid=()=>{rebuilds++;return rebuild();};document.computeNodeCells=(...args)=>{computations++;return compute(...args);};
      view.saveNow=()=>{};view.activateTool("transform");view.onPointerDown(event(50,0,"pointerdown"));
      const preview=view.toolHost.transformPreview,startComputations=computations;
      expect(preview.temporary).toHaveLength(4);expect(source.nodeLayer.style.visibility).toBe("hidden");
      expect(preview.nodes.flatMap(node=>node.strokes.map(stroke=>stroke.id)).sort()).toEqual(["box-ink","inside"]);
      expect(view.nodeGroup.children.indexOf(preview.temporary[0])).toBeLessThan(view.nodeGroup.children.indexOf(source.nodeLayer));
      for(let i=1;i<=10;i++){view.onPointerMove(event(50+i*13,i*.3));tick();}
      expect(computations).toBe(startComputations);expect(rebuilds).toBe(0);expect(document.nodes).toBe(nodes);
      expect(nodes.map(node=>node.vdb)).toEqual(vdbs);expect(view.getViewData()).toBe(before);expect([...view.pathCache]).toEqual(pathEntries);
      expect(view.renderedNodes.get("stationary")).toBe(stationary);
      if(finish==="cancel")view.onPointerEnd(event(180,3,"pointercancel"));
      else view.onPointerEnd(event(finish==="identity"?50:180,0,"pointerup"));
      expect(preview.temporary.every(layer=>!layer.parentNode)).toBe(true);expect(source.nodeLayer.style.visibility).toBe("");
      expect(view.strokePaths.get("stationary-ink")).toBe(pathEntries.find(([id])=>id==="stationary-ink")[1].path);
      expect(view.nodeGroup.children).toHaveLength(finish==="commit"?4:3);
      if(finish==="commit"){
        expect(rebuilds).toBe(1);expect(view.engine.history.undoCount).toBe(1);
        expect(view.engine.getContentStrokes().find(stroke=>stroke.id==="inside").bbox.minX).toBe(150);
        expect(view.engine.getContentStrokes().find(stroke=>stroke.id==="outside").bbox.minX).toBe(150);
        expect(document.separations).toHaveLength(1);
      }else{
        expect(rebuilds).toBe(0);expect(view.getViewData()).toBe(before);expect(document.nodes).toBe(nodes);
        expect(view.renderedNodes.get("word")).toBe(source);expect(view.engine.history.undoCount).toBe(0);
        expect(view.toolHost.selectedIds).toEqual(["box"]);
      }
    }
  });

  test("partial tagged handwriting compensates width on detached paths while its container scales", () => {
    const { view, event, tick } = harness(), { createStroke, bboxOfStrokes } = require("../engine/geometry");
    const strokes = [createStroke([{ x: 20, y: 20 }, { x: 40, y: 35 }], { id: "inside" }), createStroke([{ x: 150, y: 20 }, { x: 170, y: 35 }], { id: "outside" })];
    view.engine.document.addNode({ id: "word", kind: "text", strokes, bbox: bboxOfStrokes(strokes) });
    const box = createStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 0, y: 0 }], { id: "box-ink" }); box.primitive = "rectangle"; box.barrier = true;
    view.engine.document.addNode({ id: "box", kind: "shape", primitive: "rectangle", barrier: true, strokes: [box], bbox: box.bbox });
    view.engine.widths.set(["inside"], 100); view.engine.tags.add(["inside"], "#scaled"); view.engine.document.rebuildIndexesAndGrid(); view.renderAll(); view.saveNow = () => {};
    view.activateTool("transform"); view.onPointerDown(event(50, 0, "pointerdown")); view.onPointerEnd(event(50, 0, "pointerup"));
    view.onPointerDown(event(100, 100, "pointerdown")); view.onPointerMove(event(200, 200)); tick();
    const path = view.toolHost.transformPreview.widthPaths.find(item => item.width === 4).path;
    expect(path.classList.contains("graphite-stroke-tag")).toBe(true); expect(path.style["--graphite-stroke-width"]).toBe("2");
    view.onPointerEnd(event(200, 200, "pointerup")); expect(view.strokePaths.get("inside").style["--graphite-stroke-width"]).toBe("4");
    expect(view.engine.widths.resolve(["inside"])[0].bbox.minX).toBe(40); expect(view.engine.widths.resolve(["outside"])[0].bbox.minX).toBe(150);
  });

  test("local edits retain stationary SVG layers and wet paths, invalidate bindings/text and preserve node order", () => {
    const {view}=harness();
    addField(view,"a",40);const b=addField(view,"b",240);
    b.targetNodeId="a";
    const wet=view.engine.document.createStroke([{x:500,y:20},{x:510,y:25}]);view.engine.document.addWetStroke(wet);
    view.renderAll();const first=view.renderedNodes.get("a"),second=view.renderedNodes.get("b"),wetPath=view.strokePaths.get(wet.id);
    view.renderAll();
    expect(view.renderedNodes.get("a")).toBe(first);expect(view.renderedNodes.get("b")).toBe(second);
    expect(view.strokePaths.get(wet.id)).toBe(wetPath);
    view.engine.tools.transformFields(["a"],{dx:30});view.renderAll();
    expect(view.renderedNodes.get("b").debugLayer).not.toBe(second.debugLayer);
    const unchanged=view.renderedNodes.get("b");
    view.engine.document.nodes.reverse();view.renderAll();
    expect(view.nodeGroup.children[0]).toBe(unchanged.nodeLayer);
    view.engine.document.setNodeText("b","hello");view.renderAll();
    expect(view.nodeGroup.children[0].children[0].textContent).toBe("hello");
    view.engine.document.clearNodeText("b");view.renderAll();
    expect(view.strokePaths.get("b-ink")).toBeDefined();
    view.engine.document.removeNode("a");view.renderAll();
    expect(view.nodeGroup.children).toHaveLength(1);expect(view.renderedNodes.has("a")).toBe(false);
    expect(view.strokePaths.get(wet.id)).toBe(wetPath);
  });

  test("cancel, capture loss, blur, Space, clear and close restore transform and discard queued frames", async () => {
    for (const end of ["pointercancel","lostpointercapture","Escape","blur","Space","clear","close"]) {
      const {view,event,tick,frames}=harness(); addField(view,"field",40);
      view.activateTool("transform"); view.onPointerDown(event(70,60,"pointerdown")); view.onPointerMove(event(110,80)); tick();
      expect(view.engine.document.getNode("field").bbox.minX).toBe(40);
      expect(view.toolHost.bbox.minX).toBe(80);
      view.onPointerMove(event(150,90));
      if(end==="Escape"||end==="Space") keyboard(view,end);
      else if(end==="blur") view.onWindowBlur();
      else if(end==="clear") view.clear();
      else if(end==="close") await view.onClose();
      else view.onPointerEnd(event(150,90,end));
      tick();
      expect(view.engine.document.getNode("field").bbox.minX).toBe(40);
      expect(view.engine.history.undoCount).toBe(0); expect(view.toolHost.busy).toBe(false);
      expect(frames.size).toBe(0);
    }
  });

  test("scissors are transient, paperclip renders a tether and pan retains priority", () => {
    const {view,event}=harness();
    addField(view,"a",40); addField(view,"b",350);
    view.activateTool("paperclip"); view.onPointerDown(event(65,60,"pointerdown")); view.onPointerMove(event(380,60));
    expect(view.toolGroup.children.some(child=>child.attributes.class?.includes("graphite-tool-gesture"))).toBe(true);
    view.onPointerEnd(event(380,60,"pointerup"));
    expect(view.engine.getNodes()).toHaveLength(1);
    expect(view.nodeGroup.children[0].children[0].attributes.class).toBe("graphite-field-join is-tether");
    view.activateTool("scissors"); view.onPointerDown(event(210,0,"pointerdown")); view.onPointerEnd(event(210,130,"pointerup"));
    expect(view.engine.getNodes()).toHaveLength(2);
    expect(view.toolGroup.children.some(child=>child.attributes.class?.includes("graphite-tool-gesture"))).toBe(false);
    expect(view.engine.getWetStrokes()).toHaveLength(0); expect(view.engine.document.barrierCells.size).toBe(0);
    view.activateTool("transform"); view.onPointerDown({...event(70,60,"pointerdown"),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    expect(view.panState).not.toBeNull(); expect(view.toolHost.busy).toBe(false);
  });

  test("background requests retain separations and cannot compile a live transform", async () => {
    const {view,event,tick}=harness(); addField(view,"word",10);
    for(let i=0;i<128;i++)view.engine.document.addWetStroke(require("../engine/geometry").createStroke([{x:500+i,y:10},{x:505+i,y:20}]));
    let state,resolve;
    view.plugin.getPluginDirectory=()=>".";
    view.backgroundEngine={cancel(){},run:(operation,options,input)=>{state=input;return new Promise(done=>{resolve=done;});}};
    view.engine.document.separations=[{id:"s",leftPartIds:["a"],rightPartIds:["b"]}];
    const pending=view.runBackground("compile"); expect(state.separations).toEqual(view.engine.document.separations);
    view.activateTool("transform");view.onPointerDown(event(40,60,"pointerdown"));view.onPointerMove(event(70,80));tick();
    resolve({changed:1});expect(await pending).toBeNull();
    await view.compileAndSave();expect(view.engine.getWetStrokes()).toHaveLength(128);
    keyboard(view,"Escape");keyboard(view,"Escape");expect(view.toolHost.mode).toBeNull();
  });

  test("Pie-menu release selects tools and the alternate pen without leaving ink or capture", () => {
    const {PIE_SECTORS}=require("../src/pie-menu");
    for(const [sectorId,toolId,penId,dx,dy,label] of [
      ["top","transform",null,0,-65,"Трансформация"],
      ["upper-right","scissors",null,56,-33,"Ножницы"],
      ["lower-right","paperclip",null,56,33,"Скрепка"],
      ["lower-left",null,"highlighter-pen",-56,33,"Текстовыделитель"],
      ["upper-left",null,"comment-pen",-56,-33,"Перо комментариев"],
      ["bottom","spacing",null,0,65,"Раздвинуть"]
    ]){
      const {view,event,attachPie,advance,tick,attachSpacingUI}=harness(),pie=attachPie();attachSpacingUI();
      view.toolHost.status();
      const pen=(x,y,type)=>({...event(x,y,type),pointerType:"pen",pressure:1});
      view.onPointerDown(pen(200,200,"pointerdown"));expect(pie.stateName).toBe("holding");
      advance(0);expect(pie.stateName).toBe("charging");tick(16);tick(32);
      expect(pie.isOpen).toBe(true);expect(view.pressMode).toBe("pie");
      const sector=PIE_SECTORS.find(sector=>sector.id===sectorId);
      expect(sector.toolId||null).toBe(toolId);expect(sector.penId||null).toBe(penId);expect(sector.label).toBe(label);
      const entry=pie.labelEls.get(sectorId);
      expect(entry.label.textContent).toBe(sector.shortLabel || label);
      expect(entry.item.getAttribute("aria-label")).toBe(label);
      view.onPointerMove(pen(200+dx,200+dy,"pointermove"));
      expect(pie.activeSector.id).toBe(sectorId);
      view.onPointerEnd(pen(200+dx,200+dy,"pointerup"));
      expect(view.lastPieSelection).toBe(sectorId);expect(view.toolHost.mode).toBe(toolId);
      expect(view.penId).toBe(penId||"primary-pen");expect(view.toolStatusEl.hidden).toBe(!toolId);
      expect(view.drawing).toBe(false);expect(view.svg.hasPointerCapture(1)).toBe(false);
      expect(view.engine.getContentStrokes()).toHaveLength(0);expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("the same lower-left Pie button alternates its label, color role and selected pen across repeated openings", () => {
    const {view,event,attachPie,advance,tick}=harness(),pie=attachPie();
    const pen=(x,y,type)=>({...event(x,y,type),pointerType:"pen",pressure:1});
    for(const [penId,label] of [["highlighter-pen","Маркер"],["primary-pen","Основная"],["highlighter-pen","Маркер"]]){
      view.onPointerDown(pen(200,200,"pointerdown"));advance(0);tick(16);tick(32);
      expect(pie.isOpen).toBe(true);
      const group=pie.sectorEls.get("lower-left"),entry=pie.labelEls.get("lower-left");
      expect(entry.label.textContent).toBe(label);
      expect(entry.iconId).toBe(penId === "primary-pen" ? "pen-line" : "highlighter");
      expect(group.getAttribute("data-pen")).toBe(penId);
      expect(pie.labelEls.get("upper-left").label.textContent).toBe("Коммент.");
      expect([...pie.sectorEls.values()].filter(sector=>sector.hasAttribute("data-pen"))).toHaveLength(2);
      view.onPointerMove(pen(144,233,"pointermove"));expect(pie.activeSector.penId).toBe(penId);
      view.onPointerEnd(pen(144,233,"pointerup"));expect(view.penId).toBe(penId);
      expect(view.toolHost.mode).toBeNull();expect(view.toolStatusEl.hidden).toBe(true);
      expect(view.drawing).toBe(false);expect(view.svg.hasPointerCapture(1)).toBe(false);
      expect(view.engine.getContentStrokes()).toHaveLength(0);expect(view.engine.history.undoCount).toBe(0);
      advance(220);
    }
  });

  const pieReleaseGraceMs = require("../src/pie-menu").PIE_RELEASE_GRACE_MS;

  function sectionHarness(mode = null, settings = {}) {
    const h = harness(), { view, event, attachPie, advance, tick } = h,
      pie = attachPie({ settings: { holdDelayMs: 0, fastMs: 20, ...settings } });
    view.leaf = {}; view.app = { workspace: { activeLeaf: view.leaf } };
    let time = 0;
    const pen = (x = 200, y = 200, type = "pointermove", extra = {}) => ({ ...event(x, y, type), pointerType: "pen",
      buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 1, timeStamp: ++time, target: view.svg, stopPropagation() {}, ...extra });
    const space = (extra = {}) => ({ code: "Space", key: " ", target: view.scrollEl, preventDefault() {}, stopPropagation() {}, ...extra });
    if (mode) view.activateTool(mode);
    const open = () => { view.onPointerDown(pen(200, 200, "pointerdown")); advance(0); tick(16); tick(32); expect(pie.isOpen).toBe(true); };
    const tap = () => { view.onKeyDown(space()); view.onKeyUp(space()); };
    open();
    return { ...h, pie, pen, space, open, tap };
  }

  test("Huion Fix is strictly opt-in and ordinary tip/button input keeps working at zero force", () => {
    const { normalizePieSettings, PIE_DEFAULTS } = require("../src/pie-menu");
    expect(PIE_DEFAULTS.huionFix).toBe(false);
    for (const value of [undefined, null, false, 0, 1, "true", "false", {}]) expect(normalizePieSettings({ huionFix: value }).huionFix).toBe(false);
    expect(normalizePieSettings({ huionFix: true }).huionFix).toBe(true);
    for (const huionFix of [false, true]) for (const source of ["space", "native", "mixed", "context"]) {
      const { view, pie, pen, space, advance } = sectionHarness(null, { huionFix });
      for (const section of ["settings", "tools"]) {
        view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { pressure: 0 }));
        if (source === "space" || source === "mixed") view.onKeyDown(space());
        if (source === "native" || source === "mixed") view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 3, pressure: 0 }));
        advance(900); expect(pie.isOpen).toBe(true); expect(pie.pendingRelease).toBeNull();
        if (source === "native" || source === "mixed") view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 1, pressure: 0 }));
        if (source === "space" || source === "mixed") view.onKeyUp(space());
        if (source === "context") view.onContextMenu(pen(200, 200, "contextmenu", { pointerId: 44, buttons: 0, pressure: 0 }));
        expect(pie.section).toBe(section); expect(view.panState).toBeNull(); expect(view.activePoints).toBeNull();
      }
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(pie.releaseGraceMs);
      expect(view.drawing).toBe(false); expect(view.engine.history.undoCount).toBe(0); pie.destroy();
    }
  });

  test("ordinary Pie confirms lift in 125ms even when a button release is missing", () => {
    for (const source of ["none", "space", "native", "mixed"]) {
      const { view, pie, pen, space, advance } = sectionHarness();
      let releases = 0; const onRelease = pie.onRelease; pie.onRelease = result => { releases++; onRelease(result); };
      expect(pie.settings.huionFix).toBe(false); expect(pie.releaseGraceMs).toBe(125);
      if (source === "space" || source === "mixed") view.onKeyDown(space());
      if (source === "native" || source === "mixed") view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 3 }));
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(124);
      expect(pie.isOpen).toBe(true); expect(view.drawing).toBe(false); expect(releases).toBe(0);
      advance(1);
      expect(pie.isOpen).toBe(false); expect(view.drawing).toBe(false); expect(pie.pendingRelease).toBeNull();
      expect(pie.sectionButton.isHeld).toBe(false); expect(releases).toBe(1);
      view.onKeyUp(space()); view.onPointerEnd(pen(200, 200, "pointerup", { button: 2 })); advance(6000);
      expect(releases).toBe(1); expect(view.panState).toBeNull(); expect(view.engine.history.undoCount).toBe(0); pie.destroy();
    }
  });

  test("empty Pie lift frees canvas input and starts fading synchronously in both modes, even with a lost button-up", () => {
    for (const huionFix of [false, true]) for (const source of ["none", "space", "native", "mixed"]) {
      const { view, pie, pen, space, advance } = sectionHarness(null, { huionFix }), suspended = [];
      view.canvasCursor = { hasRecentRawMotion: () => false, getPanAnchor: event => event, setSuspended: value => suspended.push(value) };
      const before = view.getViewData(); let timerStarts = 0, releases = 0;
      view.dirty = true; view.startTimer = () => timerStarts++;
      for (const name of ["renderAll", "syncWetPaths", "renderWetVdbPreview"]) view[name] = () => { throw new Error(`Empty Pie release must not ${name}`); };
      view.engine.document.getWetVdbPreview = () => { throw new Error("Empty Pie release must not build a document preview"); };
      const onRelease = pie.onRelease; pie.onRelease = result => { releases++; onRelease(result); };
      if (source === "space" || source === "mixed") view.onKeyDown(space());
      if (source === "native" || source === "mixed") view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 3 }));
      view.onPointerEnd(pen(200, 200, "pointerup"));
      expect(view.drawing).toBe(false); expect(view.pressMode).toBeNull(); expect(view.activePointerId).toBeNull();
      expect(view.activePoints).toBeNull(); expect(view.svg.hasPointerCapture(1)).toBe(false);
      expect(view.svg.classList.contains("is-pie")).toBe(false); expect(view.scrollEl.classList.contains("is-pie")).toBe(false);
      expect(suspended).toEqual([false]); expect(pie.isActive).toBe(false); expect(pie.pendingRelease.passive).toBe(true);
      expect(pie.menuEl.classList.contains("is-open")).toBe(false); expect(pie.menuEl.classList.contains("is-closing")).toBe(true);
      expect(timerStarts).toBe(1); expect(releases).toBe(0);
      const deadline = huionFix ? source === "space" || source === "mixed" ? 800 : 400 : 125;
      advance(deadline - 1); expect(pie.pendingRelease).not.toBeNull(); expect(view.drawing).toBe(false);
      advance(1); expect(pie.pendingRelease).toBeNull(); expect(pie.releaseTimer).toBeNull(); expect(pie.sectionButton.isHeld).toBe(false);
      expect(releases).toBe(1); expect(timerStarts).toBe(1); expect(suspended).toEqual([false]);
      view.onKeyUp(space()); view.onPointerEnd(pen(200, 200, "pointerup", { button: 2 })); advance(1000);
      expect(releases).toBe(1); expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(0);
      expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull(); pie.destroy();
    }
  });

  test("a passive empty Pie release never blocks a new independent pen stroke or clears its capture later", () => {
    for (const huionFix of [false, true]) for (const pointerId of [1, 7]) {
      const { view, pie, pen, advance } = sectionHarness(null, { huionFix });
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(20);
      view.onPointerDown(pen(500, 400, "pointerdown", { pointerId, pressure: 0 }));
      expect(pie.pendingRelease).toBeNull(); expect(pie.releaseTimer).toBeNull(); expect(view.pressMode).toBe("ink");
      expect(view.drawing).toBe(true); expect(view.activePointerId).toBe(pointerId); expect(view.svg.hasPointerCapture(pointerId)).toBe(true);
      const points = view.activePoints;
      advance(1000); expect(view.activePoints).toBe(points); expect(view.drawing).toBe(true); expect(view.svg.hasPointerCapture(pointerId)).toBe(true);
      expect(view.toolHost.mode).toBeNull(); expect(view.engine.history.undoCount).toBe(0);
      view.onPointerMove(pen(540, 420, "pointermove", { pointerId, pressure: 0 }));
      view.onPointerEnd(pen(560, 430, "pointerup", { pointerId }));
      expect(view.engine.getWetStrokes()).toHaveLength(1); expect(view.engine.history.undoCount).toBe(1); pie.destroy();
    }
  });

  test("empty Pie releases keep document recognition outside recovery while autosave resumes and recontact cancels stale work", () => {
    for (const huionFix of [false, true]) for (const recontact of [false, true]) {
      const { view, pie, pen, space, advance } = sectionHarness(null, { huionFix });
      const prototype = Object.getPrototypeOf(view), previews = [];
      for (const key of ["timerEl", "timerRing", "timerText"]) view[key] = new Element();
      view.startTimer = prototype.startTimer.bind(view); view.cancelTimer = prototype.cancelTimer.bind(view);
      view.prepareVdbPreview = options => previews.push(options); view.dirty = true;
      view.onKeyDown(space()); view.onPointerEnd(pen(200, 200, "pointerup"));
      expect(view.drawing).toBe(false); expect(view.saveTimeout).not.toBeNull();
      const bound = huionFix ? 800 : 125;
      advance(bound - 1); expect(previews).toEqual([]); expect(pie.pendingRelease).not.toBeNull();
      if (recontact) {
        view.onPointerRawUpdate(pen(201, 200, "pointerrawupdate", { pressure: 0 }));
        expect(pie.pendingRelease).toBeNull(); expect(view.drawing).toBe(true); expect(view.saveTimeout).toBeNull();
        advance(2000); expect(previews).toEqual([]);
      } else {
        advance(1); expect(pie.pendingRelease).toBeNull(); expect(previews).toEqual([]);
        advance(649); expect(previews).toEqual([]); advance(1); expect(previews).toEqual([{ symbols: false }]);
        expect(view.saveTimeout).not.toBeNull(); expect(view.drawing).toBe(false);
      }
      view.onKeyUp(space()); view.cancelTimer(); view.abortActiveStroke(); pie.destroy();
    }
  });

  test("passive Pie recovery reacquires tip/capture without entry layout, ink or Undo in either mode", () => {
    for (const huionFix of [false, true]) for (const source of ["space", "native", "mixed"]) {
      for (const stream of ["pointerdown", "pointermove", "pointerrawupdate"]) {
        const { view, pie, pen, space, advance } = sectionHarness(null, { huionFix }), suspended = [];
        view.canvasCursor = { hasRecentRawMotion: () => false, setSuspended: value => suspended.push(value) };
        const center = pie.menuCenter, pointer = pie.pointerEl, before = view.getViewData();
        Object.defineProperty(pie.menuEl, "offsetWidth", { get() { throw new Error("Recovery must not force entry layout"); } });
        if (source !== "native") view.onKeyDown(space());
        if (source !== "space") view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 3, pressure: 0 }));
        view.onPointerEnd(pen(200, 200, "pointerup"));
        expect(view.drawing).toBe(false); expect(pie.isActive).toBe(false);
        advance(huionFix ? 350 : 124);
        const contact = pen(201, 200, stream, { pressure: 0, button: stream === "pointerdown" ? 0 : -1, buttons: source === "space" ? 1 : 3 });
        view[stream === "pointerdown" ? "onPointerDown" : stream === "pointermove" ? "onPointerMove" : "onPointerRawUpdate"](contact);
        expect(pie.pendingRelease).toBeNull(); expect(pie.releaseTimer).toBeNull(); expect(pie.isActive).toBe(true);
        expect(pie.menuEl.classList.contains("is-open")).toBe(true); expect(pie.menuEl.classList.contains("is-closing")).toBe(false);
        expect(view.drawing).toBe(true); expect(view.pressMode).toBe("pie"); expect(view.svg.hasPointerCapture(1)).toBe(true);
        expect(view.activePoints).toBeNull(); expect(pie.menuCenter).toBe(center); expect(pie.pointerEl).toBe(pointer); expect(suspended).toEqual([false, true]);
        if (source !== "space") view.onPointerRawUpdate(pen(201, 200, "pointerrawupdate", { button: 2, buttons: 1, pressure: 0 }));
        if (source !== "native") view.onKeyUp(space());
        advance(900); expect(pie.section).toBe("settings"); expect(pie.isOpen).toBe(true); expect(view.drawing).toBe(true);
        expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(0); view.abortActiveStroke(); pie.destroy();
      }
    }
  });

  test("independent UI, navigation and cancellation retire empty Pie recovery without a late action or held button", () => {
    for (const huionFix of [false, true]) for (const finish of ["hud", "mouse", "wheel", "Escape", "typing", "modified-space", "input", "pointercancel", "blur", "mode-change", "destroy"]) {
      const { view, pie, pen, space, advance } = sectionHarness(null, { huionFix });
      let releases = 0; const onRelease = pie.onRelease; pie.onRelease = result => { releases++; onRelease(result); };
      view.onKeyDown(space()); view.onPointerEnd(pen(200, 200, "pointerup"));
      if (finish === "hud") view.onHudPointerDown(pen(200, 200, "pointerdown"));
      else if (finish === "mouse") view.onPointerDown(pen(500, 400, "pointerdown", { pointerType: "mouse", pointerId: 9, pressure: 0 }));
      else if (finish === "wheel") view.onWheel({ defaultPrevented: true });
      else if (finish === "Escape" || finish === "typing") view.onKeyDown({ code: finish === "Escape" ? "Escape" : "KeyA", preventDefault() {}, stopPropagation() {} });
      else if (finish === "modified-space") view.onKeyDown(space({ shiftKey: true }));
      else if (finish === "input") view.onKeyDown(space({ target: { tagName: "INPUT" } }));
      else if (finish === "pointercancel") view.onPointerEnd(pen(200, 200, "pointercancel", { buttons: 0, pressure: 0 }));
      else if (finish === "blur") view.onWindowBlur();
      else if (finish === "mode-change") pie.setSettings({ ...pie.settings, huionFix: !huionFix });
      else pie.destroy();
      expect(pie.pendingRelease, `${huionFix}:${finish}`).toBeNull(); expect(pie.releaseTimer).toBeNull(); expect(pie.sectionButton.isHeld).toBe(false);
      expect(pie.isOpen).toBe(false); expect(view.drawing).toBe(finish === "mouse"); expect(view.panState).toBeNull();
      view.onKeyUp(space()); advance(1000); expect(releases).toBe(finish === "mode-change" ? 1 : 0);
      expect(view.lastPieSelection).toBeUndefined(); expect(view.engine.history.undoCount).toBe(0);
      if (finish === "mouse") { expect(view.drawing).toBe(true); expect(view.activePointerId).toBe(9); expect(view.svg.hasPointerCapture(9)).toBe(true); view.abortActiveStroke(); }
      pie.destroy();
    }
  });

  test("ordinary Pie never stitches lift, delayed Space and a renewed contact into a page gesture", () => {
    for (const keyUpFirst of [false, true]) for (const changedId of [false, true]) {
      const { view, pie, pen, space, advance } = sectionHarness();
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(29);
      view.onKeyDown(space()); if (keyUpFirst) view.onKeyUp(space());
      advance(55);
      view.onPointerDown(pen(200, 200, "pointerdown", { pointerId: changedId ? 7 : 1, pressure: 0 }));
      advance(41);
      expect(pie.isOpen).toBe(false); expect(pie.pendingRelease).toBeNull(); expect(pie.section).toBe("tools");
      expect(view.pressMode).not.toBe("pie"); expect(view.spaceHeld).toBe(false); expect(view.panState).toBeNull();
      view.onKeyUp(space()); view.abortActiveStroke(); pie.destroy(); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("ordinary Pie only tolerates a 125ms same-pointer gap with an already associated button", () => {
    for (const source of ["space", "native"]) for (const gap of [124, 126]) {
      const { view, pie, pen, space, advance } = sectionHarness();
      if (source === "space") view.onKeyDown(space());
      else view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 3 }));
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(gap);
      if (gap > 125) {
        if (source === "space") view.onKeyUp(space());
        else view.onPointerEnd(pen(200, 200, "pointerup", { button: 2 }));
      }
      view.onPointerDown(pen(201, 200, "pointerdown", { pressure: 0 }));
      if (gap < 125) {
        if (source === "space") view.onKeyUp(space());
        else view.onPointerRawUpdate(pen(201, 200, "pointerrawupdate", { button: 2, buttons: 1 }));
      }
      expect(pie.isOpen).toBe(gap < 125);
      expect(pie.section).toBe(gap < 125 ? "settings" : "tools");
      expect(view.panState).toBeNull(); expect(view.engine.history.undoCount).toBe(0); view.abortActiveStroke(); pie.destroy();
    }
  });

  test("changing Huion Fix retires a pending release without applying old taps or leaving a timer", () => {
    for (const huionFix of [false, true]) {
      const { view, pie, pen, space, advance, tap } = sectionHarness(null, { huionFix });
      tap(); const center = pie.menuCenter, pointer = pie.pointerEl;
      pie.setSettings({ ...pie.settings, huionFix: !huionFix });
      expect(pie.isOpen).toBe(true); expect(pie.section).toBe("settings"); expect(pie.menuCenter).toBe(center); expect(pie.pointerEl).toBe(pointer);
      view.onPointerMove(pen(200, 135)); view.onPointerEnd(pen(200, 135, "pointerup"));
      view.onKeyDown(space()); view.onKeyUp(space());
      pie.setSettings({ ...pie.settings, huionFix });
      expect(pie.isOpen).toBe(false); expect(pie.pendingRelease).toBeNull(); expect(pie.releaseTimer).toBeNull();
      expect(view.drawing).toBe(false); expect(view.toolHost.mode).toBeNull(); expect(pie.section).toBe("settings");
      advance(6000); expect(view.engine.history.undoCount).toBe(0); expect(view.activePoints).toBeNull(); pie.destroy();
    }
  });

  function resetHarness(section = "tools", settings = { width: 4, smoothing: 75, color: { kind: "theme", role: "blue" }, penType: "handwriting" }) {
    const h = sectionHarness(); h.attachColors();
    const { view, pie } = h, writes = [];
    const { normalizePenSettings } = require("../src/pen-settings");
    view.plugin.penSettings = normalizePenSettings(settings);
    view.plugin.updatePenSettings = async partial => {
      writes.push(partial); view.plugin.penSettings = normalizePenSettings({ ...view.plugin.penSettings, ...partial }); view.refreshPenSettings();
    };
    view.createSmoothingPanel(); view.abortActiveStroke(); h.open();
    if (section === "settings") h.tap();
    const point = (id, radius = (pie.geometry.resetInnerRadius + 12) * pie.geometry.scale, delta = 0) => {
      const angle = (pie.resetBadgeEls.get(id).target.angle + delta) * Math.PI / 180;
      return [pie.menuCenter.x + Math.cos(angle) * radius, pie.menuCenter.y + Math.sin(angle) * radius];
    };
    const move = (id, radius, delta) => view.onPointerMove(h.pen(...point(id, radius, delta)));
    const release = (id, radius) => { view.onPointerEnd(h.pen(...point(id, radius), "pointerup")); h.advance(pieReleaseGraceMs); };
    const pointer = () => {
      const [x, y] = pie.pointerEl.getAttribute("transform").slice("translate(".length, -1).split(/\s+/).map(Number);
      return { x, y, radius: Math.hypot(x, y) };
    };
    const cleanup = () => { view.smoothingPanel.destroy(); pie.destroy(); };
    return { ...h, writes, point, move, release, pointer, cleanup };
  }

  test("neutral reset gaps and unhovered badges dismiss Pie and its preview immediately without applying an action", () => {
    for (const huionFix of [false, true]) for (const section of ["tools", "settings"]) for (const ending of ["gap", "unhovered-badge"]) {
      const h = resetHarness(section), { view, pie } = h;
      pie.setSettings({ ...pie.settings, huionFix });
      const before = { ...view.plugin.penSettings };
      h.move("width", 65); if (section === "settings") expect(view.smoothingPanel.state).toBe("preview");
      const radius = ending === "gap" ? (pie.geometry.outerRadius + pie.geometry.resetInnerRadius) / 2 * pie.geometry.scale
        : (pie.geometry.resetInnerRadius + 12) * pie.geometry.scale;
      view.onPointerEnd(h.pen(...h.point("width", radius), "pointerup"));
      expect(pie.pendingRelease.passive).toBe(true); expect(pie.isActive).toBe(false); expect(view.drawing).toBe(false);
      expect(view.smoothingPanel.state).toBe("hidden"); expect(view.svg.hasPointerCapture(1)).toBe(false);
      h.advance(1000); expect(h.writes).toEqual([]); expect(view.plugin.penSettings).toEqual(before);
      expect(view.toolHost.mode).toBeNull(); expect(view.lastPieSelection).toBeUndefined(); expect(view.engine.history.undoCount).toBe(0); h.cleanup();
    }
  });

  test("Pie reset badges appear only for normalized non-default fields on both pages", () => {
    const cases = [
      [undefined, []], [{}, []], [{ width: 2.1, smoothing: Infinity, color: "invalid", penType: "handwriting" }, []],
      [{ width: .5 }, ["width"]], [{ smoothing: 0 }, ["smoothing"]], [{ color: "#AABBCC" }, ["color"]],
      [{ color: { kind: "theme", role: "text" } }, ["color"]],
      [{ width: 6, smoothing: 100, color: { kind: "theme", role: "blue" } }, ["width", "smoothing", "color"]]
    ];
    for (const section of ["tools", "settings"]) for (const [settings, expected] of cases) {
      const h = resetHarness(section, settings || {}), { pie } = h;
      expect([...pie.resetBadgeEls.values()].filter(badge => badge.available).map(badge => badge.target.resetId)).toEqual(expected);
      expect(pie.resetBadgeEls.size).toBe(3); expect(pie.sectorEls.size).toBe(6);
      for (const [id, badge] of pie.resetBadgeEls) {
        expect(badge.group.style.display).toBe(expected.includes(id) ? "" : "none");
        expect(badge.group.getAttribute("aria-hidden")).toBe(String(!expected.includes(id)));
        const numbers = path => path.match(/-?\d*\.?\d+(?:e[+-]?\d+)?/gi).map(Number);
        const selector = numbers(pie.sectorEls.get(badge.target.sectorId).firstChild.getAttribute("d"));
        for (const path of [badge.target.compactPath, badge.target.expandedPath]) {
          const reset = numbers(path);
          for (const offset of [0, 2, 9, 11]) {
            expect(Math.atan2(reset[offset + 1], reset[offset])).toBeCloseTo(Math.atan2(selector[offset + 1], selector[offset]), 8);
          }
        }
      }
      const geometry = [...pie.sectorEls.values()].map(group => group.children[0].getAttribute("d"));
      h.view.plugin.penSettings = { width: 5, smoothing: 25, color: "#112233" }; pie.refreshPenSettings();
      expect([...pie.sectorEls.values()].map(group => group.children[0].getAttribute("d"))).toEqual(geometry);
      const badge = pie.resetBadgeEls.get("color"), shape = badge.shape;
      h.view.plugin.penSettings.color = { kind: "theme", role: "blue" }; pie.refreshPenSettings();
      h.view.plugin.penSettings.color = { kind: "theme", role: "blue" }; pie.refreshPenSettings();
      expect(badge.shape).toBe(shape); expect(badge.available).toBe(true); h.cleanup();
    }
  });

  test("only release on a hovered reset badge saves its field, without selecting a tool or pinning a panel", () => {
    const { PEN_DEFAULTS } = require("../src/pen-settings");
    for (const section of ["tools", "settings"]) for (const id of ["width", "smoothing", "color"]) {
      const h = resetHarness(section), { pie, view } = h;
      const original = { ...view.plugin.penSettings }, data = view.getViewData(), configuration = { ...view.engine.options };
      const badge = pie.resetBadgeEls.get(id), compact = badge.shape.getAttribute("d");
      h.move(id, 65); expect(pie.activeReset).toBeNull();
      if (section === "settings") expect(view.smoothingPanel.state).toBe("preview");
      h.move(id);
      expect(pie.activeSector).toBeNull(); expect(pie.activeReset.resetId).toBe(id);
      expect([...pie.sectorEls.values()].every(group => !group.classList.contains("is-active"))).toBe(true);
      expect(badge.group.classList.contains("is-active")).toBe(true); expect(badge.shape.getAttribute("d")).not.toBe(compact);
      expect(view.smoothingPanel.state).toBe("hidden"); expect(h.writes).toEqual([]);
      h.move(id, 162); expect(pie.activeReset.resetId).toBe(id); expect(h.writes).toEqual([]);
      h.release(id, 162);
      expect(h.writes).toEqual([{ [id]: PEN_DEFAULTS[id] }]);
      expect(view.plugin.penSettings).toEqual({ ...original, [id]: PEN_DEFAULTS[id] });
      expect(view.smoothingPanel.state).toBe("hidden"); expect(view.toolHost.mode).toBeNull(); expect(view.lastPieSelection).toBeUndefined();
      expect(view.penId).toBe("primary-pen"); expect(view.getViewData()).toBe(data); expect(view.engine.options).toEqual(configuration);
      expect(view.engine.history.undoCount).toBe(0); expect(view.svg.hasPointerCapture(1)).toBe(false);
      expect(pie.resetBadgeEls.get(id).available).toBe(false); h.cleanup();
    }
  });

  test("returning from a reset badge to its original sector cancels reset and preserves the usual action", () => {
    for (const section of ["tools", "settings"]) for (const [id, toolId] of [["width", "transform"], ["smoothing", "scissors"], ["color", "paperclip"]]) {
      const h = resetHarness(section), { pie, view } = h, badge = pie.resetBadgeEls.get(id);
      h.move(id); h.move(id, 65);
      expect(pie.activeReset).toBeNull(); expect(badge.group.classList.contains("is-active")).toBe(false);
      expect(badge.shape.getAttribute("d")).toBe(badge.target.compactPath);
      h.release(id, 65); expect(h.writes).toEqual([]);
      if (section === "settings") { expect(view.smoothingPanel.pinned).toBe(true); expect(view.smoothingPanel.settingId).toBe(id); expect(view.toolHost.mode).toBeNull(); }
      else { expect(view.toolHost.mode).toBe(toolId); expect(view.smoothingPanel.state).toBe("hidden"); }
      h.cleanup();
    }
  });

  test("reset outer walls hold the hovered target and cursor when the pen moves beyond the badge", () => {
    const { PEN_DEFAULTS } = require("../src/pen-settings");
    for (const section of ["tools", "settings"]) for (const stream of ["pointermove", "pointerrawupdate"]) for (const id of ["width", "smoothing", "color"]) {
      const h = resetHarness(section), { pie, view } = h;
      const move = radius => view[stream === "pointerrawupdate" ? "onPointerRawUpdate" : "onPointerMove"](h.pen(...h.point(id, radius), stream));
      move(126); move(162); const wall = h.pointer();
      expect(wall.radius).toBeGreaterThan(120);
      for (let radius = 163; radius <= 300; radius++) {
        move(radius);
        expect(pie.activeReset?.resetId).toBe(id); expect(pie.activeSector).toBeNull();
        expect(h.pointer().x).toBeCloseTo(wall.x, 6); expect(h.pointer().y).toBeCloseTo(wall.y, 6);
        expect(pie.resetBadgeEls.get(id).group.classList.contains("is-active")).toBe(true);
      }
      move(600); expect(h.pointer().radius).toBeCloseTo(wall.radius, 6); expect(h.writes).toEqual([]);
      h.release(id, 600); expect(h.writes).toEqual([{ [id]: PEN_DEFAULTS[id] }]); h.cleanup();
    }
  });

  test("radial motion between a selector and its reset stays continuous in both directions", () => {
    for (const section of ["tools", "settings"]) for (const stream of ["pointermove", "pointerrawupdate"]) for (const id of ["width", "smoothing", "color"]) {
      const h = resetHarness(section), { pie, view } = h;
      const move = radius => view[stream === "pointerrawupdate" ? "onPointerRawUpdate" : "onPointerMove"](h.pen(...h.point(id, radius), stream));
      move(78);
      for (const direction of [1, -1]) {
        let previous = h.pointer();
        for (let step = 1; step <= 208; step++) {
          move(direction === 1 ? 78 + step / 4 : 130 - step / 4);
          const current = h.pointer();
          expect(Math.hypot(current.x - previous.x, current.y - previous.y)).toBeLessThan(.26);
          expect((current.radius - previous.radius) * direction).toBeGreaterThanOrEqual(-1e-8);
          previous = current;
        }
        if (direction === 1) expect(pie.activeReset?.resetId).toBe(id);
        else expect(pie.activeSector?.settingId || pie.activeSector?.toolId).toBe(section === "settings" ? id : { width: "transform", smoothing: "scissors", color: "paperclip" }[id]);
      }
      expect(h.writes).toEqual([]); h.cleanup();
    }
  });

  test("first hovering a compact reset near its rim does not move the cursor outwards", () => {
    for (const section of ["tools", "settings"]) for (const stream of ["pointermove", "pointerrawupdate"]) for (const direction of [-1, 1]) {
      const h = resetHarness(section, { smoothing: 75 }), { pie, view } = h;
      const radius = pie.geometry.resetCompactRadius * pie.geometry.scale - .5;
      const move = delta => view[stream === "pointerrawupdate" ? "onPointerRawUpdate" : "onPointerMove"](h.pen(...h.point("smoothing", radius, delta * direction), stream));
      move(60); let previous = h.pointer();
      for (let step = 1; step <= 480; step++) {
        move(60 - step / 8); const current = h.pointer();
        expect(Math.hypot(current.x - previous.x, current.y - previous.y)).toBeLessThan(.8);
        previous = current;
      }
      expect(pie.activeReset?.resetId).toBe("smoothing");
      expect(h.pointer().radius * pie.geometry.scale).toBeCloseTo(radius, 6); expect(h.writes).toEqual([]); h.cleanup();
    }
  });

  test("moving inward through a reset bevel does not switch cursor envelopes above the base wall", () => {
    for (const section of ["tools", "settings"]) for (const stream of ["pointermove", "pointerrawupdate"]) for (const delta of [-40, 40]) {
      const h = resetHarness(section, { smoothing: 75 }), { pie, view } = h;
      const move = radius => view[stream === "pointerrawupdate" ? "onPointerRawUpdate" : "onPointerMove"](h.pen(...h.point("smoothing", radius, delta), stream));
      h.move("smoothing"); move(160); let previous = h.pointer();
      for (let step = 1; step <= 340; step++) {
        move(160 - step / 4); const current = h.pointer();
        expect(Math.hypot(current.x - previous.x, current.y - previous.y)).toBeLessThan(.26);
        expect(current.radius).toBeLessThanOrEqual(previous.radius + 1e-8); previous = current;
      }
      expect(pie.resetNavigation).toBe(false); expect(pie.activeReset).toBeNull(); expect(h.writes).toEqual([]); h.cleanup();
    }
  });

  test("invisible bevels guide the outer reset cursor to neighboring selectors without resets and back", () => {
    for (const section of ["tools", "settings"]) for (const stream of ["pointermove", "pointerrawupdate"]) {
      for (const [id, value] of [["width", 4], ["smoothing", 75], ["color", "#123456"]]) for (const direction of [1, -1]) {
        const h = resetHarness(section, { [id]: value }), { pie, view } = h;
        const move = delta => view[stream === "pointerrawupdate" ? "onPointerRawUpdate" : "onPointerMove"](h.pen(...h.point(id, 600, delta * direction), stream));
        h.move(id); move(0);
        const outer = h.pointer().radius, path = [h.pointer()];
        move(30); const start = h.pointer(); move(60); const end = h.pointer(); move(0);
        expect(outer).toBeGreaterThan(120);
        for (let delta = 1; delta <= 60; delta++) {
          move(delta); const current = h.pointer(), previous = path.at(-1);
          expect(Math.hypot(current.x - previous.x, current.y - previous.y)).toBeLessThan(5);
          expect(current.radius).toBeLessThanOrEqual(previous.radius + 1e-8);
          if (delta <= 30) expect(current.radius).toBeCloseTo(outer, 6);
          if (delta === 40) { expect(current.radius).toBeGreaterThan(85); expect(current.radius).toBeLessThan(outer - 10); }
          if (delta > 30 && delta < 60) {
            const lineDistance = Math.abs((end.x - start.x) * (current.y - start.y) - (end.y - start.y) * (current.x - start.x)) / Math.hypot(end.x - start.x, end.y - start.y);
            expect(lineDistance).toBeLessThan(1e-6);
          }
          path.push(current);
        }
        expect(h.pointer().radius).toBeCloseTo(pie.geometry.outerRadius - 6, 6); expect(pie.activeReset).toBeNull(); expect(pie.activeSector).not.toBeNull();
        expect(pie.sectorEls.get(pie.activeSector.id).classList.contains("is-active")).toBe(true);
        for (let delta = 59; delta >= 0; delta--) {
          move(delta); expect(h.pointer().x).toBeCloseTo(path[delta].x, 6); expect(h.pointer().y).toBeCloseTo(path[delta].y, 6);
        }
        expect(pie.activeReset?.resetId).toBe(id); expect(h.writes).toEqual([]); h.cleanup();
      }
    }
  });

  test("outer reset traversal expands adjacent badges across angular gaps without snapping the pointer", () => {
    for (const section of ["tools", "settings"]) for (const stream of ["pointermove", "pointerrawupdate"]) for (const direction of [1, -1]) for (const distance of [162, 600]) {
      const h = resetHarness(section), { pie, view } = h;
      const move = (id, radius, delta = 0) => view[stream === "pointerrawupdate" ? "onPointerRawUpdate" : "onPointerMove"](h.pen(...h.point(id, radius, delta), stream));
      const first = direction === 1 ? "width" : "color", last = direction === 1 ? "color" : "width";
      move(first, 126); move(first, distance); const radius = h.pointer().radius;
      expect(radius).toBeGreaterThan(120);
      // Cross both aligned badge seams at the expanded outer edge. No
      // intermediate packet may push the pointer back onto an inner selector.
      for (let delta = 1; delta <= 120; delta++) {
        move(first, distance, delta * direction);
        expect(h.pointer().radius).toBeCloseTo(radius, 6);
        expect([...pie.sectorEls.values()].filter(group => group.classList.contains("is-active"))).toHaveLength(0);
        expect([...pie.resetBadgeEls.values()].filter(badge => badge.group.classList.contains("is-active")).length).toBeLessThanOrEqual(1);
        if (delta === 60 || delta === 120) {
          const id = delta === 60 ? "smoothing" : last, badge = pie.resetBadgeEls.get(id);
          expect(pie.activeReset?.resetId).toBe(id); expect(badge.group.classList.contains("is-active")).toBe(true);
          expect(badge.shape.getAttribute("d")).toBe(badge.target.expandedPath);
        }
      }
      expect(h.writes).toEqual([]); expect(view.smoothingPanel.state).toBe("hidden");
      h.release(last, distance); expect(h.writes).toEqual([{ [last]: direction === 1 ? null : 2 }]); h.cleanup();
    }
  });

  test("direct outer reset jumps expand the destination immediately and returning inward ends the outer traversal", () => {
    for (const section of ["tools", "settings"]) for (const stream of ["pointermove", "pointerrawupdate"]) {
      const h = resetHarness(section), { pie, view } = h;
      const move = (id, radius) => view[stream === "pointerrawupdate" ? "onPointerRawUpdate" : "onPointerMove"](h.pen(...h.point(id, radius), stream));
      move("width", 126);
      for (const id of ["smoothing", "color", "width", "color", "smoothing", "width"]) {
        move(id, 162); expect(pie.activeReset?.resetId).toBe(id);
        expect(pie.resetBadgeEls.get(id).group.classList.contains("is-active")).toBe(true); expect(h.writes).toEqual([]);
      }
      move("width", 65); expect(pie.activeSector?.id).toBe("top"); expect(pie.resetNavigation).toBe(false);
      move("color", 162); expect(pie.activeReset).toBeNull(); expect(pie.resetNavigation).toBe(false);
      move("color", 126); expect(pie.activeReset?.resetId).toBe("color");
      h.tap(); expect(pie.activeReset).toBeNull(); expect(pie.resetNavigation).toBe(false);
      move("width", 162); expect(pie.activeReset).toBeNull();
      h.release("width", 162); expect(h.writes).toEqual([]); h.cleanup();
    }
  });

  test("releasing exactly on a seam between outer reset badges cancels without choosing a selector", () => {
    for (const section of ["tools", "settings"]) {
      const h = resetHarness(section), { pie, view } = h;
      h.move("width"); h.move("width", 162, 30);
      expect(pie.activeReset).toBeNull(); expect(pie.activeSector).toBeNull();
      expect(pie.resetNavigation).toBe(true);
      view.onPointerEnd(h.pen(...h.point("width", 162, 30), "pointerup")); h.advance(pieReleaseGraceMs);
      expect(h.writes).toEqual([]); expect(pie.resetNavigation).toBe(false); expect(view.toolHost.mode).toBeNull();
      expect(view.smoothingPanel.pinned).toBe(false); h.cleanup();
    }
  });

  test("outer reset traversal selects a neighboring normal sector on its first packet and releases the highlighted action", () => {
    for (const section of ["tools", "settings"]) for (const stream of ["pointermove", "pointerrawupdate"]) {
      for (const [from, delta, sectorId, settings] of [["width", 60, "upper-right", { width: 4 }], ["color", 60, "bottom"], ["width", -60, "upper-left"]]) {
        const h = resetHarness(section, settings), { pie, view } = h;
        h.move(from); h.move(from, 162);
        view[stream === "pointerrawupdate" ? "onPointerRawUpdate" : "onPointerMove"](h.pen(...h.point(from, 162, delta), stream));
        expect(pie.activeReset).toBeNull(); expect(pie.activeSector?.id).toBe(sectorId);
        expect(pie.sectorEls.get(sectorId).classList.contains("is-active")).toBe(true);
        expect([...pie.resetBadgeEls.values()].every(badge => !badge.group.classList.contains("is-active"))).toBe(true);
        expect(pie.pointerEl.getAttribute("transform")).not.toBeNull(); expect(h.writes).toEqual([]);
        const selected = pie.activeSector;
        view.onPointerEnd(h.pen(...h.point(from, 162, delta), "pointerup")); h.advance(pieReleaseGraceMs);
        expect(h.writes).toEqual([]);
        if (selected.settingId) { expect(view.smoothingPanel.pinned).toBe(true); expect(view.smoothingPanel.settingId).toBe(selected.settingId); }
        else if (selected.penId) expect(view.penId).toBe(selected.penId);
        else expect(view.toolHost.mode).toBe(selected.toolId);
        h.cleanup();
      }
    }
  });

  test("the enlarged compact reset badge is directly reachable while its expanded outer band requires a fresh hover", () => {
    for (const section of ["tools", "settings"]) {
      const h = resetHarness(section), { pie } = h;
      h.move("width", pie.geometry.resetCompactRadius * pie.geometry.scale - .5); expect(pie.activeReset?.resetId).toBe("width");
      h.move("width", 162); expect(pie.activeReset?.resetId).toBe("width");
      h.move("width", 164); expect(pie.activeReset?.resetId).toBe("width");
      h.move("width", 65); expect(pie.activeReset).toBeNull(); expect(pie.resetNavigation).toBe(false);
      h.move("color", 162); expect(pie.activeReset).toBeNull();
      h.release("color", 162); expect(h.writes).toEqual([]); h.cleanup();
    }
  });

  test("reset hit targets exclude the radial gap, shared seams, hidden expansion and unhovered release", () => {
    for (const section of ["tools", "settings"]) for (const id of ["width", "smoothing", "color"]) {
      const h = resetHarness(section), { pie } = h;
      const gapRadius = (pie.geometry.outerRadius + pie.geometry.resetInnerRadius) / 2 * pie.geometry.scale;
      for (const fraction of [.1, .5, .9]) {
        const radius = (pie.geometry.outerRadius + (pie.geometry.resetInnerRadius - pie.geometry.outerRadius) * fraction) * pie.geometry.scale;
        h.move(id, radius); expect(pie.activeSector).toBeNull(); expect(pie.activeReset).toBeNull();
      }
      h.move(id, 155); expect(pie.activeReset).toBeNull();
      h.move(id, 126, 30); expect(pie.activeReset).toBeNull();
      h.move(id, pie.geometry.resetInnerRadius * pie.geometry.scale + .1); expect(pie.activeReset.resetId).toBe(id);
      h.move(id, gapRadius); expect(pie.activeReset).toBeNull();
      h.move(id); expect(pie.activeReset.resetId).toBe(id);
      h.move(id, 155); expect(pie.activeReset.resetId).toBe(id);
      h.move(id, 185); expect(pie.activeSector).toBeNull(); expect(pie.activeReset?.resetId).toBe(id);
      h.move(id, 65); expect(pie.activeReset).toBeNull();
      h.release(id); expect(h.writes).toEqual([]); h.cleanup();
      const other = resetHarness(section); other.move(id);
      other.release(id === "color" ? "width" : "color"); expect(other.writes).toEqual([]); other.cleanup();
    }
  });

  test("page switches disarm reset and require fresh motion before a new reset can be chosen", () => {
    for (const section of ["tools", "settings"]) for (const rearm of [false, true]) {
      const h = resetHarness(section), { pie } = h, center = pie.menuCenter;
      h.move("width"); h.tap(); expect(pie.activeReset).toBeNull(); expect(pie.activeSector).toBeNull(); expect(pie.menuCenter).toBe(center);
      if (rearm) { h.move("width", 0); h.move("width"); }
      h.release("width"); expect(h.writes).toEqual(rearm ? [{ width: 2 }] : []); h.cleanup();
    }
  });

  test("resetting preferences preserves the selected pen and an already-active field tool", () => {
    for (const section of ["tools", "settings"]) for (const penId of ["accent-pen", "comment-pen", "highlighter-pen"]) {
      const h = resetHarness(section), { view } = h;
      view.abortActiveStroke(); view.selectPen(penId); view.activateTool("scissors"); h.open();
      if (section === "settings") h.tap();
      const data = view.getViewData(); h.move("color"); h.release("color");
      expect(h.writes).toEqual([{ color: null }]); expect(view.penId).toBe(penId); expect(view.toolHost.mode).toBe("scissors");
      expect(view.getViewData()).toBe(data); expect(view.engine.history.undoCount).toBe(0); h.cleanup();
    }
  });

  test("cancelling a hovered or pending reset never persists a late reset", () => {
    for (const section of ["tools", "settings"]) for (const pending of [false, true]) for (const finish of ["pointercancel", ...pending ? [] : ["lostpointercapture"], "Escape", "blur", "resize", "destroy"]) {
      const h = resetHarness(section), { view, pie } = h;
      h.move("width");
      if (pending) view.onPointerEnd(h.pen(...h.point("width"), "pointerup"));
      if (finish === "Escape") view.onKeyDown({ code: "Escape", preventDefault() {}, stopPropagation() {} });
      else if (finish === "blur") view.onWindowBlur();
      else if (finish === "resize") view.onViewportResize();
      else if (finish === "destroy") { pie.destroy(); view.resetPressState(); }
      else view.onPointerEnd(h.pen(...h.point("width"), finish));
      h.advance(1000); expect(h.writes).toEqual([]); expect(pie.pendingRelease).toBeNull(); expect(pie.activeReset).toBeNull(); expect(pie.resetNavigation).toBe(false);
      expect(view.engine.history.undoCount).toBe(0); expect(view.svg.hasPointerCapture(1)).toBe(false); h.cleanup();
    }
  });

  test("hardware release freezes the reset endpoint and ignores hover, other pointers and stale regular motion", () => {
    const h = resetHarness(), { pie, view } = h;
    const [x, y] = h.point("color");
    view.canvasCursor = { hasRecentRawMotion: () => true, getPanAnchor: () => ({ clientX: x, clientY: y }), setSuspended() {} };
    view.onPointerRawUpdate(h.pen(x, y, "pointerrawupdate")); expect(pie.activeReset.resetId).toBe("color");
    view.onPointerMove(h.pen(...h.point("width"))); expect(pie.activeReset.resetId).toBe("color");
    view.onPointerRawUpdate(h.pen(...h.point("width"), "pointerrawupdate", { pointerId: 2 })); expect(pie.activeReset.resetId).toBe("color");
    view.onPointerEnd(h.pen(...h.point("width"), "pointerup")); expect(h.writes).toEqual([]);
    view.onPointerRawUpdate(h.pen(...h.point("width"), "pointerrawupdate", { buttons: 0, pressure: 0 }));
    h.advance(pieReleaseGraceMs); expect(h.writes).toEqual([{ color: null }]);
    h.advance(1000); expect(h.writes).toHaveLength(1); h.cleanup();
  });

  test("holding a page button or tapping it during a pending reset lift cancels the reset", () => {
    for (const section of ["tools", "settings"]) for (const finish of ["Space", "barrel", "pending-tap"]) {
      const h = resetHarness(section), { view } = h;
      h.move("width");
      if (finish === "pending-tap") { view.onPointerEnd(h.pen(...h.point("width"), "pointerup")); h.tap(); }
      else {
        if (finish === "Space") view.onKeyDown(h.space());
        else view.onPointerRawUpdate(h.pen(...h.point("width"), "pointerrawupdate", { buttons: 3, button: 2 }));
        view.onPointerEnd(h.pen(...h.point("width"), "pointerup", { buttons: finish === "barrel" ? 2 : 0 }));
      }
      h.advance(pieReleaseGraceMs); expect(h.writes).toEqual([]); expect(view.toolHost.mode).toBeNull(); h.cleanup();
    }
  });

  test("shared defaults remove a hovered reset safely; failed resets restore badges while later fields rebase", async () => {
    const { PenSettingsQueue, normalizePenSettings } = require("../src/pen-settings");
    for (const section of ["tools", "settings"]) {
      const h = resetHarness(section), { view, pie } = h;
      h.move("width"); view.plugin.penSettings = normalizePenSettings({ ...view.plugin.penSettings, width: 2 }); view.refreshPenSettings();
      expect(pie.activeReset).toBeNull(); expect(pie.resetBadgeEls.get("width").available).toBe(false);
      h.release("width", 162); expect(h.writes).toEqual([]); expect(view.toolHost.mode).toBeNull(); h.cleanup();

      const r = resetHarness(section), pending = [], persisted = [], errors = [], initial = r.view.plugin.penSettings;
      const queue = new PenSettingsQueue({ initial, write: value => { persisted.push(value); return new Promise((resolve, reject) => pending.push({ resolve, reject })); },
        onChange: value => { r.view.plugin.penSettings = value; r.view.refreshPenSettings(); } });
      r.view.plugin.updatePenSettings = partial => queue.update(partial); r.view.smoothingPanel.onError = error => errors.push(error);
      r.move("width"); r.release("width"); expect(r.pie.resetBadgeEls.get("width").available).toBe(false);
      const newer = queue.update({ color: "#123456" }); pending[0].reject(new Error("disk full"));
      for (let i = 0; i < 8; i++) await Promise.resolve();
      expect(errors).toHaveLength(1); expect(r.pie.resetBadgeEls.get("width").available).toBe(true);
      expect(persisted[1]).toEqual({ ...initial, color: "#123456" });
      pending[1].resolve(); await newer; expect(queue.confirmed).toEqual({ ...initial, color: "#123456" }); r.cleanup();
    }
  });

  test("reset hover and return use warmed controls without DOM allocation, style/layout reads or new render frames", () => {
    for (const section of ["tools", "settings"]) {
      const h = resetHarness(section), { pie, view } = h;
      for (const id of ["width", "smoothing", "color"]) { h.move(id, 65); h.move(id); }
      if (section === "settings") h.move("color", 65, 60);
      view.smoothingPanel.close(); h.advance(300); h.tick();
      const fail = operation => () => { throw new Error(`reset hover performed ${operation}`); };
      for (const doc of [pie.doc, view.svg.ownerDocument]) {
        doc.createElement = fail("DOM creation"); doc.createElementNS = fail("SVG creation"); doc.defaultView.getComputedStyle = fail("style read");
        const descendants = element => [element, ...element.children.flatMap(descendants)];
        for (const element of descendants(doc.body)) { element.getBoundingClientRect = fail("layout read"); element.cloneNode = fail("cloning"); }
      }
      view.scrollEl.getBoundingClientRect = fail("viewport read");
      const page = pie.pageEl, badges = [...pie.resetBadgeEls.values()].map(badge => badge.group);
      for (let i = 0; i < 120; i++) {
        const id = ["width", "smoothing", "color"][i % 3]; h.move(id); h.move(id, 600); h.move(id, 600, 40); h.move(id, 65);
        expect(pie.pageEl).toBe(page); expect([...pie.resetBadgeEls.values()].map(badge => badge.group)).toEqual(badges);
        expect(h.frames.size).toBe(0); expect(h.timers.size).toBeLessThanOrEqual(4);
      }
      expect(h.writes).toEqual([]); h.cleanup(); expect(h.timers.size).toBe(0);
    }
  });

  test("reset badges fit viewport corners without changing sector geometry or moving on expansion and page switches", () => {
    for (const [x, y] of [[3, 3], [397, 3], [3, 397], [397, 397]]) {
      const h = resetHarness(), { pie, view } = h;
      view.abortActiveStroke(); pie.win.innerWidth = pie.win.innerHeight = 400;
      view.onPointerDown(h.pen(x, y, "pointerdown")); h.advance(0); h.tick(16); h.tick(32);
      const center = pie.menuCenter, geometry = [...pie.sectorEls.values()].map(group => group.children[0].getAttribute("d"));
      h.move("width", 0);
      for (const id of ["width", "smoothing", "color"]) {
        const badge = pie.resetBadgeEls.get(id), angle = badge.target.angle;
        for (let offset = -24; offset <= 24; offset++) {
          const [px, py] = h.point(id, pie.geometry.resetExpandedRadius * pie.geometry.scale, offset);
          expect(px).toBeGreaterThanOrEqual(7); expect(px).toBeLessThanOrEqual(393);
          expect(py).toBeGreaterThanOrEqual(7); expect(py).toBeLessThanOrEqual(393);
        }
        h.move(id); expect(pie.menuCenter).toBe(center); expect(badge.target.angle).toBe(angle);
      }
      h.tap(); expect(pie.menuCenter).toBe(center);
      expect([...pie.sectorEls.values()].map(group => group.children[0].getAttribute("d"))).toEqual(geometry); h.cleanup();
    }
  });

  describe("Huion Fix opt-in driver recovery", () => {
  const pieReleaseGraceMs = require("../src/pie-menu").PIE_HUION_RELEASE_GRACE_MS;
  const huionHarness = () => sectionHarness(null, { huionFix: true });

  test("Pie driver gaps keep stationary contact across 210–310 ms and renewed pointer IDs without ink", () => {
    const traces = [210,230,250,270,290,310].map((gap,i) => ({
      up: 0, down: gap, from: 1, to: i%2 ? 1 : 2, xy: [300,240], next: [301,240],
      out: i%2 ? undefined : 120, context: i>=4 ? 8 : undefined
    }));
    for (const trace of traces) for (const stream of ["pointerdown", "pointerrawupdate"]) {
      const { view, pie, pen, advance, tap } = huionHarness();
      // Rebase the already-open menu to the starting point.
      pie.menuCenter = { x: trace.xy[0], y: trace.xy[1] }; pie.position = { ...pie.menuCenter };
      view.activePointerId = pie.pointerId = trace.from;
      const center = pie.menuCenter, pointer = pie.pointerEl, data = view.getViewData();
      let elapsed = trace.up, releases = 0;
      const onRelease = pie.onRelease; pie.onRelease = result => { releases++; onRelease(result); };
      const at = time => { advance(time - elapsed); elapsed = time; };
      const packet = (type, id = trace.from, xy = trace.xy, extra = {}) => pen(...xy, type, { pointerId: id, timeStamp: elapsed, ...extra });
      if (!trace.context) { tap(); advance(180); } // Beyond the old 140ms recent-button window.
      view.onPointerEnd(packet("pointerup")); view.svg.releasePointerCapture(trace.from);
      if (trace.context) { at(trace.context); view.onContextMenu(packet("contextmenu", trace.from + 1, trace.xy, { button: -1, buttons: 0, pressure: 0 })); }
      if (trace.out) {
        at(trace.out); view.onPointerEnd(packet("pointerout", trace.from, trace.xy, { relatedTarget: null, button: -1, buttons: 0, pressure: 0 }));
      }
      at(trace.down);
      const contact = packet(stream, trace.to, trace.next, { button: stream === "pointerdown" ? 0 : -1, pressure: 0.29 });
      if (stream === "pointerdown") view.onPointerDown(contact); else view.onPointerRawUpdate(contact);
      view.onPointerDown(packet("pointerdown", trace.to, trace.next, { pressure: 0.29 }));
      advance(500);
      expect(pie.isOpen).toBe(true); expect(pie.pendingRelease).toBeNull(); expect(pie.section).toBe("settings");
      expect(releases).toBe(0); expect(pie.menuCenter).toBe(center); expect(pie.pointerEl).toBe(pointer);
      expect(view.activePointerId).toBe(trace.to); expect(pie.pointerId).toBe(trace.to);
      expect(view.pressMode).toBe("pie"); expect(view.activePoints).toBeNull(); expect(view.svg.hasPointerCapture(trace.to)).toBe(true);
      // A queued old-ID cancellation must not kill the adopted contact.
      if (trace.to !== trace.from) view.onPointerEnd(packet("pointercancel"));
      expect(pie.isOpen).toBe(true); expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull();
      expect(view.getViewData()).toBe(data); expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
      // Real pen-up is still bounded; following hover cannot move its selection.
      view.onPointerEnd(packet("pointerup", trace.to, trace.next)); advance(pieReleaseGraceMs);
      expect(pie.isOpen).toBe(false); expect(view.drawing).toBe(false); expect(releases).toBe(1);
      pie.destroy();
    }
  });

  test("Pie does not join distant contact, another live pen or a new stroke after confirmed hover", () => {
    for (const kind of ["distant", "live-other-id", "hover-motion", "stale-new-id"]) {
      const { view, pie, pen, advance } = huionHarness();
      view.onPointerEnd(pen(200, 200, "pointerup")); view.svg.releasePointerCapture(1);
      if (kind === "hover-motion") view.onPointerRawUpdate(pen(230, 200, "pointerrawupdate", { buttons: 0, button: -1, pressure: 0 }));
      if (kind !== "live-other-id") view.onPointerEnd(pen(200, 200, "pointerout", { buttons: 0, button: -1, pressure: 0, relatedTarget: null }));
      advance(250);
      view.onPointerDown(pen(kind === "distant" ? 600 : 200, 200, "pointerdown", { pointerId: kind === "hover-motion" ? 1 : 7,
        ...(kind === "stale-new-id" ? { timeStamp: 0 } : {}) }));
      expect(pie.pointerId).toBe(kind === "stale-new-id" || kind === "hover-motion" ? 1 : 7);
      expect(view.pressMode).toBe(kind === "stale-new-id" ? null : "ink");
      advance(pieReleaseGraceMs); expect(pie.isOpen).toBe(false);
      view.abortActiveStroke(); pie.destroy(); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("post-Pie line trajectory remains menu navigation across two driver stream replacements", () => {
    const { view, pie, pen, tap, advance } = huionHarness();
    pie.menuCenter = { x: 300, y: 240 }; pie.position = { ...pie.menuCenter };
    view.activePointerId = pie.pointerId = 1; tap(); advance(180);
    let time = 0;
    const send = (at, type, id, x, y, extra = {}) => {
      advance(at - time); time = at;
      const event = pen(x, y, type, { pointerId: id, timeStamp: at, ...extra });
      if (type === "pointerdown") view.onPointerDown(event);
      else if (type === "pointermove") view.onPointerMove(event);
      else if (type === "pointerrawupdate") view.onPointerRawUpdate(event);
      else view.onPointerEnd(event);
    };
    send(0, "pointerup", 1, 300, 240);
    send(180, "pointerout", 1, 300, 240, { buttons: 0, pressure: 0, relatedTarget: null });
    send(300, "pointerdown", 2, 300, 240, { pressure: .25 });
    send(400, "pointerrawupdate", 2, 302, 240, { pressure: .65 });
    send(600, "pointerup", 2, 302, 240);
    send(700, "pointerout", 2, 302, 240, { buttons: 0, pressure: 0, relatedTarget: null });
    send(900, "pointerdown", 3, 300, 240, { pressure: .25 });
    for (let i=1; i<=10; i++) for (const stream of ["pointerrawupdate","pointermove"]) {
      send(900+100*i, stream, 3, 310-i, 240, {pressure:.65});
    }
    expect(pie.isOpen).toBe(true); expect(pie.section).toBe("settings"); expect(view.pressMode).toBe("pie");
    send(2100, "pointerup", 3, 300, 240); advance(pieReleaseGraceMs);
    expect(view.drawing).toBe(false); expect(view.activePoints).toBeNull();
    expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0); pie.destroy();
  });

  test("Pie contextmenu copies merge with mapped Space and native taps without duplicate section changes", () => {
    for (const source of ["space", "native", "context"]) for (const contextFirst of [false, true]) {
      const { view, pie, pen, space, advance } = huionHarness();
      const context = () => view.onContextMenu(pen(200, 200, "contextmenu", { pointerId: 44, button: -1, buttons: 0, pressure: 0 }));
      const tap = () => {
        if (source === "space") { view.onKeyDown(space()); view.onKeyUp(space()); }
        if (source === "native") {
          view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 3 }));
          view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 1 }));
        }
      };
      if (contextFirst) context(); tap(); if (!contextFirst) context();
      expect(pie.section).toBe("settings"); expect(view.panState).toBeNull();
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(pieReleaseGraceMs); pie.destroy();
      expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("Pie tip-up before mapped Space resumes one contact across both driver edges", () => {
    for (const spaceFirst of [false, true]) for (const releaseOrder of ["before-recontact", "before-up", "after-up"]) {
      const { view, pie, pen, space, advance } = huionHarness(), suspended = [];
      const grace = pie.releaseGraceMs;
      view.canvasCursor = { hasRecentRawMotion: () => false, getPanAnchor: event => event, setSuspended: value => suspended.push(value) };
      const data = view.getViewData(), origin = { ...pie.menuCenter }, pointer = pie.pointerEl;
      if (spaceFirst) view.onKeyDown(space());
      view.onPointerEnd(pen(200, 200, "pointerup", { timeStamp: 1000 }));
      expect(pie.isOpen).toBe(true); expect(view.pressMode).toBeNull(); expect(view.drawing).toBe(false);
      advance(66); view.svg.releasePointerCapture(1);
      view.onPointerEnd(pen(200, 200, "lostpointercapture", { button: -1, buttons: 0, pressure: 0, timeStamp: 1066 }));
      advance(6); if (!spaceFirst) view.onKeyDown(space());
      if (releaseOrder === "before-recontact") view.onKeyUp(space());
      expect(pie.section).toBe("tools");
      advance(12);
      view.onPointerDown(pen(200, 200, "pointerdown", { pressure: 0.38, timeStamp: 1084 }));
      expect(pie.isOpen).toBe(true); expect(view.svg.hasPointerCapture(1)).toBe(true);
      expect(pie.section).toBe(releaseOrder === "before-recontact" ? "settings" : "tools");
      advance(releaseOrder === "before-recontact" ? 100 : 148);
      if (releaseOrder === "before-up") view.onKeyUp(space());
      view.onPointerEnd(pen(200, 200, "pointerup", { timeStamp: 1232 }));
      if (releaseOrder === "after-up") view.onKeyUp(space());
      advance(18); view.svg.releasePointerCapture(1);
      view.onPointerDown(pen(201, 200, "pointerdown", { pressure: 0.27, timeStamp: 1250 }));
      advance(grace + 1);
      expect(pie.section).toBe("settings"); expect(pie.pendingRelease).toBeNull();
      expect(pie.menuCenter).toEqual(origin); expect(pie.pointerEl).toBe(pointer); expect(suspended).toEqual([false, true, false, true]);
      expect(view.drawing).toBe(true); expect(view.spaceHeld).toBe(false); expect(view.panState).toBeNull();
      expect(view.alternativeButton.press).toBeNull(); expect(view.getViewData()).toBe(data);
      expect(view.engine.history.undoCount).toBe(0); expect(view.engine.getContentStrokes()).toHaveLength(0);
      view.onPointerMove(pen(200, 135, "pointerrawupdate", { timeStamp: 1450 }));
      expect(pie.activeSector.settingId).toBe("width");
      view.onPointerEnd(pen(200, 135, "pointerup", { timeStamp: 8610 }));
      advance(grace);
      expect(pie.isOpen).toBe(false); expect(view.drawing).toBe(false); expect(suspended).toEqual([false, true, false, true, false]);
      expect(view.lastPieSelection).toBeUndefined(); expect(view.toolHost.mode).toBeNull();
    }
  });

  test("Pie keeps weak contact across the entire mapped-button hold and its release", () => {
    for (const [keyBeforeUp, keyDelay, keyUpAt, recontactAt] of [[true, 40, 210, 225], [false, 30, 310, 345]]) {
      for (const stream of ["pointerdown", "pointermove", "pointerrawupdate"]) for (const pressure of [0, undefined, .15]) {
        const { view, pie, pen, space, advance } = huionHarness(), suspended = [], changes = [];
        view.canvasCursor = { hasRecentRawMotion: () => false, setSuspended: value => suspended.push(value) };
        pie.onSectionChange = section => changes.push(section);
        const data = view.getViewData(), center = pie.menuCenter, pointer = pie.pointerEl;
        for (const section of ["settings", "tools"]) {
          view.onPointerMove(pen(200, 200, "pointermove", { pressure: 0 }));
          if (keyBeforeUp) { view.onKeyDown(space()); advance(keyDelay); }
          view.onPointerEnd(pen(200, 200, "pointerup"));
          advance(3); view.svg.releasePointerCapture(1);
          view.onPointerEnd(pen(200, 200, "lostpointercapture", { button: -1, buttons: 0, pressure: 0 }));
          if (!keyBeforeUp) { advance(keyDelay - 3); view.onKeyDown(space()); }
          advance(keyUpAt - (keyBeforeUp ? 3 : keyDelay));
          view.onPointerRawUpdate(pen(200, 201, "pointerrawupdate", { buttons: 0, button: -1, pressure: 0 }));
          expect(pie.isOpen).toBe(true); expect(pie.pendingRelease).not.toBeNull();
          expect(pie.section).toBe(section === "settings" ? "tools" : "settings");
          view.onKeyUp(space());
          advance(recontactAt - keyUpAt);
          const contact = pen(200, 201, stream, { pressure, button: stream === "pointerdown" ? 0 : -1 });
          if (stream === "pointerdown") view.onPointerDown(contact);
          else if (stream === "pointerrawupdate") view.onPointerRawUpdate(contact);
          else view.onPointerMove(contact);
          // Some streams report raw contact before the DOM down/implicit capture.
          if (stream !== "pointerdown") view.onPointerDown(pen(200, 201, "pointerdown", { pressure }));
          advance(pieReleaseGraceMs + 1);
          expect(pie.isOpen).toBe(true); expect(pie.section).toBe(section); expect(pie.pendingRelease).toBeNull();
          expect(view.svg.hasPointerCapture(1)).toBe(true); expect(view.drawing).toBe(true); expect(view.pressMode).toBe("pie");
          expect(pie.menuCenter).toBe(center); expect(pie.pointerEl).toBe(pointer);
          expect(suspended).toEqual(section === "settings" ? [false, true] : [false, true, false, true]);
          expect(view.activePoints).toBeNull(); expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull();
          expect(view.getViewData()).toBe(data); expect(view.engine.history.undoCount).toBe(0);
        }
        expect(changes).toEqual(["settings", "tools"]);
        view.onPointerEnd(pen(200, 201, "pointerup")); advance(pieReleaseGraceMs);
        expect(pie.isOpen).toBe(false); expect(view.drawing).toBe(false); expect(suspended).toEqual([false, true, false, true, false]);
        expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
      }
    }
  });

  test("moving Pie contact survives page-button interruptions beyond the old recontact radius", () => {
    const traces = [[0,-1],[-1,0],[1,0]].map(([dx,dy]) => {
      const at = d => [400+dx*d,300+dy*d];
      return {up:at(0),keyDelay:30,down:at(20),downDelay:70,move:at(32),moveDelay:130,
        keyUp:190,tailUp:at(48),tailDelay:195,tailDown:at(58),tailDownDelay:215};
    });
    for (const trace of traces) for (const section of ["tools", "settings"]) {
      const { view, pie, pen, space, advance, tap } = huionHarness(), suspended = [], changes = [];
      view.canvasCursor = { hasRecentRawMotion: () => false, setSuspended: value => suspended.push(value) };
      if (section === "settings") tap();
      pie.onSectionChange = value => changes.push(value);
      const center = pie.menuCenter, pointer = pie.pointerEl, data = view.getViewData();
      let time = 0;
      const at = next => { advance(next - time); time = next; };
      view.onPointerRawUpdate(pen(...trace.up, "pointerrawupdate"));
      view.onPointerEnd(pen(...trace.up, "pointerup"));
      at(3); view.svg.releasePointerCapture(1);
      view.onPointerEnd(pen(...trace.up, "lostpointercapture", { button: -1, buttons: 0, pressure: 0 }));
      at(trace.keyDelay); view.onKeyDown(space());
      at(trace.downDelay); view.onPointerDown(pen(...trace.down, "pointerdown", { pressure: 0.12 }));
      expect(pie.isOpen).toBe(true); expect(pie.pendingRelease).toBeNull(); expect(view.svg.hasPointerCapture(1)).toBe(true);
      at(trace.moveDelay); view.onPointerRawUpdate(pen(...trace.move, "pointerrawupdate", { pressure: 0.19 }));
      at(trace.keyUp); view.onKeyUp(space());
      at(trace.tailDelay); view.onPointerEnd(pen(...trace.tailUp, "pointerup"));
      view.svg.releasePointerCapture(1);
      view.onPointerEnd(pen(...trace.tailUp, "lostpointercapture", { button: -1, buttons: 0, pressure: 0 }));
      at(trace.tailDownDelay); view.onPointerDown(pen(...trace.tailDown, "pointerdown", { pressure: 0.21 }));
      view.onPointerRawUpdate(pen(...trace.tailDown, "pointerrawupdate", { pressure: 0.46 }));
      advance(pieReleaseGraceMs + 1);
      const nextSection = section === "tools" ? "settings" : "tools";
      expect(pie.isOpen).toBe(true); expect(pie.pendingRelease).toBeNull(); expect(pie.section).toBe(nextSection);
      expect(changes).toEqual([nextSection]); expect(pie.menuCenter).toBe(center); expect(pie.pointerEl).toBe(pointer);
      expect(view.drawing).toBe(true); expect(view.pressMode).toBe("pie"); expect(view.activePoints).toBeNull();
      expect(view.svg.hasPointerCapture(1)).toBe(true); expect(suspended).toEqual([]);
      expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull(); expect(view.getViewData()).toBe(data);
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
      // A real lift ends the recovered contact without emitting delayed ink.
      view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { pressure: 0 }));
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(pieReleaseGraceMs);
      expect(view.drawing).toBe(false); expect(suspended).toEqual([false]);
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("moving Pie recovery follows the same pen on either button edge at zero force and selects the new page at its current position", () => {
    for (const stream of ["pointerdown", "pointermove", "pointerrawupdate"]) for (const pressure of [0, undefined]) {
      for (const source of ["mapped", "native", "mixed"]) for (const edge of ["press", "release"]) {
        const { view, pie, pen, space, advance } = huionHarness();
        const move = sample => stream === "pointerrawupdate" ? view.onPointerRawUpdate(sample) : view.onPointerMove(sample);
        const native = buttons => view.onPointerRawUpdate(pen(200, 135, "pointerrawupdate", { button: 2, buttons, pressure }));
        const press = () => { if (source !== "native") view.onKeyDown(space()); if (source !== "mapped") native(3); };
        const release = () => {
          if (source !== "mapped") view.onPointerEnd(pen(200, 135, "pointerup", { button: 2 }));
          if (source !== "native") view.onKeyUp(space());
        };
        move(pen(200, 135, stream === "pointerdown" ? "pointermove" : stream, { pressure }));
        press();
        if (edge === "release") release();
        view.onPointerEnd(pen(200, 135, "pointerup")); view.svg.releasePointerCapture(1);
        view.onPointerEnd(pen(200, 135, "lostpointercapture", { button: -1, buttons: 0, pressure: 0 }));
        advance(78);
        if (edge === "press") release();
        const resumed = pen(260, 167, stream, { pressure, button: stream === "pointerdown" ? 0 : -1 });
        if (stream === "pointerdown") view.onPointerDown(resumed); else move(resumed);
        expect(pie.isOpen).toBe(true); expect(pie.pendingRelease).toBeNull(); expect(pie.section).toBe("settings");
        if (edge === "press") {
          expect(pie.sectionGuard).toBeNull(); expect(pie.activeSector.settingId).toBe("smoothing");
          move(pen(261, 167, stream === "pointerdown" ? "pointermove" : stream, { pressure }));
          expect(pie.activeSector.settingId).toBe("smoothing");
          move(pen(270, 167, stream === "pointerdown" ? "pointermove" : stream, { pressure }));
          expect(pie.activeSector.settingId).toBe("smoothing");
        }
        expect(view.drawing).toBe(true); expect(view.pressMode).toBe("pie"); expect(view.activePoints).toBeNull();
        expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull();
        view.abortActiveStroke(); advance(6000);
        expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
      }
    }
  });

  test("moving Pie recovery ignores hover, stale contact and another pen even with a page button held", () => {
    const { view, pie, pen, space, advance } = huionHarness();
    let releases = 0; const onRelease = pie.onRelease; pie.onRelease = result => { releases++; onRelease(result); };
    view.onPointerMove(pen(200, 135));
    view.onPointerEnd(pen(200, 135, "pointerup")); view.svg.releasePointerCapture(1);
    view.onKeyDown(space());
    view.onPointerDown(pen(500, 300, "pointerdown", { pointerId: 2 }));
    view.onPointerRawUpdate(pen(500, 300, "pointerrawupdate", { timeStamp: 0 }));
    view.onPointerRawUpdate(pen(500, 300, "pointerrawupdate", { button: -1, buttons: 0, pressure: 0 }));
    expect(pie.pendingRelease).not.toBeNull(); expect(pie.activeSector.id).toBe("top");
    expect(pie.position).toEqual({ x: 200, y: 135 }); expect(pie.section).toBe("tools");
    expect(view.activePointerId).toBe(1); expect(view.svg.hasPointerCapture(2)).toBe(false);
    view.onKeyUp(space()); advance(pieReleaseGraceMs);
    expect(pie.isOpen).toBe(false); expect(releases).toBe(1); expect(view.drawing).toBe(false);
    expect(view.toolHost.mode).toBeNull(); expect(view.panState).toBeNull(); expect(view.engine.history.undoCount).toBe(0);
    expect(view.engine.getContentStrokes()).toHaveLength(0);
  });

  test("native and mixed Pie button releases allow recontact within the total recovery deadline", () => {
    for (const sources of ["native", "mixed-space-first", "mixed-native-first"]) {
      const { view, pie, pen, space, advance } = huionHarness(), data = view.getViewData();
      if (sources !== "native") view.onKeyDown(space());
      if (sources !== "native") view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 3, pressure: 0 }));
      view.onPointerEnd(pen(200, 200, "pointerup")); view.svg.releasePointerCapture(1);
      if (sources === "native") {
        advance(29); view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 2, pressure: 0 }));
      }
      advance(350); expect(pie.isOpen).toBe(true); expect(pie.pendingRelease).not.toBeNull();
      const releaseNative = () => view.onPointerEnd(pen(200, 200, "pointerup", { button: 2 }));
      if (sources === "mixed-space-first") view.onKeyUp(space());
      else releaseNative();
      if (sources !== "native") {
        advance(350); expect(pie.isOpen).toBe(true); expect(pie.section).toBe("tools");
        if (sources === "mixed-space-first") releaseNative();
        else view.onKeyUp(space());
      }
      const elapsed = sources === "native" ? 379 : 700;
      advance(Math.min(pieReleaseGraceMs, require("../src/pie-menu").PIE_RELEASE_HOLD_MS - elapsed) - 1);
      expect(pie.isOpen).toBe(true); expect(pie.section).toBe("tools");
      view.onPointerDown(pen(201, 200, "pointerdown", { pressure: 0 })); advance(pieReleaseGraceMs + 1);
      expect(pie.isOpen).toBe(true); expect(pie.section).toBe("settings"); expect(pie.sectionButton.isHeld).toBe(false);
      expect(pie.pendingRelease).toBeNull(); expect(view.svg.hasPointerCapture(1)).toBe(true);
      expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull(); expect(view.getViewData()).toBe(data);
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(pieReleaseGraceMs);
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("Pie bounds a missing button release without letting hover or key repeats keep it alive", () => {
    for (const source of ["space", "native"]) {
      const { view, pie, pen, space, advance } = huionHarness();
      const holdMs = require("../src/pie-menu").PIE_RELEASE_HOLD_MS;
      let releases = 0; const onRelease = pie.onRelease; pie.onRelease = result => { releases++; onRelease(result); };
      view.onPointerMove(pen(200, 135));
      if (source === "space") view.onKeyDown(space());
      view.onPointerEnd(pen(200, 135, "pointerup"));
      if (source === "native") view.onPointerRawUpdate(pen(200, 135, "pointerrawupdate", { button: 2, buttons: 2, pressure: 0 }));
      advance(pieReleaseGraceMs + 1); expect(pie.isOpen).toBe(true);
      if (source === "space") view.onKeyDown(space({ repeat: true }));
      else view.onPointerRawUpdate(pen(200, 135, "pointerrawupdate", { button: -1, buttons: 2, pressure: 0 }));
      view.onPointerRawUpdate(pen(200, 265, "pointerrawupdate", { button: -1, buttons: 0, pressure: 0 }));
      advance(holdMs - pieReleaseGraceMs - 2); expect(pie.isOpen).toBe(true); expect(releases).toBe(0);
      advance(1); expect(pie.isOpen).toBe(false); expect(pie.pendingRelease).toBeNull(); expect(releases).toBe(1);
      expect(pie.sectionButton.isHeld).toBe(false);
      if (source === "space") view.onKeyUp(space());
      else view.onPointerEnd(pen(200, 265, "pointerup", { button: 2 }));
      advance(holdMs); expect(releases).toBe(1); expect(pie.sectionButton.isHeld).toBe(false);
      expect(view.drawing).toBe(false); expect(view.toolHost.mode).toBeNull(); expect(view.panState).toBeNull();
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
      view.onPointerDown(pen(240, 300, "pointerdown", { pressure: 0 }));
      expect(view.drawing).toBe(true); expect(view.pressMode).toBe("ink"); view.abortActiveStroke();
    }
  });

  test("a mapped Pie hold followed by release without recontact cancels exactly once after its new grace", () => {
    for (const keyBeforeUp of [false, true]) {
      const { view, pie, pen, space, advance } = huionHarness();
      let releases = 0; const onRelease = pie.onRelease; pie.onRelease = result => { releases++; onRelease(result); };
      view.onPointerMove(pen(200, 135));
      if (keyBeforeUp) view.onKeyDown(space());
      view.onPointerEnd(pen(200, 135, "pointerup"));
      if (!keyBeforeUp) { advance(29); view.onKeyDown(space()); }
      advance(350); expect(pie.isOpen).toBe(true); expect(releases).toBe(0);
      view.onKeyUp(space());
      view.onPointerRawUpdate(pen(200, 265, "pointerrawupdate", { buttons: 0, button: -1, pressure: 0 }));
      advance(pieReleaseGraceMs - 1); expect(pie.isOpen).toBe(true); expect(releases).toBe(0);
      advance(1); expect(pie.isOpen).toBe(false); expect(releases).toBe(1); expect(pie.section).toBe("tools");
      advance(6000); expect(releases).toBe(1); expect(pie.pendingRelease).toBeNull();
      expect(view.drawing).toBe(false); expect(view.toolHost.mode).toBeNull(); expect(view.panState).toBeNull();
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("Pie page switching keeps zero-force tip contact through mapped button interruptions without adding ink", () => {
    for (const [stream, buttons] of [["pointerdown", 0], ["pointerdown", 1], ["pointermove", 1], ["pointerrawupdate", 1]]) for (const pressure of [0, undefined]) {
      const { view, pie, pen, space, advance, tap } = huionHarness(), suspended = [];
      view.canvasCursor = { hasRecentRawMotion: () => false, setSuspended: value => suspended.push(value) };
      const data = view.getViewData(), center = pie.menuCenter, pointer = pie.pointerEl;
      const contact = () => {
        const sample = pen(200, 200, stream, { pressure, button: stream === "pointerdown" ? 0 : -1, buttons });
        if (stream === "pointerdown") view.onPointerDown(sample);
        else if (stream === "pointerrawupdate") view.onPointerRawUpdate(sample);
        else view.onPointerMove(sample);
      };
      tap(); expect(pie.section).toBe("settings");
      // Releasing pressure while still touching is not a second hold gesture.
      view.onPointerMove(pen(200, 200, "pointermove", { pressure, buttons: 1 }));
      advance(pieReleaseGraceMs + 1); expect(pie.isOpen).toBe(true);
      // A Space-mapped barrel can interrupt DOM contact on both button edges.
      view.onPointerEnd(pen(200, 200, "pointerup"));
      view.svg.releasePointerCapture(1);
      view.onPointerEnd(pen(200, 200, "lostpointercapture", { button: -1, buttons: 0, pressure: 0 }));
      view.onKeyDown(space()); advance(80); contact();
      expect(pie.pendingRelease).toBeNull(); expect(pie.isOpen).toBe(true);
      view.onPointerEnd(pen(200, 200, "pointerup"));
      view.onKeyUp(space()); advance(20); contact(); advance(pieReleaseGraceMs + 1);
      expect(pie.isOpen).toBe(true); expect(pie.section).toBe("tools");
      expect(pie.menuCenter).toBe(center); expect(pie.pointerEl).toBe(pointer); expect(suspended).toEqual([false, true, false, true]);
      expect(view.drawing).toBe(true); expect(view.pressMode).toBe("pie"); expect(view.activePoints).toBeNull();
      expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull();
      expect(view.getViewData()).toBe(data); expect(view.engine.history.undoCount).toBe(0);
      view.onPointerMove(pen(200, 200, "pointermove", { pressure: 0, buttons: 1 }));
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(pieReleaseGraceMs);
      expect(view.drawing).toBe(false); expect(view.engine.getContentStrokes()).toHaveLength(0);
      expect(view.engine.history.undoCount).toBe(0); expect(suspended).toEqual([false, true, false, true, false]);
    }
  });

  test("native Pie page taps need only tip contact at zero pressure in both directions", () => {
    for (const stream of ["pointermove", "pointerrawupdate"]) {
      const { view, pie, pen, advance } = huionHarness();
      const move = sample => stream === "pointerrawupdate" ? view.onPointerRawUpdate(sample) : view.onPointerMove(sample);
      for (const section of ["settings", "tools"]) {
        move(pen(200, 200, stream, { button: -1, buttons: 1, pressure: 0 }));
        move(pen(200, 200, stream, { button: 2, buttons: 3, pressure: 0 }));
        move(pen(200, 200, stream, { button: -1, buttons: 3, pressure: 0 }));
        move(pen(200, 200, stream, { button: 2, buttons: 1, pressure: 0 }));
        advance(pieReleaseGraceMs + 1);
        expect(pie.isOpen).toBe(true); expect(pie.section).toBe(section); expect(view.pressMode).toBe("pie");
      }
      view.onPointerEnd(pen(200, 200, "pointerup")); advance(pieReleaseGraceMs);
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("Pie confirms a real lift once at its frozen endpoint and requires button evidence for recontact", () => {
    for (const finish of ["hover", "tap-without-contact", "unrelated-contact", "unrelated-pointer", "distant-unrelated-contact"]) {
      const { view, pie, pen, space, advance } = huionHarness();
      const grace = pie.releaseGraceMs;
      let releases = 0; const onRelease = pie.onRelease; pie.onRelease = result => { releases++; onRelease(result); };
      view.onPointerMove(pen(200, 135));
      view.onPointerEnd(pen(200, 135, "pointerup"));
      view.svg.releasePointerCapture(1);
      view.onPointerEnd(pen(200, 135, "lostpointercapture", { button: -1, buttons: 0, pressure: 0 }));
      const cancelled = finish === "tap-without-contact";
      if (cancelled) { view.onKeyDown(space()); view.onKeyUp(space()); }
      if (finish === "unrelated-pointer") view.onPointerDown(pen(200, 135, "pointerdown", { pointerId: 2 }));
      view.onPointerRawUpdate(pen(200, 265, "pointerrawupdate", { buttons: 0, button: -1, pressure: 0 }));
      expect(pie.activeSector.id).toBe("top"); expect(releases).toBe(0);
      if (finish === "unrelated-contact") view.onPointerDown(pen(200, 200, "pointerdown"));
      if (finish === "distant-unrelated-contact") view.onPointerDown(pen(200, 265, "pointerdown"));
      advance(grace);
      expect(releases).toBe(1); expect(pie.section).toBe("tools");
      expect(view.toolHost.mode).toBe(cancelled ? null : "transform");
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
      view.abortActiveStroke(); advance(grace); expect(releases).toBe(1);
    }
  });

  test("pending Pie releases are discarded by cancellation, blur and destroy without a late action", () => {
    for (const held of [false, true]) for (const finish of ["pointercancel", "pointerout", "Escape", "blur", "destroy"]) {
      const { view, pie, pen, space, advance } = huionHarness();
      let releases = 0; pie.onRelease = () => releases++;
      view.onPointerMove(pen(200, 135)); view.onPointerEnd(pen(200, 135, "pointerup"));
      view.onKeyDown(space()); if (held) advance(350); else view.onKeyUp(space());
      if (finish === "Escape") view.onKeyDown({ code: "Escape", preventDefault() {}, stopPropagation() {} });
      else if (finish === "blur") view.onWindowBlur();
      else if (finish === "destroy") pie.destroy();
      else view.onPointerEnd(pen(200, 135, finish, { relatedTarget: null }));
      advance(6000);
      expect(pie.isOpen).toBe(false); expect(pie.pendingRelease).toBeNull(); expect(releases).toBe(0);
      expect(view.toolHost.mode).toBeNull(); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("a mapped Pie button resumes from raw contact after lost capture arrives before pointerup", () => {
    const { view, pie, pen, space, advance } = huionHarness();
    view.onKeyDown(space()); view.onKeyUp(space()); expect(pie.section).toBe("settings");
    view.onPointerEnd(pen(200, 200, "lostpointercapture", { button: 0, buttons: 0, pressure: 0 }));
    view.onPointerEnd(pen(200, 200, "pointerup"));
    advance(19);
    view.onPointerRawUpdate(pen(201, 200, "pointerrawupdate", { pressure: 0.25 }));
    advance(pieReleaseGraceMs);
    expect(pie.isOpen).toBe(true); expect(pie.section).toBe("settings");
    expect(pie.pendingRelease).toBeNull(); expect(view.drawing).toBe(true); expect(view.panState).toBeNull();
    view.abortActiveStroke();
  });

  test("button edges cannot extend a Huion pending lift beyond 800ms", () => {
    const { view, pie, pen, space, advance } = huionHarness();
    view.onKeyDown(space()); view.onPointerEnd(pen(200, 200, "pointerup"));
    advance(600); view.onKeyUp(space()); advance(50); view.onKeyDown(space());
    advance(149); expect(pie.isOpen).toBe(true);
    advance(1); expect(pie.isOpen).toBe(false); expect(view.drawing).toBe(false); expect(pie.sectionButton.isHeld).toBe(false);
    view.onKeyUp(space()); advance(6000); expect(pie.pendingRelease).toBeNull(); expect(view.engine.history.undoCount).toBe(0); pie.destroy();
  });
  });

   test("Pie sections keep six directions and a stationary pointer; settings dispatch only explicit actions", () => {
    const { PIE_SETTINGS_SECTORS, PIE_SECTORS } = require("../src/pie-menu");
    for (const sector of PIE_SETTINGS_SECTORS) {
      const { view, pie, pen, tap, advance, open } = sectionHarness();
      const data = view.getViewData(), pointer = pie.pointerEl, origin = { ...pie.menuCenter };
      tap(); expect(pie.section).toBe("settings"); expect(pie.menuEl.getAttribute("data-section")).toBe("settings");
      expect(pie.menuEl.children).toHaveLength(1);
      expect(pie.sectorEls.size).toBe(6); expect(pie.menuCenter).toEqual(origin); expect(pie.pointerEl).toBe(pointer);
      expect([...pie.sectorEls.values()].every(el => !el.hasAttribute("data-tool"))).toBe(true);
      expect([...pie.sectorEls.values()].filter(el => el.hasAttribute("data-pen"))).toHaveLength(1);
      expect(PIE_SETTINGS_SECTORS.map(item => item.angle)).toEqual(PIE_SECTORS.map(item => item.angle));
      const x = 200 + 65 * Math.cos(sector.angle * Math.PI / 180), y = 200 + 65 * Math.sin(sector.angle * Math.PI / 180);
      view.onPointerMove(pen(x, y)); expect(pie.activeSector.settingId).toBe(sector.settingId);
      view.onPointerEnd(pen(x, y, "pointerup"));
      advance(pieReleaseGraceMs);
      expect(view.lastPieSelection).toBe(sector.penId ? sector.id : undefined); expect(view.toolHost.mode).toBeNull(); expect(view.penId).toBe(sector.penId || "primary-pen");
      expect(view.getViewData()).toBe(data); expect(view.engine.history.undoCount).toBe(0); expect(view.panState).toBeNull();
      expect(view.drawing).toBe(false); expect(view.svg.hasPointerCapture(1)).toBe(false);
      advance(220); open(); expect(pie.section).toBe("tools"); expect(pie.menuEl.getAttribute("data-section")).toBe("tools");
      view.onPointerEnd(pen(200, 200, "pointerup"));
    }
  });

  test("Pie Space repeats and native button copies are one tap, in either press/release order, without panning", () => {
    for (const downOrder of ["native-first", "space-first"]) for (const upOrder of ["native-first", "space-first"]) {
      const { view, pie, pen, space, tap } = sectionHarness();
      const down = () => view.onPointerMove(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 3 }));
      const up = () => view.onPointerMove(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 1 }));
      if (downOrder === "native-first") { down(); view.onKeyDown(space()); } else { view.onKeyDown(space()); down(); }
      down(); view.onKeyDown(space({ repeat: true })); expect(pie.section).toBe("tools");
      view.onPointerMove(pen(240, 205, "pointerrawupdate", { buttons: 3, button: -1 }));
      expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull(); expect(view.spaceHeld).toBe(false);
      if (upOrder === "native-first") { up(); view.onKeyUp(space()); } else { view.onKeyUp(space()); up(); }
      expect(pie.section).toBe("settings"); expect(pie.sectionButton.isHeld).toBe(false);
      view.onKeyUp(space()); up(); expect(pie.section).toBe("settings");
      tap(); expect(pie.section).toBe("tools");
      view.onPointerEnd(pen(200, 200, "pointerup")); expect(view.toolHost.mode).toBeNull();
    }
  });

  test("a delayed complete Space/native copy merges once while rapid same-source Pie taps remain independent", () => {
    for (const first of ["space", "button"]) {
      const { view, pie, pen, tap, advance } = sectionHarness();
      const nativeTap = () => {
        view.onPointerMove(pen(200, 200, "pointerrawupdate", { buttons: 3, button: 2 }));
        view.onPointerMove(pen(200, 200, "pointerrawupdate", { buttons: 1, button: 2 }));
      };
      const a = first === "space" ? tap : nativeTap, b = first === "space" ? nativeTap : tap;
      a(); expect(pie.section).toBe("settings"); advance(20); b(); expect(pie.section).toBe("settings");
      a(); expect(pie.section).toBe("tools"); a(); expect(pie.section).toBe("settings");
      advance(100); b(); expect(pie.section).toBe("tools");
      view.onPointerEnd(pen(200, 200, "pointerup"));
    }
  });

  test("stale regular barrel packets cannot undo newer raw edges or terminate a held Pie contact", () => {
    const { view, pie, pen, advance } = sectionHarness();
    view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { buttons: 3, button: 2, timeStamp: 100 }));
    view.onPointerMove(pen(200, 200, "pointermove", { buttons: 1, button: 2, timeStamp: 90 }));
    view.onPointerEnd(pen(200, 200, "pointerup", { timeStamp: 90 }));
    expect(pie.sectionButton.isHeld).toBe(true); expect(pie.section).toBe("tools"); expect(pie.isOpen).toBe(true);
    expect(pie.cancelSelection).toBe(false);
    view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { buttons: 1, button: 2, timeStamp: 110 }));
    expect(pie.section).toBe("settings"); expect(pie.sectionButton.isHeld).toBe(false);
    view.onPointerMove(pen(200, 200, "pointermove", { buttons: 3, button: 2, timeStamp: 100 }));
    expect(pie.sectionButton.isHeld).toBe(false); expect(view.panState).toBeNull();
    view.onPointerEnd(pen(200, 200, "pointerup", { timeStamp: 120 })); advance(pieReleaseGraceMs); expect(view.drawing).toBe(false);
  });

  test("barrel-only driver packets and their pointerup/capture tail keep Pie open and its cursor suspended", () => {
    for (const stream of ["pointermove", "pointerrawupdate"]) for (const mapping of ["native", "mixed"]) {
      const { view, pie, pen, space, advance } = sectionHarness(), suspended = [];
      view.canvasCursor = { hasRecentRawMotion: () => false, setSuspended: value => suspended.push(value) };
      const move = event => stream === "pointerrawupdate" ? view.onPointerRawUpdate(event) : view.onPointerMove(event);
      if (mapping === "mixed") view.onKeyDown(space());
      // Some drivers replace tip+barrel (3) with barrel-only (2), even while
      // pressure still proves contact. Their zero-force packets also need no
      // invented tip-up on the first barrel edge.
      move(pen(200, 200, stream, { button: 0, buttons: 2, pressure: 0 }));
      expect(pie.isOpen).toBe(true); expect(view.drawing).toBe(true);
      move(pen(200, 200, stream, { button: 0, buttons: 2, pressure: .7 }));
      expect(pie.isOpen).toBe(true); expect(view.pressMode).toBe("pie");
      expect(view.svg.hasPointerCapture(1)).toBe(true);
      view.onPointerEnd(pen(200, 200, "pointerup", { button: 2, buttons: 0, pressure: 0 }));
      expect(pie.isOpen).toBe(true); expect(pie.section).toBe(mapping === "native" ? "settings" : "tools");
      // A barrel pointerup with no remaining DOM buttons implicitly releases
      // capture; document routing must keep owning the same Pie contact.
      view.svg.releasePointerCapture(1);
      view.onPointerEnd(pen(200, 200, "lostpointercapture", { button: -1, buttons: 0, pressure: 0 }));
      if (mapping === "mixed") view.onKeyUp(space());
      expect(pie.isOpen).toBe(true); expect(pie.section).toBe("settings");
      expect(suspended).toEqual([]); expect(view.scrollEl.classList.contains("is-pie")).toBe(true);
      expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull(); expect(view.spaceHeld).toBe(false);
      view.onPointerMove(pen(200, 135)); expect(pie.activeSector.settingId).toBe("width");
      view.onPointerEnd(pen(200, 135, "pointerup"));
      advance(pieReleaseGraceMs);
      expect(view.drawing).toBe(false); expect(suspended).toEqual([false]);
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("positive pressure with a temporarily missing tip bit cannot terminate a chorded Pie contact", () => {
    for (const stream of ["pointermove", "pointerrawupdate"]) {
      const { view, pie, pen, advance } = sectionHarness();
      const move = event => stream === "pointerrawupdate" ? view.onPointerRawUpdate(event) : view.onPointerMove(event);
      move(pen(200, 200, stream, { button: 2, buttons: 3 }));
      move(pen(200, 200, stream, { button: 0, buttons: 2, pressure: .6 }));
      expect(pie.isOpen).toBe(true); expect(view.svg.hasPointerCapture(1)).toBe(true);
      move(pen(200, 200, stream, { button: 2, buttons: 1 }));
      expect(pie.section).toBe("settings"); expect(pie.cancelSelection).toBe(false);
      view.onPointerEnd(pen(200, 200, "pointerup"));
      advance(pieReleaseGraceMs);
      expect(view.drawing).toBe(false); expect(view.panState).toBeNull(); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("a barrel capture tail does not suppress explicit cancellation or later unrelated capture loss", () => {
    for (const finish of ["pointercancel", "lostpointercapture"]) {
      const { view, pie, pen } = sectionHarness();
      view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 2, pressure: 0 }));
      view.onPointerEnd(pen(200, 200, "pointerup", { button: 2 }));
      expect(pie.isOpen).toBe(true);
      if (finish === "lostpointercapture") view.onPointerMove(pen());
      view.onPointerEnd(pen(200, 200, finish));
      expect(pie.isOpen).toBe(false); expect(view.drawing).toBe(false); expect(view.svg.hasPointerCapture(1)).toBe(false);
      expect(view.toolHost.mode).toBeNull(); expect(view.engine.getContentStrokes()).toHaveLength(0);
    }
  });

  test("Pie tracks raw motion without regular-copy jumps and ignores other pointers and modified/text Space", () => {
    const { view, pie, pen, space, tap, advance } = sectionHarness();
    for (const extra of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }, { isComposing: true }, { target: { tagName: "INPUT" } }]) {
      expect(pie.keyDown(space(extra))).toBe(false); expect(pie.sectionButton.isHeld).toBe(false);
    }
    view.onPointerMove(pen(200, 200, "pointerrawupdate", { pointerId: 2, button: 2, buttons: 3 }));
    expect(pie.sectionButton.isHeld).toBe(false); expect(view.panState).toBeNull();
    tap();
    view.canvasCursor = { hasRecentRawMotion: () => true, getPanAnchor: () => ({ clientX: 256, clientY: 233 }), setSuspended() {} };
    view.onPointerRawUpdate(pen(256, 233, "pointerrawupdate")); expect(pie.activeSector.id).toBe("lower-right");
    const transform = pie.pointerEl.getAttribute("transform");
    view.onPointerMove(pen(200, 135)); expect(pie.activeSector.id).toBe("lower-right"); expect(pie.pointerEl.getAttribute("transform")).toBe(transform);
    view.onPointerEnd(pen(200, 135, "pointerup")); expect(view.lastPieSelection).toBeUndefined(); expect(view.toolHost.mode).toBeNull();
    advance(pieReleaseGraceMs);
    expect(view.drawing).toBe(false); expect(view.engine.getContentStrokes()).toHaveLength(0);
  });

  test("native-only Pie page taps survive barrel pointerup, and button-held tip lift cancels without selection or pan", () => {
    for (const finish of ["normal", "tip-lift", "chorded-tip-lift", "simultaneous-release"]) {
      const { view, pie, pen, advance } = sectionHarness();
      view.onPointerMove(pen(200, 200, "pointerrawupdate", { buttons: 3, button: 2 }));
      if (finish === "normal") {
        view.onPointerEnd(pen(200, 200, "pointerup", { button: 2, buttons: 1, pressure: 1 }));
        expect(pie.isOpen).toBe(true); expect(pie.section).toBe("settings"); expect(view.drawing).toBe(true);
        view.onPointerEnd(pen(200, 135, "pointerup"));
        advance(pieReleaseGraceMs);
      } else {
        view.onPointerMove(pen(200, 135, "pointermove", { buttons: 3, button: -1 }));
        const type = finish === "chorded-tip-lift" ? "pointermove" : "pointerup";
        const event = pen(200, 135, type, { button: 0, buttons: finish === "simultaneous-release" ? 0 : 2, pressure: 0 });
        if (type === "pointermove") view.onPointerMove(event); else view.onPointerEnd(event);
        advance(pieReleaseGraceMs);
        expect(pie.isOpen).toBe(false); expect(pie.section).toBe("tools");
      }
      expect(view.lastPieSelection).toBeUndefined(); expect(view.toolHost.mode).toBeNull(); expect(view.panState).toBeNull();
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.svg.hasPointerCapture(1)).toBe(false);
      view.onPointerMove(pen(200, 135, "pointerrawupdate", { buttons: 0, button: 2, pressure: 0 }));
      expect(view.panState).toBeNull(); expect(pie.sectionButton.isHeld).toBe(false);
    }
  });

  test("switching Pie immediately highlights and releases the sector under a stationary pointer on either page", () => {
    const { PIE_SECTORS, PIE_SETTINGS_SECTORS, pieAction } = require("../src/pie-menu");
    for (const section of ["settings", "tools"]) for (const source of ["space", "native", "mixed"])
      for (const stream of ["pointermove", "pointerrawupdate"]) for (const direction of PIE_SECTORS) {
      const { view, pie, pen, space, tap, advance, attachSpacingUI } = sectionHarness(); attachSpacingUI();
      if (section === "tools") { tap(); advance(81); }
      const x = 200 + 65 * Math.cos(direction.angle * Math.PI / 180), y = 200 + 65 * Math.sin(direction.angle * Math.PI / 180);
      const move = sample => view[stream === "pointerrawupdate" ? "onPointerRawUpdate" : "onPointerMove"](sample);
      move(pen(x, y, stream, { pressure: 0 })); expect(pie.activeSector.id).toBe(direction.id);
      const pointer = pie.pointerEl, transform = pointer.getAttribute("transform"), center = pie.menuCenter, data = view.getViewData();
      const releases = [], onRelease = pie.onRelease; pie.onRelease = result => { releases.push(result); onRelease(result); };
      for (const expected of [section, section === "settings" ? "tools" : "settings", section]) {
        if (source !== "native") view.onKeyDown(space());
        if (source !== "space") move(pen(x, y, stream, { button: 2, buttons: 3, pressure: 0 }));
        if (source !== "space") view.onPointerEnd(pen(x, y, "pointerup", { button: 2, buttons: 1, pressure: 0 }));
        if (source !== "native") view.onKeyUp(space());
        const target = (expected === "settings" ? PIE_SETTINGS_SECTORS : PIE_SECTORS).find(item => item.id === direction.id);
        expect(pie.section).toBe(expected); expect(pie.activeSector).toEqual(target); expect(pie.sectionGuard).toBeNull();
        expect(pie.sectorEls.get(direction.id).classList.contains("is-active")).toBe(true);
        expect([...pie.sectorEls.values()].filter(el => el.classList.contains("is-active"))).toHaveLength(1);
        expect(pie.pointerEl).toBe(pointer); expect(pointer.getAttribute("transform")).toBe(transform); expect(pie.menuCenter).toBe(center);
        expect(releases).toEqual([]); expect(view.toolHost.mode).toBeNull(); expect(view.penId).toBe("primary-pen");
      }
      const selected = pie.activeSector;
      view.onPointerEnd(pen(x, y, "pointerup")); advance(pieReleaseGraceMs);
      expect(releases).toHaveLength(1); expect(releases[0].action).toEqual(pieAction(selected));
      expect(view.toolHost.mode).toBe(selected.toolId || null); expect(view.penId).toBe(selected.penId || "primary-pen");
      expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull(); expect(view.drawing).toBe(false);
      expect(view.getViewData()).toBe(data); expect(view.engine.history.undoCount).toBe(0); pie.destroy();
    }
  });

  test("Pie selection resets through center and cancellation keeps the current field tool and selected pen", () => {
    for (const finish of ["center", "Escape", "Escape+suggestion", "pointercancel", "lostpointercapture", "blur", "clear"]) {
      const { view, pie, pen, tap, advance } = sectionHarness("scissors");
      view.penId = "accent-pen"; view.onPointerMove(pen(200, 135)); tap();
      view.onPointerMove(pen(200, 200)); expect(pie.sectionGuard).toBeNull();
      if (finish === "center") view.onPointerEnd(pen(200, 200, "pointerup"));
      else if (finish.startsWith("Escape")) {
        if (finish === "Escape+suggestion") view.symbolSuggestion = { isAvailable: true, hide() {} };
        view.onKeyDown({ code: "Escape", preventDefault() {}, stopPropagation() {} });
      }
      else if (finish === "blur") view.onWindowBlur();
      else if (finish === "clear") view.clear();
      else view.onPointerEnd(pen(200, 135, finish));
      advance(pieReleaseGraceMs);
      expect(pie.isOpen).toBe(false); expect(view.drawing).toBe(false); expect(view.svg.hasPointerCapture(1)).toBe(false);
      expect(view.penId).toBe("accent-pen"); expect(view.toolHost.mode).toBe(finish === "clear" ? null : "scissors");
      expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("Pie consumes a held Space tail after cancellation or tip-up without opening actions or starting a pan", () => {
    for (const finish of ["tip-up", "Escape", "pointercancel", "lostpointercapture"]) {
      const { view, pie, pen, space } = sectionHarness();
      view.onKeyDown(space()); view.onPointerMove(pen(200, 135));
      if (finish === "Escape") view.onKeyDown({ code: "Escape", preventDefault() {}, stopPropagation() {} });
      else view.onPointerEnd(pen(200, 135, finish === "tip-up" ? "pointerup" : finish));
      view.onKeyDown(space({ repeat: true })); view.onKeyUp(space());
      expect(pie.section).toBe("tools"); expect(pie.sectionButton.isHeld).toBe(false); expect(view.spaceHeld).toBe(false);
      expect(view.toolHost.mode).toBeNull(); expect(view.panState).toBeNull(); expect(view.alternativeButton.press).toBeNull();
      expect(view.engine.history.undoCount).toBe(0); expect(view.engine.getContentStrokes()).toHaveLength(0);
    }
  });

  test("Pie slides full-size leaves from the center in a clockwise fan over its intact underlay", () => {
    const elements = page => [page.badges,
      ...[...page.petals.values()].flatMap(petal => [petal.revealCircle, petal.element, petal.content])];
    const transform = (page, petal, travel) => {
      const distance = (travel - 1) * page.slideDistance, angle = petal.angle * Math.PI / 180;
      return `translate(${Math.cos(angle) * distance}px, ${Math.sin(angle) * distance}px)`;
    };
    for (const finish of ["retarget", "close", "destroy", "reduced-motion"]) {
      const { pie, view, pen, tap, advance, timers } = sectionHarness();
      const listeners = new Set();
      pie.motionQuery = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
      const animations = [];
      const animate = element => { element.animate = (keyframes, options) => { const animation = { element, keyframes, options, cancel() { this.cancelled = true; } };
        animations.push(animation); return animation; }; };
      for (const page of [...pie.pages.values(), ...pie.transitionLayers]) for (const element of elements(page)) animate(element);
      const svg = pie.pointerEl.parentNode, pointer = pie.pointerEl, pages = [...pie.pages.values()], origin = pie.menuCenter;
      tap();
      expect(animations).toHaveLength(38); expect(pie.motion.segment.duration).toBe(420);
      expect(pie.pageLayer.children).toHaveLength(2); expect(listeners.size).toBe(1);
      const incoming = pie.pages.get("settings"), petal = incoming.petals.get("top");
      const growing = animations.find(animation => animation.element === petal.element);
      expect(growing.keyframes.map(frame => frame.transform)).toEqual([transform(incoming, petal, 0), transform(incoming, petal, 1)]);
      expect(animations.find(animation => animation.element === petal.revealCircle).keyframes.map(frame => frame.transform)).toEqual(["scale(1)", "scale(1)"]);
      expect(petal.artwork.contains(petal.rim)).toBe(true);
      expect(pie.menuEl.querySelectorAll(".graphite-pie-reveal-edge")).toHaveLength(0);
      expect(animations.find(animation => animation.element === petal.element).keyframes.map(frame => frame.opacity)).toEqual([1, 1]);
      expect(growing.options.duration).toBe(190); expect(growing.options.delay).toBe(0);
      expect([...incoming.petals.values()].map(petal => animations.find(animation => animation.element === petal.element).options.delay)).toEqual([0, 46, 92, 138, 184, 230]);
      expect(pie.motion.segment.tracks.filter(track => track.page === incoming && track.id).map(track => track.id)).toEqual(["top", "upper-right", "lower-right", "bottom", "lower-left", "upper-left"]);
      const outgoing = pie.pages.get("tools"), oldPetal = outgoing.petals.get("top");
      expect(animations.find(animation => animation.element === oldPetal.element).keyframes.map(frame => frame.opacity)).toEqual([0, 0]);
      expect(animations.find(animation => animation.element === oldPetal.revealCircle).keyframes.map(frame => frame.transform)).toEqual(["scale(1)", "scale(1)"]);
      const base = pie.motion.trails[0];
      expect(base.section).toBe("tools"); expect(base.base).toBe(true); expect(base.animations).toHaveLength(0);
      expect([...base.petals.values()].every(petal => Number(petal.element.style.opacity) === 1 && petal.element.style.transform === "translate(0px, 0px)")).toBe(true);
      expect(pie.pageLayer.children.at(-1)).toBe(pie.pageEl);
      if (finish === "retarget") {
        growing.effect = { getComputedTiming: () => ({ progress: .4 }) };
        growing.currentTime = 70;
        const painted = pie.motion.sample().get(incoming).petals.get("top");
        tap(); expect(growing.cancelled).toBe(true);
        const trail = pie.motion.trails.at(-1), savedPetal = trail.petals.get("top");
        const continuing = animations.findLast(animation => animation.element === savedPetal.element);
        expect(savedPetal.element.style.transform).toBe(transform(incoming, petal, painted.travel));
        expect(continuing.keyframes).toEqual(growing.keyframes); expect(continuing.options).toEqual(growing.options);
        expect(continuing.currentTime).toBe(70);
        expect(pie.motion.segment.overlay).toBe(outgoing); expect(pie.pageLayer.children.at(-1)).toBe(outgoing.element);
        const forward = animations.findLast(animation => animation.element === oldPetal.element);
        expect(forward.keyframes.map(frame => frame.transform)).toEqual([transform(outgoing, oldPetal, 0), transform(outgoing, oldPetal, 1)]);
        advance(420);
      }
      else if (finish === "close") { view.onPointerEnd(pen(200, 200, "pointerup")); advance(pieReleaseGraceMs); }
      else if (finish === "destroy") pie.destroy();
      else { pie.motionQuery.matches = true; for (const listener of [...listeners]) listener(); }
      expect(animations.every(animation => animation.cancelled)).toBe(true); expect(listeners.size).toBe(0);
      expect(pie.motion.trails).toHaveLength(0); expect(pie.transitionLayers.every(layer => !layer.active && !layer.animations.length)).toBe(true);
      if (finish !== "destroy") {
        expect(pie.pageLayer.children).toHaveLength(2); expect(pie.menuCenter).toBe(origin);
        expect(pie.pointerEl).toBe(pointer); expect(pointer.parentNode).toBe(svg);
        expect(pages.every(page => page.element.parentNode === pie.pageLayer)).toBe(true);
      }
      if (finish === "reduced-motion") { tap(); expect(animations).toHaveLength(38); expect(pie.pageLayer.children).toHaveLength(2); }
      pie.destroy(); expect(timers.size).toBe(0);
    }
  });

  test("Pie keeps hovered artwork highlighted across section switches and follows new hover during the fan", () => {
    const { pie, view, pen, tap, timers } = sectionHarness();
    for (const page of [...pie.pages.values(), ...pie.transitionLayers]) for (const element of [page.badges,
      ...[...page.petals.values()].flatMap(petal => [petal.revealCircle, petal.element, petal.content])]) {
      element.animate = () => ({ effect: { getComputedTiming: () => ({ progress: .4 }) }, cancel() {} });
    }
    const hovered = id => {
      for (const page of pie.pages.values()) {
        expect([...page.sectorEls].filter(([, element]) => element.classList.contains("is-active")).map(([key]) => key)).toEqual(id ? [id] : []);
        expect([...page.contentEls].filter(([, element]) => element.classList.contains("is-active")).map(([key]) => key)).toEqual(id ? [id] : []);
      }
    };
    view.onPointerMove(pen(200, 135)); hovered("top");
    const cleared = [];
    for (const page of pie.pages.values()) for (const element of [page.sectorEls.get("top"), page.contentEls.get("top")]) {
      const toggle = element.classList.toggle;
      element.classList.toggle = (name, active) => { if (name === "is-active" && !active) cleared.push(element); return toggle(name, active); };
    }
    tap(); hovered("top"); expect(cleared).toHaveLength(0);
    const underlay = pie.motion.trails[0], source = pie.pages.get(underlay.section);
    expect(underlay.petals.get("top").artwork.getAttribute("href")).toBe(`#${source.petals.get("top").artwork.getAttribute("id")}`);
    view.onPointerMove(pen(256, 233)); hovered("lower-right");
    expect(pie.motion.segment.mode).toBe("fan");
    tap(); hovered("lower-right"); expect(pie.motion.trails.length).toBeGreaterThan(1);
    view.onPointerMove(pen(144, 233)); hovered("lower-left");
    view.onPointerMove(pen(200, 200)); hovered(null);
    pie.destroy(); expect(timers.size).toBe(0);
  });

  test("Pie repeated switches overlay forward fans without layout reads, allocation or an expanding layer pool", () => {
    const { pie, tap, advance, timers } = sectionHarness(), listeners = new Set(), animations = [];
    pie.motionQuery = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
    const pages = [...pie.pages.values()];
    for (const page of [...pages, ...pie.transitionLayers]) for (const element of [page.badges,
      ...[...page.petals.values()].flatMap(petal => [petal.revealCircle, petal.element, petal.content])]) element.animate = (keyframes, options) => {
      const animation = { element, keyframes, options, effect: { getComputedTiming: () => ({ progress: .35 }) }, cancel() { this.cancelled = true; } };
      animations.push(animation); return animation;
    };
    tap();
    const folded = pie.motion.sample().get(pie.pages.get("settings")), layers = [...pie.transitionLayers];
    const fail = operation => () => { throw new Error(`Pie overlay performed ${operation}`); };
    pie.doc.createElement = pie.doc.createElementNS = fail("DOM allocation"); pie.win.getComputedStyle = fail("style read");
    const descendants = element => [element, ...element.children.flatMap(descendants)];
    const nodes = descendants(pie.menuEl);
    for (const element of nodes) { element.getBoundingClientRect = fail("layout read"); element.cloneNode = fail("snapshot clone"); }
    tap();
    expect(pie.section).toBe("tools");
    const toolPage = pie.pages.get("tools"), toolPetal = toolPage.petals.get("top");
    const growing = animations.findLast(animation => animation.element === toolPetal.element);
    expect(growing.keyframes[0].opacity).toBe(1); expect(growing.options.duration).toBe(190);
    expect(pie.motion.segment.start.get(toolPage).petals.get("top").travel).toBe(0);
    expect(pie.motion.segment.end.get(toolPage).petals.get("top").travel).toBe(1);
    const page = pie.pages.get("settings"), trail = pie.motion.trails.at(-1), petal = trail.petals.get("top");
    const distance = (folded.petals.get("top").travel - 1) * page.slideDistance, angle = petal.angle * Math.PI / 180;
    expect(petal.element.style.transform).toBe(`translate(${Math.cos(angle) * distance}px, ${Math.sin(angle) * distance}px)`);
    expect(petal.artwork.getAttribute("href")).toBe(`#${page.petals.get("top").artwork.getAttribute("id")}`);
    const continuing = animations.findLast(animation => animation.element === petal.element);
    expect(continuing.keyframes.at(-1).transform).toBe("translate(0px, 0px)");
    tap(); expect(continuing.cancelled).not.toBe(true);
    for (let i = 0; i < 80; i++) {
      tap(); expect(pie.pageLayer.children).toHaveLength(2); expect(pie.motion.animations).toHaveLength(38); expect(listeners.size).toBe(1);
      expect(pages.every(page => pie.pages.get(page.section) === page)).toBe(true);
      expect(pie.transitionLayers).toEqual(layers); expect(pie.motion.trails.length).toBeLessThanOrEqual(layers.length);
      expect(pie.motion.trails[0].base).toBe(true);
      const incoming = pie.pages.get(pie.section);
      expect([...pie.motion.segment.start.get(incoming).petals.values()].every(state => state.travel === 0)).toBe(true);
      expect([...pie.motion.segment.end.get(incoming).petals.values()].every(state => state.travel === 1)).toBe(true);
    }
    expect(descendants(pie.menuEl)).toHaveLength(nodes.length);
    const complete = pie.motion.trails.at(-1), older = pie.motion.trails.slice(0, -1), retired = older.flatMap(layer => layer.animations);
    for (const animation of complete.animations) animation.playState = "finished";
    tap();
    expect(pie.motion.trails[0]).toBe(complete); expect(complete.base).toBe(true); expect(complete.animations).toHaveLength(0);
    expect(retired.every(animation => animation.cancelled)).toBe(true);
    expect(older.filter(layer => !pie.motion.trails.includes(layer)).every(layer => !layer.active && !layer.animations.length)).toBe(true);
    advance(420); expect(pie.motion.animations).toHaveLength(0); expect(listeners.size).toBe(0);
    expect([...pie.pages.get(pie.section).petals.values()].every(petal => Number(petal.element.style.opacity) === 1)).toBe(true);
    expect([...pie.pages.get(pie.section === "tools" ? "settings" : "tools").petals.values()].every(petal => Number(petal.element.style.opacity) === 0)).toBe(true);
    expect(pie.motion.trails).toHaveLength(0); expect(animations.every(animation => animation.cancelled)).toBe(true);
    pie.destroy(); expect(timers.size).toBe(0);
  });

  test("Pie hidden-window fallback, unsupported animation and cancellation settle the selected page", () => {
    for (const finish of ["hidden", "unsupported", "cancel"]) {
      const { pie, tap, advance, timers } = sectionHarness(), animations = [], listeners = new Set();
      pie.motionQuery = { matches: false, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
      if (finish !== "unsupported") for (const page of [...pie.pages.values(), ...pie.transitionLayers]) for (const element of [page.badges,
        ...[...page.petals.values()].flatMap(petal => [petal.revealCircle, petal.element, petal.content])]) {
        element.animate = () => { const animation = { playState: "running", currentTime: 10, cancel() { this.cancelled = true; } }; animations.push(animation); return animation; };
      }
      tap(); expect(pie.section).toBe("settings");
      if (finish === "hidden") { pie.doc.visibilityState = "hidden"; advance(420); }
      else if (finish === "cancel") animations[0].oncancel();
      expect(pie.motion.animations).toHaveLength(0); expect(animations.every(animation => animation.cancelled)).toBe(true);
      expect(pie.pageLayer.children.at(-1)).toBe(pie.pageEl); expect(listeners.size).toBe(0);
      expect([...pie.pages.get("settings").petals.values()].every(petal => Number(petal.content.style.opacity) === 1)).toBe(true);
      expect([...pie.pages.get("tools").petals.values()].every(petal => Number(petal.element.style.opacity) === 0)).toBe(true);
      pie.destroy(); expect(timers.size).toBe(0);
    }
  });

  test("Pie cancels on leaving pen range and consumes its native release after the driver assigns a new pointer ID", () => {
    const { view, pie, pen } = sectionHarness();
    view.onPointerMove(pen(200, 200, "pointerrawupdate", { buttons: 3, button: 2 }));
    view.onPointerEnd(pen(200, 200, "pointerout", { relatedTarget: null, buttons: 3 }));
    expect(pie.isOpen).toBe(false); expect(view.drawing).toBe(false); expect(view.svg.hasPointerCapture(1)).toBe(false);
    view.onPointerMove(pen(250, 220, "pointerrawupdate", { pointerId: 7, buttons: 0, button: 2 }));
    expect(pie.sectionButton.isHeld).toBe(false); expect(view.panState).toBeNull(); expect(pie.section).toBe("tools");
    expect(view.engine.history.undoCount).toBe(0);
  });

  test("blur clears Pie-held button state but still swallows a delayed native release after refocus", () => {
    const { view, pie, pen } = sectionHarness();
    view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { button: 2, buttons: 3 }));
    view.onWindowBlur(); expect(pie.sectionButton.isHeld).toBe(false); expect(view.drawing).toBe(false);
    view.onPointerMove(pen(210, 210, "pointermove", { button: 2, buttons: 0, pointerId: 9 }));
    expect(view.panState).toBeNull(); expect(view.toolHost.mode).toBeNull(); expect(pie.section).toBe("tools");
    view.onPointerDown(pen(210, 210, "pointerdown", { pointerId: 9 }));
    expect(pie.sectionButton.nativeSeen).toBe(false); expect(view.drawing).toBe(true);
    view.abortActiveStroke(); expect(view.engine.getContentStrokes()).toHaveLength(0);
  });

  test("capture-loss tails after a button-held Pie tip-up cannot seed a tool pan or double-button exit", () => {
    const { view, pie, pen } = sectionHarness("scissors");
    view.onPointerRawUpdate(pen(200, 200, "pointerrawupdate", { buttons: 3, button: 2 }));
    view.onPointerEnd(pen(200, 135, "pointerup", { buttons: 2, button: 0 }));
    expect(pie.isOpen).toBe(false); expect(pie.sectionButton.isHeld).toBe(true);
    view.onPointerEnd(pen(200, 135, "lostpointercapture", { buttons: 2, button: -1 }));
    expect(view.alternativeButton.press).toBeNull(); expect(view.panState).toBeNull(); expect(view.toolHost.mode).toBe("scissors");
    view.onPointerMove(pen(200, 135, "pointermove", { buttons: 0, button: 2 }));
    expect(pie.sectionButton.isHeld).toBe(false); expect(view.panState).toBeNull(); expect(view.lastSpaceTap).toBeNull();
  });

  test("Pie fits all six targets at viewport corners and never selects merely because its opening center was inset", () => {
    for (const [x, y] of [[3, 3], [317, 3], [3, 237], [317, 237]]) {
      const { view, pie, pen, advance, tick } = sectionHarness();
      view.abortActiveStroke(); pie.win.innerWidth = 320; pie.win.innerHeight = 240;
      view.onPointerDown(pen(x, y, "pointerdown")); advance(0); tick(16); tick(32);
      const center = { ...pie.menuCenter };
      const radius = pie.geometry.outerRadius * pie.geometry.scale;
      expect(center.x - radius).toBeGreaterThanOrEqual(8); expect(center.x + radius).toBeLessThanOrEqual(312);
      expect(center.y - radius).toBeGreaterThanOrEqual(8); expect(center.y + radius).toBeLessThanOrEqual(232);
      expect(pie.sectionGuard).toEqual({ x, y }); pie.toggleSection(); expect(pie.menuCenter).toEqual(center);
      expect(pie.sectionGuard).toEqual({ x, y }); expect(pie.activeSector).toBeNull();
      view.onPointerEnd(pen(x, y, "pointerup")); advance(pieReleaseGraceMs);
      expect(view.lastPieSelection).toBeUndefined(); expect(view.toolHost.mode).toBeNull();
      expect(view.engine.getContentStrokes()).toHaveLength(0);
    }
  });

  test("the Pie settings test pad shares section input, smoothing edits, reserved feedback and cleanup", async () => {
    const pieReleaseGraceMs = require("../src/pie-menu").PIE_HUION_RELEASE_GRACE_MS;
    const { pie: initial, advance, tick } = sectionHarness();
    const doc = initial.doc, win = doc.defaultView, listeners = new Map(), documentListeners = new Map(); initial.destroy();
    win.addEventListener = (name, fn) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); };
    win.removeEventListener = (name, fn) => listeners.get(name)?.delete(fn);
    doc.addEventListener = (name, fn) => { if (!documentListeners.has(name)) documentListeners.set(name, new Set()); documentListeners.get(name).add(fn); };
    doc.removeEventListener = (name, fn) => documentListeners.get(name)?.delete(fn);
    doc.createElement = tag => { const el = new Element(); el.ownerDocument = doc; el.tagName = tag.toUpperCase(); if (tag === "canvas") el.getContext = () => null; return el; };
    doc.createElementNS = (_, tag) => doc.createElement(tag); doc.body.ownerDocument = doc;
    win.getComputedStyle = () => ({ color: "rgb(34, 34, 34)", getPropertyValue: () => "#4488cc" });
    win.queueMicrotask = fn => fn();
    const Modal = require("../src/pie-settings").createPieSettingsModal(class {}, class {});
    let writes = 0;
    const plugin = { debugSettings: { pieMenu: { huionFix: true } }, penSettings: { smoothing: 50 }, updatePieSettings() {},
      async updatePenSettings(partial) { writes++; this.penSettings = partial; } };
    const modal = new Modal({}, plugin), panel = new Element();
    panel.ownerDocument = doc; modal.contentEl = initial.container; modal.settings = { holdDelayMs: 0, fastMs: 20, maxPressure: .7, huionFix: true };
    modal.buildTestPanel(panel);
    const pad = panel.querySelectorAll(".graphite-pie-test-pad")[0];
    let time = 0;
    const pointer = (type, y = 200, extra = {}) => ({ type, pointerId: 3, pointerType: "mouse", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1,
      pressure: type === "pointerup" ? 0 : 1, timeStamp: ++time,
      clientX: 200, clientY: y, preventDefault() {}, stopPropagation() {}, target: pad, ...extra });
    const emit = (type, event) => { for (const fn of [...(listeners.get(type) || [])]) fn(event); };
    const space = { code: "Space", key: " ", target: pad, preventDefault() {}, stopPropagation() {} };
    const open = (extra = {}) => { pad.events.pointerdown(pointer("pointerdown", 200, extra)); advance(0); tick(16); tick(32); expect(modal.testPie.isOpen).toBe(true); };
    doc.activeElement = { tagName: "INPUT" };
    open(); expect(doc.activeElement).toBe(pad); emit("keydown", space); emit("keyup", space); expect(modal.testPie.section).toBe("settings");
    pad.events.pointerup(pointer("pointerup", 233, { clientX: 144 })); expect(modal.statusEl.textContent).toContain("зарезервирован");
    open(); emit("keydown", space); emit("keyup", space);
    pad.events.pointercancel(pointer("pointercancel", 135)); expect(modal.statusEl.textContent).toBe("Меню отменено без выбора.");
    open(); emit("keydown", { code: "Escape", preventDefault() {}, stopPropagation() {} });
    expect(modal.testPointerId).toBeNull(); expect(modal.testPie.isOpen).toBe(false); expect(pad.hasPointerCapture(3)).toBe(false);
    for (const stream of ["pointermove", "pointerrawupdate"]) {
      const pen = (type, y, extra = {}) => pointer(type, y, { pointerType: "pen", ...extra });
      open({ pointerType: "pen" });
      pad.events[stream](pen(stream, 200, { button: 0, buttons: 2, pressure: 0 }));
      expect(modal.testPie.isOpen).toBe(true); expect(modal.testPointerId).toBe(3);
      pad.events.pointerup(pen("pointerup", 200, { button: 2 }));
      pad.releasePointerCapture(3); pad.events.lostpointercapture(pen("lostpointercapture", 200, { button: -1, buttons: 0, pressure: 0 }));
      expect(modal.testPie.isOpen).toBe(true); expect(modal.testPie.section).toBe("settings");
      pad.events.pointermove(pen("pointermove", 233, { clientX: 144 })); pad.events.pointerup(pen("pointerup", 233, { clientX: 144 }));
      advance(pieReleaseGraceMs);
      expect(modal.testPointerId).toBeNull(); expect(modal.statusEl.textContent).toContain("зарезервирован");
    }
    // The physical pen's Space mapping interrupts the DOM tip on both edges,
    // while real motion can move its next contact far beyond the former point.
    const pen = (type, extra = {}) => pointer(type, 200, { pointerType: "pen", ...extra });
    for (const pressure of [.380859375, 0]) for (const holdMs of [18, 350]) {
      open({ pointerType: "pen" });
      pad.events.pointerup(pen("pointerup"));
      advance(66); pad.releasePointerCapture(3);
      pad.events.lostpointercapture(pen("lostpointercapture", { buttons: 0, button: -1, pressure: 0 }));
      emit("keydown", space); advance(holdMs);
      expect(modal.testPie.isOpen).toBe(true); expect(modal.testPointerId).toBeNull(); expect(pad.hasPointerCapture(3)).toBe(false);
      if (holdMs > pieReleaseGraceMs) emit("keyup", space);
      pad.events.pointerdown(pen("pointerdown", { clientX: 245, pressure }));
      expect(modal.testPie.isOpen).toBe(true); expect(pad.hasPointerCapture(3)).toBe(true);
      pad.events.pointerup(pen("pointerup", { clientX: 245 })); emit("keyup", space);
      advance(18); pad.events.pointerdown(pen("pointerdown", { clientX: 285, pressure }));
      advance(pieReleaseGraceMs);
      expect(modal.testPie.section).toBe("settings"); expect(modal.testPointerId).toBe(3);
      pad.events.pointermove(pointer("pointermove", 233, { pointerType: "pen", clientX: 144, pressure }));
      pad.events.pointerup(pointer("pointerup", 233, { pointerType: "pen", clientX: 144 })); advance(pieReleaseGraceMs);
      expect(modal.testPointerId).toBeNull(); expect(modal.statusEl.textContent).toContain("зарезервирован");
    }
    // The same real setting is edited in the pad, without a document or tool.
    open(); pad.events.pointermove(pointer("pointermove", 167, { clientX: 256 }));
    const transform = modal.testPie.pointerEl.getAttribute("transform");
    emit("keydown", space); emit("keyup", space);
    expect(modal.testPie.activeSector.settingId).toBe("smoothing"); expect(modal.smoothingPanel.state).toBe("preview");
    expect(modal.testPie.pointerEl.getAttribute("transform")).toBe(transform);
    const element = modal.smoothingPanel.element;
    expect(element.inert).toBe(true); expect(modal.smoothingPanel.control.readout.textContent).toBe("50%");
    pad.events.pointerup(pointer("pointerup", 167, { clientX: 256 }));
    expect(modal.smoothingPanel.state).toBe("pinned"); expect(modal.smoothingPanel.element).toBe(element);
    const control = modal.smoothingPanel.control;
    control.rail.getBoundingClientRect = () => ({ left: 400, right: 600, width: 200 });
    modal.smoothingPanel.handlePointer(pointer("pointerdown", 170, { clientX: 400, target: control.slider }));
    modal.smoothingPanel.handlePointer(pointer("pointerup", 170, { clientX: 400, target: control.slider }));
    await Promise.resolve(); await Promise.resolve();
    expect(plugin.penSettings.smoothing).toBe(0); expect(writes).toBe(1); expect(modal.statusEl.textContent).toContain("сглаживание 0%");
    expect(modal.testPie.labelEls.get("upper-right").detail.textContent).toBe("0%");
    // The global toggle reaches the existing test pad without losing its draft.
    modal.smoothingPanel.reset(); modal.setHuionFix(false);
    expect(modal.settings.huionFix).toBe(false); expect(modal.settings.fastMs).toBe(20);
    open({ pointerType: "pen" });
    pad.events.pointerup(pen("pointerup")); advance(124); expect(modal.testPie.isOpen).toBe(true);
    advance(1); expect(modal.testPointerId).toBeNull(); expect(modal.testPie.isOpen).toBe(false);
    modal.setHuionFix(true); open({ pointerType: "pen" });
    pad.events.pointerup(pen("pointerup")); emit("keydown", space);
    modal.setHuionFix(false);
    expect(modal.testPointerId).toBeNull(); expect(modal.testPie.releaseTimer).toBeNull(); expect(pad.hasPointerCapture(3)).toBe(false);
    emit("keyup", space); advance(6000); expect(modal.testPie.isOpen).toBe(false);
    expect([...listeners.values()].reduce((sum, list) => sum + list.size, 0)).toBe(6);
    modal.onClose(); expect([...listeners.values()].every(list => list.size === 0)).toBe(true);
    expect([...documentListeners.values()].every(list => list.size === 0)).toBe(true);
  });

  test("the settings test pad resets each field on either page using shared preferences and reports persistence errors", async () => {
    const { normalizePenSettings, PEN_DEFAULTS } = require("../src/pen-settings");
    for (const section of ["tools", "settings"]) for (const id of ["width", "smoothing", "color"]) {
      const { pie: initial, advance, tick } = sectionHarness(), doc = initial.doc, win = doc.defaultView;
      initial.destroy();
      doc.createElement = tag => { const el = new Element(); el.ownerDocument = doc; el.tagName = tag.toUpperCase(); if (tag === "canvas") el.getContext = () => null; return el; };
      doc.createElementNS = (_, tag) => doc.createElement(tag);
      win.getComputedStyle = () => ({ color: "rgb(34, 34, 34)", getPropertyValue: () => "#4488cc" });
      win.queueMicrotask = fn => fn();
      const original = normalizePenSettings({ width: 4, smoothing: 75, color: "#123456", penType: "handwriting" }), writes = [];
      let failed = false;
      const plugin = { debugSettings: {}, penSettings: original, updatePieSettings() {}, async updatePenSettings(partial) {
        if (failed) throw new Error("disk full");
        writes.push(partial); this.penSettings = normalizePenSettings({ ...this.penSettings, ...partial }); modal.refreshPenSettings();
      } };
      const Modal = require("../src/pie-settings").createPieSettingsModal(class {}, class {}), modal = new Modal({}, plugin), panel = doc.createElement("div");
      modal.contentEl = initial.container; modal.settings = { holdDelayMs: 0, fastMs: 20, maxPressure: .7 }; modal.buildTestPanel(panel);
      const pad = panel.querySelectorAll(".graphite-pie-test-pad")[0], pie = modal.testPie;
      let time = 0;
      const pointer = (type, x = 200, y = 200) => ({ type, pointerId: 3, pointerType: "mouse", isPrimary: true, button: 0,
        buttons: type === "pointerup" ? 0 : 1, pressure: type === "pointerup" ? 0 : 1, timeStamp: ++time, clientX: x, clientY: y,
        preventDefault() {}, stopPropagation() {}, target: pad });
      const point = () => { const angle = pie.resetBadgeEls.get(id).target.angle * Math.PI / 180, radius = (pie.geometry.resetInnerRadius + 12) * pie.geometry.scale;
        return [pie.menuCenter.x + radius * Math.cos(angle), pie.menuCenter.y + radius * Math.sin(angle)]; };
      const open = () => {
        pad.events.pointerdown(pointer("pointerdown")); advance(0); tick(16); tick(32); expect(pie.isOpen).toBe(true);
        if (section === "settings") pie.toggleSection();
      };
      const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
      open(); pad.events.pointermove(pointer("pointermove", ...point())); expect(writes).toEqual([]);
      pad.events.pointerup(pointer("pointerup", ...point())); await flush();
      expect(writes).toEqual([{ [id]: PEN_DEFAULTS[id] }]); expect(plugin.penSettings).toEqual({ ...original, [id]: PEN_DEFAULTS[id] });
      expect(modal.testPointerId).toBeNull(); expect(pad.hasPointerCapture(3)).toBe(false); expect(modal.smoothingPanel.pinned).toBe(false);
      expect(modal.statusEl.textContent).toContain("Применяется к новым штрихам");
      plugin.penSettings = original; modal.refreshPenSettings(); failed = true;
      open(); pad.events.pointermove(pointer("pointermove", ...point())); pad.events.pointerup(pointer("pointerup", ...point())); await flush();
      expect(writes).toHaveLength(1); expect(plugin.penSettings).toEqual(original);
      expect(modal.statusEl.textContent).toContain("Не удалось сохранить"); modal.onClose();
    }
  });

  test("accent pen uses the ordinary ink path with theme-red preview, primitive recognition, history and reload", () => {
    const {view,event,attachColors,tick}=harness();attachColors();
    expect(view.selectPen("accent-pen")).toBe(true);
    expect(view.toolHost.mode).toBeNull();expect(view.toolStatusEl.hidden).toBe(true);
    expect(view.scrollEl.classList.contains("has-field-tool")).toBe(false);
    view.onPointerDown(event(40,90,"pointerdown"));
    expect(view.pressMode).toBe("ink");expect(view.toolHost.busy).toBe(false);
    expect(view.activePath.classList.contains("graphite-own-color")).toBe(true);
    expect(view.activePath.style["--graphite-stroke-color"]).toContain("--color-red");
    view.onPointerMove(event(200,90));tick();view.onPointerEnd(event(400,90,"pointerup"));
    expect(view.engine.getWetStrokes()).toHaveLength(1);
    expect(view.engine.getWetStrokes()[0].color).toEqual({kind:"theme",role:"red"});
    view.engine.undo();expect(view.engine.getContentStrokes()).toHaveLength(0);
    view.engine.redo();expect(view.engine.getContentStrokes()[0].color).toEqual({kind:"theme",role:"red"});
    view.engine.preparePrimitiveStrokes();view.engine.compileWetStrokes();
    const stroke=view.engine.getContentStrokes()[0];
    expect(stroke.primitive).toBe("line");expect(stroke.color).toEqual({kind:"theme",role:"red"});
    const loaded=new (require("../engine").GraphiteEngine)();loaded.load(view.getViewData());
    expect(loaded.getContentStrokes()[0].color).toEqual({kind:"theme",role:"red"});
    const { PIE_SETTINGS_SECTORS, pieSectorForPen } = require("../src/pie-menu");
    view.applyPieSelection(pieSectorForPen(PIE_SETTINGS_SECTORS.find(sector => sector.penId === "accent-pen"), view.penId));expect(view.penId).toBe("primary-pen");
    view.onPointerDown(event(40,190,"pointerdown"));
    expect(view.activePath.classList.contains("graphite-own-color")).toBe(false);
    view.onPointerEnd(event(80,210,"pointerup"));
    expect(view.engine.getWetStrokes()[0].color).toBeUndefined();
  });

  test("accent pen keeps shape alternative actions and eraser gestures without a tool banner or Escape exit", () => {
    const {view,event,attachColors,attachAlternative,advance}=harness();attachColors();const menu=attachAlternative();
    view.selectPen("accent-pen");
    const rect=view.engine.addStroke([[20,20],[220,20],[220,120],[20,120],[20,20]].map(([x,y])=>({x,y})),{color:view.inkColor});
    menu.strokeCompleted(rect);view.syncAlternativeMenu();expect(menu.isAvailable).toBe(true);
    expect(view.beginAlternativePress("space",null)).toBe(true);advance(40);view.releaseAlternativePress("space");
    expect(menu.isOpen).toBe(true);expect(view.toolHost.mode).toBeNull();expect(view.penId).toBe("accent-pen");menu.close();
    const target=view.engine.addStroke([{x:40,y:250},{x:130,y:250}],{preserveInk:true});
    const scratch=[[40,232],[52,268],[64,232],[76,268],[88,232],[100,268],[112,232],[124,268],[136,232]];
    view.onPointerDown(event(...scratch[0],"pointerdown"));
    for(const point of scratch.slice(1))view.onPointerMove(event(...point));
    view.onPointerEnd(event(...scratch.at(-1),"pointerup"));
    expect(view.engine.getContentStrokes().some(stroke=>stroke.id===target.id)).toBe(false);
    expect(view.engine.getContentStrokes()).toHaveLength(1);
    view.leaf={};view.app={workspace:{activeLeaf:view.leaf}};
    view.onPointerDown(event(40,300,"pointerdown"));
    keyboard(view,"Escape");expect(view.toolHost.mode).toBeNull();expect(view.drawing).toBe(false);
    expect(view.penId).toBe("accent-pen");
    expect(view.svg.hasPointerCapture(1)).toBe(false);expect(view.toolStatusEl.hidden).toBe(true);
  });

  test("pen choice survives double lower-button taps and field-tool exits until another pen is selected in Pie", () => {
    const { PIE_SETTINGS_SECTORS, pieSectorForPen } = require("../src/pie-menu"), accent = PIE_SETTINGS_SECTORS.find(sector => sector.penId === "accent-pen");
    for(const source of ["space","button"]){
      const {view,event,advance}=zoomHarness("a4-grid");
      const pen=buttons=>({...event(400,300),pointerType:"pen",buttons,button:-1,target:view.svg,pressure:0,stopPropagation(){}});
      const space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
      view.applyPieSelection(pieSectorForPen(accent, view.penId));expect(view.penId).toBe("accent-pen");
      for(let i=0;i<2;i++){
        view.onPointerMove(pen(0));
        if(source==="space")view.onKeyDown(space);else view.onPointerMove(pen(2));
        advance(40);
        if(source==="space")view.onKeyUp(space);else view.onPointerMove(pen(0));
        advance(100);
      }
      expect(view.penId).toBe("accent-pen");expect(view.toolHost.mode).toBeNull();expect(view.toolStatusEl.hidden).toBe(true);
      for(const tool of ["transform","scissors","paperclip"]){
        view.activateTool(tool);keyboard(view,"Escape");
        expect(view.penId).toBe("accent-pen");expect(view.toolHost.mode).toBeNull();
        view.activateTool(tool);view.applyPieSelection(pieSectorForPen(accent, view.penId));
        expect(view.penId).toBe("primary-pen");expect(view.toolHost.mode).toBeNull();expect(view.toolStatusEl.hidden).toBe(true);
        view.applyPieSelection(pieSectorForPen(accent, view.penId));expect(view.penId).toBe("accent-pen");
      }
      view.applyPieSelection(pieSectorForPen(accent, view.penId));expect(view.penId).toBe("primary-pen");
      expect(view.inkColor).toBeNull();expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("stationary pen pressure opens Pie from captured coalesced packets without a drawing step", () => {
    for (const stream of ["pointerrawupdate", "pointermove"]) {
      const {view,event,attachPie,advance,tick}=harness(),pie=attachPie(),listeners=new Map();
      pie.win.addEventListener=(type,handler)=>listeners.set(type,handler);
      pie.win.removeEventListener=(type,handler)=>{if(listeners.get(type)===handler)listeners.delete(type);};
      const pen=(type,pressure,timeStamp)=>({...event(200,200,type),pointerType:"pen",buttons:1,pressure,timeStamp});
      view.onPointerDown(pen("pointerdown",.2,0));
      const points=view.activePoints,ink=view.activeInkPath.data();
      const packet=pen(stream,.2,20);packet.getCoalescedEvents=()=>[pen(stream,.4,10),pen(stream,1,20)];
      // Window capture must observe force even if another document handler owns
      // the packet. No view motion handler or new ink point is needed.
      listeners.get(stream)?.(packet);
      expect(pie.pressure).toBe(1);expect(pie.stateName).toBe("holding");
      expect(view.activePoints).toBe(points);expect(points).toHaveLength(1);expect(view.activeInkPath.data()).toBe(ink);
      advance(0);tick(16);tick(32);
      expect(pie.isOpen).toBe(true);expect(view.pressMode).toBe("pie");
      expect(pie.menuCenter).toEqual({x:200,y:200});expect(listeners.size).toBe(0);
      view.onPointerEnd(pen("pointerup",0,40));
      expect(view.engine.getContentStrokes()).toHaveLength(0);expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("macOS and Linux pen pressure opens Pie through Pointer Events without preparing a Windows helper", () => {
    for (const platform of [{ isDesktopApp: true, isMacOS: true }, { isDesktopApp: true, isLinux: true }]) {
      const { view, event, attachPie, advance, tick } = harness();
      const forbidden = () => { throw new Error("Windows compilation must not run on this host"); };
      const source = require("../src/native-pen-pressure").createPenPressureSource(platform, { launch: forbidden, spawn: forbidden });
      expect(source).toBeNull();
      const samples = [], pie = attachPie({ nativePressure: source, onPressure: (pressure, kind) => samples.push({ pressure, kind }) });
      const pen = (type, pressure, timeStamp) => ({ ...event(200, 200, type), pointerType: "pen", buttons: 1, pressure, timeStamp });
      view.onPointerDown(pen("pointerdown", .2, 0));
      view.onPointerMove(pen("pointermove", 1, 20));
      expect(pie.stateName).toBe("holding"); expect(samples.at(-1).kind).toBe("pointer");
      advance(0); tick(16); tick(32); expect(pie.isOpen).toBe(true);
      view.onPointerEnd(pen("pointerup", 0, 40)); pie.destroy();
      expect(view.engine.getContentStrokes()).toHaveLength(0);
    }
  });

  function nativePressureHarness(options = {}) {
    const h = harness(), samples = [], { nativeOptions, ...pieOptions } = options;
    const { EventEmitter } = require("events"), child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
    child.stderr = new EventEmitter(); child.stdin = new EventEmitter();
    child.stdin.end = () => {}; child.kill = () => { child.killed = true; };
    const source = new (require("../src/native-pen-pressure").NativePenPressureSource)({
      platform: "win32", launch: () => ({ file: "powershell.exe" }), spawn: () => child,
      scheduleStart: callback => { callback(); return () => {}; }, ...h.clock, ...nativeOptions
    });
    const pie = h.attachPie({ nativePressure: source, onPressure: (pressure, kind) => samples.push({ pressure, kind }), ...pieOptions });
    const pen = (pressure, type = "pointermove", extra = {}) => ({ ...h.event(200, 200, type), pointerType: "pen", buttons: 1, pressure, ...extra });
    const report = (pressure, partial = {}) => child.stdout.emit("data", JSON.stringify({ type: "pressure", device: "huion:5:1",
      pressure, min: 0, max: 8191, time: Date.now(), tip: true, ...partial }) + "\n");
    return { ...h, pie, source, child, pen, report, samples };
  }

  test("queued helper startup leaves DOM pen pressure usable and joins the current contact without resetting its hold", () => {
    let run;
    const { view, pie, source, child, pen, report, samples, advance, tick } = nativePressureHarness({
      nativeOptions: { scheduleStart: callback => { run = callback; return () => {}; } },
      settings: { holdDelayMs: 100, fastMs: 20 }
    });
    expect(source.status).toBe("queued"); expect(source.child).toBeNull();
    view.onPointerDown(pen(.2, "pointerdown", { timeStamp: 0 }));
    view.onPointerRawUpdate(pen(1, "pointerrawupdate", { timeStamp: 20 }));
    expect(pie.stateName).toBe("holding"); expect(samples.at(-1).kind).toBe("pointer");
    const points = view.activePoints;
    advance(60); run(); expect(source.status).toBe("starting");
    child.stdout.emit("data", '{"type":"ready","devices":1}\n');
    expect(pie.stateName).toBe("holding"); expect(pie.pressureInput.pointerId).toBe(1);
    report(8191); expect(samples.at(-1).kind).toBe("native");
    expect(view.activePoints).toBe(points); expect(points).toHaveLength(1);
    advance(40); expect(pie.stateName).toBe("charging");
    tick(16); tick(32); expect(pie.isOpen).toBe(true);
    view.onPointerEnd(pen(0, "pointerup", { timeStamp: 40 })); pie.destroy();
    expect(child.killed).toBe(true); expect(source.child).toBeNull();
  });

  test("real HID-format force-only reports open Pie without any DOM move or ink sample", () => {
    const { view, pie, source, child, pen, report, samples, advance, tick } = nativePressureHarness();
    view.onPointerDown(pen(.2, "pointerdown"));
    const points = view.activePoints, ink = view.activeInkPath.data();
    // Vary pressure without any pointer motion.
    for (const pressure of [2048, 2400, 2700, 3200, 5600, 8190]) report(pressure);
    expect(pie.pressure).toBeCloseTo(8190 / 8191, 6); expect(pie.stateName).toBe("holding");
    expect(samples.at(-1).kind).toBe("native"); expect(points).toHaveLength(1);
    expect(view.activePoints).toBe(points); expect(view.activeInkPath.data()).toBe(ink);
    advance(0); tick(16); tick(32); expect(pie.isOpen).toBe(true);
    expect(pie.menuCenter).toEqual({ x: 200, y: 200 }); expect(view.pressMode).toBe("pie");
    expect(source.listeners.size).toBe(0); expect(child.killed).toBeUndefined();
    view.onPointerEnd(pen(0, "pointerup"));
    expect(view.engine.getContentStrokes()).toHaveLength(0); expect(view.engine.history.undoCount).toBe(0);
    pie.destroy(); expect(child.killed).toBe(true);
  });

  test("native force outranks stale DOM pressure while DOM motion still enforces the drift guard", () => {
    const { view, pie, pen, report, advance, tick } = nativePressureHarness({ settings: { holdDelayMs: 350 } });
    view.onPointerDown(pen(.2, "pointerdown")); report(8191);
    view.onPointerMove(pen(.2)); view.onPointerRawUpdate(pen(.2, "pointerrawupdate"));
    expect(pie.pressure).toBe(1); expect(pie.stateName).toBe("holding");
    view.onPointerRawUpdate(pen(.2, "pointerrawupdate", { clientX: 230 }));
    expect(pie.isActive).toBe(false); report(8191); advance(1000); tick(32);
    expect(pie.isOpen).toBe(false); view.abortActiveStroke(); pie.destroy();
  });

  test("native pressure loss, hover, barrel, disconnect and helper failure cancel a stationary hold", () => {
    for (const end of ["pressure", "hover", "barrel", "eraser", "disconnect", "failure"]) {
      const { view, pie, source, child, pen, report, advance, tick } = nativePressureHarness({ settings: { holdDelayMs: 350 } });
      view.onPointerDown(pen(.2, "pointerdown")); report(8191); expect(pie.stateName).toBe("holding");
      if (end === "pressure") report(0);
      if (end === "hover") report(0, { tip: false });
      if (end === "barrel") report(8191, { barrel: true });
      if (end === "eraser") report(8191, { eraser: true });
      if (end === "disconnect") child.stdout.emit("data", '{"type":"reset"}\n');
      if (end === "failure") child.emit("close", 1);
      advance(1000); tick(32); tick(32); expect(pie.isOpen, end).toBe(false);
      if (end === "pressure") { report(8191); expect(pie.stateName).toBe("holding"); }
      else if (end === "failure") {
        expect(pie.stateName).toBe("armed"); expect(pie.pressureInput.pointerId).toBe(1);
      } else expect(source.listeners.size).toBe(0);
      view.abortActiveStroke(); pie.destroy();
    }
  });

  test("native readings are isolated to their device and the current DOM pen contact", () => {
    const { view, pie, source, pen, report, advance, tick } = nativePressureHarness({ settings: { holdDelayMs: 350 } });
    report(8191); expect(pie.isActive).toBe(false);
    view.onPointerDown(pen(.2, "pointerdown"));
    report(8191, { time: pie.pressureInput.startedAt - 100 });
    report(8191, { tip: false }); report(8191, { eraser: true }); expect(pie.stateName).toBe("armed");
    report(2000); report(8191, { device: "another-tablet" }); expect(pie.stateName).toBe("armed");
    report(8191); expect(pie.stateName).toBe("holding");
    report(0, { time: pie.pressureInput.nativeTime - 1 }); expect(pie.pressure).toBe(1);
    view.onPointerEnd(pen(0, "pointerup")); expect(source.listeners.size).toBe(0);
    report(8191); advance(1000); tick(32); expect(pie.isActive).toBe(false);
    view.onPointerDown(pen(.2, "pointerdown")); report(8191, { device: "another-tablet" });
    expect(pie.stateName).toBe("holding"); view.onWindowBlur(); expect(source.listeners.size).toBe(0);
    pie.destroy();
  });

  test("the settings pressure display updates from native input without a pad move", () => {
    const { pie, source, child, pen, report } = nativePressureHarness();
    const plugin = { getPenPressureSource: () => source, debugSettings: {}, updatePieSettings() {} };
    const Modal = require("../src/pie-settings").createPieSettingsModal(class {}, class {});
    const modal = new Modal({}, plugin), panel = new Element(); modal.contentEl = pie.container;
    panel.ownerDocument = pie.doc;
    modal.buildTestPanel(panel); pie.destroy();
    expect(modal.nativeStatusEl.textContent).toContain("запуск PowerShell");
    child.stdout.emit("data", '{"type":"ready","devices":3}\n');
    expect(modal.nativeStatusEl.textContent).toContain("HID-устройств: 3");
    expect(modal.nativeStatusEl.textContent).toContain("отчётов давления пока нет");
    const pad = panel.querySelectorAll(".graphite-pie-test-pad")[0];
    pad.events.pointerdown(pen(.2, "pointerdown")); report(7400);
    expect(modal.statusEl.textContent).toContain("Давление 0.90");
    expect(modal.statusEl.textContent).toContain("Windows Raw Input");
    expect(modal.nativeStatusEl.textContent).toContain("давление принято в активном контакте");
    expect(modal.testPie.stateName).toBe("holding");
    modal.onClose(); expect(source.listeners.size).toBe(0); expect(source.statusListeners.size).toBe(0); expect(child.killed).toBe(true);
  });

  test("PowerShell launch and compilation failures leave DOM pressure fully usable", () => {
    for (const failure of ["missing-source", "EACCES", "ENOENT", "EPERM", "compilation", "stdin", "timeout"])
      for (const stream of ["pointermove", "pointerrawupdate"]) {
        const nativeOptions = failure === "missing-source" ? { launch: () => { throw new Error("missing source"); } }
          : failure === "EACCES" ? { spawn: () => { throw new Error("EACCES"); } } : {};
        const { view, pie, source, child, pen, samples, advance, tick } = nativePressureHarness({ nativeOptions });
        view.onPointerDown(pen(.2, "pointerdown", { timeStamp: 0 }));
        if (["ENOENT", "EPERM"].includes(failure)) child.emit("error", Object.assign(new Error(failure), { code: failure }));
        if (failure === "compilation") { child.stderr.emit("data", "Cannot compile source: policy restriction"); child.emit("exit", 1); }
        if (failure === "stdin") child.stdin.emit("error", new Error("EPIPE"));
        if (failure === "timeout") advance(5000);
        expect(source.status).toBe("unavailable"); expect(pie.pressureInput.pointerId).toBe(1);
        const packet = pen(1, stream, { timeStamp: 20 });
        if (stream === "pointermove") view.onPointerMove(packet); else view.onPointerRawUpdate(packet);
        expect(pie.pressure).toBe(1); expect(pie.stateName).toBe("holding"); expect(samples.at(-1).kind).toBe("pointer");
        advance(0); tick(16); tick(32); expect(pie.isOpen).toBe(true);
        view.onPointerEnd(pen(0, "pointerup", { timeStamp: 40 }));
        expect(view.engine.getContentStrokes()).toHaveLength(0); pie.destroy();
      }
  });

  test("native helper failure drops its charge and resumes DOM pressure in the same contact", () => {
    for (const stream of ["pointermove", "pointerrawupdate"]) for (const stage of ["holding", "charging"]) {
      const { view, pie, source, child, pen, report, samples, advance, tick } = nativePressureHarness({ settings: { holdDelayMs: 10, fastMs: 20 } });
      view.onPointerDown(pen(.2, "pointerdown", { timeStamp: 0 })); report(8191);
      if (stage === "charging") { advance(10); tick(5); expect(pie.stateName).toBe("charging"); }
      child.emit("close", 1);
      expect(pie.stateName).toBe("armed"); expect(pie.progress).toBe(0); expect(pie.pressure).toBe(0);
      expect(samples.at(-1).kind).toBe("pointer"); expect(pie.pressureInput.pointerId).toBe(1);
      // A dead helper's last high pressure must not finish its hold or override
      // the next DOM reading, even inside the native-priority interval.
      report(8191);
      const low = pen(.2, stream, { timeStamp: 10 });
      if (stream === "pointermove") view.onPointerMove(low); else view.onPointerRawUpdate(low);
      expect(pie.pressure).toBe(.2); expect(samples.at(-1).kind).toBe("pointer");
      advance(100); tick(16); tick(32); expect(pie.isOpen).toBe(false);
      const points = view.activePoints;
      const packet = pen(1, stream, { timeStamp: 20 });
      if (stream === "pointermove") view.onPointerMove(packet); else view.onPointerRawUpdate(packet);
      expect(pie.pressure).toBe(1); expect(pie.stateName).toBe("holding"); expect(samples.at(-1).kind).toBe("pointer");
      expect(view.activePoints).toBe(points); expect(source.status).toBe("unavailable");
      advance(10); tick(16); tick(32); expect(pie.isOpen).toBe(true);
      view.onPointerEnd(pen(0, "pointerup", { timeStamp: 40 })); pie.destroy();
    }
  });

  test("a late native startup failure does not cancel a hold already driven by DOM pressure", () => {
    for (const failure of ["exit", "timeout"]) {
      const { view, pie, child, pen, advance, tick } = nativePressureHarness();
      view.onPointerDown(pen(1, "pointerdown", { timeStamp: 0 }));
      expect(pie.stateName).toBe("holding");
      if (failure === "timeout") advance(5000); else child.emit("exit", 1);
      expect(pie.isActive).toBe(true); expect(pie.pressure).toBe(1);
      advance(0); tick(16); tick(32); expect(pie.isOpen).toBe(true);
      view.onPointerEnd(pen(0, "pointerup", { timeStamp: 40 })); pie.destroy();
    }
  });

  test("the settings pad switches from native to DOM pressure after the helper fails", () => {
    const { pie, source, child, pen, report } = nativePressureHarness();
    const plugin = { getPenPressureSource: () => source, debugSettings: {}, updatePieSettings() {} };
    const Modal = require("../src/pie-settings").createPieSettingsModal(class {}, class {});
    const modal = new Modal({}, plugin), panel = new Element(); modal.contentEl = pie.container;
    panel.ownerDocument = pie.doc;
    modal.buildTestPanel(panel); pie.destroy();
    const pad = panel.querySelectorAll(".graphite-pie-test-pad")[0];
    pad.events.pointerdown(pen(.2, "pointerdown", { timeStamp: 0 })); report(7400);
    expect(modal.statusEl.textContent).toContain("Windows Raw Input");
    child.stderr.emit("data", "Cannot compile source: policy restriction"); child.emit("close", 1);
    expect(modal.nativeStatusEl.textContent).toContain("Cannot compile source: policy restriction");
    expect(modal.statusEl.textContent).not.toContain("Windows Raw Input");
    pad.events.pointermove(pen(.75, "pointermove", { timeStamp: 20 }));
    expect(modal.statusEl.textContent).toContain("Давление 0.75");
    expect(modal.testPie.stateName).toBe("holding"); modal.onClose();
  });

  test("raw pen pressure is not overwritten by a stale regular copy and move-only input resumes", () => {
    const {view,event,attachPie,advance}=harness(),pie=attachPie();
    pie.setSettings({holdDelayMs:180});
    const pen=(type,pressure,timeStamp)=>({...event(200,200,type),pointerType:"pen",buttons:1,pressure,timeStamp});
    view.onPointerDown(pen("pointerdown",.2,0));
    view.onPointerRawUpdate(pen("pointerrawupdate",1,20));
    view.onPointerMove(pen("pointermove",.2,20));
    expect(pie.pressure).toBe(1);expect(pie.stateName).toBe("holding");
    advance(100);view.onPointerMove(pen("pointermove",.2,120));
    expect(pie.pressure).toBe(.2);expect(pie.stateName).toBe("armed");
    view.onPointerMove(pen("pointermove",1,130));expect(pie.stateName).toBe("holding");
    view.onPointerRawUpdate(pen("pointerrawupdate",.1,10));
    expect(pie.pressure).toBe(1);expect(pie.stateName).toBe("holding");
    view.abortActiveStroke();
  });

  test("a pressure-only regular packet is applied when raw input stops without requiring another move", () => {
    const {view,event,attachPie,advance,tick}=harness(),pie=attachPie();
    const pen=(type,pressure,timeStamp)=>({...event(200,200,type),pointerType:"pen",buttons:1,pressure,timeStamp});
    view.onPointerDown(pen("pointerdown",.2,0));
    view.onPointerRawUpdate(pen("pointerrawupdate",.2,10));
    view.onPointerMove(pen("pointermove",1,20));expect(pie.stateName).toBe("armed");
    advance(79);expect(pie.stateName).toBe("armed");advance(1);expect(pie.stateName).toBe("holding");
    advance(0);tick(16);tick(32);expect(pie.isOpen).toBe(true);
    expect(pie.menuCenter).toEqual({x:200,y:200});view.abortActiveStroke();
  });

  test("coalesced pressure drops stop a stationary hold and ended contacts release their input listener", () => {
    for (const finish of ["pointerup","pointercancel","lostpointercapture","blur"]) {
      const {view,event,attachPie,advance,tick}=harness(),pie=attachPie(),listeners=new Map();
      pie.win.addEventListener=(type,handler)=>listeners.set(type,handler);
      pie.win.removeEventListener=(type,handler)=>{if(listeners.get(type)===handler)listeners.delete(type);};
      const pen=(type,pressure,timeStamp,extra={})=>({...event(200,200,type),pointerType:"pen",buttons:1,pressure,timeStamp,...extra});
      view.onPointerDown(pen("pointerdown",1,0));
      listeners.get("pointerrawupdate")?.(pen("pointerrawupdate",1,20,{getCoalescedEvents:()=>[pen("pointerrawupdate",0,20)]}));
      expect(pie.pressure).toBe(0);expect(pie.stateName).toBe("armed");
      advance(1000);tick(32);expect(pie.isOpen).toBe(false);
      const late=listeners.get("pointerrawupdate");
      if(finish==="blur")view.onWindowBlur();else view.onPointerEnd(pen(finish,0,30));
      expect(listeners.size).toBe(0);
      late?.(pen("pointerrawupdate",1,40));advance(1000);tick(32);
      expect(pie.isActive).toBe(false);expect(view.drawing).toBe(false);
    }
  });

  test("captured pressure uses the real hold position and raw motion still cancels the gesture", () => {
    const {view,event,attachPie,advance,tick}=harness(),pie=attachPie(),listeners=new Map();
    pie.win.addEventListener=(type,handler)=>listeners.set(type,handler);
    pie.win.removeEventListener=(type,handler)=>{if(listeners.get(type)===handler)listeners.delete(type);};
    const pen=(x,type,pressure,timeStamp)=>({...event(x,200,type),pointerType:"pen",buttons:1,pressure,timeStamp});
    view.onPointerDown(pen(200,"pointerdown",.2,0));
    const raw=pen(208,"pointerrawupdate",1,10);listeners.get("pointerrawupdate")(raw);
    view.onPointerRawUpdate(raw);view.onPointerMove(pen(208,"pointermove",.2,10));
    expect(pie.stateName).toBe("holding");expect(pie.holdAnchor).toEqual({x:208,y:200});
    // A regular duplicate can have divergent coordinates as well as force.
    view.onPointerMove(pen(300,"pointermove",.2,11));expect(pie.stateName).toBe("holding");
    listeners.get("pointerrawupdate")(pen(230,"pointerrawupdate",1,20));
    expect(pie.isActive).toBe(false);expect(listeners.size).toBe(0);
    advance(1000);tick(32);expect(pie.isOpen).toBe(false);view.abortActiveStroke();
  });

  test("captured contact endings cancel pressure timers even when a document handler consumes the event", () => {
    for(const finish of ["pointerup","pointercancel","lostpointercapture","blur"]) {
      const {view,event,attachPie,advance,tick}=harness(),pie=attachPie(),listeners=new Map();
      pie.win.addEventListener=(type,handler)=>listeners.set(type,handler);
      pie.win.removeEventListener=(type,handler)=>{if(listeners.get(type)===handler)listeners.delete(type);};
      const pen=(type,extra={})=>({...event(200,200,type),pointerType:"pen",buttons:1,pressure:1,...extra});
      view.onPointerDown(pen("pointerdown"));
      listeners.get(finish)(pen(finish,{pointerId:2}));
      if(finish!=="blur")expect(pie.stateName).toBe("holding");
      listeners.get(finish)?.(pen(finish));advance(1000);tick(32);tick(32);
      expect(pie.isActive).toBe(false);expect(listeners.size).toBe(0);view.abortActiveStroke();
    }
  });

  test("stationary charging reacts to pressure loss, ignores other pointers and rearms on a new contact", () => {
    for(const finish of ["release","cancel","movement","destroy"]) {
      const {view,event,attachPie,advance,tick}=harness(),pie=attachPie(),listeners=new Map();
      pie.win.addEventListener=(type,handler)=>listeners.set(type,handler);
      pie.win.removeEventListener=(type,handler)=>{if(listeners.get(type)===handler)listeners.delete(type);};
      pie.setSettings({holdDelayMs:0,slowMs:1000,fastMs:1000});
      const pen=(pressure,timeStamp,extra={})=>({...event(200,200,"pointerrawupdate"),pointerType:"pen",buttons:1,pressure,timeStamp,...extra});
      view.onPointerDown(pen(1,0,{type:"pointerdown"}));advance(0);tick(16);tick(32);
      expect(pie.progress).toBeGreaterThan(0);
      for(const extra of [{pointerId:2},{pointerType:"mouse"},{isPrimary:false}])listeners.get("pointerrawupdate")(pen(0,10,extra));
      expect(pie.pressure).toBe(1);
      listeners.get("pointerrawupdate")(pen(0,20));tick(64);tick(64);tick(64);
      expect(pie.stateName).toBe("armed");expect(pie.progress).toBe(0);
      if(finish==="release")view.onPointerEnd(pen(0,30,{type:"pointerup"}));
      else if(finish==="cancel")view.abortActiveStroke();
      else if(finish==="movement")listeners.get("pointerrawupdate")(pen(1,30,{clientX:250}));
      else pie.destroy();
      expect(listeners.size).toBe(0);
      if(finish!=="destroy") {
        view.abortActiveStroke();view.onPointerDown(pen(.2,40,{type:"pointerdown"}));
        listeners.get("pointerrawupdate")(pen(1,50));expect(pie.stateName).toBe("holding");
      }
      view.abortActiveStroke();
    }
  });

  test("two short Space taps exit each tool; one tap keeps the tool and cancels an active preview", () => {
    for(const mode of ["transform","scissors","paperclip"]){
      const {view,event,advance,tick}=harness();addField(view,"field",40);
      view.leaf={};view.app={workspace:{activeLeaf:view.leaf}};
      const space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
      view.activateTool(mode);
      view.onPointerDown(event(70,60,"pointerdown"));view.onPointerMove(event(110,80));tick();
      view.onKeyDown(space);advance(40);view.onKeyUp(space);
      expect(view.toolHost.mode).toBe(mode);expect(view.toolHost.busy).toBe(false);
      expect(view.engine.document.getNode("field").bbox.minX).toBe(40);
      advance(100);view.onKeyDown(space);advance(40);view.onKeyUp(space);
      expect(view.toolHost.mode).toBeNull();expect(view.spaceHeld).toBe(false);expect(view.panState).toBeNull();
      expect(view.engine.history.undoCount).toBe(0);expect(view.toolStatusEl.hidden).toBe(true);
    }
  });

  test("lower pen button: the first brief press pans, the second tolerates drift without camera motion and exits every tool", () => {
    for(const source of ["space","button"])for(const mode of ["transform","scissors","paperclip"]){
      const {view,event,advance}=zoomHarness("a4-grid");
      const pen=(x,y,buttons)=>({...event(x,y),pointerType:"pen",buttons,button:-1,target:view.svg,pressure:0,stopPropagation(){}});
      const space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
      view.activateTool(mode);view.scrollEl.scrollTop=800;view.onPointerMove(pen(400,300,0));
      const down=()=>source==="space"?view.onKeyDown(space):view.onPointerMove(pen(400,300,2));
      const up=(x,y)=>source==="space"?view.onKeyUp(space):view.onPointerMove(pen(x,y,0));
      down();view.onPointerMove(pen(400,308,source==="space"?0:2));
      expect(view.scrollEl.scrollTop).toBe(792);advance(40);up(400,308);
      expect(view.toolHost.mode).toBe(mode);expect(view.lastSpaceTap?.mode).toBe(mode);
      advance(100);view.onPointerMove(pen(400,300,0));down();
      const top=view.scrollEl.scrollTop;
      view.onPointerMove(pen(410,308,source==="space"?0:2));
      expect(view.scrollEl.scrollTop).toBe(top);expect(view.panState).toBeNull();
      advance(40);up(410,308);
      expect(view.toolHost.mode).toBeNull();expect(view.scrollEl.scrollTop).toBe(top);
      expect(view.alternativeButton.press).toBeNull();expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("a second lower-button drag commits to pan without jumping, then the next press starts ordinary pan again", () => {
    for(const source of ["space","button"]){
      const {view,event,advance}=zoomHarness("a4-grid");
      const pen=(y,buttons)=>({...event(400,y),pointerType:"pen",buttons,button:-1,target:view.svg,pressure:0,stopPropagation(){}});
      const space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
      view.activateTool("scissors");view.scrollEl.scrollTop=800;view.onPointerMove(pen(300,0));
      const down=y=>source==="space"?view.onKeyDown(space):view.onPointerMove(pen(y,2));
      const up=y=>source==="space"?view.onKeyUp(space):view.onPointerMove(pen(y,0));
      down(300);advance(40);up(300);advance(80);view.onPointerMove(pen(300,0));down(300);
      const top=view.scrollEl.scrollTop;
      for(const y of [306,312,318])view.onPointerMove(pen(y,source==="space"?0:2));
      expect(view.panState?.alternative).toBe(true);expect(view.scrollEl.scrollTop).toBe(top);
      view.onPointerMove(pen(350,source==="space"?0:2));expect(view.scrollEl.scrollTop).toBeLessThan(top);
      advance(40);up(350);expect(view.toolHost.mode).toBe("scissors");expect(view.lastSpaceTap).toBeNull();
      advance(40);view.onPointerMove(pen(350,0));down(350);
      const nextTop=view.scrollEl.scrollTop;
      view.onPointerMove(pen(352,source==="space"?0:2));expect(view.scrollEl.scrollTop).toBe(nextTop-2);
      up(352);expect(view.toolHost.mode).toBe("scissors");
    }
  });

  test("native holds and cancelled presses reset the exit sequence; Space/native duplicate packets have one owner", () => {
    for(const interruption of ["hold","cancel","blur","duplicate","native-first"]){
      const {view,event,advance}=zoomHarness("a4-grid");
      const pen=(buttons,type="pointermove")=>({...event(400,300,type),pointerType:"pen",buttons,button:-1,target:view.svg,pressure:0,stopPropagation(){}});
      const space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
      view.activateTool("paperclip");view.onPointerMove(pen(0));
      if(interruption==="duplicate")view.onKeyDown(space);
      view.onPointerMove(pen(2));
      if(interruption==="native-first")view.onKeyDown(space);
      advance(interruption==="hold"?300:40);
      if(interruption==="cancel")view.onPointerEnd(pen(2,"pointercancel"));
      if(interruption==="blur")view.onWindowBlur();
      if(interruption==="duplicate"||interruption==="native-first")view.onKeyUp(space);
      view.onPointerMove(pen(0));advance(40);view.onPointerMove(pen(2));advance(40);view.onPointerMove(pen(0));
      expect(view.toolHost.mode).toBe(["duplicate","native-first"].includes(interruption)?null:"paperclip");
      expect(view.alternativeButton.press).toBeNull();
    }
  });

  test("holding the second lower-button press cannot exit the tool or arm another second tap", () => {
    for(const source of ["space","button"]){
      const {view,event,advance}=zoomHarness("a4-grid");
      const pen=(buttons)=>({...event(400,300),pointerType:"pen",buttons,button:-1,target:view.svg,pressure:0,stopPropagation(){}});
      const space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
      const down=()=>source==="space"?view.onKeyDown(space):view.onPointerMove(pen(2));
      const up=()=>source==="space"?view.onKeyUp(space):view.onPointerMove(pen(0));
      view.activateTool("transform");view.onPointerMove(pen(0));down();advance(40);up();
      advance(40);view.onPointerMove(pen(0));down();advance(300);up();
      expect(view.toolHost.mode).toBe("transform");expect(view.lastSpaceTap).toBeNull();
      advance(40);view.onPointerMove(pen(0));down();advance(40);up();
      expect(view.toolHost.mode).toBe("transform");expect(view.lastSpaceTap?.mode).toBe("transform");
    }
  });

  test("leaving pen range rebases an immediate tool pan, and the eraser cancels its exit sequence", () => {
    const {view,event,advance}=zoomHarness("a4-grid");
    const pen=(y,extra={})=>({...event(400,y),pointerType:"pen",buttons:0,button:-1,target:view.svg,pressure:0,stopPropagation(){},...extra});
    const space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
    view.activateTool("transform");view.scrollEl.scrollTop=800;view.onPointerMove(pen(300));view.onKeyDown(space);
    view.onPointerMove(pen(310));expect(view.scrollEl.scrollTop).toBe(790);
    view.onPointerEnd(pen(310,{type:"pointerout",relatedTarget:null}));expect(view.panState).toBeNull();
    view.onPointerMove(pen(500,{pointerId:2}));expect(view.scrollEl.scrollTop).toBe(790);
    view.onPointerMove(pen(505,{pointerId:2}));expect(view.scrollEl.scrollTop).toBe(785);
    advance(40);view.onKeyUp(space);expect(view.lastSpaceTap?.mode).toBe("transform");
    view.onPointerMove(pen(505,{pointerId:2,button:5,buttons:32}));expect(view.lastSpaceTap).toBeNull();
    advance(40);view.onPointerMove(pen(505,{pointerId:2}));view.onKeyDown(space);advance(40);view.onKeyUp(space);
    expect(view.toolHost.mode).toBe("transform");
  });

  test("Pie-Menu opens inside transform, scissors and paperclip, rolls back previews and switches tools without ink or edits", () => {
    for(const mode of ["transform","scissors","paperclip"]){
      const {view,event,attachPie,advance,tick}=harness(),pie=attachPie();
      addField(view,"field",40);view.renderAll();view.activateTool(mode);
      const before=view.getViewData(),pen=(x,y,type,pressure=1)=>({...event(x,y,type),pointerType:"pen",pressure});
      view.onPointerDown(pen(70,60,"pointerdown"));
      view.onPointerMove(pen(73,60));tick();
      expect(view.toolHost.busy).toBe(true);expect(pie.stateName).toBe("holding");
      advance(0);tick(16);tick(32);
      expect(pie.isOpen).toBe(true);expect(view.pressMode).toBe("pie");expect(view.toolHost.busy).toBe(false);
      expect(view.svg.hasPointerCapture(1)).toBe(true);expect(view.toolHost.transformPreview).toBeFalsy();
      expect(view.getViewData()).toBe(before);
      view.onPointerMove(pen(129,27));expect(pie.activeSector.id).toBe("upper-right");
      view.onPointerEnd(pen(129,27,"pointerup"));
      expect(view.toolHost.mode).toBe("scissors");expect(view.drawing).toBe(false);
      expect(view.svg.hasPointerCapture(1)).toBe(false);expect(view.engine.getWetStrokes()).toHaveLength(0);
      expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("tool Pie-Menu accepts raw pressure, cancels cleanly, and normal pen drags remain tool operations", () => {
    for(const finish of ["drag","release","cancel","blur","Escape","deactivate"]){
      const {view,event,attachPie,advance,tick}=harness(),pie=attachPie();
      addField(view,"field",40);view.renderAll();view.saveNow=()=>{};view.activateTool("transform");
      view.leaf={};view.app={workspace:{activeLeaf:view.leaf}};
      const pen=(x,y,type,pressure=.4)=>({...event(x,y,type),pointerType:"pen",pressure});
      view.onPointerDown(pen(70,60,"pointerdown"));expect(pie.stateName).toBe("armed");
      if(finish==="drag"){
        view.onPointerMove(pen(110,60));advance(500);tick(32);view.onPointerEnd(pen(110,60,"pointerup"));
        expect(view.engine.document.getNode("field").bbox.minX).toBe(80);expect(view.engine.history.undoCount).toBe(1);
      }else{
        view.onPointerRawUpdate(pen(70,60,"pointerrawupdate",1));advance(0);tick(16);tick(32);
        expect(pie.isOpen).toBe(true);
        if(finish==="release")view.onPointerEnd(pen(70,60,"pointerup"));
        if(finish==="cancel")view.onPointerEnd(pen(70,60,"pointercancel"));
        if(finish==="blur")view.onWindowBlur();
        if(finish==="Escape")view.onKeyDown({code:"Escape",preventDefault(){},stopPropagation(){}});
        if(finish==="deactivate")view.toolHost.deactivate();
        expect(view.engine.document.getNode("field").bbox.minX).toBe(40);expect(view.engine.history.undoCount).toBe(0);
      }
      expect(view.drawing).toBe(false);expect(pie.isActive).toBe(false);expect(view.toolHost.busy).toBe(false);
      expect(view.svg.hasPointerCapture(1)).toBe(false);expect(view.pressMode).toBeNull();
    }
  });

  test("Space holds, repeat, slow taps, panning and interrupted taps cannot accidentally exit a tool", () => {
    for(const interruption of ["hold","repeat","slow","pan","blur","other-key","control","modifier","other-leaf","tool-switch","pointer"]){
      const {view,event,advance}=harness();
      view.leaf={};view.app={workspace:{activeLeaf:view.leaf}};
      const space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
      const tap=()=>{view.onKeyDown(space);advance(40);view.onKeyUp(space);};
      view.activateTool("scissors");
      if(interruption==="hold"){
        view.onKeyDown(space);advance(300);view.onKeyUp(space);
      }else if(interruption==="repeat"){
        view.onKeyDown(space);view.onKeyDown({...space,repeat:true});advance(40);view.onKeyUp(space);
      }else if(interruption==="pan"){
        view.onKeyDown(space);
        view.onPointerDown({...event(200,200,"pointerdown"),pointerType:"mouse",buttons:1,stopPropagation(){}});
        view.onKeyUp(space);
      }else{
        tap();
        if(interruption==="slow")advance(400);
        if(interruption==="blur")view.onWindowBlur();
        if(interruption==="other-key")view.onKeyDown({...space,code:"KeyA",key:"a"});
        if(interruption==="control"){view.onKeyDown({...space,target:{tagName:"INPUT"}});view.onKeyUp(space);}
        if(interruption==="modifier"){view.onKeyDown({...space,ctrlKey:true});view.onKeyUp(space);}
        if(interruption==="other-leaf"){
          view.app.workspace.activeLeaf={};view.onKeyDown(space);view.onKeyUp(space);view.app.workspace.activeLeaf=view.leaf;
        }
        if(interruption==="tool-switch")view.activateTool("paperclip");
        if(interruption==="pointer"){
          view.onPointerDown(event(200,200,"pointerdown"));view.onPointerEnd(event(200,200,"pointerup"));
        }
      }
      advance(40);tap();expect(view.toolHost.mode,interruption).not.toBeNull();expect(view.spaceHeld).toBe(false);
    }
  });
});

describe("spacing tool", () => {
  const { createStroke, bboxOfStrokes } = require("../engine/geometry");
  const add = (view,id,x,y=60,width=20) => {
    const strokes=[createStroke([{x,y},{x:x+width,y:y+10}],{id:`${id}-ink`,createdAt:1000})];
    return view.engine.document.addNode({id,kind:"text",strokes,bbox:bboxOfStrokes(strokes),createdAt:1000});
  };
  const keyboard = (view,code,target) => {
    view.leaf={};view.app={workspace:{activeLeaf:view.leaf}};
    view.onKeyDown({code,target,preventDefault(){},stopPropagation(){}});
  };

  test("opens a nonmodal shared palette, anchors a crosshair, previews wet/compiled ink and commits the final release once", async () => {
    const {view,event,tick,attachSpacingUI,frames}=harness();attachSpacingUI();view.selectPen("accent-pen");
    add(view,"moving",100);add(view,"stationary",10);const wet=createStroke([{x:140,y:80},{x:160,y:90}],{id:"wet"});view.engine.document.addWetStroke(wet);
    view.renderAll();const before=view.getViewData(),grid=view.engine.document.grid.cells,wetPath=view.strokePaths.get("wet"),original=view.renderedNodes.get("moving");
    let saves=0;view.saveNow=()=>{saves++;};view.activateTool("spacing");const palette=view.toolHost.adapter.menu;
    expect(palette.element.getAttribute("role")).toBe("dialog");expect(palette.element.parentNode).not.toBeNull();
    expect(view.toolHost.defersDocumentWork).toBe(true);expect(view.toolHost.mode).toBe("spacing");
    view.onPointerDown(event(60,40,"pointerdown"));
    const guides=view.toolHost.adapter.guides;
    expect(guides.arms).toHaveLength(4);expect(guides.angle).toBeNull();expect(guides.root.parentNode).toBe(view.toolGroup);
    view.onPointerMove(event(63,42));tick();view.renderAll();
    expect(view.toolHost.adapter.guides).toBe(guides);expect(guides.angle).toBeNull();expect(view.toolHost.bbox).toBeNull();
    view.onPointerMove(event(80,45));view.onPointerMove(event(100,45));expect(frames.size).toBe(1);tick();
    expect(original.nodeLayer.attributes.transform).toBe("matrix(1 0 0 1 40 0)");expect(wetPath.attributes.transform).toBe("matrix(1 0 0 1 40 0)");
    expect(guides.root.attributes.transform).toBe("translate(60 40) scale(1)");expect(guides.angle).toBe(90);
    expect(guides.lines[1].position.style.transform).toBe("translate(40px, 0px)");
    expect(view.getViewData()).toBe(before);expect(view.engine.document.grid.cells).toBe(grid);expect(view.engine.history.undoCount).toBe(0);
    view.onPointerEnd(event(115,45,"pointerup"));expect(view.toolHost.mode).toBeNull();expect(palette.element.parentNode).toBeNull();
    expect(view.engine.document.getNode("moving").bbox.minX).toBe(155);expect(view.engine.getWetStrokes()[0].bbox.minX).toBe(195);
    expect(view.engine.document.getNode("stationary").bbox.minX).toBe(10);expect(view.engine.history.undoCount).toBe(1);expect(saves).toBe(1);
    expect(view.penId).toBe("accent-pen");expect(view.toolGroup.children).toHaveLength(0);expect(view.svg.hasPointerCapture(1)).toBe(false);expect(frames.size).toBe(0);
    expect(wetPath.attributes.transform).toBeUndefined();expect(view.toolHost.transformPreview).toBeNull();
    await view.undo();expect(view.engine.document.getNode("moving").bbox.minX).toBe(100);await view.redo();expect(view.engine.document.getNode("moving").bbox.minX).toBe(155);
    view.onPointerDown(event(10,200,"pointerdown"));expect(view.pressMode).toBe("ink");expect(view.activePath).not.toBeNull();view.abortActiveStroke();
  });

  test("switches four directions after a clear transverse move, restores old layers and caches frozen selections", () => {
    const {view,event,tick,attachSpacingUI}=harness();attachSpacingUI();
    add(view,"right",120,40);add(view,"left",0,40);add(view,"below",20,150);add(view,"above",20,0);view.renderAll();
    const layers=new Map([...view.renderedNodes].map(([id,item])=>[id,item.nodeLayer])),before=view.getViewData();
    view.activateTool("spacing");view.onPointerDown(event(70,70,"pointerdown"));
    const move=(x,y)=>{view.onPointerMove(event(x,y));tick();return view.toolHost.gesture.session;};
    let session=move(100,71);const right=session.previewKey;expect(session.direction).toBe("right");expect(layers.get("right").attributes.transform).toContain("30 0)");
    session=move(100,102);expect(session.direction).toBe("right");
    session=move(100,110);expect(session.direction).toBe("right");
    session=move(100,130);expect(session.direction).toBe("down");expect(layers.get("right").attributes.transform).toBeUndefined();expect(layers.get("below").attributes.transform).toContain("0 60)");
    session=move(20,70);expect(session.direction).toBe("left");expect(layers.get("below").attributes.transform).toContain("-50 0)");
    session=move(70,0);expect(session.direction).toBe("up");expect(layers.get("below").attributes.transform).toBeUndefined();expect(layers.get("above").attributes.transform).toContain("0 -70)");
    session=move(140,70);expect(session.direction).toBe("right");expect(session.previewKey).toBe(right);
    session=move(70,70);expect(session.transform.dx).toBe(0);expect(view.getViewData()).toBe(before);
    view.onPointerEnd(event(70,70,"pointerup"));expect(view.engine.history.undoCount).toBe(0);expect(view.toolHost.mode).toBeNull();
    for(const layer of layers.values())expect(layer.attributes.transform).toBeUndefined();
  });

  test("after the initial crosshair, preview follows even subpixel motion without an active dead zone at every zoom", () => {
    for(const zoom of [.25,1,4]) {
      const {view,event,tick,attachSpacingUI}=harness();attachSpacingUI();view.zoom=zoom;add(view,"field",120,140);view.renderAll();
      view.activateTool("spacing");const start={x:100*zoom,y:100*zoom};view.onPointerDown(event(start.x,start.y,"pointerdown"));
      const move=(x,y)=>{view.onPointerMove(event(start.x+x,start.y+y));tick();return view.toolHost.gesture.session;};
      expect(move(5,5).direction).toBeNull();
      let session=move(7,0);expect(session.direction).toBe("right");expect(session.transform.dx).toBeCloseTo(7/zoom);
      const guides=view.toolHost.adapter.guides;expect(guides.root.children.some(el=>el.attributes.class==="graphite-spacing-dead-zone")).toBe(false);expect(guides.root.attributes.transform).toBe(`translate(100 100) scale(${1/zoom})`);
      session=move(.5,0);expect(session.direction).toBe("right");expect(session.transform.dx).toBeCloseTo(.5/zoom);expect(session.changed).toBe(true);
      session=move(2,30);expect(session.direction).toBe("down");expect(session.transform.dy).toBeCloseTo(30/zoom);expect(guides.angle).toBe(0);
      session=move(0,40);expect(session.direction).toBe("down");expect(guides.angle).toBe(0);
      session=move(0,-.5);expect(session.direction).toBe("up");expect(guides.angle).toBe(0);expect(guides.lines.every(({rotation})=>rotation.style.transform==="rotate(0deg)")).toBe(true);
      session=move(-36,2);expect(session.direction).toBe("left");expect(guides.angle).toBe(90);
      session=move(19,1);expect(session.direction).toBe("right");expect(session.changed).toBe(true);expect(session.transform.dx).toBeCloseTo(19/zoom);expect(guides.angle).toBe(90);
      move(0,0);view.onPointerEnd(event(start.x,start.y,"pointerup"));expect(view.engine.history.undoCount).toBe(0);expect(view.toolHost.mode).toBeNull();
    }
  });

  test("coalesced input keeps diagonal hysteresis and displays only the final direction at the next preview frame", () => {
    const {view,event,tick,attachSpacingUI}=harness();attachSpacingUI();add(view,"field",120,140);view.renderAll();
    view.activateTool("spacing");view.onPointerDown(event(70,70,"pointerdown"));
    view.onPointerMove({...event(88,89),getCoalescedEvents:()=>[event(88,70)]});
    expect(view.toolHost.gesture.session.direction).toBeNull();tick();expect(view.toolHost.gesture.session.direction).toBe("right");
    view.onPointerMove(event(88,89));tick();expect(view.toolHost.gesture.session.direction).toBe("right");
    view.onPointerMove(event(88,93));tick();expect(view.toolHost.gesture.session.direction).toBe("right");
    view.onPointerMove(event(88,110));tick();expect(view.toolHost.gesture.session.direction).toBe("down");
    expect(view.toolHost.adapter.guides.lines.every(({rotation})=>rotation.style.transform==="rotate(0deg)")).toBe(true);
    view.onPointerMove({...event(110,70),getCoalescedEvents:()=>[event(30,70),event(70,30)]});
    tick();expect(view.toolHost.gesture.session.direction).toBe("right");expect(view.toolHost.adapter.guides.lines.every(({rotation})=>rotation.style.transform==="rotate(90deg)")).toBe(true);
    view.onPointerEnd(event(110,70,"pointercancel"));
  });

  test("long axis reversals stay on their axis through offset anchor crossings at every zoom and keep subpixel preview live", () => {
    for(const zoom of [.25,1,4])for(const axis of ["x","y"])for(const sign of [-1,1])for(const cross of [-1,1]) {
      const {view,event,tick,attachSpacingUI}=harness();attachSpacingUI();view.zoom=zoom;
      add(view,"positive",1200,1200);add(view,"negative",0,0);view.renderAll();const before=view.getViewData();
      view.activateTool("spacing");view.onPointerDown(event(100,100,"pointerdown"));
      const points=[[96,0],[80,8],[60,16],[40,22],[20,26],[8,28],[2,28],[.5,28],[0,28],[-.5,28],[-2,28],[-8,28],[-20,24],[-40,16],[-80,0]];
      let previous;
      for(const [along,across]of points) {
        const primary=along*sign,side=across*cross,x=axis==="x"?primary:side,y=axis==="y"?primary:side;
        view.onPointerMove(event(100+x,100+y));tick(16);const session=view.toolHost.gesture.session;
        const direction=primary===0?previous:axis==="x"?primary>0?"right":"left":primary>0?"down":"up";
        expect(session.direction).toBe(direction);expect(view.toolHost.gesture.axis).toBe(axis);
        expect(session.transform[axis==="x"?"dx":"dy"]).toBeCloseTo(primary/zoom,8);
        expect(session.transform[axis==="x"?"dy":"dx"]).toBe(0);
        expect(view.toolHost.adapter.guides.angle).toBe(axis==="x"?90:0);expect(view.getViewData()).toBe(before);
        previous=direction;
      }
      view.onPointerEnd(event(100,100,"pointercancel"));expect(view.engine.history.undoCount).toBe(0);
    }
  });

  test("a deliberate perpendicular move overcomes axis memory and release commits only that final direction", () => {
    for(const axis of ["x","y"]) {
      const {view,event,tick,attachSpacingUI}=harness();attachSpacingUI();add(view,"moving",250,250);view.renderAll();
      const before=view.getViewData();view.activateTool("spacing");view.onPointerDown(event(100,100,"pointerdown"));
      const move=(along,across,type="pointermove")=>{
        const sample=event(100+(axis==="x"?along:across),100+(axis==="y"?along:across),type);
        if(type==="pointerup")view.onPointerEnd(sample);else{view.onPointerMove(sample);tick();}
      };
      for(const along of [120,80,40,0,-40,-80,0])move(along,0);
      move(0,28);expect(view.toolHost.gesture.axis).toBe(axis);expect(view.toolHost.gesture.session.transform.dx).toBeCloseTo(0);expect(view.toolHost.gesture.session.transform.dy).toBeCloseTo(0);
      for(const across of [32,40,56])move(0,across);
      expect(view.toolHost.gesture.axis).toBe(axis==="x"?"y":"x");expect(view.getViewData()).toBe(before);
      // No preview frame is needed for the last, stronger transverse coordinate.
      move(0,64,"pointerup");expect(view.engine.history.undoCount).toBe(1);
      const box=view.engine.document.getNode("moving").bbox;
      expect(box.minX).toBe(axis==="y"?314:250);expect(box.minY).toBe(axis==="x"?314:250);
    }
  });

  test("axis memory depends on screen-space travel, not pointer frequency, pauses or coalesced packet boundaries", () => {
    const points=[[96,0],[60,16],[20,28],[0,28],[-20,28],[-80,0],[0,0],[0,10],[0,24],[0,56],[12,64],[28,0],[80,0]];
    const outcomes=[];
    for(const mode of ["sparse","dense","coalesced"]) {
      const {view,event,tick,advance,attachSpacingUI}=harness();attachSpacingUI();view.activateTool("spacing");view.onPointerDown(event(200,200,"pointerdown"));
      const result=[];let previous=[0,0];
      for(const point of points) {
        const count=mode==="sparse"?1:16,samples=Array.from({length:count},(_,i)=>event(200+previous[0]+(point[0]-previous[0])*(i+1)/count,200+previous[1]+(point[1]-previous[1])*(i+1)/count));
        if(mode==="coalesced")view.onPointerMove({...samples.at(-1),getCoalescedEvents:()=>samples});
        else for(const sample of samples){view.onPointerMove(sample);tick(16);}
        tick();const gesture=view.toolHost.gesture;result.push([gesture.axis,gesture.direction,gesture.axisMotion.bias]);
        // Duplicated/stationary samples and long holds never manufacture confidence.
        advance(1000);view.onPointerMove(event(200+point[0],200+point[1]));tick();expect(gesture.axisMotion.bias).toBe(result.at(-1)[2]);
        previous=point;
      }
      outcomes.push(result);view.onPointerEnd(event(200,200,"pointercancel"));
    }
    for(const result of outcomes.slice(1))for(let i=0;i<points.length;i++) {
      expect(result[i].slice(0,2)).toEqual(outcomes[0][i].slice(0,2));expect(result[i][2]).toBeCloseTo(outcomes[0][i][2],8);
    }
  });

  test("persistent guides reveal once from the anchor and switch orientation immediately without animating ink", () => {
    const {view,event,tick,advance,attachSpacingUI,document,frames,timers}=harness();attachSpacingUI();
    const animations=recordAnimations(document,"createElementNS"),svg=view.toolHost.svg;
    view.toolHost.svg=(tag,attrs)=>{const el=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [key,value]of Object.entries(attrs))el.setAttribute(key,value);return el;};
    add(view,"field",120,140);view.renderAll();view.activateTool("spacing");view.onPointerDown(event(70,70,"pointerdown"));
    const guides=view.toolHost.adapter.guides,root=guides.root,arms=guides.arms.slice();
    expect(guides.effects.size).toBe(4);expect(animations.filter(a=>arms.includes(a.element)).every(a=>a.keyframes[0].transform==="scale(.05)")).toBe(true);
    const rect=view.svg.getBoundingClientRect;let measures=0;view.svg.getBoundingClientRect=()=>{measures++;return rect();};
    const move=(x,y)=>{view.onPointerMove(event(x,y));tick();};move(110,70);
    expect(guides.lines.every(({reveal})=>guides.effects.get(reveal).animation.keyframes[0].clipPath.includes("inset"))).toBe(true);
    const first=animations.length;move(115,70);view.renderAll();expect(view.toolHost.adapter.guides.root).toBe(root);expect(guides.arms).toEqual(arms);expect(animations.length).toBe(first);
    const measured=measures;view.toolHost.render();view.toolHost.render();expect(measures).toBe(measured);
    view.zoom=2;view.toolHost.render();expect(measures).toBe(measured+1);expect(root.attributes.transform).toBe("translate(70 70) scale(0.5)");view.zoom=1;view.toolHost.render();expect(measures).toBe(measured+2);view.svg.getBoundingClientRect=rect;
    move(70,120);expect(guides.lines.every(({rotation})=>rotation.style.transform==="rotate(0deg)")).toBe(true);
    expect(guides.lines[1].position.style.transform).toBe("translate(0px, 50px)");move(70,125);expect(guides.lines[1].position.style.transform).toBe("translate(0px, 55px)");
    move(130,70);expect(guides.lines.every(({rotation})=>rotation.style.transform==="rotate(90deg)")).toBe(true);
    expect(animations.length).toBe(first);expect(guides.lines.every(({rotation})=>!guides.effects.has(rotation))).toBe(true);
    expect(guides.lines[1].position.style.transform).toBe("translate(60px, 0px)");
    expect(animations.every(a=>a.element.attributes.class!=="graphite-spacing-position is-moving")).toBe(true);
    expect(animations.every(a=>root.contains(a.element))).toBe(true);expect(view.renderedNodes.get("field").nodeLayer.attributes.transform).toBe("matrix(1 0 0 1 60 0)");
    advance(1000);expect(guides.effects.size).toBe(0);expect(timers.size).toBe(0);expect(frames.size).toBe(0);
    view.onPointerEnd(event(130,70,"pointercancel"));expect(root.parentNode).toBeNull();expect(animations.every(a=>a.cancelled)).toBe(true);view.toolHost.svg=svg;
  });

  test("all direction transitions immediately align both guides without creating rotation animations or reading computed style", () => {
    const paths=[["right","down","left","up","right","down","left","up","right"],
      ["right","up","left","down","right","up","left","down","right"],
      ["right","left","right","up","down","up","left","right","down","up"]];
    const points={right:[110,70],down:[70,110],left:[30,70],up:[70,30]};
    for(const path of paths) {
      const {view,event,tick,document,timers,attachSpacingUI}=harness();attachSpacingUI();const animations=recordAnimations(document,"createElementNS");
      view.toolHost.svg=(tag,attrs)=>{const el=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [key,value]of Object.entries(attrs))el.setAttribute(key,value);return el;};
      view.activateTool("spacing");view.onPointerDown(event(70,70,"pointerdown"));const guides=view.toolHost.adapter.guides;
      document.defaultView.getComputedStyle=()=>{throw new Error("direction switch read computed style");};
      let initialAnimations;
      for(const direction of path) {
        view.onPointerMove(event(...points[direction]));tick();expect(view.toolHost.gesture.session.direction).toBe(direction);
        const angle=["right","left"].includes(direction)?90:0;expect(guides.angle).toBe(angle);
        initialAnimations ??= animations.length;expect(animations.length).toBe(initialAnimations);
        for(const {rotation}of guides.lines) {
          expect(rotation.style.transform).toBe(`rotate(${angle}deg)`);expect(guides.effects.has(rotation)).toBe(false);
          expect(rotation.getAnimations()).toHaveLength(0);
        }
      }
      view.onPointerEnd(event(110,70,"pointercancel"));expect(timers.size).toBe(0);
    }
  });

  test("guide effects retire on motion preference changes, cancellation and close without delaying a final release", () => {
    for(const finish of ["preference","pointercancel","pointerup","close","reduced"]) {
      const {view,event,tick,attachSpacingUI,document,timers}=harness();attachSpacingUI();const listeners=new Set();
      view.motionQuery={matches:finish==="reduced",addEventListener:(name,fn)=>listeners.add(fn),removeEventListener:(name,fn)=>listeners.delete(fn)};
      const animations=recordAnimations(document,"createElementNS");view.toolHost.svg=(tag,attrs)=>{const el=document.createElementNS("http://www.w3.org/2000/svg",tag);for(const [key,value]of Object.entries(attrs))el.setAttribute(key,value);return el;};
      add(view,"field",120,140);view.renderAll();view.activateTool("spacing");view.onPointerDown(event(70,70,"pointerdown"));const guides=view.toolHost.adapter.guides;
      view.onPointerMove(event(110,70));tick();view.onPointerMove(event(70,120));tick();
      if(finish==="preference") {view.motionQuery.matches=true;for(const fn of listeners)fn();expect(guides.effects.size).toBe(0);view.toolHost.deactivate();}
      else if(finish==="close")view.toolHost.deactivate();
      else view.onPointerEnd(event(70,130,finish==="pointerup"?"pointerup":"pointercancel"));
      expect(guides.root.parentNode).toBeNull();expect(guides.effects.size).toBe(0);expect(listeners.size).toBe(0);expect(timers.size).toBe(0);
      expect(animations.every(a=>a.cancelled)).toBe(true);expect(view.engine.history.undoCount).toBe(finish==="pointerup"?1:0);
      if(finish==="pointerup"){expect(view.engine.document.getNode("field").bbox.minY).toBe(200);expect(view.toolHost.mode).toBeNull();}
      if(finish==="reduced")expect(animations).toHaveLength(0);
    }
  });

  test("partial recognized fields get detached fragments only during preview and restore them on direction switch or cancel", () => {
    const {view,event,tick,attachSpacingUI}=harness();attachSpacingUI();
    const left=createStroke([{x:10,y:60},{x:30,y:70}],{id:"left"}),right=createStroke([{x:120,y:60},{x:140,y:70}],{id:"right"});
    view.engine.document.addNode({id:"word",kind:"text",strokes:[left,right],bbox:bboxOfStrokes([left,right]),recognizedText:"word",renderMode:"text"});view.renderAll();
    const before=view.getViewData(),nodes=view.engine.document.nodes,source=view.renderedNodes.get("word");view.activateTool("spacing");view.onPointerDown(event(70,40,"pointerdown"));
    view.onPointerMove(event(100,40));tick();const first=view.toolHost.transformPreview;
    expect(first.temporary).toHaveLength(4);expect(source.nodeLayer.style.visibility).toBe("hidden");expect(view.engine.document.nodes).toBe(nodes);
    view.onPointerMove(event(70,80));tick();expect(first.temporary.every(layer=>!layer.parentNode)).toBe(true);
    expect(source.nodeLayer.style.visibility).toBe("");expect(view.toolHost.transformPreview.nodes[0].recognizedText).toBe("word");
    view.onPointerEnd(event(70,80,"pointercancel"));expect(source.nodeLayer.style.visibility).toBe("");expect(view.nodeGroup.children).toEqual([source.nodeLayer]);
    expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(0);
  });

  test("same-direction frames only change SVG matrices; release performs a single geometry rebuild and render", () => {
    const {view,event,tick,attachSpacingUI,frames}=harness();attachSpacingUI();add(view,"moving",120);add(view,"fixed",10);view.engine.document.rebuildIndexesAndGrid();view.renderAll();
    const document=view.engine.document,before=view.getViewData();let rebuilds=0,computations=0,renders=0;
    const rebuild=document.rebuildIndexesAndGrid.bind(document),compute=document.computeNodeCells.bind(document),render=view.renderAll.bind(view);
    document.rebuildIndexesAndGrid=()=>{rebuilds++;return rebuild();};document.computeNodeCells=(...args)=>{computations++;return compute(...args);};view.renderAll=()=>{renders++;return render();};
    view.activateTool("spacing");view.onPointerDown(event(70,40,"pointerdown"));
    for(let i=1;i<=20;i++){view.onPointerMove(event(80+i,40));tick();}
    expect(rebuilds).toBe(0);expect(computations).toBe(0);expect(renders).toBe(0);expect(view.getViewData()).toBe(before);
    view.onPointerEnd(event(120,40,"pointerup"));expect(rebuilds).toBe(1);expect(computations).toBe(1);expect(renders).toBe(1);expect(frames.size).toBe(0);
  });

  test("repeated direction switches reuse detached OCR fragments and sync overlays only with the current selection", () => {
    const {view,event,tick,attachSpacingUI}=harness();attachSpacingUI();
    const strokes=[[20,20],[120,20],[20,120],[120,120]].map(([x,y],i)=>createStroke([{x,y},{x:x+10,y:y+10}],{id:`quadrant-${i}`}));
    view.engine.document.addNode({id:"page",kind:"text",strokes,bbox:bboxOfStrokes(strokes),recognizedText:"four quadrants",renderMode:"text"});
    view.renderAll();const before=view.getViewData(),source=view.renderedNodes.get("page");
    const document=view.engine.document,compute=document.computeNodeCells.bind(document),render=view.renderNode.bind(view);let computations=0,renders=0;
    document.computeNodeCells=(...args)=>{computations++;return compute(...args);};view.renderNode=(...args)=>{renders++;return render(...args);};
    const overlays=[];view.markdownEmbeds={exitReading(){},cancelTap(){},canvasInput(){},moveTap(){},finishTap(){},sync:preview=>overlays.push(preview)};
    view.activateTool("spacing");view.onPointerDown(event(70,70,"pointerdown"));
    const points=[[110,70],[70,110],[30,70],[70,30]],previews=[];
    const move=i=>{view.onPointerMove(event(...points[i%4]));tick();return view.toolHost.transformPreview;};
    for(let i=0;i<4;i++)previews.push(move(i));
    expect(previews.every(preview=>preview.temporary.length===4)).toBe(true);
    const prepared=[computations,renders];overlays.length=0;
    for(let i=0;i<24;i++) {
      const preview=move(i);expect(preview).toBe(previews[i%4]);expect(preview.temporary.every(layer=>layer.parentNode)).toBe(true);
      expect(source.nodeLayer.style.visibility).toBe("hidden");expect(view.nodeGroup.children).toHaveLength(3);
      expect([computations,renders]).toEqual(prepared);expect(overlays.at(-1)?.movingIds.size).toBe(2);
    }
    expect(overlays).toHaveLength(24);expect(overlays.every(Boolean)).toBe(true);expect(view.getViewData()).toBe(before);
    view.onPointerEnd(event(70,30,"pointercancel"));
    expect(overlays.at(-1)).toBeNull();expect(source.nodeLayer.style.visibility).toBe("");expect(view.nodeGroup.children).toEqual([source.nodeLayer]);
    expect(previews.every(preview=>preview.temporary.every(layer=>!layer.parentNode))).toBe(true);
    expect(view.toolHost.transformPreviews).toBeNull();expect(view.engine.history.undoCount).toBe(0);
  });

  test("spacing previews and commits a multiline enclosure as one unit through direction switches and undo", async () => {
    const {view,event,tick,attachSpacingUI}=harness();attachSpacingUI();
    const frame={...createStroke([{x:0,y:0},{x:200,y:0},{x:200,y:200},{x:0,y:200},{x:0,y:0}],{id:"frame"}),primitive:"rectangle",barrier:true};
    view.engine.document.addNode({id:"frame-node",kind:"shape",primitive:"rectangle",strokes:[frame],bbox:frame.bbox});
    add(view,"top-line",140,40);add(view,"bottom-line",140,140);
    view.engine.document.addWetStroke(createStroke([{x:130,y:80},{x:160,y:90}],{id:"wet-line"}));view.renderAll();
    const before=view.getViewData(),layers=[view.renderedNodes.get("frame-node").nodeLayer,view.renderedNodes.get("top-line").nodeLayer,
      view.renderedNodes.get("bottom-line").nodeLayer,view.strokePaths.get("wet-line")];
    view.activateTool("spacing");view.onPointerDown(event(100,100,"pointerdown"));
    for(const [x,y]of [[140,100],[100,140],[60,100],[100,60],[140,100]]) {
      view.onPointerMove(event(x,y));tick();const session=view.toolHost.gesture.session;
      const transforms=layers.map(layer=>layer.getAttribute("transform"));expect(new Set(transforms).size).toBe(1);
      if(session.selection.strokeIds.includes("frame"))expect(session.selection.strokeIds).toHaveLength(4);else expect(session.selection.strokeIds).toHaveLength(0);
      expect(view.getViewData()).toBe(before);
    }
    view.onPointerEnd(event(150,100,"pointerup"));expect(view.engine.history.undoCount).toBe(1);
    expect(view.engine.document.getNode("frame-node").bbox.minX).toBe(50);
    expect(view.engine.document.getNode("top-line").bbox.minX).toBe(190);expect(view.engine.document.getNode("bottom-line").bbox.minX).toBe(190);
    expect(view.engine.getWetStrokes()[0].bbox.minX).toBe(180);expect(view.toolHost.transformPreviews).toBeNull();
    await view.undo();expect(JSON.parse(view.getViewData())).toEqual(JSON.parse(before));await view.redo();expect(view.engine.document.getNode("frame-node").bbox.minX).toBe(50);
  });

  test("tap, subthreshold jitter, empty half-plane, returned gesture and A4 clamp create no undo or save", () => {
    for(const mode of ["tap","jitter","empty","return","clamp"]) {
      const {view,event,tick,attachSpacingUI}=harness(mode==="clamp"?"a4-grid":"free-dots");attachSpacingUI();add(view,"field",mode==="clamp"?620:120);
      if(mode==="clamp")view.engine.document.nodes[0].strokes[0].bbox.maxX=640;
      view.renderAll();const before=view.getViewData();let saves=0;view.saveNow=()=>{saves++;};view.activateTool("spacing");view.onPointerDown(event(70,40,"pointerdown"));
      const end=mode==="jitter"?[73,42]:mode==="empty"?[70,0]:mode==="clamp"?[170,40]:[70,40];
      if(mode==="return"){view.onPointerMove(event(170,40));tick();}
      if(mode==="empty"){view.onPointerMove(event(...end));tick();view.renderAll();expect(view.toolHost.bbox).toBeNull();}
      view.onPointerEnd(event(...end,"pointerup"));expect(view.engine.history.undoCount).toBe(0);expect(saves).toBe(0);expect(view.getViewData()).toBe(before);expect(view.toolHost.mode).toBeNull();
    }
  });

  test("A4 dividers follow the clamped distance and downward moves extend the document surface", () => {
    const {view,event,tick,attachSpacingUI}=harness("a4-grid");attachSpacingUI();add(view,"field",590);view.renderAll();
    view.activateTool("spacing");view.onPointerDown(event(500,40,"pointerdown"));view.onPointerMove(event(700,40));tick();
    const dx=view.toolHost.gesture.session.transform.dx;expect(dx).toBeGreaterThan(0);expect(dx).toBeLessThan(30);
    expect(view.toolHost.adapter.guides.lines[1].position.style.transform).toBe(`translate(${dx}px, 0px)`);view.onPointerEnd(event(700,40,"pointerup"));
    expect(view.engine.document.getNode("field").bbox.maxX).toBeLessThanOrEqual(640);
    view.activateTool("spacing");view.onPointerDown(event(500,40,"pointerdown"));view.onPointerEnd(event(500,4000,"pointerup"));
    expect(view.surfaceHeight).toBeGreaterThan(4000);
  });

  test("cancel, capture loss, blur, Escape, pan, tool/pen switches and close discard pending previews", async () => {
    for(const end of ["pointercancel","lostpointercapture","blur","Escape","Space","pan","tool","pen","close"]) {
      const {view,event,tick,attachSpacingUI,frames}=harness();attachSpacingUI();add(view,"moving",120);view.renderAll();const before=view.getViewData();
      view.activateTool("spacing");view.onPointerDown(event(70,40,"pointerdown"));view.onPointerMove(event(120,40));tick();view.onPointerMove(event(160,40));
      if(end==="blur")view.onWindowBlur();else if(end==="Escape"||end==="Space")keyboard(view,end);
      else if(end==="tool")view.activateTool("scissors");else if(end==="pen")view.selectPen("accent-pen");else if(end==="close")await view.onClose();
      else if(end==="pan")view.onPointerMove({...event(150,40),pointerType:"pen",buttons:2,stopPropagation(){}});
      else view.onPointerEnd(event(160,40,end));tick();
      expect(view.toolHost.busy).toBe(false);expect(view.engine.history.undoCount).toBe(0);expect(view.getViewData()).toBe(before);expect(frames.size).toBe(0);
      expect(view.renderedNodes.get("moving").nodeLayer.attributes.transform).toBeUndefined();expect(view.toolHost.transformPreview).toBeNull();
      if(!["close","tool","pen"].includes(end))view.toolHost.deactivate();
    }
  });

  test("spacing blocks pressure Pie throughout the gesture and restores it after returning to writing", () => {
    for(const pressure of [.4,1]) {
      const {view,event,tick,advance,attachPie,attachSpacingUI}=harness();attachSpacingUI();const pie=attachPie();add(view,"field",120);view.renderAll();view.saveNow=()=>{};view.activateTool("spacing");
      const pen=(x,y,type,force=1)=>({...event(x,y,type),pointerType:"pen",pressure:force});const before=view.getViewData();
      view.onPointerDown(pen(70,40,"pointerdown",pressure));
      view.onPointerRawUpdate(pen(70,40,"pointerrawupdate"));view.onPointerMove(pen(70,40));advance(500);tick(16);tick(32);
      expect(pie.isActive).toBe(false);expect(pie.isOpen).toBe(false);expect(view.toolHost.busy).toBe(true);
      expect(view.toolHost.adapter.guides.angle).toBeNull();expect(view.toolHost.adapter.guides.arms).toHaveLength(4);
      view.onPointerMove(pen(110,40));tick();view.onPointerRawUpdate(pen(110,40,"pointerrawupdate"));advance(500);tick(32);
      expect(pie.isActive).toBe(false);expect(view.toolHost.busy).toBe(true);expect(view.getViewData()).toBe(before);
      expect(view.renderedNodes.get("field").nodeLayer.attributes.transform).toBe("matrix(1 0 0 1 40 0)");
      view.onPointerEnd(pen(120,40,"pointerup"));expect(view.toolHost.mode).toBeNull();expect(view.engine.document.getNode("field").bbox.minX).toBe(170);
      expect(view.engine.history.undoCount).toBe(1);expect(view.engine.getWetStrokes()).toHaveLength(0);expect(view.svg.hasPointerCapture(1)).toBe(false);
      const after=view.getViewData();view.onPointerDown(pen(300,300,"pointerdown"));advance(0);tick(16);tick(32);
      expect(pie.isOpen).toBe(true);expect(view.pressMode).toBe("pie");view.onPointerEnd(pen(300,300,"pointerup"));
      expect(view.getViewData()).toBe(after);expect(view.engine.history.undoCount).toBe(1);
    }
  });

  test("palette owns only inside UI contacts and its close button preserves ordinary outside anchor input", () => {
    const {view,event,attachSpacingUI,document}=harness();attachSpacingUI();const listeners=new Map();
    document.addEventListener=(name,handler)=>listeners.set(name,handler);document.removeEventListener=(name,handler)=>{if(listeners.get(name)===handler)listeners.delete(name);};
    add(view,"field",120);view.renderAll();view.activateTool("spacing");const menu=view.toolHost.adapter.menu;let consumed=0;
    const outside={...event(70,40,"pointerdown"),target:view.svg,stopImmediatePropagation(){consumed++;}};listeners.get("pointerdown")(outside);
    expect(consumed).toBe(0);expect(menu.pointer).toBeNull();view.onPointerDown(outside);expect(view.toolHost.busy).toBe(true);view.toolHost.cancelGesture();
    const inside={...event(20,20,"pointerdown"),target:menu.closeButton,stopImmediatePropagation(){consumed++;}};listeners.get("pointerdown")(inside);expect(consumed).toBe(1);
    listeners.get("pointerup")({...inside,type:"pointerup"});expect(view.toolHost.mode).toBeNull();expect(listeners.size).toBe(0);expect(view.engine.history.undoCount).toBe(0);
  });

  test("palette close-button focus still allows Space and double-Space exit, and idle mode defers background compilation", async () => {
    const {view,event,attachSpacingUI}=harness();attachSpacingUI();add(view,"field",120);view.renderAll();
    view.activateTool("spacing");const target=view.toolHost.adapter.menu.closeButton;target.focus();keyboard(view,"Space",target);view.onKeyUp({code:"Space",preventDefault(){},stopPropagation(){}});
    keyboard(view,"Space",view.scrollEl);view.onKeyUp({code:"Space",preventDefault(){},stopPropagation(){}});expect(view.toolHost.mode).toBeNull();
    view.engine.document.addWetStroke(createStroke([{x:100,y:10},{x:110,y:20}],{id:"wet"}));
    view.activateTool("spacing");expect(view.runBackground("compile")).toBeNull();await view.compileAndSave();expect(view.engine.getWetStrokes()).toHaveLength(1);
    view.onPointerDown(event(70,40,"pointerdown"));view.onPointerEnd(event(100,40,"pointerup"));expect(view.engine.getWetStrokes()).toHaveLength(1);
  });
});

describe("gesture view feedback", () => {
  test("mandatory calibration intercepts drawing until personal samples are complete", () => {
    const {view,event}=harness();let opened=0;
    view.plugin.needsSymbolCalibration=()=>true;view.plugin.openSymbolRecorder=()=>{opened+=1;};
    view.onPointerDown(event(20,30,"pointerdown"));
    expect(opened).toBe(1);expect(view.drawing).toBe(false);expect(view.engine.getWetStrokes()).toHaveLength(0);
  });

  test("symbol rendering keeps paths separate and fills the calibrated solid bullet", () => {
    const {view}=harness();
    const stroke={id:"bullet",points:[{x:1,y:1},{x:2,y:2}],primitive:"symbol",symbol:{value:"•",paths:[[{x:1,y:1},{x:2,y:2}],[{x:6,y:6},{x:7,y:7}]]}};
    const path=view.createStrokePath(stroke);
    expect(path.attributes.d.match(/M /g)).toHaveLength(2);
    expect(path.classList.contains("graphite-symbol-filled")).toBe(true);
    expect(path.attributes["aria-label"]).toBe("•");
  });

  test("line sensitivity updates reach the view engine without replacing local paper resolution", () => {
    const {view}=harness();view.applyCanvasLayout();
    view.applyDebugSettings({lineSensitivity:1.8});
    expect(view.engine.options.lineSensitivity).toBe(1.8);
    expect(view.engine.document.cellSize).toBe(16);
  });

  test("adaptive compiled ellipse redraws at pen-up and stays stable through worker previews and redo",async()=>{
    const {BackgroundEngine}=require("../engine/background");
    for(const worker of [false,true]){
      const {view,tick,event}=harness(),background=worker?new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js")):null;
      try{
        view.engine.configure({scratchErase:false});
        view.engine.addStroke(Array.from({length:81},(_,i)=>({x:300+100*Math.cos(i*Math.PI/40),y:300+100*Math.sin(i*Math.PI/40)})));
        view.engine.compileWetStrokes();view.renderAll();
        const node=view.engine.getNodes()[0],stroke=node.strokes[0],oldPath=view.strokePaths.get(stroke.id).attributes.d;
        view.onPointerDown(event(390,300,"pointerdown"));view.onPointerEnd(event(420,300,"pointerup"));
        const expanded={...node.ellipse},newPath=view.strokePaths.get(stroke.id).attributes.d;
        expect(newPath).not.toBe(oldPath);expect(view.dirty).toBe(true);
        if(background)view.runBackground=operation=>background.run(operation,view.engine.options,{
          wetStrokes:view.engine.getWetStrokes(),nodes:view.engine.getNodes(),canvas:view.engine.document.canvas});
        await view.prepareVdbPreview({symbols:false});tick();
        expect(view.strokePaths.get(stroke.id).attributes.d).toBe(newPath);
        view.saveNow=async()=>{};
        await view.undo();expect(view.strokePaths.get(stroke.id).attributes.d).toBe(oldPath);
        await view.redo();
        expect(view.engine.getNodes()[0].ellipse).toEqual(expanded);
        expect(view.strokePaths.get(stroke.id).attributes.d).toBe(newPath);
      }finally{background?.close();}
    }
  });

  test("an ellipse drawn across existing ink fits that ink on pen-up in both paper modes",()=>{
    const {ellipseContainsStroke}=require("../engine/primitives");
    for(const mode of ["free-dots","a4-grid"])for(const compiled of [false,true]){
      const {view,event}=harness(mode);view.engine.configure({scratchErase:false});
      const ink=view.engine.addStroke([{x:390,y:300},{x:420,y:300}],{preserveInk:true});
      if(compiled)view.engine.compileWetStrokes();
      view.renderAll();
      const points=Array.from({length:81},(_,i)=>[300+100*Math.cos(i*Math.PI/40),300+100*Math.sin(i*Math.PI/40)]);
      view.onPointerDown(event(...points[0],"pointerdown"));
      for(const point of points.slice(1,-1))view.onPointerMove(event(...point));
      view.onPointerEnd(event(...points.at(-1),"pointerup"));
      const ellipse=view.engine.getWetStrokes().find(stroke=>stroke.primitive==="ellipse");
      expect(ellipseContainsStroke(ellipse.ellipse,ink)).toBe(true);
      expect(view.strokePaths.get(ellipse.id).attributes.d).toBe(view.pathData(ellipse.points));
    }
  });

  test("reprocessing a saved page cancels background work, renders arrows and saves one undoable change", async () => {
    const {view}=harness();
    const contour=require("./fixtures/contours").arrows[0];
    const strokes=contour.map(([end,duration,...vertices],index)=>view.engine.document.createStroke(vertices.map(([x,y],sample)=>({x,y,t:sample*duration/(vertices.length-1)})),{
      id:`part-${index}`,createdAt:end
    }));
    view.engine.document.addNode({id:"old",kind:"text",strokes,bbox:require("../engine/geometry").bboxOfStrokes(strokes)});
    let cancelled=0,saves=0;
    view.backgroundEngine={cancel:()=>{cancelled+=1;}};
    view.saveNow=async()=>{saves+=1;};
    expect(await view.reprocessArrows()).toBe(1);
    expect(cancelled).toBe(1);
    expect(saves).toBe(1);
    expect(view.dirty).toBe(true);
    expect(view.engine.getNodes()[0].primitive).toBe("arrow");
    expect(view.engine.undo()).toBe("arrows");
    expect(view.engine.getContentStrokes()).toHaveLength(3);
  });

  test("an empty scratch has live eraser feedback, never dirties the page and preserves Redo", () => {
    for(const preview of [false,true]) {
      const {view,event,draw,tick,frames}=harness();
      let timerStarts=0;view.startTimer=()=>timerStarts++;
      const previous=view.engine.addStroke([{x:200,y:100},{x:300,y:100}]);view.engine.undo();view.renderAll();
      const before=view.getViewData(), count=view.engine.history.undoCount, version=view.changeVersion;
      if(preview) {
        draw();expect(view.activeEraseState.active).toBe(true);
        expect(view.erasePreviewIds.size).toBe(0);expect(view.activePath.classList.contains("graphite-erase-active")).toBe(true);
        view.renderAll();tick();expect(view.activePath.classList.contains("graphite-erase-active")).toBe(true);
      } else {
        view.onPointerDown(event(0,32,"pointerdown"));
        for(const [x,y] of [[12,68],[24,32],[36,68],[48,32],[60,68],[72,32],[84,68],[96,32]])view.onPointerMove(event(x,y));
        expect(view.activeEraseState.active).toBe(false);
      }
      view.onPointerEnd(event(96,32,"pointerup"));expect(frames.size).toBe(0);tick();
      expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(count);expect(view.dirty).toBe(false);
      expect(view.changeVersion).toBe(version);expect(timerStarts).toBe(0);
      expect(view.engine.getContentStrokes()).toEqual([]);expect(view.activeGroup.children).toHaveLength(0);expect(frames.size).toBe(0);
      expect(view.engine.redo()).toBe("stroke");expect(view.engine.getContentStrokes()[0].id).toBe(previous.id);
    }
  });

  test("a scratch starts on empty paper then erases a long stroke by one later touch on the same contact", () => {
    const {view,event,draw,tick}=harness();
    const target=view.engine.addStroke([{x:200,y:-1000},{x:200,y:1000}],{preserveInk:true});view.renderAll();
    draw();expect(view.activeEraseState.active).toBe(true);expect(view.erasePreviewIds.size).toBe(0);
    expect(view.activePath.classList.contains("graphite-erase-active")).toBe(true);
    view.onPointerMove(event(210,180));tick();
    expect(view.strokePaths.get(target.id).classList.contains("graphite-erase-target")).toBe(true);
    expect(view.engine.getContentStrokes()).toHaveLength(1);
    view.onPointerEnd(event(210,180,"pointerup"));expect(view.engine.getContentStrokes()).toHaveLength(0);
    expect(view.engine.undo()).toBe("erase");expect(view.engine.getContentStrokes()[0].id).toBe(target.id);
    view.onPointerDown(event(190,200,"pointerdown"));expect(view.activeEraseState.active).toBe(false);
    view.onPointerEnd(event(210,200,"pointerup"));expect(view.engine.getContentStrokes()).toHaveLength(2);
  });

  test("marker-only targets share live activation and commit without saving scratch ink", () => {
    const {view,event,draw}=harness();
    const mark=view.engine.addHighlight([{x:0,y:50},{x:350,y:50}]);view.renderAll();draw();
    expect(view.activeEraseState.active).toBe(true);expect(view.activePath.classList.contains("graphite-erase-active")).toBe(true);
    expect(view.engine.getHighlights()).toHaveLength(1);expect(view.engine.getContentStrokes()).toHaveLength(0);
    view.onPointerEnd(event(96,32,"pointerup"));expect(view.engine.getHighlights()).toHaveLength(0);
    expect(view.engine.getContentStrokes()).toHaveLength(0);expect(view.engine.undo()).toBe("erase");
    expect(view.engine.getHighlights()[0].id).toBe(mark.id);
  });

  test("lasso preview selects untouched interior ink, survives redraw and commits without saving the outline", () => {
    for(const preview of [false,true]) {
      const {view,event,draw,tick}=harness();view.plugin.penSettings={smoothing:100};
      const inside=view.engine.addStroke([{x:180,y:110},{x:200,y:120}],{preserveInk:true});
      const outside=view.engine.addStroke([{x:330,y:110},{x:350,y:120}],{preserveInk:true});view.renderAll();
      const count=view.engine.history.undoCount,before=view.getViewData();
      if(preview)draw();else {
        view.onPointerDown(event(0,32,"pointerdown"));
        for(const [x,y] of [[12,68],[24,32],[36,68],[48,32],[60,68],[72,32],[84,68],[96,32]])view.onPointerMove(event(x,y));
      }
      for(const [x,y] of [[120,50],[260,50],[260,210],[120,210],[120,65]])view.onPointerMove(event(x,y));
      if(preview) {
        tick();expect(view.eraseRegionPath?.attributes.d).toContain("Z");
        expect(view.eraseRegionPath.parentNode).toBe(view.activeGroup);expect(view.activeGroup.firstChild).toBe(view.eraseRegionPath);
        expect(view.strokePaths.get(inside.id).classList.contains("graphite-erase-target")).toBe(true);
        expect(view.strokePaths.get(outside.id).classList.contains("graphite-erase-target")).toBe(false);
        expect(view.getViewData()).toBe(before);
        view.renderAll();tick();expect(view.eraseRegionPath?.attributes.d).toContain("Z");
        expect(view.strokePaths.get(inside.id).classList.contains("graphite-erase-target")).toBe(true);
      }
      view.onPointerEnd(event(120,65,"pointerup"));
      expect(view.eraseRegionPath).toBeNull();expect(view.activeGroup.children).toHaveLength(0);
      expect(view.engine.getContentStrokes().map(s=>s.id)).toEqual([outside.id]);expect(view.engine.history.undoCount).toBe(count+1);
      expect(view.engine.undo()).toBe("erase");expect(view.getViewData()).toBe(before);
      expect(view.engine.redo()).toBe("erase");expect(view.engine.getContentStrokes().map(s=>s.id)).toEqual([outside.id]);
    }
  });

  test("lasso cancellation, lost capture and disabling erase remove the area overlay without deleting interior ink", () => {
    for(const finish of ["pointercancel","lostpointercapture","escape","disable"]) {
      const {view,event,draw,tick,frames}=harness();
      const inside=view.engine.addStroke([{x:180,y:110},{x:200,y:120}],{preserveInk:true});view.renderAll();
      const before=view.getViewData(),count=view.engine.history.undoCount;draw();
      for(const [x,y] of [[120,50],[260,50],[260,210],[120,210],[120,65]])view.onPointerMove(event(x,y));tick();
      expect(view.eraseRegionPath).not.toBeNull();
      if(finish==="escape") {
        view.leaf={};view.app={workspace:{activeLeaf:view.leaf}};view.onKeyDown({code:"Escape",preventDefault(){}});
      } else if(finish==="disable") {
        view.applyDebugSettings({scratchErase:false});expect(view.eraseRegionPath).toBeNull();view.abortActiveStroke();
      } else view.onPointerEnd(event(120,65,finish));
      expect(view.eraseRegionPath).toBeNull();expect(view.activeGroup.children).toHaveLength(0);expect(frames.size).toBe(0);
      expect(view.getViewData()).toBe(before);expect(view.engine.history.undoCount).toBe(count);
      expect(view.strokePaths.get(inside.id).classList.contains("graphite-erase-target")).toBe(false);
    }
  });

  test("potential victims turn red while drawing; commit removes them and clears the overlay", () => {
    const {view,event,draw} = harness();
    const target=view.engine.addStroke([{x:5,y:50},{x:90,y:50}]);
    const neighbour=view.engine.addStroke([{x:5,y:100},{x:90,y:100}]);
    view.renderAll(); draw();
    expect(view.strokePaths.get(target.id).classList.contains("graphite-erase-target")).toBe(true);
    expect(view.strokePaths.get(neighbour.id).classList.contains("graphite-erase-target")).toBe(false);
    expect(view.activePath.classList.contains("graphite-erase-active")).toBe(true);
    expect(view.engine.getContentStrokes()).toHaveLength(2);
    view.onPointerEnd(event(96,32,"pointerup"));
    expect(view.engine.getContentStrokes().map((stroke) => stroke.id)).toEqual([neighbour.id]);
    expect(view.erasePreviewIds.size).toBe(0);
    expect(view.activeGroup.children).toHaveLength(0);
    expect(view.dirty).toBe(true);
    expect(view.engine.undo()).toBe("erase");
    expect(view.engine.getContentStrokes()).toHaveLength(2);
  });

  test("cancelled capture and Escape remove red preview without deleting or adding ink", () => {
    for (const type of ["pointercancel","lostpointercapture","escape"]) {
      const {view,event,draw,frames} = harness();
      const target = view.engine.addStroke([{x:5,y:50},{x:90,y:50}]);
      view.renderAll(); draw();
      expect(view.strokePaths.get(target.id).classList.contains("graphite-erase-target")).toBe(true);
      if (type === "escape") {
        view.leaf = {}; view.app = {workspace:{activeLeaf:view.leaf}};
        view.onKeyDown({code:"Escape",preventDefault(){}});
      } else view.onPointerEnd(event(96,32,type));
      expect(view.engine.getContentStrokes()).toHaveLength(1);
      expect(view.strokePaths.get(target.id).classList.contains("graphite-erase-target")).toBe(false);
      expect(view.activeGroup.children).toHaveLength(0);
      expect(frames.size).toBe(0);
      expect(view.drawing).toBe(false);
    }
  });

  test("compiled targets and active deletion feedback survive a full redraw", () => {
    const {view,draw,tick} = harness();
    const target = view.engine.addStroke([{x:5,y:50},{x:90,y:50}]);
    view.engine.compileWetStrokes();
    expect(view.engine.getNodes()).toHaveLength(1);
    view.renderAll(); draw();
    expect(view.strokePaths.get(target.id).classList.contains("graphite-erase-target")).toBe(true);
    view.renderAll(); tick();
    expect(view.activeGroup.children).toEqual([view.activePath]);
    expect(view.strokePaths.get(target.id).classList.contains("graphite-erase-target")).toBe(true);
    view.updateHint();
    view.abortActiveStroke();
    expect(view.strokePaths.get(target.id).classList.contains("graphite-erase-target")).toBe(false);
    expect(view.engine.getContentStrokes()).toHaveLength(1);
  });

  test("turning the setting off during a gesture immediately clears deletion feedback", () => {
    const {view,draw,frames} = harness();
    const target = view.engine.addStroke([{x:5,y:50},{x:90,y:50}]);
    view.renderAll(); draw();
    view.applyDebugSettings({scratchErase:false});
    expect(view.strokePaths.get(target.id).classList.contains("graphite-erase-target")).toBe(false);
    expect(view.erasePreviewIds.size).toBe(0);
    expect(frames.size).toBe(0);
    view.finishStroke();
    expect(view.engine.getContentStrokes()).toHaveLength(2);
  });

  test("an activated deletion gesture keeps erasing on one contact after a redraw and resets on the next stroke", () => {
    const {view,event,draw,tick}=harness();
    const first=view.engine.addStroke([{x:5,y:50},{x:90,y:50}]);
    const second=view.engine.addStroke([{x:200,y:0},{x:200,y:300}]);
    view.renderAll();draw();
    expect(view.activeEraseState.active).toBe(true);
    view.renderAll();tick();
    expect(view.activeEraseState.active).toBe(true);
    view.onPointerMove(event(210,180));tick();
    expect(view.strokePaths.get(second.id).classList.contains("graphite-erase-target")).toBe(true);
    view.onPointerEnd(event(210,180,"pointerup"));
    expect(view.engine.getContentStrokes()).toHaveLength(0);
    expect(view.engine.undo()).toBe("erase");
    expect(view.engine.getContentStrokes().map((stroke)=>stroke.id)).toEqual([first.id,second.id]);
    view.onPointerDown(event(190,200,"pointerdown"));
    expect(view.activeEraseState.active).toBe(false);
    view.onPointerEnd(event(210,200,"pointerup"));
    expect(view.engine.getContentStrokes()).toHaveLength(3);
  });

  test("pointer-up between frames still activates deletion and includes a later touched stroke", () => {
    const {view,event}=harness();
    view.engine.addStroke([{x:5,y:50},{x:90,y:50}]);
    view.engine.addStroke([{x:200,y:0},{x:200,y:300}]);
    view.onPointerDown(event(0,32,"pointerdown"));
    for(const [x,y] of [[12,68],[24,32],[36,68],[48,32],[60,68],[72,32],[84,68],[96,32],[210,180]]) {
      view.onPointerMove(event(x,y));
    }
    expect(view.activeEraseState.active).toBe(false);
    view.onPointerEnd(event(210,180,"pointerup"));
    expect(view.engine.getContentStrokes()).toHaveLength(0);
    expect(view.engine.undo()).toBe("erase");
  });

  test("an arrow is drawn as separate curved shaft and rounded head subpaths", () => {
    const {view} = harness();
    const points = [[0,0],[200,0],[175,-20],[200,0],[175,20]].map(([x,y]) => ({x,y}));
    view.engine.addStroke(points);
    view.engine.preparePrimitiveStrokes({symbols:false});
    const arrow = view.engine.getWetStrokes()[0];
    expect(arrow.primitive).toBe("arrow");
    const rendered = view.createStrokePath(arrow);
    expect(rendered.attributes.d.match(/M /g)).toHaveLength(2);
    expect(rendered.attributes.d).not.toContain("NaN");
    expect(view.strokePaths.get(arrow.id)).toBe(rendered);
  });

  test("normal writing keeps existing SVG paths and batches coalesced input into one paint", () => {
    const {view,event,tick,frames} = harness();
    const existing=view.engine.addStroke([{x:5,y:150},{x:90,y:150}]);
    view.renderAll();
    const previous=view.strokePaths.get(existing.id);
    view.onPointerDown(event(0,0,"pointerdown"));
    let paints=0;
    const active=view.activePath, original=active.setAttribute.bind(active);
    active.setAttribute=(...args) => { paints+=1; original(...args); };
    for (let i=1;i<30;i+=1) view.onPointerMove({...event(i,i),getCoalescedEvents:()=>[event(i-0.6,i-0.6),event(i,i)]});
    expect(paints).toBe(0);
    expect(frames.size).toBe(2);
    tick();
    expect(paints).toBe(1);
    view.onPointerEnd(event(35,35,"pointerup"));
    expect(view.strokePaths.get(existing.id)).toBe(previous);
    expect(view.engine.getWetStrokes()[1].points.at(-1).x).toBe(35);
    view.engine.compileWetStrokes();
    view.renderAll();
    expect(view.strokePaths.get(existing.id)).toBe(previous);
  });

  test("deferred recognition is cancelled when writing resumes and can run again", async () => {
    const {view,event,tick,frames} = harness();
    view.engine.addStroke([{x:0,y:50},{x:200,y:50}]);
    view.renderAll();
    view.prepareVdbPreview();
    expect(view.previewJob).not.toBeNull();
    view.onPointerDown(event(0,100,"pointerdown"));
    expect(view.previewJob).toBeNull();
    expect(frames.size).toBe(0);
    view.abortActiveStroke();
    await view.prepareVdbPreview(); tick();
    expect(view.previewJob).toBeNull();
    expect(view.engine.getWetStrokes()[0].primitive).toBe("line");
  });

  test("even small preview and compile jobs use the desktop worker instead of the UI frame", async () => {
    const { view } = harness();
    view.plugin.getPluginDirectory = () => "plugin";
    view.engine.document.addWetStroke(view.engine.document.createStroke([{ x: 10, y: 20 }, { x: 210, y: 20 }]));
    const calls = [];
    view.backgroundEngine = { cancel() {}, run(operation) { calls.push(operation); return Promise.resolve({ changed: 0 }); } };
    view.engine.warmPrimitiveCache = () => { throw new Error("inline fit on UI thread"); };
    view.engine.preparePrimitiveStrokes = () => { throw new Error("inline recognition on UI thread"); };
    for (const options of [{ writingOnly: true, symbols: false }, { symbols: false }, {}]) await view.prepareVdbPreview(options);
    expect(calls).toEqual(["writing-preview", "primitive-preview", "preview"]);
    expect(view.previewJob).toBeNull();
    expect(await view.runBackground("compile")).toEqual({ changed: 0 });
    expect(calls.at(-1)).toBe("compile");
  });

  test("dense filtered pen-up saves immediately and defers recognition without adding a redraw loop", () => {
    const { view, event, tick, frames } = harness();
    view.plugin.penSettings = { smoothing: 50 }; view.engine.configure({ scratchErase: false, arrowGestures: false });
    const sample = (i, type = "pointermove") => ({ ...event(50 + i, 100 + 3 * Math.sin(i * .2), type), timeStamp: i * 4.125 });
    view.onPointerDown(sample(0, "pointerdown"));
    view.onPointerMove({ ...sample(400), getCoalescedEvents: () => Array.from({ length: 400 }, (_, i) => sample(i + 1)) });
    expect(frames.size).toBe(1);
    const expected = view.activePoints.slice();
    view.onPointerEnd(sample(400, "pointerup"));
    const stroke = view.engine.getWetStrokes()[0];
    expect(stroke.points).toEqual(expected); expect(stroke.pendingPrimitive).toBe(true);
    expect(stroke.primitive).toBeUndefined(); expect(view.engine.history.undoCount).toBe(1);
    expect(view.dirty).toBe(true); tick(); expect(frames.size).toBe(0);
    expect(JSON.parse(view.getViewData()).wetStrokes[0].points).toHaveLength(expected.length);
  });

  test("primitive preview waits 650ms after pen-up, bypasses symbols and cancels on resumed input", async () => {
    const {view,tick,advance,settle,timers,event}=harness();
    view.engine.configure({symbols:{enabled:true}});
    view.engine.addStroke([{x:200,y:200},{x:420,y:201}]);view.renderAll();
    let calls=0;const recognize=view.runFallback.bind(view);
    view.runFallback=(operation)=>{if(operation==="preview")calls++;return recognize(operation);};
    view.scheduleVdbPreview();
    advance(649);tick();expect(view.engine.getWetStrokes()[0].primitive).toBeUndefined();
    advance(1);tick();await settle();expect(view.engine.getWetStrokes()[0].primitive).toBe("line");
    expect(calls).toBe(0);
    advance(850);tick();await settle();expect(calls).toBeGreaterThan(0);
    view.scheduleVdbPreview();
    // Use the real cancellation method rather than the harness's lightweight stub.
    Object.getPrototypeOf(view).cancelTimer.call(view);
    expect(timers.size).toBe(0);
    view.onPointerDown(event(500,500,"pointerdown"));
    advance(2000);tick();expect(view.previewJob).toBeNull();
    view.abortActiveStroke();
  });

  test("uncertain letter-scale geometry settles at 350ms and pen-down cancels it before a long next letter", async () => {
    for(const resume of [false,true]){
      const {view,event,tick,advance,settle,timers}=harness();
      view.cancelTimer=()=>Object.getPrototypeOf(view).cancelTimer.call(view);
      view.startTimer=()=>view.scheduleVdbPreview();
      view.engine.configure({scratchErase:false,arrowGestures:false});
      view.onPointerDown(event(200,100,"pointerdown"));
      view.onPointerMove(event(230,100));view.onPointerEnd(event(230,140,"pointerup"));
      expect(view.engine.getWetStrokes()[0].writingPending).toBe(true);
      advance(349);tick();expect(view.engine.getWetStrokes()[0].primitive).toBeUndefined();
      if(!resume){
        advance(1);tick();await settle();expect(view.engine.getWetStrokes()[0].primitive).toBe("angle");
      }else{
        view.onPointerDown(event(242,100,"pointerdown"));
        expect(timers.size).toBe(0);
        advance(900);tick();expect(view.engine.getWetStrokes()[0].primitive).toBeUndefined();
        view.onPointerMove(event(247,140));view.onPointerMove(event(255,100));
        view.onPointerEnd(event(265,140,"pointerup"));
        advance(1500);tick();await settle();
        expect(view.engine.getWetStrokes().every(s=>s.writingText&&!s.primitive)).toBe(true);
        view.engine.compileWetStrokes();
        expect(view.engine.getContentStrokes().every(s=>s.writingText&&!s.primitive)).toBe(true);
      }
      view.cancelTimer();
    }
  });

  test("a line waits but a completed two-stroke corner renders on pen-up before the timer", () => {
    const {view,event,tick,advance}=harness();
    view.cancelTimer=()=>Object.getPrototypeOf(view).cancelTimer.call(view);
    view.startTimer=()=>view.scheduleVdbPreview();
    view.engine.configure({scratchErase:false,arrowGestures:false,lineMinVoxels:4});
    view.onPointerDown(event(20,100,"pointerdown"));view.onPointerEnd(event(240,100,"pointerup"));
    expect(view.engine.getWetStrokes()[0].pendingPrimitive).toBe(true);
    expect(view.engine.getWetStrokes()[0].primitive).toBeUndefined();
    advance(500);tick();
    view.onPointerDown(event(240,100,"pointerdown"));
    advance(200);tick();
    expect(view.engine.getWetStrokes()[0].primitive).toBeUndefined();
    view.onPointerEnd(event(240,260,"pointerup"));
    expect(view.engine.getWetStrokes().map(stroke=>stroke.primitive)).toEqual(["angle"]);
    expect(view.wetGroup.children).toHaveLength(1);
    const corner=view.engine.getWetStrokes()[0], rendered=view.strokePaths.get(corner.id);
    expect(rendered.attributes.d).toBe(view.pathData(corner.points));
    advance(649);tick();expect(view.engine.getWetStrokes()).toHaveLength(1);
    advance(1);tick();
    expect(view.engine.getWetStrokes().map(stroke=>stroke.primitive)).toEqual(["angle"]);
    expect(view.engine.options.deferPrimitives).toBe(true);
    view.applyDebugSettings({lineSensitivity:1.2});expect(view.engine.options.deferPrimitives).toBe(true);
  });

  test("a list marker waits for later text through both preview timers and a save-length pause",async()=>{
    for(const mode of ["free-dots","a4-grid"]){
      const {view,event,tick,advance,settle}=harness(mode);
      view.engine.configure({symbols:{enabled:true},scratchErase:false,arrowGestures:false});
      view.cancelTimer=()=>Object.getPrototypeOf(view).cancelTimer.call(view);
      view.startTimer=()=>view.scheduleVdbPreview();view.saveNow=async()=>{};
      const circle=Array.from({length:49},(_,i)=>[20+4*Math.cos(i*Math.PI/24),100+4*Math.sin(i*Math.PI/24)]);
      view.onPointerDown(event(...circle[0],"pointerdown"));
      for(const p of circle.slice(1,-1))view.onPointerMove(event(...p));
      view.onPointerEnd(event(...circle.at(-1),"pointerup"));
      const marker=view.engine.getWetStrokes()[0],original=marker.points;
      advance(650);tick();await settle();advance(850);tick();await settle();
      expect(view.engine.getContentStrokes()[0].symbol).toBeUndefined();
      advance(10000);await view.compileAndSave();
      expect(view.engine.getNodes()).toHaveLength(0);expect(view.engine.getWetStrokes()[0].points).toEqual(original);
      view.onPointerDown(event(30,92,"pointerdown"));
      for(const p of [[40,108],[50,92],[60,108],[70,92]])view.onPointerMove(event(...p));
      view.onPointerEnd(event(80,108,"pointerup"));
      advance(649);tick();expect(view.engine.getContentStrokes().find(s=>s.id===marker.id).symbol).toBeUndefined();
      advance(1);tick();await settle();advance(850);tick();await settle();
      const clean=view.engine.getContentStrokes().find(s=>s.id===marker.id);
      expect(clean.symbol?.value).toBe("◦");
      expect(view.strokePaths.get(clean.id).attributes.d).toBe(view.pathData(clean.points));
      expect(view.engine.undo()).toBe("symbols");expect(view.engine.getWetStrokes().find(s=>s.id===marker.id).points).toEqual(original);
    }
  });

  test("another standalone line restarts the full pause while finished figures render immediately", async () => {
    const {view,event,tick,advance,settle}=harness();
    view.cancelTimer=()=>Object.getPrototypeOf(view).cancelTimer.call(view);
    view.startTimer=()=>view.scheduleVdbPreview();
    view.engine.configure({scratchErase:false,lineMinVoxels:4});
    view.onPointerDown(event(20,100,"pointerdown"));view.onPointerEnd(event(240,100,"pointerup"));
    advance(500);tick();
    view.onPointerDown(event(20,220,"pointerdown"));advance(200);tick();
    expect(view.engine.getWetStrokes()[0].primitive).toBeUndefined();
    view.onPointerEnd(event(240,220,"pointerup"));
    advance(649);tick();expect(view.engine.getWetStrokes().every(s=>!s.primitive)).toBe(true);
    advance(1);tick();await settle();expect(view.engine.getWetStrokes().map(s=>s.primitive)).toEqual(["line","line"]);

    for(const [kind,vertices] of [
      ["angle",[[20,100],[84,100],[84,148]]],
      ["rectangle",[[20,100],[84,100],[84,148],[20,148],[20,100]]],
      ["arrow",[[20,100],[220,100],[195,80],[220,100],[195,120]]]
    ]){
      const h=harness();h.view.engine.configure({scratchErase:false});
      h.view.onPointerDown(h.event(...vertices[0],"pointerdown"));
      for(const p of vertices.slice(1,-1))h.view.onPointerMove(h.event(...p));
      h.view.onPointerEnd(h.event(...vertices.at(-1),"pointerup"));
      expect(h.view.engine.getWetStrokes().map(s=>s.primitive),kind).toEqual([kind]);
      expect(h.view.wetGroup.children).toHaveLength(1);
    }
  });

  test("an arrow completes immediately after its raw shaft and first wing", () => {
    const {view,event}=harness();view.engine.configure({scratchErase:false});
    const draw=vertices=>{
      view.onPointerDown(event(...vertices[0],"pointerdown"));
      for(const p of vertices.slice(1,-1))view.onPointerMove(event(...p));
      view.onPointerEnd(event(...vertices.at(-1),"pointerup"));
    };
    draw([[20,100],[220,100]]);
    expect(view.engine.getWetStrokes()[0].primitive).toBeUndefined();
    draw([[220,100],[195,80]]);
    expect(view.engine.getWetStrokes().every(s=>!s.primitive)).toBe(true);
    draw([[220,100],[195,120]]);
    expect(view.engine.getWetStrokes().map(s=>s.primitive)).toEqual(["arrow"]);
    expect(view.wetGroup.children).toHaveLength(1);
    expect(view.engine.undo()).toBe("arrow");
    expect(view.engine.getWetStrokes().every(s=>!s.primitive)).toBe(true);
  });

  test("sample sheets bypass calibration and retain the raw capture flag on save", () => {
    const {view,event}=harness();
    view.plugin.needsSymbolCalibration=()=>true;
    view.setViewData(JSON.stringify({format:"graphite",version:3,captureInk:true,wetStrokes:[],nodes:[]}),false);
    view.onPointerDown(event(20,100,"pointerdown"));view.onPointerEnd(event(240,100,"pointerup"));
    expect(view.engine.getWetStrokes()[0].preserveInk).toBe(true);
    expect(JSON.parse(view.getViewData()).captureInk).toBe(true);
  });

  test("sample folder restores capture mode for sheets saved by an older plugin without rewriting pen contours", () => {
    const {view,event}=harness();
    const points=[{x:20,y:200,pressure:.7,t:20},{x:240,y:200,pressure:.6,t:500}];
    view.file={path:"Образцы значков/Галочка.gph"};
    view.setViewData(JSON.stringify({format:"graphite",version:3,canvas:{mode:"free-dots",cellSize:16},
      wetStrokes:[{id:"old-raw",points,createdAt:1000}],nodes:[]}),false);
    expect(view.engine.document.captureInk).toBe(true);
    expect(view.engine.getWetStrokes()[0].preserveInk).toBe(true);
    view.engine.preparePrimitiveStrokes();view.engine.compileWetStrokes();
    expect(view.engine.getContentStrokes()[0].points).toEqual(points);
    view.onPointerDown(event(20,100,"pointerdown"));view.onPointerEnd(event(240,100,"pointerup"));
    expect(view.engine.getWetStrokes()[0].preserveInk).toBe(true);
    expect(JSON.parse(view.getViewData()).captureInk).toBe(true);
  });

  test("saving is serialized and cannot clear edits made while a save is pending", async () => {
    const {view} = harness();
    view.file={};
    const pending=[];
    let calls=0;
    view.save=() => {calls+=1;return new Promise((resolve)=>pending.push(resolve));};
    view.markDirty();
    const first=view.saveNow();
    view.markDirty();
    expect(calls).toBe(1);
    pending.shift()(); await first;
    expect(view.dirty).toBe(true);
    const second=view.saveNow();
    view.markDirty();
    const queued=view.saveNow();
    expect(calls).toBe(2);
    pending.shift()();
    await Promise.resolve(); await Promise.resolve();
    expect(calls).toBe(3);
    pending.shift()();
    await Promise.all([second,queued]);
    expect(view.dirty).toBe(false);
  });

  test("save preparation does not occupy Obsidian TextFileView's disk-write promise", async () => {
    const {view}=harness();view.file={};view.savePromise=null;
    view.save=async()=>{
      expect(view.savePromise).toBeNull();
      view.savePromise=Promise.resolve();await view.savePromise;view.savePromise=null;
    };
    view.markDirty();await view.saveNow();
    expect(view.saveTask).toBeNull();expect(view.savePromise).toBeNull();expect(view.dirty).toBe(false);
  });

  test("resuming input cancels background work and rejects its late result", async () => {
    const {view,event} = harness();
    for (let index=0;index<128;index+=1) {
      view.engine.document.addWetStroke(view.engine.document.createStroke([{x:index*20,y:0},{x:index*20+5,y:10}]));
    }
    let resolve, cancelled=0;
    view.plugin.getPluginDirectory=()=>"plugin";
    view.backgroundEngine={run:()=>new Promise((done)=>{resolve=done;}),cancel:()=>{cancelled+=1;}};
    view.renderAll();
    const pending=view.runBackground("compile");
    view.onPointerDown(event(0,100,"pointerdown"));
    resolve({stale:true});
    expect(await pending).toBeNull();
    expect(cancelled).toBe(1);
    expect(view.engine.getWetStrokes()).toHaveLength(128);
    view.abortActiveStroke();
  });

  test("a contact resumed between compile application and rendering flushes the compiled layer on release, empty erasing or cancel",async()=>{
    for(const finish of ["stroke","empty-erase","cancel"]){
      const {view,event,draw}=harness();view.engine.addStroke([{x:10,y:20},{x:110,y:20}],{preserveInk:true});view.renderAll();
      view.runBackground=()=>Promise.resolve({compiled:true});
      view.engine.applyBackgroundResult=()=>{view.engine.compileWetStrokes();return true;};
      const pending=view.compileAndSave();await Promise.resolve();
      expect(view.pendingCompileRender).toBe(view.engine.document);
      if(finish==="empty-erase")draw();else view.onPointerDown(event(300,300,"pointerdown"));await pending;
      expect(view.dirty).toBe(true);expect(view.pendingCompileRender).toBe(view.engine.document);
      const count=view.engine.history.undoCount;let timerStarts=0;view.startTimer=()=>timerStarts++;
      if(finish==="cancel")view.abortActiveStroke();else view.onPointerEnd(event(...(finish==="empty-erase"?[96,32]:[320,310]),"pointerup"));
      if(finish==="empty-erase") {
        expect(view.engine.history.undoCount).toBe(count);expect(view.engine.getContentStrokes()).toHaveLength(1);expect(timerStarts).toBe(1);
      }
      expect(view.pendingCompileRender).toBeNull();expect(view.renderedNodes.size).toBe(view.engine.getNodes().length);
      expect(view.nodeGroup.children.length).toBeGreaterThan(0);
    }
  });

  test("fallback isolates cancelled multi-session work, retries and resets after reload", async () => {
    const {view,event}=harness();
    const {fixture,reconstruct,writingSession,engineFor}=require("./fixtures/page");
    view.engine=engineFor(writingSession(reconstruct(fixture().page)));
    const before=view.engine.serialize(), pending=view.runFallback("compile");
    view.onPointerDown(event(400,400,"pointerdown"));
    expect(await pending).toBeNull(); expect(view.engine.serialize()).toBe(before);
    view.abortActiveStroke();
    const result=await view.runFallback("compile");
    expect(result.error).toBeUndefined(); view.engine.applyBackgroundResult(result,"compile");
    expect(view.engine.getContentStrokes().some(stroke=>stroke.symbol)).toBe(false);
    const saved=view.engine.serialize();view.setViewData(saved+" ");
    expect(view.fallbackProcessor).toBeNull();
    const next=await view.runFallback("preview");expect(next.diagnostics.matcherGeneration).toBe(1);
  },30000);

  test("worker failures use fallback and permit a subsequent healthy retry", async () => {
    const {view,advance}=harness();let calls=0,closed=0;
    view.engine.addStroke([{x:0,y:0},{x:300,y:0}],{id:"retry"});
    view.plugin.getPluginDirectory=()=>"plugin";
    view.backgroundEngine={run:async()=>{if(++calls===1)throw new Error("injected worker failure");return {changed:0};},
      close:()=>closed++,cancel(){}};
    const logged=console.error;console.error=()=>{};
    try { await view.prepareVdbPreview(); } finally {console.error=logged;}
    expect(closed).toBe(1);expect(view.backgroundUnavailable).toBe(true);
    expect(view.engine.getContentStrokes()[0].primitive).toBe("line");
    expect(view.runBackground("preview")).toBeNull();advance(1001);
    expect(await view.runBackground("preview")).toEqual({changed:0});expect(calls).toBe(2);
  });

  test("fallback processor failures discard advanced transport versions before retrying",async()=>{
    const {view}=harness();view.engine.addStroke([{x:0,y:0},{x:300,y:0}],{id:"fallback-retry"});
    view.fallbackMatcher=view.engine.symbolMatcher;
    view.fallbackProcessor=async()=>({error:"injected fallback processor failure"});
    view.fallbackVersions={points:new WeakMap(),next:0,sent:new Map()};
    await expect(view.runFallback("preview")).rejects.toThrow("injected fallback processor failure");
    expect(view.fallbackProcessor).toBeNull();expect(view.fallbackVersions).toBeNull();
    const result=await view.runFallback("compile");
    expect(result.diagnostics.transferredPoints).toBeGreaterThan(0);expect(result.state.nodes[0].primitive).toBe("line");
  });
});

describe("paper view layout", () => {
  test("blank paper offers two accessible choices, defaults to A4 and dismisses in one click", async () => {
    const {view}=harness(null); view.contentEl=new Element();
    view.buildCanvasChooser(); view.applyCanvasLayout(); view.updateHint();
    expect(view.canvasButtons.size).toBe(2);
    expect(view.canvasButtons.get("a4-grid").attributes["aria-pressed"]).toBe("true");
    expect(view.surfaceWidth).toBe(640);
    expect(view.surfaceEl.style.backgroundSize).toBe("16px 16px, 16px 16px, 8px 8px, 8px 8px");
    await view.chooseCanvasMode("free-dots");
    expect(view.engine.document.canvas.mode).toBe("free-dots");
    expect(view.hintEl.classList.contains("is-hidden")).toBe(true);
    expect(JSON.parse(view.getViewData()).canvas.mode).toBe("free-dots");
    await view.chooseCanvasMode("a4-grid");
    expect(view.scrollEl.scrollTop).toBe(0);
    expect(view.scrollEl.scrollLeft).toBe(0);
  });

  test("free canvas extends left and above without moving the logical writing coordinates", () => {
    const {view,event}=harness();view.applyCanvasLayout();
    const height=view.canvasHeight();
    view.scrollEl.scrollLeft=100; view.scrollEl.scrollTop=100;
    const oldX=view.canvasOrigin.x, oldY=view.canvasOrigin.y;
    const worldAtScreen=view.scrollEl.scrollLeft+oldX;
    view.maybeGrow();
    expect(view.canvasOrigin.x).toBe(oldX-1200);
    expect(view.canvasOrigin.y).toBe(oldY-1200);
    expect(view.scrollEl.scrollLeft+view.canvasOrigin.x).toBe(worldAtScreen);
    expect(view.canvasHeight()).toBe(height);
    const point=view.getPoint(event(25,50));
    expect(point.x).toBe(view.canvasOrigin.x+25);
    expect(point.y).toBe(view.canvasOrigin.y+50);
    const saved=view.getViewData();
    view.setViewData(saved+" ",false);
    expect(view.canvasHeight()).toBe(height);
  });

  test("document scale survives unrelated settings; explicit resolution updates paper and VDB together", () => {
    const {view}=harness();
    view.engine.setCanvas({mode:"a4-grid",cellSize:28,widthCells:32});view.applyCanvasLayout();
    expect(view.surfaceWidth).toBe(896);
    view.applyDebugSettings({cellSize:16,scratchErase:false});
    expect(view.engine.document.cellSize).toBe(28);
    expect(view.surfaceWidth).toBe(896);
    expect(view.dirty).toBe(false);
    view.applyDebugSettings({cellSize:32});
    expect(view.engine.document.canvas.cellSize).toBe(32);
    expect(view.engine.document.grid.cellSize).toBe(32);
    expect(view.surfaceWidth).toBe(1024);
    expect(view.dirty).toBe(true);
    expect(JSON.parse(view.getViewData()).canvas.cellSize).toBe(32);
  });

  test("empty legacy files default to paper, explicit free mode persists and negative ink survives repeated reloads", () => {
    const {view}=harness();
    view.setViewData("",false);
    expect(view.engine.document.canvas.mode).toBe("a4-grid");
    view.setViewData('{"canvas":{"mode":"unknown"},"metadata":{"mode":"free-dots"}}',false);
    expect(view.engine.document.canvas.mode).toBe("a4-grid");
    view.engine.setCanvas({mode:"free-dots"});
    let data=view.getViewData();
    view.setViewData(data+" ",false);
    expect(view.engine.document.canvas.mode).toBe("free-dots");
    view.engine.addStroke([{x:-5200,y:-4100},{x:-5180,y:-4080},{x:-5190,y:-4060}],{id:"negative"});
    data=view.getViewData();
    const height=view.canvasHeight();
    for(let index=0;index<3;index+=1) {
      view.setViewData(data+" ",false);
      expect(view.canvasOrigin.x).toBeLessThan(-5200);
      expect(view.canvasOrigin.y).toBeLessThan(-4100);
      expect(view.canvasHeight()).toBe(height);
      expect(view.engine.getContentStrokes()[0].points[0].x).toBe(-5200);
      data=view.getViewData();
    }
  });
});

// Simulate browser layout, including centring narrow A4 paper, scroll clamping
// and an SVG viewport whose CSS size changes without changing document units.
function zoomHarness(mode = "a4-grid") {
  const result = harness(mode), { view } = result;
  view.applyCanvasLayout();
  view.zoomEl = new Element();
  const scroll = view.scrollEl;
  const paper = () => view.engine.document.canvas.mode === "a4-grid";
  scroll.clientWidth = 800; scroll.clientHeight = 600;
  scroll.getBoundingClientRect = () => ({left:40,top:60,right:840,bottom:660});
  let left = 0, top = 0;
  Object.defineProperties(scroll, {
    scrollWidth:{get:()=>Math.max(scroll.clientWidth,parseFloat(view.surfaceEl.style.width)),configurable:true},
    scrollHeight:{get:()=>Math.max(scroll.clientHeight,parseFloat(view.surfaceEl.style.height)+(paper()?24:0))},
    scrollLeft: {get:()=>left,set:(value)=>{left=Math.max(0,Math.min(value,parseFloat(view.surfaceEl.style.width)-scroll.clientWidth));},configurable:true},
    scrollTop: {get:()=>top,set:(value)=>{top=Math.max(0,Math.min(value,parseFloat(view.surfaceEl.style.height)+(paper()?24:0)-scroll.clientHeight));}}
  });
  view.svg.getBoundingClientRect = () => {
    const width=parseFloat(view.surfaceEl.style.width),height=parseFloat(view.surfaceEl.style.height);
    const x=40+(paper()?Math.max(0,(scroll.clientWidth-width)/2):0)-scroll.scrollLeft+view.cameraOffset.x;
    const y=60+(paper()?24:0)-scroll.scrollTop+view.cameraOffset.y;
    return {left:x,top:y,width,height,right:x+width,bottom:y+height};
  };
  view.app={workspace:{activeLeaf:view.leaf}};
  return result;
}

function cursorHarness(options = {}) {
  const {CanvasCursor} = require("../src/canvas-cursor");
  const container = new Element(), child = container.appendChild(new Element());
  const frames = new Map(), listeners = new Map();
  let now = 0, frameId = 0, reducedMotion = false;
  const eventTarget = scope => ({
    addEventListener(type, handler) {
      const key = `${scope}:${type}`;
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(handler);
    },
    removeEventListener(type, handler) {
      const key = `${scope}:${type}`, handlers = listeners.get(key);
      handlers.delete(handler);
      if (!handlers.size) listeners.delete(key);
    }
  });
  const win = {...eventTarget("window"), performance:{now:()=>now}, matchMedia:()=>({get matches(){return reducedMotion;}}),
    requestAnimationFrame:fn=>{frames.set(++frameId,fn);return frameId;}, cancelAnimationFrame:id=>frames.delete(id)};
  const doc = {...eventTarget("document"), defaultView:win, body:new Element(), createElement:()=>{
    const element = new Element(); element.remove=()=>element.parentNode?.removeChild(element); return element;
  }};
  container.ownerDocument = doc;
  const cursor = new CanvasCursor(container, options);
  const send = (type, x=100, y=100, extra={}) => {
    const event = {type, target:child, pointerType:"pen", pointerId:11, isPrimary:true,
      clientX:x, clientY:y, timeStamp:now, pressure:0, buttons:0, preventDefault(){}, stopPropagation(){}, ...extra};
    for (const handler of listeners.get(`${type === "blur" ? "window" : "document"}:${type}`) || []) handler(event);
    // Most recovery cases describe successive painted positions. Batched-input
    // cases explicitly hold the frame to test multiple packets before paint.
    if(options.autoFrame!==false&&!cursor.recovery){const pending=[...frames.values()];frames.clear();pending.forEach(fn=>fn(now));}
    return event;
  };
  const tick = elapsed => {
    now += elapsed;
    const pending = [...frames.values()]; frames.clear(); pending.forEach(fn=>fn(now));
  };
  return {cursor, container, doc, send, tick, frames, listeners, advance:ms=>{now+=ms;}, reduce:()=>{reducedMotion=true;}};
}

describe("canvas cursor recovery", () => {
  test("high-rate raw input caches canvas bounds and drops duplicate moves before touching layout or styles", () => {
    const {cursor,container,send,advance,frames}=cursorHarness();let reads=0,writes=0;
    const bounds=container.getBoundingClientRect.bind(container);container.getBoundingClientRect=()=>{reads++;return bounds();};
    cursor.element.style=new Proxy(cursor.element.style,{set(target,key,value){writes++;target[key]=value;return true;}});
    send("pointerrawupdate",100,100);
    for(let i=0;i<80;i++){
      advance(1);send("pointerrawupdate",100+i*.01,100+i*.01);
      const before=reads;send("pointermove",700,600);expect(reads).toBe(before);
    }
    expect(reads).toBe(1);expect(writes).toBeLessThan(5);expect(frames.size).toBe(0);
    advance(101);send("pointerrawupdate",110,110);expect(reads).toBe(2);
    cursor.destroy();expect(frames.size).toBe(0);
  });

  test("coalesced hover samples keep exact latest coordinates and paint only once per frame", () => {
    const {cursor,send,tick,frames}=cursorHarness({autoFrame:false});let writes=0;
    cursor.element.style=new Proxy(cursor.element.style,{set(target,key,value){if(key==="transform")writes++;target[key]=value;return true;}});
    send("pointerrawupdate",100,100);
    tick(0);const before=writes;
    send("pointerrawupdate",200,200,{getCoalescedEvents:()=>Array.from({length:50},(_,i)=>({clientX:102+i*2,clientY:102+i*2,timeStamp:i}))});
    for(let i=0;i<1000;i++)send("pointerrawupdate",201+i*.3,200,{timeStamp:50+i});
    expect(writes-before).toBe(0);expect(cursor.target).toEqual({x:500.7,y:200});expect(frames.size).toBe(1);
    tick(16);expect(writes-before).toBe(1);expect(cursor.position).toEqual({x:500.7,y:200});expect(frames.size).toBe(0);
    cursor.destroy();
  });

  test("only a large pen jump after an input gap gets a short, frame-independent lerp", () => {
    for (const schedule of [[40,40],[8,8,8,8,8,8,2,15,15],[80]]) {
      const {cursor,container,send,tick,advance,frames}=cursorHarness();
      send("pointermove");
      expect(cursor.position).toEqual({x:100,y:100});expect(frames.size).toBe(0);
      expect(cursor.element.hidden).toBe(false);
      expect(container.classList.contains("has-graphite-canvas-cursor")).toBe(true);
      advance(120);send("pointerrawupdate",500,300);
      expect(cursor.position).toEqual({x:100,y:100});expect(frames.size).toBe(1);
      expect(cursor.element.hidden).toBe(false);
      expect(container.classList.contains("has-graphite-canvas-cursor")).toBe(true);
      send("pointermove",500,300); // The matching move must not cancel raw-update recovery.
      let elapsed=0;
      for(const ms of schedule){
        tick(ms);elapsed+=ms;
        expect(cursor.position.x).toBeCloseTo(100+400*elapsed/80,8);
        expect(cursor.position.y).toBeCloseTo(100+200*elapsed/80,8);
      }
      expect(cursor.position).toEqual({x:500,y:300});expect(frames.size).toBe(0);
      expect(cursor.element.hidden).toBe(false);
      expect(container.classList.contains("has-graphite-canvas-cursor")).toBe(true);
      cursor.destroy();
    }
  });

  test("fast continuous pen movement, small corrections and coalesced sweeps never start lerp", () => {
    const {cursor,send,advance,frames}=cursorHarness();
    send("pointermove",50,100);
    advance(8);send("pointerrawupdate",750,900);
    expect(cursor.position).toEqual({x:750,y:900});expect(frames.size).toBe(0);
    advance(200);send("pointermove",740,890);
    expect(cursor.position).toEqual({x:740,y:890});expect(frames.size).toBe(0);
    advance(120);send("pointermove",140,290,{getCoalescedEvents:()=>Array.from({length:6},(_,i)=>({
      clientX:640-i*100,clientY:790-i*100,timeStamp:228+i*20
    }))});
    expect(cursor.position).toEqual({x:140,y:290});expect(frames.size).toBe(0);
    cursor.destroy();
  });

  test("recovery follows new coordinates without restarting or adding continuous input lag", () => {
    const {cursor,send,tick,advance,frames}=cursorHarness();
    send("pointermove");advance(200);send("pointermove",500,300);
    tick(25);expect(cursor.position).toEqual({x:225,y:162.5});
    advance(8);send("pointermove",520,320);
    expect(cursor.position.x).toBeCloseTo(285,8);expect(cursor.position.y).toBeCloseTo(202.5,8);
    tick(47);expect(cursor.position).toEqual({x:520,y:320});expect(frames.size).toBe(0);
    advance(8);send("pointermove",700,600);
    expect(cursor.position).toEqual({x:700,y:600});expect(frames.size).toBe(0);
    cursor.destroy();
  });

  test("leaving digitizer range retains the same cursor and recovers across a new pen ID", () => {
    const {cursor,container,send,tick}=cursorHarness();
    send("pointermove");
    send("pointerout",100,100,{relatedTarget:container});
    expect(cursor.outOfRange).toBe(false); // Moving across SVG children isn't range loss.
    send("pointerout",100,100,{relatedTarget:null});
    expect(cursor.element.hidden).toBe(false);expect(cursor.outOfRange).toBe(true);
    send("pointerover",500,300,{pointerId:12});
    expect(cursor.position).toEqual({x:100,y:100});
    tick(40);expect(cursor.position).toEqual({x:300,y:200});
    tick(40);expect(cursor.position).toEqual({x:500,y:300});
    cursor.destroy();
  });

  test("contact and eraser input snap immediately; hover panning can recover without altering events", () => {
    for(const extra of [{type:"pointerdown",buttons:1},{buttons:1},{buttons:32},{pressure:.01},{type:"pointerup"}]){
      const {cursor,send,advance,tick,frames}=cursorHarness();
      send("pointermove");advance(100);send("pointermove",500,300,{buttons:2});
      tick(20);expect(cursor.position).toEqual({x:200,y:150});
      const event=send(extra.type || "pointermove",550,350,extra);
      expect(cursor.position).toEqual({x:550,y:350});expect(frames.size).toBe(0);
      expect(event.clientX).toBe(550);expect(event.clientY).toBe(350);
      cursor.destroy();
    }
  });

  test("barrel-button and capture packets never move a moving cursor backwards or cancel its recovery", () => {
    const {cursor,send,advance,tick,frames}=cursorHarness();
    send("pointermove",100,100);advance(8);send("pointerrawupdate",140,130);
    send("pointerdown",130,120,{button:2,buttons:2});
    expect(cursor.position).toEqual({x:140,y:130});expect(frames.size).toBe(0);
    send("pointermove",130,120,{button:2,buttons:2});
    send("pointerover",130,120,{buttons:2});
    expect(cursor.position).toEqual({x:140,y:130});
    advance(8);send("pointerrawupdate",160,150,{button:-1,buttons:2});
    expect(cursor.position).toEqual({x:160,y:150});expect(frames.size).toBe(0);
    advance(120);send("pointermove",500,300,{button:-1,buttons:2});tick(20);
    const position={...cursor.position},recovery=cursor.recovery;
    cursor.setSuspended(false);
    expect(cursor.position).toEqual(position);expect(cursor.recovery).toBe(recovery);expect(frames.size).toBe(1);
    send("pointerdown",490,290,{button:2,buttons:3,pressure:.1});
    expect(cursor.position).toEqual(position);expect(cursor.recovery).toBe(recovery);
    advance(8);send("pointermove",510,310,{button:-1,buttons:3,pressure:.1});
    expect(cursor.recovery).toBe(recovery);tick(52);
    expect(cursor.position).toEqual({x:510,y:310});expect(frames.size).toBe(0);
    cursor.destroy();
  });

  test("touch, other views, cancellation and blur hide the software cursor and clear recovery", () => {
    for(const reason of ["touch","outside","edge","pointercancel","blur"]){
      const {cursor,container,send,advance,tick,frames}=cursorHarness();
      send("pointermove");advance(100);send("pointermove",500,300);
      expect(frames.size).toBe(1);
      if(reason==="touch")send("pointermove",500,300,{pointerType:reason});
      else if(reason==="outside")send("pointerout",500,300,{relatedTarget:new Element()});
      else if(reason==="edge")send("pointermove",900,1100); // Capture can keep an inside target outside its bounds.
      else send(reason);
      expect(cursor.element.hidden).toBe(true);expect(frames.size).toBe(0);
      expect(container.classList.contains("has-graphite-canvas-cursor")).toBe(true);
      tick(100);send("pointermove",600,400);
      expect(cursor.position).toEqual({x:600,y:400});expect(frames.size).toBe(0);
      cursor.destroy();
    }
  });

  test("mouse hover, drawing and panning reuse the same crosshair with no lerp even after a gap", () => {
    const {cursor,container,send,advance,tick,frames}=cursorHarness();
    const element=cursor.element;
    send("pointermove");advance(100);send("pointermove",500,300);tick(20);
    expect(cursor.recovery).not.toBeNull();
    for(const [type,buttons] of [["pointerover",0],["pointermove",0],["pointerdown",1],["pointermove",1],
      ["pointerup",0],["pointerdown",2],["pointermove",2],["pointerup",0]]){
      advance(150);send(type,700,600,{pointerType:"mouse",pointerId:1,buttons});
      expect(cursor.element).toBe(element);expect(element.hidden).toBe(false);
      expect(cursor.position).toEqual({x:700,y:600});expect(frames.size).toBe(0);
      expect(container.classList.contains("has-graphite-canvas-cursor")).toBe(true);
    }
    send("pointerout",700,600,{pointerId:1,pointerType:"mouse",relatedTarget:null});
    expect(element.hidden).toBe(true);expect(cursor.outOfRange).toBe(false);
    send("pointermove",400,400);expect(cursor.position).toEqual({x:400,y:400});
    expect(element.hidden).toBe(false);expect(frames.size).toBe(0);
    cursor.destroy();
  });

  test("a raw pen stream doesn't suppress a different primary device or pen reacquisition", () => {
    const {cursor,send,advance,tick}=cursorHarness();
    send("pointerrawupdate",100,100);
    advance(8);send("pointermove",300,200,{pointerType:"mouse",pointerId:1});
    expect(cursor.position).toEqual({x:300,y:200});
    advance(8);send("pointermove",400,300);
    expect(cursor.position).toEqual({x:400,y:300});
    advance(8);send("pointerrawupdate",410,310);
    send("pointerout",410,310,{relatedTarget:null});
    advance(8);send("pointermove",500,400);
    expect(cursor.recovery).not.toBeNull();
    tick(80);expect(cursor.position).toEqual({x:500,y:400});
    cursor.destroy();
  });

  test("reduced motion bypasses recovery and destruction removes overlays and all listeners", () => {
    const {cursor,container,doc,send,advance,frames,listeners,reduce}=cursorHarness();
    send("pointermove");reduce();advance(200);send("pointermove",500,300);
    expect(cursor.position).toEqual({x:500,y:300});expect(frames.size).toBe(0);
    cursor.destroy();expect(listeners.size).toBe(0);expect(doc.body.children).toHaveLength(0);
    expect(container.classList.contains("has-graphite-canvas-cursor")).toBe(false);
  });

  test("Pie-menu hides the crosshair and restores its current position at release without another move", () => {
    const {cursor,container,send,advance,frames}=cursorHarness(), {view}=harness();
    view.canvasCursor=cursor;view.scrollEl=container;view.drawing=true;
    send("pointermove");advance(100);send("pointermove",500,300);
    expect(cursor.element.hidden).toBe(false);expect(frames.size).toBe(1);
    view.enterPieMode();
    expect(cursor.element.hidden).toBe(true);expect(cursor.suspended).toBe(true);expect(frames.size).toBe(0);
    expect(container.classList.contains("is-pie")).toBe(true);
    send("pointermove",600,400);advance(100);send("pointermove",100,100);
    expect(cursor.position).toEqual({x:100,y:100});expect(cursor.element.hidden).toBe(true);expect(frames.size).toBe(0);
    view.resetPressState();
    expect(cursor.suspended).toBe(false);expect(container.classList.contains("is-pie")).toBe(false);
    expect(cursor.position).toEqual({x:100,y:100});expect(cursor.element.hidden).toBe(false);expect(frames.size).toBe(0);
    send("pointermove",200,200);
    expect(cursor.position).toEqual({x:200,y:200});expect(cursor.element.hidden).toBe(false);
    cursor.destroy();
  });
});

describe("canvas navigation", () => {
  function panContactHarness({ alternative = false, huionFix = false } = {}) {
    const h = zoomHarness("free-dots"), { view, event } = h;
    view.engine.configure({ scratchErase: false }); view.scrollEl.scrollTop = 800;
    if (alternative) {
      const menu = h.attachAlternative();
      Object.defineProperty(menu, "isAvailable", { get: () => true });
    }
    view.plugin.debugSettings.pieMenu = { huionFix };
    const pie = h.attachPie({ settings: { holdDelayMs: 0, fastMs: 20, huionFix } }); let time = 0;
    const pen = (x, y, type = "pointermove", extra = {}) => ({ ...event(x, y, type), target: view.svg,
      pointerType: "pen", pointerId: 12, button: -1, buttons: 1, pressure: .1, timeStamp: ++time,
      stopPropagation() {}, ...extra });
    const space = { code: "Space", key: " ", preventDefault() {}, stopPropagation() {} };
    const send = (x, y, type = "pointermove", extra = {}) => {
      const e = pen(x, y, type, extra);
      if (type === "pointerdown") view.onPointerDown(e);
      else if (type === "pointerrawupdate") view.onPointerRawUpdate(e);
      else if (type === "pointermove") view.onPointerMove(e);
      else view.onPointerEnd(e);
      return e;
    };
    return { ...h, pie, pen, space, send };
  }

  test("ordinary Pan preserves completed ink when a late button and renewed contact arrive, including hover and replacement IDs", () => {
    for (const alternative of [false, true]) for (const source of ["space", "button", "mixed"])
      for (const contact of ["tip", "hover", "replacement"]) for (const delay of [50, 172, 245]) {
      const { view, pie, send, space, advance } = panContactHarness({ alternative });
      expect(view.huionFix).toBe(false); expect(view.panReleaseGraceMs).toBe(125);
      send(200, 200, "pointerdown", { button:0 }); send(205, 205);
      send(205, 205, "pointerup", { button:0, buttons:0, pressure:0 });
      const ink = view.getViewData(), entries = [...view.engine.history.entries], index = view.engine.history.index;
      expect(view.recentPanInk).toBeNull(); advance(delay);
      if (source !== "button") view.onKeyDown(space);
      const extra = { pointerId:contact === "replacement" ? 14 : 12,
        buttons:(source === "space" ? 0 : 2) | (contact === "hover" ? 0 : 1), pressure:0 };
      send(205, 205, "pointerrawupdate", { ...extra, button:source === "space" ? -1 : 2 });
      if (contact !== "hover") send(205, 205, "pointerdown", { ...extra, button:0 });
      for (const delta of [8, 16, 24, 48]) send(205 + delta, 205 + delta, "pointerrawupdate", extra);
      expect(view.panState).not.toBeNull(); expect(view.drawing).toBe(false);
      expect(view.getViewData()).toBe(ink); expect(view.engine.history.entries).toEqual(entries);
      expect(view.engine.history.index).toBe(index); pie.destroy(); view.onWindowBlur();
    }
  });

  test("Pan release tail uses 125ms and the same nearby pointer by default, with expanded recovery only in Huion mode", () => {
    for (const huionFix of [false, true]) for (const source of ["space", "button", "mixed"])
      for (const delay of [124, 126, 141]) for (const recontact of ["near", "far", "replacement"]) {
      const { view, pie, send, space, advance } = panContactHarness({ huionFix });
      expect(view.panReleaseGraceMs).toBe(huionFix ? 140 : 125);
      const before = view.getViewData(), buttons = source === "space" ? 1 : 3;
      if (source !== "button") view.onKeyDown(space);
      send(200, 200, "pointerdown", { button:source === "button" ? 2 : 0, buttons });
      send(250, 250, "pointerrawupdate", { buttons });
      if (source !== "button") view.onKeyUp(space);
      else send(250, 250, "pointerrawupdate", { button:2, buttons:1 });
      send(250, 250, "pointerup", { button:0, buttons:0, pressure:0 });
      advance(delay);
      send(recontact === "far" ? 290 : 251, 250, "pointerdown", { button:0,
        pointerId:recontact === "replacement" ? 14 : 12, pressure:0 });
      const joined = delay <= (huionFix ? 140 : 125) && (huionFix || recontact === "near");
      expect(view.drawing, `${huionFix}:${source}:${delay}:${recontact}`).toBe(!joined);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(0);
      pie.destroy(); view.onWindowBlur();
    }
  });

  test("ordinary Pan never restarts its lift window on button release or a late second button press", () => {
    for (const source of ["space", "button"]) for (const secondPress of [false, true]) {
      const { view, pie, send, space, advance } = panContactHarness();
      if (source === "space") view.onKeyDown(space);
      send(200, 200, "pointerdown", { button:source === "space" ? 0 : 2, buttons:source === "space" ? 1 : 3 });
      send(250, 250, "pointerrawupdate", { buttons:source === "space" ? 1 : 3 });
      send(250, 250, "pointerup", { button:0, buttons:0, pressure:0 });
      advance(secondPress ? 20 : 100);
      if (source === "space") view.onKeyUp(space);
      else send(250, 250, "pointerrawupdate", { button:2, buttons:0, pressure:0 });
      if (secondPress) {
        advance(10);
        if (source === "space") view.onKeyDown(space);
        else send(250, 250, "pointerrawupdate", { button:2, buttons:2, pressure:0 });
        if (source === "space") view.onKeyUp(space);
        else send(250, 250, "pointerrawupdate", { button:2, buttons:0, pressure:0 });
        expect(view.panContact).toBeNull();
      } else advance(26);
      send(251, 250, "pointerdown", { button:0, pressure:0 });
      expect(view.drawing).toBe(true); pie.destroy(); view.onWindowBlur();
    }
  });

  test("ordinary Pan measures recontact from its frozen lift point and rejects a different stream without reassigning ownership", () => {
    for (const recontact of ["near", "hover-drift", "replacement"]) for (const held of [false, true]) {
      const { view, pie, send, space, advance } = panContactHarness();
      view.onKeyDown(space); send(200, 200, "pointerdown", { button:0 }); send(250, 250, "pointerrawupdate");
      send(250, 250, "pointerup", { button:0, buttons:0, pressure:0 });
      if (!held) view.onKeyUp(space);
      advance(10); send(260, 250, "pointerrawupdate", { buttons:0, pressure:0 });
      advance(10); send(270, 250, "pointerrawupdate", { buttons:0, pressure:0 });
      advance(10);
      const pointerId = recontact === "replacement" ? 14 : 12;
      send(recontact === "hover-drift" ? 271 : 251, 250, "pointerdown", { pointerId, button:0, pressure:0 });
      if (held) {
        expect(view.panContact?.pointerId ?? 12).toBe(12);
        expect(view.panState?.pointerId).toBe(12);
      } else expect(view.drawing).toBe(recontact !== "near");
      pie.destroy(); view.onWindowBlur();
    }
  });

  test("switching Huion mode drops pending Pan ink and lifted ownership without changing completed ink or a still-down contact", () => {
    for (const huionFix of [false, true]) for (const contact of ["ink", "claimed", "lifted", "down"]) {
      const { view, pie, send, space, advance } = panContactHarness({ huionFix });
      send(200, 200, "pointerdown", { button:0 });
      if (contact !== "down") send(200, 200, "pointerup", { button:0, buttons:0, pressure:0 });
      if (contact === "claimed") {
        advance(50); view.onKeyDown(space); send(200, 200, "pointerrawupdate", { buttons:0, pressure:0 });
      }
      if (contact === "lifted" || contact === "down") {
        view.onKeyDown(space); send(250, 250, "pointerrawupdate"); view.onKeyUp(space);
        if (contact === "lifted") send(250, 250, "pointerup", { button:0, buttons:0, pressure:0 });
      }
      const before = view.getViewData(), entries = [...view.engine.history.entries];
      view.applyDebugSettings({ pieMenu:{ huionFix:!huionFix } });
      expect(view.huionFix).toBe(!huionFix); expect(view.recentPanInk).toBeNull();
      expect(view.alternativeButton.press?.panInk ?? null).toBeNull();
      if (contact === "lifted") expect(view.panContact).toBeNull();
      if (contact === "down") expect(view.panContact.tip).toBe(true);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.entries).toEqual(entries);
      pie.destroy(); view.onWindowBlur();
    }
  });

  test("large-page Pan retraction preserves compiled SVG, VDB owners, highlights and Redo without a page restore or render", () => {
    for (const alternative of [false, true]) for (const source of ["space", "button"]) {
      const { view, pie, send, space, advance } = panContactHarness({ alternative, huionFix: true });
      const { createStroke } = require("../engine/geometry"), document = view.engine.document;
      document.nodes = Array.from({ length:200 }, (_, i) => {
        const stroke = createStroke(Array.from({ length:40 }, (_, j) => ({ x:i % 10 * 80 + j, y:Math.floor(i / 10) * 80 + Math.sin(j) })), { id:`pan-static-${i}` });
        return { id:`pan-node-${i}`, kind:"text", strokes:[stroke], bbox:stroke.bbox };
      });
      document.rebuildIndexesAndGrid(); view.engine.addHighlight([{ x:3000, y:3000 }, { x:3100, y:3000 }]);
      view.engine.addStroke([{ x:5000, y:5000 }], { preserveInk:true }); view.engine.undo(); view.renderAll();
      const before = view.getViewData(), history = view.engine.history.checkpoint(), nodes = document.nodes.slice();
      const owners = new Map(document.grid.owners), paths = new Map(view.strokePaths), fields = new Map(view.renderedNodes);
      const highlights = document.highlights, wetCache = document.wetFieldCache;
      send(1600, 400, "pointerdown", { button:0 });
      send(1600, 400, "pointerup", { button:0, buttons:0, pressure:0 }); advance(50);
      view.renderAll = () => { throw new Error("A retracted dot must keep the saved SVG"); };
      document.restoreState = () => { throw new Error("A retracted dot must not clone and normalize the page"); };
      document.rebuildIndexesAndGrid = () => { throw new Error("A retracted dot must not rebuild stationary VDB"); };
      if (source === "space") view.onKeyDown(space);
      for (const delta of [0, 8, 16, 24, 48]) send(1600 + delta, 400, "pointerrawupdate", { buttons:source === "space" ? 1 : 3 });
      expect(view.panState).not.toBeNull(); expect(view.getViewData()).toBe(before);
      expect(document.highlights).toBe(highlights); expect(document.wetFieldCache).toBe(wetCache);
      expect(view.engine.history.entries).toEqual(history.entries); expect(view.engine.history.index).toBe(history.index);
      for (const node of nodes) {
        expect(document.getNode(node.id)).toBe(node); expect(document.grid.owners.get(node.id)).toBe(owners.get(node.id));
        expect(view.renderedNodes.get(node.id)).toBe(fields.get(node.id));
        for (const stroke of node.strokes) expect(view.strokePaths.get(stroke.id)).toBe(paths.get(stroke.id));
      }
      if (source === "space") view.onKeyUp(space);
      else send(1648, 400, "pointermove", { button:2 });
      pie.destroy(); view.onWindowBlur();
    }
  });

  test("ordinary ink to Pan never walks saved highlight coverage; cancelling a live marker still clears it", () => {
    for (const huionFix of [false, true]) for (const marker of [false, true]) {
      const { view, pie, send, space } = panContactHarness({ huionFix });
      let syncs = 0; view.highlightRenderer = { sync:() => { syncs++; } };
      if (marker) view.penId = "highlighter-pen";
      send(200, 200, "pointerdown", { button:0 }); syncs = 0;
      view.onKeyDown(space);
      expect(view.panState).not.toBeNull(); expect(syncs).toBe(marker ? 1 : 0);
      view.onKeyUp(space); pie.destroy(); view.onWindowBlur();
    }
  });

  test("coalesced directional Pan writes the viewport once and preserves camera, easing and release velocity", () => {
    for (const mode of ["free-dots", "a4-grid"]) for (const scenario of ["interior", "edge", "growth"])
      for (const count of [16, 64]) for (const reversal of [false, true]) for (const rounded of [false, true]) {
      const results = [];
      for (const batched of [false, true]) {
        const { view, event, advance } = zoomHarness(mode); view.setZoom(1.5);
        if (rounded) for (const key of ["scrollLeft", "scrollTop"]) {
          const descriptor = Object.getOwnPropertyDescriptor(view.scrollEl, key);
          Object.defineProperty(view.scrollEl, key, { ...descriptor, set:value => descriptor.set(Math.round(value)) });
        }
        view.setCameraScroll(scenario === "edge" ? 0 : 700, scenario === "growth" ? view.surfaceHeight * view.zoom - 1000 : 800);
        view.spaceHeld = true;
        const pen = (i, type = "pointerrawupdate") => {
          const distance = reversal && i > count / 2 ? count - i : i;
          return { ...event(400 + distance * .5, 300 + (scenario === "growth" ? -1 : 1) * distance, type),
            pointerType:"pen", buttons:1, target:view.svg, timeStamp:i, stopPropagation() {} };
        };
        view.beginAlternativePress("space", pen(0), { panOnly:true });
        let writes = 0;
        const set = view.setCameraScroll.bind(view); view.setCameraScroll = (...args) => { writes++; return set(...args); };
        advance(16);
        if (batched) view.onPointerRawUpdate({ ...pen(count), getCoalescedEvents:() => Array.from({ length:count }, (_, j) => pen(j + 1)) });
        else for (let i = 1; i <= count; i++) {
          view.movePanning(pen(i), { ...pen(i), observedAt:16 - count + i });
        }
        results.push({ point:view.getPoint(pen(count)), origin:{ ...view.canvasOrigin }, ease:view.panState.easeDistance,
          samples:view.panState.samples.map(sample => ({ ...sample })) });
        if (batched && scenario !== "growth") {
          if (mode === "free-dots" && scenario === "edge") expect(writes).toBeLessThanOrEqual(3);
          else expect(writes).toBe(1);
        }
        view.abortActiveStroke();
      }
      expect(results[1]).toEqual(results[0]);
    }
  });

  test("Space pauses recognition before any pointer packet and resumes after release or blur", async () => {
    for (const finish of ["release", "blur"]) {
      const { view, space, pie } = panContactHarness();
      view.engine.addStroke([{ x:20, y:30 }, { x:60, y:30 }], { preserveInk:true });
      let resolve, runs = 0, cancelled = 0, resumed = 0;
      view.plugin.getPluginDirectory = () => "plugin";
      view.backgroundEngine = { run:() => { runs++; return new Promise(done => { resolve = done; }); }, cancel:() => { cancelled++; } };
      const pending = view.runBackground("preview"); view.startTimer = () => { resumed++; };
      view.onKeyDown(space);
      resolve({ changed:1, stale:true }); expect(await pending).toBeNull(); expect(cancelled).toBeGreaterThan(0);
      await view.prepareVdbPreview(); await view.compileAndSave(); expect(view.runBackground("preview")).toBeNull();
      expect(await view.runFallback("compile")).toBeNull(); expect(runs).toBe(1); expect(resumed).toBe(0);
      if (finish === "release") view.onKeyUp(space); else view.onWindowBlur();
      expect(resumed).toBe(1); pie.destroy();
    }
  });

  test("a Pan edge defers an already-applied compile render until navigation ends", async () => {
    for (const direct of [false, true]) {
      const { view, send, space, pie, tick } = panContactHarness();
      view.engine.addStroke([{ x:20, y:30 }, { x:60, y:30 }], { preserveInk:true }); view.renderAll();
      view.runBackground = () => Promise.resolve({ compiled:true });
      view.engine.applyBackgroundResult = () => { view.engine.compileWetStrokes(); return true; };
      const pending = view.compileAndSave(); await Promise.resolve();
      expect(view.pendingCompileRender).toBe(view.engine.document);
      send(400, 400, "pointerdown", { button:0 });
      let renders = 0; const render = view.renderAll.bind(view); view.renderAll = () => { renders++; return render(); };
      if (direct) view.startPanning({ ...view.activePointerSample, buttons:3, preventDefault() {}, stopPropagation() {} }, "button");
      else view.onKeyDown(space);
      await pending; expect(renders).toBe(0); expect(view.pendingCompileRender).toBe(view.engine.document);
      view.stopPanning(false); view.spaceHeld = false;
      const prototype = Object.getPrototypeOf(view);
      for (const key of ["timerEl", "timerRing", "timerText"]) view[key] = new Element();
      view.startTimer = prototype.startTimer.bind(view); view.startTimer(); tick();
      expect(renders).toBe(1); expect(view.pendingCompileRender).toBeNull();
      prototype.cancelTimer.call(view); pie.destroy(); view.onWindowBlur();
    }
  });

  test("a cancelled cooperative save stays dirty during Pan and is rescheduled after native release", async () => {
    for (const alternative of [false, true]) {
      const { view, send, pie, advance } = panContactHarness({ alternative });
      view.file = {}; view.engine.document.addWetStroke(view.engine.document.createStroke(
        Array.from({ length:6000 }, (_, i) => ({ x:i, y:100 + Math.sin(i), t:i }))));
      let writes = 0, steps = 0, serializing = false;
      view.save = async () => { writes++; view.getViewData(); };
      const document = view.engine.document, serialize = document.serializeSteps.bind(document);
      document.serializeSteps = function* () {
        serializing = true;
        while (steps++ < 3) { const deadline = performance.now() + 5; while (performance.now() < deadline) {} yield; }
        return yield* serialize();
      };
      view.markDirty(); const pending = view.saveNow(); expect(serializing).toBe(true);
      send(400, 400, "pointerdown", { button:2, buttons:2 });
      await pending;
      expect(writes).toBe(0); expect(view.dirty).toBe(true); expect(view.saveTask).toBeNull();
      let resumed = 0; view.startTimer = () => { resumed++; };
      advance(200); send(400, 400, "pointermove", { button:2, buttons:0, pressure:0 });
      expect(resumed).toBe(1); expect(view.panState).toBeNull();
      document.serializeSteps = serialize; await view.saveNow();
      expect(writes).toBe(1); expect(view.dirty).toBe(false);
      pie.destroy(); view.onWindowBlur();
    }
  });

  test("Pan discards its just-finished ink even with delayed Space and a reassigned pen ID, preserving Redo", () => {
    for (const trace of [
      {start:[300,300],end:[301,300],pan:[303,302],delay:40,id:1,nextId:1},
      {start:[300,300],end:[300,302],pan:[302,301],delay:60,id:1,nextId:2},
      {start:[300,300],end:[420,300],pan:[422,300],delay:50,id:1,nextId:2,completed:true}
    ]) for (const alternative of [false, true]) for (const source of ["space", "button"]) {
      const { view, pie, send, space, advance } = panContactHarness({ alternative, huionFix: true });
      view.engine.addStroke([{ x: 20, y: 20 }, { x: 30, y: 35 }], { preserveInk: true });
      view.engine.addStroke([{ x: 70, y: 20 }, { x: 80, y: 35 }], { preserveInk: true }); view.engine.undo();
      const before = view.getViewData(), entries = [...view.engine.history.entries], index = view.engine.history.index;
      send(...trace.start, "pointerdown", { button: 0, pointerId: trace.id, pressure: .01 });
      send(...trace.end, "pointermove", { pointerId: trace.id });
      advance(128); send(...trace.end, "pointerup", { button: 0, buttons: 0, pressure: 0, pointerId: trace.id });
      advance(trace.delay);
      if (source === "space") view.onKeyDown(space);
      send(...trace.pan, "pointerrawupdate", { pointerId: trace.nextId, button: source === "button" ? 2 : -1, buttons: source === "button" ? 3 : 1 });
      send(...trace.pan, "pointerdown", { pointerId: trace.nextId, button: source === "button" ? 2 : 0, buttons: source === "button" ? 3 : 1 });
      for (const delta of [8, 16, 24, 40]) send(trace.pan[0] + delta, trace.pan[1] + delta, "pointerrawupdate", { pointerId: trace.nextId, buttons: source === "button" ? 3 : 1 });
      expect(view.panState).not.toBeNull(); expect(view.drawing).toBe(false);
      expect(view.getViewData()).toBe(before); expect(view.dirty).toBe(false);
      expect(view.engine.history.entries).toEqual(entries); expect(view.engine.history.index).toBe(index);
      expect(view.engine.canRedo()).toBe(true);
      if (source === "space") view.onKeyUp(space);
      else send(trace.pan[0] + 40, trace.pan[1] + 40, "pointermove", { button: 2 });
      pie.destroy(); view.onWindowBlur();
    }
  });

  test("Pan never rolls back independent ink after a distant contact, long lift, intervening edit or Undo", () => {
    for (const reason of ["distance", "expired", "new-contact", "edit", "undo", "hover"]) {
      const { view, pie, send, space, advance } = panContactHarness({ huionFix: true });
      send(200, 200, "pointerdown", { button: 0 }); send(210, 210);
      send(210, 210, "pointerup", { button: 0, buttons: 0, pressure: 0 });
      if (reason === "expired") advance(600); else advance(50);
      if (reason === "edit") view.engine.addStroke([{ x: 20, y: 20 }, { x: 30, y: 35 }], { preserveInk: true });
      if (reason === "undo") view.engine.undo();
      if (reason === "new-contact") {
        send(500, 500, "pointerdown", { button: 0 }); send(500, 500, "pointercancel");
      }
      const before = view.getViewData(), history = [...view.engine.history.entries], index = view.engine.history.index;
      view.onKeyDown(space);
      send(reason === "distance" ? 600 : 210, 210, "pointerrawupdate", reason === "hover" ? { buttons: 0, pressure: 0 } : {});
      expect(view.getViewData()).toBe(before); expect(view.engine.history.entries).toEqual(history); expect(view.engine.history.index).toBe(index);
      view.onKeyUp(space); pie.destroy(); view.onWindowBlur();
    }
  });

  test("three hover-only Pans retract their initial dots using the button-edge position, preserving Redo", () => {
    for (const trace of [
      ...[30,50,70].map((delay,i)=>({start:[300,300],end:[300+i,301],duration:120,delay,
        edge:[302,302],pan:[[310,310],[330,330],[350,350]]}))
    ]) for (const alternative of [false, true]) for (const source of ["space", "button", "mixed"])
      for (const stream of ["pointermove", "pointerrawupdate"]) {
      const { view, pie, send, space, advance } = panContactHarness({ alternative, huionFix: true });
      view.engine.addStroke([{ x: 20, y: 20 }, { x: 30, y: 35 }], { preserveInk: true });
      view.engine.addStroke([{ x: 70, y: 20 }, { x: 80, y: 35 }], { preserveInk: true }); view.engine.undo();
      const before = view.getViewData(), entries = [...view.engine.history.entries], index = view.engine.history.index;
      send(...trace.start, "pointerdown", { button: 0, pressure: .02 }); advance(trace.duration);
      send(...trace.end, "pointerup", { button: 0, buttons: 0, pressure: 0 });
      advance(trace.delay - 2);
      const edge = send(...trace.edge, stream, { buttons: 0, pressure: 0 });
      if (stream === "pointerrawupdate") {
        advance(1); send(...trace.end, "pointermove", { buttons: 0, pressure: 0, timeStamp: edge.timeStamp + .1 });
      }
      advance(2);
      if (source !== "button") view.onKeyDown(space);
      if (source !== "space") send(...trace.edge, stream, { button: 2, buttons: 2, pressure: 0 });
      for (const point of trace.pan) {
        advance(20); send(...point, stream, { buttons: source === "space" ? 0 : 2, pressure: 0 });
      }
      expect(view.panState).not.toBeNull(); expect(view.drawing).toBe(false); expect(pie.isActive).toBe(false);
      if (source !== "button") view.onKeyUp(space);
      if (source !== "space") send(...trace.pan.at(-1), stream, { button: 2, buttons: 0, pressure: 0 });
      expect(view.getViewData()).toBe(before); expect(view.dirty).toBe(false);
      expect(view.engine.history.entries).toEqual(entries); expect(view.engine.history.index).toBe(index);
      expect(view.engine.canRedo()).toBe(true); pie.destroy(); view.onWindowBlur();
    }
  });

  test("hover-only Pan claims ink at the button edge even when movement starts much later", () => {
    for (const alternative of [false, true]) for (const source of ["space", "button"]) {
      const { view, pie, send, space, advance } = panContactHarness({ alternative, huionFix: true });
      const before = view.getViewData();
      send(200, 200, "pointerdown", { button: 0 }); advance(20);
      send(201, 200, "pointerup", { button: 0, buttons: 0, pressure: 0 });
      const ink = view.getViewData(); advance(50);
      send(202, 201, "pointerrawupdate", { button: source === "button" ? 2 : -1, buttons: source === "button" ? 2 : 0, pressure: 0 });
      if (source === "space") view.onKeyDown(space);
      advance(1500); expect(view.getViewData()).toBe(ink);
      for (const x of [208, 214, 220, 250]) send(x, 201, "pointerrawupdate", { buttons: source === "button" ? 2 : 0, pressure: 0 });
      expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(0);
      if (source === "space") view.onKeyUp(space);
      else send(250, 201, "pointerrawupdate", { button: 2, buttons: 0, pressure: 0 });
      pie.destroy(); view.onWindowBlur();
    }
  });

  test("hover button taps, tremor, unrelated pen streams and distant or expired edges preserve finished ink", () => {
    for (const alternative of [false, true]) for (const reason of ["tap", "tremor", "distance", "expired", "other-pen", "switched-pen", "after-release", "edit", "undo"]) {
      const { view, pie, send, space, advance } = panContactHarness({ alternative, huionFix: true });
      send(200, 200, "pointerdown", { button: 0 });
      send(202, 200, "pointerup", { button: 0, buttons: 0, pressure: 0 });
      advance(reason === "expired" ? 600 : 50);
      const x = reason === "distance" ? 500 : 202;
      let pointerId = reason === "other-pen" ? 14 : 12;
      send(x, 200, "pointerrawupdate", { pointerId, buttons: 0, pressure: 0 }); view.onKeyDown(space);
      if (reason === "after-release") { view.onKeyUp(space); advance(500); view.onKeyDown(space); }
      if (reason === "switched-pen") pointerId = 14;
      if (reason === "edit") view.engine.addStroke([{ x: 20, y: 20 }, { x: 30, y: 35 }], { preserveInk: true });
      if (reason === "undo") { view.engine.undo(); view.engine.redo(); }
      const ink = view.getViewData(), entries = [...view.engine.history.entries];
      for (const delta of reason === "tap" ? [] : reason === "tremor" ? [1, -1, 1, -1, 0] : [8, 16, 24, 48]) {
        send(x + delta, 200, "pointerrawupdate", { pointerId, buttons: 0, pressure: 0 });
      }
      view.onKeyUp(space);
      expect(view.getViewData()).toBe(ink); expect(view.engine.history.entries).toEqual(entries);
      expect(view.engine.history.undoCount).toBe(reason === "edit" ? 2 : 1); pie.destroy(); view.onWindowBlur();
    }
  });

  test("a native hover button release cannot retract ink using a divergent release coordinate", () => {
    for (const alternative of [false, true]) {
      const { view, pie, send, advance } = panContactHarness({ alternative, huionFix: true });
      send(200, 200, "pointerdown", { button: 0 });
      send(201, 200, "pointerup", { button: 0, buttons: 0, pressure: 0 }); advance(50);
      const ink = view.getViewData(), entries = [...view.engine.history.entries];
      send(201, 200, "pointerrawupdate", { button: 2, buttons: 2, pressure: 0 });
      send(202, 200, "pointerrawupdate", { buttons: 2, pressure: 0 });
      send(500, 500, "pointerrawupdate", { button: 2, buttons: 0, pressure: 0 });
      expect(view.getViewData()).toBe(ink); expect(view.engine.history.entries).toEqual(entries);
      expect(view.panState).toBeNull(); pie.destroy(); view.onWindowBlur();
    }
  });

  test("hover Pan associates ink with the cursor's raw button-edge position instead of a stale regular copy", () => {
    for (const alternative of [false, true]) for (const near of [false, true]) for (const source of ["space", "button"]) {
      const { view, pie, space, advance } = panContactHarness({ alternative, huionFix: true });
      const c = cursorHarness({ isPanning: e => Boolean(view.panState) || view.isPanPointer(e) });
      view.canvasCursor = c.cursor;
      const wait = ms => { advance(ms); c.advance(ms); };
      const emit = (type, x, y, extra = {}) => {
        const e = c.send(type, x, y, { pointerId: 12, button: -1, ...extra }); e.target = view.svg;
        if (type === "pointerdown") view.onPointerDown(e);
        else if (type === "pointerrawupdate") view.onPointerRawUpdate(e);
        else if (type === "pointermove") view.onPointerMove(e);
        else view.onPointerEnd(e);
      };
      const before = view.getViewData();
      emit("pointerdown", 200, 200, { button: 0, buttons: 1, pressure: .02 }); wait(20);
      emit("pointerup", 201, 200, { button: 0 }); wait(50);
      const ink = view.getViewData(), edge = near ? 220 : 400;
      emit("pointerrawupdate", edge, edge); wait(1); emit("pointermove", 201, 200);
      expect(c.cursor.target).toEqual({ x: edge, y: edge });
      if (source === "space") view.onKeyDown(space);
      else emit("pointermove", 201, 200, { button: 2, buttons: 2 });
      for (const delta of [10, 20, 30, 50]) { wait(20); emit("pointerrawupdate", edge + delta, edge + delta, { buttons: source === "button" ? 2 : 0 }); }
      if (source === "space") view.onKeyUp(space);
      else emit("pointerrawupdate", edge + 50, edge + 50, { button: 2 });
      expect(view.getViewData()).toBe(near ? before : ink); expect(view.engine.history.undoCount).toBe(near ? 0 : 1);
      c.cursor.destroy(); pie.destroy(); view.onWindowBlur();
    }
  });

  test("a delayed directional Pan retracts only ink claimed at its button edge, while an alternative tap preserves it", () => {
    for (const pan of [false, true]) for (const source of ["space", "button"]) {
      const { view, pie, send, space, advance } = panContactHarness({ alternative: true, huionFix: true });
      const before = view.getViewData();
      send(200, 200, "pointerdown", { button: 0 }); send(205, 205);
      send(205, 205, "pointerup", { button: 0, buttons: 0, pressure: 0 });
      const ink = view.getViewData(); advance(50);
      if (source === "space") view.onKeyDown(space);
      send(205, 205, "pointerrawupdate", { button: source === "button" ? 2 : -1, buttons: source === "button" ? 3 : 1 });
      advance(1500); expect(view.getViewData()).toBe(ink);
      if (pan) for (const delta of [6, 12, 18, 24]) send(205 + delta, 205 + delta, "pointerrawupdate", { buttons: source === "button" ? 3 : 1 });
      if (source === "space") view.onKeyUp(space);
      else send(229, 229, "pointerup", { button: 2, buttons: 1, pressure: .1, ...(pan ? {} : { clientX: 205, clientY: 205 }) });
      expect(view.getViewData()).toBe(pan ? before : ink);
      expect(view.engine.history.undoCount).toBe(pan ? 0 : 1); pie.destroy(); view.onWindowBlur();
    }
  });

  test("Pan release recontact stays ink-free and cannot arm Pie until a real lift", () => {
    for (const source of ["space", "button", "mixed"]) for (const stream of ["pointermove", "pointerrawupdate"])
      for (const upFirst of [false, true]) for (const reassign of [false, true]) {
      const { view, pie, send, space, advance, tick } = panContactHarness({ huionFix: true });
      const before = view.getViewData(), buttons = source === "space" ? 1 : 3;
      if (source !== "button") view.onKeyDown(space);
      send(200, 200, "pointerdown", { button: source === "button" ? 2 : 0, buttons });
      send(250, 250, stream, { buttons }); expect(view.panState).not.toBeNull();
      const up = () => send(250, 250, "pointerup", { button: 0, buttons: 0, pressure: 0 });
      if (upFirst) up();
      if (source !== "button") view.onKeyUp(space);
      else send(250, 250, stream, { button: 2, buttons: upFirst ? 0 : 1, pressure: upFirst ? 0 : .2 });
      if (!upFirst) up();
      advance(8); send(250, 250, "lostpointercapture", { buttons: 0, pressure: 0 });
      const pointerId = reassign ? 14 : 12;
      advance(25); send(251, 250, "pointerdown", { pointerId, button: 0, pressure: .3 });
      for (let i = 0; i < 12; i++) { send(251, 250, stream, { pointerId, pressure: i % 2 ? 0 : 1 }); advance(500); tick(); }
      expect(view.panState).toBeNull(); expect(view.drawing).toBe(false); expect(pie.isActive).toBe(false);
      expect(view.getViewData()).toBe(before); expect(view.engine.history.entries).toHaveLength(0); expect(view.dirty).toBe(false);
      send(251, 250, "pointerup", { pointerId, button: 0, buttons: 0, pressure: 0 }); advance(200);
      send(300, 300, "pointerdown", { pointerId, button: 0, pressure: 1 }); advance(0); tick(1); tick(50);
      expect(pie.isOpen).toBe(true); view.abortActiveStroke(); pie.destroy();
    }
  });

  test("Pan keeps its still-down contact after button release, and cancellation or confirmed hover restores ordinary ink", () => {
    for (const huionFix of [false, true]) for (const finish of ["lift", "hover", "cancel", "blur", "escape", "abort", "range"]) {
      const { view, pie, send, space, tick, advance } = panContactHarness({ huionFix });
      view.onKeyDown(space); send(200, 200, "pointerdown", { button: 0 }); send(250, 250); view.onKeyUp(space);
      send(250, 250, "pointerrawupdate", { pressure: 1 }); tick(1000);
      expect(pie.isActive).toBe(false); expect(view.drawing).toBe(false);
      if (finish === "blur") view.onWindowBlur();
      else if (finish === "escape") view.onKeyDown({ code: "Escape", preventDefault() {}, stopPropagation() {} });
      else if (finish === "abort") view.abortActiveStroke();
      else if (finish === "range") send(250, 250, "pointerout", { relatedTarget: null, buttons: 0, pressure: 0 });
      else if (finish === "cancel") send(250, 250, "pointercancel", { buttons: 0, pressure: 0 });
      else if (finish === "hover") { send(250, 250, "pointerrawupdate", { buttons: 0, pressure: 0 }); advance(200); }
      else send(250, 250, "pointerup", { button: 0, buttons: 0, pressure: 0 });
      advance(200); send(300, 300, "pointerdown", { button: 0 }); send(320, 310);
      send(320, 310, "pointerup", { button: 0, buttons: 0, pressure: 0 });
      expect(view.engine.getContentStrokes(), finish).toHaveLength(1); expect(view.drawing).toBe(false); pie.destroy();
    }
  });

  test("raw Pan recontact cannot be ended by a stale hover copy or capture-loss packet", () => {
    const { view, pie, send, space, advance, tick } = panContactHarness({ huionFix: true });
    view.onKeyDown(space); send(200, 200, "pointerdown", { button: 0 }); send(250, 250, "pointerrawupdate");
    view.onKeyUp(space); send(250, 250, "pointerup", { buttons: 0, pressure: 0 });
    advance(10); const raw = send(250, 250, "pointerrawupdate", { pressure: 0 });
    send(250, 250, "pointermove", { buttons: 0, pressure: 0, timeStamp: raw.timeStamp - 1 });
    send(250, 250, "lostpointercapture", { buttons: 0, pressure: 0 });
    advance(300); send(250, 250, "pointerdown", { button: 0, pressure: 1 }); advance(0); tick(16); tick(32);
    expect(pie.isActive).toBe(false); expect(view.drawing).toBe(false); expect(view.engine.getContentStrokes()).toHaveLength(0);
    view.abortActiveStroke(); pie.destroy();
  });

  test("Pan spans internal pointerout and gives hover-only button release a fresh recontact window", () => {
    const { view, pie, send, space, advance, tick } = panContactHarness({ huionFix: true });
    const before = view.getViewData();
    send(550, 430, "pointerdown", { button: 0, pressure: 0.02 }); advance(126);
    send(550, 430, "pointerup", { button: 0, buttons: 0, pressure: 0 }); advance(41);
    view.onKeyDown(space); advance(38);
    send(550, 430, "pointerrawupdate", { buttons: 0, pressure: 0 }); advance(5);
    send(550, 430, "lostpointercapture", { buttons: 0, pressure: 0 });
    send(550, 430, "pointerout", { relatedTarget: view.svg, buttons: 0, pressure: 0 }); advance(1);
    send(550, 430, "pointerdown", { button: 0, pressure: 0.02 });
    expect(view.getViewData()).toBe(before);
    send(350, 210, "pointerrawupdate");
    send(350, 210, "pointerup", { button: 0, buttons: 0, pressure: 0 }); advance(34);
    view.onKeyUp(space); advance(8);
    send(330, 190, "pointerdown", { button: 0, pressure: 0.06 });
    send(328, 188, "pointerout", { relatedTarget: view.svg });
    advance(300); tick(); expect(view.drawing).toBe(false); expect(pie.isActive).toBe(false);
    send(764, 188, "pointerup", { button: 0, buttons: 0, pressure: 0 }); advance(500);
    // Pan entirely in hover; the first tip
    // contact is only 8 ms after key-up, so the release still owns that packet.
    view.onKeyDown(space); send(480, 450, "pointerrawupdate", { buttons: 0, pressure: 0 }); advance(500);
    send(360, 230, "pointerrawupdate", { buttons: 0, pressure: 0 }); view.onKeyUp(space); advance(8);
    send(360, 228, "pointerdown", { button: 0, pressure: 0.07 });
    send(360, 225, "pointerrawupdate", { pressure: 1 }); advance(500); tick();
    expect(view.drawing).toBe(false); expect(pie.isActive).toBe(false);
    expect(view.getViewData()).toBe(before); expect(view.engine.history.undoCount).toBe(0);
    view.abortActiveStroke(); pie.destroy();
  });

  test("pen dragging and its cursor share raw motion instead of jumping to newer pointermove endpoints", () => {
    for(const mode of ["button","space"]){
      const {view}=zoomHarness("free-dots");view.scrollEl.scrollTop=800;view.scrollEl.scrollLeft=1200;
      const {cursor,send,advance,frames}=cursorHarness({isPanning:e=>Boolean(view.panState)||view.isPanPointer(e)});
      view.canvasCursor=cursor;
      const emit=(type,x,y,extra={})=>{
        const event=send(type,x,y,{button:-1,...extra});
        if(type==="pointerrawupdate")view.onPointerRawUpdate(event);
        else if(type==="pointerdown")view.onPointerDown(event);
        else if(type==="pointermove")view.onPointerMove(event);
      };
      emit("pointerrawupdate",400,300);advance(8);emit("pointerrawupdate",410,310);
      const top=view.scrollEl.scrollTop,left=view.scrollEl.scrollLeft;
      if(mode==="space")view.onKeyDown({code:"Space",preventDefault(){},stopPropagation(){}});
      else { advance(1);emit("pointerdown",430,330,{button:2,buttons:2}); }
      // A queued regular move may have a NEWER timestamp and different endpoint
      // than raw input. A timestamp-only stale-event check doesn't reject it.
      advance(1);emit("pointermove",435,335,{buttons:mode==="button"?2:0});
      expect(cursor.position).toEqual({x:410,y:310});
      expect(view.scrollEl.scrollTop).toBe(top);expect(view.scrollEl.scrollLeft).toBe(left);
      advance(6);emit("pointerrawupdate",415,315,{buttons:mode==="button"?2:0});
      expect(cursor.position).toEqual({x:415,y:315});
      expect(view.scrollEl.scrollTop).toBe(top-5);expect(view.scrollEl.scrollLeft).toBe(left-5);
      advance(1);emit("pointermove",440,340,{buttons:mode==="button"?2:0});
      expect(cursor.position).toEqual({x:415,y:315});
      expect(view.scrollEl.scrollTop).toBe(top-5);expect(view.scrollEl.scrollLeft).toBe(left-5);
      advance(7);emit("pointerrawupdate",420,320,{buttons:mode==="button"?2:0});
      expect(cursor.position).toEqual({x:420,y:320});expect(frames.size).toBe(0);
      expect(view.scrollEl.scrollTop).toBe(top-10);expect(view.scrollEl.scrollLeft).toBe(left-10);
      view.abortActiveStroke();cursor.destroy();
    }
  });

  test("dragging falls back when raw motion stops and reanchors once when raw motion resumes", () => {
    for(const pointerType of ["pen","mouse"]){
      const {view}=zoomHarness("free-dots");view.scrollEl.scrollTop=800;view.scrollEl.scrollLeft=1200;
      const {cursor,send,advance,frames}=cursorHarness({isPanning:e=>Boolean(view.panState)||view.isPanPointer(e)});
      view.canvasCursor=cursor;
      const emit=(type,x,y,extra={})=>{
        const event=send(type,x,y,{pointerType,button:-1,buttons:2,...extra});
        if(type==="pointerrawupdate")view.onPointerRawUpdate(event);
        else if(type==="pointerdown")view.onPointerDown(event);
        else view.onPointerMove(event);
      };
      send("pointerrawupdate",400,300,{pointerType});
      advance(8);emit("pointerdown",430,330,{button:2});
      const top=view.scrollEl.scrollTop,left=view.scrollEl.scrollLeft;
      advance(8);emit("pointerrawupdate",411,311,{getCoalescedEvents:()=>[
        {clientX:405,clientY:305,timeStamp:14},{clientX:410,clientY:310,timeStamp:15}
      ]});
      expect(cursor.position).toEqual({x:410,y:310});
      expect(view.scrollEl.scrollTop).toBe(top-10);expect(view.scrollEl.scrollLeft).toBe(left-10);
      advance(80);emit("pointermove",420,320);
      expect(cursor.position).toEqual({x:420,y:320});
      expect(view.scrollEl.scrollTop).toBe(top-20);expect(view.scrollEl.scrollLeft).toBe(left-20);
      advance(8);emit("pointerrawupdate",415,315); // Source change establishes a new baseline.
      expect(view.scrollEl.scrollTop).toBe(top-20);expect(view.scrollEl.scrollLeft).toBe(left-20);
      advance(8);emit("pointerrawupdate",420,320);
      expect(cursor.position).toEqual({x:420,y:320});expect(frames.size).toBe(0);
      expect(view.scrollEl.scrollTop).toBe(top-25);expect(view.scrollEl.scrollLeft).toBe(left-25);
      advance(1);emit("pointerrawupdate",420,320,{buttons:0});
      expect(view.panState).toBeNull();
      view.abortActiveStroke();cursor.destroy();
    }
  });

  test("switching moving ink to pan anchors to the newest raw packet and keeps the cursor continuous", () => {
    for(const mode of ["button","space"]){
      const {view,event}=zoomHarness("free-dots");view.scrollEl.scrollTop=800;view.scrollEl.scrollLeft=1200;
      const {cursor,send,advance,tick,frames}=cursorHarness({isPanning:e=>Boolean(view.panState)||view.isPanPointer(e)});
      view.canvasCursor=cursor;
      view.onPointerDown({...event(100,100,"pointerdown"),pointerId:11,pointerType:"pen",buttons:1});
      send("pointermove",100,100);advance(120);send("pointerrawupdate",500,300);tick(20);
      const position={...cursor.position}, recovery=cursor.recovery;
      // This frame's movement has already updated the cursor; the mode-change
      // packet or last ink sample can still carry coordinates from a frame ago.
      if(mode==="button")view.onPointerMove(send("pointermove",490,290,{button:2,buttons:3,pressure:.1}));
      else view.onKeyDown({code:"Space",preventDefault(){},stopPropagation(){}});
      expect(view.panState.x).toBe(500);expect(view.panState.y).toBe(300);
      expect(view.drawing).toBe(false);expect(cursor.recovery).toBe(recovery);
      expect(cursor.position).toEqual(position);expect(frames.size).toBe(1);
      const top=view.scrollEl.scrollTop,left=view.scrollEl.scrollLeft;
      view.onPointerMove({...event(490,290),pointerType:"pen",pointerId:11,button:-1,buttons:3,timeStamp:119,stopPropagation(){}});
      expect(view.scrollEl.scrollTop).toBe(top);expect(view.scrollEl.scrollLeft).toBe(left);
      advance(8);view.onPointerRawUpdate(send("pointerrawupdate",510,310,{button:-1,buttons:3,pressure:.1}));
      expect(view.scrollEl.scrollTop).toBe(top-10);expect(view.scrollEl.scrollLeft).toBe(left-10);
      expect(cursor.recovery).toBe(recovery);tick(52);
      expect(cursor.position).toEqual({x:510,y:310});expect(frames.size).toBe(0);
      expect(view.engine.getContentStrokes()).toHaveLength(0);
      view.abortActiveStroke();cursor.destroy();
    }
  });

  test("opt-in pen diagnostics captures event and capture state, filters other views and removes listeners", () => {
    const {captureInputDiagnostics}=require("../src/input-diagnostics");
    const {view}=harness(),listeners=new Map(),timers=new Map(),reports=[];
    let now=0;
    const document={addEventListener:(type,handler,capture)=>{expect(capture).toBe(true);listeners.set(type,handler);},
      removeEventListener:(type,handler,capture)=>{expect(capture).toBe(true);expect(listeners.get(type)).toBe(handler);listeners.delete(type);}};
    const window={...document,performance:{now:()=>now},navigator:{userAgent:"Windows test"},
      setTimeout:(fn,delay)=>{expect(delay).toBe(15000);timers.set(1,fn);return 1;},clearTimeout:id=>timers.delete(id)};
    document.defaultView=window;view.svg.ownerDocument=document;view.scrollEl.appendChild(view.svg);
    view.scrollEl.scrollTop=800;
    const child=view.svg.appendChild(new Element()),outside=new Element();
    const trace=captureInputDiagnostics(view,report=>reports.push(report));
    const send=(type,extra={})=>listeners.get(type)({type,target:child,pointerId:7,pointerType:"pen",isPrimary:true,
      button:-1,buttons:2,clientX:400,clientY:300,pressure:.5,cancelable:true,defaultPrevented:false,...extra});
    send("pointermove",{target:outside});
    send("pointerdown",{button:2});
    view.panState={pointerId:7,captureTarget:view.svg};view.svg.setPointerCapture(7);
    for(let i=0;i<10;i++){now=i;send("pointerrawupdate");}
    now=25;send("pointerrawupdate",{target:outside});
    send("pointerrawupdate",{buttons:0}); // Button transitions must not be throttled.
    trace.stop();trace.stop();
    expect(listeners.size).toBe(0);expect(timers.size).toBe(0);expect(reports).toHaveLength(1);
    const report=reports[0];expect(report.userAgent).toBe("Windows test");expect(report.events).toHaveLength(4);
    expect(report.events[0]).toMatchObject({type:"pointerdown",target:"canvas-child",button:2,panPointerId:null});
    expect(report.events[1]).toMatchObject({type:"pointerrawupdate",pointerId:7,panPointerId:7,panTarget:"svg",svgCapture:true,scrollTop:800});
    expect(report.events[2].target).toBe("outside");expect(report.events[3].buttons).toBe(0);
    expect(view.engine.getContentStrokes()).toHaveLength(0);expect(view.dirty).toBe(false);
    captureInputDiagnostics(view,report=>reports.push(report));timers.get(1)();
    expect(reports).toHaveLength(2);expect(listeners.size).toBe(0);
    captureInputDiagnostics(view,report=>reports.push(report)).stop(false);
    expect(reports.at(-1)).toBeNull();expect(listeners.size).toBe(0);expect(timers.size).toBe(0);
  });

  test("diagnostics includes Space on the active canvas without recording other keys", () => {
    const {captureInputDiagnostics}=require("../src/input-diagnostics");
    const {view}=zoomHarness(),listeners=new Map(),windowListeners=new Map();let report;
    const document={addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:type=>listeners.delete(type)};
    document.defaultView={addEventListener:(type,fn)=>windowListeners.set(type,fn),removeEventListener:type=>windowListeners.delete(type),
      performance:{now:()=>0},navigator:{userAgent:"test"},setTimeout:()=>1,clearTimeout(){}};
    view.svg.ownerDocument=document;
    const trace=captureInputDiagnostics(view,value=>{report=value;});
    expect(listeners.has("keydown")).toBe(false);expect(windowListeners.has("keydown")).toBe(true);
    const send=(type,code,key)=>windowListeners.get(type)({type,target:new Element(),code,key,defaultPrevented:true});
    view.pressMode="pie";view.pieMenu={stateName:"open",section:"tools",pendingRelease:{},sectionButton:{spaceDown:true}};
    send("keydown","KeyA","a");send("keyup","KeyA","a");
    send("keydown","Space"," ");view.spaceHeld=true;send("keyup","Space"," ");
    view.app.workspace.activeLeaf={};send("keydown","Space"," ");
    trace.stop();expect(report.events).toHaveLength(2);
    expect(report.version).toBe(2);expect(listeners.size).toBe(0);expect(windowListeners.size).toBe(0);
    expect(report.events[0]).toMatchObject({type:"keydown",spaceKey:"keydown",spaceHeld:false,defaultPrevented:true,
      pressMode:"pie",pieState:"open",pieSection:"tools",pieReleasePending:true,pieSpaceDown:true,pieBarrelDown:false});
    expect(report.events[1]).toMatchObject({type:"keyup",spaceKey:"keyup",spaceHeld:true});
    expect(report.events.every(event=>!("key" in event))).toBe(true);
  });

  test("Space plus pen contact or left mouse drag pans without requiring a right-button event", () => {
    for(const mode of ["a4-grid","free-dots"])for(const zoom of [.5,1,2])for(const pointerType of ["pen","mouse"]){
      const {view,event}=zoomHarness(mode);view.setZoom(zoom);view.setSurfaceHeight(12000);
      view.scrollEl.scrollTop=2192;if(mode==="free-dots")view.scrollEl.scrollLeft=1200;
      const original=view.engine.addStroke([{x:20,y:20},{x:30,y:35}],{preserveInk:true});
      const points=original.points,history=view.engine.history.entries.length,data=view.getViewData();
      let calibration=0,cancelled=0;
      view.plugin.needsSymbolCalibration=()=>true;view.plugin.openSymbolRecorder=()=>{calibration++;};
      view.cancelTimer=()=>{cancelled++;};
      const space={code:"Space",key:" ",preventDefault(){},stopPropagation(){}};
      view.onKeyDown(space);
      const pen=(x,y,type,extra={})=>({...event(x,y,type),target:view.svg,pointerType,pointerId:11,
        button:-1,buttons:0,pressure:0,stopPropagation(){},...extra});
      if(pointerType==="mouse"){
        view.onPointerMove(pen(400,300,"pointermove"));expect(view.panState).toBeNull();
      }
      view.svg.setPointerCapture(11); // Implicit capture at actual Ink tip-down.
      view.onPointerDown(pen(400,300,"pointerdown",{button:0,buttons:1,pressure: 0.0}));
      expect(view.panState.mode).toBe("space");expect(view.panState.captureTarget).toBe(view.svg);
      const left=view.scrollEl.scrollLeft,top=view.scrollEl.scrollTop;
      view.onPointerMove(pen(430,350,"pointermove",{buttons:1,pressure: 0.07}));
      expect(view.scrollEl.scrollTop).toBe(top-50);
      expect(view.scrollEl.scrollLeft).toBe(mode==="free-dots"||zoom===2?left-30:0);
      view.onKeyUp(space);
      expect(view.panState).toBeNull();expect(view.spaceHeld).toBe(false);expect(view.svg.hasPointerCapture(11)).toBe(false);
      view.onPointerMove(pen(460,380,"pointermove",{buttons:1,pressure:.1}));
      view.onPointerEnd(pen(460,380,"pointerup",{button:0}));
      expect(view.engine.getContentStrokes()).toEqual([original]);expect(original.points).toBe(points);
      expect(view.engine.history.entries).toHaveLength(history);expect(view.getViewData()).toBe(data);
      expect(view.dirty).toBe(false);expect(calibration).toBe(0);expect(cancelled).toBe(0);
    }
  });

  test("Space pressed during pen ink immediately switches to pan and preserves atomic history", () => {
    const {view,event,tick,advance}=zoomHarness();view.engine.configure({scratchErase:false});view.scrollEl.scrollTop=800;
    const original=view.engine.addStroke([{x:20,y:20},{x:30,y:35}],{preserveInk:true});
    const history=view.engine.history.entries.length;
    let cancelled=0,resumed=0;view.pieMenu={cancel(){cancelled++;},arm(){},handleButtonPointer(){return false;},keyDown(){return false;},keyUp(){return false;}};view.startTimer=()=>{resumed++;};
    const pen=(x,y,type,extra={})=>({...event(x,y,type),pointerType:"pen",button:0,buttons:1,stopPropagation(){},...extra});
    view.onPointerDown(pen(400,300,"pointerdown"));view.onPointerMove(pen(405,305,"pointermove"));tick();
    view.onKeyDown({code:"Space",preventDefault(){},stopPropagation(){}});
    expect(view.drawing).toBe(false);expect(view.activePoints).toBeNull();expect(view.activeGroup.children).toHaveLength(0);
    expect(view.panState.mode).toBe("space");expect(view.panState.captureTarget).toBe(view.svg);
    expect(cancelled).toBe(2);
    view.onPointerMove(pen(430,330,"pointermove"));expect(view.scrollEl.scrollTop).toBe(775);
    view.onKeyDown({code:"Space",repeat:true,preventDefault(){},stopPropagation(){}});
    expect(view.panState.x).toBe(430); // Auto-repeat cannot reset the drag anchor.
    view.app.workspace.activeLeaf={};
    view.onKeyUp({code:"Space",preventDefault(){},stopPropagation(){}});
    expect(view.panState).toBeNull();expect(resumed).toBe(1);expect(view.spaceHeld).toBe(false);
    view.onPointerMove(pen(440,340,"pointermove"));view.onPointerEnd(pen(440,340,"pointerup",{buttons:0}));
    advance(141); // Confirm the real lift rather than replaying a button-edge recontact.
    expect(view.engine.getContentStrokes()).toEqual([original]);expect(view.engine.history.entries).toHaveLength(history);
    view.onPointerDown(pen(400,300,"pointerdown"));view.onPointerEnd(pen(405,305,"pointerup",{buttons:0}));
    expect(view.engine.getContentStrokes()).toHaveLength(2);expect(view.activePointerSample).toBeNull();
  });

  test("Space pen pan stops on key release, cancellation, blur or Escape without leaving stuck input", () => {
    for(const reason of ["key","pointercancel","blur","escape","abort"]){
      const {view,event,advance}=zoomHarness();view.scrollEl.scrollTop=800;
      const space={code:"Space",preventDefault(){},stopPropagation(){}};
      const pen=(type,extra={})=>({...event(400,300,type),pointerType:"pen",button:0,buttons:1,stopPropagation(){},...extra});
      view.onKeyDown(space);view.onPointerDown(pen("pointerdown"));expect(view.panState.mode).toBe("space");
      if(reason==="key")view.onKeyUp(space);
      else if(reason==="blur")view.onWindowBlur();
      else if(reason==="escape")view.onKeyDown({code:"Escape",preventDefault(){}});
      else if(reason==="abort")view.abortActiveStroke();
      else view.onPointerEnd(pen(reason,{buttons:0}));
      expect(view.panState).toBeNull();expect(view.scrollEl.hasPointerCapture(1)).toBe(false);
      if(reason==="escape"||reason==="blur"){
        view.onKeyDown({...space,repeat:true});view.onPointerMove(pen("pointermove"));
        expect(view.panState).toBeNull();expect(view.spaceHeld).toBe(false);
      }
      view.onKeyUp(space);
      if (reason === "key") view.onPointerEnd(pen("pointerup",{buttons:0,pressure:0}));
      advance(141);
      view.onPointerDown(pen("pointerdown"));view.onPointerEnd(pen("pointerup",{buttons:0}));
      expect(view.engine.getContentStrokes()).toHaveLength(1);
    }
  });

  test("holding Space keeps pen pan continuous through contact, lift and capture changes", () => {
    const {view,event}=zoomHarness();view.scrollEl.scrollTop=800;
    view.onKeyDown({code:"Space",preventDefault(){},stopPropagation(){}});
    const pen=(x,y,type,extra={})=>({...event(x,y,type),pointerType:"pen",button:0,buttons:1,stopPropagation(){},...extra});
    for(let i=0;i<2;i++){
      view.onPointerDown(pen(400+30*i,300+50*i,"pointerdown"));
      view.onPointerMove(pen(430+30*i,350+50*i,"pointermove"));
      view.onPointerEnd(pen(430+30*i,350+50*i,"pointerup",{buttons:0}));
      view.onPointerEnd(pen(430+30*i,350+50*i,"lostpointercapture",{buttons:0}));
      expect(view.panState.mode).toBe("space");
    }
    expect(view.spaceHeld).toBe(true);expect(view.scrollEl.scrollTop).toBe(700);
    view.onKeyUp({code:"Space",preventDefault(){},stopPropagation(){}});
    view.onKeyDown({code:"Space",preventDefault(){},stopPropagation(){}});
    view.onPointerDown(pen(400,300,"pointerdown",{button:5,buttons:32}));
    view.onPointerMove(pen(430,350,"pointermove",{button:-1,buttons:32}));
    expect(view.panState).toBeNull();expect(view.drawing).toBe(false);
    expect(view.isPanPointer(pen(400,300,"pointerdown",{pointerType:"touch"}))).toBe(false);
    expect(view.engine.getContentStrokes()).toHaveLength(0);
  });

  test("Space leaves text, controls, dialogs, modified shortcuts and other leaves alone", () => {
    for(const extra of [{target:{tagName:"INPUT"}},{target:{tagName:"TEXTAREA"}},{target:{tagName:"SELECT"}},
      {target:{tagName:"BUTTON"}},{target:{isContentEditable:true}},{target:{closest:()=>({})}},
      {ctrlKey:true},{metaKey:true},{altKey:true},{shiftKey:true},{inactive:true}]){
      const {view}=zoomHarness();let intercepted=0;
      if(extra.inactive)view.app.workspace.activeLeaf={};
      view.onKeyDown({code:"Space",key:" ",preventDefault(){intercepted++;},stopPropagation(){intercepted++;},...extra});
      expect(view.spaceHeld).toBe(false);expect(intercepted).toBe(0);
    }
  });

  test("canvas contact restores keyboard focus after a control so Space can start dragging", () => {
    const {view,event}=zoomHarness();view.scrollEl.scrollTop=800;
    let focused={tagName:"BUTTON"},focusCount=0;
    view.scrollEl.focus=options=>{expect(options.preventScroll).toBe(true);focused=view.scrollEl;focusCount++;};
    const pen=(x,y,type)=>({...event(x,y,type),pointerType:"pen",buttons:1,stopPropagation(){}});
    view.onPointerDown(pen(400,300,"pointerdown"));
    view.onKeyDown({code:"Space",target:focused,preventDefault(){},stopPropagation(){}});
    view.onPointerMove(pen(430,350,"pointermove"));
    expect(focusCount).toBe(1);expect(view.panState.mode).toBe("space");expect(view.scrollEl.scrollTop).toBe(750);
    expect(view.engine.getContentStrokes()).toHaveLength(0);
  });

  test("zero-pressure pen movement pans on Space without contact or a pointer-capture request", () => {
    for(const mode of ["a4-grid","free-dots"]){
      const {view,event}=zoomHarness(mode);view.scrollEl.scrollTop=800;
      let captures=0,calibration=0;
      view.scrollEl.setPointerCapture=()=>{captures++;throw Error("A hovering pen cannot be captured");};
      view.svg.setPointerCapture=view.scrollEl.setPointerCapture;
      view.plugin.needsSymbolCalibration=()=>true;view.plugin.openSymbolRecorder=()=>{calibration++;};
      const pen=(x,y,type="pointermove",extra={})=>({...event(x,y,type),pointerType:"pen",button:-1,buttons:0,pressure:0,stopPropagation(){},...extra});
      view.onPointerMove(pen(400,300));expect(view.panState).toBeNull();
      view.onKeyDown({code:"Space",preventDefault(){},stopPropagation(){}});
      view.onPointerMove(pen(400,300));expect(view.panState.captureTarget).toBeNull();
      // Even a subpixel motion is applied with no pressure or distance threshold.
      view.onPointerMove(pen(400.1,300.1));expect(view.scrollEl.scrollTop).toBeCloseTo(799.9,8);
      view.onPointerDown(pen(400.1,300.1,"pointerdown",{button:0,buttons:1,pressure:.001}));
      view.onPointerMove(pen(430,350));expect(view.scrollEl.scrollTop).toBeCloseTo(750,8);
      view.onPointerEnd(pen(430,350,"pointerup"));
      view.onPointerEnd(pen(430,350,"lostpointercapture"));
      view.onPointerMove(pen(450,370));expect(view.scrollEl.scrollTop).toBeCloseTo(730,8);
      expect(captures).toBe(0);expect(calibration).toBe(0);expect(view.engine.getContentStrokes()).toHaveLength(0);
      expect(view.engine.history.entries).toHaveLength(0);expect(view.dirty).toBe(false);
      view.onKeyUp({code:"Space",preventDefault(){},stopPropagation(){}});expect(view.panState).toBeNull();
    }
  });

  test("released pan carries its velocity into a smooth longer coast at any zoom", () => {
    for(const mode of ["a4-grid","free-dots"])for(const zoom of [.5,1,2])for(const pointerType of ["mouse","pen"]){
      const {view,event,advance,tick}=zoomHarness(mode);view.setZoom(zoom);view.setSurfaceHeight(12000);
      view.scrollEl.scrollTop=800;if(mode==="free-dots")view.scrollEl.scrollLeft=1200;
      const data=view.getViewData(),history=view.engine.history.entries.length;
      const pen=(x,y,type="pointermove",extra={})=>({...event(x,y,type),pointerType,
        button:pointerType==="pen"?-1:2,buttons:pointerType==="pen"?0:2,pressure:0,stopPropagation(){},...extra});
      if(pointerType==="pen"){
        view.onKeyDown({code:"Space",preventDefault(){},stopPropagation(){}});view.onPointerMove(pen(400,300));
      }else view.onPointerDown(pen(400,300,"pointerdown"));
      advance(16);view.onPointerMove(pen(410,310));advance(16);view.onPointerMove(pen(420,320));
      const top=view.scrollEl.scrollTop;
      if(pointerType==="pen"){
        view.onKeyUp({code:"Space",preventDefault(){},stopPropagation(){}});
      }else view.onPointerEnd(pen(420,320,"pointerup",{buttons:0}));
      expect(view.panState).toBeNull();expect(view.panInertiaFrame).not.toBeNull();
      tick(16);const first=top-view.scrollEl.scrollTop;expect(first).toBeGreaterThan(8);expect(first).toBeLessThan(10);
      const previous=view.scrollEl.scrollTop;tick(16);const second=previous-view.scrollEl.scrollTop;
      expect(second).toBeGreaterThan(0);expect(second).toBeLessThan(first);
      for(let i=0;i<60;i++)tick(16);
      const coast=top-view.scrollEl.scrollTop;
      expect(coast).toBeGreaterThan(60);expect(coast).toBeLessThan(65);expect(view.panInertiaFrame).toBeNull();
      const stopped=view.scrollEl.scrollTop;tick(100);expect(view.scrollEl.scrollTop).toBe(stopped);
      expect(view.getViewData()).toBe(data);expect(view.engine.history.entries).toHaveLength(history);expect(view.dirty).toBe(false);
    }
  });

  test("inertia reaches the same position at different frame rates and after a delayed frame", () => {
    const positions=[];
    for(const schedule of [Array(36).fill(8),Array(18).fill(16),Array(9).fill(32),Array(6).fill(48),[288]]){
      const {view,event,advance,tick}=zoomHarness();view.scrollEl.scrollTop=800;
      const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
      view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
      advance(16);view.onPointerMove(mouse(320));view.onPointerEnd({...mouse(320,"pointerup"),buttons:0});
      for(const elapsed of schedule)tick(elapsed);
      positions.push(view.scrollEl.scrollTop);
      expect(view.scrollEl.scrollTop).toBeGreaterThan(721);expect(view.scrollEl.scrollTop).toBeLessThan(722);
      for(let i=0;i<45;i++)tick(16);
      expect(view.panInertiaFrame).toBeNull();expect(view.scrollEl.scrollTop).toBeCloseTo(717.5,1);
    }
    for(const position of positions)expect(position).toBeCloseTo(positions[0],8);
  });

  test("the unrounded inertia tail decreases to an imperceptible step without a terminal snap", () => {
    const {view,event,advance,tick}=zoomHarness();view.scrollEl.scrollTop=800;
    const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
    advance(16);view.onPointerMove(mouse(320));view.onPointerEnd({...mouse(320,"pointerup"),buttons:0});
    const steps=[];
    for(let i=0;i<120&&view.panInertiaFrame!==null;i++){
      const before=view.scrollEl.scrollTop;tick(8);steps.push(before-view.scrollEl.scrollTop);
    }
    expect(view.panInertiaFrame).toBeNull();expect(steps.length).toBeGreaterThan(50);
    for(let i=1;i<steps.length;i++){expect(steps[i]).toBeGreaterThan(0);expect(steps[i]).toBeLessThan(steps[i-1]);}
    expect(steps.at(-1)).toBeLessThan(.002);
    expect(view.scrollEl.scrollTop-717.5).toBeLessThan(.01);
    const stopped=view.scrollEl.scrollTop;tick(100);expect(view.scrollEl.scrollTop).toBe(stopped);
  });

  test("rounded scroll getters retain fractional inertia instead of ending the coast early", () => {
    const {view,event,advance,tick}=zoomHarness();let top=800;
    Object.defineProperty(view.scrollEl,"scrollTop",{get:()=>top,set:value=>{top=Math.max(0,Math.round(value));}});
    const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
    advance(16);view.onPointerMove(mouse(320));view.onPointerEnd({...mouse(320,"pointerup"),buttons:0});
    let plateauThenMovement=false,plateau=false,previous=top;
    for(let i=0;i<130&&view.panInertiaFrame!==null;i++){
      tick(8);expect(top).toBeLessThanOrEqual(previous);
      if(top===previous)plateau=true;else if(plateau)plateauThenMovement=true;
      previous=top;
    }
    expect(plateauThenMovement).toBe(true);expect(Math.abs(top-717.5)).toBeLessThanOrEqual(.5);
    expect(view.panInertiaFrame).toBeNull();const stopped=top;tick(100);expect(top).toBe(stopped);
  });

  test("rounded-scroll inertia has a continuously decreasing visual tail and retains precise input/zoom anchors", () => {
    const {view,event,advance,tick}=zoomHarness();let top=800;
    Object.defineProperty(view.scrollEl,"scrollTop",{get:()=>top,set:value=>{top=Math.max(0,Math.round(value));}});
    const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
    advance(16);view.onPointerMove(mouse(320));view.onPointerEnd({...mouse(320,"pointerup"),buttons:0});
    const steps=[];let previous=view.svg.getBoundingClientRect().top;
    while(view.panInertiaFrame!==null&&steps.length<130){
      tick(8);const current=view.svg.getBoundingClientRect().top;steps.push(current-previous);previous=current;
    }
    for(let i=1;i<steps.length;i++){expect(steps[i]).toBeGreaterThan(0);expect(steps[i]).toBeLessThan(steps[i-1]);}
    expect(steps.at(-1)).toBeLessThan(.002);expect(top-view.cameraOffset.y).toBeCloseTo(717.5,1);
    tick(100);expect(view.svg.getBoundingClientRect().top).toBe(previous);
    const point=view.getPoint(event(400,300));
    view.setZoom(2,{x:400,y:300});const zoomed=view.getPoint(event(400,300));
    expect(zoomed.x).toBeCloseTo(point.x,8);expect(zoomed.y).toBeCloseTo(point.y,8);
    const before=top-view.cameraOffset.y;view.panBy(0,.125);
    expect(before-(top-view.cameraOffset.y)).toBeCloseTo(.125,8);
    view.scrollEl.scrollTop=0;view.panBy(0,10);
    expect(top).toBe(0);expect(view.cameraOffset.y).toBe(0);
  });

  test("pan and inertia do not rewrite viewport geometry until the free canvas grows", () => {
    const {view,event,advance,tick}=zoomHarness("free-dots");let writes=0;
    const set=view.svg.setAttribute.bind(view.svg);view.svg.setAttribute=(key,value)=>{if(key==="viewBox")writes++;set(key,value);};
    view.scrollEl.scrollLeft=1000;view.scrollEl.scrollTop=1000;
    const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
    advance(16);view.onPointerMove(mouse(320));view.onPointerEnd({...mouse(320,"pointerup"),buttons:0});
    for(let i=0;i<70;i++)tick(16);
    expect(writes).toBe(0);
    view.scrollEl.scrollLeft=190;view.panBy(.25,0);expect(writes).toBe(1);
  });

  function webAnimationHarness(mode = "a4-grid") {
    const result=zoomHarness(mode),{view}=result;
    let animation;
    view.surfaceEl.animate=(keyframes,options)=>animation={keyframes,options,currentTime:0,onfinish:null,cancelled:false,cancel(){this.cancelled=true;}};
    const rect=view.svg.getBoundingClientRect;
    view.svg.getBoundingClientRect=()=>{
      const bounds=rect();if(!animation||animation.cancelled)return bounds;
      const progress=animation.currentTime/animation.options.duration,keys=animation.keyframes;
      let index=1;while(index<keys.length-1&&keys[index].offset<progress)index++;
      const a=keys[index-1],b=keys[index],t=Math.max(0,Math.min(1,(progress-a.offset)/(b.offset-a.offset)));
      const start=a.translate.split(" ").map(parseFloat),end=b.translate.split(" ").map(parseFloat);
      const x=start[0]+(end[0]-start[0])*t-view.cameraOffset.x,y=start[1]+(end[1]-start[1])*t-view.cameraOffset.y;
      return {...bounds,left:bounds.left+x,right:bounds.right+x,top:bounds.top+y,bottom:bounds.bottom+y};
    };
    return {...result,animation:()=>animation,tick:elapsed=>{
      result.tick(elapsed);
      if(animation&&!animation.cancelled){
        animation.currentTime=Math.min(animation.options.duration,animation.currentTime+elapsed);
        if(animation.currentTime===animation.options.duration)animation.onfinish?.();
      }
    }};
  }

  test("switching from a zoomed free canvas stops both inertia implementations before laying out paper", async () => {
    for(const native of [false,true])for(const zoom of [.5,1.25,2]){
      const h=native?webAnimationHarness("free-dots"):zoomHarness("free-dots"),{view,tick,advance}=h;
      view.setZoom(zoom);view.setCameraScroll(1200.375,800.625);advance(32);
      view.startPanInertia({samples:[{x:400,y:300,t:0},{x:380,y:290,t:32}]});tick(80);
      expect(view.panInertia).not.toBeNull();
      await view.chooseCanvasMode("a4-grid");
      expect(view.panInertia).toBeNull();expect(view.panInertiaFrame).toBeNull();
      if(native)expect(h.animation().cancelled).toBe(true);
      expect(view.canvasOrigin).toEqual({x:0,y:0});expect(view.surfaceWidth).toBe(640);
      expect(view.scrollEl.scrollLeft).toBe(0);expect(view.cameraOffset.x).toBe(0);
      const before=view.svg.getBoundingClientRect();tick(1500);
      expect(view.svg.getBoundingClientRect()).toEqual(before);
    }
  });

  test("paper bounds ignore descendant overflow and discard horizontal momentum without slowing the vertical coast", () => {
    for(const native of [false,true])for(const zoom of [.5,1.25,2]){
      const h=native?webAnimationHarness():zoomHarness(),{view,tick,advance}=h;
      view.setZoom(zoom);view.setSurfaceHeight(12000);
      // A child or an old translated layer can extend the browser's scroll area.
      Object.defineProperty(view.scrollEl,"scrollWidth",{get:()=>5000,configurable:true});
      let left=0;Object.defineProperty(view.scrollEl,"scrollLeft",{get:()=>left,set:value=>{left=Math.max(0,Math.min(4200,Math.round(value)));},configurable:true});
      view.setCameraScroll(900.375,800);
      const max=Math.max(0,640*zoom-800);
      expect(view.scrollEl.scrollLeft-view.cameraOffset.x).toBe(max);
      view.panBy(1200.125,0);expect(view.scrollEl.scrollLeft).toBe(0);expect(view.cameraOffset.x).toBe(0);
      view.panBy(-1200.375,0);expect(view.scrollEl.scrollLeft-view.cameraOffset.x).toBe(max);
      advance(32);view.startPanInertia({samples:[{x:400,y:300,t:0},{x:272,y:268,t:32}]});
      const top=view.svg.getBoundingClientRect().top;tick(100);
      // At a blocked horizontal edge, the full 1px/ms vertical velocity remains.
      expect(top-view.svg.getBoundingClientRect().top).toBeCloseTo(100*(1-Math.exp(-1)),1);
      expect(view.svg.getBoundingClientRect().left).toBeCloseTo(40+Math.max(0,(800-640*zoom)/2)-max,8);
      tick(1500);expect(view.panInertia).toBeNull();
    }
  });

  test("native inertia advances without JavaScript frames or scroll writes and commits only when finished", () => {
    const {view,event,advance,tick,frames,animation}=webAnimationHarness();view.scrollEl.scrollTop=800;
    const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
    advance(16);view.onPointerMove(mouse(320));view.onPointerEnd({...mouse(320,"pointerup"),buttons:0});
    expect(Boolean(animation())).toBe(true);expect(view.panInertiaFrame).toBeNull();expect(frames.size).toBe(0);
    const before=view.svg.getBoundingClientRect().top;
    const scroll=view.scrollEl.scrollTop;let writes=0;
    const setCamera=view.setCameraScroll.bind(view);view.setCameraScroll=(...args)=>{writes++;return setCamera(...args);};
    let previous=0;
    for(const time of [8,16,32,100,288,700]){
      tick(time-previous);previous=time;
      expect(view.svg.getBoundingClientRect().top-before).toBeCloseTo(62.5*(1-Math.exp(-time/100)),1);
      expect(view.scrollEl.scrollTop).toBe(scroll);expect(writes).toBe(0);expect(frames.size).toBe(0);
    }
    const data=view.getViewData();tick(1000);
    expect(view.panInertia).toBeNull();expect(frames.size).toBe(0);
    expect(writes).toBe(1);expect(animation().cancelled).toBe(true);
    const stopped=view.scrollEl.scrollTop;tick(1000);expect(view.scrollEl.scrollTop).toBe(stopped);
    expect(view.getViewData()).toBe(data);
  });

  test("flashcard close controls share compositor inertia and stay anchored through viewport callbacks and interruption",()=>{
    for(const interrupt of [false,true]) {
      const h=webAnimationHarness(),{view,event,advance,tick,document}=h;view.scrollEl.scrollTop=800;
      const cards=h.attachFlashcards();recordAnimations(document,"createElement");
      const frame=view.engine.document.createStroke([{x:100,y:900},{x:400,y:900},{x:400,y:1100},{x:100,y:1100},{x:100,y:900}],{id:"coast-card"});
      frame.primitive="rectangle";view.engine.document.addWetStroke(frame);const card=view.engine.flashcards.create(frame.id);view.renderAll();cards.reveal(card.id);
      const surfaceAnimate=view.surfaceEl.animate;view.surfaceEl.animate=(...args)=>{const animation=surfaceAnimate(...args);animation.startTime=100;return animation;};
      const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"pen",button:2,buttons:2,stopPropagation(){}});
      view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));advance(16);view.onPointerMove(mouse(320));view.onPointerEnd({...mouse(320,"pointerup"),buttons:0});
      const control=cards.controls.get(card.id),motion=control.motion,left=control.group.style.left,top=control.group.style.top;
      expect(motion).toBeDefined();expect(motion.startTime).toBe(h.animation().startTime);
      expect(motion.options.duration).toBe(h.animation().options.duration);
      const translated=()=>{
        const progress=h.animation().currentTime/motion.options.duration,keys=motion.keyframes;
        let i=1;while(i<keys.length-1&&keys[i].offset<progress)i++;
        const a=keys[i-1],b=keys[i],t=(progress-a.offset)/(b.offset-a.offset);
        return parseFloat(top)+parseFloat(a.translate.split(" ")[1])*(1-t)+parseFloat(b.translate.split(" ")[1])*t;
      };
      tick(100);expect(translated()).toBeCloseTo(view.svg.getBoundingClientRect().top+900,6);
      cards.updateViewport();expect(control.group.style.left).toBe(left);expect(control.group.style.top).toBe(top);
      if(interrupt)view.stopPanInertia();else tick(1500);
      expect(motion.cancelled).toBe(true);expect(control.motion).toBeNull();
      expect(parseFloat(control.group.style.top)).toBeCloseTo(view.svg.getBoundingClientRect().top+900,6);
      expect(cards.isOpen(card.id)).toBe(true);
    }
  });

  test("interrupting inertia preserves the displayed position for ink, zoom, drag, Escape and blur", () => {
    for(const reason of ["ink","zoom","drag","escape","blur","wheel","close"]){
      const {view,event,advance,tick,animation}=webAnimationHarness("free-dots");
      view.scrollEl.scrollTop=900;view.scrollEl.scrollLeft=900;
      const mouse=(x,y,type="pointermove")=>({...event(x,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
      view.onPointerDown(mouse(400,300,"pointerdown"));advance(16);view.onPointerMove(mouse(416,316));
      view.onPointerEnd({...mouse(416,316,"pointerup"),buttons:0});
       tick(123.456);expect(animation().cancelled).toBe(false);
      const before=view.getPoint(event(400,300));
      if(reason==="ink")view.onPointerDown(event(400,300,"pointerdown"));
      else if(reason==="zoom")view.setZoom(1.7,{x:400,y:300});
      else if(reason==="drag")view.onPointerDown(mouse(400,300,"pointerdown"));
      else if(reason==="escape")view.onKeyDown({code:"Escape",preventDefault(){}});
      else if(reason==="blur")view.onWindowBlur();
      else if(reason==="wheel")view.onWheel({ctrlKey:false});
      else view.onClose();
      expect(view.panInertia).toBeNull();
      const after=view.getPoint(event(400,300));
      expect(after.x).toBeCloseTo(before.x,8);expect(after.y).toBeCloseTo(before.y,8);
      if(reason==="ink"){expect(view.activePoints[0].x).toBeCloseTo(before.x,8);expect(view.activePoints[0].y).toBeCloseTo(before.y,8);}
    }
  });

  test("coasting reserves free-canvas space before animation and clamps paper axes without a terminal jump", () => {
    for(const mode of ["free-dots","a4-grid"])for(const zoom of [.5,1,2]){
      const {view,event,advance,tick}=webAnimationHarness(mode);view.setZoom(zoom);view.scrollEl.scrollTop=100;
      view.scrollEl.scrollLeft=mode==="free-dots"?100:0;
      const mouse=(x,y,type="pointermove")=>({...event(x,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
      view.onPointerDown(mouse(400,300,"pointerdown"));advance(16);view.onPointerMove(mouse(410,310));
      if(mode==="free-dots"){view.scrollEl.scrollTop=190*zoom;view.scrollEl.scrollLeft=190*zoom;}
      const before=view.getPoint(event(400,300));view.onPointerEnd({...mouse(410,310,"pointerup"),buttons:0});
      expect(view.panInertia).not.toBeNull();
      const start=view.getPoint(event(400,300));expect(start.x).toBeCloseTo(before.x,8);expect(start.y).toBeCloseTo(before.y,8);
      const origin={...view.canvasOrigin};tick(1000);expect(view.canvasOrigin).toEqual(origin);
      const probe=event(400,300),finished=view.getPoint(probe);tick(1000);
      expect(view.getPoint(probe)).toEqual(finished);
      if(mode==="a4-grid"){expect(view.scrollEl.scrollLeft).toBe(0);expect(view.scrollEl.scrollTop).toBeGreaterThanOrEqual(0);}
    }
  });

  test("pan suspends pending recognition until deceleration finishes", () => {
    const {view,event,advance,tick}=webAnimationHarness();
    view.engine.document.addWetStroke(view.engine.document.createStroke([{x:0,y:0},{x:10,y:10}]));
    let resumed=0,cancelled=0;view.timerFrame=12;view.startTimer=()=>{resumed++;};
    view.cancelTimer=()=>{cancelled++;view.timerFrame=null;};
    view.scrollEl.scrollTop=800;
    const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
    view.onPointerEnd({...mouse(310,"pointerup"),buttons:0});
    expect(cancelled).toBe(1);expect(resumed).toBe(0);
    tick(1000);expect(resumed).toBe(1);
  });

  test("native coasting stops at the paper edge and animation failure retains the frame-based fallback", () => {
    for(const fail of [false,true]){
      const {view,event,advance,tick,animation}=webAnimationHarness();view.scrollEl.scrollTop=25;
      if(fail)view.surfaceEl.animate=()=>{throw Error("Unavailable compositor");};
      const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
      view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
      view.onPointerEnd({...mouse(310,"pointerup"),buttons:0});
      if(!fail)expect(animation().options.duration).toBeLessThan(40);
      else expect(view.panInertiaFrame).not.toBeNull();
      tick(50);expect(view.panInertia).toBeNull();expect(view.scrollEl.scrollTop).toBeCloseTo(0,10);
      tick(100);expect(view.scrollEl.scrollTop).toBeCloseTo(0,10);
    }
  });

  test("release velocity follows a late reversal and fades when the hand pauses", () => {
    const distances=[];
    for(const pause of [0,40,100]){
      const {view,event,advance,tick}=zoomHarness();view.scrollEl.scrollTop=800;
      const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
      view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
      advance(16);view.onPointerMove(mouse(320));advance(pause);
      view.onPointerEnd({...mouse(320,"pointerup"),buttons:0});
      for(let i=0;i<60;i++)tick(16);
      distances.push(780-view.scrollEl.scrollTop);
    }
    expect(distances[0]).toBeGreaterThan(60);expect(distances[1]).toBeGreaterThan(0);
    expect(distances[1]).toBeLessThan(distances[0]*.25);expect(distances[2]).toBe(0);
    const {view,event,advance,tick}=zoomHarness();view.scrollEl.scrollTop=800;
    const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    view.onPointerDown(mouse(300,"pointerdown"));
    for(const y of [320,340,320,300]){advance(16);view.onPointerMove(mouse(y));}
    view.onPointerEnd({...mouse(300,"pointerup"),buttons:0});const before=view.scrollEl.scrollTop;
    tick(16);expect(view.scrollEl.scrollTop).toBeGreaterThan(before);
  });

  test("hover pan can resume with a new pen pointer after leaving digitizer range", () => {
    const {view,event}=zoomHarness();view.scrollEl.scrollTop=800;
    const pen=(x,y,type="pointermove",extra={})=>({...event(x,y,type),pointerType:"pen",button:-1,buttons:0,pressure:0,stopPropagation(){},...extra});
    view.onKeyDown({code:"Space",preventDefault(){},stopPropagation(){}});
    view.onPointerMove(pen(400,300));view.onPointerMove(pen(430,350));
    view.onPointerEnd(pen(430,350,"pointerout",{relatedTarget:view.svg}));expect(view.panState).not.toBeNull();
    view.onPointerEnd(pen(430,350,"pointerout",{relatedTarget:null}));expect(view.panState).toBeNull();
    view.onPointerMove(pen(500,500,"pointermove",{pointerId:2}));
    expect(view.panState.pointerId).toBe(2);expect(view.scrollEl.scrollTop).toBe(750);
    view.onPointerMove(pen(510,510,"pointermove",{pointerId:2}));expect(view.scrollEl.scrollTop).toBe(740);
    expect(view.engine.getContentStrokes()).toHaveLength(0);
  });

  test("coasting cancels immediately on writing, another drag, wheel, zoom, Escape, blur or abort", () => {
    for(const reason of ["ink","drag","wheel","zoom","escape","blur","abort"]){
      const {view,event,advance,tick}=zoomHarness();view.scrollEl.scrollTop=800;
      const mouse=(x,y,type="pointermove")=>({...event(x,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
      view.onPointerDown(mouse(400,300,"pointerdown"));advance(16);view.onPointerMove(mouse(430,330));
      view.onPointerEnd({...mouse(430,330,"pointerup"),buttons:0});expect(view.panInertiaFrame).not.toBeNull();
      if(reason==="ink")view.onPointerDown(event(400,300,"pointerdown"));
      else if(reason==="drag")view.onPointerDown(mouse(400,300,"pointerdown"));
      else if(reason==="wheel")view.onWheel({ctrlKey:false});
      else if(reason==="zoom")view.setZoom(2);
      else if(reason==="escape")view.onKeyDown({code:"Escape",preventDefault(){}});
      else if(reason==="blur")view.onWindowBlur();
      else view.abortActiveStroke();
      expect(view.panInertiaFrame).toBeNull();const top=view.scrollEl.scrollTop;
      tick(16);tick(16);expect(view.scrollEl.scrollTop).toBe(top);
      if(reason==="ink"){expect(view.drawing).toBe(true);expect(view.activePoints).toHaveLength(1);}
      expect(view.engine.getContentStrokes()).toHaveLength(0);
    }
  });

  test("loading another document cancels inertia before the new viewport can move", () => {
    const {view,event,advance,tick}=zoomHarness();view.scrollEl.scrollTop=800;
    const mouse=(y,type="pointermove")=>({...event(400,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    view.onPointerDown(mouse(300,"pointerdown"));advance(16);view.onPointerMove(mouse(310));
    view.onPointerEnd({...mouse(310,"pointerup"),buttons:0});expect(view.panInertia).not.toBeNull();
    view.setViewData("",false);expect(view.panInertia).toBeNull();expect(view.panInertiaFrame).toBeNull();
    const top=view.scrollEl.scrollTop;tick(1000);expect(view.scrollEl.scrollTop).toBe(top);
  });

  test("paused or cancelled drags do not coast and reduced-motion disables inertia", () => {
    for(const reason of ["pause","pointercancel","lostpointercapture","reduced-motion"]){
      const {view,event,advance,tick}=zoomHarness();view.scrollEl.scrollTop=800;
      const mouse=(x,y,type="pointermove")=>({...event(x,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
      if(reason==="reduced-motion")view.svg.ownerDocument={defaultView:{matchMedia:()=>({matches:true})}};
      view.onPointerDown(mouse(400,300,"pointerdown"));advance(16);view.onPointerMove(mouse(430,330));
      if(reason==="pause")advance(100);
      view.onPointerEnd({...mouse(430,330,reason==="pointercancel"||reason==="lostpointercapture"?reason:"pointerup"),buttons:0});
      expect(view.panInertiaFrame).toBeNull();const top=view.scrollEl.scrollTop;tick(16);expect(view.scrollEl.scrollTop).toBe(top);
    }
  });

  test("inertia respects paper boundaries and free-canvas origin growth without viewport jumps", () => {
    for(const mode of ["a4-grid","free-dots"]){
      const {view,event,advance,tick}=zoomHarness(mode);view.scrollEl.scrollLeft=100;view.scrollEl.scrollTop=100;
      const mouse=(x,y,type="pointermove")=>({...event(x,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
      view.onPointerDown(mouse(400,300,"pointerdown"));advance(16);view.onPointerMove(mouse(410,310));
      if(mode==="free-dots"){view.scrollEl.scrollLeft=190;view.scrollEl.scrollTop=190;}
      else view.scrollEl.scrollTop=0;
      const before={x:view.scrollEl.scrollLeft+view.canvasOrigin.x,y:view.scrollEl.scrollTop+view.canvasOrigin.y};
      view.onPointerEnd({...mouse(410,310,"pointerup"),buttons:0});tick(16);
      if(mode==="free-dots"){
        const after={x:view.scrollEl.scrollLeft+view.canvasOrigin.x,y:view.scrollEl.scrollTop+view.canvasOrigin.y};
        expect(before.x-after.x).toBeGreaterThan(8);expect(before.x-after.x).toBeLessThan(10);
        expect(before.y-after.y).toBeGreaterThan(8);expect(before.y-after.y).toBeLessThan(10);
      }else{expect(view.scrollEl.scrollLeft).toBe(0);expect(view.scrollEl.scrollTop).toBe(0);expect(view.panInertiaFrame).toBeNull();}
    }
  });

  test("writing beside every viewport edge keeps the viewport fixed", () => {
    for (const mode of ["a4-grid", "free-dots"]) for (const zoom of [.5, 1, 2]) {
      const {view, event, tick} = zoomHarness(mode); view.setZoom(zoom);
      view.engine.configure({scratchErase:false});
      view.scrollEl.scrollTop = 800;
      if (mode === "free-dots") view.scrollEl.scrollLeft = 1200;
      const before = {left:view.scrollEl.scrollLeft, top:view.scrollEl.scrollTop};
      const points = [[50,80], [830,80], [830,650], [50,650]];
      view.onPointerDown(event(100,200,"pointerdown"));
      for (const [x,y] of points) {
        const expected = view.getPoint(event(x,y));
        view.onPointerMove(event(x,y)); tick();
        expect(view.scrollEl.scrollLeft).toBe(before.left);
        expect(view.scrollEl.scrollTop).toBe(before.top);
        expect(view.activePoints.at(-1).x).toBeCloseTo(expected.x,8);
        expect(view.activePoints.at(-1).y).toBeCloseTo(expected.y,8);
      }
      view.onPointerEnd(event(55,645,"pointerup"));
      expect(view.scrollEl.scrollLeft).toBe(before.left);
      expect(view.scrollEl.scrollTop).toBe(before.top);
    }
  });

  test("mouse and pen right-button drag pans at screen speed without ink, calibration or history changes", () => {
    for (const mode of ["a4-grid", "free-dots"]) for (const zoom of [.5, 1, 2])
      for (const [pointerType, buttons] of [["mouse",2],["pen",2],["pen",3]]) {
      const {view, event} = zoomHarness(mode); view.setZoom(zoom);
      view.setSurfaceHeight(12000);
      const ink = view.engine.addStroke([{x:30,y:40},{x:45,y:55}],{preserveInk:true});
      view.renderAll();
      view.scrollEl.scrollTop = 800;
      if (mode === "free-dots") view.scrollEl.scrollLeft = 1200;
      const left = view.scrollEl.scrollLeft, top = view.scrollEl.scrollTop;
      const history = view.engine.history.entries.length, data = view.getViewData(), points = ink.points;
      let calibration = 0, cancelled = 0, prevented = 0, stopped = 0;
      view.plugin.needsSymbolCalibration = () => true;
      view.plugin.openSymbolRecorder = () => { calibration++; };
      view.cancelTimer = () => { cancelled++; };
      const mouse = (x,y,type) => ({...event(x,y,type),pointerType,button:buttons===3?0:2,buttons:type==="pointerup"?0:buttons,
        preventDefault(){prevented++;},stopPropagation(){stopped++;}});
      const anchor = view.getPoint(mouse(400,300,"pointerdown"));
      view.onPointerDown(mouse(400,300,"pointerdown"));
      expect(view.scrollEl.hasPointerCapture(1)).toBe(true);
      expect(view.scrollEl.classList.contains("is-panning")).toBe(true);
      expect(view.drawing).toBe(false); expect(view.activePoints).toBeNull();
      view.onPointerMove(mouse(450,350));
      expect(view.scrollEl.scrollTop).toBe(top-50);
      expect(view.scrollEl.scrollLeft).toBe(mode==="free-dots" || zoom===2?left-50:0);
      const moved = view.getPoint(mouse(450,350));
      if (mode==="free-dots" || zoom===2) expect(moved.x).toBeCloseTo(anchor.x,8);
      expect(moved.y).toBeCloseTo(anchor.y,8);
      view.onPointerMove(mouse(470,370));
      expect(view.scrollEl.scrollTop).toBe(top-70);
      view.onPointerEnd(mouse(470,370,"pointerup"));
      expect(view.panState).toBeNull(); expect(view.scrollEl.hasPointerCapture(1)).toBe(false);
      expect(view.scrollEl.classList.contains("is-panning")).toBe(false);
      expect(view.engine.getContentStrokes()).toHaveLength(1);
      expect(ink.points).toBe(points); expect(view.engine.history.entries.length).toBe(history);
      expect(view.getViewData()).toBe(data); expect(view.dirty).toBe(false);
      expect(calibration).toBe(0); expect(cancelled).toBe(0);
      expect(prevented).toBe(3); expect(stopped).toBe(3);
    }
  });

  test("a barrel-button pointermove switches unfinished pen ink to dragging without leaving a mark", () => {
    for (const mode of ["a4-grid", "free-dots"]) {
      const {view,event,tick,advance} = zoomHarness(mode); view.engine.configure({scratchErase:false});
      const original = view.engine.addStroke([{x:20,y:20},{x:30,y:30}],{preserveInk:true});
      view.scrollEl.scrollTop=800;
      let cancelled=0, armed=0, resumed=0;
      view.pieMenu={cancel(){cancelled++;},arm(){armed++;},handleButtonPointer(){return false;},keyDown(){return false;},keyUp(){return false;}};
      view.startTimer=()=>{resumed++;};
      const pen=(x,y,type,extra={})=>({...event(x,y,type),pointerType:"pen",button:0,buttons:1,stopPropagation(){},...extra});
      view.onPointerDown(pen(400,300,"pointerdown"));view.onPointerMove(pen(405,305));tick();
      expect(view.activePoints).toHaveLength(2);expect(armed).toBe(1);
      const history=view.engine.history.entries.length;
      view.onPointerMove(pen(405,305,"pointermove",{button:2,buttons:3}));
      expect(view.drawing).toBe(false);expect(view.activePoints).toBeNull();
      expect(view.activeGroup.children).toHaveLength(0);expect(cancelled).toBe(2);
      expect(view.panState.captureTarget).toBe(view.svg);expect(view.svg.hasPointerCapture(1)).toBe(true);
      view.onPointerMove(pen(430,330,"pointermove",{button:-1,buttons:3}));
      expect(view.scrollEl.scrollTop).toBe(775);
      view.onPointerMove(pen(430,330,"pointermove",{button:2,buttons:1}));
      expect(view.panState).toBeNull();expect(view.svg.hasPointerCapture(1)).toBe(false);expect(resumed).toBe(1);
      view.onPointerMove(pen(450,350));view.onPointerEnd(pen(450,350,"pointerup",{buttons:0}));
      expect(view.engine.getContentStrokes()).toEqual([original]);
      expect(view.engine.history.entries.length).toBe(history);expect(view.dirty).toBe(false);
      advance(141);
      view.onPointerDown(pen(400,300,"pointerdown"));view.onPointerEnd(pen(405,305,"pointerup",{buttons:0}));
      expect(view.engine.getContentStrokes()).toHaveLength(2);
    }
  });

  test("pen pan retains implicit capture instead of cancelling on its first captured move", () => {
    for (const mode of ["a4-grid", "free-dots"]) for (const childTarget of [false,true]) {
      const {view,event}=zoomHarness(mode);view.scrollEl.scrollTop=800;
      const target=childTarget?view.svg.appendChild(new Element()):view.svg;
      let captured=target,pending=target;
      for(const element of [target,view.svg,view.scrollEl]) {
        element.hasPointerCapture=id=>id===1&&pending===element;
        element.setPointerCapture=()=>{pending=element;};
        element.releasePointerCapture=()=>{if(pending===element) pending=null;};
      }
      const pen=(x,y,type,extra={})=>({...event(x,y,type),target,pointerType:"pen",button:2,buttons:2,stopPropagation(){},...extra});
      view.onPointerDown(pen(400,300,"pointerdown"));
      // Browsers process pending capture before dispatching the next move.
      if(captured!==pending) {
        const old=captured;captured=pending;
        view.onPointerEnd(pen(430,350,"lostpointercapture",{target:old}));
      }
      view.onPointerMove(pen(430,350,"pointermove",{button:-1}));
      expect(view.panState).not.toBeNull();
      expect(view.panState.captureTarget).toBe(target);
      expect(view.scrollEl.scrollTop).toBe(750);
      view.onPointerEnd(pen(430,350,"pointerup",{buttons:0}));
      expect(view.panState).toBeNull();expect(pending).toBeNull();
      expect(view.engine.getContentStrokes()).toHaveLength(0);
      expect(view.engine.history.entries).toHaveLength(0);
    }
  });

  test("capture loss on a previous element does not terminate a new pan capture", () => {
    const {view,event}=zoomHarness();view.scrollEl.scrollTop=800;
    const pen=(x,y,type,extra={})=>({...event(x,y,type),pointerType:"pen",button:2,buttons:2,stopPropagation(){},...extra});
    view.onPointerDown(pen(400,300,"pointerdown"));
    view.onPointerEnd(pen(400,300,"lostpointercapture",{target:view.svg}));
    view.onPointerMove(pen(430,350,"pointermove",{button:-1}));
    expect(view.panState).not.toBeNull();expect(view.scrollEl.scrollTop).toBe(750);
    view.onPointerEnd(pen(430,350,"lostpointercapture",{target:view.scrollEl}));
    expect(view.panState).toBeNull();expect(view.engine.getContentStrokes()).toHaveLength(0);
  });

  test("a hovering pen can start dragging through a button-change move and eraser input is ignored", () => {
    const {view,event} = zoomHarness("free-dots");view.scrollEl.scrollTop=800;
    const pen=(x,y,type,extra={})=>({...event(x,y,type),pointerType:"pen",button:-1,buttons:2,pressure:0,stopPropagation(){},...extra});
    view.onPointerMove(pen(400,300,"pointermove"));expect(view.panState).not.toBeNull();
    view.onPointerMove(pen(430,350,"pointermove"));expect(view.scrollEl.scrollTop).toBe(750);
    view.onPointerEnd(pen(430,350,"pointerup",{button:2,buttons:0}));
    expect(view.panState).toBeNull();expect(view.engine.getContentStrokes()).toHaveLength(0);
    view.onPointerDown(pen(400,300,"pointerdown",{button:5,buttons:32}));
    view.onPointerMove(pen(430,350,"pointermove",{buttons:32}));
    expect(view.panState).toBeNull();expect(view.drawing).toBe(false);
  });

  test("free-canvas drag remains continuous after growing to the left and above", () => {
    const {view,event} = zoomHarness("free-dots"); view.setZoom(2);
    view.scrollEl.scrollLeft=100; view.scrollEl.scrollTop=100;
    const mouse=(x,y,type)=>({...event(x,y,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){}});
    const anchor=view.getPoint(mouse(300,250,"pointerdown"));
    view.onPointerDown(mouse(300,250,"pointerdown"));
    for(const [x,y] of [[320,270],[350,300],[370,330]]){
      view.onPointerMove(mouse(x,y));
      const current=view.getPoint(mouse(x,y));
      expect(current.x).toBeCloseTo(anchor.x,8);expect(current.y).toBeCloseTo(anchor.y,8);
    }
    view.onPointerEnd(mouse(370,330,"pointerup"));
    expect(view.engine.getContentStrokes()).toHaveLength(0);
  });

  test("cancelled drag, Escape and released buttons clear capture and allow writing again", () => {
    for (const reason of ["pointercancel", "lostpointercapture", "escape", "buttons", "abort"]) {
      const {view,event} = zoomHarness(); view.engine.configure({scratchErase:false});
      const mouse = (type, extra={}) => ({...event(300,300,type),pointerType:"mouse",button:2,buttons:2,stopPropagation(){},...extra});
      view.onPointerDown(mouse("pointerdown"));
      view.onPointerEnd(mouse("pointerup",{pointerId:2})); expect(view.panState).not.toBeNull();
      if (reason === "escape") view.onKeyDown({code:"Escape",preventDefault(){}});
      else if (reason === "buttons") view.onPointerMove(mouse("pointermove",{buttons:0}));
      else if (reason === "abort") view.abortActiveStroke();
      else view.onPointerEnd(mouse(reason));
      expect(view.panState).toBeNull(); expect(view.scrollEl.hasPointerCapture(1)).toBe(false);
      expect(view.scrollEl.classList.contains("is-panning")).toBe(false);
      view.onPointerDown(event(300,300,"pointerdown"));view.onPointerEnd(event(305,305,"pointerup"));
      expect(view.engine.getContentStrokes()).toHaveLength(1);
    }
  });
});

describe("canvas zoom", () => {
  test("mode changes commit a free-canvas zoom before resetting the notebook origin and horizontal camera", async () => {
    for(const zoom of [.5,1.25]){
      const {view,tick}=zoomHarness("free-dots");view.setCameraScroll(1200.375,800.625);
      view.requestZoom(zoom,{x:680,y:300});tick(64);
      expect(view.zoomPreview.paper).toBe(false);
      await view.chooseCanvasMode("a4-grid");
      expect(view.zoomPreview).toBeNull();expect(view.zoomFrame).toBeNull();
      expect(view.canvasOrigin).toEqual({x:0,y:0});expect(view.surfaceWidth).toBe(640);
      expect(view.scrollEl.scrollLeft).toBe(0);expect(view.cameraOffset.x).toBe(0);
      const before=view.svg.getBoundingClientRect();tick(2000);expect(view.svg.getBoundingClientRect()).toEqual(before);
    }
  });

  test("off-centre zoom-out locks fitting paper in preview and after commit while retaining the vertical anchor", () => {
    for(const smooth of [false,true])for(const zoom of [.5,1.25,1.2501]){
      const {view,event,tick}=zoomHarness();view.setZoom(3);view.setCameraScroll(700.375,1800.625);
      const anchor=event(720,300),before=view.getPoint(anchor);view.smoothZoom=smooth;
      view.requestZoom(zoom,{x:anchor.clientX,y:anchor.clientY});
      for(let i=0;i<100;i++){
        tick(16);expect(view.getPoint(anchor).y).toBeCloseTo(before.y,8);
        if(view.surfaceWidth*view.zoom<=800){
          const left=view.zoomPreview?view.zoomPreview.left+view.zoomPreview.x:view.svg.getBoundingClientRect().left;
          expect(left).toBeCloseTo(40+(800-640*view.zoom)/2,8);
        }
      }
      expect(view.zoomPreview).toBeNull();expect(view.cameraOffset.x).toBe(0);
      expect(view.scrollEl.classList.contains("is-x-locked")).toBe(zoom<=1.25);
      view.panBy(-40.375,0);
      expect(view.scrollEl.scrollLeft-view.cameraOffset.x).toBeCloseTo(Math.max(0,640*zoom-800),8);
    }
  });

  test("horizontal and Shift wheel cannot move fitting paper, and unlock as soon as the paper is wider", () => {
    for(const shiftKey of [false,true]){
      const {view,event,tick}=zoomHarness();
      for(const zoom of [.5,1.25,2,1]){
        view.setZoom(zoom);view.setCameraScroll(0,800);
        const before=view.getPoint(event(440,300));
        view.onWheel({...event(440,300),deltaX:shiftKey?0:120.375,deltaY:shiftKey?120.375:0,shiftKey,stopPropagation(){}});
        for(let i=0;i<90;i++){
          tick(16);
          expect(view.getPoint(event(440,300)).y).toBeCloseTo(before.y,8);
          if(zoom<=1.25){expect(view.scrollEl.scrollLeft).toBe(0);expect(view.cameraOffset.x).toBe(0);}
        }
        expect(view.scrollEl.scrollLeft-view.cameraOffset.x).toBeCloseTo(zoom>1.25?120.375:0,8);
      }
    }
  });

  test("pane resizing clamps the camera to paper width, clears a fractional X remainder and preserves Y", () => {
    const {view}=zoomHarness();view.setZoom(2);
    let left=0,top=0;
    Object.defineProperty(view.scrollEl,"scrollLeft",{get:()=>left,set:value=>{left=Math.max(0,Math.round(value));},configurable:true});
    Object.defineProperty(view.scrollEl,"scrollTop",{get:()=>top,set:value=>{top=Math.max(0,Math.round(value));},configurable:true});
    view.setCameraScroll(350.375,800.625);expect(view.cameraOffset.x).not.toBe(0);
    for(const width of [1000,1280,1400,800]){
      const before=left-view.cameraOffset.x;
      view.scrollEl.clientWidth=width;view.onViewportResize();
      expect(left-view.cameraOffset.x).toBe(Math.min(before,Math.max(0,1280-width)));
      expect(top-view.cameraOffset.y).toBe(800.625);
      expect(view.scrollEl.classList.contains("is-x-locked")).toBe(width>=1280);
      if(width>=1280)expect(view.cameraOffset.x).toBe(0);
      view.setCameraScroll(350.375,800.625);
    }
  });

  test("smooth zoom only transforms the existing layer between start and commit, with no layout reads or SVG rebuilds", () => {
    const {view,event,tick,frames}=zoomHarness("free-dots");
    view.scrollEl.scrollLeft=1200;view.scrollEl.scrollTop=800;
    let bounds=0,viewportBounds=0,viewBoxes=0,toolRenders=0,grows=0,queries=0;
    const box=view.svg.getBoundingClientRect,rect=view.scrollEl.getBoundingClientRect;
    view.svg.getBoundingClientRect=()=>{bounds++;return box();};
    view.scrollEl.getBoundingClientRect=()=>{viewportBounds++;return rect();};
    const set=view.svg.setAttribute.bind(view.svg);
    view.svg.setAttribute=(key,value)=>{if(key==="viewBox")viewBoxes++;set(key,value);};
    view.toolHost.render=()=>{toolRenders++;};
    const grow=view.maybeGrow.bind(view);view.maybeGrow=()=>{grows++;grow();};
    view.svg.ownerDocument={defaultView:{matchMedia:()=>{queries++;return {matches:false};}}};
    const wheel={...event(440,300),ctrlKey:true,deltaY:-120,stopPropagation(){}};
    view.onWheel(wheel);
    const initialBounds=bounds;
    for(let i=0;i<20;i++) {
      tick(8);if(i===9)view.onWheel({...wheel,clientX:480,clientY:340});
    }
    expect(bounds).toBe(initialBounds);expect(viewportBounds).toBe(1);expect(viewBoxes).toBe(0);
    expect(toolRenders).toBe(0);expect(grows).toBe(0);expect(queries).toBe(1);
    expect(view.zoomGroup.attributes.transform).toContain("matrix(");expect(view.zoomPreview).not.toBeNull();
    expect(view.surfaceEl.style.transform).toBeUndefined();
    tick(1000);
    expect(bounds).toBe(initialBounds+1);expect(toolRenders).toBe(1);expect(grows).toBe(1);
    expect(view.zoomGroup.attributes.transform).toBeUndefined();expect(view.scrollEl.classList.contains("is-zooming")).toBe(false);
    expect(frames.size).toBe(0);
    const settledBounds=bounds;for(let i=0;i<60;i++)tick(16);
    expect(bounds).toBe(settledBounds);expect(frames.size).toBe(0);
    view.requestZoom(view.zoom);expect(frames.size).toBe(0);expect(bounds).toBe(settledBounds);
  });

  test("preview reuses every ink layer and restores them after an interruption without clipping to the old SVG", () => {
    const {view,event,tick}=zoomHarness("free-dots");view.contentEl=new Element();
    view.contentEl.appendChild(view.scrollEl);view.scrollEl.appendChild(view.surfaceEl);view.surfaceEl.appendChild(view.svg);
    const groups=[view.debugGroup,view.nodeGroup,view.wetGroup,view.activeGroup,view.toolGroup];
    const ink=view.wetGroup.appendChild(new Element());
    for(const group of groups)view.svg.appendChild(group);
    view.requestZoom(.5,{x:400,y:300});tick(32);
    const layer=view.zoomLayer;
    expect(layer.parentNode).toBe(view.contentEl);expect(view.zoomSvg.parentNode).toBe(layer);
    expect(view.zoomGroup.children).toEqual(groups);expect(ink.parentNode).toBe(view.wetGroup);
    expect(view.zoomGroup.parentNode).toBe(view.zoomSvg);expect(view.zoomSvg.attributes.viewBox).toBe("0 0 800 600");
    const point=view.getPoint(event(400,300));view.onPointerDown(event(400,300,"pointerdown"));
    expect(view.zoomPreview).toBeNull();expect(view.zoomLayer).toBeNull();expect(layer.parentNode).toBeNull();
    expect(view.zoomGroup.parentNode).toBe(view.svg);expect(view.zoomGroup.children).toEqual(groups);
    expect(view.activePoints[0].x).toBeCloseTo(point.x,8);expect(view.activePoints[0].y).toBeCloseTo(point.y,8);
  });

  test("zooming out at the bottom of paper reserves the displayed extent before committing", () => {
    const {view,event}=zoomHarness();view.setSurfaceHeight(2400);
    view.scrollEl.scrollTop=view.scrollEl.scrollHeight-view.scrollEl.clientHeight;
    view.beginZoomPreview({x:400,y:300});view.previewZoom(.25);
    const before=view.getPoint(event(400,300));view.stopSmoothZoom();const after=view.getPoint(event(400,300));
    expect(after.x).toBeCloseTo(before.x,8);expect(after.y).toBeCloseTo(before.y,8);
    expect(view.surfaceHeight).toBeGreaterThan(2400);
  });

  test("ordinary dragging starts no smooth-navigation loop and keeps a stable zero translation instead of toggling transforms", () => {
    const {view,event,tick,frames}=zoomHarness();view.scrollEl.scrollTop=800;
    let calls=0;const writes=[];
    view.surfaceEl.style=new Proxy(view.surfaceEl.style,{set(target,key,value){writes.push([key,value]);target[key]=value;return true;}});
    const apply=view.updateCanvasViewport.bind(view);view.updateCanvasViewport=()=>{calls++;apply();};
    const mouse=y=>({...event(400,y,"pointermove"),pointerType:"mouse",buttons:2,button:2,stopPropagation(){}});
    view.onPointerDown({...mouse(300),type:"pointerdown"});
    for(let i=1;i<=32;i++)view.onPointerMove(mouse(300+i*.125));
    expect(frames.size).toBe(0);expect(calls).toBe(0);
    expect(view.zoomPreview).toBeNull();expect(view.wheelScroll).toBeNull();
    // Subpixel camera correction never alternates translate:none and translate:0,
    // which would change SVG paint containment on rounded-scroll Windows hosts.
    for(const [key,value] of writes)if(key==="translate")expect(value).not.toBe("");
    view.stopPanning();tick(1000);expect(frames.size).toBe(0);
  });

  test("zoom and wheel scrolling suspend pending recognition and resume only after settling", () => {
    for(const ctrlKey of [false,true]){
      const {view,event,tick}=zoomHarness();view.scrollEl.scrollTop=800;
      view.engine.document.addWetStroke(view.engine.document.createStroke([{x:0,y:0},{x:10,y:10}]));
      let cancelled=0,resumed=0;
      view.timerFrame=12;view.startTimer=()=>{resumed++;};
      view.cancelTimer=()=>{cancelled++;view.timerFrame=null;};
      view.onWheel({...event(440,300),ctrlKey,deltaY:-120,stopPropagation(){}});
      tick(32);view.onWheel({...event(440,300),ctrlKey,deltaY:-120,stopPropagation(){}});
      expect(cancelled).toBe(1);expect(resumed).toBe(0);
      tick(1000);expect(resumed).toBe(1);expect(view.navigationResumeTimer).toBe(false);
    }
  });

  test("notebook flicks cross every paper edge without clamping, hooks or moving pen-down at any zoom", () => {
    for (const zoom of [.5,1,2]) {
      for (const [start,end] of [[[100.3,250.7],[720.3,260.7]],[[540.3,250.7],[-80.3,260.7]],[[300.3,200.7],[310.3,-120.7]]]) {
        const {view,event,tick}=zoomHarness();view.setZoom(zoom);view.scrollEl.scrollTop=0;
        const screen=(x,y,type,t)=>{
          const rect=view.svg.getBoundingClientRect();
          return {...event(rect.left+x*view.zoom,rect.top+y*view.zoom,type),timeStamp:t};
        };
        view.onPointerDown(screen(...start,"pointerdown",1000));
        for(let i=1;i<20;i++) {
          const x=start[0]+(end[0]-start[0])*i/20,y=start[1]+(end[1]-start[1])*i/20;
          view.onPointerMove(screen(x,y,"pointermove",1000+i*5));
        }
        tick();view.onPointerEnd(screen(...end,"pointerup",1100));
        const raw=view.engine.getWetStrokes()[0];
        if(Math.hypot(end[0]-start[0],end[1]-start[1])>24*16){
          expect(raw.primitive).toBe("line");
          expect(raw.points[0].x).toBeCloseTo(start[0],8);
          expect(raw.points[0].y).toBeCloseTo(start[1],8);
        }else{
          expect(raw.primitive).toBeUndefined();
          expect(raw.points.at(-1).x).toBeCloseTo(end[0],8);
          expect(raw.points.at(-1).y).toBeCloseTo(end[1],8);
        }
        view.engine.preparePrimitiveStrokes();
        const line=view.engine.getWetStrokes()[0];
        expect(line.primitive).toBe("line");expect(line.points).toHaveLength(2);
        expect(line.points[0].x).toBeCloseTo(start[0],8);
        expect(line.points[0].y).toBeCloseTo(start[1],8);
        view.engine.compileWetStrokes();
        const saved=view.getViewData();view.setViewData(saved+" ",false);
        expect(view.engine.getContentStrokes()[0].points).toEqual(line.points);
      }
    }
  });

  test("Ctrl+wheel anchors the cursor, scales paper and grid, and keeps document data and paths intact", () => {
    for (const mode of ["a4-grid","free-dots"]) {
      const {view,event}=zoomHarness(mode);
      view.smoothZoom = false; view.smoothScroll = false;
      const stroke=view.engine.addStroke([{x:10,y:10},{x:30,y:20}]);
      view.renderAll();
      view.scrollEl.scrollLeft=mode==="free-dots"?1200:0;view.scrollEl.scrollTop=800;
      const anchor=event(mode==="a4-grid"?440:350,300), before=view.getPoint(anchor);
      const data=view.getViewData(),path=view.strokePaths.get(stroke.id),history=view.engine.history.entries.length;
      let prevented=0,stopped=0;
      view.onWheel({...anchor,ctrlKey:true,deltaY:-120,deltaMode:0,preventDefault(){prevented++;},stopPropagation(){stopped++;}});
      expect(view.zoom).toBeGreaterThan(1);
      expect(prevented).toBe(1);expect(stopped).toBe(1);
      expect(view.getPoint(anchor).x).toBeCloseTo(before.x,8);
      expect(view.getPoint(anchor).y).toBeCloseTo(before.y,8);
      expect(parseFloat(view.surfaceEl.style.width)).toBeCloseTo(view.surfaceWidth*view.zoom,8);
      expect(parseFloat(view.surfaceEl.style.backgroundSize)).toBeCloseTo(16*view.zoom,8);
      expect(view.getViewData()).toBe(data);
      expect(view.engine.history.entries.length).toBe(history);
      expect(view.strokePaths.get(stroke.id)).toBe(path);
      expect(view.dirty).toBe(false);
      view.onWheel({...anchor,deltaY:120});
      expect(prevented).toBe(1);
    }
  });

  test("Ctrl plus/minus, numpad and reset stay local to the active non-editable view and respect limits", () => {
    const {view}=zoomHarness();let prevented=0,stopped=0;
    view.smoothZoom = false;
    const key=(code,extra={})=>({code,ctrlKey:true,preventDefault(){prevented++;},stopPropagation(){stopped++;},...extra});
    view.onKeyDown(key("Equal"));expect(view.zoom).toBeCloseTo(1.2);
    view.onKeyDown(key("NumpadSubtract"));expect(view.zoom).toBeCloseTo(1);
    view.onKeyDown(key("NumpadAdd"));expect(view.zoom).toBeCloseTo(1.2);
    view.onKeyDown(key("Minus"));expect(view.zoom).toBeCloseTo(1);
    view.onKeyDown(key("Equal",{target:{tagName:"INPUT"}}));expect(view.zoom).toBe(1);
    view.onKeyDown(key("Equal",{target:{isContentEditable:true}}));expect(view.zoom).toBe(1);
    view.app.workspace.activeLeaf={};view.onKeyDown(key("Equal"));expect(view.zoom).toBe(1);
    view.app.workspace.activeLeaf=view.leaf;
    for(let i=0;i<20;i++) view.onKeyDown(key("Equal"));
    expect(view.zoom).toBe(4);
    view.onKeyDown(key("Digit0"));expect(view.zoom).toBe(1);
    view.setZoom(0.01);expect(view.zoom).toBe(0.25);
    view.onKeyDown(key("Numpad0"));expect(view.zoom).toBe(1);
    expect(prevented).toBe(stopped);
  });

  test("smooth zoom eases in and out, anchors every frame and preserves ink, grid and undo history", () => {
    for (const mode of ["a4-grid", "free-dots"]) {
      const {view, event, tick, frames} = zoomHarness(mode);
      const stroke = view.engine.addStroke([{x:10,y:10},{x:30,y:20}]); view.renderAll();
      view.scrollEl.scrollLeft = mode === "free-dots" ? 1200 : 0; view.scrollEl.scrollTop = 800;
      const anchor = event(440,300), before = view.getPoint(anchor), data = view.getViewData();
      const path = view.strokePaths.get(stroke.id), history = view.engine.history.entries.length;
      view.onWheel({...anchor, ctrlKey:true, deltaY:-120, deltaMode:0, stopPropagation(){}});
      expect(view.zoom).toBe(1); expect(frames.size).toBe(1);
      const deltas = []; let previous = 0;
      for (let i = 0; i < 90; i++) {
        tick(16);
        const current = Math.log(view.zoom); deltas.push(current - previous); previous = current;
        expect(view.getPoint(anchor).x).toBeCloseTo(before.x,8);
        expect(view.getPoint(anchor).y).toBeCloseTo(before.y,8);
        const displayedCell = parseFloat((view.zoomPaperEl || view.surfaceEl).style.backgroundSize);
        expect(displayedCell).toBeCloseTo(16*view.zoom,8);
        expect(view.zoom).toBeLessThanOrEqual(Math.exp(.24) + 1e-9);
      }
      expect(deltas[1]).toBeGreaterThan(deltas[0]); expect(deltas[2]).toBeGreaterThan(deltas[1]);
      expect(deltas[10]).toBeLessThan(deltas[4]); expect(deltas[20]).toBeLessThan(deltas[10]);
      expect(view.zoom).toBeCloseTo(Math.exp(.24),10); expect(frames.size).toBe(0);
      expect(view.getViewData()).toBe(data); expect(view.engine.history.entries.length).toBe(history);
      expect(view.strokePaths.get(stroke.id)).toBe(path); expect(view.dirty).toBe(false);
    }
  });

  test("wheel bursts accumulate on the destination without resetting velocity and are frame-rate independent", () => {
    const results = [];
    for (const interval of [4, 8, 16, 32]) {
      const {view, event, tick, frames} = zoomHarness("free-dots");
      view.scrollEl.scrollLeft = 1200; view.scrollEl.scrollTop = 800;
      const wheel = deltaY => view.onWheel({...event(440,300), ctrlKey:true, deltaY, deltaMode:0, stopPropagation(){}});
      wheel(-120);
      for (let time = 0; time < 64; time += interval) tick(interval);
      const velocity = view.zoomMotion.sample(64).velocity;
      wheel(-120);
      expect(view.zoomMotion.sample(64).velocity).toBeCloseTo(velocity,12); expect(frames.size).toBe(1);
      for (let time = 64; time < 160; time += interval) tick(interval);
      results.push(view.zoom);
      tick(1000); expect(view.zoom).toBeCloseTo(Math.exp(.48),10); expect(frames.size).toBe(0);
    }
    for (const value of results) expect(value).toBeCloseTo(results[0],10);
  });

  test("smooth keyboard zoom accumulates repeats, resets to exactly 100% and respects limits", () => {
    const {view, tick} = zoomHarness();
    const key = code => view.onKeyDown({code,ctrlKey:true,preventDefault(){},stopPropagation(){}});
    for (let i=0;i<3;i++) key("Equal");
    expect(view.zoom).toBe(1); tick(1600); expect(view.zoom).toBeCloseTo(1.2**3,10);
    for (let i=0;i<30;i++) key("Equal");
    tick(1600); expect(view.zoom).toBe(4);
    for (let i=0;i<40;i++) key("Minus");
    tick(1600); expect(view.zoom).toBe(.25);
    key("Numpad0"); tick(1600); expect(view.zoom).toBe(1); expect(view.zoomFrame).toBeNull();
  });

  test("zoom has a heavier tail while ordinary wheel scrolling keeps its response", () => {
    const {view,event,tick}=zoomHarness("free-dots");view.scrollEl.scrollLeft=1200;view.scrollEl.scrollTop=800;
    view.onWheel({...event(440,300),ctrlKey:true,deltaY:-120,stopPropagation(){}});
    tick(160);const progress=Math.log(view.zoom)/.24;
    expect(progress).toBeGreaterThan(.5);expect(progress).toBeLessThan(.6);
    tick(640);expect(view.zoomMotion).not.toBeNull();tick(600);expect(view.zoomMotion).toBeNull();
    view.onWheel({...event(440,300),deltaY:120,stopPropagation(){}});
    expect(view.wheelScroll.y.decayMs).toBe(55);
  });

  test("smooth navigation cancels at the displayed position on input, blur, settings, reload and close", async () => {
    for (const scroll of [false,true]) for (const reason of ["ink","drag","space","escape","blur","settings","reload","close","direct"]) {
      const {view, event, tick, frames} = zoomHarness(); view.scrollEl.scrollTop = 800;
      const saved = view.getViewData(); view.saveNow = async () => {};
      view.onWheel({...event(440,300),ctrlKey:!scroll,deltaY:-120,deltaMode:0,stopPropagation(){}});
      tick(32);
      const zoom = view.zoom, point = view.getPoint(event(440,300));
      if (reason === "ink") view.onPointerDown(event(440,300,"pointerdown"));
      else if (reason === "drag") view.startPanning({...event(440,300,"pointerdown"),buttons:2,stopPropagation(){}});
      else if (reason === "space") view.onKeyDown({code:"Space",preventDefault(){},stopPropagation(){}});
      else if (reason === "escape") view.onKeyDown({code:"Escape",preventDefault(){}});
      else if (reason === "blur") view.onWindowBlur();
      else if (reason === "settings") view.applyDebugSettings({smoothZoom:false,smoothScroll:false});
      else if (reason === "reload") view.setViewData(saved+" ",false);
      else if (reason === "close") await view.onClose();
      else view.setZoom(2);
      expect(view.zoomFrame,`${scroll}:${reason}`).toBeNull(); expect(view.wheelScrollFrame).toBeNull();
      if (!["reload","direct"].includes(reason)) {
        const stopped = view.getPoint(event(440,300));
        expect(view.zoom).toBe(zoom); expect(stopped.x).toBeCloseTo(point.x,8); expect(stopped.y).toBeCloseTo(point.y,8);
      }
      const stoppedZoom = view.zoom, stoppedTop = view.scrollEl.scrollTop;
      tick(1000); expect(view.zoom).toBe(stoppedZoom); expect(view.scrollEl.scrollTop).toBe(stoppedTop);
      view.abortActiveStroke(); expect(frames.size).toBe(0);
    }
  });

  test("wheel scrolling eases across fractional pixels, handles all delta units and supports horizontal motion", () => {
    for (const mode of ["a4-grid","free-dots"]) for (const deltaMode of [0,1,2]) {
      const {view,event,tick,frames} = zoomHarness(mode); view.setZoom(2);
      const left = mode === "free-dots" ? 600 : 300;
      view.scrollEl.scrollLeft = left; view.scrollEl.scrollTop = 800;
      const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 600 : 1;
      const xUnit = deltaMode === 2 ? 800 : unit;
      const wheel = extra => view.onWheel({...event(440,300),deltaY:120.25/unit,deltaMode,stopPropagation(){},...extra});
      const before = view.getPoint(event(440,300)), data = view.getViewData();
      wheel({}); expect(view.scrollEl.scrollTop).toBe(800);
      tick(16); const first = view.scrollEl.scrollTop - 800;
      tick(16); expect(view.scrollEl.scrollTop - 800 - first).toBeGreaterThan(first);
      tick(1000); expect(view.scrollEl.scrollTop).toBeCloseTo(920.25,8);
      wheel({shiftKey:true}); tick(1000); expect(view.scrollEl.scrollLeft).toBeCloseTo(left+120.25,8);
      wheel({deltaX:31.125/xUnit,deltaY:-.375/unit}); tick(1000);
      expect(view.scrollEl.scrollLeft).toBeCloseTo(left+151.375,8); expect(view.scrollEl.scrollTop).toBeCloseTo(919.875,8);
      const after = view.getPoint(event(440,300));
      expect(after.x-before.x).toBeCloseTo(151.375/2,8); expect(after.y-before.y).toBeCloseTo(119.875/2,8);
      expect(view.getViewData()).toBe(data); expect(view.zoom).toBe(2); expect(frames.size).toBe(0);
    }
  });

  test("free-canvas scroll survives origin growth, and blocked paper momentum does not delay reversal", () => {
    const {view,event,tick} = zoomHarness("free-dots");
    view.scrollEl.scrollLeft = 300; view.scrollEl.scrollTop = 300;
    const anchor = event(440,300), before = view.getPoint(anchor);
    view.onWheel({...anchor,deltaY:-240,deltaX:-240,stopPropagation(){}});
    for(let i=0;i<50;i++) tick(16);
    const after = view.getPoint(anchor);
    expect(after.x).toBeCloseTo(before.x-240,8); expect(after.y).toBeCloseTo(before.y-240,8);
    expect(view.canvasOrigin.x).toBeLessThan(-1200); expect(view.canvasOrigin.y).toBeLessThan(-1200);
    const paper = zoomHarness(); paper.view.scrollEl.scrollTop=1;
    paper.view.onWheel({...paper.event(440,300),deltaY:-240,stopPropagation(){}}); paper.tick(32);
    expect(paper.view.scrollEl.scrollTop).toBe(0);
    paper.view.onWheel({...paper.event(440,300),deltaY:10,stopPropagation(){}}); paper.tick(16);
    expect(paper.view.scrollEl.scrollTop).toBeGreaterThan(0);
  });

  test("rounded Windows scroll offsets retain subpixel wheel motion and the zoom anchor throughout the tail", () => {
    const {view,event,tick,frames} = zoomHarness(); let top=800;
    Object.defineProperty(view.scrollEl,"scrollTop",{get:()=>top,set:value=>{top=Math.max(0,Math.round(value));}});
    const anchor=event(440,300),before=view.getPoint(anchor);
    view.onWheel({...anchor,deltaY:.375,stopPropagation(){}});
    let previous=before.y;
    for(let i=0;i<60;i++) {
      tick(8); const point=view.getPoint(anchor);
      expect(point.y).toBeGreaterThanOrEqual(previous-1e-10); previous=point.y;
    }
    expect(view.getPoint(anchor).y).toBeCloseTo(before.y+.375,8); expect(frames.size).toBe(0);
    const zoomAnchor=view.getPoint(anchor);
    view.onWheel({...anchor,ctrlKey:true,deltaY:-120,stopPropagation(){}});
    for(let i=0;i<160;i++) {
      tick(8); const point=view.getPoint(anchor);
      expect(point.x).toBeCloseTo(zoomAnchor.x,8); expect(point.y).toBeCloseTo(zoomAnchor.y,8);
    }
    expect(frames.size).toBe(0);
  });

  test("zoom direction changes and cursor movement preserve continuity and settle at the accumulated destination", () => {
    const {view,event,tick,frames} = zoomHarness("free-dots");
    view.scrollEl.scrollLeft=1200;view.scrollEl.scrollTop=800;
    const wheel=(point,deltaY)=>view.onWheel({...point,ctrlKey:true,deltaY,stopPropagation(){}});
    wheel(event(440,300),-120);tick(48);
    const anchor=event(580,380),before=view.getPoint(anchor),zoom=view.zoom;
    wheel(anchor,120); expect(view.zoom).toBe(zoom);
    for(let i=0;i<160;i++) {
      tick(8);const point=view.getPoint(anchor);
      expect(point.x).toBeCloseTo(before.x,8);expect(point.y).toBeCloseTo(before.y,8);
      expect(view.zoom).toBeGreaterThanOrEqual(1-1e-10);
    }
    expect(view.zoom).toBe(1);expect(frames.size).toBe(0);
  });

  test("disabled or reduced-motion navigation stays immediate and ordinary scrolling remains native", () => {
    for (const reduced of [false,true]) {
      const {view,event,frames} = zoomHarness(); let prevented=0;
      if (reduced) view.svg.ownerDocument = {defaultView:{matchMedia:()=>({matches:true})}};
      else { view.smoothZoom=false; view.smoothScroll=false; }
      const wheel = {...event(440,300),deltaY:-120,deltaMode:0,preventDefault(){prevented++;},stopPropagation(){}};
      view.onWheel({...wheel,ctrlKey:true}); expect(view.zoom).toBeCloseTo(Math.exp(.24),10);
      view.onWheel(wheel); expect(prevented).toBe(1); expect(frames.size).toBe(0);
    }
  });

  test("pen input is in document coordinates at every zoom, with raw subpixel samples, undo and reload", () => {
    for (const zoom of [0.25,0.5,1,2,4]) {
      const {view,event,tick}=zoomHarness();
      view.setZoom(zoom);
      const screen=(x,y,type)=>{
        const rect=view.svg.getBoundingClientRect();
        return event(rect.left+x*view.zoom,rect.top+y*view.zoom,type);
      };
      view.onPointerDown(screen(100.123,200.456,"pointerdown"));
      view.onPointerMove(screen(102.123,201.456));tick();
      view.onPointerEnd(screen(105.123,203.456,"pointerup"));
      const stroke=view.engine.getContentStrokes()[0];
      expect(stroke.points[0].x).toBeCloseTo(100.123,8);
      expect(stroke.points[0].y).toBeCloseTo(200.456,8);
      expect(stroke.points.at(-1).x).toBeCloseTo(105.123,8);
      const saved=view.getViewData();
      expect(view.engine.undo()).toBe("stroke");expect(view.engine.getContentStrokes()).toHaveLength(0);
      view.engine.redo();view.setViewData(saved+" ",false);
      expect(view.zoom).toBe(zoom);
      expect(view.engine.getContentStrokes()[0].points).toEqual(stroke.points);
    }
  });

  test("free paper extends towards negative coordinates at zoom without moving content under the cursor", () => {
    const {view,event}=zoomHarness("free-dots");view.setZoom(2);
    view.scrollEl.scrollLeft=100;view.scrollEl.scrollTop=100;
    const pointer=event(300,250);pointer.timeStamp=1234;
    const before=view.getPoint(pointer),height=view.canvasHeight();
    view.maybeGrow();
    expect(view.getPoint(pointer)).toEqual(before);
    expect(view.canvasHeight()).toBe(height);
    expect(view.surfaceEl.style.width).toBe(`${view.surfaceWidth*2}px`);
  });

  test("changing zoom during a stroke preserves its earlier samples and keeps later pen input aligned", () => {
    const {view,event,tick}=zoomHarness();
    const point=(x,y,type)=>{
      const rect=view.svg.getBoundingClientRect();
      return event(rect.left+x*view.zoom,rect.top+y*view.zoom,type);
    };
    view.onPointerDown(point(120,200,"pointerdown"));
    view.onPointerMove(point(122,201));tick();
    view.setZoom(2);view.renderAll();
    view.onPointerMove(point(124,202));tick();
    expect(view.activePoints.map(({x,y})=>[x,y])).toEqual([[120,200],[122,201],[124,202]]);
    expect(view.activeGroup.children).toEqual([view.activePath]);
    view.onPointerEnd(point(126,203,"pointerup"));
    expect(view.engine.getContentStrokes()[0].points.map(({x,y})=>[x,y])).toEqual([[120,200],[122,201],[124,202],[126,203]]);
  });

  test("display smoothing retains deliberate corners, endpoints, dots and pen reversals", () => {
    const {view}=zoomHarness();
    for(const points of [[{x:0,y:0},{x:20,y:0},{x:20,y:20}],
      [{x:0,y:0},{x:20,y:0},{x:0,y:0}]]) {
      const data=view.pathData(points,true);
      expect(data).not.toContain(" Q ");
      expect(data).toContain(" L 20 0");
      expect(data.startsWith("M 0 0")).toBe(true);
      expect(data.endsWith(` L ${points.at(-1).x} ${points.at(-1).y}`)).toBe(true);
    }
    expect(view.pathData([],true)).toBe("");
    expect(view.pathData([{x:3,y:7}],true)).toBe("M 3 7 L 3.01 7");
    for(const smooth of [false,true]){
      const data=view.pathData([{x:0,y:0},{x:10,y:0},{x:100,y:100,move:true},{x:110,y:100}],smooth);
      expect(data).toContain(" M 100 100");expect(data).not.toContain(" L 100 100");
    }
  });

  test("ink thickness scales with the document and rendering smooths only handwriting without mutating samples", () => {
    const {view,event,tick}=zoomHarness();view.setZoom(2);
    view.scrollEl.scrollTop=0;
    const points=[{x:10,y:10},{x:11,y:10},{x:11,y:11},{x:12,y:11},{x:12,y:12}];
    const stroke=view.engine.document.createStroke(points),before=JSON.stringify(stroke);
    const ink=view.createStrokePath(stroke);
    expect(ink.attributes.d).toContain(" Q ");
    expect(JSON.stringify(stroke)).toBe(before);
    expect(view.createStrokePath({...stroke,id:"line",primitive:"line"}).attributes.d).not.toContain(" Q ");
    const rect=view.svg.getBoundingClientRect();
    view.onPointerDown(event(rect.left+20,rect.top+20,"pointerdown"));
    for(const point of points.slice(1)) view.onPointerMove(event(rect.left+point.x*2,rect.top+point.y*2));
    tick();
    expect(view.activePath.attributes.d).toBe(ink.attributes.d);
    const css=fs.readFileSync(path.resolve(__dirname,"../styles.css"),"utf8");
    expect(css.match(/\.graphite-stroke\s*\{([^}]+)/)[1]).toMatch(/vector-effect:\s*none/);
    view.abortActiveStroke();
  });
});
