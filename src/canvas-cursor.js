const CURSOR_GAP_MS = 80;
const CURSOR_JUMP_PX = 48;
const CURSOR_LERP_MS = 80;
const CURSOR_HOTSPOT_PX = 12;

// One software crosshair follows both mouse and pen. Only pen reacquisition is
// interpolated; ink and viewport input keep their original coordinates.
class CanvasCursor {
  constructor(container, options = {}) {
    this.container = container;
    this.doc = container.ownerDocument;
    this.win = this.doc.defaultView;
    this.motionQuery = options.motionQuery||this.win.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.isPanning = options.isPanning || (event => event.button === 2 || (event.buttons & 2) !== 0);
    this.isSuppressed = options.isSuppressed || (()=>false);
    this.element = this.doc.createElement("div");
    this.element.className = "graphite-canvas-cursor";
    this.element.setAttribute("aria-hidden", "true");
    this.element.hidden = true;
    this.doc.body.appendChild(this.element);
    this.last = null;
    this.position = null;
    this.target = null;
    this.recovery = null;
    this.frame = null;
    this.outOfRange = false;
    this.rawMotion = null;
    this.suspended = false;
    this.setStyle(options.style);
    this.bounds = null;
    this.boundsAt = -Infinity;
    this.paintedX = this.paintedY = null;
    this.container.classList.add("has-graphite-canvas-cursor");
    this.listeners = [];
    this.onMotion = () => {
      if (!this.motionQuery?.matches) return;
      this.cancelRecovery();
      if (this.target) this.paint(this.win.performance.now());
    };
    this.motionQuery?.addEventListener?.("change",this.onMotion);
    const listen = (target, type, handler) => {
      target.addEventListener(type, handler, true);
      this.listeners.push(() => target.removeEventListener(type, handler, true));
    };
    for (const type of ["pointerover", "pointermove", "pointerrawupdate", "pointerdown", "pointerup"]) {
      listen(this.doc, type, event => this.move(event));
    }
    listen(this.doc, "pointerout", event => this.leave(event));
    listen(this.doc, "pointercancel", event => {
      if (event.pointerId === this.last?.pointerId) this.hide();
    });
    listen(this.win, "blur", () => this.hide());
    listen(this.doc, 'visibilitychange', () => { if (this.doc.hidden) this.hide(); });
    const invalidateBounds = () => { this.bounds = null; };
    listen(this.win, "resize", invalidateBounds);
    listen(this.doc, "scroll", event => { if (event.target !== this.container) invalidateBounds(); });
    if (this.win.ResizeObserver) {
      this.resizeObserver = new this.win.ResizeObserver(invalidateBounds);
      this.resizeObserver.observe(container);
    }
  }

  containsPoint(event) {
    const now = this.win.performance.now();
    if (!this.bounds || now - this.boundsAt > 100) {
      this.bounds = this.container.getBoundingClientRect();
      this.boundsAt = now;
    }
    const rect = this.bounds;
    return event.clientX >= rect.left && event.clientX < rect.right &&
      event.clientY >= rect.top && event.clientY < rect.bottom;
  }

