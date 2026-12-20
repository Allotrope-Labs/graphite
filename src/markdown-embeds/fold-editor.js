const { tr } = require("../../engine/i18n");
const { rectanglePolygon } = require("../../engine/flashcard-geometry");
const { rectOf, rectPolygon, absoluteRect, fitExpandedRect, resizeFoldRect } = require("../../engine/markdown-fold");
const HANDLES = [["nw", 0, 0], ["n", .5, 0], ["ne", 1, 0], ["e", 1, .5], ["se", 1, 1], ["s", .5, 1], ["sw", 0, 1], ["w", 0, .5]];

class FoldEditor {
  constructor(view) {
    this.view = view; this.renderer = view.markdownEmbeds; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView; this.events = new WeakSet();
    this.onPointer = event => this.pointer(event);
    for (const name of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"])
      this.doc.addEventListener(name, this.onPointer, true);
  }
  signature(embed, owner) { return JSON.stringify([embed, owner]); }
  valid() {
    const s = this.session, embed = s && this.view.engine.embeds.get(s.id), owner = embed && this.view.engine.embeds.owner(embed);
    return s && this.view.engine.document === s.document && owner && this.signature(embed, owner) === s.signature;
  }
  open(id) {
    this.close();
    const embed = this.view.engine.embeds.get(id), owner = embed && this.view.engine.embeds.owner(embed), polygon = rectanglePolygon(owner);
    if (!polygon || !this.view.ready) return false;
    this.view.app.workspace.setActiveLeaf?.(this.view.leaf, { focus: false });
    this.renderer.exitReading({ smooth: false }); this.renderer.returns.finish();
    this.view.toolHost?.deactivate(); this.view.abortActiveStroke(); this.view.stopSmoothNavigation(); this.view.stopPanInertia(); this.view.stopPanning();
    this.view.embedPicker?.close(); this.view.reservePanel?.close(); this.view.colorPicker?.close(false); this.view.flashcards?.closeMenu(); this.view.alternativeMenu?.close(); this.view.strokeLinks?.reset();
    this.view.pauseRecognition();
    const original = rectOf(polygon), collapsed = embed.fold ? original : { x: original.x, y: original.y, width: Math.max(64, Math.min(220, original.width)), height: 52 };
    const expanded = embed.fold ? absoluteRect(embed.fold.expanded, original) : fitExpandedRect({ ...original, width: Math.max(320, original.width), height: Math.max(240, original.height) }, collapsed);
    this.session = { id, document: this.view.engine.document, signature: this.signature(embed, owner), collapsed, expanded, stage: "collapsed" };
    this.view.beginnerHint?.invalidate();
    this.view.scrollEl.classList.add("is-fold-editing");
    this.ownerPath = this.view.strokePaths.get(owner.id); this.ownerPath?.classList.add("graphite-fold-edit-owner");
    this.layer = this.renderer.svg("g", { class: "graphite-fold-editor", "pointer-events": "none", "aria-hidden": "true" }); this.view.toolGroup.appendChild(this.layer);
    this.controls = this.doc.createElement("div"); this.controls.className = "graphite-fold-controls"; this.controls.setAttribute("data-graphite-ui", "true");
    this.controls.setAttribute("role", "group"); this.controls.setAttribute("aria-label", tr("Размеры сворачиваемого встраивания", "Collapsible embed sizes"));
    this.confirm = this.button("✓", tr("Подтвердить размер", "Confirm size"), () => this.accept());
    this.back = this.button("←", tr("Назад к свёрнутому размеру", "Back to collapsed size"), () => { if (this.session) { this.session.stage = "collapsed"; this.preview(); } });
    this.cancel = this.button("×", tr("Отменить настройку", "Cancel resizing"), () => this.close());
    this.doc.body.appendChild(this.controls); this.preview(); this.confirm.focus?.({ preventScroll: true }); return true;
  }
  button(text, label, action) {
    const button = this.doc.createElement("button"); button.type = "button"; button.textContent = text; button.setAttribute("aria-label", label); button.title = label;
    button.addEventListener("click", event => { if (event.detail === 0 && this.win.performance.now() - (this.lastPointerAt ?? -Infinity) > 500) action(); });
    this.controls.appendChild(button); return button;
  }
  preview() {
    const s = this.session; if (!s) return;
    if (!this.valid()) { this.close(); return; }
    this.renderer.setFoldPreview({ ...s }); this.refresh();
  }
  refresh() {
    const s = this.session; if (!s) return;
    if (!this.valid()) { this.close(); return; }
    const owner = this.view.engine.embeds.owner(this.view.engine.embeds.get(s.id)), path = this.view.strokePaths.get(owner.id);
    if (path !== this.ownerPath) { this.ownerPath?.classList.remove("graphite-fold-edit-owner"); this.ownerPath = path; path?.classList.add("graphite-fold-edit-owner"); }
    const r = s[s.stage], v = this.view, z = v.zoom;
    if (this.layer.parentNode !== v.toolGroup) v.toolGroup.appendChild(this.layer);
    this.layer.replaceChildren();
    if (s.stage === "expanded") this.layer.appendChild(this.renderer.svg("polygon", { points: rectPolygon(s.collapsed).map(p => `${p.x},${p.y}`).join(" "), class: "graphite-fold-anchor", "stroke-width": 1 / z }));
    this.layer.appendChild(this.renderer.svg("rect", { x: r.x, y: r.y, width: r.width, height: r.height, class: "graphite-fold-bounds", "stroke-width": 1.5 / z }));
    for (const [name, x, y] of HANDLES) this.layer.appendChild(this.renderer.svg("rect", { x: r.x + r.width * x - 5 / z, y: r.y + r.height * y - 5 / z,
      width: 10 / z, height: 10 / z, rx: 2 / z, class: "graphite-fold-handle", "data-handle": name, "stroke-width": 1 / z }));
    const canvas = v.svg.getBoundingClientRect(), pane = v.scrollEl.getBoundingClientRect();
    const x = canvas.left + (r.x + r.width - v.canvasOrigin.x) * z + 8, y = canvas.top + (r.y - v.canvasOrigin.y) * z;
    this.controls.style.left = `${Math.max(pane.left + 6, Math.min(pane.right - 44, x))}px`;
    this.controls.style.top = `${Math.max(pane.top + 6, Math.min(pane.bottom - 150, y))}px`;
    this.back.hidden = s.stage !== "expanded";
    const label = s.stage === "collapsed" ? tr("Подтвердить свёрнутый размер", "Confirm collapsed size") : tr("Сохранить размеры встраивания", "Save embed sizes");
    this.confirm.setAttribute("aria-label", label); this.confirm.title = label;
  }
  accept() {
    const s = this.session; if (!s || this.gesture || !this.valid()) { if (s && !this.valid()) this.close(); return false; }
    if (s.stage === "collapsed") { s.expanded = fitExpandedRect(s.expanded, s.collapsed); s.stage = "expanded"; this.preview(); return true; }
    const snapshot = this.renderer.folds.capture(this.renderer.items.get(s.id));
    const changed = this.view.engine.embeds.setFold(s.id, s.collapsed, s.expanded), id = s.id;
    this.close();
    if (changed) {
      this.view.renderAll(); this.view.adjustHeightToContent(); this.view.markDirty(); void this.view.saveNow();
      const item = this.renderer.items.get(id); if (item) this.renderer.folds.animate(item, snapshot?.from || item.textBox, { fade: true, snapshot });
    }
    return !!changed;
  }
  pointer(event) {
    if (!this.session) return false;
    if (this.events.has(event)) return true; this.events.add(event);
    if (this.view.app.workspace.activeLeaf !== this.view.leaf || this.doc.hidden || !this.valid()) { this.close(); return false; }
    const canvas = this.view.svg.contains(event.target) || this.view.scrollEl.contains(event.target), control = this.controls.contains(event.target), g = this.gesture;
    if (!canvas && !control && !g) return false;
    event.preventDefault(); event.stopImmediatePropagation?.();
    if (this.panId != null) {
      if (event.pointerId !== this.panId) return true;
      if (["pointermove", "pointerrawupdate"].includes(event.type)) { this.view.movePanning(event); this.renderer.sync(); }
      else if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) { this.panId = null; this.view.stopPanning(true, false); this.refresh(); }
      return true;
    }
    if (g) {
      if (event.pointerId !== g.id) { g.invalid = true; return true; }
      if (["pointercancel", "lostpointercapture"].includes(event.type) || event.buttons & 34) { this.session[this.session.stage] = g.rect; this.release(); this.preview(); return true; }
      const point = this.view.getPoint(event);
      if (["pointermove", "pointerrawupdate", "pointerup"].includes(event.type)) {
        if (!g.button) this.session[this.session.stage] = resizeFoldRect(g.rect, g.handle, point.x - g.start.x, point.y - g.start.y,
          this.session.stage === "expanded" ? this.session.collapsed : null, this.session.stage === "expanded" ? { width: 160, height: 100 } : undefined);
        if ([...(event.getCoalescedEvents?.() || []), event].some(sample => Math.hypot(sample.clientX - g.x, sample.clientY - g.y) > 8)) g.invalid = true;
        this.preview();
      }
      if (event.type === "pointerup") {
        this.release();
        if (g.button && !g.invalid) {
          if (g.button === this.confirm) this.accept(); else if (g.button === this.cancel) this.close();
          else if (g.button === this.back) { this.session.stage = "collapsed"; this.preview(); }
        }
      }
      return true;
    }
    const r = this.session[this.session.stage], point = this.view.getPoint(event);
    const button = [this.confirm, this.cancel, this.back].find(b => !b.hidden && b.contains(event.target));
    const handle = HANDLES.find(([, x, y]) => Math.hypot(point.x - r.x - r.width * x, point.y - r.y - r.height * y) <= 14 / this.view.zoom)?.[0] || "move";
    const cursors = { n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize", nw: "nwse-resize", se: "nwse-resize", ne: "nesw-resize", sw: "nesw-resize", move: "move" };
    if (canvas) this.cursor(cursors[handle]);
    if (event.type === "pointerdown" && event.button === 2 && event.isPrimary !== false) {
      this.view.startPanning(event, "button"); if (this.view.panState) { this.panId = event.pointerId; this.cursor(''); } return true;
    }
    if (event.type !== "pointerdown" || event.button !== 0 || event.isPrimary === false || event.buttons & 34) return true;
    if (!button && (point.x < r.x - 14 / this.view.zoom || point.y < r.y - 14 / this.view.zoom || point.x > r.x + r.width + 14 / this.view.zoom || point.y > r.y + r.height + 14 / this.view.zoom)) return true;
    this.lastPointerAt = this.win.performance.now();
    const capture = button || this.view.svg;
    this.gesture = { id: event.pointerId, start: point, x: event.clientX, y: event.clientY, rect: { ...r }, handle, button, capture };
    try { capture.setPointerCapture(event.pointerId); } catch { this.release(); }
    return true;
  }
  cursor(value) {
    if (this.view.canvasCursor?.setNative) this.view.canvasCursor.setNative(this.view.svg, value);
    else this.view.svg.style.cursor = value;
  }
  release() {
    const g = this.gesture; this.gesture = null;
    if (g?.capture?.hasPointerCapture?.(g.id)) g.capture.releasePointerCapture(g.id);
  }
  keyDown(event) {
    if (!this.session) return false;
    if (event.isComposing) return true;
    if (event.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")) return true;
    event.preventDefault(); event.stopPropagation?.();
    if (event.code === "Tab") {
      const buttons = [this.confirm, this.back, this.cancel].filter(b => !b.hidden), index = buttons.indexOf(this.doc.activeElement);
      buttons[(index + (event.shiftKey ? buttons.length - 1 : 1) + buttons.length) % buttons.length].focus?.({ preventScroll: true });
    }
    else if (event.code === "Escape") this.close();
    else if (["Enter", "Space"].includes(event.code) && !event.repeat) {
      if (event.target === this.cancel) this.close();
      else if (event.target === this.back) { this.session.stage = "collapsed"; this.preview(); }
      else if (event.code === "Enter" || event.target === this.confirm) this.accept();
    }
    else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.code) && !this.gesture) {
      const s = this.session, step = event.shiftKey ? 10 : 1;
      s[s.stage] = resizeFoldRect(s[s.stage], event.altKey ? ["ArrowLeft", "ArrowRight"].includes(event.code) ? "e" : "s" : "move", (event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0) * step,
        (event.code === "ArrowDown" ? 1 : event.code === "ArrowUp" ? -1 : 0) * step, s.stage === "expanded" ? s.collapsed : null); this.preview();
    }
    return true;
  }
  close() {
    if (!this.session) return;
    this.session = null; this.release(); this.ownerPath?.classList.remove("graphite-fold-edit-owner"); this.ownerPath = null;
    this.view.beginnerHint?.invalidate();
    if (this.panId != null) { this.panId = null; this.view.stopPanning(true, false); }
    this.view.scrollEl.classList.remove("is-fold-editing"); this.cursor('');
    this.layer?.remove(); this.controls?.remove(); this.layer = this.controls = null;
    this.renderer.setFoldPreview(null); this.view.scrollEl.focus?.({ preventScroll: true });
    if (this.view.ready) this.view.resumeRecognition();
  }
  destroy() {
    this.close();
    for (const name of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"])
      this.doc.removeEventListener(name, this.onPointer, true);
  }
}
module.exports = { FoldEditor };
