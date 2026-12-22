const { tr } = require("./i18n");
const { VDBGrid } = require("./vdb-grid");
const { drain } = require('./cooperative');
const { CLUSTER_DEFAULTS, clusterSteps, shouldMerge, summarizeCluster } = require("./clustering");
const { ellipseContainsStroke } = require("./primitives");
const { normalizeCanvas, marginX, marginCell, paperRegion, samePaperRegion } = require("./paper");
const { normalizeSymbol } = require("./symbol-data");
const { normalizeStrokeLinks, pruneStrokeLinks } = require("./stroke-links");
const { normalizeFileLinks } = require("./file-links");
const { normalizeStrokeTags } = require("./stroke-tags");
const { normalizeStrokeWidthModifiers } = require("./stroke-width-modifiers");
const { normalizeFlashcards } = require("./flashcards");
const { normalizeStrokeColorGroups } = require("./stroke-color-groups");
const { normalizeMarkdownEmbeds } = require("./markdown-embeds");
const { normalizeReserves } = require("./content-reserves");
const { isFieldBarrier, isFieldContent, fieldContentStrokes, isFieldMark, markOwners } = require("./field-policy");
const { arrowFieldSteps } = require("./arrow-fields");
const { HIGHLIGHT_LAYER, normalizeHighlights } = require("./highlights");
const { reconcileHighlights } = require("./highlight-anchors");
const { DOCUMENT_FORMAT, DOCUMENT_VERSION, DOCUMENT_FORMAT_VERSION } = require("./document-format");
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
  extendCellBoundary,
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

const { freezeSettings, isImmutableSettings, accountSamples, isSampleBlock } = require('./immutable-settings');

// Headers are editable (recognition flags, styles and bindings). Share only
// blocks made by the normalizer. Keep a deep copy for imported sidecars.
function detachStroke(stroke) {
  if (!isSampleBlock(stroke.points)) return cloneValue(stroke);
  const copy = {...stroke};
  for (const key of Object.keys(copy)) {
    const value = copy[key];
    if (!value || typeof value!=='object' || key==='points') continue;
    if (key==='inkDynamics' && isSampleBlock(value.factors)) {
      copy[key] = {...value};
    } else if (key==='bbox' || key==='ink') copy[key] = {...value};
    else copy[key] = cloneValue(value);
  }
  return copy;
}

function detachNode(node) {
  const copy = cloneValue({...node,strokes:[]});
  copy.strokes = node.strokes.map(detachStroke);
  return copy;
}
function cloneRecognition(value) {
  return !value || isImmutableSettings(value) ? value : freezeSettings(cloneValue(value));
}

