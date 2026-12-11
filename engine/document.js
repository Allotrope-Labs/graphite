const { VDBGrid } = require("./vdb-grid");
const { CLUSTER_DEFAULTS, clusterStrokes, shouldMerge, summarizeCluster } = require("./clustering");
const { ellipseContainsStroke } = require("./primitives");
const { normalizeCanvas, marginX, paperRegion, samePaperRegion } = require("./paper");
const { normalizeSymbol } = require("./symbol-data");
const { normalizeStrokeLinks, pruneStrokeLinks } = require("./stroke-links");
const { normalizeFileLinks } = require("./file-links");
const { normalizeStrokeTags } = require("./stroke-tags");
const { normalizeStrokeWidthModifiers } = require("./stroke-width-modifiers");
const { normalizeFlashcards } = require("./flashcards");
const { normalizeStrokeColorGroups } = require("./stroke-color-groups");
const { normalizeMarkdownEmbeds } = require("./markdown-embeds");
const { normalizeReserves } = require("./content-reserves");
const { isFieldBarrier, isFieldContent, fieldContentStrokes } = require("./field-policy");
const { arrowFieldCandidates } = require("./arrow-fields");
const { HIGHLIGHT_LAYER, normalizeHighlights } = require("./highlights");
const { reconcileHighlights } = require("./highlight-anchors");
const { DOCUMENT_FORMAT, DOCUMENT_VERSION } = require("./document-format");
const { normalizeTopology, normalizeSeparations, canAutoMerge, inheritTopology, topologyCells, pruneTopology, partNode } = require("./tools/field-topology");
const {
  bboxGapX,
  bboxGapY,
  bboxOfStrokes,
  blockCellSet,
  cellPairs,
  closeCellSet,
  createId,
  createStroke,
  dilateCellSet,
  extractBoundary,
  isValidBBox,
  normalizeStroke,
  normalizeArrow,
  pairsToCellSet,
  parseCellKey,
  rasterizeStroke
} = require("./geometry");

const DEFAULT_CELL_SIZE = 32;
const DEFAULT_PADDING_CELLS = 0;
const DEFAULT_SMOOTHING_CELLS = 2;
const DEFAULT_BLOCKING_MAX_GAP_CELLS = 16;
const BLOCKING_PASSES = 2;

