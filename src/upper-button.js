const HOLD_MS = 250;
const {ButtonSources,KEY,BARREL}=require('./input/button-sources');

// A driver can report both F8 and the pen's middle button for the same press.
// Track the sources separately but give them a single timer and contact owner.
class UpperButton {
  constructor(view, clock) {
    this.view = view;
    this.clock = clock;
    this.sources = new ButtonSources(clock);
    this.reset();
  }

  reset() {
    this.cancel();
    this.sources.reset();
    this.keyHeld = false;
    this.penId = null;
  }

  cancel() {
    if (!this.press) return;
    this.stopWarmup(this.press);
    if (this.press.timer != null) this.clock.clearTimeout(this.press.timer);
    this.press = null;
    this.view.toolHost?.endQuickEdit();
  }

  stopWarmup(press) {
    if (press.warmTimer != null) this.clock.clearTimeout(press.warmTimer);
    if (press.warmFrame != null) this.clock.cancelAnimationFrame(press.warmFrame);
    press.warmTimer = press.warmFrame = null;
    this.view.debugSvg?.classList.remove('is-preparing');
  }

  available() {
    const view = this.view;
    return !view.closing && view.app.workspace.activeLeaf === view.leaf && view.canUseUpperButton() &&
      !view.smoothingPanel?.pinned && !view.tagPicker?.session && !view.filePicker?.session &&
      !view.embedPicker?.session && !view.strokeLinks?.menu && !view.flashcards?.menu;
  }

  begin(event) {
    if (!this.available()) return;
    const press = this.press = { started:this.clock.performance.now(), timeStamp:event.timeStamp,
      contact:null, tap:this.view.canToggleSketch(), quickEdit:this.view.preferences?.quickEditEnabled !== false };
    if (!press.quickEdit) return;
    const hold = () => {
      if (this.press !== press || press.timer == null) return;
      const remaining = HOLD_MS - (this.clock.performance.now() - press.started);
      if (remaining > 0) {
        press.timer = this.clock.setTimeout(hold, Math.ceil(remaining));
        return;
      }
      this.stopWarmup(press);
      if (!this.available() || !this.view.toolHost?.beginQuickEdit()) this.cancel();
    };
    press.timer = this.clock.setTimeout(hold, HOLD_MS);
    if (this.view.vdbVisible || !this.view.warmVdb) return;
    const document=this.view.engine.document;
    const warm=()=>{
      press.warmTimer=press.warmFrame=null;
      if (this.press!==press || press.timer==null || this.view.engine.document!==document ||
          this.clock.performance.now()-press.started>=HOLD_MS || !this.available() || press.contact!==null) return;
      if (this.view.warmVdb()) press.warmFrame=this.clock.requestAnimationFrame(warm);
    };
    press.warmTimer=this.clock.setTimeout(warm,110);
  }

  release(event) {
    const press = this.press;
    if (!press) return;
    // A lagging duplicate release must not extend a tap past the deadline.
    // Use the actual input interval if the UI thread delivered the up late.
    if (press.timer != null) {
      this.stopWarmup(press);
      this.clock.clearTimeout(press.timer);
      press.timer = null;
      const now = this.clock.performance.now();
      const interval = event.timeStamp - press.timeStamp;
      const elapsed = interval > 0 && event.timeStamp <= now ? interval : now - press.started;
      if (elapsed >= HOLD_MS) press.tap = false;
    }
    if (this.keyHeld || this.penId !== null) return;
    this.sources.finish();
    this.cancel();
    if (press.tap && this.available()) {
      this.view.setSketchMode(!this.view.sketchMode);
    }
  }

  keyDown(event) {
    if (event.repeat || this.keyHeld) return;
    this.keyHeld = true;
    if (this.sources.press(KEY) && this.penId === null) this.begin(event);
  }

  keyUp(event) {
    this.keyHeld = false;
    this.release(event);
    if (this.penId===null) this.sources.finish();
  }

  handleContact(event, tip) {
    const press = this.press, host = this.view.toolHost;
    if (press.contact === null) {
      // A premature contact is consumed through its lift, even if the timer
      // fires in the middle of it. Only a fresh contact starts a field path.
      press.tap = false;
      press.contact = event.pointerId;
      if (host?.quickEditing) {
        this.view.flushPendingHighlight();
        host.pointerDown(event);
      }
    } else if (press.contact === event.pointerId) {
      if (!tip) {
        press.contact = null;
        if (host?.quickEditing) host.pointerUp(event);
      } else if (host?.quickEditing && event.type !== "pointerrawupdate") {
        // pointermove already carries the coalesced raw samples.
        host.pointerMove(event);
      }
    }
  }

  pointer(event) {
    const { pointerType, pointerId, type, buttons, button, target } = event;
    if (event.isPrimary === false || pointerType !== "pen" && !(this.press && pointerType === "mouse")) return false;
    const view = this.view, host = view.toolHost;
    const held = this.penId === pointerId, contact = this.press?.contact === pointerId;
    if (type === "pointercancel" || type === "lostpointercapture") {
      // Implicit capture can move from an SVG child to the canvas. Normal
      // capture release after tip-up also leaves the side button held.
      if (type === "lostpointercapture" && (!contact || view.svg.hasPointerCapture(pointerId))) {
        if (contact) event.stopImmediatePropagation?.();
        return contact;
      }
      if (held || contact) this.reset();
      return false;
    }
    const native = pointerType === "pen" && Boolean((buttons & 4) || (type === "pointerdown" && button === 1));
    const otherButton = (buttons & 34) || button === 2 || button === 5;
    const tip = type !== "pointerup" && Boolean((buttons & 1) || (type === "pointerdown" && button === 0));
    if (!held && !native && !this.press) return false;
    const canvas = (target === view.scrollEl || view.svg.contains(target)) && !target?.closest?.("[data-graphite-ui]");
    if (native && !held) {
      if (this.penId !== null || !canvas || view.app.workspace.activeLeaf !== view.leaf || view.inputBlocked()) return false;
      this.penId = pointerId;
      if (this.sources.press(BARREL) && !this.keyHeld && !tip && !otherButton) this.begin(event);
    }
    if (otherButton && (canvas || held || contact)) this.cancel();
    if (held && !native) {
      this.penId = null;
      this.release(event);
      if (!this.keyHeld) this.sources.finish();
    }
    if (otherButton || view.drawing || view.panState || view.alternativeButton.press ||
        (host?.busy && !host.quickEditing)) return false;
    if (pointerType === "mouse" && (button === 1 || (buttons & 4))) return false;
    if (this.press && !this.press.quickEdit && tip && canvas) this.cancel();
    if (this.press && (contact || (tip && canvas))) this.handleContact(event, tip);
    else if ((!native && !held) || (!this.press && tip && !contact)) return false;
    if (event.cancelable) event.preventDefault();
    event.stopImmediatePropagation?.();
    return true;
  }
}

module.exports = { UpperButton };
