// A barrel button can report both native edges and a key mapping, in either
// order. One pending tap owns both streams, including their trailing releases
// after the menu/contact has already ended. It never owns camera movement.
const SOURCE_MERGE_MS = 80;
// Windows queues contextmenu after the mapped key-up and renewed tip stream.
// Its synthetic pointer ID is not a new physical button press.
const CONTEXT_MERGE_MS = 300;

class PieSectionButton {
  constructor(onTap, now = () => performance.now()) { this.onTap = onTap; this.now = now; this.reset(); }

  get isHeld() { return this.keyHeld || this.barrelDown; }

  consume(event) { event.preventDefault(); event.stopPropagation?.(); }

  keyDown(event, enabled, code='F9') {
    if (!require('./input/key-bindings').mapped(event,code)) return false;
    if (!enabled && !this.isHeld) return false;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing ||
      event.target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName || "")) return false;
    this.consume(event);
    if (event.repeat || this.keyHeld) return true;
    this.begin("key", enabled);
    this.keyCode=code;
    this.keyHeld = true;
    return true;
  }

  keyUp(event) {
    if (!this.keyHeld || !require('./input/key-bindings').mapped(event,this.keyCode)) return false;
    this.consume(event);
    this.keyHeld = false;
    this.commit();
    return true;
  }

  contextMenu(event, enabled) {
    if (!enabled || event.pointerType !== "pen") return false;
    this.consume(event);
    // Windows can emit only contextmenu for a barrel click, with a synthetic
    // pointerId. It is a complete tap, or a copy of the native/key owner.
    this.begin("context", true);
    if (!this.isHeld) this.commit();
    return true;
  }

  isTipUp(event) {
    if (event.button === 2 || (event.buttons & 1) !== 0) return false;
    if (event.type === "pointerup") return true;
    // A missing tip bit on the first barrel packet is not evidence of lift:
    // tablet mappings can replace 1 with 2 while the tip remains on the pad.
    // Chorded tip-up needs a previously reported tip+barrel and zero pressure.
    return this.chordedTip && event.pressure === 0 && event.button === 0 && (event.buttons & 2) !== 0 &&
      (event.type === "pointermove" || event.type === "pointerrawupdate");
  }

  isStalePointer(event) {
    return Number.isFinite(event.timeStamp) && (event.timeStamp < this.inputTime ||
      (event.type === "pointermove" && event.timeStamp === this.rawTime && event.buttons === this.lastButtons));
  }

  rememberPointerTime(event) {
    if (!Number.isFinite(event.timeStamp)) return;
    this.inputTime = event.timeStamp;
    this.lastButtons = event.buttons;
    if (event.type === "pointerrawupdate") this.rawTime = event.timeStamp;
  }

  pointer(event, enabled) {
    if (event.pointerType !== "pen" || event.isPrimary === false) return false;
    const down = (event.buttons & 2) !== 0 || (event.type === "pointerdown" && event.button === 2);
    if (!enabled && !this.isHeld) {
      if (down || event.type === "pointerdown") this.nativeSeen = false;
      if (!this.nativeSeen || down || event.button !== 2) return false;
      this.consume(event);
      return true;
    }
    if (event.type === "pointercancel" || event.type === "lostpointercapture") {
      if (enabled && event.type === "lostpointercapture" && this.captureTail) {
        // A barrel pointerup with buttons=0 releases implicit capture, even
        // though it did not release the physical tip. Document routing owns
        // the contact until its real tip-up or an explicit cancellation.
        this.consume(event);
        return true;
      }
      this.cancel();
      if (!enabled) { this.consume(event); return true; }
      return false;
    }
    if (event.type === "pointerout") return false;
    if (this.isStalePointer(event)) {
      this.consume(event);
      return true;
    }
    this.rememberPointerTime(event);
    const wasDown = this.barrelDown;
    const tipUp = this.isTipUp(event);
    if (event.type === "pointerup" && !tipUp) this.captureTail = true;
    else if (event.type === "pointerdown" || (event.buttons & 1) !== 0 || event.pressure > 0) this.captureTail = false;
    if (tipUp) this.cancel();
    if (down && !wasDown) this.begin("button", enabled && !tipUp);
    if (down) this.nativeSeen = true;
    if (!down) this.chordedTip = false;
    else if ((event.buttons & 1) !== 0) this.chordedTip = true;
    this.barrelDown = down;
    if (wasDown && !down && !this.keyHeld) this.commit();
    // button identifies the changed button; pointerup alone does not identify
    // the physical tip. In particular, button=2/buttons=0 is a barrel release.
    if (tipUp) return false;
    if (event.type === "pointerup") { this.consume(event); return true; }
    if (down || wasDown || this.keyHeld || event.button === 2) {
      this.consume(event);
      return event.type === "pointerdown" || !enabled;
    }
    return false;
  }

  commit() {
    const pending = this.pending;
    this.pending = false;
    if (pending) {
      this.lastCommit = { at: this.now(), sources: new Set(this.sources) };
      this.onTap();
    }
  }

  begin(source, enabled) {
    if (this.isHeld) { this.sources.add(source); if (!this.pending) this.lastCommit?.sources.add(source); return; }
    // Some mappings arrive as a whole click just after the native click (or
    // vice versa). Merge only unlike streams; rapid taps on one stream remain
    // independent, and the next full physical press has no cooldown.
    const previous = this.lastCommit;
    const contextOnly = previous?.sources.size === 1 && previous.sources.has("context");
    const mergeMs = source === "context" || contextOnly ? CONTEXT_MERGE_MS : SOURCE_MERGE_MS;
    const duplicate = previous && this.now() - previous.at <= mergeMs && !previous.sources.has(source);
    if (duplicate) previous.sources.add(source);
    this.sources = new Set([source]);
    this.pending = enabled && !duplicate;
  }

  cancel() { this.pending = this.captureTail = false; }
  reset({ preserveRelease = false } = {}) {
    const nativeTail = preserveRelease && (this.nativeSeen || this.barrelDown);
    this.keyHeld = this.barrelDown = this.pending = false;
    this.chordedTip = this.captureTail = false;
    this.nativeSeen = nativeTail;
    this.sources = new Set(); this.lastCommit = null;
    this.lastButtons = null;
    this.inputTime = this.rawTime = -Infinity;
  }
}

module.exports = { PieSectionButton };
