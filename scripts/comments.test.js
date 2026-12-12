const { describe, test, expect } = require("bun:test");
const path = require("path");
const { GraphiteEngine } = require("../engine");
const { createStroke, normalizeStroke, bboxOfStrokes } = require("../engine/geometry");
const { isComment, commentColor, COMMENT_COLOR } = require("../engine/comment-ink");
const { canCombineSources } = require("../engine/stroke-identity");
const { packState, unpackState } = require("../engine/background-state");
const { BackgroundEngine } = require("../engine/background");
const { CommentPreferences } = require("../src/comments/preferences");

const makeEngine = extra => new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0,
  scratchErase: false, arrowGestures: false, symbols: { enabled: false }, ...extra });
const ink = (id, x, comment = false) => createStroke([{ x, y: 20 }, { x: x + 12, y: 35 }], { id, comment });
const field = (engine, id, strokes) => engine.document.addNode({ id, kind: "text", strokes, bbox: bboxOfStrokes(strokes) });
function line(a, b) {
  return Array.from({ length: 21 }, (_, i) => ({ x: a[0] + (b[0] - a[0]) * i / 20, y: a[1] + (b[1] - a[1]) * i / 20, t: i * 10 }));
}

describe("comment ink identity", () => {
  test("only literal true marks comments; v6 preserves colors and loads legacy v4", () => {
    for (const value of [undefined, false, 0, 1, "true", {}, []]) {
      const stroke = normalizeStroke({ ...ink("ordinary", 0), comment: value, color: COMMENT_COLOR });
      expect(stroke).not.toHaveProperty("comment"); expect(isComment(stroke)).toBe(false);
    }
    const comment = normalizeStroke({ ...ink("comment", 20, true), color: "#123456" });
    expect(comment.comment).toBe(true); expect(commentColor(comment)).toBe("#123456");
    expect(commentColor(ink("default", 0, true))).toEqual(COMMENT_COLOR);
    const engine = makeEngine(); engine.document.addWetStroke(comment);
    const raw = JSON.parse(engine.serialize()); expect(raw.version).toBe(6);
    const loaded = makeEngine(); loaded.load(JSON.stringify(raw));
    expect(loaded.getContentStrokes()[0]).toMatchObject({ comment: true, color: "#123456" });
    loaded.load(JSON.stringify({ ...raw, version: 4 }));
    expect(loaded.getContentStrokes()[0]).toMatchObject({ comment: true, color: "#123456" });
    expect(canCombineSources([ink("a", 0), ink("b", 20, true)])).toBe(false);
    expect(canCombineSources([ink("a", 0, true), ink("b", 20, true)])).toBe(true);
  });

  test("same-kind sides assemble and retain every original; mixed sides stay independent", () => {
    for (const mixed of [false, true]) {
      const engine = makeEngine({ deferPrimitives: true, lineMinVoxels: 48 });
      engine.addStroke(line([240, 240], [304, 240]), { id: "a", comment: true, createdAt: 1000, startedAt: 800 });
      engine.addStroke(line([304, 240], [304, 288]), { id: "b", comment: !mixed, createdAt: 1700, startedAt: 1500 });
      if (mixed) {
        expect(engine.getContentStrokes()).toHaveLength(2);
        expect(engine.getContentStrokes().filter(isComment)).toHaveLength(1);
      } else {
        const angle = engine.getContentStrokes()[0];
        expect(angle).toMatchObject({ primitive: "angle", comment: true });
        expect(angle.primitiveSources.map(isComment)).toEqual([true, true]);
        engine.undo(); expect(engine.getContentStrokes()).toHaveLength(2);
        expect(engine.getContentStrokes()[1]).toMatchObject({id:"b",comment:true,preserveInk:true});
        engine.redo(); const loaded = makeEngine(); loaded.load(engine.serialize());
        expect(loaded.getContentStrokes()[0].primitiveSources.map(isComment)).toEqual([true, true]);
        loaded.preparePrimitiveStrokes(); loaded.compileWetStrokes();
        expect(loaded.getContentStrokes().every(isComment)).toBe(true);
      }
    }
  });

  test("symbol replacement, original restoration, recolor and undo keep comment semantics", () => {
    const { symbolReplacement } = require("../engine/symbols"), engine = makeEngine();
    const a = ink("a", 0, true), b = ink("b", 20, true);
    const symbol = symbolReplacement([a, b], { symbol: "✓", confidence: 1, source: "default" }, bboxOfStrokes([a, b]), 16);
    engine.document.addWetStroke(symbol); engine.setStrokeColor([symbol.id], "#2468ac");
    const loaded = makeEngine(); loaded.load(engine.serialize());
    expect(loaded.getContentStrokes()[0].comment).toBe(true);
    expect(loaded.getContentStrokes()[0].symbol.originalStrokes.every(isComment)).toBe(true);
    expect(loaded.restoreSymbols()).toBe(1);
    expect(loaded.getContentStrokes().map(stroke => [stroke.id, stroke.comment, stroke.color])).toEqual([["a", true, "#2468ac"], ["b", true, "#2468ac"]]);
    loaded.undo(); expect(loaded.getContentStrokes()[0].symbol.value).toBe("✓");
    loaded.redo(); expect(loaded.getContentStrokes().every(isComment)).toBe(true);
  });

  test("recognition cannot consume mixed-kind symbol samples", () => {
    const seed = require("../engine/symbol-catalog").DEFAULT_TEMPLATES.templates.find(item => item.symbol === "≠");
    for (const mixed of [false, true]) {
      const engine = makeEngine({ deferPrimitives: true, symbols: { enabled: true, packs:["math"] } });
      seed.strokes.forEach((points, i) => engine.addStroke(points.map(([x, y], t) => ({ x: 200 + x * .5, y: 100 + y * .5, t: t * 10 })),
        { comment: !mixed || i === 0, createdAt: 1000 + i * 500, startedAt: 800 + i * 500 }));
      engine.preparePrimitiveStrokes(); engine.compileWetStrokes();
      if (!mixed) { expect(engine.getContentStrokes()).toHaveLength(1); expect(engine.getContentStrokes()[0].symbol.value).toBe("≠"); }
      else for (const stroke of engine.getContentStrokes()) {
        expect(stroke.symbol?.originalStrokes.every(source => isComment(source) === isComment(stroke)) ?? true).toBe(true);
      }
    }
  });

  test("multi-stroke arrows require matching ink kinds both live and when reprocessed", () => {
    const { recognizeArrow } = require("../engine/arrows");
    for (const mixed of [false, true]) {
      const strokes = [line([0, 0], [200, 0]), line([200, 0], [174, -18]), line([174, 18], [200, 0])]
        .map((points, i) => createStroke(points, { id: `arrow-${i}`, createdAt: 1000 + i * 300, comment: !mixed || i > 0 }));
      const result = recognizeArrow(strokes[2], strokes.slice(0, 2));
      if (mixed) expect(result?.stroke).toBeUndefined();
      else { expect(result.stroke.comment).toBe(true); expect(result.consumed).toHaveLength(2); }
      const engine = makeEngine(); field(engine, "arrow", strokes);
      expect(engine.reprocessArrows()).toBe(mixed ? 0 : 1);
      expect(engine.getContentStrokes().filter(isComment)).toHaveLength(mixed ? 2 : 1);
    }
  });

  test("packed stroke reuse notices semantic-only edits", () => {
    const engine = makeEngine(), previous = new Map(), versions = { points: new WeakMap(), next: 0 };
    const stroke = ink("a", 0); engine.document.addWetStroke(stroke);
    const read = () => unpackState(packState({ wetStrokes: engine.getWetStrokes(), nodes: engine.getNodes() }, versions), previous).wetStrokes[0];
    const ordinary = read(); expect(read()).toBe(ordinary);
    stroke.comment = true; const comment = read(); expect(comment).not.toBe(ordinary); expect(comment.comment).toBe(true);
    delete stroke.comment; expect(read()).not.toHaveProperty("comment");
  });

  test("source and shipped workers preserve comment-only cache edits, compilation and history", async () => {
    for (const filename of ["../engine/worker.js", "../engine-worker.js"]) {
      const worker = new BackgroundEngine(path.resolve(__dirname, filename));
      try {
        const engine = makeEngine({ lineMinVoxels: 4 });
        const stroke = createStroke(line([0, 80], [200, 80]), { id: "line" }); engine.document.addWetStroke(stroke);
        const state = () => ({ ...engine.document.captureState(), wetStrokes: engine.getWetStrokes(), nodes: engine.getNodes(), canvas: engine.document.canvas });
        await worker.run("primitive-preview", engine.options, state());
        stroke.comment = true;
        engine.applyBackgroundResult(await worker.run("compile", engine.options, state()), "compile");
        expect(engine.getContentStrokes()[0]).toMatchObject({ primitive: "line", comment: true });
        engine.undo(); expect(engine.getContentStrokes()[0].comment).toBe(true);
        engine.redo(); const loaded = makeEngine(); loaded.load(engine.serialize());
        expect(loaded.getContentStrokes()[0].comment).toBe(true);
      } finally { worker.close(); }
    }
  });
});

