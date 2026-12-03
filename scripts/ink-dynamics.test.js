const { describe, test, expect } = require("bun:test");
const { pressureFactor, velocityFactor, InkDynamicsSession, PRESSURE_NODES } = require("../src/ink-dynamics");
const { InkPressureInput } = require("../src/ink-pressure-input");
const { PenPressureInput } = require("../src/pen-pressure");
const { PenSmoothing } = require("../src/pen-smoothing");
const { computeBBox } = require("../engine/geometry");

function pressureHarness() {
  let now = 100, timerId = 0;
  const origin = 1700000000000, listeners = new Map(), timers = new Map(), subscriptions = new Set();
  const source = { users: 0, retains: 0, releases: 0,
    retain() { this.users++; this.retains++; let released = false; return () => { if (!released) { released = true; this.users--; this.releases++; } }; },
    subscribe(callback) { subscriptions.add(callback); return () => subscriptions.delete(callback); },
    emit(sample, reason) { for (const callback of [...subscriptions]) callback(sample, reason); } };
  const win = { performance: { timeOrigin: origin, now: () => now },
    addEventListener(type, callback) { const set = listeners.get(type) || new Set(); set.add(callback); listeners.set(type, set); },
    removeEventListener(type, callback) { const set = listeners.get(type); set?.delete(callback); if (!set?.size) listeners.delete(type); },
    setTimeout(callback, delay) { timers.set(++timerId, { callback, time: now + delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); } };
  const event = (pressure, timeStamp = now, extra = {}) => ({ pressure, timeStamp, clientX: timeStamp, clientY: 12,
    pointerType: "pen", pointerId: 7, isPrimary: true, type: "pointermove", buttons: 1, ...extra });
  return { win, source, listeners, timers, event, origin,
    input: () => new InkPressureInput(win, source, { now: () => now, wallNow: () => origin + now }),
    send(type, packet) { for (const callback of [...(listeners.get(type) || [])]) callback(packet); },
    native(pressure, time = now, extra = {}) { source.emit({ pressure, time: origin + time, device: "pen:7", tip: true, ...extra }); },
    advance(ms) { now += ms; for (const [id, value] of [...timers]) if (value.time <= now && timers.delete(id)) value.callback(); } };
}

describe("handwriting pressure interpolation", () => {
  test("PCHIP hits all four specified nodes exactly and is monotonic without interval overshoot", () => {
    for (const [pressure, factor] of PRESSURE_NODES) expect(pressureFactor(pressure)).toBe(factor);
    let previous = .30;
    for (let i = 0; i <= 20000; i++) {
      const value = pressureFactor(i / 20000);
      expect(value).toBeGreaterThanOrEqual(previous); expect(value).toBeGreaterThanOrEqual(.30); expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
    for (const [pressure, factor] of PRESSURE_NODES) expect(2 * pressureFactor(pressure)).toBeCloseTo(2 * factor, 13);
    expect(pressureFactor(-10)).toBe(.30); expect(pressureFactor(.32)).toBe(.43); expect(pressureFactor(10)).toBe(1);
  });

  test("adjacent cubic pieces have the same first derivative at interior nodes", () => {
    const epsilon = 1e-7;
    for (const x of [.32, .65]) {
      const left = (pressureFactor(x) - pressureFactor(x - epsilon)) / epsilon;
      const right = (pressureFactor(x + epsilon) - pressureFactor(x)) / epsilon;
      expect(left).toBeGreaterThan(0); expect(Math.abs(left - right)).toBeLessThan(.00001);
    }
    // The endpoint limiter makes both endpoint slopes zero for these nodes.
    expect((pressureFactor(epsilon) - .30) / epsilon).toBeLessThan(.00001);
    expect((1 - pressureFactor(1 - epsilon)) / epsilon).toBeLessThan(.00001);
  });

  test("real contact zero is valid; missing and zero tip-up hold the last factor", () => {
    const session = new InkDynamicsSession("pen");
    expect(session.input({ pressure: undefined })).toBe(1);
    expect(session.input({ pressure: 0, buttons: 1 })).toBe(.30);
    expect(session.input({ pressure: NaN })).toBe(.30);
    expect(session.input({ pressure: .65, buttons: 1 })).toBe(.92);
    expect(session.input({ pressure: 0, buttons: 0, type: "pointerrawupdate" })).toBe(.92);
    expect(session.input({ pressure: 0, type: "pointerup", buttons: 0 })).toBe(.92);
    expect(session.input({ pressure: 0, valid: false })).toBe(.92);
    expect(session.input({ pressure: .32 }, null)).toBe(.92);
  });

  test("new contact floors produce fuller live and saved ink while older factors stay intact", () => {
    const { inkPaintedBounds, buildInkOutline, inkOutline } = require("../src/ink-outline");
    const { normalizeInkDynamics } = require("../engine/ink-style");
    for (const [pointerType, minimum] of [["pen", .30], ["mouse", .35]]) {
      const session = new InkDynamicsSession(pointerType), points = [{ x: 0, y: 0 }, { x: 20, y: 0 }];
      for (const point of points) session.accept(point, 0);
      const dynamics = session.seal(); expect(dynamics.factors).toEqual([minimum, minimum]);
      const stroke = { points, ink: { version: 1, penType: "handwriting", width: 2 }, inkDynamics: normalizeInkDynamics(dynamics, 2) };
      expect(inkOutline(stroke)).toBe(buildInkOutline(points, dynamics.factors, 2));
      const bounds = inkPaintedBounds(stroke); expect(bounds.maxY - bounds.minY).toBeCloseTo(2 * minimum, 12);
    }
    expect(normalizeInkDynamics({ version: 1, profile: "handwriting-v1", source: "pressure", factors: [.15, .31] }, 2).factors).toEqual([.15, .31]);
  });
});

describe("mouse dynamics before spatial filtering", () => {
  const motion = (clientX, timeStamp, extra = {}) => ({ clientX, clientY: 0, timeStamp, pointerType: "mouse", type: "pointermove", buttons: 1, ...extra });
  test("profile uses CSS speed, exact prototype bounds, and time-based smoothing", () => {
    expect(velocityFactor(0)).toBe(1); expect(velocityFactor(80)).toBe(1); expect(velocityFactor(800)).toBe(.35); expect(velocityFactor(4000)).toBe(.35);
    const slow = new InkDynamicsSession("mouse"), fast = new InkDynamicsSession("mouse");
    expect(slow.input(motion(0, 0))).toBe(.65); fast.input(motion(0, 0));
    expect(slow.input(motion(3.2, 40))).toBeCloseTo(.65 + .35 * (1 - Math.exp(-1)), 12);
    expect(fast.input(motion(32, 40))).toBeCloseTo(.65 - .3 * (1 - Math.exp(-1)), 12);
    expect(fast.factor).toBeLessThan(slow.factor);
    for (const hz of [60, 120, 240, 1000]) {
      const session = new InkDynamicsSession("mouse"); session.input(motion(0, 0));
      for (let i = 1; i <= hz; i++) session.input(motion(800 * i / hz, 1000 * i / hz));
      expect(session.factor).toBeCloseTo(.35 + .3 * Math.exp(-25), 11);
    }
  });

  test("duplicate/backward/missing clocks do not invent speed and pauses cannot inflate a stationary tail", () => {
    const session = new InkDynamicsSession("mouse"); session.input(motion(0, 0));
    const factor = session.input(motion(80, 100));
    for (const time of [100, NaN, 90]) expect(session.input(motion(100, time))).toBe(factor);
    expect(session.input(motion(160, 200))).toBeLessThan(factor);
    const beforePause = session.factor;
    for (const time of [220, 250, 1000]) expect(session.input(motion(160, time))).toBe(beforePause);
    expect(session.input(motion(160, 1200, { type: "pointerup", buttons: 0 }))).toBe(beforePause);
    expect(session.input(motion(165, 1201))).toBe(.65);
    expect(session.input(motion(180, 1210, { move: true }))).toBe(.65);
  });

  test("velocity sidecars align only with accepted points while recognition geometry remains identical", () => {
    const raw = Array.from({ length: 320 }, (_, i) => Object.freeze({ clientX: i * .23, clientY: Math.sin(i / 7) * 2,
      timeStamp: i * 4, type: "pointermove", pointerType: "mouse", buttons: 1, pressure: .5 }));
    const collect = (handwriting, zoom) => {
      const filter = new PenSmoothing(50), session = handwriting ? new InkDynamicsSession("mouse") : null, points = [];
      for (const sample of raw) {
        const factor = session?.input(sample);
        const point = filter.update({ x: sample.clientX / zoom, y: sample.clientY / zoom, t: sample.timeStamp, pressure: sample.pressure }, sample.timeStamp, zoom);
        if (!point) continue;
        const last = points.at(-1);
        if (last && Math.abs(point.x - last.x) * zoom < .5 && Math.abs(point.y - last.y) * zoom < .5) continue;
        points.push(point); session?.accept(Object.freeze(point), factor);
      }
      return { points, bbox: computeBBox(points), factors: session?.snapshot().factors };
    };
    const baseline = collect(false, 1), handwritten = collect(true, 1);
    expect(handwritten.points).toEqual(baseline.points); expect(handwritten.bbox).toEqual(baseline.bbox);
    expect(handwritten.factors).toHaveLength(handwritten.points.length); expect(handwritten.points.length).toBeLessThan(raw.length / 2);
    for (const zoom of [.25, 4]) expect(collect(true, zoom).factors).toEqual(handwritten.factors);
    const session = new InkDynamicsSession("pen"), dot = Object.freeze({ x: 1, y: 2, pressure: .6, t: 4 });
    session.accept(dot, .43); session.accept(dot, .43);
    const sidecar = session.seal(); expect(sidecar.factors).toEqual([.43, .43]);
    sidecar.factors.push(.92); expect(session.snapshot().factors).toHaveLength(2);
    expect(() => session.accept(dot)).toThrow("sealed");
  });
});

describe("independent pressure lifetime and causal history", () => {
  test("other pointers and button tools cannot contaminate the contact or end it", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.32, 100, { type: "pointerdown" }));
    for (const extra of [{ pointerId: 8 }, { isPrimary: false }, { pointerType: "mouse" }, { buttons: 2 }, { buttons: 32 }]) expect(input.sampleFor(h.event(1, 110, extra))).toBeNull();
    input.end(h.event(0, 120, { type: "pointerup", pointerId: 8 })); expect(input.ended).toBe(false);
    expect(input.sampleFor(h.event(.32, 130))).toMatchObject({ pressure: .32 }); input.destroy();
  });

  test("raw packets predating this contact cannot override its pointerdown force", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.32, 100, { type: "pointerdown" }));
    h.send("pointerrawupdate", h.event(1, 90, { type: "pointerrawupdate" }));
    expect(input.sampleFor(h.event(.32, 110))).toMatchObject({ pressure: .32, source: "pointer" }); input.destroy();
  });

  test("coalesced points use their own force, raw readings outrank regular copies, and future force never leaks backwards", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.2, 100, { type: "pointerdown" }));
    const a = h.event(.32, 110, { type: "pointerrawupdate" }), b = h.event(.65, 120, { type: "pointerrawupdate" });
    const packet = h.event(.9, 120, { type: "pointerrawupdate", getCoalescedEvents: () => [a, b] });
    h.send("pointerrawupdate", packet);
    expect(input.sampleFor(a)).toMatchObject({ pressure: .32, source: "raw", time: 110 });
    expect(input.sampleFor(b)).toMatchObject({ pressure: .65, source: "raw", time: 120 });
    expect(input.sampleFor(h.event(.1, 110))).toMatchObject({ pressure: .32, source: "raw" });
    expect(input.sampleFor(h.event(.1, 120))).toMatchObject({ pressure: .65, source: "raw" });
    expect(input.history.every((reading, i) => reading.sequence > (input.history[i - 1]?.sequence || 0))).toBe(true);
    input.destroy(); expect(h.listeners.size).toBe(0); expect(h.source.users).toBe(0);
  });

  test("native source uses acquisition time, device identity, priority and causal fallback after failure", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.2, 100, { type: "pointerdown" }));
    h.advance(20); h.native(.65, 115);
    expect(input.sampleFor(h.event(.31, 110))).toMatchObject({ pressure: .31, source: "pointer", time: 110 });
    expect(input.sampleFor(h.event(.1, 120))).toMatchObject({ pressure: .65, source: "native", time: 115 });
    h.native(1, 120, { device: "another" }); expect(input.history.at(-1).pressure).not.toBe(1);
    h.source.emit(null, "unavailable");
    expect(input.sampleFor(h.event(.4, 130))).toMatchObject({ pressure: .4, source: "pointer" });
    input.destroy();
  });

  test("native contact zero remains valid and missing native pressure holds its last factor until a new DOM reading", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(NaN, 100, { type: "pointerdown" }));
    h.native(0, 100); const zero = input.sampleFor(h.event(NaN, 100));
    expect(zero).toMatchObject({ pressure: 0, source: "native", valid: true });
    h.advance(20); h.native(.65, 120); h.source.emit(null, "unavailable");
    expect(input.sampleFor(h.event(NaN, 140))).toMatchObject({ pressure: .65, source: "native" });
    expect(input.sampleFor(h.event(.32, 150))).toMatchObject({ pressure: .32, source: "pointer" });
    input.destroy();
  });

  test("helper reset is a source transition rather than the end of a still active contact", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.2, 100, { type: "pointerdown" }));
    h.advance(10); h.native(.65, 110); h.source.emit(null, "reset");
    expect(input.ended).toBe(false); expect(h.listeners.size).toBeGreaterThan(0);
    expect(input.sampleFor(h.event(NaN, 120))).toMatchObject({ pressure: .65, source: "native" });
    expect(input.sampleFor(h.event(.32, 130))).toMatchObject({ pressure: .32, source: "pointer" });
    input.destroy();
  });

  test("time and sequence both constrain identical-clock packets; cached points cannot see later native readings", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.2, 100, { type: "pointerdown" }));
    const first = h.event(.32, 110, { type: "pointerrawupdate" }), second = h.event(.65, 110, { type: "pointerrawupdate" });
    h.send("pointerrawupdate", first); h.send("pointerrawupdate", second); h.native(1, 110);
    expect(input.sampleFor(first)).toMatchObject({ pressure: .32, source: "raw" });
    expect(input.sampleFor(second)).toMatchObject({ pressure: .65, source: "raw" });
    expect(input.sampleFor(h.event(.1, 110))).toMatchObject({ pressure: 1, source: "native" });
    input.destroy();
  });

  test("fresh getCoalescedEvents wrappers preserve sequence using packet/index context", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.2, 100, { type: "pointerdown" }));
    const event = h.event(.65, 110, { type: "pointerrawupdate", getCoalescedEvents: () => [h.event(.32, 110), h.event(.65, 110)] });
    h.send("pointerrawupdate", event);
    const samples = event.getCoalescedEvents();
    expect(input.sampleFor(samples[0], event, 0)).toMatchObject({ pressure: .32, source: "raw" });
    expect(input.sampleFor(samples[1], event, 1)).toMatchObject({ pressure: .65, source: "raw" }); input.destroy();
  });

  test("fresh missing-clock coalesced wrappers keep the capture acquisition time", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.2, 100, { type: "pointerdown" }));
    const event = h.event(.65, 110, { type: "pointerrawupdate", getCoalescedEvents: () => [h.event(.32, NaN), h.event(.65, NaN)] });
    h.send("pointerrawupdate", event); h.advance(30);
    const samples = event.getCoalescedEvents();
    expect(input.sampleFor(samples[0], event, 0)).toMatchObject({ pressure: .32, source: "raw", time: 110 });
    expect(input.sampleFor(samples[1], event, 1)).toMatchObject({ pressure: .65, source: "raw", time: 110 }); input.destroy();
  });

  test("missing and epoch DOM timestamps use stable cached acquisition times", () => {
    const h = pressureHarness(), input = h.input();
    const down = h.event(.32, h.origin + 100, { type: "pointerdown" }); input.start(down);
    expect(input.sampleFor(down)).toMatchObject({ pressure: .32, time: 100 });
    const missing = h.event(.65, NaN); h.send("pointermove", missing);
    h.advance(500);
    expect(input.sampleFor(missing)).toMatchObject({ pressure: .65, time: 100 });
    input.destroy();
  });

  test("capture-phase pointerup preserves terminal history until view finalization; zero release cannot taper", () => {
    for (const ending of ["pointerup", "pointercancel", "lostpointercapture", "blur"]) {
      const h = pressureHarness(), input = h.input(), dynamics = new InkDynamicsSession("pen");
      const down = h.event(.65, 100, { type: "pointerdown" }); input.start(down);
      expect(dynamics.input(down, input.sampleFor(down))).toBe(.92);
      const up = h.event(0, 130, { type: ending, buttons: 0 }); h.send(ending, up);
      expect(input.ended).toBe(true); expect(h.listeners.size).toBe(0);
      expect(input.sampleFor(up)).toMatchObject({ pressure: .65, valid: true });
      expect(dynamics.input(up, input.sampleFor(up))).toBe(.92);
      expect(input.history.length).toBeGreaterThan(0);
      input.seal(); expect(input.sampleFor(up)).toBeNull(); expect(input.history).toHaveLength(0); input.destroy();
    }
  });

  test("a zero hover/tip-up raw packet cannot taper, but a zero coalesced contact reading can", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.65, 100, { type: "pointerdown" }));
    h.send("pointerrawupdate", h.event(0, 110, { type: "pointerrawupdate", buttons: 0 }));
    expect(input.sampleFor(h.event(0, 110, { type: "pointerrawupdate", buttons: 0 }))).toMatchObject({ pressure: .65 });
    // Some Chromium wrappers omit coalesced buttons; the contact envelope is the
    // authority rather than a synthetic/default zero on the inner sample.
    const zero = h.event(0, 120, { type: "pointerrawupdate", buttons: 0 });
    const packet = h.event(0, 120, { type: "pointerrawupdate", getCoalescedEvents: () => [zero] });
    h.send("pointerrawupdate", packet);
    expect(input.sampleFor(zero, packet, 0)).toMatchObject({ pressure: 0, valid: true, terminal: false }); input.destroy();
  });

  test("a raw tip-up envelope still preserves its earlier real contact coalesced pressure", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.32, 100, { type: "pointerdown" }));
    const contact = h.event(.65, 110, { type: "pointerrawupdate" });
    const tipUp = h.event(0, 120, { type: "pointerrawupdate", buttons: 0, getCoalescedEvents: () => [contact] });
    h.send("pointerrawupdate", tipUp);
    expect(input.sampleFor(tipUp)).toMatchObject({ pressure: .65, source: "raw", valid: true }); input.destroy();
  });

  test("native tip-up does not stop the view or replace terminal pressure with zero", () => {
    const h = pressureHarness(), input = h.input(); input.start(h.event(.2, 100, { type: "pointerdown" }));
    h.advance(15); h.native(.65, 115); h.advance(5); h.native(0, 120, { tip: false });
    expect(input.ended).toBe(true);
    expect(input.sampleFor(h.event(0, 121, { type: "pointerup", buttons: 0 }))).toMatchObject({ pressure: .65, source: "native" });
    expect(input.history.at(-1)).toMatchObject({ pressure: 0, terminal: true, valid: false }); input.destroy();
  });

  test("Pie cancelling its own pressure consumer leaves ink source/listeners alive and every lifetime releases once", () => {
    const h = pressureHarness(), input = h.input(), pieSamples = [];
    const pie = new PenPressureInput(h.win, sample => pieSamples.push(sample), () => {}, h.source);
    const down = h.event(.2, 100, { type: "pointerdown" }); input.start(down); pie.start(down);
    expect(h.source.users).toBe(2); expect(h.source.retains).toBe(2);
    pie.stop(); h.advance(10); h.native(.65, 110);
    expect(pieSamples).toHaveLength(0); expect(input.sampleFor(h.event(.1, 110))).toMatchObject({ source: "native", pressure: .65 });
    input.seal(); input.start(h.event(.32, 130, { type: "pointerdown" }));
    expect(input.history).toHaveLength(1); expect(input.sampleFor(h.event(.32, 130)).pressure).toBe(.32);
    pie.destroy(); input.destroy(); input.destroy(); expect(h.source.users).toBe(0); expect(h.source.releases).toBe(2); expect(h.listeners.size).toBe(0);
  });
});

