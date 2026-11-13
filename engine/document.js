const { VDBGrid } = require("./vdb-grid");
const { summarizeCluster } = require("./clustering");
const {
  bboxOfStrokes,
  cellPairs,
  closeCellSet,
  createId,
  createStroke,
  dilateCellSet,
  extractBoundary,
  isValidBBox,
  normalizeStroke,
  pairsToCellSet,
  rasterizeStroke
} = require("./geometry");

const DOCUMENT_FORMAT = "graphite";
const DOCUMENT_VERSION = 3;
const DEFAULT_CELL_SIZE = 32;
const DEFAULT_PADDING_CELLS = 0;
const DEFAULT_SMOOTHING_CELLS = 2;

function cloneValue(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function isContentNode(node) {
  return Boolean(node) && (!node.kind || node.kind === "text" || node.kind === "drawing");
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
    this.grid = new VDBGrid(this.cellSize);
    this.wetStrokes = [];
    this.nodes = [];
    this.wetIndex = new Map();
    this.nodeIndex = new Map();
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

    for (const stroke of this.wetStrokes) {
      this.wetIndex.set(stroke.id, stroke);
      this.grid.registerStroke(stroke.id, stroke.points);
    }

    const paddingCells = this.getPaddingCells();
    for (const node of this.nodes) {
      this.nodeIndex.set(node.id, node);
      const cells = this.computeNodeCells(node);
      node.vdb = {
        cellSize: this.cellSize,
        paddingCells,
        cells: cellPairs(cells),
        boundary: cellPairs(extractBoundary(dilateCellSet(cells, paddingCells)))
      };
      this.grid.registerCells(node.id, cells);
    }
  }

  computeNodeCells(node) {
    const cells = new Set();
    for (const stroke of node.strokes || []) {
      for (const key of rasterizeStroke(stroke.points, this.cellSize)) {
        cells.add(key);
      }
    }
    if (cells.size > 0) {
      return this.smoothingCells > 0
        ? closeCellSet(cells, this.smoothingCells)
        : cells;
    }
    if (
      node.vdb &&
      Array.isArray(node.vdb.cells) &&
      Number.isFinite(node.vdb.cellSize) &&
      node.vdb.cellSize === this.cellSize
    ) {
      for (const key of pairsToCellSet(node.vdb.cells)) {
        cells.add(key);
      }
    }
    return cells;
  }

  getNodeOccupiedCells(node) {
    return this.computeNodeCells(node);
  }

  mergeContentNodesByFieldOverlap(options = {}) {
    const contentNodes = this.nodes.filter((node) => isContentNode(node));
    if (contentNodes.length < 2) {
      return { merged: 0, idMap: new Map(), affectedIds: new Set() };
    }

    const paddingCells = this.getPaddingCells();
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
      const cells = this.getNodeOccupiedCells(node);
      occupiedById.set(node.id, cells);
      const field = dilateCellSet(cells, paddingCells);
      for (const key of field) {
        const owner = cellOwner.get(key);
        if (owner === undefined) {
          cellOwner.set(key, i);
        } else if (owner !== i) {
          union(owner, i);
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
    const boundary = extractBoundary(dilateCellSet(cells, paddingCells));

    node.vdb = {
      cellSize: this.cellSize,
      paddingCells,
      cells: cellPairs(cells),
      boundary: cellPairs(boundary)
    };

    this.nodes.push(node);
    this.nodeIndex.set(node.id, node);
    this.grid.registerCells(node.id, cells);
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
  DEFAULT_CELL_SIZE,
  DEFAULT_PADDING_CELLS,
  DEFAULT_SMOOTHING_CELLS,
  DOCUMENT_FORMAT,
  DOCUMENT_VERSION,
  GraphiteDocument
};
