const { Modal, Plugin, TextFileView, Notice, TFolder, normalizePath } = require("obsidian");
const { GraphiteEngine } = require("../engine/index.js");
const { BackgroundEngine } = require("../engine/background.js");
const { bboxCenter, mergeCellRuns, pairsToCellSet } = require("../engine/geometry");
const { InkPath, strokePathData } = require("./stroke-path");
const { SymbolRecorderModal } = require("./symbol-recorder");
const { normalizeSymbolSettings, missingCalibration, importSamples } = require("../engine/symbol-templates");
const { DEFAULT_DEBUG_SETTINGS, GraphiteDebugSettingsTab } = require("../src/legacy-settings.js");
const {
  isAvailable: isRecognitionAvailable,
  recognizeNode
} = require("./recognition/index.js");

const VIEW_TYPE = "graphite-canvas";
const EXTENSIONS = ["gph", "graphite"];
const SVG_NS = "http://www.w3.org/2000/svg";
const SAVE_DELAY_MS = 10000;
const VDB_PREVIEW_DELAY_MS = 1500;
const PRIMITIVE_PREVIEW_DELAY_MS = 650;
const TIMER_RADIUS = 20;
const TIMER_CIRCUMFERENCE = 2 * Math.PI * TIMER_RADIUS;
const MIN_SURFACE_HEIGHT = 2400;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.2;
const NODE_COLORS = ["#5b8def", "#e07a5f", "#3aa675", "#9b7ede", "#d9a441", "#4aa3c2"];
const RECOGNITION_ENABLED = false;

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

class RecognitionModal extends Modal {
  constructor(app, items, onApply) {
    super(app);
    this.items = Array.isArray(items) ? items : [];
    this.onApply = onApply;
    this.textareas = new Map();
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "Распознавание рукописи" });
    contentEl.createEl("p", {
      cls: "graphite-recognition-hint",
      text: "Проверьте текст. Штрихи останутся в файле и их можно будет вернуть."
    });

    for (const item of this.items) {
      const block = contentEl.createDiv({ cls: "graphite-recognition-item" });
      block.createDiv({
        cls: "graphite-recognition-meta",
        text: `${item.language || "auto"} · ${String(item.nodeId || "").slice(0, 20)}`
      });
      const textarea = block.createEl("textarea", {
        cls: "graphite-recognition-text"
      });
      textarea.value = item.text || "";
      textarea.rows = Math.max(2, (item.text || "").split(/\r?\n/).length + 1);
      textarea.spellcheck = false;
      this.textareas.set(item.nodeId, textarea);

      const candidates = Array.isArray(item.candidates)
        ? Array.from(new Set(item.candidates.filter(Boolean))).slice(0, 6)
        : [];
      if (candidates.length > 0) {
        const chips = block.createDiv({ cls: "graphite-recognition-candidates" });
        for (const candidate of candidates) {
          const chip = chips.createEl("button", {
            cls: "graphite-recognition-candidate",
            text: candidate
          });
          chip.addEventListener("click", () => {
            textarea.value = candidate;
            textarea.focus();
          });
        }
      }
    }

    const actions = contentEl.createDiv({ cls: "graphite-recognition-actions" });
    const apply = actions.createEl("button", {
      cls: "mod-cta",
      text: "Заменить штрихи текстом"
    });
    apply.addEventListener("click", () => {
      const edited = [];
      for (const item of this.items) {
        const textarea = this.textareas.get(item.nodeId);
        const text = textarea ? textarea.value.trim() : "";
        if (text) {
          edited.push({ ...item, text });
        }
      }
      this.close();
      if (edited.length > 0) {
        this.onApply(edited);
      }
    });
    const cancel = actions.createEl("button", { text: "Оставить рукопись" });
    cancel.addEventListener("click", () => this.close());
  }

  onClose() {
    this.contentEl.empty();
  }
}

