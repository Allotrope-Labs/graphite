const { tr } = require("../../engine/i18n");
const { rectanglePolygon, bounds, contains, encloses, overlaps, fragments, transformPolygon, orderCards } = require("../../engine/flashcard-geometry");
const { visualInk, distanceToInk } = require("../../engine/stroke-selection");
const { FlashcardRenderer } = require("./renderer");
const { validViewport } = require("../render-frames");
const { revealRadius, progress, dustMaskRadius } = require("./reveal");
const { ContextMenu } = require("../context-menu");
const { finishMenuExits } = require("../menu-motion");
const { colorLabel, colorCSS } = require("../../engine/color-values");
const FRAME_HIT_PX = 10, DOUBLE_TAP_MS = 350, FRAME_MENU_GAP_PX = 16;
function setStyle(element, key, value) { if (element.style[key] !== value) element.style[key] = value; }

class FlashcardController {
  constructor(view, svg) {
    this.view = view; this.svg = svg; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.revealed = new Set(); this.historyRevealed = new Set(); this.transitions = new Map(); this.cards = []; this.controls = new Map();
    this.contact = null; this.frameTap = null; this.menu = null; this.uiPress = null; this.revision = 0; this.suspended = false;
    this.renderer = new FlashcardRenderer(this, svg);
    this.controlsLayer = this.doc.createElement("div"); this.controlsLayer.className = "graphite-flashcard-controls";
    // Obsidian panes can establish a fixed-position containing block. Screen
    // coordinates belong on the document overlay, as with the existing Pie UI.
    this.doc.body.appendChild(this.controlsLayer);
    this.onDocumentPointer = event => {
      if (event.type === "pointerdown" && this.view.isPanPointer(event) && (this.menu || this.controlsLayer.contains(event.target))) {
        this.closeMenu(); this.view.onPointerDown(event); return;
      }
      if (this.menu || this.menuContact?.pointer || this.uiPress || this.controlsLayer.contains(event.target)) this.handleUI(event);
    };
    for (const name of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"])
      this.doc.addEventListener(name, this.onDocumentPointer, true);
    this.onVisibility = () => { if (this.doc.hidden) this.reset({ preserveReveal: !!this.view.markdownEmbeds?.reading }); else this.resume(); };
    this.doc.addEventListener("visibilitychange", this.onVisibility);
    this.onMotion = () => { this.transitions.clear(); this.renderer.invalidate(); this.requestViewport(); };
    view.motionQuery?.addEventListener?.("change", this.onMotion);
    // IntersectionObserver follows compositor-only inertia too, without a JS
    // camera polling loop. Exact polygon visibility is checked in viewport().
    this.observer = this.win.IntersectionObserver ? new this.win.IntersectionObserver(() => this.requestViewport(), { root: view.scrollEl }) : null;
  }
  get busy() { return !!this.contact || !!this.uiPress || !!this.menu?.shell.pointer || !!this.menuContact?.pointer; }
  isOpen(id) { return this.revealed.has(id); }
  layout() {
    const v = this.view, preview = v.zoomPreview, scroll = v.scrollEl.getBoundingClientRect();
    const rect = preview ? null : v.svg.getBoundingClientRect();
    const left = preview ? preview.left + preview.x : rect.left, top = preview ? preview.top + preview.y : rect.top;
    return { scroll, left, top, box: { minX: v.canvasOrigin.x + (scroll.left - left) / v.zoom, minY: v.canvasOrigin.y + (scroll.top - top) / v.zoom,
      maxX: v.canvasOrigin.x + ((scroll.right ?? scroll.left + v.scrollEl.clientWidth) - left) / v.zoom,
      maxY: v.canvasOrigin.y + ((scroll.bottom ?? scroll.top + v.scrollEl.clientHeight) - top) / v.zoom } };
  }
  viewport(layout = null) { return (layout || this.layout()).box; }
  isVisible(card, box = this.viewport()) {
    if (!card) return false;
    if (!overlaps(card.box, box)) return false;
    const rectangle = [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }];
    return card.polygon.some(p => contains(p, rectangle)) || rectangle.some(p => contains(p, card.polygon)) || fragments([...card.polygon, card.polygon[0]], [rectangle]).length > 0;
  }
  sync(preview = null, changedNodes = null, layout = null) {
    const previousPreview = this.preview;
    this.preview = preview;
    const engine = this.view.engine;
    const owners = (!preview || !this.references) && engine.flashcards.owners();
    const references = preview && this.references ? this.references : [engine.document.flashcards,
      ...engine.flashcards.all.flatMap(record => { const owner = owners.get(record.id); return owner ? [owner, owner.points] : []; })];
    const changed = !this.references || references.length !== this.references.length || references.some((value, i) => value !== this.references[i]);
    if (changed) { this.references = references; this.revision++; }
    if (!preview && (changed || !this.baseCards)) this.baseCards = engine.flashcards.all.flatMap(record => {
      const owner = owners.get(record.id), basePolygon = rectanglePolygon(owner); if (!basePolygon) return [];
      return [{ id: record.id, record, owner, basePolygon }];
    });
    if (changed || preview || previousPreview || !this.topology) {
      this.cards = orderCards((this.baseCards || []).map(card => {
      const { owner, basePolygon } = card;
      const transform = preview?.movingIds.has(owner.id) ? preview.transform : null;
      const polygon = transform ? transformPolygon(basePolygon, transform) : basePolygon;
      return { ...card, polygon, box: bounds(polygon), transform };
      }));
      const previous = this.ownerIds;
      this.ownerIds = new Set(this.cards.map(card => card.owner.id));
      if (this.ownerIds.size !== (previous?.size || 0) || this.cards.some(card => !previous?.has(card.owner.id))) this.view.inkTiles?.invalidate();
      this.inkOverlaps = null;
      this.topology = new Map(this.cards.map(card => [card.id, this.cards.filter(parent => parent !== card &&
        parent.box.minX <= card.box.minX && parent.box.minY <= card.box.minY && parent.box.maxX >= card.box.maxX && parent.box.maxY >= card.box.maxY &&
        encloses(parent.polygon, card.polygon) && !encloses(card.polygon, parent.polygon))]));
    }
    const ids = new Set(this.cards.map(card => card.id));
    for (const id of this.revealed) if (!ids.has(id)) { this.historyRevealed.add(id); this.revealed.delete(id); }
    for (const id of this.historyRevealed) if (ids.has(id)) { this.revealed.add(id); this.historyRevealed.delete(id); }
    if (this.historyRevealed.size) {
      const retained = new Set(engine.history.entries.flatMap(entry => [...(entry.before.flashcards || []), ...(entry.after.flashcards || [])].map(card => card.id)));
      for (const id of this.historyRevealed) if (!retained.has(id)) this.historyRevealed.delete(id);
    }
    for (const id of this.transitions.keys()) if (!ids.has(id)) this.transitions.delete(id);
    if (this.contact && !ids.has(this.contact.id) && !this.rectangle(this.contact.id)) this.cancelContact();
    if (changed) this.frameTap = null;
    if (this.menu && !ids.has(this.menu.id) && !this.rectangle(this.menu.id)) this.closeMenu();
    if (!preview) this.syncOwnerPaths();
    this.updateViewport(!preview, changedNodes, layout);
    if (changed) this.view.strokeLinks?.sync();
  }
  syncOwnerPaths() {
    const paths = new Set(this.cards.map(card => this.view.strokePaths.get(card.owner.id)).filter(Boolean));
    for (const path of this.ownerPaths || []) if (!paths.has(path)) path.classList.remove("graphite-flashcard-owner");
    for (const path of paths) if (!this.ownerPaths?.has(path)) path.classList.add("graphite-flashcard-owner");
    this.ownerPaths = paths;
  }
  hiddenAt(point) {
    return [...this.cards].reverse().find(card => !this.isOpen(card.id) && contains(point, card.polygon, 1e-6)) || null;
  }
  frameHit(event) {
    return this.frameCandidates(event)[0]?.card || null;
  }
  rectangle(id) {
    const card = this.cards.find(card => card.id === id);
    if (card) return card;
    const owner = id?.startsWith('rectangle:') && this.view.engine.document.content.find(id.slice(10));
    const polygon = rectanglePolygon(owner);
    return polygon ? { id, owner, polygon, box: bounds(polygon), rectangleOnly: true } : null;
  }
  frameCandidates(event) {
    const point = this.view.getPoint(event), result = [];
    const box = {minX:point.x,maxX:point.x,minY:point.y,maxY:point.y};
    for (const owner of this.view.engine.document.content.query(box, FRAME_HIT_PX / this.view.zoom + 8)) {
      const polygon = rectanglePolygon(owner); if (!polygon) continue;
      const card = this.cards.find(card => card.owner.id === owner.id) || { id: `rectangle:${owner.id}`, owner, polygon, box: bounds(polygon), rectangleOnly: true };
      const padding = FRAME_HIT_PX / this.view.zoom + (this.view.strokeWidth?.(owner) || 2) / 2;
      if (point.x < card.box.minX - padding || point.x > card.box.maxX + padding || point.y < card.box.minY - padding || point.y > card.box.maxY + padding || this.covered(card)) continue;
      const visible = this.exposed(owner); if (!visible) continue;
      const distance = distanceToInk(point, visible);
      if (distance <= padding) result.push({ card, distance: distance * this.view.zoom });
    }
    return result.sort((a, b) => a.distance - b.distance || a.card.id.localeCompare(b.card.id));
  }
  covered(card) {
    return (this.topology?.get(card.id) || []).some(parent => !this.isOpen(parent.id));
  }
  renderCovered(card) {
    return (this.topology?.get(card.id) || []).some(parent => !this.isOpen(parent.id) && !this.transitions.has(parent.id));
  }
  occludes(point) { return !!this.hiddenAt(point); }
  concealedPolygons() { return this.cards.filter(card => !this.isOpen(card.id)).map(card => card.polygon); }
  overlappingCards(ink) {
    // Card geometry is replaced as a unit on edits and transform previews.
    // Opening a card changes visibility only. Keep that decision live, even
    // when multiple closed ancestors overlap a single stroke.
    if (this.inkOverlaps?.cards !== this.cards) this.inkOverlaps = {cards:this.cards, byInk:new WeakMap()};
    const cache = this.inkOverlaps.byInk;
    let hits = cache.get(ink);
    if (hits) return hits;
    hits = [];
    const box = ink.bbox;
    for (const card of this.cards) if (overlaps(card.box, box)) {
      // Validated card polygons are convex. If all four corners are inside,
      // every segment (including paths of symbols and arrows) is hidden.
      const full = box.minX >= card.box.minX && box.maxX <= card.box.maxX &&
        box.minY >= card.box.minY && box.maxY <= card.box.maxY && encloses(card.polygon, [
          { x: box.minX, y: box.minY }, { x: box.minX, y: box.maxY },
          { x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }
        ]);
      hits.push({ card, full });
    }
    cache.set(ink, hits);
    return hits;
  }
  exposed(stroke) {
    if (this.view.isStrokeVisible?.(stroke) === false) return null;
    if(!this.cards.length)return stroke;
    const ink = visualInk(stroke), polygons = [];
    for (const { card, full } of this.overlappingCards(ink)) {
      if (card.owner.id === stroke.id || this.isOpen(card.id)) continue;
      if (full) return null;
      polygons.push(card.polygon);
    }
    if (!polygons.length) return stroke;
    const points = fragments(ink.points, polygons, true);
    return points.length ? { ...stroke, points, bbox: bounds(points), symbol: undefined, arrow: undefined } : null;
  }
  selectable(strokes) { return strokes.map(stroke => this.exposed(stroke)).filter(Boolean); }
  inkAppended(stroke) {
    // Even a card which is currently offscreen must sample the new ink on
    // re-entry. Only overlapping cards need to refresh their texture now.
    const box = visualInk(stroke).bbox;
    this.renderer.content = null;
    if (this.cards.some(card=>overlaps(card.box,{minX:box.minX-8,minY:box.minY-8,maxX:box.maxX+8,maxY:box.maxY+8}))) {
      this.updateViewport(true);
    }
  }
  protects(stroke) {
    if(!this.cards.length)return false;
    const ink = visualInk(stroke);
    return this.overlappingCards(ink).some(({card,full}) => !this.isOpen(card.id) && card.owner.id !== stroke.id &&
      (full && ink.points.length || fragments(ink.points, [card.polygon]).length));
  }
  changed() {
    this.revision++;
    this.view.strokeLinks?.reset(); this.view.strokeLinks?.sync();
    this.view.tagPicker?.close();
    this.updateViewport();
  }
  appear(id) {
    if (!this.view.motionQuery?.matches) this.transitions.set(id, { kind: "appear", started: this.win.performance.now(), duration: 360 });
    this.resume();
  }
  reveal(id, point) {
    const card = this.cards.find(card => card.id === id); if (!card || this.isOpen(id)) return false;
    this.resume(); this.revealed.add(id);
    if (!this.view.motionQuery?.matches) {
      point ||= { x: (card.box.minX + card.box.maxX) / 2, y: (card.box.minY + card.box.maxY) / 2 };
      this.transitions.set(id, { kind: "reveal", point, radius: revealRadius(point, card.polygon), started: this.win.performance.now(), duration: 400 });
    }
    this.changed(); return true;
  }
  hide(id, animate = true) {
    const card = this.cards.find(card => card.id === id); if (!card || !this.isOpen(id)) return false;
    const now = this.win.performance.now();
    for (const child of this.cards) if (child.id === id || encloses(card.polygon, child.polygon)) {
      const wasOpen = this.isOpen(child.id), previous = this.transitions.get(child.id);
      this.revealed.delete(child.id); this.transitions.delete(child.id);
      if (!wasOpen && previous?.kind === "hide" && animate) this.transitions.set(child.id, previous);
      if (wasOpen && animate && !this.view.motionQuery?.matches) {
        // Closing during a radial reveal starts at its current aperture rather
        // than flashing a fully open answer before the veil returns.
        const value = previous?.kind === "reveal" && progress(previous, now);
        const from = value ? { point: previous.point, radius: previous.radius * value.eased,
          dust: { radius: previous.radius, t: value.t, maskRadius: dustMaskRadius(previous, now) } } : null;
        this.transitions.set(child.id, { kind: "hide", started: now, duration: 260, from });
      }
    }
    this.changed(); return true;
  }
  finishTransition(id) { if (this.transitions.delete(id)) this.requestViewport(); }
  completeReveals() {
    let changed = false;
    for (const [id, value] of this.transitions) if (value.kind === "reveal") { this.transitions.delete(id); changed = true; }
    if (changed) { this.renderer.invalidate(); this.requestViewport(); }
  }
  begin(event) {
    if (this.suspended) this.resume();
    if (this.view.engine.document.captureInk || this.view.toolHost?.mode || event.button !== 0 || event.isPrimary === false ||
      (event.buttons & 34) || this.view.isPanPointer(event)) { this.frameTap = null; return false; }
    this.completeReveals();
    const covering = this.hiddenAt(this.view.getPoint(event));
    const hidden = covering && this.view.isStrokeVisible?.(covering.owner) !== false ? covering : null, frame = this.frameHit(event);
    const card = hidden || frame, onFrame = frame && (!hidden || hidden.id === frame.id);
    const second = onFrame && this.frameTap?.id === card.id && this.win.performance.now() - this.frameTap.at <= DOUBLE_TAP_MS &&
      Math.hypot(event.clientX - this.frameTap.x, event.clientY - this.frameTap.y) <= 20;
    this.frameTap = null;
    if (!card) return false;
    this.contact = { id: card.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      started: this.win.performance.now(), document: this.view.engine.document, invalid: false,
      frame: !!onFrame, concealed: !!hidden, second: !!second };
    this.view.strokeLinks?.reset();
    // Exposed frame contacts follow the normal ink path, just like links: only
    // a completed short tap is consumed. Drags keep their original pen samples.
    if (!hidden) return false;
    event.preventDefault(); this.view.pauseRecognition();
    this.view.drawing = true; this.view.pressMode = "flashcard"; this.view.activePointerId = event.pointerId;
    this.view.rememberInkPointer(event);
    this.view.pieMenu?.cancel(); if (this.view.isPiePointer(event)) this.view.pieMenu?.arm(event);
    try { this.view.svg.setPointerCapture(event.pointerId); } catch { this.cancelContact(); this.view.resetPressState(); }
    return true;
  }
  move(event) {
    const contact = this.contact; if (!contact || contact.pointerId !== event.pointerId) return false;
    for (const sample of [...(event.getCoalescedEvents?.() || []), event])
      if (Math.hypot(sample.clientX - contact.x, sample.clientY - contact.y) > 5) contact.invalid = true;
    if (this.view.isPanPointer(event) || (event.buttons & 34)) { this.cancelContact(); this.view.abortActiveStroke(); return false; }
    if (!contact.concealed) return false;
    event.preventDefault(); this.view.rememberInkPointer(event);
    if (event.type === "pointerrawupdate") this.view.pieMenu?.updatePressure(event.pressure);
    else this.view.pieMenu?.move(event);
    return true;
  }
  end(event) {
    const contact = this.contact; if (!contact || event.pointerId !== contact.pointerId) return false;
    this.move(event);
    if (!this.contact) return true;
    this.contact = null;
    const valid = event.type === "pointerup" && !contact.invalid && this.win.performance.now() - contact.started <= 250 &&
      this.view.engine.document === contact.document && (contact.frame ? this.frameHit(event)?.id === contact.id : this.hiddenAt(this.view.getPoint(event))?.id === contact.id) &&
      this.view.pressMode === (contact.concealed ? "flashcard" : "ink");
    if (!valid && !contact.concealed) return false;
    this.view.pieMenu?.cancel(); this.view.resetPressState();
    if (valid) {
      if (!contact.frame) this.reveal(contact.id, this.view.getPoint(event));
      else if (contact.second) {
        const candidates = this.frameCandidates(event), tied = candidates.filter(item => Math.abs(item.distance - candidates[0].distance) < .5);
        this.openMenu(contact.id, tied.length > 1 ? tied : null, event);
      }
      else this.frameTap = { id: contact.id, at: this.win.performance.now(), x: event.clientX, y: event.clientY };
    }
    this.view.resumeRecognition();
    return true;
  }
  cancelContact() { this.contact = null; this.frameTap = null; }
  syncControls(layout = this.layout(), visible = new Set(this.cards.filter(card => this.isVisible(card, layout.box)).map(card => card.id))) {
    const { scroll, left, top, box: viewport } = layout;
    const ids = new Set(this.cards.map(card => card.id));
    for (const [id, control] of this.controls) if (!ids.has(id)) { control.motion?.cancel(); this.observer?.unobserve(control.sentinel); control.group.remove(); control.sentinel.remove(); this.controls.delete(id); }
    for (const card of this.cards) {
      let control = this.controls.get(card.id);
      if (!control) {
        const group = this.doc.createElement("div"); group.className = "graphite-flashcard-control";
        const close = this.doc.createElement("button");
        close.className = "graphite-flashcard-close"; close.textContent = "×";
        close.setAttribute("aria-label", tr("Скрыть ответ", "Hide answer"));
        close.type = "button"; group.appendChild(close);
        close.addEventListener("click", event => { if (event.detail === 0) this.hide(card.id); });
        this.controlsLayer.appendChild(group);
        const sentinel = this.doc.createElement("div"); sentinel.className = "graphite-flashcard-sentinel"; this.view.surfaceEl.appendChild(sentinel);
        this.observer?.observe(sentinel);
        this.controls.set(card.id, control = { group, close, sentinel });
      }
      const hidden = !visible.has(card.id) || this.covered(card) || this.view.isStrokeVisible?.(card.owner) === false, closed = !this.isOpen(card.id);
      if (control.group.hidden !== hidden) control.group.hidden = hidden;
      if (control.close.hidden !== closed) control.close.hidden = closed;
      const box = card.box, v = this.view;
      const x = left + (box.maxX - v.canvasOrigin.x) * v.zoom + 6, y = top + (box.minY - v.canvasOrigin.y) * v.zoom;
      if (!control.motion) {
        control.anchor = { x, y };
        setStyle(control.group, "left", `${Math.max(scroll.left + 6, Math.min(scroll.right - 30, x))}px`);
        setStyle(control.group, "top", `${Math.max(scroll.top + 6, Math.min(scroll.bottom - 30, y))}px`);
      }
      for (const [key, value] of Object.entries({ left: `${(box.minX - v.canvasOrigin.x) * v.zoom}px`, top: `${(box.minY - v.canvasOrigin.y) * v.zoom}px`,
        width: `${(box.maxX - box.minX) * v.zoom}px`, height: `${(box.maxY - box.minY) * v.zoom}px` })) setStyle(control.sentinel, key, value);
    }
  }
  animateControlInertia(points, duration, surfaceAnimation) {
    if (this.viewportPending) this.updateViewport();
    this.stopControlInertia();
    const viewport = this.view.scrollEl.getBoundingClientRect(), start = points[0];
    for (const control of this.controls.values()) {
      if (!control.anchor || control.group.hidden || control.close.hidden || !control.group.animate) continue;
      const { x, y } = control.anchor, left = parseFloat(control.group.style.left), top = parseFloat(control.group.style.top);
      const frames = points.map(point => ({ offset: point.offset,
        translate: `${Math.max(viewport.left + 6, Math.min(viewport.right - 30, x + start.x - point.x)) - left}px ${Math.max(viewport.top + 6, Math.min(viewport.bottom - 30, y + start.y - point.y)) - top}px` }));
      try {
        const motion = control.group.animate(frames, { duration, easing: "linear", fill: "forwards" });
        control.motion = motion;
        // Both layers use the same compositor timeline, including after a busy
        // JS frame. IntersectionObserver must not rewrite the animated anchor.
        const align = () => { if (control.motion === motion && surfaceAnimation.startTime != null) motion.startTime = surfaceAnimation.startTime; };
        align(); motion.ready?.then(align, () => {}); surfaceAnimation.ready?.then(align, () => {});
      } catch {}
    }
  }
  stopControlInertia() {
    for (const control of this.controls.values()) { control.motion?.cancel(); control.motion = null; }
  }
  updateViewport(refresh = false, changedNodes = null, camera = null) {
    const cameraChanged = this.viewportPending;
    this.viewportPending = false;
    // Read geometry once before controls/guards write styles. Re-reading after
    // each card forces synchronous layout, especially for offscreen documents.
    const layout = camera || this.layout(), hasArea = validViewport(layout.box);
    if(!this.view.panInertia?.animation){
      this.view.fundingWidget?.paint(layout.box,this.view.zoom);
      if(this.view.foundersLayer?.plan)this.view.foundersLayer.paint(layout.box);
    }
    const visible = new Set(hasArea ? this.cards.filter(card => this.isVisible(card, layout.box)).map(card => card.id) : []);
    const tiles=hasArea && !this.doc.hidden ? this.view.inkTiles : null;
    if (!tiles) this.view.inkTiles?.suspend();
    const covered = tiles?.viewport(layout.box,cameraChanged,changedNodes||refresh);
    if(!covered){
      this.view.syncNodeWindow?.(layout.box, false, [], changedNodes);
    }
    let changed = false;
    for (const card of this.cards) if (!visible.has(card.id)) this.transitions.delete(card.id);
    for (const card of this.cards) if (this.isOpen(card.id) && !visible.has(card.id)) { this.revealed.delete(card.id); this.transitions.delete(card.id); changed = true; }
    if (changed) {
      this.revision++; this.view.strokeLinks?.reset();
      for (const card of this.cards) if (!this.isOpen(card.id)) for (const child of this.cards)
        if (child.id !== card.id && encloses(card.polygon, child.polygon)) { this.revealed.delete(child.id); this.transitions.delete(child.id); }
      this.view.strokeLinks?.sync();
    }
    if (this.menu && !visible.has(this.menu.id) && !this.rectangle(this.menu.id)?.rectangleOnly) this.closeMenu();
    if (this.menu?.id && this.rectangle(this.menu.id)?.rectangleOnly && !this.isVisible(this.rectangle(this.menu.id), layout.box)) this.closeMenu();
    this.syncControls(layout, visible); this.renderer.sync(refresh, layout.box, visible);
    // The first prefetch must see the newly installed opaque card guards.
    if (!covered && tiles?.ink && (!tiles.dense || refresh)) tiles.update(layout.box, false);
    if (cameraChanged) this.view.markdownEmbeds?.sync(undefined,layout.box,true,!refresh && !changedNodes);
    else this.view.markdownEmbeds?.syncVisibility(true,layout.box);
  }
  requestViewport() {
    this.viewportPending = true; this.renderer.schedule();
  }
  openMenu(id, choices = null, point = null) {
    this.view.colorPicker?.clearExits();
    this.frameTap = null;
    this.view.app?.workspace?.setActiveLeaf?.(this.view.leaf, { focus: false });
    this.closeMenu(); this.view.alternativeMenu?.close(); this.view.strokeLinks?.reset(); this.view.tagPicker?.close();
    const card = this.rectangle(id); if (!card) return;
    const control = this.controls.get(id);
    const cursorY = Number.isFinite(point?.clientY) ? point.clientY : null;
    const shell = new ContextMenu(this.view, { label: tr("Действия рамки", "Frame actions"), className: "graphite-frame-editor", unfold: cursorY !== null,
      onAction: (action, target, keyboard) => this.action(action, this.menu?.id, keyboard),
      onClose: () => this.closeMenu(true), onBack: () => this.closeMenuChildren() });
    const element = shell.element;
    this.menu = { id, element, shell, choices, cursorY };
    this.view.beginnerHint?.invalidate();
    shell.onPosition = () => this.positionMenu();
    Object.defineProperty(this.menu, "buttons", { get: () => shell.entries });
    // The close button is hidden on concealed cards, so anchor from its saved
    // screen position instead of a hidden element's zero-sized DOM rectangle.
    const canvas = this.view.svg.getBoundingClientRect(), frameRight = canvas.left + (card.box.maxX - this.view.canvasOrigin.x) * this.view.zoom;
    const rect = control ? { left: parseFloat(control.group.style.left), bottom: parseFloat(control.group.style.top) + 24 } : {
      left: frameRight,
      bottom: canvas.top + (card.box.minY - this.view.canvasOrigin.y) * this.view.zoom };
    // Keep a screen-sized gap from the frame, not its edge-clamped close button.
    const frameLeft=canvas.left+(card.box.minX-this.view.canvasOrigin.x)*this.view.zoom;
    shell.anchor = { left:frameLeft-FRAME_MENU_GAP_PX+6, right: cursorY === null ? rect.left - 6 : frameRight + FRAME_MENU_GAP_PX - 6, bottom: cursorY ?? rect.bottom + 6 };
    this.refreshMenuActions(); shell.showPage("root"); this.syncControls();
    if (choices) this.view.strokeLinks?.navigation.showHighlight(choices.map(item => item.card.owner));
  }
  closeMenuChildren() {
    if (this.menu && this.view.embedPicker?.session?.parent === this.menu.element) this.view.embedPicker.close(false);
    if (this.menu && this.view.reservePanel?.session?.parent === this.menu.element) this.view.reservePanel.close(false);
    if (this.menu && this.view.colorPicker?.session?.parent === this.menu.element) this.view.colorPicker.close(false);
  }
  closeMenu(preserveContact = false, { animate = true } = {}) {
    const shell = this.menu?.shell;
    shell?.destroy({ preserveContact, animate, exitOwner: this });
    this.closeMenuChildren();
    if (shell?.pointer) this.menuContact = shell;
    if (!preserveContact) { this.menuContact?.releasePointer(); this.menuContact = null; }
    this.menu = null;
    this.view.beginnerHint?.invalidate();
    if (shell && this.view.app?.workspace?.activeLeaf === this.view.leaf && !this.view.closing)
      this.view.scrollEl.focus?.({ preventScroll: true });
  }
  refreshMenuActions() {
    const menu = this.menu, card = menu && this.rectangle(menu.id); if (!card) return;
    const { shell } = menu, owner = card.owner, embed = this.view.engine.embeds.forStroke(owner), reserves = this.view.engine.reserves.forStroke(owner);
    const subtitle = embed?.target.linkText.replace(/#/g, " · ") || "", toggle = { action: "toggle", label: this.isOpen(menu.id) ? tr("Скрыть ответ", "Hide answer") : tr("Показать ответ", "Reveal answer"), icon: this.isOpen(menu.id) ? "eye-off" : "eye" };
    if (menu.choices) {
      shell.setPage("root", { title: tr("Выберите рамку", "Choose a frame"), groups: [{ items: menu.choices.map((item, i) => ({
        action: `choose:${item.card.id}`, label: tr("Рамка {0}", "Frame {0}", i + 1), icon: "square", next: true,
        description: [this.view.engine.embeds.forStroke(item.card.owner)?.target.linkText, !item.card.rectangleOnly && tr("Флеш-карточка", "Flashcard"), item.card.owner.callout && tr("Заливка", "Fill")].filter(Boolean).join(" · ")
      })) }] });
    } else {
      const quick = [...(embed ? [{ action: "read", label: tr("Читать заметку", "Read note"), icon: "book-open", disabled: !card.rectangleOnly && !this.isOpen(menu.id),
        description: !card.rectangleOnly && !this.isOpen(menu.id) ? tr("Сначала покажите ответ", "Reveal the answer first") : "" }] : []), ...(!card.rectangleOnly ? [toggle] : [])];
      shell.setPage("root", { title: tr("Рамка", "Frame"), subtitle, groups: [
        { items: quick },
        { label: quick.length ? tr("Настройка", "Options") : "", items: [
          embed ? { action: "embed-menu", label: tr("Встраивание", "Embed"), description: embed.fold ? tr("Сворачиваемое", "Collapsible") : tr("Обычное", "Standard"), icon: "file-text", next: true } : { action: "embed", label: tr("Встроить заметку", "Embed a note"), icon: "file-text", next: true },
          card.rectangleOnly ? { action: "create", label: tr("Создать флеш-карточку", "Create flashcard"), icon: "layers" } : { action: "card-menu", label: tr("Флеш-карточка", "Flashcard"), description: this.isOpen(menu.id) ? tr("Ответ показан", "Answer visible") : tr("Ответ скрыт", "Answer hidden"), icon: "layers", next: true },
          { action: "callout", label: owner.callout ? tr("Заливка", "Fill") : tr("Добавить заливку", "Add fill"), description: owner.callout ? colorLabel(owner.callout.color) : "", color: colorCSS(owner.callout?.color), icon: "paint-bucket", next: true }
        ] },
        { separated: true, items: reserves.length ? [{ action: "reserves", label: tr("Резервы", "Saved content"), description: tr("{0} объектов", "{0} {0:item|items}", reserves.reduce((n, reserve) => n + this.view.engine.reserves.count(reserve), 0)), icon: "archive", next: true }] : [] }
      ] });
      if (embed) shell.setPage("embed", { title: tr("Встраивание", "Embed"), subtitle, groups: [
        { label: tr("Заметка", "Note"), items: [{ action: "edit-source", label: tr("Открыть редактор", "Open in editor"), icon: "pencil" }, { action: "embed", label: tr("Заменить заметку или раздел", "Replace note or section"), icon: "replace", next: true }] },
        { label: tr("Вид", "Display"), items: embed.fold ? [{ action: "fold", label: tr("Изменить размеры", "Resize"), description: tr("Плашка и раскрытая страница", "Collapsed and expanded sizes"), icon: "maximize" },
          { action: "unfold", label: tr("Сделать обычным", "Make non-collapsible"), description: tr("Вернуть рамке прежний размер", "Restore the original frame size"), icon: "square" }] : [{ action: "fold", label: tr("Сделать сворачиваемым", "Make collapsible"), icon: "fold-vertical" }] },
        { separated: true, items: [{ action: "remove-embed", label: tr("Убрать встраивание", "Remove embed"), description: embed.fold ? tr("Заметка и резервы останутся. Рамка — размером с плашку", "Keeps the note and saved content. The frame stays at its collapsed size.") : tr("Исходная заметка и резервы останутся", "Keeps the original note and saved content"), variant: "detach", icon: "unlink" }] }
      ] });
      if (!card.rectangleOnly) shell.setPage("card", { title: tr("Флеш-карточка", "Flashcard"), groups: [{ items: [toggle] }, { separated: true, items: [
        { action: "remove", label: tr("Убрать карточку", "Remove flashcard"), description: tr("Рамка и содержимое останутся", "Keeps the frame and everything inside it"), variant: "detach", icon: "unlink" }
      ] }] });
      if (shell.page === "embed" && !embed || shell.page === "card" && card.rectangleOnly) shell.showPage("root", { focus: false });
    }
    this.positionMenu();
  }
  positionMenu() {
    if (!this.menu) return;
    const { element, shell } = this.menu; shell.position();
    if (this.view.embedPicker?.session?.parent === element) this.view.embedPicker.alignToParent();
    if (this.view.colorPicker?.session?.parent === element) this.view.colorPicker.alignToParent();
    if (this.view.reservePanel?.session?.parent === element) this.view.reservePanel.position();
  }
  action(action, id, keyboard = false) {
    if (action.startsWith("choose:")) { const selected = action.slice(7), clientY = this.menu?.cursorY; this.openMenu(selected, null, { clientY }); const owner = this.rectangle(selected)?.owner; if (owner) this.view.strokeLinks?.navigation.showHighlight([owner]); return; }
    const card = this.rectangle(id);
    if (!card) return;
    if (action === "embed-menu" || action === "card-menu") {
      this.closeMenuChildren(); this.menu.shell.showPage(action === "embed-menu" ? "embed" : "card", { launcher: action }); return;
    }
    this.menu?.shell.rememberLauncher(action);
    if (action === "callout") { this.view.reservePanel?.close(false); if (card) this.view.colorPicker?.openCallout(card.owner.id, this.menu.element); return; }
    const embed = card && this.view.engine.embeds.forStroke(card.owner);
    if (action === "embed") {
      if (this.view.embedPicker?.session?.parent === this.menu.element) this.view.embedPicker.close(false);
      else if (card) this.view.embedPicker?.open(card.owner.id, this.menu.element, { keyboard });
      return;
    }
    if (action === "reserves") { if (card) this.view.reservePanel?.open({ strokeId: card.owner.id, parent: this.menu.element }); return; }
    if (action === "read") { this.closeMenu(); if (embed) this.view.markdownEmbeds?.enterReading(embed.id); return; }
    if (action === "edit-source") { this.closeMenu(); if (embed) void this.view.editEmbeddedSource(embed); return; }
    if (action === "fold") { this.closeMenu(); if (embed) this.view.foldEditor?.open(embed.id); return; }
    if (action === "unfold") {
      this.closeMenu(); this.view.markdownEmbeds?.exitReading({ smooth: false }); this.view.cancelPreviewWork();
      if (embed && this.view.engine.embeds.unfold(embed.id)) { this.view.renderAll(); this.view.markDirty(); void this.view.saveNow(); } return;
    }
    if (action === "remove-embed") {
      this.closeMenu(); this.view.cancelPreviewWork();
      if (embed && this.view.engine.embeds.remove(embed.id)) { this.view.renderAll(); this.view.markDirty(); void this.view.saveNow(); } return;
    }
    if (action === "create" || action === "remove") {
      const menu = this.menu; this.closeMenuChildren(); this.view.cancelPreviewWork();
      const changed = action === "create" ? this.view.engine.flashcards.create(card.owner.id) : this.view.engine.flashcards.remove(id);
      if (changed) {
        if (action === "create") { this.appear(changed.id); if (menu) menu.id = changed.id; }
        else if (menu) menu.id = `rectangle:${card.owner.id}`;
        this.view.renderAll(); this.view.markDirty(); void this.view.saveNow();
      }
      this.refreshMenuActions(); this.menu?.shell.showPage("root"); return;
    }
    if (action === "toggle") { this.closeMenuChildren(); this.isOpen(id) ? this.hide(id) : this.reveal(id); this.refreshMenuActions(); return; }
    this.closeMenu();
    if (action === "remove-callout") {
      this.view.cancelPreviewWork();
      if (this.view.engine.setCallout(card.owner.id, null)) { this.view.renderAll(); this.view.markDirty(); this.view.saveNow(); }
    }
    this.view.scrollEl.focus?.({ preventScroll: true });
  }
  handleUI(event) {
    if (this.menu && this.view.embedPicker?.session?.parent === this.menu.element && !this.menu.element.contains(event.target)) return false;
    if (this.menu && this.view.reservePanel?.session?.parent === this.menu.element && !this.menu.element.contains(event.target)) return false;
    if (this.menu && this.view.colorPicker?.session?.parent === this.menu.element && !this.menu.element.contains(event.target)) return false;
    const shell = this.menuContact || this.menu?.shell;
    if (shell) {
      const handled = shell.handlePointer(event);
      if (!shell.pointer && this.menuContact === shell) this.menuContact = null;
      if (handled) return true;
    }
    if (this.uiPress) {
      const press = this.uiPress; if (event.pointerId !== press.pointerId) return false;
      event.preventDefault(); event.stopImmediatePropagation?.();
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) press.invalid = true;
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        this.uiPress = null;
        if (press.capture?.hasPointerCapture?.(press.pointerId)) press.capture.releasePointerCapture(press.pointerId);
        if (event.type === "pointerup" && !press.invalid && press.button?.contains(event.target)) {
          if (press.action === "close") this.hide(press.id);
          else this.action(press.action, press.id);
        }
      }
      return true;
    }
    if (event.type !== "pointerdown" || event.button !== 0 || event.isPrimary === false) return false;
    if (this.view.isPanPointer(event)) { this.closeMenu(); return false; }
    let hit;
    for (const [id, control] of this.controls) {
      if (control.close.contains(event.target)) hit = { id, action: "close", button: control.close };
    }
    if (!hit && this.menu) {
      const entry = this.menu.buttons.find(entry => entry.button.contains(event.target));
      if (entry) hit = { id: this.menu.id, ...entry };
      else { this.closeMenu(); hit = {}; }
    }
    if (!hit) return false;
    this.view.stopPanInertia();
    this.view.app?.workspace?.setActiveLeaf?.(this.view.leaf, { focus: false });
    event.preventDefault(); event.stopImmediatePropagation?.();
    this.uiPress = { ...hit, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    try { event.target.setPointerCapture(event.pointerId); this.uiPress.capture = event.target; } catch {}
    return true;
  }
  keyDown(event) {
    if (!this.menu) return false;
    if (require('../input/key-bindings').lowerKey(event,this.view.input)) { this.closeMenu(); this.view.scrollEl.focus?.({ preventScroll: true }); return false; }
    return this.menu.shell.keyDown(event);
  }
  reset({ preserveReveal = false } = {}) {
    this.cancelContact(); this.closeMenu(false, { animate: false }); finishMenuExits(this.view, this); this.stopControlInertia();
    // Suspending the renderer alone changes neither exposed ink nor link hit boxes.
    const concealed = !preserveReveal && this.revealed.size > 0;
    if (!preserveReveal) { this.revealed.clear(); this.historyRevealed.clear(); this.transitions.clear(); }
    if (concealed) {
      this.revision++;
      this.view.strokeLinks?.reset();
      if (this.view.ready) this.view.strokeLinks?.sync();
    }
    const press = this.uiPress; this.uiPress = null;
    if (press?.capture?.hasPointerCapture?.(press.pointerId)) press.capture.releasePointerCapture(press.pointerId);
    this.suspended = true; this.viewportPending = false; this.renderer.suspend();
    if (this.view.ready) { this.renderer.invalidate(); this.updateViewport(); this.renderer.settle(); }
  }
  resume() {
    const suspended = this.suspended; this.suspended = false;
    if (suspended) { this.renderer.invalidate(); this.requestViewport(); }
    else this.renderer.schedule();
  }
  destroy() {
    this.reset(); this.observer?.disconnect();
    for (const name of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"]) this.doc.removeEventListener(name, this.onDocumentPointer, true);
    this.doc.removeEventListener("visibilitychange", this.onVisibility); this.view.motionQuery?.removeEventListener?.("change", this.onMotion);
    for (const control of this.controls.values()) control.sentinel.remove();
    this.controls.clear(); this.controlsLayer.remove(); this.renderer.destroy();
  }
}

module.exports = { FlashcardController };
