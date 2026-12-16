const { bboxOfStrokes, pointInBBox, cellPairs, extractBoundary } = require("../../engine/geometry");
const { renderOverlay, corners } = require("./overlay");
const { StrokeLinkTool, STROKE_LINK_TOOL } = require("./stroke-link");
const { SpacingTool, SPACING_TOOL } = require("./spacing");
const { prepareStrokePath, handwritingStroke, OutlineBuffer } = require("../ink-outline");
const TRANSFORM_TAP_DRIFT_PX = 4;
const QUICK_EDIT = { id: "quick-edit", title: "Быстрое редактирование", hint: "Между полями — скрепка · поперёк поля или связи — ножницы" };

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
    this.selectedHighlightIds = [];
  }

  get busy() { return Boolean(this.gesture); }
  get quickEditing() { return this.mode === QUICK_EDIT.id; }
  get defersDocumentWork() { return Boolean(this.adapter?.defersDocumentWork); }

  get livePreview() {
    const session = this.gesture?.session;
    return session?.deferred && (session.selection.strokeIds.length || session.highlightFragmentIds?.size)
      ? { movingIds: new Set(session.selection.strokeIds), fragmentIds:session.highlightFragmentIds,
        highlightIds:session.selection.highlightIds, transform: session.transform || {} } : null;
  }

  beginQuickEdit() {
    if (this.busy || this.adapter || this.quickEditing || this.view.foldEditor?.session) return false;
    this.previousTool = { mode:this.mode, selectedIds:this.selectedIds, selectedHighlightIds:this.selectedHighlightIds };
    this.mode = QUICK_EDIT.id;
    this.selectedIds = []; this.selectedHighlightIds = []; this.bbox = null;
    this.view.resetSpaceTaps(); this.view.clearRecentPanInk();
    this.view.stopSmoothNavigation(); this.view.stopPanInertia();
    this.view.strokeLinks?.hideHover(); this.view.symbolSuggestion?.hide();
    this.view.scrollEl.classList.add("has-field-tool");
    this.view.syncVdbVisibility(); this.status(); this.render();
    return true;
  }

  endQuickEdit() {
    if (!this.quickEditing) return;
    this.cancelGesture();
    Object.assign(this, this.previousTool);
    this.previousTool = null;
    this.updateBBox();
    this.view.scrollEl.classList.toggle("has-field-tool", Boolean(this.mode));
    this.view.syncVdbVisibility(); this.status(); this.render();
    if (this.view.pendingCommentVisibility) this.view.refreshCommentVisibility();
  }

  activate(id, context) {
    if (this.view.markdownEmbeds?.reading) return false;
    if (id === "stroke-link" ? !context?.sourceIds?.length : !TOOL_DEFINITIONS.some(tool => tool.id === id)) return false;
    this.view.upperButton?.cancel();
    this.view.foldEditor?.close();
    this.view.tagPicker?.close();
    this.view.markdownEmbeds?.exitReading(); this.view.embedPicker?.close(); this.view.reservePanel?.close();
    this.view.resetSpaceTaps();
    this.cancelGesture(); this.view.abortActiveStroke(); this.view.cancelTimer();
    this.adapter?.destroy();this.adapter=null;
    this.mode = id; this.selectedIds = []; this.selectedHighlightIds = []; this.bbox = null;
    if(id==="stroke-link")this.adapter=new StrokeLinkTool(this,context);
    if(id==="spacing")this.adapter=new SpacingTool(this);
    this.view.strokeLinks?.reset({ preserveMenuExit: true });
    this.view.refreshLinkStyles?.();
    this.view.scrollEl.classList.add("has-field-tool");
    this.view.syncVdbVisibility();
    this.status(); this.render(); this.resumeTimer();
    return true;
  }

  deactivate() {
    this.view.upperButton?.cancel();
    this.view.resetSpaceTaps();
    if (this.view.pressMode === "tool" || (this.mode && this.view.pressMode === "pie")) this.view.abortActiveStroke();
    this.cancelGesture(); this.mode = null; this.selectedIds = []; this.selectedHighlightIds = []; this.bbox = null;
    this.adapter?.destroy();this.adapter=null;
    this.view.refreshLinkStyles?.();
    this.view.scrollEl.classList.remove("has-field-tool");
    this.view.syncVdbVisibility();
    this.status(); this.render();
    this.resumeTimer();
  }

  status(message) {
    this.view.beginnerHint?.invalidate();
    const tool = this.quickEditing ? QUICK_EDIT : this.mode==="stroke-link"?STROKE_LINK_TOOL:TOOL_DEFINITIONS.find(tool => tool.id === this.mode), element = this.view.toolStatusEl;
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
    if (this.selectedHighlightIds.length) {
      this.selectedHighlightIds = this.selectedHighlightIds.filter(id => this.view.engine.highlights.get(id) && this.view.engine.highlights.bounds(id));
      this.bbox = this.view.engine.highlights.bounds(this.selectedHighlightIds); return;
    }
    const nodes = this.selectedIds.map(id => this.view.engine.document.getNode(id)).filter(Boolean);
    this.selectedIds = nodes.map(node => node.id);
    const visible = nodes.map(node => this.view.engine.tools.resolver.interactionNode(node)).filter(Boolean);
    this.bbox = visible.length ? bboxOfStrokes(visible.flatMap(node => node.strokes)) : null;
  }

  get selectedTargets() { return this.selectedIds.map(id => ({kind:"field",id})).concat(this.selectedHighlightIds.map(id => ({kind:"highlight",id}))); }

  selectTarget(target) {
    this.selectedIds = target?.kind === "field" ? [target.id] : [];
    this.selectedHighlightIds = target?.kind === "highlight" ? [target.id] : [];
  }

  restoreSelection(session) {
    this.selectedIds = session.selection.nodeIds || [];
    this.selectedHighlightIds = session.selection.highlightIds || [];
  }

  pointerDown(event) {
    if(this.adapter)return this.adapter.pointerDown(event);
    if (!this.mode || !event.isPrimary || (event.button !== 0 && !(this.quickEditing && (event.buttons & 1)))) return false;
    if (this.busy) return true;
    this.view.resetSpaceTaps();
    event.preventDefault(); this.view.cancelTimer();
    const p = this.view.getPoint(event), radius = 14 / this.view.zoom, tools = this.view.engine.tools;
    let handle = -1;
    if (this.mode === "transform" && this.bbox) handle = corners(this.bbox).findIndex(q => Math.hypot(q.x - p.x, q.y - p.y) <= radius);
    const overlaps = this.mode === "transform" && handle < 0 ? tools.candidatesAt(p, 0) : [];
    const candidates = overlaps.length ? overlaps : this.mode === "transform" ? tools.candidatesAt(p,radius) : tools.resolver.at(p, radius);
    if (this.mode === "transform") {
      // A nearby field is selectable, but only actual shared field coverage
      // needs tap/drag arbitration. Scale handles always transform immediately.
      const tapIds = overlaps.length > 1 ? overlaps.map(node => node.id) : null;
      const tapTargets = tapIds ? overlaps : null;
      const tapIndex = tapTargets ? tapTargets.findIndex(target => this.selectedTargets.some(selected => selected.kind === target.kind && selected.id === target.id)) : -1;
      if (handle < 0 && (tapIds || !this.bbox || !pointInBBox(p.x, p.y, this.bbox) ||
        this.selectedHighlightIds.length && !candidates.some(target=>target.kind === "highlight" && this.selectedHighlightIds.includes(target.id)))) {
        const node = tapIds ? overlaps[Math.max(0, tapIndex)] : candidates[0];
        this.selectTarget(node);
      }
      if (!this.selectedTargets.length) { this.bbox = null; this.render(); this.resumeTimer(); return true; }
      if (this.view.engine.getNodes().some(node => !this.view.renderedNodes.has(node.id))) this.view.renderAll();
      const session = this.selectedHighlightIds.length ? tools.beginTargetTransform(this.selectedTargets[0],{deferred:true}) : tools.beginTransform(this.selectedIds, { deferred:true });
      this.selectedIds = session.nodeIds;
      this.bbox = session.selection.kind === "highlight" ? session.selection.bbox : bboxOfStrokes(session.originals.flatMap(node => node.strokes).filter(stroke => this.view.isStrokeVisible(stroke)));
      const boxCorners = corners(this.bbox), anchor = handle >= 0 ? boxCorners[(handle + 2) % 4] : null;
      this.gesture = { pointerId: event.pointerId, start: p, session, anchor, tapIds, tapTargets, tapIndex,
        selectionBBox: this.bbox,
        handlePoint: handle >= 0 ? boxCorners[handle] : null };
    } else {
      this.selectedIds = (this.mode === "paperclip" || this.quickEditing) && candidates[0] ? [candidates[0].id] : [];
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
      const nodeMap = document.nodeIndex, index = document.content;
      const sourceFor = original => index.owner.get(index.find(original.strokes[0].id));
      if (this.view.nodeViewport) this.view.syncNodeWindow(this.view.flashcards.viewport(),false,
        session.originals.map(node=>sourceFor(node)?.id));
      preview = { key, nodes:[], layers:[], temporary:[], placements:[], hidden:[], widthPaths:[], transforms:[] };
      for (const stroke of session.wetOriginals || []) {
        const path = this.view.strokePaths.get(stroke.id);
        if (path) { preview.layers.push(path); preview.widthPaths.push({ path, stroke, width:this.view.strokeWidth(stroke) }); }
      }
      for (const original of session.originals) {
        const source = sourceFor(original), rendered = this.view.renderedNodes.get(source.id);
        if (!rendered) continue;
        if (source.strokes.length === original.strokes.length) {
          preview.nodes.push(original);
          preview.layers.push(rendered.nodeLayer, rendered.debugLayer);
          for (const stroke of original.strokes) {
            const path = this.view.strokePaths.get(stroke.id);
            if (path) preview.widthPaths.push({ path, stroke, width: this.view.strokeWidth(stroke) });
          }
        } else {
          // A container may own only some strokes of a text node. Stage its
          // moving/stationary fragments without splitting the real document.
          for (const layer of [rendered.nodeLayer,rendered.debugLayer]) {
            preview.hidden.push({layer,visibility:layer.style.visibility}); layer.style.visibility = "hidden";
          }
          const stationary = session.draftNodes.find(node => node.id === source.id);
          for (const [node,moving] of [[stationary,false],[original,true]]) {
            const cells = document.computeNodeCells(node), padding = document.fieldPadding(node.strokes);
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
              for (let i = 0; i < visual.strokes.length; i++) if (paths[i])
                preview.widthPaths.push({ path:paths[i], stroke:visual.strokes[i], width:this.view.strokeWidth(visual.strokes[i]) });
            }
          }
        }
      }
      preview.transforms = preview.layers.map(layer => ({ layer, transform:layer.getAttribute("transform") }));
      for (const entry of preview.widthPaths) if (handwritingStroke(entry.stroke)) {
        entry.original = entry.path.getAttribute('d');
        entry.last = entry.original;
      }
      this.transformPreviews.set(key, preview);
    }
    this.transformPreview = preview;
    const { scale = 1, dx = 0, dy = 0, origin = { x:0, y:0 } } = session.transform || {};
    const matrix = `matrix(${scale} 0 0 ${scale} ${dx + origin.x * (1 - scale)} ${dy + origin.y * (1 - scale)})`;
    if (preview.matrix === matrix) return matrix;
    preview.matrix = matrix;
    for (const layer of preview.layers) layer.setAttribute("transform",matrix);
    // Geometry scales, visual pen width does not. Match the committed transform.
    for (const entry of preview.widthPaths) {
      const {path,stroke,width}=entry;
      if (preview.scale !== scale) path.style.setProperty("--graphite-stroke-width",String(width / scale));
      if (entry.original != null) {
        if (scale !== 1 && typeof TextDecoder !== 'undefined') this.outlineBuffer ||= new OutlineBuffer();
        const d = prepareStrokePath(stroke,width,{transform:session.transform || {},buffer:this.outlineBuffer}).d;
        if (entry.last !== d) {path.setAttribute('d',d);entry.last=d;}
      }
    }
    preview.scale = scale;
    const engine = this.view.engine;
    if (!preview.effects) {
      const strokes = engine.document.content.resolve(session.selection.strokeIds,true);
      preview.effects = { ids:new Set(session.selection.strokeIds),
        tags:strokes.some(s=>engine.tags.tags(s).length), callouts:strokes.some(s=>s.callout),
        cards:strokes.some(s=>engine.flashcards.forStroke(s)), embeds:strokes.some(s=>engine.embeds.forStroke(s)) };
    }
    const effects = preview.effects, moving = {movingIds:effects.ids,transform:session.transform || {}};
    const previous = this.lastPreviewEffects;
    if (effects.tags || previous?.tags) this.view.syncTagBackdrops(moving);
    if (effects.cards || previous?.cards) this.view.flashcards?.sync(moving);
    if (effects.callouts || previous?.callouts) this.view.syncCallouts?.(moving);
    // Always publish the selection, including direction changes within one
    // spacing gesture. A subsequent camera update needs the current transform.
    this.view.markdownEmbeds?.sync(moving,null,!!(effects.embeds || previous?.embeds || effects.cards || previous?.cards));
    if (engine.document.highlights.length) this.view.highlightRenderer?.sync({moving:session});
    this.lastPreviewEffects = effects;
    return matrix;
  }

  restoreTransformPreview(preview) {
    preview.matrix = null;
    preview.scale = null;
    for (const { layer, transform } of preview.transforms) {
      if (transform === null) layer.removeAttribute("transform"); else layer.setAttribute("transform",transform);
    }
    for (const entry of preview.widthPaths) {
      entry.path.style.setProperty("--graphite-stroke-width",String(entry.width));
      if (entry.original != null && entry.last !== entry.original) {
        entry.path.setAttribute('d',entry.original);entry.last=entry.original;
      }
    }
    for (const layer of preview.temporary) layer.parentNode?.removeChild(layer);
    for (const {layer,visibility} of preview.hidden) layer.style.visibility = visibility || "";
  }

  clearTransformPreview() {
    const preview = this.transformPreview;
    if (!preview && !this.transformPreviews) return;
    if (preview) this.restoreTransformPreview(preview);
    this.transformPreview = null;
    this.transformPreviews = null; this.previewSession = null;
    this.outlineBuffer = null;
    this.lastPreviewEffects = null;
    if (this.view.engine.tags?.all.length) this.view.syncTagBackdrops();
    this.view.syncCallouts?.();
    this.view.flashcards?.sync();
    this.view.markdownEmbeds?.sync(null);
    this.view.highlightRenderer?.sync();
  }

  applyFieldGesture(gesture) {
    const { points, start, fromId } = gesture, { engine, zoom } = this.view;
    if (this.quickEditing && !points.some(p => Math.hypot(p.x-start.x,p.y-start.y)*zoom > TRANSFORM_TAP_DRIFT_PX)) {
      this.selectedIds = []; this.status(); return false;
    }
    if (this.mode !== "scissors" && fromId) {
      const targets = engine.tools.resolver.at(points.at(-1), 18 / zoom);
      // Never reach through the starting field to another coincident layer in auto mode.
      const target = this.quickEditing ? targets[0] : targets.find(node => node.id !== fromId);
      if (target && target.id !== fromId) {
        const merged = engine.tools.mergeFields([fromId, target.id]);
        this.selectedIds = merged ? [merged.id] : [];
        this.status(merged ? "Поля сшиты" : "Не удалось сшить поля");
        return Boolean(merged);
      }
    }
    if (this.mode === "paperclip") {
      this.selectedIds = []; this.status("Начните и закончите линию в двух разных полях"); return false;
    }
    const result = engine.tools.separateFields(points);
    this.selectedIds = result?.nodeIds || [];
    this.status(result ? "Поля разделены" : "Разрез не разделил поле или связь");
    return Boolean(result);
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
          this.selectTarget(gesture.tapTargets[(gesture.tapIndex + 1) % gesture.tapTargets.length]);
        } else {
          changed = gesture.session.commit();
          if (!changed) this.restoreSelection(gesture.session);
        }
      } else changed = this.applyFieldGesture(gesture);
    } catch (error) {
      gesture.session?.cancel();
      if (gesture.session) this.restoreSelection(gesture.session);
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
    if (gesture.session) this.restoreSelection(gesture.session);
    this.updateBBox(); this.render();
    this.resumeTimer();
  }

  keyDown(event) {
    if (this.adapter?.keyDown?.(event)) return true;
    if (this.mode === "transform" && !this.busy && this.selectedHighlightIds.length && !event.isComposing &&
      ["Delete","Backspace"].includes(event.code || event.key) && !event.metaKey && !event.ctrlKey && !event.altKey &&
      !event.target?.isContentEditable && !/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "") &&
      !event.target?.closest?.('input,textarea,select,[contenteditable="true"],[role="textbox"]') &&
      (!event.target || event.target === this.view.svg || this.view.scrollEl.contains?.(event.target))) {
      event.preventDefault(); event.stopPropagation(); return this.deleteSelectedHighlights();
    }
    if (!this.mode || event.code !== "Escape") return false;
    event.preventDefault(); event.stopPropagation();
    if (this.busy) { this.cancelGesture(); this.resumeTimer(); } else this.deactivate();
    return true;
  }

  deleteSelectedHighlights() {
    if (this.mode !== "transform" || this.busy || !this.selectedHighlightIds.length) return false;
    this.view.cancelPreviewWork?.();
    const changed = this.view.engine.highlights.delete(this.selectedHighlightIds);
    if (!changed) return false;
    this.selectedHighlightIds = []; this.bbox = null; this.view.renderAll();
    this.view.markDirty(); this.view.adjustHeightToContent(); this.view.saveNow(); this.render(); return true;
  }

  renderHighlightDelete(layer,box) {
    if (!this.selectedHighlightIds.length || this.busy || !box) return;
    const size = 28/this.view.zoom, x = box.maxX+10/this.view.zoom, y = box.minY-size-8/this.view.zoom;
    const button = this.svg("g",{role:"button",tabindex:0,"aria-label":"Удалить пометку","data-highlight-delete":"true","pointer-events":"all"});
    button.style?.setProperty("pointer-events","all");
    button.style?.setProperty("touch-action","none");
    button.appendChild(this.svg("rect",{x,y,width:size,height:size,rx:5/this.view.zoom,
      fill:"var(--graphite-surface, white)",stroke:"var(--graphite-text, #333)","stroke-width":1/this.view.zoom}));
    const text = this.svg("text",{x:x+size/2,y:y+size*.72,"text-anchor":"middle",fill:"var(--graphite-text, #333)","font-size":22/this.view.zoom});
    text.textContent = "×"; button.appendChild(text);
    let pointer = null;
    const consume = event => { event.preventDefault(); event.stopPropagation(); };
    button.addEventListener?.("pointerdown",event => {
      consume(event); if (event.isPrimary && event.button === 0) { pointer = event.pointerId; button.setPointerCapture?.(pointer); }
    });
    button.addEventListener?.("pointerup",event => { consume(event); if (pointer === event.pointerId) { pointer = null; this.deleteSelectedHighlights(); } });
    for (const type of ["pointercancel","lostpointercapture"]) button.addEventListener?.(type,event => { consume(event); pointer = null; });
    button.addEventListener?.("click",event => { consume(event); if (event.detail === 0) this.deleteSelectedHighlights(); });
    button.addEventListener?.("keydown",event => {
      if (event.code === "Space") { this.view.scrollEl.focus?.({preventScroll:true}); return; }
      if (["Enter","Delete","Backspace"].includes(event.code)) { consume(event); this.deleteSelectedHighlights(); }
    });
    layer.appendChild(button);
  }

  stableData(data) {
    const state = this.gesture?.session?.before;
    if (!state || this.gesture.session.deferred) return data;
    const tree=JSON.parse(data);
    const {fieldState,contact,...snapshot}=require('../../engine/history').expandFields(state,tree.nodes);
    return JSON.stringify({...tree,...snapshot});
  }

  resumeTimer() { if (this.view.ready && (this.view.dirty || this.view.engine.getWetStrokes().length)) this.view.startTimer(); }
  render() { if(this.view.foldEditor?.session){this.view.foldEditor.refresh();return;}if(this.adapter){this.adapter.render();return;}this.renderTransformPreview(); renderOverlay(this); }
  destroy() { this.deactivate(); }
}

module.exports = { ToolHost, TOOL_DEFINITIONS };
