const { describe, test, expect } = require("bun:test");
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const { createRequire } = require("module");
const { ENGINE_DEFAULTS } = require("../engine");

class Element {
  constructor() {
    this.children = []; this.attributes = {}; this.style = {}; this.classes = new Set();
    this.style.setProperty = (key,value) => { this.style[key]=value; };
    this.classList = {
      add: (...names) => names.forEach((name) => this.classes.add(name)),
      remove: (...names) => names.forEach((name) => this.classes.delete(name)),
      contains: (name) => this.classes.has(name),
      toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name)
    };
    this.scrollTop = 0; this.scrollLeft = 0; this.clientHeight = 800; this.clientWidth = 800; this.events = {};
  }
  setAttribute(name, value) { this.attributes[name] = value; }
  appendChild(child) { if (child.parentNode) child.parentNode.removeChild(child); this.children.push(child); child.parentNode = this; return child; }
  removeChild(child) { this.children.splice(this.children.indexOf(child),1); child.parentNode = null; }
  get firstChild() { return this.children[0]; }
  getBoundingClientRect() { return { left:0, top:0, right:800, bottom:1000 }; }
  setPointerCapture(id) { this.pointerId = id; }
  hasPointerCapture(id) { return this.pointerId === id; }
  releasePointerCapture() { this.pointerId = null; }
  createEl(tag, options = {}) {
    const element = new Element(); element.tagName = tag; element.textContent = options.text;
    if (options.cls) element.classList.add(...options.cls.split(" "));
    return this.appendChild(element);
  }
  createDiv(options) { return this.createEl("div", options); }
  createSpan(options) { return this.createEl("span", options); }
  addEventListener(name, handler) { this.events[name]=handler; }
  empty() { while (this.firstChild) this.removeChild(this.firstChild); }
}

