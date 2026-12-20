const { tr } = require("../../engine/i18n");
const { bboxOfStrokes, pointInBBox, cellPairs, extractBoundary } = require("../../engine/geometry");
const { renderOverlay, updateGesturePath, corners } = require("./overlay");
const { StrokeLinkTool, STROKE_LINK_TOOL } = require("./stroke-link");
const { SpacingTool, SPACING_TOOL } = require("./spacing");
const { prepareStrokePath, handwritingStroke, PreviewOutline } = require("../ink-outline");
const TRANSFORM_TAP_DRIFT_PX = 4;
const WINDOWED_OUTLINES = 64;
const QUICK_EDIT = { id: "quick-edit", get title() { return tr("Быстрое редактирование", "Quick Edit"); }, get hint() { return tr("Между полями — скрепка · поперёк поля или связи — ножницы", "Paperclip: draw between fields · Scissors: draw across a field or link"); } };

function beforeGesture(tree,state) {
  const {fieldState,contact,...snapshot}=require('../../engine/history').expandFields(state,tree.nodes);
  return {...tree,...snapshot};
}

// The split preview normally paints stationary strokes first. Reuse mounted
// paths only for ordinary ink with a clear gap that grows with this motion.
// That preserves painter order even when the moving strokes came first.
function spacingPaths(view, session, rendered, moving) {
  if (!session.direction || rendered.showText || rendered.comments?.length ||
      !rendered.entries || rendered.entries.length < 32 || moving.strokes.length > 256) return null;
  const vertical = session.direction === 'down' || session.direction === 'up';
  const sign = session.direction === 'down' || session.direction === 'right' ? 1 : -1;
  const axis = vertical ? 'y' : 'x', selected = new Set(moving.strokes.map(stroke => stroke.id));
  let first = Infinity, last = -Infinity;
  const paths = [];
  for (const {stroke,path} of rendered.entries) {
    if (stroke.primitive || stroke.symbol || stroke.arrow || stroke.callout || handwritingStroke(stroke) ||
        path.parentNode !== rendered.nodeLayer || path.hasAttribute('transform') || path.hasAttribute('mask') ||
        path.hasAttribute('clip-path') || view.engine.flashcards.forStroke(stroke) || view.engine.embeds.forStroke(stroke)) return null;
    const included = selected.has(stroke.id), pad = view.strokeWidth(stroke) / 2 + .012 + 2 / view.zoom;
    for (const p of stroke.points) {
      const position = sign * p[axis];
      if (included) first = Math.min(first, position - pad);
      else last = Math.max(last, position + pad);
    }
    if (included) paths.push(path);
    if (!(first > last)) return null;
  }
  return paths.length === selected.size && Number.isFinite(first) && Number.isFinite(last) ? paths : null;
}

// A contiguous run can move under one matrix while retaining its exact slot
// in the field. Short or interleaved runs cost less to transform individually.
// Keep the original layout when pressure paths are invalidated every frame.
function stageSpacingPaths(host, preview, rendered, paths, movingOutlines) {
  const parent=rendered.nodeLayer, first=rendered.entries.findIndex(entry=>entry.path===paths[0]);
  if (movingOutlines || paths.length<16 || parent.children.length!==rendered.entries.length ||
      !paths.every((path,i)=>parent.children[first+i]===path)) {
    preview.layers.push(...paths);
    return;
  }
  const group=host.svg('g',{});
  const run={parent,group,paths};
  (preview.runs ||= []).push(run);
  mountSpacingRun(run);
  preview.layers.push(group);
}

function mountSpacingRun({parent,group,paths}) {
  parent.insertBefore(group,paths[0]);
  for (const path of paths) group.appendChild(path);
}

