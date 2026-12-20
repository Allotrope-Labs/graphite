const { tr } = require("../../engine/i18n");
const { ellipseTargets } = require("../../engine/stroke-selection");
const { strokeIdentityIds } = require("../../engine/stroke-identity");
const { normalizeTag, tagKey } = require("../../engine/tag-names");
const { MENU_MOTION, playMenuEntrance, finishMenuEntrance, finishMenuMotion } = require("../menu-motion");

const CHIP_MOTION = { duration: 100, easing: "cubic-bezier(.2,.7,.2,1)" };
const RESIZE_MOTION = { duration: 250, easing: "cubic-bezier(.4,0,.2,1)" };
const ROW_PX = 48;

function ellipseSelection(view, shape) {
  const visible = view.engine.links.visibleStrokes(), candidates = require("../comments/visibility").selectableInk(view, visible);
  return ellipseTargets(shape.ellipseBase || shape.ellipse, candidates.filter(stroke =>
    stroke.id !== shape.id && !(shape.primitiveSources || []).some(source => source.id === stroke.id))).flatMap(strokeIdentityIds);
}

class StrokeTagPicker {
  constructor(view) {
    this.view = view; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.events = []; this.frame = null; this.session = null; this.pointer = null;
    this.animations = new Map(); this.chips = new Map(); this.leavingChips = new Map(); this.catalogKeys = null;
    this.resizeTimer = null; this.resizeHold = null; this.positioned = false;
    this.motionPreference = view.motionQuery;
    this.motionChanged = () => {
      if (!this.view.motionQuery?.matches) return;
      this.stopInertia(); finishMenuEntrance(this.element);
      for (const element of [...this.animations.keys()]) this.stopAnimation(element);
      if (this.session) this.refresh();
    };
    this.motionPreference?.addEventListener?.("change", this.motionChanged);
    for (const type of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"]) {
      const handler = event => this.handlePointer(event);
      this.doc.addEventListener(type, handler, true); this.events.push([type, handler]);
    }
    this.wheel = event => {
      if (this.session && this.element.contains(event.target)) {
        event.preventDefault(); event.stopImmediatePropagation(); this.stopInertia();
        const scroll = this.scroller(event.target);
        scroll.scrollTop += event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? scroll.clientHeight : 1);
      }
    };
    this.doc.addEventListener("wheel", this.wheel, { capture: true, passive: false });
  }
  fromEllipse(shape) {
    const sourceIds = ellipseSelection(this.view, shape);
    if (!sourceIds.length) return false;
    if (this.view.engine.tags.selection(sourceIds).length) {
      this.view.cancelPreviewWork();
      const fade = this.view.captureStrokeFade(shape.id);
      if (this.view.engine.tags.remove(sourceIds, null, { consumeStrokeId: shape.id })) { this.changed(); this.view.playStrokeFade(fade); }
      this.view.alternativeMenu.close(); return true;
    }
    return this.open(sourceIds, { ellipseId: shape.id, parent: this.view.alternativeMenu.menuEl });
  }
  open(sourceIds, { ellipseId, parent, entrance = true, scope, actionId = "stroke-tags" } = {}) {
    if(scope && (scope.view!==this.view || !scope.allows(actionId)))return false;
    this.view.colorPicker?.close(false);
    if (this.view.embedPicker !== this) this.view.embedPicker?.close(false);
    if (this.view.filePicker !== this) this.view.filePicker?.close(false);
    this.opening = true;
    try { this.close(false); } finally { this.opening = false; }
    finishMenuMotion(parent); this.view.pauseRecognition();
    this.view.strokeLinks.clearPending(); this.view.strokeLinks.hideHover();
    this.session = { sourceIds: [...sourceIds], ellipseId, parent, document: this.view.engine.document, scope, actionId };
    this.view.beginnerHint?.invalidate();
    if (ellipseId || parent && parent === this.view.alternativeMenu?.menuEl) this.view.alternativeMenu.pinned = true;
    const el = this.element = this.doc.createElement("div"); el.className = this.pickerClass();
    el.setAttribute("role", "dialog"); el.setAttribute("aria-label", tr("Теги выбранных штрихов", "Tag selected strokes"));
    el.setAttribute("data-graphite-ui", "true");
    el.tabIndex = -1;
    this.navigation = this.doc.createElement("div"); this.navigation.className = "graphite-picker-heading";
    this.backButton = this.doc.createElement("button"); this.backButton.type = "button"; this.backButton.textContent = "←";
    this.backButton.setAttribute("aria-label", tr("Назад", "Back")); this.backButton.dataset.removeTag = "__back"; this.backButton.hidden = !parent;
    this.headingTitle = this.doc.createElement("strong"); this.headingTitle.textContent = tr("Теги", "Tags");
    this.closeButton = this.doc.createElement("button"); this.closeButton.type = "button"; this.closeButton.textContent = "×";
    this.closeButton.setAttribute("aria-label", tr("Закрыть редактор", "Close editor")); this.closeButton.dataset.removeTag = "__close";
    this.navigation.append(this.backButton, this.headingTitle, this.closeButton); el.appendChild(this.navigation);
    this.header = this.doc.createElement("div"); this.header.className = "graphite-tag-input-block";
    this.input = this.doc.createElement("input"); this.input.type = "text"; this.input.placeholder = tr("#новый-тег или поиск", "#new-tag or search");
    this.input.setAttribute("aria-label", tr("Новый тег или фильтр тегов", "Create a tag or filter existing tags")); this.input.spellcheck = false;
    this.input.autocomplete = "off";
    this.hint = this.doc.createElement("div"); this.hint.className = "graphite-tag-hint"; this.hint.setAttribute("aria-live", "polite");
    this.header.append(this.input, this.hint); el.appendChild(this.header);
    this.assignedViewport = this.doc.createElement("div"); this.assignedViewport.className = "graphite-tag-assigned-viewport";
    this.assigned = this.doc.createElement("div"); this.assigned.className = "graphite-tag-assigned";
    this.assignedViewport.appendChild(this.assigned); el.appendChild(this.assignedViewport);
    this.list = this.doc.createElement("div"); this.list.className = "graphite-tag-list"; this.list.setAttribute("role", "listbox");
    this.list.setAttribute("aria-label", tr("Каталог тегов", "All tags")); this.list.setAttribute("aria-multiselectable", "true"); this.list.tabIndex = 0;
    this.rows = this.doc.createElement("div"); this.rows.className = "graphite-tag-rows"; this.list.appendChild(this.rows); el.appendChild(this.list);
    this.footer = this.doc.createElement("div"); this.footer.className = "graphite-picker-footer"; el.appendChild(this.footer);
    this.clearButton = this.doc.createElement("button"); this.clearButton.type = "button"; this.clearButton.className = "graphite-picker-clear";
    this.clearButton.textContent = tr("Снять все теги", "Remove all tags"); this.clearButton.dataset.removeTag = "__clear"; this.footer.appendChild(this.clearButton);
    this.scrollTrack = this.doc.createElement("div"); this.scrollTrack.className = "graphite-tag-scroll-track"; this.scrollTrack.setAttribute("aria-hidden", "true");
    this.scrollThumb = this.doc.createElement("div"); this.scrollThumb.className = "graphite-tag-scroll-thumb"; this.scrollTrack.appendChild(this.scrollThumb); el.appendChild(this.scrollTrack);
    this.doc.body.appendChild(el);
    el.addEventListener("click", event => {
      event.preventDefault(); event.stopImmediatePropagation?.();
      if (event.detail || event.pointerType || this.win.performance.now() - (this.lastPointerAt ?? -Infinity) < 750) return;
      const button = event.target.closest?.("button"); if (!button || button.disabled) return;
      if (button.dataset.removeTag) this.removeTag(button.dataset.removeTag); else if (button.dataset.tag) this.toggle(button.dataset.tag);
    });
    this.input.addEventListener('input', () => this.filterInput());
    this.input.addEventListener("compositionstart", () => { this.composing = true; });
    this.input.addEventListener("compositionend", () => { this.composing = false; this.refresh(); });
    this.list.addEventListener("scroll", () => this.renderRows());
    this.refresh(); this.view.refreshLinkStyles(); this.position(); el.focus({ preventScroll: true });
    if (entrance) playMenuEntrance(this.view, el);
    return true;
  }
  pickerClass() { return "graphite-tag-picker graphite-tag-catalog"; }
  refresh() {
    if (!this.session) return;
    if (this.view.motionQuery?.matches) for (const element of [...this.animations.keys()]) this.stopAnimation(element);
    this.catalog = this.view.plugin.tagIndex?.catalog() || [];
    this.selection = this.view.engine.tags.selection(this.session.sourceIds);
    for (const { tag } of this.selection) if (!this.catalog.some(item => tagKey(item) === tagKey(tag))) this.catalog.push(tag);
    this.catalog.sort((a, b) => a.localeCompare(b));
    this.clearButton.hidden = !this.selection.length;
    const catalogKeys = new Set(this.catalog.map(tagKey));
    const added = new Set(this.catalogKeys ? [...catalogKeys].filter(key => !this.catalogKeys.has(key)) : []);
    this.catalogKeys = catalogKeys;
    const filter = this.input.value.toLowerCase().replace(/^#/, "");
    this.filtered = this.catalog.filter(tag => tag.toLowerCase().includes(filter));
    const draft = this.input.value, tag = normalizeTag(draft);
    this.hint.classList.remove("is-error");
    this.hint.textContent = !draft ? tr("Нажмите тег, чтобы добавить или снять", "Tap a tag to add or remove it") : !tag ? tr("Недопустимое имя тега", "Invalid tag name") :
      tr("Привязать {0} · Enter или тап по пустоте", "Add {0} · Press Enter or tap a blank area", tag);
    this.renderAssigned(); this.renderRows(added);
    this.view.alternativeMenu?.refreshLabels?.();
  }
  stopAnimation(element) {
    const animation = this.animations.get(element);
    if (animation) {
      const finish = animation.oncancel; animation.onfinish = animation.oncancel = null;
      animation.cancel(); finish?.();
    }
  }
  animate(element, keyframes, cleanup = () => {}, motion = CHIP_MOTION) {
    this.stopAnimation(element);
    if (this.view.motionQuery?.matches || !element.animate) { cleanup(); return; }
    const animation = element.animate(keyframes, motion);
    this.animations.set(element, animation);
    let timer;
    const finish = () => {
      if (this.animations.get(element) !== animation) return;
      this.win.clearTimeout(timer); this.animations.delete(element); animation.onfinish = animation.oncancel = null; cleanup();
    };
    animation.onfinish = animation.oncancel = finish;
    // Hidden Electron windows can suspend animation finish events.
    const settle = () => {
      if (this.animations.get(element) !== animation) return;
      // A wall-clock timeout can precede the last painted frame. Only force the
      // endpoint when Electron is hidden; visible animations finish on their timeline.
      if (this.doc.visibilityState === "hidden" || !animation.playState || animation.playState === "finished") this.stopAnimation(element);
      else timer = this.win.setTimeout(settle, Math.max(16, motion.duration - (animation.currentTime || 0)));
    };
    timer = this.win.setTimeout(settle, motion.duration);
  }
  filterInput() { this.list.scrollTop = 0; this.refresh(); }
  chipKey(item) { return tagKey(item.tag); }
  renderAssigned() {
    const changed = this.selection.length !== this.chips.size || this.selection.some(item =>
      this.chips.get(this.chipKey(item))?.firstChild.textContent !== item.tag + (item.count < item.total ? " ◐" : ""));
    if (changed) this.holdSize();
    const assigned = this.assigned.getBoundingClientRect(), viewport = this.assignedViewport.getBoundingClientRect();
    const previous = new Map([...this.chips].map(([key, chip]) => {
      const rect = chip.getBoundingClientRect();
      return [key, { rect, left: rect.left-assigned.left, top: rect.top-assigned.top }];
    }));
    const selected = new Set(this.selection.map(item => this.chipKey(item)));
    for (const [key, chip] of this.chips) {
      if (selected.has(key)) continue;
      this.stopAnimation(chip);
      this.chips.delete(key);
      const { rect } = previous.get(key);
      if (this.doc.activeElement === chip) this.element.focus({ preventScroll: true });
      chip.disabled = true; chip.tabIndex = -1; delete chip.dataset.removeTag; chip.setAttribute("aria-hidden", "true");
      chip.classList.add("is-leaving"); chip.style.left = `${rect.left-viewport.left}px`;
      chip.style.top = `${rect.top-viewport.top}px`; chip.style.width = `${rect.width}px`;
      this.assignedViewport.appendChild(chip); this.leavingChips.set(key, chip);
      this.animate(chip, [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "translateY(-3px) scale(.88)" }], () => {
        chip.remove(); this.leavingChips.delete(key);
      });
    }
    for (const [index, item] of this.selection.entries()) {
      const key = this.chipKey(item); let chip = this.chips.get(key);
      if (!chip) {
        const leaving = this.leavingChips.get(key); if (leaving) this.stopAnimation(leaving);
        chip = this.doc.createElement("button"); chip.type = "button"; chip.className = "graphite-tag-chip";
        const name = this.doc.createElement("span"); name.className = "graphite-tag-chip-name";
        const cross = this.doc.createElement("span"); cross.className = "graphite-tag-chip-cross"; cross.textContent = "×"; cross.setAttribute("aria-hidden", "true");
        chip.append(name, cross); this.chips.set(key, chip);
      }
      chip.setAttribute('aria-label', item.removeLabel || tr("Снять {0}", "Remove {0}", item.tag)); chip.title = item.removeLabel || tr("Снять {0}", "Remove {0}", item.tag); chip.dataset.removeTag = item.removeKey || item.tag;
      chip.firstChild.textContent = item.tag + (item.count < item.total ? " ◐" : "");
      if (this.assigned.children[index] !== chip) this.assigned.insertBefore(chip, this.assigned.children[index] || null);
    }
    this.assigned.hidden = !this.selection.length;
    for (const [key, chip] of this.chips) {
      const before = previous.get(key);
      if (!changed || !this.positioned) continue;
      if (!before) this.animate(chip, [{ opacity: 0, transform: "translateY(4px) scale(.88)" }, { opacity: 1, transform: "none" }]);
      else if (chip.offsetLeft !== undefined) {
        const dx = before.left-chip.offsetLeft+this.assigned.scrollLeft, dy = before.top-chip.offsetTop+this.assigned.scrollTop;
        if (Math.abs(dx) > .5 || Math.abs(dy) > .5) this.animate(chip, [{ transform: `translate(${dx}px,${dy}px)` }, { transform: "none" }]);
      }
    }
    if (changed || this.view.motionQuery?.matches) this.resize(true);
  }
  holdSize() {
    const height = this.assignedViewport.getBoundingClientRect().height;
    this.stopAnimation(this.assignedViewport);
    this.resizeHold = { height };
    this.assignedViewport.style.height = `${height}px`;
  }
  resize(deferShrink = false) {
    this.win.clearTimeout(this.resizeTimer); this.resizeTimer = null;
    const held = this.resizeHold; this.resizeHold = null;
    if (!this.session) return;
    if (held && !deferShrink && this.leavingChips.size && !this.view.motionQuery?.matches) {
      // A visible chip can still have its final frame pending after 100ms.
      this.resizeHold = held;
      this.resizeTimer = this.win.setTimeout(() => this.resize(), 16);
      return;
    }
    const element = this.assignedViewport, target = this.assigned.hidden ? 0 : this.assigned.getBoundingClientRect().height;
    const moving = held && this.positioned && !this.view.motionQuery?.matches && element.animate;
    if (moving && deferShrink && target < held.height - .5 && this.leavingChips.size) {
      this.resizeHold = held;
      this.resizeTimer = this.win.setTimeout(() => this.resize(), CHIP_MOTION.duration);
      return;
    }
    // The window remains auto-sized and bottom-anchored. Animating its one
    // variable-height section moves the header, chips and border in one layout;
    // the catalog and its scrollbar never jump to a second set of coordinates.
    element.style.height = `${target}px`;
    if (moving && Math.abs(target-held.height) > .5) this.animate(element, [{ height: `${held.height}px` }, { height: `${target}px` }], undefined, RESIZE_MOTION);
  }
  renderRows(added = new Set()) {
    if (!this.session) return;
    const previous = new Map([...this.rows.children].filter(row => row.dataset.tag).map(row => [tagKey(row.dataset.tag), row])), visible = new Set();
    const origin = this.rows.getBoundingClientRect(), positions = new Map([...previous.values()].map(row => [row, row.getBoundingClientRect().top-origin.top]));
    const start = Math.max(0, Math.floor(this.list.scrollTop / ROW_PX) - 3), end = Math.min(this.filtered.length, start + Math.ceil((this.list.clientHeight || 288) / ROW_PX) + 7);
    this.rows.style.height = `${Math.max(ROW_PX, this.filtered.length * ROW_PX)}px`;
    for (let i = start; i < end; i++) {
      const tag = this.filtered[i], key = tagKey(tag), selected = this.selection.find(item => tagKey(item.tag) === key);
      const row = previous.get(key) || this.doc.createElement("button"); row.type = "button"; row.className = "graphite-tag-row graphite-catalog-row";
      const moved = previous.has(key) && row.style.top !== `${i * ROW_PX}px`, oldState = row.dataset.state;
      if (moved) this.stopRow(row);
      row.dataset.tag = tag; row.style.top = `${i * ROW_PX}px`; row.setAttribute("role", "option");
      row.setAttribute("aria-label", tag);
      row.setAttribute("aria-selected", String(!!selected && selected.count === selected.total));
      row.dataset.state = selected ? selected.count === selected.total ? "full" : "partial" : "none";
      if (!row.firstChild) {
        const icon = this.doc.createElement("span"); icon.className = "graphite-catalog-icon"; icon.setAttribute("aria-hidden", "true");
        if (this.view.setMenuIcon) this.view.setMenuIcon(icon, "tag"); else icon.textContent = "#";
        const label = this.doc.createElement("span"), name = this.doc.createElement("span"), description = this.doc.createElement("small");
        name.className = "graphite-catalog-name"; label.append(name, description); row.append(icon, label);
      }
      row.children[1].children[0].textContent = tag;
      row.children[1].children[1].textContent = selected ? selected.count === selected.total ? tr("Назначен выбранным штрихам", "Applied to the selected strokes") : tr("Назначен: {0} из {1}", "Applied to {0} of {1}", selected.count, selected.total) : tr("Добавить выбранным штрихам", "Add to selected strokes");
      row.setAttribute("aria-description", row.children[1].children[1].textContent);
      visible.add(row);
      if (row.parentNode !== this.rows) { this.rows.appendChild(row); if (added.has(key)) this.animate(row, [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }]); }
      else if (moved) this.animate(row, [{ transform: `translateY(${positions.get(row)-i*ROW_PX}px)` }, { transform: "none" }]);
      if (oldState && oldState !== row.dataset.state) this.animate(row.firstChild,
        [{ transform: "scale(1)" }, { transform: "scale(.82)" }, { transform: "scale(1)" }], undefined, { ...MENU_MOTION, duration: 140 });
    }
    for (const row of [...this.rows.children]) if (!visible.has(row)) { this.stopRow(row); row.remove(); }
    [...visible].forEach((row, index) => { if (this.rows.children[index] !== row) this.rows.insertBefore(row, this.rows.children[index] || null); });
    if (!this.filtered.length) {
      const empty = this.doc.createElement("div"); empty.className = "graphite-tag-empty";
      empty.textContent = this.catalog.length ? tr("Совпадений нет", "No matches") : tr("Тегов пока нет", "No tags yet"); this.rows.appendChild(empty);
    }
    this.updateScrollIndicator();
  }
  stopRow(row) { this.stopAnimation(row); if (row.firstChild) this.stopAnimation(row.firstChild); }
  updateScrollIndicator() {
    const height = this.list.clientHeight || 288, total = Math.max(height, this.filtered.length * ROW_PX);
    this.scrollTrack.style.bottom = `${8 + (this.footer.hidden ? 0 : 43)}px`;
    this.scrollTrack.hidden = total <= height;
    const thumb = Math.max(24, height * height / total);
    this.scrollTrack.style.height = `${height}px`;
    this.scrollThumb.style.height = `${thumb}px`;
    this.scrollThumb.style.transform = `translateY(${Math.min(height-thumb,Math.max(0,this.list.scrollTop)/(total-height||1)*(height-thumb))}px)`;
  }
  pickerLayout(viewport) { return { width: Math.min(320, Math.max(0, (viewport.width || viewport.right - viewport.left) - 16)), header: 72, list: Math.max(48, Math.min(288, (viewport.height || viewport.bottom - viewport.top) - 252)), growth: 64 }; }
  position() {
    if (!this.session || this.positioned) return;
    this.positioned = true;
    const viewport = this.view.scrollEl.getBoundingClientRect(), parent = this.session.parent;
    if (parent) parent.style.translate = "";
    const rect = parent?.getBoundingClientRect(), layout = this.pickerLayout(viewport), width = layout.width;
    this.element.style.width = `${width}px`;
    this.element.style.maxHeight = `${Math.max(0, (viewport.height || viewport.bottom - viewport.top) - 16)}px`;
    this.header.style.height = `${layout.header}px`; this.list.style.height = `${layout.list}px`;
    const compact = rect && width + (rect.width ?? rect.right - rect.left) + 22 > (viewport.width ?? viewport.right - viewport.left);
    if (compact) {
      this.hiddenParent = parent; this.parentVisibility = parent.style.visibility; parent.style.visibility = "hidden";
    }
    this.assignedViewport.style.height = `${this.assigned.hidden ? 0 : this.assigned.getBoundingClientRect().height}px`;
    this.placementHeight = this.element.getBoundingClientRect().height;
    this.placementGrowth = Math.max(0, layout.growth - (parseFloat(this.assignedViewport.style.height) || 0));
    this.placementViewport = { width: viewport.width ?? viewport.right - viewport.left, height: viewport.height ?? viewport.bottom - viewport.top };
    this.alignToParent();
    this.updateScrollIndicator();
  }
  alignToParent() {
    if (!this.session || !this.positioned) return;
    const viewport = this.view.scrollEl.getBoundingClientRect(), parent = this.session.parent;
    if (this.placementViewport?.width !== (viewport.width ?? viewport.right - viewport.left) || this.placementViewport?.height !== (viewport.height ?? viewport.bottom - viewport.top)) {
      if (this.hiddenParent) this.hiddenParent.style.visibility = this.parentVisibility || "";
      this.hiddenParent = null; this.positioned = false; this.placementTop = null; this.position(); return;
    }
    if (parent) parent.style.translate = "";
    const rect = parent?.getBoundingClientRect(), width = parseFloat(this.element.style.width);
    const left = require('../menu-placement').alignChild(this,rect,width,viewport,!!this.hiddenParent);
    const top = Math.max(viewport.top + 8, Math.min(viewport.bottom - this.placementHeight - 8, this.placementTop ?? Math.max(viewport.top + 8 + this.placementGrowth,
      Math.min(viewport.bottom - this.placementHeight - 8, rect?.top ?? viewport.top + 8 + this.placementGrowth))));
    this.placementTop = top;
    // Reserve growth above the catalog once. Assignment updates never move the
    // list or its parent vertically, and compact panes preserve the same session.
    this.element.style.left = `${left}px`; this.element.style.top = `${top + this.placementHeight}px`;
  }
  scroller(target) {
    if (this.list.contains(target)) return this.list;
    if (this.assigned.contains(target)) return this.assigned;
    return this.element.scrollHeight > this.element.clientHeight ? this.element : this.list;
  }
  changed() { this.view.renderAll(); this.view.markDirty(); void this.view.saveNow(); this.view.strokeLinks?.refreshMenu(); }
  edit(change) {
    const session=this.session;
    if(!session || session.document!==this.view.engine.document || session.scope && !session.scope.allows(session.actionId))return false;
    const consumeStrokeId=session.scope ? session.scope.waveId : session.ellipseId;
    const fade = this.view.captureStrokeFade(consumeStrokeId);
    const changed = change({ consumeStrokeId });
    if (changed) { session.ellipseId = null;session.scope?.didCommit(); this.changed(); this.view.playStrokeFade(fade); }
    return changed;
  }
  apply(value) {
    if (!this.session || this.composing) return false;
    const tag = normalizeTag(value);
    if (!tag) { this.hint.textContent = tr("Недопустимое имя: без пробелов, с ненумерическим символом", "Leave out spaces and include at least one character that isn’t a digit"); this.hint.classList.add("is-error"); return false; }
    const canonical = this.catalog.find(item => tagKey(item) === tagKey(tag)) || tag, session = this.session;
    this.edit(options => this.view.engine.tags.add(session.sourceIds, canonical, options));
    this.input.value = ""; this.refresh(); this.position(); return true;
  }
  confirmDraft() { return !this.input.value || this.apply(this.input.value); }
  removeTag(tag) {
    if (tag === "__back") { this.close(false); return; }
    if (tag === "__close") { this.close(); return; }
    if (tag === "__clear") {
      this.edit(options => this.view.engine.tags.remove(this.session.sourceIds, null, options)); this.input.value = ""; this.refresh(); return;
    }
    this.edit(options => this.view.engine.tags.remove(this.session.sourceIds, tag, options));
    this.input.value = ""; this.refresh(); this.position();
  }
  toggle(value) {
    const selected = this.selection.find(item => tagKey(item.tag) === tagKey(value));
    if (selected && selected.count === selected.total) this.removeTag(selected.tag);
    else this.apply(value);
  }
  handlePointer(event) {
    if (!this.session && !this.pointer) return false;
    if (this.pointer) {
      const press = this.pointer; if (event.pointerId !== press.id) { press.invalid = true; event.preventDefault(); event.stopImmediatePropagation(); return true; }
      event.preventDefault(); event.stopImmediatePropagation();
      const now = this.win.performance.now();
      for (const sample of [...(event.getCoalescedEvents?.() || []), event]) press.maxDrift = Math.max(press.maxDrift, Math.hypot(sample.clientX - press.x, sample.clientY - press.y));
      if (event.buttons & 34 || this.view.isPanPointer(event)) press.invalid = true;
      if (["pointermove", "pointerrawupdate"].includes(event.type) && press.scroll && press.maxDrift > 6) {
        const old = press.scroll.scrollTop; press.scroll.scrollTop -= event.clientY - press.lastY;
        press.samples.push({ time: now, position: press.scroll.scrollTop });
        press.samples = press.samples.filter(sample => now - sample.time <= 80);
        if (old === press.scroll.scrollTop) press.samples = [{ time: now, position: old }];
      }
      press.lastY = event.clientY;
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        this.pointer = null;
        if (press.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
        if (event.type !== "pointerup" || press.invalid || this.session !== press.session || this.view.engine.document !== press.session.document) return true;
        if (press.scroll && press.maxDrift > 6) this.inertia(press.samples.filter(sample => now - sample.time <= 80), press.scroll);
        else if (press.maxDrift <= 6 && now - press.time <= 250) {
          if (press.sequence !== this.sequence) return true;
          if (press.button && (press.disabled || press.button.disabled || !this.element.contains(press.button))) return true;
          if (press.tag) this.toggle(press.tag);
          else if (press.remove) this.removeTag(press.remove);
          else if (press.outside && this.confirmDraft()) this.close();
        }
      }
      return true;
    }
    if (event.type !== "pointerdown") return false;
    if (this.view.isPanPointer(event)) {
      this.view.handleAlternativePointer(event); event.preventDefault(); event.stopImmediatePropagation(); return true;
    }
    const inside = this.element.contains(event.target), parent = this.session.parent?.contains(event.target);
    if (parent) return false;
    if (inside && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) { this.stopInertia(); event.stopImmediatePropagation(); return true; }
    if (event.button !== 0 || event.isPrimary === false) { event.preventDefault(); event.stopImmediatePropagation(); return true; }
    this.stopInertia(); event.preventDefault(); event.stopImmediatePropagation(); this.lastPointerAt = this.win.performance.now();
    // Explicitly leave text editing before owning the outside contact. This also
    // lets native IME finish composition without making Enter/Escape a prerequisite.
    this.element.focus({ preventScroll: true });
    const button = inside ? event.target.closest?.("button") : null, time = this.win.performance.now(), scroll = inside ? this.scroller(event.target) : null;
    const press = this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, lastY: event.clientY, maxDrift: 0, time,
      outside: !inside, scroll, tag: button?.dataset.tag, remove: button?.dataset.removeTag,
      button, disabled: button?.disabled, session: this.session, sequence: this.sequence, samples: [{ time, position: scroll?.scrollTop || 0 }] };
    // Capture a stable element: virtualized rows are replaced while scrolling.
    try { this.element.setPointerCapture(event.pointerId); press.capture = this.element; } catch {}
    return true;
  }
  inertia(samples, scroll = this.list) {
    if (this.view.motionQuery?.matches || samples.length < 2) return;
    const first = samples[0], last = samples.at(-1); let velocity = (last.position - first.position) / Math.max(1, last.time - first.time), previous = this.win.performance.now();
    const step = time => {
      this.frame = null; if (!this.session) return;
      const dt = Math.min(32, time - previous); previous = time;
      const before = scroll.scrollTop; scroll.scrollTop += velocity * dt; velocity *= Math.exp(-dt / 140);
      if (before !== scroll.scrollTop && Math.abs(velocity) > .015) this.frame = this.win.requestAnimationFrame(step);
    };
    this.frame = this.win.requestAnimationFrame(step);
  }
  stopInertia() { if (this.frame !== null) this.win.cancelAnimationFrame(this.frame); this.frame = null; }
  keyDown(event) {
    if (!this.session) return false;
    if (this.session.parent?.contains(event.target)) return false;
    if (event.isComposing || this.composing) return true;
    if (event.code === "Escape") { event.preventDefault(); event.stopPropagation(); this.close(false); return true; }
    if ((event.ctrlKey || event.metaKey) && ["KeyZ", "KeyY"].includes(event.code) && event.target !== this.input) { this.close(); return false; }
    if (event.code === "Enter") {
      event.preventDefault(); event.stopPropagation();
      const data = event.target?.dataset;
      if (data?.removeTag) this.removeTag(data.removeTag);
      else if (data?.tag) {
        this.toggle(data.tag);
        [...this.rows.querySelectorAll("button")].find(button => button.dataset.tag === data.tag)?.focus({ preventScroll: true });
      } else this.confirmDraft();
      return true;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(event.code) &&
        (event.target !== this.input || event.code.startsWith("Arrow"))) {
      if (event.target === this.input && event.code === "ArrowUp") return true;
      event.preventDefault();
      const i = this.filtered.indexOf(this.doc.activeElement?.dataset?.tag);
      const delta = event.code === "ArrowDown" ? 1 : event.code === "ArrowUp" ? -1 : event.code === "PageDown" ? 6 : -6;
      const index = Math.max(0, Math.min(this.filtered.length - 1, event.code === "Home" ? 0 : event.code === "End" ? this.filtered.length - 1 : i + delta));
      if (index * ROW_PX < this.list.scrollTop) this.list.scrollTop = index * ROW_PX;
      else if ((index + 1) * ROW_PX > this.list.scrollTop + this.list.clientHeight) this.list.scrollTop = (index + 1) * ROW_PX - this.list.clientHeight;
      this.renderRows(); [...this.rows.querySelectorAll("button")].find(button => button.dataset.tag === this.filtered[index])?.focus({ preventScroll: true });
      return true;
    }
    return true; // Text editing keeps its native default, without canvas shortcuts.
  }
  close(closeParent = true) {
    const element = this.session && !this.opening && !this.destroying && !this.view.motionQuery?.matches && this.element?.animate ? this.element : null;
    const rect = element?.getBoundingClientRect(), style = element && this.win.getComputedStyle(element);
    const opacity = style?.opacity || "1", translate = style?.translate && style.translate !== "none" ? style.translate : "0 0";
    finishMenuEntrance(this.element);
    this.stopInertia(); const session = this.session; this.session = null; this.composing = false;
    this.view.beginnerHint?.invalidate();
    this.win.clearTimeout(this.resizeTimer); this.resizeTimer = null; this.resizeHold = null; this.positioned = false;
    this.placementTop = null; this.placementHeight = null; this.placementGrowth = null; this.placementViewport = null;
    for (const element of [...this.animations.keys()]) this.stopAnimation(element);
    this.chips.clear(); this.leavingChips.clear(); this.catalogKeys = null;
    const pointer = this.pointer; this.pointer = null;
    if (pointer?.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id);
    if (this.hiddenParent) { this.hiddenParent.style.visibility = this.parentVisibility || ""; this.hiddenParent = null; }
    this.element?.remove(); this.element = null;
    if (session?.parent) session.parent.style.translate = "";
    const menu = this.view.alternativeMenu;
    if (session?.parent && session.parent === menu?.menuEl && !menu.scope?.valid && !menu.controls?.some(control => control.session?.valid) &&
        this.view.colorPicker?.session?.parent !== menu.menuEl) menu.pinned = false;
    if (closeParent && session) { this.view.alternativeMenu?.close(); this.view.strokeLinks?.closeMenu(); this.view.scrollEl.focus({ preventScroll: true }); }
    else session?.parent?.graphiteMenu?.restoreLauncher();
    if (element) {
      element.inert = true; element.setAttribute("aria-hidden", "true"); element.removeAttribute("role");
      element.classList.add("is-closing"); element.style.width = `${rect.width}px`; element.style.height = `${rect.height}px`;
      this.doc.body.appendChild(element);
      this.animate(element, [{ opacity, translate }, { opacity: 0, translate: require('../menu-placement').childMotion(element) }], () => element.remove(), { ...MENU_MOTION, duration: 120 });
    }
    if (!closeParent) this.view.strokeLinks?.positionMenu();
    if (session) { this.view.refreshLinkStyles(); if (this.view.ready) this.view.resumeRecognition(); }
  }
  destroy() {
    this.destroying = true; this.motionPreference?.removeEventListener?.("change", this.motionChanged);
    this.close(); for (const [type, handler] of this.events) this.doc.removeEventListener(type, handler, true);
    this.doc.removeEventListener("wheel", this.wheel, true);
  }
}
module.exports = { StrokeTagPicker, ellipseSelection };
