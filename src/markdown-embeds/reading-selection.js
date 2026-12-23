const HOLD_MS = 450, DRIFT_PX = 5, EDGE_PX = 36, SPEED_PX_MS = .8;

// Keep a real browser Selection even in Electron's SVG foreignObject, where
// native pen/touch selection and captured mouse dragging are unreliable.
class ReadingSelection {
  constructor(renderer) {
    this.renderer = renderer; this.win = renderer.win; this.doc = renderer.doc;
    this.timer = null; this.frame = null; this.pending = null; this.active = null;
  }
  available(item, session, document, signature) {
    const r = this.renderer, v = r.view;
    return !r.closed && !this.doc.hidden && r.reading === session && r.isReading(item) && r.items.get(item.embed.id) === item &&
      v.engine.document === document && r.tapSignature(item) === signature && item.host.getAttribute("aria-hidden") !== "true" &&
      (!v.app?.workspace || require('../active-view').isActive(v));
  }
  cancelHold() {
    if (this.timer !== null) this.win.clearTimeout(this.timer);
    this.timer = null; this.pending = null;
  }
  cancelFrame() {
    if (this.frame !== null) this.win.cancelAnimationFrame(this.frame);
    this.frame = null;
  }
  cancel() { this.cancelHold(); this.cancelFrame(); if (this.active) this.active.cancelled = true; }
  stop() { this.cancel(); this.active = null; }
  clear(item) {
    const selection = this.doc.getSelection?.();
    if (item.host.contains(selection?.anchorNode) || item.host.contains(selection?.focusNode)) selection.removeAllRanges();
  }
  selectedHit(event, item) {
    const selection = this.doc.getSelection?.();
    if (!selection || selection.isCollapsed || !item.host.contains(selection.anchorNode) && !item.host.contains(selection.focusNode)) return false;
    // Use the individual highlight rectangles, not the nearest caret or the
    // range's bounding box: unselected words beside a wrapped line stay outside.
    for (let n = 0; n < selection.rangeCount; n++) {
      if ([...selection.getRangeAt(n).getClientRects()].some(rect => rect.width !== 0 && rect.height !== 0 &&
        event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom)) return true;
    }
    return false;
  }
  textHit(event, item, scope = item.host) {
    // Hit-test the original point, without clamping to the content: a nearby
    // caret must not turn blank space into a text tap.
    const caret = this.doc.caretPositionFromPoint?.(event.clientX, event.clientY), fallback = !caret && this.doc.caretRangeFromPoint?.(event.clientX, event.clientY);
    const node = caret?.offsetNode || fallback?.startContainer, offset = caret?.offset ?? fallback?.startOffset, text = node?.nodeType === 3 && node.data;
    if (!text || !scope.contains(node) || !this.doc.createRange) return null;
    // Point-to-caret APIs also return the nearest text for a press in a blank
    // margin. A hold is armed only over an actual, non-whitespace glyph.
    const range = this.doc.createRange();
    for (const index of [offset, offset - 1]) {
      if (index < 0 || index >= text.length || /\s/u.test(text[index])) continue;
      const start = index > 0 && /[\uDC00-\uDFFF]/.test(text[index]) ? index - 1 : index;
      const end = start + (text.codePointAt(start) > 0xFFFF ? 2 : 1);
      range.setStart(node, start); range.setEnd(node, end);
      if ([...range.getClientRects()].some(rect => event.clientX >= rect.left - 1 && event.clientX <= rect.right + 1 && event.clientY >= rect.top && event.clientY <= rect.bottom)) {
        return { node, offset: start };
      }
    }
    return null;
  }
  textAt(event, item) {
    if (event.target.closest?.("input, button, select, textarea, [contenteditable], img, video, audio")) return null;
    const caret = this.textHit(event, item, item.content); if (!caret) return null;
    const text = caret.node.data;
    this.words ||= typeof Intl.Segmenter === "function" && new Intl.Segmenter(undefined, { granularity: "word" });
    const segments = this.words ? this.words.segment(text) : [...text.matchAll(/[\p{L}\p{N}\p{M}_]+|[^\s]/gu)].map(match => ({ index: match.index, segment: match[0] }));
    for (const segment of segments) if (caret.offset >= segment.index && caret.offset < segment.index + segment.segment.length) {
      return { start: { node: caret.node, offset: segment.index }, end: { node: caret.node, offset: segment.index + segment.segment.length } };
    }
    return null;
  }
  arm(press, event, item) {
    this.cancelHold();
    if (press.invalid || press.blocked || press.outside || press.bar || event.button !== 0) return;
    const word = this.textAt(event, item); if (!word) return;
    const session = this.renderer.reading;
    this.pending = press;
    this.timer = this.win.setTimeout(() => {
      this.timer = null;
      if (this.pending !== press) return;
      this.pending = null;
      if (this.renderer.pointerContact !== press || press.invalid || press.drift > DRIFT_PX ||
        !this.available(item, session, press.document, press.signature) || !item.content.contains(word.start.node)) return;
      this.begin({ pointerId: press.id, clientX: press.lastX, clientY: press.lastY }, item, word, press.capture);
    }, HOLD_MS);
  }
  begin(event, item, word = null, capture = item.host) {
    const r = this.renderer, caret = word?.start || r.caretAt(event, item);
    r.focusReading(item);
    this.stop(); r.scroll.stop(); r.pointerContact = null; r.lastTap = null;
    r.nativePointer = event.pointerId; r.nativeSelection = caret; r.nativeCapture = capture;
    this.active = { item, session: r.reading, document: r.view.engine.document, signature: r.tapSignature(item), word,
      origin: { x: event.clientX, y: event.clientY }, point: { clientX: event.clientX, clientY: event.clientY },
      targets: caret ? r.scrollTargets(caret.node.parentElement || caret.node.parentNode, item) : [item.content], dragged: false };
    item.host.classList.remove("is-scrolling"); item.host.classList.add("is-selecting");
    r.clickGuard = { id: item.embed.id, at: this.win.performance.now() };
    if (caret) this.set(caret, word?.end || caret);
    try { capture.setPointerCapture(event.pointerId); } catch { this.cancel(); }
  }
  set(anchor, focus) { this.doc.getSelection?.()?.setBaseAndExtent?.(anchor.node, anchor.offset, focus.node, focus.offset); }
  compare(a, b) {
    if (a.node === b.node) return a.offset - b.offset;
    return a.node.compareDocumentPosition(b.node) & 4 ? -1 : 1;
  }
  resolve() {
    const a = this.active, r = this.renderer, anchor = r.nativeSelection;
    if (!a || a.cancelled || !anchor || !a.item.content.contains(anchor.node)) return false;
    const caret = r.caretAt(a.point, a.item); if (!caret) return false;
    if (a.word) {
      if (this.compare(caret, a.word.start) < 0) this.set(a.word.end, caret);
      else if (this.compare(caret, a.word.end) > 0) this.set(a.word.start, caret);
      else this.set(a.word.start, a.word.end);
    } else this.set(anchor, caret);
    a.targets = r.scrollTargets(caret.node.parentElement || caret.node.parentNode, a.item);
    return true;
  }
  update(event, { animate = true } = {}) {
    const a = this.active; if (!a || a.cancelled) return;
    if ((event.buttons & 34) || !this.available(a.item, a.session, a.document, a.signature)) { this.cancel(); return; }
    a.point = { clientX: event.clientX, clientY: event.clientY };
    a.dragged ||= [...(event.getCoalescedEvents?.() || []), event].some(point => Math.hypot(point.clientX - a.origin.x, point.clientY - a.origin.y) > DRIFT_PX);
    this.resolve();
    if (animate) this.schedule();
  }
  rect(element) {
    const a = this.active, scale = this.renderer.view.zoom * a.item.textBox.scale, rect = element.getBoundingClientRect();
    const left = rect.left + (element.clientLeft || 0) * scale, top = rect.top + (element.clientTop || 0) * scale;
    return { left, top, right: Math.min(rect.right, left + element.clientWidth * scale), bottom: Math.min(rect.bottom, top + element.clientHeight * scale) };
  }
  velocity(point, start, end) {
    if (!(end > start)) return 0;
    const zone = Math.min(EDGE_PX, (end - start) / 4), speed = this.renderer.scroll.canAnimate() ? SPEED_PX_MS : .35;
    if (point < start + zone) return -speed * Math.min(1, (start + zone - point) / zone);
    if (point > end - zone) return speed * Math.min(1, (point - end + zone) / zone);
    return 0;
  }
  edges() {
    const a = this.active, root = this.rect(a.item.content), canvas = this.renderer.readingBounds(), result = {};
    for (const [axis, point, start, end, total, size, overflow] of [
      ["x", a.point.clientX, "left", "right", "scrollWidth", "clientWidth", "overflowX"],
      ["y", a.point.clientY, "top", "bottom", "scrollHeight", "clientHeight", "overflowY"]]) {
      for (let i = 0; i < a.targets.length; i++) {
        const target = a.targets[i];
        if (!a.item.content.contains(target) || !(target[total] > target[size]) ||
          target !== a.item.content && !/auto|scroll/.test(this.win.getComputedStyle(target)[overflow])) continue;
        const rect = this.rect(target), across = axis === "x" ? ["top", "bottom", a.point.clientY] : ["left", "right", a.point.clientX];
        if (target !== a.item.content && (across[2] < Math.max(root[across[0]], canvas[across[0]], rect[across[0]]) || across[2] > Math.min(root[across[1]], canvas[across[1]], rect[across[1]]))) continue;
        const speed = this.velocity(point, Math.max(root[start], canvas[start], rect[start]), Math.min(root[end], canvas[end], rect[end]));
        if (speed) { result[axis] = { speed, targets: a.targets.slice(i) }; break; }
      }
    }
    return result;
  }
  schedule() {
    const a = this.active;
    if (!a || a.cancelled || !a.dragged || !this.renderer.nativeSelection) { this.cancelFrame(); return; }
    if (!Object.keys(this.edges()).length) { this.cancelFrame(); return; }
    if (this.frame !== null) return;
    let previous = this.win.performance.now();
    const step = timestamp => {
      this.frame = null;
      if (this.active !== a || a.cancelled) return;
      if (!this.available(a.item, a.session, a.document, a.signature)) { this.cancel(); return; }
      const now = Number.isFinite(timestamp) ? timestamp : this.win.performance.now(), elapsed = Math.max(0, Math.min(32, now - previous)); previous = now;
      // Input can arrive after this frame's timestamp has already been sampled.
      // A zero-duration first frame is not a scroll boundary.
      if (!elapsed) { this.frame = this.win.requestAnimationFrame(step); return; }
      const edges = this.edges(), scale = this.renderer.view.zoom * a.item.textBox.scale;
      let moved = false;
      for (const axis of ["x", "y"]) if (edges[axis]) {
        const delta = edges[axis].speed * elapsed / scale;
        const used = this.renderer.scrollContent(edges[axis].targets, axis === "x" ? delta : 0, axis === "y" ? delta : 0);
        moved ||= Math.abs(used[axis]) > .001;
      }
      // Resolve again after DOM scrolling even if the pen stays completely still.
      // Stop at the document boundary; a later pointer move can restart the loop.
      if (moved) { this.resolve(); this.frame = this.win.requestAnimationFrame(step); }
    };
    this.frame = this.win.requestAnimationFrame(step);
  }
}
module.exports = { ReadingSelection };
