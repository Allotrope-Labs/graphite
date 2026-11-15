const { GraphiteDocument } = require("./document");
const { CompilePipeline } = require("./pipeline");
const { HistoryStack } = require("./history");
const {
  expandEllipseToStrokes,
  extractPrimitives
} = require("./primitives");
const { computeBBox, createId } = require("./geometry");
const { snapPrimitiveStroke } = require("./snapping");
const { findEraseTargets } = require("./erase-gesture");
const { recognizeArrow, ARROW_GAP_MS } = require("./arrows");
const { normalizeCanvas, magnetizeStroke } = require("./paper");
const { SymbolMatcher, recognizeSymbolStrokes } = require("./symbols");
const { numericRetracing } = require("./ink-guard");

const ENGINE_DEFAULTS = {
  cellSize: 32,
  clusterXRadiusFast: 64,
  clusterXRadiusSlow: 24,
  clusterYRadius: 20,
  fastTimeGapMs: 400,
  lineTolerancePx: 16,
  lineMinVoxels: 12,
  lineSensitivity: 1,
  ellipseSensitivity: 1,
  paddingCells: 0,
  smoothingCells: 2,
  blockingMaxGapCells: 16,
  scratchErase: false,
  arrowGestures: true,
  deferPrimitives: false,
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
      lineSensitivity: Math.max(0.5, Math.min(2, pickNumber(options.lineSensitivity, ENGINE_DEFAULTS.lineSensitivity))),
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
      scratchErase: typeof options.scratchErase === "boolean" ? options.scratchErase : ENGINE_DEFAULTS.scratchErase,
      arrowGestures: typeof options.arrowGestures === "boolean" ? options.arrowGestures : ENGINE_DEFAULTS.arrowGestures
    };
    this.history = new HistoryStack(this.options.historyLimit);
    this.document = new GraphiteDocument({
      cellSize: this.options.cellSize,
      paddingCells: this.options.paddingCells,
      smoothingCells: this.options.smoothingCells,
      blockingMaxGapCells: this.options.blockingMaxGapCells
    });
    this.document.mergeOptions = this.getMergeOptions();
    this.primitiveCache = new WeakMap();
    this.symbolMatcher = options.symbols?.enabled ? new SymbolMatcher(options.symbols) : null;
    this.pipeline = this.createPipeline();
    this.recentGestureStrokes = [];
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
      primitiveCache: this.primitiveCache,
      prepareSymbols: () => { this.resolvePendingPrimitives(); const changed = this.prepareSymbolStrokes({ final: true });
        this.adaptEllipses(); return changed; },
      deferStroke: stroke => this.deferredBulletIds?.has(stroke.id),
      options: { ...this.options, canvas: this.document.canvas }
    });
  }

  configure(options = {}) {
    const previousLineSensitivity = this.options.lineSensitivity;
    this.primitiveCache = new WeakMap();
    if (Object.prototype.hasOwnProperty.call(options, "symbols")) {
      this.options.symbols = options.symbols;
      this.symbolMatcher = options.symbols?.enabled ? new SymbolMatcher(options.symbols) : null;
    }
    for (const key of ["scratchErase", "arrowGestures"]) {
      if (typeof options[key] === "boolean") {
        if (this.options[key] !== options[key]) this.recentGestureStrokes = [];
        this.options[key] = options[key];
      }
    }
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
    if (Number.isFinite(options.lineSensitivity)) {
      this.options.lineSensitivity = Math.max(0.5, Math.min(2, options.lineSensitivity));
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
    return changed || previousLineSensitivity !== this.options.lineSensitivity;
  }

  load(raw) {
    this.primitiveCache = new WeakMap();
    this.recentGestureStrokes = [];
    this.document = GraphiteDocument.fromJSON(raw, {
      cellSize: this.options.cellSize,
      paddingCells: this.options.paddingCells,
      smoothingCells: this.options.smoothingCells,
      blockingMaxGapCells: this.options.blockingMaxGapCells
    });
    if (this.document.captureInk) this.enableInkCapture();
    this.document.mergeOptions = this.getMergeOptions();
    this.options.cellSize = this.document.cellSize;
    this.document.rebuildIndexesAndGrid();
    this.document.mergeContentNodesByFieldOverlap();
    this.pipeline = this.createPipeline();
    this.history.clear();
    return {
      canvasHeight: this.document.canvasHeight,
      canvas: this.document.canvas,
      canvasModeStored: this.document.canvasModeStored,
      wetStrokes: this.document.wetStrokes.length,
      nodes: this.document.nodes.length
    };
  }

  enableInkCapture() {
    this.document.captureInk = true;
    for (const stroke of this.getContentStrokes()) if (!stroke.primitive) stroke.preserveInk = true;
  }

  preparePrimitiveStrokes(options = {}) {
    let changed = this.resolvePendingPrimitives();
    changed += options.symbols === false ? (this.lastSymbolChange = 0) : this.prepareSymbolStrokes();
    const primitive = extractPrimitives(this.document.wetStrokes,
      { ...this.options, canvas: this.document.canvas }, this.primitiveCache);
    for (const item of primitive.lines.concat(primitive.shapes)) {
      const stroke = this.document.getWetStroke(item.stroke.id);
      if (stroke === item.stroke) continue;
      if (this.symbolMatcher?.reservesPrimitive(stroke, item.stroke.primitive, this.document.cellSize)) continue;
      Object.assign(stroke, item.stroke);
      changed += 1;
    }
    changed += this.adaptEllipses();
    if (changed > 0) this.document.rebuildIndexesAndGrid();
    return changed;
  }

  adaptEllipses() {
    if (this.document.captureInk) return 0;
    const ellipses = this.document.getContentStrokes().filter(stroke =>
      stroke.primitive === "ellipse" && stroke.ellipse && !stroke.preserveInk);
    if (!ellipses.length) return 0;
    const groups = this.document.getEllipseContentGroups();
    const contentStrokes = groups.flatMap(group => group.strokes);
    let changed = 0;
    for (const stroke of ellipses) {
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
      for (const node of this.document.nodes) if (node.strokes.includes(stroke)) {
        node.ellipse = stroke.ellipse;
        node.bbox = computeBBox(node.strokes.flatMap(item => item.points));
      }
      changed += 1;
    }
    if (changed > 0) {
      this.document.rebuildIndexesAndGrid();
    }
    return changed;
  }

  resolvePendingPrimitives() {
    const pending = this.document.wetStrokes.filter(stroke=>stroke.pendingPrimitive && !stroke.primitive)
      .sort((a,b)=>a.createdAt-b.createdAt);
    if (!pending.length) return 0;
    for (const stroke of pending) this.document.removeWetStroke(stroke.id);
    for (const stroke of pending) {
      const result=this.addStroke(stroke.points, {
        ...stroke,resolvePrimitives:true,recordHistory:false,skipErase:true
      });
      // Replaying raw ink must preserve its immutable point-array identity.
      if (result && !result.primitive) { result.points=stroke.points;result.bbox=stroke.bbox; }
    }
    this.document.rebuildIndexesAndGrid();
    return pending.length;
  }

  warmPrimitiveCache(stroke) {
    extractPrimitives([stroke], { ...this.options, canvas: this.document.canvas }, this.primitiveCache);
  }

  prepareSymbolStrokes(options = {}) {
    this.deferredBulletIds = new Set();
    if (!this.symbolMatcher) return (this.lastSymbolChange = 0);
    const primitive = extractPrimitives(this.document.wetStrokes,
      { ...this.options, canvas: this.document.canvas }, this.primitiveCache);
    const protectedStrokeIds = new Set(primitive.lines.concat(primitive.shapes)
      .filter(item => !this.symbolMatcher.reservesPrimitive(
        this.document.getWetStroke(item.stroke.id), item.stroke.primitive, this.document.cellSize))
      .map(item => item.stroke.id));
    this.lastSymbolChange = recognizeSymbolStrokes(this.document, this.symbolMatcher,
      { ...options, protectedStrokeIds, deferredBulletIds: this.deferredBulletIds });
    return this.lastSymbolChange;
  }

  restoreSymbols() {
    const strokes = this.getContentStrokes().filter((stroke) => stroke.symbol?.originalStrokes?.length);
    if (!strokes.length) return 0;
    const before = this.document.captureHistoryState();
    for (const stroke of strokes) {
      this.document.removeStrokes([stroke.id]);
      for (const original of stroke.symbol.originalStrokes) this.document.addWetStroke({
        ...original, preserveInk: true, points: original.points.map((point) => ({ ...point })), bbox: computeBBox(original.points)
      });
    }
    this.document.rebuildIndexesAndGrid();
    this.history.record({ label: "restore-symbols", before, after: this.document.captureHistoryState() });
    return strokes.length;
  }

  applyBackgroundResult(result, operation) {
    if (!result) return false;
    const before = operation === "compile" || result.symbolChanged ? this.document.captureHistoryState() : null;
    const document = this.document;
    const existing = new Map(document.getContentStrokes().map((stroke) => [stroke.id, stroke]));
    for (const stroke of result.changedStrokes) existing.set(stroke.id, stroke);
    document.wetStrokes = result.state.wetStrokes.map((id) => existing.get(id));
    if (operation === "compile") {
      document.nodes = result.state.nodes.map((node) => ({ ...node, strokes: node.strokes.map((id) => existing.get(id)) }));
    } else {
      for (const update of result.nodeGeometry || []) {
        const node = document.getNode(update.id);
        if (node) Object.assign(node, update, { strokes: update.strokes.map(id => existing.get(id)) });
      }
      for (const [id, vdb] of result.nodeVdb || []) {
        const node = document.getNode(id);
        if (node) node.vdb = vdb;
      }
    }
    document.wetIndex = new Map(document.wetStrokes.map((stroke) => [stroke.id, stroke]));
    document.nodeIndex = new Map(document.nodes.map((node) => [node.id, node]));
    document.grid.cells = result.grid.cells;
    document.grid.owners = result.grid.owners;
    document.barrierCells = result.grid.barriers;
    if (operation === "compile") {
      this.history.record({ label: "compile", before, after: document.captureHistoryState() });
    } else if (result.symbolChanged) {
      this.history.record({ label: "symbols", before, after: document.captureHistoryState() });
    }
    return true;
  }

  getWetVdbPreview() {
    return this.document.getWetVdbPreview();
  }

  addStroke(rawPoints, meta = {}) {
    this.lastStrokeChange = { nodesChanged: false };
    let stroke = this.document.createStroke(rawPoints, meta);
    if (!stroke) {
      return null;
    }
    const before = meta.recordHistory === false ? null : this.document.captureHistoryState();
    const record = label => { if (before) this.history.record({label,before,after:this.document.captureHistoryState()}); };
    const eraseTargets = meta.skipErase ? [] : this.previewErase(stroke.points, meta.eraseState);
    if (eraseTargets.length) {
      this.lastStrokeChange.nodesChanged = true;
      this.document.removeStrokes(eraseTargets.map((item) => item.id));
      this.recentGestureStrokes = [];
      record("erase");
      return { gesture: "erase", erasedStrokeIds: eraseTargets.map((item) => item.id) };
    }
    if (this.document.captureInk || meta.preserveInk) {
      stroke.preserveInk = true;
      stroke.startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : stroke.createdAt;
      this.document.addWetStroke(stroke);
      record("stroke");
      return stroke;
    }
    const deferLines = this.options.deferPrimitives && !meta.resolvePrimitives;
    const existingIds = new Set(this.getContentStrokes().filter(item =>
      (!item.primitive || item.primitiveDraft === true) && !item.preserveInk).map((item) => item.id));
    const startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : stroke.createdAt;
    stroke.startedAt = startedAt;
    const rawStroke = { ...stroke, startedAt, points: stroke.points.map((point) => ({ ...point })) };
    // Keep the shaft while a recently finished wing is eligible, even when
    // drawing that wing took longer than the gap allowed between strokes.
    const windowStart = this.recentGestureStrokes.reduce((earliest, item) => {
      const gap = startedAt - item.createdAt;
      return gap >= 0 && gap <= ARROW_GAP_MS
        ? Math.min(earliest, item.startedAt ?? item.createdAt) : earliest;
    }, startedAt);
    this.recentGestureStrokes = this.recentGestureStrokes.filter((item) => existingIds.has(item.id) &&
      item.createdAt <= startedAt && windowStart - item.createdAt <= ARROW_GAP_MS);
    // Preview/reload/undo may replace the stroke objects. Pending raw ink and
    // draft lines remain eligible, using originals rather than the display.
    const recentIds = new Set(this.recentGestureStrokes.map(item => item.id));
    for (const item of this.document.wetStrokes) {
      if ((item.primitive && (item.primitive !== "line" || !item.primitiveDraft)) || item.preserveInk || recentIds.has(item.id) ||
        startedAt < item.createdAt || startedAt - item.createdAt > ARROW_GAP_MS) continue;
      const source = item.primitiveSources?.length === 1 ? item.primitiveSources[0] : item;
      this.recentGestureStrokes.push({ ...source, id: item.id, primitive: undefined, barrier: undefined });
    }
    this.recentGestureStrokes.sort((a, b) => a.createdAt - b.createdAt);
    const arrow = this.options.arrowGestures ? recognizeArrow(stroke, this.recentGestureStrokes, startedAt) : null;
    if (arrow && arrow.stroke) {
      this.lastStrokeChange.nodesChanged = true;
      stroke = arrow.stroke;
      const replaced = this.document.removeStrokes(arrow.consumed, stroke);
      if (!replaced) this.document.addWetStroke(stroke);
      this.recentGestureStrokes = [];
      record("arrow");
      return stroke;
    }
    const targets = this.document.wetStrokes.map((item) => ({ stroke: item,
      expired: startedAt - item.createdAt > 4000 }));
    for (const node of this.document.nodes) {
      if ((node.kind === "line" || node.kind === "shape") && node.strokes.length === 1) {
        targets.push({ node, stroke: { ...node.strokes[0], primitive: node.primitive || node.strokes[0].primitive } });
      }
    }
    let snapped = arrow && arrow.pending ? null : snapPrimitiveStroke(stroke, targets, {
      ...this.options,
      deferLines,
      isPendingSymbolPath: this.symbolMatcher
        ? item => this.symbolMatcher.isPendingPath(item, "line", this.document.cellSize) : undefined
    });
    if (snapped?.targets.length && numericRetracing(rawStroke, this.recentGestureStrokes)) snapped = null;
    if (snapped) {
      stroke = magnetizeStroke(snapped.stroke, this.document.canvas);
      for (const target of snapped.targets) {
        if (!target.node) this.document.removeWetStroke(target.stroke.id);
      }
    }
    if (deferLines && !snapped && !arrow?.pending) {
      // Completed shapes are unambiguous at pen-up. Standalone lines retain
      // their raw ink until the normal preview, except the deliberate >24-cell
      // flourish. Symbol reservations still protect their original contours.
      const primitive = extractPrimitives([stroke], { ...this.options,
        lineMinVoxels: 24, canvas: this.document.canvas });
      const fitted = primitive.shapes[0] || primitive.lines[0];
      if (fitted && !this.symbolMatcher?.reservesPrimitive(stroke, fitted.stroke.primitive, this.document.cellSize)) {
        stroke = fitted.stroke;
        if (stroke.primitive === "ellipse") {
          const groups = this.document.getEllipseContentGroups();
          const expanded = expandEllipseToStrokes(stroke.ellipse, groups.flatMap(group => group.strokes), {
            baseEllipse: stroke.ellipseBase, groups
          });
          stroke = { ...stroke, ellipse: expanded.ellipse, points: expanded.points, bbox: computeBBox(expanded.points) };
        }
      }
    }
    if (deferLines && !stroke.primitive) stroke.pendingPrimitive = true;
    const saved = snapped ? snapped.targets.filter((target) => target.node) : [];
    if (saved.length > 0) {
      this.lastStrokeChange.nodesChanged = true;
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
    if (!snapped) this.recentGestureStrokes.push(rawStroke);
    record("stroke");
    return stroke;
  }

  previewErase(points, state = null) {
    return this.options.scratchErase ? findEraseTargets(points, this.getContentStrokes(), state) : [];
  }

  reprocessArrows() {
    this.resolvePendingPrimitives();
    const before = this.document.captureHistoryState();
    const strokes = this.getContentStrokes().filter((stroke) => !stroke.primitive && !stroke.preserveInk)
      .sort((a, b) => a.createdAt - b.createdAt);
    let recent = [], count = 0;
    for (const stroke of strokes) {
      const duration = Math.max(0, (stroke.points.at(-1)?.t || 0) - (stroke.points[0]?.t || 0));
      const startedAt = stroke.createdAt - duration;
      // The original point timestamps retain the inter-stroke pen-down gap
      // even when these strokes have already been compiled into text nodes.
      const windowStart = recent.reduce((earliest, item) => {
        const gap = startedAt - item.createdAt;
        return gap >= 0 && gap <= ARROW_GAP_MS ? Math.min(earliest, item.startedAt ?? item.createdAt) : earliest;
      }, startedAt);
      recent = recent.filter((item) => item.createdAt <= startedAt && windowStart - item.createdAt <= ARROW_GAP_MS);
      const result = recognizeArrow(stroke, recent, startedAt);
      if (!result?.stroke) {
        recent.push({ ...stroke, startedAt });
        continue;
      }
      const selected = new Set([stroke.id, ...result.consumed]);
      const wasCompiled = this.document.nodes.some((node) => node.strokes.some((item) => selected.has(item.id)));
      const replaced = this.document.removeStrokes([...selected], result.stroke);
      if (!replaced) {
        if (wasCompiled) {
          const arrow = result.stroke;
          this.document.addNode({ id: createId("node"), kind: "shape", primitive: "arrow", barrier: true, closed: false,
            strokes: [arrow], bbox: arrow.bbox, createdAt: arrow.createdAt, angle: arrow.angle, arrow: arrow.arrow });
        } else this.document.addWetStroke(result.stroke);
      }
      recent = recent.filter((item) => !selected.has(item.id));
      count += 1;
    }
    if (count) {
      this.recentGestureStrokes = [];
      this.primitiveCache = new WeakMap();
      this.pipeline = this.createPipeline();
      this.history.record({ label: "arrows", before, after: this.document.captureHistoryState() });
    }
    return count;
  }

  compileWetStrokes() {
    if (this.document.wetStrokes.length === 0) return null;
    const before = this.document.captureHistoryState();
    const record = this.pipeline.run();
    if (!record) {
      this.document.restoreState(before);
      return null;
    }
    this.history.record({
      label: "compile",
      before,
      after: this.document.captureHistoryState()
    });
    return record;
  }

  setNodeText(nodeId, text, meta = {}) {
    const before = this.document.captureHistoryState();
    if (!this.document.setNodeText(nodeId, text, meta)) {
      return false;
    }
    this.history.record({
      label: "recognize",
      before,
      after: this.document.captureHistoryState()
    });
    return true;
  }

  setNodesText(items) {
    if (!Array.isArray(items) || items.length === 0) {
      return false;
    }
    const before = this.document.captureHistoryState();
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
      after: this.document.captureHistoryState()
    });
    return true;
  }

  clearNodeText(nodeId) {
    const before = this.document.captureHistoryState();
    if (!this.document.clearNodeText(nodeId)) {
      return false;
    }
    this.history.record({
      label: "restore-ink",
      before,
      after: this.document.captureHistoryState()
    });
    return true;
  }

  clearNodesText(nodeIds) {
    if (!Array.isArray(nodeIds) || nodeIds.length === 0) {
      return false;
    }
    const before = this.document.captureHistoryState();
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
      after: this.document.captureHistoryState()
    });
    return true;
  }

  undo() {
    this.recentGestureStrokes = [];
    const entry = this.history.undo();
    if (!entry) {
      return null;
    }
    this.document.restoreState(entry.before);
    return entry.label;
  }

  redo() {
    this.recentGestureStrokes = [];
    const entry = this.history.redo();
    if (!entry) {
      return null;
    }
    this.document.restoreState(entry.after);
    // A stroke's history entry precedes the delayed geometry pass. Redo must
    // restore its enclosing ellipse immediately even when no timer follows.
    this.adaptEllipses();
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

  setCanvas(options) {
    if (this.getContentStrokes().length) return false;
    this.history.clear();
    this.recentGestureStrokes = [];
    this.document.canvas = normalizeCanvas({ ...this.document.canvas, ...options }, this.options.cellSize);
    this.document.setCanvasHeight(this.document.canvas.height);
    this.options.cellSize = this.document.canvas.cellSize;
    this.primitiveCache = new WeakMap();
    this.document.configure({ cellSize: this.options.cellSize });
    this.pipeline = this.createPipeline();
    return true;
  }

  serialize(canvasHeight) {
    if (Number.isFinite(canvasHeight)) {
      this.document.setCanvasHeight(canvasHeight);
    }
    return this.document.serialize();
  }
}

module.exports = { ENGINE_DEFAULTS, GraphiteEngine };



