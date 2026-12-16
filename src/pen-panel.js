const { playMenuEntrance, finishMenuEntrance, finishMenuMotion } = require("./menu-motion");

// Single-contact, pen-first dialog shell. It owns an entire outside contact and
// never turns a scroll, cancelled contact or a second pointer into a selection.
class PenPanel {
  constructor(view) {
    this.view = view; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView; this.events = []; this.pointer = null; this.frame = null;
    this.exits = new Map(); this.motionPreference = view.motionQuery;
    this.onMotion = () => { if (this.view.motionQuery?.matches) { this.stopInertia(); this.clearExits(); } };
    this.motionPreference?.addEventListener?.("change", this.onMotion);
    for (const type of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"]) {
      const handler = event => this.handlePointer(event); this.doc.addEventListener(type, handler, true); this.events.push([type, handler]);
    }
    this.wheel = event => {
      if (!this.session || !this.element.contains(event.target)) return;
      event.preventDefault(); event.stopImmediatePropagation?.(); this.stopInertia();
      const scroll = this.scroller(event.target); if (scroll) scroll.scrollTop += event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? scroll.clientHeight : 1);
    };
    this.doc.addEventListener("wheel", this.wheel, { capture: true, passive: false });
  }
  create(parent, label) {
    finishMenuMotion(parent);
    this.close(); this.clearExits(); this.view.cancelTimer(); this.view.cancelPreviewWork(); this.view.markdownEmbeds?.exitReading();
    this.session = { parent, document: this.view.engine.document }; this.composing = false; this.positioned = false;
    this.view.beginnerHint?.invalidate();
    this.element = this.doc.createElement("div"); this.element.className = "graphite-pen-panel";
    this.element.setAttribute("role", "dialog"); this.element.setAttribute("aria-label", label); this.element.setAttribute("data-graphite-ui", "true"); this.element.tabIndex = -1;
    this.doc.body.appendChild(this.element);
    this.navigation = this.node("div", "graphite-picker-heading");
    this.backButton = this.button("←", "back", this.navigation); this.backButton.setAttribute("aria-label", "Назад"); this.backButton.hidden = !parent;
    this.node("strong", "", label, this.navigation);
    this.button("×", "close", this.navigation).setAttribute("aria-label", "Закрыть панель");
    this.element.addEventListener("click", event => { event.preventDefault(); event.stopImmediatePropagation?.(); if (!event.detail && !event.pointerType && this.win.performance.now() - (this.lastPointerAt ?? -Infinity) >= 750) { const button = event.target.closest?.("button"); if (button && !button.disabled) this.action(button.dataset.action); } });
    if (parent && parent === this.view.alternativeMenu?.menuEl) this.view.alternativeMenu.pinned = true;
    return this.session;
  }
  node(tag, className, text, parent = this.element) {
    const element = this.doc.createElement(tag); if (className) element.className = className; if (text != null) element.textContent = text; parent?.appendChild(element); return element;
  }
  button(text, action, parent, className = "") {
    const button = this.node("button", `graphite-pen-action ${className}`, text, parent); button.type = "button"; button.dataset.action = action; return button;
  }
  position() {
    if (!this.session) return;
    if (this.hiddenParent) this.hiddenParent.style.visibility = this.parentVisibility || "";
    this.hiddenParent = null;
    if (this.session.parent) this.session.parent.style.translate = "";
    const viewport = this.view.scrollEl.getBoundingClientRect(), parent = this.session.parent, rect = parent?.getBoundingClientRect();
    const width = Math.min(320, Math.max(0, (viewport.width || viewport.right - viewport.left) - 16)), height = Math.max(0, Math.min(640, (viewport.height || viewport.bottom - viewport.top) - 16));
    this.element.classList.toggle("is-short", height < 360);
    this.element.style.width = `${width}px`; this.element.style.height = `${height}px`;
    const compact = rect && width + (rect.width || rect.right - rect.left) + 22 > (viewport.width || viewport.right - viewport.left);
    if (compact && !this.hiddenParent) { this.hiddenParent = parent; this.parentVisibility = parent.style.visibility; parent.style.visibility = "hidden"; }
    const left = Math.max(viewport.left + 8, Math.min(viewport.right - width - 8, rect ? compact ? rect.left : rect.right + 6 : viewport.left + 8));
    if (rect && !compact) parent.style.translate = `${left - rect.right - 6}px 0`;
    this.element.style.left = `${left}px`; this.element.style.top = `${Math.max(viewport.top + 8, Math.min(viewport.bottom - height - 8, rect?.top ?? viewport.top + 8))}px`;
    if (!this.positioned) playMenuEntrance(this.view, this.element);
    this.positioned = true;
  }
  scroller(target) { return this.element?.classList.contains("is-short") ? this.element : target?.closest?.("[data-pen-scroll]") || (this.list?.contains(target) ? this.list : null); }
  handlePointer(event) {
    if (!this.session && !this.pointer) return false;
    if (this.session && event.type === "pointerdown" && this.view.isPanPointer(event)) { this.close(); this.view.onPointerDown(event); event.preventDefault(); event.stopImmediatePropagation?.(); return true; }
    if (this.pointer) {
      const press = this.pointer;
      if (event.pointerId !== press.id) { press.invalid = true; event.preventDefault(); event.stopImmediatePropagation?.(); return true; }
      event.preventDefault(); event.stopImmediatePropagation?.();
      for (const sample of [...(event.getCoalescedEvents?.() || []), event]) press.maxDrift = Math.max(press.maxDrift, Math.hypot(sample.clientX - press.x, sample.clientY - press.y));
      const now = this.win.performance.now();
      if (["pointermove", "pointerrawupdate"].includes(event.type) && press.scroll && press.maxDrift > 6) {
        press.scroll.scrollTop -= event.clientY - press.lastY; press.samples.push({ time: now, position: press.scroll.scrollTop });
        press.samples = press.samples.filter(sample => now - sample.time <= 80);
      }
      press.lastY = event.clientY;
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        this.pointer = null;
        if (press.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
        if (event.type === "pointerup" && !press.invalid && this.session === press.session && press.maxDrift <= 6 && now - press.time <= 350) {
          if (press.outside) this.close();
          else if (press.action && !press.disabled && !press.button.disabled && this.element.contains(press.button) && press.sequence === this.sequence) this.action(press.action);
        } else if (event.type === "pointerup" && !press.invalid && press.scroll && press.maxDrift > 6) this.inertia(press.scroll, press.samples);
      }
      return true;
    }
    if (event.type !== "pointerdown") return false;
    const inside = this.element.contains(event.target);
    if (inside && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) { this.stopInertia(); event.stopImmediatePropagation?.(); return true; }
    // Parent launchers keep their own actions, unless this is a compact panel.
    if (this.session.parent?.contains(event.target) && !this.hiddenParent) return false;
    event.preventDefault(); event.stopImmediatePropagation?.(); this.stopInertia();
    this.element.focus?.({ preventScroll: true });
    const button = inside ? event.target.closest?.("button") : null, scroll = inside ? this.scroller(event.target) : null, time = this.lastPointerAt = this.win.performance.now();
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, lastY: event.clientY, maxDrift: 0, time,
      action: button?.dataset.action, button, disabled: button?.disabled, session: this.session, sequence: this.sequence,
      invalid: event.button !== 0 || event.isPrimary === false, outside: !inside, scroll,
      samples: scroll ? [{ time, position: scroll.scrollTop }] : [] };
    try { this.element.setPointerCapture(event.pointerId); this.pointer.capture = this.element; } catch { this.pointer.invalid = true; }
    return true;
  }
  inertia(scroll, samples) {
    if (!this.session || this.view.motionQuery?.matches || samples.length < 2) return;
    let previous = this.win.performance.now(), velocity = (samples.at(-1).position - samples[0].position) / Math.max(1, samples.at(-1).time - samples[0].time);
    const step = now => { this.frame = null; if (!this.session) return;
      const dt = Math.min(32, now - previous), before = scroll.scrollTop; previous = now; scroll.scrollTop += velocity * dt; velocity *= Math.exp(-dt / 140);
      if (scroll.scrollTop !== before && Math.abs(velocity) > .015) this.frame = this.win.requestAnimationFrame(step);
    }; this.frame = this.win.requestAnimationFrame(step);
  }
  stopInertia() { if (this.frame != null) this.win.cancelAnimationFrame(this.frame); this.frame = null; }
  keyDown(event) {
    if (!this.session) return false;
    if (event.code === "Space" && !event.isComposing && !/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")) { this.close(false); return false; }
    if (event.code === "Escape" && !event.isComposing && !this.composing) { event.preventDefault(); event.stopPropagation?.(); this.close(false); return true; }
    if (event.isComposing || this.composing || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")) return true;
    if (event.code === "Enter" || event.code === "Space") { const button = event.target?.closest?.("button");
      if (button?.dataset.action && !button.disabled) { event.preventDefault(); this.action(button.dataset.action); } return true; }
    const buttons = [...this.element.querySelectorAll("button")].filter(button => !button.disabled && !button.hidden), index = buttons.indexOf(this.doc.activeElement);
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.code)) {
      event.preventDefault(); const next = event.code === "Home" ? 0 : event.code === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, index + (event.code === "ArrowDown" ? 1 : -1)));
      buttons[next]?.focus?.({ preventScroll: true }); buttons[next]?.scrollIntoView?.({ block: "nearest" });
    }
    return true;
  }
  close(closeParent = false) {
    const rect = this.element?.getBoundingClientRect(), opacity = this.element && this.win.getComputedStyle(this.element).opacity || "1";
    finishMenuEntrance(this.element);
    const session = this.session; this.session = null; this.stopInertia(); this.composing = false;
    this.view.beginnerHint?.invalidate();
    const pointer = this.pointer; this.pointer = null;
    if (pointer?.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id);
    const element = this.element; this.element = null; this.backButton = null;
    if (session && element?.animate && !this.destroying && !this.view.motionQuery?.matches) {
      element.inert = true; element.setAttribute("aria-hidden", "true"); element.removeAttribute("role"); element.classList.add("graphite-menu-exit");
      Object.assign(element.style, { left: `${rect.left}px`, top: `${rect.top}px`, transform: "none", translate: "0 0" });
      const animation = element.animate([{ opacity, translate: "0 0" }, { opacity: 0, translate: "0 5px" }], { duration: 120, easing: "cubic-bezier(.2,.7,.2,1)", fill: "forwards" });
      let timer;
      const finish = () => {
        if (this.exits.get(element) !== finish) return;
        this.exits.delete(element); this.win.clearTimeout(timer);
        animation.onfinish = animation.oncancel = null; element.remove(); animation.cancel();
      };
      this.exits.set(element, finish); animation.onfinish = animation.oncancel = finish;
      const settle = () => {
        if (this.exits.get(element) !== finish) return;
        if (this.doc.visibilityState === "hidden" || !animation.playState || animation.playState === "finished") finish();
        else timer = this.win.setTimeout(settle, Math.max(16, 120 - (animation.currentTime || 0)));
      };
      timer = this.win.setTimeout(settle, 120);
    } else element?.remove();
    if (this.hiddenParent) this.hiddenParent.style.visibility = this.parentVisibility || "";
    this.hiddenParent = null;
    if (session?.parent) session.parent.style.translate = "";
    if (session?.parent && session.parent === this.view.alternativeMenu?.menuEl) this.view.alternativeMenu.pinned = false;
    if (closeParent && session?.parent?.graphiteMenu) session.parent.graphiteMenu.onClose?.();
    else if (session?.parent?.graphiteMenu) session.parent.graphiteMenu.restoreLauncher();
    else if (session) this.view.scrollEl.focus?.({ preventScroll: true });
  }
  clearExits() { for (const finish of [...this.exits.values()]) finish(); }
  destroy() {
    this.destroying = true; this.close(); this.clearExits(); this.motionPreference?.removeEventListener?.("change", this.onMotion);
    for (const [type, handler] of this.events) this.doc.removeEventListener(type, handler, true);
    this.doc.removeEventListener("wheel", this.wheel, true);
  }
}
module.exports = { PenPanel };
