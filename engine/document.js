const { VDBGrid } = require("./vdb-grid");
const { clusterStrokes, summarizeCluster } = require("./clustering");
const { ellipseContainsStroke } = require("./primitives");
const {
  bboxGapX,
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
  pairsToCellSet,
  parseCellKey,
  rasterizeStroke,
  strokeTimeGap
} = require("./geometry");

const DOCUMENT_FORMAT = "graphite";
const DOCUMENT_VERSION = 3;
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

function isContentNode(node) {
  return Boolean(node) && (!node.kind || node.kind === "text" || node.kind === "drawing");
}

function isBarrierNode(node) {
  return Boolean(node) && (node.kind === "line" || node.barrier === true);
}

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

function textBaseline(node) {
  if (node && Number.isFinite(node.baseline)) {
    return node.baseline;
  }
  let bottom = -Infinity;
  for (const stroke of (node && node.strokes) || []) {
    if (stroke && stroke.bbox && Number.isFinite(stroke.bbox.maxY)) {
      bottom = Math.max(bottom, stroke.bbox.maxY);
    }
  }
  if (Number.isFinite(bottom)) {
    return bottom;
  }
  return node && node.bbox && Number.isFinite(node.bbox.maxY) ? node.bbox.maxY : 0;
}

function strokeHasPointTime(stroke) {
  return Boolean(
    stroke &&
      Array.isArray(stroke.points) &&
      stroke.points.some((point) => Number.isFinite(point.t) && point.t > 0)
  );
}

function textBaselines(node) {
  const baselines = [];
  if (node && Array.isArray(node.lines)) {
    for (const line of node.lines) {
      if (line && Number.isFinite(line.baseline)) {
        baselines.push(line.baseline);
      }
    }
  }
  if (baselines.length === 0) {
    baselines.push(textBaseline(node));
  }
  return baselines;
}

function baselineDistance(a, b) {
  let best = Infinity;
  for (const baselineA of textBaselines(a)) {
    for (const baselineB of textBaselines(b)) {
      best = Math.min(best, Math.abs(baselineA - baselineB));
    }
  }
  return best;
}

function textNodeTimeGap(a, b) {
  let best = Infinity;
  for (const strokeA of (a && a.strokes) || []) {
    if (!strokeHasPointTime(strokeA)) {
      continue;
    }
    for (const strokeB of (b && b.strokes) || []) {
      if (!strokeHasPointTime(strokeB)) {
        continue;
      }
      const gap = strokeTimeGap(strokeA, strokeB);
      if (gap < best) {
        best = gap;
        if (best === 0) {
          return 0;
        }
      }
    }
  }
  return best;
}

function shouldBridgeTextNodes(a, b, options) {
  if (!a || !b || a.kind !== "text" || b.kind !== "text") {
    return false;
  }
  const xRadius = Number.isFinite(options.bridgeXRadiusPx)
    ? options.bridgeXRadiusPx
    : 0;
  const yRadius = Number.isFinite(options.bridgeYRadiusPx)
    ? options.bridgeYRadiusPx
    : 0;
  const maxTimeGap = Number.isFinite(options.bridgeTimeGapMs)
    ? options.bridgeTimeGapMs
    : 0;
  if (xRadius <= 0 || yRadius <= 0 || maxTimeGap <= 0) {
    return false;
  }
  const dx = bboxGapX(a.bbox, b.bbox);
  const dy = baselineDistance(a, b);
  if ((dx / xRadius) ** 2 + (dy / yRadius) ** 2 > 1) {
    return false;
  }
  const timeGap = textNodeTimeGap(a, b);
  return Number.isFinite(timeGap) && timeGap <= maxTimeGap;
}

