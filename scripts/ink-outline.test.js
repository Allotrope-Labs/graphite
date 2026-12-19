const { describe, test, expect } = require("bun:test");
const { InkPath, strokePathData, displayPathSegments } = require("../src/stroke-path");
const { InkOutlinePath, buildInkOutline, inkOutline, prepareStrokePath, inkPaintedBounds, diskSweep } = require("../src/ink-outline");
const { pressureFactor } = require("../src/ink-dynamics");

const points = Array.from({ length: 150 }, (_, i) => ({ x: i * 1.25, y: 5 * Math.sin(i / 12), t: i * 4, pressure: .5 }));
const factors = points.map((_, i) => pressureFactor((1 + Math.sin(i / 23)) / 2));
const stroke = (p = points, f = factors) => ({ points: p, ink: { version: 1, penType: "handwriting", width: 4, color: null },
  inkDynamics: { version: 1, profile: "handwriting-v1", source: "pressure", factors: f } });
const rounded = value => Math.round(value * 1000) / 1000;

// Independent SVG polygon/arc tessellation for winding and coverage assertions.
// Endpoint arc conversion follows the SVG implementation notes; generated paths
// use circular unrotated arcs, simplifying the center solution.
function polygons(d) {
  const tokens = d.match(/[MLAZ]|-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi) || [], paths = [];
  let i = 0, path = [], current;
  const point = () => ({ x: Number(tokens[i++]), y: Number(tokens[i++]) });
  while (i < tokens.length) {
    const command = tokens[i++];
    if (command === "M") { current = point(); path = [current]; }
    else if (command === "L") { current = point(); path.push(current); }
    else if (command === "A") {
      const rx = Number(tokens[i++]); i++; i++;
      const large = Number(tokens[i++]), sweep = Number(tokens[i++]), end = point();
      const dx = (current.x - end.x) / 2, dy = (current.y - end.y) / 2, chord = dx * dx + dy * dy;
      const radius = Math.max(rx, Math.sqrt(chord)), sign = large === sweep ? -1 : 1;
      const factor = chord ? sign * Math.sqrt(Math.max(0, (radius * radius - chord) / chord)) : 0;
      const center = { x: (current.x + end.x) / 2 + factor * dy, y: (current.y + end.y) / 2 - factor * dx };
      const start = Math.atan2(current.y - center.y, current.x - center.x);
      let angle = Math.atan2(end.y - center.y, end.x - center.x) - start;
      if (sweep && angle < 0) angle += 2 * Math.PI;
      if (!sweep && angle > 0) angle -= 2 * Math.PI;
      const count = Math.max(2, Math.ceil(Math.abs(angle) * 32));
      for (let j = 1; j <= count; j++) path.push({ x: center.x + radius * Math.cos(start + angle * j / count), y: center.y + radius * Math.sin(start + angle * j / count) });
      current = end;
    } else if (command === "Z") { paths.push(path); path = []; }
    else throw new Error(`Unexpected path command ${command}`);
  }
  return paths;
}
function signedArea(path) {
  return path.reduce((sum, a, i) => { const b = path[(i + 1) % path.length]; return sum + a.x * b.y - b.x * a.y; }, 0) / 2;
}
function winding(path, point) {
  let result = 0;
  for (let i = 0; i < path.length; i++) {
    const a = path[i], b = path[(i + 1) % path.length], side = (b.x - a.x) * (point.y - a.y) - (point.x - a.x) * (b.y - a.y);
    if (a.y <= point.y && b.y > point.y && side > 0) result++;
    if (a.y > point.y && b.y <= point.y && side < 0) result--;
  }
  return result;
}

