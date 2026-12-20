const { tr, locale } = require("../../engine/i18n");
const { PenPanel } = require("../pen-panel");
const { bounds } = require("../../engine/flashcard-geometry");
const { resolvesStroke } = require("../../engine/stroke-identity");
const { areaStrokes, previewCardPolygons } = require("../preview-cards");
const { previewStroke, previewInkBounds, mergeBounds, highlightCoverage, renderHighlightCoverage,
  concealmentMask, highlightFilter } = require("../preview-ink");

class ContentReservePanel extends PenPanel {
  open({ strokeId, reserveId, parent } = {}) {
    this.view.embedPicker?.close(false); this.view.filePicker?.close(false); this.view.tagPicker?.close(false); this.view.colorPicker?.close(false);
    const session = this.create(parent, strokeId ? tr("Резервы рамки", "Saved frame content") : tr("Резервы рисунка", "Saved drawing content")); session.strokeId = strokeId;
    this.list = this.node("div", "graphite-pen-list"); this.list.setAttribute("data-pen-scroll", "true");
    this.footer = this.node("div", "graphite-pen-footer"); this.status = this.node("div", "graphite-pen-hint", tr("Резервы сохраняются внутри файла рисунка", "Graphite keeps this content inside the drawing file."), this.footer); this.status.setAttribute("aria-live", "polite");
    this.renderList(); this.position(); this.element.focus({ preventScroll: true });
    if (reserveId) this.select(reserveId); return true;
  }
  renderList() {
    if (!this.session) return; this.clearPreview(); this.selected = null; this.list.replaceChildren();
    this.footer.replaceChildren(); this.status = this.node("div", "graphite-pen-hint", tr("Резервы сохраняются внутри файла рисунка", "Graphite keeps this content inside the drawing file."), this.footer); this.status.setAttribute("aria-live", "polite");
    const owner = this.view.engine.getContentStrokes().find(stroke => stroke.id === this.session.strokeId);
    const reserves = this.view.engine.reserves.all.filter(reserve => !owner || reserve.ownerStrokeIds.some(id => resolvesStroke(owner, new Set([id]))));
    for (const reserve of reserves) this.button(tr("{0} объектов · {1}", "{0} {0:item|items} · {1}", this.view.engine.reserves.count(reserve), new Date(reserve.createdAt).toLocaleString(locale())), `select:${reserve.id}`, this.list);
    if (!reserves.length) this.node("p", "graphite-pen-hint", tr("Резервов пока нет", "Nothing saved here yet"), this.list);
  }
  select(id, mode = "replace") {
    const preview = this.view.engine.reserves.preview(id, { mode }); if (!preview || !this.session) return;
    this.clearPreview(); this.selected = { id, mode }; this.list.replaceChildren(); this.button(tr("← К резервам", "← Back to saved content"), "list", this.list);
    this.node("strong", "graphite-pen-header", tr("{0} объектов", "{0} {0:item|items}", this.view.engine.reserves.count(preview.reserve)), this.list);
    const modes = this.node("div", "graphite-reserve-modes", null, this.list); modes.setAttribute("role", "group"); modes.setAttribute("aria-label", tr("Куда вернуть", "Restore content"));
    this.node("strong", "graphite-pen-header", tr("Куда вернуть", "Restore content"), modes);
    for (const [value, label] of [["replace", tr("Вместо встраивания", "In place of the embed")], ["beside", tr("Рядом с рамкой", "Next to the frame")]]) this.button(label, value, modes).setAttribute("aria-pressed", String(mode === value));
    this.node("p", "graphite-pen-hint", tr("Пересечения с новыми объектами: {0}. Новые штрихи сохранятся.", "Overlaps with new items: {0}. Your new strokes will stay in place.", preview.collisions.length), this.list);
    this.footer.replaceChildren(); this.status = this.node("div", "graphite-pen-hint", null, this.footer); this.status.setAttribute("aria-live", "polite");
    this.button(tr("Восстановить", "Restore"), "restore", this.footer, "mod-cta"); this.button(tr("Удалить резерв…", "Delete saved content…"), "delete", this.footer, "mod-warning");
    this.status.textContent = tr("Предпросмотр на холсте · Esc — отмена", "Preview on canvas · Esc to cancel");
    this.drawPreview(preview);
  }
  drawPreview(preview) {
    const strokes = areaStrokes(preview);
    let polygons;
    try {
      polygons = previewCardPolygons(this.view.engine.document, preview.reserve, strokes);
      polygons.push(...(this.view.flashcards?.concealedPolygons() || []));
    } catch {
      if (this.status) this.status.textContent = tr("Предпросмотр недоступен", "Preview unavailable");
      return;
    }
    const doc = this.doc, create = (tag, attrs = {}) => { const element = doc.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value)); return element; };
    const layer = this.previewLayer = create("g", { class: "graphite-reserve-preview", "pointer-events": "none", "aria-hidden": "true" });
    this.view.toolGroup.parentNode.insertBefore(layer, this.view.toolGroup);
    const mask = concealmentMask(layer, polygons, create);
    if (!mask) layer.appendChild(create("defs"));
    const ink = create("g", mask ? { mask } : {}); layer.appendChild(ink);
    const inkBounds = [];
    for (const stroke of strokes) {
      if (this.view.isStrokeVisible?.(stroke) === false) continue;
      const width = this.view.engine.widths.width(stroke), box = previewInkBounds(stroke, width, polygons);
      if (!box) continue;
      inkBounds.push(box);
      ink.appendChild(create("path", previewStroke(stroke, width, this.view.contentEl, {
        tagged: this.view.engine.tags?.tags(stroke).length > 0,
        linked: this.view.engine.links?.all.concat(this.view.engine.files?.all || [],this.view.engine.document.webLinks || []).some(group => resolvesStroke(stroke, new Set(group.sourceStrokeIds)))
      })));
    }
    const marks = this.view.engine.document.highlights || [], fragments = new Set((preview.highlights || []).flatMap(item => item.fragments.map(fragment => fragment.id)));
    const visibility = { isStrokeVisible: stroke => this.view.isStrokeVisible?.(stroke) !== false, requireOwner: true };
    const semanticFilter = highlightFilter(strokes, visibility);
    const activeOwners = highlightFilter(this.view.engine.getContentStrokes(), visibility);
    const activeFilter = this.view.isHighlightFragmentVisible?.bind(this.view) || this.view.engine.highlightVisibilityFilter;
    const reserved = fragment => fragment.placement.kind === "reserve" && fragment.placement.reserveId === preview.reserve.id;
    const restoredCoverage = highlightCoverage(marks, { reserveId: preview.reserve.id, fragmentIds: fragments, transform: preview.transform,
      concealed: polygons, isFragmentVisible: semanticFilter });
    // Saved active marks and restoring reserve pieces share ONE opacity pass.
    // A second translucent path over the active layer would darken intersections.
    const original = this.view.highlightRenderer?.composite || this.view.highlightRenderer?.path;
    const coverage = highlightCoverage(marks, { includeReserves: true, fragmentIds: fragments, transform: preview.transform, concealed: polygons,
      isFragmentVisible: (fragment, mark) => reserved(fragment) ? semanticFilter(fragment, mark) :
        !!original && fragment.placement.kind === "active" && activeOwners(fragment) && activeFilter?.(fragment, mark) !== false });
    if (coverage.d) {
      const highlightLayer = this.previewHighlights = create("g", { class: "graphite-reserve-highlight-preview", "pointer-events": "none", "aria-hidden": "true" });
      const parent = original?.parentNode || this.view.highlightGroup;
      if (parent) parent.appendChild(highlightLayer);
      else this.view.nodeGroup.parentNode.insertBefore(highlightLayer, this.view.nodeGroup);
      renderHighlightCoverage(highlightLayer, coverage, create);
      if (original) { this.originalHighlights = { path: original, visibility: original.style.visibility }; original.style.visibility = "hidden"; }
    }
    layer.appendChild(create("polygon", { points:preview.polygon.map(p=>`${p.x},${p.y}`).join(" "),fill:"none",stroke:"var(--graphite-accent, #8ec07c)","stroke-dasharray":"6 4" }));
    const box = mergeBounds(bounds(preview.polygon), ...inkBounds, restoredCoverage.bounds); this.view.strokeLinks?.navigation.reserve(box);
  }
  clearPreview() {
    this.previewLayer?.remove(); this.previewLayer = null;
    this.previewHighlights?.remove(); this.previewHighlights = null;
    if (this.originalHighlights) { this.originalHighlights.path.style.visibility = this.originalHighlights.visibility; this.originalHighlights = null; }
  }
  action(action) {
    if (action === "back" || action === "close") { this.close(action === "close"); return; }
    if (action === "list") { this.renderList(); return; }
    if (action?.startsWith("select:")) { this.select(action.slice(7)); return; }
    const selected = this.selected; if (!selected || this.session?.document !== this.view.engine.document) return;
    if (action === "replace" || action === "beside") { this.select(selected.id, action); return; }
    if (action === "delete") { this.list.replaceChildren(); this.footer.replaceChildren(); this.node("p", "graphite-pen-hint", tr("Удалить этот резерв из рисунка?", "Delete this saved content from the drawing?"), this.list); this.button(tr("Удалить резерв", "Delete saved content"), "confirm-delete", this.footer, "mod-warning"); this.button(tr("Отмена", "Cancel"), selected.mode, this.footer); return; }
    if (action === "restore" || action === "confirm-delete") {
      this.view.cancelPreviewWork(); const changed = action === "restore" ? this.view.engine.reserves.restore(selected.id, {mode:selected.mode}) : this.view.engine.reserves.delete(selected.id);
      if (changed) { this.close(); this.view.renderAll(); this.view.markDirty(); void this.view.saveNow();
        this.view.flashcards?.refreshMenuActions();
      } else this.status.textContent = tr("Резерв изменился или его идентификаторы уже заняты · обновите выбор", "The saved content changed or its IDs are already in use. Select it again.");
    }
  }
  close(closeParent = false) { this.clearPreview(); this.selected = null; super.close(closeParent); }
}
module.exports = { ContentReservePanel };
