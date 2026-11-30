const SVG_NS = "http://www.w3.org/2000/svg";
let nextId = 0;

// Deliberately independent from StrokeLinkPreview: only the visual language is shared.
class CommentControl {
  constructor(view, parent) {
    this.view = view; this.doc = parent.ownerDocument; this.win = this.doc.defaultView;
    this.listeners = []; this.documentListeners = []; this.tooltip = null; this.openTimer = this.closeTimer = null;
    this.id = `graphite-comment-tip-${++nextId}`;
    const button = this.button = this.doc.createElement("button");
    button.type = "button"; button.className = "graphite-hud-button graphite-comments-toggle";
    button.setAttribute("data-graphite-ui", "true"); button.setAttribute("aria-label", "Комментарии");
    const icon = this.doc.createElementNS(SVG_NS, "svg");
    for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", width: 20, height: 20, fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" })) icon.setAttribute(key, String(value));
    const path = d => { const el = this.doc.createElementNS(SVG_NS, "path"); el.setAttribute("d", d); icon.appendChild(el); return el; };
    path("M20 11V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h2v3l4-3h1");
    path("M9 16s2.8-4 7-4 7 4 7 4-2.8 4-7 4-7-4-7-4Z");
    path("M16 14.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6");
    this.slash = path("m10 10 12 12");
    this.slash.setAttribute("class", "graphite-comments-slash");
    this.slash.setAttribute("pathLength", "1");
    this.slash.setAttribute("stroke-dasharray", "1 1");
    button.appendChild(icon); parent.appendChild(button);
    this.on(button, "pointerenter", event => {
      this.bindDocument();
      if (!["mouse", "pen"].includes(event.pointerType) || event.buttons) return;
      this.hovered = true; this.dismissed = false; this.schedule();
    });
    this.on(button, "pointerleave", () => { this.hovered = false; this.deferClose(); });
    this.on(button, "focus", () => { this.bindDocument(); this.focused = true; this.dismissed = false; this.open(); });
    this.on(button, "blur", () => { this.focused = false; this.deferClose(); });
    this.on(button, "pointerdown", event => {
      this.bindDocument();
      if (this.press && this.press.id !== event.pointerId) return;
      this.press = !this.blocked() && event.button === 0 && event.isPrimary !== false && !(event.buttons & 34)
        ? { id: event.pointerId, x: event.clientX, y: event.clientY, valid: true } : null;
      this.close();
    });
    this.on(button, "click", event => {
      const allowed = !this.blocked() && !button.hidden && (!(event.detail > 0 || event.pointerType) ||
        this.press?.valid && this.press.released && (event.pointerId == null || this.press.id === event.pointerId));
      this.press = null;
      if (!allowed) { event.preventDefault(); return; }
      view.toggleComments(); this.sync();
      if (this.focused || this.hovered) this.open();
    });
    this.sync();
  }
  on(target, type, handler, options, listeners = this.listeners) { target.addEventListener(type, handler, options); listeners.push(() => target.removeEventListener(type, handler, options)); }
  bindDocument() {
    const doc = this.button.ownerDocument;
    if (this.boundDocument === doc) return;
    // Obsidian adopts live view DOM when a tab moves between windows.
    this.reset(); for (const remove of this.documentListeners) remove(); this.documentListeners = [];
    this.doc = this.boundDocument = doc; this.win = doc.defaultView;
    const listen = (target, type, handler, options) => this.on(target, type, handler, options, this.documentListeners);
    const move = event => {
      if (this.press?.id === event.pointerId && [...(event.getCoalescedEvents?.() || []), event].some(p => Math.hypot(p.clientX - this.press.x, p.clientY - this.press.y) > 5)) this.press.valid = false;
    };
    for (const type of ["pointermove", "pointerrawupdate"]) listen(doc, type, move, true);
    listen(doc, "pointerup", event => {
      if (this.press?.id !== event.pointerId) return;
      move(event); this.press.released = true;
    }, true);
    listen(doc, "pointercancel", event => { if (this.press?.id === event.pointerId) this.press = null; }, true);
    listen(doc, "lostpointercapture", event => { if (this.press?.id === event.pointerId && !this.press.released) this.press = null; }, true);
    listen(doc, "keydown", event => { if (this.keyDown(event)) event.stopPropagation(); }, true);
    listen(this.win, "blur", () => this.reset());
    listen(doc, "visibilitychange", () => { if (doc.hidden) this.reset(); });
    listen(this.win, "resize", () => this.position());
  }
  blocked() {
    const v = this.view;
    return !v.ready || v.penId === "comment-pen" || v.drawing || !!v.panState || !!v.toolHost?.busy || !!v.widthSession?.drag || !!v.flashcards?.busy;
  }
  text() { return this.view.penId === "comment-pen"
    ? "Комментарии показаны на время работы пером. После смены пера вернётся прежняя видимость."
    : this.view.commentsVisible ? "Скрыть комментарии" : "Показать комментарии"; }
  sync() {
    if (this.destroyed) return;
    this.bindDocument();
    const has = this.view.engine.getContentStrokes().some(stroke => stroke.comment === true);
    if (!has && this.doc.activeElement === this.button) this.view.scrollEl.focus?.({ preventScroll: true });
    this.button.hidden = !has;
    this.button.setAttribute("aria-pressed", String(this.view.commentsVisible));
    this.button.setAttribute("aria-disabled", String(this.view.penId === "comment-pen"));
    this.button.classList.toggle("is-visible", this.view.commentsVisible);
    // A normalized dash draws/erases the actual path. CSS owns interruption and
    // reversal; sync never restarts a timeline or measures the SVG geometry.
    this.slash.style.strokeDashoffset = this.view.commentsVisible ? "1" : "0";
    if (!has) this.reset();
    else if (this.tooltip) { this.tooltip.textContent = this.text(); this.position(); }
  }
  keyDown(event) {
    if (event.code === "Escape" && this.tooltip) {
      this.dismissed = true; this.close(); event.preventDefault(); event.stopPropagation?.(); return true;
    }
    if (!this.button.contains(event.target) || !["Space", "Enter"].includes(event.code) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;
    if (event.repeat || this.blocked()) event.preventDefault();
    return true; // native button activation owns the eventual click; never start pan.
  }
  schedule() {
    this.cancelClose();
    if (this.tooltip || this.openTimer !== null || this.dismissed) return;
    this.openTimer = this.win.setTimeout(() => { this.openTimer = null; if (this.hovered) this.open(); }, 450);
  }
  open() {
    this.cancelClose();
    if (this.destroyed || this.dismissed || this.button.hidden || this.doc.hidden || this.view.drawing || this.view.panState) return;
    if (!this.tooltip) {
      const tooltip = this.tooltip = this.doc.createElement("div");
      tooltip.className = "graphite-comment-tooltip"; tooltip.id = this.id; tooltip.setAttribute("role", "tooltip");
      this.doc.body.appendChild(tooltip); this.button.setAttribute("aria-describedby", this.id);
      tooltip.onpointerenter = () => { this.tipHovered = true; this.cancelClose(); };
      tooltip.onpointerleave = () => { this.tipHovered = false; this.deferClose(); };
    }
    this.tooltip.textContent = this.text(); this.position();
  }
  position() {
    this.bindDocument();
    if (!this.tooltip) return;
    const anchor = this.button.getBoundingClientRect(), pane = this.view.contentEl.getBoundingClientRect();
    const leftEdge = Math.max(0, pane.left) + 8, rightEdge = Math.min(this.win.innerWidth || pane.right, pane.right) - 8;
    const topEdge = Math.max(0, pane.top) + 8, bottomEdge = Math.min(this.win.innerHeight || pane.bottom, pane.bottom) - 8;
    this.tooltip.style.maxWidth = `${Math.max(24, Math.min(280, rightEdge - leftEdge))}px`;
    const box = this.tooltip.getBoundingClientRect(), width = box.width || 180, height = box.height || 48;
    const center = (anchor.left + anchor.right) / 2;
    const left = Math.max(leftEdge, Math.min(rightEdge - width, center - width / 2));
    const below = anchor.top - height - 12 < topEdge;
    const top = Math.max(topEdge, Math.min(bottomEdge - height, below ? anchor.bottom + 12 : anchor.top - height - 12));
    this.tooltip.style.left = `${left}px`; this.tooltip.style.top = `${top}px`;
    this.tooltip.style.setProperty("--graphite-tooltip-arrow", `${Math.max(12, Math.min(width - 12, center - left))}px`);
    this.tooltip.classList.toggle("is-below", below);
  }
  cancelClose() { if (this.closeTimer !== null) this.win.clearTimeout(this.closeTimer); this.closeTimer = null; }
  deferClose() {
    this.cancelClose();
    this.closeTimer = this.win.setTimeout(() => { this.closeTimer = null; if (!this.hovered && !this.focused && !this.tipHovered) this.close(); }, 140);
  }
  close() {
    if (this.openTimer !== null) this.win.clearTimeout(this.openTimer); this.openTimer = null; this.cancelClose();
    this.tooltip?.remove(); this.tooltip = null; this.tipHovered = false; this.button.removeAttribute("aria-describedby");
  }
  reset() { this.press = null; this.hovered = this.focused = false; this.close(); }
  destroy() { this.destroyed = true; this.reset(); for (const remove of [...this.listeners, ...this.documentListeners]) remove(); this.listeners = []; this.documentListeners = []; this.button.remove(); }
}
module.exports = { CommentControl };
