const { GraphiteDocument } = require("./document");
const { CompilePipeline } = require("./pipeline");
const { HistoryStack } = require("./history");
const {
  expandEllipseToStrokes,
  extractPrimitives
} = require("./primitives");
const { computeBBox } = require("./geometry");
const { snapPrimitiveStroke } = require("./snapping");

const ENGINE_DEFAULTS = {
  cellSize: 32,
  clusterXRadiusFast: 64,
  clusterXRadiusSlow: 24,
  clusterYRadius: 20,
  fastTimeGapMs: 400,
  lineTolerancePx: 16,
  lineMinVoxels: 12,
  ellipseSensitivity: 1,
  paddingCells: 0,
  smoothingCells: 2,
  blockingMaxGapCells: 16,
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
      lineMinVoxels: pickNumber(
        options.lineMinVoxels,
        ENGINE_DEFAULTS.lineMinVoxels
      ),
      ellipseSensitivity: pickNumber(
        options.ellipseSensitivity,
        ENGINE_DEFAULTS.ellipseSensitivity
      ),
      paddingCells: Math.max(
        0,
        pickNumber(options.paddingCells, ENGINE_DEFAULTS.paddingCells)
      ),
      smoothingCells: Math.max(
        0,
        pickNumber(options.smoothingCells, ENGINE_DEFAULTS.smoothingCells)
      ),
      blockingMaxGapCells: Math.max(
        0,
        pickNumber(
          options.blockingMaxGapCells,
          ENGINE_DEFAULTS.blockingMaxGapCells
        )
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
      smoothingCells: this.options.smoothingCells,
      blockingMaxGapCells: this.options.blockingMaxGapCells
    });
    this.document.mergeOptions = this.getMergeOptions();
    this.pipeline = this.createPipeline();
  }

  getMergeOptions() {
    return {
      lineTolerancePx: this.options.lineTolerancePx,
      bridgeXRadiusPx: this.options.clusterXRadiusFast,
      bridgeYRadiusPx: this.options.clusterYRadius,
      bridgeTimeGapMs: this.options.fastTimeGapMs
    };
  }

  createPipeline() {
    return new CompilePipeline({
      document: this.document,
      options: this.options
    });
  }

  configure(options = {}) {
    const previousMergeOptions = { ...(this.document.mergeOptions || {}) };
    if (Number.isFinite(options.cellSize)) {
      this.options.cellSize = options.cellSize;
    }
    if (Number.isFinite(options.paddingCells)) {
      this.options.paddingCells = Math.max(0, options.paddingCells);
    }
    if (Number.isFinite(options.smoothingCells)) {
      this.options.smoothingCells = Math.max(0, options.smoothingCells);
    }
    if (Number.isFinite(options.blockingMaxGapCells)) {
      this.options.blockingMaxGapCells = Math.max(
        0,
        options.blockingMaxGapCells
      );
    }
    if (Number.isFinite(options.clusterXRadiusFast)) {
      this.options.clusterXRadiusFast = Math.max(1, options.clusterXRadiusFast);
    }
    if (Number.isFinite(options.clusterXRadiusSlow)) {
      this.options.clusterXRadiusSlow = Math.max(1, options.clusterXRadiusSlow);
    }
    if (Number.isFinite(options.clusterYRadius)) {
      this.options.clusterYRadius = Math.max(1, options.clusterYRadius);
    }
    if (Number.isFinite(options.fastTimeGapMs)) {
      this.options.fastTimeGapMs = Math.max(0, options.fastTimeGapMs);
    }
    if (Number.isFinite(options.lineTolerancePx)) {
      this.options.lineTolerancePx = Math.max(1, options.lineTolerancePx);
    }
    if (Number.isFinite(options.lineMinVoxels)) {
      this.options.lineMinVoxels = Math.max(1, options.lineMinVoxels);
    }
    if (Number.isFinite(options.ellipseSensitivity)) {
      this.options.ellipseSensitivity = Math.max(
        0.5,
        Math.min(2, options.ellipseSensitivity)
      );
    }
    this.document.mergeOptions = this.getMergeOptions();
    const mergeOptionsChanged = Object.keys(this.document.mergeOptions).some(
      (key) => this.document.mergeOptions[key] !== previousMergeOptions[key]
    );
    let changed = this.document.configure({
      cellSize: this.options.cellSize,
      paddingCells: this.options.paddingCells,
      smoothingCells: this.options.smoothingCells,
      blockingMaxGapCells: this.options.blockingMaxGapCells
    });
    if (mergeOptionsChanged) {
      this.document.mergeContentNodesByFieldOverlap();
      changed = true;
    }
    this.pipeline = this.createPipeline();
    return changed;
  }

  load(raw) {
    this.document = GraphiteDocument.fromJSON(raw, {
      cellSize: this.options.cellSize,
      paddingCells: this.options.paddingCells,
      smoothingCells: this.options.smoothingCells,
      blockingMaxGapCells: this.options.blockingMaxGapCells
    });
    this.document.mergeOptions = this.getMergeOptions();
    this.document.rebuildIndexesAndGrid();
    this.document.mergeContentNodesByFieldOverlap();
    this.pipeline = this.createPipeline();
    this.history.clear();
    return {
      canvasHeight: this.document.canvasHeight,
      wetStrokes: this.document.wetStrokes.length,
      nodes: this.document.nodes.length
    };
  }

  preparePrimitiveStrokes() {
    let changed = 0;
    const primitive = extractPrimitives(this.document.wetStrokes, this.options);
    for (const item of primitive.lines.concat(primitive.shapes)) {
      const stroke = this.document.getWetStroke(item.stroke.id);
      if (stroke === item.stroke) continue;
      Object.assign(stroke, item.stroke);
      changed += 1;
    }
    const groups = primitive.shapes.some((item) => item.shape.kind === "ellipse")
      ? this.document.getEllipseContentGroups()
      : [];
    const contentStrokes = groups.flatMap((group) => group.strokes);
    for (const stroke of this.document.wetStrokes) {
      if (stroke.primitive !== "ellipse" || !stroke.ellipse) {
        continue;
      }
      stroke.ellipseBase = stroke.ellipseBase || { ...stroke.ellipse };
      const expanded = expandEllipseToStrokes(stroke.ellipse,
        contentStrokes.filter((item) => item.id !== stroke.id), {
        baseEllipse: stroke.ellipseBase,
        groups
      });
      if (expanded.ellipse.rx <= stroke.ellipse.rx + 0.01 && expanded.ellipse.ry <= stroke.ellipse.ry + 0.01) {
        continue;
      }
      stroke.ellipse = expanded.ellipse;
      stroke.points = expanded.points;
      stroke.bbox = computeBBox(expanded.points);
      changed += 1;
    }
    if (changed > 0) {
      this.document.rebuildIndexesAndGrid();
    }
    return changed;
  }

  getWetVdbPreview() {
    return this.document.getWetVdbPreview();
  }

  addStroke(rawPoints, meta = {}) {
    let stroke = this.document.createStroke(rawPoints, meta);
    if (!stroke) {
      return null;
    }
    const before = this.document.captureState();
    const targets = this.document.wetStrokes.map((item) => ({ stroke: item }));
    for (const node of this.document.nodes) {
      if ((node.kind === "line" || node.kind === "shape") && node.strokes.length === 1) {
        targets.push({ node, stroke: { ...node.strokes[0], primitive: node.primitive || node.strokes[0].primitive } });
      }
    }
    const snapped = snapPrimitiveStroke(stroke, targets, this.options);
    if (snapped) {
      stroke = snapped.stroke;
      for (const target of snapped.targets) {
        if (!target.node) this.document.removeWetStroke(target.stroke.id);
      }
    }
    const saved = snapped ? snapped.targets.filter((target) => target.node) : [];
    if (saved.length > 0) {
      const node = saved[0].node;
      node.strokes = [stroke];
      node.bbox = stroke.bbox;
      node.primitive = stroke.primitive;
      node.kind = stroke.primitive === "line" ? "line" : "shape";
      node.barrier = true;
      node.closed = stroke.primitive === "rectangle";
      if (stroke.primitive === "line") node.angle = stroke.angle;
      else delete node.angle;
      const replacedIds = new Set(saved.slice(1).map((target) => target.node.id));
      this.document.nodes = this.document.nodes.filter((item) => !replacedIds.has(item.id));
      for (const item of this.document.nodes) {
        for (const key of ["targetNodeId", "fromNodeId", "toNodeId"]) {
          if (replacedIds.has(item[key])) item[key] = node.id;
        }
        if (item.targetNodeId === node.id) item.targetLineId = null;
        for (const key of ["groupedNodeIds", "enclosedNodeIds"]) {
          if (Array.isArray(item[key])) item[key] = Array.from(new Set(item[key].map((id) => replacedIds.has(id) ? node.id : id)));
        }
      }
    } else {
      this.document.addWetStroke(stroke);
    }
    if (snapped) this.document.rebuildIndexesAndGrid();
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

  setNodeText(nodeId, text, meta = {}) {
    const before = this.document.captureState();
    if (!this.document.setNodeText(nodeId, text, meta)) {
      return false;
    }
    this.history.record({
      label: "recognize",
      before,
      after: this.document.captureState()
    });
    return true;
  }

  setNodesText(items) {
    if (!Array.isArray(items) || items.length === 0) {
      return false;
    }
    const before = this.document.captureState();
    let changed = false;
    for (const item of items) {
      if (!item || typeof item.nodeId !== "string") {
        continue;
      }
      if (this.document.setNodeText(item.nodeId, item.text, item.meta || {})) {
        changed = true;
      }
    }
    if (!changed) {
      return false;
    }
    this.history.record({
      label: "recognize",
      before,
      after: this.document.captureState()
    });
    return true;
  }

  clearNodeText(nodeId) {
    const before = this.document.captureState();
    if (!this.document.clearNodeText(nodeId)) {
      return false;
    }
    this.history.record({
      label: "restore-ink",
      before,
      after: this.document.captureState()
    });
    return true;
  }

  clearNodesText(nodeIds) {
    if (!Array.isArray(nodeIds) || nodeIds.length === 0) {
      return false;
    }
    const before = this.document.captureState();
    let changed = false;
    for (const nodeId of nodeIds) {
      if (this.document.clearNodeText(nodeId)) {
        changed = true;
      }
    }
    if (!changed) {
      return false;
    }
    this.history.record({
      label: "restore-ink",
      before,
      after: this.document.captureState()
    });
    return true;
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



