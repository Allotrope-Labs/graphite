const { parentPort } = require("worker_threads");
const { GraphiteEngine } = require("./index");
const { unpackState } = require("./background-state");
const previousStrokes = new Map();
let primitiveCache = new WeakMap();
let optionsKey = null;

parentPort.on("message", ({ id, operation, options, packed }) => {
  try {
    const nextKey = JSON.stringify([options, packed.canvas]);
    if (optionsKey !== nextKey) {
      optionsKey = nextKey;
      primitiveCache = new WeakMap();
      previousStrokes.clear();
    }
    const state = unpackState(packed, previousStrokes);
    const engine = new GraphiteEngine(options);
    if (state.canvas) engine.setCanvas(state.canvas);
    engine.primitiveCache = primitiveCache;
    engine.pipeline = engine.createPipeline();
    const document = engine.document;
    document.wetStrokes = state.wetStrokes;
    document.nodes = state.nodes;
    document.rebuildIndexesAndGrid();
    const previousPoints = new Map(document.getContentStrokes().map((stroke) => [stroke.id, stroke.points]));
    const started = performance.now();
    const changed = operation === "preview" ? engine.preparePrimitiveStrokes() : 0;
    if (operation === "compile") engine.pipeline.run();
    const changedStrokes = document.getContentStrokes().filter((stroke) => previousPoints.get(stroke.id) !== stroke.points);
    parentPort.postMessage({ id, changed, changedIds: changedStrokes.map((stroke) => stroke.id), changedStrokes,
      durationMs: performance.now() - started,
      state: { wetStrokes: document.wetStrokes.map((stroke) => stroke.id),
        nodes: operation === "compile" ? document.nodes.map((node) => ({ ...node, strokes: node.strokes.map((stroke) => stroke.id) })) : undefined },
      nodeVdb: operation === "preview" && changed > 0 ? document.nodes.map((node) => [node.id, node.vdb]) : undefined,
      grid: { cells: document.grid.cells, owners: document.grid.owners, barriers: document.barrierCells } });
  } catch (error) {
    parentPort.postMessage({ id, error: error.stack || String(error) });
  }
});
