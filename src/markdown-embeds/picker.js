const { tr } = require("../../engine/i18n");
const { StrokeFilePicker } = require("../stroke-files/picker");
const { MarkdownResolver } = require("./resolver");
const { normalizeTarget } = require("../../engine/markdown-embeds");
const { rectanglePolygon } = require("../../engine/flashcard-geometry");
const { markdownLayout } = require("../../engine/markdown-geometry");
const { playMenuEntrance } = require("../menu-motion");

// A single-target file picker: catalog rows, tree animations, pen capture,
// scrolling, keyboard navigation and placement are the same as file links.
// Choosing a source only stages a canvas preview; confirmation owns the edit.
class MarkdownEmbedPicker extends StrokeFilePicker {
  constructor(view) { super(view, view.setMenuIcon); this.resolver = new MarkdownResolver(view.app); this.sequence = 0; this.recent = []; }
  open(strokeId, parent, { keyboard = false } = {}) {
    const owner = this.view.engine.getContentStrokes().find(stroke => stroke.id === strokeId); if (!rectanglePolygon(owner)) return false;
    this.view.reservePanel?.close(); this.view.markdownEmbeds?.exitReading();
    this.mode = "catalog"; this.catalogQuery = "";
    super.open([owner.id], { parent, keyboard, entrance: false });
    const session = this.session; Object.assign(session, { strokeId, owner, current: this.view.engine.embeds.forStroke(owner), keyboard });
    this.element.classList.add("graphite-embed-picker"); this.element.setAttribute("data-graphite-ui", "true");
    this.headingTitle.textContent = session.current ? tr("Заменить заметку", "Replace note") : tr("Встроить заметку", "Embed a note");
    this.element.setAttribute("aria-label", tr("Встроить заметку", "Embed a note")); this.list.removeAttribute("aria-multiselectable");
    this.assigned.replaceChildren();
    this.targetButton = this.button("", "__catalog", this.assigned, "graphite-tag-chip graphite-embed-target");
    this.actions = this.node("div", "graphite-embed-actions", null, this.assigned);
    this.previewButton = this.button(tr("До / После", "Before / After"), "__preview", this.actions);
    this.confirm = this.button(tr("Встроить", "Embed"), "__commit", this.actions, "mod-cta"); this.confirm.disabled = true;
    this.catalog();
    if (keyboard) this.input.focus({ preventScroll: true }); else this.element.focus({ preventScroll: true });
    if (session.current) void this.choose(session.current.target);
    playMenuEntrance(this.view, this.element);
    return true;
  }
  node(tag, className, text, parent) {
    const element = this.doc.createElement(tag); if (className) element.className = className; if (text != null) element.textContent = text; parent?.appendChild(element); return element;
  }
  button(text, action, parent, className = "") {
    const button = this.node("button", `graphite-embed-action ${className}`, text, parent); button.type = "button"; button.dataset.removeTag = action; return button;
  }
  catalogFiles(source) { return super.catalogFiles(source).filter(item => item.file.extension?.toLowerCase() === "md"); }
  catalogRoot() { return null; } // Build only the branches containing Markdown.
  catalogRows(filter) {
    const rows = super.catalogRows(filter); if (filter) return rows;
    const recent = this.recent.flatMap(path => {
      const item = this.files.find(item => item.file.path === path), entry = item && this.tree.byKey.get(item.linkText); if (!entry) return [];
      const row = { ...entry, key: `recent:${entry.key}`, depth: 0, parentKey: null, description: tr("Недавно · {0}", "Recent · {0}", path) };
      this.byLink.set(row.key, row); return [row];
    });
    return recent.concat(rows);
  }
  catalogSelection() { return []; }
  catalogHint() { return ""; }
  emptyText() { return this.mode === "review" ? this.result ? tr("Разделов нет", "This note has no headings") : "" : tr("Нет совпадений", "No matches"); }
  iconFor(item) { return item.heading ? "heading" : super.iconFor(item); }
  pickerLayout(viewport) { return { ...super.pickerLayout(viewport), growth: 76 }; }
  refresh(motion = null) {
    if (!this.session) return;
    if (this.mode === "review") { this.renderReview(); return; }
    this.sequence++; super.refresh(motion);
    this.input.placeholder = tr("Заметка или [[ссылка#раздел]]", "Note or [[Note#Heading]]"); this.input.setAttribute("aria-label", tr("Поиск Markdown-заметки или внутренняя ссылка", "Search Markdown notes or paste an internal link"));
    this.list.setAttribute("aria-label", tr("Markdown-заметки", "Markdown notes")); this.hint.hidden = !this.hint.textContent;
  }
  renderAssigned() {
    const show = this.mode === "review";
    this.assigned.hidden = !show;
    if (this.targetButton) this.targetButton.textContent = this.target?.linkText || "";
    const height = show ? 76 : 0, target = parseFloat(this.assignedViewport.style.height) || 0;
    if (height === target && !this.view.motionQuery?.matches) return;
    const previous = this.animations.has(this.assignedViewport) ? this.assignedViewport.getBoundingClientRect().height : target;
    this.stopAnimation(this.assignedViewport);
    this.assignedViewport.style.height = `${height}px`;
    if (this.positioned && height !== previous) this.animate(this.assignedViewport, [{ height: `${previous}px` }, { height: `${height}px` }], undefined,
      { duration: 250, easing: "cubic-bezier(.4,0,.2,1)" });
  }
  status(message = "", error = false) { this.hint.textContent = message; this.hint.hidden = !message; this.hint.classList.toggle("is-error", error); }
  catalog() {
    if (!this.session) return;
    this.sequence++; this.stopInertia(); this.clearPreview(); this.mode = "catalog"; this.result = null; this.outline = null; this.analysis = null;
    this.files = null; this.visibleFilter = null; this.input.value = this.catalogQuery; this.list.scrollTop = 0;
    this.element.removeAttribute("aria-busy"); this.refresh();
  }
  async choose(value) {
    const session = this.session; if (!session || this.composing) return;
    let target = normalizeTarget(value);
    if (!target && typeof value === "string" && value.trim().startsWith("#") && this.mode === "review" && this.target)
      target = normalizeTarget(this.target.linkText.split("#")[0] + value.trim());
    if (!target) { this.status(tr("Выберите существующую Markdown-заметку", "Choose an existing Markdown note"), true); return; }
    if (this.mode === "catalog") this.catalogQuery = this.input.value;
    const sameSource = this.mode === "review" && this.outline?.target.linkText.split("#")[0] === target.linkText.split("#")[0];
    if (!sameSource) { this.outline = null; this.list.scrollTop = 0; }
    this.clearPreview(); this.stopInertia();
    const sequence = ++this.sequence; this.mode = "review"; this.confirm.disabled = true;
    this.result = null; this.analysis = null; this.target = target;
    this.input.value = ""; this.input.placeholder = tr("#^блок или [[ссылка#раздел]]", "#^block-id or [[Note#Heading]]"); this.input.setAttribute("aria-label", tr("Ссылка на блок или раздел", "Link to a block or heading"));
    this.list.setAttribute("aria-label", tr("Разделы заметки", "Note headings")); this.element.setAttribute("aria-busy", "true");
    this.status(tr("Загрузка…", "Loading…")); this.renderReview();
    try {
      const result = await this.resolver.resolve(target, this.view.file?.path || "");
      if (this.session !== session || sequence !== this.sequence || session.document !== this.view.engine.document) return;
      const currentOwner = this.view.engine.getContentStrokes().find(stroke => stroke.id === session.strokeId); if (!currentOwner) { this.close(); return; }
      session.current = this.view.engine.embeds.forStroke(currentOwner); this.currentSignature = JSON.stringify(session.current);
      this.result = this.outline = result; this.target = result.target; this.analysis = session.current ? null : this.view.engine.reserves.analyze(session.strokeId, { textBounds: node => this.textBounds(node) });
      this.ownerSignature = JSON.stringify(currentOwner);
      this.confirm.disabled = false; this.confirm.textContent = session.current ? tr("Применить замену", "Replace embed") : this.analysis?.count ? tr("Сохранить в резерв и встроить", "Save content and embed") : tr("Встроить", "Embed");
      this.status(this.analysis?.count || this.analysis?.crossingCount ? tr("В резерв: {0} · пересекающих: {1}", "Items to save: {0} · Crossing the frame: {1}", this.analysis.count, this.analysis.crossingCount) : "");
      this.element.removeAttribute("aria-busy"); this.renderReview(); this.showPreview();
    } catch (error) {
      if (this.session === session && sequence === this.sequence) { this.status(error.message, true); this.confirm.disabled = true; this.element.removeAttribute("aria-busy"); }
    }
  }
  textBounds(node) {
    const layer = this.view.renderedNodes.get(node.id)?.nodeLayer, elements = layer?.querySelectorAll?.("text"), boxes = [];
    for (const element of elements || []) { const box = element.getBBox?.(); if (box?.width >= 0 && box.height > 0) boxes.push({ minX: box.x, minY: box.y, maxX: box.x + box.width, maxY: box.y + box.height }); }
    return boxes.length ? boxes : null;
  }
  renderReview() {
    if (!this.session || this.mode !== "review") return;
    const result = this.outline, choices = result ? [
      { key: "__whole", name: tr("Вся заметка", "Entire note"), description: result.path, depth: 0 },
      ...result.headings.map((heading, index) => ({ key: `__heading:${index}`, name: heading.heading, heading,
        description: [...heading.ancestry, tr("Строка {0}", "Line {0}", heading.line + 1)].join(" / "), depth: Math.min(5, heading.level - 1) }))
    ] : [];
    this.byLink = new Map(choices.map(item => [item.key, { ...item, linkText: item.key, file: result.file }]));
    this.filtered = choices.map(item => item.key);
    const selected = this.target?.locator, key = selected?.kind === "file" ? "__whole" : selected?.kind === "heading" ?
      choices.find(item => item.heading?.line === selected.line)?.key : null;
    this.selection = key ? [{ linkText: key, tag: key, count: 1, total: 1 }] : [];
    this.renderAssigned(); this.renderRows();
  }
  showPreview() {
    if (!this.session || !this.result || this.previewOff) return;
    const owner = this.view.engine.getContentStrokes().find(stroke => stroke.id === this.session.strokeId), polygon = rectanglePolygon(owner); if (!polygon) return;
    const existing = this.session.current, embed = existing ? { ...existing, id: "markdown-draft", target: this.target } : {
      id: "markdown-draft", ownerStrokeIds: [owner.id], target: this.target, layout: markdownLayout(polygon) };
    this.view.markdownEmbeds?.setDraft(embed);
    this.previewPaths = [];
    for (const [objects, className] of [[this.analysis?.selected || [], "graphite-reserve-selected"], [this.analysis?.crossing || [], "graphite-reserve-crossing"]])
      for (const object of objects) {
        const paths = object.kind === "node" ? [this.view.renderedNodes.get(object.value.id)?.nodeLayer] : object.strokes.map(stroke => this.view.strokePaths.get(stroke.id));
        for (const path of paths.filter(Boolean)) { path.classList.add(className); this.previewPaths.push([path, className]); }
      }
  }
  clearPreview() {
    for (const [path, className] of this.previewPaths || []) path.classList.remove(className); this.previewPaths = [];
    this.view.markdownEmbeds?.setDraft(null);
  }
  sourceChanged() { if (this.session && this.mode === "review") { this.confirm.disabled = true; void this.choose(this.target || this.session.current?.target); } }
  async commit() {
    const session = this.session, result = this.result, sequence = this.sequence;
    if (!session || !result || this.confirm.disabled || session.alternativeScope && !session.alternativeScope.allows("markdown-embed")) return;
    this.confirm.disabled = true;
    try {
      const latest = await this.resolver.resolve(this.target, this.view.file?.path || "");
      if (session !== this.session || sequence !== this.sequence || session.document !== this.view.engine.document) return;
      if(session.alternativeScope && !session.alternativeScope.allows("markdown-embed"))return;
      if (latest.sourceText !== result.sourceText || latest.renderText !== result.renderText || JSON.stringify(latest.headings) !== JSON.stringify(result.headings)) { await this.choose(this.target); this.status(tr("Источник изменился · проверьте предпросмотр", "The source changed. Check the preview again."), true); return; }
      const owner = this.view.engine.getContentStrokes().find(stroke => stroke.id === session.strokeId);
      if (!owner || JSON.stringify(owner) !== this.ownerSignature || JSON.stringify(this.view.engine.embeds.forStroke(owner)) !== this.currentSignature) { await this.choose(this.target); this.status(tr("Рамка изменилась · проверьте выбор", "The frame changed. Check your selection."), true); return; }
      if (this.analysis && !this.view.engine.reserves.valid(this.analysis)) { await this.choose(this.target); this.status(tr("Содержимое изменилось · проверьте перенос", "The contents changed. Check what will be saved."), true); return; }
      const same = session.current && JSON.stringify(session.current.target) === JSON.stringify(this.target);
      this.view.cancelPreviewWork(); const changed = !same && this.view.engine.embeds.attach(session.strokeId, this.target, { analysis: this.analysis });
      if (!same && !changed) { this.status(tr("Рамка изменилась · повторите выбор", "The frame changed. Select it again."), true); this.confirm.disabled = false; return; }
      const parent = session.parent; this.close(false);
      this.recent = [result.path, ...this.recent.filter(path => path !== result.path)].slice(0, 6);
      if (changed) { this.view.renderAll(); this.view.markDirty(); void this.view.saveNow(); }
      if (parent && parent === this.view.flashcards?.menu?.element) this.view.flashcards.refreshMenuActions();
      else this.view.alternativeMenu?.refreshLabels();
    } catch (error) { if (this.session === session) { this.status(error.message, true); this.confirm.disabled = false; } }
  }
  apply(value) { if (!this.session || this.composing) return false; void this.choose(value); return true; }
  toggle(value) {
    const item = this.byLink?.get(value); if (!item) return;
    if (this.mode === "catalog") { if (item.folder) this.toggleFolder(value); else void this.choose(item.linkText); return; }
    const linkText = this.view.app.metadataCache.fileToLinktext(this.outline.file, this.view.file?.path || "", true), heading = item.heading;
    void this.choose({ linkText: linkText + (heading ? `#${heading.heading}` : ""), locator: heading?.locator || { kind: "file" } });
  }
  removeTag(value) {
    if (value === "__close") { this.close(); return; }
    if (value === "__commit") { void this.commit(); return; }
    if (value === "__preview") { this.previewOff = !this.previewOff; this.previewButton.textContent = this.previewOff ? tr("После", "After") : tr("До / После", "Before / After"); this.clearPreview(); if (!this.previewOff) this.showPreview(); return; }
    if (value === "__catalog" || value === "__back" && this.mode === "review") { this.catalog(); return; }
    if (value === "__back") this.close(false);
  }
  handlePointer(event) { if (this.session && event.type === "pointerdown") this.lastPointerAt = this.win.performance.now(); return super.handlePointer(event); }
  keyDown(event) {
    if (this.session && (event.isComposing || this.composing)) return true;
    if (this.session && require('../input/key-bindings').lowerKey(event,this.view.input) &&
      !event.target?.isContentEditable && !/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")) return false;
    if (this.session && event.code === "Enter" && event.target === this.input && this.mode === "review" && !event.isComposing && !this.composing) {
      event.preventDefault(); event.stopPropagation(); this.chooseSubtarget(); return true;
    }
    return super.keyDown(event);
  }
  chooseSubtarget() {
    const value = this.input.value.trim(); if (value) void this.choose(value);
  }
  close(closeParent = true) {
    const parent = this.session?.parent;
    this.sequence++; this.clearPreview(); this.result = this.outline = null; this.analysis = null; this.target = null; this.previewOff = false;
    super.close(closeParent);
    this.targetButton = this.previewButton = this.confirm = this.actions = null;
    if (closeParent && parent && parent === this.view.flashcards?.menu?.element) this.view.flashcards.closeMenu();
  }
}
module.exports = { MarkdownEmbedPicker };
