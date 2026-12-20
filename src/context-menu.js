const { tr } = require("../engine/i18n");
const { playMenuEntrance, finishMenuEntrance, playMenuExit, finishMenuExits,
  cloneMenuSurface, playMenuPageTransition, finishMenuPageTransition, finishMenuMotion } = require("./menu-motion");
const { CURSOR_HOTSPOT_PX } = require("./canvas-cursor");
const CURSOR_HEADER_GAP = 4;
const {direction,rootPlacement}=require('./menu-placement');

// Shared presentation for saved-object editors. The owner keeps document edits
// and gesture hit-testing; this shell owns rows, page navigation and UI contacts.
class ContextMenu {
  constructor(view, { label, className = "", unfold = false, onAction, onClose, onBack, mount, preview = false } = {}) {
    finishMenuExits(view);
    this.view = view; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.onAction = onAction; this.onClose = onClose; this.onBack = onBack; this.unfold = unfold;
    this.pages = new Map(); this.page = "root"; this.sequence = 0; this.pointer = null;
    this.element = this.node("div", `graphite-context-menu ${className}`);
    this.element.setAttribute("role", "dialog"); this.element.setAttribute("aria-label", label);
    this.element.setAttribute("data-graphite-ui", "true"); this.element.tabIndex = -1;
    this.element.graphiteMenu = this;
    this.viewport = this.node("div", "graphite-context-viewport", null, this.element);
    this.surface = this.node("div", "graphite-context-surface", null, this.viewport);
    this.header = this.node("div", "graphite-context-header", null, this.surface);
    this.backButton = this.node("button", "graphite-context-back", "←", this.header);
    this.backButton.type = "button"; this.backButton.setAttribute("aria-label", tr("Назад", "Back"));
    this.heading = this.node("div", "graphite-context-heading", null, this.header);
    this.title = this.node("strong", "graphite-context-title", label, this.heading);
    this.subtitle = this.node("small", "graphite-context-subtitle", null, this.heading);
    this.closeButton = this.node("button", "graphite-context-close", "×", this.header);
    this.closeButton.type = "button"; this.closeButton.setAttribute("aria-label", tr("Закрыть меню", "Close menu"));
    this.accessory = this.node("div", "graphite-context-accessory", null, this.surface);
    this.body = this.node("div", "graphite-context-body", null, this.surface);
    this.mount = mount;
    (mount || this.doc.body).appendChild(this.element);
    this.controls = []; this.entries = []; this.backButton.hidden = true;
    // Settings use the exact same row and header renderer, without installing
    // wheel, resize or input handlers on a non-interactive sample.
    if(preview){this.element.inert=true;return;}
    this.element.addEventListener("click", event => {
      event.preventDefault(); event.stopPropagation?.();
      if (event.detail || event.pointerType || this.win.performance.now() - (this.lastPointerAt ?? -Infinity) < 750) return;
      const entry = this.entryAt(event.target); if (entry && !entry.element.disabled) this.activate(entry, true);
    });
    this.onWheel = event => {
      if (!this.element.contains(event.target)) return;
      event.preventDefault(); event.stopImmediatePropagation?.(); this.stopInertia(); this.finishPageTransition();
      this.body.scrollTop += event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? this.body.clientHeight : 1);
    };
    this.element.addEventListener("wheel", this.onWheel, { passive: false });
    this.resize = () => { this.finishPageTransition(); this.position(); this.onPosition?.(); };
    this.observer = this.win.ResizeObserver ? new this.win.ResizeObserver(this.resize) : null;
    this.observer?.observe(view.scrollEl);
    this.win.addEventListener?.("resize", this.resize);
  }
  node(tag, className, text, parent) {
    const element = this.doc.createElement(tag); if (className) element.className = className;
    if (text != null) element.textContent = text; parent?.appendChild(element); return element;
  }
  setPage(key, { title, subtitle = "", groups = [], controls = [] }) {
    if (key === this.page) this.finishPageTransition();
    let page = this.pages.get(key);
    if (!page) { page = { element: this.node("div", "graphite-context-page", null, this.body), rows: new Map() }; this.pages.set(key, page); }
    Object.assign(page, { title, subtitle, controls });
    const focused = this.doc.activeElement, hadFocus = page.element.contains(focused), scroll = this.body.scrollTop, ordered = [], rows = new Map(), sections = [], allSections = [];
    for (const [index, group] of groups.entries()) {
      const section = page.sections?.[index] || this.node("section", "graphite-context-section");
      allSections.push(section);
      section.className = `graphite-context-section${group.separated ? " is-separated" : ""}`;
      const children = [];
      if (group.label) {
        const heading = section.heading || (section.heading = this.node("div", "graphite-context-section-title"));
        heading.textContent = group.label; children.push(heading);
        section.setAttribute("aria-label", group.label);
      } else section.removeAttribute("aria-label");
      for (const item of group.items || []) {
        if (item.control) { children.push(item.control); continue; }
        const id = item.key || item.action, row = page.rows.get(id) || { element: this.node("button", "graphite-context-row") };
        const button = row.element; button.type = "button"; button.disabled = !!item.disabled;
        button.className = `graphite-context-row${item.variant ? ` is-${item.variant}` : ""}`;
        button.dataset.action = item.action; button.setAttribute("aria-label", [item.label, item.description].filter(Boolean).join(" · "));
        if (item.next) button.setAttribute("aria-haspopup", "dialog"); else button.removeAttribute("aria-haspopup");
        button.replaceChildren();
        if (item.icon && this.view.setMenuIcon) {
          const icon = this.node("span", "graphite-context-icon", null, button); icon.setAttribute("aria-hidden", "true"); this.view.setMenuIcon(icon, item.icon);
        }
        const text = this.node("span", "graphite-context-row-text", null, button);
        this.node("span", "graphite-context-row-label", item.label, text);
        if (item.description) this.node("small", "graphite-context-row-description", item.description, text);
        if (item.color) { const swatch = this.node("span", "graphite-context-swatch", null, button); swatch.style.background = item.color; swatch.setAttribute("aria-hidden", "true"); }
        if (item.next) { const next = this.node("span", "graphite-context-next", "›", button); next.setAttribute("aria-hidden", "true"); }
        Object.assign(row, item, { element: button, button }); rows.set(id, row); ordered.push(row); children.push(button);
      }
      this.reconcile(section, children);
      if (children.length) sections.push(section);
    }
    this.reconcile(page.element, sections);
    page.sections = allSections; page.rows = rows; page.entries = ordered;
    page.element.hidden = key !== this.page;
    if (key === this.page) {
      this.updateHeader(); this.body.scrollTop = scroll;
      if (focused && page.element.contains(focused) && this.doc.activeElement !== focused) focused.focus?.({ preventScroll: true });
      else if (hadFocus && !page.element.contains(focused)) (this.entries[0]?.element || this.backButton).focus?.({ preventScroll: true });
    }
    return page;
  }
  reconcile(parent, children) {
    children.forEach((child, index) => { if (parent.children[index] !== child) parent.insertBefore(child, parent.children[index] || null); });
    for (const child of [...parent.children]) if (!children.includes(child)) child.remove();
  }
  updateHeader() {
    const page = this.pages.get(this.page); if (!page) return;
    this.title.textContent = page.title; this.subtitle.textContent = page.subtitle; this.subtitle.hidden = !page.subtitle;
    this.backButton.hidden = this.page === "root"; this.accessory.hidden = this.page !== "root";
    this.entries = page.entries; this.controls = page.controls;
  }
  showPage(key, { focus = true, launcher } = {}) {
    const page = this.pages.get(key); if (!page) return;
    this.stopInertia();
    const changing = this.opened && key !== this.page;
    if (changing) finishMenuEntrance(this.element);
    // Bound composited snapshots even if navigation repeatedly retargets before
    // a frame is painted, without retaining an unbounded tree of old pages.
    if (changing && this.pageTransitionDepth >= 2) this.finishPageTransition();
    const depth = (this.pageTransitionDepth || 0) + 1;
    const animate = changing && this.element.animate && this.surface.animate && !this.view.motionQuery?.matches;
    const style = animate && this.win.getComputedStyle(this.element);
    const before = animate &&
      style.visibility !== "hidden" && style.display !== "none" ? { rect: this.element.getBoundingClientRect(), snapshot: cloneMenuSurface(this.element) } : null;
    if (changing) this.finishPageTransition();
    const previous = this.pages.get(this.page);
    if (previous) previous.scroll = this.body.scrollTop;
    if (launcher) page.launcher = launcher;
    for (const [id, item] of this.pages) item.element.hidden = id !== key;
    this.page = key; this.sequence++; this.updateHeader(); this.body.scrollTop = page.scroll || 0; this.position();
    if (!this.opened) { this.opened = true; playMenuEntrance(this.view, this.element, { unfold: this.unfold }); }
    else if (before) this.transitionPage(before, (key === "root" ? -1 : 1)*(this.element.graphiteSide || 1), depth);
    if (focus) (this.entries.find(item => !item.element.disabled)?.element || this.backButton).focus?.({ preventScroll: true });
  }
  transitionPage({ rect: before, snapshot }, direction, depth) {
    const rect = this.element.getBoundingClientRect(), style = this.win.getComputedStyle(this.element), old = snapshot.element;
    const width = before.width ?? before.right - before.left, height = rect.height ?? rect.bottom - rect.top,
      oldHeight = before.height ?? before.bottom - before.top, top = parseFloat(this.element.style.top) || 0;
    if (!(width > 0 && height > 0 && oldHeight > 0)) return;
    const borderX = parseFloat(style.borderLeftWidth) || 0, borderY = parseFloat(style.borderTopWidth) || 0,
      paddingX = parseFloat(style.paddingLeft) || 0, paddingY = parseFloat(style.paddingTop) || 0;
    Object.assign(old.style, { position: "absolute", left: `${-borderX - paddingX}px`, top: `${-borderY - paddingY}px`, right: "auto", bottom: "auto",
      width: `${width}px`, height: `${oldHeight}px`, minWidth: "0", minHeight: "0", maxWidth: "none", maxHeight: "none",
      margin: "0", transform: "none", translate: "0 0", opacity: "1", clipPath: "none", boxShadow: "none", borderColor: "transparent", borderRadius: "0", zIndex: "0", pointerEvents: "none" });
    // Freeze the destination layout while the outer shell grows or shrinks;
    // rows and text slide at their real size rather than being vertically scaled.
    const surfaceHeight = this.surface.getBoundingClientRect().height ?? Math.max(0, height - borderY -
      (parseFloat(style.borderBottomWidth) || 0) - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0));
    this.surface.style.height = `${surfaceHeight}px`; this.surface.style.flex = "0 0 auto";
    this.viewport.insertBefore(old, this.surface); snapshot.restoreScroll();
    this.pageTransitionDepth = depth;
    const maxHeight = `${Math.max(oldHeight, height)}px`;
    this.pageTransition = playMenuPageTransition(this.view, this.element, [
      { element: this.element, keyframes: [{ height: `${oldHeight}px`, maxHeight, top: `${top + (before.top ?? top) - (rect.top ?? top)}px` }, { height: `${height}px`, maxHeight, top: `${top}px` }] },
      { element: this.surface, keyframes: [{ translate: `${direction * 100}% 0` }, { translate: "0% 0" }] },
      { element: old, keyframes: [{ translate: "0% 0", opacity: 1 }, { translate: `${-direction * 24}% 0`, opacity: .65 }] }
    ], () => { old.remove(); this.surface.style.height = ""; this.surface.style.flex = ""; this.pageTransition = null; this.pageTransitionDepth = 0; });
  }
  finishPageTransition() { finishMenuPageTransition(this.element); }
  back() {
    const launcher = this.pages.get(this.page)?.launcher;
    this.onBack?.(); this.showPage("root", { focus: false });
    const target = this.entries.find(item => item.action === launcher)?.element;
    (target || this.entries[0]?.element || this.element).focus?.({ preventScroll: true });
  }
  rememberLauncher(action, target) { this.launcher = this.entries.find(item => item.action === action && (!target || item.target?.id === target.id))?.key || action; }
  restoreLauncher() {
    const row = this.entries.find(item => (item.key || item.action) === this.launcher);
    (row?.element || this.entries[0]?.element || this.element).focus?.({ preventScroll: true });
  }
  position() {
    if (this.destroyed || this.pageTransition) return;
    const viewport = this.view.scrollEl.getBoundingClientRect(), width = Math.max(0, Math.min(296, (viewport.width ?? viewport.right - viewport.left) - 16));
    const height = Math.max(0, (viewport.height ?? viewport.bottom - viewport.top) - 16),
      expansion = this.controls.reduce((sum, control) => sum + (control.extraHeight || 0), 0),
      reserve = this.controls.reduce((sum, control) => sum + (control.expansionHeight || 0), 0) / 2;
    this.element.style.width = `${width}px`; this.collapsedMaxHeight = Math.max(0, height - reserve * 2);
    this.updateControlExpansion();
    const rect = this.element.getBoundingClientRect(), anchor = this.anchor || { right: viewport.left + 8, bottom: viewport.top + 8 };
    const measuredWidth = Math.min(width, rect.width || width), measuredHeight = Math.min(this.collapsedMaxHeight, (rect.height || rect.bottom - rect.top || 240) - expansion);
    // Double-tap menus place the divider below their measured heading just
    // above the drawing crosshair. Relative rects cancel the slider transform.
    const headerBottom = this.unfold ? this.header.getBoundingClientRect().bottom - rect.top : 0;
    const {left,side}=rootPlacement(anchor,measuredWidth,viewport,direction(this.view));
    this.element.style.left = `${left}px`;
    if(Number.isFinite(anchor.left)) {
      this.element.graphiteSide=side;
      this.element.classList.toggle('graphite-menu-left',side===-1);
      this.backButton.textContent=side===-1?'→':'←';
    }
    const scale = this.win.devicePixelRatio || 1;
    // The 24 px cursor SVG starts painting 1 px inside its box; use the same
    // physical-pixel rounding as CanvasCursor.paint(), including at zoom.
    const cursorTop = Math.round((anchor.bottom - CURSOR_HOTSPOT_PX) * scale) / scale + 1;
    const top = this.unfold ? cursorTop - CURSOR_HEADER_GAP - (Number.isFinite(headerBottom) ? Math.max(0, headerBottom) : 0) : anchor.bottom;
    this.element.style.top = `${Math.max(viewport.top + 8 + reserve, Math.min(viewport.bottom - measuredHeight - 8 - reserve, top))}px`;
  }
  updateControlExpansion(control) {
    if (control && !this.controls.includes(control)) return;
    this.finishPageTransition();
    const extra = this.controls.reduce((sum, control) => sum + (control.extraHeight || 0), 0);
    this.element.style.setProperty("--graphite-width-menu-offset", `${-extra / 2}px`);
    if (this.collapsedMaxHeight != null) this.element.style.maxHeight = `${this.collapsedMaxHeight + extra}px`;
  }
  entryAt(target) {
    if (this.backButton.contains(target) && !this.backButton.hidden) return { element: this.backButton, action: "__back" };
    if (this.closeButton.contains(target)) return { element: this.closeButton, action: "__close" };
    return this.entries.find(item => item.element.contains(target));
  }
  activate(entry, keyboard = false) {
    if (entry.action === "__close") this.onClose?.();
    else if (entry.action === "__back") this.back();
    else { this.rememberLauncher(entry.action, entry.target); this.onAction?.(entry.action, entry.target, keyboard); }
  }
  consume(event) { event.preventDefault(); event.stopImmediatePropagation?.(); event.stopPropagation?.(); }
  handlePointer(event) {
    // Controllers see capture and canvas dispatch for the same event.
    if (this.lastEvent === event) return true;
    this.lastEvent = event;
    if (this.pointer) {
      const press = this.pointer; this.consume(event);
      if (event.pointerId !== press.id) { press.invalid = true; return true; }
      for (const sample of [...(event.getCoalescedEvents?.() || []), event]) press.drift = Math.max(press.drift, Math.hypot(sample.clientX - press.x, sample.clientY - press.y));
      if (this.view.isPanPointer(event)) press.invalid = true;
      const now = this.win.performance.now();
      if (["pointermove", "pointerrawupdate"].includes(event.type) && press.scroll && press.drift > 6) {
        this.finishPageTransition();
        this.body.scrollTop -= event.clientY - press.lastY;
        press.samples.push({ time: now, position: this.body.scrollTop }); press.samples = press.samples.filter(sample => now - sample.time <= 80);
      }
      press.lastY = event.clientY;
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        this.releasePointer();
        if (event.type === "pointerup" && !press.invalid && !this.destroyed && press.sequence === this.sequence) {
          if (press.drift <= 6 && now - press.time <= 350 && press.entry && !press.entry.element.disabled && this.element.contains(press.entry.element)) this.activate(press.entry);
          else if (press.drift > 6 && press.scroll) this.inertia(press.samples);
        }
      }
      return true;
    }
    if (this.destroyed) return false;
    for (const control of this.controls) {
      if (event.type === "pointerdown" && control.element?.contains(event.target)) this.finishPageTransition();
      if (control.handlePointer(event)) { event.stopImmediatePropagation?.(); return true; }
    }
    if (event.type !== "pointerdown") return false;
    const inside = this.element.contains(event.target);
    if (inside && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName || "")) { this.stopInertia(); this.finishPageTransition(); return true; }
    this.consume(event); this.stopInertia(); this.lastPointerAt = this.win.performance.now();
    const entry = inside ? this.entryAt(event.target) : null, time = this.lastPointerAt;
    this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, lastY: event.clientY, drift: 0, time, entry,
      invalid: event.button !== 0 || event.isPrimary === false, scroll: inside && this.body.contains(event.target), sequence: this.sequence, samples: [{ time, position: this.body.scrollTop }] };
    try { this.element.setPointerCapture(event.pointerId); this.pointer.capture = this.element; } catch {}
    if (entry) entry.element.focus?.({ preventScroll: true });
    if (!inside && !this.pointer.invalid) this.onClose?.();
    return true;
  }
  releasePointer() {
    const press = this.pointer; this.pointer = null;
    if (press?.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
  }
  inertia(samples) {
    if (this.view.motionQuery?.matches || samples.length < 2) return;
    let previous = this.win.performance.now(), velocity = (samples.at(-1).position - samples[0].position) / Math.max(1, samples.at(-1).time - samples[0].time);
    const step = now => {
      this.frame = null; if (this.destroyed) return;
      const dt = Math.min(32, now - previous), before = this.body.scrollTop; previous = now;
      this.body.scrollTop += velocity * dt; velocity *= Math.exp(-dt / 140);
      if (before !== this.body.scrollTop && Math.abs(velocity) > .015) this.frame = this.win.requestAnimationFrame(step);
    };
    this.frame = this.win.requestAnimationFrame(step);
  }
  stopInertia() { if (this.frame != null) this.win.cancelAnimationFrame(this.frame); this.frame = null; }
  keyDown(event) {
    if (event.isComposing) return false;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "") &&
      !(this.accessory.contains(event.target) && ["Tab", "Escape"].includes(event.code))) return false;
    for (const control of this.controls) {
      if (control.element?.contains(event.target)) this.finishPageTransition();
      if (control.keyDown(event)) return true;
    }
    if (event.code === "Escape") { this.consume(event); this.page === "root" ? this.onClose?.() : this.back(); return true; }
    const accessory = this.accessory.hidden ? [] : [...this.accessory.querySelectorAll("button, input, select, textarea, [tabindex]")].filter(element => !element.disabled && !element.hidden && element.tabIndex !== -1);
    const items = [...(!this.backButton.hidden ? [this.backButton] : []), ...accessory, ...this.entries.filter(item => !item.element.disabled).map(item => item.element),
      ...this.controls.map(control => control.slider), this.closeButton];
    const focused = this.doc.activeElement, index = items.indexOf(focused);
    if (["ArrowDown", "ArrowUp", "Home", "End", "Tab"].includes(event.code)) {
      this.consume(event); this.finishPageTransition();
      const next = event.code === "Home" ? 0 : event.code === "End" ? items.length - 1 : (index + (event.code === "ArrowUp" || event.shiftKey ? items.length - 1 : 1)) % items.length;
      items[next]?.focus?.({ preventScroll: true }); items[next]?.scrollIntoView?.({ block: "nearest" }); return true;
    }
    if (event.code === "Enter") { const entry = this.entryAt(focused); if (entry) { this.consume(event); this.activate(entry, true); return true; } }
    return false;
  }
  destroy({ preserveContact = false, animate = true, exitOwner = this } = {}) {
    if (this.destroyed) return;
    if (animate && this.opened) playMenuExit(this.view, this.element, { owner: exitOwner, mount: this.mount });
    finishMenuMotion(this.element);
    this.destroyed = true; this.stopInertia(); if (!preserveContact) this.releasePointer();
    this.observer?.disconnect(); this.win.removeEventListener?.("resize", this.resize);
    this.element.removeEventListener("wheel", this.onWheel); this.element.remove(); this.element.graphiteMenu = null;
  }
}

module.exports = { ContextMenu };