class GraphiteView extends TextFileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    const settings = plugin && plugin.debugSettings ? plugin.debugSettings : {};
    this.settingsCellSize = settings.cellSize;
    this.engine = new GraphiteEngine({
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
      arrowGestures: settings.arrowGestures,
      deferPrimitives: true,
      symbols: plugin?.runtimeSymbolSettings?.()
    });
    this.engine.setCanvas({ mode: "a4-grid" });
    this.canvasOrigin = { x: 0, y: 0 };
    this.surfaceWidth = 0;
    this.zoom = 1;
    this.layoutKey = null;
    this.ready = false;
    this.drawing = false;
    this.activePoints = null;
    this.activePath = null;
    this.activePointerId = null;
    this.surfaceHeight = MIN_SURFACE_HEIGHT;
    this.pendingCanvasHeight = 0;
    this.lastSerializedData = null;
    this.dirty = false;
    this.changeVersion = 0;
    this.savePromise = null;
    this.previewJob = null;
    this.timerFrame = null;
    this.saveTimeout = null;
    this.hideTimeout = null;
    this.vdbPreviewTimeout = null;
    this.primitivePreviewTimeout = null;
    this.timerDeadline = 0;
    this.timerDone = false;
    this.strokePaths = new Map();
    this.pathCache = new Map();
    this.wetRendered = new Map();
    this.activeRenderFrame = null;
    this.wetPreviewFrame = null;
    this.erasePreviewFrame = null;
    this.erasePreviewIds = new Set();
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

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.classList.add("graphite-view-content");

    this.scrollEl = this.contentEl.createDiv({ cls: "graphite-scroll" });
    this.surfaceEl = this.scrollEl.createDiv({ cls: "graphite-surface" });
    this.marginEl = this.surfaceEl.createDiv({ cls: "graphite-paper-margin" });
    this.marginEl.setAttribute("aria-hidden", "true");

    this.svg = createSvgElement("svg", { class: "graphite-svg" });
    this.debugGroup = createSvgElement("g", { class: "graphite-debug-group" });
    this.nodeGroup = createSvgElement("g", { class: "graphite-node-group" });
    this.wetGroup = createSvgElement("g", { class: "graphite-wet-group" });
    this.activeGroup = createSvgElement("g", { class: "graphite-active-group" });
    this.svg.appendChild(this.debugGroup);
    this.svg.appendChild(this.nodeGroup);
    this.svg.appendChild(this.wetGroup);
    this.svg.appendChild(this.activeGroup);
    this.surfaceEl.appendChild(this.svg);

    this.buildCanvasChooser();

    this.buildTimer();
    this.zoomEl = this.contentEl.createEl("button", { cls: "graphite-zoom", text: "100%" });
    this.zoomEl.setAttribute("title", "Масштаб: Ctrl + колесо или Ctrl + +/−. Нажмите для 100% (Ctrl + 0).");
    this.zoomEl.setAttribute("aria-label", "Масштаб 100%. Вернуть 100%.");
    this.registerDomEvent(this.zoomEl, "click", () => this.setZoom(1));

    this.setSurfaceHeight(Math.max(MIN_SURFACE_HEIGHT, Math.round(window.innerHeight * 2.5)));

    this.registerDomEvent(this.scrollEl, "scroll", () => this.maybeGrow());
    this.registerDomEvent(this.scrollEl, "wheel", (event) => this.onWheel(event), { passive: false, capture: true });
    this.registerDomEvent(this.svg, "pointerdown", (event) => this.onPointerDown(event));
    this.registerDomEvent(this.svg, "pointermove", (event) => this.onPointerMove(event));
    this.registerDomEvent(this.svg, "pointerup", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "pointercancel", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "lostpointercapture", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "dragstart", (event) => event.preventDefault());
    this.registerDomEvent(window, "keydown", (event) => this.onKeyDown(event), { capture: true });

    this.ready = true;
    this.applyLoadedDocument();
  }

  async onClose() {
    this.abortActiveStroke();
    this.cancelTimer();
    this.backgroundEngine?.close();
    await this.saveNow();
    this.ready = false;
  }

  buildTimer() {
    this.timerEl = this.contentEl.createDiv({ cls: "graphite-timer is-hidden" });
    this.timerEl.setAttribute("aria-live", "polite");
    this.timerEl.setAttribute("title", "VDB-превью через 1 секунду, компиляция через 10 секунд после последнего штриха");

    const timerSvg = createSvgElement("svg", { viewBox: "0 0 48 48" });
    this.timerBg = createSvgElement("circle", {
      class: "graphite-timer-bg",
      cx: 24,
      cy: 24,
      r: TIMER_RADIUS
    });
    this.timerRing = createSvgElement("circle", {
      class: "graphite-timer-ring",
      cx: 24,
      cy: 24,
      r: TIMER_RADIUS
    });
    this.timerRing.style.strokeDasharray = String(TIMER_CIRCUMFERENCE);
    this.timerRing.style.strokeDashoffset = "0";
    timerSvg.appendChild(this.timerBg);
    timerSvg.appendChild(this.timerRing);
    this.timerEl.appendChild(timerSvg);

    this.timerText = this.timerEl.createSpan({ cls: "graphite-timer-text", text: "10" });
  }

  setSurfaceHeight(height) {
    this.surfaceHeight = Math.max(MIN_SURFACE_HEIGHT, Math.round(height));
    this.updateCanvasViewport();
  }

  buildCanvasChooser() {
    this.hintEl = this.contentEl.createDiv({ cls: "graphite-hint graphite-canvas-chooser" });
    this.hintEl.createDiv({ cls: "graphite-hint-title", text: "С чего начнём?" });
    this.hintEl.createDiv({ cls: "graphite-hint-text", text: "Выберите бумагу и начните писать. Формат сохранится в документе." });
    this.canvasButtons = new Map();
    for (const [mode, title, description] of [
      ["a4-grid", "📄 Тетрадный лист", "А4 в клетку · для конспектов"],
      ["free-dots", "🌌 Свободный холст", "Точки · для идей и больших схем"]
    ]) {
      const button = this.hintEl.createEl("button", { cls: "graphite-canvas-choice" });
      button.createSpan({ cls: "graphite-canvas-choice-title", text: title });
      button.createSpan({ cls: "graphite-hint-text", text: description });
      button.addEventListener("click", () => this.chooseCanvasMode(mode));
      this.canvasButtons.set(mode, button);
    }
  }

  async chooseCanvasMode(mode) {
    this.cancelTimer();
    if (!this.engine.setCanvas({ mode })) return;
    this.chooserDismissed = true;
    this.layoutKey = null;
    this.applyCanvasLayout();
    this.renderAll();
    this.markDirty();
    await this.saveNow();
  }

  updateCanvasViewport() {
    if (!this.svg || !this.surfaceEl) return;
    const canvas = this.engine.document.canvas;
    this.surfaceEl.style.height = `${this.surfaceHeight * this.zoom}px`;
    if (!this.surfaceWidth) return;
    this.surfaceEl.style.width = `${this.surfaceWidth * this.zoom}px`;
    this.surfaceEl.style.setProperty("--graphite-cell-size", `${canvas.cellSize * this.zoom}px`);
    this.surfaceEl.style.setProperty("--graphite-half-cell", `${canvas.cellSize * this.zoom / 2}px`);
    this.surfaceEl.style.setProperty("--graphite-margin-width", `${canvas.cellSize * 4 * this.zoom}px`);
    this.svg.setAttribute("viewBox", `${this.canvasOrigin.x} ${this.canvasOrigin.y} ${this.surfaceWidth} ${this.surfaceHeight}`);
    this.svg.setAttribute("preserveAspectRatio", "none");
    this.surfaceEl.style.backgroundPosition = `${-this.canvasOrigin.x * this.zoom}px ${-this.canvasOrigin.y * this.zoom}px`;
  }

  setZoom(value, anchor = null) {
    if (!this.ready || !this.surfaceWidth || !Number.isFinite(value)) return;
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
    if (Math.abs(next - this.zoom) < 1e-6) return;
    const rect = this.scrollEl.getBoundingClientRect();
    const screen = anchor || { x: rect.left + this.scrollEl.clientWidth / 2,
      y: rect.top + this.scrollEl.clientHeight / 2 };
    const before = this.svg.getBoundingClientRect();
    const worldX = this.canvasOrigin.x + (screen.x - before.left) / this.zoom;
    const worldY = this.canvasOrigin.y + (screen.y - before.top) / this.zoom;
    this.zoom = next;
    this.updateCanvasViewport();
    const after = this.svg.getBoundingClientRect();
    this.scrollEl.scrollLeft += after.left + (worldX - this.canvasOrigin.x) * next - screen.x;
    this.scrollEl.scrollTop += after.top + (worldY - this.canvasOrigin.y) * next - screen.y;
    this.maybeGrow();
    if (this.zoomEl) {
      this.zoomEl.textContent = `${Math.round(next * 100)}%`;
      this.zoomEl.setAttribute("aria-label", `Масштаб ${Math.round(next * 100)}%. Вернуть 100%.`);
    }
  }

  onWheel(event) {
    if (!event.ctrlKey || !this.ready) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.scrollEl.clientHeight : 1);
    this.setZoom(this.zoom * Math.exp(-Math.max(-240, Math.min(240, delta)) * 0.002),
      { x: event.clientX, y: event.clientY });
  }

  applyCanvasLayout() {
    if (!this.surfaceEl) return;
    const canvas = this.engine.document.canvas;
    const key = `${canvas.mode}:${canvas.widthCells}:${canvas.cellSize}`;
    this.surfaceEl.classList.toggle("is-a4-grid", canvas.mode === "a4-grid");
    this.scrollEl.classList.toggle("is-a4-grid", canvas.mode === "a4-grid");
    if (key === this.layoutKey) { this.updateCanvasViewport(); return; }
    this.layoutKey = key;
    if (canvas.mode === "a4-grid") {
      this.canvasOrigin = { x: 0, y: 0 };
      this.surfaceWidth = canvas.widthCells * canvas.cellSize;
      this.setSurfaceHeight(this.engine.document.canvasHeight);
      this.scrollEl.scrollLeft = 0;
      this.scrollEl.scrollTop = 0;
    } else {
      let minX = 0, minY = 0, maxX = 0, maxY = 0;
      for (const stroke of this.engine.getContentStrokes()) {
        minX = Math.min(minX, stroke.bbox.minX); minY = Math.min(minY, stroke.bbox.minY);
        maxX = Math.max(maxX, stroke.bbox.maxX);
        maxY = Math.max(maxY, stroke.bbox.maxY);
      }
      this.canvasOrigin = { x: Math.floor(minX / canvas.cellSize) * canvas.cellSize - 1200,
        y: Math.floor(minY / canvas.cellSize) * canvas.cellSize - 1200 };
      this.surfaceWidth = Math.max((this.scrollEl.clientWidth || 800) / this.zoom, maxX) - this.canvasOrigin.x + 1200;
      this.setSurfaceHeight(Math.max(this.engine.document.canvasHeight - this.canvasOrigin.y,
        maxY - this.canvasOrigin.y + 1400, 3600));
      this.scrollEl.scrollLeft = -this.canvasOrigin.x * this.zoom;
      this.scrollEl.scrollTop = -this.canvasOrigin.y * this.zoom;
    }
    this.updateCanvasViewport();
  }

  canvasHeight() {
    return this.surfaceHeight + this.canvasOrigin.y;
  }

  maybeGrow() {
    if (!this.scrollEl) {
      return;
    }
    if ((this.scrollEl.scrollTop + this.scrollEl.clientHeight) / this.zoom > this.surfaceHeight - 600) {
      this.setSurfaceHeight(this.surfaceHeight + Math.max(1200, this.scrollEl.clientHeight / this.zoom));
    }
    if (this.engine.document.canvas.mode === "free-dots" && this.surfaceWidth) {
      if ((this.scrollEl.scrollLeft + this.scrollEl.clientWidth) / this.zoom > this.surfaceWidth - 600) {
        this.surfaceWidth += 1600;
      }
      if (this.scrollEl.scrollLeft / this.zoom < 200) {
        this.canvasOrigin.x -= 1200; this.surfaceWidth += 1200;
        this.updateCanvasViewport();
        this.scrollEl.scrollLeft += 1200 * this.zoom;
      }
      if (this.scrollEl.scrollTop / this.zoom < 200) {
        this.canvasOrigin.y -= 1200;
        this.setSurfaceHeight(this.surfaceHeight + 1200);
        this.scrollEl.scrollTop += 1200 * this.zoom;
      }
      this.updateCanvasViewport();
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
    if (maxY - this.canvasOrigin.y + 800 > this.surfaceHeight) {
      this.setSurfaceHeight(maxY - this.canvasOrigin.y + 1400);
    }
  }

  getPoint(event, rect = this.svg.getBoundingClientRect()) {
    let pressure = Number(event.pressure);
    if (!Number.isFinite(pressure) || pressure <= 0) {
      pressure = 0.5;
    }
    const x = (event.clientX - rect.left) / this.zoom + this.canvasOrigin.x;
    const y = (event.clientY - rect.top) / this.zoom + this.canvasOrigin.y;
    return {
      x, y,
      pressure: Math.min(1, Math.max(0, pressure)),
      t: Math.round(event.timeStamp)
    };
  }

  pathData(points, smooth = false) {
    return strokePathData(points, smooth);
  }

  createStrokePath(stroke) {
    const cached = this.pathCache.get(stroke.id);
    if (cached?.points === stroke.points && cached.arrow === stroke.arrow) {
      this.strokePaths.set(stroke.id, cached.path);
      return cached.path;
    }
    const path = createSvgElement("path", { class: "graphite-stroke" });
    path.setAttribute("d", stroke.symbol ? stroke.symbol.paths.map((points) => this.pathData(points)).join(" ") : stroke.primitive === "arrow" && stroke.arrow
      ? this.pathData(stroke.arrow.shaft) + " " + this.pathData(stroke.arrow.head)
      : this.pathData(stroke.points, !stroke.primitive));
    if (stroke.symbol?.value === "•" || stroke.symbol?.value === "■") path.classList.add("graphite-symbol-filled");
    if (stroke.symbol) path.setAttribute("aria-label", stroke.symbol.value);
    this.strokePaths.set(stroke.id, path);
    this.pathCache.set(stroke.id, { points: stroke.points, arrow: stroke.arrow, path });
    return path;
  }

  clearErasePreview() {
    if (this.erasePreviewFrame !== null) cancelAnimationFrame(this.erasePreviewFrame);
    this.erasePreviewFrame = null;
    for (const id of this.erasePreviewIds) this.strokePaths.get(id)?.classList.remove("graphite-erase-target");
    this.erasePreviewIds.clear();
    this.activePath?.classList.remove("graphite-erase-active");
  }

  scheduleErasePreview() {
    if (this.erasePreviewFrame !== null || !this.engine.options.scratchErase) return;
    this.erasePreviewFrame = requestAnimationFrame(() => {
      this.erasePreviewFrame = null;
      if (!this.drawing) return;
      const ids = new Set(this.engine.previewErase(this.activePoints, this.activeEraseState).map((stroke) => stroke.id));
      for (const id of this.erasePreviewIds) {
        if (!ids.has(id)) this.strokePaths.get(id)?.classList.remove("graphite-erase-target");
      }
      for (const id of ids) this.strokePaths.get(id)?.classList.add("graphite-erase-target");
      this.erasePreviewIds = ids;
      this.activePath?.classList.toggle("graphite-erase-active", ids.size > 0);
    });
  }

  createActivePath(points) {
    const path = createSvgElement("path", { class: "graphite-stroke graphite-stroke-active" });
    path.setAttribute("d", this.pathData(points, true));
    return path;
  }

  scheduleActiveRender() {
    if (this.activeRenderFrame !== null) return;
    this.activeRenderFrame = requestAnimationFrame(() => {
      this.activeRenderFrame = null;
      if (this.drawing && this.activePath) this.activePath.setAttribute("d", this.activeInkPath.data());
    });
  }

  syncWetPaths() {
    const ids = new Set();
    for (const stroke of this.engine.getWetStrokes()) {
      ids.add(stroke.id);
      const previous = this.wetRendered.get(stroke.id);
      if (previous?.points === stroke.points && previous.arrow === stroke.arrow) continue;
      if (previous) previous.path.parentNode?.removeChild(previous.path);
      const path = this.createStrokePath(stroke);
      this.wetGroup.appendChild(path);
      this.wetRendered.set(stroke.id, { points: stroke.points, arrow: stroke.arrow, path });
    }
    for (const [id, item] of this.wetRendered) {
      if (ids.has(id)) continue;
      item.path.parentNode?.removeChild(item.path);
      this.wetRendered.delete(id);
      this.strokePaths.delete(id);
      this.pathCache.delete(id);
    }
  }

  scheduleWetPreviewRender() {
    if (this.wetPreviewFrame !== null) return;
    this.wetPreviewFrame = requestAnimationFrame(() => {
      this.wetPreviewFrame = null;
      if (this.ready && !this.drawing) this.renderWetVdbPreview();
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
      const from = nodeMap.get(node.fromNodeId);
      const to = nodeMap.get(node.toNodeId);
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
        const target = nodeMap.get(id);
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

  renderNode(node, nodeMap) {
    const color = this.colorForNode(node.id);
    const debugLayer = createSvgElement("g", { class: "graphite-node-debug" });

    if (node.vdb && Array.isArray(node.vdb.cells)) {
      const cellSize = node.vdb.cellSize || 32;
      for (const run of mergeCellRuns(pairsToCellSet(node.vdb.cells))) {
        debugLayer.appendChild(
          createSvgElement("rect", {
            class: "graphite-vdb-occupied",
            x: run.start * cellSize,
            y: run.cy * cellSize,
            width: (run.end - run.start + 1) * cellSize,
            height: cellSize,
            fill: color,
            "fill-opacity": "0.06"
          })
        );
      }
    }

    if (node.vdb && Array.isArray(node.vdb.boundary)) {
      const cellSize = node.vdb.cellSize || 32;
      for (const run of mergeCellRuns(pairsToCellSet(node.vdb.boundary))) {
        debugLayer.appendChild(
          createSvgElement("rect", {
            class: "graphite-vdb-cell",
            x: run.start * cellSize,
            y: run.cy * cellSize,
            width: (run.end - run.start + 1) * cellSize,
            height: cellSize,
            fill: color,
            "fill-opacity": "0.12",
            stroke: color,
            "stroke-opacity": "0.85",
            "stroke-width": "1"
          })
        );
      }
    }

    this.renderBindings(node, nodeMap, debugLayer, color);
    this.debugGroup.appendChild(debugLayer);

    const nodeLayer = createSvgElement("g", { class: "graphite-node" });
    if (node.renderMode === "text" && typeof node.recognizedText === "string") {
      this.renderRecognizedText(node, nodeLayer, color);
    } else {
      for (const stroke of node.strokes || []) {
        nodeLayer.appendChild(this.createStrokePath(stroke));
      }
    }
    this.nodeGroup.appendChild(nodeLayer);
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
      const textElement = createSvgElement("text", {
        class: "graphite-recognized-text",
        x: bbox.minX,
        y: baseline,
        fill: color,
        "font-size": fontSize,
        "font-family": "'Segoe UI', 'SF Pro Text', system-ui, sans-serif",
        "font-weight": "500",
        "data-node-id": node.id
      });
      textElement.textContent = lineText;
      nodeLayer.appendChild(textElement);
    }
  }

  renderAll() {
    if (!this.ready) {
      return;
    }
    this.clearErasePreview();
    emptyElement(this.debugGroup);
    emptyElement(this.nodeGroup);
    emptyElement(this.wetGroup);
    emptyElement(this.activeGroup);
    this.strokePaths.clear();
    this.wetRendered.clear();
    const nodes = this.engine.getNodes();
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    for (const node of nodes) {
      this.renderNode(node, nodeMap);
    }
    this.renderWetVdbPreview();
    this.syncWetPaths();
    for (const id of this.pathCache.keys()) {
      if (!this.strokePaths.has(id)) this.pathCache.delete(id);
    }
    if (this.drawing && this.activePath) {
      this.activeGroup.appendChild(this.activePath);
      this.erasePreviewIds.clear();
      this.scheduleErasePreview();
    }
    this.updateHint();
  }

  renderWetVdbPreview() {
    if (this.wetPreviewLayer?.parentNode) this.wetPreviewLayer.parentNode.removeChild(this.wetPreviewLayer);
    this.wetPreviewLayer = null;
    const preview = this.engine.getWetVdbPreview();
    if (!preview || !Array.isArray(preview.boundary) || preview.boundary.length === 0) {
      return;
    }
    const cellSize = preview.cellSize || 32;
    const layer = createSvgElement("g", { class: "graphite-vdb-preview" });
    for (const run of mergeCellRuns(pairsToCellSet(preview.boundary))) {
      layer.appendChild(
        createSvgElement("rect", {
          class: "graphite-vdb-preview-cell",
          x: run.start * cellSize,
          y: run.cy * cellSize,
          width: (run.end - run.start + 1) * cellSize,
          height: cellSize,
          fill: "#5b8def",
          "fill-opacity": "0.08",
          stroke: "#5b8def",
          "stroke-opacity": "0.45",
          "stroke-width": "1",
          "stroke-dasharray": "4 3"
        })
      );
    }
    this.debugGroup.appendChild(layer);
    this.wetPreviewLayer = layer;
  }

  updateHint() {
    if (!this.hintEl) {
      return;
    }
    const hasContent = this.engine.getWetStrokes().length > 0 || this.engine.getNodes().length > 0;
    this.hintEl.classList.toggle("is-hidden", hasContent || this.drawing || Boolean(this.chooserDismissed));
    for (const [mode, button] of this.canvasButtons || []) {
      const selected = mode === this.engine.document.canvas.mode;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
  }

  onPointerDown(event) {
    if (!this.engine.document.captureInk && this.plugin?.needsSymbolCalibration?.()) {
      event.preventDefault();
      this.plugin.openSymbolRecorder();
      return;
    }
    if (!this.ready || this.drawing) {
      return;
    }
    if (!event.isPrimary || event.button !== 0) {
      return;
    }
    event.preventDefault();

    this.drawing = true;
    this.activeEraseState = { active: false };
    this.activePointerId = event.pointerId;
    this.cancelTimer();
    if (this.hintEl) {
      this.hintEl.classList.add("is-hidden");
    }
    this.svg.classList.add("is-drawing");

    const point = this.getPoint(event);
    this.ensureHeightFor(point.y);
    this.activePoints = [point];
    this.activeStartedAt = Date.now();
    this.activeInkPath = new InkPath(this.activePoints);
    this.activePath = this.createActivePath(this.activePoints);
    this.activeGroup.appendChild(this.activePath);

    try {
      this.svg.setPointerCapture(event.pointerId);
    } catch (error) {
      console.error("Graphite Files: pointer capture failed", error);
    }
  }

  onPointerMove(event) {
    if (!this.drawing || event.pointerId !== this.activePointerId) {
      return;
    }
    event.preventDefault();
    this.autoScrollDuringDraw(event);

    const samples = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
    const rect = this.svg.getBoundingClientRect();
    for (const sample of samples.length ? samples : [event]) {
      const point = this.getPoint(sample, rect);
      const last = this.activePoints[this.activePoints.length - 1];
      if (Math.abs(point.x - last.x) * this.zoom < 0.5 && Math.abs(point.y - last.y) * this.zoom < 0.5) continue;
      this.activePoints.push(point);
      this.activeInkPath.add(point);
      this.ensureHeightFor(point.y);
    }
    this.scheduleActiveRender();
    this.scheduleErasePreview();
  }

  onPointerEnd(event) {
    if (!this.drawing || event.pointerId !== this.activePointerId) {
      return;
    }
    if (event.type === "pointercancel" || event.type === "lostpointercapture") {
      this.abortActiveStroke();
      this.updateHint();
      if (this.engine.getWetStrokes().length) this.startTimer();
      return;
    }
    const point = this.getPoint(event);
    const last = this.activePoints[this.activePoints.length - 1];
    if (Math.hypot(point.x - last.x, point.y - last.y) * this.zoom > 0.5) this.activePoints.push(point);
    this.finishStroke();
  }

  autoScrollDuringDraw(event) {
    if (!this.scrollEl) {
      return;
    }
    const rect = this.scrollEl.getBoundingClientRect();
    const edge = 56;
    let delta = 0;
    if (event.clientY > rect.bottom - edge) {
      delta = 18;
    } else if (event.clientY < rect.top + edge) {
      delta = -18;
    }
    const previous = this.scrollEl.scrollTop;
    if (delta) this.scrollEl.scrollTop = previous + delta;
    if (this.scrollEl.scrollTop !== previous) {
      this.maybeGrow();
    }
    if (this.engine.document.canvas.mode === "free-dots") {
      const horizontal = event.clientX > rect.right - edge ? 18 : event.clientX < rect.left + edge ? -18 : 0;
      if (horizontal) {
        this.scrollEl.scrollLeft += horizontal;
        this.maybeGrow();
      }
    }
  }

  finishStroke() {
    const eraseState = this.activeEraseState;
    this.activeEraseState = null;
    this.clearErasePreview();
    if (this.activeRenderFrame !== null) cancelAnimationFrame(this.activeRenderFrame);
    this.activeRenderFrame = null;
    const points = this.activePoints;
    const path = this.activePath;
    const pointerId = this.activePointerId;

    this.drawing = false;
    this.activePoints = null;
    this.activeInkPath = null;
    this.activePath = null;
    this.activePointerId = null;
    this.svg.classList.remove("is-drawing");

    if (path && path.parentNode) {
      path.parentNode.removeChild(path);
    }

    if (pointerId !== null && this.svg.hasPointerCapture(pointerId)) {
      this.svg.releasePointerCapture(pointerId);
    }

    if (points && points.length > 0) {
      if (points.length === 1) {
        points.push({ ...points[0], x: points[0].x + 0.01, t: points[0].t + 1 });
      }
      const stroke = this.engine.addStroke(points, { startedAt: this.activeStartedAt, eraseState });
      if (stroke) {
        if (this.engine.lastStrokeChange.nodesChanged) this.renderAll();
        else {
          this.syncWetPaths();
        }
        this.markDirty();
      }
    }

    this.updateHint();
    this.startTimer();
    this.scheduleWetPreviewRender();
  }

  onKeyDown(event) {
    if (this.app.workspace.activeLeaf !== this.leaf) {
      return;
    }
    if (event.code === "Escape" && this.drawing) {
      event.preventDefault();
      this.abortActiveStroke();
      this.updateHint();
      if (this.engine.getWetStrokes().length) this.startTimer();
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
      event.stopPropagation();
      this.setZoom(zoomReset ? 1 : this.zoom * (zoomIn ? ZOOM_STEP : 1 / ZOOM_STEP));
      return;
    }
    if (event.code === "KeyZ" && !event.shiftKey) {
      event.preventDefault();
      this.undo();
      return;
    }
    if (event.code === "KeyY" || (event.code === "KeyZ" && event.shiftKey)) {
      event.preventDefault();
      this.redo();
    }
  }

  async undo() {
    this.abortActiveStroke();
    this.cancelTimer();
    const label = this.engine.undo();
    if (!label) {
      return;
    }
    if (!this.engine.getContentStrokes().length) this.chooserDismissed = false;
    this.applyCanvasLayout();
    this.renderAll();
    this.markDirty();
    await this.saveNow();
  }

  async redo() {
    this.abortActiveStroke();
    this.cancelTimer();
    const label = this.engine.redo();
    if (!label) {
      return;
    }
    if (!this.engine.getContentStrokes().length) this.chooserDismissed = false;
    this.applyCanvasLayout();
    this.renderAll();
    this.markDirty();
    await this.saveNow();
  }

  async recognizeText() {
    if (!this.plugin.recognitionEnabled) {
      return;
    }
    if (typeof process !== "undefined" && process.platform !== "win32") {
      new Notice("Распознавание рукописи пока доступно только в Windows.");
      return;
    }
    const pluginDir = this.plugin.getPluginDirectory();
    if (!isRecognitionAvailable(pluginDir)) {
      new Notice(
        "Windows Ink helper не найден. Соберите native/windows-ink-helper/build.ps1."
      );
      return;
    }
    const nodes = this.engine
      .getNodes()
      .filter(
        (node) =>
          node.kind === "text" &&
          node.renderMode !== "text" &&
          Array.isArray(node.strokes) &&
          node.strokes.length > 0
      );
    if (nodes.length === 0) {
      new Notice("Нет рукописных текстовых узлов для распознавания.");
      return;
    }

    const language = this.plugin.debugSettings.recognitionLanguage || "auto";
    const items = [];
    const failures = [];
    for (const node of nodes) {
      const result = await recognizeNode(node, { pluginDir, language });
      if (!result.ok || !result.text) {
        failures.push(node.id);
        continue;
      }
      const lines = Array.isArray(result.lines) ? result.lines : [];
      const languages = Array.from(
        new Set(lines.map((line) => line.language).filter(Boolean))
      );
      const candidates =
        lines.length === 1 && Array.isArray(lines[0].candidates)
          ? Array.from(new Set(lines[0].candidates)).slice(0, 8)
          : [];
      items.push({
        nodeId: node.id,
        text: result.text,
        language: languages.length === 1 ? languages[0] : "mixed",
        candidates,
        provider: result.provider
      });
    }

    if (items.length === 0) {
      new Notice("Не удалось распознать рукопись.");
      return;
    }
    if (failures.length > 0) {
      new Notice(`Не распознано узлов: ${failures.length}.`);
    }
    new RecognitionModal(this.app, items, (edited) => {
      this.applyRecognition(edited).catch((error) => {
        console.error("Graphite Files: recognition apply failed", error);
        new Notice("Не удалось применить распознанный текст.");
      });
    }).open();
  }

  async applyRecognition(items) {
    const changed = this.engine.setNodesText(
      items.map((item) => ({
        nodeId: item.nodeId,
        text: item.text,
        meta: {
          provider: item.provider,
          language: item.language,
          candidates: item.candidates
        }
      }))
    );
    if (!changed) {
      return;
    }
    this.renderAll();
    this.markDirty();
    await this.saveNow();
    new Notice(`Распознано узлов: ${items.length}.`);
  }

  async restoreText() {
    const ids = this.engine
      .getNodes()
      .filter((node) => node.renderMode === "text")
      .map((node) => node.id);
    if (ids.length === 0) {
      new Notice("Нет распознанных текстовых узлов.");
      return;
    }
    if (!this.engine.clearNodesText(ids)) {
      return;
    }
    this.renderAll();
    this.markDirty();
    await this.saveNow();
    new Notice(`Возвращена рукопись: ${ids.length}.`);
  }

  startTimer() {
    this.cancelTimer();
    this.timerDone = false;
    this.timerDeadline = performance.now() + SAVE_DELAY_MS;
    this.timerEl.classList.remove("is-hidden");
    this.timerEl.classList.remove("is-done");
    this.timerRing.style.strokeDashoffset = "0";
    this.timerText.textContent = "10";

    const tick = () => {
      if (this.timerDone) {
        return;
      }
      const remaining = this.timerDeadline - performance.now();
      if (remaining <= 0) {
        this.completeTimer();
        return;
      }
      this.updateTimerVisual(remaining);
      this.timerFrame = requestAnimationFrame(tick);
    };
    this.timerFrame = requestAnimationFrame(tick);
    this.saveTimeout = setTimeout(() => this.completeTimer(), SAVE_DELAY_MS + 50);
    this.scheduleVdbPreview();
  }

  scheduleVdbPreview() {
    if (this.primitivePreviewTimeout) clearTimeout(this.primitivePreviewTimeout);
    this.primitivePreviewTimeout = setTimeout(() => {
      this.primitivePreviewTimeout = null;
      this.prepareVdbPreview({ symbols: false });
    }, PRIMITIVE_PREVIEW_DELAY_MS);
    if (this.vdbPreviewTimeout) {
      clearTimeout(this.vdbPreviewTimeout);
    }
    this.vdbPreviewTimeout = setTimeout(() => {
      this.vdbPreviewTimeout = null;
      this.prepareVdbPreview();
    }, VDB_PREVIEW_DELAY_MS);
  }

  async prepareVdbPreview(options = {}) {
    if (!this.ready || this.drawing) {
      return;
    }
    this.cancelPreviewWork();
    const primitiveOnly = options.symbols === false;
    const background = this.runBackground(primitiveOnly ? "primitive-preview" : "preview");
    if (background) {
      const result = await background;
      if (result === null) return;
      if (result) {
        if (result.changed > 0) {
          this.engine.applyBackgroundResult(result, "preview");
          if (this.engine.getNodes().length) this.renderAll();
          else this.syncWetPaths();
          this.markDirty();
        }
        this.renderWetVdbPreview();
        return;
      }
    }
    if (!this.ready || this.drawing) return;
    const job = { strokes: this.engine.getWetStrokes().slice(), index: 0, frame: null };
    this.previewJob = job;
    const step = () => {
      job.frame = null;
      if (this.previewJob !== job || !this.ready || this.drawing) return;
      const deadline = performance.now() + 4;
      while (job.index < job.strokes.length && performance.now() < deadline) {
        this.engine.warmPrimitiveCache(job.strokes[job.index++]);
      }
      if (job.index < job.strokes.length) {
        job.frame = requestAnimationFrame(step);
        return;
      }
      this.previewJob = null;
      const before = !primitiveOnly && this.engine.symbolMatcher ? this.engine.document.captureHistoryState() : null;
      const changed = this.engine.preparePrimitiveStrokes({ symbols: !primitiveOnly });
      if (this.engine.lastSymbolChange) this.engine.history.record({
        label: "symbols", before, after: this.engine.document.captureHistoryState()
      });
      if (changed > 0 && this.engine.getNodes().length) this.renderAll();
      else this.syncWetPaths();
      this.renderWetVdbPreview();
      if (changed > 0) this.markDirty();
    };
    job.frame = requestAnimationFrame(step);
  }

  cancelPreviewWork() {
    this.backgroundJob = null;
    this.backgroundEngine?.cancel();
    if (this.previewJob?.frame !== null && this.previewJob?.frame !== undefined) {
      cancelAnimationFrame(this.previewJob.frame);
    }
    this.previewJob = null;
  }

  runBackground(operation) {
    const wet = this.engine.getWetStrokes();
    const nodes = this.engine.getNodes();
    if ((operation === "primitive-preview" || !this.engine.symbolMatcher) && wet.length < 128 && nodes.reduce((total, node) => total + node.strokes.length, 0) < 256 &&
      wet.reduce((total, stroke) => total + stroke.points.length, 0) < 12000) return null;
    if (this.backgroundUnavailable || typeof this.plugin.getPluginDirectory !== "function") return null;
    if (!this.backgroundEngine) {
      const directory = this.plugin.getPluginDirectory();
      if (!directory) return null;
      this.backgroundEngine = new BackgroundEngine(require("path").join(directory, "engine-worker.js"));
    }
    const job = { operation, version: this.changeVersion, document: this.engine.document };
    this.backgroundJob = job;
    return this.backgroundEngine.run(operation, this.engine.options, { wetStrokes: wet, nodes, canvas: this.engine.document.canvas }).then((result) => {
      if (this.backgroundJob !== job || this.drawing || !this.ready || job.version !== this.changeVersion || job.document !== this.engine.document) return null;
      this.backgroundJob = null;
      return result;
    }).catch((error) => {
      if (this.backgroundJob !== job) return null;
      this.backgroundJob = null;
      this.backgroundUnavailable = true;
      this.backgroundEngine.close();
      console.error("Graphite Files: background processing unavailable", error);
      return undefined;
    });
  }

  updateTimerVisual(remainingMs) {
    const fraction = Math.max(0, Math.min(1, remainingMs / SAVE_DELAY_MS));
    this.timerRing.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE * (1 - fraction));
    this.timerText.textContent = String(Math.max(0, Math.ceil(remainingMs / 1000)));
  }

  completeTimer() {
    if (this.timerDone || !this.ready || this.drawing) {
      return;
    }
    this.timerDone = true;
    if (this.primitivePreviewTimeout) {
      clearTimeout(this.primitivePreviewTimeout);
      this.primitivePreviewTimeout = null;
    }
    if (this.timerFrame) {
      cancelAnimationFrame(this.timerFrame);
      this.timerFrame = null;
    }
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }
    if (this.vdbPreviewTimeout) {
      clearTimeout(this.vdbPreviewTimeout);
      this.vdbPreviewTimeout = null;
    }

    this.timerRing.style.strokeDashoffset = "0";
    this.timerText.textContent = "✓";
    this.timerEl.classList.add("is-done");
    this.compileAndSave();

    this.hideTimeout = setTimeout(() => {
      this.timerEl.classList.add("is-hidden");
      this.timerEl.classList.remove("is-done");
      this.hideTimeout = null;
    }, 1400);
  }

  async compileAndSave() {
    this.cancelPreviewWork();
    if (!this.ready || this.drawing) return;
    try {
      const background = this.engine.getWetStrokes().length ? this.runBackground("compile") : null;
      const result = background ? await background : undefined;
      if (result === null) return;
      const record = result ? this.engine.applyBackgroundResult(result, "compile") : this.engine.compileWetStrokes();
      if (record) {
        this.renderAll();
        this.markDirty();
      }
    } catch (error) {
      console.error("Graphite Files: compilation failed", error);
      new Notice("Не удалось скомпилировать островки Graphite");
    }
    await this.saveNow();
  }

  async reprocessArrows() {
    this.abortActiveStroke();
    this.cancelTimer();
    const count = this.engine.reprocessArrows();
    if (count) {
      this.renderAll();
      this.markDirty();
      await this.saveNow();
    }
    if (this.engine.getWetStrokes().length) this.startTimer();
    new Notice(count ? `Распознано стрелок: ${count}` : "Новых стрелок не найдено");
    return count;
  }

  cancelTimer() {
    if (this.primitivePreviewTimeout) {
      clearTimeout(this.primitivePreviewTimeout);
      this.primitivePreviewTimeout = null;
    }
    this.cancelPreviewWork();
    if (this.wetPreviewFrame !== null) cancelAnimationFrame(this.wetPreviewFrame);
    this.wetPreviewFrame = null;
    if (this.timerFrame) {
      cancelAnimationFrame(this.timerFrame);
      this.timerFrame = null;
    }
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }
    if (this.vdbPreviewTimeout) {
      clearTimeout(this.vdbPreviewTimeout);
      this.vdbPreviewTimeout = null;
    }
    if (this.hideTimeout) {
      clearTimeout(this.hideTimeout);
      this.hideTimeout = null;
    }
    this.timerDone = false;
    if (this.timerEl) {
      this.timerEl.classList.add("is-hidden");
      this.timerEl.classList.remove("is-done");
    }
  }

  markDirty() {
    this.dirty = true;
    this.changeVersion += 1;
  }

  async saveNow() {
    if (this.savePromise) {
      this.saveRequested = true;
      return this.savePromise;
    }
    if (!this.file || !this.dirty) {
      return;
    }
    this.savePromise = (async () => {
      do {
        this.saveRequested = false;
        const version = this.changeVersion;
        try {
          await this.save(false);
        } catch (error) {
          console.error("Graphite Files: failed to save drawing", error);
          new Notice("Не удалось сохранить файл Graphite");
          return;
        }
        if (version === this.changeVersion) this.dirty = false;
      } while (this.saveRequested && this.dirty);
    })();
    try {
      await this.savePromise;
    } finally {
      this.savePromise = null;
    }
  }

  applyDebugSettings(settings) {
    if (!this.engine || !settings) {
      return;
    }
    const resumeCompile = this.backgroundJob?.operation === "compile";
    const resumePreview = Boolean(this.previewJob || this.backgroundJob);
    const previousCellSize = this.engine.document.cellSize;
    this.cancelPreviewWork();
    const changed = this.engine.configure({
      cellSize: settings.cellSize !== this.settingsCellSize ? settings.cellSize : undefined,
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
      arrowGestures: settings.arrowGestures,
      symbols: this.plugin?.runtimeSymbolSettings?.()
    });
    if (Number.isFinite(settings.cellSize)) this.settingsCellSize = settings.cellSize;
    if (changed && this.ready) {
      this.applyCanvasLayout();
      this.renderAll();
      this.adjustHeightToContent();
      if (this.engine.document.cellSize !== previousCellSize) {
        this.markDirty();
        this.saveNow();
      }
    }
    this.clearErasePreview();
    if (!this.engine.options.scratchErase) this.activeEraseState = { active: false };
    if (this.drawing) this.scheduleErasePreview();
    else if (resumeCompile) this.startTimer();
    else if (resumePreview) this.prepareVdbPreview();
  }

  applyLoadedDocument() {
    this.applyCanvasLayout();
    if (this.pendingCanvasHeight > 0) {
      this.setSurfaceHeight(Math.max(this.surfaceHeight, this.pendingCanvasHeight - this.canvasOrigin.y));
    }
    this.pendingCanvasHeight = 0;
    this.renderAll();
    this.adjustHeightToContent();
    this.updateHint();
  }

  setViewData(data, clear) {
    if (this.drawing) {
      return;
    }
    if (this.lastSerializedData !== null && data === this.lastSerializedData) {
      if (this.serializedVersion === this.changeVersion) this.dirty = false;
      return;
    }
    this.cancelPreviewWork();
    const info = this.engine.load(data);
    // Older loaded plugin versions may have saved these sheets without the
    // capture header. Preserve their existing raw ink when reopened as samples.
    if (this.file?.path?.startsWith("Образцы значков/")) this.engine.enableInkCapture();
    if (!info.wetStrokes && !info.nodes && !info.canvasModeStored) this.engine.setCanvas({ mode: "a4-grid" });
    this.layoutKey = null;
    this.chooserDismissed = false;
    this.changeVersion += 1;
    this.lastSerializedData = data;
    this.pendingCanvasHeight = info.canvasHeight || 0;
    this.dirty = false;
    if (!this.ready) {
      return;
    }
    this.applyLoadedDocument();
  }

  getViewData() {
    const data = this.engine.serialize(this.canvasHeight());
    this.lastSerializedData = data;
    this.serializedVersion = this.changeVersion;
    return data;
  }

  clear() {
    this.cancelTimer();
    this.abortActiveStroke();
    if (this.debugGroup) emptyElement(this.debugGroup);
    if (this.nodeGroup) emptyElement(this.nodeGroup);
    if (this.wetGroup) emptyElement(this.wetGroup);
    if (this.activeGroup) emptyElement(this.activeGroup);
  }

  abortActiveStroke() {
    this.activeEraseState = null;
    this.clearErasePreview();
    if (this.activeRenderFrame !== null) cancelAnimationFrame(this.activeRenderFrame);
    this.activeRenderFrame = null;
    this.drawing = false;
    this.activePoints = null;
    this.activeInkPath = null;
    if (this.activePath && this.activePath.parentNode) {
      this.activePath.parentNode.removeChild(this.activePath);
    }
    this.activePath = null;

    if (this.activePointerId !== null && this.svg && this.svg.hasPointerCapture(this.activePointerId)) {
      try {
        this.svg.releasePointerCapture(this.activePointerId);
      } catch (error) {
        console.error("Graphite Files: failed to release pointer capture", error);
      }
    }
    this.activePointerId = null;
    if (this.svg) {
      this.svg.classList.remove("is-drawing");
    }
  }
}

