const { tr, setLanguage, getLanguage } = require('../engine/i18n');
const { Modal, Scope, Plugin, PluginSettingTab, Setting, FileView, TextFileView, Notice, TFolder, FileSystemAdapter, normalizePath, setIcon, MarkdownRenderer, Component, Platform, apiVersion, getLanguage: getObsidianLanguage } = require("obsidian");
const { GraphiteEngine } = require("../engine/index.js");
const { BackgroundEngine } = require("../engine/background.js");
const { yieldToHost } = require('../engine/cooperative');
const { bboxCenter, prepareInk } = require("../engine/geometry");
const vdbRuns = require('./vdb-runs');
const { InkPath, strokePathData } = require("./stroke-path");
const { EllipseMotion } = require("./ellipse-motion");
const { finishMenuExits } = require("./menu-motion");
const { CanvasCursor, RAW_MOTION_DEFAULT_MS } = require("./canvas-cursor");
const { SmoothValue } = require("./smooth-value");
const { PenSmoothing } = require("./pen-smoothing");
const { normalizePenSettings, samePenSettings, snapshotPenInk } = require("./pen-settings");
const { PenSettingsPopover } = require("./pen-settings-popover");
const { InkDynamicsSession } = require("./ink-dynamics");
const { InkPressureInput } = require("./ink-pressure-input");
const { InkOutlinePath, prepareStrokePath, handwritingStroke, inkPaintedBounds, retainLiveOutline } = require("./ink-outline");
const { InkPaints } = require("./ink-paints");
const { RenderFrames, readCamera, cameraLayout } = require('./render-frames');
const { createInkTiles } = require('./ink-tiles');
const { baseStrokeWidth, assignedStrokeColor, effectiveStrokeColor } = require("../engine/ink-style");
const { HighlightRenderer } = require("./highlights/renderer");
const { highlightSnapshot } = require("../engine/highlights");
const { compoundPath: eraseRegionPathData } = require("../engine/highlight-geometry");
const { activateEraseGesture } = require("../engine/erase-gesture");
const { sourceIndex, resolveAnchor } = require("../engine/highlight-anchors");
const { PressurePieMenu, normalizePieSettings, PIE_SECTORS, pieSectorForPen, PIE_RELEASE_GRACE_MS, PIE_RELEASE_HOLD_MS } = require("./pie-menu");
const { BeginnerHint } = require('./beginner-hint');
const { createPenPressureSource } = require("./native-pen-pressure");
const { createAlternativeActionRegistry } = require("./alternative-actions");
const { runAlternativeTool } = require("./alternative-tools");
const { ColorFeedback } = require("./alternative-tools/color-feedback");
const { AlternativeActionMenu } = require("./alternative-menu");
const { AlternativeButtonGesture } = require("./alternative-button");
const { SymbolSuggestionIndicator } = require("./symbol-suggestion");
const { captureInputDiagnostics } = require("./input-diagnostics");
const { normalizeInput, singleButton } = require('./input/input-profile');
const { lowerKey, mapped, reserved } = require('./input/key-bindings');
const { ButtonSources, KEY, BARREL } = require('./input/button-sources');
const { ToolHost, TOOL_DEFINITIONS } = require("./tools");
const { UpperButton } = require("./upper-button");
const { renderJoins } = require("./tools/overlay");
const { StrokeLinkController } = require("./stroke-links/controller");
const { VaultTagIndex } = require("./obsidian-tags/vault-index");
const { NativeTagBridge } = require("./obsidian-tags/native-bridge");
const { ReferenceUpdater } = require("./obsidian-files/reference-updater");
const { BacklinksAdapter } = require("./obsidian-files/backlinks-adapter");
const { GraphCompatibility } = require("./obsidian-graph/compatibility");
const { NativeGraphAdapter } = require("./obsidian-graph/native-graph-adapter");
const { StrokeTagPicker } = require("./stroke-tags/picker");
const { StrokeFilePicker } = require("./stroke-files/picker");
const { FlashcardController } = require("./flashcards/controller");
const { MarkdownEmbedRenderer } = require("./markdown-embeds/renderer");
const { MarkdownEmbedPicker } = require("./markdown-embeds/picker");
const { FoldEditor } = require("./markdown-embeds/fold-editor");
const { ContentReservePanel } = require("./content-reserves/panel");
const { renderBackdrops } = require("./stroke-tags/backdrops");
const { resolvesStroke } = require("../engine/stroke-identity");
const { renderCallouts } = require("./callouts/renderer");
const { CALLOUT_OPACITY } = require("../engine/callouts");
const { ColorPicker } = require("./colors/picker");
const { themeCSS, invalidateThemeColors, themeKey } = require("./colors/theme-palette");
const { COMMENT_OPACITY, isComment } = require("../engine/comment-ink");
const { CommentControl } = require("./comments/control");
const { HudButtonInput } = require("./hud-button-input");
const { SplashScreen } = require("./splash/screen");
const { Resource } = require('./content/resource');
const { readFunding } = require('./content/funding');
const { readNews, catalog: newsCatalog } = require('./content/news');
const { FundingWidget } = require('./onboarding/funding');
const { SplashInputGate } = require("./splash/input-gate");
const { supportSessionFor } = require("./splash/support-feedback");
const { CommentPreferences } = require("./comments/preferences");
const { normalizeSymbolSettings, missingCalibration, importSamples } = require("../engine/symbol-templates");
const { SettingsStore } = require("./settings/store");
const { createDeviceStorage } = require("./settings/storage");
const { applySettings } = require("./settings/apply");
const { createSettingsTab } = require("./settings/tab");
const { normalizeRecognition } = require("../engine/recognition-options");
const { documentFieldState } = require("../engine/field-profile");
const { FACTORY_DEFAULTS } = require("./default-preferences");
const GraphiteSettingsTab = createSettingsTab(PluginSettingTab,Setting);

const VIEW_TYPE = "graphite-canvas";
const EXTENSIONS = ["gph", "graphite"];
const SVG_NS = "http://www.w3.org/2000/svg";
// Use the JSON string length so choosing a write path doesn't flatten it.
// Native UTF-8 conversion can already stall a frame on a 5 MB ink page.
const BINARY_SAVE_MIN_CHARS = 4 * 1024 * 1024;
const VDB_PREVIEW_DELAY_MS = 1500;
const PRIMITIVE_PREVIEW_DELAY_MS = 650;
const INLINE_RECOGNITION_POINTS = 192;
const { WRITING_SETTLE_MS } = require("../engine/writing-flow");
const MIN_SURFACE_HEIGHT = 2400;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const NOTEBOOK_DEFAULT_ZOOM = 1.49;
const FREE_ZOOM_STEPS = [1, NOTEBOOK_DEFAULT_ZOOM, .5];
const PAPER_ZOOM_STEPS = [NOTEBOOK_DEFAULT_ZOOM, 2, 1];
function nextZoomStep(document, target, last) {
  const mode = document.canvas.mode, steps = mode === 'a4-grid' ? PAPER_ZOOM_STEPS : FREE_ZOOM_STEPS;
  const matches = value => Math.abs(target - value) <= 1e-6;
  const resume = last?.document === document && last.mode === mode && matches(last.target);
  const base = matches(steps[0]);
  const index = base ? 1 : resume ? (last.index + 1) % steps.length : 0;
  return {document, mode, index, target:steps[index], reset:!resume && !base};
}
const ZOOM_STEP = 1.2;
const ZOOM_DECAY_MS = 90;
const {velocity, WINDOW_MS:PAN_VELOCITY_WINDOW_MS, DECAY_MS:PAN_INERTIA_DECAY_MS} = require('./input/navigation-velocity');
const PAN_INERTIA_REMAINDER_PX = 0.01;
const ALTERNATIVE_PAN_EASE_PX = 12;
const LOWER_TAP_MAX_MS = 250;
const LOWER_DOUBLE_TAP_MS = 350;
// Key-mapped tablet buttons may report a tip lift before the key edge and
// another contact at release. Keep only this brief, spatially linked input.
const PAN_INK_RETRACT_MS = 350;
const PAN_INK_RETRACT_PX = 96;
const PAN_CONTACT_DOT_MS = 150;
const PAN_CONTACT_DOT_PX = 10;
const PAN_HUION_RELEASE_GRACE_MS = 140;
const PAN_RECONTACT_PX = 12;
const NODE_COLORS = ["#5b8def", "#e07a5f", "#3aa675", "#9b7ede", "#d9a441", "#4aa3c2"];
const ACCENT_INK_COLOR = Object.freeze({ kind: "theme", role: "red" });
const { normalizeAppearance, applyAppearanceCSS, retainDocumentAppearance, releaseDocumentAppearance } = require("./appearance");
function createSvgElement(tag, attributes) {
  const element = document.createElementNS(SVG_NS, tag);
  if (attributes) {
    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, String(value));
    }
  }
  return element;
}

function emptyElement(element) {
  while (element && element.firstChild) {
    element.removeChild(element.firstChild);
  }
}

// `button` also identifies the button that was just released. Raw and
// regular copies of that release must never start another press or pan.
function secondaryButtonDown(event) {
  return (event.buttons & 2) !== 0 || (event.type === "pointerdown" && event.button === 2);
}

function panContactDot(points, zoom, elapsed) {
  if (!points?.length || points.length > 256 || elapsed > PAN_CONTACT_DOT_MS) return false;
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    length += Math.hypot(points[i].x - points[i-1].x, points[i].y - points[i-1].y) * zoom;
    if (length > PAN_CONTACT_DOT_PX) return false;
  }
  return true;
}

class InputDiagnosticsModal extends Modal {
  constructor(app, report) {
    super(app);
    this.report = JSON.stringify(report, null, 2);
    this.summary = `${report.summary} · Windows Native: ${report.nativeStatus}${report.overflow?tr(" · Достигнут предел записи", " · Recording limit reached"):''}`;
  }

  onOpen() {
    this.modalEl?.classList.add('graphite-diagnostics-modal');
    this.contentEl.createEl("h2", { text: tr("Диагностика ввода", "Input diagnostics") });
    this.contentEl.createEl("p", { text: this.summary });
    const field = this.contentEl.createEl("textarea");
    field.value = this.report;
    field.readOnly = true;
    this.contentEl.createEl("button", { text: tr("Скопировать отчёт", "Copy report") }).addEventListener("click", async () => {
      try {
        await field.ownerDocument.defaultView.navigator.clipboard.writeText(this.report);
        new Notice(tr("Отчёт скопирован.", "Report copied."));
      } catch (error) {
        field.focus(); field.select();
        new Notice(tr("Нажмите Ctrl+C, чтобы скопировать выделенный отчёт.", "Press Ctrl+C to copy the selected report."));
      }
    });
  }

  onClose() { this.contentEl.empty(); }
}

class GraphiteView extends (FileView || TextFileView) {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    const settings = plugin && plugin.debugSettings ? plugin.debugSettings : {};
    this.settingsCellSize = settings.cellSize;
    this.engine = new GraphiteEngine({
      ...normalizeRecognition(settings), legacyFieldDefaults:settings.legacyFieldDefaults,
      cellSize: settings.cellSize,
      paddingCells: settings.paddingCells,
      smoothingCells: settings.smoothingCells,
      blockingMaxGapCells: settings.blockingMaxGapCells,
      clusterXRadiusFast: settings.clusterXRadiusFast,
      clusterXRadiusSlow: settings.clusterXRadiusSlow,
      clusterYRadius: settings.clusterYRadius,
      fastTimeGapMs: settings.fastTimeGapMs,
      lineTolerancePx: settings.lineTolerancePx,
      lineMinVoxels: settings.lineMinVoxels,
      lineSensitivity: settings.lineSensitivity,
      ellipseSensitivity: settings.ellipseSensitivity,
      scratchErase: settings.scratchErase,
      scratchSensitivity: settings.scratchSensitivity,
      arrowGestures: settings.arrowGestures,
      deferPrimitives: true,
      liveFields: true,
      symbols: plugin?.runtimeSymbolSettings?.()
    });
    this.engine.setCanvas({ mode: settings.newCanvasMode || "a4-grid" }, { initialized: false });
    this.canvasOrigin = { x: 0, y: 0 };
    this.surfaceWidth = 0;
    this.zoom = this.engine.document.canvas.mode === "a4-grid" ? NOTEBOOK_DEFAULT_ZOOM : 1;
    this.smoothZoom = settings.smoothZoom !== false;
    this.smoothScroll = settings.smoothScroll !== false;
    this.pressureMode = settings.pressureSource || FACTORY_DEFAULTS.pressureSource;
    this.input = normalizeInput(settings.input);
    this.lastCursorPosition = null;
    this.penZoomPoint = null;
    this.zoomMotion = null;
    this.zoomFrame = null;
    this.zoomPreview = null;
    this.motionQuery = null;
    this.wheelScroll = null;
    this.wheelScrollFrame = null;
    this.layoutKey = null;
    this.ready = false;
    this.documentLoaded = false;
    this.penId = "primary-pen";
    this.sketchMode = false;
    this.upperButton = new UpperButton(this, globalThis);
    this.lowerSources = new ButtonSources(globalThis);
    this.inputRouter = new (require('./input/input-router').InputRouter)(this,globalThis);
    this.touch = new (require('./input/touch-gestures').TouchGestures)(this,globalThis);
    this.hardwareEraser = new (require('./input/hardware-eraser').HardwareEraser)(this,globalThis);
    this.singleButton=this.inputRouter.single;
    this.commentVisibility = false;
    this.commentRevision = 0;
    this.engine.commentVisibilityFilter = this.engine.strokeInteractionFilter = stroke => this.isStrokeVisible(stroke);
    this.engine.eraseTargetFilter = stroke => this.isStrokeVisible(stroke) && !this.flashcards?.protects(stroke);
    this.engine.highlightVisibilityFilter = fragment => this.isHighlightFragmentVisible(fragment);
    this.engine.highlightInteractionFilter = (fragment, mark) => this.isHighlightFragmentVisible(fragment) &&
      !this.flashcards?.renderer.fragmentProtected(fragment, mark);
    this.drawing = false;
    this.activePoints = null;
    this.activeSmoothing = null;
    this.activeInk = null;
    this.activeDynamics = null;
    this.activeOutline = null;
    this.activeHighlight = null;
    this.activeErasePoints = null;
    this.activePath = null;
    this.activePointerId = null;
    this.surfaceHeight = MIN_SURFACE_HEIGHT;
    this.pendingCanvasHeight = 0;
    this.lastSerializedData = null;
    this.dirty = false;
    this.changeVersion = 0;
    this.saveTask = null;
    this.previewJob = null;
    this.vdbPreviewTimeout = null;
    this.primitivePreviewTimeout = null;
    this.strokePaths = new Map();
    this.ellipseMotion = new EllipseMotion(this, performance);
    this.colorFeedback = new ColorFeedback(this, createSvgElement);
    this.pathCache = new Map();
    this.renderedNodes = new Map();
    this.wetRendered = new Map();
    this.activeRenderFrame = null;
    this.wetPreviewFrame = null;
    this.erasePreviewFrame = null;
    this.erasePreviewIds = new Set();
    this.cancelledErasePointer = null;
    this.eraseLowerKeyHeld = false;
    this.eraseRegionPath = null;
    this.pressMode = null;
    this.pieMenu = null;
    this.alternativeMenu = null;
    this.symbolSuggestion = null;
    this.lastPenSample = null;
    this.nativeBarrel = null;
    this.panContact = null;
    this.recentPanInk = null;
    this.alternativeButton = new AlternativeButtonGesture({
      onPan: sample => { this.alternativeMenu?.close(); this.startAlternativePan(sample); },
      onTap: press => {
        if (!this.toolHost?.mode && (!press.writingTap || press.opensShapeMenu)) this.confirmAlternativeAction();
      }
    });
    this.activeInkPath = null;
    this.panState = null;
    this.panInertiaFrame = null;
    this.panInertia = null;
    this.cameraOffset = { x:0, y:0 };
    this.lowerKeyHeld = false;
    this.resetLowerTaps();
    this.activePointerSample = null;
  }

  getViewType() {
    return VIEW_TYPE;
  }

  getDisplayText() {
    return this.file ? this.file.basename : "Graphite";
  }

  getIcon() {
    return "pencil";
  }

  get inkColor() {
    return !this.engine.document.captureInk && this.penId === "accent-pen" ? this.preferences?.appearance?.accentInk || ACCENT_INK_COLOR : null;
  }

  get commentInk() { return !this.engine.document.captureInk && this.penId === "comment-pen"; }
  get commentsVisible() { return this.commentInk || this.commentVisibility; }
  get huionFix() { return (this.pieMenu?.settings || this.plugin?.debugSettings?.pieMenu)?.huionFix === true; }
  get storageBusy() { return this._storageBusy; }
  set storageBusy(value) { this._storageBusy = value; this.beginnerHint?.invalidate(); this.syncQuickSetup(); }
  get panReleaseGraceMs() { return this.huionFix ? PAN_HUION_RELEASE_GRACE_MS : PIE_RELEASE_GRACE_MS; }
  get navigationBusy() {
    return Boolean(this.lowerKeyHeld || this.panState || this.alternativeButton.press || this.panInertia ||
      this.touch.navigating || this.zoomPreview || this.zoomMotion || this.wheelScroll || this.strokeLinks?.navigation.motion);
  }
  get recognitionPaused() {
    return !this.ready || !this.documentLoaded || this.closing || this.session?.readOnly || this.storageBusy || this.drawing || this.navigationBusy || this.widthSession || this.colorPicker?.session ||
      this.foldEditor?.session || this.embedPicker?.session || this.reservePanel?.session || this.markdownEmbeds?.reading ||
      this.hardwareEraser.active || this.toolHost?.busy || this.toolHost?.defersDocumentWork;
  }
  isStrokeVisible(stroke) { return !isComment(stroke) || this.commentsVisible; }
  isHighlightFragmentVisible(fragment) {
    if (!fragment.anchor) return true;
    const document = this.engine.document;
    const references = [document, document.wetStrokes, document.nodes, document.contentReserves,
      document.wetStrokes.length, document.nodes.length];
    if (!this.highlightOwners || references.some((value, i) => value !== this.highlightOwners.references[i]))
      this.highlightOwners = { references, index: sourceIndex(document) };
    const owners = resolveAnchor(fragment, this.highlightOwners.index);
    return !owners.length || owners.some(owner => this.isStrokeVisible(owner.stroke));
  }
  selectableStrokes(strokes) {
    const visible = strokes.filter(stroke => this.isStrokeVisible(stroke));
    return this.flashcards ? this.flashcards.selectable(visible) : visible;
  }
  toggleComments() {
    if (this.inputBlocked() || this.commentInk || this.drawing || this.panState || this.toolHost?.busy) return false;
    const next = !this.commentsVisible;
    if (this.plugin?.commentPreferences && this.file?.path) return this.plugin.commentPreferences.set(this.file.path, next);
    this.commentVisibility = next; this.refreshCommentVisibility(); return true;
  }
  refreshCommentVisibility() {
    if (this.drawing || this.panState || this.toolHost?.busy) { this.pendingCommentVisibility = true; return; }
    this.pendingCommentVisibility = false;
    if (this.plugin?.commentPreferences) this.commentVisibility = this.plugin.commentPreferences.get(this.file?.path);
    const visible = this.commentsVisible;
    if (visible === this.lastCommentVisibility) { this.commentControl?.sync(); return; }
    // Read the camera before changing styles. Offscreen ink settles directly;
    // hundreds of invisible opacity transitions must not compete with the HUD.
    const rect = this.svg?.getBoundingClientRect(), pane = this.scrollEl?.getBoundingClientRect();
    this.commentMotionViewport = rect && pane ? { minX: this.canvasOrigin.x + (pane.left - rect.left) / this.zoom,
      minY: this.canvasOrigin.y + (pane.top - rect.top) / this.zoom, maxX: this.canvasOrigin.x + (pane.right - rect.left) / this.zoom,
      maxY: this.canvasOrigin.y + (pane.bottom - rect.top) / this.zoom } : null;
    this.commentControl?.sync();
    this.lastCommentVisibility = visible; this.commentRevision++;
    this.colorPicker?.close(false); this.tagPicker?.close(); this.filePicker?.close();
    this.embedPicker?.close(); this.reservePanel?.close();
    this.alternativeMenu?.reset(); this.symbolSuggestion?.reset(); this.colorFeedback.clear();
    this.strokeLinks?.reset(); this.flashcards?.cancelContact(); this.flashcards?.closeMenu();
    this.foldEditor?.close(); this.markdownEmbeds?.cancelTap();
    this.toolHost?.cancelGesture();
    if (this.toolHost) { this.toolHost.selectedIds = []; this.toolHost.selectedHighlightIds = []; this.toolHost.bbox = null; this.toolHost.overlayFields = null; }
    this.clearErasePreview();
    if (!this.ready) return;
    // Visibility is presentation state: keep the existing stroke/text DOM and
    // path geometry. Only interaction surfaces and visibility-dependent extras
    // need refreshing; a full render used to invalidate every compiled field.
    const nodes = this.engine.getNodes(), nodeMap = new Map(nodes.map(node => [node.id, node]));
    if (!this.nodeViewport && nodes.some(node => !this.renderedNodes.has(node.id))) { this.renderAll(); return; }
    for (const stroke of this.engine.getWetStrokes()) {
      const path = this.strokePaths.get(stroke.id); if (path && isComment(stroke)) this.styleCommentInk(path, stroke);
    }
    for (const batch of this.wetCommentBatches || []) this.styleCommentBatch(batch);
    for (const node of nodes) {
      const rendered = this.renderedNodes.get(node.id);
      if (rendered) this.refreshNodeComments(node, nodeMap, rendered);
    }
    this.strokeLinks?.sync(); this.syncAlternativeMenu();
    if (this.engine.tags?.all.length) this.refreshCommentTagBackdrops();
    this.refreshCommentCallouts(); this.renderWetVdbPreview();
    this.syncHighlights();
    this.toolHost?.render();
    if (this.engine.flashcards.all.length || this.flashcards?.cards.length) this.flashcards?.sync();
    if (this.engine.document.markdownEmbeds.length || this.markdownEmbeds?.items.size) this.markdownEmbeds?.sync();
  }

  styleCommentInk(path, stroke, immediate = false) {
    path.classList.toggle("graphite-sketch-ink", !!stroke.sketch);
    const comment = isComment(stroke);
    // A cached path can lose its comment flag. Only that transition needs
    // to clear the visibility, opacity and accessibility of ordinary ink.
    if (!comment && !path.classList.contains("graphite-comment-ink")) return;
    path.classList.toggle("graphite-comment-ink", comment);
    if (comment) path.style.opacity = String(COMMENT_OPACITY);
    else if (path.style.opacity !== undefined && path.style.opacity !== "") {
      if (path.style.removeProperty) path.style.removeProperty("opacity"); else delete path.style.opacity;
    }
    // Detached previews retain immediate display semantics. Live paths stay
    // attached for CSS opacity/visibility transitions (also across reversals).
    if (!comment) path.commentBatch = null;
    const batched = comment && !immediate && !!path.commentBatch;
    const motion = !immediate && !batched && this.commentInViewport(stroke.bbox);
    path.classList.toggle("graphite-comment-batched", batched);
    path.classList.toggle("graphite-comment-motion", motion && comment);
    const visible = this.isStrokeVisible(stroke);
    path.classList.toggle("is-comment-hidden", !visible);
    if (visible) path.removeAttribute("aria-hidden"); else path.setAttribute("aria-hidden", "true");
  }

  commentInViewport(box) {
    const viewport = this.commentMotionViewport;
    return !box || !viewport || box.maxX >= viewport.minX && box.minX <= viewport.maxX && box.maxY >= viewport.minY && box.minY <= viewport.maxY;
  }

  styleCommentBatch(batch) {
    batch.group.classList.toggle("graphite-comment-motion", this.commentInViewport(batch.box));
    batch.group.classList.toggle("is-comment-hidden", !this.commentsVisible);
  }

  // Consecutive comment paths share a fade surface without changing paint order
  // or multiplying their settled .5 opacity. This avoids one animation per stroke.
  batchCommentPaths(parent, entries) {
    const batches = []; let batch = null;
    for (const { path, stroke } of entries) {
      if (!isComment(stroke)) { batch = null; continue; }
      if (!batch) {
        const group = createSvgElement("g", { class: "graphite-comment-batch", "pointer-events": "none" });
        parent.insertBefore(group, path); batches.push(batch = { group, box: stroke.bbox && { ...stroke.bbox } });
      } else if (batch.box && stroke.bbox) {
        batch.box.minX = Math.min(batch.box.minX, stroke.bbox.minX); batch.box.minY = Math.min(batch.box.minY, stroke.bbox.minY);
        batch.box.maxX = Math.max(batch.box.maxX, stroke.bbox.maxX); batch.box.maxY = Math.max(batch.box.maxY, stroke.bbox.maxY);
      }
      batch.group.appendChild(path); path.commentBatch = batch;
      this.styleCommentInk(path, stroke);
    }
    for (const batch of batches) this.styleCommentBatch(batch);
    return batches;
  }

  onPaneMenu(menu, source) {
    super.onPaneMenu?.(menu, source);
    menu.addItem(item => item.setTitle(tr("Резервы рисунка", "Saved drawing content")).setIcon("archive-restore").onClick(() => this.reservePanel?.open()));
  }

  async editEmbeddedSource(embed) {
    try {
      const resolver = this.markdownEmbeds.resolver, file = resolver.file(embed.target.linkText, this.file?.path || "");
      let line = 0; try { line = (await resolver.resolve(embed.target, this.file?.path || "")).line; } catch {}
      const workspace = this.app.workspace;
      const leaf = workspace.getLeavesOfType("markdown").find(leaf => leaf.view.file === file) || workspace.getLeaf("split", "vertical");
      await leaf.openFile(file, { eState: { line } });
    } catch (error) { new Notice(error.message); }
  }

  closeAlternativePanels() {
    const parent = this.alternativeMenu?.menuEl; if (!parent) return;
    for (const picker of [this.colorPicker, this.tagPicker, this.filePicker, this.embedPicker, this.reservePanel])
      if (picker?.session?.parent === parent) picker.close(false);
  }

  addSettingsAction() {
    this.settingsAction?.remove();
    const open = () => this.plugin.openSettings("controls",{targetView:this});
    const action = this.settingsAction = this.addAction("settings",tr("Настройки Graphite", "Graphite settings"),open);
    action.classList.add("graphite-settings-action");
    const more = action.parentNode.querySelector(".lucide-more-vertical, .lucide-ellipsis-vertical")?.closest(".view-action");
    if (more) more.parentNode.insertBefore(action,more);
    // Older hosts return anchors without native button keyboard activation.
    if (action.tagName !== "BUTTON") {
      action.tabIndex = 0; action.setAttribute("role","button");
      this.registerDomEvent(action,"keydown",event => {
        if (!event.defaultPrevented && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); open(); }
      });
    }
  }

  async onOpen() {
    this.contentEl.lang=getLanguage();
    if(this.plugin.onboardingCoordinator?.required){
      this.contentEl.empty();this.contentEl.classList.add('graphite-view-content');
      this.deferredEditor=true;
      if(this.file)this.plugin.onboardingCoordinator.defer(this,this.file);
      return;
    }
    this.mountEditor();
  }

  mountEditor() {
    this.deferredEditor=false;
    this.addSettingsAction();
    if(FileView&&this.app.vault.on){
      this.registerEvent(this.app.vault.on('modify',file=>{if(file===this.file)void this.externalChange(file);}));
      this.registerEvent(this.app.vault.on('delete',file=>{
        if(file!==this.session?.file)return;
        this.session.conflict=true;this.syncQuickSetup();
        if(this.dirty)void this.rescueSnapshot().catch(error=>console.warn('Graphite: emergency copy',error));
      }));
    }
    this.contentEl.empty();
    this.contentEl.classList.add("graphite-view-content");

    this.scrollEl = this.contentEl.createDiv({ cls: "graphite-scroll" });
    this.canvasInputEvents = [];
    this.scrollEl.setAttribute("tabindex", "0");
    this.scrollEl.setAttribute("aria-label", tr("Холст Graphite", "Graphite canvas"));
    this.motionQuery = new (require("./motion-preference").MotionPreference)(this.scrollEl.ownerDocument.defaultView,this.preferences?.animations!==false);
    this.surfaceEl = this.scrollEl.createDiv({ cls: "graphite-surface" });
    this.marginEl = this.surfaceEl.createDiv({ cls: "graphite-paper-margin" });
    this.marginEl.setAttribute("aria-hidden", "true");

    this.canvasLayer = this.surfaceEl.createDiv({ cls: "graphite-canvas-layer" });
    this.svg = createSvgElement("svg", { class: "graphite-svg" });
    this.zoomGroup = createSvgElement("g", { class: "graphite-zoom-group" });
    this.svg.appendChild(this.zoomGroup);
    this.canvasInputDocument = this.svg.ownerDocument;
    this.renderFrames = new RenderFrames(this.canvasInputDocument.defaultView);
    this.bindInputClock(this.canvasInputDocument.defaultView);
    // Route before document-level panels and the cursor. A rejected palm or
    // compatibility mouse packet must not displace the pen's zoom anchor.
    for (const type of ['pointerdown','pointermove','pointerrawupdate','pointerup','pointercancel','lostpointercapture']) {
      const tracksCursor = type === 'pointerdown' || type === 'pointermove' || type === 'pointerrawupdate';
      this.registerCanvasEvent('window', type, event => {
        this.inputDiagnostics?.begin(event);
        if (!this.inputRouter.pointer(event) && tracksCursor) this.rememberCursorPosition(event);
      }, { capture:true, passive:false });
    }
    // The field fade has its own paint layer below the ink. Share the camera
    // and the paper clip, including the transient pane-sized zoom preview.
    this.debugSvg = createSvgElement("svg", { class: "graphite-debug-surface", "aria-hidden":"true", preserveAspectRatio:"none" });
    this.debugGroup = createSvgElement("g", { class: "graphite-debug-group", "aria-hidden": "true" });
    this.debugSvg.appendChild(this.debugGroup);
    this.highlightGroup = createSvgElement("g", { class: "graphite-highlight-layer", "pointer-events": "none" });
    this.nodeGroup = createSvgElement("g", { class: "graphite-node-group" });
    this.wetGroup = createSvgElement("g", { class: "graphite-wet-group" });
    this.activeGroup = createSvgElement("g", { class: "graphite-active-group" });
    this.toolGroup = createSvgElement("g", { class: "graphite-tool-layer", "aria-hidden": "true" });
    this.zoomGroup.append(this.highlightGroup, this.nodeGroup, this.wetGroup, this.activeGroup, this.toolGroup);
    this.inkPaints = new InkPaints(this, createSvgElement);
    this.canvasLayer.append(this.debugSvg, this.svg);
    this.inkTiles = createInkTiles(this);
    // A separate paint surface for ordinary pen input. Keep the original
    // in-stack group for masks, answer guards and foreground tools.
    this.penSvg=createSvgElement('svg',{class:'graphite-svg graphite-pen-surface','aria-hidden':'true',preserveAspectRatio:'none'});
    this.penGroup=createSvgElement('g',{class:'graphite-active-group'});
    this.penSvg.appendChild(this.penGroup);this.canvasLayer.appendChild(this.penSvg);
    this.colorPicker = new ColorPicker(this);
    this.highlightRenderer = new HighlightRenderer(this);
    this.createInkPressure();
    this.createCanvasCursor();

    this.buildCanvasChooser();

    this.createSmoothingPanel();
    this.setMenuIcon = setIcon;
    this.createPieMenu();
    this.alternativeMenu = new AlternativeActionMenu(this.surfaceEl, {
      registry: this.plugin.alternativeActions,
      view: this,
      labelFor: (tool, stroke) => tool?.labelFor ? tool.labelFor({ view: this, stroke }) : tool?.label,
      onClose: () => this.closeAlternativePanels(),
      onSelect: (tool, context) => runAlternativeTool(tool, { ...context, view: this, engine: this.engine })
    });
    this.symbolSuggestion = new SymbolSuggestionIndicator(this.surfaceEl, () => this.beginnerHint?.invalidate());
    this.symbolSuggestion.side=require('./menu-placement').direction(this);
    this.bottomBar = this.contentEl.createDiv({ cls: "graphite-bottom-bar" });
    this.hudEl = this.bottomBar.createDiv({ cls: "graphite-hud" });
    this.zoomEl = this.hudEl.createEl("button", { cls: "graphite-zoom graphite-hud-button", text: "100%" });
    this.zoomEl.setAttribute("data-graphite-ui", "true");
    this.commentControl = new CommentControl(this, this.hudEl);
    this.sketchEl = this.hudEl.createEl("button", { cls: "graphite-hud-button graphite-sketch-toggle", text: tr("Эскиз вкл.", "Sketch on") });
    this.sketchEl.type = "button";
    this.sketchEl.hidden = true;
    this.sketchEl.setAttribute("data-graphite-ui", "true");
    this.sketchEl.setAttribute("aria-label", tr("Режим эскиза включён. Выключить", "Sketch mode is on. Turn it off"));
    const sketchInput = new HudButtonInput(this.sketchEl, {
      enabled: () => this.sketchMode && this.canToggleSketch(),
      onPress: event => this.onHudPointerDown(event),
      activate: () => { this.setSketchMode(false); this.scrollEl.focus?.({ preventScroll: true }); }
    });
    this.register(() => sketchInput.destroy());
    this.toolHost = new ToolHost(this, { svg: createSvgElement,
      requestFrame: callback => requestAnimationFrame(callback), cancelFrame: id => cancelAnimationFrame(id) });
    this.toolStatusEl = this.bottomBar.createEl("button", { cls: "graphite-tool-status" });
    this.penSaveStatus = this.bottomBar.createDiv({ cls: 'graphite-pen-save-status' });
    this.penSaveStatus.setAttribute('role', 'status');
    this.penSaveStatus.textContent = this.plugin?.penSaveMessage || '';
    this.beginnerHint = new BeginnerHint(this);
    this.strokeLinks = new StrokeLinkController(this,createSvgElement);
    this.createMarkdownPreview = () => {
      const component = new Component(); component.load(); let closed = false;
      return { render: (text, element, sourcePath) => MarkdownRenderer.render(this.app, text, element, sourcePath, component),
        close: () => { if (!closed) { closed = true; component.unload(); } } };
    };
    this.tagPicker = new StrokeTagPicker(this);
    this.filePicker = new StrokeFilePicker(this, setIcon, {allowWeb:true});
    this.flashcards = new FlashcardController(this, createSvgElement);
    this.markdownEmbeds = new MarkdownEmbedRenderer(this, createSvgElement);
    this.foldEditor = new FoldEditor(this);
    this.embedPicker = new MarkdownEmbedPicker(this);
    this.reservePanel = new ContentReservePanel(this);
    this.toolStatusEl.hidden = true;
    this.splashInputGate?.sync();
    this.toolStatusEl.setAttribute("aria-live", "polite");
    this.registerDomEvent(this.toolStatusEl, "click", () => this.toolHost.deactivate());
    this.updateZoomLabel();
    this.bindZoomControl();

    this.setSurfaceHeight(Math.max(MIN_SURFACE_HEIGHT, Math.round(window.innerHeight * 2.5)));

    this.registerDomEvent(this.scrollEl, "scroll", () => this.onCameraScroll());
    // Track hover across overlay controls, including mouse-only packets from tablet drivers.
    for (const type of ["pointerover", "mousemove"]) {
      this.registerCanvasEvent("window", type, event => this.rememberCursorPosition(event), { capture:true, passive:true });
    }
    this.registerDomEvent(this.scrollEl, "wheel", (event) => this.onWheel(event), { passive: false, capture: true });
    for (const type of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"]) {
      this.registerCanvasEvent("document", type, event => {
        if (this.handleSketchPointer(event)) return;
        if (type === "pointerdown" && this.pieMenu?.pendingRelease?.passive &&
            (event.pointerType !== "pen" || !this.svg.contains(event.target))) this.pieMenu.cancel();
        const pinned = this.smoothingPanel?.pinned;
        if (this.smoothingPanel?.handlePointer(event)) return;
        if (pinned && !this.smoothingPanel.pinned && this.isPanPointer(event)) {
          if (type === "pointerdown") this.onPointerDown(event, true);
          else if (type === "pointerrawupdate") this.onPointerRawUpdate(event, true);
          else this.onPointerMove(event, true);
          event.preventDefault(); event.stopImmediatePropagation?.();
          return;
        }
        // Hover cannot take capture. Continue a drag outside the canvas, but
        // share the panel's capture listener and input gate for each packet.
        if (type !== 'pointermove' && type !== 'pointerrawupdate') return;
        if (event.target === this.svg || this.widthSession || this.panState || this.panContact || this.pieMenu?.isOpen ||
            this.pieMenu?.sectionButton.isHeld || this.alternativeButton.press || this.alternativeMenu?.pointer || this.strokeLinks?.pointer ||
            this.flashcards?.busy || this.scrollEl.contains(event.target) || this.strokeLinks?.hover || this.strokeLinks?.preview.element) {
          if (type === 'pointermove') this.onPointerMove(event, true);
          else this.onPointerRawUpdate(event, true);
        }
      }, { capture: true });
    }
    this.registerCanvasEvent("document", "pointerdown", event => {
      if (this.widthSession && this.isPanPointer(event)) this.handleAlternativePointer(event);
      else this.alternativeMenu?.handlePointer(event);
    }, { capture: true });
    this.registerCanvasEvent("document","pointerdown",event=>{
      if(this.strokeLinks?.menu&&this.isPanPointer(event))this.handleAlternativePointer(event);
      else this.strokeLinks?.menuPointer(event);
    },{capture:true});
    this.registerDomEvent(this.scrollEl, "pointerdown", (event) => {
      if (this.splashInputGate?.handle(event) || this.inputBlocked()) return;
      const zooming = Boolean(this.zoomPreview);
      const panning = this.isPanPointer(event);
      this.stopSmoothNavigation({panning});
      if (zooming || panning || event.target===this.canvasLayer) {
        this.onPointerDown(event, true);
        this.inputDiagnostics?.complete(event);
      }
    }, { capture: true });
    this.registerDomEvent(this.scrollEl, "pointerover", event => {
      if (this.inputBlocked()) return;
      if (!this.drawing && !this.canvasCursor?.hasRecentRawMotion(event)) this.strokeLinks?.hoverMove(event);
    }, { capture:true });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture", "pointerout"]) {
      this.registerCanvasEvent("document", type, (event) => {
        if (type==='pointerout') {
          this.inputDiagnostics?.begin(event);
          this.inputRouter.leave(event);
        }
        if (this.cancelledErasePointer === event.pointerId || this.widthSession || this.panState || this.panContact || this.pieMenu?.isOpen || this.pieMenu?.sectionButton.isHeld || this.alternativeButton.press || this.alternativeMenu?.pointer || this.strokeLinks?.pointer || this.flashcards?.busy) this.onPointerEnd(event);
      }, { capture:true });
    }
    this.registerDomEvent(this.svg, "pointerdown", event => {
      this.onPointerDown(event, true);
      this.inputDiagnostics?.complete(event);
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) this.registerDomEvent(this.svg,type,event=>{
      this.onPointerEnd(event);
      this.inputDiagnostics?.complete(event);
    });
    this.registerDomEvent(this.svg, "dragstart", (event) => event.preventDefault());
    this.registerCanvasEvent("document","pointerout",event=>{
      if(event.relatedTarget===null)this.strokeLinks?.hideHover();
    });
    this.registerDomEvent(this.scrollEl, "contextmenu", event => {
      this.onContextMenu(event);
      this.inputDiagnostics?.complete(event);
    });
    this.registerCanvasEvent("window", "blur", () => this.onWindowBlur());
    this.registerCanvasEvent('document','visibilitychange',()=>{
      if (this.canvasInputDocument.hidden) this.onWindowBlur();
      else {
        if (this.themeRefreshPending) this.requestThemeRefresh();
        this.syncQuickSetup();
      }
    });
    this.registerCanvasEvent("window", "focus", () => this.flashcards?.resume());
    this.registerCanvasEvent("window", "resize", () => { this.smoothingPanel?.reset(); this.onViewportResize(); });
    const ResizeObserver = this.scrollEl.ownerDocument.defaultView.ResizeObserver;
    if (ResizeObserver) {
      this.viewportSize = { width:this.scrollEl.offsetWidth, height:this.scrollEl.offsetHeight };
      this.viewportDpr=this.scrollEl.ownerDocument.defaultView.devicePixelRatio||1;
      this.canvasResizeObserver = new ResizeObserver(() => this.onViewportResize());
      this.canvasResizeObserver.observe(this.scrollEl, { box:"border-box" });
    }
    this.registerEvent(this.app.workspace.on("active-leaf-change", leaf => {
      if (leaf !== this.leaf) { this.quickButton?.cancelTip?.(); this.onWindowBlur(); }
      else { this.flashcards?.resume(); this.syncQuickSetup(); }
    }));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.bindCanvasDocument()));
    this.colorThemeKey = themeKey(this.contentEl);
    this.registerEvent(this.app.workspace.on("css-change", () => this.requestThemeRefresh()));
    this.registerCanvasEvent("window", "keydown", event => {
      this.inputDiagnostics?.begin(event);
      this.onKeyDown(event);
    }, { capture: true });
    this.registerCanvasEvent("window", "keypress", (event) => this.onKeyPress(event), { capture: true });
    this.registerCanvasEvent("window", "keyup", event => {
      this.inputDiagnostics?.begin(event);
      this.onKeyUp(event);
    }, { capture: true });

    this.ready = true;
    this.applyPreferences(this.plugin.settings || this.plugin.debugSettings || {});
    this.applyLoadedDocument();
  }

  bindInputClock(clock) {
    this.touch.clock=this.singleButton.clock=this.hardwareEraser.clock=clock;
    this.lowerSources.clock=this.upperButton.sources.clock=this.upperButton.clock=clock;
  }

  registerCanvasEvent(scope, type, handler, options) {
    const doc = this.svg.ownerDocument, target = scope === "window" ? doc.defaultView : doc;
    const gated = /^(pointer|key|wheel|lostpointercapture)/.test(type);
    const guarded = event => {
      if (this.closing) return;
      if (!gated || !this.inputBlocked()) {
        handler(event);
        // Some panels and Pie stop propagation before the trace listener.
        if (this.inputDiagnostics && event.cancelBubble && type!=='wheel' && type!=='keypress') this.inputDiagnostics.record(event);
      }
      else if (this.upperButton.press || this.upperButton.keyHeld || this.lowerKeyHeld || this.alternativeButton.press ||
        this.panState || this.drawing || this.singleButton.busy || this.touch.busy || this.hardwareEraser.active) this.onWindowBlur();
    };
    target.addEventListener(type, guarded, options);
    this.canvasInputEvents.push({ scope, type, handler:guarded, options, target });
  }

  inputBlocked(navigation=false) {
    return !this.documentLoaded || (!navigation&&this.session?.readOnly) || this.storageBusy || this.modalInputBlocked() || this.splashScreen?.blocksInput === true || this.splashInputGate?.blocked === true;
  }

  modalInputBlocked() {
    if(this.setupScreen || this.tutorialOffer || this.quickSetup)return true;
    const releaseModal = this.plugin?.splashReleaseModal;
    return this.plugin?.settingsInputGates?.has(this.svg?.ownerDocument) === true ||
      !!(this.plugin?.symbolRecorder && this.plugin.symbolRecorder.contentEl.ownerDocument === this.svg?.ownerDocument) ||
      !!(releaseModal && (releaseModal.ownerView === this || releaseModal.contentEl.ownerDocument === this.svg?.ownerDocument));
  }

  settingsContactBusy() {
    const contact=this.panContact,now=performance.now();
    const pan=contact&&(contact.tip||now<=(contact.releaseDeadline??(contact.releasedAt??contact.hoverAt??-Infinity)+this.panReleaseGraceMs));
    return !!(this.drawing||this.panState||pan||this.touch.active||this.hardwareEraser?.active||this.singleButton.busy||this.alternativeButton?.press||this.pieMenu?.pendingRelease||this.toolHost?.gesture);
  }

  createCanvasCursor() {
    this.canvasCursor?.destroy();
    this.canvasCursor = new CanvasCursor(this.scrollEl, {
      style:this.preferences?.canvasCursorStyle || this.plugin?.settings?.canvasCursorStyle,
      motionQuery:this.motionQuery,
      isSuppressed:()=>this.inputBlocked() || this.pieMenu?.isPresenting || this.pressMode==='pie',
      isPanning:event => Boolean(this.panState) || this.isPanPointer(event)
    });
  }

  applyCanvasPreferences({canvasCursorStyle,beginnerMode}) {
    this.preferences = {...this.preferences,canvasCursorStyle,beginnerMode};
    this.canvasCursor?.setStyle?.(canvasCursorStyle);
    this.beginnerHint?.sync(true);
  }

  refreshLanguage() {
    if(this.closing)return;
    this.contentEl.lang=getLanguage();
    if(this.setupScreen)this.plugin.onboardingCoordinator.mount(this);
    if(this.tutorialOffer)this.plugin.onboardingCoordinator.tutorial.detach(this);
    if(!this.svg)return;
    this.settingsAction?.setAttribute('aria-label',tr("Настройки Graphite", "Graphite settings"));
    this.scrollEl.setAttribute('aria-label',tr("Холст Graphite", "Graphite canvas"));
    this.sketchEl.textContent=tr("Эскиз вкл.", "Sketch on");
    this.sketchEl.setAttribute('aria-label',tr("Режим эскиза включён. Выключить", "Sketch mode is on. Turn it off"));
    this.commentControl?.sync();this.symbolSuggestion?.updateLabel();
    this.alternativeMenu?.refreshLabels();
    this.markdownEmbeds?.refreshLanguage();
    this.fundingWidget?.refreshLanguage();
    this.toolHost?.status();this.toolHost?.adapter?.refreshLanguage?.();
    this.updateZoomLabel();
    this.quickButton?.destroy();
    const modal=this.plugin.settingsModal, focus=modal?.options?.returnFocus?.dataset?.newsId;
    this.buildCanvasChooser();this.updateHint();
    if(focus && modal.targetView===this)
      modal.options.returnFocus=this.hintEl.querySelector(`[data-news-id="${focus}"]`);
    this.beginnerHint?.sync(true);
    // Pie surfaces and slider controls are cached. Rebuild them between gestures.
    this.pendingLanguage=true;this.applyIdleHardware();
  }

  applyPreferences(settings) {
    this.setupScreen?.motionQuery?.setEnabled(settings.animations!==false);
    this.tutorialOffer?.motionQuery.setEnabled(settings.animations!==false);
    if(this.deferredEditor)return;
    this.cameraState=null;
    const previous=this.preferences;
    const previousAppearance = JSON.stringify(this.preferences?.appearance?.baseInk ?? null);
    settings = this.preferences = {...this.preferences,...settings};
    if(previous?.menuSide!==settings.menuSide){
      if(this.symbolSuggestion)this.symbolSuggestion.side=require('./menu-placement').direction(this);
      for(const indicator of [this.alternativeMenu,this.symbolSuggestion]) if(indicator?.viewport) indicator.updateViewport(indicator.viewport);
      this.strokeLinks?.positionMenu?.(); this.flashcards?.positionMenu?.();
    }
    if (settings.quickEditEnabled === false && previous?.quickEditEnabled !== false) {
      this.upperButton.cancel();
      if (this.singleButton.busy && this.singleButton.state!=='wait') this.inputRouter.cancelSingle();
    }
    this.preferences.appearance = normalizeAppearance(settings.appearance);
    this.applyCanvasPreferences(settings);
    applyAppearanceCSS(this.contentEl,this.preferences.appearance);
    this.pieMenu?.setAppearance?.(this.preferences.appearance);
    const doc=this.contentEl?.ownerDocument;
    if(this.appearanceDocument!==doc)releaseDocumentAppearance(this.appearanceDocument,this);
    this.appearanceDocument=doc;retainDocumentAppearance(doc,this,this.preferences.appearance);
    if(previousAppearance!==JSON.stringify(this.preferences.appearance.baseInk)){
      this.inkTiles?.invalidate();this.flashcards?.renderer?.invalidateTheme?.();
    }
    this.smoothZoom = settings.smoothZoom !== false; this.smoothScroll = settings.smoothScroll !== false;
    if (!this.smoothZoom) this.stopSmoothZoom();
    if (!this.smoothScroll) this.stopWheelScroll();
    this.contentEl?.classList.toggle("graphite-no-animations",settings.animations === false);
    this.motionQuery?.setEnabled?.(settings.animations!==false);
    this.updateHint();
    this.syncVdbVisibility();
    if(previous&&previous.viewportMode!==settings.viewportMode&&this.documentLoaded&&this.ready)this.renderAll();
    if(!previous||previous.pieLayout!==settings.pieLayout)this.pieMenu?.setLayout(settings.pieLayout);
    // Applied only at idle; neither pressure consumer is replaced mid-contact.
    if(!previous||previous.input!==settings.input||previous.pressureSource!==settings.pressureSource||previous.pieMenu!==settings.pieMenu){this.pendingHardware = settings; this.applyIdleHardware();}
  }

  syncVdbVisibility() {
    const visible = this.preferences?.showVdb === true || this.toolHost?.quickEditing || TOOL_DEFINITIONS.some(tool => tool.id === this.toolHost?.mode);
    // Transform and spacing can move previously invisible cells into view.
    // Window only the read-only coverage of a temporary quick edit.
    const windowed=!!this.toolHost?.quickEditing && !this.preferences?.showVdb && !this.toolHost.previousTool?.mode;
    const previous=this.debugWindow;
    this.debugWindow=windowed ? vdbRuns.windowFor(this.flashcards?.viewport?.(),this.zoom,previous || this.warmWindow) : null;
    if (windowed) this.warmWindow=this.debugWindow;
    this.debugSvg?.classList.toggle("is-vdb-visible", visible);
    this.debugGroup?.classList.toggle("is-vdb-visible", visible);
    const wasVisible = this.vdbVisible;
    this.vdbVisible = !!visible;
    if(visible)this.inkTiles?.hide();
    if (this.ready && visible && (!wasVisible || previous!==this.debugWindow) && this.debugGroup) {
      for (const [id,rendered] of this.renderedNodes) {
        const node = this.engine.document.nodeIndex.get(id);
        if (node && rendered.debugLayer.deferred) this.ensureNodeDebug(node,this.engine.document.nodeIndex,rendered);
        else vdbRuns.updateRuns(rendered.debugLayer,this.debugWindow,createSvgElement);
      }
      this.renderWetVdbPreview();
    }
  }

  get deferDebug() {
    return !this.vdbVisible && (this.engine.document.liveFields || this.engine.document.nodes.length > 128 || this.engine.document.wetStrokes.length > 128);
  }

  // Work only on the currently mounted owners. Every chunk reads the current
  // viewport and model again. Edits invalidate the same deferred flag that
  // the synchronous show path checks, so no detached result can be published.
  warmVdb() {
    if (!this.ready || !this.debugGroup || this.vdbVisible) return false;
    this.debugSvg?.classList.add('is-preparing');
    const map=this.engine.document.nodeIndex, box=this.flashcards?.viewport?.();
    const margin=192/this.zoom+1, deadline=performance.now()+1;
    const region=vdbRuns.windowFor(box,this.zoom,this.warmWindow);
    this.warmWindow=region;
    for (const [id,rendered] of this.renderedNodes) {
      if (!rendered.debugLayer.deferred && rendered.debugLayer.coverage?.box===region) continue;
      const node=map.get(id), bounds=this.nodeViewport?.boxes.get(node);
      if (!node || box && bounds && (bounds.maxX<box.minX-margin || bounds.minX>box.maxX+margin ||
          bounds.maxY<box.minY-margin || bounds.minY>box.maxY+margin)) continue;
      if (rendered.debugLayer.deferred) this.ensureNodeDebug(node,map,rendered,region);
      else vdbRuns.updateRuns(rendered.debugLayer,region,createSvgElement);
      if (performance.now()>=deadline) return true;
    }
    return false;
  }

  ensureNodeDebug(node, nodeMap, rendered, region=this.debugWindow) {
    const old = rendered.debugLayer;
    const debug = this.renderNodeDebug(node,nodeMap,this.colorForNode(node.id),this.engine.tools.resolver.interactionNode(node),null,true,region);
    old.parentNode?.insertBefore(debug,old); old.remove();
    rendered.debugLayer = debug; rendered.commentDebug.set(this.commentsVisible,debug);
  }

  applyIdleHardware() {
    if ((!this.pendingHardware && !this.pendingLanguage) || this.closing) return;
    const contact = this.panContact, now = performance.now();
    const contactBusy = contact && (contact.tip || now <= (contact.releaseDeadline ?? (contact.releasedAt ?? contact.hoverAt ?? -Infinity) + this.panReleaseGraceMs));
    if (this.lowerKeyHeld || this.eraseLowerKeyHeld || this.upperButton.press || this.upperButton.keyHeld || this.singleButton?.busy || this.touch?.busy || this.hardwareEraser?.active ||
        this.toolHost?.gesture || this.drawing || this.panState || contactBusy || this.alternativeButton.press || this.widthSession || this.smoothingPanel?.pinned ||
        this.colorPicker?.session || this.tagPicker?.session || this.filePicker?.session || this.pieMenu?.isActive || this.pieMenu?.pendingRelease) {
      if (!this.hardwareTimer) {
        const win = this.svg?.ownerDocument?.defaultView || globalThis;
        this.hardwareWindow = win;
        this.hardwareTimer = win.setTimeout(() => { this.hardwareTimer = null; this.applyIdleHardware(); },80);
      }
      return;
    }
    const settings = this.pendingHardware; this.pendingHardware = null;
    if (this.hardwareTimer) this.hardwareWindow.clearTimeout(this.hardwareTimer);
    this.hardwareTimer = null;
    if(this.pendingLanguage){
      this.pendingLanguage=false;
      this.createSmoothingPanel();this.createPieMenu();
    }
    if(!settings)return;
    if (settings.input) {
      if (this.input.nativeDiagnostics && !settings.input.nativeDiagnostics) this.inputDiagnostics?.stop(false);
      this.input=normalizeInput(settings.input);
      this.inputRouter.reset();this.upperButton.reset();
      if (this.pieMenu) this.pieMenu.input=this.input;
      this.symbolSuggestion?.updateLabel?.(this.input);
      if (this.toolHost?.mode) this.toolHost.status();
      this.beginnerHint?.invalidate();
    }
    const huionChanged = settings.pieMenu && this.huionFix !== (settings.pieMenu.huionFix === true);
    this.pieMenu?.setSettings(settings.pieMenu);
    if (huionChanged) { this.panContact = null; this.clearRecentPanInk(); }
    const mode = settings.pressureSource || FACTORY_DEFAULTS.pressureSource;
    if (this.pressureMode !== mode) {
      this.pressureMode = mode;
      const source = mode === "native" ? this.plugin.getPenPressureSource?.() : null;
      if (this.svg?.ownerDocument) this.createInkPressure();
      if (this.pieMenu?.pressureInput) this.pieMenu.pressureInput.setNativeSource(source);
    }
  }

  canUseUpperButton() {
    return this.ready && !this.inputBlocked() && !this.engine.document.captureInk && !this.toolHost?.quickEditing &&
      !this.settingsContactBusy() && !this.toolHost?.busy && !this.pieMenu?.isOpen && !this.lowerKeyHeld &&
      !this.alternativeMenu?.isOpen && !this.widthSession && !this.colorPicker?.session &&
      !this.flashcards?.busy && !this.markdownEmbeds?.reading;
  }

  canToggleSketch() {
    return this.canUseUpperButton() && (this.sketchMode || !this.toolHost?.mode);
  }

  setSketchMode(enabled) {
    if (enabled === this.sketchMode || (enabled && this.toolHost?.mode)) return;
    this.sketchMode = enabled;
    if(!enabled)this.sketchFadeUntil=performance.now()+200;
    this.inkTiles?.hide();
    this.beginnerHint?.invalidate();
    this.contentEl?.classList.toggle("is-sketch-mode", enabled);
    this.svg?.classList.toggle("is-sketch-mode", enabled);
    if (this.sketchEl) this.sketchEl.hidden = !enabled;
    this.resetLowerTaps();
    this.clearRecentPanInk();
    this.alternativeMenu?.reset();
    this.symbolSuggestion?.reset();
    this.engine.recentGestureStrokes = [];
  }

  handleSketchPointer(event) {
    const handled = this.upperButton.pointer(event);
    if (handled) this.inputDiagnostics?.record(event,'handled');
    return handled;
  }

  routeInput(event) {
    if (this.closing || this.inputBlocked()) return false;
    if (event.type==='pointerout') { this.inputRouter.leave(event);return false; }
    return this.inputRouter.pointer(event);
  }

  bindZoomControl() {
    this.zoomEl.type = "button";
    const input = new HudButtonInput(this.zoomEl, {
      enabled: () => this.ready && !this.inputBlocked() && !this.drawing && !this.panState && !this.toolHost?.busy,
      onPress: event => this.onHudPointerDown(event),
      activate: () => this.cycleZoom()
    });
    this.register(() => input.destroy());
  }

  cycleZoom() {
    const step = nextZoomStep(this.engine.document, this.zoomTarget(), this.zoomButtonStep);
    // A null anchor keeps the viewport center fixed, including during a preview.
    this.requestZoom(step.target, null, step);
  }

  destinationNotice(message) { new Notice(message); }

  createSmoothingPanel() {
    this.smoothingPanel?.destroy();
    this.smoothingPanel = new PenSettingsPopover(this, {
      getSettings: () => this.plugin?.penSettings,
      getDefaults: () => this.plugin?.settings?.penDefaults,
      commit: partial => this.plugin.updatePenSettings(partial),
      onError: error => {
        console.error("Graphite: pen settings save failed", error);
        new Notice(error.code === 'SETTINGS_UNVERIFIED' ? error.message : tr("Не удалось сохранить настройки пера. Восстановлены сохранённые значения.", "Couldn’t save your pen settings. Graphite restored the last saved values."));
      }
    });
  }

  createInkPressure() {
    this.inkPressure?.destroy();
    this.inkPressure = new InkPressureInput(this.svg.ownerDocument.defaultView, this.pressureMode === "native" ? this.plugin?.getPenPressureSource?.() : null);
  }

  rememberCursorPosition(event) {
    if (!Number.isFinite(event?.clientX) || !Number.isFinite(event.clientY)) return;
    if (event.pointerType === "pen") {
      // A tablet dial can emit compatibility mouse events between Ctrl +/-
      // packets, even when the hovering pen has not moved. Keep its own sample.
      if (event.type === "pointermove" && this.canvasCursor?.hasRecentRawMotion?.(event)) return;
      const sample = event.getCoalescedEvents?.()?.at(-1) || event;
      if (!Number.isFinite(sample.clientX) || !Number.isFinite(sample.clientY)) return;
      if (this.penZoomPoint && (event.type === "pointerover" || !sample.clientX && !sample.clientY)) return;
      this.penZoomPoint = { x:sample.clientX, y:sample.clientY };
      this.lastCursorPosition = this.penZoomPoint;
      return;
    }
    // pointermove represents a real mouse hand-off. A mousemove alone is also
    // generated by Chromium for pen input, including during zoom.
    if (event.pointerType === "mouse" && (event.type === "pointerdown" ||
        (event.type === "pointermove" || event.type === "pointerrawupdate") &&
        !event.ctrlKey && !event.metaKey && (event.movementX || event.movementY))) this.penZoomPoint = null;
    this.lastCursorPosition = { x:event.clientX, y:event.clientY };
  }

  zoomAnchor(fallback = null) {
    if (fallback && !this.penZoomPoint) return fallback;
    const preview = this.zoomPreview;
    const rect = preview ? { left:preview.viewportLeft, top:preview.viewportTop,
      width:preview.width, height:preview.height } : this.scrollEl?.getBoundingClientRect?.();
    const cursor = this.canvasCursor;
    const point = this.penZoomPoint || fallback || (cursor?.target && !cursor.outOfRange && !cursor.suspended ? cursor.target : this.lastCursorPosition);
    const width = Number.isFinite(rect?.width) ? rect.width : this.scrollEl?.clientWidth;
    const height = Number.isFinite(rect?.height) ? rect.height : this.scrollEl?.clientHeight;
    if (rect && point && point.x >= rect.left && point.x <= (rect.right ?? rect.left + width) &&
        point.y >= rect.top && point.y <= (rect.bottom ?? rect.top + height)) return { ...point };
    if (fallback) return fallback;
    return rect && Number.isFinite(width) && Number.isFinite(height)
      ? { x:rect.left + width / 2, y:rect.top + height / 2 } : null;
  }

  refreshPenSettings() {
    this.pieMenu?.refreshPenSettings(); this.smoothingPanel?.refresh();
    if (this.pieMenu?.activeReset) this.beginnerHint?.invalidate();
  }

  createPieMenu() {
    this.pieMenu?.destroy();
    this.pieMenu = new PressurePieMenu(this.contentEl, {
      input:this.input,
      motionQuery:this.motionQuery, setIcon,
      onOpen: () => this.enterPieMode(), getPenId: () => this.penId,
      onRelease: result => this.finishPieRelease(result),
      onReleasePending: () => this.finishPieRelease(),
      onResume: () => this.resumePieContact(),
      onPresentationEnd: () => this.finishPiePresentation(),
      onHintChange: () => this.beginnerHint?.invalidate(),
      getPenSettings: () => this.plugin?.penSettings,
      getPenDefaults: () => this.plugin?.settings?.penDefaults,
      onSettingPreview: (sector, center) => this.smoothingPanel?.preview(sector, center),
      settings: this.plugin?.debugSettings?.pieMenu,
      layout: this.plugin?.settings?.pieLayout,
      appearance: this.plugin?.settings?.appearance,
      nativePressure: this.pressureMode === 'native' ? this.plugin?.getPenPressureSource?.() : null
    });
  }

  bindCanvasDocument() {
    this.cameraState=null;
    const doc = this.svg?.ownerDocument;
    if (!this.ready || !doc) return;
    this.commentControl?.sync();
    if (doc === this.canvasInputDocument) return;
    this.quickSetup?.close();this.quickButton?.cancelTip?.();this.quickButton?.input.bindDocument();
    this.inputDiagnostics?.stop(false);
    this.onWindowBlur();
    // Exit snapshots and their timers belong to the previous window.
    finishMenuExits(this);
    if (this.plugin?.splashReleaseModal?.ownerView === this) this.plugin.splashReleaseModal.forceClose({ restoreFocus: false });
    if (this.colorThemeFrame != null) this.canvasInputDocument.defaultView.cancelAnimationFrame(this.colorThemeFrame);
    this.colorThemeFrame = null;
    this.canvasInputDocument = doc;
    this.inkTiles?.reset();
    this.inkTiles=createInkTiles(this);
    if(this.viewportScheduler?.mode==='auto')this.inkTiles?.bind(this.viewportScheduler.ink,this.colorThemeKey);
    this.cameraStamp=undefined;
    this.renderFrames?.rebind(doc.defaultView);
    this.bindInputClock(doc.defaultView);
    for (const entry of this.canvasInputEvents) {
      entry.target.removeEventListener(entry.type, entry.handler, entry.options);
      entry.target = entry.scope === "window" ? doc.defaultView : doc;
      entry.target.addEventListener(entry.type, entry.handler, entry.options);
    }
    this.motionQuery?.setWindow?.(doc.defaultView);
    this.splashScreen?.syncDocument();
    this.splashInputGate?.syncDocument();
    this.syncQuickSetup();
    this.createSmoothingPanel();
    this.createInkPressure();
    this.createPieMenu();
    this.beginnerHint?.destroy();
    this.beginnerHint = new BeginnerHint(this);
    this.beginnerHint.sync();
    this.createCanvasCursor();
    this.requestThemeRefresh();
  }

  async onClose() {
    this.closing = true;
    this.plugin.onboardingCoordinator?.detach(this);
    this.quickSetup?.close();this.quickButton?.destroy();
    if(this.deferredEditor)return;
    this.inkTiles?.reset();this.inkTiles=null;
    this.viewportScheduler?.cancelWindowWork();
    // A detached Electron window need not receive blur or another keyup.
    // Release input before the first asynchronous session flush.
    this.resetDocumentInput();
    this.ellipseMotion.clear();
    this.beginnerHint?.destroy(); this.beginnerHint = null;
    this.closeProtectedView();
    this.opening?.session?.close();
    this.opening = null;
    if(this.session)await this.flushSession();
    this.releaseCameraLayer();
    if (this.plugin?.splashReleaseModal?.ownerView === this) this.plugin.splashReleaseModal.forceClose({ restoreFocus: false });
    this.splashScreen?.destroy(); this.splashScreen = null;
    this.fundingWidget?.clear(); this.fundingWidget = null;
    this.foundersLayer?.clear(); this.foundersLayer=null;
    this.splashInputGate?.destroy(); this.splashInputGate = null;
    releaseDocumentAppearance(this.appearanceDocument,this);this.appearanceDocument=null;
    this.settingsAction?.remove(); this.settingsAction = null;
    if (this.hardwareTimer) this.hardwareWindow.clearTimeout(this.hardwareTimer);
    this.hardwareTimer = null;
    this.flushPendingHighlight();
    this.smoothingPanel?.destroy(); this.smoothingPanel = null;
    for (const entry of this.canvasInputEvents || []) entry.target.removeEventListener(entry.type, entry.handler, entry.options);
    this.canvasInputEvents = [];
    this.commentControl?.destroy(); this.commentControl = null;
    this.pieMenu?.destroy();
    this.pieMenu = null;
    this.foldEditor?.destroy(); this.embedPicker?.destroy(); this.reservePanel?.destroy(); this.markdownEmbeds?.destroy();
    if (this.colorThemeFrame != null) this.contentEl.ownerDocument.defaultView.cancelAnimationFrame(this.colorThemeFrame);
    this.colorThemeFrame = null;
    this.colorPicker?.destroy();
    this.alternativeMenu?.close(); this.widthSession?.close(false);
    this.flashcards?.destroy(); this.flashcards = null;
    this.tagPicker?.destroy();
    this.filePicker?.destroy();
    this.strokeLinks?.destroy();
    this.colorFeedback.clear();
    this.canvasResizeObserver?.disconnect();
    this.canvasResizeObserver = null;
    this.toolHost?.destroy();
    finishMenuExits(this);
    this.canvasCursor?.destroy();
    this.canvasCursor = null;
    this.motionQuery?.destroy?.();
    this.abortActiveStroke();
    this.inkPressure?.destroy(); this.inkPressure = null;
    this.highlightRenderer?.destroy(); this.highlightRenderer = null;
    this.pauseRecognition();
    this.alternativeMenu?.destroy();
    this.symbolSuggestion?.destroy();
    this.symbolSuggestion = null;
    this.alternativeMenu = null;
    this.backgroundEngine?.close();
    this.renderFrames?.dispose();
    await this.saveNow();
    this.ready = false;
  }

  setSurfaceHeight(height) {
    this.surfaceHeight = Math.max(MIN_SURFACE_HEIGHT, Math.round(height));
    this.updateCanvasViewport();
  }

  buildCanvasChooser() {
    this.splashScreen?.destroy();
    this.splashInputGate?.destroy();
    this.splashScreen = new SplashScreen(this.contentEl, {
      catalog: this.plugin.news ? newsCatalog(this.plugin.news.value) : undefined,
      setIcon, motionQuery: this.motionQuery,
      supportSession: supportSessionFor(this.app),
      onAction: (action, source) => this.runSplashAction(action, source),
      onHideFocus: () => { if (!this.closing && !this.modalInputBlocked()) this.scrollEl?.focus({ preventScroll: true }); },
      onStateChange: () => { this.splashInputGate?.sync(); this.beginnerHint?.invalidate(); this.syncQuickSetup(); },
      onError: error => { console.error("Graphite: start screen action failed", error); new Notice(tr("Не удалось выполнить действие. Повторите попытку.", "That didn’t work. Please try again.")); }
    });
    this.hintEl = this.splashScreen.element;
    this.canvasButtons = this.splashScreen.canvasButtons;
    this.splashInputGate = new SplashInputGate(this.contentEl, this.splashScreen, {
      targets: () => [this.scrollEl, this.bottomBar],
      isActive: () => this.app.workspace.activeLeaf === this.leaf,
      canDismiss: () => !this.modalInputBlocked() && this.plugin.settings?.tutorialOffer!=='waiting',
      onDismiss: () => this.dismissSplash(),
      onUnblock: () => { this.syncQuickSetup(); this.beginnerHint?.invalidate(); if (!this.closing && !this.modalInputBlocked() && this.app.workspace.activeLeaf === this.leaf) this.scrollEl?.focus({ preventScroll: true }); }
    });
  }

  refreshSplashCatalog() {
    if (!this.splashScreen || this.closing) return;
    this.splashScreen.updateNews(newsCatalog(this.plugin.news.value));
  }

  dismissSplash() {
    if (!this.splashScreen?.visible || this.modalInputBlocked()) return;
    this.chooserDismissed = true;
    this.updateHint();
  }

  async runSplashAction(action, source) {
    if (this.closing || this.modalInputBlocked()) return;
    if (action.type === "canvas") return this.chooseCanvasMode(action.mode);
    if (action.type === "settings") return this.plugin.openSettings(action.category, { targetView: this, returnFocus: source });
    if (action.type === "release") {
      const release = this.splashScreen?.catalog.releases[action.releaseId]; if (!release) return;
      const doc = this.svg.ownerDocument;
      const focused = await this.plugin.focusSettingsWindow(doc);
      if (this.closing || this.plugin.unloading || !this.splashScreen?.visible || doc !== this.svg.ownerDocument) return;
      if (!focused) { new Notice(tr("Не удалось открыть новости в окне Obsidian. Повторите открытие.", "Couldn’t open the news in this Obsidian window. Please try again.")); return; }
      this.plugin.splashReleaseModal?.forceClose();
      const ReleaseModal = require("./splash/release-modal").createReleaseModal(Modal, setIcon);
      const modal = new ReleaseModal(this.app, { release, source, appearance: this.preferences?.appearance, motionQuery: this.motionQuery,
        onClose: () => { if (this.plugin.splashReleaseModal === modal) this.plugin.splashReleaseModal = null; this.plugin.refreshBeginnerHints?.(doc); } });
      modal.ownerView = this; this.plugin.splashReleaseModal = modal; modal.open();
      this.plugin.refreshBeginnerHints?.(doc);
    }
  }

  async chooseCanvasMode(mode) {
    this.stopSmoothNavigation();
    this.stopPanInertia();
    this.stopPanning(false);
    this.pauseRecognition();
    if (!this.engine.setCanvas({ mode })) return;
    this.plugin.onboardingCoordinator?.tutorial?.pageChosen();
    this.chooserDismissed = true;
    this.layoutKey = null;
    this.applyCanvasLayout({ resetZoom: true });
    this.renderAll();
    if (this.splashInputGate?.blocked) this.splashInputGate.requestFocus();
    else if(!this.tutorialOffer)this.scrollEl.focus?.({ preventScroll: true });
    this.markDirty();
    await this.saveNow();
  }

  updateCanvasViewport() {
    if (!this.svg || !this.surfaceEl) return;
    if (this.zoomPreview) return;
    const canvas = this.engine.document.canvas;
    const key = `${canvas.mode}:${this.surfaceHeight}:${this.surfaceWidth}:${this.zoom}:${this.canvasOrigin.x}:${this.canvasOrigin.y}:${canvas.cellSize}:${canvas.marginPx}`;
    if (this.viewportKey === key) { this.updateHorizontalBounds(); return; }
    this.cameraState=null;
    this.viewportKey = key;
    this.surfaceEl.style.height = `${this.surfaceHeight * this.zoom}px`;
    if (!this.surfaceWidth) return;
    this.surfaceEl.style.width = `${this.surfaceWidth * this.zoom}px`;
    const size = canvas.cellSize * this.zoom;
    // Background geometry is local CSS, never inherited custom properties that
    // invalidate the style of thousands of unchanged SVG descendants.
    const backgroundSize = `${size}px ${size}px`;
    if (this.surfaceEl.style.backgroundSize !== backgroundSize) this.surfaceEl.style.backgroundSize = backgroundSize;
    if (this.marginEl && canvas.mode === "a4-grid") this.marginEl.style.right = `${canvas.marginPx * this.zoom}px`;
    const viewBox = `${this.canvasOrigin.x} ${this.canvasOrigin.y} ${this.surfaceWidth} ${this.surfaceHeight}`;
    if (viewBox !== this.svgViewBox) {
      this.svgViewBox = viewBox;
      this.svg.setAttribute("viewBox", viewBox);
      this.penSvg?.setAttribute('viewBox',viewBox);
      this.debugSvg?.setAttribute("viewBox", viewBox);
      this.svg.setAttribute("preserveAspectRatio", "none");
    }
    this.surfaceEl.style.backgroundPosition = `${-this.canvasOrigin.x * this.zoom}px ${-this.canvasOrigin.y * this.zoom}px`;
    this.markdownEmbeds?.updateResolution();
    this.alternativeMenu?.updateViewport({ zoom: this.zoom, origin: this.canvasOrigin });
    this.symbolSuggestion?.updateViewport({ zoom: this.zoom, origin: this.canvasOrigin });
    this.updateHorizontalBounds();
  }

  maxCameraLeft(viewportWidth = this.scrollEl.clientWidth) {
    // Descendants and translated compositor layers can enlarge scrollWidth.
    // Notebook navigation is bounded by the paper itself, never that overflow.
    const width = this.engine.document.canvas.mode === "a4-grid"
      ? this.surfaceWidth * this.zoom : this.scrollEl.scrollWidth;
    if (!Number.isFinite(width)) return Infinity;
    const overflow = width - viewportWidth;
    // exp(log(zoom)) can put an exactly fitting sheet a few ulps past its edge.
    return overflow > 1e-7 ? overflow : 0;
  }

  updateHorizontalBounds() {
    const locked = this.engine.document.canvas.mode === "a4-grid" && this.maxCameraLeft() === 0;
    this.scrollEl.classList.toggle("is-x-locked", locked);
    if (locked && (this.scrollEl.scrollLeft || this.cameraOffset.x)) {
      this.setCameraScroll(0, this.scrollEl.scrollTop - this.cameraOffset.y);
    }
  }

  onViewportResize() {
    if (!this.ready || !this.scrollEl) return;
    this.cameraState=null;
    // Observe pane dimensions, not scrollbar-driven client-size changes caused
    // by our own zoom commit, which must not interrupt the next zoom gesture.
    const width = this.scrollEl.offsetWidth ?? this.scrollEl.clientWidth;
    const height = this.scrollEl.offsetHeight ?? this.scrollEl.clientHeight;
    const dpr=this.scrollEl.ownerDocument?.defaultView?.devicePixelRatio||1;
    if (width && height && this.themeRefreshPending) this.requestThemeRefresh();
    if (this.viewportSize?.width === width && this.viewportSize?.height === height && this.viewportDpr===dpr) return;
    this.viewportDpr=dpr;
    this.inkTiles?.hide(!!width && !!height);
    this.touch.reset();
    this.hardwareEraser?.cancel();
    this.flushPanScroll();
    this.smoothingPanel?.reset();
    if (this.pieMenu?.isOpen) {
      // Pane resize must not move the six targets under a held contact.
      this.abortActiveStroke();
      this.updateHint();
      this.resumeRecognition();
    }
    this.alternativeMenu?.close();
    if (this.strokeLinks?.menu || this.flashcards?.menu) {
      this.strokeLinks?.clearPending(); this.strokeLinks?.hideHover(); this.strokeLinks?.navigation.clear();
    } else {
      this.tagPicker?.close(); this.strokeLinks?.reset();
    }
    this.viewportSize = { width, height };
    this.beginnerHint?.invalidate();
    this.flashcards?.requestViewport();
    this.stopSmoothNavigation();
    this.stopPanInertia();
    if (!width || !height) return;
    this.updateHorizontalBounds();
    this.setCameraScroll(this.scrollEl.scrollLeft - this.cameraOffset.x,
      this.scrollEl.scrollTop - this.cameraOffset.y);
    this.strokeLinks?.menu?.shell.resize(); this.flashcards?.menu?.shell.resize();
    this.colorPicker?.alignToParent();
    if (this.reservePanel?.session && !this.reservePanel.session.parent) this.reservePanel.position();
  }

  setZoom(value, anchor = null, step = null) {
    this.stopSmoothNavigation();
    this.stopPanInertia();
    this.applyZoom(value, anchor, step);
  }

  applyZoom(value, anchor = null, step = null) {
    this.flushPanScroll();
    this.colorPicker?.close(false);
    this.alternativeMenu?.close();
    this.tagPicker?.close();
    this.strokeLinks?.reset();
    if (!this.ready || !this.surfaceWidth || !Number.isFinite(value)) return;
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
    this.zoomButtonStep = step;
    if (next === this.zoom) { this.updateZoomLabel(); return; }
    const rect = this.scrollEl.getBoundingClientRect();
    const screen = anchor || { x: rect.left + this.scrollEl.clientWidth / 2,
      y: rect.top + this.scrollEl.clientHeight / 2 };
    const before = this.svg.getBoundingClientRect();
    const worldX = this.canvasOrigin.x + (screen.x - before.left) / this.zoom;
    const worldY = this.canvasOrigin.y + (screen.y - before.top) / this.zoom;
    this.zoom = next;
    this.updateCanvasViewport();
    const after = this.svg.getBoundingClientRect();
    this.setCameraScroll(this.scrollEl.scrollLeft - this.cameraOffset.x + after.left + (worldX - this.canvasOrigin.x) * next - screen.x,
      this.scrollEl.scrollTop - this.cameraOffset.y + after.top + (worldY - this.canvasOrigin.y) * next - screen.y);
    this.maybeGrow();
    this.updateZoomLabel();
    this.toolHost?.render();
  }

  updateZoomLabel() {
    if (!this.zoomEl) return;
    const percent = Math.round(this.zoom * 100);
    const step = nextZoomStep(this.engine.document, this.zoomTarget(), this.zoomButtonStep);
    const target = Math.round(step.target * 100);
    const action = step.reset ? (percent === target ? tr("Вернуть точный масштаб", "Reset zoom to exactly") : tr("Вернуть", "Reset zoom to")) : tr("Перейти к", "Zoom to");
    const label = tr("Масштаб {0}%. {1} {2}%.", "Zoom: {0}%. {1} {2}%.", percent, action, target);
    if (this.zoomLabel === label && this.zoomLabelElement === this.zoomEl) return;
    this.zoomLabel = label;
    this.zoomLabelElement = this.zoomEl;
    this.zoomLabelPercent = percent;
    this.zoomEl.textContent = `${percent}%`;
    this.zoomEl.setAttribute('aria-description', tr("Ctrl + колесо или Ctrl + +/−. Ctrl + 0 — 100%.", "Hold Ctrl and scroll, or use Ctrl + Plus/Minus. Ctrl + 0 resets zoom to 100%."));
    this.zoomEl.setAttribute('aria-label', label);
  }

  beginZoomPreview(anchor, paint = true) {
    this.colorPicker?.close(false);
    const scroll = this.scrollEl, rect = scroll.getBoundingClientRect(), bounds = this.svg.getBoundingClientRect();
    const screen = anchor || { x:rect.left + scroll.clientWidth / 2, y:rect.top + scroll.clientHeight / 2 };
    this.cameraState=null;
    this.zoomPreview = { scroll:rect, baseZoom:this.zoom, left:bounds.left, top:bounds.top, x:0, y:0,
      screen, worldX:this.canvasOrigin.x + (screen.x - bounds.left) / this.zoom,
      worldY:this.canvasOrigin.y + (screen.y - bounds.top) / this.zoom,
      viewportLeft:rect.left, viewportTop:rect.top, width:scroll.clientWidth, height:scroll.clientHeight,
      paper:this.engine.document.canvas.mode === "a4-grid" };
    // Size the existing SVG to the pane for the gesture. Moving the ink to a
    // second root forces Chromium to recompute every path's style twice.
    // The group matrix keeps the preview vector-sharp even on zoom-out.
    const { width, height, paper } = this.zoomPreview, layer = this.canvasLayer;
    layer.style.left = `${rect.left - bounds.left}px`;
    layer.style.top = `${rect.top - bounds.top}px`;
    layer.style.width = `${width}px`; layer.style.height = `${height}px`;
    this.zoomPaperEl = layer.createDiv({ cls:`graphite-surface${paper ? " is-a4-grid" : ""}` });
    layer.insertBefore(this.zoomPaperEl, this.debugSvg || this.svg);
    this.zoomMarginEl = this.zoomPaperEl.createDiv({ cls:"graphite-paper-margin" });
    this.svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.penSvg?.setAttribute('viewBox',`0 0 ${width} ${height}`);
    this.debugSvg?.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.scrollEl.classList.add("is-zooming");
    if (paint) this.previewZoom(this.zoom);
  }

  previewZoom(value) {
    const preview = this.zoomPreview;
    if (!preview) return;
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
    let left = preview.screen.x - (preview.worldX - this.canvasOrigin.x) * this.zoom;
    let top = preview.screen.y - (preview.worldY - this.canvasOrigin.y) * this.zoom;
    if (preview.paper) {
      const width = this.surfaceWidth * this.zoom;
      const minLeft = preview.viewportLeft + Math.min(0, preview.width - width);
      const maxLeft = preview.viewportLeft;
      left = width < preview.width ? preview.viewportLeft + (preview.width - width) / 2
        : Math.max(minLeft, Math.min(maxLeft, left));
      top = Math.min(preview.viewportTop + 24, top);
    }
    preview.x = left - preview.left; preview.y = top - preview.top;
    this.cameraStamp=this.cameraTime();
    const x = left - preview.viewportLeft - this.canvasOrigin.x * this.zoom;
    const y = top - preview.viewportTop - this.canvasOrigin.y * this.zoom;
    const matrix = `matrix(${this.zoom} 0 0 ${this.zoom} ${x} ${y})`;
    if(this.activePath)this.penGroup?.setAttribute('transform',matrix);
    if (this.debugSvg) this.debugGroup.setAttribute("transform",matrix);
    this.markdownEmbeds?.updateResolution();
    // Keep the paper's exact CSS grid, margin and shadow in an isolated layer.
    // Only ink is vector-scaled; the grid's one-screen-pixel lines stay stable.
    const paper = this.zoomPaperEl, size = this.engine.document.canvas.cellSize * this.zoom;
    paper.style.backgroundSize = `${size}px ${size}px`;
    if (preview.paper) {
      const centered = Math.max(0, (preview.width - this.surfaceWidth * this.zoom) / 2);
      const layoutLeft = centered - Math.round(centered - left + preview.viewportLeft);
      const layoutTop = 24 - Math.round(24 - top + preview.viewportTop);
      paper.style.left = `${layoutLeft}px`;
      paper.style.top = `${layoutTop}px`;
      paper.style.translate = `${left - preview.viewportLeft - layoutLeft}px ${top - preview.viewportTop - layoutTop}px`;
      paper.style.width = `${this.surfaceWidth * this.zoom}px`;
      paper.style.height = `${Math.max(this.surfaceHeight * this.zoom, preview.height - top + preview.viewportTop + 32)}px`;
      this.zoomMarginEl.style.right = `${this.engine.document.canvas.marginPx * this.zoom}px`;
      this.svg.style.clipPath = `inset(${Math.max(0, top - preview.viewportTop)}px ${Math.max(0,
         preview.viewportLeft + preview.width - left - this.surfaceWidth * this.zoom)}px 0 ${Math.max(0, left - preview.viewportLeft)}px)`;
      if (this.debugSvg) this.debugSvg.style.clipPath=this.svg.style.clipPath;
      if(this.penSvg)this.penSvg.style.clipPath=this.svg.style.clipPath;
    } else paper.style.backgroundPosition = `${x}px ${y}px`;
    this.updateZoomLabel();
    this.inkTiles?.update(this.cameraLayout()?.box,true);
    if(!this.inkTiles?.compositeZoom(x,y,matrix))this.zoomGroup.setAttribute('transform',matrix);
    this.flashcards?.requestViewport();
  }

  commitZoomPreview() {
    const preview = this.zoomPreview;
    if (!preview) return;
    const covered=!!this.inkTiles?.showing;
    this.inkTiles?.releaseZoom();
    let left = preview.left + preview.x, top = preview.top + preview.y;
    if (!preview.paper) {
      // Allocate the visible world rectangle once, before replacing the preview
      // with real dimensions. Otherwise zoom-out can clamp scroll before grow.
      const worldLeft = this.canvasOrigin.x + (preview.viewportLeft - left) / this.zoom;
      const worldTop = this.canvasOrigin.y + (preview.viewportTop - top) / this.zoom;
      const growX = Math.max(0, Math.ceil((this.canvasOrigin.x + 200 - worldLeft) / 1200)) * 1200;
      const growY = Math.max(0, Math.ceil((this.canvasOrigin.y + 200 - worldTop) / 1200)) * 1200;
      this.canvasOrigin.x -= growX; this.canvasOrigin.y -= growY;
      left -= growX * this.zoom; top -= growY * this.zoom;
      this.surfaceWidth = Math.max(this.surfaceWidth + growX,
        worldLeft - this.canvasOrigin.x + (preview.width + 32) / this.zoom + 600);
      this.surfaceHeight = Math.max(this.surfaceHeight + growY,
        worldTop - this.canvasOrigin.y + (preview.height + 32) / this.zoom + 600);
    } else {
      this.surfaceHeight = Math.max(this.surfaceHeight,
        Math.ceil((preview.viewportTop + preview.height - top + 32) / this.zoom + 600));
    }
    this.zoomPreview = null;
    this.zoomGroup.removeAttribute("transform");
    this.penGroup?.removeAttribute('transform');
    if(this.penSvg)this.penSvg.style.clipPath='';
    if (this.debugSvg) {
      this.debugGroup.removeAttribute("transform");
      this.debugSvg.style.clipPath="";
    }
    this.zoomPaperEl.remove();
    this.zoomPaperEl = this.zoomMarginEl = null;
    const style = this.canvasLayer.style;
    style.left = style.top = style.width = style.height = "";
    this.svg.style.clipPath = "";
    // Restore the real viewBox even when a gesture ends at the starting scale.
    this.viewportKey = this.svgViewBox = null;
    this.scrollEl.classList.remove("is-zooming");
    this.updateCanvasViewport();
    const after = this.svg.getBoundingClientRect();
    this.setCameraScroll(this.scrollEl.scrollLeft - this.cameraOffset.x + after.left - left,
      this.scrollEl.scrollTop - this.cameraOffset.y + after.top - top,null,covered);
    this.maybeGrow();
    this.toolHost?.render();
  }

  onWheel(event) {
    if (this.splashInputGate?.handle(event)) return;
    // The shape menu lives inside scrollEl. Handle it in this capture phase
    // instead of making wheel dispatch blocking across the entire workspace.
    if (this.alternativeMenu?.isOpen && this.alternativeMenu.menuEl.contains(event.target)) {
      event.preventDefault(); event.stopImmediatePropagation?.(); return;
    }
    this.rememberCursorPosition(event);
    if (this.inputBlocked(true)) return;
    if (this.hardwareEraser.active) { event.preventDefault();return; }
    this.touch.interrupt();
    if (this.pieMenu?.pendingRelease?.passive) this.pieMenu.cancel();
    if (this.foldEditor?.gesture) { event.preventDefault(); event.stopPropagation?.(); return; }
    if (this.markdownEmbeds?.wheel(event)) return;
    this.flushPanScroll();
    this.strokeLinks?.navigation.cancel();this.strokeLinks?.hideHover();this.strokeLinks?.clearPending();
    this.stopPanInertia();
    if (!this.ready || event.defaultPrevented) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.scrollEl.clientHeight : 1;
    const delta = event.deltaY * unit;
    if (event.ctrlKey) {
      if (!Number.isFinite(delta) || !delta) return;
      event.preventDefault();
      event.stopPropagation();
      this.requestZoom(this.zoomTarget() * Math.exp(-Math.max(-240, Math.min(240, delta)) * 0.002 * (this.preferences?.zoomSpeed || 1)),
        this.zoomAnchor({ x: event.clientX, y: event.clientY }));
      return;
    }
    this.stopSmoothZoom({panning:true});
    // A wheel event over a neighboring pane need not activate it. Only
    // intercept native scrolling if the animation can actually run there.
    if (!this.smoothScroll || !this.navigationActive()) {
      this.stopWheelScroll();
      const speed = this.preferences?.scrollSpeed || 1;
      if (speed !== 1) { event.preventDefault(); this.panBy(-(event.deltaX || 0)*unit*speed,-delta*speed); }
      return;
    }
    let x = (event.deltaX || 0) * (event.deltaMode === 2 ? this.scrollEl.clientWidth : unit), y = delta;
    x *= this.preferences?.scrollSpeed || 1; y *= this.preferences?.scrollSpeed || 1;
    if (event.shiftKey && !x) { x = y; y = 0; }
    if (!Number.isFinite(x) || !Number.isFinite(y) || (!x && !y)) return;
    event.preventDefault();
    event.stopPropagation();
    const now = performance.now();
    this.pauseNavigationWork();
    const motion = this.wheelScroll ||= { x: new SmoothValue(0, now), y: new SmoothValue(0, now), appliedX: 0, appliedY: 0 };
    motion.x.retarget(motion.x.target + x, now);
    motion.y.retarget(motion.y.target + y, now);
    if (this.wheelScrollFrame !== null) return;
    const step = timestamp => {
      this.wheelScrollFrame = null;
      if (!this.navigationActive() || !this.smoothScroll) { this.stopWheelScroll(); return; }
      const time = Number.isFinite(timestamp) ? timestamp : performance.now();
      const nextX = motion.x.sample(time), nextY = motion.y.sample(time);
      const dx = nextX.value - motion.appliedX, dy = nextY.value - motion.appliedY;
      const moved = this.panBy(-dx, -dy);
      motion.appliedX = nextX.value; motion.appliedY = nextY.value;
      // Discard blocked-axis momentum at paper edges so reversing the wheel
      // responds immediately, rather than first paying back invisible motion.
      if (Math.abs(moved.x + dx) > 0.01) { motion.x = new SmoothValue(0, time); motion.appliedX = 0; nextX.done = true; }
      if (Math.abs(moved.y + dy) > 0.01) { motion.y = new SmoothValue(0, time); motion.appliedY = 0; nextY.done = true; }
      if (nextX.done && nextY.done) this.stopWheelScroll();
      else this.wheelScrollFrame = this.requestRenderFrame('camera',step);
    };
    this.wheelScrollFrame = this.requestRenderFrame('camera',step);
  }

  canAnimateNavigation() {
    return this.preferences?.animations !== false && !this.drawing && !this.panState && !this.toolHost?.busy && !this.alternativeButton.press &&
      !(this.motionQuery ||= this.svg.ownerDocument?.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)"))?.matches;
  }

  navigationActive() {
    return this.ready && this.canAnimateNavigation() && (!this.app || this.app.workspace.activeLeaf === this.leaf);
  }

  zoomTarget() {
    if (!this.zoomMotion) return this.zoom;
    return this.zoomButtonStep?.target ?? Math.exp(this.zoomMotion.target);
  }

  requestZoom(value, anchor = null, buttonStep = null) {
    this.touch.interrupt();
    this.strokeLinks?.reset();
    if (!this.ready || !this.surfaceWidth || !Number.isFinite(value)) return;
    value = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
    if (!this.zoomMotion && value === this.zoom) { this.zoomButtonStep = buttonStep; this.updateZoomLabel(); return; }
    if (!this.smoothZoom || !this.canAnimateNavigation()) { this.setZoom(value, anchor, buttonStep); return; }
    this.stopWheelScroll();
    this.stopPanInertia();
    const now = performance.now();
    this.pauseNavigationWork();
    if (!this.zoomPreview) this.beginZoomPreview(anchor);
    else {
      const preview = this.zoomPreview;
      const screen = anchor || { x:preview.viewportLeft + preview.width / 2, y:preview.viewportTop + preview.height / 2 };
      if (screen.x !== preview.screen.x || screen.y !== preview.screen.y) {
        preview.worldX = this.canvasOrigin.x + (screen.x - preview.left - preview.x) / this.zoom;
        preview.worldY = this.canvasOrigin.y + (screen.y - preview.top - preview.y) / this.zoom;
        preview.screen = screen;
      }
    }
    // Logarithmic scale gives equal perceived speed when zooming in and out.
    this.zoomMotion ||= new SmoothValue(Math.log(this.zoom), now, { decayMs:ZOOM_DECAY_MS, precision: 0.0001 });
    this.zoomMotion.retarget(Math.log(value), now);
    this.zoomButtonStep = buttonStep;
    this.updateZoomLabel();
    if (this.zoomFrame !== null) return;
    const step = timestamp => {
      this.zoomFrame = null;
      if (!this.navigationActive() || !this.smoothZoom) { this.stopSmoothZoom(); return; }
      const next = this.zoomMotion.sample(Number.isFinite(timestamp) ? timestamp : performance.now());
      this.previewZoom(next.done ? this.zoomTarget() : Math.exp(next.value));
      if (next.done) this.stopSmoothZoom();
      else this.zoomFrame = this.requestRenderFrame('camera',step);
    };
    this.zoomFrame = this.requestRenderFrame('camera',step);
  }

  stopSmoothZoom({panning = false} = {}) {
    if (this.zoomFrame === null && !this.zoomMotion && !this.zoomPreview) return;
    if (this.zoomFrame !== null) this.cancelRenderFrame(this.zoomFrame);
    this.zoomFrame = null;
    // Finish the requested HUD step around the preview's center before the
    // drag acquires its origin. Free zoom and ink stop at the displayed frame.
    const step = this.zoomButtonStep;
    if (panning && step?.document === this.engine.document && step.mode === this.engine.document.canvas.mode && this.zoom !== step.target)
      this.previewZoom(step.target);
    this.zoomMotion = null;
    this.commitZoomPreview();
    if (this.zoomButtonStep && Math.abs(this.zoomButtonStep.target - this.zoom) > 1e-6) this.zoomButtonStep = null;
    this.updateZoomLabel();
    this.resumeNavigationWork();
  }

  stopWheelScroll() {
    if (this.wheelScrollFrame === null && !this.wheelScroll) return;
    if (this.wheelScrollFrame !== null) this.cancelRenderFrame(this.wheelScrollFrame);
    this.wheelScrollFrame = null;
    this.wheelScroll = null;
    this.resumeNavigationWork();
  }

  pauseNavigationWork() {
    this.beginnerHint?.invalidate();
    if(this.navigationSuspended)return;
    this.navigationSuspended=true;
    if(this.engine.hasRecognitionInput() || this.previewJob || this.backgroundJob || this.settleTimeout!=null || this.wetPreviewFrame!=null)
      this.pauseRecognition();
  }

  resumeNavigationWork() {
    this.beginnerHint?.invalidate();
    if (this.navigationBusy || !this.navigationSuspended) return;
    this.navigationSuspended=false;
    this.viewportScheduler?.warmWhenIdle?.(this);
    this.resumeRecognition();
  }

  stopSmoothNavigation(options) {
    if (this.touch.navigating) this.touch.interrupt();
    this.strokeLinks?.navigation.cancel();
    this.stopSmoothZoom(options);
    this.stopWheelScroll();
  }

  *inkBoundsSteps(document, widthFor) {
    let minX = 0, minY = 0, maxX = 0, maxY = 0, samples = 0;
    for (const stroke of document.getContentStrokes()) {
      const box = inkPaintedBounds(stroke, widthFor(stroke));
      minX = Math.min(minX, box.minX); minY = Math.min(minY, box.minY);
      maxX = Math.max(maxX, box.maxX); maxY = Math.max(maxY, box.maxY);
      samples += stroke.points.length;
      if (samples >= 2048) { samples=0; yield; }
    }
    return {minX,minY,maxX,maxY};
  }

  applyCanvasLayout({ resetZoom = false, inkBounds = null } = {}) {
    if (!this.surfaceEl) return;
    const canvas = this.engine.document.canvas;
    const key = `${canvas.mode}:${canvas.widthPx}:${canvas.marginPx}:${canvas.cellSize}`;
    if (resetZoom || this.zoomDocument !== this.engine.document || this.zoomMode !== canvas.mode) {
      this.stopSmoothZoom();
      this.zoomDocument = this.engine.document;
      this.zoomMode = canvas.mode;
      this.zoomButtonStep = null;
    }
    if (key !== this.layoutKey) {
      this.stopSmoothNavigation();
      this.stopPanInertia();
      this.stopPanning(false);
    }
    if (resetZoom) this.zoom = canvas.mode === "a4-grid" ? NOTEBOOK_DEFAULT_ZOOM : 1;
    this.updateZoomLabel();
    this.surfaceEl.classList.toggle("is-a4-grid", canvas.mode === "a4-grid");
    this.scrollEl.classList.toggle("is-a4-grid", canvas.mode === "a4-grid");
    if (key === this.layoutKey) { this.updateCanvasViewport(); return; }
    this.layoutKey = key;
    this.cameraState=null;
    this.cameraOffset = { x:0, y:0 };
    this.surfaceEl.style.translate = "";
    if (canvas.mode === "a4-grid") {
      this.canvasOrigin = { x: 0, y: 0 };
      this.surfaceWidth = canvas.widthPx;
      this.setSurfaceHeight(this.engine.document.canvasHeight);
      this.scrollEl.scrollLeft = 0;
      this.scrollEl.scrollTop = 0;
    } else {
      let {minX,minY,maxX,maxY} = inkBounds || require('../engine/cooperative').drain(
        this.inkBoundsSteps(this.engine.document,stroke=>this.strokeWidth(stroke)));
      const highlights = this.engine.highlights.bounds();
      if (highlights) {
        minX = Math.min(minX, highlights.minX); minY = Math.min(minY, highlights.minY);
        maxX = Math.max(maxX, highlights.maxX); maxY = Math.max(maxY, highlights.maxY);
      }
      this.canvasOrigin = { x: Math.floor(minX / canvas.cellSize) * canvas.cellSize - 1200,
        y: Math.floor(minY / canvas.cellSize) * canvas.cellSize - 1200 };
      this.surfaceWidth = Math.max((this.scrollEl.clientWidth || 800) / this.zoom, maxX) - this.canvasOrigin.x + 1200;
      this.setSurfaceHeight(Math.max(this.engine.document.canvasHeight - this.canvasOrigin.y,
        maxY - this.canvasOrigin.y + 1400, 3600));
      this.scrollEl.scrollLeft = -this.canvasOrigin.x * this.zoom;
      this.scrollEl.scrollTop = -this.canvasOrigin.y * this.zoom;
    }
    this.cameraState=null;
    this.cameraStamp=this.cameraTime();
    this.updateCanvasViewport();
  }

  canvasHeight() {
    return this.surfaceHeight + this.canvasOrigin.y;
  }

  maybeGrow() {
    if (!this.scrollEl || this.panInertia || this.zoomPreview) {
      return;
    }
    const {left,top,width,height}=this.cameraState||readCamera(this);
    let changed = false;
    if ((top + height) / this.zoom > this.surfaceHeight - 600) {
      this.setSurfaceHeight(this.surfaceHeight + Math.max(1200, height / this.zoom));
    }
    if (this.engine.document.canvas.mode === "free-dots" && this.surfaceWidth) {
      if ((left + width) / this.zoom > this.surfaceWidth - 600) {
        this.surfaceWidth += 1600;
        changed = true;
      }
      const growX=left/this.zoom<200,growY=top/this.zoom<200;
      if (growX) {
        this.canvasOrigin.x -= 1200; this.surfaceWidth += 1200;
        changed=true;
      }
      if (growY) {
        this.canvasOrigin.y -= 1200;
        this.setSurfaceHeight(this.surfaceHeight + 1200);
      } else if (changed) this.updateCanvasViewport();
      if(growX||growY)this.setCameraScroll(left+(growX?1200*this.zoom:0),top+(growY?1200*this.zoom:0));
    }
  }

  ensureHeightFor(y) {
    if (y - this.canvasOrigin.y > this.surfaceHeight - 600) {
      this.setSurfaceHeight(y - this.canvasOrigin.y + 1400);
    }
  }

  adjustHeightToContent() {
    let maxY = 0;
    for (const stroke of this.engine.getWetStrokes()) maxY = Math.max(maxY, stroke.bbox.maxY);
    for (const node of this.engine.getNodes()) {
      if (node.bbox && node.bbox.maxY > maxY) {
        maxY = node.bbox.maxY;
      }
    }
    const highlights = this.engine.highlights.bounds();
    if (highlights) maxY = Math.max(maxY, highlights.maxY);
    if (maxY - this.canvasOrigin.y + 800 > this.surfaceHeight) {
      this.setSurfaceHeight(maxY - this.canvasOrigin.y + 1400);
    }
  }

  getPoint(event, rect = null) {
    const preview = this.zoomPreview;
    rect ||= preview ? { left:preview.left + preview.x, top:preview.top + preview.y } : this.svg.getBoundingClientRect();
    let pressure = Number(event.pressure);
    if (!Number.isFinite(pressure) || pressure <= 0) {
      pressure = 0.5;
    }
    const x = (event.clientX - rect.left) / this.zoom + this.canvasOrigin.x;
    const y = (event.clientY - rect.top) / this.zoom + this.canvasOrigin.y;
    return {
      x, y,
      pressure: Math.min(1, Math.max(0, pressure)),
      t: Number.isFinite(event.timeStamp) ? event.timeStamp : 0
    };
  }

  pathData(points, smooth = false) {
    return strokePathData(points, smooth);
  }

  createStrokePath(stroke, detached = false) {
    const cached = this.pathCache.get(stroke.id);
    if (!detached && cached?.points === stroke.points && cached.arrow === stroke.arrow && cached.symbol === stroke.symbol && cached.primitive === stroke.primitive && cached.color === stroke.color && cached.ink === stroke.ink && cached.inkDynamics === stroke.inkDynamics) {
      cached.path.classList.toggle("graphite-stroke-link",Boolean(this.linkVisualIds?.has(stroke.id)));
      this.styleTagPath(cached.path, stroke);
      this.styleStrokeColor(cached.path, stroke);
      this.styleStrokeWidth(cached.path, stroke);
      this.styleCommentInk(cached.path, stroke);
      cached.stroke=stroke;
      this.strokePaths.set(stroke.id, cached.path);
      return cached.path;
    }
    const live = !detached && this.finishingPath?.stroke === stroke && this.finishingPath;
    const width = this.strokeWidth(stroke);
    const path = live ? live.path : createSvgElement("path", { class: "graphite-stroke" });
    if (live) {
      this.finishingPath = null;
      path.classList.remove('graphite-stroke-active');
      if (live.painted !== stroke.points.length) path.setAttribute('d',live.builder.data());
    } else if (detached && cached?.points===stroke.points && !stroke.primitive && !cached.primitive &&
        !stroke.symbol && !cached.symbol && !handwritingStroke(stroke) && !handwritingStroke(cached.stroke) &&
        cached.path===this.strokePaths.get(stroke.id) && !cached.path.hasAttribute('transform')) {
      // A spacing split needs a fresh element and independent styles, but
      // ordinary centerline data is already present on the stationary owner.
      path.setAttribute('d',cached.path.getAttribute('d'));
    } else {
      const prepared = prepareStrokePath(stroke, width);
      path.setAttribute("d", prepared.d);
      path.classList.toggle("graphite-ink-outline", prepared.outline);
    }
    if (stroke.symbol?.value === "•" || stroke.symbol?.value === "■") path.classList.add("graphite-symbol-filled");
    if (stroke.symbol) path.setAttribute("aria-label", stroke.symbol.value);
    this.styleStrokeColor(path, stroke);
    path.classList.toggle("graphite-stroke-link",Boolean(this.linkVisualIds?.has(stroke.id)));
    this.styleTagPath(path, stroke, detached);
    this.styleStrokeWidth(path, stroke, width, !live);
    this.styleCommentInk(path, stroke, detached);
    if (!detached) {
      this.strokePaths.set(stroke.id, path);
      const entry = { stroke, points: stroke.points, arrow: stroke.arrow, symbol:stroke.symbol, primitive:stroke.primitive, color:stroke.color, ink:stroke.ink, inkDynamics:stroke.inkDynamics, path };
      if (stroke.primitive === "ellipse" && stroke.ellipse) {
        entry.ellipse = stroke.ellipse;
        this.ellipseMotion.attach(stroke, path, cached);
      }
      this.pathCache.set(stroke.id, entry);
    }
    return path;
  }

  strokeWidth(stroke) { return this.widthSession?.width(stroke) ?? this.engine.widths.width(stroke); }

  styleStrokeColor(path, stroke) {
    const preview = this.colorPicker?.colorFor(stroke);
    const assigned = assignedStrokeColor(stroke, preview);
    const color = assigned || effectiveStrokeColor(stroke, null);
    if (!color && !path.classList.contains("graphite-own-color")) return;
    path.classList.toggle('graphite-assigned-color', !!assigned);
    path.classList.toggle("graphite-own-color", !!color);
    if (color) {
      const css = themeCSS(this.contentEl, color);
      path.style.setProperty("--graphite-stroke-color", css);
      if (this.inkPaints) path.style.setProperty("--graphite-paint-own", this.inkPaints.color(css, preview !== undefined));
    } else {
      path.style.removeProperty?.("--graphite-stroke-color");
      path.style.removeProperty?.("--graphite-paint-own");
    }
  }

  requestThemeRefresh() {
    if (this.colorThemeFrame != null || this.closing) return;
    const win = this.contentEl.ownerDocument.defaultView;
    this.colorThemeFrame = win.requestAnimationFrame(() => {
      this.colorThemeFrame = null; if (!this.ready || this.closing) return;
      // CSS notifications are workspace-wide. Sample the final palette in
      // the pane's own document once it has a layout again, without polling.
      this.themeRefreshPending = this.contentEl.ownerDocument.hidden || !this.scrollEl.clientWidth || !this.scrollEl.clientHeight;
      if (this.themeRefreshPending) return;
      invalidateThemeColors(); const key = themeKey(this.contentEl);
      if (key === this.colorThemeKey) return;
      this.colorThemeKey = key;
      this.colorPicker?.refreshTheme();
      if (this.smoothingPanel?.colorPicker !== this.colorPicker) this.smoothingPanel?.colorPicker?.refreshTheme();
      this.strokeLinks?.hideHover();
      this.refreshThemeInk();
    });
  }

  refreshThemeInk() {
    // Theme roles can appear or disappear, changing their CSS fallback. Keep
    // the camera, pinned strokes, spatial indexes and ordinary path geometry.
    this.inkTiles?.invalidateTheme(this.colorThemeKey);
    const layered = new Set();
    for (const [id, rendered] of this.renderedNodes) {
      if (rendered.showText || rendered.commentBatches.length) {
        const node = this.engine.document.nodeIndex.get(id);
        if (node) layered.add(node);
      } else {
        for (const {path, stroke} of rendered.entries) this.styleStrokeColor(path, stroke);
      }
    }
    this.refreshMountedFields(layered);
    for (const stroke of this.engine.getWetStrokes()) {
      const path = this.strokePaths.get(stroke.id);
      if (path) this.styleStrokeColor(path, stroke);
    }
    if (this.activePath && this.activeInk) this.styleStrokeColor(this.activePath, this.activeInk);
    if (this.calloutLayer) this.syncCallouts(this.toolHost?.livePreview);
    if (this.toolHost?.mode) this.toolHost.render();
    if (this.engine.document.markdownEmbeds.length) this.markdownEmbeds?.sync();
    this.flashcards?.renderer.invalidateTheme();
  }

  refreshColors() {
    this.inkTiles?.invalidate();
    for (const stroke of this.engine.getContentStrokes()) {
      const path = this.strokePaths.get(stroke.id); if (path) this.styleStrokeColor(path, stroke);
    }
    this.syncCallouts(); this.flashcards?.sync();
  }

  renderCallouts(parent, strokes, options = {}) { return renderCallouts(parent, strokes, createSvgElement, { context: this.contentEl, ...options }); }

  syncCallouts(preview) {
    this.calloutLayer?.remove();
    const strokes = this.engine.getContentStrokes().filter(stroke=>stroke.callout || stroke.id===this.colorPicker?.session?.strokeId)
      .map(stroke => this.colorPicker?.session?.strokeId === stroke.id && !stroke.callout && this.colorPicker.draft ? { ...stroke, callout: { color: this.colorPicker.draft, opacity: CALLOUT_OPACITY } } : stroke);
    this.calloutLayer = this.renderCallouts(this.svg, strokes, { preview,
      colorFor: stroke => this.colorPicker?.calloutColorFor(stroke) ?? stroke.callout.color });
    const byId = new Map(strokes.filter(isComment).map(stroke => [stroke.id, stroke]));
    this.commentCallouts = Array.from(this.calloutLayer?.children || []).filter(path => byId.has(path.getAttribute("data-callout-owner")));
    this.refreshCommentCallouts();
    const before = this.tagBackdrops || this.highlightGroup || this.markdownEmbeds?.layer || this.nodeGroup;
    if (this.calloutLayer) before.parentNode?.insertBefore(this.calloutLayer, before);
  }

  refreshCommentCallouts() {
    for (const path of this.commentCallouts || []) {
      path.classList.add("graphite-comment-motion");
      path.classList.toggle("is-comment-hidden", !this.commentsVisible);
    }
  }

  styleStrokeWidth(path, stroke, value = this.strokeWidth(stroke), prepared = false) {
    const width = String(value);
    if (path.style.getPropertyValue?.("--graphite-stroke-width") !== width) path.style.setProperty("--graphite-stroke-width", width);
    if (!prepared && handwritingStroke(stroke)) {
      const d = prepareStrokePath(stroke, Number(width)).d;
      if (path.getAttribute("d") !== d) path.setAttribute("d", d);
    }
  }

  refreshStrokeWidths(strokes = this.engine.getContentStrokes()) {
    this.viewportScheduler?.ink?.relocate(strokes,s=>this.strokeWidth(s));
    for (const stroke of strokes) {
      const path = this.strokePaths.get(stroke.id); if (path) this.styleStrokeWidth(path, stroke);
    }
    this.syncTagBackdrops();
    this.flashcards?.sync();
  }

  refreshLinkStyles() {
    this.inkTiles?.hide();
    const previousLinks=this.linkVisualIds;
    const fileSources=(this.engine.files?.all||[]).concat(this.engine.document.webLinks || []).flatMap(group=>group.sourceStrokeIds);
    const sources=new Set([...this.engine.links.all.flatMap(link=>link.sourceStrokeIds),...fileSources]);
    const referenced=new Set([...this.engine.links.all.flatMap(link=>link.sourceStrokeIds.concat(link.targetStrokeIds)),...fileSources]);
    const resolve = ids => new Set(this.engine.document.content.resolve(ids).map(stroke=>stroke.id));
    this.linkVisualIds=resolve(sources);
    this.linkReferencedIds=resolve(referenced);
    const tagged = new Set((this.engine.tags?.all || []).flatMap(group => group.strokeIds));
    this.tagVisualIds = resolve(tagged);
    this.tagSelectionIds = new Set(this.engine.tags?.resolve(this.filePicker?.session?.sourceIds || this.tagPicker?.session?.sourceIds || []).map(stroke => stroke.id) || []);
    const draft=this.toolHost?.mode==="stroke-link" ? this.toolHost.adapter : null;
    if(draft)for(const stroke of this.engine.links.resolve(draft.sourceIds))this.linkVisualIds.add(stroke.id);
    if(this.linkVisualIds.size!==(previousLinks?.size||0)||[...this.linkVisualIds].some(id=>!previousLinks?.has(id)))this.inkTiles?.invalidate();
    for(const [id,path] of this.strokePaths) {
      path.classList.toggle("graphite-stroke-link",this.linkVisualIds.has(id));
      path.classList.toggle("graphite-stroke-tag",this.tagVisualIds.has(id));
      path.classList.toggle("graphite-tag-selected",this.tagSelectionIds.has(id));
    }
    this.strokeLinks?.sync();
  }

  nodeHasLinkedInk(node) {
    const editing = new Set(this.engine.editingInkIds || []);
    // A single OCR string cannot represent independently hideable spans.
    if (node.strokes.some(isComment) && !node.strokes.every(isComment)) return true;
    return node.strokes.some(stroke=>this.linkReferencedIds?.has(stroke.id) || this.tagVisualIds?.has(stroke.id) || this.engine.widths.group(stroke) || this.engine.colors?.group(stroke) || resolvesStroke(stroke, editing));
  }

  styleTagPath(path, stroke, detached = false) {
    path.classList.toggle("graphite-stroke-tag", detached ? !!this.engine.tags?.tags(stroke).length : !!this.tagVisualIds?.has(stroke.id));
    path.classList.toggle("graphite-tag-selected", !detached && !!this.tagSelectionIds?.has(stroke.id));
  }

  renderTagBackdrops(parent, strokes, preview) {
    if (!this.engine.tags?.all.length) return;
    return renderBackdrops(parent, strokes.filter(stroke => this.isStrokeVisible(stroke)), createSvgElement, this.engine.tags?.all || [], { ...preview, widthFor: stroke => this.strokeWidth(stroke) });
  }

  syncTagBackdrops(preview) {
    for (const layer of this.tagBackdropVariants?.values() || []) layer?.remove();
    this.tagBackdrops?.remove(); this.tagBackdropVariants = null;
    const tagged=this.engine.document.content.resolve((this.engine.tags?.all || []).flatMap(group=>group.strokeIds));
    this.tagBackdrops = this.renderTagBackdrops(this.svg, tagged, preview);
    if (this.tagBackdrops) (this.highlightGroup || this.nodeGroup).parentNode?.insertBefore(this.tagBackdrops, this.highlightGroup || this.markdownEmbeds?.layer || this.nodeGroup);
    if (tagged.some(stroke => isComment(stroke) && this.tagVisualIds?.has(stroke.id)))
      this.tagBackdropVariants = new Map([[this.commentsVisible, this.tagBackdrops]]);
  }

  refreshCommentTagBackdrops() {
    if (!this.tagBackdropVariants) return;
    const visible = this.commentsVisible;
    if (!this.tagBackdropVariants.has(visible)) {
      const tagged=this.engine.document.content.resolve(this.engine.tags.all.flatMap(group=>group.strokeIds));
      const layer = this.renderTagBackdrops(this.svg, tagged);
      this.tagBackdropVariants.set(visible, layer);
      if (layer) {
        layer.classList.add("graphite-comment-motion", "is-comment-hidden");
        (this.highlightGroup || this.nodeGroup).parentNode?.insertBefore(layer, this.highlightGroup || this.markdownEmbeds?.layer || this.nodeGroup);
        // @starting-style supplies the incoming opacity without a layout read.
        layer.classList.remove("is-comment-hidden");
      }
    }
    this.tagBackdrops = this.tagBackdropVariants.get(visible);
    for (const [state, layer] of this.tagBackdropVariants) if (layer) {
      layer.classList.add("graphite-comment-motion"); layer.classList.toggle("is-comment-hidden", state !== visible);
    }
  }

  captureColorFeedback(stroke, targets) { return this.colorFeedback.capture(stroke, targets); }

  playColorFeedback(feedback) { this.colorFeedback.play(feedback); }

  captureStrokeFade(id) {
    if (!id || this.motionQuery?.matches) return null;
    const stroke = this.engine.getContentStrokes().find(stroke => stroke.id === id);
    return stroke ? this.createStrokePath(stroke, true) : null;
  }

  playStrokeFade(path) { this.colorFeedback.fade(path); }

  clearErasePreview() {
    if (this.erasePreviewFrame !== null) this.cancelRenderFrame(this.erasePreviewFrame);
    this.erasePreviewFrame = null;
    for (const id of this.erasePreviewIds) this.strokePaths.get(id)?.classList.remove("graphite-erase-target");
    this.erasePreviewIds.clear();
    this.eraseHighlightPath?.remove();this.eraseHighlightPath=null;
    this.activePath?.classList.remove("graphite-erase-active");
    this.eraseRegionPath?.remove();this.eraseRegionPath = null;
  }

  paintEraseTargets(targets) {
    if(targets.strokeIds.length||targets.strokeIds.size)this.inkTiles?.hide();
    const ids=new Set(targets.strokeIds);
    for (const id of this.erasePreviewIds) if (!ids.has(id)) this.strokePaths.get(id)?.classList.remove('graphite-erase-target');
    for (const id of ids) this.strokePaths.get(id)?.classList.add('graphite-erase-target');
    this.erasePreviewIds=ids;
    if (targets.highlightIds.length && this.highlightRenderer) {
      if (!this.eraseHighlightPath) {
        this.eraseHighlightPath=createSvgElement('path',{class:'graphite-erase-target',fill:'var(--color-red, #ea6962)',opacity:'.5','pointer-events':'none'});
        this.activeGroup.appendChild(this.eraseHighlightPath);
      }
      const selected=new Set(targets.highlightIds),none=new Set();
      const paths=this.engine.getHighlights().filter(mark=>selected.has(mark.id)).flatMap(mark=>
        this.highlightRenderer.markPaths(mark,none,null,this.engine.highlightInteractionFilter));
      this.eraseHighlightPath.setAttribute('d',paths.join(' '));
    } else { this.eraseHighlightPath?.remove();this.eraseHighlightPath=null; }
  }

  scheduleErasePreview() {
    if (this.erasePreviewFrame !== null || !this.engine.options.scratchErase ||
      this.engine.document.captureInk || this.activeHighlight || this.pressMode !== "ink") return;
    this.erasePreviewFrame = this.requestRenderFrame('input',() => {
      this.erasePreviewFrame = null;
      if (!this.drawing) return;
      const targets = this.engine.previewEraseTargets(this.activeErasePoints || this.activePoints, this.activeEraseState, this.activeInk?.sketch);
      this.paintEraseTargets(targets);
      this.activePath?.classList.toggle("graphite-erase-active", targets.active);
      if (targets.regions.length) {
        if (!this.eraseRegionPath) {
          this.eraseRegionPath = createSvgElement("path", {class:"graphite-erase-region"});
          (this.activePath?.parentNode||this.activeGroup).insertBefore(this.eraseRegionPath,this.activePath);
        }
        this.eraseRegionPath.setAttribute("d",eraseRegionPathData(targets.regions));
      } else { this.eraseRegionPath?.remove();this.eraseRegionPath = null; }
    });
  }

  createActivePath(points) {
    const path = createSvgElement("path", { class: "graphite-stroke" });
    if (!this.activeInk?.sketch) path.classList.add('graphite-stroke-active');
    path.setAttribute("d", this.activeOutline?.data() || this.pathData(points, true));
    path.classList.toggle("graphite-ink-outline", !!this.activeOutline);
    const stroke = this.activeInk || { color: this.inkColor, comment: this.commentInk };
    path.style.setProperty("--graphite-stroke-width", String(baseStrokeWidth(stroke)));
    this.styleStrokeColor(path, stroke); this.styleCommentInk(path, stroke);
    return path;
  }

  syncHighlights() {
    const pending = this.pendingHighlight?.document === this.engine.document ? this.pendingHighlight : null;
    const live = this.activeHighlight && this.activePoints ? { points: this.activePoints, snapshot: this.activeHighlight, sketch: this.activeInk?.sketch } : pending;
    this.highlightRenderer?.sync({ live, moving: this.toolHost?.livePreview });
  }

  finishHighlight(points, snapshot, createdAt) {
    const { cooperate, Cancelled } = require("../engine/cooperative");
    const job = this.pendingHighlight = { points, snapshot, sketch: this.sketchMode, document: this.engine.document };
    const iterator = this.engine.addHighlightSteps(points, { snapshot, createdAt, sketch: job.sketch });
    job.iterator = (function* () { job.mark = yield* iterator; return job.mark; })();
    this.syncHighlights();
    job.task = cooperate(job.iterator, {
      cancelled: () => this.pendingHighlight !== job || this.engine.document !== job.document,
      yieldTask: () => new Promise(resolve => setTimeout(resolve, 0))
    }).then(mark => this.completeHighlight(job, mark)).catch(error => {
      if (!(error instanceof Cancelled)) {
        console.error("Graphite: highlighter commit failed", error);
        new Notice(tr("Не удалось сохранить пометку текстовыделителя.", "Couldn’t save the highlight."));
      }
      if (this.pendingHighlight === job) { this.pendingHighlight = null; this.syncHighlights(); }
    });
    return job.task;
  }

  completeHighlight(job, mark) {
    if (this.pendingHighlight !== job) return;
    this.pendingHighlight = null;
    if (mark) {
      this.markDirty(); this.syncHighlights(); this.adjustHeightToContent();
      this.flashcards?.sync();
    } else this.syncHighlights();
    this.updateHint();
    if (this.ready) this.resumeRecognition();
    this.markdownEmbeds?.flush();
    return mark;
  }

  flushPendingHighlight() {
    const job = this.pendingHighlight;
    if (!job) return;
    if (job.document !== this.engine.document) { this.cancelPendingHighlight(); return; }
    return this.completeHighlight(job, job.mark || require("../engine/cooperative").drain(job.iterator));
  }

  cancelPendingHighlight() {
    const job = this.pendingHighlight;
    if (!job) return;
    this.pendingHighlight = null;
    job.iterator.return?.(); this.syncHighlights();
  }

  scheduleActiveRender() {
    if (this.activeRenderFrame !== null) return;
    this.activeRenderFrame = this.requestRenderFrame('input',() => {
      this.activeRenderFrame = null;
      if (!this.drawing) return;
      if (this.activeHighlight) this.syncHighlights();
      else if (this.activePath) {
        this.activePath.setAttribute("d", (this.activeOutline || this.activeInkPath).data());
        this.paintedSamples=this.activePoints.length;
      }
    });
  }

  wetDependencies() {
    const d = this.engine.document;
    return [d.content,d.strokeLinks,d.fileLinks,d.webLinks,d.strokeTags,d.strokeWidthModifiers,d.strokeColorGroups,
      d.flashcards,d.markdownEmbeds,d.highlights,d.highlightRevision,this.commentRevision,this.colorThemeKey,
      this.flashcards?.revision,this.engine.editingInkIds,this.toolHost?.mode,this.engine.recognitionRevision];
  }

  appendWetPath(stroke) {
    const d = this.engine.document, links = this.strokeLinks;
    if (!stroke || stroke !== d.wetStrokes.at(-1) || this.wetRendered.has(stroke.id) ||
        this.wetCommentEntries?.length !== d.wetStrokes.length - 1 || this.wetRendered.size !== d.wetStrokes.length - 1 ||
        !this.wetRefs || this.wetDependencies().some((ref,i)=>ref!==this.wetRefs[i]) ||
        stroke.color || stroke.callout || isComment(stroke) || stroke.symbol || stroke.arrow ||
        this.widthSession || this.colorPicker?.session || this.filePicker?.session || this.tagPicker?.session ||
        this.toolHost?.mode || this.toolHost?.busy || this.toolHost?.livePreview || this.pendingHighlight ||
        links?.menu || links?.pending || links?.hover || links?.preview?.linkId || this.flashcards?.preview ||
        this.flashcards?.historyRevealed?.size || this.alternativeMenu?.pinned || this.alternativeMenu?.isOpen ||
        this.engine.symbolSuggestions?.length || this.symbolSuggestion?.isAvailable) return false;
    // Writing classification can change flags on earlier contacts without
    // changing their appearance. Check the actual painted versions as well.
    if (this.wetCommentEntries.some(({stroke:old,comment},i)=>{
      const cached=this.wetRendered.get(old.id);
      return old!==d.wetStrokes[i] || comment!==isComment(old) || !cached || cached.points!==old.points ||
        cached.arrow!==old.arrow || cached.symbol!==old.symbol || cached.primitive!==old.primitive ||
        cached.color!==old.color || cached.ink!==old.ink || cached.inkDynamics!==old.inkDynamics;
    })) return false;
    const path = this.createStrokePath(stroke);
    this.wetGroup.appendChild(path);
    this.wetRendered.set(stroke.id,this.pathCache.get(stroke.id));
    this.wetCommentEntries.push({stroke,comment:false,path});
    this.flashcards?.inkAppended?.(stroke);
    this.syncAlternativeMenu();
    // This path only appends non-comment ink to an unchanged comment layer.
    // The full sync handles additions, removals and visibility changes.
    return true;
  }

  syncWetPaths({ syncFlashcards = true } = {}) {
    if (syncFlashcards && this.appendWetPath(this.engine.lastStrokeChange?.appended)) return;
    this.refreshLinkStyles();
    this.syncTagBackdrops();
    this.syncCallouts();
    const ids = new Set();
    for (const stroke of this.engine.getWetStrokes()) {
      ids.add(stroke.id);
      const previous = this.wetRendered.get(stroke.id);
      if (previous?.points === stroke.points && previous.arrow === stroke.arrow && previous.symbol === stroke.symbol && previous.primitive === stroke.primitive && previous.color === stroke.color && previous.ink === stroke.ink && previous.inkDynamics === stroke.inkDynamics) {
        previous.path.classList.toggle("graphite-stroke-link",this.linkVisualIds.has(stroke.id));
        this.styleTagPath(previous.path, stroke);
        this.styleStrokeColor(previous.path, stroke);
        this.styleStrokeWidth(previous.path, stroke);
        this.styleCommentInk(previous.path, stroke);
        this.strokePaths.set(stroke.id, previous.path);
        continue;
      }
      if (previous) previous.path.parentNode?.removeChild(previous.path);
      const path = this.createStrokePath(stroke);
      this.wetGroup.appendChild(path);
      this.wetRendered.set(stroke.id, { points: stroke.points, arrow: stroke.arrow, symbol:stroke.symbol, primitive:stroke.primitive, color:stroke.color, ink:stroke.ink, inkDynamics:stroke.inkDynamics, path });
    }
    for (const [id, item] of this.wetRendered) {
      if (ids.has(id)) continue;
      item.path.parentNode?.removeChild(item.path);
      this.wetRendered.delete(id);
      this.strokePaths.delete(id);
    }
    const entries = this.engine.getWetStrokes().map(stroke => ({ stroke, comment: isComment(stroke), path: this.wetRendered.get(stroke.id).path }));
    if (!this.wetCommentEntries || entries.length !== this.wetCommentEntries.length || entries.some((item, i) => item.path !== this.wetCommentEntries[i].path || item.comment !== this.wetCommentEntries[i].comment)) {
      for (const { path } of entries) { path.commentBatch = null; this.wetGroup.appendChild(path); }
      for (const batch of this.wetCommentBatches || []) batch.group.remove();
      this.wetCommentBatches = this.batchCommentPaths(this.wetGroup, entries); this.wetCommentEntries = entries;
    }
    this.syncAlternativeMenu();
    this.commentControl?.sync();
    this.syncHighlights();
    if (syncFlashcards) this.flashcards?.sync();
    this.wetRefs = this.wetDependencies();
  }

  syncAlternativeMenu() {
    if (this.sketchMode) return;
    const index = this.engine.document.content;
    const recent = this.alternativeMenu?.recentStrokes;
    const latest = recent && index.resolve(recent.keys());
    const local = latest && !this.alternativeMenu.pinned && this.alternativeMenu.registry?.supportsWaveQuery &&
      latest.every(stroke=>!stroke.primitive || stroke.primitive==='wave');
    const selectable = subset => this.selectableStrokes(this.engine.links.visibleStrokes(subset));
    const context = { cellSize: this.engine.document.cellSize };
    if (local) context.queryWave = box => selectable(index.query(box));
    this.alternativeMenu?.sync(selectable(local ? latest : undefined), context);
    this.symbolSuggestion?.sync(this.engine.getSymbolSuggestions().filter(item => item.strokeIds.every(id => this.isStrokeVisible(index.find(id)))));
    // One lower-button target at a time: the most recent input wins.
    if (this.symbolSuggestion?.isAvailable && this.alternativeMenu?.isAvailable) {
      if (this.symbolSuggestion.target.sequence >= this.alternativeMenu.target.sequence) this.alternativeMenu.hide();
      else this.symbolSuggestion.hide();
    }
    this.alternativeMenu?.updateViewport({ zoom: this.zoom, origin: this.canvasOrigin });
    this.symbolSuggestion?.updateViewport({ zoom: this.zoom, origin: this.canvasOrigin });
    this.beginnerHint?.invalidate();
  }

  confirmAlternativeAction() {
    const suggestion = this.symbolSuggestion?.target?.suggestion;
    if (!suggestion) { this.alternativeMenu?.toggle(); return; }
    this.cancelPreviewWork();
    this.symbolSuggestion.hide();
    if (!this.engine.acceptSymbolSuggestion(suggestion)) return;
    this.renderAll();
    this.markDirty();
    this.resumeRecognition();
  }

  scheduleWetPreviewRender() {
    if (this.wetPreviewFrame !== null) return;
    const document = this.engine.document;
    this.wetPreviewFrame = requestAnimationFrame(() => {
      this.wetPreviewFrame = null;
      if (this.ready && !this.closing && !this.drawing && !this.navigationBusy && document===this.engine.document) {
        this.renderWetVdbPreview();
      }
    });
  }

  colorForNode(id) {
    let hash = 0;
    for (let i = 0; i < id.length; i += 1) {
      hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
    }
    return NODE_COLORS[hash % NODE_COLORS.length];
  }

  renderBindings(node, nodeMap, debugLayer, color) {
    const targetIds = new Set();
    if (typeof node.targetNodeId === "string") targetIds.add(node.targetNodeId);
    for (const id of node.groupedNodeIds || []) targetIds.add(id);
    for (const id of node.enclosedNodeIds || []) targetIds.add(id);
    if (typeof node.fromNodeId === "string") targetIds.add(node.fromNodeId);
    if (typeof node.toNodeId === "string") targetIds.add(node.toNodeId);

    if (node.kind === "connector" && node.fromNodeId && node.toNodeId) {
      const fromNode = nodeMap.get(node.fromNodeId), toNode = nodeMap.get(node.toNodeId);
      const from = fromNode && this.engine.tools.resolver.interactionNode(fromNode);
      const to = toNode && this.engine.tools.resolver.interactionNode(toNode);
      if (from && to) {
        const a = bboxCenter(from.bbox);
        const b = bboxCenter(to.bbox);
        debugLayer.appendChild(
          createSvgElement("line", {
            class: "graphite-binding",
            x1: a.x,
            y1: a.y,
            x2: b.x,
            y2: b.y,
            stroke: color
          })
        );
      }
    }

    if (targetIds.size > 0) {
      const source = bboxCenter(node.bbox || { minX: 0, minY: 0, maxX: 0, maxY: 0 });
      for (const id of targetIds) {
        if (node.kind === "connector" && id === node.fromNodeId) {
          continue;
        }
        if (node.kind === "connector" && id === node.toNodeId) {
          continue;
        }
        const targetNode = nodeMap.get(id), target = targetNode && this.engine.tools.resolver.interactionNode(targetNode);
        if (!target) {
          continue;
        }
        const targetCenter = bboxCenter(target.bbox);
        debugLayer.appendChild(
          createSvgElement("line", {
            class: "graphite-binding",
            x1: source.x,
            y1: source.y,
            x2: targetCenter.x,
            y2: targetCenter.y,
            stroke: color
          })
        );
      }
    }

    if (
      node.alignment &&
      Number.isFinite(node.alignment.top) &&
      Number.isFinite(node.alignment.bottom)
    ) {
      const x1 = node.bbox.minX - 12;
      const x2 = node.bbox.maxX + 12;
      for (const y of [node.alignment.top, node.alignment.bottom]) {
        debugLayer.appendChild(
          createSvgElement("line", {
            class: "graphite-binding",
            x1,
            y1: y,
            x2,
            y2: y,
            stroke: color
          })
        );
      }
    }
  }

  renderNodeDebug(node, nodeMap, color, interactionNode, previous = null, prepare = false, region=this.debugWindow) {
    const debugLayer = previous || createSvgElement("g", { class: "graphite-node-debug" });
    if (!prepare && this.deferDebug) { debugLayer.deferred = true; return debugLayer; }
    debugLayer.deferred = false;
    debugLayer.classList.toggle("is-without-interaction", !interactionNode);
    vdbRuns.setSurface(debugLayer,interactionNode?.vdb,color,region || null,createSvgElement);
    if (interactionNode) {
      this.renderBindings(interactionNode, nodeMap, debugLayer, color);
      renderJoins(interactionNode, debugLayer, createSvgElement);
    }
    const {runs,bindings}=debugLayer.coverage;
    let position=runs.size;
    while(position<debugLayer.children.length)bindings.push(debugLayer.children[position++]);
    return debugLayer;
  }

  refreshNodeComments(node, nodeMap, rendered) {
    if (rendered.commentRevision === this.commentRevision) return;
    rendered.commentRevision = this.commentRevision;
    for (const { path, stroke } of rendered.comments) this.styleCommentInk(path, stroke);
    for (const batch of rendered.commentBatches) this.styleCommentBatch(batch);
    const targets = [node.targetNodeId, node.fromNodeId, node.toNodeId, ...(node.groupedNodeIds || []), ...(node.enclosedNodeIds || [])];
    if (!rendered.comments.length && !targets.some(id => nodeMap.get(id)?.strokes.some(isComment))) return;
    const interactionNode = this.engine.tools.resolver.interactionNode(node), visible = this.commentsVisible;
    // VDB/binding DOM has two presentation variants, both tied to the same
    // geometry references. Repeated toggles reuse them instead of rasterizing.
    let debug = rendered.commentDebug.get(visible);
    if (!debug || debug.deferred && !this.deferDebug) {
      debug = this.renderNodeDebug(node, nodeMap, this.colorForNode(node.id), interactionNode);
      rendered.commentDebug.set(visible, debug);
    }
    if (debug !== rendered.debugLayer) {
      if (this.vdbVisible) vdbRuns.updateRuns(debug,this.debugWindow,createSvgElement);
      const previous = rendered.debugLayer;
      if (previous.parentNode) previous.parentNode.insertBefore(debug, previous);
      previous.remove(); rendered.debugLayer = debug;
    }
  }

  // A whole ordinary field can keep the same paint order through a move or
  // scale. Check every slot before touching any path. Splits, masks, OCR and
  // specialized paths still go through the normal assembly below.
  updateMovedLayer(cached, strokes) {
    if (!cached || cached.showText || cached.comments.length || cached.entries.length !== strokes.length ||
        this.colorFeedback?.active || this.widthSession || this.colorPicker?.active ||
        !strokes.length || !strokes[0].manualTransform || cached.nodeLayer.children.length !== strokes.length) return false;
    for (let i=0; i<strokes.length; i++) {
      const stroke=strokes[i], {path,stroke:old}=cached.entries[i], item=this.pathCache.get(stroke.id);
      if (stroke.id!==old.id || !stroke.manualTransform || item?.path!==path || item.stroke!==old ||
          cached.nodeLayer.children[i]!==path || path.commentBatch || path.hasAttribute('transform') ||
          path.hasAttribute('mask') || path.hasAttribute('clip-path') || isComment(stroke) ||
          item.primitive!==stroke.primitive || item.symbol!==stroke.symbol || item.arrow!==stroke.arrow ||
          item.inkDynamics!==stroke.inkDynamics || item.color!==stroke.color ||
          stroke.primitive || item.primitive || stroke.symbol || item.symbol || stroke.arrow || item.arrow ||
          handwritingStroke(stroke) || handwritingStroke(old) || stroke.inkDynamics || item.inkDynamics ||
          stroke.color || item.color || stroke.ink?.color || item.ink?.color) return false;
    }
    for (const stroke of strokes) {
      const item=this.pathCache.get(stroke.id);
      // A transform can detach the pen settings. The centerline is width
      // independent and createStrokePath refreshes the live styles below.
      item.ink=stroke.ink;
      if (item.points!==stroke.points) {
        item.path.setAttribute('d',prepareStrokePath(stroke).d);
        item.points=stroke.points;
      }
    }
    return true;
  }

  renderNode(node, nodeMap, detached = false, strokes = node.strokes, transfers = null, keepMounted = false) {
    const showText=node.renderMode==="text"&&typeof node.recognizedText==="string"&&!this.nodeHasLinkedInk(node);
    const targets = [node.targetNodeId, node.fromNodeId, node.toNodeId, ...(node.groupedNodeIds || []), ...(node.enclosedNodeIds || [])];
    // Build the same ordered snapshot without allocating a pair for every
    // property of every stroke on a cache hit.
    const references = [node, showText, this.colorThemeKey, this.engine.document.strokeTags];
    for (const key of Object.keys(node)) if (key !== "strokes") references.push(key, node[key]);
    for (const stroke of strokes) {
      references.push(stroke);
      for (const key of Object.keys(stroke)) references.push(key, stroke[key]);
    }
    for (const id of targets) {
      const target = nodeMap.get(id);
      references.push(id, target?.bbox, target?.strokes);
    }
    const cached = this.renderedNodes.get(node.id);
    if (!detached && cached && references.length === cached.references.length && references.every((value,index) => value === cached.references[index])) {
      this.refreshNodeComments(node, nodeMap, cached);
      if (cached.debugLayer.deferred && !this.deferDebug) this.ensureNodeDebug(node,nodeMap,cached);
      if (!showText) {
        for (const stroke of strokes) this.createStrokePath(stroke);
      }
      return cached;
    }
    const color = this.colorForNode(node.id), interactionNode = !this.deferDebug && this.engine.tools.resolver.interactionNode(node);
    const debugLayer = this.renderNodeDebug(node, nodeMap, color, interactionNode);
    const reuse = keepMounted && !detached && !showText && this.updateMovedLayer(cached,strokes);
    const nodeLayer = reuse ? cached.nodeLayer : createSvgElement("g", { class: "graphite-node" });
    const comments = [], entries = [];
    if (showText) {
      this.renderRecognizedText(node, nodeLayer, color);
      if (node.strokes.every(isComment)) for (const path of nodeLayer.children) comments.push({ path, stroke: node.strokes[0] });
    } else {
      for (const stroke of strokes || []) {
        const path = transfers?.get(stroke) || this.createStrokePath(stroke, detached);
        if (!reuse) nodeLayer.appendChild(path);
        entries.push({ path, stroke });
        if (isComment(stroke)) comments.push({ path, stroke });
      }
    }
    const commentBatches = detached ? [] : this.batchCommentPaths(nodeLayer, entries);
    const rendered = { references, debugLayer, nodeLayer, comments, commentBatches, entries, strokes, showText, commentRevision: this.commentRevision,
      commentDebug: new Map([[this.commentsVisible, debugLayer]]) };
    if (!detached) this.renderedNodes.set(node.id, rendered);
    return rendered;
  }

  renderRecognizedText(node, nodeLayer, color) {
    const text = node.recognizedText || "";
    const textLines = text.split(/\r?\n/);
    const lines =
      Array.isArray(node.lines) && node.lines.length > 0
        ? node.lines
        : [
            {
              bbox: node.bbox,
              baseline: Number.isFinite(node.baseline) ? node.baseline : null
            }
          ];

    for (let index = 0; index < Math.max(lines.length, textLines.length); index += 1) {
      const lineText = textLines[index] || "";
      if (!lineText) {
        continue;
      }
      const line = lines[Math.min(index, lines.length - 1)] || {};
      const bbox = line.bbox && Number.isFinite(line.bbox.minX) ? line.bbox : node.bbox;
      const height = Math.max(12, bbox.maxY - bbox.minY);
      const fontSize = Math.max(10, Math.min(120, height * 0.74));
      const baseline = Number.isFinite(line.baseline)
        ? line.baseline
        : bbox.maxY - fontSize * 0.18;
      const lineIds = new Set(line.strokeIds || []);
      const lineStrokes = lineIds.size ? node.strokes.filter(stroke => lineIds.has(stroke.id)) : node.strokes;
      const textColor = themeCSS(this.contentEl, effectiveStrokeColor(lineStrokes.find(stroke => effectiveStrokeColor(stroke)) || lineStrokes[0] || {})) || "var(--graphite-base-ink, var(--text-normal))";
      const textElement = createSvgElement("text", {
        class: "graphite-recognized-text",
        x: bbox.minX,
        y: baseline,
        fill: textColor,
        "font-size": fontSize,
        "font-family": "'Segoe UI', 'SF Pro Text', system-ui, sans-serif",
        "font-weight": "500",
        "data-node-id": node.id
      });
      textElement.textContent = lineText;
      if (this.inkPaints) textElement.style.setProperty("--graphite-paint-text", this.inkPaints.color(textColor));
      this.styleCommentInk(textElement, lineStrokes[0] || {});
      nodeLayer.appendChild(textElement);
    }
  }

  renderAll(preparedViewport = null, camera = null) {
    if (!this.ready) {
      return;
    }
    // The surface dimensions have already been applied. Mounting SVG ink
    // doesn't change the camera, but reading it again forces layout of all ink.
    // A replacement window below is authoritative, including after undo.
    this.inkTiles?.hide(false);
    const layout = camera || this.flashcards?.layout?.();
    this.clearErasePreview();
    this.toolHost?.clearTransformPreview();
    this.strokePaths.clear();
    // Sample the card palette only after both wet and compiled paths are back
    // in the DOM. Undo/Redo can replace either representation in one render.
    this.syncWetPaths({ syncFlashcards: false });
    this.viewportScheduler?.cancelWindowWork();
    try {
      this.viewportScheduler=new (require('./stroke-viewport').ViewportScheduler)(this,preparedViewport);
    } catch(error) {
      this.viewportScheduler=null;console.warn('Graphite: viewport fallback',error);
    }
    this.nodeViewport=this.viewportScheduler?.nodes||null;
    this.inkTiles?.bind(this.viewportScheduler?.mode==='auto'?this.viewportScheduler.ink:null,this.colorThemeKey);
    this.syncNodeWindow(this.nodeViewport && this.flashcards.viewport(layout),true);
    this.renderWetVdbPreview();
    for (const id of this.pathCache.keys()) {
      if (!this.strokePaths.has(id)) this.pathCache.delete(id);
    }
    if (this.drawing && this.activePath) {
      this.activeSurface().appendChild(this.activePath);
      this.erasePreviewIds.clear();
      this.scheduleErasePreview();
    }
    this.toolHost?.updateBBox();
    this.toolHost?.render();
    const preview = this.toolHost?.livePreview || null;
    this.flashcards?.sync(preview, null, layout);
    this.wetRefs = this.wetDependencies();
    this.updateHint();
    this.markdownEmbeds?.sync(preview,this.markdownEmbeds.viewport?.(layout));
    this.syncHighlights();
  }

  syncNodeWindow(box, full = false, extra = [], changed = null) {
    const d = this.engine.document, window = this.nodeViewport;
    if(extra.length||changed)this.inkTiles?.hide();
    if (this.debugWindow && box && !this.panInertia?.animation) {
      const region=vdbRuns.windowFor(box,this.zoom,this.debugWindow);
      if (region!==this.debugWindow) {
        this.debugWindow=region;
        for (const rendered of this.renderedNodes.values()) vdbRuns.updateRuns(rendered.debugLayer,region,createSvgElement);
      }
    }
    const preview = !full && !extra.length && this.toolHost?.transformPreview;
    if (preview) this.toolHost.refreshPreviewWindow?.(box);
    if (!full && ((window ? window.document !== d : !changed) || this.panInertia?.animation ||
        !extra.length && (!preview || changed) && this.toolHost?.livePreview)) return;
    if (!full && !changed && !extra.length && this.viewportScheduler?.resident() && this.renderedNodes.size===d.nodes.length) return;
    // The moving owners are pinned for the gesture. Still mount stationary
    // neighbours on scroll, but skip repeated card updates at the same camera.
    if (preview && box && !changed) {
      const last=preview.camera;
      if (last && last.minX===box.minX && last.minY===box.minY && last.maxX===box.maxX && last.maxY===box.maxY) return;
      preview.camera=box;
    }
    const {same}=require('./stroke-viewport');
    let nodes=d.nodes,groups=null;
    if(window)try{
      const plan=this.viewportScheduler.plan(this,box,extra,!full&&!changed&&!extra.length);
      if(!plan)return;
      ({nodes,groups}=plan);
    }
    catch(error){
      this.inkTiles?.reset(false);
      console.warn('Graphite: viewport fallback',error);this.nodeViewport=this.viewportScheduler=null;
      nodes=d.nodes.slice();full=true;this.strokePaths.clear();this.syncWetPaths({syncFlashcards:false});
    }
    const budget=this.viewportScheduler?.currentBudget, started=budget&&performance.now();
    const nodeMap=d.nodeIndex;
    const subset=node=>groups&&node.renderMode!=='text'?(groups.get(node)||[]):node.strokes;
    const mounted = new Set(nodes.map(node=>node.id));
    if (!full && window && (extra.length || this.toolHost?.busy || this.drawing || this.colorFeedback?.active)) {
      for (const id of this.renderedNodes.keys()) if (!mounted.has(id) && nodeMap.has(id)) {
        mounted.add(id); nodes.push(nodeMap.get(id));
      }
      nodes.sort((a,b)=>window.order.get(a)-window.order.get(b));
    }
    if (!full && !changed && mounted.size===this.renderedNodes.size && nodes.every(node=>same(this.renderedNodes.get(node.id)?.strokes,subset(node)))) return;
    const place = (parent, child, index) => {
      if (parent.children[index] === child) return;
      if (parent.insertBefore) parent.insertBefore(child, parent.children[index] || null);
      else parent.appendChild(child);
    };
    // A split has temporary siblings directly before its source in either
    // SVG. Count these slots independently when inserting newly visible nodes.
    let fragments;
    if (preview?.placements?.length) {
      fragments=new Map();
      for (const {before,layer} of preview.placements) {
        if (!fragments.has(before)) fragments.set(before,[]);
        fragments.get(before).push(layer);
      }
    }
    // Resolve destinations before deleting the former owner's cache. Only
    // transfer identical, mounted ink during a model-only window change.
    const transfers=new Map();
    if(!full && changed && !this.colorFeedback?.active && !this.widthSession && !this.colorPicker?.active){
      for(const node of nodes)if(changed.has(node) && node.renderMode!=='text'){
        for(const stroke of subset(node)){
          if(isComment(stroke) || stroke.primitive==='ellipse')continue;
          const entry=this.pathCache.get(stroke.id);
          if(entry && entry.points===stroke.points && entry.primitive===stroke.primitive && entry.arrow===stroke.arrow &&
             entry.symbol===stroke.symbol && entry.ink===stroke.ink && entry.inkDynamics===stroke.inkDynamics &&
             entry.color===stroke.color && entry.path===this.strokePaths.get(stroke.id) && !entry.path.commentBatch &&
             d.content.direct.get(stroke.id)?.length===1 && entry.stroke===stroke)transfers.set(stroke,entry.path);
        }
      }
    }
    const remove=({stroke,path})=>{
      if(transfers.get(stroke)===path)return;
      if(this.strokePaths.get(stroke.id)===path)this.strokePaths.delete(stroke.id);
      if(this.pathCache.get(stroke.id)?.path===path)this.pathCache.delete(stroke.id);
      path.commentBatch=null;path.parentNode?.removeChild(path);
    };
    for (const [id, rendered] of this.renderedNodes) if (!mounted.has(id)) {
      if (!full) for (const entry of rendered.entries)remove(entry);
      rendered.debugLayer.parentNode?.removeChild(rendered.debugLayer);
      rendered.nodeLayer.parentNode?.removeChild(rendered.nodeLayer);
      this.renderedNodes.delete(id);
    }
    let debugIndex=0, inkIndex=0;
    for (let index = 0; index < nodes.length; index++) {
      const node = nodes[index], previous = this.renderedNodes.get(node.id);
      const strokes=subset(node);
      let rendered=previous;
      if(full||!previous||changed?.has(node)){
        if(!full&&previous){const keep=new Set(strokes);for(const e of previous.entries)if(!keep.has(e.stroke))remove(e);}
        rendered=this.renderNode(node,nodeMap,false,strokes,transfers,full);
      }else if(!same(previous.strokes,strokes)){
        const keep=new Set(strokes), mountedPaths=new Map();
        for(const e of previous.entries)if(!keep.has(e.stroke))remove(e);else mountedPaths.set(e.stroke,e.path);
        if(previous.comments.length||strokes.some(isComment)){
          rendered=this.renderNode(node,nodeMap,false,strokes);
        }else{
          // A pan inside one field changes membership only. Do not touch
          // existing styles, masks, debug geometry or sibling fields.
          previous.entries=strokes.map((stroke,i)=>{
            const path=mountedPaths.get(stroke)||this.createStrokePath(stroke);
            place(previous.nodeLayer,path,i);return {stroke,path};
          });
          previous.strokes=strokes;previous.references=[];
        }
      }
      if (previous && previous !== rendered) {
        previous.debugLayer.parentNode?.removeChild(previous.debugLayer);
        if (previous.nodeLayer!==rendered.nodeLayer) previous.nodeLayer.parentNode?.removeChild(previous.nodeLayer);
      }
      if (fragments) {
        for (const layer of fragments.get(rendered.debugLayer) || []) place(this.debugGroup,layer,debugIndex++);
        for (const layer of fragments.get(rendered.nodeLayer) || []) place(this.nodeGroup,layer,inkIndex++);
      }
      place(this.debugGroup, rendered.debugLayer, debugIndex++);
      place(this.nodeGroup, rendered.nodeLayer, inkIndex++);
    }
    if (!full) this.flashcards?.syncOwnerPaths();
    if(this.foundersLayer?.plan?.hidden.size)this.foundersLayer.mask();
    if(budget)budget.measure(performance.now()-started);
  }

  refreshMountedFields(changed) {
    const d=this.engine.document;
    for(const node of changed){
      const old=this.renderedNodes.get(node.id);
      if(!old)continue;
      const rendered=this.renderNode(node,d.nodeIndex,false,old.strokes);
      if(rendered===old)continue;
      for(const key of ['nodeLayer','debugLayer']){
        old[key].parentNode?.insertBefore(rendered[key],old[key]);
        old[key].remove();
      }
    }
  }

  syncLiveField(change) {
    const d=this.engine.document,{node,created,stroke,removed,oldMode}=change.field;
    const ink=this.viewportScheduler?.ink;
    if(removed){
      this.inkTiles?.invalidate();
      for(const old of removed)this.nodeViewport?.remove(old);
      if(oldMode==='text')this.nodeViewport?.append(change.field);
      if(ink)for(const [rank,item] of node.strokes.entries()){
        const record=ink.records.get(item.id);
        if(record){record.node=node;record.rank=rank;}
      }
    }else this.nodeViewport?.append(change.field);
    if(ink)ink.previous.add(ink.add(node,stroke,node.strokes.length-1,s=>this.strokeWidth(s),
      !removed&&!change.grownFields&&oldMode!=='text'));
    const changed=new Set(change.grownFields||[]);
    if(removed)changed.add(node);
    for(const dependent of d.content.dependents([node.id,...(change.grownStrokes||[]).map(item=>item.node.id)]))changed.add(dependent);
    this.nodeViewport?.relocate(changed);
    if(change.grownStrokes)ink?.relocate(change.grownStrokes.map(item=>item.stroke),s=>this.strokeWidth(s));
    const previous=this.renderedNodes.get(node.id);
    if(removed){
      this.syncNodeWindow(this.flashcards?.viewport?.(),false,[],changed);
    }else if(!previous && (created||this.inkTiles?.overlay)){
      // A quick pen contact can arrive before the destination SVG window.
      // Install only its new path; the covered window fills in the rest.
      const rendered=this.renderNode(node,d.nodeIndex,false,created?node.strokes:[stroke]);
      const next=!created&&d.nodes.slice(d.content.offsets.get(node)+1).find(n=>this.renderedNodes.has(n.id));
      const sibling=next&&this.renderedNodes.get(next.id);
      if(sibling){
        this.nodeGroup.insertBefore(rendered.nodeLayer,sibling.nodeLayer);
        this.debugGroup.insertBefore(rendered.debugLayer,sibling.debugLayer);
      }else{
        this.nodeGroup.appendChild(rendered.nodeLayer);
        this.debugGroup.appendChild(rendered.debugLayer);
      }
    }else if(previous && !previous.showText && !isComment(stroke) && !previous.commentBatches.length){
      const path=this.createStrokePath(stroke);
      previous.nodeLayer.appendChild(path);
      previous.entries.push({stroke,path});
      previous.strokes=previous.strokes.length===node.strokes.length-1?node.strokes:previous.strokes.concat(stroke);
      previous.references=[];
      previous.commentDebug.clear();
      if(!this.deferDebug){
        const layer=this.renderNodeDebug(node,d.nodeIndex,this.colorForNode(node.id),this.engine.tools.resolver.interactionNode(node),previous.debugLayer);
        previous.commentDebug.set(this.commentsVisible,layer);
      }else previous.debugLayer.deferred=true;
    }else if(previous){
      previous.strokes=previous.strokes.length===node.strokes.length-1?node.strokes:previous.strokes.concat(stroke);
      changed.add(node);
    }else return this.syncNodeWindow(this.flashcards?.viewport?.(),true);
    if(change.grownFields && this.nodeViewport && this.flashcards){
      // Growth can bring previously offscreen paths into the window. Replan
      // and refresh the affected owners in the same pass as the card update.
      this.flashcards.sync(null,changed);
    }else{
      if(!removed)this.refreshMountedFields(changed);
      if(change.grownFields)this.flashcards?.sync();
      else this.flashcards?.inkAppended?.(stroke);
    }
    if(isComment(stroke))this.commentControl?.sync();
    if(stroke.callout)this.syncCallouts();
    if(this.inkTiles?.worker)this.flashcards?.requestViewport();
    this.syncAlternativeMenu();
  }

  syncStrokeChange() {
    const change=this.engine.lastStrokeChange, d=this.engine.document;
    if (change.field) return this.syncLiveField(change);
    if (!change.nodesChanged) return this.syncWetPaths();
    if (!change.grownFields || !change.appended || this.nodeViewport?.document!==d ||
        this.toolHost?.selectedIds?.length || this.colorFeedback?.active ||
        change.grownStrokes.some(({stroke})=>this.linkReferencedIds?.has(stroke.id) || this.tagVisualIds?.has(stroke.id) ||
          stroke.color || stroke.callout || this.engine.colors?.group(stroke) || this.engine.widths.group(stroke)) ||
        !this.appendWetPath(change.appended)) return this.renderAll();
    const changed=new Set(change.grownFields);
    for (const node of d.content.dependents(change.grownStrokes.map(({node})=>node.id))) changed.add(node);
    this.nodeViewport.relocate(changed);
    this.viewportScheduler?.ink?.relocate(change.grownStrokes.map(item=>item.stroke),s=>this.strokeWidth(s));
    this.flashcards.updateViewport(true,changed);
    // finishStroke schedules the wet overlay once for the next paint, just
    // as for an ordinary append. The grown paths above are already current.
  }

  renderWetVdbPreview() {
    if (this.deferDebug) {
      this.wetPreviewLayer?.remove(); this.wetPreviewLayer = this.wetPreviewData = null;
      return;
    }
    const preview = this.engine.getWetVdbPreview(stroke => this.isStrokeVisible(stroke));
    if(this.wetPreviewData===preview&&(!this.wetPreviewLayer||this.wetPreviewLayer.parentNode===this.debugGroup))return;
    this.wetPreviewData=preview;
    if (!preview || !Array.isArray(preview.boundary) || preview.boundary.length === 0) {
      this.wetPreviewLayer?.remove(); this.wetPreviewLayer = null;
      return;
    }
    const cellSize = preview.cellSize || 32;
    const layer = this.wetPreviewLayer || createSvgElement("g", { class: "graphite-vdb-preview" });
    // cellPairs already produces unique, row-sorted cells. Retain the exact
    // per-run rectangles (including dash origins) and only edit changed runs.
    const old = layer.previewRuns || new Map(), runs = new Map();
    const pairs = preview.boundary;
    for (let i = 0; i < pairs.length;) {
      const [start, cy] = pairs[i++];
      let end = start;
      while (i < pairs.length && pairs[i][1] === cy && pairs[i][0] === end + 1) end = pairs[i++][0];
      const key = `${cellSize}:${cy}:${start}:${end}`;
      const rect = old.get(key) || createSvgElement("rect", {
          class: "graphite-vdb-preview-cell",
          x: start * cellSize,
          y: cy * cellSize,
          width: (end - start + 1) * cellSize,
          height: cellSize,
          fill: "#5b8def",
          "fill-opacity": "0.08",
          stroke: "#5b8def",
          "stroke-opacity": "0.45",
          "stroke-width": "1",
          "stroke-dasharray": "4 3"
        });
      runs.set(key,rect);
    }
    for (const [key, rect] of old) if (!runs.has(key)) rect.remove();
    let index = 0;
    for (const rect of runs.values()) {
      const current = layer.children[index++];
      if (current !== rect) layer.insertBefore(rect, current || null);
    }
    layer.previewRuns = runs;
    if (layer.parentNode !== this.debugGroup) this.debugGroup.appendChild(layer);
    this.wetPreviewLayer = layer;
  }

  syncQuickSetup(animate=false) {
    this.plugin?.onboardingCoordinator?.tutorial?.sync(this);
    if(this.quickButton || this.plugin?.settings?.quickSetupEnabled && this.hudEl)
      require('./quick-setup/button').syncButton(this,animate,{Setting,setIcon});
  }

  restoreSetupFocus() {
    this.foundersLayer?.sync(this.engine.document);
    if(!this.setupScreen&&!this.tutorialOffer)this.fundingWidget?.sync(this.engine.document);
    this.updateHint();this.syncQuickSetup();
    if(!this.tutorialOffer&&this.app.workspace.activeLeaf===this.leaf)(this.splashScreen?.visible?this.hintEl?.querySelector('button'):this.scrollEl)?.focus({preventScroll:true});
  }

  updateHint() {
    this.beginnerHint?.invalidate();
    if (!this.hintEl) {
      return;
    }
    const hasContent = this.engine.hasContent();
    const canvasInitialized = this.engine.document.canvasModeStored === true;
    const hintsDisabled = this.preferences?.showHints === false;
    const documentReady = this.documentLoaded && this.loadedFile === this.file;
    const visible = documentReady && !(hintsDisabled || hasContent || this.drawing || canvasInitialized || this.chooserDismissed || this.tutorialOffer || this.plugin?.settings?.tutorialOffer==='pending');
    if (this.splashScreen) {
      this.splashScreen.update({ visible, selectedMode: this.engine.document.canvas.mode, documentKey: this.engine.document, immediate: !documentReady });
      this.syncQuickSetup();
      return;
    }
    this.hintEl.classList.toggle("is-hidden", !visible);
    for (const [mode, button] of this.canvasButtons || []) {
      const selected = mode === this.engine.document.canvas.mode;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
  }

  onPointerDown(event, cursorTracked = false) {
    if (event.target?.closest?.('.graphite-funding-link')) return;
    if (event.pointerType==='touch') return this.routeInput(event);
    if (!cursorTracked) this.rememberCursorPosition(event);
    if (this.splashInputGate?.handle(event)) return;
    if (this.inputBlocked()) return;
    if (event.target?.closest?.(".graphite-hud-button")) {
      this.onHudPointerDown(event);
      return;
    }
    if (this.smoothingPanel?.handlePointer(event)) return;
    if (this.markdownEmbeds?.canvasInput(event)) return;
    this.stopSmoothNavigation({panning:this.isPanPointer(event)});
    if (this.handleAlternativePointer(event)) return;
    this.stopPanInertia();
    if (!this.ready || this.panState || !event.isPrimary) return;
    // Drawing prevents the browser's normal focus change. Move keyboard focus
    // off a previously clicked chooser/zoom button so mapped keys reach the canvas.
    this.scrollEl.focus?.({ preventScroll:true });
    if (this.isPanPointer(event)) {
      if (this.drawing && event.pointerId !== this.activePointerId) return;
      this.startPanning(event);
      return;
    }
    this.clearRecentPanInk();
    this.resetLowerTaps();
    if (this.drawing) return;
    if (event.button !== 0) return;
    if(this.inkTiles?.showing && (this.penId==='highlighter-pen'||this.commentInk||this.sketchMode||
        this.activeSurface()!==this.penGroup||!this.inkTiles.covers(this.cameraLayout()?.box||this.flashcards.viewport())))this.inkTiles.hide();
    this.flushPendingHighlight();
    if (this.toolHost?.pointerDown(event)) {
      if (this.isPiePointer(event)) {
        this.drawing = true;
        this.activePointerId = event.pointerId;
        this.rememberInkPointer(event);
        this.pressMode = "tool";
        this.pieMenu.cancel();
        this.pieMenu.arm(event);
        try { this.svg.setPointerCapture(event.pointerId); }
        catch (error) { this.abortActiveStroke(); console.error("Graphite: tool menu pointer capture failed", error); }
      }
      return;
    }
    if (!this.sketchMode && this.flashcards?.begin(event)) { this.markdownEmbeds?.cancelTap(); return; }
    event.preventDefault();

    const point = this.getPoint(event);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
    const settings = normalizePenSettings(this.engine.document.captureInk ? { smoothing: 0 } : this.plugin?.penSettings);
    this.activeHighlight = !this.engine.document.captureInk && this.penId === "highlighter-pen" ? highlightSnapshot() : null;
    const color = this.inkColor;
    this.activeInk = Object.freeze({ ink: snapshotPenInk(settings, this.penId), color: color && typeof color === "object" ? Object.freeze({ ...color }) : color,
      comment: this.commentInk, sketch: this.sketchMode && !this.engine.document.captureInk });
    this.activeDynamics = !this.activeHighlight && this.activeInk.ink.penType === "handwriting"
      ? new InkDynamicsSession({ pointerType: event.pointerType, pointerId: event.pointerId }) : null;
    if (this.activeDynamics) {
      const pressure = event.pointerType === "pen" ? this.inkPressure?.start(event) : undefined;
      this.activeDynamics.input(event, pressure);
      this.activeDynamics.accept(point);
    }
    if (!this.activeHighlight && !this.activeInk.sketch) {
      this.markdownEmbeds?.beginTap(event);
      if (!this.flashcards?.contact && !this.markdownEmbeds?.tapContact) this.strokeLinks?.begin(event);
    }
    this.drawing = true;
    this.engine.beginRecognitionBatch();
    // Capture the input preference once, including contacts that end before the first frame.
    this.activeEraseState = { active: false, sensitivity: this.engine.options.scratchSensitivity };
    this.activePointerId = event.pointerId;
    this.rememberInkPointer(event);
    this.pauseRecognition();
    this.updateHint();
    this.svg.classList.add("is-drawing");

    this.ensureHeightFor(point.y);
    this.activeSmoothing = new PenSmoothing(settings.smoothing);
    this.activeSmoothing.update(point, event.timeStamp ?? null, this.zoom);
    this.activePoints = [point];
    this.preparedInk = this.engine.document.liveFields && !this.activeHighlight
      ? prepareInk(this.engine.document.cellSize,this.activeInk?.sketch) : null;
    this.preparedInk?.add(point);
    this.activeErasePoints = this.engine.options.scratchErase && !this.engine.document.captureInk && !this.activeHighlight ? [point] : null;
    this.activeStartedAt = Date.now();
    this.activeContactAt = performance.now();
    this.pressMode = this.activeHighlight ? "highlight" : "ink";
    this.startActivePath();
    this.pieMenu?.cancel();
    if (this.isPiePointer(event)) {
      this.pieMenu.arm(event);
    }

    try {
      this.svg.setPointerCapture(event.pointerId);
    } catch (error) {
      console.error("Graphite Files: pointer capture failed", error);
    }
  }

  isPanPointer(event) {
    if (event.pointerType==='pen' && singleButton(this.input) && !this.lowerKeyHeld) return false;
    return (event.pointerType === "mouse" || event.pointerType === "pen") &&
      (secondaryButtonDown(event) ||
        (this.lowerKeyHeld && event.button !== 5 && (event.buttons & 32) === 0 &&
          (event.pointerType === "pen" || event.buttons === 0 || (event.buttons & 1) !== 0 ||
            (event.type === "pointerdown" && event.button === 0))));
  }

  onHudPointerDown(event) {
    if (this.pieMenu?.pendingRelease?.passive) this.pieMenu.cancel();
    if (event.button === 0 && event.isPrimary !== false && !this.drawing && !this.panState && !this.alternativeButton.press) this.panContact = null;
  }

  rememberInkPointer(event) {
    this.activePointerSample = { pointerId:event.pointerId, pointerType:event.pointerType,
      clientX:event.clientX, clientY:event.clientY, buttons:event.buttons, button:event.button };
  }

  alternativePointerSample(event) {
    const anchor = this.canvasCursor?.getPanAnchor(event) || event;
    return { pointerId: event.pointerId, pointerType: event.pointerType, buttons: event.buttons,
      button: event.button, pressure: event.pressure, type: event.type, clientX: anchor.clientX, clientY: anchor.clientY, timeStamp: anchor.timeStamp, raw:anchor.raw,
      target: event.target, preventDefault() {}, stopPropagation() {} };
  }

  clearRecentPanInk() {
    if (this.recentPanInk?.timer != null) clearTimeout(this.recentPanInk.timer);
    this.recentPanInk = null;
  }

  retractPanInk(sample, ink = this.recentPanInk, edgeAt = performance.now(), { hover = false } = {}) {
    if (!this.huionFix || !ink || !sample || sample.pointerType !== "pen" || ink.document !== this.engine.document ||
        (hover ? sample.pointerId !== ink.pointerId
          : !((sample.buttons & 1) !== 0 || sample.pressure > 0 || sample.type === "pointerdown" && sample.button === 0)) ||
        edgeAt - ink.at > PAN_INK_RETRACT_MS || this.changeVersion !== ink.version + 1 ||
        Math.hypot(sample.clientX - ink.x, sample.clientY - ink.y) > PAN_INK_RETRACT_PX) return;
    if (!this.engine.history.rollback(ink.history, ink.entry)) return;
    this.ellipseMotion.clear();
    this.clearRecentPanInk(); this.pauseRecognition();
    const field=this.engine.lastStrokeChange?.field;
    const retracted=this.engine.document.retractFieldAppend(ink.entry,field);
    const appended = !retracted && this.engine.document.retractWetAppend(ink.entry.before, ink.entry.after);
    if (!retracted && !appended) this.engine.document.restoreState(ink.entry.before);
    else this.engine.document.wetFieldCache = ink.wetFieldCache;
    this.engine.recentGestureStrokes = ink.recentGestures;
    this.engine.symbolSuggestions = ink.suggestions;
    for (const { indicator, state } of ink.indicators) {
      if (indicator !== this.alternativeMenu && indicator !== this.symbolSuggestion) continue;
      indicator.reset(); Object.assign(indicator, state);
      if (indicator === this.symbolSuggestion && state.target) indicator.renderIcon(state.target.suggestion.match.symbol);
    }
    this.markDirty();
    // If this transient stroke has already been saved, its removal must save too.
    if (this.serializedVersion === ink.serializedVersion && !this.saveTask) this.dirty = ink.dirty;
    if(retracted){
      const {node,stroke}=field, rendered=this.renderedNodes.get(node.id);
      this.viewportScheduler?.ink?.remove(stroke.id);
      if(field.created){
        this.nodeViewport?.remove(node);
        rendered?.nodeLayer.remove();rendered?.debugLayer.remove();
        this.renderedNodes.delete(node.id);
      }else{
        const changed=this.engine.document.content.dependents([node.id]);changed.add(node);
        if(rendered)rendered.strokes=rendered.strokes.filter(s=>s!==stroke);
        this.nodeViewport?.relocate(changed);
        this.refreshMountedFields(changed);
      }
      this.pathCache.delete(stroke.id);this.strokePaths.delete(stroke.id);
      this.flashcards?.inkAppended?.(stroke);this.commentControl?.sync();
    }else if (appended) { this.syncWetPaths(); this.renderWetVdbPreview(); }
    else this.renderAll();
    this.updateHint();
    return true;
  }

  startPanContact(event) {
    if (event.pointerType !== "pen") return;
    const press = this.alternativeButton.press, ink = this.huionFix ? press?.panInk || this.recentPanInk : null;
    const edgeAt = press?.startedAt ?? ink?.edgeAt ?? performance.now();
    const sample = press?.panInkSample || event;
    const retracted = this.retractPanInk(sample, ink, edgeAt);
    this.clearRecentPanInk();
    const contact = this.panContact = { pointerId: event.pointerId, tip:
      (event.buttons & 1) !== 0 || event.pressure > 0 || event.type === "pointerdown" && event.button === 0,
      ink: !retracted && ink && !press?.panInkSample ? ink : null, inkEdgeAt: edgeAt, inkMotion: null,
      x: event.clientX, y: event.clientY, releasedAt: null, hoverAt: null, releaseDeadline: null, recoveryUsed: false,
      inputTime: event.timeStamp, rawAt: null };
    contact.tipSeen = contact.tip;
    const hoverSample = ink?.edgeSample || press?.anchor || this.alternativePointerSample(event);
    if (contact.ink && !contact.tip && hoverSample.pointerId === ink.pointerId && event.pointerId === ink.pointerId) {
      // A mapped button can hide tip contact for the entire drag. Pair ink with
      // the button-edge position, then require real Pan motion before retracting.
      const motion = contact.inkMotion = new AlternativeButtonGesture({ onTap() {}, onPan: () => {
        this.retractPanInk(hoverSample, ink, edgeAt, { hover: true });
        contact.ink = contact.inkMotion = null;
      } });
      motion.begin("pan", hoverSample);
      if (press?.panning && press.motionSeen) motion.startPan(event);
      else if (event.type === "pointermove" || event.type === "pointerrawupdate") motion.move(this.alternativePointerSample(event));
    }
    if (press) press.panInk = null;
  }

  handlePanContact(event) {
    const contact = this.panContact;
    if (!contact || event.pointerType !== "pen" || event.isPrimary === false) return false;
    const now = performance.now(), held = Boolean(this.panState || this.alternativeButton.press || this.lowerKeyHeld);
    const huionFix = this.huionFix, grace = this.panReleaseGraceMs;
    const tip = event.type !== "pointerup" && ((event.buttons & 1) !== 0 || event.pressure > 0 ||
      event.type === "pointerdown" && event.button === 0);
    if (huionFix && !held && (contact.releasedAt !== null || contact.hoverAt !== null) &&
        (contact.recoveryUsed || contact.releaseDeadline === null || now > contact.releaseDeadline)) {
      this.panContact = null; return false;
    }
    if (event.button === 5 || (event.buttons & 32) !== 0) { this.panContact = null; return false; }
    if (!huionFix) {
      const liftedAt = contact.releasedAt ?? contact.hoverAt;
      if (liftedAt != null && now - liftedAt > grace) {
        this.panContact = null; return false;
      }
    }
    // A new barrel press is still eligible for the existing click/double-tap
    // recognizer. Only its unmodified tip-contact tail belongs to this guard.
    if (!held && secondaryButtonDown(event)) {
      if (!huionFix && !contact.tip) this.panContact = null;
      return false;
    }
    if (!held && contact.hoverAt !== null && now - contact.hoverAt > grace) {
      this.panContact = null; return false;
    }
    if (event.pointerId !== contact.pointerId) {
      if (!huionFix) {
        if (event.type === "pointerdown") this.panContact = null;
        return false;
      }
      // A mapped-button edge can start a new primary pen stream. Only join it
      // during the edge's grace; unrelated pointers never inherit ownership.
      if (!held && !(event.type === "pointerdown" && contact.releasedAt !== null && now - contact.releasedAt <= grace &&
          Math.hypot(event.clientX - contact.x, event.clientY - contact.y) <= PAN_INK_RETRACT_PX)) {
        if (event.type === "pointerdown") this.panContact = null;
        return false;
      }
      contact.pointerId = event.pointerId; contact.inputTime = null; contact.rawAt = null; contact.inkMotion = null;
    }
    if (Number.isFinite(event.timeStamp) && Number.isFinite(contact.inputTime) && event.timeStamp < contact.inputTime) return !held;
    if (event.type === "pointercancel" || event.type === "pointerout" && event.relatedTarget === null) {
      this.panContact = null; return false;
    }
    if (event.type === "pointerout") return !held;
    // Capture transfers are not evidence of tip lift, even when their packet
    // carries buttons=0. A regular copy must not undo newer raw contact either.
    if (event.type === "lostpointercapture") return !held;
    if (event.type === "pointermove" && contact.rawAt !== null &&
        (this.canvasCursor?.hasRecentRawMotion(event) ?? now - contact.rawAt < RAW_MOTION_DEFAULT_MS)) return !held;
    if (!huionFix && tip && (contact.releasedAt !== null || contact.hoverAt !== null) &&
        Math.hypot(event.clientX - contact.x, event.clientY - contact.y) > PAN_RECONTACT_PX) {
      this.panContact = null; return false;
    }
    if (event.type === "pointerdown" && !held && contact.releasedAt !== null && now - contact.releasedAt > grace) {
      this.panContact = null; return false;
    }
    if (event.type === "pointerrawupdate") contact.rawAt = now;
    contact.inputTime = event.timeStamp;
    if (huionFix || tip || contact.tip) { contact.x = event.clientX; contact.y = event.clientY; }
    if (tip) {
      if (held && contact.ink) this.retractPanInk(event, contact.ink, contact.inkEdgeAt);
      contact.ink = contact.inkMotion = null;
      if (huionFix && !held && (contact.releasedAt !== null || contact.hoverAt !== null)) contact.recoveryUsed = true;
      contact.tip = contact.tipSeen = true; contact.releasedAt = null; contact.hoverAt = null;
    } else if (event.type === "pointerup") {
      contact.tip = false; contact.hoverAt = null;
      // Even a tip-up can be the tablet's button-release edge. Confirm it only
      // after the bounded recontact window; capture loss never restarts it.
      contact.releasedAt ??= now;
      if (huionFix && !held) contact.releaseDeadline ??= now;
    } else if (event.type === "pointermove" || event.type === "pointerrawupdate") {
      if (held && (this.panState?.mode !== "button" || (event.buttons & 2) !== 0)) {
        contact.inkMotion?.move(this.alternativePointerSample(event));
      }
      contact.tip = false;
      contact.hoverAt ??= now;
      if (huionFix && !held) contact.releaseDeadline ??= now;
      if (!held && now - contact.hoverAt >= grace) { this.panContact = null; return false; }
    }
    if (held) return false;
    if (this.nativeBarrel?.id === event.pointerId) this.nativeBarrel = null;
    if (event.type === "pointermove" || event.type === "pointerrawupdate") {
      this.lastPenSample = { sample: this.alternativePointerSample(event), at: now };
    }
    event.preventDefault(); event.stopPropagation?.();
    return true;
  }

  isWritingHover(pen) {
    return !this.toolHost?.mode && !this.drawing && !this.markdownEmbeds?.reading && !this.symbolSuggestion?.isAvailable &&
      pen?.pointerType === "pen" && pen.button !== 5 && !(pen.buttons & (1 | 32)) && !(pen.pressure > 0);
  }

  beginAlternativePress(source, sample, { panOnly = false, menuInvocation } = {}) {
    const mode = this.toolHost?.mode;
    const opensShapeMenu = !panOnly && this.alternativeMenu?.isAvailable;
    // Stationary pens may send no new packets between key presses. Reuse
    // their identity for Undo, but never use stale coordinates to start Pan.
    const pen = sample ?? (source === "key" ? this.lastPenSample?.sample : null);
    const writingTap = (!panOnly || menuInvocation != null) && this.isWritingHover(pen);
    if (!(panOnly || mode || writingTap || this.alternativeMenu?.isAvailable || this.symbolSuggestion?.isAvailable) || this.engine.document.captureInk ||
        this.panState || this.pieMenu?.isOpen || this.alternativeButton.press ||
         sample?.button === 5 || (sample?.buttons & 32) !== 0) return false;
    this.strokeLinks?.clearPending();this.strokeLinks?.hideHover();
    const now = performance.now();
    const secondTap = mode && this.lastLowerTap?.mode === mode && now - this.lastLowerTap.at <= LOWER_DOUBLE_TAP_MS;
    const previous = this.lastWritingTap;
    const secondWritingTap = writingTap && !opensShapeMenu && previous && previous.menuInvocation === menuInvocation &&
      now - previous.at <= LOWER_DOUBLE_TAP_MS && previous.document === this.engine.document &&
      previous.penId === this.penId && previous.pointerId === pen.pointerId &&
      previous.history === this.engine.history.revision && previous.version === this.changeVersion;
    // Dismissing a shape menu normally hands off to Pan. Only a second
    // click on the exact menu opened by the first tap gets the tap/drag test.
    if (secondWritingTap) panOnly = false;
    this.lastLowerTap = null;
    this.lastWritingTap = null;
    this.stopSmoothNavigation({panning:true});
    if (this.drawing) this.abortActiveStroke();
    else this.stopPanInertia();
    this.pauseNavigationWork();
    this.toolHost?.cancelGesture();
    this.alternativeButton.begin(source, sample);
    Object.assign(this.alternativeButton.press, { toolMode: mode, startedAt: now, secondTap: Boolean(secondTap), panOnly });
    if (writingTap && !panOnly) Object.assign(this.alternativeButton.press, { writingTap:true, secondWritingTap:Boolean(secondWritingTap),
      opensShapeMenu, writingPointerId:pen.pointerId,
      writingDocument:this.engine.document, writingPen:this.penId, writingHistory:this.engine.history.revision, writingVersion:this.changeVersion });
    this.alternativeButton.press.panInk = this.huionFix ? this.recentPanInk : null;
    if (this.huionFix && this.recentPanInk) {
      this.recentPanInk.edgeAt ??= now;
      this.recentPanInk.edgeSample ??= sample;
    }
    this.clearRecentPanInk();
    if (sample && ((sample.buttons & 1) !== 0 || sample.pressure > 0)) this.alternativeButton.press.panInkSample = sample;
    if (panOnly && sample) this.alternativeButton.startPan(sample);
    else if (mode || (writingTap && !opensShapeMenu)) this.startImmediateButtonPan(sample);
    return true;
  }

  startImmediateButtonPan(sample) {
    const press = this.alternativeButton.press;
    if (!(press?.toolMode || press?.writingTap) || press.secondTap || press.secondWritingTap || !sample || this.panState) return;
    this.startPanning(sample, press.source === "key" ? "key" : "button", sample);
  }

  releaseAlternativePress(source, sample = null) {
    const press = this.alternativeButton.press;
    if (press?.source === source && press.panOnly) { this.alternativeButton.cancel(); return { kind: "pan" }; }
    // release() opens the menu synchronously. Time the input edge before
    // building the menu, then remember the new invocation for the next click.
    const now = performance.now();
    const result = this.alternativeButton.release(source, sample);
    if (result && press.writingTap) {
      const menuInvocation = press.opensShapeMenu ? this.alternativeMenu?.scope?.invocation : undefined;
      const valid = result.kind === "tap" && !press.writingTapInvalid && !this.toolHost?.mode &&
        (!press.opensShapeMenu || menuInvocation != null) &&
        !this.markdownEmbeds?.reading && !this.engine.document.captureInk && press.writingDocument === this.engine.document &&
        press.writingPen === this.penId && press.writingHistory === this.engine.history.revision && press.writingVersion === this.changeVersion &&
        now - press.startedAt <= LOWER_TAP_MAX_MS;
      this.lastWritingTap = valid && !press.secondWritingTap ? { at:now,document:this.engine.document,menuInvocation,
        penId:this.penId,pointerId:press.writingPointerId,history:this.engine.history.revision,version:this.changeVersion } : null;
      if (valid && press.secondWritingTap) {
        this.stopPanInertia(); this.stopPanning(); this.undo();
      }
      return result;
    }
    if (!result || !press.toolMode) return result;
    const valid = !press.toolTapInvalid && this.toolHost?.mode === press.toolMode;
    const short = now - press.startedAt <= LOWER_TAP_MAX_MS;
    this.lastLowerTap = valid && short && !press.secondTap ? { mode: press.toolMode, at: now } : null;
    if (valid && short && press.secondTap && result.kind === "tap") {
      this.stopPanInertia();
      this.stopPanning();
      this.toolHost.deactivate();
    }
    // The first press is ordinary pan even if it was brief. Only the second
    // press suppresses camera motion while the existing dead-zone decides.
    return press.secondTap ? result : { kind: "pan" };
  }

  startAlternativePan(sample) {
    if (!sample || this.panState) return;
    const mode = this.alternativeButton.press?.source === "key" ? "key" : "button";
    this.startPanning(sample, mode, sample);
    if (this.panState) {
      this.panState.alternative = true;
      this.panState.easeDistance = 0;
      this.panState.samples[0].t = sample.observedAt ?? performance.now();
    }
  }

  resumeAfterAlternativePress() {
    this.resumeNavigationWork();
  }

  cancelActiveErase() {
    // A button edge can arrive before the frame that would show the preview.
    if (!this.drawing || this.pressMode !== "ink" || !this.activeErasePoints ||
        !activateEraseGesture(this.activeErasePoints, this.activeEraseState)) return false;
    this.cancelledErasePointer = this.activePointerId;
    this.resetLowerTaps();
    this.abortActiveStroke();
    this.updateHint();
    this.resumeRecognition();
    return true;
  }

  handleAlternativePointer(event) {
    if (event.pointerType==='touch') return false;
    const barrel = event.pointerType === "pen" && ((event.buttons & 2) !== 0 || event.button === 2);
    // A driver can report an intervening contact on raw motion alone, before
    // the menu or the drawing path ever receives a pointerdown.
    if (this.lastWritingTap && event.pointerType === "pen" &&
        ((event.buttons & 1) !== 0 || event.pressure > 0 || event.type === "pointercancel" ||
          (event.type === "pointerout" && event.relatedTarget === null))) this.lastWritingTap = null;
    // Consume the rest of this contact, including raw/move duplicates and the
    // native copy of a key mapping. Releasing capture is not a tip lift.
    if (this.cancelledErasePointer !== null && event.type === "pointerdown" && !barrel && event.button === 0 && event.isPrimary) {
      this.cancelledErasePointer = null;
    }
    if ((this.cancelledErasePointer !== null && this.cancelledErasePointer === event.pointerId) ||
        (barrel && event.pointerId === this.activePointerId && this.cancelActiveErase())) {
      if (event.type === "pointerup" || event.type === "pointercancel") this.cancelledErasePointer = null;
      event.preventDefault(); event.stopPropagation?.();
      return true;
    }
    // A fresh HUD contact is UI input, even when the pen reuses the previous
    // canvas pan's pointerId. Let the button receive its complete tip sequence.
    if (!this.drawing && !this.panState && !this.alternativeButton.press && event.target?.closest?.(".graphite-hud-button")) return false;
    if (event.type === "pointerdown" && event.pointerType !== "pen" && this.pieMenu?.pendingRelease?.passive) this.pieMenu.cancel();
    if (this.handlePanContact(event)) return true;
    if (this.handlePiePointer(event)) return true;
    if (this.smoothingPanel?.handlePointer(event)) return true;
    // Plain motion of an owned tip needs neither a menu hit-test nor a new
    // alternative sample. Always process edges, including move-only releases.
    if (this.drawing && this.activePointerId === event.pointerId && event.pointerType === 'pen' &&
        event.buttons === 1 && event.button === -1 && !this.alternativeButton.press && !this.nativeBarrel?.down &&
        !this.lowerKeyHeld && (event.type === 'pointermove' || event.type === 'pointerrawupdate')) return false;
    // Contact-end packets still belong to Pie; don't seed a second barrel
    // owner while letting the ordinary pointer-end path close the contact.
    if (this.pieMenu?.isOpen && !this.pieMenu.pendingRelease?.passive && event.pointerType === "pen") return false;
    if (event.pointerType==='pen' && singleButton(this.input) && !this.lowerKeyHeld && !this.alternativeButton.press) return false;
    if (this.colorPicker?.press || this.colorPicker?.element?.contains(event.target)) return false;
    if (!this.alternativeButton.press && this.nativeBarrel?.id === event.pointerId && this.nativeBarrel.suppressed && secondaryButtonDown(event)) {
      event.preventDefault();event.stopPropagation?.();return true;
    }
    if ((this.widthSession || this.strokeLinks?.menu || this.tagPicker?.session || this.filePicker?.session || this.embedPicker?.session) && this.isPanPointer(event)) {
      const menuInvocation = this.alternativeMenu?.scope?.invocation;
      this.embedPicker?.close();
      this.alternativeMenu?.close();
      this.strokeLinks?.dismissForPan();
      if(event.pointerType==="pen")this.beginAlternativePress(this.lowerKeyHeld ? "key" : "button", this.alternativePointerSample(event), { panOnly: true, menuInvocation });
      else { this.startPanning(event); return true; }
    }
    if(this.strokeLinks?.menuPointer(event))return true;
    if (this.alternativeMenu?.handlePointer(event)) return true;
    const toolPress = this.alternativeButton.press;
    if (event.pointerType==='mouse' && event.type==='pointercancel' && toolPress?.anchor?.pointerId===event.pointerId) {
      this.cancelButtonNavigation();
      return false;
    }
    if (event.pointerType==='mouse' && this.lowerKeyHeld && !event.buttons &&
        (event.type==='pointermove'||event.type==='pointerrawupdate')) {
      if (this.panState) return false;
      const sample=this.alternativePointerSample(event);
      if (!toolPress) {
        this.alternativeButton.begin('key',sample);
        this.alternativeButton.press.panOnly=true;
      } else if (toolPress.anchor && toolPress.anchor.pointerType!=='mouse') {
        this.alternativeButton.rebase(sample);
      } else this.alternativeButton.move(sample);
      event.preventDefault();event.stopPropagation?.();return true;
    }
    if (toolPress?.toolMode && toolPress.source === "key" && event.pointerType === "mouse" && (event.buttons & 1) !== 0) {
      this.resetLowerTaps();
      if (toolPress.secondTap) this.alternativeButton.startPan(this.alternativePointerSample(event));
      else this.startImmediateButtonPan(this.alternativePointerSample(event));
    }
    if (event.pointerType==='mouse' && toolPress?.panOnly && !toolPress.panning && (event.buttons & 1)) {
      this.alternativeButton.cancel();this.startPanning(event,'key');return true;
    }
    if (event.pointerType === "mouse" && !this.alternativeButton.press?.toolMode && this.alternativeButton.press?.source === "key" &&
        (event.buttons & 1) !== 0) this.alternativeButton.startPan(this.alternativePointerSample(event));
    if (!this.ready || event.isPrimary === false || event.pointerType !== "pen") return false;
    if (event.button === 5 || (event.buttons & 32) !== 0) {
      const toolPress = this.alternativeButton.press?.toolMode;
      this.resetLowerTaps();
      this.alternativeButton.cancel();
      if (this.panState?.alternative || toolPress) this.stopPanning();
      this.resumeAfterAlternativePress();
      return false;
    }
    const sample = this.alternativePointerSample(event);
    if (event.type !== "pointerout" && event.type !== "lostpointercapture") {
      this.lastPenSample = { sample, at: performance.now() };
    }
    let press = this.alternativeButton.press;
    const barrelDown = secondaryButtonDown(event);
    if (!press && this.nativeBarrel?.id === event.pointerId && this.nativeBarrel.suppressed) {
      if (!barrelDown) this.nativeBarrel = null;
      event.preventDefault(); event.stopPropagation?.();
      return true;
    }
    const wasBarrelDown = this.nativeBarrel?.id === event.pointerId && this.nativeBarrel.down;
    if (barrelDown && !wasBarrelDown && !this.lowerSources.press(BARREL) && !this.lowerKeyHeld && !press) {
      this.nativeBarrel={id:event.pointerId,down:true,suppressed:true};
      event.preventDefault();event.stopPropagation?.();return true;
    }
    if (wasBarrelDown && !barrelDown && !this.lowerKeyHeld && event.type!=='lostpointercapture') this.lowerSources.finish();
    if (event.type !== "lostpointercapture") this.nativeBarrel = { id: event.pointerId, down: barrelDown };
    if (!press && !this.panState && barrelDown && !wasBarrelDown) {
      // A tablet mapped to a key may also emit native barrel packets. Use one
      // press owner so release cannot open the menu twice.
      this.beginAlternativePress(this.lowerKeyHeld ? "key" : "button", sample);
      press = this.alternativeButton.press;
    }
    if (!press) return false;
    if (press.writingTap && ((event.buttons & 1) !== 0 || event.pressure > 0 || press.writingPointerId !== event.pointerId)) press.writingTapInvalid = true;
    if (!press.panInkSample && ((event.buttons & 1) !== 0 || event.pressure > 0)) press.panInkSample = sample;
    if (press.panOnly && !press.anchor) this.alternativeButton.startPan(sample);
    if (press.anchor && press.anchor.pointerId !== event.pointerId) {
      if (press.source !== "key") return false;
      if (!this.huionFix) {
        this.resetLowerTaps();
        this.alternativeButton.cancel();
        this.panContact = null;
        this.stopPanning();
        this.resumeAfterAlternativePress();
        return false;
      }
      // Windows may assign a new ID after the pen leaves digitizer range.
      // Keep the held-button decision, but rebase motion to the new pen stream.
      if (this.panState) {
        this.stopPanning(false);
      }
      this.alternativeButton.rebase(sample);
    }
    if (event.type === "pointerout" && event.relatedTarget === null && press.source === "key" && !press.panning) {
      if (press.writingTap) press.writingTapInvalid = true;
      // Losing hover range while clicking the physical button does not release
      // its key mapping. Keep waiting for key-up without ink or camera input.
      if (this.panState) {
        this.stopPanning(false);
      }
      this.alternativeButton.rebase();
      return true;
    }
    const lostPan = event.type==='lostpointercapture' && this.panState?.pointerId===event.pointerId && press.source==='button' &&
      (event.target===this.panState.captureTarget || !this.panState.captureTarget?.hasPointerCapture(event.pointerId));
    if (lostPan || event.type === "pointercancel" || (event.type === "pointerout" && event.relatedTarget === null)) {
      this.cancelButtonNavigation(event.type==='pointerout');
      return false;
    }
    if (press.source === "button" && !barrelDown && event.type !== "lostpointercapture") {
      event.preventDefault(); event.stopPropagation?.();
      // A release can arrive on the regular stream while raw coordinates have
      // a different origin. Only a known endpoint may affect the tap decision.
      const sameStream = event.type === "pointerrawupdate" || !press.usesRawMotion || this.canvasCursor?.hasRecentRawMotion(event);
      const current = !Number.isFinite(sample.timeStamp) || !Number.isFinite(press.inputTime) || sample.timeStamp >= press.inputTime;
      const result = this.releaseAlternativePress("button", sameStream && current ? sample : null);
      if (this.panState) this.stopPanning(true, result?.kind === "pan");
      this.resumeAfterAlternativePress();
      return true;
    }
    // Tip lift/capture loss is not a release of a key-mapped barrel button.
    if (event.type === "lostpointercapture" || event.type === "pointerup") return !press.panning;
    if (event.type === "pointermove" && this.canvasCursor?.hasRecentRawMotion(event)) {
      event.preventDefault(); event.stopPropagation?.();
      return true;
    }
    event.preventDefault(); event.stopPropagation?.();
    if (press.panning && !this.panState) {
      this.startAlternativePan(sample);
      return true;
    }
    const motion = event.type === "pointermove" || event.type === "pointerrawupdate";
    if (!this.panState && press.toolMode && !press.secondTap) {
      this.alternativeButton.rebase(sample);
      this.startImmediateButtonPan(sample);
      return true;
    }
    const batch = motion ? event.getCoalescedEvents?.() || [] : [];
    const endpoint = batch.at(-1);
    if (batch.length > 1 && endpoint.clientX === sample.clientX && endpoint.clientY === sample.clientY &&
        endpoint.timeStamp === sample.timeStamp) {
      // A busy frame still contains real directional evidence. Consume it in
      // order, so recognition and the speed ramp don't depend on event batching.
      const now = performance.now();
      for (const point of batch) {
        const packet = { ...sample, clientX:point.clientX, clientY:point.clientY, timeStamp:point.timeStamp,
          observedAt:now - Math.max(0, sample.timeStamp - point.timeStamp) };
        if (this.panState && press.writingTap && !press.secondWritingTap) this.alternativeButton.move(packet);
        if (this.panState) this.movePanning(event, packet);
        else this.alternativeButton.move(packet);
      }
      return true;
    }
    if (!this.panState) {
      // No viewport input while a click is pending. On commitment, use the
      // current point as the pan origin: never replay the suppressed motion.
      if (motion) this.alternativeButton.move(sample);
      return true;
    }
    if (motion && press.writingTap && !press.secondWritingTap) this.alternativeButton.move(sample);
    return false;
  }

  cancelButtonNavigation(keepKey=false) {
    this.resetLowerTaps();this.alternativeButton.cancel();
    this.lowerSources.reset();this.nativeBarrel=null;this.panContact=null;
    if (!keepKey) this.lowerKeyHeld=false;
    this.resumeAfterAlternativePress();
  }

  startPanning(event, mode = (event.buttons & 2) !== 0 || event.button === 2 ? "button" : "key", inputAnchor = null, readingCapture = null) {
    this.markdownEmbeds?.cancelTap();
    this.flashcards?.cancelContact();
    if(this.strokeLinks){this.strokeLinks.contact=null;this.strokeLinks.clearPending();this.strokeLinks.hideHover();}
    this.stopSmoothNavigation({panning:true});
    if (!this.alternativeButton.press?.toolMode && !this.alternativeButton.press?.writingTap) this.resetLowerTaps();
    this.toolHost?.cancelGesture();
    this.stopPanInertia();
    event.preventDefault();
    event.stopPropagation();
    this.pauseNavigationWork();
    // Pen contact can already have implicit capture on the SVG or an ink path.
    // Keep that capture, including when the barrel button was held at tip-down:
    // transferring it would emit lostpointercapture before the first drag move.
    const captureTarget = readingCapture || (mode === "key" && !event.buttons ? null
      : this.drawing ? this.svg
      : event.target?.hasPointerCapture?.(event.pointerId) ? event.target
      : this.svg.hasPointerCapture(event.pointerId) ? this.svg : this.scrollEl);
    if (this.drawing) {
      this.activePointerId = null;
      this.abortActiveStroke();
    }
    this.startPanContact(event);
    const anchor = inputAnchor || this.canvasCursor?.getPanAnchor(event) || event;
    this.beginnerHint?.invalidate();
    this.panState = { pointerId: event.pointerId, pointerType:event.pointerType,
      x: anchor.clientX, y: anchor.clientY, inputTime:anchor.timeStamp,
      camera:null, scrollFrame:null,
      usesRawMotion:Boolean(anchor.raw || inputAnchor?.type === "pointerrawupdate" || this.canvasCursor?.hasRecentRawMotion(event)), captureTarget, mode,
      samples:[{ x:anchor.clientX, y:anchor.clientY, t:performance.now() }] };
    this.scrollEl.classList.add("is-panning");
    try {
      captureTarget?.setPointerCapture(event.pointerId);
    } catch (error) {
      console.error("Graphite Files: pan pointer capture failed", error);
      this.stopPanning();
    }
  }

  movePanning(event, inputSample = null) {
    const pan = this.panState;
    if (!pan || event.pointerId !== pan.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    if (pan.mode === "key" ? !this.lowerKeyHeld
      : (event.buttons & 2) === 0) {
      this.stopPanning(true, true);
      return;
    }
    const rawMotion = Boolean(this.canvasCursor?.hasRecentRawMotion(event));
    // The cursor and viewport must consume the same stream, not a raw anchor
    // followed by the regular move's divergent endpoint on the first frame.
    if (event.type !== "pointerrawupdate" && rawMotion) return;
    const point = inputSample || (rawMotion ? this.canvasCursor.getPanAnchor(event) : event);
    const now = inputSample?.observedAt ?? performance.now();
    // The cursor may have seen a newer raw packet before the drag switch.
    // Don't scroll back to an older queued packet after capture changes.
    if (Number.isFinite(point.timeStamp) && Number.isFinite(pan.inputTime) && point.timeStamp < pan.inputTime) return;
    const inputRaw = event.type === "pointerrawupdate";
    if (inputRaw !== pan.usesRawMotion && (inputRaw || pan.alternative)) {
      pan.usesRawMotion = inputRaw;
      pan.x = point.clientX; pan.y = point.clientY; pan.inputTime = point.timeStamp;
      pan.samples = [{ x:pan.x, y:pan.y, t:now }];
      if (pan.alternative) this.alternativeButton.rebase(this.alternativePointerSample(event), { preserveMotion: true });
      return;
    }
    if (!rawMotion && event.type !== "pointerrawupdate") pan.usesRawMotion = false;
    pan.inputTime = point.timeStamp;
    // Use incremental screen-pixel deltas: zoom and free-canvas origin shifts
    // must not change drag speed or make the viewport jump on the next move.
    let dx = point.clientX - pan.x, dy = point.clientY - pan.y;
    if (pan.alternative) {
      const distance = Math.hypot(dx, dy), before = pan.easeDistance;
      // Integral of smoothstep: gain grows from zero to 1 over the first few
      // pixels, independently of packet rate. Suppressed motion is never owed.
      const integral = value => {
        const t = Math.min(1, value / ALTERNATIVE_PAN_EASE_PX);
        return value >= ALTERNATIVE_PAN_EASE_PX ? value - ALTERNATIVE_PAN_EASE_PX / 2
          : ALTERNATIVE_PAN_EASE_PX * (t * t * t - t * t * t * t / 2);
      };
      pan.easeDistance = Math.min(ALTERNATIVE_PAN_EASE_PX, before + distance);
      const gain = distance ? (integral(before + distance) - integral(before)) / distance : 0;
      dx *= gain; dy *= gain;
    }
    const speed = this.preferences?.panSpeed || 1;
    const moved = this.panBy(dx * speed, dy * speed, pan);
    pan.x = point.clientX;
    pan.y = point.clientY;
    const velocityPoint = pan.alternative || speed !== 1 ? { x:pan.samples.at(-1).x + moved.x, y:pan.samples.at(-1).y + moved.y }
      : { x:pan.x, y:pan.y };
    pan.samples.push({ ...velocityPoint, t:now });
    while (pan.samples.length > 2 && pan.samples[1].t < now - PAN_VELOCITY_WINDOW_MS) pan.samples.shift();
    if (pan.samples.length > 64) pan.samples.shift();
  }

  panBy(x, y, pan = null) {
    if (!x && !y) return { x:0, y:0 };
    if (pan) {
      // Multiple raw events and all their coalesced samples share one camera
      // until paint. Clamp each delta in order, even when the drag reverses.
      const camera = pan.camera ||= { ...(this.cameraState||readCamera(this)) };
      const left = Math.max(0, Math.min(camera.maxLeft, camera.left - x));
      const top = Math.max(0, Math.min(camera.maxTop, camera.top - y));
      const moved = { x:camera.left - left, y:camera.top - top };
      camera.left = left; camera.top = top;
      // Growth changes the coordinate system for the very next sample.
      if ((top + camera.height) / this.zoom > this.surfaceHeight - 600 ||
        this.engine.document.canvas.mode === "free-dots" &&
          (left / this.zoom < 200 || top / this.zoom < 200 ||
            (left + camera.width) / this.zoom > this.surfaceWidth - 600)) this.flushPanScroll();
      else if (pan.scrollFrame == null) {
        pan.scrollFrame = this.requestRenderFrame('camera',() => {
          pan.scrollFrame = null;
          if (this.panState === pan) this.flushPanScroll();
        });
      }
      return moved;
    }
    const {left,top}=this.cameraState||readCamera(this);
    this.setCameraScroll(left - x, top - y);
    const applied=this.cameraState||readCamera(this);
    const moved = { x:left-applied.left, y:top-applied.top };
    this.maybeGrow();
    return moved;
  }

  flushPanScroll() {
    const pan = this.panState, camera = pan?.camera;
    if (!camera) return;
    if (pan.scrollFrame != null) this.cancelRenderFrame(pan.scrollFrame);
    pan.scrollFrame = null;
    pan.camera = null;
    this.setCameraScroll(camera.left, camera.top);
    this.maybeGrow();
  }

  releaseCameraLayer() {
    if (this.cameraLayerTimer == null) return;
    this.scrollEl.ownerDocument.defaultView.clearTimeout(this.cameraLayerTimer);
    this.cameraLayerTimer = null;
    this.scrollEl.classList.remove('is-camera-moving');
  }

  requestRenderFrame(phase,run) {
    return this.renderFrames ? this.renderFrames.request(phase,run) : requestAnimationFrame(run);
  }

  cancelRenderFrame(job) {
    if(this.renderFrames)this.renderFrames.cancel(job);else cancelAnimationFrame(job);
  }

  cameraTime() {
    return this.renderFrames?.time ?? this.scrollEl?.ownerDocument?.timeline?.currentTime ?? performance.now();
  }

  onCameraScroll() {
    const el=this.scrollEl, state=this.cameraState;
    // Ignore an echo of an applied write for timing and scheduling purposes.
    const external=!state || state.rawX!==el.scrollLeft || state.rawY!==el.scrollTop;
    if(external){this.cameraState=null;this.cameraStamp=this.cameraTime();this.inkTiles?.hide();}
    this.maybeGrow();this.strokeLinks?.hideHover();this.colorPicker?.close(false);
    if(external)this.flashcards?.requestViewport();
    if(!this.flashcards)this.markdownEmbeds?.sync();
  }

  cameraLayout() { return cameraLayout(this); }

  setCameraScroll(left, top, bounds = null, preview = true) {
    const scroll = this.scrollEl;
    const time=this.cameraTime(),state=this.cameraState||readCamera(this);
    left = Math.max(0, Math.min(left, state.maxLeft, bounds?.maxLeft ?? Infinity));
    top = Math.max(0, Math.min(top,bounds?.maxTop??state.maxTop));
    if (state.rawX !== left) scroll.scrollLeft = left;
    if (state.rawY !== top) scroll.scrollTop = top;
    // Some Chromium/Windows configurations quantize scroll offsets. Preserve
    // the subpixel remainder visually as well as mathematically, including
    // after the final inertia frame. A new drag continues from that position.
    state.rawX=scroll.scrollLeft;state.rawY=scroll.scrollTop;
    const x = state.rawX - left, y = state.rawY - top;
    const offset = { x:Math.abs(x) <= 1 ? x : 0, y:Math.abs(y) <= 1 ? y : 0 };
    state.left=state.rawX-offset.x;state.top=state.rawY-offset.y;
    this.cameraStamp=time;
    if (offset.x !== this.cameraOffset.x || offset.y !== this.cameraOffset.y) {
      // Link navigation and smooth wheel motion can also translate a dense
      // page every frame. Keep fractional offsets on the compositor, as for
      // a pen drag. Release the layer when motion stops, even at a boundary.
      const ink=this.viewportScheduler?.ink;
      const dense=(ink?.records.size||this.strokePaths.size)>256 || ink?.characters>=1000000;
      if (!this.closing && !this.panState && !this.panInertia && dense && scroll.ownerDocument?.defaultView) {
        const win=scroll.ownerDocument.defaultView;
        if (this.cameraLayerTimer == null) scroll.classList.add('is-camera-moving');
        else win.clearTimeout(this.cameraLayerTimer);
        this.cameraLayerTimer=win.setTimeout(()=>this.releaseCameraLayer(),150);
      }
      this.surfaceEl.style.translate = `${offset.x}px ${offset.y}px`;
      this.cameraOffset = offset;
    }
    if(this.inkTiles?.ink&&!this.zoomPreview)this.inkTiles.update(this.cameraLayout()?.box,preview);
    this.flashcards?.requestViewport();
  }

  stopPanning(resume = true, inertia = false) {
    if (this.panState) this.beginnerHint?.invalidate();
    const pan = this.panState;
    if (!pan) return;
    // Commit the last partial frame before capture changes or inertia starts.
    this.flushPanScroll();
    this.panState = null;
    if (this.panContact?.pointerId === pan.pointerId) {
      this.panContact.ink = this.panContact.inkMotion = null;
      this.panContact.hoverAt = null;
      if (this.huionFix) {
        // Only this button's release can own a final driver gap. Later tip-ups
        // cannot restart that deadline or consume another independent stroke.
        this.panContact.releaseDeadline = performance.now() + this.panReleaseGraceMs;
        this.panContact.recoveryUsed = false;
      }
      if (!this.panContact.tip) {
        if (this.huionFix) this.panContact.releasedAt = performance.now();
        else if (!this.panContact.tipSeen) this.panContact = null;
        else this.panContact.releasedAt ??= performance.now();
      }
    }
    if (pan.captureTarget?.hasPointerCapture(pan.pointerId)) {
      try {
        pan.captureTarget.releasePointerCapture(pan.pointerId);
      } catch (error) {
        console.error("Graphite Files: failed to release pan pointer capture", error);
      }
    }
    const coasting = inertia && this.preferences?.panInertia !== false && this.startPanInertia(pan);
    this.scrollEl.classList.remove("is-panning");
    if (resume && !coasting) this.resumeNavigationWork();
    if (this.pendingCommentVisibility) this.refreshCommentVisibility();
  }

  stopPanInertia() {
    if (this.panInertiaFrame === null && !this.panInertia) return;
    if (this.panInertiaFrame !== null) this.cancelRenderFrame(this.panInertiaFrame);
    this.panInertiaFrame = null;
    const inertia = this.panInertia;
    this.panInertia = null;
    this.beginnerHint?.invalidate();
    if (inertia?.animation) {
      // currentTime is the compositor's displayed timeline position. Commit it
      // synchronously before cancelling the effect, including interrupted coasts.
      const elapsed = Math.max(0, Math.min(inertia.duration, Number(inertia.animation.currentTime) || 0));
      const progress = elapsed / inertia.duration, points = inertia.points;
      let index = 1;
      while (index < points.length - 1 && points[index].offset < progress) index++;
      const before = points[index - 1], after = points[index];
      const fraction = Math.max(0, Math.min(1, (progress - before.offset) / (after.offset - before.offset)));
      const left = before.x + (after.x - before.x) * fraction, top = before.y + (after.y - before.y) * fraction;
      inertia.animation.onfinish = null;
      inertia.animation.cancel();
      this.flashcards?.stopControlInertia();
      this.setCameraScroll(left, top, inertia.bounds);
      this.flashcards?.syncControls();
    }
    this.scrollEl?.classList.remove("is-coasting");
    this.resumeNavigationWork();
  }

  reservePanInertia(vx, vy) {
    const scroll = this.scrollEl, zoom = this.zoom;
    let left = scroll.scrollLeft - this.cameraOffset.x, top = scroll.scrollTop - this.cameraOffset.y;
    const endLeft = left - vx * PAN_INERTIA_DECAY_MS, endTop = top - vy * PAN_INERTIA_DECAY_MS;
    // Reserve the entire coast once. Origin rebasing and viewport growth must
    // not compete with animation/scroll/layout on each deceleration frame.
    if (this.engine.document.canvas.mode === "free-dots") {
      const growX = Math.max(0, Math.ceil((200 - Math.min(left, endLeft) / zoom) / 1200)) * 1200;
      const growY = Math.max(0, Math.ceil((200 - Math.min(top, endTop) / zoom) / 1200)) * 1200;
      this.canvasOrigin.x -= growX; this.canvasOrigin.y -= growY;
      this.surfaceWidth += growX;
      this.surfaceHeight += growY;
      left += growX * zoom; top += growY * zoom;
      this.surfaceWidth = Math.max(this.surfaceWidth,
        Math.ceil((Math.max(left, endLeft + growX * zoom) + scroll.clientWidth) / zoom + 600));
    }
    this.surfaceHeight = Math.max(this.surfaceHeight,
      Math.ceil((Math.max(top, top - vy * PAN_INERTIA_DECAY_MS) + scroll.clientHeight) / zoom + 600));
    this.updateCanvasViewport();
    this.setCameraScroll(left, top);
  }

  animatePanInertia(vx, vy, bounds) {
    if (typeof this.surfaceEl.animate !== "function") return false;
    // A pane-sized bitmap cannot cover a compositor-only excursion. Keep
    // sampling the analytic coast on the same clock as the tile presenter.
    if(this.inkTiles?.showing)return false;
    const left = this.scrollEl.scrollLeft - this.cameraOffset.x, top = this.scrollEl.scrollTop - this.cameraOffset.y;
    const speed = Math.hypot(vx, vy);
    let duration = PAN_INERTIA_DECAY_MS * Math.log(speed * PAN_INERTIA_DECAY_MS / PAN_INERTIA_REMAINDER_PX);
    const crossings = [[left, vx, bounds.maxLeft], [top, vy, bounds.maxTop]].map(([start, velocity, max]) => {
      if (!velocity) return 0;
      const fraction = (velocity > 0 ? start : max - start) / (Math.abs(velocity) * PAN_INERTIA_DECAY_MS);
      return fraction >= 1 ? Infinity : -PAN_INERTIA_DECAY_MS * Math.log(1 - Math.max(0, fraction));
    });
    duration = Math.min(duration, Math.max(...crossings));
    if (duration <= 0) return false;
    const offset = { ...this.cameraOffset }, keyframes = [], points = [], times = [0, duration];
    // Linear segments of the analytic exponential, with <= .02px interpolation
    // error even at the maximum release speed. The compositor translates the
    // existing layer without scroll writes or JS sampling during deceleration.
    for (let elapsed = 0; elapsed < duration;) {
      elapsed += Math.sqrt(8 * .02 * PAN_INERTIA_DECAY_MS / speed) * Math.exp(elapsed / (2 * PAN_INERTIA_DECAY_MS));
      if (elapsed < duration) times.push(elapsed);
    }
    // Include exact boundary crossings so each axis stops without a kink from
    // interpolating a segment across a clamped paper edge.
    for (const time of crossings) if (time > 0 && time < duration) times.push(time);
    for (const elapsed of [...new Set(times)].sort((a, b) => a - b)) {
      const distance = PAN_INERTIA_DECAY_MS * (1 - Math.exp(-elapsed / PAN_INERTIA_DECAY_MS));
      const x = Math.max(0, Math.min(bounds.maxLeft, left - vx * distance));
      const y = Math.max(0, Math.min(bounds.maxTop, top - vy * distance));
      points.push({ offset:elapsed / duration, x, y });
      keyframes.push({ offset:elapsed / duration, translate:`${offset.x + left - x}px ${offset.y + top - y}px` });
    }
    if (this.nodeViewport || this.debugWindow || this.fundingWidget || this.foundersLayer?.plan) {
      const box = this.flashcards.viewport(), end = points.at(-1);
      const dx = (end.x-left)/this.zoom, dy = (end.y-top)/this.zoom;
      if(this.viewportScheduler?.ink&&(Math.abs(dx)>3*(box.maxX-box.minX)||Math.abs(dy)>3*(box.maxY-box.minY)))return false;
      const sweep={minX:box.minX+Math.min(0,dx),minY:box.minY+Math.min(0,dy),
        maxX:box.maxX+Math.max(0,dx),maxY:box.maxY+Math.max(0,dy)};
      this.syncNodeWindow(sweep);
      this.fundingWidget?.paint(sweep,this.zoom);
      this.foundersLayer?.paint(sweep);
    }
    let animation;
    try {
      animation = this.surfaceEl.animate(keyframes, { duration, easing:"linear", fill:"forwards" });
    } catch { return false; }
    this.panInertia = { animation, points, bounds, duration };
    this.flashcards?.animateControlInertia(points, duration, animation);
    this.scrollEl.classList.add("is-coasting");
    animation.onfinish = () => { if (this.panInertia?.animation === animation) this.stopPanInertia(); };
    return true;
  }

  startPanInertia(pan) {
    this.stopPanInertia();
    const samples = pan.samples, now = performance.now();
    if (!this.ready || this.drawing || samples.length < 2 || now - samples.at(-1).t >= PAN_VELOCITY_WINDOW_MS ||
        (this.motionQuery ||= this.svg.ownerDocument?.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)"))?.matches) return;
    const motion=velocity(samples,now);
    if (!motion) return;
    let {vx,vy}=motion;
    if (this.engine.document.canvas.mode === "a4-grid") {
      const left = this.scrollEl.scrollLeft - this.cameraOffset.x, maxLeft = this.maxCameraLeft();
      // A blocked horizontal gesture must not consume the vertical speed budget
      // or leave an X component in compositor keyframes or the fallback coast.
      if (maxLeft === 0 || (left <= 0 && vx > 0) || (left >= maxLeft && vx < 0)) vx = 0;
    }
    const speed = Math.hypot(vx, vy);
    if (speed * PAN_INERTIA_DECAY_MS < PAN_INERTIA_REMAINDER_PX) return;
    // Only reject extreme device/timestamp spikes; normal release speed carries
    // directly into the coast, with no abrupt 40% speed multiplier.
    if (speed > 4) { vx *= 4 / speed; vy *= 4 / speed; }
    this.reservePanInertia(vx, vy);
    const bounds = { maxLeft:this.maxCameraLeft(),
      maxTop:Math.max(0, this.scrollEl.scrollHeight - this.scrollEl.clientHeight) };
    if (this.animatePanInertia(vx, vy, bounds)) return true;
    const startX = this.scrollEl.scrollLeft - this.cameraOffset.x + this.canvasOrigin.x * this.zoom;
    const startY = this.scrollEl.scrollTop - this.cameraOffset.y + this.canvasOrigin.y * this.zoom;
    let activeX = vx !== 0, activeY = vy !== 0;
    this.panInertia = { startX, startY };
    const step = timestamp => {
      this.panInertiaFrame = null;
      const time = Number.isFinite(timestamp) ? timestamp : performance.now();
      if (!this.ready || this.drawing || this.panState ||
          (this.app && this.app.workspace.activeLeaf !== this.leaf)) { this.stopPanInertia(); return; }
      const elapsed = Math.max(0, time - now);
      const decay = Math.exp(-elapsed / PAN_INERTIA_DECAY_MS);
      const distance = PAN_INERTIA_DECAY_MS * (1 - decay);
      // Evaluate the analytic position from release, retaining fractional motion
      // across frames and free-canvas origin growth. Rounded scroll getters must
      // not erase tiny deltas or trigger a premature stop at the tail.
      const {left,top}=this.cameraState||readCamera(this);
      const x = activeX ? left + this.canvasOrigin.x * this.zoom - (startX - vx * distance) : 0;
      const y = activeY ? top + this.canvasOrigin.y * this.zoom - (startY - vy * distance) : 0;
      // Same scroll/subpixel camera as the drag, with no layer promotion or
      // animation-to-scroll handoff at either end of the coast.
      this.setCameraScroll(left - x, top - y, bounds);
      const applied=this.cameraState||readCamera(this);
      const moved = { x:left-applied.left,y:top-applied.top };
      if (Math.abs(x - moved.x) > 1) activeX = false;
      if (Math.abs(y - moved.y) > 1) activeY = false;
      const remaining = Math.hypot(activeX ? vx : 0, activeY ? vy : 0) * PAN_INERTIA_DECAY_MS * decay;
      if (remaining > PAN_INERTIA_REMAINDER_PX) this.panInertiaFrame = this.requestRenderFrame('camera',step);
      else this.stopPanInertia();
    };
    this.panInertiaFrame = this.requestRenderFrame('camera',step);
    return true;
  }

  isPiePointer(event) {
    return Boolean(this.pieMenu) &&
      (event.pointerType === "pen" || event.pointerType === "mouse") &&
      this.toolHost?.mode !== "spacing" && !this.toolHost?.quickEditing &&
      this.engine.document.captureInk !== true;
  }

  activeSurface() {
    const d=this.engine.document;
    return this.penGroup&&!d.flashcards?.length&&!this.flashcards?.cards?.length&&!d.markdownEmbeds?.length&&
      !this.toolHost?.mode&&!this.activeGroup.hasAttribute('mask')&&!this.activeGroup.hasAttribute('clip-path')
      ? this.penGroup : this.activeGroup;
  }

  startActivePath() {
    if (!this.activePoints || this.activePath) return;
    if (this.activeHighlight) { this.syncHighlights(); return; }
    this.activeInkPath = new InkPath(this.activePoints);
    this.activeOutline = this.activeDynamics
      ? new InkOutlinePath(this.activePoints, this.activeDynamics.factors, this.activeInk.ink.width) : null;
    this.activePath = this.createActivePath(this.activePoints);
    this.paintedSamples=this.activePoints.length;
    this.activeSurface().appendChild(this.activePath);
  }

  enterPieMode() {
    if (!this.drawing) return;
    this.markdownEmbeds?.cancelTap();
    this.flashcards?.cancelContact();
    this.alternativeMenu?.close();
    if(this.strokeLinks){this.strokeLinks.contact=null;this.strokeLinks.clearPending();this.strokeLinks.hideHover();}
    this.pressMode = "pie";
    // Restore any tool preview without releasing the menu's contact capture.
    this.toolHost?.cancelGesture({ releasePointer: false });
    this.clearErasePreview();
    if (this.activeRenderFrame !== null) this.cancelRenderFrame(this.activeRenderFrame);
    this.activeRenderFrame = null;
    if (this.activePath && this.activePath.parentNode) {
      this.activePath.parentNode.removeChild(this.activePath);
    }
    this.activePath = null;
    this.activeInkPath = null;
    this.activeOutline = null;
    this.activeDynamics = null;
    this.activeInk = null;
    this.activeHighlight = null;
    this.inkPressure?.seal();
    this.activePoints = null;
    this.preparedInk = null;
    this.syncHighlights();
    this.activeEraseState = { active: false };
    this.activeSmoothing = null;
    this.activeErasePoints = null;
    this.svg.classList.add("is-pie");
    this.scrollEl.classList.add("is-pie");
    this.canvasCursor?.setSuspended(true);
  }

  resumePieContact() {
    this.beginnerHint?.invalidate();
    this.pauseRecognition();
    this.drawing = true;
    this.pressMode = "pie";
    this.activePointerId = this.pieMenu.pointerId;
    if (!this.svg.classList.contains("is-pie")) {
      this.svg.classList.add("is-pie");
      this.scrollEl.classList.add("is-pie");
      this.canvasCursor?.setSuspended(true);
    }
  }

  finishPiePresentation() {
    this.beginnerHint?.invalidate();
    if (this.pressMode === "pie") return;
    this.svg?.classList.remove("is-pie");
    this.scrollEl?.classList.remove("is-pie");
    this.canvasCursor?.setSuspended(false);
  }

  applyPieSelection(selection) {
    this.lastPieSelection = typeof selection === "string" ? selection : selection?.id;
    const sector = typeof selection === "string" ? pieSectorForPen(PIE_SECTORS.find(sector => sector.id === selection), this.penId) : selection;
    if (sector?.penId) this.selectPen(sector.penId);
    else if (sector?.toolId) this.activateTool(sector.toolId);
  }

  handlePiePointer(event) {
    const menu = this.pieMenu;
    if (!menu || !["pen","mouse"].includes(event.pointerType) || event.isPrimary === false) return false;
    const passive = menu.pendingRelease?.passive;
    const releasePoint = event.type === "pointerup" && this.canvasCursor?.hasRecentRawMotion(event) ? this.canvasCursor.getPanAnchor(event) : event;
    const consumed = menu.handleButtonPointer(event, releasePoint);
    const resumed = menu.isOpen && !menu.pendingRelease && menu.pointerId === event.pointerId && (passive || menu.pointerId !== this.activePointerId);
    if (resumed) this.activePointerId = menu.pointerId;
    if (menu.isOpen && !menu.pendingRelease && (resumed || event.type === "pointerdown") && event.pointerId === this.activePointerId) {
      this.rememberInkPointer(event);
      try { this.svg.setPointerCapture(event.pointerId); }
      catch (error) { console.error("Graphite: Pie contact recapture failed", error); }
    }
    if (consumed) return true;
    if (!menu.isOpen || menu.pendingRelease?.passive) return false;
    // While Pie owns a contact, its barrel is a page selector, never pan. Keep
    // raw motion and regular fallback consistent with the canvas crosshair.
    if (event.pointerId !== this.activePointerId) return true;
    if (event.type === "pointercancel" || event.type === "lostpointercapture") return false;
    if (event.type === "pointerout") {
      if (event.relatedTarget === null) {
        this.abortActiveStroke();
        this.updateHint();
        this.resumeRecognition();
      }
      return true;
    }
    if (event.button === 5 || (event.buttons & 32) !== 0) {
      this.abortActiveStroke();
      this.updateHint();
      this.resumeRecognition();
      return true;
    }
    if ((event.type === "pointermove" || event.type === "pointerrawupdate") && menu.sectionButton.isTipUp(event)) {
      // With a barrel still held, Pointer Events reports tip-up as a button
      // change on pointermove. Require confirmed chorded contact and zero
      // pressure, rather than treating the barrel's first packet as tip-up.
      this.abortActiveStroke();
      this.updateHint();
      this.resumeRecognition();
      return true;
    }
    if (event.type === "pointerup") return false;
    event.preventDefault(); event.stopPropagation?.();
    if (event.type === "pointermove" || event.type === "pointerrawupdate") {
      if (event.type !== "pointermove" || !this.canvasCursor?.hasRecentRawMotion(event)) {
        this.rememberInkPointer(event);
        menu.move(event);
      }
    }
    return true;
  }

  onContextMenu(event) {
    if (this.splashInputGate?.handle(event)) return;
    if (this.inputBlocked()) { event.preventDefault(); event.stopPropagation(); return; }
    this.pieMenu?.handleContextMenu(event);
    event.preventDefault(); event.stopPropagation();
  }

  selectPen(id) {
    if (!this.ready || this.inputBlocked() || this.engine.document.captureInk || this.markdownEmbeds?.reading ||
      !["primary-pen", "accent-pen", "comment-pen", "highlighter-pen"].includes(id)) return false;
    this.hardwareEraser.cancel();
    this.abortActiveStroke();
    this.toolHost?.deactivate();
    this.penId = id;
    this.refreshCommentVisibility();
    this.resetLowerTaps();
    this.alternativeMenu?.hide();
    this.strokeLinks?.closeMenu();
    this.symbolSuggestion?.hide();
    return true;
  }

  activateTool(id, context) {
    if (!this.ready || this.inputBlocked() || this.engine.document.captureInk || this.markdownEmbeds?.reading) return false;
    this.embedPicker?.close(); this.reservePanel?.close();
    this.alternativeMenu?.hide();
    this.strokeLinks?.closeMenu();
    this.symbolSuggestion?.hide();
    return this.toolHost?.activate(id,context) || false;
  }

  onPointerRawUpdate(event, fromCapture = false) {
    if (event.pointerType==='touch') return this.routeInput(event);
    if (!fromCapture) this.rememberCursorPosition(event);
    if (this.splashInputGate?.handle(event)) return;
    if (!fromCapture && this.inputBlocked()) return;
    if (this.markdownEmbeds?.canvasInput(event)) return;
    this.markdownEmbeds?.moveTap(event);
    if (this.handleAlternativePointer(event)) return;
    if (this.flashcards?.move(event)) return;
    this.strokeLinks?.moveContact(event);
    if(!this.drawing)this.strokeLinks?.hoverMove(event);
    if (this.panState) {
      this.movePanning(event);
      return;
    }
    if (this.ready && event.isPrimary && event.pointerType === "pen" && this.isPanPointer(event)) {
      if (!this.drawing || event.pointerId === this.activePointerId) this.startPanning(event);
      return;
    }
    if (!this.drawing || event.pointerId !== this.activePointerId) {
      return;
    }
    if (event.pointerType !== "pen" || this.pressMode === "pie" || !this.pieMenu?.isActive) {
      return;
    }
    this.pieMenu.updatePointerPressure(event);
  }

  onPointerMove(event, fromCapture = false) {
    if (event.pointerType==='touch') return this.routeInput(event);
    if (!fromCapture) this.rememberCursorPosition(event);
    if (this.splashInputGate?.handle(event)) return;
    if (!fromCapture && this.inputBlocked()) return;
    if (this.markdownEmbeds?.canvasInput(event)) return;
    this.markdownEmbeds?.moveTap(event);
    if (this.handleAlternativePointer(event)) return;
    if (this.flashcards?.move(event)) return;
    this.strokeLinks?.moveContact(event);
    if ((!this.drawing || this.strokeLinks?.hover || this.strokeLinks?.preview.element) && !this.canvasCursor?.hasRecentRawMotion(event)) this.strokeLinks?.hoverMove(event);
    const panPointer = !this.panState && this.isPanPointer(event);
    if (!this.panState && !panPointer && this.pressMode === "tool" && event.pointerId === this.activePointerId) {
      this.rememberInkPointer(event);
      this.pieMenu?.move(event);
    }
    if (this.pressMode !== "pie" && !this.panState && !panPointer && this.toolHost?.pointerMove(event)) return;
    if (this.panState) {
      this.movePanning(event);
      return;
    }
    if (this.ready && event.isPrimary && event.pointerType === "pen" && panPointer) {
      if (this.drawing && event.pointerId !== this.activePointerId) return;
      this.startPanning(event);
      return;
    }
    if (!this.drawing || event.pointerId !== this.activePointerId) {
      return;
    }
    event.preventDefault();
    this.rememberInkPointer(event);

    if (this.pressMode === "pie") {
      this.pieMenu?.move(event);
      return;
    }

    this.appendActiveSamples(event);

    if (this.pieMenu?.isActive) {
      this.pieMenu.move(event);
      if (this.pressMode === "pie") return;
    }

    this.scheduleActiveRender();
    this.scheduleErasePreview();
  }

  appendActiveSamples(event, ending = false) {
    const samples = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
    const rect = this.svg.getBoundingClientRect();
    const append = (sample, index = null) => {
      if (this.activeDynamics) this.activeDynamics.input(sample, this.inkPressure?.sampleFor(sample, event, index));
      const raw = this.getPoint(sample, rect);
      const point = this.activeSmoothing ? this.activeSmoothing.update(raw, sample.timeStamp ?? null, this.zoom) : raw;
      if (!point) return;
      if (this.activeErasePoints) {
        const previous = this.activeErasePoints.at(-1);
        if (Math.abs(raw.x - previous.x) * this.zoom >= .5 || Math.abs(raw.y - previous.y) * this.zoom >= .5) this.activeErasePoints.push(raw);
      }
      const last = this.activePoints[this.activePoints.length - 1];
      const small = ending ? Math.hypot(point.x - last.x, point.y - last.y) * this.zoom <= .5
        : Math.abs(point.x - last.x) * this.zoom < .5 && Math.abs(point.y - last.y) * this.zoom < .5;
      if (small) return;
      this.activePoints.push(point);
      this.preparedInk?.add(point);
      this.activeInkPath?.add(point);
      if (this.activeDynamics) {
        const factor = this.activeDynamics.accept(point);
        this.activeOutline?.add(point, factor);
      }
      this.ensureHeightFor(point.y);
    };
    for (let i = 0; i < samples.length; i++) append(samples[i], i);
    if (!samples.length) append(event);
    const last = samples.at(-1);
    if (last && Number.isFinite(last.timeStamp) && event.timeStamp > last.timeStamp) append(event);
  }

  onPointerEnd(event) {
    if (event.pointerType==='touch') return this.routeInput(event);
    if (this.splashInputGate?.handle(event)) return;
    if (this.inputBlocked()) return;
    try { return this.handlePointerEnd(event); }
    finally { if (this.pendingCommentVisibility) this.refreshCommentVisibility(); this.applyIdleHardware(); }
  }

  finishPieRelease(result) {
    // Empty releases already relinquished the host at tip-up. Retiring their
    // recovery ticket must not touch subsequent input or restart document work.
    if (result?.passive) return;
    const center = this.pieMenu?.menuCenter;
    this.resetPressState({ preservePiePresentation: !result && this.pieMenu?.pendingRelease?.presentationHeld });
    if (result?.settingId) this.smoothingPanel?.pin(center, result.settingId);
    if (result?.resetId) void this.smoothingPanel?.resetSetting(result.resetId).catch(() => {});
    // A setting slot can share a direction with a tool, but never its action.
    if (result?.selection) this.applyPieSelection(result.item || result.selection);
    this.updateHint();
    this.resumeRecognition();
    if (this.pendingCommentVisibility) this.refreshCommentVisibility();
  }

  handlePointerEnd(event) {
    if (this.markdownEmbeds?.canvasInput(event)) return;
    if (this.handleAlternativePointer(event)) return;
    if (event.type === "pointerout" && this.markdownEmbeds?.tapContact) return;
    if (this.markdownEmbeds?.finishTap(event)) {
      this.updateHint(); this.resumeRecognition(); return;
    }
    // Capturing a contact from a child path emits pointerout before pointerup.
    // It is not the end of the captured flashcard contact.
    if (event.type === "pointerout" && this.flashcards?.contact) return;
    if (event.type !== "pointerout" && this.flashcards?.end(event)) return;
    if (this.pressMode !== "pie" && !this.panState && this.toolHost?.pointerUp(event)) {
      if (this.pressMode === "tool" && event.pointerId === this.activePointerId) {
        this.pieMenu?.cancel();
        this.resetPressState();
      }
      return;
    }
    if (this.panState) {
      const pan = this.panState;
      if (event.pointerId !== pan.pointerId) return;
      if (event.type === "pointerout" && (pan.pointerType !== "pen" || event.relatedTarget !== null)) return;
      // The key is the pen's drag switch. Contact/lift and implicit capture release
      // must not interrupt it: pen drivers can report all of them at zero force.
      if (pan.mode === "key" && (pan.pointerType === "pen" || !pan.captureTarget) && this.lowerKeyHeld &&
          (event.type === "pointerup" || event.type === "lostpointercapture")) return;
      // A delayed loss from an old target is not a loss of the current capture.
      if (event.type === "lostpointercapture" && event.target && event.target !== pan.captureTarget &&
          pan.captureTarget?.hasPointerCapture(pan.pointerId)) return;
      if (event.type === "pointercancel" && pan.mode === "key") this.lowerKeyHeld = false;
      this.stopPanning(true, event.type === "pointerup" || event.type === "pointerout");
      return;
    }
    if (!this.drawing || event.pointerId !== this.activePointerId) {
      return;
    }
    if (event.type === "pointercancel" || event.type === "lostpointercapture") {
      this.abortActiveStroke();
      this.updateHint();
      this.resumeRecognition();
      return;
    }

    if (this.pressMode === "pie" || this.pieMenu?.isOpen) {
      const point = this.canvasCursor?.hasRecentRawMotion(event) ? this.canvasCursor.getPanAnchor(event) : event;
      const result = this.pieMenu?.release({
        clientX: point.clientX,
        clientY: point.clientY,
        pressure: event.pressure
      });
      this.finishPieRelease(result);
      return;
    }

    if (this.pieMenu?.isActive) {
      this.pieMenu.release({
        clientX: event.clientX,
        clientY: event.clientY,
        pressure: event.pressure
      });
    }

    if (!this.activePoints) {
      this.resetPressState();
      return;
    }

    this.appendActiveSamples(event, true);
    if(this.strokeLinks?.finishContact(event)) {
      this.resetPressState();this.updateHint();
      this.resumeRecognition();
      return;
    }
    return this.finishStroke(event);
  }

  finishStroke(event = null) {
    const eraseState = this.activeEraseState;
    const erasePoints = this.activeErasePoints;
    this.activeEraseState = null;
    this.clearErasePreview();
    if (this.activeRenderFrame !== null) this.cancelRenderFrame(this.activeRenderFrame);
    this.activeRenderFrame = null;
    const points = this.activePoints;
    const prepared = this.preparedInk;
    this.preparedInk = null;
    const path = this.activePath;
    const builder = this.activeOutline || this.activeInkPath;
    const painted = this.paintedSamples;
    const pointerId = this.activePointerId;
    const ink = this.activeInk || { color: this.inkColor, comment: this.commentInk };
    const dynamics = this.activeDynamics;
    const highlight = this.activeHighlight;
    const startedAt = this.activeStartedAt;
    // A late mapped-button edge can explain a brief contact dot, never a
    // completed line, loop or deliberate stationary contact preceding Pan.
    const retractable = this.huionFix && event?.type === "pointerup" && event.pointerType === "pen" && !highlight && !this.engine.document.captureInk &&
      panContactDot(points, this.zoom, performance.now() - this.activeContactAt);
    const recentInk = retractable ? { document: this.engine.document, history: this.engine.history.checkpoint(),
      recentGestures: this.engine.recentGestureStrokes.slice(), suggestions: this.engine.symbolSuggestions,
      indicators: [this.alternativeMenu, this.symbolSuggestion].filter(Boolean).map(indicator => ({ indicator,
        state: { sequence: indicator.sequence, lastTargetSequence: indicator.lastTargetSequence,
          recentStrokes: new Map(indicator.recentStrokes), target: indicator.target } })),
      wetFieldCache: this.engine.document.wetFieldCache,
      version: this.changeVersion, dirty: this.dirty, serializedVersion: this.serializedVersion,
      at: performance.now(), pointerId: event.pointerId, x: event.clientX, y: event.clientY } : null;

    this.drawing = false;
    this.pressMode = null;
    this.activePoints = null;
    this.activeSmoothing = null;
    this.activeErasePoints = null;
    this.activeInkPath = null;
    this.activeOutline = null;
    this.activeDynamics = null;
    this.activeInk = null;
    this.activeHighlight = null;
    this.inkPressure?.seal();
    this.activePath = null;
    this.activePointerId = null;
    this.activePointerSample = null;
    this.svg.classList.remove("is-drawing", "is-pie");

    if (pointerId !== null && this.svg.hasPointerCapture(pointerId)) {
      this.svg.releasePointerCapture(pointerId);
    }

    if (highlight && points?.length) { this.engine.endRecognitionBatch(); return this.finishHighlight(points, highlight, startedAt); }
    let changed = false;
    if (points && points.length > 0) {
      if (points.length === 1) {
        points.push({ ...points[0], x: points[0].x + 0.01, t: points[0].t + 1 });
        prepared?.add(points[1]);
        dynamics?.accept(points[1]);
      }
      const samples=prepared?.finish(points) || points;
      const stroke = this.engine.addStroke(samples, { startedAt, eraseState, erasePoints, ...ink,
        ...(dynamics ? { inkDynamics: dynamics.seal() } : {}),
        deferRecognition: points.length > INLINE_RECOGNITION_POINTS });
      if (stroke && stroke.changed !== false) {
        changed = true;
        if (recentInk && !stroke.gesture) {
          this.clearRecentPanInk();
          recentInk.entry = this.engine.history.entries.at(-1);
          recentInk.timer = setTimeout(() => { if (this.recentPanInk === recentInk) this.clearRecentPanInk(); }, PAN_INK_RETRACT_MS);
          this.recentPanInk = recentInk;
        }
        if (!ink.sketch) {
          this.alternativeMenu?.strokeCompleted(stroke);
          this.symbolSuggestion?.strokeCompleted(stroke);
        }
        // The active path already contains all but the last unpainted packet.
        // Only adopt it when the model accepted that exact pressure/point run.
        const adopt = path && builder && samples!==points && stroke.points===samples &&
          !stroke.primitive && !stroke.symbol && !stroke.gesture && !stroke.arrow &&
          (dynamics ? retainLiveOutline(stroke,builder) : !handwritingStroke(stroke) && builder.count===samples.length);
        this.ellipseMotion.render(() => {
          if(adopt)this.finishingPath={stroke,path,builder,painted};
          try { this.syncStrokeChange(); } finally { this.finishingPath=null; }
        }, stroke);
        this.markDirty(this.engine.lastStrokeChange?.field);
      }
    }

    // An adopted path has already moved to the wet or compiled layer. Only
    // retire a temporary preview after the permanent representation exists.
    if(path && (path.parentNode===this.activeGroup || path.parentNode===this.penGroup))path.remove();
    this.engine.endRecognitionBatch();
    this.updateHint();
    this.resumeRecognition();
    if (changed && this.engine.getWetStrokes().length) this.scheduleWetPreviewRender();
    this.markdownEmbeds?.flush();
  }

  onKeyDown(event) {
    if (this.splashInputGate?.handle(event)) return;
    if (this.inputBlocked()) return;
    if (this.app.workspace.activeLeaf !== this.leaf) {
      if (this.pieMenu?.pendingRelease?.passive) this.pieMenu.cancel();
      this.resetLowerTaps();
      return;
    }
    if (event.isComposing || event.keyCode===229) return;
    const lower=lowerKey(event,this.input);
    // Escape can relinquish capture with no subsequent tip-up in this window.
    if (event.code==='Escape') this.inputRouter.endTip(this.inputRouter.tipId);
    if (this.hardwareEraser.active && event.code!=='Escape') {
      if (lower || mapped(event,this.input.upper) || event.ctrlKey || event.metaKey) {event.preventDefault();event.stopPropagation?.();}
      return;
    }
    if (event.code==='Escape' && (this.singleButton.busy || this.touch.busy || this.hardwareEraser.active || this.inputRouter.chord!=null)) {
      if (this.singleButton.busy) this.inputRouter.cancelSingle();
      else this.inputRouter.reset();
      if (!this.drawing && !this.panState && !this.upperButton.press && !this.lowerKeyHeld) {event.preventDefault();event.stopPropagation?.();return;}
    }
    if (lower && singleButton(this.input) && this.singleButton.busy) {
      if (this.singleButton.state!=='wait' || !this.lowerSources.press(KEY)) {
        event.preventDefault();event.stopPropagation?.();return;
      }
      this.lowerSources.reset();this.singleButton.cancel();
    }
    if (lower &&
        (this.eraseLowerKeyHeld || this.cancelledErasePointer !== null || (!event.repeat && this.cancelActiveErase()))) {
      this.eraseLowerKeyHeld = true;
      event.preventDefault(); event.stopPropagation?.(); return;
    }
    if (mapped(event,this.input.upper) && !reserved(event)) {
      if (this.singleButton.busy) this.inputRouter.cancelSingle();
      if (!event.repeat && this.touch.active) this.touch.interrupt();
      this.upperButton.keyDown(event);
      event.preventDefault(); event.stopImmediatePropagation?.();
      this.inputDiagnostics?.record(event);
      return;
    }
    if (event.code === 'Escape' && (this.upperButton.press || this.upperButton.keyHeld)) {
      // There may be no keyup after Escape. Keep a held native button latched
      // until its release so the next motion cannot start another hold.
      this.upperButton.cancel();
      this.upperButton.keyHeld = false;
      if (this.upperButton.penId === null) this.upperButton.sources.reset();
      event.preventDefault(); event.stopPropagation?.(); return;
    }
    if (this.upperButton.press && lower) {
      this.upperButton.cancel();
    }
    if (this.pieMenu?.pendingRelease?.passive && event.target?.closest?.(".graphite-hud-button")) this.pieMenu.cancel();
    if (event.code === "Escape") { this.panContact = null; this.clearRecentPanInk(); }
    const smoothingPan = this.smoothingPanel?.pinned && lower;
    if (this.smoothingPanel?.keyDown(event)) return;
    if (this.pieMenu?.keyDown(event)) { this.resetLowerTaps(); return; }
    if (event.code === "Escape" && this.pieMenu?.isOpen) {
      event.preventDefault(); event.stopPropagation?.();
      this.resetLowerTaps();
      this.abortActiveStroke();
      this.updateHint();
      this.resumeRecognition();
      return;
    }
    if (this.commentControl?.keyDown(event)) return;
    const textInput=event.target?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName||"");
    if (this.embedPicker?.keyDown(event) || this.reservePanel?.keyDown(event) || this.markdownEmbeds?.keyDown(event)) return;
    if (this.colorPicker?.keyDown(event)) return;
    const semanticPan=lower&&!textInput&&
       Boolean(smoothingPan||this.widthSession||this.strokeLinks?.menu||this.tagPicker?.session||this.filePicker?.session||this.embedPicker?.session||this.flashcards?.menu||this.flashcards?.controlsLayer.contains(event.target));
    const menuInvocation = semanticPan ? this.alternativeMenu?.scope?.invocation : undefined;
    if(semanticPan){this.embedPicker?.close();this.alternativeMenu?.close();this.strokeLinks?.dismissForPan();this.flashcards?.closeMenu();this.scrollEl.focus?.({preventScroll:true});}
    if(this.filePicker?.keyDown(event))return;
    if(this.tagPicker?.keyDown(event))return;
    if (this.flashcards?.keyDown(event)) return;
    if(this.alternativeMenu?.keyDown(event))return;
    if(this.strokeLinks?.keyDown(event))return;
    if(event.code==='Escape'&&(this.strokeLinks?.navigation.motion||this.strokeLinks?.pending)) {
      event.preventDefault();this.strokeLinks.clearPending();this.strokeLinks.navigation.clear();return;
    }
    if(event.code==='Escape'&&this.strokeLinks?.preview.element){event.preventDefault();this.strokeLinks.hideHover();return;}
    if(lower){this.strokeLinks?.hideHover();this.strokeLinks?.clearPending();}
    if (!lower) this.resetLowerTaps();
    if (event.code === "Escape" && (this.lowerKeyHeld || this.alternativeMenu?.isOpen || this.symbolSuggestion?.isAvailable || this.alternativeButton.press)) {
      event.preventDefault(); event.stopPropagation?.();
      this.alternativeButton.cancel();
      this.alternativeMenu?.close();
      this.symbolSuggestion?.hide();
      this.lowerKeyHeld = false;
      this.lowerSources.reset();
      if (this.nativeBarrel?.down) this.nativeBarrel.suppressed=true;
      this.stopPanning();
      this.resumeAfterAlternativePress();
      return;
    }
    if (event.code === "Escape" && (this.pressMode === "tool" || (this.toolHost?.mode && this.pressMode === "pie"))) {
      event.preventDefault(); event.stopPropagation?.();
      this.abortActiveStroke();
      this.resumeRecognition();
      return;
    }
    if (!this.panState && this.toolHost?.keyDown(event)) {
      if (this.pendingCommentVisibility) this.refreshCommentVisibility();
      return;
    }
    if (lower) {
      const target = semanticPan ? this.scrollEl : event.target;
      if (!this.ready || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || target?.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(target?.tagName || "") ||
          target?.closest?.(".modal-container, .menu, [role='button'], [contenteditable='true']")) {
        this.resetLowerTaps();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || this.lowerKeyHeld) { this.resetLowerTaps(); return; }
      if (!this.lowerSources.press(KEY) && !this.alternativeButton.press && !this.nativeBarrel?.down) return;
      if (this.touch.active) this.touch.interrupt();
      if (!this.huionFix && !event.repeat && !this.lowerKeyHeld && this.panContact && !this.panContact.tip) this.panContact = null;
      this.stopSmoothNavigation({panning:true});
      this.stopPanInertia();
      this.lowerKeyHeld = true;
      this.pauseNavigationWork();
      this.toolHost?.cancelGesture();
      if (this.alternativeButton.press) {
        // Some tablet drivers deliver the native barrel edge before its key
        // mapping. Let key-up own both streams regardless of their arrival order.
        this.alternativeButton.press.source = "key";
        if (this.panState) this.panState.mode = "key";
        return;
      }
      const pen = this.lastPenSample;
      const idlePen = !this.alternativeMenu?.isAvailable && this.isWritingHover(pen?.sample);
      const alternativeSample = pen && (performance.now() - pen.at < 120 || idlePen) ? pen.sample : null;
      if (this.huionFix && !event.repeat && this.recentPanInk && this.recentPanInk.edgeAt == null) {
        // Freeze association at the key edge, not at the first later movement.
        // Keeping the button still may outlast the ordinary candidate timeout.
        this.recentPanInk.edgeAt = performance.now();
        this.recentPanInk.edgeSample = alternativeSample;
        clearTimeout(this.recentPanInk.timer); this.recentPanInk.timer = null;
      }
      if (!event.repeat && this.beginAlternativePress("key", alternativeSample, { panOnly: semanticPan, menuInvocation })) return;
      const sample = this.activePointerSample;
      if (!this.panState && this.drawing && sample && (sample.pointerType === "pen" || sample.pointerType === "mouse")) {
        this.startPanning({ ...sample, preventDefault() {}, stopPropagation() {} }, "key");
      }
      return;
    }
    if (event.code === "Escape" && (this.panState || this.panInertia || this.panInertiaFrame !== null ||
        this.zoomFrame !== null || this.wheelScrollFrame !== null)) {
      event.preventDefault();
      this.lowerKeyHeld = false;
      this.stopSmoothNavigation();
      this.stopPanInertia();
      this.stopPanning();
      return;
    }
    if (event.code === "Escape" && this.drawing) {
      event.preventDefault();
      this.abortActiveStroke();
      this.updateHint();
      this.resumeRecognition();
      return;
    }
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }
    const target = event.target;
    if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || "")) return;
    const zoomIn = event.key === "+" || event.key === "=" || event.code === "Equal" || event.code === "NumpadAdd";
    const zoomOut = event.key === "-" || event.key === "−" || event.code === "Minus" || event.code === "NumpadSubtract";
    const zoomReset = event.code === "Digit0" || event.code === "Numpad0";
    if (!event.altKey && (zoomIn || zoomOut || zoomReset)) {
      event.preventDefault();
      event.stopImmediatePropagation?.();
      event.stopPropagation();
      this.requestZoom(zoomReset ? 1 : this.zoomTarget() * (zoomIn ? ZOOM_STEP : 1 / ZOOM_STEP), this.zoomAnchor());
      return;
    }
    if (event.code === "KeyZ" && !event.shiftKey) {
      event.preventDefault();
      event.stopImmediatePropagation?.(); event.stopPropagation?.();
      this.undo();
      return;
    }
    if (event.code === "KeyY" || (event.code === "KeyZ" && event.shiftKey)) {
      event.preventDefault();
      event.stopImmediatePropagation?.(); event.stopPropagation?.();
      this.redo();
    }
  }

  onKeyPress(event) {
    if (this.splashInputGate?.handle(event)) return;
    if (this.inputBlocked()) return;
    if ((this.eraseLowerKeyHeld || this.pieMenu?.sectionButton.keyHeld) && mapped(event,this.input.lower)) {
      event.preventDefault(); event.stopPropagation(); return;
    }
    // Tablet drivers can send a separate Space char after its cancelled keydown.
    // It belongs to the pan gesture, not the newly focused canvas's page scroll.
    if (!this.lowerKeyHeld || this.app.workspace.activeLeaf !== this.leaf || !mapped(event,this.input.lower) ||
      event.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")) return;
    event.preventDefault(); event.stopPropagation();
  }

  onKeyUp(event) {
    if (this.eraseLowerKeyHeld && mapped(event,this.input.lower)) {
      this.eraseLowerKeyHeld = false;
      event.preventDefault(); event.stopPropagation?.(); return;
    }
    if (mapped(event,this.input.upper) && this.upperButton.keyHeld) {
      this.upperButton.keyUp(event);
      event.preventDefault(); event.stopImmediatePropagation?.();
      this.inputDiagnostics?.record(event);
      return;
    }
    if (this.splashInputGate?.handle(event)) return;
    if (this.inputBlocked()) return;
    if (this.smoothingPanel?.keyUp(event)) return;
    if (this.pieMenu?.keyUp(event)) { this.resetLowerTaps(); return; }
    if (this.alternativeMenu?.keyUp(event) || this.strokeLinks?.menu?.control?.keyUp(event)) return;
    if (!mapped(event,this.input.lower)) return;
    if (!this.lowerKeyHeld) { this.resetLowerTaps(); return; }
    // A committed drag has finished its action. The very next press may be
    // an independent click to stop inertia, even when it uses another source.
    if (this.panState?.alternative || !this.alternativeButton.press && !this.nativeBarrel?.down) this.lowerSources.reset();
    else this.lowerSources.finish();
    this.lowerKeyHeld = false;
    this.clearRecentPanInk();
    event.preventDefault();
    event.stopPropagation();
    if (this.alternativeButton.press?.source === "key") {
      const active = this.app.workspace.activeLeaf === this.leaf;
      if (this.nativeBarrel?.down) this.nativeBarrel.suppressed = true;
      const result = active ? this.releaseAlternativePress("key") : null;
      if (!active) this.alternativeButton.cancel();
      if (!active) this.resetLowerTaps();
      if (this.panState?.mode === "key") this.stopPanning(true, result?.kind === "pan");
      this.resumeAfterAlternativePress();
      return;
    }
    this.resetLowerTaps();
    if (this.panState?.mode === "key") this.stopPanning(true, true);
    this.resumeNavigationWork();
  }

  resetLowerTaps() {
    this.lastLowerTap = null;
    this.lastWritingTap = null;
    if (this.alternativeButton.press?.toolMode) this.alternativeButton.press.toolTapInvalid = true;
    if (this.alternativeButton.press?.writingTap) this.alternativeButton.press.writingTapInvalid = true;
  }

  onWindowBlur() {
    this.inputRouter.reset();
    this.ellipseMotion.clear();
    this.beginnerHint?.invalidate();
    this.canvasCursor?.hide?.();
    this.viewportScheduler?.ink?.pins.clear();
    this.cancelledErasePointer = null;
    this.eraseLowerKeyHeld = false;
    this.upperButton.reset();
    this.panContact = null; this.clearRecentPanInk();
    this.smoothingPanel?.reset();
    this.commentControl?.reset();
    this.foldEditor?.close();
    this.markdownEmbeds?.suspendReading(); this.embedPicker?.close(); this.reservePanel?.close();
    this.colorPicker?.close(false);
    this.flashcards?.reset({ preserveReveal: !!this.markdownEmbeds?.reading });
    this.tagPicker?.close();
    this.strokeLinks?.reset();
    this.stopSmoothNavigation();
    if (this.drawing) this.abortActiveStroke();
    else if (this.pieMenu?.pendingRelease?.passive) this.pieMenu.cancel();
    this.pieMenu?.sectionButton.reset({ preserveRelease: true });
    this.resetLowerTaps();
    this.alternativeButton.cancel();
    this.alternativeMenu?.close();
    this.alternativeMenu?.releasePointer();
    this.lastPenSample = null;
    this.penZoomPoint = this.lastCursorPosition = null;
    this.nativeBarrel = null;
    this.toolHost?.cancelGesture();
    this.lowerKeyHeld = false;
    this.stopPanInertia();
    this.stopPanning();
    this.resumeNavigationWork();
    if (this.pendingCommentVisibility) this.refreshCommentVisibility();
  }

  async undo() {
    this.ellipseMotion.clear();
    this.resetLowerTaps();
    this.flushPendingHighlight();
    this.foldEditor?.close();
    this.markdownEmbeds?.exitReading(); this.embedPicker?.close(); this.reservePanel?.close();
    this.colorPicker?.close(false);
    this.flashcards?.reset({ preserveReveal: true });
    this.tagPicker?.close();
    this.strokeLinks?.reset();
    this.colorFeedback.clear();
    this.alternativeMenu?.reset();
    this.symbolSuggestion?.reset();
    this.toolHost?.cancelGesture();
    this.abortActiveStroke();
    this.pauseRecognition();
    const label = this.engine.undo();
    if (!label) {
      this.flashcards?.resume();
      return;
    }
    this.applyCanvasLayout();
    this.renderAll();
    this.markDirty();
    this.flashcards?.resume();
    await this.saveNow();
  }

  async redo() {
    this.ellipseMotion.clear();
    this.resetLowerTaps();
    this.flushPendingHighlight();
    this.foldEditor?.close();
    this.markdownEmbeds?.exitReading(); this.embedPicker?.close(); this.reservePanel?.close();
    this.colorPicker?.close(false);
    this.flashcards?.reset({ preserveReveal: true });
    this.tagPicker?.close();
    this.strokeLinks?.reset();
    this.colorFeedback.clear();
    this.alternativeMenu?.reset();
    this.symbolSuggestion?.reset();
    this.toolHost?.cancelGesture();
    this.abortActiveStroke();
    this.pauseRecognition();
    const label = this.engine.redo();
    if (!label) {
      this.flashcards?.resume();
      return;
    }
    this.applyCanvasLayout();
    this.renderAll();
    this.markDirty();
    this.flashcards?.resume();
    await this.saveNow();
  }

  resumeRecognition() {
    if(this.recognitionPaused || !this.engine.hasRecognitionInput())return;
    this.pauseRecognition();
    this.scheduleVdbPreview();
  }

  scheduleVdbPreview() {
    if (this.foldEditor?.session || this.embedPicker?.session || this.reservePanel?.session) return;
    if (this.widthSession || this.colorPicker?.session) return;
    const pending = this.pieMenu?.pendingRelease;
    // Free UI input immediately, but keep recognition/serialization out of a
    // recoverable driver gap. A later button edge can use the full Huion bound;
    // recontact cancels these timers just like an ordinary live contact.
    const recoveryDelay = pending?.passive ? Math.max(0, pending.startedAt +
      (this.huionFix ? PIE_RELEASE_HOLD_MS : PIE_RELEASE_GRACE_MS) - performance.now()) : 0;
    if(this.writingPreviewTimeout)clearTimeout(this.writingPreviewTimeout);
    if(this.engine.getWetStrokes().some(stroke=>stroke.writingPending) ||
        this.engine.document.liveFields && Array.from(this.engine.document.content.pending).some(s=>s.writingPending)){
      this.writingPreviewTimeout=setTimeout(()=>{
        this.writingPreviewTimeout=null;
        this.prepareVdbPreview({symbols:false,writingOnly:true});
      },WRITING_SETTLE_MS + recoveryDelay);
    }
    if (this.primitivePreviewTimeout) clearTimeout(this.primitivePreviewTimeout);
    this.primitivePreviewTimeout = setTimeout(() => {
      this.primitivePreviewTimeout = null;
      this.prepareVdbPreview({ symbols: false });
    }, PRIMITIVE_PREVIEW_DELAY_MS + recoveryDelay);
    if (this.vdbPreviewTimeout) {
      clearTimeout(this.vdbPreviewTimeout);
    }
    this.vdbPreviewTimeout = setTimeout(() => {
      this.vdbPreviewTimeout = null;
      this.prepareVdbPreview();
    }, VDB_PREVIEW_DELAY_MS + recoveryDelay);
    if(this.engine.document.liveFields){
      clearTimeout(this.settleTimeout);
      this.settleTimeout=setTimeout(()=>{
        this.settleTimeout=null;
        if(this.engine.hasRecognitionInput())this.prepareVdbPreview({final:true});
      },require('../engine/symbols').MAX_GAP_MS + recoveryDelay);
    }
  }

  applyRecognitionPreview(result) {
    const change={};
    if(!this.engine.applyBackgroundResult(result, "preview",change))return;
    this.ellipseMotion.render(() => {
      if(change.next && this.viewportScheduler?.document===this.engine.document &&
          !this.toolHost?.livePreview && !this.panInertia?.animation &&
          !Object.keys(result.state).some(key=>!['canvasModeStored','wetStrokes','nodes','nodeOrder','removedNodes','replaceAt'].includes(key)))
        this.syncRecognitionFields(change);
      else if (this.engine.getNodes().length) this.renderAll();
      else { this.syncWetPaths(); this.renderWetVdbPreview(); }
    });
    this.markDirty(change.next);
  }

  syncRecognitionFields({previous,next}) {
    this.inkTiles?.invalidate();
    const {content}=this.engine.document,ink=this.viewportScheduler.ink;
    const retained=ink && new Set();
    if(ink)for(const node of next)for(const stroke of node.strokes){
      if(ink.records.get(stroke.id)?.stroke===stroke && content.direct.get(stroke.id)?.length===1)retained.add(stroke);
    }
    const changed=content.dependents([...previous,...next].map(node=>node.id));
    // A split can reuse both a field ID and its stroke IDs. Remove every old
    // viewport entry first, then install the new owners in document order.
    for(const node of previous){
      this.nodeViewport?.remove(node);
      if(ink)for(const stroke of node.strokes)if(!retained.has(stroke))ink.remove(stroke.id);
    }
    if(this.nodeViewport){
      for(const [node,position] of content.offsets)this.nodeViewport.order.set(node,position);
      this.nodeViewport.relocate(changed);
    }
    for(const node of next){
      changed.add(node);
      this.nodeViewport?.add(node,content.offsets.get(node));
      if(ink)for(const [i,stroke] of node.strokes.entries()){
        if(retained.has(stroke)){
          const record=ink.records.get(stroke.id);record.node=node;record.rank=i;ink.lastPlan=null;
        }else ink.add(node,stroke,i,s=>this.strokeWidth(s));
      }
    }
    this.refreshLinkStyles();this.syncTagBackdrops();this.syncCallouts();
    this.syncNodeWindow(this.flashcards?.viewport?.(),false,[],changed);
    this.toolHost?.updateBBox();this.toolHost?.render();this.flashcards?.sync();
    this.commentControl?.sync();this.syncHighlights();this.markdownEmbeds?.sync();
    this.renderWetVdbPreview();this.wetRefs=this.wetDependencies();this.updateHint();
  }

  async prepareVdbPreview(options = {}) {
    if (this.recognitionPaused) return;
    this.cancelPreviewWork();
    const {engine,file,changeVersion,previewEpoch}=this;
    const {document,recognitionRevision}=engine, revision=engine.history.revision;
    const current=()=>!this.recognitionPaused && previewEpoch===this.previewEpoch && file===this.file &&
      changeVersion===this.changeVersion && document===this.engine.document && revision===engine.history.revision &&
      recognitionRevision===engine.recognitionRevision;
    const primitiveOnly = options.symbols === false;
    const operation=options.final?'settle':options.writingOnly?'writing-preview':primitiveOnly?'primitive-preview':'preview';
    const background = this.runBackground(operation);
    if (background) {
      const result = await background;
      if (result === null || !current()) return;
      if (result) {
        if (!primitiveOnly && result.symbolSuggestions) this.engine.setSymbolSuggestions(result.symbolSuggestions);
        if (result.changed > 0) this.applyRecognitionPreview(result);
        this.syncAlternativeMenu();
        if(!result.changed)this.renderWetVdbPreview();
        return;
      }
    }
    if (this.recognitionPaused) return;
    const result=await this.runFallback(operation);
    if(!result || !current())return;
    if(!primitiveOnly && result.symbolSuggestions)this.engine.setSymbolSuggestions(result.symbolSuggestions);
    if (result.changed > 0) this.applyRecognitionPreview(result);
    else this.renderWetVdbPreview();
    this.syncAlternativeMenu();
  }

  async runFallback(operation) {
    if (this.recognitionPaused) return null;
    const job={version:this.changeVersion,config:this.engine.recognitionRevision,document:this.engine.document};this.previewJob=job;
    // Snapshot/commit isolation is identical to the worker; cancellation never
    // publishes partially recognized geometry or consumes the caller's ink.
    if(!this.fallbackProcessor||this.fallbackMatcher!==this.engine.symbolMatcher){
      this.fallbackProcessor=require("../engine/background-processor").createBackgroundProcessor({
        symbolMatcher:this.engine.symbolMatcher,
        yieldTask:yieldToHost});
      this.fallbackMatcher=this.engine.symbolMatcher;
      this.fallbackVersions={points:new WeakMap(),next:0,sent:new Map()};
    }
    const clone=value=>require("v8").deserialize(require("v8").serialize(value));
    const valid=()=>this.previewJob===job&&!this.recognitionPaused&&job.version===this.changeVersion&&
      job.config===this.engine.recognitionRevision&&job.document===this.engine.document;
    // Serialize fallback executions just like the one-running/one-latest RPC.
    const previous=this.fallbackTask;
    const processor=this.fallbackProcessor,options={...this.engine.options};
    const task=(async()=>{
      if(previous)await previous.catch(()=>{});
      if (!valid() || processor!==this.fallbackProcessor) return {cancelled:true};
      const {packState,packStateSteps,transferSteps,restoreLists}=require('../engine/background-state');
      const {cooperate,Cancelled}=require('../engine/cooperative');
      const schedule={cancelled:()=>!valid(),budgetMs:2,yieldTask:yieldToHost};
      const state={...job.document,fieldsRevision:this.engine.fieldRevision(),fieldState:documentFieldState(job.document),symbolSuggestions:this.engine.getSymbolSuggestions().map(({points,...item})=>item)};
      const versions={...this.fallbackVersions};
      try {
        const large=state.nodes.length>128 || state.wetStrokes.length>128;
        const packet=large ? await cooperate(packStateSteps(state,versions,true),schedule) : packState(state,versions);
        // The sample buffer was just allocated for this job and has no live aliases.
        const {samples,...records}=packet;
        // Keep the shared frozen profile out of the batches. Imported mutable
        // profiles need the same isolated copy as the worker receives.
        const sharedProfile=require('../engine/immutable-settings').isImmutableSettings(records.recognitionProfile);
        if (sharedProfile) delete records.recognitionProfile;
        const request={packed:records}, parts={};
        if (large) await cooperate(transferSteps(request,(key,items)=>(parts[key] ||= []).push(...clone(items))),schedule);
        if (!valid()) return {cancelled:true};
        const local=clone(request);
        if (large) restoreLists(local,parts);
        const {packed}=local;
        packed.samples=samples;
        if (sharedProfile) packed.recognitionProfile=packet.recognitionProfile;
        versions.commit?.();
        this.fallbackVersions=versions;
        return await processor({operation,options,packed,isCancelled:()=>!valid()});
      } catch (error) {
        if (error instanceof Cancelled) return {cancelled:true};
        if(this.fallbackProcessor===processor){this.fallbackProcessor=null;this.fallbackVersions=null;}
        if(this.previewJob===job)this.previewJob=null;
        throw error;
      }
    })();
    this.fallbackTask=task;
    let result;
    try { result=await task; }
    finally { if(this.fallbackTask===task)this.fallbackTask=null; }
    if(result.error && this.fallbackProcessor===processor){this.fallbackProcessor=null;this.fallbackVersions=null;}
    const current=valid();
    if(this.previewJob===job)this.previewJob=null;
    if(!current||result.cancelled)return null;
    if(result.error){
      throw new Error(result.error);
    }
    return clone(result);
  }

  cancelPreviewWork() {
    this.previewEpoch=(this.previewEpoch||0)+1;
    this.backgroundJob = null;
    this.backgroundEngine?.cancel();
    if (this.previewJob?.frame !== null && this.previewJob?.frame !== undefined) {
      cancelAnimationFrame(this.previewJob.frame);
    }
    this.previewJob = null;
  }

  runBackground(operation) {
    if (this.recognitionPaused) return null;
    if (this.backgroundUnavailable && performance.now() < (this.backgroundRetryAt||0) || typeof this.plugin.getPluginDirectory !== "function") return null;
    this.backgroundUnavailable=false;
    if (!this.backgroundEngine) {
      const directory = this.plugin.getPluginDirectory();
      if (!directory) return null;
      this.backgroundEngine = new BackgroundEngine(require("path").join(directory, "engine-worker.js"));
    }
    const wet = this.engine.getWetStrokes();
    const nodes = this.engine.getNodes();
    const job = { operation, version: this.changeVersion, config:this.engine.recognitionRevision, document: this.engine.document };
    this.backgroundJob = job;
    const valid = () => this.backgroundJob === job && !this.recognitionPaused &&
      job.version === this.changeVersion && job.config === this.engine.recognitionRevision && job.document === this.engine.document;
    return this.backgroundEngine.run(operation, this.engine.options, { wetStrokes: wet, nodes, canvas: this.engine.document.canvas,
      canvasModeStored: this.engine.document.canvasModeStored,
      fieldsRevision:this.engine.fieldRevision(),fieldState:documentFieldState(this.engine.document), recognitionProfile:this.engine.document.recognitionProfile,
      symbolSuggestions: this.engine.getSymbolSuggestions().map(({ points, ...item }) => item),
      separations: this.engine.document.separations, strokeLinks:this.engine.document.strokeLinks, fileLinks:this.engine.document.fileLinks, webLinks:this.engine.document.webLinks, strokeTags:this.engine.document.strokeTags, strokeWidthModifiers:this.engine.document.strokeWidthModifiers, strokeColorGroups:this.engine.document.strokeColorGroups, flashcards:this.engine.document.flashcards,
      markdownEmbeds: this.engine.document.markdownEmbeds, contentReserves: this.engine.document.contentReserves },valid).then((result) => {
      const current = valid();
      if (this.backgroundJob === job) this.backgroundJob = null;
      return current ? result : null;
    }).catch((error) => {
      if (this.backgroundJob !== job) return null;
      this.backgroundJob = null;
      this.backgroundUnavailable = true;
      this.backgroundRetryAt=performance.now()+1000;
      this.backgroundEngine.close();
      console.error("Graphite Files: background processing unavailable", error);
      return undefined;
    });
  }

  async reprocessArrows() {
    this.abortActiveStroke();
    this.pauseRecognition();
    const count = this.engine.reprocessArrows();
    if (count) {
      this.renderAll();
      this.markDirty();
      await this.saveNow();
    }
    this.resumeRecognition();
    new Notice(count ? tr("Распознано стрелок: {0}", "Recognized {0} {0:arrow|arrows}", count) : tr("Новых стрелок не найдено", "No new arrows found"));
    return count;
  }

  pauseRecognition() {
    for(const key of ['writingPreviewTimeout','primitivePreviewTimeout','vdbPreviewTimeout','settleTimeout']){
      if(this[key]!=null)clearTimeout(this[key]);
      this[key]=null;
    }
    this.cancelPreviewWork();
    if(this.wetPreviewFrame!=null)cancelAnimationFrame(this.wetPreviewFrame);
    this.wetPreviewFrame=null;
  }

  markDirty(fieldChange) {
    this.foundersLayer?.sync(this.engine.document);
    if(!this.setupScreen&&!this.tutorialOffer)this.fundingWidget?.sync(this.engine.document);
    if(!fieldChange)require('../engine/field-revisions').invalidateFields(this.engine.document);
    if (this.engine.hasContent()) this.engine.document.canvasModeStored = true;
    this.dirty = true;
    this.changeVersion += 1;
    this.queueSave();
  }

  cancelQueuedSave() {
    if(this.queuedSave!=null)clearTimeout(this.queuedSave);
    this.queuedSave=null;
  }

  queueSave() {
    if(!this.file || !this.documentLoaded || !this.dirty || this.closing || this.flushing ||
       this.failedLoadData!=null || this.session?.readOnly || this.session?.conflict || this.storageBusy)return;
    if(this.saveTask){this.saveRequested=true;return;}
    // Schedule once per burst. Later input updates the pending revision but
    // cannot move the task's deadline or cancel a stable image in flight.
    if(this.queuedSave!=null)return;
    const {file,session}=this,document=this.engine.document;
    this.queuedSave=setTimeout(()=>{
      this.queuedSave=null;
      if(this.file!==file || this.session!==session || this.engine.document!==document || !this.dirty || this.closing)return;
      void this.saveNow();
    },0);
  }

  // A preview serialization is not a confirmed disk revision.
  rememberDiskRevision() {
    this.diskRevision = { document:this.engine.document, version:this.changeVersion, history:this.engine.history.revision,
      height:Math.round(this.canvasHeight()), recognition:this.engine.recognitionRevision };
  }

  async save(...args) {
    // Until publication the engine can still belong to the preceding file,
    // including when a pending open is interrupted by a forced host unload.
    if (!this.documentLoaded) return;
    if(FileView)return this.saveNow();
    const disk = this.diskRevision;
    if (disk && disk.document === this.engine.document && this.documentLoaded && this.file && this.file === this.loadedFile &&
        !this.dirty && !this.saveTask && !this.savePromise && !this.pendingHighlight &&
        !this.drawing && !this.toolHost?.busy && !this.toolHost?.defersDocumentWork &&
        !this.failedLoadData && !this.engine.document.captureInk &&
        disk.version === this.changeVersion && disk.history === this.engine.history.revision &&
        disk.recognition === this.engine.recognitionRevision && disk.height === Math.round(this.canvasHeight()) &&
        typeof this.lastSavedData === 'string' && this.lastSavedData === this.lastSerializedData) return;
    return super.save(...args);
  }

  async saveNow() {
    if (!this.documentLoaded || this.session?.readOnly || this.session?.conflict || this.storageBusy) return;
    this.flushPendingHighlight();
    this.cancelQueuedSave();
    if (this.saveTask) {
      this.saveRequested = true;
      return this.saveTask;
    }
    if (!this.file || !this.dirty || this.failedLoadData != null) {
      return;
    }
    // TextFileView owns savePromise for its disk write. Keeping our outer
    // serialization queue there would make save() await the task calling it.
    const {file,session}=this,document=this.engine.document;
    const ownsDocument=()=>this.documentLoaded && this.session===session && this.file===file && this.engine.document===document &&
      (!FileView || session?.file===file && !session.readOnly && !session.conflict && !session.signal.aborted);
    this.saveTask = (async () => {
      do {
        this.saveRequested = false;
        const version=this.changeVersion,history=this.engine.history.revision,recognition=this.engine.recognitionRevision;
        const current=()=>version===this.changeVersion && history===this.engine.history.revision && recognition===this.engine.recognitionRevision;
        if(!ownsDocument())return;
        try {
          // A deferred transform is view-only. For edits already applied to
          // the model, restore the pre-gesture fields before the first yield.
          if (document.needsCooperativeSave() && (!this.toolHost?.busy || FileView && this.toolHost.stableTree)) {
            const height = this.canvasHeight();
            this.engine.setCanvasHeight(height);
            const {cooperate}=require('../engine/cooperative');
            const {stableSnapshot,encodeUtf8,asciiJSON}=require('../engine/serialization');
            const work={budgetMs:1.5,cancelled:()=>!ownsDocument(),yieldTask:yieldToHost};
            const tree=document.serializationData(),blocks=[];
            const stable=this.toolHost?.stableTree?.(tree) ?? tree;
            const snapshot=stableSnapshot(stable,stable===tree && !this.toolHost?.busy ? this.engine.fieldRevision() : undefined);
            let data=await cooperate(document.serializeSteps(blocks,snapshot,session?.format==='grph'),work);
            if(FileView && session.format==='json' && data.length>=BINARY_SAVE_MIN_CHARS)
              data=await cooperate(asciiJSON(blocks),work);
            const transfer=FileView ? session.queue.codec && data.length>=512*1024 :
              data.length>=BINARY_SAVE_MIN_CHARS && this.app.vault?.modifyBinary && typeof super.writeData==='function';
            const binary=transfer
              ? await cooperate(encodeUtf8(blocks),work) : null;
            if(!ownsDocument())return;
            this.preparedSerialized={document,version,height,data,binary,file};
          }
          if(FileView){
            const raw=this.preparedSerialized?.data ?? this.getViewData();
            if(current()){this.lastSerializedData=raw;this.serializedVersion=version;}
            this.lastTagWrite=null;
            const task=this.savePromise=session.save(raw,ownsDocument,{binary:this.preparedSerialized?.binary,onEncoded:(projection,bytes)=>{
              this.lastTagWrite=this.plugin.tagIndex?.prepareImage?.(file,projection,bytes);
            }});
            try{await task;}finally{if(this.savePromise===task)this.savePromise=null;}
            if(!ownsDocument())return;
            if(session.schema===7 && document.publishedVersion!==7){
              document.publishedVersion=7;
              this.diskRevision=null;
            }
            this.lastSavedData=raw;
          }else{
            this.savingDocument = document;
            try { await this.save(false); } finally { this.savingDocument = null; }
          }
          this.lastSaveError=null;
          if (file && this.plugin.tagIndex?.read) {
            const snapshot=this.file===file && this.engine.document===document ? this.lastTagWrite : null;
            await (snapshot?.pending || this.plugin.tagIndex.read(file));
          }
        } catch (error) {
          if(this.engine.document!==document || this.file!==file || this.session!==session)return;
          this.dirty=true;
          if(error instanceof require('../engine/cooperative').Cancelled)return;
          if(error.code==='STALE' && ownsDocument() && !current()){this.saveRequested=true;continue;}
          this.lastSaveError=error;
          console.error("Graphite Files: failed to save drawing", error);
          new Notice(error.code==='CONFLICT'?error.message:tr("Не удалось сохранить файл Graphite", "Couldn’t save the Graphite file"));
          return;
        } finally {
          // A skipped write, read error or replaced file may never emit modify.
          if(FileView && this.session===session && this.lastTagWrite)this.lastTagWrite.binary=null;
          if (this.preparedSerialized?.document===document) {
            if(this.lastTagWrite?.binary && this.lastTagWrite.binary===this.preparedSerialized.binary)this.lastTagWrite.binary=null;
            this.preparedSerialized=null;
          }
        }
        if(!ownsDocument())return;
        if(current()){
          this.dirty = false;
          if (this.lastSavedData === this.lastSerializedData && this.serializedVersion === version &&
              Math.round(this.canvasHeight()) === Math.round(document.canvasHeight)) this.rememberDiskRevision();
        }else {this.dirty=true;this.saveRequested=true;}
      } while (this.saveRequested && this.dirty);
    })();
    try {
      await this.saveTask;
    } finally {
      this.saveTask = null;
      this.preparedSerialized = null;
      if(this.dirty && this.saveRequested && !this.lastSaveError)this.queueSave();
    }
  }

  // TextFileView.save owns the write queue, dirty flag and lastSavedData.
  // Use the vault's queued binary API only for the exact prepared text. Older
  // hosts and synchronous unloads continue down the native write path.
  async writeData(file,data,previous) {
    const prepared=this.preparedSerialized;
    if (!prepared?.binary || prepared.file!==file || prepared.data!==data || prepared.document!==this.savingDocument)
      return super.writeData(file,data,previous);
    try {
      await this.app.vault.modifyBinary(file,prepared.binary);
    } catch (error) {
      if (this.file===file && this.engine.document===prepared.document && this.lastSavedData===data) this.lastSavedData=previous;
      this.app.fileManager?.storeTextFileBackup?.(file.path,data);
      throw error;
    }
  }

  applyDebugSettings(settings) {
    if (!this.engine || !settings) return;
    this.applyPreferences({...this.preferences,...settings});
    if (Number.isFinite(settings.scratchSensitivity)) this.engine.setScratchSensitivity(settings.scratchSensitivity);
    this.engine.configureRecognition(settings);
  }

  bindTutorialWidgets() {
    const doc=this.engine.document;
    if(!require('./onboarding/tutorial-asset').widgetDocument(doc)){
      this.fundingWidget?.clear();this.fundingWidget=null;
      this.foundersLayer?.clear();this.foundersLayer=null;
      return;
    }
    if(this.plugin?.funding)this.fundingWidget??=new FundingWidget(this.zoomGroup,this.plugin.funding,true);
    if(this.plugin?.founders)this.foundersLayer??=new (require('./onboarding/founders').FoundersLayer)(this,this.plugin.founders);
    if(!this.setupScreen&&!this.tutorialOffer)this.fundingWidget?.sync(doc);
    this.foundersLayer?.sync(doc);
  }

  applyLoadedDocument(prepared) {
    this.bindTutorialWidgets();
    this.commentVisibility = this.plugin?.commentPreferences?.get(this.file?.path) ?? this.commentVisibility;
    this.commentMotionViewport = null;
    this.commentControl?.reset(); this.lastCommentVisibility = this.commentsVisible;
    this.applyCanvasLayout({ resetZoom: this.resetDocumentZoom === true, inkBounds:prepared?.inkBounds });
    this.resetDocumentZoom = false;
    if (this.pendingCanvasHeight > 0) {
      this.setSurfaceHeight(Math.max(this.surfaceHeight, this.pendingCanvasHeight - this.canvasOrigin.y));
    }
    this.pendingCanvasHeight = 0;
    this.renderAll(prepared?.viewport);
    this.adjustHeightToContent();
    this.updateHint();
    this.flashcards?.resume();
    this.rememberDiskRevision();
  }

  // The desktop adapter's text read decodes then joins a second full UTF-16
  // copy. Only optimize initial reads of large local files. Let TextFileView
  // handle cached reads, conflicts, external revisions and other adapters.
  async loadFileInternal(file, clear, ...args) {
    const job=this.reading, vault=this.app.vault;
    if (clear===true && !args.length && job && job===this.opening && job.file===file &&
        file.stat?.size>=8*1024*1024 && !file.saving && typeof FileSystemAdapter==='function' &&
        vault.adapter?.constructor===FileSystemAdapter && typeof vault.readBinary==='function' &&
        typeof file.cache==='function' && typeof this.setData==='function' && typeof TextDecoder==='function') {
      let text;
      try {
        const bytes=await vault.readBinary(file);
        if (job!==this.opening || this.file!==file || this.closing) return;
        // The default decoder strips one UTF-8 BOM, just like Vault.read().
        text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
      } catch { /* Fall through to the host's own decoding and error handling. */ }
      if (job!==this.opening || this.file!==file || this.closing) return;
      if (text!==undefined && !file.saving) {
        file.cache(text);
        this.lastSavedData=text;
        this.setData(text,true);
        return;
      }
    }
    return super.loadFileInternal(file,clear,...args);
  }

  async rescueSnapshot(){
    const session=this.session;
    if(!session||session.readOnly||!this.dirty)return;
    const raw=this.getViewData();
    try{
      const record=await session.rescue(raw);
      new Notice(tr("Локальная версия в {0}/{1}.bak", "Local copy saved to {0}/{1}.bak", session.queue.history.root, record.id),12000);
    }catch(error){
      (this.plugin.unsavedSnapshots??=new Map()).set(session.file.path,raw);
      new Notice(tr("Сбой резервирования. Сохраните локальную копию до выхода из Obsidian.", "Backup failed. Save a local copy before you quit Obsidian."),0);throw error;
    }
  }

  async externalChange(file){
    if(this.refreshProtectedView&&this.file===file&&!this.closing)return this.refreshProtectedView();
    const session=this.session;if(!session||session.file!==file||this.closing)return;
    const generation=++session.generation;
    try{
      if(!await session.changed()||this.session!==session||session.generation!==generation||this.closing)return;
      if(this.dirty||this.drawing||this.toolHost?.busy||this.saveTask||this.pendingHighlight){
        session.conflict=true;this.syncQuickSetup();this.beginnerHint?.invalidate();new Notice(tr("Файл изменён извне. Автосохранение приостановлено. Сохраните локальную копию.", "This file changed outside Graphite. Autosave is paused. Save a local copy to keep your edits."),10000);return;
      }
      await this.onLoadFile(file);
    }catch(error){if(!session.signal.aborted)new Notice(error.message);}
  }

  bindStorageSession(session){
    // Keep callbacks out of the open job's closure. That job references the
    // preceding document as well as the transient input tree and its text.
    this.session=session;
    session.onRefresh=()=>{if(this.session===session&&!this.closing)void this.externalChange(session.file);};
    session.onPromote=()=>{if(!this.closing&&this.session===session){this.updateHint();new Notice(tr("Редактирование доступно в этой вкладке.", "You can now edit in this tab."));}};
  }

  async onRename(file){
    if(this.session?.file===file)this.session.path=file.path;
    if(this.opening?.file===file&&FileView)await this.onLoadFile(file);
  }

  async flushSession(){
    if(this.flushing)return this.flushing;
    const session=this.session;if(!session)return;
    this.flushing=(async()=>{
      if(!this.closing)this.resetDocumentInput();
      this.cancelQueuedSave();
      this.stopSmoothNavigation();this.stopPanInertia();this.flushPendingHighlight();this.pauseRecognition();
      this.abortActiveStroke();this.toolHost?.deactivate();this.pauseRecognition();
      await this.saveTask;
      if(this.dirty&&!session.readOnly){
        if(this.file===session.file)await this.saveNow();
        if(this.dirty)await this.rescueSnapshot();
      }
      if(this.session===session){this.documentLoaded=false;this.session=null;}
      await session.close();
    })();
    try{await this.flushing;}finally{this.flushing=null;}
  }

  async onUnloadFile(file){
    this.plugin.onboardingCoordinator?.detach(this,file);
    this.quickButton?.cancelTip?.();
    this.quickSetup?.close();
    if(this.deferredEditor)return;
    if(!FileView)return super.onUnloadFile?.(file);
    this.closeProtectedView();
    if(this.opening?.file===file){this.opening.session?.close();this.opening=null;}
    if(this.session?.file===file){await this.flushSession();this.clear();}
  }

  closeProtectedView(){
    this.refreshProtectedView=null;
    this.protectedController?.abort();this.protectedController=null;
    this.protectedPanel?.remove();this.protectedPanel=null;
  }

  async resumeSetupOpen({file,data}) {
    if(this.file!==file || this.closing)return;
    this.contentEl.classList.add('graphite-awaiting-document');
    try {
      this.mountEditor();
      if(!FileView && data!==undefined)this.setViewData(data,true);
      else await this.onLoadFile(file);
    } finally {this.contentEl.classList.remove('graphite-awaiting-document');}
  }

  async onLoadFile(file,{replace=false}={}) {
    if(this.plugin.onboardingCoordinator?.defer(this,file))return;
    if(this.deferredEditor)this.mountEditor();
    this.plugin.onboardingCoordinator?.detach(this);
    this.quickSetup?.close();
    this.closeProtectedView();
    if(FileView){
      if(this.session?.file===file&&!replace&&(this.dirty||this.drawing||this.toolHost?.busy||this.saveTask||this.pendingHighlight)){
        await this.externalChange(file);return;
      }
      this.opening?.session?.close();
      if(this.session&&this.session.file!==file)await this.flushSession();
      if(this.file!==file||this.closing)return;
    }
    const job = this.opening = { file, document:this.engine.document, refresh:FileView&&this.session?.file===file&&this.documentLoaded };
    const obsolete = () => this.opening !== job || this.file !== file || this.closing || this.engine.document !== job.document;
    this.documentLoaded = false;
    this.pauseRecognition();
    this.updateHint();
    try {
      if(FileView){
        const {DocumentSession}=require('./storage/session');
        const session=job.session=new DocumentSession(this.app.vault,file);
        const loaded=await session.load();
        if(obsolete())return;
        job.data=loaded.tree?{verifiedGraphiteTree:loaded.tree}:loaded.raw;job.raw=loaded.raw;
      }else{
      // Compatibility route for older hosts exposing only TextFileView.
      if (this.reading) await this.reading.done;
      if (obsolete()) return;
      this.reading = job;
      try {
        const read = super.onLoadFile(file);
        job.done = read.catch(() => {});
        await read;
      } catch (error) {
        if (!obsolete()) throw error;
        return;
      } finally {
        this.reading = null;
      }
      if (obsolete() || job.data == null) return;
      if (job.data.length < 8*1024*1024) return this.installViewData(job.data);
      }
      this.resetBackgroundEngine();
      const {cooperate,Cancelled}=require('../engine/cooperative');
      while (!obsolete()) {
        const revision=this.engine.recognitionRevision, pending=this.engine.pendingRecognition;
        const settingsChanged=()=>revision!==this.engine.recognitionRevision || pending!==this.engine.pendingRecognition;
        const prepared={};
        const work={budgetMs:4,yieldTask:yieldToHost,cancelled:()=>obsolete() || settingsChanged()};
        try {
          const document=prepared.document=await cooperate(this.engine.prepareLoadSteps(job.data),work);
          if (document.canvas.mode==='free-dots') {
            const {StrokeWidthModifiers}=require('../engine/stroke-width-modifiers');
            const widths=new StrokeWidthModifiers({document});
            prepared.inkBounds=await cooperate(this.inkBoundsSteps(document,s=>widths.width(s)),work);
          }
          if (this.flashcards?.viewport) {
            const widths=new (require('../engine/stroke-width-modifiers').StrokeWidthModifiers)({document});
            prepared.viewport=await require('./stroke-viewport').ViewportScheduler.prepare(this,document,work,s=>widths.width(s));
          }
          await yieldToHost();
        } catch (error) {
          if (obsolete()) return;
          if (error instanceof Cancelled && settingsChanged()) continue;
          if(!job.refresh){this.failedLoadData=job.data;this.dirty=false;}
          new Notice(error.message);throw error;
        }
        if (obsolete()) return;
        if (settingsChanged()) continue;
        if(job.session){
          const previous=this.session;
          await job.session.checkOpen();
          if(obsolete())return;
          if(settingsChanged())continue;
          if(previous){
            if(!previous.readOnly)job.session.queue.owners.set(file,job.session);
            previous.close();
          }
          this.bindStorageSession(job.session);this.lastSaveError=null;
          this.lastSavedData=job.raw??null;
          prepared.keepCamera=job.refresh;
          this.installViewData(this.lastSavedData,prepared);
          if(this.session.readOnly)new Notice(tr("Вторая вкладка открыта для чтения. Редактирование доступно в первой вкладке.", "This tab is read-only. You can edit the drawing in the first tab."));
        }else this.installViewData(job.data,prepared);
        return;
      }
    } catch(error){
      if(obsolete()&&job.session?.signal.aborted)return;
      if(job.refresh&&!obsolete()&&this.session!==job.session){
        this.documentLoaded=true;this.session.conflict=true;
        new Notice(tr("Не удалось открыть внешнюю версию. Локальный конспект доступен для экспорта. ", "Couldn’t open the newer version. You can still export your local copy. ")+error.message,12000);return;
      }
      if(!obsolete()&&job.session&&['LIMIT','WEB_LINKS'].includes(error.code)&&this.contentEl){
        this.failedLoadData='';this.documentLoaded=false;
        const controller=this.protectedController=new (this.contentEl.ownerDocument.defaultView.AbortController)();
        await require('./storage/protected-view').protectedView(this,file,controller.signal,error.code);return;
      }
      if(job.session&&!obsolete()){this.failedLoadData=job.raw??'';new Notice(error.message);}
      throw error;
    } finally {
      if(job.session&&this.session!==job.session)job.session.close();
      if (this.opening===job) this.opening=null;
    }
  }

  resetBackgroundEngine() {
    // Both ends of a versioned transport keep the preceding input alive.
    // A replacement document needs a new baseline even if IDs coincide.
    this.backgroundEngine?.close?.();this.backgroundEngine=null;
    this.backgroundUnavailable=false;this.backgroundRetryAt=0;
    this.fallbackProcessor=null;this.fallbackVersions=null;this.fallbackMatcher=null;
  }

  setViewData(data, clear) {
    if (this.closing) return;
    if(this.plugin.onboardingCoordinator?.defer(this,this.file,data))return;
    if(this.deferredEditor)this.mountEditor();
    if (clear && this.reading) {
      if (this.reading === this.opening && this.reading.file === this.file) this.reading.data=data;
      return;
    }
    this.installViewData(data);
  }

  installViewData(data, prepared) {
    this.opening=null;
    if (this.loadedFile !== this.file) {
      this.resetDocumentInput();
      this.cancelledErasePointer = null;
      this.eraseLowerKeyHeld = false;
    }
    this.smoothingPanel?.reset();
    if (this.drawing || this.toolHost?.busy) {
      return;
    }
    if (this.documentLoaded && this.lastSerializedData !== null && data === this.lastSerializedData && this.loadedFile === this.file) {
      if (this.serializedVersion === this.changeVersion) this.dirty = false;
      this.commentControl?.reset(); this.refreshCommentVisibility();
      return;
    }
    const resetZoom = !prepared?.keepCamera && (!this.documentLoaded || this.loadedFile !== this.file);
    if (this.loadedFile===this.file) this.resetDocumentInput();
    this.cancelQueuedSave();this.pauseRecognition();this.navigationSuspended=false;
    this.ellipseMotion.clear();
    this.diskRevision = null;
    if (resetZoom) this.setSketchMode(false);
    this.panContact = null; this.clearRecentPanInk();
    this.cancelPendingHighlight();
    this.colorPicker?.close(false);
    this.commentControl?.reset();
    this.tagPicker?.close();
    this.strokeLinks?.reset();
    this.colorFeedback.clear();
    this.toolHost?.deactivate();
    this.flashcards?.reset();
    this.cancelPreviewWork();
    this.embedPicker?.close(); this.reservePanel?.close(); this.markdownEmbeds?.reset();
    this.resetBackgroundEngine();
    this.highlightOwners = this.lastWritingTap = null;
    this.stopSmoothNavigation();
    this.stopPanInertia();
    this.alternativeButton.cancel();
    this.alternativeMenu?.reset();
    let info;
    try { info = prepared ? this.engine.installDocument(prepared.document) : this.engine.load(data);this.failedLoadData = null; }
    catch (error) { this.documentLoaded = false;this.updateHint();this.failedLoadData = data;this.dirty = false;new Notice(error.message);throw error; }
    this.inkPaints?.reset();
    this.symbolSuggestion?.reset();
    // Older loaded plugin versions may have saved these sheets without the
    // capture header. Preserve their existing raw ink when reopened as samples.
    if (this.file?.path?.startsWith("Образцы значков/")) this.engine.enableInkCapture();
    if (this.engine.hasContent()) this.engine.document.canvasModeStored = true;
    if (!this.engine.hasContent() && !info.canvasModeStored) this.engine.setCanvas({ mode: this.plugin?.settings?.newCanvasMode || "a4-grid" }, { initialized: false });
    this.layoutKey = null;
    this.chooserDismissed = this.engine.document.canvasModeStored;
    this.changeVersion += 1;
    this.lastTagWrite = null;
    this.lastSerializedData = data;
    this.loadedFile = this.file;
    this.resetDocumentZoom = resetZoom;
    this.documentLoaded = true;
    this.pendingCanvasHeight = info.canvasHeight || 0;
    this.dirty = false;
    if (!this.ready) {
      return;
    }
    this.applyLoadedDocument(prepared);
  }

  getViewData() {
    if (this.opening?.data!=null) return this.opening.session?this.opening.raw??'':this.opening.data;
    if (this.failedLoadData != null) return this.failedLoadData;
    this.flushPendingHighlight();
    const cached = this.preparedSerialized, height = this.canvasHeight();
    let serialized;
    if(cached && cached.document===this.engine.document && cached.version===this.changeVersion && cached.height===height)serialized=cached.data;
    else if(this.session?.format==='grph'){
      this.engine.setCanvasHeight(height);
      serialized=require('../engine/storage/primitives').stringify(this.engine.document.serializationData());
    }else serialized=this.engine.serialize(height);
    const data = this.toolHost?.stableData(serialized) || serialized;
    if (!FileView && this.savingDocument===this.engine.document && this.file && !this.toolHost?.defersDocumentWork && data===serialized) {
      this.lastTagWrite = this.plugin.tagIndex?.prepareWrite?.(this.file,data,this.engine.document,
        cached?.data===data ? cached.binary : null);
    }
    this.lastSerializedData = data;
    this.serializedVersion = this.changeVersion;
    return data;
  }

  resetDocumentInput() {
    this.inputDiagnostics?.stop(false);
    this.upperButton.reset();
    this.inputRouter.reset();
    this.lowerKeyHeld=this.eraseLowerKeyHeld=false;
    this.nativeBarrel=this.lastPenSample=this.panContact=null;
    this.resetLowerTaps();this.alternativeButton.cancel();
    this.stopPanning(false);this.navigationSuspended=false;
    if (this.drawing) this.abortActiveStroke();
    this.toolHost?.cancelGesture();
  }

  clear() {
    this.plugin.onboardingCoordinator?.detach(this);
    this.fundingWidget?.clear();
    this.foundersLayer?.clear();
    this.quickSetup?.close();this.quickButton?.destroy();
    if(this.deferredEditor)return;
    this.resetDocumentInput();
    this.inkTiles?.reset(false);
    this.viewportScheduler?.cancelWindowWork();
    this.cameraState=null;this.cameraStamp=undefined;
    this.cancelQueuedSave();
    this.ellipseMotion.clear();
    this.opening?.session?.close();
    this.opening = null;
    this.diskRevision = null;
    this.releaseCameraLayer();
    this.lastTagWrite = null;
    this.cancelledErasePointer = null;
    this.eraseLowerKeyHeld = false;
    this.setSketchMode(false);
    this.upperButton.reset();
    this.cancelPendingHighlight();
    this.smoothingPanel?.reset();
    this.commentControl?.reset();
    this.calloutLayer?.remove(); this.calloutLayer = null; this.commentCallouts = null;
    for (const layer of this.tagBackdropVariants?.values() || []) layer?.remove();
    this.tagBackdrops?.remove(); this.tagBackdrops = this.tagBackdropVariants = null;
    this.embedPicker?.close(); this.reservePanel?.close(); this.markdownEmbeds?.reset();
    this.colorPicker?.close(false);
    this.flashcards?.reset();
    this.tagPicker?.close();
    this.strokeLinks?.reset();
    this.colorFeedback.clear();
    this.alternativeMenu?.reset();
    this.symbolSuggestion?.reset();
    this.toolHost?.deactivate();
    this.pauseRecognition();
    this.abortActiveStroke();
    if (this.debugGroup) emptyElement(this.debugGroup);
    if (this.nodeGroup) emptyElement(this.nodeGroup);
    if (this.wetGroup) emptyElement(this.wetGroup);
    if (this.activeGroup) emptyElement(this.activeGroup);
    if (this.penGroup) emptyElement(this.penGroup);
    this.highlightRenderer?.clear();
    this.renderedNodes.clear();
    this.pathCache.clear();this.strokePaths.clear();this.inkPaints?.reset();
    this.viewportScheduler = this.nodeViewport = this.wetRefs = null;
    this.warmWindow = this.debugWindow = null;
    this.wetRendered.clear();
    this.wetCommentBatches = this.wetCommentEntries = null;
  }

  resetPressState({ preservePiePresentation = false } = {}) {
    const hadHighlight = Boolean(this.activeHighlight);
    this.markdownEmbeds?.cancelTap();
    this.flashcards?.cancelContact();
    if(this.strokeLinks)this.strokeLinks.contact=null;
    this.clearErasePreview();
    if (this.activeRenderFrame !== null) this.cancelRenderFrame(this.activeRenderFrame);
    this.activeRenderFrame = null;
    this.drawing = false;
    this.pressMode = null;
    this.activePoints = null;
    this.preparedInk = null;
    this.activeInkPath = null;
    this.activeOutline = null;
    this.activeDynamics = null;
    this.activeInk = null;
    this.activeHighlight = null;
    this.inkPressure?.seal();
    this.activeSmoothing = null;
    this.activeErasePoints = null;
    if (this.activePath && this.activePath.parentNode) {
      this.activePath.parentNode.removeChild(this.activePath);
    }
    this.activePath = null;
    this.activeEraseState = null;

    if (this.activePointerId !== null && this.svg && this.svg.hasPointerCapture(this.activePointerId)) {
      try {
        this.svg.releasePointerCapture(this.activePointerId);
      } catch (error) {
        console.error("Graphite Files: failed to release pointer capture", error);
      }
    }
    this.activePointerId = null;
    this.activePointerSample = null;
    if (this.svg) {
      this.svg.classList.remove("is-drawing");
      if (!preservePiePresentation) this.svg.classList.remove("is-pie");
    }
    if (!preservePiePresentation) {
      this.scrollEl?.classList.remove("is-pie");
      this.canvasCursor?.setSuspended(false);
    }
    if (hadHighlight) this.syncHighlights();
    this.engine.endRecognitionBatch();
  }

  abortActiveStroke() {
    this.inputRouter.endTip(this.activePointerId);
    this.panContact = null; this.clearRecentPanInk();
    this.flashcards?.cancelContact();
    if(this.strokeLinks){this.strokeLinks.contact=null;this.strokeLinks.clearPending();this.strokeLinks.hideHover();}
    this.stopSmoothNavigation();
    this.alternativeButton.cancel();
    this.alternativeMenu?.close();
    this.toolHost?.cancelGesture();
    this.stopPanInertia();
    this.stopPanning(false);
    this.pieMenu?.cancel();
    this.resetPressState();
    if (this.pendingCommentVisibility) this.refreshCommentVisibility();
  }
}

function obsidianLanguage() {
  let code;
  try { code = getObsidianLanguage?.(); } catch {}
  // Before Obsidian 1.8.7 the app exposes its locale through the renderer.
  if (!code) {
    try { code = globalThis.localStorage?.getItem('language'); } catch {}
    code ||= globalThis.document?.documentElement?.lang;
  }
  return typeof code === 'string' && /^ru(?:[-_][a-z0-9]{2,8})*$/i.test(code.trim()) ? 'ru' : 'en';
}

module.exports = class GraphiteFilesPlugin extends Plugin {
  async onload() {
    const defaultLanguage = obsidianLanguage();
    setLanguage(defaultLanguage);
    this.apiVersion=apiVersion;
    this.colorEditorMode = "theme";
    this.alternativeActions = createAlternativeActionRegistry();
    this.settingsInputGates = new Set();
    const directory = this.manifest?.dir || (this.manifest?.id ? `${this.app.vault.configDir || ".obsidian"}/plugins/${this.manifest.id}` : "");
    const adapter = this.app.vault.adapter;
    let saved, penFile;
    try {
      if (directory && adapter?.read && adapter.process && adapter.exists) {
        penFile = new (require('./settings/pen-file').PenFile)(adapter, normalizePath(`${directory}/data.json`));
      }
      saved = penFile && await adapter.exists(penFile.path) ? await penFile.load() : await this.loadData();
    }
    catch (error) { this.settingsLoadError = error; saved={onboardingState:'completed'}; }
    this.settingsStore = new SettingsStore({initial:saved,penFile,defaultLanguage,
      read:() => this.loadData(),write:data => this.saveData(data),deviceStorage:createDeviceStorage(this.app),
      onChange:(settings,store,paths) => applySettings(this,settings,paths)});
    if (this.settingsLoadError) { this.settingsStore.readOnly = true; this.settingsStore.error = this.settingsLoadError; this.settingsStore.status = "error"; }
    this.settings = this.debugSettings = this.settingsStore.confirmed;
    setLanguage(this.settings.language);
    this.symbolSettings = this.settings.symbols;
    this.penSettings = this.confirmedPenSettings = this.settings.penSettings;
    this.penSettingsRevision = 0;
    this.commentPreferences = new CommentPreferences(this, this.settings.commentVisibility);
    if (this.app.vault.on) {
      this.registerEvent(this.app.vault.on("rename", (file, oldPath) => this.commentPreferences.rename(oldPath, file.path)));
      this.registerEvent(this.app.vault.on("delete", file => this.commentPreferences.remove(file.path)));
    }
    let externalTemplates;
    if (directory && adapter?.read) {
      const file = normalizePath(`${directory}/default_templates.json`);
      try {
        if (!adapter.exists || await adapter.exists(file)) {
          externalTemplates = importSamples(await adapter.read(file), "default");
        }
      } catch (error) { console.error("Graphite: failed to load default templates", error); new Notice(tr("Не удалось загрузить default_templates.json; используются встроенные эталоны.", "Couldn’t load default_templates.json. Using the built-in symbol templates instead.")); }
    }
    // Bun bundles the JSON for three-file installs. A valid recorder export,
    // including an intentionally empty one, replaces only the default library.
    this.defaultSymbolTemplates = externalTemplates ?? importSamples(JSON.stringify(require("../default_templates.json")), "default");
    await this.settingsStore.initialize();
    this.tutorialFiles=new (require('./onboarding/tutorial-files').TutorialFiles)(this);
    this.funding = new Resource('funding', require('../resources/data/funding.json'), readFunding, {app:this.app});
    this.funding.setEnabled(this.settings.onlineContentEnabled);
    this.startFounders();
    const ui={Setting,setIcon,screen:(view,coordinator,owner)=>require('./onboarding/screen').mountScreen(view,coordinator,owner)};
    this.onboardingCoordinator=new (require('./onboarding/coordinator').OnboardingCoordinator)(this,ui);
    await this.onboardingCoordinator.initialize();
    this.news = new Resource('news', require('../resources/data/news.json'), readNews, {app:this.app});
    this.news.subscribe(() => {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) leaf.view?.refreshSplashCatalog?.();
    });
    this.news.setEnabled(this.settings.onlineContentEnabled);
    this.registerEvent(this.app.workspace.on('layout-change',()=>this.onboardingCoordinator.syncWindows()));
    this.migration=new (require('./storage/migration').Migration)(this);
    if(FileView&&typeof window!=='undefined'&&window.Worker){
      const {StorageCodec}=require('./storage/codec');
      this.storageCodec=this.migration.queue.codec=new StorageCodec(()=>require('../engine/background').createWorker(
        require('path').join(this.getPluginDirectory(),'engine-worker.js')));
      this.storageCapabilities=Promise.all([require('../engine/storage/jobs').probe().then(()=>true,()=>false),this.storageCodec.probe()]);
    }
    if(this.app.vault.adapter?.list)this.app.workspace.onLayoutReady?.(()=>{
      void this.migration.history.reconcile().then(pending=>{
        if(this.settings.showRecoveryNotice && pending.length && !this.unloading)
          new Notice(tr("Graphite · Копий для проверки — {0}. Откройте «Хранение и перенос» → «Восстановление».", "Graphite · {0} {0:backup needs|backups need} your attention. Go to Storage & transfer → Recovery.", pending.length),12000);
      }).catch(error=>console.warn('Graphite: recovery',error));
    });
    this.registerView(VIEW_TYPE, (leaf) => new GraphiteView(leaf, this));
    this.registerExtensions(EXTENSIONS, VIEW_TYPE);
    if (this.app.vault.getFiles && this.app.metadataCache) {
      this.graphCompatibility = new GraphCompatibility(this.app).start();
      const adapter = this.app.vault.adapter;
      // Custom adapters may transform their bytes. Only Obsidian's built-in
      // desktop adapter exposes the same bytes through the local filesystem.
      const local = typeof FileSystemAdapter === 'function' && adapter?.constructor === FileSystemAdapter
        ? { adapter, fs: require('fs').promises, createWorker:()=>require('../engine/background').createWorker(
          require('path').join(this.getPluginDirectory(),'engine-worker.js')) } : null;
      this.migration.queue.local=local;
      this.tagIndex = new VaultTagIndex(this.app, (file, entry) => {
        this.tagBridge?.changed(file, entry); this.referenceUpdater?.changed(file, entry); this.graphAdapter?.refresh();this.backlinksAdapter?.refresh();
      }, local);
      this.tagBridge = new NativeTagBridge(this.app, this.tagIndex);
      this.tagBridge.start();
      this.referenceUpdater = new ReferenceUpdater(this.app, this.tagIndex, () => this.app.workspace.getLeavesOfType(VIEW_TYPE).map(leaf => leaf.view));
      this.referenceUpdater.start();
      await this.tagIndex.start();
      this.graphAdapter = new NativeGraphAdapter(this.app, this.tagIndex, this.tagBridge).start();
      this.backlinksAdapter = new BacklinksAdapter(this.app, this.tagIndex, this.commentPreferences, () => this.settings.appearance?.baseInk).start();
    }
    this.settingsTab=new GraphiteSettingsTab(this.app, this);
    this.addSettingTab(this.settingsTab);
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      menu.addItem((item) => item.setTitle(tr("Создать файл Graphite", "New Graphite file")).setIcon("pencil")
        .onClick(() => this.createGraphiteFile(file)));
    }));
    this.registerCommands();
    this.app.workspace.onLayoutReady?.(() => {});
  }

  startFounders() {
    const {readFounders,founderStrokes}=require('./content/founders');
    this.founders=new Resource('founders',require('../resources/data/founders.json'),readFounders,{app:this.app,validate:founderStrokes});
    this.founders.setEnabled(this.settings.onlineContentEnabled);
  }

  registerCommands() {
    // Keep Obsidian's original command objects, IDs, hotkeys and name prefix.
    const commands = new Map();
    const register = command => {
      // Hosts may namespace the ID in place when registering the command.
      const { id, name } = command;
      const registered = this.addCommand(command) || command;
      const prefix = registered.name.endsWith(name) ? registered.name.slice(0,-name.length) : '';
      commands.set(id,{registered,prefix});
    };
    this.defineCommands(register);
    this.refreshCommandNames = () => this.defineCommands(({id,name}) => {
      const {registered,prefix} = commands.get(id);
      registered.name=prefix+name;
    });
  }

  defineCommands(register) {
    for(const [action,name] of [['file',tr("Проверка и экспорт конспекта в JSON", "Check drawing and export to JSON")],['import',tr("Импортировать JSON", "Import JSON")],['convert',tr("Изменить формат конспекта", "Change drawing format")],['batch',tr("Перенос и экспорт папки или хранилища", "Convert or export a folder or vault")],['recovery',tr("Восстановить резервную копию", "Restore a backup")]]){
      register({id:`storage-${action}`,name,callback:()=>this.openSettings('storage',{storageAction:action})});
    }
    for (const [id, name, debug] of [
      ["calibrate-symbols", tr("Калибровка символов", "Calibrate symbols"), false],
      ["record-default-symbols", tr("Отладка: записать встроенную базу символов", "Debug: Record the built-in symbol library"), true]
    ]) register({ id, name, checkCallback: checking => {
      if (!this.symbolSettings.enabled) return false;
      if (!checking) void this.openSymbolRecorder({ debug });
      return true;
    } });
    register({
      id: "pie-menu-settings", name: tr("Настройки pie-menu", "Pie menu settings"),
      callback: () => this.openPieSettings()
    });
    register({ id: "content-reserves", name: tr("Резервы рисунка", "Saved drawing content"), checkCallback: checking => {
      const view = this.getActiveGraphiteView(); if (!view?.ready) return false;
      if (!checking) view.reservePanel?.open(); return true;
    } });
    register({ id: "toggle-sketch-mode", name: tr("Переключить режим эскиза", "Toggle sketch mode"), checkCallback: checking => {
      const view = this.getActiveGraphiteView();
      if (!view?.canToggleSketch()) return false;
      if (!checking) view.setSketchMode(!view.sketchMode);
      return true;
    } });
    for (const tool of TOOL_DEFINITIONS) register({
      id: `tool-${tool.id}`, name: tool.title, icon: tool.icon,
      checkCallback: checking => {
        const view = this.getActiveGraphiteView();
        if (!view?.ready || view.engine.document.captureInk) return false;
        if (!checking) view.activateTool(tool.id);
        return true;
      }
    });
    register({
      id: "tool-ink", name: tr("Вернуться к письму", "Back to writing"),
      checkCallback: checking => {
        const view = this.getActiveGraphiteView();
        if (!view?.toolHost?.mode) return false;
        if (!checking) view.toolHost.deactivate();
        return true;
      }
    });
    this.inputDiagnosticCommand = (detailed=false) => {
        const view = this.getActiveGraphiteView();
        if (!view) { new Notice(tr("Откройте файл .gph или .graphite.", "Open a .gph or .graphite file first.")); return; }
        if (view.inputDiagnostics) { view.inputDiagnostics.stop(); return; }
        view.inputDiagnostics = captureInputDiagnostics(view, (report) => {
          view.inputDiagnostics = null;
          if (report) new InputDiagnosticsModal(this.app, report).open();
        },{detailed});
        new Notice(detailed ? tr("Запись ввода: повторите жест на холсте. Отчёт откроется через 15 секунд.", "Recording input. Repeat the gesture on the canvas. Your report will open in 15 seconds.") : tr("Диагностика пера: нажмите кнопки в воздухе, затем коснитесь холста и проведите линию. Отчёт откроется через 15 секунд.", "Pen diagnostics: Press the buttons while hovering, then touch the canvas and draw a line. Your report will open in 15 seconds."));
      };
    register({
      id: "diagnose-pen-input", name: tr("Отладка: диагностика кнопки пера (15 секунд)", "Debug: Test pen buttons (15 seconds)"),
      callback: () => this.inputDiagnosticCommand()
    });
    register({ id:'trace-input',name:tr("Отладка: подробная трассировка ввода (15 секунд)", "Debug: Record a detailed input trace (15 seconds)"),callback:()=>this.inputDiagnosticCommand(true) });
    register({
      id: "restore-symbol-ink", name: tr("Вернуть исходную рукопись символов", "Restore handwritten symbols"),
      callback: async () => {
        const view = this.getActiveGraphiteView();
        if (!view) return;
        view.abortActiveStroke(); view.pauseRecognition();
        const count = view.engine.restoreSymbols();
        if (count) { view.renderAll(); view.markDirty(); await view.saveNow(); }
        new Notice(tr("Восстановлено символов: {0}", "Restored {0} handwritten {0:symbol|symbols}", count));
      }
    });
    register({
      id: "recognize-arrows",
      name: tr("Распознать стрелки на текущем холсте", "Recognize arrows on this canvas"),
      callback: () => {
        const view = this.getActiveGraphiteView();
        if (view) return view.reprocessArrows();
        new Notice(tr("Откройте файл .gph или .graphite.", "Open a .gph or .graphite file first."));
      }
    });
  }

  getActiveGraphiteView() {
    const view=this.app.workspace.getActiveViewOfType(GraphiteView);
    return view?.documentLoaded === false || view?.session?.readOnly || view?.storageBusy || view?.setupScreen || view?.tutorialOffer || view?.quickSetup ? null : view;
  }

  needsSymbolCalibration() { return this.symbolSettings?.enabled !== false && missingCalibration(this.symbolSettings).length > 0; }

  runtimeSymbolSettings() {
    const settings = this.symbolSettings;
    if (!settings) return undefined;
    // The store owns immutable calibration samples. Share them across views
    // instead of cloning every point when opening even a blank drawing.
    return require('../engine/immutable-settings').freezeSettings({ version:settings.version, enabled: settings.enabled && !this.needsSymbolCalibration(), mode: settings.mode,
      sensitivity:settings.sensitivity, packs: settings.packs,
      disabledCategories:settings.disabledCategories, disabledSymbols:settings.disabledSymbols,
      gestureMode: settings.gestureMode, standaloneBullets: settings.standaloneBullets,
      greek: settings.greek, samples: settings.samples, defaultTemplates: this.defaultSymbolTemplates });
  }

  openSymbolRecorder(options = {}) {
    return this.openSettings("calibration",{...options,fromCalibrationCommand:true});
  }

  openPieSettings() {
    return this.openSettings("pie");
  }

  async focusSettingsWindow(doc) {
    const win = doc?.defaultView;
    if (!win || win.closed) return false;
    const ownsModal = () => !globalThis.activeWindow || globalThis.activeWindow.document === doc;
    if (ownsModal()) return true;
    // Modal.open uses the host's activeWindow, not the active workspace leaf.
    // DOM focus alone does not focus a separate Electron BrowserWindow.
    return new Promise(resolve => {
      const finish = () => { win.clearTimeout(timer); win.removeEventListener("focus",finish); resolve(ownsModal()); };
      const timer = win.setTimeout(finish,1000);
      win.addEventListener("focus",finish);
      win.focus();
      if (!ownsModal()) {
        try {
          const nativeWindow = win.require?.("@electron/remote").getCurrentWindow();
          if (nativeWindow?.isMinimized()) nativeWindow.restore();
          // Electron can retain native focus while the renderer still names
          // another window. Renew the real focus event in that stale state.
          if (nativeWindow?.isFocused()) nativeWindow.blur();
          nativeWindow?.focus();
          nativeWindow?.webContents?.focus();
        } catch { /* Use the normal focus event, or leave the launcher retryable. */ }
      }
      if (ownsModal()) finish();
    });
  }

  async openSettings(category = "controls",options = {}) {
    const storageAction=category==='storage'?options.storageAction:undefined;
    if (this.settingsModal) {
      const modal=this.settingsModal;
      modal.selectCategory(category);
      if(storageAction&&!modal.prompt)modal.storagePanel?.show(storageAction);
      await this.focusSettingsWindow(modal.ownerDoc);return;
    }
    if (this.settingsOpening) { Object.assign(this.settingsOpening,{category,storageAction});return; }
    const request = this.settingsOpening = {category,storageAction};
    const workspace = this.app.workspace, views = () => workspace.getLeavesOfType(VIEW_TYPE).map(leaf => leaf.view);
    const target = () => {
      const leaf = options.mainWindow ? workspace.getMostRecentLeaf?.(workspace.rootSplit) : options.targetView?.leaf || workspace.activeLeaf;
      const doc = (options.mainWindow ? workspace.rootSplit?.doc : null) || leaf?.view?.containerEl?.ownerDocument || this.getActiveGraphiteView()?.svg?.ownerDocument || globalThis.document;
      const view = options.targetView || views().find(view => view === leaf?.view) || this.getActiveGraphiteView();
      return {doc,view:view?.svg?.ownerDocument === doc && view?.documentLoaded!==false && !view?.setupScreen && !view?.tutorialOffer && !view?.quickSetup ? view : null};
    };
    const busy = doc => views().some(view => view?.svg?.ownerDocument === doc && (view.settingsContactBusy?.() || view.drawing || view.panState));
    try{
      for(;;){
        const {doc} = target(), win = doc?.defaultView || globalThis;
        if(this.unloading || options.targetView?.closing || win.closed)return;
        if(busy(doc)){await new Promise(resolve=>win.setTimeout(resolve,40));continue;}
        try { await this.settingsStore.reload(); } catch { /* The modal exposes the read-only failure. */ }
        if(doc!==target().doc || busy(doc))continue;
        const focused = await this.focusSettingsWindow(doc);
        if(this.unloading || options.targetView?.closing || win.closed)return;
        if (!focused) { new Notice(tr("Не удалось открыть настройки Graphite в окне Obsidian. Повторите открытие.", "Couldn’t open Graphite settings in this Obsidian window. Please try again.")); return; }
        if(doc!==target().doc || globalThis.activeWindow && globalThis.activeWindow.document!==doc || busy(doc))continue;
        break;
      }
      if(this.unloading)return;
      if (request.category === "calibration" && options.fromCalibrationCommand && !options.debug &&
          !this.settingsStore.readOnly && !this.symbolSettings.samples.length && this.needsSymbolCalibration()) {
        const { SymbolRecorderModal } = require("./symbol-recorder");
        this.symbolRecorder ??= new SymbolRecorderModal(this.app,this,{initialCalibration:true,setIcon});
        this.symbolRecorder.open();
        return;
      }
      const SettingsModal = require("./settings/modal").createSettingsModal(Modal,Setting,setIcon,Scope);
      this.settingsModal = new SettingsModal(this.app,this,request.category,{...options,storageAction:request.storageAction,targetView:target().view});
      this.settingsModal.open();
    }finally{if(this.settingsOpening===request)this.settingsOpening=null;}
  }

  async onExternalSettingsChange() {
    try { await this.settingsStore?.reload(); } catch (error) { console.error("Graphite: external settings could not be loaded",error); }
  }

  isWindowsNativeAvailable() {
    return Boolean(Platform?.isDesktopApp && Platform?.isWin && !Platform?.isMobileApp &&
      !Platform?.isIosApp && !Platform?.isAndroidApp);
  }

  refreshBeginnerHints(doc) {
    for (const { view } of this.app.workspace.getLeavesOfType('graphite-canvas')) {
      if (view?.svg?.ownerDocument === doc) view.beginnerHint?.invalidate();
    }
  }

  getPenPressureSource(diagnostics=false) {
    // Merely opening a view, settings or the Pie test surface must never start
    // the PowerShell/C# helper. It is both platform-gated and opt-in.
    if (!(this.settings?.pressureSource === "native" || (diagnostics === true && this.settings?.input?.nativeDiagnostics)) || !this.isWindowsNativeAvailable()) return null;
    if (this.penPressureSource === undefined) {
      this.penPressureSource = createPenPressureSource(Platform);
      if (this.penPressureSource) this.register?.(() => this.penPressureSource.close());
    }
    return this.penPressureSource;
  }

  updatePieSettings(partial) {
    return this.updateSettings(Object.fromEntries(Object.entries(partial).map(([key,value]) => [`pieMenu.${key}`,value])));
  }

  async updateSymbolSettings(partial) {
    return this.updateSettings(Object.fromEntries(Object.entries(partial).map(([key,value]) => [`symbols.${key}`,value])));
  }

  persistSettings(penOverride) {
    return this.updateSettings({commentVisibility:{...this.commentPreferences?.values},...(penOverride ? {penSettings:penOverride} : {})});
  }

  updateSettings(patch, options) { return this.settingsSave = this.settingsStore.update(patch,options); }

  refreshPenSettings() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) leaf.view?.refreshPenSettings?.();
    this.pieSettingsModal?.refreshPenSettings?.();
    this.settingsModal?.refreshPenSettings?.();
  }

  showPenSaveStatus(message) {
    this.penSaveMessage = message;
    for (const {view} of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (view?.penSaveStatus) view.penSaveStatus.textContent = message;
    }
  }

  async updatePenSettings(partial) {
    const current = this.settingsStore?.value.penSettings || this.penSettings;
    const next = normalizePenSettings({ ...current, ...partial });
    if (samePenSettings(next, current)) return false;
    const save = this.updateSettings(Object.fromEntries(Object.entries(partial).map(([key,value]) => [`penSettings.${key}`,value])));
    this.lastPenSave = save;
    this.penSaveTimer ??= setTimeout(() => {
      if (!this.unloading) this.showPenSaveStatus(tr("Сохраняем настройки пера…", "Saving pen settings…"));
    }, 300);
    try { await save; return true; }
    finally {
      if (this.lastPenSave === save) {
        this.lastPenSave = null;
        clearTimeout(this.penSaveTimer); this.penSaveTimer = null;
        if (this.penSaveMessage && !this.unloading) this.showPenSaveStatus('');
      }
    }
  }

  async createGraphiteFile(context) {
    const folder = context instanceof TFolder ? context : context?.parent || this.app.vault.getRoot();
    const prefix = folder.path && folder.path !== "/" ? `${folder.path}/` : "";
    let suffix = 0, path;
    do {
      path = normalizePath(tr("{0}Без названия{1}.graphite", "{0}Untitled{1}.graphite", prefix, suffix ? ` ${suffix}` : ""));
      suffix += 1;
    } while (this.app.vault.getAbstractFileByPath(path));
    try {
      const engine = new GraphiteEngine(this.debugSettings);
      engine.setCanvas({ mode: this.settings.newCanvasMode }, { initialized: false });
      const format = this.settings.newDocumentFormat ?? FACTORY_DEFAULTS.newDocumentFormat;
      const file = format==='grph'||format==='compact'
        ? await require('./storage/migration').createCopy(this.app.vault,path,(await require('./storage/session').image(engine.serialize(),format)).bytes)
        : await this.app.vault.create(path, engine.serialize());
      await this.app.workspace.getLeaf(false).openFile(file);
      return file;
    } catch (error) {
      console.error("Graphite Files: failed to create drawing", error);
      new Notice(error.code==='UNSUPPORTED'
        ? tr("GRPH недоступен на этом устройстве. В разделе «Хранение и перенос» выберите «Полный JSON».", "GRPH isn’t available on this device. Go to Storage & transfer and select Full JSON.")
        : tr("Не удалось создать файл Graphite", "Couldn’t create the Graphite file"));
      return null;
    }
  }

  getPluginDirectory() {
    const adapter = this.app.vault.adapter;
    let dir = this.manifest && this.manifest.dir ? this.manifest.dir : "";
    if (!dir && this.manifest && this.manifest.id) {
      const configDir = this.app.vault.configDir || ".obsidian";
      dir = `${configDir}/plugins/${this.manifest.id}`;
    }
    if (!dir) {
      return "";
    }
    if (adapter && typeof adapter.getFullPath === "function") {
      try {
        const nodePath = require("path");
        if (nodePath.isAbsolute(dir)) {
          return dir;
        }
      } catch (error) {
        return dir;
      }
      return adapter.getFullPath(dir);
    }
    if (adapter && typeof adapter.basePath === "string") {
      try {
        return require("path").join(adapter.basePath, dir);
      } catch (error) {
        return `${adapter.basePath}/${dir}`;
      }
    }
    return dir;
  }

  setDebugSettings(partial) {
    return this.updateSettings(partial).catch(error => { console.error("Graphite settings save failed",error); new Notice(tr("Не удалось сохранить настройки Graphite", "Couldn’t save Graphite settings")); });
  }

  onunload() {
    clearTimeout(this.penSaveTimer); this.penSaveTimer = null;
    if (this.penSaveMessage) this.showPenSaveStatus('');
    this.splashReleaseModal?.forceClose({ restoreFocus: false });
    this.unloading = true; this.settingsModal?.forceClose();
    this.funding?.close();
    this.news?.close();
    this.founders?.close();
    this.onboardingCoordinator?.destroy();
    for(const {view} of this.app.workspace.getLeavesOfType(VIEW_TYPE)){view?.quickSetup?.close();view?.quickButton?.destroy();}
    // Native ownership must end even if another component's cleanup throws.
    if(this.migration){this.migration.queue.codec=null;this.migration.queue.local=null;}
    for (const key of ["storageCodec", "penPressureSource", "graphCompatibility", "backlinksAdapter", "graphAdapter",
      "referenceUpdater", "tagIndex", "tagBridge", "symbolRecorder", "pieSettingsModal"]) {
      try { this[key]?.close(); }
      catch (error) { console.error(`Graphite Files: failed to close ${key}`, error); }
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) leaf.view?.smoothingPanel?.reset();
    if (this.debugApplyTimer) {
      clearTimeout(this.debugApplyTimer);
      this.debugApplyTimer = null;
    }
  }
};


