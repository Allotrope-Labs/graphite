const { test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke, normalizeStroke } = require("../engine/geometry");
const { HistoryStack } = require("../engine/history");
const { BoundedCache } = require("../engine/bounded-cache");

test("every automatic primitive retains exact dense samples through compile, reload, restore and undo", () => {
  const shapes = [
    ["line",[[0,0],[300,0]]], ["angle",[[0,0],[150,0],[150,120]]],
    ["rectangle",[[0,0],[150,0],[150,120],[0,120],[0,0]]],
    ["arrow",[[0,0],[200,0],[175,-20],[200,0],[175,20]]],
    ["ellipse",Array.from({length:65},(_,i)=>[200+100*Math.cos(i*Math.PI/32),200+80*Math.sin(i*Math.PI/32)])],
    ["wave",Array.from({length:161},(_,i)=>[i*2,20*Math.sin(i*Math.PI*6/160)])]
  ];
  for (const [kind,vertices] of shapes) {
    const engine = new GraphiteEngine({cellSize:16,scratchErase:false});
    const points = vertices.slice(1).flatMap(([x,y],side)=>Array.from({length:Math.ceil(10000/(vertices.length-1))},(_,i)=>{
      const u=i/Math.ceil(10000/(vertices.length-1)),a=vertices[side];
      return {x:a[0]+(x-a[0])*u,y:a[1]+(y-a[1])*u,pressure:.2+(i%17)/25,t:side*100+i*.125};
    })).concat({x:vertices.at(-1)[0],y:vertices.at(-1)[1],pressure:.8,t:2000});
    engine.addStroke(points,{id:kind,createdAt:3000,startedAt:1000}); engine.compileWetStrokes();
    expect(engine.getContentStrokes()[0].primitive,kind).toBe(kind);
    const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize());
    expect(loaded.getContentStrokes()[0].originalStrokes[0].points,kind).toEqual(points);
    expect(loaded.restoreAutomaticInk()).toBe(1); expect(loaded.getContentStrokes()[0].points).toEqual(points);
    expect(loaded.getContentStrokes()[0].startedAt).toBe(1000); expect(loaded.undo()).toBe("restore-ink");
    expect(loaded.getContentStrokes()[0].primitive).toBe(kind); expect(loaded.redo()).toBe("restore-ink");
    expect(loaded.getContentStrokes()[0].points).toEqual(points);
  }
},30000);

test("multi-contact arrow sources restore all three independent contacts", () => {
  const engine = new GraphiteEngine({cellSize:16,scratchErase:false});
  const paths = [[[0,0],[200,0]],[[200,0],[175,-20]],[[200,0],[175,20]]];
  const original = paths.map((path,i)=>createStroke(path,{id:`part-${i}`,createdAt:1000+i*300}));
  for(const source of original)engine.addStroke(source.points,source);
  engine.compileWetStrokes();
  expect(engine.getContentStrokes()[0].primitive).toBe("arrow");
  const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize()); loaded.restoreAutomaticInk();
  expect(loaded.getContentStrokes().map(s=>({id:s.id,points:s.points}))).toEqual(original.map(s=>({id:s.id,points:s.points})));
});

test("pen lifts never become implicit line/shape segments and long symbol sources are not truncated", () => {
  const engine = new GraphiteEngine({cellSize:16,scratchErase:false});
  const points = [{x:0,y:0,pressure:.3,t:0},{x:300,y:0,pressure:.6,t:4,move:true}];
  engine.addStroke(points,{id:"disconnected"}); engine.compileWetStrokes();
  expect(engine.getContentStrokes()[0].primitive).toBeUndefined();
  const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize()); expect(loaded.getContentStrokes()[0].points).toEqual(points);
  const dense = Array.from({length:10001},(_,i)=>({x:i/100,y:Math.sin(i),pressure:.25,t:i*.125,...(i===5000?{move:true}:{})}));
  const source = createStroke(dense,{id:"dense"});
  const symbol = normalizeStroke({id:"symbol",points:[{x:0,y:0}],symbol:{value:"✓",paths:[[{x:0,y:0},{x:1,y:1}]],originalStrokes:[source]}});
  expect(symbol.symbol.originalStrokes[0].points).toEqual(dense);
});

