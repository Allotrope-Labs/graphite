const { parentPort } = require("worker_threads");
const { GraphiteEngine } = require("./index");
const { unpackState } = require("./background-state");
const { colorKey } = require("./color-values");
const previousStrokes = new Map();
let primitiveCache = new WeakMap();
let optionsKey = null;
let symbolMatcher = null;
let currentOptions = null;
let settingsKey = null;

parentPort.on("message", ({ id, operation, options, packed }) => {
  try {
    if (options) {
      currentOptions = options;
      settingsKey = JSON.stringify(options);
    }
    options = currentOptions || {};
    const nextKey = `${settingsKey}:${JSON.stringify(packed.canvas)}`;
    if (optionsKey !== nextKey) {
      optionsKey = nextKey;
      primitiveCache = new WeakMap();
      previousStrokes.clear();
      symbolMatcher = null;
    }
    const state = unpackState(packed, previousStrokes);
    const primitiveOnly = operation === "primitive-preview" || operation === "writing-preview";
    const engine = new GraphiteEngine(symbolMatcher ? { ...options, symbols: undefined } : options);
    engine.options = { ...engine.options, ...options };
    if (symbolMatcher) engine.symbolMatcher = symbolMatcher;
    else symbolMatcher = engine.symbolMatcher;
    if (state.canvas) engine.setCanvas(state.canvas);
    engine.primitiveCache = primitiveCache;
    engine.pipeline = engine.createPipeline();
    const document = engine.document;
    document.wetStrokes = state.wetStrokes;
    document.nodes = state.nodes;
    document.separations = state.separations;
    document.strokeLinks = state.strokeLinks;
    document.fileLinks = state.fileLinks;
    document.strokeTags = state.strokeTags;
    document.strokeWidthModifiers = state.strokeWidthModifiers;
    document.flashcards = state.flashcards;
    document.strokeColorGroups = state.strokeColorGroups;
    document.markdownEmbeds = state.markdownEmbeds;
    document.contentReserves = state.contentReserves;
    document.retainedStrokeIds = state.retainedStrokeIds;
    document.rebuildIndexesAndGrid();
    engine.setSymbolSuggestions(packed.symbolSuggestions || []);
    const previousPoints = new Map(document.getContentStrokes().map((stroke) => [stroke.id, stroke.points]));
    const previousDrafts = new Map(document.getContentStrokes().map((stroke) => [stroke.id, stroke.primitiveDraft]));
    const previousSources = new Map(document.getContentStrokes().map((stroke) => [stroke.id, stroke.primitiveSources]));
    const previousPending = new Map(document.getContentStrokes().map(stroke=>[stroke.id,stroke.pendingPrimitive]));
    const previousWriting = new Map(document.getContentStrokes().map(stroke=>[stroke.id,`${stroke.writingText}:${stroke.writingPending}`]));
    const appearanceKey = stroke => `${stroke.comment === true}|${colorKey(stroke.color)}|${stroke.callout ? colorKey(stroke.callout.color) : "none"}`;
    const previousColors = new Map(document.getContentStrokes().map(stroke=>[stroke.id,appearanceKey(stroke)]));
    const previousOrigins = new Map(document.getContentStrokes().map(stroke=>[stroke.id,stroke.originIds]));
    const previousEllipses = new Map(document.nodes.map(node => [node.id, node.ellipse]));
    const started = performance.now();
    const changed = operation === "preview" || primitiveOnly
      ? engine.preparePrimitiveStrokes({ symbols: !primitiveOnly, writingOnly: operation === "writing-preview" }) : 0;
    if (operation === "compile") engine.pipeline.run();
    const changedStrokes = document.getContentStrokes().filter((stroke) => previousPoints.get(stroke.id) !== stroke.points ||
      previousDrafts.get(stroke.id) !== stroke.primitiveDraft || previousSources.get(stroke.id) !== stroke.primitiveSources ||
      previousPending.get(stroke.id) !== stroke.pendingPrimitive ||
      previousWriting.get(stroke.id) !== `${stroke.writingText}:${stroke.writingPending}` || previousColors.get(stroke.id) !== appearanceKey(stroke) ||
      previousOrigins.get(stroke.id) !== stroke.originIds);
    parentPort.postMessage({ id, changed, symbolChanged: engine.lastSymbolChange || 0, changedIds: changedStrokes.map((stroke) => stroke.id), changedStrokes,
      symbolSuggestions: !primitiveOnly ? engine.getSymbolSuggestions().map(({ points, ...item }) => item) : undefined,
      durationMs: performance.now() - started,
       state: { wetStrokes: document.wetStrokes.map((stroke) => stroke.id), separations: document.separations, strokeLinks:document.strokeLinks, fileLinks:document.fileLinks, strokeTags:document.strokeTags, strokeWidthModifiers:document.strokeWidthModifiers, strokeColorGroups:document.strokeColorGroups, flashcards:document.flashcards, markdownEmbeds:document.markdownEmbeds,
        reserveReferences: document.contentReserves.map(reserve => ({ id: reserve.id, nodes: reserve.nodes.map(require("./retained-content").nodeReferences) })),
        nodes: operation === "compile" ? document.nodes.map((node) => ({ ...node, strokes: node.strokes.map((stroke) => stroke.id) })) : undefined },
      nodeVdb: (operation === "preview" || primitiveOnly) && changed > 0 ? document.nodes.map((node) => [node.id, node.vdb]) : undefined,
      nodeGeometry: operation !== "compile" ? document.nodes.filter(node => node.ellipse !== previousEllipses.get(node.id))
        .map(node => ({ id: node.id, ellipse: node.ellipse, bbox: node.bbox, strokes: node.strokes.map(stroke => stroke.id) })) : undefined,
      grid: { cells: document.grid.cells, owners: document.grid.owners, barriers: document.barrierCells } });
  } catch (error) {
    parentPort.postMessage({ id, error: error.stack || String(error) });
  }
});