module.exports = class GraphiteFilesPlugin extends Plugin {
  async onload() {
    const saved = await this.loadData();
    this.savedData = saved || {};
    this.symbolSettings = normalizeSymbolSettings(saved?.symbols);
    this.defaultSymbolTemplates = [];
    const directory = this.manifest?.dir || (this.manifest?.id ? `${this.app.vault.configDir || ".obsidian"}/plugins/${this.manifest.id}` : "");
    if (directory && this.app.vault.adapter?.read) {
      const file = normalizePath(`${directory}/default_templates.json`);
      try {
        if (!this.app.vault.adapter.exists || await this.app.vault.adapter.exists(file)) {
          const text = await this.app.vault.adapter.read(file);
          // Canonical display vectors live separately, so replacing this file
          // with pen recordings remains safe even after the next source build.
          this.defaultSymbolTemplates = importSamples(text, "default");
        }
      } catch (error) { console.error("Graphite: failed to load default templates", error); new Notice("Не удалось загрузить default_templates.json; используются встроенные эталоны."); }
    }
    this.debugSettings = {
      cellSize: Number.isFinite(saved && saved.cellSize)
        ? saved.cellSize
        : DEFAULT_DEBUG_SETTINGS.cellSize,
      paddingCells: Number.isFinite(saved && saved.paddingCells)
        ? saved.paddingCells
        : Number.isFinite(saved && saved.paddingPx) &&
            Number.isFinite(saved && saved.cellSize)
          ? Math.max(0, Math.round(saved.paddingPx / saved.cellSize))
          : DEFAULT_DEBUG_SETTINGS.paddingCells,
      smoothingCells: Number.isFinite(saved && saved.smoothingCells)
        ? saved.smoothingCells
        : DEFAULT_DEBUG_SETTINGS.smoothingCells,
      blockingMaxGapCells: Number.isFinite(saved && saved.blockingMaxGapCells)
        ? saved.blockingMaxGapCells
        : DEFAULT_DEBUG_SETTINGS.blockingMaxGapCells,
      clusterXRadiusFast: Number.isFinite(saved && saved.clusterXRadiusFast)
        ? saved.clusterXRadiusFast
        : DEFAULT_DEBUG_SETTINGS.clusterXRadiusFast,
      clusterXRadiusSlow: Number.isFinite(saved && saved.clusterXRadiusSlow)
        ? saved.clusterXRadiusSlow
        : DEFAULT_DEBUG_SETTINGS.clusterXRadiusSlow,
      clusterYRadius: Number.isFinite(saved && saved.clusterYRadius)
        ? saved.clusterYRadius
        : DEFAULT_DEBUG_SETTINGS.clusterYRadius,
      fastTimeGapMs: Number.isFinite(saved && saved.fastTimeGapMs)
        ? saved.fastTimeGapMs
        : DEFAULT_DEBUG_SETTINGS.fastTimeGapMs,
      lineTolerancePx: Number.isFinite(saved && saved.lineTolerancePx)
        ? saved.lineTolerancePx
        : DEFAULT_DEBUG_SETTINGS.lineTolerancePx,
      lineMinVoxels: Number.isFinite(saved && saved.lineMinVoxels)
        ? saved.lineMinVoxels
        : DEFAULT_DEBUG_SETTINGS.lineMinVoxels,
      lineSensitivity: Number.isFinite(saved?.lineSensitivity)
        ? Math.max(0.5, Math.min(2, saved.lineSensitivity))
        : DEFAULT_DEBUG_SETTINGS.lineSensitivity,
      ellipseSensitivity: Number.isFinite(saved && saved.ellipseSensitivity)
        ? saved.ellipseSensitivity
        : DEFAULT_DEBUG_SETTINGS.ellipseSensitivity,
      scratchErase: typeof saved?.scratchErase === "boolean" ? saved.scratchErase : DEFAULT_DEBUG_SETTINGS.scratchErase,
      arrowGestures: typeof saved?.arrowGestures === "boolean" ? saved.arrowGestures : DEFAULT_DEBUG_SETTINGS.arrowGestures,
      recognitionLanguage:
        saved &&
        (saved.recognitionLanguage === "ru" ||
          saved.recognitionLanguage === "en" ||
          saved.recognitionLanguage === "auto")
          ? saved.recognitionLanguage
          : "auto"
    };
    this.recognitionEnabled = RECOGNITION_ENABLED;
    this.registerView(VIEW_TYPE, (leaf) => new GraphiteView(leaf, this));
    this.registerExtensions(EXTENSIONS, VIEW_TYPE);
    this.addSettingTab(new GraphiteDebugSettingsTab(this.app, this));
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      menu.addItem((item) => item.setTitle("Создать файл Graphite").setIcon("pencil")
        .onClick(() => this.createGraphiteFile(file)));
    }));
    this.addCommand({
      id: "calibrate-symbols", name: "Калибровка символов",
      callback: () => this.openSymbolRecorder()
    });
    this.addCommand({
      id: "record-default-symbols", name: "Отладка: записать встроенную базу символов",
      callback: () => this.openSymbolRecorder({ debug: true })
    });
    this.addCommand({
      id: "restore-symbol-ink", name: "Вернуть исходную рукопись символов",
      callback: async () => {
        const view = this.getActiveGraphiteView();
        if (!view) return;
        view.abortActiveStroke(); view.cancelTimer();
        const count = view.engine.restoreSymbols();
        if (count) { view.renderAll(); view.markDirty(); await view.saveNow(); }
        new Notice(`Восстановлено символов: ${count}`);
      }
    });
    this.addCommand({
      id: "recognize-arrows",
      name: "Распознать стрелки на текущем холсте",
      callback: () => {
        const view = this.getActiveGraphiteView();
        if (view) return view.reprocessArrows();
        new Notice("Откройте файл .gph или .graphite.");
      }
    });
    if (RECOGNITION_ENABLED) {
      this.addCommand({
        id: "recognize-handwriting",
        name: "Распознать рукописный текст",
        callback: () => {
          const view = this.getActiveGraphiteView();
          if (!view) {
            new Notice("Откройте файл .gph или .graphite.");
            return;
          }
          view.recognizeText();
        }
      });
      this.addCommand({
        id: "restore-handwriting",
        name: "Вернуть рукопись вместо текста",
        callback: () => {
          const view = this.getActiveGraphiteView();
          if (!view) {
            new Notice("Откройте файл .gph или .graphite.");
            return;
          }
          view.restoreText();
        }
      });
    }
    this.app.workspace.onLayoutReady?.(() => {
      if (this.needsSymbolCalibration()) this.openSymbolRecorder();
    });
  }

  getActiveGraphiteView() {
    return this.app.workspace.getActiveViewOfType(GraphiteView);
  }

  needsSymbolCalibration() { return this.symbolSettings?.enabled !== false && missingCalibration(this.symbolSettings).length > 0; }

  runtimeSymbolSettings() {
    const settings = this.symbolSettings;
    if (!settings) return undefined;
    return { enabled: settings.enabled && !this.needsSymbolCalibration(), sensitivity:settings.sensitivity, packs: settings.packs,
      gestureMode: settings.gestureMode, standaloneBullets: settings.standaloneBullets,
      greek: settings.greek, samples: settings.samples, defaultTemplates: this.defaultSymbolTemplates };
  }

  openSymbolRecorder(options = {}) {
    if (this.symbolRecorder) return;
    this.symbolRecorder = new SymbolRecorderModal(this.app, this, options);
    this.symbolRecorder.open();
  }

  async updateSymbolSettings(partial) {
    const previous = this.symbolSettings;
    const next = normalizeSymbolSettings({ ...previous, ...partial });
    this.symbolSettings = next;
    try { await this.persistSettings(); }
    catch (error) { if (this.symbolSettings === next) this.symbolSettings = previous; throw error; }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) leaf.view?.applyDebugSettings?.(this.debugSettings);
  }

  persistSettings() {
    const data = { ...this.savedData, ...this.debugSettings, symbols: this.symbolSettings };
    this.settingsSave = (this.settingsSave || Promise.resolve()).catch(() => {}).then(() => this.saveData(data));
    return this.settingsSave;
  }

  async createGraphiteFile(context) {
    const folder = context instanceof TFolder ? context : context?.parent || this.app.vault.getRoot();
    const prefix = folder.path && folder.path !== "/" ? `${folder.path}/` : "";
    let suffix = 0, path;
    do {
      path = normalizePath(`${prefix}Без названия${suffix ? ` ${suffix}` : ""}.graphite`);
      suffix += 1;
    } while (this.app.vault.getAbstractFileByPath(path));
    try {
      const engine = new GraphiteEngine(this.debugSettings);
      engine.setCanvas({ mode: "a4-grid" });
      const file = await this.app.vault.create(path, engine.serialize());
      await this.app.workspace.getLeaf(false).openFile(file);
      return file;
    } catch (error) {
      console.error("Graphite Files: failed to create drawing", error);
      new Notice("Не удалось создать файл Graphite");
      return null;
    }
  }

  isRecognitionAvailable() {
    return isRecognitionAvailable(this.getPluginDirectory());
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
    this.debugSettings = { ...this.debugSettings, ...partial };
    this.persistSettings().catch((error) => { console.error("Graphite settings save failed", error); new Notice("Не удалось сохранить настройки Graphite"); });
    if (this.debugApplyTimer) {
      clearTimeout(this.debugApplyTimer);
    }
    this.debugApplyTimer = setTimeout(() => {
      this.debugApplyTimer = null;
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        const view = leaf.view;
        if (view && typeof view.applyDebugSettings === "function") {
          view.applyDebugSettings(this.debugSettings);
        }
      }
    }, 100);
  }

  onunload() {
    this.symbolRecorder?.close();
    if (this.debugApplyTimer) {
      clearTimeout(this.debugApplyTimer);
      this.debugApplyTimer = null;
    }
  }
};


