const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { GraphiteDocument } = require("../engine/document");
const { createStroke, strokeSeparation } = require("../engine/geometry");
const waveContours = require("./fixtures/contours").waves;
const {
  detectEllipse,
  detectLine,
  detectShape,
  detectWave,
  ellipseContainsPoint,
  ellipseContainsStroke,
  ellipseStrokeCoverage,
  ellipseVdbCoverage,
  expandEllipseToStrokes,
  extractPrimitives
} = require("../engine/primitives");

function ellipsePoints(rx = 100, ry = rx, options = {}) {
  const { rotation = 0, count = 160, start = 0, turns = 1, noise = 0, uneven = false } = options;
  return Array.from({ length: count + 1 }, (_, index) => {
    const fraction = uneven ? (index / count) ** 2 : index / count;
    const angle = start + fraction * Math.PI * 2 * turns;
    const wobble = 1 + noise * Math.sin(angle * 7);
    const x = rx * Math.cos(angle) * wobble;
    const y = ry * Math.sin(angle) * wobble;
    return {
      x: x * Math.cos(rotation) - y * Math.sin(rotation),
      y: x * Math.sin(rotation) + y * Math.cos(rotation),
      t: index * 8
    };
  });
}

function pathPoints(vertices, steps = 30) {
  const points = [];
  for (let side = 1; side < vertices.length; side += 1) {
    for (let index = 0; index < steps; index += 1) {
      const fraction = index / steps;
      points.push({
        x: vertices[side - 1][0] + (vertices[side][0] - vertices[side - 1][0]) * fraction,
        y: vertices[side - 1][1] + (vertices[side][1] - vertices[side - 1][1]) * fraction,
        t: points.length * 8
      });
    }
  }
  const last = vertices[vertices.length - 1];
  points.push({ x: last[0], y: last[1], t: points.length * 8 });
  return points;
}

function wavePoints(options = {}) {
  const {
    length = 640,
    amplitude = 48,
    cycles = 3,
    rotation = 0,
    phase = 0,
    count = 280,
    noise = 0,
    reverse = false
  } = options;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const points = Array.from({ length: count + 1 }, (_, index) => {
    const fraction = index / count;
    const x = -length / 2 + fraction * length;
    const y = amplitude * Math.sin(Math.PI * 2 * cycles * fraction + phase) +
      noise * Math.sin(index * 1.7);
    return {
      x: x * cos - y * sin,
      y: x * sin + y * cos,
      t: index * 8
    };
  });
  if (!reverse) return points;
  return points.reverse().map((point, index) => ({ ...point, t: index * 8 }));
}

const circle = { cx: 0, cy: 0, rx: 100, ry: 100, rotation: 0 };
const line = (a, b) => createStroke([{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }]);

