const { PenPressureInput } = require("./pen-pressure");
const { terminalSample } = require("./ink-dynamics");
const NATIVE_PRIORITY_MS = 80;
const RAW_PRIORITY_MS = 80;
const finite = Number.isFinite;

// Owns a pressure lifetime, never a second native source/helper. Pie can stop its
// consumer without stopping this one. Capture-phase endings detach listeners but
// retain the causal history until the view explicitly seals the finished stroke.
class InkPressureInput {
  constructor(win, nativeSource = null, options = {}) {
    this.win = win;
    this.options = options;
    this.clock = options.now || (() => win.performance?.now?.() ?? Date.now());
    this.wallClock = options.wallNow || Date.now;
    this.history = [];
    this.bySource = {};
    this.sequence = 0;
    this.cache = new WeakMap();
    this.packets = new WeakMap();
    this.pointerId = null;
    this.ended = true;
    this.sealed = false;
    this.unavailableSequence = -1;
    this.input = new PenPressureInput(win, () => {}, event => this.end(event), nativeSource,
      () => { this.unavailableSequence = this.sequence; },
      { allowContactZero: true, resetKeepsContact: true, onReading: (reading, sample, event) => this.record(reading, sample, event) });
  }

  start(event) {
    if (this.destroyed) return null;
    this.input.stop();
    this.history = [];
    this.bySource = {};
    this.sequence = 0;
    this.cache = new WeakMap();
    this.packets = new WeakMap();
    this.unavailableSequence = -1;
    this.pointerId = event?.pointerType === "pen" && event.pointerId != null ? event.pointerId : null;
    this.ended = this.pointerId === null;
    this.sealed = false;
    this.terminal = null;
    this.startClock = this.clock();
    this.startWall = this.wallClock();
    this.startEventTime = this.eventTime(event);
    this.input.start(event || {});
    // This maps the shared source epoch to the contact's DOM clock. A bounded
    // native packet's own acquisition time is used, never its arrival time.
    this.input.startedAt = this.startWall;
    if (this.pointerId === null) return null;
    this.record({ pressure: event.pressure, source: "pointer", timeStamp: event.timeStamp,
      valid: finite(event.pressure) && !terminalSample(event), terminal: terminalSample(event) }, event, event);
    return this.sampleFor(event);
  }

  eventTime(event) {
    const time = event?.timeStamp;
    if (!finite(time)) return this.clock();
    const origin = this.win.performance?.timeOrigin;
    if (time > 1e12) return finite(origin) ? time - origin : this.startClock + time - this.startWall;
    return time;
  }

  nativeTime(time) {
    const origin = this.win.performance?.timeOrigin;
    return finite(origin) ? time - origin : this.startClock + time - this.startWall;
  }

  record(reading, sample, event) {
    if (this.ended || this.sealed || this.pointerId === null) return;
    const native = reading.source === "native";
    const time = native ? this.nativeTime(reading.time) : this.eventTime(reading);
    if (!finite(time) || (!native && time < this.startEventTime)) return;
    const entry = Object.freeze({ pressure: reading.pressure, source: reading.source,
      time, timeStamp: time, sequence: ++this.sequence, pointerId: this.pointerId,
      valid: reading.valid !== false && finite(reading.pressure), terminal: reading.terminal === true,
      clientX: reading.clientX ?? sample?.clientX, clientY: reading.clientY ?? sample?.clientY,
      receivedAt: this.clock(), ...(native ? { nativeTime: reading.time, device: sample?.device } : {}) });
    // Each source is chronological, but native reports and DOM coalesced batches
    // interleave. Keep append O(1), then index by source for O(log n) queries.
    const list = this.bySource[entry.source] ||= [];
    if (list.length && time < list.at(-1).time) return;
    this.history.push(entry);
    if (entry.valid && !entry.terminal) list.push(entry);
    if (sample && typeof sample === "object") this.cache.set(sample, { sequence: entry.sequence, time, entry });
    if (event && typeof event === "object") {
      const packet = this.packets.get(event) || [];
      packet.push(entry); this.packets.set(event, packet);
      if (sample !== event) this.cache.set(event, { sequence: entry.sequence, time: this.eventTime(event) });
    }
    this.options.onSample?.(entry);
  }