function subtractCells(dest, blocked) {
  if (dest.size <= blocked.size) {
    for (const key of dest) if (blocked.has(key)) dest.delete(key);
  } else for (const key of blocked) dest.delete(key);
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
    this.webLinks = [];
    this.publishedVersion = DOCUMENT_FORMAT_VERSION;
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
    this.enclosureCellCache = new WeakMap();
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
    require('./field-revisions').invalidateFields(this);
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
    require('./field-revisions').invalidateFields(this);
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

  getPaddingCells(sketch = false, padding = this.paddingCells) {
    return sketch ? Math.floor(padding / 2) : padding;
  }

  fieldPadding(strokes, padding) {
    return this.getPaddingCells(strokes.length > 0 && strokes.every(stroke => stroke.sketch), padding);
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
      webLinks: cloneValue(this.webLinks),
      strokeTags: cloneValue(this.strokeTags),
      strokeWidthModifiers: cloneValue(this.strokeWidthModifiers),
      strokeColorGroups: cloneValue(this.strokeColorGroups),
      flashcards: cloneValue(this.flashcards),
      markdownEmbeds: cloneValue(this.markdownEmbeds),
      contentReserves: cloneValue(this.contentReserves),
      highlightLayer: this.highlightLayer, highlights: cloneValue(this.highlights)
    };
  }

  copyHistoryStroke(stroke) {
    // Geometry is replaced, never edited in place. Retain one detached copy
    // per geometry version instead of cloning every pen sample for every undo.
    const cached = this.historyStrokeCache.get(stroke);
    const keys = Object.keys(stroke);
    if (cached && keys.length === cached.keys.length &&
      keys.every((key,i) => key===cached.keys[i] && cached.source[key] === stroke[key])) return cached.copy;
    const source = { ...stroke };
    const copy = detachStroke(stroke);
    accountSamples(copy.points);
    accountSamples(copy.inkDynamics?.factors);
    this.historyStrokeCache.set(stroke, { keys, source, copy });
    return copy;
  }

  copyHistoryNode(node) {
    const strokes = node.strokes.map(this.copyHistoryStroke,this);
    const keys = Object.keys(node);
    const cached = this.historyNodeCache.get(node);
    if (cached && keys.length === cached.keys.length && keys.every((key,i) => key===cached.keys[i] && (key==='strokes'||cached.source[key] === node[key])) &&
      strokes.length === cached.copy.strokes.length && strokes.every((stroke, index) => stroke === cached.copy.strokes[index])) {
      return cached.copy;
    }
    const source = Object.fromEntries(keys.filter(key=>key!=='strokes').map((key) => [key, node[key]]));
    // Live fields replace the derived surface and line descriptors wholesale.
    // A subsequent append must not deep-copy all of their coordinate pairs.
    const detached = this.liveFields ? {...cloneValue({...source,vdb:undefined,lines:undefined}),
      vdb:source.vdb,lines:source.lines} : cloneValue(source);
    const copy = Object.fromEntries(keys.map(key=>[key,key==='strokes'?strokes:detached[key]]));
    this.historyNodeCache.set(node, { keys, source, copy });
    return copy;
  }

  captureHistoryState({contact = false, fields = null, fieldOffsets = null} = {}) {
    const copyStroke = stroke=>this.copyHistoryStroke(stroke);
    const copyNode = node=>this.copyHistoryNode(node);
    const base = { fieldState: documentFieldState(this), canvas: { ...this.canvas }, recognitionProfile: cloneRecognition(this.recognitionProfile), wetStrokes: this.wetStrokes.map(copyStroke) };
    if (contact && !fields) return {...base, nodes:[], fieldPatch:{offsets:[],remove:[]}, contact:true};
    const nodes = fields ? [] : this.nodes, offsets=[];
    // A growing ellipse changes geometry in place. Reuse the pre-edit positions
    // only while they still identify the whole patch in document order.
    if (fields && fieldOffsets?.length === fields.size &&
        fieldOffsets.every((i,k) => (!k || i > fieldOffsets[k-1]) && fields.has(this.nodes[i]?.id))) {
      for (const i of fieldOffsets) { nodes.push(this.nodes[i]); offsets.push(i); }
    } else if (fields) this.nodes.forEach((node,i)=>{if (fields.has(node.id)) {nodes.push(node);offsets.push(i);}});
    if (contact) return {...base,nodes:nodes.map(copyNode),fieldPatch:{offsets,remove:[...fields]},contact:true};
    return { ...base, nodes: nodes.map(copyNode), ...(fields ? {fieldPatch:{offsets,remove:[...fields]}} : {}),
      separations: cloneValue(this.separations), strokeLinks: cloneValue(this.strokeLinks), fileLinks: cloneValue(this.fileLinks), webLinks: cloneValue(this.webLinks), strokeTags: cloneValue(this.strokeTags), strokeWidthModifiers: cloneValue(this.strokeWidthModifiers), strokeColorGroups: cloneValue(this.strokeColorGroups), flashcards: cloneValue(this.flashcards),
      markdownEmbeds: cloneValue(this.markdownEmbeds), contentReserves: this.contentReserves.map(reserve => ({ ...cloneValue({ ...reserve, wetStrokes: [], nodes: [] }),
        wetStrokes: reserve.wetStrokes.map(copyStroke), nodes: reserve.nodes.map(copyNode) })),
      highlightLayer: this.highlightLayer, highlights: this.highlights.slice() };
  }

  restoreState(state) {
    if (!state) {
      return;
    }
    const {equalValue} = require('./cooperative');
    const sameGrid = equalValue(state.fieldState,documentFieldState(this)) && equalValue(this.canvas,state.canvas);
    const localWet = state.contact && !state.nodes.length && !state.fieldPatch?.remove.length && sameGrid && !this.wetStrokes.some(isFieldBarrier) && !state.wetStrokes.some(isFieldBarrier);
    if (state.canvas) { this.canvas = { ...state.canvas }; this.canvasHeight = state.canvas.height; }
    // Sheet initialization is lifetime metadata, not an undoable content edit.
    if (state.canvasModeStored === true) this.canvasModeStored = true;
    if (state.fieldState) installFieldState(this,state.fieldState);
    this.recognitionProfile = cloneRecognition(state.recognitionProfile);
    if (localWet) {
      const next = state.wetStrokes.map(stroke => {
        const live = this.wetIndex.get(stroke.id);
        return live && equalValue(live,stroke) ? live : detachStroke(stroke);
      });
      const live = new Set(next);
      for (const stroke of this.wetStrokes) if (!live.has(stroke)) this.grid.unregisterOwner(stroke.id);
      this.wetStrokes = next;
      this.wetIndex = new Map(next.map(stroke=>[stroke.id,stroke]));
      const touched = new Set();
      for (const stroke of next) if (!this.grid.hasOwner(stroke.id)) {
        this.grid.registerStroke(stroke.id,stroke.points,stroke.sketch);
        for (const key of this.grid.ownerLookup.get(stroke.id)) touched.add(key);
      }
      this.orderGridOwners(touched);
      this.invalidateContent({wetOnly:true});
      return;
    }
    const localFields = state.fieldPatch && sameGrid && equalValue(this.wetStrokes,state.wetStrokes);
    const previous = localFields && state.fieldPatch.remove.map(id=>this.nodeIndex.get(id)).filter(Boolean);
    if (!localFields) this.wetStrokes = (state.wetStrokes || []).map(detachStroke);
    const restored = (state.nodes || []).map(detachNode);
    this.nodes = state.fieldPatch ? require('./history').expandFields({...state,nodes:restored},this.nodes).nodes : restored;
    if (state.contact) {
      if (localFields) this.updateFields(previous,restored);
      else this.rebuildIndexesAndGrid();
      return;
    }
    this.separations = normalizeSeparations(state.separations);
    this.strokeLinks = normalizeStrokeLinks(state.strokeLinks);
    this.fileLinks = normalizeFileLinks(state.fileLinks);
    this.webLinks = cloneValue(state.webLinks || []);
    this.strokeTags = normalizeStrokeTags(state.strokeTags);
    this.strokeWidthModifiers = normalizeStrokeWidthModifiers(state.strokeWidthModifiers);
    this.flashcards = normalizeFlashcards(state.flashcards);
    this.strokeColorGroups = normalizeStrokeColorGroups(state.strokeColorGroups);
    this.markdownEmbeds = normalizeMarkdownEmbeds(state.markdownEmbeds);
    this.contentReserves = normalizeReserves(state.contentReserves);
    this.highlightLayer = HIGHLIGHT_LAYER;
    this.highlights = normalizeHighlights(state.highlights);
    this.highlightRevision++;
    if (localFields) this.updateFields(previous,restored);
    else this.rebuildIndexesAndGrid();
    // Restore exact partitions; Undo must never re-merge using another profile.
    reconcileHighlights(this);
  }

  retractFieldAppend({before,after,strokeId},field) {
    if(!field || field.removed || this.lastContactSnapshot!==after || !before.contact || !after.contact ||
       after.nodes.length!==1 || after.nodes[0].id!==field.node.id || field.stroke.id!==strokeId ||
       field.node.strokes.at(-1)!==field.stroke || this.nodeIndex.get(field.node.id)!==field.node ||
       this.wetStrokes.length || field.stroke.primitive || !this.canUpdateFields([field.node]))return false;
    const node=field.node,index=this.content,offset=index.position(node);
    if(this.nodes[offset]!==node || (field.created ? before.nodes.length || offset!==this.nodes.length-1 : before.nodes[0]?.id!==node.id))return false;
    const original=before.nodes[0];
    // A contact which also changed older writing or geometry needs the full
    // transaction. A plain append can reuse every previous stroke and path.
    if(original && (!original.vdb || original.strokes.length!==node.strokes.length-1 ||
       original.strokes.some((s,i)=>s!==after.nodes[0].strokes[i])))return false;
    this.lastContactSnapshot=null;
    this.recognitionProfile=before.recognitionProfile;
    index.retract(field);
    this.grid.unregisterOwner(node.id);
    if(field.created){this.nodes.pop();this.nodeIndex.delete(node.id);}
    else {
      const restored={...original,strokes:node.strokes.slice(0,-1)};
      for(const key of Object.keys(node))if(!(key in restored))delete node[key];
      Object.assign(node,restored);
      const cells=pairsToCellSet(node.vdb.cells);
      this.grid.registerCells(node.id,cells);
      this.orderGridOwners(cells,index);
    }
    this.growingCells?.delete(node);this.nodeFieldCache.delete(node);this.nodeCellCache.delete(node);
    this._ellipseGroups=null;
    return true;
  }

  retractWetAppend(before, after) {
    // A tablet's synthetic tip-up usually appended one dot. Keep stationary
    // ink, VDB owners and renderer caches intact instead of restoring the page.
    if (!before || !after || after.wetStrokes.length !== before.wetStrokes.length + 1 ||
      this.wetStrokes.length !== after.wetStrokes.length || !before.contact && this.nodes.length !== after.nodes.length ||
      before.nodes.length !== after.nodes.length) return false;
    if (before.contact && (!after.contact || this.lastContactSnapshot !== after)) return false;
    const unchanged = (items, snapshots, cache, node = false) => items.length === snapshots.length && items.every((item, i) => {
      const saved = cache.get(item);
      return saved?.copy === snapshots[i] && Object.keys(saved.source).length === Object.keys(item).length - Number(node) &&
        Object.keys(saved.source).every(key => saved.source[key] === item[key]) &&
        (!node || unchanged(item.strokes, snapshots[i].strokes, this.historyStrokeCache));
    });
    if (before.nodes.some((node, i) => node !== after.nodes[i]) ||
      before.wetStrokes.some((stroke, i) => stroke !== after.wetStrokes[i]) ||
      !before.contact && !unchanged(this.nodes, after.nodes, this.historyNodeCache, true) ||
      !unchanged(this.wetStrokes, after.wetStrokes, this.historyStrokeCache)) return false;
    const stroke = this.wetStrokes.at(-1);
    if (stroke.barrier || stroke.primitive) return false;
    const { equalValue } = require("./cooperative");
    if (Object.keys(before).some(key => key !== "nodes" && key !== "wetStrokes" && !equalValue(before[key], after[key]))) return false;
    this.removeWetStroke(stroke.id, { preserveHighlights: true });
    return true;
  }

  rebuildIndexesAndGrid() {
    return drain(this.rebuildGridSteps());
  }

  // Only a private background document may suspend between these steps.
  // Public edits on a live document always drain the same iterator atomically.
  *rebuildGridSteps() {
    this.growingCells=null;
    const previousRefs = this.ellipseRefs, previousFields = this.ellipseFields;
    this.invalidateContent();
    this.wetIndex.clear();
    this.nodeIndex.clear();
    this.grid.clear();
    const previousBarriers = this.barrierCells;
    this.barrierCells = new Set();
    const counts = this.barrierCounts = new Map();
    const addBarrier = key => {
      this.barrierCells.add(key);
      counts.set(key,(counts.get(key)||0)+1);
    };

    for (const stroke of this.wetStrokes) {
      yield;
      this.wetIndex.set(stroke.id, stroke);
      this.grid.registerStroke(stroke.id, stroke.points, stroke.sketch);
      if (isFieldBarrier(stroke)) {
        for (const key of this.grid.getOwnerCells(stroke.id)) {
          addBarrier(key);
        }
      }
    }

    for (const node of this.nodes) {
      yield;
      const normalized = this.normalizedTopologies.get(node);
      if (node.topology && (!normalized || normalized.topology !== node.topology ||
        normalized.strokeIds.length !== node.strokes.length || normalized.strokeIds.some((id,index) => id !== node.strokes[index].id))) {
        pruneTopology(node);
        this.normalizedTopologies.set(node, { topology:node.topology, strokeIds:node.strokes.map(stroke => stroke.id) });
      }
      if (node.topology) {
        const groups=require('./tools/field-topology').splitByPart(node.strokes,node.topology.parts);
        for (const [i,part] of node.topology.parts.entries()) {
          const descriptor = partNode(node, part, groups[i]);
          if (isBarrierNode(descriptor)) for (const key of this.computeNodeCells(descriptor, { applyBarriers: false })) addBarrier(key);
        }
      }
      if (!isBarrierNode(node)) {
        continue;
      }
      for (const key of this.computeNodeCells(node, { applyBarriers: false })) {
        addBarrier(key);
      }
    }

    if (previousBarriers.size === this.barrierCells.size && [...previousBarriers].every(key => this.barrierCells.has(key))) {
      this.barrierCells = previousBarriers;
    }
    const ellipses = this.nodes.filter(node => node.primitive === "ellipse" && node.ellipse);
    const refs = ellipses.flatMap(node=>[node,node.ellipse]);
    if (previousRefs && previousRefs.length === refs.length && refs.every((x,i)=>x===previousRefs[i])) {
      this.ellipseRefs = previousRefs;
      this.ellipseFields = previousFields;
    } else {
      this.ellipseRefs = refs;
      this.ellipseFields = new (require('./stroke-selection').StrokeSpatialIndex)(ellipses,128,node=>{
        const {cx,cy,rx,ry}=node.ellipse, r=Math.max(rx,ry)*1.000001;
        return {minX:cx-r,minY:cy-r,maxX:cx+r,maxY:cy+r};
      });
    }
    for (const node of this.nodes) {
      yield;
      const paddingCells = this.fieldPadding(node.strokes);
      this.nodeIndex.set(node.id, node);
      // Only geometry/configuration and global clipping can change an occupied
      // field. Reuse the complete VDB of stationary nodes during local edits.
      const references = [this.cellSize, paddingCells, this.smoothingCells, this.blockingMaxGapCells,
        this.canvas.mode, marginX(this.canvas), this.canvas.cellSize, this.barrierCells,
        node.kind, node.primitive, node.barrier, node.topology, node.bbox,
        ...node.strokes.flatMap(stroke => [stroke.points,stroke.sketch,stroke.symbol,stroke.arrow]),
        this.ellipseRefs];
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

  orderGridOwners(keys, index = null) {
    // Hit testing observes bucket order immediately. The full owners Map is
    // only enumerated for snapshots, so keep the order as a list until then.
    const rank = new Map();
    const overlaps = [];
    for (const key of keys) {
      const bucket = this.grid.cells.get(key);
      if (!bucket || bucket.size < 2) continue;
      overlaps.push(key);
      for (const id of bucket) rank.set(id,undefined);
    }
    const wetIds = this.wetStrokes.map(stroke => stroke.id);
    const fieldIds = index?.nodeIds ?? this.nodes.map(node => node.id);
    this.grid.deferOwnerOrder(wetIds, fieldIds);
    if (index) {
      // Local growth keeps all saved fields nonempty and in document order.
      for (const id of rank.keys()) {
        const first = this.wetIndex.get(id) || this.nodeIndex.get(id).strokes[0];
        rank.set(id, index.rank.get(first));
      }
    } else if (rank.size) {
      let position = 0;
      for (const ids of [wetIds, fieldIds]) for (const id of ids) {
        if (rank.has(id)) rank.set(id, position);
        position++;
      }
    }
    for (const key of overlaps) {
      const bucket = this.grid.cells.get(key);
      this.grid.cells.set(key,new Set([...bucket].sort((a,b)=>rank.get(a)-rank.get(b))));
    }
  }

  // Enclosure growth changes both clipping and barrier occupancy. Start with
  // the *uncut* field extents so a completely hidden field can reappear. The
  // extra padding covers boundary dilation as well as cell quantization.
  updateGrowingEllipses(changes, saved) {
    if (!this.barrierCounts || !this.ellipseFields || this.wetStrokes.some(isFieldBarrier) ||
        !this._ellipseGroups?.local || changes.some(({node,stroke,previous})=>!node || !previous || node.topology ||
          node.primitive!=='ellipse' || node.strokes.length!==1 || node.strokes[0]!==stroke ||
          !saved.memberships.has(stroke) || !this.grid.hasOwner(node.id))) return null;
    const affected=new Set(), touched=new Set(), index=this.content;
    const padding=(this.paddingCells+2)*this.cellSize;
    const extent=({cx,cy,rx,ry})=>{
      const r=Math.max(rx,ry)*1.000001;
      return {minX:cx-r,maxX:cx+r,minY:cy-r,maxY:cy+r};
    };
    const collect=box=>{
      for (const group of saved.spatial.query(box,padding)) affected.add(index.owner.get(group.strokes[0]));
      for (const node of this._ellipseGroups.mixed.query(box,padding)) affected.add(node);
    };
    for (const {node,stroke,previous,bounds} of changes) {
      const old=extent(previous), next=extent(node.ellipse);
      collect(old); collect(next); affected.add(node);
      const [group]=saved.memberships.get(stroke);
      collect(saved.boxes.get(group));
      const cells=this.computeNodeCells(node,{applyBarriers:false,applyEllipseClip:false});
      for (const key of this.grid.ownerLookup.get(node.id)) {
        const count=this.barrierCounts.get(key);
        if (count>1) this.barrierCounts.set(key,count-1);
        else { this.barrierCounts.delete(key); this.barrierCells.delete(key); }
      }
      for (const key of cells) {
        this.barrierCounts.set(key,(this.barrierCounts.get(key)||0)+1);
        this.barrierCells.add(key);
      }
      saved.relocate(group,{cellSize:this.cellSize,cells:cellPairs(cells)});
      collect(saved.boxes.get(group));
      this.ellipseFields.relocate(node,old);
      index.spatial?.relocate(stroke,bounds);
      const pos=this.ellipseRefs.indexOf(node);
      this.ellipseRefs[pos+1]=node.ellipse;
    }
    // The field cache keys include the barrier set identity. Invalidate only
    // the entries whose dependencies may have changed, including wet debug.
    this.wetFieldCache=null;
    for (const node of affected) {
      this.nodeFieldCache.delete(node);
      this.growingCells?.delete(node);
      const cells=this.computeNodeCells(node), paddingCells=this.fieldPadding(node.strokes);
      node.vdb={cellSize:this.cellSize,paddingCells,cells:cellPairs(cells),
        boundary:cellPairs(extractBoundary(this.nodeBoundaryCells(node,cells,paddingCells)))};
      this.grid.unregisterOwner(node.id);
      this.grid.registerCells(node.id,cells);
      for (const key of cells) touched.add(key);
    }
    this.orderGridOwners(touched, index);
    return affected;
  }

  canUpdateFields(nodes) {
    // Barrier and enclosure edits can change fields which do not share a
    // single cell with the edited ink. Recompute their dependencies globally.
    return nodes.every(node=>!isBarrierNode(node) && !node.topology?.parts.some(p=>isBarrierNode(p.descriptor)));
  }

  updateFields(previous, next, {paperclip=false}={}) {
    if (!this.canUpdateFields(previous) || !this.canUpdateFields(next)) {
      this.rebuildIndexesAndGrid();
      return;
    }
    this.invalidateContent({keepFields:true});
    for (const node of previous) {
      this.grid.unregisterOwner(node.id);
      this.nodeIndex.delete(node.id);
    }
    const touched = new Set();
    const sources=paperclip && new Map(previous.filter(n=>!n.topology).map(n=>[n.id,n]));
    for (const node of next) {
      if (node.topology) {
        pruneTopology(node);
        this.normalizedTopologies.set(node,{topology:node.topology,strokeIds:node.strokes.map(s=>s.id)});
        // Only offer the unclipped stages. computeNodeCells checks the point
        // versions, order, layer, barrier policy and grid settings on reuse.
        if(sources)for(const part of node.topology.parts){
          const cached=this.nodeCellCache.get(sources.get(part.id));
          if(cached)this.nodeCellCache.set(part,cached);
        }
      }
      this.nodeIndex.set(node.id,node);
      const cells = this.computeNodeCells(node), paddingCells = this.fieldPadding(node.strokes);
      node.vdb = {cellSize:this.cellSize,paddingCells,cells:cellPairs(cells),
        boundary:cellPairs(extractBoundary(this.nodeBoundaryCells(node,cells,paddingCells)))};
      this.nodeFieldCache.delete(node);
      this.grid.registerCells(node.id,cells);
      for (const key of cells) touched.add(key);
    }
    this.orderGridOwners(touched);
    this.nodeIndex = new Map(this.nodes.map(node=>[node.id,node]));
  }

  canExtendPastEllipses(node, stroke) {
    // Clipping requires every member to be inside. Adding a member cannot
    // create a new container for a field whose first sample is outside.
    if (stroke.sketch) return true;
    if (!this.ellipseFields || stroke.ellipseId || node.strokes.some(s=>s.ellipseId)) return false;
    const first = node.strokes[0] && require('./stroke-selection').visualInk(node.strokes[0]).points[0];
    if (!first) return false;
    const possible=this.ellipseFields.query({minX:first.x,maxX:first.x,minY:first.y,maxY:first.y});
    for (const other of possible) if (other!==node && other.ellipse && nodeInsideEllipse(node,other.ellipse)) return false;
    return true;
  }

  computeNodeCells(node, options = {}, cacheKey = node) {
    if (node.topology) return topologyCells(this, node, options);
    const strokes = node.strokes || [];
    const sketch = strokes[0]?.sketch === true;
    const references = [this.cellSize, this.smoothingCells, this.blockingMaxGapCells, isBarrierNode(node),
      options.applySmoothing !== false, ...strokes.flatMap(stroke => [stroke.points,stroke.sketch])];
    const cached = this.nodeCellCache.get(cacheKey);
    let cells, paperInk;
    if (cached && references.length === cached.references.length && references.every((value,index) => value === cached.references[index])) {
      if (options.applyBlocking!==false && !cached.cells) cached.cells=blockCellSet(cached.smoothed,{
        maxGapCells:this.blockingMaxGapCells,passes:BLOCKING_PASSES});
      cells = new Set(options.applyBlocking===false ? cached.smoothed : cached.cells);
      paperInk = cached.ink;
    } else {
      cells = new Set();
      // Growing wet clusters reuse the same raw ink, but can have different
      // smoothing, blocking and clipping after every append. Only reuse the
      // raster before these operations. Saved fields have their own cache.
      const rasters = options.wetCluster ? (this.wetRasters ||= new WeakMap()) : null;
      for (const stroke of strokes) {
        const old = rasters?.get(stroke.points);
        let raster;
        if (old && old.size === this.cellSize && old.sketch === stroke.sketch) raster = old.raster;
        else {
          raster = rasterizeStroke(stroke.points, this.cellSize, stroke.sketch);
          rasters?.set(stroke.points, { size:this.cellSize, sketch:stroke.sketch, raster });
        }
        for (const key of raster) cells.add(key);
      }
      // Closing and blocking produce new sets. When a pass is skipped the
      // unmodified source itself is a safe cache entry. Only the detached set
      // below is ever clipped by barriers, paper or ellipses.
      paperInk = cells;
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

      // A merge tests the smoothed ink before gap blocking. Keep that stage
      // alongside the blocked field instead of rasterizing it again.
      const smoothed=cells;
      const blocking=!isBarrierNode(node) && this.blockingMaxGapCells>0 && cells.size>0;
      const stages=blocking && this.liveFields && strokes.length>=32 ? [] : undefined;
      if (options.applyBlocking!==false && blocking) {
        cells = blockCellSet(cells, {
          maxGapCells: this.blockingMaxGapCells,
          passes: BLOCKING_PASSES, stages
        });
      }
      // Empty imported fields may use their saved VDB as a fallback. Do not
      // memoize that fallback: callers can replace it independently of ink.
      if (paperInk.size) {
        this.nodeCellCache.set(cacheKey,{references,cells:options.applyBlocking===false && blocking ? null : cells,smoothed,ink:paperInk,stages});
        cells=new Set(options.applyBlocking===false ? smoothed : cells);
      }
    }

    if (
      !sketch && options.applyBarriers !== false &&
      !isBarrierNode(node) &&
      this.barrierCells.size > 0
    ) {
      subtractCells(cells,this.barrierCells);
    }

    if (
      !sketch && options.applyEllipseClip !== false &&
      !isBarrierNode(node) &&
      cells.size > 0
    ) {
      const point = node.strokes?.length && require('./stroke-selection').visualInk(node.strokes[0]).points[0];
      const candidates = point && this.ellipseFields ? this.ellipseFields.query({minX:point.x,maxX:point.x,minY:point.y,maxY:point.y}) :
        this.liveFields && this._content?.valid(this) && !this._content.byPrimitive.has('ellipse') ? [] : this.nodes;
      for (const ellipseNode of candidates) {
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
      const edgeCell = marginCell(this.canvas);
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
      if (!node.strokes?.some(stroke => stroke.sketch)) subtractCells(field,this.barrierCells);
      if (marginX(this.canvas) !== null) {
        const edgeCell = marginCell(this.canvas);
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
    const included = filter ? this.wetStrokes.filter(stroke => filter(stroke)) : this.wetStrokes;
    const refs = [this.cellSize, this.paddingCells, this.canvas.mode, marginX(this.canvas),
      this.canvas.cellSize, this.barrierCells];
    for (const stroke of included) {
      const cells = this.grid.ownerLookup.get(stroke.id);
      refs.push(stroke.id, stroke.points, cells, cells?.size, isFieldBarrier(stroke), stroke.sketch,
        paperRegion(stroke, this.canvas));
    }
    let previous = this.wetFieldCache;
    if (previous && (previous.count > included.length || !previous.refs.every((v, i) => v === refs[i]))) previous = null;
    if (previous?.count === included.length) return previous.value;
    // A new barrier can cut the existing ink. Otherwise dilation and clipping
    // distribute over the union of old and new cells within each paper region.
    if (previous) for (let i = previous.count; i < included.length; i++) {
      if (isFieldBarrier(included[i])) { previous = null; break; }
    }
    const layers = new Map();
    // Pan can retract a brief pen contact by restoring the previous cache.
    // Share untouched layers and copy the edited layer before extending it.
    const fields = new Map(previous?.fields);
    const barrierCells = previous?.barrierCells || new Set();
    for (let i = previous?.count || 0; i < included.length; i++) {
      const stroke = included[i];
      const layer = !!stroke.sketch;
      if (!layers.has(layer)) layers.set(layer, { content: new Set(), margin: new Set() });
      const target = isFieldBarrier(stroke) ? barrierCells :
        layers.get(layer)[paperRegion(stroke, this.canvas) === "margin" ? "margin" : "content"];
      for (const key of this.grid.ownerLookup.get(stroke.id) || []) {
        target.add(key);
      }
    }
    const cut = cells => {
      subtractCells(cells, this.barrierCells);
      subtractCells(cells, barrierCells);
    };
    const paddingCells = this.getPaddingCells();
    const edgeCell = marginCell(this.canvas);
    for (const [sketch, layer] of layers) for (const cells of [layer.content, layer.margin]) {
      if (!cells.size) continue;
      if (!sketch) cut(cells);
      const field = dilateCellSet(cells, this.getPaddingCells(sketch));
      if (edgeCell !== null) for (const key of field) {
        const inMargin = parseCellKey(key)[0] >= edgeCell;
        if (inMargin !== (cells === layer.margin) && !cells.has(key)) field.delete(key);
      }
      if (!sketch) cut(field);
      const id = `${sketch}:${cells === layer.margin}`;
      const existing = fields.get(id);
      if (existing) {
        const updated = { cells: new Set(existing.cells), boundary: new Set(existing.boundary) };
        extendCellBoundary(updated.cells, updated.boundary, field);
        fields.set(id, updated);
      } else fields.set(id, { cells: field, boundary: extractBoundary(field) });
    }
    // Boundaries from different layers can overlap. Keep them independent
    // until emitting the sorted pairs so an edge hidden in one survives in another.
    const boundary = new Set();
    for (const field of fields.values()) for (const key of field.boundary) boundary.add(key);
    const value = {
      cellSize: this.cellSize,
      paddingCells,
      boundary: cellPairs(boundary),
      barrierBoundary: previous?.value.barrierBoundary || cellPairs(
        extractBoundary(dilateCellSet(barrierCells, paddingCells))
      )
    };
    this.wetFieldCache = { refs, value, count: included.length, fields, barrierCells };
    return value;
  }

  mergeContentNodesByFieldOverlap(options = this.mergeOptions) {
    return drain(this.mergeFieldSteps(options));
  }

  *mergeFieldSteps(options = this.mergeOptions) {
    const contentNodes = this.nodes;
    if (contentNodes.length === 0) {
      return { merged: 0, idMap: new Map(), affectedIds: new Set() };
    }

    // Only ordinary ink participates in proximity/field overlap. A composite
    // field may also own arrows or barriers; their geometry cannot attract ink.
    const mergeNodes = [];
    for (const node of contentNodes) {
      if (mergeNodes.length % 64 === 0) yield;
      const strokes = fieldContentStrokes(node);
      mergeNodes.push(!strokes.length ? null : strokes.length === node.strokes.length ? node : { ...node, strokes, topology: undefined,
        primitive: undefined, barrier: false, bbox: bboxOfStrokes(strokes) });
    }

    const paddingCells = this.getPaddingCells();
    const barrierField = yield* require('./geometry').dilateCellSteps(this.barrierCells, paddingCells);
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
    const layerOwners = [new Map(), new Map()];
    for (let i = 0; i < contentNodes.length; i += 1) {
      yield;
      const node = mergeNodes[i];
      if (!node) continue;
      // A clipped pair moves as one node, but each side attracts only its own ink.
      const mixed = node.strokes.some(stroke => !!stroke.sketch !== !!node.strokes[0].sketch);
      const parts = mixed ? [false, true].map(sketch => {
        const strokes = node.strokes.filter(stroke => !!stroke.sketch === sketch);
        return { ...node, strokes, topology: undefined, bbox: bboxOfStrokes(strokes) };
      }) : [node];
      for (const part of parts) {
        const sketch = !!part.strokes[0].sketch;
        const cellOwner = layerOwners[sketch ? 1 : 0];
        const region = marginX(this.canvas) === null ? null : paperRegion(node, this.canvas);
        const cells = this.computeNodeCells(part, { applyBlocking: false });
        const occupied = occupiedById.get(node.id);
        if (occupied) { for (const key of cells) occupied.add(key); }
        else occupiedById.set(node.id, cells);
        for (const key of dilateCellSet(cells, this.getPaddingCells(sketch))) {
          if (!sketch && barrierField.has(key)) continue;
          // Most padded cells have one owner. Avoid keeping an array and its
          // backing store per cell alive throughout the entire merge pass.
          const regionKey = region === null ? key : `${region}:${key}`;
          const owners = cellOwner.get(regionKey);
          if (owners === undefined) cellOwner.set(regionKey, i);
          else if (typeof owners === 'number') {
            if (owners !== i) {
              union(owners, i);
              cellOwner.set(regionKey, [owners, i]);
            }
          } else {
            for (const owner of owners) if (owner !== i) union(owner, i);
            owners.push(i);
          }
        }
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
      if (i%128===0) yield;
      if (!node) continue;
      const box=range(node.bbox);
      if(!box.every(Number.isSafeInteger)||area(box)>2048){large.push(i);continue;}
      for(let x=box[0];x<=box[2];x++)for(let y=box[1];y<=box[3];y++){
        const key=`${x},${y}`;if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(i);
      }
    }
    for (let i=0;i<contentNodes.length;i++) {
      yield;
      const left=mergeNodes[i];
      if (!left) continue;
      const box=range(left.bbox,radiusX,radiusY),candidates=new Set(large);
      if(!box.every(Number.isSafeInteger)||area(box)>16384)for(let j=i+1;j<contentNodes.length;j++)candidates.add(j);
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

    // Dots can already share a text node and adjacent waves can already be
    // unioned. Attach the whole mark-only component to at most one other
    // field; a mark that joined handwriting must not pull it into a gap.
    let markIndex;
    marks: for (let i = 0; i < contentNodes.length; i++) {
      if (i % 128 === 0) yield;
      if (!mergeNodes[i] || find(i) !== i ||
          !members[i].every(node => node.strokes.every(s => isFieldMark(s, this.cellSize)))) continue;
      markIndex ||= yield* this.contentSteps();
      for (const node of members[i]) for (const stroke of node.strokes) {
        if (stroke.primitive === 'wave') yield* markIndex.spatialSteps();
        const cells = node.strokes.length === 1 ? occupiedById.get(node.id) :
          this.computeNodeCells({ strokes: [stroke], bbox: stroke.bbox }, { applyBlocking: false, wetCluster: true });
        for (const owner of markOwners(this, stroke, cells, node)) {
          if (stroke.primitive === 'wave') {
            const anchor = require('./tools/field-topology').waveTargetStroke(stroke,fieldContentStrokes(owner),this.cellSize,this);
            if (anchor) stroke.waveTargetStrokeId=anchor.id;
          }
          const target = markIndex.position(owner);
          if (find(target) !== i && union(target, i)) continue marks;
        }
      }
    }

    // Resolve a new arrow exactly once, at its tail and against actual ink.
    // A failed search leaves an independent field, including after reload.
    const arrowCandidates=yield* arrowFieldSteps(contentNodes,this.cellSize,this.canvas);
    const arrowTargets = new Map();
    for (const { index, targets } of arrowCandidates) {
      for (const [target, strokeId] of targets) if (union(target, index)) {
        arrowTargets.set(contentNodes[index].strokes[0].id, strokeId);
        break;
      }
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
      yield;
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
      const mergedPadding = this.fieldPadding(strokes);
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
          paddingCells: mergedPadding,
          cells: cellPairs(cells),
          boundary: cellPairs(
            extractBoundary(dilateCellSet(cells, mergedPadding))
          )
        }
      };

      const topology = inheritTopology(group, this.cellSize, this);
      if (topology) {
        for (const part of topology.parts) {
          const target = arrowTargets.get(part.strokeIds[0]);
          if (target !== undefined) {
            part.descriptor.arrowAttachmentResolved = true;
            part.descriptor.arrowTargetStrokeId = target;
          }
        }
        mergedNode.topology = topology;
      }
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

    const {remapMergedFields,retainedNodes}=require('./retained-content');
    remapMergedFields(retainedNodes(this),idMap,affectedIds);

    yield* this.rebuildGridSteps();
    return { merged: replacements.size, idMap, affectedIds };
  }

  createStroke(rawPoints, options = {}) {
    return createStroke(rawPoints, options, false, this.liveFields);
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
    const indexed = this._content?.valid(this);
    this.wetStrokes.push(stroke);
    if (indexed) this._content.add(stroke);
    else this._content = null;
    this.wetIndex.set(stroke.id, stroke);
    this.grid.registerStroke(stroke.id, stroke.points, stroke.sketch);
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
    if (isFieldBarrier(stroke)) this.barrierCounts=null;
    this.invalidateContent({wetOnly:true});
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
    const paddingCells = this.fieldPadding(node.strokes);
    const boundary = extractBoundary(
      this.nodeBoundaryCells(node, cells, paddingCells)
    );

    node.vdb = {
      cellSize: this.cellSize,
      paddingCells,
      cells: cellPairs(cells),
      boundary: cellPairs(boundary)
    };

    const previousCount=this.nodes.length;
    this.nodes.push(node);
    // An ordinary new field cannot change the active enclosure descriptors.
    this.invalidateAppendedFields(this.nodes,previousCount);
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
    this.invalidateContent();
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
    return drain(this.bakeRecordSteps(clusters,options));
  }

  *bakeRecordSteps(clusters, options = {}) {
    const padding = Number.isFinite(options.paddingCells) ? Math.max(0, Math.round(options.paddingCells)) : this.paddingCells;
    const nodes = [];
    const strokes = [];

    for (const cluster of clusters) {
      yield;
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
      const paddingCells = this.fieldPadding(clusterStrokes, padding);
      for (const stroke of clusterStrokes) {
        const cells = this.grid.getOwnerCells(stroke.id);
        if (cells.size > 0) {
          for (const key of cells) {
            occupied.add(key);
          }
        } else {
          for (const key of rasterizeStroke(stroke.points, this.cellSize, stroke.sketch)) {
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
    return drain(this.applyBakeSteps(record));
  }

  *applyBakeSteps(record) {
    if (!record) {
      return;
    }
    for (const stroke of record.strokes) {
      yield;
      this.removeWetStroke(stroke.id,{preserveHighlights:true});
    }
    this.batchingBarriers=true;
    try{for (const node of record.nodes){yield;this.addNode(node);}}
    finally{this.batchingBarriers=false;}
    if(record.nodes.some(isBarrierNode))yield* this.rebuildGridSteps();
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

  invalidateContent({wetOnly = false,keepFields = false} = {}) {
    require('./field-revisions').invalidateFields(this);
    this.wetComponents = null;
    this.lastContactSnapshot = null;
    this._content = null;
    if (!wetOnly) {
      this.barrierCounts = null;
      this._ellipseGroups = null;
      this.wetClusterCache = null;
      if (!keepFields) {
        this.ellipseFields = null;
        this.ellipseRefs = null;
      }
    }
  }

  // Only for a proven, identical saved prefix. The wet packet has moved to
  // the end of the saved order. Its new groups can wake sleeping enclosures.
  invalidateAppendedFields(previous,offset) {
    const added=this.nodes.slice(offset), cache=this._ellipseGroups;
    const simple=this.canUpdateFields(added) && added.every(n=>!n.topology && n.strokes.length &&
      n.strokes.every(s=>!s.sketch && s.points.length && !s.ellipse));
    if (!simple || cache && cache.nodes!==previous) {
      this.invalidateContent({keepFields:added.every(n=>n.primitive!=='ellipse')});
      return;
    }
    this.invalidateContent({wetOnly:true});
    if (!cache) return;
    cache.nodes=this.nodes;
    if (!added.length) return;
    const groups=this.getEllipseContentGroups([],added);
    drain(cache.saved.populate(groups));
    cache.saved.wake(groups);
  }

  // Publish only after the entire worker packet passed the revision checks.
  // Ellipse geometry changes require a new clipping index, but ordinary fits
  // (including a new line barrier) can keep all unrelated enclosure groups.
  replaceRecognizedFields(previous,next,counts) {
    const index=this._content,cache=this._ellipseGroups;
    this.wetComponents=this.wetFieldCache=this.lastContactSnapshot=null;
    index.replaceFields(this.nodes,previous,next);
    for(const node of previous)this.nodeIndex.delete(node.id);
    for(const node of next)this.nodeIndex.set(node.id,node);
    if(counts && this.barrierCounts){
      for(const [cell,n] of counts)if(n)this.barrierCounts.set(cell,n);else this.barrierCounts.delete(cell);
    }else this.barrierCounts=null;
    if(!cache)return;
    const {saved,mixed,boxes}=cache;
    for(const node of previous){
      const group=saved.byFirst.get(node.strokes.find(s=>!s.sketch));
      if(group)saved.remove(group);
      if(boxes.has(node)){mixed.remove(node);boxes.delete(node);}
    }
    cache.nodes=this.nodes;
    const groups=this.getEllipseContentGroups([],next);
    drain(saved.populate(groups));
    for(const node of next){
      if(!node.strokes.some(s=>s.points.length))cache.local=false;
      if(!node.strokes.some(s=>s.sketch) || !node.topology && node.strokes.every(s=>s.sketch))continue;
      const cells=this.computeNodeCells(node,{applyBarriers:false,applyEllipseClip:false});
      boxes.set(node,require('./content-index').groupBounds({strokes:node.strokes,vdb:{cellSize:this.cellSize,cells:cellPairs(cells)}}));
      mixed.add(node);
    }
    for(const group of saved.rank.keys())saved.rank.set(group,index.offsets.get(index.owner.get(group.strokes[0])));
    saved.nextOrder=this.nodes.length;
    saved.wake(groups);
  }

  get content() {
    if (!this._content?.valid(this)) drain(this.contentSteps());
    return this._content;
  }

  *contentSteps() {
    if (!this._content?.valid(this)) {
      this._content = yield* require('./content-index').ContentIndex.build(this.wetStrokes,this.nodes);
    }
    return this._content;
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

  ellipseGroups(strokes = this.wetStrokes) {
    return drain(this.ellipseGroupSteps(strokes));
  }

  *ellipseGroupSteps(strokes = this.wetStrokes) {
    const { EllipseGroups, groupBounds } = require('./content-index');
    if (this._ellipseGroups?.nodes !== this.nodes) {
      const groups=yield* this.ellipseContentSteps([],this.nodes);
      const saved=yield* EllipseGroups.build(groups);
      // Coverage omits sketches. A mixed field still needs its complete raw
      // envelope for barrier and topology changes, including bridge cells.
      const boxes=new Map();
      let local=true;
      for (const node of this.nodes) {
        if (!node.strokes.some(s=>s.points.length)) local=false;
        if (!node.strokes.some(s=>s.sketch) || !node.topology && node.strokes.every(s=>s.sketch)) continue;
        yield;
        const cells=this.computeNodeCells(node,{applyBarriers:false,applyEllipseClip:false});
        boxes.set(node,groupBounds({strokes:node.strokes,vdb:{cellSize:this.cellSize,cells:cellPairs(cells)}}));
      }
      const mixed=new (require('./stroke-selection').StrokeSpatialIndex)([],128,node=>boxes.get(node));
      let count=0;
      for (const node of boxes.keys()) { mixed.add(node); if (++count%64===0) yield; }
      this._ellipseGroups = {nodes:this.nodes,saved,mixed,boxes,local};
    }
    const wet = yield* EllipseGroups.build(yield* this.ellipseContentSteps(strokes,[]));
    return { saved:this._ellipseGroups.saved, wet };
  }

  getEllipseContentGroups(wetStrokes = this.wetStrokes, nodes = this.nodes) {
    return drain(this.ellipseContentSteps(wetStrokes,nodes));
  }

  // Unclipped cells are independent of other fields, including barriers and
  // other enclosures. Retain only the pairs, never a mutable group or its
  // settled state. A changed membership must always build a new spatial entry.
  enclosureCells(node, strokes) {
    const whole = strokes.length === node.strokes.length;
    const growth=whole && !node.topology && marginX(this.canvas)===null && this.growingCells?.get(node);
    if(growth && growth.vdb===node.vdb && growth.strokes===node.strokes && growth.cellSize===this.cellSize &&
       growth.radius===this.smoothingCells && growth.gap===this.blockingMaxGapCells){
      // The final blocking pass precedes barrier and ellipse cuts. The
      // displayed set is a subset, so equal size proves identical coverage.
      const raw=growth.passes.at(-1)?.cells || growth.smooth;
      return raw.size===node.vdb.cells.length ? node.vdb.cells : cellPairs(raw);
    }
    const source = whole ? node : {strokes};
    const refs = [this.cellSize, this.smoothingCells, this.blockingMaxGapCells,
      this.canvas.mode, marginX(this.canvas), this.canvas.cellSize, whole,
      source.topology, source.bbox, isBarrierNode(source)];
    for (const stroke of strokes) refs.push(stroke.id,stroke.points,stroke.sketch);
    const cached = this.enclosureCellCache.get(node);
    if (cached && cached.refs.length===refs.length && refs.every((x,i)=>x===cached.refs[i])) return cached.cells;
    const raw = this.computeNodeCells(source,{applyBarriers:false,applyEllipseClip:false});
    // Most uncut fields have exactly the same raw and displayed coverage.
    // Share only canonical pairs produced by the grid, never an imported VDB.
    const field = whole && this.nodeFieldCache.get(node);
    const cells = field && field.vdb===node.vdb && field.cells.size===raw.size &&
      field.vdb.cells.length===raw.size && field.vdb.cells.every(([x,y])=>raw.has(`${x},${y}`))
      ? field.vdb.cells : cellPairs(raw);
    // Empty imported fields can depend on a separately replaced VDB.
    if (strokes.every(s=>s.points.length)) this.enclosureCellCache.set(node,{refs,cells});
    return cells;
  }

  *ellipseContentSteps(wetStrokes,nodes) {
    const groups = [];
    const addGroup = (strokes, node = { strokes }) => {
      if (strokes.length === 0) return;
      // Coverage must be measured before ellipse clipping or barrier cuts;
      // otherwise a previous preview can make a partly enclosed VDB look full.
      const first = strokes[0];
      const cached = !node.id && this.wetClusterCache?.get(first);
      if (cached && cached.refs.length===strokes.length && strokes.every((s,i)=>{
        const old=cached.refs[i]; return old.stroke===s && old.points===s.points && old.barrier===s.barrier && old.primitive===s.primitive && old.sketch===s.sketch;
      })) { groups.push(cached.group); return; }
      const cells = this.computeNodeCells(node, {
        wetCluster: true,
        applyBarriers: false,
        applyEllipseClip: false
      });
      const group = {
        strokes,
        vdb: { cellSize: this.cellSize, cells: cellPairs(cells) }
      };
      groups.push(group);
      if (!node.id) {
        this.wetClusterCache ||= new WeakMap();
        this.wetClusterCache.set(first,{refs:strokes.map(s=>({stroke:s,points:s.points,barrier:s.barrier,primitive:s.primitive,sketch:s.sketch})),group});
      }
    };
    for (const node of nodes) {
      yield;
      const strokes = node.strokes.filter(stroke => !stroke.sketch);
      if (strokes.length) groups.push({strokes,vdb:{cellSize:this.cellSize,cells:this.enclosureCells(node,strokes)}});
    }
    const wetContent = wetStrokes.filter(stroke => !stroke.sketch && isFieldContent(stroke));
    const clusters = yield* clusterSteps(wetContent, {
      appendCache: wetStrokes === this.wetStrokes ? (this.wetComponents ||= {}) : null,
      xRadiusFast: this.mergeOptions.bridgeXRadiusPx,
      xRadiusSlow: this.mergeOptions.bridgeXRadiusSlowPx,
      yRadius: this.mergeOptions.bridgeYRadiusPx,
      fastTimeGapMs: this.mergeOptions.bridgeTimeGapMs,
      cellSize: this.cellSize,
      canvas: this.canvas,
      grid: this.grid
    });
    for (const strokes of clusters) {yield;addGroup(strokes);}
    for (const stroke of wetStrokes) {
      if (!isFieldContent(stroke)) addGroup([stroke]);
    }
    return groups;
  }

  normalizeNode(raw, deferGrid = false, owned = false, immutable = owned) {
    if (!raw || typeof raw !== "object") {
      return null;
    }
    const strokes = [];
    if (Array.isArray(raw.strokes)) {
      for (const rawStroke of raw.strokes) {
        const stroke = normalizeStroke(rawStroke,owned,immutable);
        if (stroke) {
          strokes.push(stroke);
        }
      }
    }

    const id = typeof raw.id === "string" && raw.id ? raw.id : createId("node");
    const bbox = isValidBBox(raw.bbox) ? raw.bbox : bboxOfStrokes(strokes);
    const paddingCells = this.fieldPadding(strokes);

    const cells = deferGrid && strokes.some(s=>s.points.length) ? new Set() : this.computeNodeCells({ strokes, vdb: raw.vdb });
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
      version: this.webLinks.length ? 7 : this.publishedVersion,
      fieldProfile: this.fieldProfile,
      canvasModeStored: this.canvasModeStored,
      ...((this.wetStrokes.length || this.liveFields && this.content.pending.size) && this.recognitionProfile ? {recognitionProfile:this.recognitionProfile} : {}),
      ...(this.captureInk ? { captureInk: true } : {}),
      canvas: { ...this.canvas, height: Math.round(this.canvasHeight) },
      wetStrokes: this.wetStrokes,
      nodes: this.nodes,
      ...(this.separations.length ? { separations: this.separations } : {}),
      ...(this.strokeLinks.length ? { strokeLinks: this.strokeLinks } : {}),
      ...(this.fileLinks.length ? { fileLinks: this.fileLinks } : {}),
      ...(this.webLinks.length ? { webLinks: this.webLinks } : {}),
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

  *serializeSteps(blocks, data = this.serializationData(), exact=false) {
    return yield* require('./serialization').serializeSteps(data,blocks,exact);
  }

  needsCooperativeSave() {
    let size=0;
    const dense = stroke => (size+=stroke.points.length+(stroke.inkDynamics?.factors?.length || 0))>4096;
    return this.nodes.length>128 || this.contentReserves.length>0 || this.wetStrokes.some(dense) ||
      this.nodes.some(node=>node.strokes.some(dense)) ||
      this.highlights.some(mark=>(size+=mark.points.length+mark.fragments.length)>4096);
  }

  static fromJSON(raw, options = {}) {
    return drain(this.readSteps(raw,options));
  }

  static *readSteps(raw, options = {}) {
    let document = new GraphiteDocument(options);
    const verified=raw?.verifiedGraphiteTree;
    if(verified?.[require('./storage/primitives').PARTIAL])throw Error(tr("Неполная геометрия Graphite", "Some stroke data is missing from this drawing."));
    if (!verified && (typeof raw !== "string" || raw.trim() === "")) {
      return document;
    }

    const deferred = options.sliced ? new Map() : null;
    const invalidJSON = cause => new Error(tr("Повреждённый JSON Graphite: исходный файл не изменён", "This Graphite JSON file is damaged. The original file is intact."), { cause });
    let data;
    try {
      data = verified || (deferred ? yield* require('./serialization').parseSteps(raw, undefined, deferred) : JSON.parse(raw));
    } catch (error) {
      throw invalidJSON(error);
    }

    // The storage session retains the verified tree. Normalize into our own
    // arrays, then seal those samples just like the JSON reader. History and
    // the four spacing directions can all share the same immutable points.
    if (Array.isArray(data)) {
      document = new GraphiteDocument(options.legacyFieldDefaults || options);
      for (const rawStroke of data) {
        yield;
        const stroke = normalizeStroke(rawStroke,!verified,true);
        if (stroke) {
          document.addWetStroke(stroke);
        }
      }
      return document;
    }

    if (!data || typeof data !== "object") {
      throw new Error(tr("Некорректный документ Graphite", "Invalid Graphite drawing"));
    }
    if ((data.format && data.format !== DOCUMENT_FORMAT) || (data.version != null && data.version > DOCUMENT_VERSION))
      throw new Error(tr("Эта версия документа Graphite пока не поддерживается", "This version of Graphite can’t open that drawing yet."));

    const legacy = options.legacyFieldDefaults || options;
    const profile = data.version >= 6 ? readFieldProfile(data.fieldProfile)
      : data.fieldProfile ? readFieldProfile(data.fieldProfile) : fieldProfile(legacy);
    if (data.version >= 6 && (!Number.isFinite(data.canvas?.cellSize) || data.canvas.cellSize < 4 || data.canvas.cellSize > 128))
      throw new Error(tr("Некорректный размер клетки Graphite; исходный файл не изменён", "Invalid grid cell size. The original file is intact."));
    document = new GraphiteDocument({ ...legacy, ...profile,
      cellSize: Number.isFinite(data.canvas?.cellSize) && data.canvas.cellSize >= 4 && data.canvas.cellSize <= 128 ? data.canvas.cellSize : legacy.cellSize });
    if (data.recognitionProfile && typeof data.recognitionProfile === "object") {
      document.recognitionProfile = require("./recognition-options").normalizeRecognition(data.recognitionProfile);
      if (data.recognitionProfile.symbols) document.recognitionProfile.symbols = {...data.recognitionProfile.symbols,...require("./symbol-templates").migrateSymbolSettings(data.recognitionProfile.symbols,true)};
      freezeSettings(document.recognitionProfile);
    }
    const known = new Set(["format", "version", "fieldProfile", "recognitionProfile", "captureInk", "canvasModeStored", "canvas", "wetStrokes", "nodes", "strokes", "separations", "strokeLinks", "fileLinks", "strokeTags", "strokeWidthModifiers", "strokeColorGroups", "flashcards", "markdownEmbeds", "contentReserves", "highlightLayer", "highlights"]);
    if (data.version === 7) {
      known.add('webLinks');
      document.publishedVersion = 7;
      if (Object.hasOwn(data,'webLinks')) document.webLinks = cloneValue(data.webLinks);
    }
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

    const wetList = deferred?.get('wetStrokes') ?? (Array.isArray(data.wetStrokes) ? data.wetStrokes : []);
    const nodeList = deferred?.get('nodes') ?? (Array.isArray(data.nodes) ? data.nodes : []);
    function* records(key, list) {
      if (!deferred?.has(key)) return yield* list;
      for (const text of list) {
        let record;
        try { record = JSON.parse(text); } catch (error) { throw invalidJSON(error); }
        yield record;
      }
    }
    for (const rawStroke of records('wetStrokes',wetList)) {
      yield;
      const stroke = normalizeStroke(rawStroke,!verified,true);
      if (stroke) {
        document.addWetStroke(stroke);
      }
    }
    for (const rawNode of records('nodes',nodeList)) {
      yield;
      const node = document.normalizeNode(rawNode,true,!verified,true);
      if (!node || document.nodeIndex.has(node.id)) continue;
      if (document.wetIndex.has(node.id)) node.id = createId('node');
      document.nodes.push(node);
      document.nodeIndex.set(node.id,node);
    }
    // Engine.load performs this after checkbox recovery. Direct callers of
    // fromJSON still receive a complete grid, including composite barriers.
    if (nodeList.length && !options.deferGrid) yield* document.rebuildGridSteps();

    if (wetList.length === 0 && nodeList.length === 0 && Array.isArray(data.strokes)) {
      for (const rawStroke of data.strokes) {
        yield;
        const stroke = normalizeStroke(rawStroke,!verified,true);
        if (stroke) {
          document.addWetStroke(stroke);
        }
      }
    }

    if (data.version === 7 && Object.hasOwn(data,'webLinks')) {
      require('./web-links').validateWebLinks(document.webLinks,require('./retained-content').retainedStrokes(document));
    }
    yield* require('./stroke-links').pruneLinkSteps(document);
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
