const { bboxOfStrokes, pointInBBox, cellPairs, extractBoundary } = require("../../engine/geometry");
const { renderOverlay, corners } = require("./overlay");
const { StrokeLinkTool, STROKE_LINK_TOOL } = require("./stroke-link");
const { SpacingTool, SPACING_TOOL } = require("./spacing");
const TRANSFORM_TAP_DRIFT_PX = 4;

const TOOL_DEFINITIONS = Object.freeze([
  Object.freeze({ id: "transform", title: "Режим трансформации", icon: "move", hint: "Перенос · ручки: масштаб · тап на пересечении: выбор слоя · два нажатия нижней кнопки пера / Space: выход" }),
  Object.freeze({ id: "scissors", title: "Ножницы", icon: "scissors", hint: "Проведите поперёк VDB-поля, моста или пунктирной связи · два нажатия нижней кнопки пера / Space: выход" }),
  Object.freeze({ id: "paperclip", title: "Скрепка", icon: "paperclip", hint: "Проведите от одного VDB-поля к другому · два нажатия нижней кнопки пера / Space: выход" }),
  SPACING_TOOL
]);

class ToolHost {
  constructor(view, { svg, requestFrame, cancelFrame }) {
    this.view = view; this.svg = svg; this.requestFrame = requestFrame; this.cancelFrame = cancelFrame;
    this.mode = null; this.selectedIds = []; this.bbox = null; this.gesture = null; this.frame = null;
  }

  get busy() { return Boolean(this.gesture); }
  get defersDocumentWork() { return Boolean(this.adapter?.defersDocumentWork); }

  get livePreview() {
    const session = this.gesture?.session;
    return session?.deferred && session.selection.strokeIds.length
      ? { movingIds: new Set(session.selection.strokeIds), transform: session.transform || {} } : null;
  }

  activate(id, context) {
    if (this.view.markdownEmbeds?.reading) return false;
    if (id === "stroke-link" ? !context?.sourceIds?.length : !TOOL_DEFINITIONS.some(tool => tool.id === id)) return false;
    this.view.foldEditor?.close();
    this.view.tagPicker?.close();
    this.view.markdownEmbeds?.exitReading(); this.view.embedPicker?.close(); this.view.reservePanel?.close();
    this.view.resetSpaceTaps();
    this.cancelGesture(); this.view.abortActiveStroke(); this.view.cancelTimer();
    this.adapter?.destroy();this.adapter=null;
    this.mode = id; this.selectedIds = []; this.bbox = null;
    if(id==="stroke-link")this.adapter=new StrokeLinkTool(this,context);
    if(id==="spacing")this.adapter=new SpacingTool(this);
    this.view.strokeLinks?.reset({ preserveMenuExit: true });
    this.view.refreshLinkStyles?.();
    this.view.scrollEl.classList.add("has-field-tool");
    this.status(); this.render(); this.resumeTimer();
    return true;
  }

  deactivate() {
    this.view.resetSpaceTaps();
    if (this.view.pressMode === "tool" || (this.mode && this.view.pressMode === "pie")) this.view.abortActiveStroke();
    this.cancelGesture(); this.mode = null; this.selectedIds = []; this.bbox = null;
    this.adapter?.destroy();this.adapter=null;
    this.view.refreshLinkStyles?.();
    this.view.scrollEl.classList.remove("has-field-tool"); this.status(); this.render();
    this.resumeTimer();
  }

  status(message) {
    const tool = this.mode==="stroke-link"?STROKE_LINK_TOOL:TOOL_DEFINITIONS.find(tool => tool.id === this.mode), element = this.view.toolStatusEl;
    if (!element) return;
    element.hidden = !tool;
    element.textContent = tool ? `${tool.title} · ${message || tool.hint}` : "";
    element.setAttribute("title", tool ? `${tool.title}. Нажмите, чтобы вернуться к письму.` : "");
  }

  updateBBox() {
    const session = this.gesture?.session;
    if (session?.deferred) {
      const { scale = 1, dx = 0, dy = 0, origin = { x:0, y:0 } } = session.transform || {};
      const box = this.gesture.selectionBBox || session.selection.bbox;
      if (!box) { this.bbox = null; return; }
      this.bbox = { minX:origin.x + (box.minX - origin.x) * scale + dx,
        minY:origin.y + (box.minY - origin.y) * scale + dy,
        maxX:origin.x + (box.maxX - origin.x) * scale + dx,
        maxY:origin.y + (box.maxY - origin.y) * scale + dy };
      return;
    }
    const nodes = this.selectedIds.map(id => this.view.engine.document.getNode(id)).filter(Boolean);
    this.selectedIds = nodes.map(node => node.id);
    const visible = nodes.map(node => this.view.engine.tools.resolver.interactionNode(node)).filter(Boolean);
    this.bbox = visible.length ? bboxOfStrokes(visible.flatMap(node => node.strokes)) : null;
  }

