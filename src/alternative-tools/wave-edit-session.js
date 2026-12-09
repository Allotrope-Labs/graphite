const { waveTargets } = require("../../engine/alternative-targets");
const { strokeIdentityIds, resolvesStroke } = require("../../engine/stroke-identity");
const { baseStrokeWidth } = require("../../engine/ink-style");

// Shared by the wave popover and semantic re-editing. The document never contains
// preview values, and consuming a gesture does not invalidate the frozen scope.
class WaveEditSession {
  static fromWave(view, shape) {
    const source = view.engine.getContentStrokes().find(stroke => stroke.id === shape?.id);
    if (!source) return null;
    const visible = view.engine.links.visibleStrokes(), strokes = require("../comments/visibility").selectableInk(view, visible);
    const targets = waveTargets(source, { strokes, cellSize: view.engine.document.cellSize });
    return targets.length ? new WaveEditSession(view, targets.flatMap(strokeIdentityIds), { waveId: source.id, anchor: source.bbox }) : null;
  }
  constructor(view, ids, { waveId, anchor } = {}) {
    this.view = view; this.document = view.engine.document; this.sourceIds = [...new Set(ids)]; this.selected = new Set(this.sourceIds);
    this.waveId = waveId; this.anchor = anchor; this.preview = null; this.closed = false;
    this.members = view.engine.widths.resolve(this.sourceIds).map(stroke => ({ id: stroke.id, points: stroke.points, symbol: stroke.symbol, arrow: stroke.arrow }));
    view.widthSession?.close(false);
    view.widthSession = this; view.engine.editingInkIds = this.sourceIds;
    view.cancelPreviewWork(); view.cancelTimer();
    view.strokeLinks?.clearPending(); view.strokeLinks?.hideHover();
  }
  get valid() {
    if (this.closed || this.view.engine.document !== this.document) return false;
    const targets = this.targets;
    return targets.length > 0 && targets.length === this.members.length && targets.every(stroke => this.members.some(member =>
      member.id === stroke.id && member.points === stroke.points && member.symbol === stroke.symbol && member.arrow === stroke.arrow));
  }
  get targets() { return this.view.engine.widths.resolve(this.sourceIds); }
  state() { return this.view.engine.widths.selection(this.sourceIds); }
  width(stroke) {
    return this.preview !== null && resolvesStroke(stroke, this.selected) ? baseStrokeWidth(stroke) * (1 + this.preview / 100) : this.view.engine.widths.width(stroke);
  }
  update(increase) {
    if (!this.valid) return false;
    this.preview = increase; this.view.refreshStrokeWidths?.(this.targets); return true;
  }
  cancel() { this.preview = null; this.view.refreshStrokeWidths?.(this.targets); }
  commit(increase) {
    if (!this.valid) { this.cancel(); return false; }
    const fade = this.view.captureStrokeFade(this.waveId);
    this.preview = null;
    const changed = this.view.engine.widths.set(this.sourceIds, increase, { consumeStrokeId: this.waveId });
    if (changed) {
      this.waveId = null; this.didCommit?.(); this.view.renderAll(); this.view.playStrokeFade(fade); this.view.markDirty(); this.view.saveNow();
    } else this.view.refreshStrokeWidths?.(this.targets);
    return changed;
  }
  close(resume = true) {
    if (this.closed) return;
    this.closed = true; this.cancel();
    if (this.view.widthSession === this) { this.view.widthSession = null; this.view.engine.editingInkIds = []; }
    if (this.view.ready && this.view.engine.document === this.document && this.view.engine.getNodes().some(node => node.renderMode === "text")) this.view.renderAll();
    if (resume && this.view.ready && !this.view.drawing && (this.view.dirty || this.view.engine.getWetStrokes().length)) this.view.startTimer();
  }
}

module.exports = { WaveEditSession };