test("history accounts shared geometry once and evicts old entries within its memory budget", () => {
  const shared = Array.from({length:100},(_,i)=>({x:i,y:i}));
  const history = new HistoryStack(200,20000);
  history.record({label:"one",before:{},after:{points:shared}});
  const bytes = history.bytes;
  history.record({label:"two",before:{points:shared},after:{points:shared}});
  expect(history.bytes-bytes).toBeLessThan(1000);
  for(let i=0;i<20;i++)history.record({label:`entry-${i}`,before:{},after:{points:structuredClone(shared)}});
  expect(history.bytes).toBeLessThanOrEqual(history.maxBytes); expect(history.entries.length).toBeLessThan(20);
  expect(history.undo().label).toBe("entry-19"); history.record({label:"branch",before:{},after:{}});
  expect(history.canRedo()).toBe(false); history.clear(); expect(history.bytes).toBe(0); expect(history.retained.size).toBe(0);
});

test("retracting a speculative contact restores evicted history, shared retention and the original Redo branch", () => {
  for (const redo of [false, true]) for (const limit of [2, 200]) {
    const history = new HistoryStack(limit), shared = { points: [{ x: 1, y: 2 }] };
    history.record({ label: "one", before: {}, after: shared });
    history.record({ label: "two", before: shared, after: { value: 2 } });
    if (redo) history.undo();
    const before = history.checkpoint(), bytes = history.bytes, refs = new Map([...history.retained].map(([key, value]) => [key, { ...value }]));
    const entry = { label: "speculative", before: shared, after: { value: 3 } }; history.record(entry);
    expect(history.rollback(before, entry)).toBe(true);
    expect(history.entries).toEqual(before.entries); expect(history.index).toBe(before.index);
    expect(history.bytes).toBe(bytes); expect(history.retained).toEqual(refs); expect(history.canRedo()).toBe(redo);
    expect(history.rollback(before, entry)).toBe(false);
    history.clear(); expect(history.bytes).toBe(0); expect(history.retained.size).toBe(0);
  }
});

test("a speculative history checkpoint cannot roll back intervening edits, Undo/Redo or a cleared history", () => {
  for (const change of ["edit", "undo", "undo-redo", "clear"]) {
    const history = new HistoryStack(); history.record({ label: "one", before: {}, after: {} });
    const before = history.checkpoint(), entry = { label: "speculative", before: {}, after: {} }; history.record(entry);
    if (change === "edit") history.record({ label: "edit", before: {}, after: {} });
    else if (change === "clear") history.clear();
    else { history.undo(); if (change === "undo-redo") history.redo(); }
    const entries = history.entries.slice(), index = history.index, bytes = history.bytes;
    expect(history.rollback(before, entry)).toBe(false);
    expect(history.entries).toEqual(entries); expect(history.index).toBe(index); expect(history.bytes).toBe(bytes);
  }
});

test("retracting the first contact clears retention without a recursive page release", () => {
  const history = new HistoryStack(), checkpoint = history.checkpoint();
  const entry = { label:"stroke", before:{ points:Array.from({ length:10000 }, (_, x) => ({ x, y:0 })) }, after:{} };
  history.record(entry); expect(history.bytes).toBeGreaterThan(100000);
  history.release = () => { throw new Error("The first speculative contact owns the entire retention table"); };
  expect(history.rollback(checkpoint, entry)).toBe(true);
  expect(history.bytes).toBe(0); expect(history.retained.size).toBe(0); expect(history.undoCount).toBe(0);
  expect(history.rollback(checkpoint, entry)).toBe(false);
});

test("cost-bounded recognition cache keeps recent hits and cached misses under entry and byte limits", () => {
  const cache = new BoundedCache(3,1024);
  cache.set("negative",null); cache.set("b",2); cache.set("c",3); expect(cache.get("negative")).toBeNull(); cache.set("d",4);
  expect(cache.has("negative")).toBe(true); expect(cache.has("b")).toBe(false); expect(cache.evictions).toBe(1);
  for(let i=0;i<100;i++)cache.set(`key-${i}`,i,400);
  expect(cache.size).toBeLessThanOrEqual(3); expect(cache.bytes).toBeLessThanOrEqual(1024);
  cache.clear(); expect(cache.bytes).toBe(0);
});

test("cooperative serialization is byte-identical, cancellable and preserves unknown metadata", async () => {
  const { cooperate, Cancelled } = require("../engine/cooperative");
  const { engineFor, reconstruct, fixture } = require("./fixtures/page");
  const engine = engineFor(reconstruct(fixture().page));
  engine.document.extraData = {unknown:{array:[null,3,"текст",false],optional:undefined}};
  expect(await cooperate(engine.document.serializeSteps())).toBe(engine.serialize());
  let cancelled=false, yields=0;
  await expect(cooperate(engine.document.serializeSteps(),{budgetMs:0,cancelled:()=>cancelled,
    yieldTask:async()=>{yields++;cancelled=true;}})).rejects.toBeInstanceOf(Cancelled);
  expect(yields).toBe(1);
});
