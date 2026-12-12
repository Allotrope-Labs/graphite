const { GraphiteDocument } = require("./document");
const { CompilePipeline } = require("./pipeline");
const { HistoryStack } = require("./history");
const {
  ellipseContainsPoint,
  expandEllipseToStrokes,
  extractPrimitives
} = require("./primitives");
const { computeBBox, createId } = require("./geometry");
const { snapPrimitiveStroke } = require("./snapping");
const { findEraseTargets, findHighlightEraseTargets, previewEraseRegions } = require("./erase-gesture");
const { Highlights } = require("./highlights");
const { recognizeArrow, ARROW_GAP_MS } = require("./arrows");
const { normalizeCanvas, magnetizeStroke } = require("./paper");
const { SymbolMatcher, recognizeSymbolStrokes, symbolReplacement } = require("./symbols");
const { numericRetracing } = require("./ink-guard");
const { FieldTools } = require("./tools");
const { writingContext, markWriting, uncertainPrimitive } = require("./writing-flow");
const { inheritWaveColor } = require("./alternative-targets");
const { StrokeLinks, pruneStrokeLinks } = require("./stroke-links");
const { FileLinks } = require("./file-links");
const { StrokeTags } = require("./stroke-tags");
const { StrokeWidthModifiers } = require("./stroke-width-modifiers");
const { Flashcards } = require("./flashcards");
const { StrokeColorGroups } = require("./stroke-color-groups");
const { MarkdownEmbeds } = require("./markdown-embeds");
const { ContentReserves } = require("./content-reserves");
const { setRectangleCallout } = require("./callouts");
const { originIds, canCombineSources } = require("./stroke-identity");
const { sameInkKind } = require("./comment-ink");
const { isFieldBarrier } = require("./field-policy");
const { normalizeFieldState, installFieldState, documentFieldState } = require("./field-profile");
const { normalizeRecognition, RECOGNITION_DEFAULTS } = require("./recognition-options");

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
  constructor(options = {}, { symbolMatcher } = {}) {
    this.options = {
      ...ENGINE_DEFAULTS,
      ...RECOGNITION_DEFAULTS,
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
    this.rejectedFormattingIds = new Set();
    this.recognitionRevision = 0;
    this.legacyFieldDefaults = normalizeFieldState(options.legacyFieldDefaults || this.options);
    this.document = new GraphiteDocument(this.options);
    this.document.mergeOptions = this.getMergeOptions();
    this.primitiveCache = new WeakMap();
    this.symbolMatcher = options.symbols?.enabled && options.symbols.mode !== "off" && this.options.automaticFormatting !== false
      ? symbolMatcher || new SymbolMatcher(options.symbols) : null;
    if(this.symbolMatcher){this.preparedSymbolMatcher=this.symbolMatcher;this.preparedSymbolSettings=options.symbols;this.preparedSymbolKey=JSON.stringify({...options.symbols,enabled:undefined,mode:undefined});}
    this.symbolSuggestions = [];
    this.pipeline = this.createPipeline();
    this.recentGestureStrokes = [];
    this.tools = new FieldTools(this);
    this.links = new StrokeLinks(this);
    this.files = new FileLinks(this);
    this.tags = new StrokeTags(this);
    this.widths = new StrokeWidthModifiers(this);
    this.flashcards = new Flashcards(this);
    this.colors = new StrokeColorGroups(this);
    this.embeds = new MarkdownEmbeds(this);
    this.reserves = new ContentReserves(this);
    this.highlights = new Highlights(this);
  }

  getMergeOptions() {
    return {
      lineTolerancePx: this.options.lineTolerancePx,
      bridgeXRadiusPx: this.options.clusterXRadiusFast,
      bridgeXRadiusSlowPx: this.options.clusterXRadiusSlow,
      bridgeYRadiusPx: this.options.clusterYRadius,
      bridgeTimeGapMs: this.options.fastTimeGapMs
    };
  }

  createPipeline() {
    return new CompilePipeline({
      document: this.document,
      primitiveCache: this.primitiveCache,
      prepareSymbols: () => { this.protectWriting(); this.resolvePendingPrimitives(); const changed = this.prepareSymbolStrokes({ final: true });
        this.adaptEllipses(); return changed; },
      deferStroke: stroke => this.deferredBulletIds?.has(stroke.id),
      rawSymbolStrokeIds: () => new Set(this.getSymbolSuggestions().flatMap(item => item.strokeIds)),
      options: { ...this.options, canvas: this.document.canvas }
    });
  }

  configure(options = {}) {
    const previousLineSensitivity = this.options.lineSensitivity;
    this.primitiveCache = new WeakMap();
    if (Object.prototype.hasOwnProperty.call(options, "symbols")) {
      this.options.symbols = options.symbols;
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
    Object.assign(this.options,normalizeRecognition({...this.options,...options}));
    this.refreshSymbolMatcher();
    this.document.fieldProfile = require("./field-profile").fieldProfile(this.options);
    if (this.document.wetStrokes.length) this.document.recognitionProfile = this.recognitionSnapshot();
    this.pendingRecognition = null;
    this.recognitionRevision++;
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
    const desired = this.pendingRecognition || this.recognitionSnapshot();
    const document = GraphiteDocument.fromJSON(raw, {
      ...documentFieldState(this.document), legacyFieldDefaults: this.legacyFieldDefaults
    });
    this.symbolSuggestions = [];
    this.primitiveCache = new WeakMap();
    this.recentGestureStrokes = [];
    this.document = document;
    this.rejectedFormattingIds.clear();
    this.recognitionBusy = false; this.pendingRecognition = null;
    if (this.document.captureInk) this.enableInkCapture();
    if (document.recognitionProfile && document.wetStrokes.length) {
      this.pendingRecognition = desired;
      Object.assign(this.options,document.recognitionProfile);
    } else Object.assign(this.options,desired);
    this.applyRecognitionModes(desired);
    this.refreshSymbolMatcher(); this.recognitionRevision++;
    if (!document.captureInk && desired.automaticFormatting !== false && desired.recognizeRectangles !== false) {
      const checkboxOptions = { ...this.options, cellSize:document.cellSize };
      for (const stroke of document.getContentStrokes()) {
        if (stroke.primitive) continue;
        const checkbox = require("./checkboxes").fitCheckbox(stroke,checkboxOptions);
        if (checkbox) Object.assign(stroke,checkbox);
      }
      for (const node of document.nodes) if (node.strokes.some(stroke=>stroke.primitive==="checkbox")) {
        node.bbox = computeBBox(node.strokes.flatMap(stroke=>stroke.points));
      }
    }
    this.syncFieldOptions();
    this.document.rebuildIndexesAndGrid();
    this.document.mergeContentNodesByFieldOverlap();
    this.pipeline = this.createPipeline();
    this.history.clear();
    return {
      canvasHeight: this.document.canvasHeight,
      canvas: this.document.canvas,
      canvasModeStored: this.document.canvasModeStored,
      wetStrokes: this.document.wetStrokes.length,
      nodes: this.document.nodes.length,
      highlights: this.document.highlights.length
    };
  }

  enableInkCapture() {
    this.document.captureInk = true;
    for (const stroke of this.getContentStrokes()) if (!stroke.primitive) stroke.preserveInk = true;
  }

  syncFieldOptions() {
    Object.assign(this.options,documentFieldState(this.document));
    this.document.mergeOptions = this.getMergeOptions();
    this.primitiveCache = new WeakMap();
    this.pipeline = this.createPipeline();
  }

  configureRecognition(partial) {
    const base = this.pendingRecognition || { ...normalizeRecognition(this.options), symbols:this.options.symbols };
    const next = { ...normalizeRecognition({ ...base, ...partial }), symbols: Object.hasOwn(partial,"symbols") ? partial.symbols : base.symbols };
    const sameSymbols=next.symbols===base.symbols||JSON.stringify(next.symbols)===JSON.stringify(base.symbols);
    if (sameSymbols&&Object.keys(normalizeRecognition(next)).every(key=>next[key]===base[key])) return false;
    // Wet ink belongs to one immutable multi-stroke recognition packet.
    this.pendingRecognition = { ...next,symbols:sameSymbols?base.symbols:require("./document").cloneRecognition(next.symbols) };
    this.applyPendingRecognition();
    return true;
  }

  recognitionSnapshot() {
    return require("./document").cloneRecognition({ ...normalizeRecognition(this.options), symbols:this.options.symbols });
  }

  refreshSymbolMatcher() {
    const settings=this.options.symbols;
    if(settings?.enabled&&settings.mode!=="off"&&this.options.automaticFormatting!==false){
      if(this.preparedSymbolSettings!==settings){
        const key=JSON.stringify({...settings,enabled:undefined,mode:undefined});
        if(!this.preparedSymbolMatcher||this.preparedSymbolKey!==key){this.preparedSymbolMatcher=new SymbolMatcher(settings);this.preparedSymbolKey=key;}
        this.preparedSymbolSettings=settings;
      }
      this.symbolMatcher=this.preparedSymbolMatcher;
    }else this.symbolMatcher=null;
    this.symbolSuggestions = [];
  }

  beginRecognitionBatch() {
    this.applyPendingRecognition();
    this.recognitionBusy = true;
    if (!this.document.wetStrokes.length) this.document.recognitionProfile = this.recognitionSnapshot();
  }

  endRecognitionBatch() {
    this.recognitionBusy = false;
    return this.applyPendingRecognition();
  }

  restoreRecognition() {
    const desired = this.pendingRecognition || this.recognitionSnapshot();
    if (this.document.wetStrokes.length && this.document.recognitionProfile) {
      this.pendingRecognition = desired;
      Object.assign(this.options,this.document.recognitionProfile);
      this.applyRecognitionModes(desired);
    } else { this.pendingRecognition = desired; this.applyPendingRecognition(); }
    this.refreshSymbolMatcher(); this.recognitionRevision++;
  }

  applyPendingRecognition() {
    if (!this.pendingRecognition || this.recognitionBusy || this.recognitionReplay) return false;
    this.applyRecognitionModes(this.pendingRecognition);
    if (this.document.wetStrokes.length) return false;
    const next = this.pendingRecognition; this.pendingRecognition = null;
    Object.assign(this.options,next);
    this.refreshSymbolMatcher(); this.recognitionRevision++;
    this.primitiveCache = new WeakMap(); this.recentGestureStrokes = [];
    this.pipeline = this.createPipeline(); return true;
  }

  applyRecognitionModes(desired) {
    const symbols=this.options.symbols,next=desired.symbols;
    const changed=this.options.automaticFormatting!==desired.automaticFormatting||
      symbols?.mode!==next?.mode||symbols?.enabled!==next?.enabled;
    if(!changed)return false;
    this.options.automaticFormatting=desired.automaticFormatting;
    if(next)this.options.symbols={...symbols,mode:next.mode,enabled:next.enabled};
    if(this.document.wetStrokes.length&&this.document.recognitionProfile)this.document.recognitionProfile={
      ...this.document.recognitionProfile,automaticFormatting:this.options.automaticFormatting,symbols:this.options.symbols};
    this.refreshSymbolMatcher();this.recognitionRevision++;
    this.primitiveCache=new WeakMap();this.recentGestureStrokes=[];this.pipeline=this.createPipeline();
    return true;
  }

  rebuildFields(raw) {
    const next = normalizeFieldState(raw), current = documentFieldState(this.document);
    if (JSON.stringify(next) === JSON.stringify(current)) return false;
    const before = this.document.captureHistoryState();
    try {
      installFieldState(this.document,next,{rebuild:true});
      this.document.mergeContentNodesByFieldOverlap();
      this.syncFieldOptions();
      this.history.record({label:"field-profile",before,after:this.document.captureHistoryState()});
      return true;
    } catch (error) { this.document.restoreState(before); this.syncFieldOptions(); throw error; }
  }

  preparePrimitiveStrokes(options = {}) {
    return require("./cooperative").drain(this.preparePrimitiveSteps(options));
  }

  *preparePrimitiveSteps(options = {}) {
    let changed = yield* this.protectWritingSteps();
    changed += yield* this.resolvePendingSteps(options);
    // The 350 ms pass resolves only held candidates, never unrelated lines
    // whose ordinary preview still belongs to the 650 ms timer.
    if(options.writingOnly){
      if(changed)this.document.rebuildIndexesAndGrid();
      this.lastSymbolChange=0;
      return changed;
    }
    // Prime one stroke at a time. The final aggregate extraction hits this cache.
    for(const stroke of this.document.wetStrokes){this.warmPrimitiveCache(stroke);yield;}
    changed += options.symbols === false ? (this.lastSymbolChange = 0) : yield* this.prepareSymbolSteps(options);
    const primitive = extractPrimitives(this.document.wetStrokes,
      { ...this.options, canvas: this.document.canvas,
        rawStrokeIds: new Set(this.getSymbolSuggestions().flatMap(item => item.strokeIds)) }, this.primitiveCache);
    for (const item of primitive.lines.concat(primitive.shapes)) {
      const stroke = this.document.getWetStroke(item.stroke.id);
      if (stroke === item.stroke) continue;
      if (this.symbolMatcher?.reservesPrimitive(stroke, item.stroke.primitive, this.document.cellSize)) continue;
      Object.assign(stroke, item.stroke);
      changed += 1;
    }
    const strokes = this.getContentStrokes();
    for (const stroke of strokes) if (inheritWaveColor(stroke, { strokes, cellSize: this.document.cellSize })) {
      this.primitiveCache.delete(stroke);
      changed += 1;
    }
    changed += this.adaptEllipses();
    if (changed > 0) this.document.rebuildIndexesAndGrid();
    return changed;
  }

  adaptEllipses() {
    if (this.document.captureInk) return 0;
    const ellipses = this.document.getContentStrokes().filter(stroke =>
      stroke.primitive === "ellipse" && stroke.ellipse && !stroke.preserveInk && !stroke.manualTransform);
    if (!ellipses.length) return 0;
    const groups = this.document.getEllipseContentGroups();
    const contentStrokes = groups.flatMap(group => group.strokes);
    let changed = 0;
    for (const stroke of ellipses) {
      stroke.ellipseBase = stroke.ellipseBase || { ...stroke.ellipse };
      const expanded = expandEllipseToStrokes(stroke.ellipse,
        contentStrokes.filter((item) => item.id !== stroke.id), {
        baseEllipse: stroke.ellipseBase,
        ellipseId: stroke.id,
        enclosurePoints: stroke.originalStrokes?.[0]?.points,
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
        if (this.lastStrokeChange) this.lastStrokeChange.nodesChanged = true;
      }
      changed += 1;
    }
    if (changed > 0) {
      this.document.rebuildIndexesAndGrid();
    }
    return changed;
  }

  protectWriting() {
    return require("./cooperative").drain(this.protectWritingSteps());
  }

  *protectWritingSteps() {
    const content=this.getContentStrokes();
    let changed=0;
    for(const stroke of this.document.wetStrokes){
      yield;
      if(stroke.primitive||stroke.preserveInk||stroke.writingText)continue;
      const context=writingContext(stroke,content,{...this.options,canvas:this.document.canvas,
        symbolPair:(a,b)=>this.symbolMatcher?.isSymbolPair(a,b)});
      if(context.text)changed+=markWriting([stroke,...context.peers]);
    }
    if(changed){
      const writingIds=new Set(content.filter(stroke=>stroke.writingText).map(stroke=>stroke.id));
      this.recentGestureStrokes=this.recentGestureStrokes.filter(stroke=>!writingIds.has(stroke.id));
    }
    return changed;
  }

  resolvePendingPrimitives(options = {}) {
    return require("./cooperative").drain(this.resolvePendingSteps(options));
  }

  *resolvePendingSteps(options = {}) {
    const pending = this.document.wetStrokes.filter(stroke=>stroke.pendingPrimitive && !stroke.primitive && !stroke.writingText&&
      (!options.writingOnly||stroke.writingPending))
      .sort((a,b)=>a.createdAt-b.createdAt);
    if (!pending.length) return 0;
    for (const stroke of pending) this.document.removeWetStroke(stroke.id,{preserveHighlights:true});
    this.recognitionReplay = true;
    try { for (const stroke of pending) {
      yield;
      const result=this.addStroke(stroke.points, {
        ...stroke,resolvePrimitives:true,resolveWriting:true,recordHistory:false,skipErase:true,deferLinkPruning:true
      });
      if(options.writingOnly&&result&&!result.primitive&&!result.writingText){
        const primitive=extractPrimitives([result],{...this.options,canvas:this.document.canvas});
        const fitted=primitive.shapes[0];
        if(fitted&&!this.symbolMatcher?.reservesPrimitive(result,fitted.stroke.primitive,this.document.cellSize))
          Object.assign(result,fitted.stroke);
      }
      // Replaying raw ink must preserve its immutable point-array identity.
      if (result && !result.primitive) { result.points=stroke.points;result.bbox=stroke.bbox; }
    }
    } finally { this.recognitionReplay = false; }
    this.document.rebuildIndexesAndGrid();
    pruneStrokeLinks(this.document);
    this.highlights.reconcile();
    return pending.length;
  }

  warmPrimitiveCache(stroke) {
    extractPrimitives([stroke], { ...this.options, canvas: this.document.canvas }, this.primitiveCache);
  }

  prepareSymbolStrokes(options = {}) {
    return require("./cooperative").drain(this.prepareSymbolSteps(options));
  }

  *prepareSymbolSteps(options = {}) {
    this.deferredBulletIds = new Set();
    if (!this.symbolMatcher || this.document.captureInk) {
      this.symbolSuggestions = [];
      return (this.lastSymbolChange = 0);
    }
    const primitive = extractPrimitives(this.document.wetStrokes,
      { ...this.options, canvas: this.document.canvas }, this.primitiveCache);
    const protectedStrokeIds = new Set(primitive.lines.concat(primitive.shapes)
      .filter(item => !this.symbolMatcher.reservesPrimitive(
        this.document.getWetStroke(item.stroke.id), item.stroke.primitive, this.document.cellSize))
      .map(item => item.stroke.id));
    const wetIds = new Set(this.document.wetStrokes.map(stroke => stroke.id));
    const retained = this.getSymbolSuggestions().filter(item => item.strokeIds.every(id => !wetIds.has(id)));
    const suggestions = [];
    this.lastSymbolChange = yield* require("./symbols").recognizeSymbolSteps(this.document, this.symbolMatcher,
      { ...options, proposeOnly:options.proposeOnly ?? this.options.symbols?.mode === "suggest",
        protectedStrokeIds, deferredBulletIds: this.deferredBulletIds, suggestions });
    this.setSymbolSuggestions(retained.concat(suggestions));
    return this.lastSymbolChange;
  }

  setSymbolSuggestions(suggestions) {
    if (!suggestions.length) { this.symbolSuggestions = []; return; }
    const strokes = new Map(this.getContentStrokes().map(stroke => [stroke.id, stroke]));
    this.symbolSuggestions = suggestions.map(item => ({ ...item,
      points: item.strokeIds.map(id => strokes.get(id)?.points) }));
  }

  getSymbolSuggestions() {
    if (!this.symbolMatcher || this.document.captureInk || !this.symbolSuggestions.length) return [];
    const strokes = new Map(this.getContentStrokes().map(stroke => [stroke.id, stroke]));
    return this.symbolSuggestions.filter(item => item.strokeIds.every((id, index) => {
      const stroke = strokes.get(id);
      return stroke && !stroke.primitive && !stroke.preserveInk && stroke.points === item.points[index];
    }));
  }

  acceptSymbolSuggestion(suggestion) {
    // Never confirm an old result after ink, settings, undo or a worker changed.
    if (!this.getSymbolSuggestions().includes(suggestion)) return false;
    const byId = new Map(this.getContentStrokes().map(stroke => [stroke.id, stroke]));
    const strokes = suggestion.strokeIds.map(id => byId.get(id));
    const candidates = [];
    // Recheck the current neighbours too: text added after the indicator must
    // not turn an obsolete possible glyph into a confirmed replacement.
    recognizeSymbolStrokes({ cellSize: this.document.cellSize, canvas: this.document.canvas,
      wetStrokes: strokes, getContentStrokes: () => this.getContentStrokes() }, this.symbolMatcher,
    { final: true, proposeOnly: true, suggestions: candidates });
    if (!candidates.some(item => item.match.symbol === suggestion.match.symbol &&
      item.strokeIds.length === suggestion.strokeIds.length && item.strokeIds.every((id, i) => id === suggestion.strokeIds[i]))) return false;
    const before = this.document.captureHistoryState();
    const replacement = symbolReplacement(strokes, suggestion.match, suggestion.bbox, this.document.cellSize);
    if (!canCombineSources(strokes, this.document.strokeLinks, this.document.strokeTags, this.document.flashcards, this.document.strokeWidthModifiers, this.document.fileLinks, this.document.strokeColorGroups, this.document.markdownEmbeds, this.document.contentReserves)) return false;
    this.document.removeStrokes(suggestion.strokeIds, null, { preserveLinks:true });
    this.document.addWetStroke(replacement);
    this.symbolSuggestions = [];
    this.recentGestureStrokes = [];
    this.document.rebuildIndexesAndGrid();
    this.history.record({ label: "symbols", before, after: this.document.captureHistoryState() });
    return true;
  }

  restoreSymbols() {
    return this.restoreAutomaticInk(this.getContentStrokes().filter(stroke=>stroke.symbol?.originalStrokes?.length).map(stroke=>stroke.id),"restore-symbols");
  }

  restoreAutomaticInk(ids=null,label="restore-ink") {
    const strokes = this.getContentStrokes().filter(stroke => (!ids||ids.includes(stroke.id))&&
      (stroke.originalStrokes?.length||stroke.symbol?.originalStrokes?.length));
    if (!strokes.length) return 0;
    const before = this.document.captureHistoryState();
    for (const stroke of strokes) {
      this.document.removeStrokes([stroke.id], null, { preserveLinks:true });
      for (const original of require("./ink-sources").inkSources([stroke])) this.document.addWetStroke({
        ...original, preserveInk: true, points: original.points.map((point) => ({ ...point })), bbox: computeBBox(original.points)
      });
    }
    this.document.rebuildIndexesAndGrid();
    pruneStrokeLinks(this.document);
    this.highlights.reconcile();
    this.history.record({ label, before, after: this.document.captureHistoryState() });
    return strokes.length;
  }

  applyBackgroundResult(result, operation) {
    if (!result) return false;
    const before = operation === "compile" || result.symbolChanged ? this.document.captureHistoryState() : null;
    const document = this.document;
    if (result.state.canvasModeStored === true) document.canvasModeStored = true;
    const {equalValue}=require("./cooperative");
    for(const key of ["strokeLinks","fileLinks","strokeTags","strokeWidthModifiers","flashcards","strokeColorGroups","markdownEmbeds"])
      if(result.state[key]&&!equalValue(document[key],result.state[key]))document[key]=result.state[key];
    if (result.state.reserveReferences) require("./retained-content").applyReserveReferences(document, result.state.reserveReferences);
    const existing = new Map(document.getContentStrokes().map((stroke) => [stroke.id, stroke]));
    for (const stroke of result.changedStrokes) {
      const previous=existing.get(stroke.id);
      if(previous&&equalValue(previous.points,stroke.points))stroke.points=previous.points;
      existing.set(stroke.id, stroke);
    }
    document.wetStrokes = result.state.wetStrokes.map((id) => existing.get(id));
    if (operation === "compile") {
      const previousNodes = document.nodeIndex;
      document.nodes = result.state.nodes.map((node) => {
        const previous = previousNodes.get(node.id);
        const next = { ...node, strokes: node.strokes.map((id) => existing.get(id)) };
        if (previous && equalValue(previous.vdb, next.vdb)) next.vdb = previous.vdb;
        if (previous && equalValue(previous, next)) return previous;
        return next;
      });
      document.separations = result.state.separations || document.separations;
    } else {
      for(const node of document.nodes)if(node.strokes.some(stroke=>existing.get(stroke.id)!==stroke))
        node.strokes=node.strokes.map(stroke=>existing.get(stroke.id));
      for (const update of result.nodeGeometry || []) {
        const node = document.getNode(update.id);
        if (node) Object.assign(node, update, { strokes: update.strokes.map(id => existing.get(id)) });
      }
      for (const [id, vdb] of result.nodeVdb || []) {
        const node = document.getNode(id);
        if (node&&!equalValue(node.vdb,vdb)) node.vdb = vdb;
      }
    }
    document.wetIndex = new Map(document.wetStrokes.map((stroke) => [stroke.id, stroke]));
    document.nodeIndex = new Map(document.nodes.map((node) => [node.id, node]));
    if(result.grid.delta){
      for(const [id,cells] of result.grid.owners){document.grid.unregisterOwner(id);if(cells.size)document.grid.registerCells(id,cells);}
    }else{
      document.grid.cells = result.grid.cells;
      document.grid.owners = result.grid.owners;
    }
    if(result.grid.barriers&&!equalValue(document.barrierCells,result.grid.barriers))document.barrierCells = result.grid.barriers;
    if (result.symbolSuggestions) this.setSymbolSuggestions(result.symbolSuggestions);
    // Worker packets contain ordinary ink only. Resolve saved source addresses
    // locally; never replace local markers with a stale worker snapshot.
    this.highlights.reconcile();
    if (operation === "compile") {
      this.history.record({ label: "compile", before, after: document.captureHistoryState() });
    } else if (result.symbolChanged) {
      this.history.record({ label: "symbols", before, after: document.captureHistoryState() });
    }
    if (operation === "compile") this.applyPendingRecognition();
    return true;
  }

  getWetVdbPreview(filter) {
    return this.document.getWetVdbPreview(filter);
  }

  bindStrokeToEllipse(stroke, meta) {
    if (this.document.captureInk || stroke.manualTransform) return;
    const content = this.getContentStrokes();
    const ellipses = content.filter(item => item.id !== stroke.id && item.primitive === "ellipse" &&
      item.ellipse && !item.preserveInk && !item.manualTransform);
    if (!ellipses.length) return;
    if (meta.ellipseId && ellipses.some(item => item.id === meta.ellipseId)) {
      stroke.ellipseId = meta.ellipseId;
      return;
    }
    // A merged path with pen lifts can contain unrelated, distant ink.
    if (stroke.points.some((point, index) => index > 0 && point.move)) return;
    const inside = ellipses.filter(item => ellipseContainsPoint(item.ellipse, stroke.points[0]))
      .sort((a, b) => a.ellipse.rx * a.ellipse.ry - b.ellipse.rx * b.ellipse.ry);
    if (inside.length) {
      stroke.ellipseId = inside[0].id;
      return;
    }
    // Separate letters can start outside the boundary. Inherit the enclosure
    // from the same writing run rather than reselecting by its current overlap.
    const flow = writingContext(stroke, content.map(item=>item.ellipseId&&item.primitive==="wave"?{...item,primitive:undefined}:item),
      { ...this.options, canvas: this.document.canvas });
    const peer = flow.peers.filter(item => !item.manualTransform && ellipses.some(ellipse => ellipse.id === item.ellipseId))
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (peer) stroke.ellipseId = peer.ellipseId;
  }

  addStroke(rawPoints, meta = {}) {
    this.applyPendingRecognition();
    this.recognitionBusy = false;
    this.lastStrokeChange = { nodesChanged: false };
    let stroke = this.document.createStroke(rawPoints, meta);
    if (!stroke) {
      return null;
    }
    if (!this.document.wetStrokes.length && !this.recognitionReplay) this.document.recognitionProfile = this.recognitionSnapshot();
    // Pending recognition replays wet ink through this entry point. Preserve
    // manual ownership so an old stationary ellipse cannot recapture it.
    if (meta.manualTransform === true) {
      stroke.manualTransform = true;
      if (typeof meta.ellipseId === "string" && meta.ellipseId) stroke.ellipseId = meta.ellipseId;
    }
    if (Array.isArray(meta.ellipseExclusions)) {
      const ids = [...new Set(meta.ellipseExclusions.filter(id => typeof id === "string" && id))];
      if (ids.length) stroke.ellipseExclusions = ids;
    }
    const checkboxEdit=!this.document.captureInk&&!meta.preserveInk&&this.options.automaticFormatting!==false&&
      require("./checkboxes").checkboxTarget(this.document,stroke,this.strokeInteractionFilter);
    const eraseTargets = meta.skipErase || checkboxEdit ? {active:false,strokeIds:[],highlightIds:[]} : this.previewEraseTargets(meta.erasePoints || stroke.points, meta.eraseState);
    if (eraseTargets.active && !eraseTargets.strokeIds.length && !eraseTargets.highlightIds.length) {
      // An empty/protected-only scratch is consumed without saving its path,
      // taking a history snapshot or invalidating an existing Redo branch.
      this.recentGestureStrokes = [];
      return { gesture: "erase", erasedStrokeIds: [], erasedHighlightIds: [], changed: false };
    }
    this.document.canvasModeStored = true;
    const before = meta.recordHistory === false ? null : this.document.captureHistoryState();
    const record = label => {
      // Include enclosure growth in the stroke's own history entry and redraw
      // saved ellipses at pen-up, without waiting for a cancellable preview.
      if (label !== "erase") this.adaptEllipses();
      inheritWaveColor(stroke, { strokes: this.getContentStrokes(), cellSize: this.document.cellSize });
      // A pending-ink replay temporarily removes every source in the batch.
      // Resolve lineage only when all replacements exist, just like links.
      if(!meta.deferLinkPruning){pruneStrokeLinks(this.document);this.highlights.reconcile();}
      if (before) this.history.record({label,strokeId:stroke.id,before,after:this.document.captureHistoryState()});
    };
    if (eraseTargets.strokeIds.length || eraseTargets.highlightIds.length) {
      this.lastStrokeChange.nodesChanged = true;
      if (eraseTargets.strokeIds.length) this.document.removeStrokes(eraseTargets.strokeIds);
      this.highlights.delete(eraseTargets.highlightIds,{recordHistory:false});
      this.recentGestureStrokes = [];
      record("erase");
      return { gesture: "erase", erasedStrokeIds: eraseTargets.strokeIds, erasedHighlightIds:eraseTargets.highlightIds };
    }
    stroke.startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : stroke.createdAt;
    this.bindStrokeToEllipse(stroke, meta);
    if (this.document.captureInk || meta.preserveInk) {
      stroke.preserveInk = true;
      stroke.startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : stroke.createdAt;
      this.document.addWetStroke(stroke);
      record("stroke");
      return stroke;
    }
    if (this.options.automaticFormatting === false) {
      // Raw ink still accepts the independently enabled arrow gesture. Keep
      // its transient originals eligible without exposing preserved ink to
      // ordinary geometry/symbol recognition or changing capture mode.
      const content=this.getContentStrokes(),live=new Map(this.document.wetStrokes.filter(item=>!item.primitive&&!item.manualTransform&&!item.writingText).map(item=>[item.id,item])),startedAt=stroke.startedAt;
      const recent=this.recentGestureStrokes.filter(item=>live.has(item.id)&&JSON.stringify(live.get(item.id).points)===JSON.stringify(item.points)&&sameInkKind(stroke,live.get(item.id))&&item.createdAt<=startedAt);
      const windowStart=recent.reduce((earliest,item)=>startedAt-item.createdAt<=ARROW_GAP_MS?Math.min(earliest,item.startedAt??item.createdAt):earliest,startedAt);
      this.recentGestureStrokes=recent.filter(item=>windowStart-item.createdAt<=ARROW_GAP_MS);
      const raw={...stroke,points:stroke.points.map(point=>({...point}))},arrow=this.options.arrowGestures?recognizeArrow(stroke,this.recentGestureStrokes,startedAt):null;
      const originals=arrow?.stroke?[raw,...content.filter(item=>arrow.consumed.includes(item.id))]:[];
      if(arrow?.stroke&&canCombineSources(originals,this.document.strokeLinks,this.document.strokeTags,this.document.flashcards,this.document.strokeWidthModifiers,this.document.fileLinks,this.document.strokeColorGroups,this.document.markdownEmbeds,this.document.contentReserves)){
        stroke=arrow.stroke;stroke.originIds=originIds(originals);this.lastStrokeChange.nodesChanged=true;
        if(!this.document.removeStrokes(arrow.consumed,stroke))this.document.addWetStroke(stroke);
        this.recentGestureStrokes=[];record("arrow");return stroke;
      }
      stroke.preserveInk=true;this.document.addWetStroke(stroke);this.recentGestureStrokes.push(raw);record("stroke");return stroke;
    }
    const checkboxMark=require("./checkboxes").applyCheckboxMark(this.document,stroke,this.strokeInteractionFilter);
    if(checkboxMark){
      if(checkboxMark.pending){
        this.document.addWetStroke(stroke);this.recentGestureStrokes=[];record("stroke");return stroke;
      }
      this.lastStrokeChange.nodesChanged=checkboxMark.nodesChanged;
      this.primitiveCache.delete(checkboxMark.stroke);
      this.recentGestureStrokes=[];record("checkbox");
      return {gesture:"checkbox",checkboxId:checkboxMark.stroke.id,changed:true};
    }
    const checkbox=require("./checkboxes").fitCheckbox(stroke,this.options);
    if(checkbox){stroke=checkbox;this.document.addWetStroke(stroke);this.recentGestureStrokes=[];record("stroke");return stroke;}
    const deferLines = this.options.deferPrimitives && !meta.resolvePrimitives;
    const existingIds = new Set(this.getContentStrokes().filter(item =>
      (!item.primitive || item.primitiveDraft === true) && !item.preserveInk && !item.writingText).map((item) => item.id));
    const startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : stroke.createdAt;
    stroke.startedAt = startedAt;
    if(meta.writingText)stroke.writingText=true;
    const flow=writingContext(stroke,this.getContentStrokes(),{...this.options,canvas:this.document.canvas,
      symbolPair:(a,b)=>this.symbolMatcher?.isSymbolPair(a,b)});
    const keepWriting=()=>{
      markWriting([stroke,...flow.peers]);
      this.recentGestureStrokes=this.recentGestureStrokes.filter(item=>
        !flow.peers.some(peer=>peer.id===item.id));
      this.document.addWetStroke(stroke);
      record("stroke");
      return stroke;
    };
    if((flow.text&&flow.peers.some(peer=>peer.writingText))||stroke.writingText)return keepWriting();
    if(deferLines&&!flow.text){
      // Enclosures and waves settle at pen-up even for dense tablet streams;
      // both detectors bound their analysis independently of source density.
      const {straightenEllipseStroke,straightenWaveStroke}=require("./primitives");
      const immediate=straightenEllipseStroke(stroke,this.options)||straightenWaveStroke(stroke,this.options);
      if(immediate&&!this.symbolMatcher?.reservesPrimitive(stroke,immediate.stroke.primitive,this.document.cellSize)){
        stroke=this.options.gridSnap===false?immediate.stroke:magnetizeStroke(immediate.stroke,this.document.canvas);
        delete stroke.pendingPrimitive;delete stroke.writingPending;
        this.document.addWetStroke(stroke);this.recentGestureStrokes=[];record("stroke");return stroke;
      }
    }
    // A dense contact can make the shape/arrow fit exceed an entire UI frame.
    // Store its exact ink and history now; the ordinary worker preview replays
    // pending ink with resolvePrimitives, retaining all geometry and metadata.
    if (deferLines && meta.deferRecognition && !meta.resolvePrimitives) {
      stroke.pendingPrimitive = true;
      this.document.addWetStroke(stroke);
      record("stroke");
      return stroke;
    }
    const rawStroke = { ...stroke, startedAt, points: stroke.points.map((point) => ({ ...point })) };
    // Keep the shaft while a recently finished wing is eligible, even when
    // drawing that wing took longer than the gap allowed between strokes.
    this.recentGestureStrokes = this.recentGestureStrokes.filter(item => sameInkKind(stroke, item));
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
      if (!sameInkKind(stroke, item) || (item.primitive && (item.primitive !== "line" || !item.primitiveDraft)) || item.preserveInk || item.writingText || recentIds.has(item.id) ||
        startedAt < item.createdAt || startedAt - item.createdAt > ARROW_GAP_MS) continue;
      const source = item.primitiveSources?.length === 1 ? item.primitiveSources[0] : item;
      this.recentGestureStrokes.push({ ...source, id: item.id, primitive: undefined, barrier: undefined });
    }
    this.recentGestureStrokes.sort((a, b) => a.createdAt - b.createdAt);
    let writingPending=false;
    let arrow = this.options.arrowGestures ? this.matchArrow(stroke, startedAt) : null;
    if(arrow?.stroke&&deferLines&&!meta.resolveWriting&&uncertainPrimitive(arrow.stroke,this.options)){
      for(const id of arrow.consumed){
        const source=this.document.getWetStroke(id);
        if(source&&!source.primitive){source.writingPending=true;source.pendingPrimitive=true;}
      }
      writingPending=true;
      arrow={pending:true};
    }
    if (arrow?.stroke && !canCombineSources([stroke,...this.getContentStrokes().filter(item=>arrow.consumed.includes(item.id))],this.document.strokeLinks,this.document.strokeTags,this.document.flashcards,this.document.strokeWidthModifiers,this.document.fileLinks,this.document.strokeColorGroups,this.document.markdownEmbeds,this.document.contentReserves)) arrow=null;
    if (arrow && arrow.stroke) {
      this.lastStrokeChange.nodesChanged = true;
      stroke = arrow.stroke;
      stroke.originIds = originIds([rawStroke,...this.getContentStrokes().filter(item=>arrow.consumed.includes(item.id))]);
      const replaced = this.document.removeStrokes(arrow.consumed, stroke);
      if (!replaced) this.document.addWetStroke(stroke);
      this.recentGestureStrokes = [];
      record("arrow");
      return stroke;
    }
    if(flow.text&&!arrow?.pending)return keepWriting();
    const latestContact = this.getContentStrokes().reduce((last,item) =>
      item.createdAt <= startedAt && (!last || item.createdAt > last.createdAt) ? item : last, null);
    const targets = this.document.wetStrokes.filter(item=>!item.writingText).map((item) => ({ stroke: item,
      expired: item.primitive === "line" && item !== latestContact && startedAt - item.createdAt > 4000 }));
    for (const node of this.document.nodes) {
      if ((node.kind === "line" || node.kind === "shape") && node.strokes.length === 1) {
        targets.push({ node, latest:node.strokes[0] === latestContact,
          stroke: { ...node.strokes[0], primitive: node.primitive || node.strokes[0].primitive } });
      }
    }
    let snapped = arrow && arrow.pending || this.options.geometrySnap === false ? null : snapPrimitiveStroke(stroke, targets, {
      ...this.options,
      deferLines,
      isPendingSymbolPath: this.symbolMatcher
        ? item => this.symbolMatcher.isPendingPath(item, "line", this.document.cellSize) : undefined
    });
    if (snapped?.targets.length && numericRetracing(rawStroke, this.recentGestureStrokes)) snapped = null;
    if (snapped?.targets.length && !canCombineSources([rawStroke,...snapped.targets.map(item=>item.stroke)],this.document.strokeLinks,this.document.strokeTags,this.document.flashcards,this.document.strokeWidthModifiers,this.document.fileLinks,this.document.strokeColorGroups,this.document.markdownEmbeds,this.document.contentReserves)) snapped=null;
    if(snapped&&deferLines&&!meta.resolveWriting&&uncertainPrimitive(snapped.stroke,this.options)){
      writingPending=true;
      // Retain every original side; no speculative merge consumes pen paths.
      for(const target of snapped.targets)if(!target.stroke.primitive){
        target.stroke.writingPending=true;target.stroke.pendingPrimitive=true;
      }
      snapped=null;
    }
    if (snapped) {
      stroke = require("./checkboxes").fitCheckbox(snapped.stroke,this.options) ||
        (this.options.gridSnap === false ? snapped.stroke : magnetizeStroke(snapped.stroke, this.document.canvas));
      for (const target of snapped.targets) {
        if (!target.node) this.document.removeWetStroke(target.stroke.id,{preserveHighlights:true});
      }
    }
    if (deferLines && !snapped && !arrow?.pending) {
      // Large standalone shapes are confident at pen-up. Letter-scale shapes
      // get a short look-ahead; unrelated lines retain their ordinary preview,
      // except the deliberate >24-cell flourish.
      const primitive = extractPrimitives([stroke], { ...this.options,
        lineMinVoxels: 24, canvas: this.document.canvas });
      const fitted = primitive.shapes[0] || primitive.lines[0];
      if (fitted && !this.symbolMatcher?.reservesPrimitive(stroke, fitted.stroke.primitive, this.document.cellSize)) {
        if(!meta.resolveWriting&&uncertainPrimitive(fitted.stroke,this.options))writingPending=true;
        else stroke = fitted.stroke;
      }
    }
    if (deferLines && !stroke.primitive) stroke.pendingPrimitive = true;
    if(writingPending)stroke.writingPending=true;
    const saved = snapped ? snapped.targets.filter((target) => target.node) : [];
    if (saved.length > 0) {
      this.lastStrokeChange.nodesChanged = true;
      const node = saved[0].node;
      delete stroke.primitiveDraft;
      delete stroke.primitiveSources;
      node.strokes = [stroke];
      node.bbox = stroke.bbox;
      node.primitive = stroke.primitive;
      node.kind = stroke.primitive === "line" ? "line" : "shape";
      node.barrier = isFieldBarrier(stroke);
      node.closed = stroke.primitive === "rectangle" || stroke.primitive === "checkbox";
      if (stroke.primitive === "line") node.angle = stroke.angle;
      else delete node.angle;
      const replacedIds = new Set(saved.slice(1).map((target) => target.node.id));
      this.document.nodes = this.document.nodes.filter((item) => !replacedIds.has(item.id));
      require("./retained-content").editNodeReferences(require("./retained-content").retainedNodes(this.document), item => {
        for (const key of ["targetNodeId", "fromNodeId", "toNodeId"]) {
          if (replacedIds.has(item[key])) item[key] = node.id;
        }
        if (item.targetNodeId === node.id) item.targetLineId = null;
        for (const key of ["groupedNodeIds", "enclosedNodeIds"]) {
          if (Array.isArray(item[key])) item[key] = Array.from(new Set(item[key].map((id) => replacedIds.has(id) ? node.id : id)));
        }
      });
    } else {
      this.document.addWetStroke(stroke);
    }
    if (snapped) this.document.rebuildIndexesAndGrid();
    if (!snapped) this.recentGestureStrokes.push(rawStroke);
    record("stroke");
    return stroke;
  }

  previewErase(points, state = null) {
    // Visibility/protection filters the victims, never the gesture itself.
    return this.options.scratchErase && !this.document.captureInk ? findEraseTargets(points, () => this.getContentStrokes().filter(stroke => !this.eraseTargetFilter || this.eraseTargetFilter(stroke)), state, stroke => this.widths.width(stroke)) : [];
  }

  previewEraseTargets(points,state = null) {
    const result = {active:false,strokeIds:[],highlightIds:[],regions:[],revision:this.highlights.revision};
    if (!this.options.scratchErase || this.document.captureInk) return result;
    state ||= {active:false};
    result.strokeIds = this.previewErase(points,state).map(stroke => stroke.id);
    result.active = state.active === true;
    result.highlightIds = findHighlightEraseTargets(points,this.highlights,state,{
      // Painting and protection are independent. An explicit erase filter must
      // never override hidden comments or closed-answer interaction protection.
      isFragmentVisible:(fragment,mark) => this.highlightInteractionFilter?.(fragment,mark) !== false &&
        this.highlightEraseFilter?.(fragment,mark) !== false});
    result.regions = previewEraseRegions(points,state);
    return result;
  }

  addHighlight(points,options) { return this.highlights.add(points,options); }
  addHighlightSteps(points,options) { return this.highlights.addSteps(points,options); }
  deleteHighlight(id,options) { return this.highlights.delete(id,options); }

  matchArrow(stroke, startedAt) {
    // Count contacts, including unrelated ink and both sides of a merged
    // corner. Keep the longer recentGestureStrokes window for digit guards.
    const contacts = [];
    for (const item of this.getContentStrokes()) {
      if (item.createdAt > startedAt || (contacts.length === 2 && item.createdAt < contacts[0].createdAt)) continue;
      for (const source of item.originalStrokes?.slice(-2) || [item]) {
        contacts.push({item, source, createdAt:source.createdAt});
        contacts.sort((a,b) => a.createdAt - b.createdAt);
        if (contacts.length > 2) contacts.shift();
      }
    }
    const lineIds = new Set(), recent = [];
    for (const {item,source} of contacts) {
      if (item.preserveInk || item.writingText || item.manualTransform || !sameInkKind(stroke,item)) continue;
      if (item.primitive === "line" && item.originalStrokes?.length === 1) {
        // A preview may have moved the visible endpoint. Only a new line
        // from this session can be promoted once it has been compiled.
        if (!item.primitiveDraft && !this.history.entries.slice(0,this.history.index).some(entry => entry.strokeId === item.id)) continue;
        lineIds.add(item.id);
        recent.push(source);
      } else if (!item.primitive) recent.push(item);
    }
    return recognizeArrow(stroke, recent, startedAt, lineIds);
  }

  reprocessArrows() {
    this.resolvePendingPrimitives();
    const before = this.document.captureHistoryState();
    const strokes = this.getContentStrokes().filter((stroke) => !stroke.primitive && !stroke.preserveInk && !stroke.writingText)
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
      const result = recognizeArrow(stroke, recent.slice(-2), startedAt);
      if (!result?.stroke) {
        recent.push({ ...stroke, startedAt });
        continue;
      }
      const originals=[stroke,...this.getContentStrokes().filter(item=>result.consumed.includes(item.id))];
      if(!canCombineSources(originals,this.document.strokeLinks,this.document.strokeTags,this.document.flashcards,this.document.strokeWidthModifiers,this.document.fileLinks,this.document.strokeColorGroups,this.document.markdownEmbeds,this.document.contentReserves))continue;
      result.stroke.originIds=originIds(originals);
      const selected = new Set([stroke.id, ...result.consumed]);
      const wasCompiled = this.document.nodes.some((node) => node.strokes.some((item) => selected.has(item.id)));
      const replaced = this.document.removeStrokes([...selected], result.stroke);
      if (!replaced) {
        if (wasCompiled) {
          const arrow = result.stroke;
          this.document.addNode({ id: createId("node"), kind: "shape", primitive: "arrow", barrier: false, closed: false,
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
      this.document.mergeContentNodesByFieldOverlap();
      this.highlights.reconcile();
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
    this.highlights.reconcile();
    this.history.record({
      label: "compile",
      before,
      after: this.document.captureHistoryState()
    });
    this.applyPendingRecognition();
    return record;
  }

  setStrokeColor(strokeIds, color, { consumeStrokeId } = {}) {
    return this.colors.set(strokeIds, color, { consumeStrokeId });
  }

  quickHighlightStrokes(strokeIds, { consumeStrokeId, color = { kind: "theme", role: "red" }, increase = 75 } = {}) {
    if (!require("./color-values").normalizeColor(color) || !Number.isInteger(increase) || increase < 0 || increase > 150) return false;
    const before = this.document.captureHistoryState();
    const colorChanged = this.colors.set(strokeIds, color, { consumeStrokeId, recordHistory: false });
    const widthChanged = this.widths.set(strokeIds, increase, { consumeStrokeId, recordHistory: false });
    if (!colorChanged && !widthChanged) return false;
    this.history.record({ label: "quick-highlight", before, after: this.document.captureHistoryState() });
    return true;
  }

  setCallout(strokeId, style) { return setRectangleCallout(this, strokeId, style); }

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

  prepareFormattingUndo() {
    const { entries, index } = this.history;
    const latest = entries[index - 1];
    const compiled = latest?.label === "compile";
    const input = entries[index - (compiled ? 2 : 1)];
    if (!input?.strokeId || !["stroke", "arrow"].includes(input.label)) return;
    const fitted = this.getContentStrokes().find(item => item.id === input.strokeId);
    if (!fitted?.primitive || fitted.primitive === "symbol" || fitted.primitive === "checkbox") return;
    const source = fitted.originalStrokes?.find(item => item.id === input.strokeId);
    if (!source) return;
    // Undo just the latest contact's fit. Earlier sides keep their exact draft
    // state and can still accept a replacement side from either direction.
    const raw = { ...source, bbox:computeBBox(source.points), preserveInk:true };
    const state = { ...input.before, wetStrokes:input.before.wetStrokes.concat(raw) };
    this.history.splitFormatting(compiled ? 2 : 1, input, state, this.document.captureHistoryState());
  }

  undo() {
    this.symbolSuggestions = [];
    this.recentGestureStrokes = [];
    this.prepareFormattingUndo();
    const entry = this.history.undo();
    if (!entry) {
      return null;
    }
    // Undoing a fit is an explicit decision about these pen sources. Preserve
    // it across older history snapshots as well as later workers and reloads.
    const strokes = state => (state.wetStrokes || []).concat((state.nodes || []).flatMap(node=>node.strokes || []),
      (state.contentReserves || []).flatMap(reserve=>(reserve.wetStrokes || []).concat((reserve.nodes || []).flatMap(node=>node.strokes || []))));
    const originals = new Map(strokes(entry.before).map(stroke=>[stroke.id,stroke]));
    for(const stroke of strokes(entry.after)){
      if(!stroke.primitive)continue;
      for(const source of require("./ink-sources").inkSources([stroke])){
        const original=originals.get(source.id);
        if(original&&!original.primitive && (source.id === stroke.id || stroke.primitive === "symbol" || entry.label === "arrows"))
          this.rejectedFormattingIds.add(source.id);
      }
    }
    this.document.restoreState(entry.before);
    this.preserveRejectedFormatting();
    this.restoreRecognition();
    this.syncFieldOptions();
    return entry.label;
  }

  redo() {
    this.symbolSuggestions = [];
    this.recentGestureStrokes = [];
    const entry = this.history.redo();
    if (!entry) {
      return null;
    }
    this.document.restoreState(entry.after);
    this.preserveRejectedFormatting();
    this.restoreRecognition();
    this.syncFieldOptions();
    // A stroke's history entry precedes the delayed geometry pass. Redo must
    // restore its enclosing ellipse immediately even when no timer follows.
    if (entry.label !== "field-profile") this.adaptEllipses();
    return entry.label;
  }

  preserveRejectedFormatting() {
    for(const stroke of require("./retained-content").retainedStrokes(this.document)){
      if(stroke.primitive||!this.rejectedFormattingIds.has(stroke.id))continue;
      stroke.preserveInk=true;
      delete stroke.pendingPrimitive;delete stroke.writingPending;
    }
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

  getHighlights() { return this.document.highlights; }

  hasContent() { return this.getContentStrokes().length > 0 || this.document.highlights.length > 0 || this.document.contentReserves.length > 0; }

  queryNearPoint(x, y, radius) {
    return this.document.grid.queryNearPoint(x, y, radius);
  }

  isAreaFree(bbox, margin = 0) {
    return this.document.grid.isFree(bbox, margin);
  }

  setCanvasHeight(height) {
    this.document.setCanvasHeight(height);
  }

  setCanvas(options, { initialized = true } = {}) {
    if (this.hasContent()) return false;
    this.history.clear();
    this.recentGestureStrokes = [];
    this.document.canvas = normalizeCanvas({ ...this.document.canvas, ...options }, this.options.cellSize);
    if (initialized) this.document.canvasModeStored = true;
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



