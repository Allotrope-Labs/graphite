const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { canCombineSources } = require("../engine/stroke-identity");
const { packState, unpackState } = require("../engine/background-state");
const { pruneStrokeWidthModifiers, normalizeStrokeWidthModifiers } = require("../engine/stroke-width-modifiers");
const { BackgroundEngine } = require("../engine/background");
const path = require("path");

function setup() {
  const engine = new GraphiteEngine({ smoothingCells: 0, blockingMaxGapCells: 0, arrowGestures: false });
  const strokes = ["a", "b", "c"].map((id, i) => createStroke([{ x: 30 + i * 12, y: 30 }, { x: 35 + i * 12, y: 42 }], { id, preserveInk: true }));
  for (const stroke of strokes) engine.document.addWetStroke(stroke);
  return { engine, strokes };
}

describe("reversible stroke width groups", () => {
  test("absolute width, no-op, zero and undo preserve original samples and VDB", () => {
    const { engine, strokes } = setup(), points = strokes[0].points, bbox = strokes[0].bbox, grid = JSON.stringify([...engine.document.grid.cells]);
    expect(engine.widths.set(["a", "b"], 100)).toBe(true); expect(engine.widths.width(strokes[0])).toBe(4);
    expect(engine.widths.set(["a", "b"], 100)).toBe(false); expect(engine.history.undoCount).toBe(1);
    expect(engine.widths.set(["a", "b"], 0)).toBe(true); expect(engine.widths.all).toEqual([]); expect(engine.widths.width(strokes[0])).toBe(2);
    expect(strokes[0].points).toBe(points); expect(strokes[0].bbox).toBe(bbox); expect(JSON.stringify([...engine.document.grid.cells])).toBe(grid);
    engine.undo(); expect(engine.widths.width(engine.getContentStrokes()[0])).toBe(4); engine.redo(); expect(engine.widths.all).toEqual([]);
  });
  test("only an actual change consumes a wave and consumption shares one history entry", () => {
    const { engine } = setup(), wave = createStroke([{ x: 0, y: 70 }, { x: 20, y: 74 }], { id: "wave" }); wave.primitive = "wave"; engine.document.addWetStroke(wave);
    expect(engine.widths.set(["a"], 0, { consumeStrokeId: "wave" })).toBe(false); expect(engine.document.getWetStroke("wave")).toBe(wave);
    engine.widths.set(["a"], 40, { consumeStrokeId: "wave" }); expect(engine.document.getWetStroke("wave")).toBeNull(); expect(engine.history.undoCount).toBe(1);
    engine.undo(); expect(engine.document.getWetStroke("wave")).not.toBeNull(); expect(engine.widths.all).toEqual([]);
  });
  test("partial edits split a fixed group; independent equal values do not merge", () => {
    const { engine } = setup(); engine.widths.set(["a", "b"], 30); const original = engine.widths.all[0].id;
    engine.widths.set(["a"], 60); expect(engine.widths.all).toHaveLength(2); expect(engine.widths.get(original).strokeIds).toEqual(["b"]);
    engine.widths.set(["c"], 30); expect(engine.widths.all).toHaveLength(3);
    expect(engine.widths.set(["b", "c"], 30)).toBe(false); expect(engine.widths.all).toHaveLength(3);
    engine.widths.set(["a", "b"], 80); expect(engine.widths.all).toHaveLength(2); expect(engine.widths.selection(["a", "b"])).toEqual({ count: 2, mixed: false, increase: 80 });
    expect(engine.widths.selection(["a", "c"]).mixed).toBe(true);
  });
  test("complete edits retain group identity and resetting a subset preserves the rest", () => {
    const { engine } = setup(); engine.widths.set(["a", "b"], 30); const id = engine.widths.all[0].id;
    engine.widths.set(["a", "b"], 80); expect(engine.widths.all[0].id).toBe(id);
    engine.widths.set(["a"], 0); expect(engine.widths.get(id).strokeIds).toEqual(["b"]);
  });
  test("JSON, history state and compilation keep membership without per-stroke fields", () => {
    const { engine } = setup(); engine.widths.set(["a", "b"], 70); engine.compileWetStrokes();
    const serialized = engine.serialize(), restored = new GraphiteEngine(); restored.load(serialized);
    expect(restored.widths.all).toEqual(engine.widths.all); expect(restored.widths.width(restored.widths.resolve(["a"])[0])).toBe(3.4);
    expect(restored.widths.resolve(["a"])[0].increase).toBeUndefined();
    expect(engine.document.captureState().strokeWidthModifiers).toEqual(engine.widths.all);
  });
  test("logical aliases restore source ink and reject conflicting imported groups deterministically", () => {
    const { engine, strokes } = setup(); engine.widths.set(["a"], 50);
    const merged = { ...strokes[0], id: "symbol", originIds: ["a", "old-a"], symbol: { originalStrokes: [strokes[0]] } };
    engine.document.wetStrokes = [merged, strokes[1], strokes[2]];
    engine.document.strokeWidthModifiers.push({ id: "bad", strokeIds: ["old-a", "b"], increase: 90 });
    pruneStrokeWidthModifiers(engine.document);
    expect(engine.widths.increase(merged)).toBe(50); expect(engine.widths.get("bad").strokeIds).toEqual(["b"]);
    engine.document.wetStrokes = strokes; expect(engine.widths.increase(strokes[0])).toBe(50);
  });
  test("real symbol recognition, compilation and source restoration retain the visual assignment", () => {
    const { DEFAULT_TEMPLATES } = require("../engine/symbol-catalog");
    const engine = new GraphiteEngine({ cellSize: 16, deferPrimitives: true, scratchErase: false, symbols: { enabled: true, packs:["math"] } });
    const source = engine.addStroke(DEFAULT_TEMPLATES.templates.find(sample => sample.symbol === "√").strokes[0].map(([x, y], i) =>
      ({ x: 300 + x * .5, y: 300 + y * .5, t: i * 11, pressure: .7 })), { id: "root", createdAt: 1300 });
    const points = source.points; engine.widths.set([source.id], 60); const groupId = engine.widths.all[0].id;
    engine.prepareSymbolStrokes(); expect(engine.getContentStrokes()[0].symbol?.value).toBe("√");
    engine.compileWetStrokes(); expect(engine.widths.width(engine.getContentStrokes()[0])).toBe(3.2);
    expect(engine.restoreSymbols()).toBe(1); expect(engine.getContentStrokes()[0].points).toEqual(points);
    expect(engine.widths.all[0].id).toBe(groupId); expect(engine.widths.width(engine.getContentStrokes()[0])).toBe(3.2);
  });
  test("group identity guards prevent recognition and snapping from expanding memberships", () => {
    const { engine, strokes } = setup(); engine.widths.set(["a"], 40); engine.widths.set(["b"], 40);
    expect(canCombineSources(strokes.slice(0, 2), [], [], [], engine.widths.all)).toBe(false);
    expect(canCombineSources([strokes[0], strokes[2]], [], [], [], engine.widths.all)).toBe(false);
    engine.widths.set(["a", "b"], 60); expect(canCombineSources(strokes.slice(0, 2), [], [], [], engine.widths.all)).toBe(true);
  });
  test("invalid inputs and missing targets cannot delete the source", () => {
    const { engine } = setup();
    for (const value of [NaN, Infinity, -10, 151, 15.5, "30"]) expect(engine.widths.set(["a"], value)).toBe(false);
    expect(engine.widths.set(["missing"], 50)).toBe(false); expect(engine.history.undoCount).toBe(0);
  });
  test("the new range persists all eleven stops and preserves saved legacy percentages", () => {
    const { engine, strokes } = setup();
    for (let increase = 15; increase <= 150; increase += 15) {
      expect(engine.widths.set(["a"], increase)).toBe(true);
      const restored = new GraphiteEngine(); restored.load(engine.serialize());
      expect(restored.widths.increase(restored.widths.resolve(["a"])[0])).toBe(increase);
      expect(engine.widths.width(strokes[0])).toBeCloseTo(2 * (1 + increase / 100));
    }
    expect(engine.widths.width(strokes[0])).toBe(5);
    engine.undo(); expect(engine.widths.increase(engine.widths.resolve(["a"])[0])).toBe(135);
    engine.redo(); expect(engine.widths.increase(engine.widths.resolve(["a"])[0])).toBe(150);
    for (const increase of [10, 40, 50, 70, 80, 100]) {
      engine.widths.set(["a"], increase);
      const restored = new GraphiteEngine(); restored.load(engine.serialize());
      expect(restored.widths.increase(restored.widths.resolve(["a"])[0])).toBe(increase);
    }
    const group = { id: "imported", strokeIds: ["a"], increase: 180 };
    expect(normalizeStrokeWidthModifiers([group])[0].increase).toBe(150);
  });
  test("deleting the last member prunes the group; legacy files default to no modifiers", () => {
    const { engine } = setup(); engine.widths.set(["a"], 30); engine.document.removeStrokes(["a"]); expect(engine.widths.all).toEqual([]);
    const legacy = new GraphiteEngine(); legacy.load('{"version":3,"wetStrokes":[],"nodes":[]}'); expect(legacy.widths.all).toEqual([]);
  });
  test("worker packing carries document metadata without changing geometry cache ownership", () => {
    const { engine } = setup(); engine.widths.set(["a"], 100);
    const state = engine.document.captureState(), unpacked = unpackState(packState(state)); expect(unpacked.strokeWidthModifiers).toEqual(engine.widths.all);
  });
  test("source worker preserves width groups through compile", async () => {
    const { engine } = setup(); engine.widths.set(["a", "b"], 50);
    const worker = new BackgroundEngine(path.resolve(__dirname, "../engine/worker.js"));
    try {
      const result = await worker.run("compile", engine.options, { ...engine.document.captureState(), canvas: engine.document.canvas });
      engine.applyBackgroundResult(result, "compile"); expect(engine.widths.all[0].increase).toBe(50); expect(engine.widths.selection(["a", "b"]).count).toBe(2);
    } finally { worker.close(); }
  });
});
