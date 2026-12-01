const { SliderControl } = require("./slider-control");
const { normalizePenSettings, SMOOTHING_STEP } = require("./pen-settings");
const { playMenuEntrance, finishMenuEntrance, playMenuExit, finishMenuExits } = require("./menu-motion");

// The Pie contact only previews. A separate contact edits a local draft; only
// its successful release writes the shared preference. No document edit session.
class PenSmoothingPanel {
  constructor(view, { getSettings, commit, onError = () => {} }) {
    this.view = view; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.getSettings = getSettings; this.commit = commit; this.onError = onError;
    this.state = "hidden"; this.draft = null; this.blocked = new Map();
  }
  get pinned() { return this.state === "pinned" || this.state === "adjusting"; }
  preview(sector, center) {
    if (this.pinned) return;
    if (sector?.settingId !== "smoothing" || !center) { this.close(); return; }
    if (this.state === "preview") return;
    finishMenuExits(this.view, this);
    const session = {
      valid: true, preview: null,
      state: () => ({ count: 1, value: this.draft ?? normalizePenSettings(this.getSettings()).smoothing }),
      update: value => { this.draft = session.preview = value; this.state = "adjusting"; },
      cancel: () => { this.draft = session.preview = null; },
      commit: value => {
        this.draft = session.preview = value;
        try { Promise.resolve(this.commit({ smoothing: value })).catch(this.onError); } catch (error) { this.onError(error); }
      }
    };
    this.control = new SliderControl(this.view, session, {
      label: "Сглаживание", max: 100, step: SMOOTHING_STEP, majorEvery: 5,
      format: value => `${value}%`, describe: value => `Сглаживание ${value} процентов`,
      icon: [["M2 12L4 6L6 14L8 8", "1.3"], ["M8 8C11 1 12 19 18 6", "1.8"]],
      explicitKeyboardCommit: true, cancelOnBlur: true,
      onExpansion: control => {
        // Expand symmetrically around the final rail position. Pinning halfway
        // through the reveal never moves the target under the next contact.
        if (this.top !== undefined) control.element.style.top = `${this.top + (control.expansionHeight - control.extraHeight) / 2}px`;
      },
      onFinish: reason => { if (reason !== "pointer-start") { this.close(); this.view.scrollEl.focus?.({ preventScroll: true }); } },
      onCancel: () => this.close()
    });
    const element = this.element = this.control.element;
    element.classList.add("graphite-smoothing-panel"); element.inert = true;
    element.setAttribute("aria-hidden", "true");
    this.control.slider.tabIndex = -1;
    this.doc.body.appendChild(element); this.state = "preview";
    this.position(center); this.control.setExpanded(true);
    playMenuEntrance(this.view, element, { from: "-7px 7px" });
  }
  position(center) {
    const rect = this.view.scrollEl.getBoundingClientRect(), inset = 8;
    const left = Math.max(0, rect.left), top = Math.max(0, rect.top);
    const right = Math.min(rect.right, this.win.innerWidth || rect.right), bottom = Math.min(rect.bottom, this.win.innerHeight || rect.bottom);
    const width = Math.min(272, Math.max(0, right - left - 2 * inset)), height = 82;
    const preferred = center.x + 91 + 8;
    const x = preferred + width <= right - inset ? preferred : center.x - 91 - 8 - width;
    this.top = Math.max(top + inset, Math.min(bottom - height - inset, center.y - 82));
    Object.assign(this.element.style, { width: `${width}px`, left: `${Math.max(left + inset, Math.min(right - width - inset, x))}px`, top: `${this.top}px` });
    this.control.paintExpansion(this.control.expansion);
  }
  pin(center) {
    if (this.state !== "preview") this.preview({ settingId: "smoothing" }, center);
    if (!this.element) return;
    this.state = "pinned";
    // Keep the same surface and coordinates. Complete label expansion before
    // focusing so the detached control immediately explains its purpose.
    this.control.setExpanded(true, true);
    this.element.inert = false; this.element.removeAttribute("aria-hidden");
    this.element.setAttribute("role", "dialog"); this.element.setAttribute("aria-label", "Сглаживание пера");
    this.control.slider.tabIndex = 0; this.control.slider.focus?.({ preventScroll: true });
  }
  refresh() {
    if (this.control && this.draft === null && !this.control.pointer && !this.control.keyboard) this.control.refresh();
  }
  consume(event) { event.preventDefault(); event.stopImmediatePropagation?.(); event.stopPropagation?.(); }
  swallow(event) {
    // The panel can disappear immediately; capture on the stable canvas so its
    // removal cannot release an outside contact back into the drawing surface.
    const capture = this.view.svg;
    this.blocked.set(event.pointerId, capture);
    try { capture?.setPointerCapture(event.pointerId); } catch {}
  }
  handlePointer(event) {
    if (this.blocked.has(event.pointerId)) {
      this.consume(event);
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        const capture = this.blocked.get(event.pointerId); this.blocked.delete(event.pointerId);
        if (capture?.hasPointerCapture?.(event.pointerId)) capture.releasePointerCapture(event.pointerId);
      }
      return true;
    }
    if (!this.pinned) return false;
    const pointer = this.control.pointer;
    if (pointer && event.pointerId !== pointer.id) {
      this.consume(event); if (event.type === "pointerdown") this.swallow(event); return true;
    }
    if (this.view.isPanPointer?.(event)) { this.close(); this.view.scrollEl.focus?.({ preventScroll: true }); return false; }
    if (pointer) { this.consume(event); return this.control.handlePointer(event); }
    if (event.type !== "pointerdown") return false;
    this.consume(event);
    if (event.button !== 0 || event.isPrimary === false) { this.swallow(event); return true; }
    if (!this.element.contains(event.target)) { this.swallow(event); this.close(); return true; }
    finishMenuEntrance(this.element);
    if (this.control.handlePointer(event) && this.control.pointer) this.state = "adjusting";
    return true;
  }
  keyDown(event) {
    if (!this.pinned || event.isComposing) return false;
    if (event.code === "Space" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      this.close(); this.view.scrollEl.focus?.({ preventScroll: true }); return false;
    }
    if (event.code === "Escape") { this.consume(event); this.close(); return true; }
    if (event.code === "Tab") { this.close(); return false; }
    const control = this.control, consumed = control.keyDown(event);
    return consumed;
  }
  keyUp(event) { return this.pinned ? this.control.keyUp(event) : false; }
  close(immediate = false) {
    if (!this.element) return;
    const element = this.element, control = this.control;
    this.state = "hidden"; this.element = this.control = null; this.draft = null; this.top = undefined;
    if (!immediate) playMenuExit(this.view, element, { owner: this });
    finishMenuEntrance(element); control.destroy();
  }
  reset() {
    this.close(true); finishMenuExits(this.view, this);
    for (const [id, capture] of this.blocked) if (capture?.hasPointerCapture?.(id)) capture.releasePointerCapture(id);
    this.blocked.clear();
  }
  destroy() { this.reset(); }
}

module.exports = { PenSmoothingPanel };
