const { StrokeTagPicker, ellipseSelection } = require("../stroke-tags/picker");
const { parseFileLink } = require("../../engine/file-links");
const { FileCatalog } = require("./catalog");

const MENU_MOTION = { duration: 160, easing: "cubic-bezier(.2,.7,.2,1)" };
const TREE_MOTION = { duration: 180, easing: "cubic-bezier(.2,.7,.2,1)" };

// Share the proven pen-scroll, IME, keyboard and pointer-capture implementation.
class StrokeFilePicker extends StrokeTagPicker {
  constructor(view, setIcon) {
    super(view); this.setIcon = setIcon; this.leavingRows = new Map();
    this.motionPreference = view.motionQuery;
    this.motionChanged = () => {
      if (!this.view.motionQuery?.matches) return;
      this.stopInertia();
      for (const element of [...this.animations.keys()]) this.stopAnimation(element);
      if (this.session) this.refresh();
    };
    this.motionPreference?.addEventListener?.("change", this.motionChanged);
  }
  fromEllipse(shape) {
    const sourceIds = ellipseSelection(this.view, shape);
    return sourceIds.length ? this.open(sourceIds, { ellipseId: shape.id, parent: this.view.alternativeMenu.menuEl }) : false;
  }
  open(sourceIds, options = {}) {
    this.view.tagPicker?.close(false);
    this.replacing = options.target || null;
    // The base open calls close through dynamic dispatch. Reopening retires any
    // old visual shell immediately instead of leaving two dialogs on screen.
    this.opening = true;
    let result;
    try { result = super.open(sourceIds, options); } finally { this.opening = false; }
    this.element.classList.add("graphite-file-picker");
    this.element.setAttribute("aria-label", this.replacing ? "Изменить адресата" : "Ссылки на заметки/файлы");
    this.input.placeholder = "Папка, файл или [[ссылка#раздел|подпись]]";
    this.input.setAttribute("aria-label", "Поиск файла или внутренняя ссылка");
    this.list.setAttribute("aria-label", "Папки и файлы");
    this.list.setAttribute("role", "tree");
    const vault = this.view.app.vault;
    this.catalogEvents = ["create", "delete", "rename"].map(name => vault.on?.(name, () => {
      this.files = null; this.refresh();
    })).filter(Boolean);
    if (options.keyboard) this.input.focus({ preventScroll: true });
    this.animate(this.element, [{ opacity: 0, translate: "0 7px" }, { opacity: 1, translate: "0 0" }], undefined, MENU_MOTION);
    return result;
  }
  catalogFiles(source) {
    const cache = this.view.app.metadataCache;
    return this.view.app.vault.getFiles().filter(file => file.path !== source).map(file => ({ file,
      linkText: cache.fileToLinktext(file, source, true), search: `${file.basename} ${file.path}`.toLowerCase() }));
  }
  catalogSelection() { return this.view.engine.files.selection(this.session.sourceIds).map(target => ({ ...target, tag: target.linkText })); }
  catalogRoot() { return this.view.app.vault.getRoot?.(); }
  catalogRows(filter) { return this.tree.visible(filter, this.expandedFolders, this.searchCollapsed); }
  catalogHint() { return this.replacing ? "Выберите новую цель · Esc сохранит прежнюю" : "Папка — раскрыть · файл — добавить или снять"; }
  emptyText() { return "Нет совпадений · вставьте внутреннюю ссылку"; }
  iconFor(item) { return item.folder ? "folder" : /^(gph|graphite)$/i.test(item.file.extension) ? "pencil" : item.file.extension === "md" ? "file-text" : "file"; }
  pickerLayout(viewport) { return { width: Math.min(320, Math.max(120, viewport.width - 16)), header: 72, list: Math.max(48, Math.min(288, viewport.height - 200)), growth: 64 }; }
  refresh(motion = null) {
    if (!this.session) return;
    if (this.view.motionQuery?.matches) for (const element of [...this.animations.keys()]) this.stopAnimation(element);
    const source = this.view.file?.path || "";
    if (!this.files || this.catalogSource !== source) {
      this.catalogSource = source;
      this.files = this.catalogFiles(source);
      this.tree = new FileCatalog(this.files, this.catalogRoot());
      this.byLink = this.tree.byKey;
      this.expandedFolders = new Set([...(this.expandedFolders || [])].filter(key => this.byLink.get(key)?.folder));
      this.visibleFilter = null;
    }
    const filter = this.input.value.toLowerCase();
    if (filter !== this.visibleFilter) {
      if (filter !== this.searchFilter) { this.searchFilter = filter;this.searchCollapsed = new Set(); }
      this.filtered = this.catalogRows(filter).map(item => item.key);
      this.visibleFilter = filter;
      this.list.scrollTop = Math.min(this.list.scrollTop, Math.max(0, this.filtered.length * 48 - (this.list.clientHeight || 240)));
    }
    this.selection = this.catalogSelection();
    this.hint.classList.remove("is-error");
    this.hint.textContent = this.catalogHint();
    this.renderAssigned(); this.renderRows(motion);
  }
  captureRows() {
    if (this.view.motionQuery?.matches || !this.element.animate) return null;
    const top = this.list.getBoundingClientRect().top;
    return new Map([...this.leavingRows.values(), ...this.rows.children].filter(row => row.dataset.tag).map(row =>
      [row.dataset.tag, { row, top: row.getBoundingClientRect().top - top, opacity: this.win.getComputedStyle(row).opacity || "1" }]));
  }
  stopRow(row) { this.stopAnimation(row); if (row.firstChild) this.stopAnimation(row.firstChild); }
  renderRows(motion = null) {
    if (!this.session) return;
    // Scrolling/filtering discards decorative exits; it never replays entry
    // effects for recycled virtual rows.
    if (!motion) for (const row of [...this.leavingRows.values()]) this.stopRow(row);
    const previous = new Map([...this.rows.children].map(row => [row.dataset.tag, row])), visible = new Set();
    if (motion) for (const [key, before] of motion) previous.set(key, before.row);
    const selection = new Map(this.selection.map(target => [target.linkText, target]));
    const start = Math.max(0, Math.floor(this.list.scrollTop / 48) - 3), end = Math.min(this.filtered.length, start + Math.ceil((this.list.clientHeight || 240) / 48) + 7);
    this.rows.style.height = `${Math.max(48, this.filtered.length * 48)}px`;
    for (let i = start; i < end; i++) {
      const item = this.byLink.get(this.filtered[i]); if (!item) continue;
      const selected = selection.get(item.linkText), full = !!selected && selected.count === selected.total;
      const row = previous.get(item.key) || this.doc.createElement("button"); row.type = "button"; row.className = `graphite-tag-row graphite-file-row${item.folder ? " is-folder" : ""}`;
      const oldState = row.dataset.state, before = motion?.get(item.key);
      if (motion || row.style.top !== `${i * 48}px`) this.stopRow(row);
      row.disabled = false; row.removeAttribute("aria-hidden");
      row.dataset.tag = item.key; row.style.top = `${i * 48}px`;row.style.setProperty("--graphite-file-indent", `${item.depth * 14}px`);
      row.setAttribute("role", "treeitem");row.setAttribute("aria-level", String(item.depth + 1));row.setAttribute("aria-selected", String(full));
      if (item.folder) row.setAttribute("aria-expanded", String(this.isExpanded(item.key)));
      else row.removeAttribute("aria-expanded");
      row.dataset.state = item.folder ? "none" : selected ? full ? "full" : "partial" : "none";
      visible.add(row);
      if (!row.firstChild) {
        const icon = this.doc.createElement("span"); icon.className = "graphite-file-icon";
        this.setIcon?.(icon, this.iconFor(item));
        const label = this.doc.createElement("span"), name = this.doc.createElement("span"), path = this.doc.createElement("small");
        name.className = "graphite-file-name";
        label.append(name, path); row.append(icon, label);
      }
      row.children[1].children[0].textContent = item.name;
      row.children[1].children[1].textContent = item.description ?? (item.folder ? "Папка" : item.file.path);
      if (row.parentNode !== this.rows) this.rows.appendChild(row);
      if (motion) {
        const dy = before ? before.top - (i * 48 - this.list.scrollTop) : -6;
        if (!before || Math.abs(dy) > .5 || Number(before.opacity) < 1) this.animate(row,
          [{ opacity: before?.opacity || 0, transform: `translateY(${dy}px)` }, { opacity: 1, transform: "none" }], undefined, TREE_MOTION);
      }
      if (!item.folder && oldState && oldState !== row.dataset.state) this.animate(row.firstChild,
        [{ transform: "scale(1)" }, { transform: "scale(.82)" }, { transform: "scale(1)" }], undefined, { ...MENU_MOTION, duration: 140 });
    }
    const remaining = motion ? new Set(this.filtered) : null, height = this.list.clientHeight || 240;
    for (const row of previous.values()) if (!visible.has(row)) {
      const before = motion?.get(row.dataset.tag);
      this.stopRow(row);
      if (before && !remaining.has(row.dataset.tag) && before.top > -46 && before.top < height) {
        if (!this.rowExitLayer) {
          this.rowExitLayer = this.doc.createElement("div"); this.rowExitLayer.className = "graphite-file-row-exits";
          this.rowExitLayer.setAttribute("aria-hidden", "true"); this.rowExitLayer.inert = true; this.element.appendChild(this.rowExitLayer);
        }
        this.rowExitLayer.style.height = `${height}px`;
        const key = row.dataset.tag;
        row.disabled = true; row.setAttribute("aria-hidden", "true"); row.style.top = `${before.top}px`;
        this.rowExitLayer.appendChild(row); this.leavingRows.set(key, row);
        this.animate(row, [{ opacity: before.opacity, transform: "none" }, { opacity: 0, transform: "translateY(-6px)" }], () => {
          row.remove(); this.leavingRows.delete(key);
          if (!this.leavingRows.size) { this.rowExitLayer?.remove(); this.rowExitLayer = null; }
        }, TREE_MOTION);
      } else row.remove();
    }
    [...visible].forEach((row, index) => { if (this.rows.children[index] !== row) this.rows.insertBefore(row, this.rows.children[index] || null); });
    if (!this.filtered.length) { const empty = this.doc.createElement("div"); empty.className = "graphite-tag-empty"; empty.textContent = this.emptyText(); this.rows.appendChild(empty); }
    this.updateScrollIndicator();
  }
  updateScrollIndicator() {
    const height = this.list.clientHeight || 240, total = Math.max(height, this.filtered.length * 48), thumb = Math.max(24, height * height / total);
    this.scrollTrack.hidden = total <= height; this.scrollTrack.style.height = `${height}px`; this.scrollThumb.style.height = `${thumb}px`;
    this.scrollThumb.style.transform = `translateY(${Math.max(0, this.list.scrollTop) / (total - height || 1) * (height - thumb)}px)`;
  }
  position() {
    if (!this.session || this.positioned) return;
    this.positioned = true;
    const viewport = this.view.scrollEl.getBoundingClientRect(), parent = this.session.parent, rect = parent?.getBoundingClientRect();
    const layout = this.pickerLayout(viewport), width = layout.width; this.element.style.width = `${width}px`;
    this.header.style.height = `${layout.header}px`; this.list.style.height = `${layout.list}px`;
    const compact = rect?.width && width + rect.width + 22 > viewport.width;
    if (compact) {
      this.hiddenParent = parent; this.parentVisibility = parent.style.visibility; parent.style.visibility = "hidden";
      const back = this.doc.createElement("button"); back.className = "graphite-file-back"; back.textContent = "← Назад"; back.type = "button";
      back.dataset.removeTag = "__back"; this.header.prepend(back);
      this.backButton = back;
    }
    this.assignedViewport.style.height = `${this.assigned.hidden ? 0 : this.assigned.getBoundingClientRect().height}px`;
    // Start beside the parent, then grow upward like the tag picker. The list
    // and its hit targets stay fixed while the real chip area changes height.
    this.placementHeight = this.element.getBoundingClientRect().height;
    this.placementGrowth = Math.max(0, layout.growth - (parseFloat(this.assignedViewport.style.height) || 0));
    this.alignToParent();
    this.updateScrollIndicator();
  }
  alignToParent() {
    if (!this.session || !this.positioned) return;
    const viewport = this.view.scrollEl.getBoundingClientRect(), parent = this.session.parent;
    if (parent) parent.style.translate = "";
    const rect = parent?.getBoundingClientRect(), width = parseFloat(this.element.style.width);
    const left = Math.max(viewport.left + 8, Math.min(viewport.right - width - 8,
      rect ? this.hiddenParent ? rect.left : rect.right + 6 : viewport.left + 8));
    const top = this.placementTop ?? Math.max(viewport.top + 8 + this.placementGrowth,
      Math.min(viewport.bottom - this.placementHeight - 8, rect?.top ?? viewport.top + 8 + this.placementGrowth));
    this.placementTop = top;
    // Keep the horizontal gap at the right edge. Vertical overflow belongs to
    // the picker alone; opening it must not lift or resize its parent menus.
    if (rect && !this.hiddenParent) parent.style.translate = `${left - rect.right - 6}px 0px`;
    this.element.style.left = `${left}px`; this.element.style.top = `${top + this.placementHeight}px`;
  }
  apply(value) {
    if (!this.session || this.composing) return false;
    const parsed = parseFileLink(value);
    if (!parsed) { this.hint.textContent = "Введите внутреннюю ссылку на файл"; this.hint.classList.add("is-error"); return false; }
    if (this.isCurrentFile(parsed.linkText)) { this.hint.textContent = "Нельзя создать ссылку на текущий файл"; this.hint.classList.add("is-error"); return false; }
    const session = this.session, replacing = this.replacing;
    this.edit(options => replacing ? this.view.engine.files.replace(session.sourceIds, replacing, parsed, options) : this.view.engine.files.add(session.sourceIds, parsed, options));
    this.input.value = "";
    if (replacing) { this.close(false); this.view.strokeLinks?.refreshFileTargets(); }
    else this.refresh();
    return true;
  }
  isCurrentFile(linkText) {
    const source = this.view.file?.path;if (!source) return false;
    const path = linkText.split("#")[0];if (!path) return true;
    const target = this.view.app.metadataCache.getFirstLinkpathDest(path, source);
    if (target) return target.path === source;
    const normalize = value => {
      const parts = [];for (const part of value.replace(/\\/g, "/").split("/")) {
        if (part === "..") parts.pop();else if (part && part !== ".") parts.push(part);
      }return parts.join("/");
    };
    const candidates = [normalize(path), normalize(`${source.slice(0, source.lastIndexOf("/") + 1)}${path}`)];
    return candidates.some(candidate => candidate === source || candidate === source.replace(/\.[^/.]+$/, ""));
  }
  changed() {
    super.changed();
    if (this.session?.parent === this.view.strokeLinks?.menu?.element) this.view.strokeLinks?.refreshFileTargets();
  }
  toggle(value) {
    if (this.byLink.get(value)?.folder) { this.toggleFolder(value);return; }
    const selected = this.selection.find(item => item.linkText === value);
    if (!this.replacing && selected && selected.count === selected.total) this.removeTag(value);
    else this.apply(value);
  }
  isExpanded(key) { return this.visibleFilter ? !this.searchCollapsed.has(key) : this.expandedFolders.has(key); }
  toggleFolder(key, open = !this.isExpanded(key)) {
    if (!this.session || !this.byLink.get(key)?.folder || this.isExpanded(key) === open) return;
    const motion = this.captureRows();
    if (this.visibleFilter) { if (open) this.searchCollapsed.delete(key);else this.searchCollapsed.add(key); }
    else if (open) this.expandedFolders.add(key);else this.expandedFolders.delete(key);
    // Searching reveals matching branches automatically. Clearing the query
    // restores the user's expansion state.
    this.visibleFilter = null;this.refresh(motion);
  }
  focusRow(index) {
    if (index < 0 || index >= this.filtered.length) return;
    const top = index * 48,height = this.list.clientHeight || 240;
    if (top < this.list.scrollTop) this.list.scrollTop = top;
    else if (top + 48 > this.list.scrollTop + height) this.list.scrollTop = top + 48 - height;
    this.renderRows();[...this.rows.children].find(row => row.dataset.tag === this.filtered[index])?.focus({ preventScroll: true });
  }
  removeTag(value) {
    if (value === "__back") { this.close(false); this.view.strokeLinks?.refreshFileTargets(); return; }
    const target = this.selection.find(item => item.linkText === value); if (!target) return;
    this.edit(options => this.view.engine.files.remove(this.session.sourceIds, target, options)); this.input.value = ""; this.refresh();
  }
  confirmDraft() { return true; }
  keyDown(event) {
    if (!this.session) return false;
    if (this.session.parent?.contains(event.target)) return false;
    if (event.code === "Enter" && event.target === this.input && !event.isComposing && !this.composing) {
      event.preventDefault(); event.stopPropagation(); this.apply(this.input.value); return true;
    }
    if (["ArrowLeft", "ArrowRight"].includes(event.code) && event.target !== this.input && !event.isComposing && !this.composing) {
      event.preventDefault();event.stopPropagation();
      const key = this.doc.activeElement?.dataset?.tag,item = this.byLink.get(key);if (!item) return true;
      const expanded = this.isExpanded(key);
      if (event.code === "ArrowRight" && item.folder) {
        if (!expanded) this.toggleFolder(key, true);
        else if (this.byLink.get(this.filtered[this.filtered.indexOf(key) + 1])?.parentKey === key) this.focusRow(this.filtered.indexOf(key) + 1);
      } else if (event.code === "ArrowLeft") {
        if (item.folder && expanded) this.toggleFolder(key, false);
        else if (item.parentKey) this.focusRow(this.filtered.indexOf(item.parentKey));
      }
      return true;
    }
    if (["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(event.code) && !event.isComposing && !this.composing &&
        (event.target !== this.input || event.code.startsWith("Arrow"))) {
      if (event.target === this.input && event.code === "ArrowUp") return true;
      const i = this.filtered.indexOf(this.doc.activeElement?.dataset?.tag), delta = event.code === "ArrowDown" ? 1 : event.code === "ArrowUp" ? -1 : event.code === "PageDown" ? 5 : -5;
      const index = Math.max(0, Math.min(this.filtered.length - 1, event.code === "Home" ? 0 : event.code === "End" ? this.filtered.length - 1 : i + delta));
      event.preventDefault();this.focusRow(index);return true;
    }
    return super.keyDown(event);
  }
  close(closeParent = true) {
    const element = this.session && !this.opening && !this.destroying && !this.view.motionQuery?.matches && this.element?.animate ? this.element : null;
    const rect = element?.getBoundingClientRect(), style = element && this.win.getComputedStyle(element);
    const opacity = style?.opacity || "1", translate = style?.translate && style.translate !== "none" ? style.translate : "0 0";
    for (const event of this.catalogEvents || []) this.view.app.vault.offref(event);
    this.catalogEvents = []; this.files = null; this.byLink = null;this.tree = null;this.visibleFilter = null;
    this.placementTop = null; this.placementHeight = null; this.placementGrowth = null; this.backButton = null;
    if (this.hiddenParent) { this.hiddenParent.style.visibility = this.parentVisibility || ""; this.hiddenParent = null; }
    super.close(closeParent);
    this.leavingRows.clear(); this.rowExitLayer?.remove(); this.rowExitLayer = null;
    if (element) {
      // Only the inert visual shell survives. State, capture, listeners and
      // parent restoration are already cleaned up synchronously by the base.
      element.inert = true; element.setAttribute("aria-hidden", "true"); element.removeAttribute("role");
      element.classList.add("is-closing"); element.style.width = `${rect.width}px`; element.style.height = `${rect.height}px`;
      this.doc.body.appendChild(element);
      this.animate(element, [{ opacity, translate }, { opacity: 0, translate: "0 5px" }], () => element.remove(), { ...MENU_MOTION, duration: 120 });
    }
    if (!closeParent) this.view.strokeLinks?.positionMenu();
  }
  destroy() {
    this.destroying = true;
    this.motionPreference?.removeEventListener?.("change", this.motionChanged);
    super.destroy();
  }
}
module.exports = { StrokeFilePicker };