describe("hidden interaction and structural fields", () => {
  const timedInk = (engine, id, x, comment, time) => engine.addStroke([
    { x, y: 100, t: time }, { x, y: 115, t: time + 50 }
  ], { id, comment, preserveInk: true, createdAt: time + 50 });

  test("automatic attachment uses the same fast/slow settings before and after compilation for every ink pairing", () => {
    for (const kinds of [[false, false], [false, true], [true, false], [true, true]]) {
      for (const [distance, time, slowRadius, expected] of [[20, 2500, 24, 1], [20, 2500, 12, 2],
        [48, 1200, 24, 1], [48, 2500, 24, 2], [96, 2500, 112, 1]]) {
        for (const sequential of [false, true]) {
          const engine = makeEngine({ cellSize: 8, clusterXRadiusSlow: slowRadius });
          timedInk(engine, "first", 100, kinds[0], 1000); if (sequential) engine.compileWetStrokes();
          timedInk(engine, "second", 100 + distance, kinds[1], time); engine.compileWetStrokes();
          expect(engine.getNodes()).toHaveLength(expected);
          expect(engine.getContentStrokes().map(isComment)).toEqual(kinds);
          const loaded = makeEngine({ cellSize: 8, clusterXRadiusSlow: slowRadius }); loaded.load(engine.serialize());
          expect(loaded.getNodes()).toHaveLength(expected);
        }
      }
    }
  });

  test("automatically attached comments extend only the exposed VDB and follow their parent through transforms and spacing", () => {
    const engine = makeEngine({ cellSize: 8 });
    timedInk(engine, "ordinary", 100, false, 1000); engine.compileWetStrokes();
    timedInk(engine, "comment", 120, true, 2500); engine.compileWetStrokes();
    expect(engine.getNodes()).toHaveLength(1);
    const node = engine.getNodes()[0], before = engine.serialize(), history = engine.history.undoCount;
    engine.strokeInteractionFilter = stroke => !isComment(stroke);
    const visible = engine.tools.resolver.interactionNode(node);
    expect(visible.strokes.map(stroke => stroke.id)).toEqual(["ordinary"]);
    expect(visible.vdb.cells.every(([x]) => x === 12)).toBe(true);
    expect(visible.vdb.boundary.every(([x]) => x === 12)).toBe(true);
    expect(engine.tools.resolver.at({ x: 120, y: 108 }, 0)).toEqual([]);
    engine.strokeInteractionFilter = () => true;
    expect(engine.tools.resolver.interactionNode(node)).toBe(node);
    expect(node.vdb.cells.some(([x]) => x === 15)).toBe(true);
    engine.strokeInteractionFilter = stroke => !isComment(stroke);
    expect(engine.serialize()).toBe(before); expect(engine.history.undoCount).toBe(history);
    const transform = engine.tools.beginTransform([node.id], { deferred: true });
    transform.update({ dx: 40, dy: 10, scale: 2 }); expect(transform.commit()).toBe(true);
    expect(engine.getContentStrokes().map(stroke => [stroke.id, stroke.bbox.minX])).toEqual([["ordinary", 240], ["comment", 280]]);
    const spacing = engine.tools.beginSpacing({ x: 260, y: 0 }); spacing.update({ direction: "left", distance: 20 });
    expect(spacing.selection.strokeIds).toEqual(["ordinary", "comment"]); expect(spacing.commit()).toBe(true);
    expect(engine.getContentStrokes().map(stroke => [stroke.id, stroke.bbox.minX])).toEqual([["ordinary", 220], ["comment", 260]]);
    engine.undo(); expect(engine.getContentStrokes().find(stroke => stroke.id === "comment").bbox.minX).toBe(280);
    engine.redo(); const loaded = makeEngine({ cellSize: 8 }); loaded.load(engine.serialize());
    expect(loaded.getNodes()).toHaveLength(1); expect(loaded.getContentStrokes().filter(isComment).map(stroke => stroke.id)).toEqual(["comment"]);
  });

  test("automatic comment attachment respects barriers and explicit field separations", () => {
    const engine = makeEngine({ cellSize: 8 });
    const barrier = createStroke([{ x: 112, y: 80 }, { x: 112, y: 140 }], { id: "barrier" });
    barrier.primitive = "line"; barrier.barrier = true;
    engine.document.addNode({ id: "barrier-node", kind: "line", primitive: "line", barrier: true, strokes: [barrier], bbox: barrier.bbox });
    timedInk(engine, "ordinary", 100, false, 1000); engine.compileWetStrokes();
    timedInk(engine, "comment", 124, true, 2500); engine.compileWetStrokes();
    expect(engine.getNodes().filter(node => node.kind === "text")).toHaveLength(2);
    engine.document.removeNode("barrier-node"); engine.document.mergeContentNodesByFieldOverlap();
    expect(engine.getNodes()).toHaveLength(1);
    expect(engine.tools.separateFields([{ x: 96, y: 80 }, { x: 116, y: 140 }])).not.toBeNull();
    expect(engine.getNodes()).toHaveLength(2);
    timedInk(engine, "extension", 100, true, 4000); engine.compileWetStrokes();
    expect(engine.getNodes()).toHaveLength(2);
    const parent = engine.getNodes().find(node => node.strokes.some(stroke => stroke.id === "ordinary"));
    expect(parent.strokes.map(stroke => stroke.id)).toContain("extension");
    const loaded = makeEngine({ cellSize: 8 }); loaded.load(engine.serialize()); expect(loaded.getNodes()).toHaveLength(2);
  });

  test("source and shipped workers attach late comments without dropping hidden structural ownership", async () => {
    for (const filename of ["../engine/worker.js", "../engine-worker.js"]) {
      const worker = new BackgroundEngine(path.resolve(__dirname, filename));
      try {
        const engine = makeEngine({ cellSize: 8 });
        timedInk(engine, "ordinary", 100, false, 1000); engine.compileWetStrokes();
        timedInk(engine, "comment", 120, true, 2500);
        engine.strokeInteractionFilter = stroke => !isComment(stroke);
        engine.applyBackgroundResult(await worker.run("compile", engine.options,
          { ...engine.document.captureState(), canvas: engine.document.canvas }), "compile");
        expect(engine.getNodes()).toHaveLength(1);
        expect(engine.tools.resolver.selection([engine.getNodes()[0].id]).strokeIds).toEqual(["ordinary", "comment"]);
        engine.undo(); expect(engine.getWetStrokes().map(stroke => stroke.id)).toEqual(["comment"]);
        engine.redo(); expect(engine.getNodes()).toHaveLength(1); expect(engine.getContentStrokes().filter(isComment)).toHaveLength(1);
      } finally { worker.close(); }
    }
  });

  test("spacing binds annotations locally without making every line of an ordinary field atomic", () => {
    const engine = makeEngine();
    field(engine, "mixed", [ink("left", 0), ink("right", 160), ink("comment", 180, true)]);
    engine.strokeInteractionFilter = stroke => !isComment(stroke);
    const spacing = engine.tools.beginSpacing({ x: 170, y: 0 }); spacing.update({ direction: "left", distance: 20 });
    expect(spacing.selection.strokeIds).toEqual(["left", "right", "comment"]);
    spacing.cancel();
    const split = engine.tools.beginSpacing({ x: 100, y: 0 }); split.update({ direction: "right", distance: 20 });
    expect(split.selection.strokeIds).toEqual(["right", "comment"]); expect(split.commit()).toBe(true);
    expect(engine.getNodes()).toHaveLength(2);
    expect(engine.getContentStrokes().find(stroke => stroke.id === "left").bbox.minX).toBe(0);
    expect(engine.getContentStrokes().find(stroke => stroke.id === "comment").bbox.minX).toBe(200);
  });

  test("mixed fields have visible hit surfaces but transform and spacing retain hidden ownership", () => {
    const engine = makeEngine(), ordinary = ink("ordinary", 0), comment = ink("comment", 160, true);
    field(engine, "mixed", [ordinary, comment]); field(engine, "distant", [ink("distant", 900, true)]);
    engine.strokeInteractionFilter = stroke => !isComment(stroke);
    const before = engine.serialize(), grid = engine.document.grid;
    expect(engine.tools.resolver.at({ x: 165, y: 25 }, 0)).toEqual([]);
    expect(engine.tools.resolver.at({ x: 4, y: 25 }, 0).map(node => node.id)).toEqual(["mixed"]);
    expect(engine.serialize()).toBe(before); expect(engine.document.grid).toBe(grid);
    expect(engine.tools.resolver.selection(["mixed"]).strokeIds).toEqual(["ordinary", "comment"]);
    expect(engine.tools.transformFields(["mixed"], { dx: 40, dy: 10, scale: 2 })).toBe(true);
    expect(engine.getContentStrokes().find(stroke => stroke.id === "comment")).toMatchObject({ comment: true, bbox: { minX: 360, minY: 50 } });
    const spacing = engine.tools.beginSpacing({ x: -100, y: 0 }); spacing.update({ direction: "right", distance: 20 });
    expect(spacing.selection.strokeIds.sort()).toEqual(["comment", "distant", "ordinary"]); spacing.commit();
    const loaded = makeEngine(); loaded.load(engine.serialize()); expect(loaded.getContentStrokes().filter(isComment)).toHaveLength(2);
  });

  test("scissors ignore hidden fields and preserve kinds through a mixed paperclip split", () => {
    const engine = makeEngine(); field(engine, "a", [ink("a", 0)]); field(engine, "b", [ink("b", 160, true)]);
    const merged = engine.tools.mergeFields(["a", "b"]), join = merged.topology.joins[0];
    const mid = (join.a.x + join.b.x) / 2, cut = [{ x: mid, y: -20 }, { x: mid, y: 80 }];
    engine.strokeInteractionFilter = stroke => !isComment(stroke);
    expect(engine.tools.separateFields(cut)).toBeNull();
    engine.strokeInteractionFilter = () => true;
    expect(engine.tools.separateFields(cut).removedJoins).toBe(1);
    expect(engine.getContentStrokes().find(stroke => stroke.id === "b").comment).toBe(true);
    engine.undo(); expect(engine.getNodes()).toHaveLength(1); engine.redo(); expect(engine.getNodes()).toHaveLength(2);
  });

  test("scratch activation ignores target length while hidden ink remains protected", () => {
    const engine = makeEngine({ scratchErase: true });
    engine.document.addWetStroke(createStroke(line([0, 0], [100, 0]), { id: "hidden", comment: true }));
    engine.document.addWetStroke(createStroke(line([-100, 0], [200, 0]), { id: "long" }));
    const scratch = [0, 12, 24, 36, 48, 60, 72, 84, 96].map((x, i) => ({ x, y: i % 2 ? 18 : -18 }));
    engine.eraseTargetFilter = stroke => !isComment(stroke);
    const state = {active:false};
    expect(engine.previewErase(scratch,state).map(stroke=>stroke.id)).toEqual(["long"]);
    expect(state.active).toBe(true);
    expect(engine.addStroke(scratch,{eraseState:state}).erasedStrokeIds).toEqual(["long"]);
    expect(engine.getContentStrokes().map(stroke=>stroke.id)).toEqual(["hidden"]);
    expect(engine.addStroke(scratch)).toMatchObject({gesture:"erase",changed:false});
    engine.undo();expect(engine.getContentStrokes().map(stroke=>stroke.id)).toEqual(["hidden","long"]);
    engine.eraseTargetFilter = () => true;
    expect(engine.previewErase(scratch).map(stroke => stroke.id)).toContain("hidden");
  });
});

