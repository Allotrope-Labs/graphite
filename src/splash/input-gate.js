// Capture before document/element handlers, and keep the dismissing contact owned
// through release. The first tap can close the splash but can never draw or pan.
class SplashInputGate {
  constructor(parent, screen, { targets = () => [], isActive = () => true, canDismiss = () => true, onDismiss, onUnblock = () => {} } = {}) {
    this.parent = parent; this.screen = screen; this.targets = targets; this.isActive = isActive;
    this.canDismiss = canDismiss; this.onDismiss = onDismiss; this.onUnblock = onUnblock; this.contacts = new Set(); this.inertTargets = new Map();
    this.veil = parent.ownerDocument.createElement("div"); this.veil.className = "graphite-splash-input-shield";
    this.veil.setAttribute("aria-hidden", "true"); this.veil.hidden = true; parent.appendChild(this.veil);
    this.listen = event => this.handle(event);
    this.release = () => { this.contacts.clear(); this.clearTail(); this.sync(); };
    this.blur = event => { if (event.target === this.win) this.release(); };
    this.visibility = () => { if (this.doc.hidden) this.release(); };
    this.syncDocument();
  }
  get blocked() { return this.screen.blocksInput || this.contacts.size > 0; }
  consume(event) { event.preventDefault?.(); event.stopImmediatePropagation?.(); event.stopPropagation?.(); return true; }
  handle(event) {
    if (!this.blocked && !this.tail) return false;
    if(this.parent.classList.contains('has-graphite-setup'))return false;
    const target = event.target, inPane = this.parent.contains(target), inScreen = this.screen.element.contains(target);
    if (event.type?.startsWith("key")) {
      if (!this.blocked || event.key === "Tab" || inScreen && this.screen.visible || target?.closest?.(".modal-container, .menu")) return false;
      return inPane || this.isActive() && target === this.doc.body ? this.consume(event) : false;
    }
    if (event.type === "pointerdown" && !this.screen.blocksInput && !this.contacts.size) this.clearTail();
    if (this.contacts.has(event.pointerId)) {
      if (event.type === "pointerup" || event.type === "pointercancel") {
        this.contacts.delete(event.pointerId); this.clearTail(); this.tail = true;
        this.tailTimer = this.win.setTimeout(() => { this.tail = false; this.tailTimer = null; }, 400);
        this.sync();
      }
      return this.consume(event);
    }
    if (!inPane || inScreen && this.screen.visible) return false;
    if (!this.blocked) return this.tail && ["click", "auxclick", "dblclick", "contextmenu"].includes(event.type) ? this.consume(event) : false;
    if (event.type === "pointerdown") {
      this.contacts.add(event.pointerId);
      if (this.screen.visible && this.canDismiss() && event.isPrimary !== false && [0, 2].includes(event.button)) this.dismiss();
      this.sync();
    } else if (["click", "auxclick", "contextmenu"].includes(event.type) && this.screen.visible && this.canDismiss()) this.dismiss();
    return this.consume(event);
  }
  dismiss() { this.restoreFocus = true; this.onDismiss?.(); }
  requestFocus() { this.restoreFocus = true; this.sync(); }
  clearTail() { if (this.tailTimer != null) this.win.clearTimeout(this.tailTimer); this.tailTimer = null; this.tail = false; }
  sync() {
    const blocked = this.blocked; this.veil.hidden = !blocked;
    for (const target of this.targets().filter(Boolean)) {
      if (blocked && !this.inertTargets.has(target)) { this.inertTargets.set(target, target.inert); target.inert = true; }
    }
    if (!blocked) { for (const [target, inert] of this.inertTargets) target.inert = inert; this.inertTargets.clear(); }
    this.parent.classList.toggle("has-graphite-splash", blocked);
    if (!blocked && this.restoreFocus) { this.restoreFocus = false; this.onUnblock(); }
  }
  bind(remove = false) {
    const method = remove ? "removeEventListener" : "addEventListener";
    // Only pointer contacts can start on the shield and finish outside the
    // pane. Keep cancelable scrolling events off the host window.
    for (const type of ["wheel", "touchstart", "touchmove", "touchend", "gesturestart", "gesturechange"])
      this.parent[method](type, this.listen, { capture: true, passive: false });
    for (const type of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "pointerover", "pointerout", "lostpointercapture",
      "click", "auxclick", "dblclick", "contextmenu", "dragstart", "keydown", "keypress", "keyup"])
      this.win[method](type, this.listen, { capture: true, passive: false });
    this.win[method]("blur", this.blur, true);
    this.doc[method]("visibilitychange", this.visibility);
  }
  syncDocument() {
    if (this.doc === this.parent.ownerDocument) return;
    if (this.win) { this.bind(true); this.release(); }
    this.doc = this.parent.ownerDocument; this.win = this.doc.defaultView; this.bind(); this.sync();
  }
  destroy() {
    this.bind(true); this.contacts.clear(); this.clearTail(); this.restoreFocus = false;
    for (const [target, inert] of this.inertTargets) target.inert = inert;
    this.inertTargets.clear(); this.parent.classList.remove("has-graphite-splash"); this.veil.remove();
  }
}
module.exports = { SplashInputGate };
