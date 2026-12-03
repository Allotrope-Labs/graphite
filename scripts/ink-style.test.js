const { describe, test, expect } = require("bun:test");
const { createStroke, normalizeStroke } = require("../engine/geometry");
const { normalizeInk, normalizeInkDynamics, baseStrokeWidth, baseStrokeColor, effectiveStrokeColor, isHandwriting, inheritCanonicalInk } = require("../engine/ink-style");
const { GraphiteEngine } = require("../engine");
const { canCombineSources } = require("../engine/stroke-identity");
const { symbolReplacement } = require("../engine/symbols");
const { packState, unpackState } = require("../engine/background-state");
const { BackgroundEngine } = require("../engine/background");
const { WaveEditSession } = require("../src/alternative-tools/wave-edit-session");
const path = require("path");

const points = Array.from({ length: 17 }, (_, i) => ({ x: i * 20, y: i / 16 * 2, pressure: .25, t: i * 8 }));
function ink(width = 3.25, color = "#2277aa", penType = "handwriting") { return { version: 1, penType, width, color }; }
function dynamics(count = points.length) { return { version: 1, profile: "handwriting-v1", source: "pressure", factors: Array.from({ length: count }, (_, i) => .15 + .85 * i / Math.max(1, count - 1)) }; }
function source(id = "ink", createdAt = 100, options = {}) { return createStroke(points, { id, createdAt, ink: ink(), inkDynamics: dynamics(), ...options }); }

describe("saved base appearance", () => {
  test("legacy strokes are unchanged; base colors do not become legacy assignments", () => {
    expect(normalizeInk()).toBeNull(); expect(normalizeInk({ version: 2, width: 3 })).toBeNull(); expect(normalizeInk({ version: 1, width: "4", penType: "system" })).toEqual({ version: 1, width: 2, penType: "standard", color: null });
    const legacy = createStroke(points), styled = source(); expect(baseStrokeWidth(legacy)).toBe(2); expect(baseStrokeColor(legacy)).toBeNull(); expect(effectiveStrokeColor(styled)).toBe("#2277aa"); expect(styled.color).toBeUndefined();
    styled.color = { kind: "theme", role: "red" }; expect(effectiveStrokeColor(styled)).toEqual(styled.color); expect(effectiveStrokeColor(styled, "#ffffff")).toBe("#ffffff"); expect(effectiveStrokeColor(styled, null)).toBe("#2277aa"); expect(styled.color).toEqual({ kind: "theme", role: "red" });
    expect(isHandwriting(styled)).toBe(true); for (const property of ["primitive", "symbol", "arrow", "ellipse", "wave"]) expect(isHandwriting({ ...styled, [property]: "shape" })).toBe(false);
  });
  test("invalid dynamics are rejected; filtered bad samples preserve factor alignment", () => {
    for (const value of [undefined, { ...dynamics(), source: "mouse" }, { ...dynamics(), version: 2 }, dynamics(3), { ...dynamics(), factors: Array(points.length).fill(NaN) }]) expect(normalizeInkDynamics(value, points.length)).toBeNull();
    const raw = source(); raw.points[2] = { x: NaN, y: 0 }; const normalized = normalizeStroke(raw);
    expect(normalized.points.length).toBe(points.length - 1); expect(normalized.inkDynamics.factors).toEqual(raw.inkDynamics.factors.filter((_, i) => i !== 2)); expect(normalized.inkDynamics.factors).not.toBe(raw.inkDynamics.factors);
    expect(normalizeStroke({ points: [{ x: NaN, y: 0 }] })).toBeNull();
  });
  test("width modifiers and preview are relative to saved base, reset reveals it", () => {
    const engine = new GraphiteEngine(), stroke = source(); engine.document.addWetStroke(stroke);
    engine.widths.set([stroke.id], 100); expect(engine.widths.width(stroke)).toBe(6.5); engine.widths.set([stroke.id], 0); expect(engine.widths.width(stroke)).toBe(3.25);
    const preview = { preview: 50, selected: new Set([stroke.id]), view: { engine } }; expect(WaveEditSession.prototype.width.call(preview, stroke)).toBe(4.875);
    engine.colors.set([stroke.id], "#ffffff"); expect(effectiveStrokeColor(stroke)).toBe("#ffffff"); engine.colors.set([stroke.id], null); expect(effectiveStrokeColor(stroke)).toBe("#2277aa"); expect(stroke.ink.color).toBe("#2277aa"); expect(engine.colors.group(stroke)).toBeNull();
  });
  test("earliest leaf inheritance is deterministic including legacy ties and never changes admission", () => {
    const first = source("a", 10, { ink: ink(.75, "#ffffff") }), later = source("b", 20, { ink: ink(6, "#000000") });
    const shape = { id: "shape", primitive: "rectangle", points, ink: later.ink, inkDynamics: later.inkDynamics };
    for (const sources of [[later, first], [first, later], [{ ...shape, originalStrokes: [later, first] }]]) {
      const inherited = inheritCanonicalInk(shape, sources); expect(inherited.ink).toEqual(ink(.75, "#ffffff", "standard")); expect(inherited.inkDynamics).toBeUndefined();
    }
    const legacy = createStroke(points, { id: "0", createdAt: 10 }); expect(inheritCanonicalInk(shape, [first, legacy]).ink).toBeUndefined();
    expect(canCombineSources([first, later])).toBe(true); later.color = "#cc0000"; expect(canCombineSources([first, later])).toBe(false);
  });
  test("symbol originals preserve metadata and choose earliest base regardless of ordering", () => {
    const a = source("a", 10), b = source("b", 20, { ink: ink(.5, "#ffffff") });
    const result = symbolReplacement([b, a], { symbol: "✓", confidence: 1, source: "default" }, a.bbox, 16), normalized = normalizeStroke(JSON.parse(JSON.stringify(result)));
    expect(result.ink).toEqual(ink(3.25, "#2277aa", "standard")); expect(result.inkDynamics).toBeUndefined();
    for (const original of normalized.symbol.originalStrokes) { expect(original.ink).toEqual(original.id === "a" ? a.ink : b.ink); expect(original.inkDynamics).toEqual(a.inkDynamics); }
  });
  test("recognition/save/load/restore/undo preserve base without color groups", () => {
    const engine = new GraphiteEngine({ cellSize: 16, scratchErase: false }); const raw = source(); engine.addStroke(raw.points, raw); engine.compileWetStrokes();
    const fitted = engine.getContentStrokes()[0]; expect(fitted.primitive).toBe("line"); expect(fitted.ink.penType).toBe("standard"); expect(fitted.ink.width).toBe(3.25); expect(fitted.inkDynamics).toBeUndefined(); expect(fitted.color).toBeUndefined();
    const loaded = new GraphiteEngine(); loaded.load(engine.serialize()); expect(loaded.document.strokeColorGroups).toEqual([]); expect(loaded.restoreAutomaticInk()).toBe(1);
    const restored = loaded.getContentStrokes()[0]; expect(restored.ink).toEqual(raw.ink); expect(restored.inkDynamics).toEqual(raw.inkDynamics); expect(restored.points).toEqual(raw.points); expect(restored.color).toBeUndefined();
    loaded.undo(); expect(loaded.getContentStrokes()[0].ink.penType).toBe("standard"); loaded.redo(); expect(loaded.getContentStrokes()[0].inkDynamics).toEqual(raw.inkDynamics);
  });
});

