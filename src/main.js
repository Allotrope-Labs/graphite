const { Plugin, TextFileView, Notice } = require("obsidian");
const { GraphiteEngine } = require("../engine/index.js");
const { bboxCenter, mergeCellRuns, pairsToCellSet } = require("../engine/geometry");
const { DEFAULT_DEBUG_SETTINGS, GraphiteDebugSettingsTab } = require("../src/legacy-settings.js");

const VIEW_TYPE = "graphite-canvas";
const EXTENSIONS = ["gph", "graphite"];
const SVG_NS = "http://www.w3.org/2000/svg";
const SAVE_DELAY_MS = 10000;
const TIMER_RADIUS = 20;
const TIMER_CIRCUMFERENCE = 2 * Math.PI * TIMER_RADIUS;
const MIN_SURFACE_HEIGHT = 2400;
const NODE_COLORS = ["#5b8def", "#e07a5f", "#3aa675", "#9b7ede", "#d9a441", "#4aa3c2"];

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

class GraphiteView extends TextFileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    const settings = plugin && plugin.debugSettings ? plugin.debugSettings : {};
    this.engine = new GraphiteEngine({
      cellSize: settings.cellSize,
      paddingCells: settings.paddingCells,
      smoothingCells: settings.smoothingCells
    });
    this.ready = false;
    this.drawing = false;
    this.activePoints = null;
    this.activePath = null;
    this.activePointerId = null;
    this.surfaceHeight = MIN_SURFACE_HEIGHT;
    this.pendingCanvasHeight = 0;
    this.lastSerializedData = null;
    this.dirty = false;
    this.timerFrame = null;
    this.saveTimeout = null;
    this.hideTimeout = null;
    this.timerDeadline = 0;
    this.timerDone = false;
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

    this.hintEl = this.contentEl.createDiv({ cls: "graphite-hint" });
    this.hintEl.createDiv({ cls: "graphite-hint-title", text: "РҐРѕР»СЃС‚ Graphite" });
    this.hintEl.createDiv({
      cls: "graphite-hint-text",
      text: "Р РёСЃСѓР№С‚Рµ РјС‹С€СЊСЋ РёР»Рё РїРµСЂРѕРј. Р§РµСЂРµР· 10 СЃРµРєСѓРЅРґ РїРѕСЃР»Рµ РѕС‚РїСѓСЃРєР°РЅРёСЏ С€С‚СЂРёС…Рё РєРѕРјРїРёР»РёСЂСѓСЋС‚СЃСЏ РІ СѓР·Р»С‹ Рё РїРѕР»СѓС‡Р°СЋС‚ VDB-РіСЂР°РЅРёС†Сѓ."
    });

    this.buildTimer();

    this.setSurfaceHeight(Math.max(MIN_SURFACE_HEIGHT, Math.round(window.innerHeight * 2.5)));

    this.registerDomEvent(this.scrollEl, "scroll", () => this.maybeGrow());
    this.registerDomEvent(this.svg, "pointerdown", (event) => this.onPointerDown(event));
    this.registerDomEvent(this.svg, "pointermove", (event) => this.onPointerMove(event));
    this.registerDomEvent(this.svg, "pointerup", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "pointercancel", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "lostpointercapture", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "dragstart", (event) => event.preventDefault());
    this.registerDomEvent(window, "keydown", (event) => this.onKeyDown(event));

    this.ready = true;
    this.applyLoadedDocument();
  }

  async onClose() {
    this.cancelTimer();
    await this.saveNow();
    this.ready = false;
  }

  buildTimer() {
    this.timerEl = this.contentEl.createDiv({ cls: "graphite-timer is-hidden" });
    this.timerEl.setAttribute("aria-live", "polite");
    this.timerEl.setAttribute("title", "РљРѕРјРїРёР»СЏС†РёСЏ С‡РµСЂРµР· 10 СЃРµРєСѓРЅРґ РїРѕСЃР»Рµ РїРѕСЃР»РµРґРЅРµРіРѕ С€С‚СЂРёС…Р°");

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
    this.surfaceEl.style.height = `${this.surfaceHeight}px`;
  }

  maybeGrow() {
    if (!this.scrollEl) {
      return;
    }
    if (this.scrollEl.scrollTop + this.scrollEl.clientHeight > this.surfaceHeight - 600) {
      this.setSurfaceHeight(this.surfaceHeight + Math.max(1200, this.scrollEl.clientHeight));
    }
  }

  ensureHeightFor(y) {
    if (y > this.surfaceHeight - 600) {
      this.setSurfaceHeight(y + 1400);
    }
  }

  adjustHeightToContent() {
    let maxY = 0;
    for (const stroke of this.engine.getContentStrokes()) {
      for (const point of stroke.points) {
        if (point.y > maxY) {
          maxY = point.y;
        }
      }
    }
    for (const node of this.engine.getNodes()) {
      if (node.bbox && node.bbox.maxY > maxY) {
        maxY = node.bbox.maxY;
      }
    }
    if (maxY + 800 > this.surfaceHeight) {
      this.setSurfaceHeight(maxY + 1400);
    }
  }

  getPoint(event) {
    const rect = this.svg.getBoundingClientRect();
    let pressure = Number(event.pressure);
    if (!Number.isFinite(pressure) || pressure <= 0) {
      pressure = 0.5;
    }
    return {
      x: Math.round((event.clientX - rect.left) * 10) / 10,
      y: Math.round((event.clientY - rect.top) * 10) / 10,
      pressure: Math.min(1, Math.max(0, pressure)),
      t: Math.round(event.timeStamp)
    };
  }

  pathData(points) {
    if (!points || points.length === 0) {
      return "";
    }
    let data = `M ${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length; i += 1) {
      data += ` L ${points[i].x} ${points[i].y}`;
    }
    if (points.length === 1) {
      data += ` L ${points[0].x + 0.01} ${points[0].y}`;
    }
    return data;
  }

  createStrokePath(stroke) {
    const path = createSvgElement("path", { class: "graphite-stroke" });
    path.setAttribute("d", this.pathData(stroke.points));
    return path;
  }

  createActivePath(points) {
    const path = createSvgElement("path", { class: "graphite-stroke graphite-stroke-active" });
    path.setAttribute("d", this.pathData(points));
    return path;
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
    for (const stroke of node.strokes || []) {
      nodeLayer.appendChild(this.createStrokePath(stroke));
    }
    this.nodeGroup.appendChild(nodeLayer);
  }

  renderAll() {
    if (!this.ready) {
      return;
    }
    emptyElement(this.debugGroup);
    emptyElement(this.nodeGroup);
    emptyElement(this.wetGroup);
    emptyElement(this.activeGroup);
    const nodes = this.engine.getNodes();
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    for (const node of nodes) {
      this.renderNode(node, nodeMap);
    }
    for (const stroke of this.engine.getWetStrokes()) {
      this.wetGroup.appendChild(this.createStrokePath(stroke));
    }
    this.updateHint();
  }

  updateHint() {
    if (!this.hintEl) {
      return;
    }
    const hasContent = this.engine.getWetStrokes().length > 0 || this.engine.getNodes().length > 0;
    this.hintEl.classList.toggle("is-hidden", hasContent || this.drawing);
  }

  onPointerDown(event) {
    if (!this.ready || this.drawing) {
      return;
    }
    if (!event.isPrimary || event.button !== 0) {
      return;
    }
    event.preventDefault();

    this.drawing = true;
    this.activePointerId = event.pointerId;
    this.cancelTimer();
    if (this.hintEl) {
      this.hintEl.classList.add("is-hidden");
    }
    this.svg.classList.add("is-drawing");

    const point = this.getPoint(event);
    this.ensureHeightFor(point.y);
    this.activePoints = [point];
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

    const point = this.getPoint(event);
    const last = this.activePoints[this.activePoints.length - 1];
    if (Math.abs(point.x - last.x) < 0.5 && Math.abs(point.y - last.y) < 0.5) {
      return;
    }

    this.activePoints.push(point);
    this.activePath.setAttribute("d", this.pathData(this.activePoints));
    this.ensureHeightFor(point.y);
  }

  onPointerEnd(event) {
    if (!this.drawing || event.pointerId !== this.activePointerId) {
      return;
    }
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
    if (delta === 0) {
      return;
    }
    const previous = this.scrollEl.scrollTop;
    this.scrollEl.scrollTop = previous + delta;
    if (this.scrollEl.scrollTop !== previous) {
      this.maybeGrow();
    }
  }

  finishStroke() {
    const points = this.activePoints;
    const path = this.activePath;
    const pointerId = this.activePointerId;

    this.drawing = false;
    this.activePoints = null;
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
      const stroke = this.engine.addStroke(points);
      if (stroke) {
        this.wetGroup.appendChild(this.createStrokePath(stroke));
        this.dirty = true;
      }
    }

    this.updateHint();
    this.startTimer();
  }

  onKeyDown(event) {
    if (this.app.workspace.activeLeaf !== this.leaf) {
      return;
    }
    if (!event.ctrlKey && !event.metaKey) {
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
    this.cancelTimer();
    const label = this.engine.undo();
    if (!label) {
      return;
    }
    this.renderAll();
    this.dirty = true;
    await this.saveNow();
  }

  async redo() {
    this.cancelTimer();
    const label = this.engine.redo();
    if (!label) {
      return;
    }
    this.renderAll();
    this.dirty = true;
    await this.saveNow();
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
  }

  updateTimerVisual(remainingMs) {
    const fraction = Math.max(0, Math.min(1, remainingMs / SAVE_DELAY_MS));
    this.timerRing.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE * (1 - fraction));
    this.timerText.textContent = String(Math.max(0, Math.ceil(remainingMs / 1000)));
  }

  completeTimer() {
    if (this.timerDone) {
      return;
    }
    this.timerDone = true;
    if (this.timerFrame) {
      cancelAnimationFrame(this.timerFrame);
      this.timerFrame = null;
    }
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }

    this.timerRing.style.strokeDashoffset = "0";
    this.timerText.textContent = "вњ“";
    this.timerEl.classList.add("is-done");
    this.compileAndSave();

    this.hideTimeout = setTimeout(() => {
      this.timerEl.classList.add("is-hidden");
      this.timerEl.classList.remove("is-done");
      this.hideTimeout = null;
    }, 1400);
  }

  async compileAndSave() {
    try {
      const record = this.engine.compileWetStrokes();
      if (record) {
        this.renderAll();
        this.dirty = true;
      }
    } catch (error) {
      console.error("Graphite Files: compilation failed", error);
      new Notice("РќРµ СѓРґР°Р»РѕСЃСЊ СЃРєРѕРјРїРёР»РёСЂРѕРІР°С‚СЊ РѕСЃС‚СЂРѕРІРєРё Graphite");
    }
    await this.saveNow();
  }

  cancelTimer() {
    if (this.timerFrame) {
      cancelAnimationFrame(this.timerFrame);
      this.timerFrame = null;
    }
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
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

  async saveNow() {
    if (!this.file || !this.dirty) {
      return;
    }
    try {
      await this.save(false);
    } catch (error) {
      console.error("Graphite Files: failed to save drawing", error);
      new Notice("РќРµ СѓРґР°Р»РѕСЃСЊ СЃРѕС…СЂР°РЅРёС‚СЊ С„Р°Р№Р» Graphite");
      return;
    }
    this.dirty = false;
  }

  applyDebugSettings(settings) {
    if (!this.engine || !settings) {
      return;
    }
    const changed = this.engine.configure({
      cellSize: settings.cellSize,
      paddingCells: settings.paddingCells,
      smoothingCells: settings.smoothingCells
    });
    if (changed && this.ready) {
      this.renderAll();
      this.adjustHeightToContent();
    }
  }

  applyLoadedDocument() {
    if (this.pendingCanvasHeight > 0) {
      this.setSurfaceHeight(Math.max(this.surfaceHeight, this.pendingCanvasHeight));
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
      this.dirty = false;
      if (this.ready) {
        this.applyLoadedDocument();
      }
      return;
    }
    const info = this.engine.load(data);
    this.lastSerializedData = data;
    this.pendingCanvasHeight = info.canvasHeight || 0;
    this.dirty = false;
    if (!this.ready) {
      return;
    }
    this.applyLoadedDocument();
  }

  getViewData() {
    const data = this.engine.serialize(this.surfaceHeight);
    this.lastSerializedData = data;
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
    this.drawing = false;
    this.activePoints = null;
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
        : DEFAULT_DEBUG_SETTINGS.smoothingCells
    };
    this.registerView(VIEW_TYPE, (leaf) => new GraphiteView(leaf, this));
    this.registerExtensions(EXTENSIONS, VIEW_TYPE);
    this.addSettingTab(new GraphiteDebugSettingsTab(this.app, this));
  }

  setDebugSettings(partial) {
    this.debugSettings = { ...this.debugSettings, ...partial };
    this.saveData(this.debugSettings);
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
    if (this.debugApplyTimer) {
      clearTimeout(this.debugApplyTimer);
      this.debugApplyTimer = null;
    }
  }
};
