const { PenPanel } = require("../pen-panel");
const { strokePathData } = require("../stroke-path");
const { visualInk } = require("../../engine/stroke-selection");
const { bounds } = require("../../engine/flashcard-geometry");
const { resolvesStroke } = require("../../engine/stroke-identity");
const { isComment, commentColor, COMMENT_OPACITY } = require("../../engine/comment-ink");
const { themeCSS } = require("../colors/theme-palette");
let serial = 0;

class ContentReservePanel extends PenPanel {
  open({ strokeId, reserveId, parent } = {}) {
    this.view.embedPicker?.close(false); this.view.filePicker?.close(false); this.view.tagPicker?.close(false); this.view.colorPicker?.close(false);
    const session = this.create(parent, strokeId ? "Резервы рамки" : "Резервы рисунка"); session.strokeId = strokeId;
    this.list = this.node("div", "graphite-pen-list"); this.list.setAttribute("data-pen-scroll", "true");
    this.footer = this.node("div", "graphite-pen-footer"); this.status = this.node("div", "graphite-pen-hint", "Резервы сохраняются внутри файла рисунка", this.footer); this.status.setAttribute("aria-live", "polite");
    this.renderList(); this.position(); this.element.focus({ preventScroll: true });
    if (reserveId) this.select(reserveId); return true;
  }
  renderList() {
    if (!this.session) return; this.clearPreview(); this.selected = null; this.list.replaceChildren();
    this.footer.replaceChildren(); this.status = this.node("div", "graphite-pen-hint", "Резервы сохраняются внутри файла рисунка", this.footer); this.status.setAttribute("aria-live", "polite");
    const owner = this.view.engine.getContentStrokes().find(stroke => stroke.id === this.session.strokeId);
    const reserves = this.view.engine.reserves.all.filter(reserve => !owner || reserve.ownerStrokeIds.some(id => resolvesStroke(owner, new Set([id]))));
    for (const reserve of reserves) this.button(`${this.view.engine.reserves.count(reserve)} объектов · ${new Date(reserve.createdAt).toLocaleString()}`, `select:${reserve.id}`, this.list);
    if (!reserves.length) this.node("p", "graphite-pen-hint", "Резервов пока нет", this.list);
  }
  select(id, mode = "replace") {
    const preview = this.view.engine.reserves.preview(id, { mode }); if (!preview || !this.session) return;
    this.clearPreview(); this.selected = { id, mode }; this.list.replaceChildren(); this.button("← К резервам", "list", this.list);
    this.node("strong", "graphite-pen-header", `${this.view.engine.reserves.count(preview.reserve)} объектов`, this.list);
    const modes = this.node("div", "graphite-reserve-modes", null, this.list); modes.setAttribute("role", "group"); modes.setAttribute("aria-label", "Куда вернуть");
    this.node("strong", "graphite-pen-header", "Куда вернуть", modes);
    for (const [value, label] of [["replace", "Вместо встраивания"], ["beside", "Рядом с рамкой"]]) this.button(label, value, modes).setAttribute("aria-pressed", String(mode === value));
    this.node("p", "graphite-pen-hint", `Пересечения с новыми объектами: ${preview.collisions.length}. Новые штрихи сохранятся.`, this.list);
    this.footer.replaceChildren(); this.status = this.node("div", "graphite-pen-hint", null, this.footer); this.status.setAttribute("aria-live", "polite");
    this.button("Восстановить", "restore", this.footer, "mod-cta"); this.button("Удалить резерв…", "delete", this.footer, "mod-warning");
    this.status.textContent = "Предпросмотр на холсте · Esc — отмена";
    this.drawPreview(preview);
  }
  drawPreview(preview) {
    const doc = this.doc, create = (tag, attrs) => { const element = doc.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, String(value)); return element; };
    const layer = this.previewLayer = create("g", { class: "graphite-reserve-preview", "pointer-events": "none", "aria-hidden": "true" });
    this.view.toolGroup.parentNode.insertBefore(layer, this.view.toolGroup);
    const maskId = `graphite-reserve-preview-${++serial}`, mask = create("mask", { id: maskId, maskUnits: "userSpaceOnUse", x: -1000000, y: -1000000, width: 2000000, height: 2000000 });
    mask.appendChild(create("rect", { x:-1000000,y:-1000000,width:2000000,height:2000000,fill:"white" }));
    // Reserved answers must remain concealed even in a restoration preview.
    const hidden = this.view.engine.document.flashcards.filter(card => preview.wetStrokes.concat(preview.nodes.flatMap(node => node.strokes)).some(stroke => resolvesStroke(stroke, new Set(card.ownerStrokeIds))));
    const { rectanglePolygon } = require("../../engine/flashcard-geometry");
    const polygons = hidden.map(card => rectanglePolygon(preview.wetStrokes.concat(preview.nodes.flatMap(node => node.strokes)).find(stroke => resolvesStroke(stroke, new Set(card.ownerStrokeIds))))).filter(Boolean);
    polygons.push(...(this.view.flashcards?.concealedPolygons() || []));
    for (const polygon of polygons) mask.appendChild(create("polygon", { points: polygon.map(p=>`${p.x},${p.y}`).join(" "), fill:"black" }));
    const defs = create("defs", {}); defs.appendChild(mask); layer.appendChild(defs);
    const ink = create("g", { mask: `url(#${maskId})` }); layer.appendChild(ink);
    for (const stroke of preview.wetStrokes.concat(preview.nodes.flatMap(node => node.strokes))) {
      if (this.view.isStrokeVisible?.(stroke) === false) continue;
      ink.appendChild(create("path", { d: strokePathData(visualInk(stroke).points), fill:"none",stroke:isComment(stroke) ? themeCSS(this.view.contentEl, commentColor(stroke)) : "var(--graphite-accent, #8ec07c)","stroke-width":this.view.engine.widths.width(stroke),opacity:isComment(stroke) ? COMMENT_OPACITY : .8 }));
    }
    layer.appendChild(create("polygon", { points:preview.polygon.map(p=>`${p.x},${p.y}`).join(" "),fill:"none",stroke:"var(--graphite-accent, #8ec07c)","stroke-dasharray":"6 4" }));
    const box = bounds(preview.polygon); this.view.strokeLinks?.navigation.reserve(box);
  }
  clearPreview() { this.previewLayer?.remove(); this.previewLayer = null; }
  action(action) {
    if (action === "back" || action === "close") { this.close(action === "close"); return; }
    if (action === "list") { this.renderList(); return; }
    if (action?.startsWith("select:")) { this.select(action.slice(7)); return; }
    const selected = this.selected; if (!selected || this.session?.document !== this.view.engine.document) return;
    if (action === "replace" || action === "beside") { this.select(selected.id, action); return; }
    if (action === "delete") { this.list.replaceChildren(); this.footer.replaceChildren(); this.node("p", "graphite-pen-hint", "Удалить этот резерв из рисунка?", this.list); this.button("Удалить резерв", "confirm-delete", this.footer, "mod-warning"); this.button("Отмена", selected.mode, this.footer); return; }
    if (action === "restore" || action === "confirm-delete") {
      this.view.cancelPreviewWork(); const changed = action === "restore" ? this.view.engine.reserves.restore(selected.id, {mode:selected.mode}) : this.view.engine.reserves.delete(selected.id);
      if (changed) { this.close(); this.view.renderAll(); this.view.markDirty(); void this.view.saveNow();
        this.view.flashcards?.refreshMenuActions();
      } else this.status.textContent = "Резерв изменился или его идентификаторы уже заняты · обновите выбор";
    }
  }
  close(closeParent = false) { this.clearPreview(); this.selected = null; super.close(closeParent); }
}
module.exports = { ContentReservePanel };