describe("display centerline extraction", () => {
  test("Standard output retains explicit legacy command fixtures", () => {
    expect(strokePathData([{ x: 0, y: 0 }, { x: 2, y: 1 }, { x: 4, y: 0 }], true)).toBe("M 0 0 L 1 0.5 Q 2 1 3 0.5 L 4 0");
    expect(strokePathData([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 0 }], true)).toBe("M 0 0 L 5 0 L 10 0 L 5 0 L 0 0");
    expect(strokePathData([{ x: 1, y: 2 }, { x: 4, y: 5, move: true }], true)).toBe("M 1 2 L 1.01 2 M 4 5 L 4.01 5");
    expect(strokePathData([{ x: 1, y: 2 }], true)).toBe("M 1 2 L 1.01 2");
  });

  test("shared segments serialize byte-identically to the original InkPath, including corners/moves/taps", () => {
    const fixtures = [[], [{ x: 3.1252, y: 6.2342 }], points, [{ x: 0, y: 0 }, { x: 12, y: 0 }, { x: 0, y: 0 }, { x: 20, y: 10, move: true }, { x: 21, y: 11 }]];
    for (const fixture of fixtures) {
      let d = "";
      for (const segment of displayPathSegments(fixture)) {
        if (segment.type === "M") d += `${d ? " " : ""}M ${segment.to.x} ${segment.to.y}`;
        else if (segment.type === "L") d += ` L ${segment.to.x} ${segment.to.y}`;
        else d += ` Q ${segment.control.x} ${segment.control.y} ${segment.to.x} ${segment.to.y}`;
      }
      expect(d).toBe(new InkPath(fixture).data());
    }
  });
});

describe("filled variable-width round nib", () => {
  test("incremental tail construction and final construction agree after every accepted point", () => {
    const live = new InkOutlinePath(4);
    for (let i = 0; i < points.length; i++) {
      live.add(points[i], factors[i]);
      expect(live.data()).toBe(buildInkOutline(points.slice(0, i + 1), factors.slice(0, i + 1), 4));
      expect(live.data()).toBe(live.toString());
    }
    expect(inkOutline(stroke())).toBe(live.data());
  });

  test("dots and short/nested sweeps have round caps with full local pressure width", () => {
    const dot = stroke([{ x: 5, y: 7 }], [.31]), bounds = inkPaintedBounds(dot);
    expect(bounds).toEqual({ minX: 4.38, minY: 6.38, maxX: 5.63, maxY: 7.62 });
    const path = inkOutline(dot); expect(path).toContain(" A 0.62 0.62 ");
    const nested = diskSweep({ x: 0, y: 0, factor: .15 }, { x: .01, y: 0, factor: 1 }, 6);
    expect(nested.match(/A/g)).toHaveLength(2); expect(polygons(nested)[0].length).toBeGreaterThan(10);
    expect(signedArea(polygons(nested)[0])).toBeGreaterThan(28);
  });

  test("all pieces keep positive winding under arbitrary reversals and radius changes, avoiding cancellation holes", () => {
    for (let i = 0; i < 80; i++) {
      const a = { x: Math.cos(i) * 8, y: Math.sin(i) * 8, factor: .15 + .85 * (i % 7) / 6 };
      const b = { x: Math.cos(i + 1.3) * 8, y: Math.sin(i + 1.3) * 8, factor: 1 - .85 * (i % 5) / 4 };
      for (const pair of [[a, b], [b, a]]) for (const path of polygons(diskSweep(...pair, 6))) expect(signedArea(path)).toBeGreaterThan(0);
    }
    const cross = [{ x: -8, y: -8 }, { x: 8, y: 8 }, { x: -8, y: 8 }, { x: 8, y: -8 }, { x: -8, y: -8 }];
    const pieces = polygons(buildInkOutline(cross, cross.map(() => 1), 3));
    expect(pieces.every(piece => signedArea(piece) > 0)).toBe(true);
    expect(pieces.reduce((sum, piece) => sum + winding(piece, { x: .01, y: 0 }), 0)).toBeGreaterThan(1);
  });

  test("sparse variable-width sweeps cover every interpolated round footprint without spikes", () => {
    for (const [a, b] of [
      [{ x: 0, y: 0, factor: .15 }, { x: 12, y: 5, factor: 1 }],
      [{ x: 12, y: 5, factor: 1 }, { x: 0, y: 0, factor: .15 }],
      [{ x: 2, y: 1, factor: .15 }, { x: 2.001, y: 1, factor: 1 }]
    ]) {
      const path = polygons(diskSweep(a, b, 6))[0];
      for (let i = 0; i <= 20; i++) {
        const t = i / 20, center = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, r = 3 * (a.factor + (b.factor - a.factor) * t) * .98;
        for (let j = 0; j < 16; j++) expect(winding(path, { x: center.x + r * Math.cos(j * Math.PI / 8), y: center.y + r * Math.sin(j * Math.PI / 8) })).toBeGreaterThan(0);
      }
      const minX = Math.min(a.x - 3 * a.factor, b.x - 3 * b.factor), maxX = Math.max(a.x + 3 * a.factor, b.x + 3 * b.factor);
      for (const point of path) { expect(point.x).toBeGreaterThanOrEqual(minX - .002); expect(point.x).toBeLessThanOrEqual(maxX + .002); }
    }
  });

  test("loops/reversals/duplicate points/moves stay finite and never bridge separate subpaths", () => {
    const fixtures = [points.concat(points.slice().reverse()), [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }],
      [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 100, y: 100, move: true }, { x: 108, y: 100 }]];
    for (const fixture of fixtures) {
      const d = buildInkOutline(fixture, fixture.map((_, i) => .15 + (i % 2) * .85), 6);
      expect(d).not.toMatch(/NaN|Infinity|undefined/);
      expect(polygons(d).every(path => signedArea(path) > 0)).toBe(true);
    }
    const moves = polygons(buildInkOutline(fixtures[2], [1, 1, 1, 1], 2));
    expect(moves.reduce((sum, path) => sum + winding(path, { x: 54, y: 50 }), 0)).toBe(0);
  });
});