  pointerDown(event) {
    if(this.adapter)return this.adapter.pointerDown(event);
    if (!this.mode || event.button !== 0 || !event.isPrimary) return false;
    if (this.busy) return true;
    this.view.resetSpaceTaps();
    event.preventDefault(); this.view.cancelTimer();
    const p = this.view.getPoint(event), radius = 14 / this.view.zoom, tools = this.view.engine.tools;
    let handle = -1;
    if (this.mode === "transform" && this.bbox) handle = corners(this.bbox).findIndex(q => Math.hypot(q.x - p.x, q.y - p.y) <= radius);
    const overlaps = this.mode === "transform" && handle < 0 ? tools.resolver.at(p, 0) : [];
    const candidates = overlaps.length ? overlaps : tools.resolver.at(p, radius);
    if (this.mode === "transform") {
      // A nearby field is selectable, but only actual shared field coverage
      // needs tap/drag arbitration. Scale handles always transform immediately.
      const tapIds = overlaps.length > 1 ? overlaps.map(node => node.id) : null;
      const tapIndex = tapIds ? tapIds.findIndex(id => this.selectedIds.includes(id)) : -1;
      if (handle < 0 && (tapIds || !this.bbox || !pointInBBox(p.x, p.y, this.bbox))) {
        const node = tapIds ? overlaps[Math.max(0, tapIndex)] : candidates[0];
        this.selectedIds = node ? [node.id] : [];
      }
      if (!this.selectedIds.length) { this.bbox = null; this.render(); this.resumeTimer(); return true; }
      if (this.view.engine.getNodes().some(node => !this.view.renderedNodes.has(node.id))) this.view.renderAll();
      const session = tools.beginTransform(this.selectedIds, { deferred:true });
      this.selectedIds = session.nodeIds;
      this.bbox = bboxOfStrokes(session.originals.flatMap(node => node.strokes).filter(stroke => this.view.isStrokeVisible(stroke)));
      const boxCorners = corners(this.bbox), anchor = handle >= 0 ? boxCorners[(handle + 2) % 4] : null;
      this.gesture = { pointerId: event.pointerId, start: p, session, anchor, tapIds, tapIndex,
        selectionBBox: this.bbox,
        handlePoint: handle >= 0 ? boxCorners[handle] : null };
    } else {
      this.selectedIds = this.mode === "paperclip" && candidates[0] ? [candidates[0].id] : [];
      this.gesture = { pointerId: event.pointerId, start: p, points: [p], fromId: this.selectedIds[0] };
    }
    try { this.view.svg.setPointerCapture(event.pointerId); }
    catch (error) { this.cancelGesture(); this.resumeTimer(); console.error("Graphite: tool pointer capture failed", error); }
    this.render(); return true;
  }