function applyNodeMetadata(target, source, fallbackBBox) {
  if (!source) {
    return;
  }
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
  if (Number.isFinite(source.angle)) {
    target.angle = source.angle;
  }
  if (typeof source.barrier === "boolean") {
    target.barrier = source.barrier;
  }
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
    this.wetIndex = new Map();
    this.nodeIndex = new Map();
    this.barrierCells = new Set();
    this.mergeOptions = {};
    this.canvasHeight = Number.isFinite(options.canvasHeight) ? options.canvasHeight : 2400;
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
    this.grid = new VDBGrid(this.cellSize);
    this.rebuildIndexesAndGrid();
    this.mergeContentNodesByFieldOverlap();
    return true;
  }

  captureState() {
    return {
      wetStrokes: cloneValue(this.wetStrokes),
      nodes: cloneValue(this.nodes)
    };
  }

  restoreState(state) {
    if (!state) {
      return;
    }
    this.wetStrokes = cloneValue(state.wetStrokes || []);
    this.nodes = cloneValue(state.nodes || []);
    this.rebuildIndexesAndGrid();
    this.mergeContentNodesByFieldOverlap();
  }

  rebuildIndexesAndGrid() {
    this.wetIndex.clear();
    this.nodeIndex.clear();
    this.grid.clear();
    this.barrierCells.clear();

    for (const stroke of this.wetStrokes) {
      this.wetIndex.set(stroke.id, stroke);
      this.grid.registerStroke(stroke.id, stroke.points);
      if (stroke.barrier === true || stroke.primitive === "line") {
        for (const key of this.grid.getOwnerCells(stroke.id)) {
          this.barrierCells.add(key);
        }
      }
    }

    for (const node of this.nodes) {
      if (!isBarrierNode(node)) {
        continue;
      }
      for (const key of this.computeNodeCells(node, { applyBarriers: false })) {
        this.barrierCells.add(key);
      }
    }

    const paddingCells = this.getPaddingCells();
    for (const node of this.nodes) {
      this.nodeIndex.set(node.id, node);
      const cells = this.computeNodeCells(node);
      node.vdb = {
        cellSize: this.cellSize,
        paddingCells,
        cells: cellPairs(cells),
        boundary: cellPairs(
          extractBoundary(this.nodeBoundaryCells(node, cells, paddingCells))
        )
      };
      this.grid.registerCells(node.id, cells);
    }
  }

  computeNodeCells(node, options = {}) {
    let cells = new Set();
    for (const stroke of node.strokes || []) {
      for (const key of rasterizeStroke(stroke.points, this.cellSize)) {
        cells.add(key);
      }
    }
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
    return cells;
  }

  getNodeOccupiedCells(node) {
    return this.computeNodeCells(node);
  }

  barrierBlocksBridge(a, b) {
    if (this.barrierCells.size === 0 || !a || !b || !a.bbox || !b.bbox) {
      return false;
    }
    const bbox = {
      minX: Math.min(a.bbox.minX, b.bbox.minX),
      minY: Math.min(a.bbox.minY, b.bbox.minY),
      maxX: Math.max(a.bbox.maxX, b.bbox.maxX),
      maxY: Math.max(a.bbox.maxY, b.bbox.maxY)
    };
    const minCx = Math.floor(bbox.minX / this.cellSize);
    const minCy = Math.floor(bbox.minY / this.cellSize);
    const maxCx = Math.floor(bbox.maxX / this.cellSize);
    const maxCy = Math.floor(bbox.maxY / this.cellSize);
    for (const key of this.barrierCells) {
      const [cx, cy] = parseCellKey(key);
      if (cx >= minCx && cx <= maxCx && cy >= minCy && cy <= maxCy) {
        return true;
      }
    }
    return false;
  }

  nodeBoundaryCells(node, cells, paddingCells) {
    const field = dilateCellSet(cells, paddingCells);
    if (!isBarrierNode(node)) {
      for (const key of this.barrierCells) {
        field.delete(key);
      }
    }
    return field;
  }

  getWetVdbPreview() {
    const contentCells = new Set();
    const barrierCells = new Set();
    for (const stroke of this.wetStrokes) {
      const target =
        stroke.barrier === true || stroke.primitive === "line"
          ? barrierCells
          : contentCells;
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
    }
    const paddingCells = this.getPaddingCells();
    const contentField = dilateCellSet(contentCells, paddingCells);
    for (const key of cutCells) {
      contentField.delete(key);
    }
    return {
      cellSize: this.cellSize,
      paddingCells,
      boundary: cellPairs(extractBoundary(contentField)),
      barrierBoundary: cellPairs(
        extractBoundary(dilateCellSet(barrierCells, paddingCells))
      )
    };
  }

  mergeContentNodesByFieldOverlap(options = this.mergeOptions) {
    const contentNodes = this.nodes.filter((node) => isContentNode(node));
    if (contentNodes.length < 2) {
      return { merged: 0, idMap: new Map(), affectedIds: new Set() };
    }

    const paddingCells = this.getPaddingCells();
    const barrierField = dilateCellSet(this.barrierCells, paddingCells);
    const parent = contentNodes.map((_, index) => index);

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
      const rootA = find(a);
      const rootB = find(b);
      if (rootA !== rootB) {
        parent[rootB] = rootA;
      }
    };

    const occupiedById = new Map();
    const cellOwner = new Map();
    for (let i = 0; i < contentNodes.length; i += 1) {
      const node = contentNodes[i];
      const cells = this.computeNodeCells(node, { applyBlocking: false });
      occupiedById.set(node.id, cells);
      const field = dilateCellSet(cells, paddingCells);
      for (const key of field) {
        if (barrierField.has(key)) {
          continue;
        }
        const owner = cellOwner.get(key);
        if (owner === undefined) {
          cellOwner.set(key, i);
        } else if (owner !== i) {
          union(owner, i);
        }
      }
    }

    for (let i = 0; i < contentNodes.length; i += 1) {
      for (let j = i + 1; j < contentNodes.length; j += 1) {
        if (
          !this.barrierBlocksBridge(contentNodes[i], contentNodes[j]) &&
          shouldBridgeTextNodes(contentNodes[i], contentNodes[j], options)
        ) {
          union(i, j);
        }
      }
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
        vdb: {
          cellSize: this.cellSize,
          paddingCells,
          cells: cellPairs(cells),
          boundary: cellPairs(
            extractBoundary(dilateCellSet(cells, paddingCells))
          )
        }
      };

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

    for (const node of this.nodes) {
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
    }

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

  removeWetStroke(id) {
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
    if (isBarrierNode(node)) {
      this.rebuildIndexesAndGrid();
    }
    return node;
  }

  removeNode(id) {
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
    return node;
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
      this.removeWetStroke(stroke.id);
    }
    for (const node of record.nodes) {
      this.addNode(node);
    }
  }

  revertBake(record) {
    if (!record) {
      return;
    }
    for (const node of record.nodes) {
      this.removeNode(node.id);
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
    const wetContent = wetStrokes.filter((stroke) => stroke.barrier !== true && !stroke.primitive);
    const clusters = clusterStrokes(wetContent, {
      xRadiusFast: this.mergeOptions.bridgeXRadiusPx,
      yRadius: this.mergeOptions.bridgeYRadiusPx,
      fastTimeGapMs: this.mergeOptions.bridgeTimeGapMs,
      cellSize: this.cellSize
    });
    for (const strokes of clusters) addGroup(strokes);
    for (const stroke of wetStrokes) {
      if (stroke.barrier === true || stroke.primitive) addGroup([stroke]);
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

  serialize() {
    return JSON.stringify({
      format: DOCUMENT_FORMAT,
      version: DOCUMENT_VERSION,
      canvas: { height: Math.round(this.canvasHeight) },
      wetStrokes: this.wetStrokes,
      nodes: this.nodes
    });
  }

  static fromJSON(raw, options = {}) {
    const document = new GraphiteDocument(options);
    if (typeof raw !== "string" || raw.trim() === "") {
      return document;
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return document;
    }

    if (Array.isArray(data)) {
      for (const rawStroke of data) {
        const stroke = normalizeStroke(rawStroke);
        if (stroke) {
          document.addWetStroke(stroke);
        }
      }
      return document;
    }

    if (!data || typeof data !== "object") {
      return document;
    }

    if (data.canvas && Number.isFinite(data.canvas.height)) {
      document.canvasHeight = data.canvas.height;
    }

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

    return document;
  }
}

module.exports = {
  DEFAULT_BLOCKING_MAX_GAP_CELLS,
  DEFAULT_CELL_SIZE,
  DEFAULT_PADDING_CELLS,
  DEFAULT_SMOOTHING_CELLS,
  DOCUMENT_FORMAT,
  DOCUMENT_VERSION,
  GraphiteDocument
};
