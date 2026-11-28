const { ellipseTargets } = require("../../engine/stroke-selection");
const { strokeIdentityIds } = require("../../engine/stroke-identity");
const { normalizeTag, tagKey } = require("../../engine/tag-names");

const CHIP_MOTION = { duration: 100, easing: "cubic-bezier(.2,.7,.2,1)" };
const RESIZE_MOTION = { duration: 250, easing: "cubic-bezier(.4,0,.2,1)" };

function ellipseSelection(view, shape) {
  const visible = view.engine.links.visibleStrokes(), candidates = view.flashcards ? view.flashcards.selectable(visible) : visible;
  return ellipseTargets(shape.ellipseBase || shape.ellipse, candidates.filter(stroke =>
    stroke.id !== shape.id && !(shape.primitiveSources || []).some(source => source.id === stroke.id))).flatMap(strokeIdentityIds);
}

class StrokeTagPicker {
  constructor(view) {
    this.view = view; this.doc = view.svg.ownerDocument; this.win = this.doc.defaultView;
    this.events = []; this.frame = null; this.session = null; this.pointer = null;
    this.animations = new Map(); this.chips = new Map(); this.leavingChips = new Map(); this.catalogKeys = null;
    this.resizeTimer = null; this.resizeHold = null; this.positioned = false;
    for (const type of ["pointerdown", "pointermove", "pointerrawupdate", "pointerup", "pointercancel", "lostpointercapture"]) {
      const handler = event => this.handlePointer(event);
      this.doc.addEventListener(type, handler, true); this.events.push([type, handler]);
    }
    this.wheel = event => {
      if (this.session && this.element.contains(event.target)) {
        event.preventDefault(); event.stopImmediatePropagation(); this.stopInertia();
        this.list.scrollTop += event.deltaY * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? this.list.clientHeight : 1);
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
  open(sourceIds, { ellipseId, parent } = {}) {
    this.view.colorPicker?.close(false);
    if (this.view.embedPicker !== this) this.view.embedPicker?.close(false);
    if (this.view.filePicker !== this) this.view.filePicker?.close(false);
    this.close(false); this.view.cancelPreviewWork(); this.view.cancelTimer();
    this.view.strokeLinks.clearPending(); this.view.strokeLinks.hideHover();
    this.session = { sourceIds: [...sourceIds], ellipseId, parent, document: this.view.engine.document };
    if (ellipseId || parent && parent === this.view.alternativeMenu?.menuEl) this.view.alternativeMenu.pinned = true;
    const el = this.element = this.doc.createElement("div"); el.className = "graphite-tag-picker";
    el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Теги выбранных штрихов");
    el.tabIndex = -1;
    this.header = this.doc.createElement("div"); this.header.className = "graphite-tag-input-block";
    this.input = this.doc.createElement("input"); this.input.type = "text"; this.input.placeholder = "#новый-тег или поиск";
    this.input.setAttribute("aria-label", "Новый тег или фильтр тегов"); this.input.spellcheck = false;
    this.input.autocomplete = "off";
    this.hint = this.doc.createElement("div"); this.hint.className = "graphite-tag-hint"; this.hint.setAttribute("aria-live", "polite");
    this.header.append(this.input, this.hint); el.appendChild(this.header);
    this.assignedViewport = this.doc.createElement("div"); this.assignedViewport.className = "graphite-tag-assigned-viewport";
    this.assigned = this.doc.createElement("div"); this.assigned.className = "graphite-tag-assigned";
    this.assignedViewport.appendChild(this.assigned); el.appendChild(this.assignedViewport);
    this.list = this.doc.createElement("div"); this.list.className = "graphite-tag-list"; this.list.setAttribute("role", "listbox");
    this.list.setAttribute("aria-label", "Каталог тегов"); this.list.setAttribute("aria-multiselectable", "true"); this.list.tabIndex = 0;
    this.rows = this.doc.createElement("div"); this.rows.className = "graphite-tag-rows"; this.list.appendChild(this.rows); el.appendChild(this.list);
    this.scrollTrack = this.doc.createElement("div"); this.scrollTrack.className = "graphite-tag-scroll-track"; this.scrollTrack.setAttribute("aria-hidden", "true");
    this.scrollThumb = this.doc.createElement("div"); this.scrollThumb.className = "graphite-tag-scroll-thumb"; this.scrollTrack.appendChild(this.scrollThumb); el.appendChild(this.scrollTrack);
    this.doc.body.appendChild(el);
    this.input.addEventListener("input", () => { this.list.scrollTop = 0; this.refresh(); });
    this.input.addEventListener("compositionstart", () => { this.composing = true; });
    this.input.addEventListener("compositionend", () => { this.composing = false; this.refresh(); });
    this.list.addEventListener("scroll", () => this.renderRows());
    this.refresh(); this.view.refreshLinkStyles(); this.position(); el.focus({ preventScroll: true });
    return true;
  }
  refresh() {
    if (!this.session) return;
    if (this.view.motionQuery?.matches) for (const element of [...this.animations.keys()]) this.stopAnimation(element);
    this.catalog = this.view.plugin.tagIndex?.catalog() || [];
    this.selection = this.view.engine.tags.selection(this.session.sourceIds);
    for (const { tag } of this.selection) if (!this.catalog.some(item => tagKey(item) === tagKey(tag))) this.catalog.push(tag);
    this.catalog.sort((a, b) => a.localeCompare(b));
    const catalogKeys = new Set(this.catalog.map(tagKey));
    const added = new Set(this.catalogKeys ? [...catalogKeys].filter(key => !this.catalogKeys.has(key)) : []);
    this.catalogKeys = catalogKeys;
    const filter = this.input.value.toLowerCase().replace(/^#/, "");
    this.filtered = this.catalog.filter(tag => tag.toLowerCase().includes(filter));
    const draft = this.input.value, tag = normalizeTag(draft);
    this.hint.classList.remove("is-error");
    this.hint.textContent = !draft ? "Нажмите тег, чтобы добавить или снять" : !tag ? "Недопустимое имя тега" :
      `Привязать ${tag} · Enter или тап по пустоте`;
    this.renderAssigned(); this.renderRows(added);
    for (const item of this.view.alternativeMenu?.buttons || []) {
      const tool = this.view.alternativeMenu.registry.toolFor(item.slot);
      if (tool?.labelFor && this.session.parent === this.view.alternativeMenu.menuEl) item.element.textContent = tool.labelFor({view:this.view,stroke:this.view.alternativeMenu.target?.stroke});
    }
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
  renderAssigned() {
    const changed = this.selection.length !== this.chips.size || this.selection.some(item =>
      this.chips.get(tagKey(item.tag))?.firstChild.textContent !== item.tag + (item.count < item.total ? " ◐" : ""));
    if (changed) this.holdSize();
    const assigned = this.assigned.getBoundingClientRect(), viewport = this.assignedViewport.getBoundingClientRect();
    const previous = new Map([...this.chips].map(([key, chip]) => {
      const rect = chip.getBoundingClientRect();
      return [key, { rect, left: rect.left-assigned.left, top: rect.top-assigned.top }];
    }));
    const selected = new Set(this.selection.map(item => tagKey(item.tag)));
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
      const key = tagKey(item.tag); let chip = this.chips.get(key);
      if (!chip) {
        const leaving = this.leavingChips.get(key); if (leaving) this.stopAnimation(leaving);
        chip = this.doc.createElement("button"); chip.type = "button"; chip.className = "graphite-tag-chip";
        const name = this.doc.createElement("span"); name.className = "graphite-tag-chip-name";
        const cross = this.doc.createElement("span"); cross.className = "graphite-tag-chip-cross"; cross.textContent = "×"; cross.setAttribute("aria-hidden", "true");
        chip.append(name, cross); this.chips.set(key, chip);
      }
      chip.setAttribute("aria-label", `Снять ${item.tag}`); chip.title = `Снять ${item.tag}`; chip.dataset.removeTag = item.tag;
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
    const start = Math.max(0, Math.floor(this.list.scrollTop / 32) - 3), end = Math.min(this.filtered.length, start + Math.ceil((this.list.clientHeight || 216) / 32) + 7);
    this.rows.style.height = `${Math.max(32, this.filtered.length * 32)}px`;
    for (let i = start; i < end; i++) {
      const tag = this.filtered[i], key = tagKey(tag), selected = this.selection.find(item => tagKey(item.tag) === key);
      const row = previous.get(key) || this.doc.createElement("button"); row.type = "button"; row.className = "graphite-tag-row";
      const moved = previous.has(key) && row.style.top !== `${i * 32}px`;
      if (moved) this.stopAnimation(row);
      row.dataset.tag = tag; row.style.top = `${i * 32}px`; row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(!!selected && selected.count === selected.total));
      row.dataset.state = selected ? selected.count === selected.total ? "full" : "partial" : "none";
      if (row.textContent !== tag) row.textContent = tag;
      visible.add(row);
      if (row.parentNode !== this.rows) { this.rows.appendChild(row); if (added.has(key)) this.animate(row, [{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }]); }
      else if (moved) this.animate(row, [{ transform: `translateY(${positions.get(row)-i*32}px)` }, { transform: "none" }]);
    }
    for (const row of [...this.rows.children]) if (!visible.has(row)) { this.stopAnimation(row); row.remove(); }
    [...visible].forEach((row, index) => { if (this.rows.children[index] !== row) this.rows.insertBefore(row, this.rows.children[index] || null); });
    if (!this.filtered.length) {
      const empty = this.doc.createElement("div"); empty.className = "graphite-tag-empty";
      empty.textContent = this.catalog.length ? "Совпадений нет" : "Тегов пока нет"; this.rows.appendChild(empty);
    }
    this.updateScrollIndicator();
  }
  updateScrollIndicator() {
    const height = this.list.clientHeight || 216, total = Math.max(height, this.filtered.length * 32);
    this.scrollTrack.hidden = total <= height;
    const thumb = Math.max(24, height * height / total);
    this.scrollTrack.style.height = `${height}px`;
    this.scrollThumb.style.height = `${thumb}px`;
    this.scrollThumb.style.transform = `translateY(${Math.min(height-thumb,Math.max(0,this.list.scrollTop)/(total-height||1)*(height-thumb))}px)`;
  }
  position() {
    if (!this.session || this.positioned) return;
    this.positioned = true;
    const viewport = this.view.scrollEl.getBoundingClientRect(), parent = this.session.parent;
    if (parent) parent.style.translate = "";
    const rect = parent?.getBoundingClientRect(), width = Math.min(264, Math.max(160, viewport.width - 20));
    this.element.style.width = `${width}px`;
    // Reserve the maximum chip area once. Tag edits never resize the catalog
    // or move the parent back and forth against the viewport edge.
    const available = Math.max(160, viewport.height - 16), headerHeight = Math.min(72, Math.max(48, (available-80)/4));
    const listHeight = Math.min(216, Math.max(32, available-80-headerHeight)), maxHeight = headerHeight+listHeight+80;
    this.header.style.height = `${headerHeight}px`; this.list.style.height = `${listHeight}px`;
    const bottom = Math.max(viewport.top + maxHeight + 8, Math.min(viewport.bottom - 8, rect?.bottom || viewport.bottom - 8));
    if (rect?.width && width + 6 + rect.width > viewport.width - 16) {
      const next = parent.nextSibling === this.element ? this.element.nextSibling : parent.nextSibling;
      this.parentPlace = { parent: parent.parentNode, next };
      this.bundle = this.doc.createElement("div"); this.bundle.className = "graphite-tag-compact-bundle";
      this.doc.body.appendChild(this.bundle); this.bundle.append(parent, this.element);
      this.element.classList.add("is-compact"); parent.classList.add("graphite-tag-compact-parent");
      this.bundle.style.left = `${viewport.left + 8}px`; this.bundle.style.width = `${viewport.width - 16}px`;
      this.bundle.style.top = `${bottom}px`;
    } else if (rect?.width) {
      const dx = Math.max(viewport.left + 8 - rect.left, Math.min(0, viewport.right - width - 14 - rect.right));
      parent.style.translate = `${dx}px ${bottom-rect.bottom}px`;
      this.element.style.left = `${rect.right + dx + 6}px`; this.element.style.top = `${bottom}px`;
    } else {
      this.element.style.left = `${viewport.left + 8}px`; this.element.style.top = `${bottom}px`;
    }
    this.assignedViewport.style.height = `${this.assigned.hidden ? 0 : this.assigned.getBoundingClientRect().height}px`;
    this.updateScrollIndicator();
  }
  changed() { this.view.renderAll(); this.view.markDirty(); void this.view.saveNow(); }
  edit(change) {
    const fade = this.view.captureStrokeFade(this.session.ellipseId);
    const changed = change({ consumeStrokeId: this.session.ellipseId });
    if (changed) { this.session.ellipseId = null; this.changed(); this.view.playStrokeFade(fade); }
    return changed;
  }
  apply(value) {
    if (!this.session || this.composing) return false;
    const tag = normalizeTag(value);
    if (!tag) { this.hint.textContent = "Недопустимое имя: без пробелов, с ненумерическим символом"; this.hint.classList.add("is-error"); return false; }
    const canonical = this.catalog.find(item => tagKey(item) === tagKey(tag)) || tag, session = this.session;
    this.edit(options => this.view.engine.tags.add(session.sourceIds, canonical, options));
    this.input.value = ""; this.refresh(); this.position(); return true;
  }
  confirmDraft() { return !this.input.value || this.apply(this.input.value); }
  removeTag(tag) {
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
      if (["pointermove", "pointerrawupdate"].includes(event.type) && press.list && press.maxDrift > 6) {
        const old = this.list.scrollTop; this.list.scrollTop -= event.clientY - press.lastY;
        press.samples.push({ time: now, position: this.list.scrollTop });
        press.samples = press.samples.filter(sample => now - sample.time <= 80);
        if (old === this.list.scrollTop) press.samples = [{ time: now, position: old }];
      }
      press.lastY = event.clientY;
      if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
        this.pointer = null;
        if (press.capture?.hasPointerCapture?.(press.id)) press.capture.releasePointerCapture(press.id);
        if (event.type !== "pointerup" || press.invalid || this.session !== press.session || this.view.engine.document !== press.session.document) return true;
        if (press.list && press.maxDrift > 6) this.inertia(press.samples.filter(sample => now - sample.time <= 80));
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
    this.stopInertia(); event.preventDefault(); event.stopImmediatePropagation();
    // Explicitly leave text editing before owning the outside contact. This also
    // lets native IME finish composition without making Enter/Escape a prerequisite.
    this.element.focus({ preventScroll: true });
    const button = inside ? event.target.closest?.("button") : null, time = this.win.performance.now();
    const press = this.pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, lastY: event.clientY, maxDrift: 0, time,
      outside: !inside, list: inside && this.list.contains(event.target), tag: button?.dataset.tag, remove: button?.dataset.removeTag,
      button, disabled: button?.disabled, session: this.session, sequence: this.sequence, samples: [{ time, position: this.list.scrollTop }] };
    // Capture a stable element: virtualized rows are replaced while scrolling.
    try { this.element.setPointerCapture(event.pointerId); press.capture = this.element; } catch {}
    return true;
  }
  inertia(samples) {
    if (this.view.motionQuery?.matches || samples.length < 2) return;
    const first = samples[0], last = samples.at(-1); let velocity = (last.position - first.position) / Math.max(1, last.time - first.time), previous = this.win.performance.now();
    const step = time => {
      this.frame = null; if (!this.session) return;
      const dt = Math.min(32, time - previous); previous = time;
      const before = this.list.scrollTop; this.list.scrollTop += velocity * dt; velocity *= Math.exp(-dt / 140);
      if (before !== this.list.scrollTop && Math.abs(velocity) > .015) this.frame = this.win.requestAnimationFrame(step);
    };
    this.frame = this.win.requestAnimationFrame(step);
  }
  stopInertia() { if (this.frame !== null) this.win.cancelAnimationFrame(this.frame); this.frame = null; }
  keyDown(event) {
    if (!this.session) return false;
    if (this.session.parent?.contains(event.target)) return false;
    if (event.code === "Escape") { event.preventDefault(); event.stopPropagation(); this.close(); return true; }
    if (event.isComposing || this.composing) return true;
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
      if (index * 32 < this.list.scrollTop) this.list.scrollTop = index * 32;
      else if ((index + 1) * 32 > this.list.scrollTop + this.list.clientHeight) this.list.scrollTop = (index + 1) * 32 - this.list.clientHeight;
      this.renderRows(); [...this.rows.querySelectorAll("button")].find(button => button.dataset.tag === this.filtered[index])?.focus({ preventScroll: true });
      return true;
    }
    return true; // Text editing keeps its native default, without canvas shortcuts.
  }
  close(closeParent = true) {
    this.stopInertia(); const session = this.session; this.session = null; this.composing = false;
    this.win.clearTimeout(this.resizeTimer); this.resizeTimer = null; this.resizeHold = null; this.positioned = false;
    for (const element of [...this.animations.keys()]) this.stopAnimation(element);
    this.chips.clear(); this.leavingChips.clear(); this.catalogKeys = null;
    const pointer = this.pointer; this.pointer = null;
    if (pointer?.capture?.hasPointerCapture?.(pointer.id)) pointer.capture.releasePointerCapture(pointer.id);
    if (this.bundle) {
      session?.parent?.classList.remove("graphite-tag-compact-parent");
      const { parent, next } = this.parentPlace;
      parent.insertBefore(session.parent, next?.parentNode === parent ? next : null);
      this.bundle.remove(); this.bundle = null; this.parentPlace = null;
    }
    this.element?.remove(); this.element = null;
    if (session?.parent) session.parent.style.translate = "";
    const menu = this.view.alternativeMenu;
    if (session?.parent && session.parent === menu?.menuEl && !menu.controls?.some(control => control.session?.valid) &&
        this.view.colorPicker?.session?.parent !== menu.menuEl) menu.pinned = false;
    if (closeParent && session) { this.view.alternativeMenu?.close(); this.view.strokeLinks?.closeMenu(); this.view.scrollEl.focus({ preventScroll: true }); }
    if (session) { this.view.refreshLinkStyles(); if (this.view.ready && this.view.engine.getWetStrokes().length) this.view.startTimer(); }
  }
  destroy() {
    this.close(); for (const [type, handler] of this.events) this.doc.removeEventListener(type, handler, true);
    this.doc.removeEventListener("wheel", this.wheel, true);
  }
}
module.exports = { StrokeTagPicker, ellipseSelection };