describe("per-file comment preferences", () => {
  test("default hidden, strict booleans, shared views, restart and folder rename/delete", async () => {
    const refreshed = [], files = ["Folder/A.gph", "Folder/B.gph", "Other.gph"], saves = [];
    const views = files.map(path => ({ file: { path }, refreshCommentVisibility() { refreshed.push(this.file.path); } }));
    views.push({ ...views[0] });
    const plugin = { app: { workspace: { getLeavesOfType: () => views.map(view => ({ view })) } }, persistSettings: async () => saves.push({ ...prefs.values }) };
    const prefs = new CommentPreferences(plugin, { "Folder/A.gph": "true", "Folder/B.gph": true });
    expect(prefs.get(files[0])).toBe(false); expect(prefs.get(files[1])).toBe(true);
    expect(prefs.set(files[0], true)).toBe(true); expect(refreshed).toEqual([files[0], files[0]]);
    expect(prefs.set(files[0], true)).toBe(false); expect(prefs.set("", true)).toBe(false);
    const restarted = new CommentPreferences(plugin, JSON.parse(JSON.stringify(prefs.values)));
    expect(restarted.get(files[0])).toBe(true);
    for (const view of views) view.file = { path: view.file.path.replace("Folder/", "Moved/") };
    prefs.rename("Folder", "Moved"); expect(prefs.get("Folder/A.gph")).toBe(false); expect(prefs.get("Moved/A.gph")).toBe(true);
    expect(prefs.get("Moved/B.gph")).toBe(true); expect(refreshed).toContain("Moved/A.gph");
    prefs.remove("Moved"); expect(Object.keys(prefs.values)).toEqual([]); await Promise.resolve(); expect(saves).toHaveLength(3);
  });
});
