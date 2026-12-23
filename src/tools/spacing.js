const { tr } = require("../../engine/i18n");
const { SpacingGuides } = require("./spacing-guides");

const SPACING_TOOL = Object.freeze({ id: "spacing", get title() { return tr("Раздвинуть", "Split Tool"); }, icon: "between-horizontal-start",
  get hint() { return tr("Коснитесь границы и потяните в любую сторону · отпускание применяет сдвиг и возвращает письмо", "Touch the dividing line and drag in any direction · Release to apply and go back to writing"); } });
const DEAD_ZONE_PX = 6, AXIS_HYSTERESIS_PX = 16;
const AXIS_MEMORY_PX = 64, AXIS_MEMORY_BIAS = 0.75;

function spacingAxis(gesture, x, y) {
  const motion = gesture.axisMotion, dx = x - motion.x, dy = y - motion.y, length = Math.hypot(dx, dy);
  if (length) {
    // Remember screen-space travel, not event count or time. Returning along the
    // same axis reinforces it; deliberate transverse travel releases the hold.
    const decay = Math.exp(-length / AXIS_MEMORY_PX), alignment = (dx * dx - dy * dy) / (length * length);
    motion.bias = motion.bias * decay + AXIS_MEMORY_PX * alignment * (1 - decay);
  }
  motion.x = x; motion.y = y;
  const axis = gesture.axis || (Math.abs(x) >= Math.abs(y) ? "x" : "y");
  const current = Math.abs(axis === "x" ? x : y), other = Math.abs(axis === "x" ? y : x);
  const confidence = axis === "x" ? motion.bias : -motion.bias;
  const margin = AXIS_HYSTERESIS_PX + Math.max(0, confidence) * AXIS_MEMORY_BIAS;
  return other > current + margin ? axis === "x" ? "y" : "x" : axis;
}

class SpacingTool {
  constructor(host) {
    this.host = host; this.view = host.view; this.defersDocumentWork = true;
  }

  pointerDown(event) {
    if (event.button !== 0 || !event.isPrimary) return false;
    if (this.host.gesture) return true;
    event.preventDefault(); this.view.resetLowerTaps(); this.view.pauseRecognition();
    // Recognized text is pinned by NodeViewport. The transform preview mounts
    // the chosen owners, even when the spacing side extends beyond the pane.
    if (!this.view.nodeViewport && this.view.engine.getNodes().some(node => !this.view.renderedNodes.has(node.id))) this.view.renderAll();
    const start = this.view.getPoint(event);
    const session = this.view.engine.tools.beginSpacing(start, { boundsForNode: node => this.textBounds(node) });
    this.host.gesture = { pointerId:event.pointerId, start, session, axis:null, axisMotion:{ x:0, y:0, bias:0 } };
    try { this.view.svg.setPointerCapture(event.pointerId); }
    catch (error) { this.cancelGesture(); console.error("Graphite: spacing pointer capture failed", error); }
    this.render(); return true;
  }

  textBounds(node) {
    if (node.renderMode !== "text" || !node.recognizedText) return null;
    const layer = this.view.renderedNodes.get(node.id)?.nodeLayer, box = layer?.getBBox?.();
    return box && [box.x, box.y, box.width, box.height].every(Number.isFinite)
      ? { minX:box.x, minY:box.y, maxX:box.x + box.width, maxY:box.y + box.height } : node.bbox;
  }

  pointerMove(event) {
    const gesture = this.host.gesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return true;
    event.preventDefault();
    const rect = this.view.svg.getBoundingClientRect();
    for (const sample of [...(event.getCoalescedEvents?.() || []), event]) {
      const point = this.view.getPoint(sample, rect), dx = point.x - gesture.start.x, dy = point.y - gesture.start.y;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
      const x = Math.abs(dx) * this.view.zoom, y = Math.abs(dy) * this.view.zoom;
      if (!gesture.direction && Math.max(x, y) <= DEAD_ZONE_PX) continue;
      gesture.axis = spacingAxis(gesture, dx * this.view.zoom, dy * this.view.zoom);
      if (x === 0 && y === 0) {
        gesture.pending = { direction:gesture.direction, distance:0 }; continue;
      }
      const component = gesture.axis === "x" ? dx : dy;
      const direction = component === 0 ? gesture.direction : gesture.axis === "x" ? component > 0 ? "right" : "left" : component > 0 ? "down" : "up";
      gesture.direction = direction;
      gesture.pending = { direction, distance:Math.abs(component) };
    }
    if (this.host.frame === null) this.host.frame = this.host.requestFrame(() => { this.host.frame = null; this.flush(); });
    return true;
  }

  flush(render = true) {
    const gesture = this.host.gesture;
    if (!gesture?.pending) return;
    gesture.session.update(gesture.pending);
    gesture.pending = null;
    if (render) this.render();
  }

  pointerUp(event) {
    const gesture = this.host.gesture;
    if (!gesture || gesture.pointerId !== event.pointerId) return true;
    if (event.type === "pointerout") return true;
    if (event.type !== "pointerup") { this.cancelGesture(); return true; }
    event.preventDefault(); this.pointerMove(event);
    const camera = this.view.flashcards?.layout?.(), height = this.view.surfaceHeight;
    if (this.host.frame !== null) this.host.cancelFrame(this.host.frame);
    // Apply the final packet even if it switches sides. A transient preview
    // here would be torn down before the browser could paint it.
    this.host.frame = null; this.flush(false);
    let changed = false;
    try { changed = gesture.session.commit(); }
    catch (error) { gesture.session.cancel(); console.error("Graphite: spacing failed", error); }
    finally {
      this.host.clearTransformPreview({ rerender: changed, camera }); this.host.gesture = null; this.host.release(gesture.pointerId);
    }
    this.host.deactivate();
    if (changed) {
      this.view.adjustHeightToContent();
      this.view.renderAll(null, height === this.view.surfaceHeight ? camera : null);
      this.view.markDirty(); this.view.saveNow();
    }
    this.host.resumeRecognition(); return true;
  }

  cancelGesture({ releasePointer = true } = {}) {
    if (this.host.frame !== null) this.host.cancelFrame(this.host.frame);
    this.host.frame = null;
    const gesture = this.host.gesture; this.host.gesture = null;
    gesture?.session.cancel(); this.host.clearTransformPreview();
    if (gesture && releasePointer) this.host.release(gesture.pointerId);
    this.render(); this.host.resumeRecognition();
  }

  render() {
    const layer = this.view.toolGroup;
    if (!layer) return;
    const gesture = this.host.gesture;
    if (!gesture) {
      this.guides?.destroy(); this.guides = null;
      while (layer.firstChild) layer.removeChild(layer.firstChild);
      return;
    }
    const { start, session } = gesture;
    if (!this.guides) this.guides = new SpacingGuides(this.host, start);
    this.guides.update(session);
    if (session.direction) {
      this.host.renderTransformPreview(session);
      this.view.foundersLayer?.preview(session);
    }
  }

  destroy() { this.cancelGesture(); }
}

module.exports = { SpacingTool, SPACING_TOOL, DEAD_ZONE_PX, AXIS_HYSTERESIS_PX };
