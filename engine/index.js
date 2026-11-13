const { GraphiteDocument } = require("./document");
const { CompilePipeline } = require("./pipeline");
const { HistoryStack } = require("./history");

const ENGINE_DEFAULTS = {
  cellSize: 32,
  clusterXRadiusFast: 40,
  clusterXRadiusSlow: 24,
  clusterYRadius: 16,
  fastTimeGapMs: 400,
  lineTolerancePx: 14,
  paddingCells: 0,
  smoothingCells: 2,
  structuralModifiers: false,
  historyLimit: 200
};

function pickNumber(value, fallback) {
  return Number.isFinite(value) ? value : fallback;
}

class GraphiteEngine {
  constructor(options = {}) {
    this.options = {
      ...ENGINE_DEFAULTS,
      ...options,
      cellSize: pickNumber(options.cellSize, ENGINE_DEFAULTS.cellSize),
      clusterXRadiusFast: pickNumber(
        options.clusterXRadiusFast,
        ENGINE_DEFAULTS.clusterXRadiusFast
      ),
      clusterXRadiusSlow: pickNumber(
        options.clusterXRadiusSlow,
        ENGINE_DEFAULTS.clusterXRadiusSlow
      ),
      clusterYRadius: pickNumber(options.clusterYRadius, ENGINE_DEFAULTS.clusterYRadius),
      fastTimeGapMs: pickNumber(options.fastTimeGapMs, ENGINE_DEFAULTS.fastTimeGapMs),
      lineTolerancePx: pickNumber(
        options.lineTolerancePx,
        ENGINE_DEFAULTS.lineTolerancePx
      ),
      paddingCells: Math.max(
        0,
        pickNumber(options.paddingCells, ENGINE_DEFAULTS.paddingCells)
      ),
      smoothingCells: Math.max(
        0,
        pickNumber(options.smoothingCells, ENGINE_DEFAULTS.smoothingCells)
      ),
      historyLimit: pickNumber(options.historyLimit, ENGINE_DEFAULTS.historyLimit),
      structuralModifiers:
        typeof options.structuralModifiers === "boolean"
          ? options.structuralModifiers
          : ENGINE_DEFAULTS.structuralModifiers,
      classifier:
        options.classifier && typeof options.classifier === "object"
          ? options.classifier
          : {},
      binding:
        options.binding && typeof options.binding === "object" ? options.binding : {}
    };
    this.history = new HistoryStack(this.options.historyLimit);
    this.document = new GraphiteDocument({
      cellSize: this.options.cellSize,
      paddingCells: this.options.paddingCells,
      smoothingCells: this.options.smoothingCells
    });
    this.pipeline = this.createPipeline();
  }

  createPipeline() {
    return new CompilePipeline({
      document: this.document,
      options: this.options
    });
  }

  configure(options = {}) {
    if (Number.isFinite(options.cellSize)) {
      this.options.cellSize = options.cellSize;
    }
    if (Number.isFinite(options.paddingCells)) {
      this.options.paddingCells = Math.max(0, options.paddingCells);
    }
    if (Number.isFinite(options.smoothingCells)) {
      this.options.smoothingCells = Math.max(0, options.smoothingCells);
    }
    const changed = this.document.configure({
      cellSize: this.options.cellSize,
      paddingCells: this.options.paddingCells,
      smoothingCells: this.options.smoothingCells
    });
    this.pipeline = this.createPipeline();
    return changed;
  }

  load(raw) {
    this.document = GraphiteDocument.fromJSON(raw, {
      cellSize: this.options.cellSize,
      paddingCells: this.options.paddingCells,
      smoothingCells: this.options.smoothingCells
    });
    this.document.rebuildIndexesAndGrid();
    this.document.mergeContentNodesByFieldOverlap({
      lineTolerancePx: this.options.lineTolerancePx
    });
    this.pipeline = this.createPipeline();
    this.history.clear();
    return {
      canvasHeight: this.document.canvasHeight,
      wetStrokes: this.document.wetStrokes.length,
      nodes: this.document.nodes.length
    };
  }

  addStroke(rawPoints, meta = {}) {
    const stroke = this.document.createStroke(rawPoints, meta);
    if (!stroke) {
      return null;
    }
    const before = this.document.captureState();
    this.document.addWetStroke(stroke);
    this.history.record({
      label: "stroke",
      before,
      after: this.document.captureState()
    });
    return stroke;
  }

  compileWetStrokes() {
    const before = this.document.captureState();
    const record = this.pipeline.run();
    if (!record) {
      this.document.restoreState(before);
      return null;
    }
    this.history.record({
      label: "compile",
      before,
      after: this.document.captureState()
    });
    return record;
  }

  undo() {
    const entry = this.history.undo();
    if (!entry) {
      return null;
    }
    this.document.restoreState(entry.before);
    return entry.label;
  }

  redo() {
    const entry = this.history.redo();
    if (!entry) {
      return null;
    }
    this.document.restoreState(entry.after);
    return entry.label;
  }

  canUndo() {
    return this.history.canUndo();
  }

  canRedo() {
    return this.history.canRedo();
  }

  getWetStrokes() {
    return this.document.getWetStrokes();
  }

  getNodes() {
    return this.document.getNodes();
  }

  getContentStrokes() {
    return this.document.getContentStrokes();
  }

  queryNearPoint(x, y, radius) {
    return this.document.grid.queryNearPoint(x, y, radius);
  }

  isAreaFree(bbox, margin = 0) {
    return this.document.grid.isFree(bbox, margin);
  }

  setCanvasHeight(height) {
    this.document.setCanvasHeight(height);
  }

  serialize(canvasHeight) {
    if (Number.isFinite(canvasHeight)) {
      this.document.setCanvasHeight(canvasHeight);
    }
    return this.document.serialize();
  }
}

module.exports = { ENGINE_DEFAULTS, GraphiteEngine };
