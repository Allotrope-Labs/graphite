const { test, expect } = require("bun:test");
const fs = require("fs"), vm = require("vm"), path = require("path");
const { createRequire } = require("module");
const { normalizeSymbolSettings, cleanSample } = require("../engine/symbol-templates");
const { DEFAULT_TEMPLATES } = require("../engine/symbol-catalog");

class Element {
  constructor() { this.children = []; this.events = {}; this.attributes = {}; this.classList = { add() {} }; }
  createEl(tag, options = {}) { const el = new Element(); el.tag = tag; el.value = options.value; el.textContent = options.text;
    for (const [key,value] of Object.entries(options.attr || {})) el.setAttribute(key,value);
    this.children.push(el); return el; }
  createDiv(options) { return this.createEl("div", options); }
  appendChild(el) { this.children.push(el); }
  empty() { this.children = []; }
  replaceChildren() { this.empty(); }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(name, handler) { this.events[name] = handler; }
  removeEventListener(name) { delete this.events[name]; }
  querySelectorAll(selector) { return this.children.flatMap(child=>[...(selector.split(",").includes(child.tag)?[child]:[]),...child.querySelectorAll(selector)]); }
  setPointerCapture(id) { this.pointer = id; }
  hasPointerCapture(id) { return this.pointer === id; }
  releasePointerCapture() { this.pointer = null; }
  getBoundingClientRect() { return { left: 10, top: 20, width: 192, height: 240 }; }
}

function harness(settings = {}) {
  const filename = path.resolve(__dirname, "../src/symbol-recorder.js"), nativeRequire = createRequire(filename);
  class Modal { constructor() { this.contentEl = new Element(); this.modalEl = new Element(); } close() { this.onClose(); } }
  const notices = [];
  const context = { module: { exports: {} }, setTimeout, document: { createElementNS: () => new Element() },
    require: (name) => name === "obsidian" ? { Modal, Notice: class { constructor(text) { notices.push(text); } } } : nativeRequire(name) };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), context);
  const plugin = { symbolSettings: normalizeSymbolSettings(settings), saves: 0,
    async updateSymbolSettings(partial) { this.symbolSettings = normalizeSymbolSettings({ ...this.symbolSettings, ...partial }); this.saves += 1; } };
  const { PenRecorder, SymbolRecorderModal } = context.module.exports;
  const event = (x, y, id = 1) => ({ clientX: x, clientY: y, pointerId: id, pressure: 0.7, timeStamp: 123, preventDefault() {} });
  return { plugin, PenRecorder, SymbolRecorderModal, event, notices };
}

test("recorder maps letterboxed coordinates, collects multiple pen strokes and discards cancelled input", () => {
  const { PenRecorder, event } = harness();
  const recorder = new PenRecorder(new Element());
  recorder.down(event(20, 90)); recorder.move(event(50, 110)); recorder.end(event(80, 130));
  expect(recorder.strokes).toHaveLength(1);
  expect(recorder.strokes[0][0]).toEqual({ x: 20, y: 20, pressure: 0.7, t: 123 });
  expect(recorder.strokes[0].at(-1).x).toBe(140);
  recorder.down(event(30, 100)); recorder.end(event(70, 140)); expect(recorder.strokes).toHaveLength(2);
  recorder.down(event(40, 100)); recorder.cancel(event(80, 150)); expect(recorder.strokes).toHaveLength(2);
  recorder.undo(); expect(recorder.strokes).toHaveLength(1);
  recorder.clear(); expect(recorder.strokes).toHaveLength(0);
  recorder.destroy(); expect(Object.keys(recorder.svg.events)).toHaveLength(0);
});

test("letterbox padding and pen-up outside the pad cannot add stray calibration taps", () => {
  const { PenRecorder, event } = harness();
  const recorder=new PenRecorder(new Element());
  recorder.down(event(30,210));recorder.end(event(30,210));
  expect(recorder.strokes).toHaveLength(0);
  recorder.down(event(30,100));recorder.move(event(30,220));recorder.end(event(30,220));
  expect(recorder.strokes).toHaveLength(1);
  expect(recorder.strokes[0]).toHaveLength(1);
  expect(recorder.strokes[0][0].y).toBe(40);
});

test("calibration resumes saved progress and only explicit save records a multi-stroke example", async () => {
  const filled = DEFAULT_TEMPLATES.templates.filter((item) => ["□", "✓"].includes(item.symbol))
    .flatMap((item) => Array.from({ length: 5 }, () => cleanSample(item)));
  const { plugin, SymbolRecorderModal, event } = harness({ samples: filled });
  const modal = new SymbolRecorderModal({}, plugin); modal.onOpen();
  expect(modal.symbols[modal.index]).toBe("✗");
  modal.recorder.down(event(20, 100)); modal.recorder.end(event(80, 140));
  modal.recorder.down(event(80, 100)); modal.recorder.end(event(20, 140));
  expect(plugin.saves).toBe(0);
  await modal.saveExample(); expect(plugin.saves).toBe(1);
  expect(plugin.symbolSettings.samples.at(-1).symbol).toBe("✗");
  expect(plugin.symbolSettings.samples.at(-1).strokes).toHaveLength(2);
  expect(plugin.symbolSettings.samples).toHaveLength(11);
  modal.close();
  const resumed = new SymbolRecorderModal({}, plugin); expect(resumed.symbols[resumed.index]).toBe("✗");
});

