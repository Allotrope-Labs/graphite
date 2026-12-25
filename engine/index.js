const { GraphiteDocument } = require("./document");
const { freezeSettings } = require('./immutable-settings');
const { CompilePipeline } = require("./pipeline");
const { HistoryStack } = require("./history");
const {
  ellipseContainsPoint,
  expandEllipseToStrokes,
  extractPrimitives
} = require("./primitives");
const { computeBBox, createId } = require("./geometry");
const { snapPrimitiveStroke } = require("./snapping");
const { findEraseTargets, findHighlightEraseTargets, previewEraseRegions, eraseTolerance } = require("./erase-gesture");
const { DEFAULT_SCRATCH_SENSITIVITY, normalizeScratchSensitivity } = require("./scratch-sensitivity");
const { Highlights } = require("./highlights");
const { recognizeArrow, ARROW_GAP_MS } = require("./arrows");
const { normalizeCanvas, magnetizeStroke } = require("./paper");
const { SymbolMatcher, recognizeSymbolStrokes, symbolReplacement } = require("./symbols");
const { numericRetracing } = require("./ink-guard");
const { FieldTools } = require("./tools");
const { writingContext, markWriting, uncertainPrimitive, crossbarPeers } = require("./writing-flow");
const { inheritWaveColor } = require("./alternative-targets");
const { StrokeLinks, pruneStrokeLinks, pruneLinkSteps } = require("./stroke-links");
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
const {fieldRevision,recordFields,invalidateFields}=require('./field-revisions');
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
  scratchSensitivity: DEFAULT_SCRATCH_SENSITIVITY,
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
      scratchSensitivity: normalizeScratchSensitivity(options.scratchSensitivity),
      arrowGestures: typeof options.arrowGestures === "boolean" ? options.arrowGestures : ENGINE_DEFAULTS.arrowGestures
    };
    this.options.symbols = require('./document').cloneRecognition(this.options.symbols);
    this.history = new HistoryStack(this.options.historyLimit);
    this.rejectedFormattingIds = new Set();
    this.recognitionRevision = 0;
    this.legacyFieldDefaults = normalizeFieldState(options.legacyFieldDefaults || this.options);
    this.document = new GraphiteDocument(this.options);
    this.document.liveFields = !!this.options.liveFields;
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
    this.destinations = new (require('./file-links').Destinations)(this);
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
      this.options.symbols = require('./document').cloneRecognition(options.symbols);
    }
    for (const key of ["scratchErase", "arrowGestures"]) {
      if (typeof options[key] === "boolean") {
        if (this.options[key] !== options[key]) this.recentGestureStrokes = [];
        this.options[key] = options[key];
      }
    }
    if (Number.isFinite(options.scratchSensitivity)) this.setScratchSensitivity(options.scratchSensitivity);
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
    if (this.hasRecognitionInput()) this.document.recognitionProfile = this.recognitionSnapshot();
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
    return this.installDocument(require('./cooperative').drain(this.prepareLoadSteps(raw,false)));
  }

  // This generator owns the new page until publication. A cancelled open
  // must leave the active document, tool references and both undo branches intact.
  *prepareLoadSteps(raw, sliced=true) {
    const desired = this.pendingRecognition || this.recognitionSnapshot();
    const document = yield* GraphiteDocument.readSteps(raw, {
      ...documentFieldState(this.document), legacyFieldDefaults: this.legacyFieldDefaults, deferGrid:true, sliced
    });
    document.liveFields=!!this.options.liveFields;
    if (document.captureInk) for (const stroke of document.getContentStrokes()) if (!stroke.primitive) stroke.preserveInk = true;
    if (!document.captureInk && desired.automaticFormatting !== false && desired.recognizeRectangles !== false) {
      const profile = document.recognitionProfile && (document.wetStrokes.length || document.liveFields) ? document.recognitionProfile : desired;
      const checkboxOptions = { ...this.options, ...profile, automaticFormatting:desired.automaticFormatting, cellSize:document.cellSize };
      for (const stroke of document.getContentStrokes()) {
        yield;
        if (stroke.primitive) continue;
        const checkbox = require("./checkboxes").fitCheckbox(stroke,checkboxOptions);
        if (checkbox) Object.assign(stroke,checkbox);
      }
      for (const node of document.nodes) if (node.strokes.some(stroke=>stroke.primitive==="checkbox")) {
        node.bbox = computeBBox(node.strokes.flatMap(stroke=>stroke.points));
      }
    }
    document.mergeOptions = require('./field-profile').mergeOptions(documentFieldState(document));
    yield* document.rebuildGridSteps();
    if(document.liveFields && document.wetStrokes.length)yield* require('./live-fields').publishLegacy(document);
    else yield* document.mergeFieldSteps();
    // Prepare broad phases before the first pointer event. No enlargement or
    // other content edits belong to loading a document.
    if (document.nodes.length) {
      const index = yield* document.contentSteps();
      yield* index.spatialSteps();
      if(document.liveFields){
        yield* index.referenceSteps();
        for(const node of document.nodes)if(node.strokes.length>=32){require('./field-cells').primeField(document,node);yield;}
      }
      if (index.byPrimitive.has('ellipse')) {
        yield* index.referenceSteps();
        yield* this.adaptEllipseSteps(null,true,document);
      }
    }
    // Prime the detached history copies for a pending tablet burst. Bound the
    // extra allocation for imports containing an entire page of unsettled ink.
    if (document.wetStrokes.length && document.wetStrokes.length<=512 &&
        document.wetStrokes.reduce((n,s)=>n+s.points.length,0)<=65536) document.captureHistoryState({contact:true});
    return document;
  }

  installDocument(document) {
    const desired = this.pendingRecognition || this.recognitionSnapshot();
    this.symbolSuggestions = [];
    this.recentGestureStrokes = [];
    this.lastStrokeChange = null;
    this.document = document;
    this.rejectedFormattingIds.clear();
    this.recognitionBusy = false; this.pendingRecognition = null;
    if (document.recognitionProfile && this.hasRecognitionInput()) {
      this.pendingRecognition = desired;
      Object.assign(this.options,document.recognitionProfile);
    } else Object.assign(this.options,desired);
    this.applyRecognitionModes(desired);
    this.refreshSymbolMatcher(); this.recognitionRevision++;
    this.syncFieldOptions();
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
    this.pendingRecognition = freezeSettings({ ...next,symbols:sameSymbols?base.symbols:require("./document").cloneRecognition(next.symbols) });
    this.applyPendingRecognition();
    return true;
  }

  recognitionSnapshot() {
    const profile = normalizeRecognition(this.options), previous = this.recognitionCache;
    if (previous && previous.symbols === this.options.symbols &&
        Object.keys(profile).every(key=>profile[key]===previous[key])) return previous;
    return this.recognitionCache = freezeSettings({ ...profile, symbols:this.options.symbols });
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

  hasRecognitionInput() {
    const d=this.document;
    return !!(d.wetStrokes.length || d.liveFields && d.content.pending.size);
  }

  beginRecognitionBatch() {
    this.applyPendingRecognition();
    this.recognitionBusy = true;
    if (!this.hasRecognitionInput()) this.document.recognitionProfile = this.recognitionSnapshot();
  }

  endRecognitionBatch() {
    this.recognitionBusy = false;
    return this.applyPendingRecognition();
  }

  restoreRecognition() {
    const desired = this.pendingRecognition || this.recognitionSnapshot();
    if (this.hasRecognitionInput() && this.document.recognitionProfile) {
      this.pendingRecognition = desired;
      Object.assign(this.options,this.document.recognitionProfile);
      this.applyRecognitionModes(desired);
    } else { this.pendingRecognition = desired; this.applyPendingRecognition(); }
    this.refreshSymbolMatcher(); this.recognitionRevision++;
  }

  applyPendingRecognition() {
    if (!this.pendingRecognition || this.recognitionBusy || this.recognitionReplay) return false;
    this.applyRecognitionModes(this.pendingRecognition);
    if (this.hasRecognitionInput()) return false;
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
    if(next)this.options.symbols=freezeSettings({...symbols,mode:next.mode,enabled:next.enabled});
    if(this.hasRecognitionInput()&&this.document.recognitionProfile)this.document.recognitionProfile=freezeSettings({
      ...this.document.recognitionProfile,automaticFormatting:this.options.automaticFormatting,symbols:this.options.symbols});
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
    if(this.document.liveFields && !this.document.wetStrokes.length){
      return require('./cooperative').drain(require('./live-fields').recognizeFields(this,options));
    }
    return require("./cooperative").drain(this.preparePrimitiveSteps(options));
  }

  *preparePrimitiveSteps(options = {}) {
    const writing = yield* this.protectWritingSteps();
    const replayed = yield* this.resolvePendingSteps(options);
    let changed = writing + replayed;
    // The 350 ms pass resolves only held candidates, never unrelated lines
    // whose ordinary preview still belongs to the 650 ms timer.
    if(options.writingOnly){
      // resolvePendingSteps already rebuilt the grid after replaying the ink.
      if (writing && !replayed) yield* this.document.rebuildGridSteps();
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
    // Only symbols and fitted wet paths can have changed geometry since the
    // replay. Writing flags and inherited wave colors don't affect coverage.
    const fitted = changed > writing + replayed;
    if (fitted) this.document.invalidateContent({wetOnly:true});
    const index = yield* this.document.contentSteps();
    const waves = index.primitives('wave');
    if (waves.length) yield* index.spatialSteps();
    for (const stroke of waves) {
      yield;
      if (!inheritWaveColor(stroke, { index, cellSize: this.document.cellSize })) continue;
      this.primitiveCache.delete(stroke);
      changed += 1;
    }
    const grown = yield* this.adaptEllipseSteps();
    if (!grown && (fitted || (writing && !replayed))) yield* this.document.rebuildGridSteps();
    return changed + grown;
  }

  adaptEllipses(beforeEdit, prepareOnly = false) {
    return require('./cooperative').drain(this.adaptEllipseSteps(beforeEdit,prepareOnly));
  }

  *adaptEllipseSteps(beforeEdit, prepareOnly = false, document = this.document) {
    if (document.captureInk) return 0;
    const index = yield* document.contentSteps();
    const ownedEllipses = new Set([...index.owner.keys(), ...document.wetStrokes].filter(stroke => stroke.ellipseGrowthBound)
      .map(stroke => stroke.ellipseId).filter(Boolean));
    const ellipses = index.primitives('ellipse').filter(stroke => stroke.ellipse &&
      (!stroke.preserveInk && !stroke.manualTransform || ownedEllipses.has(stroke.id)));
    if (!ellipses.length) return 0;
    const {saved,wet} = yield* document.ellipseGroupSteps(), grown = new Set(), changes=[];
    const widths = document === this.document ? this.widths : new StrokeWidthModifiers({ document });
    if (saved.widthGroups !== document.strokeWidthModifiers) {
      saved.widthGroups = document.strokeWidthModifiers;
      saved.settled = new WeakSet();
    }
    let changed = 0;
    for (const stroke of ellipses) {
      yield;
      // Only cache proven fixed points. A first growth or creation of the
      // original-loop descriptor remains an edit with normal undo semantics.
      if (prepareOnly && (!stroke.ellipseBase || !index.owner.has(stroke))) continue;
      const local = wet.query(stroke,grown);
      if (!local.length && saved.settled.has(stroke) && !saved.affected(stroke,grown)) continue;
      const groups = saved.query(stroke,grown).concat(local);
      const contentStrokes = groups.flatMap(group => group.strokes);
      if (!stroke.ellipseBase) {
        beforeEdit?.(stroke);
        stroke.ellipseBase = { ...stroke.ellipse };
      }
      const expanded = expandEllipseToStrokes(stroke.ellipse,
        contentStrokes.filter((item) => item.id !== stroke.id), {
        baseEllipse: stroke.ellipseBase,
        ellipseStroke: stroke, widths,
        ellipseId: stroke.id,
        enclosurePoints: stroke.originalStrokes?.[0]?.points,
        coverageCache: saved.coverageCache ||= new WeakMap(),
        groups
      });
      if (expanded.ellipse === stroke.ellipse) {
        if (!local.length && !grown.size) saved.settled.add(stroke);
        continue;
      }
      if (prepareOnly) continue;
      beforeEdit?.(stroke);
      grown.add(stroke);
      const node = this.document.content.owner.get(stroke);
      changes.push({node,stroke,previous:node?.ellipse,bounds:this.document.content.spatial?.bounds(stroke)});
      stroke.ellipse = expanded.ellipse;
      stroke.points = expanded.points;
      stroke.bbox = computeBBox(expanded.points);
      if (node) {
        node.ellipse = stroke.ellipse;
        node.bbox = computeBBox(node.strokes.flatMap(item => item.points));
        if (this.lastStrokeChange) this.lastStrokeChange.nodesChanged = true;
      }
      changed += 1;
    }
    if (changed > 0) {
      const fields=beforeEdit && this.document.updateGrowingEllipses(changes,saved);
      if (fields) {
        for (const stroke of ellipses) if (grown.has(stroke) || saved.affected(stroke,grown)) saved.settled.delete(stroke);
        this.lastStrokeChange.grownFields=fields;
        this.lastStrokeChange.grownStrokes=changes;
      } else yield* this.document.rebuildGridSteps();
    }
    return changed;
  }

  protectWriting() {
    return require("./cooperative").drain(this.protectWritingSteps());
  }

  *protectWritingSteps() {
    const index=yield* this.document.contentSteps();
    let changed=0;
    for(const stroke of this.document.wetStrokes){
      yield;
      if(stroke.primitive||stroke.preserveInk||stroke.writingText)continue;
      if (!index.spatial) yield* index.spatialSteps();
      const context=writingContext(stroke,index.query(stroke.bbox,8*this.options.cellSize),{...this.options,canvas:this.document.canvas,
        symbolPair:(a,b)=>this.symbolMatcher?.isSymbolPair(a,b)});
      if(context.text)changed+=markWriting([stroke,...context.peers]);
    }
    if(changed){
      const writingIds=new Set(this.getContentStrokes().filter(stroke=>stroke.writingText).map(stroke=>stroke.id));
      this.recentGestureStrokes=this.recentGestureStrokes.filter(stroke=>!writingIds.has(stroke.id));
    }
    return changed;
  }

  resolvePendingPrimitives(options = {}) {
    return require("./cooperative").drain(this.resolvePendingSteps(options));
  }

  *resolvePendingSteps(options = {}) {
    const pending = this.document.wetStrokes.filter(stroke=>!stroke.sketch && stroke.pendingPrimitive && !stroke.primitive && !stroke.writingText&&
      (!options.writingOnly||stroke.writingPending))
      .sort((a,b)=>a.createdAt-b.createdAt);
    if (!pending.length) return 0;
    for (const stroke of pending) this.document.removeWetStroke(stroke.id,{preserveHighlights:true});
    this.recognitionReplay = true;
    try { for (const stroke of pending) {
      yield;
      // The synchronous replay below consults both broad phases. Prepare them
      // on the private document before crossing the atomic addStroke boundary.
      const index=yield* this.document.contentSteps();
      yield* index.spatialSteps();
      if (!this.document._ellipseGroups && index.byPrimitive.has('ellipse')) yield* this.document.ellipseGroupSteps();
      const result=this.addStroke(stroke.points, {
        ...stroke,resolvePrimitives:true,resolveWriting:true,recordHistory:false,skipErase:true,deferLinkPruning:true
      });
      if(options.writingOnly&&result&&!result.primitive&&!result.writingText){
        const primitive=extractPrimitives([result],{...this.options,canvas:this.document.canvas});
        const fitted=primitive.shapes[0];
        if(fitted&&!this.symbolMatcher?.reservesPrimitive(result,fitted.stroke.primitive,this.document.cellSize)) {
          Object.assign(result,fitted.stroke);
          this.document.invalidateContent();
        }
      }
      // Replaying raw ink must preserve its immutable point-array identity.
      if (result && !result.primitive) { result.points=stroke.points;result.bbox=stroke.bbox; }
    }
    } finally { this.recognitionReplay = false; }
    yield* this.document.rebuildGridSteps();
    yield* pruneLinkSteps(this.document);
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
    if (!canCombineSources(strokes, this.document.strokeLinks, this.document.strokeTags, this.document.flashcards, this.document.strokeWidthModifiers, this.document.fileLinks, this.document.strokeColorGroups, this.document.markdownEmbeds, this.document.contentReserves, this.document.webLinks)) return false;
    this.document.removeStrokes(suggestion.strokeIds, null, { preserveLinks:true });
    this.document.addWetStroke(replacement);
    this.symbolSuggestions = [];
    this.recentGestureStrokes = [];
    if(this.document.liveFields)require('./live-fields').publish(this.document,replacement);
    else this.document.rebuildIndexesAndGrid();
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
    if(this.document.liveFields)require('./cooperative').drain(require('./live-fields').publishLegacy(this.document));
    else this.document.rebuildIndexesAndGrid();
    pruneStrokeLinks(this.document);
    this.highlights.reconcile();
    this.history.record({ label, before, after: this.document.captureHistoryState() });
    return strokes.length;
  }

  fieldRevision() { return fieldRevision(this); }

  applyBackgroundResult(result, operation, change = null) {
    if (!result) return false;
    const document = this.document;
    const savedNodes=document.nodes, previousWet=document.wetStrokes;
    const publishFields=operation==='compile'||result.live;
    const delta = publishFields && result.state.nodeOrder;
    const slot=result.state.replaceAt, single=slot!==undefined;
    const {equalValue}=require('./cooperative');
    if(single){
      const old=savedNodes[slot], node=result.state.nodes[0], s=result.changedStrokes[0];
      if(delta || !result.live || operation==='compile' || !result.grid.delta || !Number.isInteger(slot) ||
         slot!==savedNodes.length-1 || !old || old.id!==node?.id || result.state.nodes.length!==1 ||
         result.state.removedNodes.length || previousWet.length || result.state.wetStrokes.length ||
         old.strokes.length!==1 || !old.strokes[0].recognitionPending || node.strokes.length!==1 ||
         result.changedStrokes.length!==1 || node.strokes[0]!==s?.id || old.strokes[0].id!==s.id ||
         s.primitive!=='line' || !equalValue(s.originalStrokes?.[0]?.points,old.strokes[0].points))return false;
    }
    let fields = delta || single ? new Set([...result.state.removedNodes,...result.state.nodes.map(node=>node.id)]) : null;
    if (delta) {
      // A worker may reorder unchanged nodes. A sparse patch is valid only
      // when the unmentioned subsequences on the two sides still agree.
      const common=document.nodes.filter(node=>!fields.has(node.id));
      let i=0;
      if (delta.some(id=>!fields.has(id) && common[i++]?.id!==id) || i!==common.length) fields=null;
    }
    const fieldOffsets=single?[slot]:null;
    const before = operation === "compile" || result.symbolChanged || result.formatted ? document.captureHistoryState({fields,fieldOffsets}) : null;
    if (result.state.canvasModeStored === true) document.canvasModeStored = true;
    for(const key of ["strokeLinks","fileLinks","webLinks","strokeTags","strokeWidthModifiers","flashcards","strokeColorGroups","markdownEmbeds"])
      if(result.state[key]&&!equalValue(document[key],result.state[key]))document[key]=result.state[key];
    if (result.state.reserveReferences) require("./retained-content").applyReserveReferences(document, result.state.reserveReferences);
    const existing = new Map();
    const lookup = id => existing.get(id) || document.wetIndex.get(id) || document.content.find(id);
    for (const stroke of result.changedStrokes) {
      const previous=lookup(stroke.id);
      if(previous&&equalValue(previous.points,stroke.points))stroke.points=previous.points;
      existing.set(stroke.id, stroke);
    }
    const wet = result.state.wetStrokes.map(lookup);
    const local=fields && result.live && result.grid.delta && !wet.length && !previousWet.length &&
      document._content?.valid(document) && !result.state.removedNodes.some(id=>!document.nodeIndex.has(id));
    let patch;
    let changedSavedInk=false;
    if (publishFields) {
      const previousNodes = document.nodeIndex;
      const nodes = result.state.nodes.map((node) => {
        const previous = previousNodes.get(node.id);
        const next = { ...node, strokes: node.strokes.map(lookup) };
        if (previous && equalValue(previous.vdb, next.vdb)) next.vdb = previous.vdb;
        if (previous && equalValue(previous, next)) return previous;
        return next;
      });
      if(single){
        const previous=[document.nodes[slot]];
        document.nodes[slot]=nodes[0];
        if(local)patch={previous,next:new Set(nodes)};
      } else if (delta) {
        const changes = new Map(nodes.map(node=>[node.id,node]));
        document.nodes = delta.map(id=>changes.get(id) || previousNodes.get(id));
        if(local){
          const previous=[...fields].map(id=>previousNodes.get(id)).filter(Boolean);
          const hasEllipse=node=>node.primitive==='ellipse' || node.strokes.some(s=>s.ellipse);
          if(!previous.some(hasEllipse) && !nodes.some(hasEllipse))patch={previous,next:new Set(nodes)};
        }
      } else document.nodes = nodes;
      document.separations = result.state.separations || document.separations;
    } else {
      if (existing.size) for(const node of document.nodes)if(node.strokes.some(stroke=>existing.has(stroke.id))) {
        changedSavedInk=true;
        node.strokes=node.strokes.map(stroke=>existing.get(stroke.id) || stroke);
      }
      for (const update of result.nodeGeometry || []) {
        const node = document.getNode(update.id);
        if (node) Object.assign(node, update, { strokes: update.strokes.map(lookup) });
      }
      for (const [id, vdb] of result.nodeVdb || []) {
        const node = document.getNode(id);
        if (node&&!equalValue(node.vdb,vdb)) node.vdb = vdb;
      }
    }
    const stableBarriers=result.grid.delta && !result.grid.barriers && !previousWet.some(isFieldBarrier) && !wet.some(isFieldBarrier);
    if(patch){
      document.replaceRecognizedFields(patch.previous,patch.next,result.grid.barrierCounts);
      if(change)Object.assign(change,patch);
    }else{
      document.wetStrokes = wet;
      document.wetIndex = new Map(wet.map((stroke) => [stroke.id, stroke]));
      if (stableBarriers && delta && document.nodes.length>=savedNodes.length &&
        savedNodes.every((node,i)=>node===document.nodes[i])) {
        document.invalidateAppendedFields(savedNodes,savedNodes.length);
      } else if (stableBarriers && !publishFields && !changedSavedInk && !result.nodeGeometry?.length && !result.nodeVdb?.length) {
        document.invalidateContent({wetOnly:true});
      } else document.invalidateContent();
      document.nodeIndex = new Map(document.nodes.map((node) => [node.id, node]));
    }
    if(result.grid.delta){
      const touched = new Set();
      for (const [id,cells] of result.grid.owners) {
        document.grid.unregisterOwner(id);
        if (document.wetIndex.has(id) || document.nodeIndex.has(id)) {
          document.grid.registerCells(id,cells);
          for (const key of cells) touched.add(key);
        }
      }
      if (result.grid.owners.size || publishFields) document.orderGridOwners(touched,patch ? document.content : null);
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
      this.history.record({ label: "compile", before, after: document.captureHistoryState({fields}) });
    } else if (result.symbolChanged || result.formatted) {
      this.history.record({ label: result.symbolChanged ? "symbols" : "format", before, after: document.captureHistoryState({fields,fieldOffsets}) });
    }
    if (publishFields) this.applyPendingRecognition();
    // Include the initial full worker reply in an otherwise local series.
    // A split, reordering or unrecorded preview invalidates the journal.
    const replaced=patch && result.formatted && patch.previous.length===1 && patch.next.size===1 &&
      savedNodes.length===document.nodes.length && patch.previous[0].id===result.state.nodes[0].id &&
      (single || savedNodes.every((n,i)=>n.id===document.nodes[i].id));
    recordFields(this,savedNodes,replaced?[single?slot:document.content.position(document.nodeIndex.get(patch.previous[0].id))]:null);
    return true;
  }

  getWetVdbPreview(filter) {
    return this.document.getWetVdbPreview(filter);
  }

  bindStrokeToEllipse(stroke, meta) {
    if (this.document.captureInk || stroke.manualTransform) return;
    const index = this.document.content;
    const ellipses = index.primitives('ellipse').filter(item => item.id !== stroke.id && item.ellipse);
    if (!ellipses.length) return;
    if (meta.ellipseId && ellipses.some(item => item.id === meta.ellipseId)) {
      stroke.ellipseId = meta.ellipseId;
      stroke.ellipseGrowthBound = true;
      return;
    }
    // A merged path with pen lifts can contain unrelated, distant ink.
    if (stroke.points.some((point, index) => index > 0 && point.move)) return;
    const inside = ellipses.filter(item => ellipseContainsPoint(item.ellipse, stroke.points[0]))
      .sort((a, b) => a.ellipse.rx * a.ellipse.ry - b.ellipse.rx * b.ellipse.ry);
    if (inside.length) {
      stroke.ellipseId = inside[0].id;
      stroke.ellipseGrowthBound = true;
      return;
    }
    // Separate letters can start outside the boundary. Inherit the enclosure
    // from the same writing run rather than reselecting by its current overlap.
    const flow = writingContext(stroke, index.query(stroke.bbox,8*this.options.cellSize).map(item=>item.ellipseId&&item.primitive==="wave"?{...item,primitive:undefined}:item),
      { ...this.options, canvas: this.document.canvas });
    const peer = flow.peers.filter(item => !item.manualTransform && ellipses.some(ellipse => ellipse.id === item.ellipseId))
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (peer) { stroke.ellipseId = peer.ellipseId; stroke.ellipseGrowthBound = true; }
  }

  addStroke(rawPoints, meta = {}) {
    this.applyPendingRecognition();
    this.recognitionBusy = false;
    this.lastStrokeChange = { nodesChanged: false };
    let stroke = this.document.createStroke(rawPoints, meta);
    if (!stroke) {
      return null;
    }
    if (!this.hasRecognitionInput() && !this.recognitionReplay) this.document.recognitionProfile = this.recognitionSnapshot();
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
    const checkboxEdit=!stroke.sketch&&!this.document.captureInk&&!meta.preserveInk&&this.options.automaticFormatting!==false&&
      require("./checkboxes").checkboxTarget(this.document,stroke,this.strokeInteractionFilter);
    const eraseTargets = meta.skipErase || checkboxEdit ? {active:false,strokeIds:[],highlightIds:[]} : this.previewEraseTargets(meta.erasePoints || stroke.points, meta.eraseState, stroke.sketch);
    if (eraseTargets.active) return this.applyEraseTargets(eraseTargets,meta,stroke.id);
    this.document.canvasModeStored = true;
    const d = this.document;
    const live=d.liveFields && !this.recognitionReplay;
    const fresh = !d.content.aliases.has(stroke.id) && !d.nodeIndex.has(stroke.id) &&
      !d.retainedStrokeIds?.includes(stroke.id) && !d.contentReserves.some(r=>r.ownerStrokeIds?.includes(stroke.id));
    let simple = fresh && !checkboxEdit && !meta.originIds && !meta.originalStrokes && !meta.primitiveSources;
    let before = meta.recordHistory === false ? null : d.captureHistoryState({contact:simple});
    // Promote before the first mutation outside the wet packet. Pending flags
    // and wet removals may already have changed, so keep the original wet list.
    const promote = () => {
      if (!simple) return;
      simple = false;
      if (before) {
        const full=d.captureHistoryState();
        for(const [i,offset] of before.fieldPatch.offsets.entries())full.nodes[offset]=before.nodes[i];
        before = {...full,wetStrokes:before.wetStrokes};
      }
    };
    const ellipseEdits = new Set();
    const retainField = (owner,created=false) => {
      if (!owner || !simple || ellipseEdits.has(owner.id)) return;
      ellipseEdits.add(owner.id);
      if (!before) return;
      before.fieldPatch.remove.push(owner.id);
      if(created)return;
      // The remaining fields only change their derived VDB. Restore recomputes
      // those from the exact ellipse, its neighbours and the original wet list.
      // The wet packet is already in before. Only this field is about to change.
      const offset=d.content.position(owner);
      const at=before.fieldPatch.offsets.filter(i=>i<offset).length;
      before.fieldPatch.offsets.splice(at,0,offset);
      before.nodes.splice(at,0,d.copyHistoryNode(owner));
    };
    const retainEllipse = item => {
      if (d.highlights.length) { promote(); return; }
      retainField(d.content.owner.get(item));
    };
    const saveContact = label => {
      if(live && d.wetIndex.get(stroke.id)===stroke){
        const edit=require('./live-fields').publish(d,stroke,retainField,promote);
        this.lastStrokeChange.nodesChanged=true;
        if(edit && simple)this.lastStrokeChange.field=edit;
      }else if(live && label==='arrow'){
        d.mergeContentNodesByFieldOverlap({...d.mergeOptions,newNodeIds:new Set([d.content.owner.get(stroke)?.id])});
      }
      if (!before) { invalidateFields(d);return; }
      const field=this.lastStrokeChange.field;
      let fieldOffsets=before.fieldPatch?.offsets;
      if(simple && field?.created)fieldOffsets=fieldOffsets.concat(d.nodes.length-1);
      let fields=simple && ellipseEdits.size ? ellipseEdits : null;
      if(simple && field?.removed){
        fields=new Set([...ellipseEdits].filter(id=>d.nodeIndex.has(id)));
        fieldOffsets=[...fields].map(id=>d.content.position(d.nodeIndex.get(id))).sort((a,b)=>a-b);
      }
      const after = d.captureHistoryState({contact:simple,fields,fieldOffsets});
      if(simple && field?.removed)after.fieldPatch.remove=[...ellipseEdits];
      this.history.record({label,strokeId:stroke.id,before,after});
      recordFields(this,d.nodes,simple && field && !field.removed && !this.lastStrokeChange.grownFields ? after.fieldPatch.offsets : null);
      d.lastContactSnapshot = simple ? after : null;
      if (simple && (!ellipseEdits.size || this.lastStrokeChange.grownFields) && (!stroke.primitive || stroke.primitive==='wave') && !stroke.barrier && after.wetStrokes.length===before.wetStrokes.length+1 &&
          before.wetStrokes.every((item,i)=>item===after.wetStrokes[i] || item.id===after.wetStrokes[i].id)) this.lastStrokeChange.appended = stroke;
    };
    const record = label => {
      // Include enclosure growth in the stroke's own history entry and redraw
      // saved ellipses at pen-up, without waiting for a cancellable preview.
      this.adaptEllipses(retainEllipse);
      if (stroke.primitive === 'wave') inheritWaveColor(stroke, { index:this.document.content, cellSize: this.document.cellSize });
      // A pending-ink replay temporarily removes every source in the batch.
      // Resolve lineage only when all replacements exist, just like links.
      if(!simple && !meta.deferLinkPruning){pruneStrokeLinks(this.document);this.highlights.reconcile();}
      saveContact(label);
    };
    stroke.startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : stroke.createdAt;
    // Erasing is the only gesture interpreted on the sketch layer.
    if (stroke.sketch) {
      this.recentGestureStrokes = [];
      this.document.addWetStroke(stroke);
      saveContact('stroke');
      return stroke;
    }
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
      const startedAt=stroke.startedAt;
      const recent=this.recentGestureStrokes.filter(item=>{
        const current=d.wetIndex.get(item.id) || live && d.content.find(item.id);
        return current && !current.primitive && !current.manualTransform && !current.writingText && item.createdAt<=startedAt &&
          sameInkKind(stroke,current) && require('./cooperative').equalValue(current.points,item.points);
      });
      const windowStart=recent.reduce((earliest,item)=>startedAt-item.createdAt<=ARROW_GAP_MS?Math.min(earliest,item.startedAt??item.createdAt):earliest,startedAt);
      this.recentGestureStrokes=recent.filter(item=>windowStart-item.createdAt<=ARROW_GAP_MS);
      const raw={...stroke,points:stroke.points.map(point=>({...point}))},arrow=this.options.arrowGestures?recognizeArrow(stroke,this.recentGestureStrokes,startedAt):null;
      const originals=arrow?.stroke?[raw,...d.content.resolve(arrow.consumed,true)]:[];
      if(arrow?.stroke&&canCombineSources(originals,this.document.strokeLinks,this.document.strokeTags,this.document.flashcards,this.document.strokeWidthModifiers,this.document.fileLinks,this.document.strokeColorGroups,this.document.markdownEmbeds,this.document.contentReserves,this.document.webLinks)){
        promote();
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
    const existing = id => this.document.content.direct.get(id)?.some(item =>
      (!item.primitive || item.primitiveDraft === true) && !item.preserveInk && !item.writingText);
    const startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : stroke.createdAt;
    stroke.startedAt = startedAt;
    if(meta.writingText)stroke.writingText=true;
    const nearby=d.content.query(stroke.bbox,8*this.options.cellSize);
    const writingOptions={...this.options,canvas:d.canvas,symbolPair:(a,b)=>this.symbolMatcher?.isSymbolPair(a,b)};
    const crossbars=crossbarPeers(stroke,nearby,writingOptions);
    const flow=crossbars.length ? {text:true,peers:crossbars} : writingContext(stroke,nearby,writingOptions);
    const keepWriting=()=>{
      for(const peer of flow.peers)if(!peer.writingText && d.content.owner.has(peer)){
        if(live)retainField(d.content.owner.get(peer));else promote();
      }
      markWriting([stroke,...flow.peers]);
      if(live)for(const peer of flow.peers){delete peer.recognitionPending;d.content.pending.delete(peer);}
      this.recentGestureStrokes=this.recentGestureStrokes.filter(item=>
        !flow.peers.some(peer=>peer.id===item.id));
      this.document.addWetStroke(stroke);
      record("stroke");
      return stroke;
    };
    if(crossbars.length){
      // A preview may already have assembled the first two sides. Restore
      // their individual pen paths in this same contact/undo transaction.
      const fitted=crossbars.filter(peer=>peer.primitive);
      if(fitted.length){
        promote();
        d.removeStrokes(fitted.map(s=>s.id),null,{preserveLinks:true});
        for(const peer of fitted)for(const source of peer.originalStrokes){
          d.addWetStroke({...source,writingText:true,...(peer.ellipseId?{ellipseId:peer.ellipseId}:{})});
        }
        if(live)require('./cooperative').drain(require('./live-fields').publishLegacy(d));
        this.lastStrokeChange.nodesChanged=true;
      }
      return keepWriting();
    }
    if((flow.text&&flow.peers.some(peer=>peer.writingText))||stroke.writingText)return keepWriting();
    let curvesRejected = false;
    if(deferLines&&!flow.text){
      // Enclosures and waves settle at pen-up even for dense tablet streams;
      // both detectors bound their analysis independently of source density.
      const {straightenEllipseStroke,straightenWaveStroke}=require("./primitives");
      const immediate=straightenEllipseStroke(stroke,this.options)||straightenWaveStroke(stroke,this.options);
      curvesRejected = !immediate;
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
    this.recentGestureStrokes = this.recentGestureStrokes.filter((item) => existing(item.id) &&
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
        const source=this.document.getWetStroke(id) || live && d.content.find(id);
        if(source && live)retainField(d.content.owner.get(source));
        if(source&&!source.primitive){source.writingPending=true;source.pendingPrimitive=true;}
      }
      writingPending=true;
      arrow={pending:true};
    }
    if (arrow?.stroke && !canCombineSources([stroke,...this.getContentStrokes().filter(item=>arrow.consumed.includes(item.id))],this.document.strokeLinks,this.document.strokeTags,this.document.flashcards,this.document.strokeWidthModifiers,this.document.fileLinks,this.document.strokeColorGroups,this.document.markdownEmbeds,this.document.contentReserves,this.document.webLinks)) arrow=null;
    if (arrow && arrow.stroke) {
      promote();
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
    const targets = (ends,radius) => {
      const index = this.document.content, candidates = index.query(computeBBox(ends),radius);
      if (!candidates.length) return [];
      const latestContact = index.latestInkAt(startedAt);
      return candidates.flatMap(item => {
        const node = index.owner.get(item);
        if(live && node && item.recognitionPending && !item.manualTransform && !item.writingText && !node.topology &&
            !node.autoMergeLocked && startedAt-item.createdAt<=4000)return [{stroke:item,owner:node}];
        if (!node) return item.writingText ? [] : [{stroke:item,
          expired:item.primitive === 'line' && item !== latestContact && startedAt-item.createdAt > 4000}];
        if ((node.kind !== 'line' && node.kind !== 'shape') || node.strokes.length !== 1) return [];
        return [{node,latest:item === latestContact,stroke:{...item,primitive:node.primitive || item.primitive}}];
      });
    };
    let snapped = arrow && arrow.pending || this.options.geometrySnap === false ? null : snapPrimitiveStroke(stroke, targets, {
      ...this.options,
      fitProfile: this.primitiveCache,
      deferLines,
      isPendingSymbolPath: this.symbolMatcher
        ? item => this.symbolMatcher.isPendingPath(item, "line", this.document.cellSize) : undefined
    });
    if (snapped?.targets.length && numericRetracing(rawStroke, this.recentGestureStrokes)) snapped = null;
    if (snapped?.targets.length && !canCombineSources([rawStroke,...snapped.targets.map(item=>item.stroke)],this.document.strokeLinks,this.document.strokeTags,this.document.flashcards,this.document.strokeWidthModifiers,this.document.fileLinks,this.document.strokeColorGroups,this.document.markdownEmbeds,this.document.contentReserves,this.document.webLinks)) snapped=null;
    if(snapped&&deferLines&&!meta.resolveWriting&&uncertainPrimitive(snapped.stroke,this.options)){
      writingPending=true;
      // Retain every original side; no speculative merge consumes pen paths.
      for(const target of snapped.targets)if(!target.stroke.primitive){
        if(live && target.owner)retainField(target.owner);
        target.stroke.writingPending=true;target.stroke.pendingPrimitive=true;
      }
      snapped=null;
    }
    if (snapped) {
      if (snapped.targets.length) promote();
      stroke = require("./checkboxes").fitCheckbox(snapped.stroke,this.options) ||
        (this.options.gridSnap === false ? snapped.stroke : magnetizeStroke(snapped.stroke, this.document.canvas));
      for (const target of snapped.targets) {
        if(target.owner)this.document.removeStrokes([target.stroke.id],null,{preserveLinks:true});
        else if (!target.node) this.document.removeWetStroke(target.stroke.id,{preserveHighlights:true});
      }
    }
    if (deferLines && !snapped && !arrow?.pending) {
      // Large standalone shapes are confident at pen-up. Letter-scale shapes
      // get a short look-ahead; unrelated lines retain their ordinary preview,
      // except the deliberate >24-cell flourish.
      // The standalone pass changes only line length and grid snapping. Reuse
      // a negative curve test, but reconsider fits reserved for symbols.
      const primitive = extractPrimitives([stroke], { ...this.options,
        ...(curvesRejected ? {recognizeWaves:false,recognizeEllipses:false} : {}),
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

  setScratchSensitivity(value) {
    // An input preference, independent of the recognition profile of wet ink.
    this.options.scratchSensitivity = normalizeScratchSensitivity(value);
  }

  // Both recognizers commit the same transaction. In particular a hardware
  // contact never needs a synthetic stroke, id, checkbox test or lasso.
  applyEraseTargets({strokeIds,highlightIds},meta={},strokeId) {
    const d=this.document;
    this.recentGestureStrokes=[];
    if (d.captureInk || (!strokeIds.length && !highlightIds.length))
      return {gesture:'erase',erasedStrokeIds:[],erasedHighlightIds:[],changed:false};
    d.canvasModeStored=true;
    const before=meta.recordHistory===false?null:d.captureHistoryState();
    this.lastStrokeChange={nodesChanged:true};
    if (strokeIds.length) d.removeStrokes(strokeIds);
    this.highlights.delete(highlightIds,{recordHistory:false});
    if (!meta.deferLinkPruning) { pruneStrokeLinks(d);this.highlights.reconcile(); }
    if (before) {
      this.history.record({label:'erase',strokeId,before,after:d.captureHistoryState()});
      recordFields(this,d.nodes,null);
    } else invalidateFields(d);
    d.lastContactSnapshot=null;
    return {gesture:'erase',erasedStrokeIds:strokeIds,erasedHighlightIds:highlightIds};
  }

  previewErase(points, state = null, sketchOnly = false) {
    // Visibility/protection filters the victims, never the gesture itself.
    if ((!this.options.scratchErase && state?.eraseMode!=='hardware') || this.document.captureInk) return [];
    state ||= { active: false };
    state.sensitivity ??= this.options.scratchSensitivity;
    state.sketch ??= sketchOnly;
    const maxWidth = require('./ink-style').PEN_WIDTH_MAX * (1 + require('./stroke-width-modifiers').STROKE_WIDTH_MAX/100);
    return findEraseTargets(points, box => this.document.content.query(box, eraseTolerance(maxWidth)).filter(stroke =>
      (!sketchOnly || stroke.sketch) && this.strokeInteractionFilter?.(stroke)!==false &&
      (!this.eraseTargetFilter || this.eraseTargetFilter(stroke))), state, stroke => this.widths.width(stroke));
  }

  previewEraseTargets(points,state = null, sketchOnly = false) {
    const result = {active:false,strokeIds:[],highlightIds:[],regions:[],revision:this.highlights.revision};
    if ((!this.options.scratchErase && state?.eraseMode!=='hardware') || this.document.captureInk) return result;
    state ||= {active:false};
    result.strokeIds = this.previewErase(points,state,sketchOnly).map(stroke => stroke.id);
    result.active = state.active === true;
    result.highlightIds = findHighlightEraseTargets(points,this.highlights,state,{
      // Painting and protection are independent. An explicit erase filter must
      // never override hidden comments or closed-answer interaction protection.
      isFragmentVisible:(fragment,mark) => (!sketchOnly || !!mark.sketch) && this.highlightInteractionFilter?.(fragment,mark) !== false &&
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
    const push = (item,source) => {
      contacts.push({item,source,createdAt:source.createdAt});
      contacts.sort((a,b)=>a.createdAt-b.createdAt);
      if (contacts.length>2) contacts.shift();
    };
    const visit = item => {
      if (item.createdAt > startedAt || (contacts.length === 2 && item.createdAt < contacts[0].createdAt)) return;
      for (const source of item.originalStrokes?.slice(-2) || [item]) push(item,source);
    }
    for (const item of this.document.wetStrokes) visit(item);
    const index=this.document.content;
    if (index.savedContacts && startedAt>=index.lastSavedTime) {
      for (const {item,offset} of index.savedContacts) push(item,offset<0 ? item : item.originalStrokes[offset]);
    } else if (contacts.length < 2 || !(contacts[0].createdAt > index.lastSavedTime)) {
      for (const node of this.document.nodes) for (const item of node.strokes) visit(item);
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
      if(!canCombineSources(originals,this.document.strokeLinks,this.document.strokeTags,this.document.flashcards,this.document.strokeWidthModifiers,this.document.fileLinks,this.document.strokeColorGroups,this.document.markdownEmbeds,this.document.contentReserves,this.document.webLinks))continue;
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
    // Synchronous clients do not have the view's post-compile preparation.
    if (this.document.nodes.length>256) {
      this.document.content.prepareSpatial();
      if (!this.document._ellipseGroups) this.adaptEllipses(null,true);
    }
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
    const fitted = this.document.content.find(input.strokeId);
    if (!fitted?.primitive || fitted.primitive === "symbol" || fitted.primitive === "checkbox") return;
    const source = fitted.originalStrokes?.find(item => item.id === input.strokeId);
    if (!source) return;
    // Undo just the latest contact's fit. Earlier sides keep their exact draft
    // state and can still accept a replacement side from either direction.
    const raw = { ...source, bbox:computeBBox(source.points), preserveInk:true };
    const { expandFields } = require('./history');
    const formatted = this.document.captureHistoryState();
    const pending = compiled ? expandFields(latest.before,formatted.nodes) : formatted;
    const before = expandFields(input.before,pending.nodes);
    const original = before.contact ? {...pending,...before} : {...before};
    delete original.contact;
    let state = { ...original, wetStrokes:original.wetStrokes.concat(raw) };
    if(this.document.liveFields){
      const d=new GraphiteDocument(this.options);
      d.liveFields=true;d.mergeOptions=this.document.mergeOptions;
      d.restoreState(original);
      d.addWetStroke(raw);
      require('./live-fields').publish(d,raw);
      state=d.captureHistoryState();
    }
    this.history.splitFormatting(compiled ? 2 : 1, {...input,before:original}, state, formatted);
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
    if (!entry.exactGeometry && entry.label !== "field-profile") this.adaptEllipses();
    return entry.label;
  }

  preserveRejectedFormatting() {
    if (!this.rejectedFormattingIds.size) return;
    for(const stroke of require("./retained-content").retainedStrokes(this.document)){
      if(stroke.primitive||!this.rejectedFormattingIds.has(stroke.id))continue;
      stroke.preserveInk=true;
      delete stroke.pendingPrimitive;delete stroke.writingPending;delete stroke.recognitionPending;
      this.document._content?.pending.delete(stroke);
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

  hasContent() { return !!(this.document.wetStrokes.length || this.document.nodes.some(node=>node.strokes.length) || this.document.highlights.length || this.document.contentReserves.length); }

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
    const previous = this.document.canvas;
    // Free-canvas thumbnail dimensions do not define the size of a new sheet.
    const canvas = options?.mode && options.mode !== previous.mode
      ? { height: previous.height, cellSize: previous.cellSize } : previous;
    this.document.canvas = normalizeCanvas({ ...canvas, ...options }, this.options.cellSize);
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



