const { tr } = require("../engine/i18n");
const { playMenuEntrance, finishMenuEntrance, playMenuExit, finishMenuExits } = require("./menu-motion");
const { AlternativeMenuScope, actionApplicable } = require("./alternative-tools/menu-scope");
const INDICATOR_SIZE = 24;
const INDICATOR_PADDING = 8;
const {direction,indicatorX,rootPlacement}=require('./menu-placement');

function createAlternativeSlot(doc,{tool,label,setIcon}={}) {
  const element=doc.createElement("button");element.className="graphite-alternative-slot";
  element.setAttribute("type","button");element.setAttribute("role","menuitem");element.setAttribute("aria-disabled",String(!tool));
  element.textContent=tool?label||tool.label:tr("[Пусто]", "[Empty]");
  let icon;
  if(tool?.icon&&setIcon){icon=doc.createElement("span");icon.className="graphite-alternative-icon";icon.setAttribute("aria-hidden","true");setIcon(icon,tool.icon);element.prepend(icon);}
  return {element,icon};
}

function createAlternativeIndicator(doc) {
  const indicator=doc.createElement('div');
  indicator.className='graphite-alternative-indicator';
  indicator.setAttribute('aria-hidden','true');
  for(let i=0;i<3;i++)indicator.appendChild(doc.createElement('span'));
  return indicator;
}

class AlternativeActionMenu {
  constructor(surface, { registry, view, onSelect = () => {}, labelFor = tool => tool?.label, onClose = () => {} }) {
    this.registry = registry;
    this.view = view; this.controls = [];
    this.onSelect = onSelect;
    this.labelFor = labelFor; this.onClose = onClose;
    this.doc = surface.ownerDocument;
    this.element = this.doc.createElement("div");
    this.element.className = "graphite-alternative-anchor";
    surface.appendChild(this.element);
    this.indicator = createAlternativeIndicator(this.doc);
    this.element.appendChild(this.indicator);
    this.menuEl = this.doc.createElement("div");
    this.menuEl.className = "graphite-alternative-menu";
    this.menuEl.setAttribute("role", "menu");
    this.menuEl.setAttribute("aria-label", tr("Альтернативные действия", "Shape actions"));
    this.element.appendChild(this.menuEl);
    this.buttons = [];
    this.pointer = null;
    this.isOpen = false;
    this.reset();
  }

  get isAvailable() { return Boolean(this.target); }

  reset() {
    this.close({ animate: false }); finishMenuExits(this.view || this, this);
    this.pinned = false;
    this.releasePointer();
    this.sequence = 0;
    this.lastTargetSequence = 0;
    this.recentStrokes = new Map();
    this.target = null;
    this.element.classList.remove("is-visible");
    this.element.setAttribute("aria-hidden", "true");
  }

  strokeCompleted(stroke) {
    this.sequence++;
    if (stroke?.id) this.recentStrokes.set(stroke.id, this.sequence);
    for (const [id, sequence] of this.recentStrokes) {
      if (this.sequence - sequence >= 2) this.recentStrokes.delete(id);
    }
    if (!this.pinned && this.target && this.sequence - this.target.sequence >= 2) this.hide();
  }

  // Recognition can finish at pen-up, in a delayed preview, or in a worker.
  // Track completed input IDs, not object identities or render counts. This
  // also handles rectangles assembled from several strokes and compilation.
  sync(strokes, context = {}) {
    if (this.pinned) {
      if (this.scope && !this.scope.valid || this.controls.some(control => control.session && !control.session.valid)) this.close();
      else return;
    }
    let next = null;
    for (const stroke of strokes) {
      const sequence = Math.max(this.recentStrokes.get(stroke.id) || 0,
        ...(stroke.primitiveSources || []).map(source => this.recentStrokes.get(source.id) || 0));
      if (!sequence || this.sequence - sequence >= 2 || sequence < this.lastTargetSequence) continue;
      if (sequence === this.lastTargetSequence && !this.target) continue;
      const menu = this.registry.resolve(stroke, { ...context, strokes });
      if (menu && stroke.bbox && (!next || sequence > next.sequence)) next = { stroke, menuId: menu.id, sequence };
    }
    if (!next) { this.hide(); return; }
    if (this.target?.stroke.id !== next.stroke.id || this.target?.menuId !== next.menuId) this.close();
    this.target = next;
    this.lastTargetSequence = next.sequence;
    this.element.classList.add("is-visible");
    this.element.setAttribute("aria-hidden", "false");
    if (this.viewport) this.updateViewport(this.viewport);
  }

  updateViewport({ zoom, origin }) {
    this.viewport = { zoom, origin: { ...origin } };
    if (!this.target) return;
    const box = this.target.stroke.bbox;
    this.element.style.left = `${indicatorX(box,origin,zoom,INDICATOR_SIZE,direction(this.view))}px`;
    this.element.style.top = `${(box.maxY - origin.y) * zoom + INDICATOR_PADDING}px`;
    if (this.isOpen) this.positionMenu();
  }