  move(event) {
    if (event.isPrimary === false) return;
    if (event.target?.closest?.('[data-graphite-ui],foreignObject,button,input,a,[role="button"]')) { this.hide(); return; }
    if (event.pointerType !== "pen" && event.pointerType !== "mouse") {
      this.hide();
      return;
    }
    // Drop the regular copy before any layout read or cursor style write.
    if (event.type === "pointermove" && this.hasRecentRawMotion(event)) return;
    if (!this.container.contains(event.target) || !this.containsPoint(event)) {
      this.hide();
      return;
    }
    if (!Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    if (this.rawMotion && (this.rawMotion.pointerId !== event.pointerId || this.rawMotion.pointerType !== event.pointerType)) {
      this.rawMotion = null;
    }
    // Chromium can dispatch a regular pointermove with a different
    // endpoint after raw input, including a newer timestamp. Never alternate
    // those coordinate streams: use raw while it is arriving, with move-only
    // fallback for devices that stop (or never start) sending raw updates.
    if (event.type === "pointerrawupdate") {
      this.rawMotion = { pointerId:event.pointerId, pointerType:event.pointerType, at:this.win.performance.now() };
    }
    const panning = this.isPanning(event);
    const time = Number.isFinite(event.timeStamp) ? event.timeStamp : this.win.performance.now();
    const recent = this.last?.pointerId === event.pointerId && this.last.pointerType === event.pointerType &&
      !this.outOfRange && time - this.last.t < CURSOR_GAP_MS;
    // Capture changes and button packets can repeat an older screen position
    // while raw motion is already ahead. They change the mode, not the cursor.
    if (recent && (event.type === "pointerover" || (panning &&
      (event.type === "pointerdown" || event.type === "pointerup" || event.button === 2)))) return;
    const snap = this.suspended || this.style === 'none' || this.native || event.pointerType !== "pen" || (!panning &&
      (event.type === "pointerdown" || event.type === "pointerup" || (event.buttons & 33) !== 0 || event.pressure > 0));
    const samples = event.getCoalescedEvents?.() || [];
    // A busy frame may batch a fast, perfectly continuous sweep. Inspect the
    // real samples rather than mistaking its endpoint for a digitizer jump.
    for (const sample of samples.length ? samples : [event]) this.update(sample, event.pointerId, event.pointerType, snap, false);
    this.schedulePaint();
  }

  update(sample, pointerId, pointerType, snap, paint = true) {
    if (!Number.isFinite(sample.clientX) || !Number.isFinite(sample.clientY)) return;
    const now = this.win.performance.now();
    const time = Number.isFinite(sample.timeStamp) ? sample.timeStamp : now;
    const last = this.last;
    if (last && last.pointerId === pointerId && time < last.t) return;
    const samePen = pointerType === "pen" && last?.pointerType === "pen" &&
      (last.pointerId === pointerId || this.outOfRange);
    const jumped = samePen && (this.outOfRange || time - last.t >= CURSOR_GAP_MS) &&
      Math.hypot(sample.clientX - last.x, sample.clientY - last.y) >= CURSOR_JUMP_PX;
    if (snap || !samePen || this.motionQuery?.matches) this.cancelRecovery();
    else if (jumped && this.position) {
      this.updatePosition(now);
      this.recovery = { x:this.position.x - sample.clientX, y:this.position.y - sample.clientY, started:now };
    }
    this.outOfRange = false;
    this.last = { x:sample.clientX, y:sample.clientY, t:time, pointerId, pointerType };
    this.target = { x:sample.clientX, y:sample.clientY };
    this.updatePosition(now);
    if (paint) this.schedulePaint();
  }

  updatePosition(now) {
    if (!this.target) return;
    const recovery = this.recovery;
    const remaining = recovery ? Math.max(0, 1 - (now - recovery.started) / CURSOR_LERP_MS) : 0;
    this.position = { x:this.target.x + (recovery?.x || 0) * remaining,
      y:this.target.y + (recovery?.y || 0) * remaining };
    return remaining;
  }

  schedulePaint() {
    if (this.style === 'none' || this.native || this.suspended) return;
    if(this.frame!==null)return;
    this.frame=this.win.requestAnimationFrame(()=>{
      this.frame=null;this.paint(this.win.performance.now());
    });
  }

  paint(now) {
    if(!this.target)return;
    if (this.style === 'none' || this.native || this.suspended || this.isSuppressed()) {
      this.element.hidden = true;
      this.cancelRecovery();
      return;
    }
    const remaining=this.updatePosition(now);
    // Align the thin cross to physical pixels so high-DPI fractional movement
    // doesn't blur its arms or change their apparent width between updates.
    const scale = this.win.devicePixelRatio || 1;
    const x = Math.round((this.position.x - CURSOR_HOTSPOT_PX) * scale) / scale;
    const y = Math.round((this.position.y - CURSOR_HOTSPOT_PX) * scale) / scale;
    if (x !== this.paintedX || y !== this.paintedY) {
      this.element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      this.paintedX = x; this.paintedY = y;
    }
    if (this.element.hidden) this.element.hidden = false;
    if (!remaining) this.cancelRecovery();
    else this.schedulePaint();
  }

  leave(event) {
    if (event.pointerId !== this.last?.pointerId) return;
    if (event.relatedTarget && this.container.contains(event.relatedTarget)) return;
    if (this.last.pointerType === "pen" && event.relatedTarget === null && this.containsPoint(event)) {
      // Pen lift out of digitizer range often keeps the old screen coordinates.
      // Retain its position for reacquisition, even if Windows assigns a new ID.
      this.outOfRange = true;
      this.rawMotion = null;
      return;
    }
    this.hide();
  }

  cancelRecovery() {
    if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
    this.frame = null;
    this.recovery = null;
  }

  hide() {
    this.cancelRecovery();
    this.element.hidden = true;
    this.last = this.target = this.position = null;
    this.outOfRange = false;
    this.rawMotion = null;
    this.bounds = null;
  }

  setStyle(style) {
    const next = ['hollow-dot','filled-dot','none'].includes(style) ? style : 'crosshair';
    if (next === this.style) return;
    this.style = next;
    this.element.setAttribute('data-cursor',next);
    this.refreshVisibility();
  }

  setNative(svg, value) {
    if (this.native === value && this.nativeSurface === svg) return;
    if (this.nativeSurface) this.nativeSurface.style.cursor = '';
    this.nativeSurface = svg;
    this.native = value;
    svg.style.cursor = value;
    this.refreshVisibility();
  }

  refreshVisibility() {
    this.cancelRecovery();
    if (this.target) this.paint(this.win.performance.now());
    else this.element.hidden = true;
  }

  setSuspended(value) {
    if (this.suspended === value) {
      // Presentation can end after the contact has already released suspension.
      // Re-evaluate suppression without waiting for another pointer packet.
      if (!value && this.target) this.paint(this.win.performance.now());
      return;
    }
    this.suspended = value;
    this.element.hidden=value||!this.target;
    this.cancelRecovery();
    // Keep tracking invisibly while the pie has its own pointer. Restore the
    // crosshair at release without waiting for the next physical movement.
    if (this.target) this.paint(this.win.performance.now());
  }

  getPanAnchor(event) {
    const last = this.last;
    const time = Number.isFinite(event.timeStamp) ? event.timeStamp : this.win.performance.now();
    if (last && this.hasRecentRawMotion(event) && last.pointerId === event.pointerId && last.pointerType === event.pointerType) {
      return { clientX:last.x, clientY:last.y, timeStamp:last.t };
    }
    if (last && last.pointerId === event.pointerId && last.pointerType === event.pointerType &&
      !this.outOfRange && Math.abs(time - last.t) < CURSOR_GAP_MS) {
      return { clientX:last.x, clientY:last.y, timeStamp:last.t };
    }
    return event;
  }

  hasRecentRawMotion(event) {
    const raw = this.rawMotion;
    return raw?.pointerId === event.pointerId && raw.pointerType === event.pointerType &&
      this.win.performance.now() - raw.at < CURSOR_GAP_MS;
  }

  destroy() {
    if (this.nativeSurface) this.nativeSurface.style.cursor = '';
    this.hide();
    this.motionQuery?.removeEventListener?.("change",this.onMotion);
    for (const remove of this.listeners) remove();
    this.listeners = [];
    this.resizeObserver?.disconnect();
    this.element.remove();
    this.container.classList.remove("has-graphite-canvas-cursor");
  }
}

module.exports = { CanvasCursor, CURSOR_HOTSPOT_PX };