describe("worker appearance transport", () => {
  test("cached geometry does not reuse stale ink, sidecars, symbol originals or replacement metadata", () => {
    const state = stroke => ({ wetStrokes: [stroke], nodes: [], canvas: {} }), versions = { points: new WeakMap(), next: 0 }, cache = new Map();
    const a = source(), packed = packState(state(a), versions); unpackState(packed, cache);
    const b = { ...a, ink: ink(5, "#ffffff"), inkDynamics: { ...a.inkDynamics, factors: a.inkDynamics.factors.map(() => .4) } };
    const unpacked = unpackState(packState(state(b), versions), cache).wetStrokes[0]; expect(unpacked.ink).toEqual(b.ink); expect(unpacked.inkDynamics).toEqual(b.inkDynamics);
    const original = { ...a, primitive: "line", originalStrokes: [source()] }; unpackState(packState(state(original), versions), cache);
    const updated = { ...original, originalStrokes: [source("ink", 100, { ink: ink(.75) })] }; expect(unpackState(packState(state(updated), versions), cache).wetStrokes[0].originalStrokes[0].ink.width).toBe(.75);
  });
  test("real source worker roundtrips sidecar metadata through fitting and restoration", async () => {
    const engine = new GraphiteEngine({ cellSize: 16, scratchErase: false }); const raw = source(); engine.document.addWetStroke(raw);
    const worker = new BackgroundEngine(path.resolve(__dirname, "../engine/worker.js"));
    try {
      const result = await worker.run("compile", engine.options, { ...engine.document.captureState(), canvas: engine.document.canvas }); engine.applyBackgroundResult(result, "compile");
      expect(engine.getContentStrokes()[0].ink).toEqual(ink(3.25, "#2277aa", "standard")); engine.restoreAutomaticInk(); expect(engine.getContentStrokes()[0].inkDynamics).toEqual(raw.inkDynamics); expect(engine.getContentStrokes()[0].color).toBeUndefined();
    } finally { worker.close(); }
  });
});