describe("shape recognition", () => {
  test("Undo keeps rejected lines, ellipses and waves raw through redo, older history, workers and reload",async()=>{
    const {BackgroundEngine}=require("../engine/background"),path=require("path");
    const cases=[["line",pathPoints([[0,0],[200,2]])],["ellipse",ellipsePoints(100,70,{noise:.025})],
      ["wave",wavePoints({length:160,amplitude:12,cycles:3})]];
    for(const workerFile of ["../engine/worker.js","../engine-worker.js"]){
      const worker=new BackgroundEngine(path.resolve(__dirname,workerFile));
      const run=async(engine,operation)=>engine.applyBackgroundResult(await worker.run(operation,engine.options,engine.document.captureState()),operation==="compile"?"compile":"preview");
      try{for(const background of [false,true])for(const [kind,points]of cases){
        const engine=new GraphiteEngine({cellSize:16,deferPrimitives:false,geometrySnap:false,gridSnap:false,scratchErase:false,arrowGestures:false,symbols:{enabled:false},smoothingCells:0,blockingMaxGapCells:0});
        engine.setCanvas({mode:"free-dots"});
        engine.addStroke(points.map(point=>({...point,x:point.x+400,y:point.y+300,pressure:.63})),{id:"rejected",createdAt:1000});
        const original=structuredClone(engine.getContentStrokes()[0].points);
        expect(engine.getContentStrokes()[0].primitive).toBeUndefined();
        if(background)await run(engine,"compile");else engine.compileWetStrokes();
        expect(engine.getContentStrokes()[0].primitive,`${kind}/${workerFile}/${background}`).toBe(kind);
        const assertRaw=current=>{const stroke=current.getContentStrokes().find(stroke=>stroke.id==="rejected");
          expect(stroke).toMatchObject({preserveInk:true,points:original});expect(stroke.primitive).toBeUndefined();
          expect(stroke.pendingPrimitive).toBeUndefined();expect(stroke.writingPending).toBeUndefined();};
        expect(engine.undo()).toBe("compile");assertRaw(engine);
        expect(engine.redo()).toBe("compile");expect(engine.getContentStrokes()[0].primitive).toBe(kind);
        expect(engine.undo()).toBe("compile");assertRaw(engine);
        expect(engine.undo()).toBe("stroke");expect(engine.getContentStrokes()).toHaveLength(0);
        expect(engine.redo()).toBe("stroke");assertRaw(engine);
        engine.addStroke(pathPoints([[900,700],[1100,702]]),{id:"new-line",createdAt:5000});
        engine.preparePrimitiveStrokes();for(const operation of ["primitive-preview","preview","compile"])await run(engine,operation);
        assertRaw(engine);expect(engine.getContentStrokes().find(stroke=>stroke.id==="new-line").primitive).toBe("line");
        const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());assertRaw(loaded);
        loaded.addStroke([{x:1200,y:900},{x:1215,y:915}],{id:"later-writing",createdAt:9000});
        loaded.preparePrimitiveStrokes();for(const operation of ["primitive-preview","preview","compile"])await run(loaded,operation);
        assertRaw(loaded);
      }}finally{worker.close();}
    }
  },30000);

  test("personal symbol calibration never disables live primitive recognition", () => {
    const { cleanSample } = require("../engine/symbol-templates");
    const { DEFAULT_TEMPLATES } = require("../engine/symbol-catalog");
    // A large calibration sign used to reserve every smaller stroke for symbols.
    const sample = cleanSample({ symbol: "#", strokes: DEFAULT_TEMPLATES.templates.find(s => s.symbol === "#").strokes
      .map(path => path.map(([x, y]) => [x * 3, y * 3])) });
    const cases = [
      ["wave", wavePoints({ length: 140, amplitude: 10, cycles: 3 })],
      ["angle", pathPoints([[0, 0], [115, 0], [115, 90]])],
      ["open-rectangle", pathPoints([[0, 0], [115, 0], [115, 90], [0, 90]])],
      ["rectangle", pathPoints([[0, 0], [115, 0], [115, 90], [0, 90], [0, 0]])],
      ["ellipse", ellipsePoints(75, 70)],
      ["line", pathPoints([[0, 0], [500, 3]])],
      ["arrow", pathPoints([[0, 0], [130, 0], [105, -20], [130, 0], [105, 20]])]
    ];
    for (const [kind, points] of cases) for (const cellSize of [16, 32]) {
      const engine = new GraphiteEngine({ cellSize, symbols: { enabled: true, samples: [sample] } });
      engine.addStroke(points, { id: kind });
      engine.preparePrimitiveStrokes();
      expect(engine.getContentStrokes()[0].primitive, `${kind}, cell ${cellSize}`).toBe(kind);
      engine.compileWetStrokes();
      expect(engine.getNodes()[0].primitive, kind).toBe(kind);
      const loaded = new GraphiteEngine({ symbols: { enabled: true, samples: [sample] } });
      loaded.load(engine.serialize());
      expect(loaded.getContentStrokes()[0].primitive, kind).toBe(kind);
    }
  });

  test("only fast strokes longer than 12 voxels straighten from their first point in every direction", () => {
    for(const angle of [0.12,Math.PI/2+0.12,Math.PI+0.12,Math.PI*1.5+0.12,Math.PI/4+0.12]) {
      const points=Array.from({length:41},(_,i)=>({x:75+i*6*Math.cos(angle),y:85+i*6*Math.sin(angle),t:i*4}));
      const fast=detectLine(createStroke(points),{cellSize:16});
      expect(fast.anchorStart).toBe(true);
      expect(fast.points[0]).toEqual(createStroke(points).points[0]);
      expect(Math.hypot(fast.points[1].x-75,fast.points[1].y-85)).toBeCloseTo(240,8);
      const slow=detectLine(createStroke(points.map((point)=>({...point,t:point.t*10}))),{cellSize:16});
      expect(slow.anchorStart).toBe(false);
      expect((slow.points[0].x+slow.points[1].x)/2).toBeCloseTo((points[0].x+points.at(-1).x)/2,8);
      expect((slow.points[0].y+slow.points[1].y)/2).toBeCloseTo((points[0].y+points.at(-1).y)/2,8);
      const untimed=detectLine(createStroke(points.map((point)=>({...point,t:0}))),{cellSize:16});
      expect(untimed.anchorStart).toBe(false);
      const short=detectLine(createStroke(points.slice(0,26)),{cellSize:16,lineMinVoxels:1});
      expect(short.anchorStart).toBe(false);
    }
    expect(detectLine(createStroke([{x:0,y:0,t:0},{x:192,y:0,t:100}]),{cellSize:16})).toBeNull();
  });

  test("line sensitivity changes deviation tolerance without changing minimum length", () => {
    const bowed=createStroke(Array.from({length:121},(_,index)=>({x:index*2.5,y:20*Math.sin(index/120*Math.PI),t:index*16})));
    expect(detectLine(bowed,{cellSize:16,lineSensitivity:1})).toBeNull();
    expect(detectLine(bowed,{cellSize:16,lineSensitivity:2})).not.toBeNull();
    const straighter=createStroke(bowed.points.map((point)=>({...point,y:point.y/2.5})));
    expect(detectLine(straighter,{cellSize:16,lineSensitivity:0.5})).toBeNull();
    expect(detectLine(straighter,{cellSize:16,lineSensitivity:1})).not.toBeNull();
    expect(detectLine(line([0,0],[100,0]),{cellSize:16,lineSensitivity:2})).toBeNull();
    for(const operation of ["preview","compile"]) {
      const engine=new GraphiteEngine({cellSize:16,lineSensitivity:0.5});
      engine.addStroke(bowed.points);engine.preparePrimitiveStrokes();
      expect(engine.getWetStrokes()[0].primitive).toBeUndefined();
      engine.configure({lineSensitivity:2});
      if(operation==="preview") engine.preparePrimitiveStrokes();else engine.compileWetStrokes();
      expect(engine.getContentStrokes()[0].primitive).toBe("line");
    }
  });

  test("circles and ellipses keep their form across VDB resolutions and pen speeds", () => {
    for (const cellSize of [8, 16, 32, 48]) {
      for (const rx of [100, 160, 260]) {
        for (const start of [0, 0.4, Math.PI / 2]) {
          const stroke = createStroke(ellipsePoints(rx, 100, { start, noise: 0.025, uneven: true }));
          expect(detectShape(stroke, { cellSize })).toBeNull();
          expect(detectEllipse(stroke, { cellSize })?.kind).toBe("ellipse");
          expect(extractPrimitives([stroke], { cellSize }).shapes[0]?.shape.kind).toBe("ellipse");
        }
      }
    }
  });

  test("rotated elongated ellipses have accurate radii and center", () => {
    const stroke = createStroke(ellipsePoints(320, 80, { rotation: 0.7, uneven: true }));
    const result = detectEllipse(stroke);
    expect(result).not.toBeNull();
    expect(result.ellipse.rx).toBeCloseTo(320, 0);
    expect(result.ellipse.ry).toBeCloseTo(80, 0);
    expect(Math.hypot(result.ellipse.cx, result.ellipse.cy)).toBeLessThan(0.5);
  });

  test("small circles are not simplified into squares", () => {
    for (const radius of [18, 25, 40]) {
      const stroke = createStroke(ellipsePoints(radius));
      expect(detectShape(stroke, { cellSize: 8 })).toBeNull();
      expect(detectEllipse(stroke, { cellSize: 8 })?.kind).toBe("ellipse");
    }
  });

  test("pen loops with a seam overlap compile as ellipses in either direction", () => {
    for (let index=0;index<9;index++) {
      const points = ellipsePoints(70+index*8, 64, {turns:1.04+.01*index, rotation:index*.17, count:32, noise:.025});
      for (const path of [points, points.slice().reverse()]) {
        const engine = new GraphiteEngine({cellSize:16, deferPrimitives:true});
        engine.addStroke(path);
        engine.compileWetStrokes();
        const [stroke] = engine.getContentStrokes();
        expect(stroke.primitive, `pen loop ${index + 1}`).toBe("ellipse");
        expect(stroke.originalStrokes[0].points).toHaveLength(points.length);
      }
    }
  });

  test("a seam overlap cannot turn a letter, a spiral or a long retrace into an ellipse", () => {
    const spiral = ellipsePoints(100, 100, {turns:1.2}).map(({x,y,t}, i) => ({x:x*(1+i/180),y:y*(1+i/180),t}));
    for (const points of [ellipsePoints(23, 16, {turns:1.1}), spiral, ellipsePoints(100, 80, {turns:1.36})]) {
      expect(detectEllipse(createStroke(points), {cellSize:16, ellipseSensitivity:2})).toBeNull();
    }
  });

  test("noisy and sparsely sampled ellipses are not mistaken for rough rectangles", () => {
    for (const rx of [80, 160, 280]) {
      for (const rotation of [0, 0.3, 0.7]) {
        for (const count of [24, 80, 160]) {
          for (const turns of [0.96, 1, 1.06]) {
            const stroke = createStroke(ellipsePoints(rx, 80, { rotation, count, turns, noise: 0.035 }));
            expect(detectShape(stroke, { cellSize: 16 })).toBeNull();
          }
        }
      }
    }
  });

  test("rectangles are checked against their original sides, even when started mid-side", () => {
    for (const width of [100, 200, 400]) {
      for (const vertices of [
        [[0, 0], [width, 0], [width, 100], [0, 100], [0, 0]],
        [[width / 2, 0], [width, 0], [width, 100], [0, 100], [0, 0], [width / 2, 0]]
      ]) {
        const stroke = createStroke(pathPoints(vertices));
        expect(detectShape(stroke)?.kind).toBe("rectangle");
        for (const ellipseSensitivity of [0.5, 1, 2]) {
          expect(detectEllipse(stroke, { ellipseSensitivity })).toBeNull();
        }
      }
    }
  });

  test("dwelling at a corner does not bias recognition", () => {
    const points = pathPoints([[0, 0], [200, 0], [200, 120], [0, 120], [0, 0]]);
    points.splice(30, 0, ...Array.from({ length: 100 }, () => ({ ...points[30] })));
    expect(detectShape(createStroke(points))?.kind).toBe("rectangle");
    expect(detectEllipse(createStroke(points))).toBeNull();
  });

  test("hand-drawn rectangles tolerate minor jitter without turning into ellipses", () => {
    const points = pathPoints([[0, 0], [220, 0], [220, 140], [0, 140], [0, 0]]);
    const noisy = points.map((point, index) => ({
      ...point,
      x: point.x + Math.sin(index * 1.7) * 2,
      y: point.y + Math.sin(index * 0.9) * 2
    }));
    expect(detectShape(createStroke(noisy))?.kind).toBe("rectangle");
    expect(detectEllipse(createStroke(noisy), { ellipseSensitivity: 2 })).toBeNull();
  });

  test("slightly tilted rectangles keep their straight sides", () => {
    const angle = Math.PI / 15;
    const points = pathPoints([[100, 0], [200, 0], [200, 120], [0, 120], [0, 0], [100, 0]])
      .map((point) => ({
        ...point,
        x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
        y: point.x * Math.sin(angle) + point.y * Math.cos(angle)
      }));
    expect(detectShape(createStroke(points))?.kind).toBe("rectangle");
    expect(detectEllipse(createStroke(points), { ellipseSensitivity: 2 })).toBeNull();
  });

  test("rectangles tolerate an unfinished last side, seam overlap and bowed edges", () => {
    for (const vertices of [
      [[0, 0], [220, 0], [220, 140], [0, 140], [0, 22]],
      [[0, 0], [220, 0], [220, 140], [0, 140], [0, 0], [32, 0]],
      [[100, 0], [220, 0], [220, 140], [0, 140], [0, 0], [125, 0]]
    ]) {
      const points = pathPoints(vertices).map((point, index) => ({
        ...point, x: point.x + Math.sin(index * 0.15) * 4,
        y: point.y + Math.sin(index * 0.23) * 3
      }));
      expect(detectShape(createStroke(points))?.kind).toBe("rectangle");
      expect(detectEllipse(createStroke(points), { ellipseSensitivity: 2 })).toBeNull();
    }
  });

  test("rough rectangles with skewed sides and a seam tail remain rectangles", () => {
    for (const vertices of [
      [[0, 0], [215, 6], [222, 145], [-4, 137], [2, 18]],
      [[0, 0], [215, 6], [222, 145], [-4, 137], [2, -3], [28, 4]],
      [[0, 0], [140, 5], [148, 145], [4, 138], [-4, -5], [18, 6]]
    ]) {
      const stroke = createStroke(pathPoints(vertices));
      expect(detectShape(stroke)?.kind).toBe("rectangle");
      expect(detectEllipse(stroke, { ellipseSensitivity: 2 })).toBeNull();
    }
  });

  test("uneven corners and small closing gaps still produce rectangles", () => {
    const examples = Array.from({length:13}, (_,i) => {
      const w=72+7*i, h=60+13*(i%5), e=i%4;
      const outline=[[0,0],[w,1+e],[w-e,h],[1,h+e],[0,e]];
      return i%2 ? outline.reverse() : outline;
    });
    for (const vertices of examples) {
      const stroke = createStroke(pathPoints(vertices));
      expect(detectShape(stroke, { cellSize: 16 })?.kind).toBe("rectangle");
      expect(detectEllipse(stroke, { cellSize: 16, ellipseSensitivity: 2 })).toBeNull();
    }
  });

  test("recognition remains stable at large canvas coordinates and in reverse direction", () => {
    const points = ellipsePoints(160, 80, { rotation: 0.3, noise: 0.02 }).reverse()
      .map((point, index) => ({ ...point, x: point.x + 1e7, y: point.y + 1e7, t: index * 4 }));
    const ellipse = detectEllipse(createStroke(points))?.ellipse;
    expect(ellipse).toBeDefined();
    expect(Math.abs(ellipse.cx - 1e7)).toBeLessThan(1);
    expect(Math.abs(ellipse.cy - 1e7)).toBeLessThan(1);
  });

  test("open corners and rectangles remain supported", () => {
    expect(detectShape(createStroke(pathPoints([[0, 0], [200, 0], [200, 120]])))?.kind).toBe("angle");
    expect(detectShape(createStroke(pathPoints([[0, 0], [200, 0], [200, 120], [0, 120]])))?.kind).toBe("open-rectangle");
  });

  test("a bowed arm, a tilted stem and a short pen-up hook still form right angles", () => {
    for (const vertices of [
      [[814,197],[820,250],[815,345],[906,330],[998,337]],
      [[598,203],[573,288],[628,294],[638,288]],
      [[701,462],[704,428],[694,387],[638,401],[569,407]],
      [[1659,635],[1658,729],[1580,736],[1585,734]]
    ]) {
      for (const order of [vertices,vertices.slice().reverse()]) {
        const result=detectShape(createStroke(pathPoints(order)),{cellSize:16});
        expect(result?.kind).toBe("angle");
        const [a,b,c]=result.points;
        expect(Math.abs((a.x-b.x)*(c.x-b.x)+(a.y-b.y)*(c.y-b.y))).toBe(0);
      }
    }
  });

  test("arcs, repeated loops and angular closed shapes are not ellipses", () => {
    const hexagon = Array.from({ length: 7 }, (_, index) => [
      120 * Math.cos(index * Math.PI / 3), 120 * Math.sin(index * Math.PI / 3)
    ]);
    for (const points of [
      ellipsePoints(100, 100, { turns: 0.75 }),
      ellipsePoints(100, 100, { turns: 2 }),
      pathPoints([[0, -120], [120, 100], [-120, 100], [0, -120]]),
      pathPoints([[0, -120], [120, 0], [0, 120], [-120, 0], [0, -120]]),
      pathPoints(hexagon)
    ]) {
      expect(detectEllipse(createStroke(points), { ellipseSensitivity: 2 })).toBeNull();
    }
  });
});