describe("recognition and original-sidecar invariance", () => {
  test("ordinary primitive and symbol recognition/VDB agree for Standard and Handwriting; restored originals keep their factors", () => {
    const { GraphiteEngine } = require("../engine");
    const { DEFAULT_TEMPLATES } = require("../engine/symbol-catalog");
    const dense = vertices => vertices.slice(1).flatMap((b, side) => Array.from({ length: 24 }, (_, i) => {
      const a = vertices[side], t = i / 24; return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t };
    })).concat({ x: vertices.at(-1)[0], y: vertices.at(-1)[1] });
    const symbol = DEFAULT_TEMPLATES.templates.find(value => value.symbol === "{");
    const fixtures = [
      [dense([[0, 0], [400, 0]])], [dense([[0, 0], [150, 0], [150, 110], [0, 110], [0, 0]])],
      [dense([[0, 0], [220, 0], [195, -20], [220, 0], [195, 20]])],
      [Array.from({ length: 121 }, (_, i) => ({ x: 200 + 100 * Math.cos(i * Math.PI / 60), y: 200 + 80 * Math.sin(i * Math.PI / 60) }))],
      [Array.from({ length: 241 }, (_, i) => ({ x: i * 2, y: 25 * Math.sin(i * Math.PI * 6 / 240) }))],
      symbol.strokes.map(dense)
    ];
    const visualFree = value => JSON.parse(JSON.stringify(value, (key, data) => ["ink", "inkDynamics", "id", "createdAt", "originIds", "strokeIds", "sourceIds"].includes(key) ? undefined : data));
    for (const [fixtureIndex, paths] of fixtures.entries()) {
      const engines = ["standard", "handwriting"].map(penType => {
        const engine = new GraphiteEngine({ cellSize: 16, scratchErase: false, deferPrimitives: true, symbols: { enabled: true } });
        for (const [pathIndex, path] of paths.entries()) {
          const input = path.map((point, i) => ({ ...point, pressure: .2 + .7 * i / path.length, t: i * 8 }));
          const dynamics = new InkDynamicsSession("pen");
          for (const point of input) dynamics.accept(point, dynamics.input(point));
          engine.addStroke(input, { id: `source-${pathIndex}`, createdAt: 1000 + pathIndex * 300, startedAt: 1000 + pathIndex * 300,
            ink: { version: 1, width: 2, color: null, penType }, ...(penType === "handwriting" ? { inkDynamics: dynamics.seal() } : {}) });
        }
        engine.preparePrimitiveStrokes({ symbols: false }); engine.preparePrimitiveStrokes(); engine.compileWetStrokes();
        return engine;
      });
      expect(visualFree(engines[1].getContentStrokes()), String(fixtureIndex)).toEqual(visualFree(engines[0].getContentStrokes()));
      expect(engines[1].getNodes().map(node => node.vdb), String(fixtureIndex)).toEqual(engines[0].getNodes().map(node => node.vdb));
      for (const result of engines[1].getContentStrokes()) if (result.primitive || result.symbol) expect(result.inkDynamics).toBeUndefined();
      const loaded = new GraphiteEngine(engines[1].options); loaded.load(engines[1].serialize()); loaded.restoreAutomaticInk();
      const originals = loaded.getContentStrokes();
      for (const original of originals) {
        expect(original.inkDynamics?.factors).toHaveLength(original.points.length);
        expect(original.inkDynamics.factors).toEqual(original.points.map(point => pressureFactor(point.pressure)));
      }
    }
  });
});
