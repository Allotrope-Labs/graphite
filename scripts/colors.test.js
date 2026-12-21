const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke, normalizeStroke } = require("../engine/geometry");
const { canCombineSources } = require("../engine/stroke-identity");
const { normalizeColor, sameColor, colorCSS, THEME_ROLES } = require("../engine/color-values");
const { packState, unpackState } = require("../engine/background-state");
const { orderedCallouts, renderCallouts } = require("../src/callouts/renderer");
const { parseHex, hsvToRGB, rgbToHex, rgbToHSV, triangle, svAt, svPoint, weights, ColorWheel } = require("../src/colors/wheel");
const { themeCSS, themePalette, invalidateThemeColors } = require("../src/colors/theme-palette");
const theme = role => ({ kind: "theme", role });
const ink = (id, x = 0) => createStroke([{ x, y: 0 }, { x: x + 10, y: 10 }], { id });
function rectangle(id, x = 0, y = 0, w = 100, h = 80, createdAt = 1) {
  const stroke = createStroke([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(([x, y]) => ({ x, y })), { id, createdAt });
  stroke.primitive = "rectangle"; return stroke;
}
const engineWith = (...strokes) => { const engine = new GraphiteEngine({ symbols: { enabled: false }, smoothingCells: 0 }); strokes.forEach(stroke => engine.document.addWetStroke(stroke)); return engine; };
class Svg {
  constructor(tag, attrs = {}) { this.tag = tag; this.attrs = attrs; this.children = []; }
  appendChild(child) { this.children.push(child); }
  setAttribute(key, value) { this.attrs[key] = value; }
}
describe("semantic colors and fixed selections", () => {
  test("document accents follow remaining Graphite owners without changing Obsidian controls", () => {
    const { retainDocumentAppearance, releaseDocumentAppearance } = require("../src/appearance");
    const variables = new Map([["--interactive-accent", "#abc123"]]), classes = new Set();
    const doc = { body: {
      style: { setProperty: (key, value) => variables.set(key, value), removeProperty: key => variables.delete(key) },
      classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name), remove: name => classes.delete(name) }
    } };
    const view = {}, modal = {};
    retainDocumentAppearance(doc, view, { accent: theme("blue"), accentInk: theme("accent") });
    expect(variables.get("--graphite-document-accent")).toBe(colorCSS(theme("blue")));
    expect(variables.get("--graphite-accent-ink")).toBe(colorCSS(theme("blue")));
    expect(variables.get("--interactive-accent")).toBe("#abc123");
    retainDocumentAppearance(doc, modal, { accent: theme("accent"), accentInk: "#124578" });
    expect(classes.has("graphite-custom-accent")).toBe(false);
    expect(variables.has("--graphite-document-accent")).toBe(false);
    expect(variables.get("--graphite-accent-ink")).toBe("#124578");
    releaseDocumentAppearance(doc, modal);
    expect(classes.has("graphite-custom-accent")).toBe(true);
    expect(variables.get("--graphite-document-accent")).toBe(colorCSS(theme("blue")));
    releaseDocumentAppearance(doc, view);
    expect(classes.size).toBe(0); expect([...variables]).toEqual([["--interactive-accent", "#abc123"]]);
  });
  test("only whitelisted semantic roles or six-digit colors enter documents", () => {
    expect(THEME_ROLES).toHaveLength(12);
    for (const value of ["red", "var(--color-red)", "url(https://x)", "#ff000080", theme("unknown"), { kind: "css", role: "red" }]) expect(normalizeColor(value)).toBeNull();
    expect(normalizeColor("#ABCDEF")).toBe("#abcdef"); expect(sameColor(theme("red"), theme("red"))).toBe(true);
    expect(sameColor(theme("red"), "#e05252")).toBe(false); expect(sameColor(theme("pink"), theme("purple"))).toBe(false);
    expect(colorCSS(theme("text"))).toContain("--text-normal");
  });
  test("type of assignment matters; no-op creates no history; clear restores absence", () => {
    const a = ink("a"), engine = engineWith(a), points = a.points, grid = engine.document.grid;
    expect(engine.setStrokeColor([a.id], "#e05252")).toBe(true);
    expect(engine.setStrokeColor([a.id], theme("red"))).toBe(true);
    expect(engine.setStrokeColor([a.id], theme("red"))).toBe(false);
    expect(engine.history.undoCount).toBe(2); expect(a.points).toBe(points); expect(engine.document.grid).toBe(grid);
    expect(engine.setStrokeColor([a.id], null)).toBe(true); expect(a).not.toHaveProperty("color"); expect(engine.colors.all).toHaveLength(0);
    engine.undo(); expect(engine.getContentStrokes()[0].color).toEqual(theme("red")); engine.redo(); expect(engine.getContentStrokes()[0].color).toBeUndefined();
  });
  test("missing and invalid theme roles fall back without losing their stored identity", () => {
    const variables = { "--text-normal": "#112233", "--color-red": "broken-color" };
    const doc = { defaultView: { CSS: { supports: (_, raw) => /^#[\da-f]{6}$/i.test(raw) },
      getComputedStyle: element => ({ getPropertyValue: name => variables[name] || "", color: element.style?.color?.includes("--text-normal") ? "rgb(17, 34, 51)" : "rgb(255, 0, 0)" }) },
      createElement: () => ({ style: {}, remove() {} }) };
    const element = { ownerDocument: doc, appendChild() {} };
    expect(themeCSS(element, theme("red"))).toBe("var(--text-normal)");
    expect(themePalette(element).find(item => item.role === "red")).toMatchObject({ missing: true, hex: "#112233", value: theme("red") });
    variables["--color-red"] = "#ff0000"; invalidateThemeColors();
    expect(themeCSS(element, theme("red"))).toContain("--color-red");
    expect(themePalette(element).find(item => item.role === "red").missing).toBe(false);
    expect(themeCSS(element, "#e05252")).toBe("#e05252");
  });
  test("partial edits split fixed membership, whole edits retain ID and nearby ink is not absorbed", () => {
    const a = ink("a"), b = ink("b", 20), c = ink("c", 40), engine = engineWith(a, b, c);
    engine.setStrokeColor(["a", "b"], theme("green")); const id = engine.colors.all[0].id;
    engine.setStrokeColor(["a", "b"], theme("blue")); expect(engine.colors.all[0].id).toBe(id);
    engine.setStrokeColor(["a"], theme("orange")); expect(engine.colors.group(b).id).toBe(id); expect(engine.colors.group(a).id).not.toBe(id);
    expect(engine.colors.group(c)).toBeNull(); expect(c.color).toBeUndefined();
    const loaded = new GraphiteEngine(); loaded.load(engine.serialize()); expect(loaded.colors.all).toEqual(engine.colors.all);
    loaded.document.removeStrokes(["a"]); expect(loaded.colors.all).toHaveLength(1); expect(loaded.colors.all[0].id).toBe(id);
  });
  test("independent equal-color groups stay independent and cannot be recognized together", () => {
    const a = ink("a"), b = ink("b", 20), engine = engineWith(a, b);
    engine.setStrokeColor(["a"], theme("red")); engine.setStrokeColor(["b"], theme("red"));
    expect(engine.colors.all).toHaveLength(2);
    expect(canCombineSources([a, b], [], [], [], [], [], engine.colors.all)).toBe(false);
    expect(canCombineSources([a, { ...b, color: "#e05252" }])).toBe(false);
  });
  test("same-color wave commit consumes gesture and restores membership atomically", () => {
    const a = ink("a"), wave = ink("wave", 60); wave.primitive = "wave"; const engine = engineWith(a, wave);
    engine.setStrokeColor(["a"], theme("red")); const id = engine.colors.group(a).id;
    const count = engine.history.undoCount;
    expect(engine.setStrokeColor(["a"], theme("red"), { consumeStrokeId: wave.id })).toBe(true);
    expect(engine.history.undoCount).toBe(count + 1); expect(engine.colors.group(a).id).toBe(id); expect(engine.getContentStrokes()).toHaveLength(1);
    engine.undo(); expect(engine.getContentStrokes()).toHaveLength(2); expect(engine.colors.all[0].id).toBe(id);
  });
  test("semantic colors survive symbol normalization and restoration", () => {
    const original = ink("original"), { symbolReplacement } = require("../engine/symbols");
    const symbol = symbolReplacement([original], { symbol: "✓", confidence: 1, source: "default" }, original.bbox, 16);
    const engine = engineWith(symbol); engine.setStrokeColor([symbol.id], theme("cyan"));
    const loaded = new GraphiteEngine(); loaded.load(engine.serialize()); expect(loaded.getContentStrokes()[0].symbol.originalStrokes[0].color).toEqual(theme("cyan"));
    loaded.restoreSymbols(); expect(loaded.getContentStrokes()[0].color).toEqual(theme("cyan")); expect(loaded.colors.all).toHaveLength(1);
  });
  test("recolor Undo survives cached primitive previews and repeated worker compilation", async () => {
    const { BackgroundEngine } = require("../engine/background"), worker = new BackgroundEngine(require("path").resolve(__dirname, "../engine/worker.js"));
    try {
      const engine = new GraphiteEngine({ cellSize: 16, symbols: { enabled: false }, scratchErase: false, smoothingCells: 0 });
      const a = engine.document.createStroke([{ x: 0, y: 80 }, { x: 200, y: 80 }], { id: "line" }); engine.document.addWetStroke(a);
      const input = () => ({ ...engine.document.captureState(), canvas: engine.document.canvas });
      engine.warmPrimitiveCache(a); engine.setStrokeColor([a.id], "#13579b");
      engine.preparePrimitiveStrokes({ symbols: false });
      engine.applyBackgroundResult(await worker.run("compile", engine.options, input()), "compile");
      engine.setStrokeColor([a.id], theme("green")); engine.setStrokeColor([a.id], "#2468ac");
      engine.undo(); expect(engine.colors.selection([a.id]).color).toEqual(theme("green"));
      engine.applyBackgroundResult(await worker.run("preview", engine.options, input()), "preview");
      engine.undo(); expect(engine.colors.selection([a.id]).color).toBe("#13579b");
      engine.undo(); expect(engine.colors.selection([a.id]).color).toBe("#13579b");
      engine.redo(); engine.redo(); expect(engine.colors.selection([a.id]).color).toEqual(theme("green"));
      engine.redo(); expect(engine.colors.selection([a.id]).color).toBe("#2468ac");
    } finally { worker.close(); }
  });
});
describe("per-frame CallOut metadata", () => {
  test("color is one reversible operation independent from outline, geometry and cards", () => {
    const frame = rectangle("frame"), engine = engineWith(frame), points = frame.points, grid = engine.document.grid;
    engine.setStrokeColor([frame.id], "#123456"); const card = engine.flashcards.create(frame.id), count = engine.history.undoCount;
    expect(engine.setCallout(frame.id, { color: theme("yellow"), opacity: .83 })).toBe(true);
    expect(frame.callout).toEqual({ color: theme("yellow"), opacity: .12 }); expect(frame.color).toBe("#123456");
    expect(frame.points).toBe(points); expect(engine.document.grid).toBe(grid); expect(engine.flashcards.all[0]).toBe(card);
    expect(engine.setCallout(frame.id, { color: theme("yellow") })).toBe(false); expect(engine.history.undoCount).toBe(count + 1);
    const loaded = new GraphiteEngine(); loaded.load(engine.serialize()); expect(loaded.getContentStrokes()[0].callout).toEqual(frame.callout);
    engine.undo(); expect(engine.getContentStrokes()[0].callout).toBeUndefined(); engine.redo(); expect(engine.getContentStrokes()[0].callout.opacity).toBe(.12);
    expect(engine.setCallout(frame.id, null)).toBe(true); expect(engine.getContentStrokes()[0]).not.toHaveProperty("callout");
  });
  test("invalid or nonrectangle owners reject metadata; deleting content keeps frame fill", () => {
    const a = ink("a"), frame = rectangle("frame"), engine = engineWith(frame, a);
    expect(engine.setCallout(a.id, { color: "#112233" })).toBe(false);
    expect(normalizeStroke({ ...a, callout: { color: "#112233" } }).callout).toBeUndefined();
    expect(engine.setCallout(frame.id, { color: "#112233" })).toBe(true);
    engine.document.removeStrokes([a.id]); expect(engine.getContentStrokes()[0].callout).toBeDefined();
    engine.document.removeStrokes([frame.id]); expect(engine.getContentStrokes()).toHaveLength(0);
  });
  test("worker cache compares color by value and invalidates changed CallOut metadata", () => {
    const frame = rectangle("frame"), engine = engineWith(frame), previous = new Map(), versions = { points: new WeakMap(), next: 0 };
    const state = () => ({ ...engine.document.captureState(), wetStrokes: engine.getWetStrokes(), nodes: engine.getNodes() });
    engine.setStrokeColor([frame.id], theme("red")); const first = unpackState(packState(state(), versions), previous).wetStrokes[0];
    expect(unpackState(packState(state(), versions), previous).wetStrokes[0]).toBe(first);
    engine.setCallout(frame.id, { color: theme("blue") }); const next = unpackState(packState(state(), versions), previous);
    expect(next.wetStrokes[0]).not.toBe(first); expect(next.wetStrokes[0].callout.color).toEqual(theme("blue")); expect(next.strokeColorGroups).toEqual(engine.colors.all);
    engine.setCallout(frame.id, null); expect(unpackState(packState(state(), versions), previous).wetStrokes[0].callout).toBeUndefined();
  });
  test("shipped worker retains roles, groups and fills through compilation", async () => {
    const frame = rectangle("frame"), a = ink("a", 20), engine = engineWith(frame, a); a.preserveInk = true;
    engine.setStrokeColor(["a"], theme("faint")); engine.setCallout("frame", { color: theme("purple") });
    const { BackgroundEngine } = require("../engine/background"), worker = new BackgroundEngine(require("path").resolve(__dirname, "../engine-worker.js"));
    try {
      const result = await worker.run("compile", engine.options, { ...engine.document.captureState(), canvas: engine.document.canvas });
      engine.applyBackgroundResult(result, "compile"); const loaded = new GraphiteEngine(); loaded.load(engine.serialize());
      expect(loaded.getContentStrokes().find(s => s.id === "a").color).toEqual(theme("faint"));
      expect(loaded.getContentStrokes().find(s => s.id === "frame").callout.color).toEqual(theme("purple")); expect(loaded.colors.all).toHaveLength(1);
    } finally { worker.close(); }
  });
  test("nested/partial overlaps use stable topological order and a single opacity", () => {
    const outer = rectangle("outer", 0, 0, 100, 100, 10), inner = rectangle("inner", 20, 20, 20, 20, 1), cross = rectangle("cross", 70, 70, 50, 50, 20);
    for (const [stroke, color] of [[outer, "#ff0000"], [inner, "#00ff00"], [cross, "#0000ff"]]) stroke.callout = { color, opacity: .12 };
    expect(orderedCallouts([cross, inner, outer]).map(item => item.owner.id)).toEqual(["outer", "inner", "cross"]);
    const parent = new Svg("svg"), layer = renderCallouts(parent, [cross, inner, outer], (tag, attrs) => new Svg(tag, attrs));
    expect(layer.attrs.opacity).toBe("0.12"); expect(layer.children.map(item => item.attrs.fill)).toEqual(["#ff0000", "#00ff00", "#0000ff"]);
    expect(layer.children.every(item => !item.attrs.opacity && !item.attrs["fill-opacity"])).toBe(true);
    outer.callout = { color: "#ffff00" }; expect(orderedCallouts([cross, inner, outer]).map(item => item.owner.id)).toEqual(["outer", "inner", "cross"]);
    const moving = orderedCallouts([inner], { movingIds: new Set([inner.id]), transform: { dx: -100, dy: 50, scale: 2, origin: { x: 0, y: 0 } } });
    expect(moving[0].polygon[0]).toEqual({ x: -60, y: 90 });
  });
});
describe("HSV palette geometry", () => {
  test("parsing never silently discards alpha and normalizes shorthand", () => {
    expect(parseHex(" aB0 ")).toBe("#aabb00"); expect(parseHex("#123456")).toBe("#123456");
    for (const invalid of ["#123456ff", "#12", "#ggg", "rgb(1,2,3)"]) expect(parseHex(invalid)).toBeNull();
    expect(rgbToHSV([128, 128, 128], 127).h).toBe(127);
  });
  test("RGB and HSV agree across the hue ring", () => {
    for (let h = 0; h < 360; h += 7) for (const s of [.1, .5, 1]) for (const v of [.1, .5, 1]) {
      const rgb = hsvToRGB(h, s, v), hsv = rgbToHSV(rgb, h);
      expect(rgbToHex(hsvToRGB(hsv.h, hsv.s, hsv.v))).toBe(rgbToHex(rgb));
    }
  });
  test("fixed triangle puts black above white and pure hue and maps exact HSV", () => {
    const vertices = triangle(), [pure, white, black] = vertices;
    expect(black.x).toBeCloseTo(108); expect(black.y).toBeCloseTo(26);
    expect(white.x).toBeLessThan(black.x); expect(pure.x).toBeGreaterThan(black.x);
    expect(white.y).toBeCloseTo(pure.y); expect(white.y).toBeGreaterThan(black.y);
    expect(svAt(vertices[0], vertices)).toEqual({ s: 1, v: 1 });
    expect(svAt(vertices[1], vertices).s).toBeCloseTo(0, 8); expect(svAt(vertices[2], vertices).v).toBeCloseTo(0, 8);
    for (const s of [0, .2, .5, 1]) for (const v of [.1, .5, 1]) {
      const result = svAt(svPoint(s, v, vertices), vertices); expect(result.s).toBeCloseTo(s, 7); expect(result.v).toBeCloseTo(v, 7);
    }
    const outside = svAt({ x: -1000, y: -1000 }, vertices); expect(outside.s).toBeGreaterThanOrEqual(0); expect(outside.v).toBeLessThanOrEqual(1);
  });
  test("rasterized triangle keeps its geometry and agrees with HSV fields at fractional hue", () => {
    let image;
    const ctx = new Proxy({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: value => { image = value; } }, { get: (target, key) => target[key] || (() => {}) });
    const doc = { createElement: () => ({ setAttribute() {}, getContext: () => ctx }) }, wheel = new ColorWheel(doc);
    const vertices = triangle(); let alpha;
    for (const h of [17.25, 133.75, 287.5]) {
      wheel.draw({ h, s: .5, v: .7 });
      const nextAlpha = image.data.filter((_, i) => i % 4 === 3);
      if (alpha) expect(nextAlpha).toEqual(alpha); else alpha = nextAlpha;
      for (let y = 80; y < 350; y += 29) for (let x = 80; x < 350; x += 31) {
        const p = { x: (x + .5) / 2, y: (y + .5) / 2 };
        if (!weights(p, vertices).every(n => n >= .01)) continue;
        const { s, v } = svAt(p, vertices), rgb = hsvToRGB(h, s, v), i = (y * 432 + x) * 4;
        expect([...image.data.slice(i, i + 4)]).toEqual([...rgb, 255]);
      }
    }
  });
  test("cached hue ring agrees with HSV and each wheel reuses its raster image", () => {
    let image, allocations = 0, rasters = 0;
    const ctx = new Proxy({ createImageData: (w, h) => { allocations++; return { data: new Uint8ClampedArray(w * h * 4) }; }, putImageData: value => { image = value; rasters++; } }, { get: (target, key) => target[key] || (() => {}) });
    const doc = { createElement: () => ({ setAttribute() {}, getContext: () => ctx }) }, wheel = new ColorWheel(doc);
    wheel.draw({ h: 17, s: .5, v: .7 }); const first = image;
    for (let y = 0; y < 432; y += 7) for (let x = 0; x < 432; x += 7) {
      const dx = (x + .5) / 2 - 108, dy = (y + .5) / 2 - 108, r = Math.hypot(dx, dy);
      if (r < 88 || r > 108) continue;
      const i = (y * 432 + x) * 4, rgb = hsvToRGB((Math.atan2(dy, dx) * 180 / Math.PI + 450) % 360, 1, 1);
      expect([...image.data.slice(i, i + 4)]).toEqual([...rgb, 255]);
    }
    wheel.draw({ h: 17, s: .8, v: .9 }); expect(rasters).toBe(1);
    wheel.draw({ h: 133, s: .8, v: .9 }); expect(image).toBe(first); expect(allocations).toBe(1); expect(rasters).toBe(2);
  });
});
