const ALTERNATIVE_BUTTON_DEFAULTS = Object.freeze({
  clickDriftPx: 20,
  directedDragPx: 16,
  directedRatio: 0.9,
  immediateDragPx: 32,
  minDirectedSamples: 3,
  minSamplePx: 0.75
});

// Keep clicks stationary. Commit on a coherent directional run, not elapsed
// time or accumulated tremor; the view starts its pan at the committing sample.
class AlternativeButtonGesture {
  constructor({ onPan, onTap, settings = {} }) {
    this.onPan = onPan;
    this.onTap = onTap;
    this.settings = { ...ALTERNATIVE_BUTTON_DEFAULTS, ...settings };
    this.press = null;
  }

  begin(source, sample = null) {
    if (this.press) return false;
    this.press = { source, anchor: sample, latest: sample, panning: false,
      runAnchor: sample, runLength: 0, runSamples: 0,
      inputTime: sample?.timeStamp, usesRawMotion: sample?.type === "pointerrawupdate", motionSeen: false };
    return true;
  }

  distance(sample = this.press?.latest) {
    const anchor = this.press?.anchor;
    return sample && anchor ? Math.hypot(sample.clientX - anchor.clientX, sample.clientY - anchor.clientY) : 0;
  }

  rebase(sample = null, { preserveMotion = false } = {}) {
    const press = this.press;
    if (!press) return;
    if (preserveMotion && sample && press.anchor && press.latest) {
      const translate = point => ({ ...sample,
        clientX: sample.clientX + point.clientX - press.latest.clientX,
        clientY: sample.clientY + point.clientY - press.latest.clientY });
      press.anchor = translate(press.anchor);
      press.runAnchor = translate(press.runAnchor);
    } else {
      press.anchor = press.runAnchor = sample;
      press.runLength = press.runSamples = 0;
      press.motionSeen = false;
    }
    press.latest = sample;
    press.inputTime = sample?.timeStamp;
    press.usesRawMotion = sample?.type === "pointerrawupdate";
  }

  move(sample) {
    const press = this.press;
    if (!press || (press.anchor && sample.pointerId !== press.anchor.pointerId)) return;
    if (!press.anchor) { this.rebase(sample); return; }
    if (Number.isFinite(sample.timeStamp) && Number.isFinite(press.inputTime) && sample.timeStamp < press.inputTime) return;
    if (press.motionSeen && (sample.type === "pointerrawupdate") !== press.usesRawMotion) {
      this.rebase(sample, { preserveMotion: true });
      return;
    }
    press.usesRawMotion = sample.type === "pointerrawupdate";
    press.motionSeen = true;
    press.inputTime = sample.timeStamp;
    if (press.panning) return;
    const dx = sample.clientX - press.latest.clientX, dy = sample.clientY - press.latest.clientY;
    const step = Math.hypot(dx, dy);
    if (step < this.settings.minSamplePx) return;
    const runX = press.latest.clientX - press.runAnchor.clientX, runY = press.latest.clientY - press.runAnchor.clientY;
    if (dx * runX + dy * runY <= 0) {
      // Reversals discard the previous run, so early hand tremor cannot keep a
      // subsequent deliberate drag below a whole-gesture coherence threshold.
      press.runAnchor = press.latest;
      press.runLength = press.runSamples = 0;
    }
    press.runLength += step;
    press.runSamples++;
    press.latest = sample;
    const distance = this.distance(sample);
    const runDistance = Math.hypot(sample.clientX - press.runAnchor.clientX, sample.clientY - press.runAnchor.clientY);
    const directed = press.runSamples >= this.settings.minDirectedSamples &&
      runDistance / Math.max(runDistance, press.runLength) >= this.settings.directedRatio;
    if (distance >= this.settings.immediateDragPx ||
        (directed && runDistance >= this.settings.directedDragPx)) {
      this.startPan(sample);
    }
  }

  startPan(sample) {
    if (!this.press || this.press.panning) return;
    this.press.panning = true;
    this.onPan(sample);
  }

  release(source, sample = null) {
    const press = this.press;
    if (!press || press.source !== source) return false;
    const point = sample || press.latest;
    // A sparse stream may end before it supplied enough directional samples.
    // Allow ordinary click drift, but never turn a completed drag into a menu.
    const tap = !press.panning && this.distance(point) <= this.settings.clickDriftPx;
    const result = { kind: tap ? "tap" : "pan" };
    this.cancel();
    if (tap) this.onTap(press);
    return result;
  }

  cancel() { this.press = null; }
}

module.exports = { AlternativeButtonGesture, ALTERNATIVE_BUTTON_DEFAULTS };