  open() {
    if (!this.target) return false;
    const menu = this.registry.menus.get(this.target.menuId);
    if (!menu?.slots.length) return false;
    if (this.isOpen) return true;
    finishMenuExits(this.view || this);
    this.view?.colorPicker?.clearExits();
    while (this.menuEl.firstChild) this.menuEl.removeChild(this.menuEl.firstChild);
    if (this.view) { this.scope=AlternativeMenuScope.create(this,this.view,this.target.stroke);if(!this.scope)return false;this.pinned=true; }
    this.buttons = menu.slots.map(slot => {
      const tool = this.availableTool(slot);
      if (tool?.createControl && this.view) {
        const control = tool.createControl({ view: this.view, stroke: this.target.stroke, slot, scope:this.scope });
        if (control) { this.controls.push(control); this.menuEl.appendChild(control.element); this.pinned = true; return { element: control.element, slot, control, hintLabel:tool.label }; }
      }
      const hintLabel = tool && (slot.label || this.labelFor(tool,this.target.stroke) || tool.label);
      const item=createAlternativeSlot(this.doc,{tool,label:hintLabel,setIcon:this.view?.setMenuIcon?.bind(this.view)});
      this.menuEl.appendChild(item.element);
      return { ...item, slot, hintLabel };
    });
    this.isOpen = true;
    this.view?.beginnerHint?.invalidate();
    this.menuEl.hidden = false;
    this.element.classList.add("is-open");
    this.menuEl.classList.toggle("has-inline-control", this.controls.length > 0);
    this.menuEl.setAttribute("role", this.controls.length ? "dialog" : "menu");
    this.positionMenu();
    playMenuEntrance(this.view, this.menuEl);
    return true;
  }

  refreshLabels() {
    this.menuEl.setAttribute("aria-label", tr("Альтернативные действия", "Shape actions"));
    if (!this.isOpen || !this.target) return;
    const stroke = this.view?.engine.getContentStrokes().find(stroke => stroke.id === this.target.stroke.id) || this.target.stroke;
    for (const item of this.buttons) if (!item.control) {
      const tool=this.availableTool(item.slot);
      item.element.setAttribute("aria-disabled",String(!tool));
      item.hintLabel = tool && (item.slot.label || this.labelFor(tool, stroke) || tool.label);
      item.element.textContent = item.hintLabel || tr("[Пусто]", "[Empty]");
      if (item.icon) item.element.prepend(item.icon);
    }
    this.view?.beginnerHint?.invalidate();
  }

  availableTool(slot) {
    const shape=this.target?.stroke,tool=this.registry.toolFor(slot,shape);
    if(!tool)return null;
    if(this.scope)return this.scope.allows(tool.id)?tool:null;
    const strokes=this.view?.selectableStrokes?.(this.view.engine.getContentStrokes()) || [];
    return !this.view || actionApplicable(tool.id,shape,{strokes,cellSize:this.view.engine.document.cellSize}) ? tool : null;
  }

  select(item,keyboard) {
    this.view?.resetLowerTaps?.();
    const target=this.target,tool=this.availableTool(item.slot);if(!target || !tool)return false;
    const scope=this.scope;
    try { return this.onSelect(tool,{stroke:target.stroke,slot:item.slot,menuId:target.menuId,scope,keyboard}); }
    finally { if(!tool.keepMenuOpen && this.scope===scope)this.close(); }
  }

  positionMenu() {
    if (!this.view?.scrollEl || !this.isOpen) return;
    const viewport = this.view.scrollEl.getBoundingClientRect(), anchor = this.element.getBoundingClientRect();
    this.menuEl.classList.remove("is-positioned");
    this.menuEl.style.left = this.menuEl.style.top = "";
    this.menuEl.style.maxWidth = `${Math.max(0, viewport.right - viewport.left - 16)}px`;
    const rect = this.menuEl.getBoundingClientRect(), width = rect.width || (this.controls.length ? 272 : 240);
    const height = (rect.height || 144) - this.controls.reduce((sum, control) => sum + (control.extraHeight || 0), 0);
    const reserve = this.controls.length ? 26 : 0;
    const {left,side}=rootPlacement(anchor,width,viewport,direction(this.view));
    this.menuEl.graphiteSide=side;
    const top = Math.max(viewport.top + 8 + reserve, Math.min(viewport.bottom - height - 8 - reserve, anchor.bottom - height));
    // Reserve the wrapped hint row on narrow panes without forcing a layout read.
    const hintBand = viewport.right - viewport.left < 1000 ? 144 : 76;
    const covered = top + height + reserve > viewport.bottom - hintBand && left + width > viewport.right - 736;
    if (covered !== this.hintCovered) { this.hintCovered = covered; this.view.beginnerHint?.invalidate(); }
    this.menuEl.classList.add("is-positioned");
    this.menuEl.style.left = `${left - anchor.left}px`; this.menuEl.style.top = `${top - anchor.top}px`;
    if (this.view.filePicker?.session?.parent === this.menuEl) this.view.filePicker.alignToParent();
    if (this.view.tagPicker?.session?.parent === this.menuEl) this.view.tagPicker.alignToParent();
    if (this.view.embedPicker?.session?.parent === this.menuEl) this.view.embedPicker.alignToParent();
    if (this.view.colorPicker?.session?.parent === this.menuEl) this.view.colorPicker.alignToParent();
  }