  pointerMove(event) {
    if(this.adapter)return this.adapter.pointerMove(event);
    if (!this.mode) return false;
    const gesture = this.gesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return true;
    event.preventDefault();
    const p = this.view.getPoint(event);
    if (gesture.session) {
      const dx = p.x - gesture.start.x, dy = p.y - gesture.start.y;
      if (gesture.tapIds && !gesture.moved) {
        const samples = [...(event.getCoalescedEvents?.() || []), event];
        if (!samples.some(sample => {
          const point = this.view.getPoint(sample);
          return Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) * this.view.zoom > TRANSFORM_TAP_DRIFT_PX;
        })) return true;
      }
      gesture.moved = true;
      if (gesture.anchor) {
        const vx = gesture.handlePoint.x - gesture.anchor.x, vy = gesture.handlePoint.y - gesture.anchor.y;
        const scale = Math.max(0.02, Math.min(100, 1 + (dx * vx + dy * vy) / Math.max(1, vx * vx + vy * vy)));
        gesture.pending = { scale, origin: gesture.anchor };
      } else gesture.pending = { dx, dy };
      if (this.frame === null) this.frame = this.requestFrame(() => { this.frame = null; this.flushTransform(); });
    } else {
      const samples = event.getCoalescedEvents?.() || [];
      for (const sample of [...samples, event]) {
        const point = this.view.getPoint(sample), last = gesture.points.at(-1);
        if (Math.hypot(point.x - last.x, point.y - last.y) * this.view.zoom >= 1) gesture.points.push(point);
      }
      this.render();
    }
    return true;
  }

  flushTransform() {
    const gesture = this.gesture;
    if (!gesture?.pending) return;
    gesture.session.update(gesture.pending); gesture.pending = null;
    this.updateBBox(); this.render();
  }

  renderTransformPreview(session = this.gesture?.session) {
    if (!session?.deferred) return;
    const key = session.previewKey || session;
    if (this.previewSession && this.previewSession !== session) this.clearTransformPreview();
    this.previewSession = session;
    this.transformPreviews ||= new Map();
    if (this.transformPreview && this.transformPreview.key !== key) {
      this.restoreTransformPreview(this.transformPreview); this.transformPreview = null;
    }
    let preview = this.transformPreview;
    if (!preview) {
      preview = this.transformPreviews.get(key);
      if (preview) {
        for (const { layer, parent, before } of preview.placements) parent.insertBefore(layer, before);
        for (const { layer } of preview.hidden) layer.style.visibility = "hidden";
      }
    }
    if (!preview) {
      const document = this.view.engine.document;
      this.previewSources ||= { nodeMap:new Map(document.nodes.map(node => [node.id,node])),
        sourceByStroke:new Map(document.nodes.flatMap(node => node.strokes.map(stroke => [stroke.id,node]))) };
      const { nodeMap, sourceByStroke } = this.previewSources;
      preview = { key, nodes:[], layers:[], temporary:[], placements:[], hidden:[], widthPaths:[], transforms:[] };
      for (const stroke of session.wetOriginals || []) {
        const path = this.view.strokePaths.get(stroke.id);
        if (path) { preview.layers.push(path); preview.widthPaths.push({ path, width:this.view.strokeWidth(stroke) }); }
      }
      for (const original of session.originals) {
        const source = sourceByStroke.get(original.strokes[0].id), rendered = this.view.renderedNodes.get(source.id);
        if (!rendered) continue;
        if (source.strokes.length === original.strokes.length) {
          preview.nodes.push(original);
          preview.layers.push(rendered.nodeLayer, rendered.debugLayer);
          for (const stroke of original.strokes) {
            const path = this.view.strokePaths.get(stroke.id);
            if (path) preview.widthPaths.push({ path, width: this.view.strokeWidth(stroke) });
          }
        } else {
          // A container may own only some strokes of a text node. Stage its
          // moving/stationary fragments without splitting the real document.
          for (const layer of [rendered.nodeLayer,rendered.debugLayer]) {
            preview.hidden.push({layer,visibility:layer.style.visibility}); layer.style.visibility = "hidden";
          }
          const stationary = session.draftNodes.find(node => node.id === source.id);
          for (const [node,moving] of [[stationary,false],[original,true]]) {
            const cells = document.computeNodeCells(node), padding = document.getPaddingCells();
            const visual = { ...node, vdb:{ cellSize:document.cellSize, paddingCells:padding, cells:cellPairs(cells),
              boundary:cellPairs(extractBoundary(document.nodeBoundaryCells(node,cells,padding))) } };
            const fragment = this.view.renderNode(visual,nodeMap,true);
            this.view.nodeGroup.insertBefore(fragment.nodeLayer,rendered.nodeLayer);
            this.view.debugGroup.insertBefore(fragment.debugLayer,rendered.debugLayer);
            preview.temporary.push(fragment.nodeLayer,fragment.debugLayer);
            preview.placements.push({ layer:fragment.nodeLayer, parent:this.view.nodeGroup, before:rendered.nodeLayer },
              { layer:fragment.debugLayer, parent:this.view.debugGroup, before:rendered.debugLayer });
            if (moving) {
              preview.nodes.push(visual); preview.layers.push(fragment.nodeLayer,fragment.debugLayer);
              const paths = [...fragment.nodeLayer.children].filter(path => (path.getAttribute("class") || "").split(/\s+/).includes("graphite-stroke"));
              for (let i = 0; i < visual.strokes.length; i++) preview.widthPaths.push({ path: paths[i], width: this.view.strokeWidth(visual.strokes[i]) });
            }
          }
        }
      }
      preview.transforms = preview.layers.map(layer => ({ layer, transform:layer.getAttribute("transform") }));
      this.transformPreviews.set(key, preview);
    }
    this.transformPreview = preview;
    const { scale = 1, dx = 0, dy = 0, origin = { x:0, y:0 } } = session.transform || {};
    const matrix = `matrix(${scale} 0 0 ${scale} ${dx + origin.x * (1 - scale)} ${dy + origin.y * (1 - scale)})`;
    for (const layer of preview.layers) layer.setAttribute("transform",matrix);
    // Geometry scales, visual pen width does not. Match the committed transform.
    for (const { path, width } of preview.widthPaths) path.style.setProperty("--graphite-stroke-width", String(width / scale));
    const moving = { movingIds:new Set(session.selection.strokeIds), transform:session.transform || {} };
    if (this.view.engine.tags?.all.length) this.view.syncTagBackdrops(moving);
    this.view.flashcards?.sync(moving);
    this.view.syncCallouts?.(moving);
    this.view.markdownEmbeds?.sync(moving);
    return matrix;
  }

  restoreTransformPreview(preview) {
    for (const { layer, transform } of preview.transforms) {
      if (transform === null) layer.removeAttribute("transform"); else layer.setAttribute("transform",transform);
    }
    for (const { path, width } of preview.widthPaths) path.style.setProperty("--graphite-stroke-width", String(width));
    for (const layer of preview.temporary) layer.parentNode?.removeChild(layer);
    for (const {layer,visibility} of preview.hidden) layer.style.visibility = visibility || "";
  }

  clearTransformPreview() {
    const preview = this.transformPreview;
    if (!preview && !this.transformPreviews) return;
    if (preview) this.restoreTransformPreview(preview);
    this.transformPreview = null;
    this.transformPreviews = null; this.previewSession = null; this.previewSources = null;
    if (this.view.engine.tags?.all.length) this.view.syncTagBackdrops();
    this.view.syncCallouts?.();
    this.view.flashcards?.sync();
    this.view.markdownEmbeds?.sync(null);
  }

  pointerUp(event) {
    if(this.adapter)return this.adapter.pointerUp(event);
    if (!this.mode) return false;
    if (!this.gesture || this.gesture.pointerId !== event.pointerId) return true;
    event.preventDefault();
    if (event.type === "pointercancel" || event.type === "lostpointercapture") { this.cancelGesture(); this.resumeTimer(); return true; }
    this.pointerMove(event);
    if (this.frame !== null) this.cancelFrame(this.frame);
    this.frame = null; this.flushTransform();
    const gesture = this.gesture;
    let changed = false;
    try {
      if (gesture.session) {
        if (gesture.tapIds && !gesture.moved) {
          gesture.session.cancel();
          this.selectedIds = [gesture.tapIds[(gesture.tapIndex + 1) % gesture.tapIds.length]];
        } else {
          changed = gesture.session.commit();
          if (!changed) this.selectedIds = gesture.session.selection.nodeIds;
        }
      }
      else if (this.mode === "scissors") {
        const result = this.view.engine.tools.separateFields(gesture.points);
        changed = Boolean(result); this.selectedIds = result?.nodeIds || [];
        this.status(changed ? "Поля разделены" : "Разрез не разделил поле или связь");
      } else {
        const last = gesture.points.at(-1), targets = this.view.engine.tools.resolver.at(last, 18 / this.view.zoom);
        const target = targets.find(node => node.id !== gesture.fromId);
        const merged = target && gesture.fromId ? this.view.engine.tools.mergeFields([gesture.fromId, target.id]) : null;
        changed = Boolean(merged); this.selectedIds = merged ? [merged.id] : [];
        this.status(merged ? "Поля сшиты" : "Начните и закончите линию в двух разных полях");
      }
    } catch (error) {
      gesture.session?.cancel();
      if (gesture.session) this.selectedIds = gesture.session.selection.nodeIds;
      this.status("Не удалось применить инструмент");
      console.error("Graphite: field tool failed", error);
    } finally {
      this.clearTransformPreview();
      this.gesture = null;
      this.release(gesture.pointerId);
    }
    this.updateBBox(); this.view.renderAll();
    if (changed) { this.view.markDirty(); this.view.adjustHeightToContent(); this.view.saveNow(); }
    this.resumeTimer(); return true;
  }

  release(pointerId) {
    if (this.view.svg.hasPointerCapture(pointerId)) this.view.svg.releasePointerCapture(pointerId);
  }

  cancelGesture({ releasePointer = true } = {}) {
    if(this.adapter){this.adapter.cancelGesture({releasePointer});return;}
    if (this.frame !== null) this.cancelFrame(this.frame);
    this.frame = null;
    const gesture = this.gesture;
    this.gesture = null;
    if (!gesture) return;
    gesture.session?.cancel(); this.clearTransformPreview();
    if (releasePointer) this.release(gesture.pointerId);
    if (gesture.session) this.selectedIds = gesture.session.selection.nodeIds;
    this.updateBBox(); this.render();
    this.resumeTimer();
  }

  keyDown(event) {
    if (this.adapter?.keyDown?.(event)) return true;
    if (!this.mode || event.code !== "Escape") return false;
    event.preventDefault(); event.stopPropagation();
    if (this.busy) { this.cancelGesture(); this.resumeTimer(); } else this.deactivate();
    return true;
  }

  stableData(data) {
    const state = this.gesture?.session?.before;
    if (!state || this.gesture.session.deferred) return data;
    return JSON.stringify({ ...JSON.parse(data), ...state });
  }

  resumeTimer() { if (this.view.ready && this.view.engine.getWetStrokes().length) this.view.startTimer(); }
  render() { if(this.view.foldEditor?.session){this.view.foldEditor.refresh();return;}if(this.adapter){this.adapter.render();return;}this.renderTransformPreview(); renderOverlay(this); }
  destroy() { this.deactivate(); }
}

module.exports = { ToolHost, TOOL_DEFINITIONS };