describe("wave recognition", () => {
  test('angular and rounded m/w stay handwriting at pen-up and after compilation', () => {
    const examples = [
      pathPoints([[0,0],[12,27],[24,3],[36,27],[48,0]]),
      pathPoints([[0,0],[3,22],[7,27],[10,26],[18,6],[22,4],[26,22],[30,27],[34,24],[43,0]]),
      pathPoints([[0,0],[2,24],[8,8],[14,0],[19,3],[22,25],[27,8],[32,2],[39,3],[43,25]]),
      pathPoints([[0,24],[4,5],[10,0],[16,5],[22,23],[29,2],[35,0],[42,4],[46,24],[52,17]]),
      Array.from({length:121},(_,i)=>({x:i*.4,y:22*Math.abs(Math.sin(i*Math.PI/60)),t:i*5})),
      wavePoints({length:62,amplitude:12,cycles:2,phase:Math.PI/2})
    ];
    for (const points of examples) for (const sign of [-1,1]) for (const scale of [1,2]) {
      const raw = points.map(({x,y,t})=>({x:scale*(x-.15*y),y:sign*scale*(y+.15*x),t}));
      const stroke = createStroke(raw);
      for (const wavePreset of ['strict','standard','soft']) {
        expect(detectWave(stroke,{cellSize:16,wavePreset})?.kind).toBeUndefined();
        expect(detectWave(createStroke(raw.slice().reverse()),{cellSize:16,wavePreset})?.kind).toBeUndefined();
      }
      const e = new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false});
      expect(e.addStroke(raw,{id:'letter'}).primitive).toBeUndefined();
      e.preparePrimitiveStrokes();e.compileWetStrokes();
      expect(e.getContentStrokes()[0].points).toEqual(stroke.points);
    }
  });

  test('short waves crossing the baseline and long waves starting at a peak still fit',()=>{
    for(const options of [{length:70,amplitude:11,cycles:2},{length:76,amplitude:10,cycles:1.5},
        {length:70,amplitude:11,cycles:2.5},{length:70,amplitude:11,cycles:2.5,phase:Math.PI/2},
        {length:230,amplitude:12,cycles:2,phase:Math.PI/2},
        {length:85,amplitude:12,cycles:3,phase:-Math.PI/2}]){
      expect(detectWave(createStroke(wavePoints(options)),{cellSize:16})?.kind).toBe('wave');
    }
  });

  test("smooth sine waves are recognized regardless of tilt", () => {
    for (const rotation of [0, 0.35, -0.6, Math.PI / 2, 2.1]) {
      for (const cycles of [1.5, 2.5, 4]) {
        const stroke = createStroke(wavePoints({ rotation, cycles }));
        const wave = detectWave(stroke, { cellSize: 16 });
        expect(wave).not.toBeNull();
        expect(wave.kind).toBe("wave");
        expect(wave.cycles).toBeCloseTo(cycles, 1);
        expect(wave.amplitude).toBeCloseTo(48, 0);
        expect(detectShape(stroke, { cellSize: 16 })).toBeNull();
        expect(detectEllipse(stroke, { cellSize: 16 })).toBeNull();
        expect(detectLine(stroke, { cellSize: 16 })).toBeNull();
      }
    }
  });

  test("tilted, noisy and reversed waves keep their sine form", () => {
    for (const reverse of [false, true]) {
      for (const noise of [0, 2.5, 5]) {
        const stroke = createStroke(wavePoints({ rotation: 0.8, noise, cycles: 2.5, reverse }));
        const wave = detectWave(stroke, { cellSize: 16 });
        expect(wave).not.toBeNull();
        expect(wave.kind).toBe("wave");
        expect(wave.wave.score).toBeGreaterThan(0.9);
        expect(wave.wave.peakSpread).toBeGreaterThan(0.5);
        expect(wave.points.length).toBeGreaterThanOrEqual(48);
      }
    }
  });

  test("real uneven waves survive rotation, reversal and large canvas coordinates", () => {
    for (const contour of waveContours) {
      for (const rotation of [0, 0.8]) {
        for (const reverse of [false, true]) {
          const points = contour.map(([x, y]) => ({
            x: 1e7 + x * Math.cos(rotation) - y * Math.sin(rotation),
            y: 1e7 + x * Math.sin(rotation) + y * Math.cos(rotation)
          }));
          if (reverse) points.reverse();
          const wave = detectWave(createStroke(points), { cellSize: 16 });
          expect({ example: waveContours.indexOf(contour), rotation, reverse, kind: wave?.kind })
            .toEqual({ example: waveContours.indexOf(contour), rotation, reverse, kind: "wave" });
          expect(wave.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.t))).toBe(true);
          expect(wave.wave.cycles).toBeGreaterThanOrEqual(1.5);
          expect(wave.wave.cycles).toBeLessThanOrEqual(20);
          for (const index of [0, -1]) {
            const a = wave.points.at(index);
            const b = points.at(index);
            expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(5);
          }
        }
      }
    }
  });

  test("waves with changing wavelength and decaying amplitude are still waves", () => {
    const points = Array.from({ length: 501 }, (_, index) => {
      const u = index / 500;
      return { x: u * 320, y: 16 * (1 - 0.65 * u) * Math.sin(2 * Math.PI * (2 * u + 3 * u * u)), t: index * 8 };
    });
    const wave = detectWave(createStroke(points), { cellSize: 16 });
    expect(wave?.kind).toBe("wave");
    expect(wave.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
    const early = wave.points.filter((point) => point.x < 100).map((point) => point.y);
    const late = wave.points.filter((point) => point.x > 220).map((point) => point.y);
    expect(Math.max(...early) - Math.min(...early)).toBeGreaterThan((Math.max(...late) - Math.min(...late)) * 1.4);
  });

  test("uneven waves become moderately more regular in spacing and height", () => {
    const anchors = [
      [0, 0], [22, 14], [62, -8], [115, 20], [137, -16], [180, 11], [206, -19],
      [241, 18], [260, -11], [287, 14], [302, -20], [325, 21], [340, -13], [355, 0]
    ];
    const points = [];
    for (let side = 1; side < anchors.length; side += 1) {
      const [ax, ay] = anchors[side - 1];
      const [bx, by] = anchors[side];
      for (let step = side === 1 ? 0 : 1; step <= 30; step += 1) {
        const u = step / 30;
        points.push({ x: ax + (bx - ax) * u, y: ay + (by - ay) * (1 - Math.cos(Math.PI * u)) / 2, t: points.length * 8 });
      }
    }
    function measure(points) {
      const peaks = points.filter((point, index) => index > 0 && index < points.length - 1 &&
        (point.y - points[index - 1].y) * (points[index + 1].y - point.y) < 0);
      const gaps = peaks.slice(1).map((point, index) => point.x - peaks[index].x);
      const swings = peaks.slice(1).map((point, index) => Math.abs(point.y - peaks[index].y));
      const variation = (values) => {
        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
        return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length) / mean;
      };
      return { peaks, spacing: variation(gaps), height: variation(swings) };
    }
    const wave = detectWave(createStroke(points), { cellSize: 16 });
    expect(wave?.kind).toBe("wave");
    const before = measure(points);
    const after = measure(wave.points);
    expect(after.peaks.length).toBe(before.peaks.length);
    expect(after.spacing).toBeLessThan(before.spacing * 0.8);
    expect(after.height).toBeLessThan(before.height * 0.85);
    expect(after.spacing).toBeGreaterThan(before.spacing * 0.2);
    expect(after.height).toBeGreaterThan(before.height * 0.2);
    expect(Math.hypot(wave.points[0].x, wave.points[0].y)).toBeLessThan(3);
    expect(Math.hypot(wave.points.at(-1).x - 355, wave.points.at(-1).y)).toBeLessThan(3);
    expect(wave.points.every((point, index) => index === 0 || point.t >= wave.points[index - 1].t)).toBe(true);
  });

  test("extractPrimitives emits a wave primitive with a smoothed stroke", () => {
    const stroke = createStroke(wavePoints({ rotation: -0.4, cycles: 3 }));
    const result = extractPrimitives([stroke], { cellSize: 16 });
    expect(result.lines).toHaveLength(0);
    expect(result.textStrokes).toHaveLength(0);
    expect(result.shapes).toHaveLength(1);
    const [{ stroke: smoothed, shape }] = result.shapes;
    expect(shape.kind).toBe("wave");
    expect(smoothed.primitive).toBe("wave");
    expect(smoothed.barrier).toBe(false);
    expect(shape.cycles).toBeCloseTo(3, 1);
    expect(shape.wave.wavelength).toBeCloseTo(640 / 3, 0);
  });

  test("straight lines, single bends and irregular squiggles are not waves", () => {
    const straight = createStroke(Array.from({ length: 80 }, (_, index) => ({
      x: index * 6,
      y: Math.sin(index * 0.9) * 2.5,
      t: index * 8
    })));
    expect(detectWave(straight, { cellSize: 16 })).toBeNull();
    expect(detectLine(straight, { cellSize: 16 })).not.toBeNull();

    const arc = createStroke(Array.from({ length: 80 }, (_, index) => ({
      x: index * 6,
      y: Math.sin(index / 79 * Math.PI) * 36,
      t: index * 8
    })));
    expect(detectWave(arc, { cellSize: 16 })).toBeNull();

    const squiggle = createStroke(pathPoints([
      [0, 0], [50, 34], [80, -12], [150, 48], [170, -30],
      [260, 14], [250, -48], [340, 8], [330, -55], [420, 20]
    ], 18));
    expect(detectWave(squiggle, { cellSize: 16 })).toBeNull();
  });

  test("sharp zigzags and waves confined to a small part of a line stay ink", () => {
    const zigzag = pathPoints(Array.from({ length: 17 }, (_, index) => [
      index * 25, index % 2 ? 20 : -20
    ]), 16);
    const localWave = wavePoints({ length: 100, amplitude: 14, cycles: 3 })
      .concat(pathPoints([[50, 0], [550, 0]], 100).slice(1));
    for (const points of [zigzag, localWave, ellipsePoints(100)]) {
      expect(detectWave(createStroke(points), { cellSize: 16 })?.kind).toBeUndefined();
    }
  });

  test("tiny jitter and excessively dense oscillations are not promoted by the bend fallback", () => {
    for (const options of [
      { length: 400, amplitude: 1, cycles: 6, noise: 0.5 },
      { length: 640, amplitude: 12, cycles: 28 },
      { length: 40, amplitude: 8, cycles: 6 }
    ]) {
      expect(detectWave(createStroke(wavePoints(options)), { cellSize: 16 })?.kind).toBeUndefined();
    }
  });

  test("wave previews survive preparation and compilation", () => {
    const engine = new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0 });
    engine.addStroke(wavePoints({ rotation: 0.5, cycles: 2.5 }));
    engine.preparePrimitiveStrokes();
    const preview = engine.getWetStrokes().find((stroke) => stroke.primitive === "wave");
    expect(preview).toBeDefined();
    expect(preview.wave.cycles).toBeCloseTo(2.5, 1);
    const record = engine.compileWetStrokes();
    const node = record.nodes.find((item) => item.primitive === "wave");
    expect(node).toBeDefined();
    expect(node.kind).toBe("shape");
    expect(node.wave.cycles).toBeCloseTo(2.5, 1);
  });

  test("wave geometry and metadata remain stable through preview, compile, history and reload", () => {
    for (const contour of waveContours) {
      const settings = { cellSize: 16, paddingCells: 1, smoothingCells: 3, blockingMaxGapCells: 16 };
      const engine = new GraphiteEngine(settings);
      const direct = new GraphiteEngine(settings);
      const points = contour.map(([x, y]) => ({ x, y }));
      engine.addStroke(points);
      direct.addStroke(points);
      engine.preparePrimitiveStrokes();
      const preview = engine.getWetStrokes()[0];
      expect({ example: waveContours.indexOf(contour), kind: preview.primitive })
        .toEqual({ example: waveContours.indexOf(contour), kind: "wave" });
      const geometry = JSON.parse(JSON.stringify(preview.points));
      const metadata = { ...preview.wave };
      for (let pass = 0; pass < 3; pass += 1) engine.preparePrimitiveStrokes();
      expect(engine.getWetStrokes()[0].points).toEqual(geometry);
      const wetReload = new GraphiteEngine(settings);
      wetReload.load(engine.serialize());
      wetReload.compileWetStrokes();
      engine.compileWetStrokes();
      direct.compileWetStrokes();
      for (const compiled of [engine, direct, wetReload]) {
        const node = compiled.getNodes()[0];
        expect(node.primitive).toBe("wave");
        expect(node.wave).toEqual(metadata);
        expect(node.strokes[0].points).toEqual(geometry);
      }
      expect(engine.undo()).toBe("compile");
      expect(engine.redo()).toBe("compile");
      const loaded = new GraphiteEngine(settings);
      loaded.load(engine.serialize());
      expect(loaded.getNodes()[0].wave).toEqual(metadata);
      expect(loaded.getNodes()[0].strokes[0].wave).toEqual(metadata);
      expect(loaded.getNodes()[0].strokes[0].points).toEqual(geometry);
    }
  });
});