const TOOL_DEFINITIONS = Object.freeze([
  Object.freeze({ id: "transform", get title() { return tr("Режим трансформации", "Transform mode"); }, icon: "move", get hint() { return tr("Перенос · ручки: масштаб · тап на пересечении: выбор слоя", "Drag to move · Drag handles to resize · Tap an overlap to choose a layer"); } }),
  Object.freeze({ id: "scissors", get title() { return tr("Ножницы", "Scissors"); }, icon: "scissors", get hint() { return tr("Проведите поперёк VDB-поля, моста или пунктирной связи", "Draw across a VDB field, a bridge, or a dotted link"); } }),
  Object.freeze({ id: "paperclip", get title() { return tr("Скрепка", "Paperclip"); }, icon: "paperclip", get hint() { return tr("Проведите от одного VDB-поля к другому", "Draw from one VDB field to another"); } }),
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
    this.view.resetLowerTaps(); this.view.clearRecentPanInk();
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
    if (this.view.singleButton?.busy) this.view.inputRouter.cancelSingle();
    this.view.hardwareEraser?.cancel();
    this.view.foldEditor?.close();
    this.view.tagPicker?.close();
    this.view.markdownEmbeds?.exitReading(); this.view.embedPicker?.close(); this.view.reservePanel?.close();
    this.view.resetLowerTaps();
    this.cancelGesture(); this.view.abortActiveStroke(); this.view.pauseRecognition();
    this.adapter?.destroy();this.adapter=null;
    this.mode = id; this.selectedIds = []; this.selectedHighlightIds = []; this.bbox = null;
    if(id==="stroke-link")this.adapter=new StrokeLinkTool(this,context);
    if(id==="spacing")this.adapter=new SpacingTool(this);
    this.view.strokeLinks?.reset({ preserveMenuExit: true });
    this.view.refreshLinkStyles?.();
    this.view.scrollEl.classList.add("has-field-tool");
    this.view.syncVdbVisibility();
    this.status(); this.render(); this.resumeRecognition();
    return true;
  }

  deactivate() {
    this.view.upperButton?.cancel();
    if (this.view.singleButton?.busy) this.view.inputRouter.cancelSingle();
    this.view.hardwareEraser?.cancel();
    this.view.resetLowerTaps();
    if (this.view.pressMode === "tool" || (this.mode && this.view.pressMode === "pie")) this.view.abortActiveStroke();
    this.cancelGesture(); this.mode = null; this.selectedIds = []; this.selectedHighlightIds = []; this.bbox = null;
    this.adapter?.destroy();this.adapter=null;
    this.view.refreshLinkStyles?.();
    this.view.scrollEl.classList.remove("has-field-tool");
    this.view.syncVdbVisibility();
    this.status(); this.render();
    this.resumeRecognition();
  }

  status(message) {
    this.view.beginnerHint?.invalidate();
    const tool = this.quickEditing ? QUICK_EDIT : this.mode==="stroke-link"?STROKE_LINK_TOOL:TOOL_DEFINITIONS.find(tool => tool.id === this.mode), element = this.view.toolStatusEl;
    if (!element) return;
    element.hidden = !tool;
    let exit='';
    if (tool && !message && tool!==QUICK_EDIT && tool!==SPACING_TOOL) {
      const {singleButton,INPUT_DEFAULTS}=require('../input/input-profile');
      const {bindingLabel}=require('../input/binding-codes');
      const input=this.view.input || INPUT_DEFAULTS;
      exit=tr(" · два нажатия {0}{1}: выход", " · Press {0}{1} twice to exit", singleButton(input)?'':tr("нижней кнопки пера / ", "the lower pen button or "), bindingLabel(input.lower));
    }
    element.textContent = tool ? `${tool.title} · ${message || tool.hint}${exit}` : "";
    element.setAttribute("title", tool ? tr("{0}. Нажмите, чтобы вернуться к письму.", "{0}. Tap to go back to writing.", tool.title) : "");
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
    this.view.resetLowerTaps();
    event.preventDefault(); this.view.pauseRecognition();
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
      if (!this.selectedTargets.length) { this.bbox = null; this.render(); this.resumeRecognition(); return true; }
      if (!this.view.nodeViewport && this.view.engine.getNodes().some(node => !this.view.renderedNodes.has(node.id))) this.view.renderAll();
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
    catch (error) { this.cancelGesture(); this.resumeRecognition(); console.error("Graphite: tool pointer capture failed", error); }
    this.render(); return true;
  }

  pointerMove(event) {
    if(this.adapter)return this.adapter.pointerMove(event);
    if (!this.mode) return false;
    const gesture = this.gesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return true;
    event.preventDefault();
    if (gesture.session) {
      const p = this.view.getPoint(event);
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
      const rect = this.view.zoomPreview ? null : this.view.svg.getBoundingClientRect();
      for (let i=0; i<=samples.length; i++) {
        const point = this.view.getPoint(i===samples.length ? event : samples[i],rect), last = gesture.points.at(-1);
        if (Math.hypot(point.x - last.x, point.y - last.y) * this.view.zoom >= 1) gesture.points.push(point);
      }
      // Hit testing consumes all packets immediately, including pointerup.
      // Only the visible line needs a frame. Leave field decoration attached.
      if (this.frame===null && gesture.drawn!==gesture.points.length) this.frame=this.requestFrame(()=>{
        this.frame=null;
        if (this.gesture===gesture) updateGesturePath(gesture);
      });
    }
    return true;
  }

  flushTransform(render = true) {
    const gesture = this.gesture;
    if (!gesture?.pending) return;
    gesture.session.update(gesture.pending); gesture.pending = null;
    if (render) { this.updateBBox(); this.render(); }
  }

  renderTransformPreview(session = this.gesture?.session) {
    if (!session?.deferred) return;
    const key = session.previewKey || session;
    if (this.previewSession && this.previewSession !== session) this.clearTransformPreview();
    this.previewSession = session;
    this.transformPreviews ||= new Map();
    // Read the camera before modifying the previous direction's SVG layers.
    // The same rectangle is used for the preview outlines and moving embeds.
    const camera=this.view.nodeViewport && (!this.transformPreview || this.transformPreview.key!==key ||
      this.view.flashcards.viewportPending || this.transformPreview.effects?.embeds || this.lastPreviewEffects?.embeds)
      ? this.view.flashcards.viewport() : null;
    if (this.transformPreview && this.transformPreview.key !== key) {
      this.restoreTransformPreview(this.transformPreview); this.transformPreview = null;
    }
    let preview = this.transformPreview;
    if (!preview) {
      preview = this.transformPreviews.get(key);
      if (preview) {
        for (const run of preview.runs || []) mountSpacingRun(run);
        for (const { layer, parent, before } of preview.placements) parent.insertBefore(layer, before);
        for (const { layer } of preview.hidden) layer.style.visibility = "hidden";
      }
    }
    if (!preview) {
      const document = this.view.engine.document;
      const nodeMap = document.nodeIndex, index = document.content;
      const sourceFor = original => index.owner.get(index.find(original.strokes[0].id));
      const viewport = camera;
      if (viewport) this.view.syncNodeWindow(viewport,false,
        session.originals.map(node=>sourceFor(node)?.id));
      preview = { key, nodes:[], layers:[], temporary:[], placements:[], hidden:[], widthPaths:[], transforms:[] };
      const movingOutlines = session.direction && (session.originals.some(node=>node.strokes.some(handwritingStroke)) ||
        session.wetOriginals?.some(handwritingStroke));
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
          const paths = rendered.entries?.length === source.strokes.length && spacingPaths(this.view, session, rendered, original);
          for (const layer of paths ? [rendered.debugLayer] : [rendered.nodeLayer,rendered.debugLayer]) {
            preview.hidden.push({layer,visibility:layer.style.visibility}); layer.style.visibility = "hidden";
          }
          const stationary = session.draftNodes.find(node => node.id === source.id);
          for (const [node,moving] of [[stationary,false],[original,true]]) {
            const cells = document.computeNodeCells(node), padding = document.fieldPadding(node.strokes);
            const visual = { ...node, vdb:{ cellSize:document.cellSize, paddingCells:padding, cells:cellPairs(cells),
              boundary:cellPairs(extractBoundary(document.nodeBoundaryCells(node,cells,padding))) } };
            if (paths) {
              const debug = this.view.renderNodeDebug(visual, nodeMap, this.view.colorForNode(visual.id),
                this.view.engine.tools.resolver.interactionNode(visual));
              this.view.debugGroup.insertBefore(debug, rendered.debugLayer);
              preview.temporary.push(debug);
              preview.placements.push({layer:debug, parent:this.view.debugGroup, before:rendered.debugLayer});
              if (moving) {
                preview.nodes.push(visual);
                preview.layers.push(debug);
                stageSpacingPaths(this,preview,rendered,paths,movingOutlines);
              }
              continue;
            }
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
      preview.outlines = preview.widthPaths.filter(entry=>entry.original!=null);
      preview.windowed = preview.outlines.length >= WINDOWED_OUTLINES ||
        preview.outlines.reduce((total,entry)=>total+entry.original.length,0)>=256000;
      if (preview.windowed) preview.viewport = viewport;
      this.transformPreviews.set(key, preview);
    }
    this.transformPreview = preview;
    const { scale = 1, dx = 0, dy = 0, origin = { x:0, y:0 } } = session.transform || {};
    const tx=dx + origin.x * (1 - scale), ty=dy + origin.y * (1 - scale);
    const matrix = `matrix(${scale} 0 0 ${scale} ${tx} ${ty})`;
    if (preview.windowed && this.view.nodeViewport &&
        (!preview.viewport || this.view.flashcards.viewportPending)) {
      const box=camera || this.view.flashcards.viewport();
      if (preview.matrix === matrix) this.refreshPreviewWindow(box);
      else preview.viewport=box;
    }
    if (preview.matrix === matrix) return matrix;
    preview.matrix = matrix;
    for (const layer of preview.layers) layer.setAttribute("transform",matrix);
    // Geometry scales, visual pen width does not. Match the committed transform.
    if ((preview.scale ?? 1) !== scale) for (const {path,width} of preview.widthPaths)
      path.style.setProperty("--graphite-stroke-width",String(width / scale));
    preview.scale = scale;
    preview.tx=tx;preview.ty=ty;preview.transform=session.transform || {};
    this.updatePreviewOutlines(preview,preview.outlines);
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
    this.view.markdownEmbeds?.sync(moving,camera,!!(effects.embeds || previous?.embeds || effects.cards || previous?.cards));
    if (engine.document.highlights.length) this.view.highlightRenderer?.sync({moving:session});
    this.lastPreviewEffects = effects;
    return matrix;
  }

  refreshPreviewWindow(box) {
    const preview=this.transformPreview;
    if (!box || !preview?.windowed) return;
    preview.viewport=box;
    // Scrolling can expose a path even when the gesture matrix is unchanged.
    if (preview.matrix && preview.skipped?.length) this.updatePreviewOutlines(preview,preview.skipped);
  }

  updatePreviewOutlines(preview,entries) {
    if (!entries.length) return;
    const {scale,tx,ty,transform,viewport}=preview;
    const identity=scale===1 && tx===0 && ty===0;
    if (!identity && typeof TextDecoder !== 'undefined') this.outlineBuffer ||= new PreviewOutline();
    const margin=this.view.zoom>0 ? 96/this.view.zoom : Infinity;
    preview.skipped=[];
    for (const entry of entries) {
      const {path,stroke,width}=entry, b=stroke.bbox;
      if (!identity && viewport && b && scale>0 && viewport.maxX>viewport.minX && viewport.maxY>viewport.minY) {
        // Rounded quadratic centerlines stay in the sample hull. Include the
        // nib and isolated .01 tails of BOTH the old and new path, since the
        // previous local outline is still mounted under the new SVG matrix.
        const pad=margin+(width/2+.012)*Math.max(1,scale/(entry.drawnScale||1))+.001*scale;
        if (b.maxX*scale+tx < viewport.minX-pad || b.minX*scale+tx > viewport.maxX+pad ||
            b.maxY*scale+ty < viewport.minY-pad || b.minY*scale+ty > viewport.maxY+pad) {
          preview.skipped.push(entry);
          continue;
        }
      }
      const d=identity ? entry.original : this.outlineBuffer
        ? this.outlineBuffer.path(stroke,width,scale,tx,ty,entry.original)
        : prepareStrokePath(stroke,width,{transform}).d;
      if (entry.last!==d) {path.setAttribute('d',d);entry.last=d;}
      entry.drawnScale=scale;
    }
  }

  restoreTransformPreview(preview) {
    const scaled=preview.scale!==1;
    preview.matrix = null;
    preview.scale = null;
    preview.viewport = null;
    preview.skipped = null;
    for (const { layer, transform } of preview.transforms) {
      if (transform === null) layer.removeAttribute("transform"); else layer.setAttribute("transform",transform);
    }
    for (const entry of preview.widthPaths) {
      entry.drawnScale=1;
      if (scaled) entry.path.style.setProperty("--graphite-stroke-width",String(entry.width));
      if (entry.original != null && entry.last !== entry.original) {
        entry.path.setAttribute('d',entry.original);entry.last=entry.original;
      }
    }
    for (const layer of preview.temporary) layer.parentNode?.removeChild(layer);
    for (const {parent,group,paths} of preview.runs || []) {
      for (const path of paths) parent.insertBefore(path,group);
      group.remove();
    }
    for (const {layer,visibility} of preview.hidden) layer.style.visibility = visibility || "";
  }

  clearTransformPreview({ rerender = false, camera = null } = {}) {
    const preview = this.transformPreview;
    if (!preview && !this.transformPreviews) return;
    if (preview) this.restoreTransformPreview(preview);
    this.transformPreview = null;
    this.transformPreviews = null; this.previewSession = null;
    this.outlineBuffer = null;
    this.lastPreviewEffects = null;
    // A successful commit immediately rebuilds all dependent visuals in
    // renderAll, after the gesture and its pointer capture have been cleared.
    if (rerender) return;
    if (this.view.engine.tags?.all.length) this.view.syncTagBackdrops();
    this.view.syncCallouts?.();
    this.view.flashcards?.sync(null, null, camera);
    this.view.markdownEmbeds?.sync(null, camera?.box);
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
        const merged = engine.tools.mergeFields([fromId, target.id],{change:gesture.change={}});
        this.selectedIds = merged ? [merged.id] : [];
        this.status(merged ? tr("Поля сшиты", "Fields joined") : tr("Не удалось сшить поля", "Couldn’t join the fields"));
        return Boolean(merged);
      }
    }
    if (this.mode === "paperclip") {
      this.selectedIds = []; this.status(tr("Начните и закончите линию в двух разных полях", "Start in one field and finish in another")); return false;
    }
    const result = engine.tools.separateFields(points,{change:gesture.change={}});
    this.selectedIds = result?.nodeIds || [];
    this.status(result ? tr("Поля разделены", "Fields separated") : tr("Разрез не разделил поле или связь", "That cut didn’t separate any fields or break a link"));
    return Boolean(result);
  }

  pointerUp(event) {
    if(this.adapter)return this.adapter.pointerUp(event);
    if (!this.mode) return false;
    if (!this.gesture || this.gesture.pointerId !== event.pointerId) return true;
    event.preventDefault();
    if (event.type === "pointercancel" || event.type === "lostpointercapture") { this.cancelGesture(); this.resumeRecognition(); return true; }
    this.pointerMove(event);
    if (this.frame !== null) this.cancelFrame(this.frame);
    this.frame = null; this.flushTransform(false);
    const gesture = this.gesture;
    const camera = gesture.session && this.view.flashcards?.layout?.();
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
      this.status(tr("Не удалось применить инструмент", "Couldn’t apply the tool"));
      console.error("Graphite: field tool failed", error);
    } finally {
      this.clearTransformPreview({ rerender: changed && !!gesture.session, camera });
      this.gesture = null;
      this.release(gesture.pointerId);
    }
    this.updateBBox();
    if(changed && gesture.change?.next && this.view.viewportScheduler?.document===this.view.engine.document &&
       !this.view.panInertia?.animation && !this.view.engine.document.wetStrokes.length){
      this.view.syncRecognitionFields(gesture.change);
    }else this.view.renderAll(null, camera);
    if (changed) { this.view.markDirty(); this.view.adjustHeightToContent(); this.view.saveNow(); }
    this.resumeRecognition(); return true;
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
    this.resumeRecognition();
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
    if (this.busy) { this.cancelGesture(); this.resumeRecognition(); } else this.deactivate();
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
    const button = this.svg("g",{role:"button",tabindex:0,"aria-label":tr("Удалить пометку", "Remove mark"),"data-highlight-delete":"true","pointer-events":"all"});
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
      if (require('../input/key-bindings').lowerKey(event,this.view.input)) { this.view.scrollEl.focus?.({preventScroll:true}); return; }
      if (["Enter","Delete","Backspace"].includes(event.code)) { consume(event); this.deleteSelectedHighlights(); }
    });
    layer.appendChild(button);
  }

  stableTree(tree) {
    const session=this.gesture?.session;
    return session?.before && !session.deferred ? beforeGesture(tree,session.before) : tree;
  }

  stableData(data) {
    const session=this.gesture?.session;
    if (!session?.before || session.deferred) return data;
    const stable=beforeGesture(JSON.parse(data),session.before);
    return this.view?.session?.format==='grph'?require('../../engine/storage/primitives').stringify(stable):JSON.stringify(stable);
  }

  resumeRecognition() { if (this.view.ready) this.view.resumeRecognition(); }
  render() { if(this.view.foldEditor?.session){this.view.foldEditor.refresh();return;}if(this.adapter){this.adapter.render();return;}this.renderTransformPreview(); renderOverlay(this); }
  destroy() { this.deactivate(); }
}

module.exports = { ToolHost, TOOL_DEFINITIONS };
