const { test, expect } = require("bun:test");
const path = require("path");
const { GraphiteEngine } = require("../engine");
const { BackgroundEngine } = require("../engine/background");
const { packState, unpackState } = require("../engine/background-state");
const { createBackgroundProcessor } = require("../engine/background-processor");
const { fixture, reconstruct, writingSession, engineFor } = require("./fixtures/page");
const clone = value => structuredClone(value);
const versions = () => ({ points:new WeakMap(), next:0, sent:new Map() });
const state = engine => ({ ...engine.document, symbolSuggestions:[] });

test("incremental transport sends zero warm points, metadata-only changes, exact move samples and deletions", () => {
  const engine = new GraphiteEngine({ cellSize:16 }), sent = versions(), received = new Map();
  const a = engine.document.createStroke([{x:.123456789,y:2,pressure:.23,t:4.125},{x:8,y:10,pressure:.82,t:12.375,move:true}],{id:"a"});
  engine.document.addWetStroke(a);
  let packed = packState(state(engine),sent), result = unpackState(clone(packed),received);
  expect(packed.samples.length/4).toBe(2); expect(result.wetStrokes[0].points).toEqual(a.points);
  const first = result.wetStrokes[0], points = first.points;
  packed = packState(state(engine),sent); result = unpackState(clone(packed),received);
  expect(packed.samples).toHaveLength(0); expect(packed.strokes).toHaveLength(0);
  expect(result.wetStrokes[0]).toBe(first);
  a.color = "#e05252";
  packed = packState(state(engine),sent); result = unpackState(clone(packed),received);
  expect(packed.samples).toHaveLength(0); expect(packed.strokes[0].points).toBeNull();
  expect(result.wetStrokes[0].points).toBe(points); expect(result.wetStrokes[0].color).toBe(a.color);
  const b = engine.document.createStroke([{x:50,y:60},{x:70,y:80}],{id:"b"}); engine.document.addWetStroke(b);
  packed = packState(state(engine),sent); result = unpackState(clone(packed),received);
  expect(packed.strokes.map(s=>s.id)).toEqual(["b"]); expect(packed.samples.length/4).toBe(2);
  engine.document.removeWetStroke("a");
  packed = packState(state(engine),sent); result = unpackState(clone(packed),received);
  expect(packed.removed).toEqual(["a"]); expect(received.has("a")).toBe(false);
  expect(result.wetStrokes.map(s=>s.id)).toEqual(["b"]);
});

test("both workers keep multi-session rankings warm across height, local input, compile and restart", async () => {
  for (const filename of ["../engine/worker.js","../engine-worker.js"]) {
    const engine = engineFor(writingSession(reconstruct(fixture().page))), background = new BackgroundEngine(path.resolve(__dirname,filename));
    try {
      const first = await background.run("preview",engine.options,state(engine)); engine.applyBackgroundResult(first,"preview");
      const second = await background.run("preview",engine.options,state(engine)); engine.applyBackgroundResult(second,"preview");
      expect(second.diagnostics.rankings).toBe(first.diagnostics.rankings);
      const metadata = engine.document.strokeLinks;
      engine.setCanvasHeight(engine.document.canvas.height+1000);
      const height = await background.run("preview",engine.options,state(engine)); engine.applyBackgroundResult(height,"preview");
      expect(height.diagnostics.transferredPoints).toBe(0); expect(height.changedStrokes).toHaveLength(0);
      expect(height.diagnostics.matcherGeneration).toBe(first.diagnostics.matcherGeneration);
      expect(height.diagnostics.rankings).toBe(first.diagnostics.rankings); expect(engine.document.strokeLinks).toBe(metadata);
      engine.document.addWetStroke(engine.document.createStroke([{x:40,y:10000},{x:45,y:10005}],{id:"remote",createdAt:Date.now(),preserveInk:true}));
      const local = await background.run("preview",engine.options,state(engine)); engine.applyBackgroundResult(local,"preview");
      expect(local.diagnostics.transferredPoints).toBe(2);
      expect(local.diagnostics.rankings-first.diagnostics.rankings).toBeLessThan(8);
      engine.applyBackgroundResult(await background.run("compile",engine.options,state(engine)),"compile");
      expect(engine.getContentStrokes().some(s=>s.symbol)).toBe(false);
      const node = engine.getNodes()[0], vdb = node.vdb;
      engine.document.addWetStroke({...engine.document.createStroke([{x:90,y:20000},{x:100,y:20010}],{id:"far"}),preserveInk:true});
      engine.applyBackgroundResult(await background.run("compile",engine.options,state(engine)),"compile");
      expect(engine.document.getNode(node.id)).toBe(node); expect(node.vdb).toBe(vdb);
      background.close();
      const restarted = await background.run("preview",engine.options,state(engine));
      expect(restarted.diagnostics.transferredPoints).toBeGreaterThan(10000);
      expect(restarted.diagnostics.matcherGeneration).toBe(1);
    } finally { background.close(); }
  }
},30000);

test("cancelled cooperative recognition cannot commit speculative strokes and retries match a clean run", async () => {
  const engine = engineFor(writingSession(reconstruct(fixture().page))), sent = versions();
  const before = engine.serialize(); let interrupted = false, yields = 0;
  const processJob = createBackgroundProcessor({ yieldTask:async()=>{ yields++; interrupted=true; } });
  const cancelled = await processJob({id:1,operation:"compile",options:engine.options,packed:clone(packState(state(engine),sent)),isCancelled:()=>interrupted});
  expect(cancelled.cancelled).toBe(true); expect(yields).toBeGreaterThan(0); expect(engine.serialize()).toBe(before);
  const retry = await processJob({id:2,operation:"compile",options:engine.options,packed:clone(packState(state(engine),sent))});
  expect(retry.error).toBeUndefined(); engine.applyBackgroundResult(clone(retry),"compile");
  const direct = engineFor(writingSession(reconstruct(fixture().page))); direct.compileWetStrokes();
  expect(engine.getContentStrokes().map(s=>({id:s.id,points:s.points,primitive:s.primitive})))
    .toEqual(direct.getContentStrokes().map(s=>({id:s.id,points:s.points,primitive:s.primitive})));
},30000);

test("transport failures restart cleanly rather than retaining unsent geometry versions", async () => {
  const engine = new GraphiteEngine({cellSize:16,scratchErase:false}), background = new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try {
    engine.addStroke([{x:0,y:0},{x:300,y:0}],{id:"line"});
    await expect(background.run("preview",engine.options,{...state(engine),symbolSuggestions:[()=>{}]})).rejects.toThrow();
    expect(background.worker).toBeNull();
    const result = await background.run("compile",engine.options,state(engine));
    expect(result.state.nodes[0].primitive).toBe("line"); expect(result.diagnostics.transferredPoints).toBeGreaterThan(0);
  } finally { background.close(); }
});