test("debug recordings remain separate from personal calibration and save failures allow retry", async () => {
  const { plugin, SymbolRecorderModal, event, notices } = harness();
  const modal = new SymbolRecorderModal({}, plugin, { debug: true }); modal.onOpen();
  modal.recorder.down(event(20, 100)); modal.recorder.end(event(80, 140));
  const save = plugin.updateSymbolSettings;
  plugin.updateSymbolSettings = async () => { throw new Error("disk full"); };
  await modal.saveExample(); expect(modal.saveButton.disabled).toBe(false); expect(notices).toHaveLength(1);
  plugin.updateSymbolSettings = save;
  await modal.saveExample(); expect(plugin.symbolSettings.samples).toHaveLength(0);
  expect(plugin.symbolSettings.debugSamples).toHaveLength(1);
  expect(plugin.symbolSettings.debugSamples[0].source).toBe("recorded");
});

test("failed sample saves keep the current ink, block concurrent actions and recover controls",async()=>{
  const {plugin,SymbolRecorderModal,event,notices}=harness(),modal=new SymbolRecorderModal({},plugin);modal.onOpen();
  modal.recorder.down(event(20,100));modal.recorder.end(event(80,140));const recorder=modal.recorder,ink=JSON.stringify(recorder.strokes);
  let reject;plugin.updateSymbolSettings=()=>new Promise((_,no)=>{reject=no;});const saving=modal.saveExample();
  expect(recorder.disabled).toBe(true);expect(modal.contentEl.querySelectorAll("button,input,select").every(element=>element.disabled)).toBe(true);
  const index=modal.index,select=modal.contentEl.querySelectorAll("select")[0];select.value=modal.symbols[(index+1)%modal.symbols.length];select.events.change();
  expect(modal.index).toBe(index);await modal.saveExample();reject(new Error("offline"));await saving;
  expect(modal.recorder).toBe(recorder);expect(JSON.stringify(recorder.strokes)).toBe(ink);expect(modal.saveButton.disabled).toBe(false);expect(recorder.disabled).toBe(false);expect(notices).toHaveLength(1);
  modal.setReadOnly(true);expect(recorder.disabled).toBe(true);modal.setReadOnly(false);expect(modal.saveButton.disabled).toBe(false);modal.close();
});

test("closing or becoming read-only during import prevents the pending file read from writing samples",async()=>{
  for(const finish of [modal=>modal.close(),modal=>modal.setReadOnly(true)]){
    const {plugin,SymbolRecorderModal}=harness(),modal=new SymbolRecorderModal({},plugin);modal.onOpen();let resolve;
    const input=modal.contentEl.querySelectorAll("input")[0];input.files=[{text:()=>new Promise(yes=>{resolve=yes;})}];
    const reading=input.events.change();expect(modal.saving).toBe(true);finish(modal);
    resolve(JSON.stringify({version:1,templates:[DEFAULT_TEMPLATES.templates[0]]}));await reading;expect(plugin.saves).toBe(0);
    expect(modal.saving).toBe(false);if(!modal.closed)modal.close();
  }
});

test("closing during a confirmed sample write does not remount the recorder or leak pointer handlers",async()=>{
  const {plugin,SymbolRecorderModal,event}=harness(),modal=new SymbolRecorderModal({},plugin);modal.onOpen();
  modal.recorder.down(event(20,100));modal.recorder.end(event(80,140));const recorder=modal.recorder;let resolve;
  const save=plugin.updateSymbolSettings.bind(plugin);plugin.updateSymbolSettings=async partial=>{await new Promise(yes=>{resolve=yes;});await save(partial);};
  const saving=modal.saveExample();modal.close();expect(Object.keys(recorder.svg.events)).toHaveLength(0);resolve();await saving;
  expect(plugin.saves).toBe(1);expect(modal.contentEl.children).toHaveLength(0);expect(modal.recorder).toBe(recorder);
});

test("optional recorder saves new symbols and alternate pen order as live personal programs",async()=>{
  const {GestureGrammar}=require("../engine/gesture-grammar");
  for(const symbol of ["√","∞","#"]){
    const {plugin,SymbolRecorderModal}=harness({gestureMode:"soft"});
    const modal=new SymbolRecorderModal({},plugin,{symbols:[symbol]});modal.onOpen();
    const paths=DEFAULT_TEMPLATES.templates.find(s=>s.symbol===symbol).strokes;
    modal.recorder.strokes=(symbol==="#"?paths.slice().reverse():paths).map(p=>
      (symbol==="#"?p.slice().reverse():p).map(([x,y],i)=>({x,y,t:i*15,pressure:.6})));
    const original=JSON.parse(JSON.stringify(modal.recorder.strokes));
    await modal.saveExample();
    const saved=plugin.symbolSettings.samples[0];
    expect(saved.symbol).toBe(symbol);expect(saved.strokes).toEqual(original.map(p=>p.map(q=>[q.x,q.y,q.pressure,q.t])));
    const grammar=new GestureGrammar(plugin.symbolSettings);
    expect(grammar.analyze(original).ranked.some(r=>r.source==="personal"&&r.label===symbol&&r.distance<1e-8)).toBe(true);
    expect(grammar.verify(symbol,original).status).toBe("support");
    expect(plugin.symbolSettings.gestureMode).toBe("soft");modal.close();
  }
});