  latest(source, time, sequence) {
    const list = this.bySource?.[source];
    if (!list?.length) return null;
    let low = 0, high = list.length;
    while (low < high) {
      const mid = (low + high) >>> 1, value = list[mid];
      if (value.time <= time && value.sequence <= sequence) low = mid + 1; else high = mid;
    }
    return list[low - 1] || null;
  }

  // Resolve the last causal force for THIS coalesced sample. Future readings can
  // never leak backwards from the last packet of an already captured batch.
  sampleFor(event, envelope = null, sampleIndex = null) {
    if (this.sealed || this.pointerId === null || (event?.pointerId != null && event.pointerId !== this.pointerId)) return null;
    if (event?.isPrimary === false || (event?.pointerType && event.pointerType !== "pen") || (event?.buttons & 34) !== 0) return null;
    let cached = event && typeof event === "object" ? this.cache.get(event) : null;
    // Chromium may create fresh wrapper objects on each getCoalescedEvents()
    // call. Optional packet/index context preserves sequence even when multiple
    // readings share both coordinates and a coarse timestamp.
    if (!cached && envelope && Number.isInteger(sampleIndex)) {
      const entry = this.packets.get(envelope)?.[sampleIndex];
      if (entry && (!finite(event?.timeStamp) || entry.time === this.eventTime(event)) && entry.pressure === event?.pressure) {
        cached = { sequence: entry.sequence, time: entry.time, entry };
        this.cache.set(event, cached);
      }
    }
    if (!this.ended && !cached && !terminalSample(event)) {
      const source = event?.type === "pointerrawupdate" ? "raw" : "pointer";
      this.record({ pressure: event?.pressure, source, timeStamp: event?.timeStamp,
        valid: finite(event?.pressure), terminal: false }, event, null);
    }
    const direct = event && typeof event === "object" ? this.cache.get(event) : null;
    const time = direct?.time ?? this.eventTime(event), sequence = direct?.sequence ?? event?.sequence ?? this.sequence;
    const native = this.latest("native", time, sequence);
    if (native && native.sequence > this.unavailableSequence && time - native.time <= NATIVE_PRIORITY_MS) return native;
    const raw = this.latest("raw", time, sequence), pointer = this.latest("pointer", time, sequence);
    const dom = raw && (!pointer || time - raw.time <= RAW_PRIORITY_MS || raw.time >= pointer.time) ? raw : pointer;
    if (dom && (!native || dom.time >= native.time)) return dom;
    // Native-only contact still uses its last known force after its priority
    // lease or temporary source loss. No zero is fabricated at tip-up.
    if (native) return native;
    return direct?.entry?.valid && !direct.entry.terminal ? direct.entry : null;
  }

  end(event = null) {
    if (this.ended) return;
    if (event?.pointerId != null && event.pointerId !== this.pointerId) return;
    // Pointer-up coalesced entries can contain real contact readings. Consume
    // them individually, while the envelope itself is a terminal packet.
    if (event && ["pointerup", "pointercancel", "lostpointercapture"].includes(event.type)) {
      for (const sample of event.getCoalescedEvents?.() || []) {
        if (sample === event || terminalSample(sample)) continue;
        this.record({ pressure: sample.pressure, source: "pointer", timeStamp: sample.timeStamp,
          valid: finite(sample.pressure), terminal: false }, sample, event);
      }
    }
    this.terminal = Object.freeze({ type: event?.type || "end", time: event?.source === "native" && finite(event.time)
      ? this.nativeTime(event.time) : this.eventTime(event), sequence: ++this.sequence });
    this.ended = true;
    this.input.stop();
    this.options.onEnd?.(this.terminal);
  }

  seal() {
    this.end();
    this.sealed = true;
    this.pointerId = null;
    this.history = [];
    this.bySource = {};
    this.cache = new WeakMap();
    this.packets = new WeakMap();
  }

  destroy() { this.seal(); this.destroyed = true; this.input.destroy(); }
}

module.exports = { InkPressureInput, NATIVE_PRIORITY_MS, RAW_PRIORITY_MS };