function harness(mode = "free-dots") {
  const frames = new Map(); let frameId = 0;
  const timers = new Map(); let timerId = 0, now = 0;
  const sourcePath = path.resolve(__dirname,"../src/main.js");
  const nativeRequire = createRequire(sourcePath);
  const context = {
    module:{exports:{}}, console, performance,
    setTimeout:(fn,delay) => { timers.set(++timerId,{fn,at:now+delay});return timerId; },
    clearTimeout:id => timers.delete(id),
    requestAnimationFrame: (fn) => { frames.set(++frameId,fn); return frameId; },
    cancelAnimationFrame: (id) => frames.delete(id),
    document: { createElementNS: () => new Element() },
    require: (name) => name === "obsidian" ? { Modal:class {}, Plugin:class {}, TextFileView:class {}, Notice:class {} }
      : name === "../src/legacy-settings.js" ? { DEFAULT_DEBUG_SETTINGS:ENGINE_DEFAULTS, GraphiteDebugSettingsTab:class {} }
      : name === "./symbol-recorder" ? { SymbolRecorderModal:class {} }
      : nativeRequire(name)
  };
  vm.runInNewContext(fs.readFileSync(sourcePath,"utf8") + "\nmodule.exports.GraphiteView = GraphiteView;",context);
  const view = new context.module.exports.GraphiteView({}, {debugSettings:{...ENGINE_DEFAULTS,cellSize:16,smoothingCells:0,blockingMaxGapCells:0,scratchErase:true}});
  if (mode) view.engine.setCanvas({mode});
  view.ready = true;
  for (const key of ["svg","scrollEl","surfaceEl","debugGroup","nodeGroup","wetGroup","activeGroup","hintEl"]) view[key] = new Element();
  view.startTimer = () => {}; view.cancelTimer = () => { view.cancelPreviewWork(); };
  const tick = () => { const pending = Array.from(frames.values()); frames.clear(); pending.forEach((fn) => fn()); };
  const event = (x,y,type="pointermove") => ({ clientX:x,clientY:y,timeStamp:Date.now(),pressure:0.5,pointerId:1,isPrimary:true,button:0,type,preventDefault(){} });
  const gesture = [[0,32],[12,68],[24,32],[36,68],[48,32],[60,68],[72,32],[84,68],[96,32]];
  const draw = () => {
    view.onPointerDown(event(...gesture[0],"pointerdown"));
    for (const point of gesture.slice(1)) view.onPointerMove(event(...point));
    tick();
  };
  const advance = ms => {
    now += ms;
    for (const [id,timer] of [...timers].sort((a,b) => a[1].at-b[1].at)) {
      if (timer.at <= now && timers.delete(id)) timer.fn();
    }
  };
  return { view, tick, event, draw, frames, advance, timers };
}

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

  test("adaptive compiled ellipse redraws after inline and worker previews and redo without another timer",async()=>{
    const {BackgroundEngine}=require("../engine/background");
    for(const worker of [false,true]){
      const {view,tick}=harness(),background=worker?new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js")):null;
      try{
        view.engine.addStroke(Array.from({length:81},(_,i)=>({x:300+100*Math.cos(i*Math.PI/40),y:300+100*Math.sin(i*Math.PI/40)})));
        view.engine.compileWetStrokes();view.renderAll();
        const node=view.engine.getNodes()[0],stroke=node.strokes[0],oldPath=view.strokePaths.get(stroke.id).attributes.d;
        view.engine.addStroke([{x:280,y:300},{x:425,y:300}],{preserveInk:true});
        if(background)view.runBackground=operation=>background.run(operation,view.engine.options,{
          wetStrokes:view.engine.getWetStrokes(),nodes:view.engine.getNodes(),canvas:view.engine.document.canvas});
        await view.prepareVdbPreview({symbols:false});tick();
        const expanded={...node.ellipse},newPath=view.strokePaths.get(stroke.id).attributes.d;
        expect(newPath).not.toBe(oldPath);expect(view.dirty).toBe(true);
        view.saveNow=async()=>{};
        await view.undo();expect(view.strokePaths.get(stroke.id).attributes.d).toBe(oldPath);
        await view.redo();
        expect(view.engine.getNodes()[0].ellipse).toEqual(expanded);
        expect(view.strokePaths.get(stroke.id).attributes.d).toBe(newPath);
      }finally{background?.close();}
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

  test("deferred recognition is cancelled when writing resumes and can run again", () => {
    const {view,event,tick,frames} = harness();
    view.engine.addStroke([{x:0,y:50},{x:200,y:50}]);
    view.renderAll();
    view.prepareVdbPreview();
    expect(view.previewJob).not.toBeNull();
    view.onPointerDown(event(0,100,"pointerdown"));
    expect(view.previewJob).toBeNull();
    expect(frames.size).toBe(0);
    view.abortActiveStroke();
    view.prepareVdbPreview(); tick();
    expect(view.previewJob).toBeNull();
    expect(view.engine.getWetStrokes()[0].primitive).toBe("line");
  });

  test("primitive preview waits 650ms after pen-up, bypasses symbols and cancels on resumed input", () => {
    const {view,tick,advance,timers,event}=harness();
    view.engine.configure({symbols:{enabled:true}});
    view.engine.addStroke([{x:200,y:200},{x:420,y:201}]);view.renderAll();
    let calls=0;const recognize=view.engine.prepareSymbolStrokes.bind(view.engine);
    view.engine.prepareSymbolStrokes=(...args)=>{calls++;return recognize(...args);};
    view.scheduleVdbPreview();
    advance(649);tick();expect(view.engine.getWetStrokes()[0].primitive).toBeUndefined();
    advance(1);tick();expect(view.engine.getWetStrokes()[0].primitive).toBe("line");
    expect(calls).toBe(0);
    advance(850);tick();expect(calls).toBeGreaterThan(0);
    view.scheduleVdbPreview();
    // Use the real cancellation method rather than the harness's lightweight stub.
    Object.getPrototypeOf(view).cancelTimer.call(view);
    expect(timers.size).toBe(0);
    view.onPointerDown(event(500,500,"pointerdown"));
    advance(2000);tick();expect(view.previewJob).toBeNull();
    view.abortActiveStroke();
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
      const {view,event,tick,advance}=harness(mode);
      view.engine.configure({symbols:{enabled:true},scratchErase:false,arrowGestures:false});
      view.cancelTimer=()=>Object.getPrototypeOf(view).cancelTimer.call(view);
      view.startTimer=()=>view.scheduleVdbPreview();view.saveNow=async()=>{};
      const circle=Array.from({length:49},(_,i)=>[20+4*Math.cos(i*Math.PI/24),100+4*Math.sin(i*Math.PI/24)]);
      view.onPointerDown(event(...circle[0],"pointerdown"));
      for(const p of circle.slice(1,-1))view.onPointerMove(event(...p));
      view.onPointerEnd(event(...circle.at(-1),"pointerup"));
      const marker=view.engine.getWetStrokes()[0],original=marker.points;
      advance(650);tick();advance(850);tick();
      expect(view.engine.getContentStrokes()[0].symbol).toBeUndefined();
      advance(10000);await view.compileAndSave();
      expect(view.engine.getNodes()).toHaveLength(0);expect(view.engine.getWetStrokes()[0].points).toEqual(original);
      view.onPointerDown(event(30,92,"pointerdown"));
      for(const p of [[40,108],[50,92],[60,108],[70,92]])view.onPointerMove(event(...p));
      view.onPointerEnd(event(80,108,"pointerup"));
      advance(649);tick();expect(view.engine.getContentStrokes().find(s=>s.id===marker.id).symbol).toBeUndefined();
      advance(1);tick();advance(850);tick();
      const clean=view.engine.getContentStrokes().find(s=>s.id===marker.id);
      expect(clean.symbol?.value).toBe("◦");
      expect(view.strokePaths.get(clean.id).attributes.d).toBe(view.pathData(clean.points));
      expect(view.engine.undo()).toBe("symbols");expect(view.engine.getWetStrokes().find(s=>s.id===marker.id).points).toEqual(original);
    }
  });

  test("another standalone line restarts the full pause while finished figures render immediately", () => {
    const {view,event,tick,advance}=harness();
    view.cancelTimer=()=>Object.getPrototypeOf(view).cancelTimer.call(view);
    view.startTimer=()=>view.scheduleVdbPreview();
    view.engine.configure({scratchErase:false,lineMinVoxels:4});
    view.onPointerDown(event(20,100,"pointerdown"));view.onPointerEnd(event(240,100,"pointerup"));
    advance(500);tick();
    view.onPointerDown(event(20,220,"pointerdown"));advance(200);tick();
    expect(view.engine.getWetStrokes()[0].primitive).toBeUndefined();
    view.onPointerEnd(event(240,220,"pointerup"));
    advance(649);tick();expect(view.engine.getWetStrokes().every(s=>!s.primitive)).toBe(true);
    advance(1);tick();expect(view.engine.getWetStrokes().map(s=>s.primitive)).toEqual(["line","line"]);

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
});

describe("paper view layout", () => {
  test("blank paper offers two accessible choices, defaults to A4 and dismisses in one click", async () => {
    const {view}=harness(null); view.contentEl=new Element();
    view.buildCanvasChooser(); view.applyCanvasLayout(); view.updateHint();
    expect(view.canvasButtons.size).toBe(2);
    expect(view.canvasButtons.get("a4-grid").attributes["aria-pressed"]).toBe("true");
    expect(view.surfaceWidth).toBe(640);
    expect(view.surfaceEl.style["--graphite-cell-size"]).toBe("16px");
    expect(view.surfaceEl.style["--graphite-margin-width"]).toBe("64px");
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
  scroll.clientWidth = 800; scroll.clientHeight = 600;
  scroll.getBoundingClientRect = () => ({left:40,top:60,right:840,bottom:660});
  let left = 0, top = 0;
  Object.defineProperties(scroll, {
    scrollLeft: {get:()=>left,set:(value)=>{left=Math.max(0,Math.min(value,parseFloat(view.surfaceEl.style.width)-scroll.clientWidth));}},
    scrollTop: {get:()=>top,set:(value)=>{top=Math.max(0,Math.min(value,parseFloat(view.surfaceEl.style.height)+(mode==="a4-grid"?24:0)-scroll.clientHeight));}}
  });
  view.svg.getBoundingClientRect = () => {
    const width=parseFloat(view.surfaceEl.style.width),height=parseFloat(view.surfaceEl.style.height);
    const x=40+(mode==="a4-grid"?Math.max(0,(scroll.clientWidth-width)/2):0)-scroll.scrollLeft;
    const y=60+(mode==="a4-grid"?24:0)-scroll.scrollTop;
    return {left:x,top:y,width,height,right:x+width,bottom:y+height};
  };
  view.app={workspace:{activeLeaf:view.leaf}};
  return result;
}

describe("canvas zoom", () => {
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
      expect(parseFloat(view.surfaceEl.style["--graphite-cell-size"])).toBeCloseTo(16*view.zoom,8);
      expect(parseFloat(view.surfaceEl.style["--graphite-margin-width"])).toBeCloseTo(64*view.zoom,8);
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
  });

  test("new ink keeps a fixed screen width and rendering smooths only handwriting without mutating samples", () => {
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
    expect(css.match(/\.graphite-stroke\s*\{([^}]+)/)[1]).toMatch(/vector-effect:\s*non-scaling-stroke/);
    view.abortActiveStroke();
  });
});