  close({ animate = true } = {}) {
    if (this.isOpen || this.target) this.view?.beginnerHint?.invalidate();
    if (animate && this.isOpen) playMenuExit(this.view || this, this.menuEl, { owner: this });
    finishMenuEntrance(this.menuEl);
    const scope=this.scope,controls = this.controls, consumed = scope?.consumed || controls.some(control => !scope && control.session && !control.session.waveId);
    this.scope=null;
    this.controls = []; this.pinned = false; this.pickerContext = null;
    this.isOpen = false;
    this.menuEl.hidden = true;
    this.element.classList.remove("is-open");
    for (const control of controls) { control.destroy(); if(control.session!==scope)control.session?.close(); }
    scope?.close();
    this.onClose();
    if (consumed) { this.target = null; this.element.classList.remove("is-visible"); this.element.setAttribute("aria-hidden", "true"); }
  }

  toggle() { if (this.isOpen) this.close(); else this.open(); }

  hide() {
    this.close();
    this.target = null;
    this.element.classList.remove("is-visible");
    this.element.setAttribute("aria-hidden", "true");
  }

  consume(event) { event.preventDefault(); event.stopPropagation?.(); }

  handlePointer(event) {
    if (this.isOpen && event.type === "pointerdown" && event.button === 0) this.view?.resetLowerTaps?.();
    if (this.view?.embedPicker?.session?.parent === this.menuEl && !this.menuEl.contains(event.target)) return false;
    if (this.view?.reservePanel?.session?.parent === this.menuEl && !this.menuEl.contains(event.target)) return false;
    if (this.view?.colorPicker?.session?.parent === this.menuEl && !this.menuEl.contains(event.target)) return false;
    if (this.view?.tagPicker?.session?.parent === this.menuEl && !this.menuEl.contains(event.target)) return false;
    if (this.view?.filePicker?.session?.parent === this.menuEl && !this.menuEl.contains(event.target)) return false;
    for (const control of this.controls) if (control.handlePointer(event)) { this.refreshControls(control); return true; }
    if (this.pointer) {
      if (event.pointerId !== this.pointer.id) return false;
      this.consume(event);
      if (event.type === "pointerup" || event.type === "pointercancel" || event.type === "lostpointercapture") {
        const press = this.pointer;
        const selected = event.type === "pointerup" && press.button?.element.contains(event.target) &&
          Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 8;
        this.releasePointer();
        if (selected) this.select(press.button,false);
      }
      return true;
    }
    if (!this.isOpen || event.type !== "pointerdown" || event.button !== 0 || event.isPrimary === false) return false;
    this.consume(event);
    const button = this.buttons.find(item => !item.control && item.element.contains(event.target));
    this.pointer = { id: event.pointerId, button, x: event.clientX, y: event.clientY };
    if (!this.menuEl.contains(event.target)) this.close();
    // Swallow the entire outside contact, even if it moves or leaves the view.
    // Use the original target so implicit pen capture is not transferred.
    if (event.target?.setPointerCapture) {
      try { event.target.setPointerCapture(event.pointerId); this.pointer.capture = event.target; }
      catch (_) { /* Hover-only barrel events cannot take capture. */ }
    }
    return true;
  }

  releasePointer() {
    const press = this.pointer;
    this.pointer = null;
    if (press?.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
  }

  refreshControls(active) {
    if(active.pointer || active.keyboard)return;
    for(const control of this.controls)if(control!==active && control.session===active.session)control.refresh();
  }

  keyDown(event) {
    if (!this.isOpen) return false;
    if (!require('./input/key-bindings').lowerKey(event,this.view?.input)) this.view?.resetLowerTaps?.();
    for (const control of this.controls) if (control.keyDown(event)) { this.refreshControls(control); return true; }
    if (event.code === "Enter") {
      const item = this.buttons.find(item => !item.control && item.element === this.doc.activeElement), target = this.target;
      if (!item || !target) return false;
      this.consume(event);this.select(item,true);return true;
    }
    return false;
  }
  keyUp(event) { for(const control of this.controls)if(control.keyUp(event)){this.refreshControls(control);return true;}return false; }

  destroy() { this.reset(); this.element.remove(); }
}

module.exports = { AlternativeActionMenu, INDICATOR_PADDING, createAlternativeSlot, createAlternativeIndicator };