describe("render spec, invariance and transformed painted bounds", () => {
  test('buffered centerlines match incremental ink across moves, rounding ties and buffer boundaries',()=>{
    const buffer=new (require('../src/ink-outline').OutlineBuffer)();
    const samples=Array.from({length:4200},(_,i)=>({x:i*.8375-1050.0005,y:15*Math.sin(i*.15),move:i%47<2}));
    samples.splice(137,0,{x:99999999.9999,y:-100000000.005},{x:1e24,y:-.0005,move:true});
    for(const ink of [samples,points,samples.slice(0,1),[],samples.slice(46,49)]) {
      const expected=new InkPath(ink).data();
      expect(strokePathData(ink,true,buffer)).toBe(expected);
      expect(prepareStrokePath({points:ink}).d).toBe(expected);
    }
  });

  test('reused preview scratch matches pressure sweeps after rounding in transformed coordinates',()=>{
    const {PreviewOutline,OutlineBuffer}=require('../src/ink-outline');
    const preview=new PreviewOutline(), buffer=new OutlineBuffer();
    for(const samples of [[{x:-1.0005,y:.0005}], [{x:1.0004,y:2},{x:21.0004,y:2}],
      [{x:10,y:4},{x:10,y:4},{x:12,y:4},{x:10,y:4},{x:90,y:60,move:true},{x:70,y:6,move:true}],
      points.map((p,i)=>({...p,move:i%37===0})),points.concat(points.slice().reverse())]) {
      const ink=stroke(samples,samples.map((_,i)=>[.15,.9,.5,1][i%4]));
      for(const width of [.5,3.375]) {
        const original=prepareStrokePath(ink,width).d;
        for(const [scale,dx,dy] of [[1,0,0],[1,32,-17],[1,.0003,-.0005],[1,-1.125,32],[.73,0,12.004],[1.41,5,7],[3.75,0,0]]) {
          const origin={x:123.5,y:3.41}, transform={scale,dx,dy,origin};
          const d=preview.path(ink,width,scale,dx+origin.x*(1-scale),dy+origin.y*(1-scale),original);
          expect(d).toBe(prepareStrokePath(ink,width,{transform,buffer}).d);
        }
      }
    }
  });

  test('fractional translation rounds after moving, including the buffered preview',()=>{
    const {OutlineBuffer}=require('../src/ink-outline');
    const s=stroke([{x:1.0004,y:2},{x:21.0004,y:2}],[.6,1]);
    const original=prepareStrokePath(s,2).d;
    for(const dx of [1,.0003]){
      const transform={dx,dy:0,scale:1};
      const path=prepareStrokePath(s,2,{transform,buffer:new OutlineBuffer()});
      expect(path.d).toBe(new InkOutlinePath(s.points,[.6,1],2,{transform}).data());
      expect(path.d===original).toBe(dx===1);
      expect(inkPaintedBounds(s,2,{transform}).minX+dx).toBeCloseTo(dx===1?1.4:.401,10);
    }
  });
  test('measuring unmounted ink agrees exactly with full sweeps and leaves the rendered path intact',()=>{
    const samples=points.map((p,i)=>({...p,move:i%29===0}));
    for(const scale of [.25,1,1.49,3.6,-.98])for(const width of [.75,2,6.375]) {
      const s=stroke(samples,factors.slice()), transform={scale,dx:-.0035,dy:22.085,origin:{x:10.55,y:2034}};
      const live=new InkOutlinePath(samples,factors,width/Math.abs(scale),{transform});
      expect(inkPaintedBounds(s,width,{transform})).toEqual(live.bounds());
      expect(prepareStrokePath(s,width,{transform}).d).toBe(live.data());
      expect(inkPaintedBounds(s,width)).toEqual(new InkOutlinePath(samples,factors,width).bounds());
      expect(prepareStrokePath(s,width,{transform}).d).toBe(live.data());
    }
  });
  test("analytic arrows retain their curve controls through transforms and reload, with legacy path fallback", () => {
    const { GraphiteEngine }=require("../engine"),{ transformStroke }=require("../engine/tools/geometry");
    const engine=new GraphiteEngine({cellSize:16,scratchErase:false});
    const arrow=engine.addStroke([{x:0,y:0},{x:200,y:0},{x:175,y:-20},{x:200,y:0},{x:180,y:25}]);
    const transform={scale:1.7,dx:17,dy:-9,origin:{x:30,y:40}},result=transformStroke(arrow,transform);
    const p=point=>({x:30+(point.x-30)*1.7+17,y:40+(point.y-40)*1.7-9});
    expect(result.arrow.shaftCurve).toEqual(arrow.arrow.shaftCurve.map(p));
    expect(result.arrow.headCurve).toEqual(arrow.arrow.headCurve.map(p));
    engine.document.wetStrokes=[result];engine.document.rebuildIndexesAndGrid();
    const loaded=new GraphiteEngine();loaded.load(engine.serialize());
    expect(prepareStrokePath(loaded.getContentStrokes()[0])).toEqual(prepareStrokePath(result));
    const {shaftCurve,headCurve,...legacy}=result.arrow;
    const old={...result,arrow:legacy};
    expect(prepareStrokePath(old).d).toBe(strokePathData(legacy.shaft)+" "+strokePathData(legacy.head));
  });

  test("standard/legacy and canonical strokes retain the exact legacy path", () => {
    const standard = { ...stroke(), ink: { version: 1, penType: "standard", width: 2 } };
    expect(prepareStrokePath(standard)).toEqual({ d: strokePathData(points, true), outline: false });
    expect(prepareStrokePath({ points })).toEqual({ d: new InkPath(points).data(), outline: false });
    for (const extra of [{ primitive: "line" }, { primitive: "wave" }, { icon: "check" }, { symbol: { paths: [points], value: "•" } },
      { primitive: "arrow", arrow: { shaft: points.slice(0, 4), head: points.slice(4, 7) } }]) expect(prepareStrokePath({ ...stroke(), ...extra }).outline).toBe(false);
  });

  test("rendering is deterministic, does not change recognition points/timestamps/pressure/bbox or persisted sidecars", () => {
    const original = stroke(points.map(p => Object.freeze({ ...p })), factors.slice()); original.bbox = Object.freeze({ minX: 0, minY: -5, maxX: 187, maxY: 5 });
    Object.freeze(original.points); Object.freeze(original.inkDynamics.factors); Object.freeze(original.inkDynamics); Object.freeze(original);
    const before = JSON.stringify(original), one = prepareStrokePath(original);
    expect(one.outline).toBe(true); expect(prepareStrokePath(original)).toEqual(one); inkPaintedBounds(original);
    expect(JSON.stringify(original)).toBe(before);
  });

  test("scale-compensated outline preview agrees geometrically with commit and width modifiers", () => {
    const original = stroke([{ x: 0, y: 0 }, { x: 20, y: 5 }, { x: 40, y: 10 }], [.31, .65, 1]);
    for (const scale of [.5, 2, 4]) {
      const preview = prepareStrokePath(original, 6, { scale }), previewPolys = polygons(preview.d);
      const transformed = { ...original, points: original.points.map(point => ({ ...point, x: point.x * scale + 8, y: point.y * scale - 12 })) };
      const commitPolys = polygons(prepareStrokePath(transformed, 6).d);
      const extent = paths => paths.flat().reduce((box, point) => ({ minX: Math.min(box.minX, point.x), maxX: Math.max(box.maxX, point.x), minY: Math.min(box.minY, point.y), maxY: Math.max(box.maxY, point.y) }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
      const a = extent(previewPolys.map(path => path.map(point => ({ x: point.x * scale + 8, y: point.y * scale - 12 })))), b = extent(commitPolys);
      for (const key of Object.keys(a)) expect(a[key]).toBeCloseTo(b[key], 2);
    }
  });

  test("transform preview rounds the committed centerline at scale-sensitive corner thresholds", () => {
    // This small turn is Q before scaling but must be a corner after scaling.
    const original = stroke([{ x: .1234, y: .25 }, { x: 2.1234, y: 2.25 }, { x: 2.1234, y: 4.25 }], [.31, .65, .92]);
    for (const scale of [.5, 1.7, 4]) {
      const transform = { scale, dx: .1234, dy: -.2523, origin: { x: 1.123, y: 2.321 } };
      const tx = transform.dx + transform.origin.x * (1 - scale), ty = transform.dy + transform.origin.y * (1 - scale);
      const transformed = { ...original, points: original.points.map(point => ({ ...point, x: point.x * scale + tx, y: point.y * scale + ty })) };
      const preview = polygons(prepareStrokePath(original, 4, { transform }).d).flat(), committed = polygons(prepareStrokePath(transformed, 4).d).flat();
      const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      // Compare coverage rather than tessellation count: adaptive subdivisions
      // can be denser in local preview space without affecting the final shape.
      for (let i = 0; i < preview.length; i += 5) {
        const point = { x: preview[i].x * scale + tx, y: preview[i].y * scale + ty };
        expect(Math.min(...committed.map(other => distance(point, other)))).toBeLessThan(.025);
      }
    }
  });

  test('transformed segment cache agrees with streaming outlines and bounds at every sample break', () => {
    const s = stroke(points.map((p,i) => ({...p,move:i === 31 || i === 32 || i === 67})),factors.slice());
    for (let i = 0; i < 36; i++) {
      const scale = i < 24 ? 1 : .4 + i / 17;
      const width = i < 20 ? 4 : 5;
      const transform = {dx:i < 12 ? i : i * .31379,dy:i < 12 ? -i : -i * .26291,scale,origin:{x:5.276,y:-11.9}};
      if (i === 8) s.inkDynamics = {...s.inkDynamics,factors:factors.map((v,k)=>k===24 ? 1 : v)};
      const live = new InkOutlinePath([],[],width / scale,{transform});
      s.points.forEach((point,k)=>live.add(point,s.inkDynamics.factors[k]));
      expect(prepareStrokePath(s,width,{transform}).d).toBe(live.data());
      expect(inkPaintedBounds(s,width,{transform})).toEqual(live.bounds());
    }
  });

  test('buffered scale previews reproduce every SVG byte and bound across flushes, breaks and new samples',()=>{
    const {OutlineBuffer}=require('../src/ink-outline'),buffer=new OutlineBuffer();
    const samples=Array.from({length:850},(_,i)=>({x:(i-413)*.1875,y:7*Math.cos(i*.185),move:i%41===0}));
    samples.splice(30,0,{...samples[29]}, {x:1.4e10,y:-1.225e10,move:true}, {x:1.4e10+.01,y:-1.225e10}, {...samples[29],move:true});
    const s=stroke(samples,samples.map((_,i)=>.5+.49*Math.cos(i*.23)));
    for(const scale of [.01,.75,1.025,2.375,100]){
      const transform={scale,dx:-67.05143,dy:.612,origin:{x:-143.375,y:55.25}};
      const expected=new InkOutlinePath(samples,s.inkDynamics.factors,3/scale,{transform});
      const actual=new InkOutlinePath(samples,s.inkDynamics.factors,3/scale,{transform,buffer});
      expect(prepareStrokePath(s,3,{transform,buffer}).d===expected.data()).toBe(true);
      expect(actual.data()===expected.data()).toBe(true);expect(actual.bounds()).toEqual(expected.bounds());
      for(const path of [actual,expected])path.add({x:.25,y:-.125},.47);
      expect(actual.data()===expected.data()).toBe(true);expect(actual.bounds()).toEqual(expected.bounds());
    }
  });

  test("invalid factor sidecars fall back identically for outline and painted bounds", () => {
    const invalid = { ...stroke(), inkDynamics: { version: 1, profile: "handwriting-v1", source: "pressure", factors: [.15] } };
    const missing = { ...stroke(), inkDynamics: undefined };
    expect(prepareStrokePath(invalid)).toEqual(prepareStrokePath(missing));
    expect(inkPaintedBounds(invalid)).toEqual(inkPaintedBounds(missing));
  });

  test("immutable-stroke cache reuses geometry and invalidates on width, factor replacement, append and transform", () => {
    const s = stroke(points.slice(0, 8), factors.slice(0, 8));
    const d = prepareStrokePath(s).d, before = inkPaintedBounds(s);
    expect(prepareStrokePath(s).d).toBe(d);
    expect(inkPaintedBounds(s)).toEqual(before);
    expect(prepareStrokePath(s, 6).d).not.toBe(d);
    s.inkDynamics = { ...s.inkDynamics, factors: s.inkDynamics.factors.map(() => 1) };
    expect(prepareStrokePath(s).d).not.toBe(d);
    const replacement = prepareStrokePath(s).d;
    s.points.push({ x: 60, y: 70 }); s.inkDynamics.factors.push(1);
    expect(prepareStrokePath(s).d).not.toBe(replacement);
    const final = prepareStrokePath(s).d;
    expect(prepareStrokePath(s, 4, { scale: 2 }).d).not.toBe(final);
    expect(prepareStrokePath(s).d).toBe(final);
  });

  test("painted bounds enclose the actual outline, stay separate from recognition bbox, and reflect local widths", () => {
    const s = stroke([{ x: 0, y: 0 }, { x: 20, y: 0 }], [.15, 1]); s.bbox = { minX: 0, minY: 0, maxX: 20, maxY: 0 };
    const bounds = inkPaintedBounds(s, 6); expect(bounds.minX).toBeCloseTo(-.45, 8); expect(bounds.maxX).toBe(23);
    expect(s.bbox).toEqual({ minX: 0, minY: 0, maxX: 20, maxY: 0 });
    for (const path of polygons(inkOutline(s, 6))) for (const point of path) {
      expect(point.x).toBeGreaterThanOrEqual(bounds.minX - .001); expect(point.x).toBeLessThanOrEqual(bounds.maxX + .001);
      expect(point.y).toBeGreaterThanOrEqual(bounds.minY - .001); expect(point.y).toBeLessThanOrEqual(bounds.maxY + .001);
    }
  });

  test("live append does bounded tail work and never replays already accepted points", () => {
    const live = new InkOutlinePath(2), count = 12000;
    let calls = 0;
    const add = live.centerline.add.bind(live.centerline); live.centerline.add = (...args) => { calls++; return add(...args); };
    for (let i = 0; i < count; i++) live.add({ x: rounded(i * .7), y: rounded(Math.sin(i / 30) * 4) }, .65);
    expect(calls).toBe(count); expect(live.centerline.count).toBe(count);
    const d = live.data(); expect(d.length).toBeGreaterThan(count * 40); expect(live.data()).toBe(d);
  });
});