const visibleEllipseGap = 10;
const centrelineGap = visibleEllipseGap + 2; // Two default 2 px lines.

// The polygon needs a little extra room where the end cap meets a sloped edge.
function expectTightFit(edge, tip) {
  expect(edge - tip).toBeGreaterThanOrEqual(centrelineGap - 1e-6);
  expect(edge - tip).toBeLessThan(centrelineGap + 0.2);
}

describe("stroke-based ellipse expansion", () => {
  test("grows only the needed local side, including rotated ellipses and repeated previews", () => {
    for (const rotation of [0, .63, Math.PI / 2]) for (const axis of ["x", "y"]) for (const sign of [-1, 1]) {
      const base = { cx:3500, cy:-2400, rx:100, ry:60, rotation };
      const p = (x, y) => ({ x:base.cx + x * Math.cos(rotation) - y * Math.sin(rotation),
        y:base.cy + x * Math.sin(rotation) + y * Math.cos(rotation) });
      const radius = axis === "x" ? base.rx : base.ry;
      const stroke = createStroke([radius - 10, radius + 12].map(value =>
        axis === "x" ? p(sign * value, 0) : p(0, sign * value)));
      const result = expandEllipseToStrokes(base, [stroke]);
      const dx = result.ellipse.cx - base.cx, dy = result.ellipse.cy - base.cy;
      const center = axis === "x" ? dx * Math.cos(rotation) + dy * Math.sin(rotation) : -dx * Math.sin(rotation) + dy * Math.cos(rotation);
      const grownRadius = axis === "x" ? result.ellipse.rx : result.ellipse.ry;
      expectTightFit(sign * center + grownRadius, radius + 12);
      expect(strokeSeparation(result, stroke).distance).toBeGreaterThanOrEqual(centrelineGap - 1e-6);
      expect(sign * center - grownRadius).toBeCloseTo(-radius, 6);
      expect(axis === "x" ? result.ellipse.ry : result.ellipse.rx).toBe(axis === "x" ? base.ry : base.rx);
      expect(ellipseContainsStroke(result.ellipse, stroke)).toBe(true);
      expect(expandEllipseToStrokes(result.ellipse, [stroke], { baseEllipse:base }).ellipse).toEqual(result.ellipse);
    }
  });

  test("boundary dots and visible symbol paths count as ink, with no connection across pen lifts", () => {
    const dot = createStroke([{ x:100, y:0 }]);
    const fitted = expandEllipseToStrokes(circle, [dot]).ellipse;
    expectTightFit(fitted.cx + fitted.rx, 100);
    const symbol = { ...line([400, 0], [600, 0]), primitive:"symbol",
      symbol:{ paths:[[{ x:95, y:0 }, { x:108, y:0 }]] } };
    const expanded = expandEllipseToStrokes(circle, [symbol]).ellipse;
    expectTightFit(expanded.cx + expanded.rx, 108);
    expect(ellipseContainsStroke(expanded, symbol)).toBe(true);
    symbol.symbol = { paths:[[{ x:-110, y:90 }], [{ x:110, y:90 }]] };
    expect(expandEllipseToStrokes(circle, [symbol]).ellipse).toEqual(circle);
  });

  test("mostly enclosed real ink selects short disconnected accents despite a large sparse VDB", () => {
    const local = [line([20, 0], [30, 0]), line([40, 0], [50, 0]), line([60, 0], [70, 0])];
    const accent = line([104, 0], [110, 0]);
    const strokes = local.concat(accent), group = { strokes, vdb:{ cellSize:100, cells:[[0, 0], [1, 0], [2, 0]] } };
    expect(ellipseVdbCoverage(circle, group.vdb)).toBeLessThan(.7);
    const fitted = expandEllipseToStrokes(circle, strokes, { groups:[group] }).ellipse;
    expectTightFit(fitted.cx + fitted.rx, 110);
    expect(ellipseContainsStroke(fitted, accent)).toBe(true);
  });

  test("ink inside the drawn loop remains content when the ideal ellipse cuts across a local bulge", () => {
    const enclosurePoints = ellipsePoints(100, 100).map(point => ({ ...point,
      x:point.x > 80 ? point.x + 14 * (point.x - 80) / 20 : point.x }));
    const stroke = line([105, 0], [110, 0]);
    expect(expandEllipseToStrokes(circle, [stroke]).ellipse).toEqual(circle);
    const fitted = expandEllipseToStrokes(circle, [stroke], { enclosurePoints }).ellipse;
    expectTightFit(fitted.cx + fitted.rx, 110);
    expect(fitted.cx - fitted.rx).toBeCloseTo(-100, 6);
  });

  test("crossing segments are measured by length, independent of point density", () => {
    expect(ellipseStrokeCoverage(circle, line([-200, 0], [200, 0]))).toBeCloseTo(0.5, 6);
    expect(ellipseStrokeCoverage(circle, line([-10, 0], [105, 0]))).toBeGreaterThan(0.95);
  });

  test("ellipse coverage does not invent connecting ink across a pen lift",()=>{
    const points=[{x:-20,y:0},{x:20,y:0},{x:300,y:0,move:true},{x:340,y:0}];
    expect(ellipseStrokeCoverage(circle,{points})).toBeCloseTo(.5,6);
    expect(expandEllipseToStrokes(circle,[{points}]).ellipse).toEqual(circle);
  });

  test("expands just beyond a selected stroke, with fixed pixel clearance", () => {
    const stroke = line([-20, 0], [105, 0]);
    const result = expandEllipseToStrokes(circle, [stroke]);
    expectTightFit(result.ellipse.cx + result.ellipse.rx, 105);
    expect(result.ellipse.cx - result.ellipse.rx).toBeCloseTo(-100, 6);
    expect(result.ellipse.ry).toBe(100);
    expect(ellipseContainsStroke(result.ellipse, stroke)).toBe(true);
  });

  test("fits short boundary crossings even when less than 70% of the ink is inside", () => {
    for (const stroke of [line([90, 0], [120, 0]), line([-150, 0], [150, 0]),
      line([98, -15], [110, 15])]) {
      expect(ellipseStrokeCoverage(circle, stroke)).toBeLessThan(0.7);
      const result = expandEllipseToStrokes(circle, [stroke]);
      expect(result.ellipse.rx).toBeGreaterThan(circle.rx);
      expect(ellipseContainsStroke(result.ellipse, stroke)).toBe(true);
      expect(expandEllipseToStrokes(result.ellipse, [stroke], { baseEllipse: circle }).ellipse).toEqual(result.ellipse);
    }
  });

  test("the visible gap does not veto a short stroke near the edge of a small loop", () => {
    const base = { ...circle, rx:46, ry:28 };
    const stroke = line([34, 0], [72, 0]);
    const fit = expandEllipseToStrokes(base, [stroke]);
    expectTightFit(fit.ellipse.cx + fit.ellipse.rx, 72);
    expect(fit.ellipse.cx - fit.ellipse.rx).toBeCloseTo(-46, 6);
  });

  test("a small loop fits the complete pen path of a word with a tall ascender", () => {
    const vertices = [[-70,9],[-57,-9],[-42,10],[-31,-5],[-26,10],[-19,-8],[-9,10],[4,-10],
      [9,7],[18,-51],[24,-30],[22,15],[33,10],[48,-8],[55,8],[65,-8],[80,7]];
    for (const rotation of [0, .73]) {
      const base = { ...circle, rx:45, ry:28, rotation };
      const word = createStroke(pathPoints(vertices, 4).map(({x, y}) => ({
        x:x * Math.cos(rotation) - y * Math.sin(rotation), y:x * Math.sin(rotation) + y * Math.cos(rotation)
      })));
      expect(ellipseStrokeCoverage(base, word)).toBeLessThan(.7);
      const fit = expandEllipseToStrokes(base, [word]);
      expect(ellipseContainsStroke(fit.ellipse, word)).toBe(true);
      expect(strokeSeparation(fit, word).distance).toBeGreaterThanOrEqual(centrelineGap - 1e-6);
      expect(expandEllipseToStrokes(fit.ellipse, [word], { baseEllipse:base }).ellipse).toEqual(fit.ellipse);
    }
  });

  test("rotated ellipses clear every segment of the enclosed ink", () => {
    const ellipse = { cx: 500, cy: 600, rx: 200, ry: 80, rotation: 0.6 };
    const points = [[-0.3, 0], [0.6, 0.1], [1.04, 0.05]].map(([x, y]) => ({
      x: ellipse.cx + x * ellipse.rx * Math.cos(ellipse.rotation) - y * ellipse.ry * Math.sin(ellipse.rotation),
      y: ellipse.cy + x * ellipse.rx * Math.sin(ellipse.rotation) + y * ellipse.ry * Math.cos(ellipse.rotation)
    }));
    const stroke = createStroke(points);
    const expanded = expandEllipseToStrokes(ellipse, [stroke]);
    expect(expanded.ellipse.rx).toBeGreaterThan(ellipse.rx);
    expect(expanded.ellipse.rx).toBeLessThan(220);
    expect(ellipseContainsStroke(expanded.ellipse, stroke)).toBe(true);
    expect(ellipseStrokeCoverage(expanded.ellipse, stroke)).toBeCloseTo(1, 6);
  });

  test("thick ink clears oblique edges and narrow tips of the rendered ellipse", () => {
    const ellipseStroke = { ink: { version: 1, width: 4 } };
    for (const rotation of [0, .72, 1.9]) for (const angle of [0, Math.PI / 72, .32, 1.2, 2.75]) {
      const base = { cx: 211, cy: 87, rx: 230, ry: 27, rotation };
      const x = base.rx * Math.cos(angle), y = base.ry * Math.sin(angle);
      const stroke = createStroke([.4, 1.01].map(scale => ({
        x: base.cx + scale * (x * Math.cos(rotation) - y * Math.sin(rotation)),
        y: base.cy + scale * (x * Math.sin(rotation) + y * Math.cos(rotation))
      })), { ink: { version: 1, width: 6 } });
      const fit = expandEllipseToStrokes(base, [stroke], { ellipseStroke });
      expect(ellipseContainsStroke(fit.ellipse, stroke)).toBe(true);
      expect(strokeSeparation(fit, stroke).distance - (4 + 6) / 2).toBeGreaterThanOrEqual(visibleEllipseGap - 1e-6);
      expect(expandEllipseToStrokes(fit.ellipse, [stroke], { baseEllipse: base, ellipseStroke }).ellipse).toEqual(fit.ellipse);
    }
  });

  test("outside neighbours and crossing connectors cannot inflate a loop", () => {
    const distant = line([101, 0], [1500, 0]);
    const crossing = line([-1500, 0], [1500, 0]);
    const barrier = { ...line([-1500, 0], [1500, 0]), primitive: "line", barrier: true };
    expect(expandEllipseToStrokes(circle, [distant, crossing, barrier]).ellipse).toEqual(circle);
    const tail = line([-90, 0], [400, 0]);
    const group = { strokes: [tail], vdb: { cellSize: 10, cells: [[0, 0]] } };
    expect(expandEllipseToStrokes(circle, [tail], { groups: [group] }).ellipse).toEqual(circle);
    const long = line([-200, 0], [200, 0]);
    const elbow = createStroke(pathPoints([[-180,0],[0,0],[0,190]]));
    const lifted = createStroke([{x:0,y:0},{x:20,y:0},{x:210,y:0,move:true},{x:205,y:0}]);
    for (const stroke of [long, elbow, lifted]) {
      expect(ellipseStrokeCoverage(circle, stroke)).toBeGreaterThan(.4);
      expect(expandEllipseToStrokes(circle, [stroke]).ellipse).toEqual(circle);
    }
  });

  test("a recognized shape can itself be circled", () => {
    const shape = { ...line([-20, 0], [105, 0]), primitive: "line", barrier: true };
    const fitted = expandEllipseToStrokes(circle, [shape]).ellipse;
    expectTightFit(fitted.cx + fitted.rx, 105);
  });

  test("VDB coverage includes partial cells and honors the 70% threshold", () => {
    const vdb = { cellSize: 20, cells: [] };
    for (let x = -5; x < 5; x += 1) {
      for (let y = -5; y < 5; y += 1) vdb.cells.push([x, y]);
    }
    expect(ellipseVdbCoverage(circle, vdb)).toBeCloseTo(Math.PI / 4, 2);
    const stroke = line([90, 0], [120, 0]);
    const group = { strokes: [stroke], vdb };
    const expanded = expandEllipseToStrokes(circle, [stroke], { groups: [group] });
    expectTightFit(expanded.ellipse.cx + expanded.ellipse.rx, 120);
    const smaller = { ...circle, rx: 89.9, ry: 89.9 };
    expect(ellipseVdbCoverage(smaller, vdb)).toBeLessThan(0.7);
    expect(expandEllipseToStrokes(smaller, [stroke], { groups: [group] }).ellipse).toEqual(smaller);
  });

  test("VDB selection at exactly 70% expands to ink, not to cell edges", () => {
    const local = line([10, 0], [20, 0]);
    const crossed = line([101, 0], [110, 0]);
    const vdb = { cellSize: 10, cells: Array.from({ length: 10 }, (_, index) => [index < 7 ? index : index + 20, 0]) };
    expect(ellipseVdbCoverage(circle, vdb)).toBe(0.7);
    const group = { strokes: [local, crossed], vdb };
    const fitted = expandEllipseToStrokes(circle, group.strokes, { groups: [group] }).ellipse;
    expectTightFit(fitted.cx + fitted.rx, 110);
    group.vdb = { ...vdb, cells: vdb.cells.concat([[35, 0]]) };
    expect(expandEllipseToStrokes(circle, group.strokes, { groups: [group] }).ellipse).toEqual(circle);
  });

  test("selects a local object inside a large VDB without enclosing the whole node", () => {
    const local = line([-10, 0], [105, 0]);
    const remote = line([130, 0], [600, 0]);
    const group = { strokes: [local, remote], vdb: { cellSize: 100, cells: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]] } };
    const expanded = expandEllipseToStrokes(circle, [local, remote], { groups: [group] });
    expectTightFit(expanded.ellipse.cx + expanded.ellipse.rx, 105);
    expect(ellipseContainsStroke(expanded.ellipse, remote)).toBe(false);
  });

  test("diagonal and opposing content stays enclosed without further growth on later passes", () => {
    const strokes = [[90, 90], [-110, 50], [0, -130], [125, 0]].map(([x, y]) => line([0, 0], [x, y]));
    const fitted = expandEllipseToStrokes(circle, strokes).ellipse;
    expect(strokes.every(stroke => ellipseContainsStroke(fitted, stroke))).toBe(true);
    for (let pass = 0; pass < 4; pass++) expect(expandEllipseToStrokes(fitted, strokes, { baseEllipse:circle }).ellipse).toEqual(fitted);
  });
});

