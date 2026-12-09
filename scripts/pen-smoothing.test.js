const { describe, test, expect } = require("bun:test");
const { PenSmoothing, FILTER_PROFILE } = require("../src/pen-smoothing");
const { normalizePenSettings, PEN_DEFAULTS } = require("../src/pen-settings");

const alpha = (dt, cutoff) => 2 * Math.PI * dt * cutoff / (1 + 2 * Math.PI * dt * cutoff);
const points = Array.from({ length: 241 }, (_, i) => ({ x: i * 2, y: Math.sin(i * .31) * 9, t: i * 1000 / 120, pressure: .2 + i / 400 }));
const run = (value, input = points, zoom = 1) => { const filter = new PenSmoothing(value); return input.map(p => filter.update(p, p.t, zoom)); };

describe("pen smoothing", () => {
  test("normalization preserves zero, clamps numbers and defaults invalid saved data to 100%", () => {
    for (const value of [undefined, null, "0", NaN, Infinity, {}, true]) expect(normalizePenSettings({ smoothing: value })).toEqual(PEN_DEFAULTS);
    expect(normalizePenSettings()).toEqual(PEN_DEFAULTS);
    for (const [value, expected] of [[0, 0], [-10, 0], [50, 50], [100, 100], [200, 100]]) expect(normalizePenSettings({ smoothing: value }).smoothing).toBe(expected);
  });
  test("matches an independent equation-based vector reference and mixes only the output", () => {
    const full = run(100), half = run(50), raw = run(0);
    let x = points[0].x, y = points[0].y, vx = 0, vy = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (i) {
        const dt = (p.t - points[i - 1].t) / 1000, a = alpha(dt, FILTER_PROFILE.derivativeCutoff);
        vx = a * (p.x - points[i - 1].x) / dt + (1 - a) * vx;
        vy = a * (p.y - points[i - 1].y) / dt + (1 - a) * vy;
        const b = alpha(dt, FILTER_PROFILE.minCutoff + FILTER_PROFILE.beta * Math.hypot(vx, vy));
        x = b * p.x + (1 - b) * x; y = b * p.y + (1 - b) * y;
      }
      expect(full[i].x).toBeCloseTo(x, 10); expect(full[i].y).toBeCloseTo(y, 10);
      expect(half[i].x).toBeCloseTo((p.x + x) / 2, 10); expect(half[i].y).toBeCloseTo((p.y + y) / 2, 10);
      expect(raw[i]).toBe(p); expect(full[i].pressure).toBe(p.pressure); expect(full[i].t).toBe(p.t);
    }
  });
  test("rotation and document zoom leave the same screen-space result", () => {
    const base = run(100), angle = .73, c = Math.cos(angle), s = Math.sin(angle);
    const rotated = run(100, points.map(p => ({ ...p, x: p.x * c - p.y * s, y: p.x * s + p.y * c })));
    for (const zoom of [.25, 1, 4]) {
      const scaled = run(100, points.map(p => ({ ...p, x: p.x / zoom, y: p.y / zoom })), zoom);
      for (let i = 0; i < points.length; i++) {
        expect(scaled[i].x * zoom).toBeCloseTo(base[i].x, 9); expect(scaled[i].y * zoom).toBeCloseTo(base[i].y, 9);
        expect(rotated[i].x).toBeCloseTo(base[i].x * c - base[i].y * s, 9);
        expect(rotated[i].y).toBeCloseTo(base[i].x * s + base[i].y * c, 9);
      }
    }
  });
  test("suppresses jitter consistently at 60/120/240Hz with bounded fast-stroke lag", () => {
    for (const hz of [60, 120, 240]) {
      const jitter = Array.from({ length: hz * 2 }, (_, i) => ({ x: 100 + (i % 2 ? 1 : -1), y: 80, t: i * 1000 / hz }));
      const output = run(50, jitter).slice(hz);
      const rms = Math.sqrt(output.reduce((sum, p) => sum + (p.x - 100) ** 2, 0) / output.length);
      expect(rms).toBeLessThan(.6); expect(rms).toBeGreaterThan(.45);
      const line = Array.from({ length: hz }, (_, i) => ({ x: 1000 * i / hz, y: 0, t: i * 1000 / hz }));
      expect(line.at(-1).x - run(50, line).at(-1).x).toBeLessThan(5);
    }
  });
  test("suppresses 6–12Hz hand tremor while moving, without losing responsiveness or depending on delivery rate", () => {
    const rms = input => Math.sqrt(input.reduce((sum, p) => sum + p.y ** 2, 0) / input.length);
    for (const speed of [0, 30, 80, 160]) for (const frequency of [6, 8, 10, 12]) {
      const ratios = [];
      for (const hz of [60, 120, 240]) {
        const input = Array.from({ length: hz * 4 }, (_, i) => ({
          x: speed * i / hz, y: 1.5 * Math.sin(2 * Math.PI * frequency * i / hz), t: i * 1000 / hz
        }));
        const raw = input.slice(hz * 2), half = run(50, input).slice(hz * 2), full = run(100, input).slice(hz * 2);
        const ratio = rms(half) / rms(raw); ratios.push(ratio);
        expect(ratio).toBeLessThan(.69);
        expect(rms(full) / rms(raw)).toBeLessThan(.49);
      }
      expect(Math.max(...ratios) - Math.min(...ratios)).toBeLessThan(.045);
    }
    for (const hz of [60, 120, 240]) {
      const input = Array.from({ length: hz + 1 }, (_, i) => ({ x: 1000 * i / hz, y: 0, t: i * 1000 / hz }));
      const output = run(50, input);
      expect(Math.max(...output.map((p, i) => input[i].x - p.x))).toBeLessThan(11);
      const reversed = input.concat(input.slice(1).map(p => ({ ...p, x: 1000 - p.x, t: p.t + 1000 })));
      const turn = run(50, reversed);
      expect(turn[hz + Math.ceil(hz * .05)].x).toBeLessThan(turn[hz].x);
    }
  });
  test("short marks, loops and reversals stay finite, first point exact, endpoints filtered", () => {
    for (const input of [points.slice(0, 2), points.slice(0, 8), points, [...points, ...points.slice().reverse().map((p, i) => ({ ...p, t: 2010 + i * 8 }))]]) {
      const output = run(50, input); expect(output[0]).toEqual(input[0]);
      expect(output.every(p => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
      expect(output.at(-1).x).not.toBe(input.at(-1).x);
      if (input.length === 2) expect(output[1].x).toBeGreaterThan(input[1].x * .5);
    }
  });
  test("rejects invalid, duplicate and backward samples; handles coarse/missing clocks, gaps and resets", () => {
    const filter = new PenSmoothing(100), first = { x: 1, y: 2, t: .125 };
    expect(filter.update(first)).toEqual(first);
    expect(filter.update(first)).toBeNull(); expect(filter.update({ x: NaN, y: 2, t: 1 })).toBeNull();
    expect(filter.update({ x: 5, y: 7, t: 0 })).toBeNull();
    for (const t of [.125, undefined, NaN, 8.25]) {
      const p = filter.update({ x: 9, y: 6, t }); if (p) expect(Number.isFinite(p.x)).toBe(true);
    }
    expect(filter.update({ x: 20, y: 30, t: 1000 })).toEqual({ x: 20, y: 30, t: 1000 });
    filter.reset(); expect(filter.update(first)).toEqual(first);
    expect(filter.update({ ...first, move: true })).toEqual({ ...first, move: true });
  });
});
