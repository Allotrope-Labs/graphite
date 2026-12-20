// Pen activation must not depend on a driver-generated compatibility click.
// Mouse and keyboard keep native click activation; every pen contact owns its
// following click copies so a toggle can never run twice.
class HudButtonInput {
  constructor(button, { enabled = () => true, activate, onPress = () => {}, guardPenClick = false }) {
    this.button = button; this.enabled = enabled; this.activate = activate; this.onPress = onPress;
    this.guardPenClick = guardPenClick;
    this.listeners = []; this.documentListeners = []; this.press = null; this.penClick = false;
    if (guardPenClick) this.on(button, 'keydown', event => {
      if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) this.penReleasedAt = undefined;
    });
    this.on(button, "pointerenter", () => this.bindDocument());
    this.on(button, "focus", () => this.bindDocument());
    this.on(button, "pointerdown", event => this.down(event));
    this.on(button, "click", event => this.click(event));
    this.bindDocument();
  }
  on(target, type, handler, options, listeners = this.listeners) {
    target.addEventListener(type, handler, options);
    listeners.push(() => target.removeEventListener(type, handler, options));
  }
  bindDocument() {
    const doc = this.button.ownerDocument;
    if (this.doc === doc) return;
    this.reset(); for (const remove of this.documentListeners) remove(); this.documentListeners = [];
    this.doc = doc;
    const listen = (target, type, handler) => this.on(target, type, handler, true, this.documentListeners);
    for (const type of ["pointermove", "pointerrawupdate"]) listen(doc, type, event => this.move(event));
    listen(doc, "pointerup", event => this.up(event));
    listen(doc, "pointercancel", event => { if (event.pointerId === this.press?.id) this.reset(); });
    listen(doc, "lostpointercapture", event => { if (event.pointerId === this.press?.id && !this.press.released) this.reset(); });
    // Capture also receives focus leaving individual controls. Only an actual
    // window blur cancels the contact; focusing this button must keep its tap.
    listen(doc.defaultView, "blur", event => { if (event.target === this.doc.defaultView) this.reset(); });
    listen(doc, "visibilitychange", () => { if (doc.hidden) this.reset(); });
  }
  available() { return !this.button.hidden && !this.button.disabled && !this.doc.hidden && this.enabled(); }
  consume(event) { event.preventDefault(); event.stopPropagation?.(); }
  down(event) {
    this.bindDocument();
    this.onPress(event);
    if (this.press && this.press.id !== event.pointerId) return;
    this.penClick = event.pointerType === "pen";
    this.press = this.available() && event.isPrimary !== false && event.button === 0 && !(event.buttons & 34)
      ? { id: event.pointerId, pen: this.penClick, x: event.clientX, y: event.clientY, valid: true, released: false } : null;
    if (!this.penClick) return;
    this.consume(event);
    if (this.press) { try { this.button.setPointerCapture(event.pointerId); } catch {} }
  }
  move(event) {
    const press = this.press;
    if (!press || press.id !== event.pointerId) return;
    if (event.buttons & 34 || [...(event.getCoalescedEvents?.() || []), event]
      .some(point => Math.hypot(point.clientX - press.x, point.clientY - press.y) > 5)) press.valid = false;
  }
  up(event) {
    const press = this.press;
    if (!press || press.id !== event.pointerId) return;
    this.move(event); press.released = true;
    if (!press.pen) return;
    this.consume(event); this.press = null;
    if (this.guardPenClick) this.penReleasedAt = this.doc.defaultView.performance.now();
    if (this.button.hasPointerCapture?.(press.id)) { try { this.button.releasePointerCapture(press.id); } catch {} }
    const rect = this.button.getBoundingClientRect();
    if (press.valid && event.button === 0 && !(event.buttons & 34) && this.available() &&
         event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom) return this.activate(event);
  }
  click(event) {
    const keyboard = !event.pointerType && !(event.detail > 0);
    // Some tablet drivers also emit a detail-zero click without pointerType.
    // It must not advance a second wizard step or confirm a destructive choice.
    if (keyboard && this.penReleasedAt != null && this.doc.defaultView.performance.now() - this.penReleasedAt < 750) {
      this.consume(event); return;
    }
    if (!keyboard && (this.penClick || event.pointerType === "pen")) { this.consume(event); return; }
    const press = this.press; this.press = null;
    if (this.available() && (keyboard || press?.valid && press.released && (event.pointerId == null || event.pointerId === press.id))) return this.activate(event);
    else event.preventDefault();
  }
  reset() {
    const press = this.press; this.press = null;
    if (press?.pen && this.button.hasPointerCapture?.(press.id)) {
      try { this.button.releasePointerCapture(press.id); } catch {}
    }
  }
  destroy() { this.reset(); for (const remove of [...this.listeners, ...this.documentListeners]) remove(); this.listeners = []; this.documentListeners = []; }
}

module.exports = { HudButtonInput };