describe("preview and compilation", () => {
  test("circling the middle of two written paths encloses both ends through preview, compile and reload", () => {
    const left = [[-90,6],[-76,-12],[-74,9],[-66,-8],[-52,9],[-38,-9],[-31,9],[-19,-9],[-14,9],[-2,5]];
    for (const compiled of [false, true]) {
      const engine = new GraphiteEngine({cellSize:16, deferPrimitives:true, scratchErase:false, symbols:{enabled:false}});
      engine.setCanvas({mode:"free-dots"});
      for (const scale of [1, -1.1]) {
        engine.addStroke(pathPoints(left.map(([x,y]) => [x*scale,y]), 4), {writingText:true, createdAt:scale > 0 ? 1000 : 2000});
      }
      if (compiled) engine.compileWetStrokes();
      const ring = engine.addStroke(ellipsePoints(45, 28), {id:"ring", createdAt:17000});
      expect(ring.primitive).toBe("ellipse");
      const grown = {...ring.ellipse};
      const check = page => {
        const strokes = page.getContentStrokes(), oval = strokes.find(s => s.id === "ring");
        expect(strokes).toHaveLength(3);
        expect(oval.ellipse).toEqual(grown);
        for (const part of strokes.filter(s => s !== oval)) {
          expect(ellipseContainsStroke(oval.ellipse, part)).toBe(true);
          expect(strokeSeparation(oval, part).distance).toBeGreaterThanOrEqual(centrelineGap - 1e-6);
        }
      };
      check(engine);
      engine.preparePrimitiveStrokes(); engine.compileWetStrokes(); check(engine);
      const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize());
      loaded.preparePrimitiveStrokes(); check(loaded);
    }
  });

  test("deferred moved wet ink retains its ellipse exclusions when pending primitives replay", () => {
    const engine = new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,smoothingCells:0,blockingMaxGapCells:0});
    const loop = engine.addStroke(ellipsePoints(), {id:"oval",createdAt:1000});
    engine.compileWetStrokes();
    const base = {...loop.ellipse};
    const points = pathPoints([[90,-3],[96,6],[120,-2]]);
    engine.document.addWetStroke({...createStroke(points,{id:"moved",createdAt:5000}),manualTransform:true,
      pendingPrimitive:true,ellipseId:"oval",ellipseExclusions:["oval"]});
    engine.preparePrimitiveStrokes({symbols:false});
    const moved = engine.getContentStrokes().find(stroke=>stroke.id==="moved");
    expect(moved.manualTransform).toBe(true);
    expect(moved.ellipseExclusions).toEqual(["oval"]);
    expect(engine.getContentStrokes().find(stroke=>stroke.id==="oval").ellipse).toEqual(base);
  });

  test("writing started inside an existing ellipse fits beyond its original expansion limit", () => {
    for (const compiled of [false, true]) for (const rotation of [0, 0.6]) {
      const engine = new GraphiteEngine({ cellSize: 16, deferPrimitives: true, smoothingCells: 0, blockingMaxGapCells: 0 });
      const ellipse = engine.addStroke(ellipsePoints(100, 60, { rotation }), { id: "enclosure" });
      if (compiled) engine.compileWetStrokes();
      const base = { ...ellipse.ellipse };
      const points = pathPoints([[80, -8], [110, 8], [130, -8], [170, 8]]).map(point => ({
        ...point, x: point.x * Math.cos(rotation) - point.y * Math.sin(rotation),
        y: point.x * Math.sin(rotation) + point.y * Math.cos(rotation), pressure: .7
      }));
      const stroke = engine.addStroke(points, { id: "writing", preserveInk: true });
      const enclosing = () => engine.getContentStrokes().find(item => item.id === "enclosure");
      const fitted = enclosing().ellipse;
      const shift = (fitted.cx - base.cx) * Math.cos(base.rotation) + (fitted.cy - base.cy) * Math.sin(base.rotation);
      expect(shift + fitted.rx).toBeGreaterThan(base.rx * 1.6);
      expect(ellipseContainsStroke(enclosing().ellipse, stroke)).toBe(true);
      expect(engine.lastStrokeChange.nodesChanged).toBe(compiled);
      const expanded = { ...enclosing().ellipse };
      engine.preparePrimitiveStrokes(); engine.compileWetStrokes(); engine.preparePrimitiveStrokes();
      expect(enclosing().ellipse).toEqual(expanded);
      expect(engine.getContentStrokes().find(item => item.id === "writing").points).toEqual(stroke.points);
      const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize()); loaded.preparePrimitiveStrokes();
      expect(loaded.getContentStrokes().find(item => item.id === "writing").ellipseId).toBe("enclosure");
      expect(loaded.getContentStrokes().find(item => item.id === "enclosure").ellipse).toEqual(expanded);
      expect(engine.undo()).toBe("compile");
      expect(engine.undo()).toBe("stroke");
      expect(enclosing().ellipse).toEqual(base);
      expect(engine.redo()).toBe("stroke");
      expect(enclosing().ellipse).toEqual(expanded);
    }
  });

  test("every dense stroke started in an ellipse immediately owns and expands it after each pen-up",()=>{
    for(const compiled of [false,true])for(const mode of ["free-dots","a4-grid"]){
      const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,smoothingCells:0,blockingMaxGapCells:0});
      engine.setCanvas({mode});
      engine.addStroke(ellipsePoints(100,60),{id:"enclosure",createdAt:1000});
      if(compiled)engine.compileWetStrokes();
      const ellipse=()=>engine.getContentStrokes().find(stroke=>stroke.id==="enclosure");
      for(let i=0;i<5;i++){
        const end=130+i*60,start=i?end-80:70;
        const raw=Array.from({length:257},(_,j)=>({x:start+(end-start)*j/256,y:(i-2)*8+8*Math.sin(j*Math.PI*4/256),t:j*4,pressure:.7}));
        const stroke=engine.addStroke(raw,{id:`inside-${i}`,startedAt:2000+i*2000,createdAt:3200+i*2000,deferRecognition:true});
        expect(stroke.ellipseId,`${mode}/${compiled}/${i}`).toBe("enclosure");
        expect(ellipseContainsStroke(ellipse().ellipse,stroke),`${mode}/${compiled}/${i}`).toBe(true);
        expect(ellipse().ellipse.cx+ellipse().ellipse.rx).toBeGreaterThan(end);
        expect(engine.lastStrokeChange.nodesChanged).toBe(compiled);
      }
      const geometry={...ellipse().ellipse};
      engine.preparePrimitiveStrokes();engine.compileWetStrokes();engine.preparePrimitiveStrokes();
      expect(ellipse().ellipse).toEqual(geometry);
      expect(engine.getContentStrokes().filter(stroke=>stroke.id.startsWith("inside-")).every(stroke=>stroke.ellipseId==="enclosure")).toBe(true);
    }
  });

  test("dense ellipses and waves are recognized on pen-up without pending previews and retain exact sources",()=>{
    for(const mode of ["free-dots","a4-grid"])for(const kind of ["ellipse","wave"]){
      const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false});engine.setCanvas({mode});
      const raw=Array.from({length:513},(_,i)=>kind==="ellipse"
        ?{x:300+100*Math.cos(i*Math.PI/256),y:300+60*Math.sin(i*Math.PI/256),t:i*4,pressure:.7}
        :{x:100+i*200/512,y:300+12*Math.sin(i*Math.PI*6/512),t:i*4,pressure:.7});
      const stroke=engine.addStroke(raw,{id:"immediate",deferRecognition:true,createdAt:4000});
      expect(stroke.primitive,`${mode}/${kind}`).toBe(kind);expect(stroke.pendingPrimitive).toBeUndefined();expect(stroke.writingPending).toBeUndefined();
      expect(stroke.originalStrokes[0].points).toEqual(raw);
    }
  });

  test("separate letters keep their ellipse when a new letter starts outside it, including after reload", () => {
    const engine = new GraphiteEngine({ cellSize: 16, deferPrimitives: true, smoothingCells: 0, blockingMaxGapCells: 0 });
    engine.addStroke(ellipsePoints(), { id: "enclosure", createdAt: 1000 });
    const letter = (x, end) => pathPoints([[x, -10], [x + 5, 10], [x + 15, -10], [end, 10]]);
    engine.addStroke(letter(80, 110), { id: "first", createdAt: 2000 });
    engine.addStroke(letter(120, 150), { id: "second", createdAt: 2400 });
    engine.preparePrimitiveStrokes(); engine.compileWetStrokes();
    const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize());
    const before = { ...loaded.getContentStrokes().find(item => item.id === "enclosure").ellipse };
    const outside = loaded.addStroke(letter(163, 193), { id: "outside-letter", startedAt: 2500, createdAt: 2800 });
    expect(ellipseContainsPoint(before, outside.points[0])).toBe(false);
    expect(outside.ellipseId).toBe("enclosure");
    const expanded = { ...loaded.getContentStrokes().find(item => item.id === "enclosure").ellipse };
    expect(ellipseContainsStroke(expanded, outside)).toBe(true);
    expect(expanded.cx + expanded.rx).toBeGreaterThanOrEqual(193 + centrelineGap);
    loaded.preparePrimitiveStrokes(); loaded.compileWetStrokes();
    expect(loaded.getContentStrokes().find(item => item.id === "enclosure").ellipse).toEqual(expanded);
    loaded.addStroke(letter(205, 240).map(point => ({ ...point, y: point.y + 300 })), { createdAt: 3200 });
    expect(loaded.getContentStrokes().find(item => item.id === "enclosure").ellipse).toEqual(expanded);
  });

  test("pen-up fits existing and later boundary ink with immediate compiled redraw and atomic history", () => {
    for (const order of ["content-first", "ellipse-first"]) for (const compiled of [false, true]) {
      const engine = new GraphiteEngine({ cellSize: 16, deferPrimitives: true, smoothingCells: 0, blockingMaxGapCells: 0 });
      const points = line([90, 0], [120, 0]).points.map((point, i) => ({ ...point, pressure: .4 + i * .1, t: 20 + i * 30 }));
      let ellipse, original, before;
      if (order === "content-first") {
        original = engine.addStroke(points, { preserveInk: true });
        if (compiled) engine.compileWetStrokes();
        ellipse = engine.addStroke(ellipsePoints());
      } else {
        ellipse = engine.addStroke(ellipsePoints());
        if (compiled) { engine.compileWetStrokes(); ellipse = engine.getNodes()[0].strokes[0]; }
        before = { ...ellipse.ellipse };
        original = engine.addStroke(points, { preserveInk: true });
        expect(engine.lastStrokeChange.nodesChanged).toBe(compiled);
      }
      expect(ellipseContainsStroke(ellipse.ellipse, original)).toBe(true);
      expect(ellipse.ellipse.cx + ellipse.ellipse.rx).toBeGreaterThan(122);
      const expanded = { ...ellipse.ellipse }, originalPoints = original.points;
      engine.preparePrimitiveStrokes();
      expect(ellipse.ellipse).toEqual(expanded);
      expect(original.points).toBe(originalPoints);
      expect(original.points).toEqual(points);
      const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize()); loaded.preparePrimitiveStrokes();
      expect(loaded.getContentStrokes().find(stroke => stroke.id === ellipse.id).ellipse).toEqual(expanded);
      expect(engine.undo()).toBe("stroke");
      if (before) expect(engine.getContentStrokes().find(stroke => stroke.id === ellipse.id).ellipse).toEqual(before);
      else expect(engine.getContentStrokes().find(stroke => stroke.id === ellipse.id)).toMatchObject({preserveInk:true,points:ellipse.originalStrokes[0].points});
      expect(engine.redo()).toBe("stroke");
      expect(engine.getContentStrokes().find(stroke => stroke.id === ellipse.id).ellipse).toEqual(expanded);
    }
  });

  test("ellipses adapt to later ink before and after compilation, reload and undo without capturing neighbours", () => {
    for (const mode of ["free-dots","a4-grid"]) for (const enabled of [false,true]) {
      const config={cellSize:16,deferPrimitives:true,symbols:{enabled},scratchErase:false,smoothingCells:0,blockingMaxGapCells:0};
      const engine=new GraphiteEngine(config);engine.setCanvas({mode});
      engine.addStroke(ellipsePoints());
      const ellipse=engine.getWetStrokes()[0], base={...ellipse.ellipseBase};
      engine.addStroke(line([-20,0],[108,0]).points,{preserveInk:true});
      engine.preparePrimitiveStrokes();
      expect(ellipse.ellipse.rx).toBeGreaterThan(base.rx);
      engine.compileWetStrokes();
      const saved=engine.getNodes().find(node=>node.primitive==="ellipse");
      const before={...saved.ellipse};
      engine.addStroke(line([-20,10],[125,10]).points,{preserveInk:true});
      engine.preparePrimitiveStrokes();
      expect(saved.ellipse.rx).toBeGreaterThan(before.rx);
      const after={...saved.ellipse};
      engine.preparePrimitiveStrokes();expect(saved.ellipse).toEqual(after);
      expect(saved.strokes[0].ellipse).toEqual(after);
      expect(saved.strokes[0].ellipseBase).toEqual(base);
      const loaded=new GraphiteEngine(config);loaded.load(engine.serialize());loaded.preparePrimitiveStrokes();
      expect(loaded.getNodes().find(n=>n.id===saved.id).ellipse).toEqual(after);
      expect(engine.undo()).toBe("stroke");
      expect(engine.getNodes().find(n=>n.id===saved.id).ellipse).toEqual(before);
      engine.redo();
      expect(engine.getNodes().find(n=>n.id===saved.id).ellipse).toEqual(after);
      engine.addStroke(line([150,0],[1500,0]).points,{preserveInk:true});engine.preparePrimitiveStrokes();
      expect(engine.getNodes().find(n=>n.id===saved.id).ellipse).toEqual(after);
      const direct=new GraphiteEngine(config);direct.load(engine.serialize());
      direct.addStroke(line([-20,-10],[140,-10]).points,{preserveInk:true});direct.compileWetStrokes();
      expect(direct.getNodes().find(n=>n.id===saved.id).ellipse.rx).toBeGreaterThan(after.rx);
    }
  });

  test("manual ellipse growth follows only newly bound strokes and survives history and reload", () => {
    const engine = new GraphiteEngine({cellSize:16,deferPrimitives:true,smoothingCells:0,blockingMaxGapCells:0});
    engine.addStroke(ellipsePoints()); engine.compileWetStrokes();
    let ellipse = engine.getContentStrokes().find(stroke => stroke.primitive === "ellipse");
    expect(engine.tools.transformFields([engine.document.content.owner.get(ellipse).id], {dx:100})).toBe(true);
    ellipse = engine.getContentStrokes().find(stroke => stroke.primitive === "ellipse");
    const moved = { ...ellipse.ellipse };
    const extension = engine.addStroke([{x:80,y:0},{x:280,y:0}], {id:"extension",preserveInk:true});
    expect(extension.ellipseId).toBe(ellipse.id);
    expect(extension.ellipseGrowthBound).toBe(true);
    ellipse = engine.getContentStrokes().find(stroke => stroke.id === ellipse.id);
    expect(ellipse.ellipse.rx).toBeGreaterThan(moved.rx);
    expect(ellipseContainsStroke(ellipse.ellipse,extension)).toBe(true);
    expect(engine.undo()).toBe("stroke");
    expect(engine.getContentStrokes().find(stroke => stroke.id === ellipse.id).ellipse).toEqual(moved);
    expect(engine.redo()).toBe("stroke");
    const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize());
    expect(loaded.getContentStrokes().find(stroke => stroke.id === "extension")).toMatchObject({
      ellipseId:ellipse.id, ellipseGrowthBound:true
    });
  });

  test("an ellipse with two existing interior strokes expands around a later stroke leaving its boundary", () => {
    const circle = Array.from({length:73}, (_,i) => ({
      x:56*Math.cos(i*Math.PI*2/72), y:31*Math.sin(i*Math.PI*2/72), t:i*8
    }));
    for (const liveFields of [false,true]) {
      const engine = new GraphiteEngine({cellSize:16,deferPrimitives:true,liveFields,smoothingCells:0,blockingMaxGapCells:0});
      engine.addStroke(circle); engine.compileWetStrokes();
      for (const [id,points] of [["inside-a",[[-20,0],[0,0]]],["inside-b",[[10,8],[30,8]]]]) {
        const stroke = engine.addStroke(points.map(([x,y]) => ({x,y})), {id,preserveInk:true});
        if (!liveFields) engine.compileWetStrokes();
        expect(stroke.ellipseId).toBeDefined();
      }
      let ellipse = engine.getContentStrokes().find(stroke => stroke.primitive === "ellipse");
      ellipse.preserveInk = true;
      const before = { ...ellipse.ellipse };
      const leaving = engine.addStroke([{x:20,y:0},{x:220,y:80}], {id:"leaving",preserveInk:true});
      expect(leaving.ellipseId).toBe(ellipse.id);
      ellipse = engine.getContentStrokes().find(stroke => stroke.id === ellipse.id);
      expect(ellipse.ellipse.rx).toBeGreaterThan(before.rx * 2);
      expect(ellipse.ellipse.ry).toBeGreaterThan(before.ry);
      expect(ellipseContainsStroke(ellipse.ellipse,leaving)).toBe(true);
      expect(engine.undo()).toBe("stroke");
      expect(engine.getContentStrokes().find(stroke => stroke.id === ellipse.id).ellipse).toEqual(before);
      expect(engine.redo()).toBe("stroke");
      const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize());
      expect(ellipseContainsStroke(loaded.getContentStrokes().find(stroke => stroke.id === ellipse.id).ellipse,
        loaded.getContentStrokes().find(stroke => stroke.id === "leaving"))).toBe(true);
    }
  });

  function makeEngine() {
    return new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0 });
  }

  test("settled ellipses account for both saved width modifiers and keep the gap after reload", () => {
    const engine = makeEngine();
    const ink = engine.addStroke(line([0, 0], [98, 0]).points, { ink: { version: 1, width: 4 }, preserveInk: true });
    const ring = engine.addStroke(ellipsePoints(), { ink: { version: 1, width: 6 } });
    engine.compileWetStrokes();
    engine.adaptEllipses();
    const gap = page => strokeSeparation(...page.getContentStrokes()).distance -
      page.getContentStrokes().reduce((sum, stroke) => sum + page.widths.width(stroke) / 2, 0);
    expect(gap(engine)).toBeCloseTo(visibleEllipseGap, 1);
    expect(engine.widths.set([ink.id, ring.id], 150)).toBe(true);
    expect(engine.adaptEllipses()).toBe(1);
    expect(gap(engine)).toBeGreaterThanOrEqual(visibleEllipseGap - 1e-6);
    const loaded = makeEngine();
    loaded.load(engine.serialize());
    expect(loaded.adaptEllipses()).toBe(0);
    expect(gap(loaded)).toBeCloseTo(gap(engine), 6);
  });

  test("preview and compile preserve the same shape and never chain-expand", () => {
    const engine = makeEngine();
    engine.addStroke(line([-20, 0], [108, 0]).points);
    const outside = line([110, 0], [123, 0]);
    engine.document.addNode({ id: "outside", kind: "text", strokes: [outside], bbox: outside.bbox });
    engine.addStroke(ellipsePoints());
    engine.preparePrimitiveStrokes();
    const preview = engine.getWetStrokes().find((stroke) => stroke.primitive === "ellipse");
    expect(preview).toBeDefined();
    const before = { ...preview.ellipse };
    expectTightFit(before.cx + before.rx, 108);
    for (let pass = 0; pass < 4; pass += 1) engine.preparePrimitiveStrokes();
    expect(preview.ellipse).toEqual(before);
    const record = engine.compileWetStrokes();
    expect(record.nodes.find((node) => node.primitive === "ellipse").ellipse).toEqual(before);
    expect(record.nodes.filter((node) => node.kind === "shape")).toHaveLength(1);
    expect(engine.undo()).toBe("compile");
    expect(engine.getWetStrokes().find(stroke => stroke.id === preview.id).preserveInk).toBe(true);
    engine.redo();
    engine.compileWetStrokes();
    expect(engine.getNodes().find((node) => node.primitive === "ellipse").ellipse).toEqual(before);
  });

  test("an immediate ellipse expands around existing ink once and stays stable through preview and reload", () => {
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,smoothingCells:0,blockingMaxGapCells:0});
    engine.addStroke(line([-20,0],[108,0]).points);
    const ellipse=engine.addStroke(ellipsePoints());
    expect(ellipse.primitive).toBe("ellipse");
    expectTightFit(ellipse.ellipse.cx + ellipse.ellipse.rx, 108);
    const before={...ellipse.ellipse};
    engine.preparePrimitiveStrokes();engine.preparePrimitiveStrokes();
    expect(ellipse.ellipse).toEqual(before);
    const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());loaded.compileWetStrokes();
    expect(loaded.getNodes().find(node=>node.primitive==="ellipse").ellipse).toEqual(before);
  });

  test("direct compilation and preview use the same recognition and expansion", () => {
    const raw = [line([-20, 0], [108, 0]).points, ellipsePoints()];
    const previewed = makeEngine();
    const direct = makeEngine();
    for (const points of raw) {
      previewed.addStroke(points);
      direct.addStroke(points);
    }
    previewed.preparePrimitiveStrokes();
    previewed.compileWetStrokes();
    direct.compileWetStrokes();
    expect(previewed.getNodes().find((node) => node.primitive === "ellipse").ellipse)
      .toEqual(direct.getNodes().find((node) => node.primitive === "ellipse").ellipse);
  });

  test("saved nodes retain outside VDB and allow circling one of their objects", () => {
    const engine = makeEngine();
    const local = line([-10, 0], [108, 0]);
    const remote = line([140, 0], [280, 0]);
    engine.document.addNode({ id: "content", kind: "text", strokes: [local, remote], bbox: { minX: -10, minY: 0, maxX: 280, maxY: 0 } });
    engine.addStroke(ellipsePoints());
    engine.preparePrimitiveStrokes();
    engine.compileWetStrokes();
    const ellipse = engine.getNodes().find((node) => node.primitive === "ellipse").ellipse;
    expectTightFit(ellipse.cx + ellipse.rx, 108);
    expect(engine.getNodes().find((node) => node.id === "content").vdb.cells.some(([x]) => x >= 15)).toBe(true);
  });

  test("70% of an actual saved VDB selects its ink without expanding to voxel corners", () => {
    const engine = new GraphiteEngine({ cellSize: 10, smoothingCells: 0, blockingMaxGapCells: 0 });
    const strokes = Array.from({ length: 19 }, (_, index) => line([-90, -90 + index * 10], [90, -90 + index * 10]));
    engine.document.addNode({ id: "filled", kind: "drawing", strokes, bbox: { minX: -90, minY: -90, maxX: 90, maxY: 90 } });
    const groups = engine.document.getEllipseContentGroups();
    expect(ellipseVdbCoverage(circle, groups[0].vdb)).toBeGreaterThan(0.7);
    engine.addStroke(ellipsePoints());
    engine.preparePrimitiveStrokes();
    const ring = engine.getWetStrokes().find((stroke) => stroke.primitive === "ellipse");
    const ellipse = ring.ellipse;
    const gap = Math.min(...strokes.map(stroke => strokeSeparation(ring, stroke).distance - 2));
    expect(gap).toBeGreaterThanOrEqual(visibleEllipseGap - 1e-6);
    expect(ellipse.rx).toBeLessThan(Math.hypot(90, 90) + centrelineGap + 1);
    expect(strokes.every((stroke) => ellipseContainsStroke(ellipse, stroke))).toBe(true);
  });

  test("saved wet previews retain their original selection ellipse after reload", () => {
    const engine = makeEngine();
    engine.addStroke(line([-20, 0], [108, 0]).points);
    engine.addStroke(ellipsePoints());
    engine.preparePrimitiveStrokes();
    const before = engine.getWetStrokes().find((stroke) => stroke.primitive === "ellipse");
    const loaded = makeEngine();
    loaded.load(engine.serialize());
    const after = loaded.getWetStrokes().find((stroke) => stroke.primitive === "ellipse");
    expect(after.ellipseBase).toEqual(before.ellipseBase);
    loaded.preparePrimitiveStrokes();
    expect(after.ellipse).toEqual(before.ellipse);
  });

  test("partly circled VDB does not lose the outside object's occupied cells", () => {
    const document = new GraphiteDocument({ cellSize: 10, smoothingCells: 0, blockingMaxGapCells: 0 });
    const local = line([-20, 0], [20, 0]);
    const remote = line([150, 0], [180, 0]);
    const node = { id: "content", kind: "text", strokes: [local, remote] };
    document.nodes = [node, { id: "ellipse", kind: "shape", primitive: "ellipse", barrier: true, ellipse: circle, strokes: [] }];
    const cells = document.computeNodeCells(node);
    expect(cells.has("15,0")).toBe(true);
    expect(cells.has("17,0")).toBe(true);
    expect(cells.has("18,0")).toBe(false); // Endpoint alone does not occupy the next voxel.
  });
});