function cloneValue(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function isBarrierNode(node) {
  return isFieldBarrier(node);
}

function cloneRecognition(value) { return value ? cloneValue(value) : value; }

function ellipseRhoAt(ellipse, x, y) {
  const dx = x - ellipse.cx;
  const dy = y - ellipse.cy;
  const cosR = Math.cos(ellipse.rotation);
  const sinR = Math.sin(ellipse.rotation);
  const localX = dx * cosR + dy * sinR;
  const localY = -dx * sinR + dy * cosR;
  return Math.hypot(localX / ellipse.rx, localY / ellipse.ry);
}

function nodeInsideEllipse(node, ellipse) {
  const strokes = node.strokes || [];
  return strokes.length > 0 && strokes.every((stroke) => ellipseContainsStroke(ellipse, stroke));
}

function shouldBridgeContentNodes(a, b, options) {
  if (!a || !b) return false;
  const radiusX = Math.max(options.xRadiusFast, options.xRadiusSlow);
  if ((bboxGapX(a.bbox, b.bbox) / radiusX) ** 2 + (bboxGapY(a.bbox, b.bbox) / options.yRadius) ** 2 > 1) return false;
  // A compile timer must not change attachment eligibility. Match the actual
  // stroke pair with the wet clustering rules, including slow ink and barriers.
  return a.strokes.some(left => b.strokes.some(right => shouldMerge(left, right, options)));
}

function applyNodeMetadata(target, source, fallbackBBox) {
  if (!source) {
    return;
  }
  if (source.autoMergeLocked === true) target.autoMergeLocked = true;
  if (source.arrowAttachmentResolved === true) target.arrowAttachmentResolved = true;
  const topology = normalizeTopology(source.topology, target.strokes || []);
  if (topology) target.topology = topology;
  if (source.paperRegion === "body" || source.paperRegion === "margin") target.paperRegion = source.paperRegion;
  if (Array.isArray(source.lines)) {
    target.lines = source.lines
      .filter((line) => line && typeof line === "object")
      .map((line) => ({
        id: typeof line.id === "string" ? line.id : createId("line"),
        strokeIds: Array.isArray(line.strokeIds)
          ? line.strokeIds.filter((id) => typeof id === "string")
          : [],
        bbox: isValidBBox(line.bbox) ? { ...line.bbox } : { ...fallbackBBox },
        baseline: Number.isFinite(line.baseline) ? line.baseline : 0,
        angle: Number.isFinite(line.angle) ? line.angle : 0
      }));
  }
  if (Number.isFinite(source.angle)) {
    target.angle = source.angle;
  }
  if (Number.isFinite(source.baseline)) {
    target.baseline = source.baseline;
  }
  if (typeof source.targetNodeId === "string" || source.targetNodeId === null) {
    target.targetNodeId = source.targetNodeId;
  }
  if (typeof source.targetLineId === "string" || source.targetLineId === null) {
    target.targetLineId = source.targetLineId;
  }
  if (Array.isArray(source.groupedNodeIds)) {
    target.groupedNodeIds = source.groupedNodeIds.filter((id) => typeof id === "string");
  }
  if (typeof source.fromNodeId === "string" || source.fromNodeId === null) {
    target.fromNodeId = source.fromNodeId;
  }
  if (typeof source.toNodeId === "string" || source.toNodeId === null) {
    target.toNodeId = source.toNodeId;
  }
  if (Array.isArray(source.enclosedNodeIds)) {
    target.enclosedNodeIds = source.enclosedNodeIds.filter((id) => typeof id === "string");
  }
  if (
    source.alignment &&
    Number.isFinite(source.alignment.top) &&
    Number.isFinite(source.alignment.bottom)
  ) {
    target.alignment = {
      top: source.alignment.top,
      bottom: source.alignment.bottom,
      side: typeof source.alignment.side === "string" ? source.alignment.side : null
    };
  }
  if (typeof source.primitive === "string") {
    target.primitive = source.primitive;
  }
  const arrow = normalizeArrow(source.arrow);
  if (arrow) target.arrow = arrow;
  const symbol = normalizeSymbol(source.symbol);
  if (symbol) target.symbol = symbol;
  if (Number.isFinite(source.angle)) {
    target.angle = source.angle;
  }
  if (typeof source.barrier === "boolean") {
    target.barrier = isFieldBarrier(source);
  }
  if (typeof source.closed === "boolean") target.closed = source.closed;
  if (
    source.ellipse &&
    Number.isFinite(source.ellipse.cx) &&
    Number.isFinite(source.ellipse.cy) &&
    Number.isFinite(source.ellipse.rx) &&
    Number.isFinite(source.ellipse.ry) &&
    Number.isFinite(source.ellipse.rotation)
  ) {
    target.ellipse = {
      cx: source.ellipse.cx,
      cy: source.ellipse.cy,
      rx: source.ellipse.rx,
      ry: source.ellipse.ry,
      rotation: source.ellipse.rotation
    };
  }
  if (
    source.wave &&
    Number.isFinite(source.wave.amplitude) &&
    Number.isFinite(source.wave.wavelength) &&
    Number.isFinite(source.wave.cycles) &&
    Number.isFinite(source.wave.angle)
  ) {
    target.wave = {
      angle: source.wave.angle,
      amplitude: source.wave.amplitude,
      wavelength: source.wave.wavelength,
      cycles: source.wave.cycles,
      phase: Number.isFinite(source.wave.phase) ? source.wave.phase : 0,
      baseline:
        source.wave.baseline && typeof source.wave.baseline === "object"
          ? {
              cx: Number.isFinite(source.wave.baseline.cx) ? source.wave.baseline.cx : 0,
              cy: Number.isFinite(source.wave.baseline.cy) ? source.wave.baseline.cy : 0,
              dx: Number.isFinite(source.wave.baseline.dx) ? source.wave.baseline.dx : 1,
              dy: Number.isFinite(source.wave.baseline.dy) ? source.wave.baseline.dy : 0
            }
          : null,
      score: Number.isFinite(source.wave.score) ? source.wave.score : 0,
      residual: Number.isFinite(source.wave.residual) ? source.wave.residual : 0,
      peakSpread: Number.isFinite(source.wave.peakSpread) ? source.wave.peakSpread : 0
    };
  }
  if (source.renderMode === "text" || source.renderMode === "ink") {
    target.renderMode = source.renderMode;
  }
  if (typeof source.recognizedText === "string") {
    target.recognizedText = source.recognizedText;
  }
  if (source.recognition && typeof source.recognition === "object") {
    target.recognition = {
      provider:
        typeof source.recognition.provider === "string"
          ? source.recognition.provider
          : null,
      language:
        typeof source.recognition.language === "string"
          ? source.recognition.language
          : null,
      confidence: Number.isFinite(source.recognition.confidence)
        ? source.recognition.confidence
        : null,
      createdAt: Number.isFinite(source.recognition.createdAt)
        ? source.recognition.createdAt
        : Date.now(),
      candidates: Array.isArray(source.recognition.candidates)
        ? source.recognition.candidates.filter((item) => typeof item === "string")
        : []
    };
  }
}

const { fieldProfile, readFieldProfile, normalizeFieldState, installFieldState, documentFieldState } = require("./field-profile");

class GraphiteDocument {
  constructor(options = {}) {
    this.cellSize = Number.isFinite(options.cellSize) ? options.cellSize : DEFAULT_CELL_SIZE;
    this.paddingCells = Number.isFinite(options.paddingCells)
      ? Math.max(0, Math.round(options.paddingCells))
      : DEFAULT_PADDING_CELLS;
    this.smoothingCells = Number.isFinite(options.smoothingCells)
      ? Math.max(0, Math.round(options.smoothingCells))
      : DEFAULT_SMOOTHING_CELLS;
    this.blockingMaxGapCells = Number.isFinite(options.blockingMaxGapCells)
      ? Math.max(0, Math.round(options.blockingMaxGapCells))
      : DEFAULT_BLOCKING_MAX_GAP_CELLS;
    this.grid = new VDBGrid(this.cellSize);
    this.wetStrokes = [];
    this.nodes = [];
    this.separations = [];
    this.strokeLinks = [];
    this.fileLinks = [];
    this.extraData = {};
    this.strokeTags = [];
    this.strokeWidthModifiers = [];
    this.flashcards = [];
    this.strokeColorGroups = [];
    this.markdownEmbeds = [];
    this.contentReserves = [];
    this.highlightLayer = HIGHLIGHT_LAYER;
    this.highlights = [];
    this.highlightRevision = 0;
    this.retainedStrokeIds = [];
    this.wetIndex = new Map();
    this.nodeIndex = new Map();
    this.barrierCells = new Set();
    this.mergeOptions = {};
    this.historyStrokeCache = new WeakMap();
    this.historyNodeCache = new WeakMap();
    this.nodeCellCache = new WeakMap();
    this.nodeFieldCache = new WeakMap();
    this.normalizedTopologies = new WeakMap();
    this.canvas = normalizeCanvas(options.canvas, this.cellSize);
    this.canvasModeStored = false;
    this.captureInk = false;
    this.canvasHeight = Number.isFinite(options.canvasHeight) ? options.canvasHeight : this.canvas.height;
    this.canvas.cellSize = this.cellSize;
    this.canvas.height = this.canvasHeight;
    installFieldState(this, normalizeFieldState({ ...options, cellSize: this.cellSize,
      paddingCells: this.paddingCells, smoothingCells: this.smoothingCells, blockingMaxGapCells: this.blockingMaxGapCells }));
  }

  getWetStrokes() {
    return this.wetStrokes;
  }

  getNodes() {
    return this.nodes;
  }

  getWetStroke(id) {
    return this.wetIndex.get(id) || null;
  }

  getNode(id) {
    return this.nodeIndex.get(id) || null;
  }

  setNodeText(nodeId, text, meta = {}) {
    const node = this.getNode(nodeId);
    if (!node || typeof text !== "string" || text.trim().length === 0) {
      return false;
    }
    const nextText = text.trim();
    const provider = typeof meta.provider === "string" ? meta.provider : null;
    const language = typeof meta.language === "string" ? meta.language : null;
    if (
      node.renderMode === "text" &&
      node.recognizedText === nextText &&
      node.recognition &&
      node.recognition.provider === provider &&
      node.recognition.language === language
    ) {
      return false;
    }
    node.renderMode = "text";
    node.recognizedText = nextText;
    node.recognition = {
      provider,
      language,
      confidence: Number.isFinite(meta.confidence) ? meta.confidence : null,
      createdAt: Number.isFinite(meta.createdAt) ? meta.createdAt : Date.now(),
      candidates: Array.isArray(meta.candidates)
        ? meta.candidates.filter((item) => typeof item === "string")
        : []
    };
    return true;
  }

  clearNodeText(nodeId) {
    const node = this.getNode(nodeId);
    if (!node || node.renderMode !== "text") {
      return false;
    }
    node.renderMode = "ink";
    delete node.recognizedText;
    delete node.recognition;
    return true;
  }

  setCanvasHeight(height) {
    if (Number.isFinite(height)) {
      this.canvasHeight = height;
      this.canvas.height = height;
    }
  }

  getPaddingCells() {
    return this.paddingCells;
  }

  configure(options = {}) {
    let changed = false;
    if (
      Number.isFinite(options.cellSize) &&
      options.cellSize > 0 &&
      options.cellSize !== this.cellSize
    ) {
      this.cellSize = options.cellSize;
      changed = true;
    }
    if (
      Number.isFinite(options.paddingCells) &&
      options.paddingCells >= 0 &&
      Math.round(options.paddingCells) !== this.paddingCells
    ) {
      this.paddingCells = Math.max(0, Math.round(options.paddingCells));
      changed = true;
    }
    if (
      Number.isFinite(options.smoothingCells) &&
      options.smoothingCells >= 0 &&
      Math.round(options.smoothingCells) !== this.smoothingCells
    ) {
      this.smoothingCells = Math.max(0, Math.round(options.smoothingCells));
      changed = true;
    }
    if (
      Number.isFinite(options.blockingMaxGapCells) &&
      options.blockingMaxGapCells >= 0 &&
      Math.round(options.blockingMaxGapCells) !== this.blockingMaxGapCells
    ) {
      this.blockingMaxGapCells = Math.max(
        0,
        Math.round(options.blockingMaxGapCells)
      );
      changed = true;
    }
    if (!changed) {
      return false;
    }
    this.fieldProfile = fieldProfile({ ...this.fieldProfile, ...options });
    this.grid = new VDBGrid(this.cellSize);
    this.canvas.cellSize = this.cellSize;
    this.rebuildIndexesAndGrid();
    this.mergeContentNodesByFieldOverlap();
    return true;
  }

  captureState() {
    return {
      fieldState: documentFieldState(this), canvas: { ...this.canvas }, canvasModeStored: this.canvasModeStored, recognitionProfile: cloneRecognition(this.recognitionProfile),
      wetStrokes: cloneValue(this.wetStrokes),
      nodes: cloneValue(this.nodes),
      separations: cloneValue(this.separations),
      strokeLinks: cloneValue(this.strokeLinks),
      fileLinks: cloneValue(this.fileLinks),
      strokeTags: cloneValue(this.strokeTags),
      strokeWidthModifiers: cloneValue(this.strokeWidthModifiers),
      strokeColorGroups: cloneValue(this.strokeColorGroups),
      flashcards: cloneValue(this.flashcards),
      markdownEmbeds: cloneValue(this.markdownEmbeds),
      contentReserves: cloneValue(this.contentReserves),
      highlightLayer: this.highlightLayer, highlights: cloneValue(this.highlights)
    };
  }

  captureHistoryState() {
    // Geometry is replaced, never edited in place. Retain one detached copy
    // per geometry version instead of cloning every pen sample for every undo.
    const copyStroke = (stroke) => {
      const cached = this.historyStrokeCache.get(stroke);
      const keys = Object.keys(stroke);
      if (cached && keys.length === cached.keys.length &&
        keys.every((key) => cached.source[key] === stroke[key])) return cached.copy;
      const source = { ...stroke };
      const copy = cloneValue(stroke);
      this.historyStrokeCache.set(stroke, { keys, source, copy });
      return copy;
    };
    const copyNode = (node) => {
      const strokes = node.strokes.map(copyStroke);
      const keys = Object.keys(node).filter((key) => key !== "strokes");
      const cached = this.historyNodeCache.get(node);
      if (cached && keys.length === cached.keys.length && keys.every((key) => cached.source[key] === node[key]) &&
        strokes.length === cached.copy.strokes.length && strokes.every((stroke, index) => stroke === cached.copy.strokes[index])) {
        return cached.copy;
      }
      const source = Object.fromEntries(keys.map((key) => [key, node[key]]));
      const copy = { ...cloneValue(source), strokes };
      this.historyNodeCache.set(node, { keys, source, copy });
      return copy;
    };
    return { fieldState: documentFieldState(this), canvas: { ...this.canvas }, recognitionProfile: cloneRecognition(this.recognitionProfile), wetStrokes: this.wetStrokes.map(copyStroke), nodes: this.nodes.map(copyNode),
      separations: cloneValue(this.separations), strokeLinks: cloneValue(this.strokeLinks), fileLinks: cloneValue(this.fileLinks), strokeTags: cloneValue(this.strokeTags), strokeWidthModifiers: cloneValue(this.strokeWidthModifiers), strokeColorGroups: cloneValue(this.strokeColorGroups), flashcards: cloneValue(this.flashcards),
      markdownEmbeds: cloneValue(this.markdownEmbeds), contentReserves: this.contentReserves.map(reserve => ({ ...cloneValue({ ...reserve, wetStrokes: [], nodes: [] }),
        wetStrokes: reserve.wetStrokes.map(copyStroke), nodes: reserve.nodes.map(copyNode) })),
      highlightLayer: this.highlightLayer, highlights: this.highlights.slice() };
  }

  restoreState(state) {
    if (!state) {
      return;
    }
    if (state.canvas) { this.canvas = { ...state.canvas }; this.canvasHeight = state.canvas.height; }
    // Sheet initialization is lifetime metadata, not an undoable content edit.
    if (state.canvasModeStored === true) this.canvasModeStored = true;
    if (state.fieldState) installFieldState(this,state.fieldState);
    this.recognitionProfile = cloneRecognition(state.recognitionProfile);
    this.wetStrokes = cloneValue(state.wetStrokes || []);
    this.nodes = cloneValue(state.nodes || []);
    this.separations = normalizeSeparations(state.separations);
    this.strokeLinks = normalizeStrokeLinks(state.strokeLinks);
    this.fileLinks = normalizeFileLinks(state.fileLinks);
    this.strokeTags = normalizeStrokeTags(state.strokeTags);
    this.strokeWidthModifiers = normalizeStrokeWidthModifiers(state.strokeWidthModifiers);
    this.flashcards = normalizeFlashcards(state.flashcards);
    this.strokeColorGroups = normalizeStrokeColorGroups(state.strokeColorGroups);
    this.markdownEmbeds = normalizeMarkdownEmbeds(state.markdownEmbeds);
    this.contentReserves = normalizeReserves(state.contentReserves);
    this.highlightLayer = HIGHLIGHT_LAYER;
    this.highlights = normalizeHighlights(state.highlights);
    this.highlightRevision++;
    this.rebuildIndexesAndGrid();
    // Restore exact partitions; Undo must never re-merge using another profile.
    reconcileHighlights(this);
  }

  retractWetAppend(before, after) {
    // A tablet's synthetic tip-up usually appended one dot. Keep stationary
    // ink, VDB owners and renderer caches intact instead of restoring the page.
    if (!before || !after || after.wetStrokes.length !== before.wetStrokes.length + 1 ||
      this.wetStrokes.length !== after.wetStrokes.length || this.nodes.length !== after.nodes.length ||
      before.nodes.length !== after.nodes.length) return false;
    const unchanged = (items, snapshots, cache, node = false) => items.length === snapshots.length && items.every((item, i) => {
      const saved = cache.get(item);
      return saved?.copy === snapshots[i] && Object.keys(saved.source).length === Object.keys(item).length - Number(node) &&
        Object.keys(saved.source).every(key => saved.source[key] === item[key]) &&
        (!node || unchanged(item.strokes, snapshots[i].strokes, this.historyStrokeCache));
    });
    if (before.nodes.some((node, i) => node !== after.nodes[i]) ||
      before.wetStrokes.some((stroke, i) => stroke !== after.wetStrokes[i]) ||
      !unchanged(this.nodes, after.nodes, this.historyNodeCache, true) ||
      !unchanged(this.wetStrokes, after.wetStrokes, this.historyStrokeCache)) return false;
    const stroke = this.wetStrokes.at(-1);
    if (stroke.barrier || stroke.primitive) return false;
    const { equalValue } = require("./cooperative");
    if (Object.keys(before).some(key => key !== "nodes" && key !== "wetStrokes" && !equalValue(before[key], after[key]))) return false;
    this.removeWetStroke(stroke.id, { preserveHighlights: true });
    return true;
  }

  rebuildIndexesAndGrid() {
    this.wetIndex.clear();
    this.nodeIndex.clear();
    this.grid.clear();
    const previousBarriers = this.barrierCells;
    this.barrierCells = new Set();

    for (const stroke of this.wetStrokes) {
      this.wetIndex.set(stroke.id, stroke);
      this.grid.registerStroke(stroke.id, stroke.points);
      if (isFieldBarrier(stroke)) {
        for (const key of this.grid.getOwnerCells(stroke.id)) {
          this.barrierCells.add(key);
        }
      }
    }

    for (const node of this.nodes) {
      const normalized = this.normalizedTopologies.get(node);
      if (node.topology && (!normalized || normalized.topology !== node.topology ||
        normalized.strokeIds.length !== node.strokes.length || normalized.strokeIds.some((id,index) => id !== node.strokes[index].id))) {
        pruneTopology(node);
        this.normalizedTopologies.set(node, { topology:node.topology, strokeIds:node.strokes.map(stroke => stroke.id) });
      }
      if (node.topology) {
        for (const part of node.topology.parts) {
          const descriptor = partNode(node, part, node.strokes.filter(stroke => part.strokeIds.includes(stroke.id)));
          if (isBarrierNode(descriptor)) for (const key of this.computeNodeCells(descriptor, { applyBarriers: false })) this.barrierCells.add(key);
        }
      }
      if (!isBarrierNode(node)) {
        continue;
      }
      for (const key of this.computeNodeCells(node, { applyBarriers: false })) {
        this.barrierCells.add(key);
      }
    }

    if (previousBarriers.size === this.barrierCells.size && [...previousBarriers].every(key => this.barrierCells.has(key))) {
      this.barrierCells = previousBarriers;
    }
    const ellipses = this.nodes.filter(node => node.primitive === "ellipse" && node.ellipse);
    const paddingCells = this.getPaddingCells();
    for (const node of this.nodes) {
      this.nodeIndex.set(node.id, node);
      // Only geometry/configuration and global clipping can change an occupied
      // field. Reuse the complete VDB of stationary nodes during local edits.
      const references = [this.cellSize, paddingCells, this.smoothingCells, this.blockingMaxGapCells,
        this.canvas.mode, this.canvas.widthCells, this.canvas.cellSize, this.barrierCells,
        node.kind, node.barrier, node.topology, node.bbox, ...node.strokes.map(stroke => stroke.points),
        ...ellipses.flatMap(ellipse => [ellipse, ellipse.ellipse])];
      const cached = this.nodeFieldCache.get(node);
      if (cached && references.length === cached.references.length && references.every((value,index) => value === cached.references[index]) &&
        (node.strokes.some(stroke => stroke.points.length) || node.vdb === cached.vdb)) {
        node.vdb = cached.vdb;
        this.grid.registerCells(node.id, cached.cells);
        continue;
      }
      const cells = this.computeNodeCells(node);
      node.vdb = {
        cellSize: this.cellSize,
        paddingCells,
        cells: cellPairs(cells),
        boundary: cellPairs(
          extractBoundary(this.nodeBoundaryCells(node, cells, paddingCells))
        )
      };
      this.nodeFieldCache.set(node, { references, cells, vdb:node.vdb });
      this.grid.registerCells(node.id, cells);
    }
  }

  computeNodeCells(node, options = {}) {
    if (node.topology) return topologyCells(this, node, options);
    const strokes = node.strokes || [];
    const references = [this.cellSize, this.smoothingCells, this.blockingMaxGapCells, isBarrierNode(node),
      options.applySmoothing !== false, options.applyBlocking !== false, ...strokes.map(stroke => stroke.points)];
    const cached = this.nodeCellCache.get(node);
    let cells, paperInk;
    if (cached && references.length === cached.references.length && references.every((value,index) => value === cached.references[index])) {
      cells = new Set(cached.cells);
      paperInk = cached.ink;
    } else {
      cells = new Set();
      for (const stroke of strokes) for (const key of rasterizeStroke(stroke.points, this.cellSize)) cells.add(key);
      paperInk = new Set(cells);
      if (cells.size > 0) {
        if (
          options.applySmoothing !== false &&
          !isBarrierNode(node) &&
          this.smoothingCells > 0
        ) {
          cells = closeCellSet(cells, this.smoothingCells);
        }
      } else if (
        node.vdb &&
        Array.isArray(node.vdb.cells) &&
        Number.isFinite(node.vdb.cellSize) &&
        node.vdb.cellSize === this.cellSize
      ) {
        cells = pairsToCellSet(node.vdb.cells);
      }

      if (
        options.applyBlocking !== false &&
        !isBarrierNode(node) &&
        this.blockingMaxGapCells > 0 &&
        cells.size > 0
      ) {
        cells = blockCellSet(cells, {
          maxGapCells: this.blockingMaxGapCells,
          passes: BLOCKING_PASSES
        });
      }
      // Empty imported fields may use their saved VDB as a fallback. Do not
      // memoize that fallback: callers can replace it independently of ink.
      if (paperInk.size) this.nodeCellCache.set(node, { references, cells:new Set(cells), ink:paperInk });
    }

    if (
      options.applyBarriers !== false &&
      !isBarrierNode(node) &&
      this.barrierCells.size > 0
    ) {
      for (const key of this.barrierCells) {
        cells.delete(key);
      }
    }

    if (
      options.applyEllipseClip !== false &&
      !isBarrierNode(node) &&
      cells.size > 0
    ) {
      for (const ellipseNode of this.nodes) {
        if (
          ellipseNode === node ||
          ellipseNode.primitive !== "ellipse" ||
          !ellipseNode.ellipse ||
          !nodeInsideEllipse(node, ellipseNode.ellipse)
        ) {
          continue;
        }
        for (const key of Array.from(cells)) {
          const [cx, cy] = parseCellKey(key);
          const x = (cx + 0.5) * this.cellSize;
          const y = (cy + 0.5) * this.cellSize;
          if (ellipseRhoAt(ellipseNode.ellipse, x, y) > 1) {
            cells.delete(key);
          }
        }
      }
    }
    if (!isBarrierNode(node) && options.applyPaperClip !== false && marginX(this.canvas) !== null) {
      const edgeCell = this.canvas.widthCells - 4;
      const region = paperRegion(node.bbox ? node : { ...node, bbox: bboxOfStrokes(node.strokes || []) }, this.canvas);
      for (const key of cells) {
        const [cx] = parseCellKey(key);
        if (!paperInk.has(key) && (region === "margin" ? cx < edgeCell : cx >= edgeCell)) cells.delete(key);
      }
    }
    return cells;
  }

  getNodeOccupiedCells(node) {
    return this.computeNodeCells(node);
  }

  nodeBoundaryCells(node, cells, paddingCells) {
    const field = dilateCellSet(cells, paddingCells);
    if (!isBarrierNode(node)) {
      for (const key of this.barrierCells) {
        field.delete(key);
      }
      if (marginX(this.canvas) !== null) {
        const edgeCell = this.canvas.widthCells - 4;
        const region = paperRegion(node, this.canvas);
        for (const key of field) {
          const [cx] = parseCellKey(key);
          if (!cells.has(key) && (region === "margin" ? cx < edgeCell : cx >= edgeCell)) field.delete(key);
        }
      }
    }
    return field;
  }

  getWetVdbPreview(filter) {
    const included=this.wetStrokes.filter(stroke=>!filter||filter(stroke));
    const refs=[this.cellSize,this.paddingCells,this.canvas.mode,this.canvas.widthCells,this.barrierCells,
      ...included.flatMap(stroke=>[stroke.id,stroke.points,stroke.barrier,stroke.primitive])];
    const cached=this.wetFieldCache;
    if(cached&&refs.length===cached.refs.length&&refs.every((v,i)=>v===cached.refs[i]))return cached.value;
    const contentCells = new Set();
    const marginCells = new Set();
    const barrierCells = new Set();
    for (const stroke of included) {
      const target =
        isFieldBarrier(stroke)
          ? barrierCells
          : paperRegion(stroke, this.canvas) === "margin" ? marginCells : contentCells;
      for (const key of this.grid.getOwnerCells(stroke.id)) {
        target.add(key);
      }
    }
    const cutCells = new Set(this.barrierCells);
    for (const key of barrierCells) {
      cutCells.add(key);
    }
    for (const key of cutCells) {
      contentCells.delete(key);
      marginCells.delete(key);
    }
    const paddingCells = this.getPaddingCells();
    const contentField = dilateCellSet(contentCells, paddingCells);
    const marginField = dilateCellSet(marginCells, paddingCells);
    const edgeCell = marginX(this.canvas) === null ? null : this.canvas.widthCells - 4;
    if (edgeCell !== null) {
      for (const key of contentField) {
        if (parseCellKey(key)[0] >= edgeCell && !contentCells.has(key)) contentField.delete(key);
      }
      for (const key of marginField) {
        if (parseCellKey(key)[0] < edgeCell && !marginCells.has(key)) marginField.delete(key);
      }
    }
    for (const key of cutCells) {
      contentField.delete(key);
      marginField.delete(key);
    }
    const value = {
      cellSize: this.cellSize,
      paddingCells,
      boundary: cellPairs(new Set([...extractBoundary(contentField), ...extractBoundary(marginField)])),
      barrierBoundary: cellPairs(
        extractBoundary(dilateCellSet(barrierCells, paddingCells))
      )
    };
    this.wetFieldCache={refs,value};return value;
  }

  mergeContentNodesByFieldOverlap(options = this.mergeOptions) {
    const contentNodes = this.nodes;
    if (contentNodes.length === 0) {
      return { merged: 0, idMap: new Map(), affectedIds: new Set() };
    }

    // Only ordinary ink participates in proximity/field overlap. A composite
    // field may also own arrows or barriers; their geometry cannot attract ink.
    const mergeNodes = contentNodes.map(node => {
      const strokes = fieldContentStrokes(node);
      if (!strokes.length) return null;
      return strokes.length === node.strokes.length ? node : { ...node, strokes, topology: undefined,
        primitive: undefined, barrier: false, bbox: bboxOfStrokes(strokes) };
    });

    const paddingCells = this.getPaddingCells();
    const barrierField = dilateCellSet(this.barrierCells, paddingCells);
    const clusterOptions = {
      xRadiusFast: options.bridgeXRadiusPx ?? CLUSTER_DEFAULTS.xRadiusFast,
      xRadiusSlow: options.bridgeXRadiusSlowPx ?? CLUSTER_DEFAULTS.xRadiusSlow,
      yRadius: options.bridgeYRadiusPx ?? CLUSTER_DEFAULTS.yRadius,
      fastTimeGapMs: options.bridgeTimeGapMs ?? CLUSTER_DEFAULTS.fastTimeGapMs,
      barrierCells: this.barrierCells, cellSize: this.cellSize, canvas: this.canvas
    };
    const parent = contentNodes.map((_, index) => index);
    const members = contentNodes.map(node => [node]);

    const find = (index) => {
      let root = index;
      while (parent[root] !== root) {
        root = parent[root];
      }
      while (parent[index] !== index) {
        const next = parent[index];
        parent[index] = root;
        index = next;
      }
      return root;
    };

    const union = (a, b) => {
      if (!samePaperRegion(contentNodes[a], contentNodes[b], this.canvas)) return false;
      const rootA = find(a);
      const rootB = find(b);
      if (rootA === rootB) return true;
      const groupA = members[rootA];
      const groupB = members[rootB];
      if (!canAutoMerge(groupA, groupB, this.separations, options.newNodeIds)) return false;
      if (rootA !== rootB) {
        parent[rootB] = rootA;
        members[rootA] = groupA.concat(groupB);
      }
      return true;
    };

    const occupiedById = new Map();
    const cellOwner = new Map();
    for (let i = 0; i < contentNodes.length; i += 1) {
      const node = mergeNodes[i];
      if (!node) continue;
      const cells = this.computeNodeCells(node, { applyBlocking: false });
      occupiedById.set(node.id, cells);
      const field = dilateCellSet(cells, paddingCells);
      for (const key of field) {
        if (barrierField.has(key)) {
          continue;
        }
        const regionKey = marginX(this.canvas) === null ? key : `${paperRegion(node, this.canvas)}:${key}`;
        const owners = cellOwner.get(regionKey) || [];
        for (const owner of owners) if (owner !== i) union(owner, i);
        owners.push(i);
        cellOwner.set(regionKey, owners);
      }
    }

    // Query both axes: an X-only sweep still compares every pair in a long
    // column of handwriting. Large boxes use a bounded overflow list.
    const radiusX=Math.max(clusterOptions.xRadiusFast,clusterOptions.xRadiusSlow),radiusY=clusterOptions.yRadius;
    const bucketX=Math.max(this.cellSize*4,radiusX),bucketY=Math.max(this.cellSize*4,radiusY);
    const range=(box,dx=0,dy=0)=>[Math.floor((box.minX-dx)/bucketX),Math.floor((box.minY-dy)/bucketY),
      Math.floor((box.maxX+dx)/bucketX),Math.floor((box.maxY+dy)/bucketY)];
    const area=([x,y,right,bottom])=>(right-x+1)*(bottom-y+1),buckets=new Map(),large=[];
    for(const [i,node] of mergeNodes.entries()){
      if (!node) continue;
      const box=range(node.bbox);
      if(area(box)>2048){large.push(i);continue;}
      for(let x=box[0];x<=box[2];x++)for(let y=box[1];y<=box[3];y++){
        const key=`${x},${y}`;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(i);
      }
    }
    for (let i=0;i<contentNodes.length;i++) {
      const left=mergeNodes[i];
      if (!left) continue;
      const box=range(left.bbox,radiusX,radiusY),candidates=new Set(large);
      if(area(box)>16384)for(let j=i+1;j<contentNodes.length;j++)candidates.add(j);
      else for(let x=box[0];x<=box[2];x++)for(let y=box[1];y<=box[3];y++)
        for(const j of buckets.get(`${x},${y}`)||[])candidates.add(j);
      for (const j of [...candidates].filter(j=>j>i).sort((a,b)=>a-b)) {
        const right=mergeNodes[j];
        if (!right) continue;
        if(bboxGapX(left.bbox,right.bbox)>radiusX||bboxGapY(left.bbox,right.bbox)>radiusY)continue;
        if (find(i) === find(j)) continue;
        if (shouldBridgeContentNodes(left, right, clusterOptions)) {
          union(i, j);
        }
      }
    }

    // Resolve a new arrow exactly once, at its tail and against actual ink.
    // A failed search leaves an independent field, including after reload.
    for (const { index, targets } of arrowFieldCandidates(contentNodes, this.cellSize, this.canvas)) {
      for (const target of targets) if (union(target, index)) break;
      contentNodes[index].arrowAttachmentResolved = true;
    }

    const groups = new Map();
    for (let i = 0; i < contentNodes.length; i += 1) {
      const root = find(i);
      if (!groups.has(root)) {
        groups.set(root, []);
      }
      groups.get(root).push(i);
    }

    const idMap = new Map();
    const affectedIds = new Set();
    const replacements = new Map();
    const removedIds = new Set();
    const lineTolerancePx = Number.isFinite(options.lineTolerancePx)
      ? options.lineTolerancePx
      : undefined;

    for (const indices of groups.values()) {
      if (indices.length < 2) {
        continue;
      }
      const group = indices.map((index) => contentNodes[index]);
      const primary = group[0];
      const strokes = [];
      const seenStrokeIds = new Set();
      const cells = new Set();
      let kind = "drawing";

      for (const node of group) {
        affectedIds.add(node.id);
        if (node.kind === "text") {
          kind = "text";
        }
        for (const stroke of node.strokes || []) {
          if (!seenStrokeIds.has(stroke.id)) {
            seenStrokeIds.add(stroke.id);
            strokes.push(stroke);
          }
        }
        for (const key of occupiedById.get(node.id) || []) {
          cells.add(key);
        }
      }

      const summary = summarizeCluster(strokes, { lineTolerancePx });
      const bbox = bboxOfStrokes(strokes);
      const allRenderedText = group.every(
        (node) =>
          node.renderMode === "text" && typeof node.recognizedText === "string"
      );
      const mergedNode = {
        id: primary.id,
        kind,
        strokes,
        bbox,
        createdAt: Math.min(
          ...group.map((node) =>
            Number.isFinite(node.createdAt) ? node.createdAt : Date.now()
          )
        ),
        lines: summary.lines,
        angle: summary.angle,
        baseline: summary.baseline,
        ...(marginX(this.canvas) !== null ? { paperRegion: paperRegion(primary, this.canvas) } : {}),
        vdb: {
          cellSize: this.cellSize,
          paddingCells,
          cells: cellPairs(cells),
          boundary: cellPairs(
            extractBoundary(dilateCellSet(cells, paddingCells))
          )
        }
      };

      const topology = inheritTopology(group);
      if (topology) mergedNode.topology = topology;
      if (group.some(node => node.autoMergeLocked)) mergedNode.autoMergeLocked = true;

      if (allRenderedText) {
        const recognition = group.find((node) => node.recognition);
        mergedNode.renderMode = "text";
        mergedNode.recognizedText = group
          .map((node) => node.recognizedText)
          .join("\n");
        if (recognition) {
          mergedNode.recognition = { ...recognition.recognition };
        }
      }

      replacements.set(primary.id, mergedNode);
      for (let k = 1; k < group.length; k += 1) {
        idMap.set(group[k].id, primary.id);
        removedIds.add(group[k].id);
      }
    }

    if (replacements.size === 0) {
      return { merged: 0, idMap, affectedIds };
    }

    const nextNodes = [];
    for (const node of this.nodes) {
      if (removedIds.has(node.id)) {
        continue;
      }
      nextNodes.push(replacements.get(node.id) || node);
    }
    this.nodes = nextNodes;

    require("./retained-content").editNodeReferences(require("./retained-content").retainedNodes(this), node => {
      if (typeof node.targetNodeId === "string") {
        const mapped = idMap.get(node.targetNodeId);
        if (mapped) {
          node.targetNodeId = mapped;
          node.targetLineId = null;
        } else if (affectedIds.has(node.targetNodeId)) {
          node.targetLineId = null;
        }
      }
      if (typeof node.fromNodeId === "string" && idMap.has(node.fromNodeId)) {
        node.fromNodeId = idMap.get(node.fromNodeId);
      }
      if (typeof node.toNodeId === "string" && idMap.has(node.toNodeId)) {
        node.toNodeId = idMap.get(node.toNodeId);
      }
      if (Array.isArray(node.groupedNodeIds)) {
        node.groupedNodeIds = Array.from(
          new Set(node.groupedNodeIds.map((id) => idMap.get(id) || id))
        );
      }
      if (Array.isArray(node.enclosedNodeIds)) {
        node.enclosedNodeIds = Array.from(
          new Set(node.enclosedNodeIds.map((id) => idMap.get(id) || id))
        );
      }
    });

    this.rebuildIndexesAndGrid();
    return { merged: replacements.size, idMap, affectedIds };
  }

  createStroke(rawPoints, options = {}) {
    return createStroke(rawPoints, options);
  }

  addWetStroke(stroke) {
    if (!stroke || typeof stroke.id !== "string") {
      return null;
    }
    if (this.wetIndex.has(stroke.id)) {
      return this.wetIndex.get(stroke.id);
    }
    if (this.nodeIndex.has(stroke.id)) {
      stroke.id = createId("stroke");
    }
    this.wetStrokes.push(stroke);
    this.wetIndex.set(stroke.id, stroke);
    this.grid.registerStroke(stroke.id, stroke.points);
    return stroke;
  }

  removeWetStroke(id, { preserveHighlights = false } = {}) {
    const stroke = this.wetIndex.get(id);
    if (!stroke) {
      return null;
    }
    const index = this.wetStrokes.indexOf(stroke);
    if (index !== -1) {
      this.wetStrokes.splice(index, 1);
    }
    this.wetIndex.delete(id);
    this.grid.unregisterOwner(id);
    if (!preserveHighlights) reconcileHighlights(this);
    return stroke;
  }

  addNode(node) {
    if (!node || typeof node.id !== "string") {
      return null;
    }
    if (this.nodeIndex.has(node.id)) {
      return this.nodeIndex.get(node.id);
    }
    if (this.wetIndex.has(node.id)) {
      node.id = createId("node");
    }

    const cells = this.computeNodeCells(node);
    const paddingCells = this.getPaddingCells();
    const boundary = extractBoundary(
      this.nodeBoundaryCells(node, cells, paddingCells)
    );

    node.vdb = {
      cellSize: this.cellSize,
      paddingCells,
      cells: cellPairs(cells),
      boundary: cellPairs(boundary)
    };

    this.nodes.push(node);
    this.nodeIndex.set(node.id, node);
    this.grid.registerCells(node.id, cells);
    if (isBarrierNode(node)&&!this.batchingBarriers) {
      this.rebuildIndexesAndGrid();
    }
    return node;
  }

  removeNode(id, { preserveHighlights = false } = {}) {
    const node = this.nodeIndex.get(id);
    if (!node) {
      return null;
    }
    const index = this.nodes.indexOf(node);
    if (index !== -1) {
      this.nodes.splice(index, 1);
    }
    this.nodeIndex.delete(id);
    this.grid.unregisterOwner(id);
    if (isBarrierNode(node)) {
      this.rebuildIndexesAndGrid();
    }
    if (!preserveHighlights) reconcileHighlights(this);
    return node;
  }

  removeStrokes(ids, replacement = null, { preserveLinks = false } = {}) {
    const selected = new Set(ids);
    this.wetStrokes = this.wetStrokes.filter((stroke) => !selected.has(stroke.id));
    const removedNodes = new Set();
    let replacementNode = null;
    this.nodes = this.nodes.filter((node) => {
      const remaining = node.strokes.filter((stroke) => !selected.has(stroke.id));
      if (remaining.length === node.strokes.length) return true;
      if (remaining.length === 0) {
        if (replacement && !replacementNode) {
          replacementNode = node;
          node.strokes = [replacement];
          node.kind = "shape";
          node.primitive = replacement.primitive;
          node.barrier = isFieldBarrier(replacement);
          node.closed = false;
          node.arrow = replacement.arrow;
          node.angle = replacement.angle;
          node.bbox = { ...replacement.bbox };
          for (const key of ["lines", "baseline", "ellipse", "wave", "recognizedText", "recognition", "renderMode", "topology", "arrowAttachmentResolved"]) delete node[key];
          return true;
        }
        removedNodes.add(node.id);
        return false;
      }
      node.strokes = remaining;
      pruneTopology(node);
      node.bbox = bboxOfStrokes(remaining);
      this.clearNodeText(node.id);
      if (Array.isArray(node.lines)) {
        node.lines = node.lines.map((line) => {
          const strokes = remaining.filter((stroke) => line.strokeIds.includes(stroke.id));
          const bbox = bboxOfStrokes(strokes);
          return { ...line, strokeIds: strokes.map((stroke) => stroke.id), bbox, baseline: bbox ? bbox.maxY : 0 };
        }).filter((line) => line.strokeIds.length);
      }
      if (Number.isFinite(node.baseline)) node.baseline = node.bbox.maxY;
      return true;
    });
    const retained = require("./retained-content").retainedNodes(this);
    require("./retained-content").editNodeReferences(retained, node => {
      for (const key of ["targetNodeId", "fromNodeId", "toNodeId"]) {
        if (removedNodes.has(node[key])) {
          node[key] = replacementNode ? replacementNode.id : null;
          if (key === "targetNodeId") node.targetLineId = null;
        }
      }
      if (node.targetLineId) {
        const target = retained.find((item) => item.id === node.targetNodeId);
        if (!target?.lines?.some((line) => line.id === node.targetLineId)) node.targetLineId = null;
      }
      for (const key of ["groupedNodeIds", "enclosedNodeIds"]) {
        if (Array.isArray(node[key])) node[key] = Array.from(new Set(node[key].flatMap((id) =>
          removedNodes.has(id) ? replacementNode ? [replacementNode.id] : [] : [id]
        )));
      }
    });
    this.rebuildIndexesAndGrid();
    if (!preserveLinks && !replacement) pruneStrokeLinks(this);
    if (!preserveLinks && !replacement) reconcileHighlights(this);
    return replacementNode;
  }

  createBakeRecord(clusters, options = {}) {
    const paddingCells = Number.isFinite(options.paddingCells)
      ? Math.max(0, Math.round(options.paddingCells))
      : this.getPaddingCells();
    const nodes = [];
    const strokes = [];

    for (const cluster of clusters) {
      const descriptor =
        cluster && !Array.isArray(cluster) && Array.isArray(cluster.strokes)
          ? cluster
          : null;
      const clusterStrokes = descriptor ? descriptor.strokes : cluster;
      if (!Array.isArray(clusterStrokes) || clusterStrokes.length === 0) {
        continue;
      }
      const kind =
        descriptor && typeof descriptor.kind === "string" ? descriptor.kind : "drawing";
      const meta =
        descriptor && descriptor.meta && typeof descriptor.meta === "object"
          ? descriptor.meta
          : {};

      const occupied = new Set();
      for (const stroke of clusterStrokes) {
        const cells = this.grid.getOwnerCells(stroke.id);
        if (cells.size > 0) {
          for (const key of cells) {
            occupied.add(key);
          }
        } else {
          for (const key of rasterizeStroke(stroke.points, this.cellSize)) {
            occupied.add(key);
          }
        }
      }
      const boundary = extractBoundary(dilateCellSet(occupied, paddingCells));
      const bbox = bboxOfStrokes(clusterStrokes);
      const node = {
        id: createId("node"),
        kind,
        strokes: clusterStrokes.slice(),
        bbox,
        createdAt: Date.now(),
        vdb: {
          cellSize: this.cellSize,
          paddingCells,
          cells: cellPairs(occupied),
          boundary: cellPairs(boundary)
        }
      };
      applyNodeMetadata(node, meta, bbox);
      nodes.push(node);
      for (const stroke of clusterStrokes) {
        strokes.push(stroke);
      }
    }

    return { nodes, strokes };
  }

  applyBake(record) {
    if (!record) {
      return;
    }
    for (const stroke of record.strokes) {
      this.removeWetStroke(stroke.id,{preserveHighlights:true});
    }
    this.batchingBarriers=true;
    try{for (const node of record.nodes)this.addNode(node);}
    finally{this.batchingBarriers=false;}
    if(record.nodes.some(isBarrierNode))this.rebuildIndexesAndGrid();
  }

  revertBake(record) {
    if (!record) {
      return;
    }
    for (const node of record.nodes) {
      this.removeNode(node.id,{preserveHighlights:true});
    }
    for (const stroke of record.strokes) {
      this.addWetStroke(stroke);
    }
  }

  getContentStrokes() {
    const strokes = this.wetStrokes.slice();
    for (const node of this.nodes) {
      for (const stroke of node.strokes || []) {
        strokes.push(stroke);
      }
    }
    return strokes;
  }

  getEllipseContentGroups(wetStrokes = this.wetStrokes) {
    const groups = [];
    const addGroup = (strokes, node = { strokes }) => {
      if (strokes.length === 0) return;
      // Coverage must be measured before ellipse clipping or barrier cuts;
      // otherwise a previous preview can make a partly enclosed VDB look full.
      const cells = this.computeNodeCells(node, {
        applyBarriers: false,
        applyEllipseClip: false
      });
      groups.push({
        strokes,
        vdb: { cellSize: this.cellSize, cells: cellPairs(cells) }
      });
    };
    for (const node of this.nodes) {
      addGroup(node.strokes || [], node);
    }
    const wetContent = wetStrokes.filter(isFieldContent);
    const clusters = clusterStrokes(wetContent, {
      xRadiusFast: this.mergeOptions.bridgeXRadiusPx,
      xRadiusSlow: this.mergeOptions.bridgeXRadiusSlowPx,
      yRadius: this.mergeOptions.bridgeYRadiusPx,
      fastTimeGapMs: this.mergeOptions.bridgeTimeGapMs,
      cellSize: this.cellSize,
      canvas: this.canvas,
      grid: this.grid
    });
    for (const strokes of clusters) addGroup(strokes);
    for (const stroke of wetStrokes) {
      if (!isFieldContent(stroke)) addGroup([stroke]);
    }
    return groups;
  }

  normalizeNode(raw) {
    if (!raw || typeof raw !== "object") {
      return null;
    }
    const strokes = [];
    if (Array.isArray(raw.strokes)) {
      for (const rawStroke of raw.strokes) {
        const stroke = normalizeStroke(rawStroke);
        if (stroke) {
          strokes.push(stroke);
        }
      }
    }

    const id = typeof raw.id === "string" && raw.id ? raw.id : createId("node");
    const bbox = isValidBBox(raw.bbox) ? raw.bbox : bboxOfStrokes(strokes);
    const paddingCells = this.getPaddingCells();

    const cells = this.computeNodeCells({ strokes, vdb: raw.vdb });
    const boundary = extractBoundary(dilateCellSet(cells, paddingCells));

    const node = {
      id,
      kind: typeof raw.kind === "string" && raw.kind ? raw.kind : "drawing",
      strokes,
      bbox: { minX: bbox.minX, minY: bbox.minY, maxX: bbox.maxX, maxY: bbox.maxY },
      createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
      vdb: {
        cellSize: this.cellSize,
        paddingCells,
        cells: cellPairs(cells),
        boundary: cellPairs(boundary)
      }
    };
    applyNodeMetadata(node, raw, node.bbox);
    if (Array.isArray(node.lines)) {
      const strokeIds = new Set(strokes.map((stroke) => stroke.id));
      for (const line of node.lines) {
        line.strokeIds = line.strokeIds.filter((id) => strokeIds.has(id));
      }
    }
    return node;
  }

  serializationData() {
    return {
      ...this.extraData,
      format: DOCUMENT_FORMAT,
      version: DOCUMENT_VERSION,
      fieldProfile: this.fieldProfile,
      canvasModeStored: this.canvasModeStored,
      ...(this.wetStrokes.length && this.recognitionProfile ? {recognitionProfile:this.recognitionProfile} : {}),
      ...(this.captureInk ? { captureInk: true } : {}),
      canvas: { ...this.canvas, height: Math.round(this.canvasHeight) },
      wetStrokes: this.wetStrokes,
      nodes: this.nodes,
      ...(this.separations.length ? { separations: this.separations } : {}),
      ...(this.strokeLinks.length ? { strokeLinks: this.strokeLinks } : {}),
      ...(this.fileLinks.length ? { fileLinks: this.fileLinks } : {}),
      ...(this.strokeTags.length ? { strokeTags: this.strokeTags } : {}),
      ...(this.strokeWidthModifiers.length ? { strokeWidthModifiers: this.strokeWidthModifiers } : {}),
      ...(this.strokeColorGroups.length ? { strokeColorGroups: this.strokeColorGroups } : {}),
      ...(this.flashcards.length ? { flashcards: this.flashcards } : {}),
      ...(this.markdownEmbeds.length ? { markdownEmbeds: this.markdownEmbeds } : {}),
      ...(this.contentReserves.length ? { contentReserves: this.contentReserves } : {}),
      ...(this.highlights.length ? { highlightLayer: this.highlightLayer, highlights: this.highlights } : {})
    };
  }

  serialize() {
    return JSON.stringify(this.serializationData());
  }

  *serializeSteps() {
    // Chunk dense point arrays as well as strokes. Produces the same JSON as
    // serialize(), without one whole-page stringify in an input/paint task.
    const chunks = [];
    function* append(value) {
      if (Array.isArray(value)) {
        chunks.push("[");
        if (value.length && (value.every(item => item && typeof item.x === "number" && typeof item.y === "number") ||
          value.every(item => typeof item === "number"))) {
          for (let i=0;i<value.length;i+=256) {
            if(i)chunks.push(",");
            chunks.push(JSON.stringify(value.slice(i,i+256)).slice(1,-1));
            yield;
          }
        } else {
          for(let i=0;i<value.length;i++) {
            if(i)chunks.push(",");
            yield* append(value[i] === undefined ? null : value[i]);
          }
        }
        chunks.push("]");
      } else if (value && typeof value === "object") {
        chunks.push("{"); let first=true;
        for(const [key,item] of Object.entries(value)) {
          if(item===undefined||typeof item==="function"||typeof item==="symbol")continue;
          if(!first)chunks.push(",");first=false;
          chunks.push(JSON.stringify(key),":");yield* append(item);
        }
        chunks.push("}");
      } else chunks.push(JSON.stringify(value));
    }
    yield* append(this.serializationData());
    return chunks.join("");
  }

  static fromJSON(raw, options = {}) {
    let document = new GraphiteDocument(options);
    if (typeof raw !== "string" || raw.trim() === "") {
      return document;
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch (error) {
      throw new Error("Повреждённый JSON Graphite: исходный файл не изменён", { cause: error });
    }

    if (Array.isArray(data)) {
      document = new GraphiteDocument(options.legacyFieldDefaults || options);
      for (const rawStroke of data) {
        const stroke = normalizeStroke(rawStroke);
        if (stroke) {
          document.addWetStroke(stroke);
        }
      }
      return document;
    }

    if (!data || typeof data !== "object") {
      throw new Error("Некорректный документ Graphite");
    }
    if ((data.format && data.format !== DOCUMENT_FORMAT) || (data.version != null && data.version > DOCUMENT_VERSION))
      throw new Error("Эта версия документа Graphite пока не поддерживается");

    const legacy = options.legacyFieldDefaults || options;
    const profile = data.version >= 6 ? readFieldProfile(data.fieldProfile)
      : data.fieldProfile ? readFieldProfile(data.fieldProfile) : fieldProfile(legacy);
    if (data.version >= 6 && (!Number.isFinite(data.canvas?.cellSize) || data.canvas.cellSize < 4 || data.canvas.cellSize > 128))
      throw new Error("Некорректный размер клетки Graphite; исходный файл не изменён");
    document = new GraphiteDocument({ ...legacy, ...profile,
      cellSize: Number.isFinite(data.canvas?.cellSize) && data.canvas.cellSize >= 4 && data.canvas.cellSize <= 128 ? data.canvas.cellSize : legacy.cellSize });
    if (data.recognitionProfile && typeof data.recognitionProfile === "object") {
      document.recognitionProfile = require("./recognition-options").normalizeRecognition(data.recognitionProfile);
      if (data.recognitionProfile.symbols) document.recognitionProfile.symbols = {...data.recognitionProfile.symbols,...require("./symbol-templates").migrateSymbolSettings(data.recognitionProfile.symbols,true)};
    }
    const known = new Set(["format", "version", "fieldProfile", "recognitionProfile", "captureInk", "canvasModeStored", "canvas", "wetStrokes", "nodes", "strokes", "separations", "strokeLinks", "fileLinks", "strokeTags", "strokeWidthModifiers", "strokeColorGroups", "flashcards", "markdownEmbeds", "contentReserves", "highlightLayer", "highlights"]);
    document.extraData = Object.fromEntries(Object.entries(data).filter(([key]) => !known.has(key)));
    document.captureInk = data.captureInk === true;
    document.separations = normalizeSeparations(data.separations);
    document.strokeLinks = normalizeStrokeLinks(data.strokeLinks);
    document.fileLinks = normalizeFileLinks(data.fileLinks);
    document.strokeTags = normalizeStrokeTags(data.strokeTags);
    document.strokeWidthModifiers = normalizeStrokeWidthModifiers(data.strokeWidthModifiers);
    document.flashcards = normalizeFlashcards(data.flashcards);
    document.strokeColorGroups = normalizeStrokeColorGroups(data.strokeColorGroups);
    document.markdownEmbeds = normalizeMarkdownEmbeds(data.markdownEmbeds);
    document.contentReserves = normalizeReserves(data.contentReserves);
    document.highlights = normalizeHighlights(data.highlights);
    document.canvas = normalizeCanvas(data.canvas, document.cellSize);
    if (Number.isFinite(data.canvas?.height)) document.canvasHeight = document.canvas.height;
    if (Object.prototype.hasOwnProperty.call(data, "canvasModeStored")) {
      document.canvasModeStored = data.canvasModeStored === true;
    } else if (data.canvas?.mode === "a4-grid" || data.canvas?.mode === "free-dots") {
      // Documents written before the explicit marker always treated a stored
      // canvas mode as an initialized sheet.
      document.canvasModeStored = true;
    }
    if (data.canvas?.mode === "a4-grid" || data.canvas?.mode === "free-dots") {
      document.cellSize = document.canvas.cellSize;
      document.grid = new VDBGrid(document.cellSize);
    } else document.canvas.cellSize = document.cellSize;
    document.canvas.height = document.canvasHeight;

    const wetList = Array.isArray(data.wetStrokes) ? data.wetStrokes : [];
    const nodeList = Array.isArray(data.nodes) ? data.nodes : [];
    for (const rawStroke of wetList) {
      const stroke = normalizeStroke(rawStroke);
      if (stroke) {
        document.addWetStroke(stroke);
      }
    }
    for (const rawNode of nodeList) {
      const node = document.normalizeNode(rawNode);
      if (node) {
        document.addNode(node);
      }
    }

    if (wetList.length === 0 && nodeList.length === 0 && Array.isArray(data.strokes)) {
      for (const rawStroke of data.strokes) {
        const stroke = normalizeStroke(rawStroke);
        if (stroke) {
          document.addWetStroke(stroke);
        }
      }
    }

    pruneStrokeLinks(document);
    reconcileHighlights(document);
    return document;
  }
}

module.exports = {
  cloneRecognition,
  DEFAULT_BLOCKING_MAX_GAP_CELLS,
  DEFAULT_CELL_SIZE,
  DEFAULT_PADDING_CELLS,
  DEFAULT_SMOOTHING_CELLS,
  DOCUMENT_FORMAT,
  DOCUMENT_VERSION,
  GraphiteDocument
};
