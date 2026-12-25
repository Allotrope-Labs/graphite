const RAW_PRESSURE_FALLBACK_MS = 80;
const NATIVE_PRESSURE_PRIORITY_MS = 80;

// Force belongs to the pen contact, not to the distance-filtered ink path.
// Observe it before document/UI handlers and prefer real coalesced samples over
// the event envelope. Never let the regular copy undo a newer raw reading.
class PenPressureInput {
  constructor(win, onSample, onEnd, nativeSource, onNativeUnavailable, options = {}) {
    this.win = win;
    this.onSample = onSample;
    this.onEnd = onEnd;
    this.onNativeUnavailable = onNativeUnavailable;
    this.options = options;
    this.sequence = 0;
    this.pointerId = null;
    this.listeners = [];
    this.fallbackTimer = null;
    this.pendingMove = null;
    this.nativeSource = nativeSource;
    this.releaseNative = nativeSource?.retain(win);
    this.unsubscribeNative = null;
  }

  start(event, { tipOnly = false } = {}) {
    this.stop();
    this.tipOnly = tipOnly;
    if (event.pointerType !== "pen" || event.pointerId == null) return;
    this.pointerId = event.pointerId;
    this.time = Number.isFinite(event.timeStamp) ? event.timeStamp : -Infinity;
    this.rawTime = -Infinity;
    this.rawAt = -Infinity;
    this.nativeAt = -Infinity;
    this.nativeDevice = null;
    this.nativeTime = -Infinity;
    this.startedAt = Date.now();
    this.position = { clientX: event.clientX, clientY: event.clientY };
    this.seen = new WeakSet();
    const listen = (type, handler) => {
      this.win.addEventListener?.(type, handler, { capture: true, passive: true });
      this.listeners.push(() => this.win.removeEventListener?.(type, handler, true));
    };
    for (const type of ["pointerrawupdate", "pointermove"]) listen(type, event => this.update(event));
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      listen(type, event => { if (event.pointerId === this.pointerId) this.end(event); });
    }
    listen("blur", event => this.end(event));
    this.unsubscribeNative = this.nativeSource?.subscribe((sample, reason) => this.consumeNative(sample, reason));
  }

  setNativeSource(source) {
    if (source === this.nativeSource) return;
    this.stop(); this.releaseNative?.(); this.nativeSource = source;
    this.releaseNative = source?.retain(this.win);
  }

  update(event) {
    if (this.pointerId === null || event.pointerId !== this.pointerId || event.pointerType !== "pen" ||
        event.isPrimary === false || this.seen.has(event)) return;
    if (event.buttons & 34) {
      if (this.tipOnly && !(event.timeStamp < this.time)) this.end(event);
      return;
    }
    this.seen.add(event);
    const now = this.win.performance.now(), raw = event.type === "pointerrawupdate";
    if (!raw && now - this.rawAt < RAW_PRESSURE_FALLBACK_MS) {
      // A device can stop sending raw packets while force still changes on the
      // regular stream. Consume its last reading on timeout, not on a later move.
      if (!this.pendingMove || event.timeStamp >= this.pendingMove.timeStamp) this.pendingMove = event;
      if (this.fallbackTimer === null) this.fallbackTimer = this.win.setTimeout(() => {
        this.fallbackTimer = null;
        const pending = this.pendingMove;
        this.pendingMove = null;
        if (pending && this.pointerId !== null) this.consume(pending, false);
      }, RAW_PRESSURE_FALLBACK_MS - (now - this.rawAt));
      return;
    }
    return this.consume(event, raw);
  }

  consume(event, raw) {
    const samples = event.getCoalescedEvents?.() || [];
    const batch = samples.length ? samples : [event];
    // Usually the last real sample equals the envelope. Some hosts instead
    // expose a newer envelope; include it only when its timestamp proves that.
    const endpoint = batch.at(-1);
    const tail = samples.length && Number.isFinite(endpoint.timeStamp) && event.timeStamp > endpoint.timeStamp ? [event] : [];
    let result;
    for (const sample of [...batch, ...tail]) {
      const time = Number.isFinite(sample.timeStamp) ? sample.timeStamp : event.timeStamp;
      const terminal = this.isTerminal(sample, event);
      if (this.tipOnly && !(time < this.time) && (terminal || sample.barrel || sample.eraser ||
          (sample.buttons & 34) || (sample.buttons ?? event.buttons) === 0)) return this.end(event);
      const reading = this.reading(sample, { source: raw ? "raw" : "pointer", timeStamp: time,
        terminal, valid: Number.isFinite(sample.pressure) && !terminal });
      this.options.onReading?.(reading, sample, event);
      if (!Number.isFinite(sample.pressure) || (Number.isFinite(time) &&
          (time < this.time || (!raw && time <= this.rawTime)))) continue;
      if (Number.isFinite(time)) this.time = time;
      if (raw) {
        this.cancelFallback();
        this.rawAt = this.win.performance.now(); this.rawTime = this.time;
      }
      // Coordinates are only for the menu's drift guard/anchor. No ink points,
      // rendering steps or movement threshold participate in pressure input.
      this.position = { clientX: sample.clientX, clientY: sample.clientY };
      const native = this.win.performance.now() - this.nativeAt < NATIVE_PRESSURE_PRIORITY_MS;
      result = this.onSample(native ? { ...this.nativeReading, ...this.position, timeStamp: time }
        : { ...reading, ...this.position, source: "pointer" });
      if (this.pointerId === null) break;
    }
    return result;
  }

  consumeNative(sample, reason) {
    if (this.pointerId === null) return;
    if (!sample) {
      if (reason === "unavailable") {
        const hadNativePressure = this.nativeDevice !== null;
        this.nativeAt = -Infinity;
        this.nativePressure = 0;
        this.nativeDevice = null;
        this.nativeTime = -Infinity;
        // Losing a helper is not losing the pen contact. Drop native hold state
        // but retain capture listeners so the next DOM packet works immediately.
        if (hadNativePressure) this.onNativeUnavailable?.();
      } else if (this.nativeDevice !== null) {
        if (this.options.resetKeepsContact) {
          this.nativeAt = -Infinity;
          this.nativeDevice = null;
          this.nativeTime = -Infinity;
          this.onNativeUnavailable?.();
        } else this.end();
      }
      return;
    }
    // Reject packets queued before this contact, another digitizer and a tip
    // that is hovering. Device identity remains fixed until the contact ends.
    if (sample.time < this.startedAt - 20 || sample.time < this.nativeTime ||
        (this.nativeDevice !== null && sample.device !== this.nativeDevice)) return;
    if (this.nativeDevice === null && ((sample.pressure <= 0 && !(this.options.allowContactZero && sample.tip === true)) || sample.tip === false || sample.barrel || sample.eraser)) return;
    const reading = this.reading(sample, { ...this.position, source: "native", time: sample.time,
      terminal: sample.tip === false || sample.barrel || sample.eraser,
      valid: Number.isFinite(sample.pressure) && sample.tip !== false && !sample.barrel && !sample.eraser });
    this.options.onReading?.(reading, sample, null);
    if (sample.tip === false || sample.barrel || sample.eraser) { this.end({ ...reading, type: "native-end" }); return; }
    this.nativeDevice = sample.device;
    this.nativeTime = sample.time;
    this.nativeAt = this.win.performance.now();
    this.nativePressure = sample.pressure;
    this.nativeReading = reading;
    this.cancelFallback();
    // Native reports supply force only. DOM coordinates keep the drift guard
    // and menu anchor in the document's CSS coordinate system at every DPI.
    return this.onSample(reading);
  }

  isTerminal(sample, envelope = null) {
    return sample?.terminal === true || sample?.tip === false ||
      ["pointerup", "pointercancel", "lostpointercapture", "blur"].includes(sample?.type) ||
      (["pointermove", "pointerrawupdate"].includes(sample?.type || envelope?.type) && sample.pressure === 0 && (sample.buttons ?? envelope?.buttons) === 0 &&
        sample.tip !== true && (envelope?.buttons & 1) !== 1);
  }

  reading(sample, metadata) {
    return { pressure: sample.pressure, clientX: sample.clientX, clientY: sample.clientY,
      pointerId: this.pointerId, timeStamp: sample.timeStamp, type: sample.type,
      ...metadata, sequence: ++this.sequence };
  }

  end(event) {
    this.stop();
    this.onEnd?.(event);
  }

  stop() {
    this.cancelFallback();
    this.unsubscribeNative?.();
    this.unsubscribeNative = null;
    for (const remove of this.listeners) remove();
    this.listeners = [];
    this.pointerId = null;
    this.seen = null;
    this.nativeDevice = null;
  }

  destroy() {
    try { this.stop(); }
    finally {
      this.releaseNative?.();
      this.releaseNative = null;
    }
  }

  cancelFallback() {
    if (this.fallbackTimer !== null) this.win.clearTimeout(this.fallbackTimer);
    this.fallbackTimer = null;
    this.pendingMove = null;
  }
}

module.exports = { PenPressureInput };
