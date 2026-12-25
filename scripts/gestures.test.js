const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { analyzeEraseGesture, findEraseTargets } = require("../engine/erase-gesture");
const { detectArrow, extractPrimitives } = require("../engine/primitives");
const arrowContours = require("./fixtures/contours").arrows;
const scratchContours = require("./fixtures/contours").scratches;

function path(vertices, steps = 16) {
  const points = [];
  for (let side = 1; side < vertices.length; side += 1) {
    for (let step = 0; step < steps; step += 1) {
      const u = step / steps;
      points.push({ x: vertices[side - 1][0] + (vertices[side][0] - vertices[side - 1][0]) * u,
        y: vertices[side - 1][1] + (vertices[side][1] - vertices[side - 1][1]) * u, t: points.length * 5 });
    }
  }
  const [x, y] = vertices.at(-1);
  return points.concat({ x, y, t: points.length * 5 });
}
const engine = (options = {}) => new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0, ...options });
const zigzag = () => path([[0,-18],[12,18],[24,-18],[36,18],[48,-18],[60,18],[72,-18],[84,18],[96,-18]]);
// Identical down/up strokes can belong to a letter or to a scrub. The point
// between two turns is deliberately off-centre in time and optionally in space.
function timedRetrace(intervals, bow = 0) {
  const points = [];
  let t = 12000;
  for (let i = 0; i <= 10; i++) {
    points.push({ x: i * 6, y: i % 2 ? 30 : -30, t });
    const dt = intervals[i % intervals.length];
    if (i < 10) points.push({ x: i * 6 + 3 + bow, y: 0, t: t + dt * (i % 2 ? .8 : .2) });
    t += dt;
  }
  return points;
}
const wave = (width = 100) => Array.from({ length: 241 }, (_, index) => ({
  x: width * index / 240, y: 16 * Math.sin(index / 240 * Math.PI * 8), t: index * 4
}));
const transform = (points, angle) => points.map((point) => ({ ...point,
  x: 500 + point.x * Math.cos(angle) - point.y * Math.sin(angle),
  y: 500 + point.x * Math.sin(angle) + point.y * Math.cos(angle) }));

describe("scratch erasing", () => {
  test("scratch erase stays independent when automatic formatting is off",()=>{
    const instance=engine({automaticFormatting:false,scratchErase:true,arrowGestures:true}),target=instance.addStroke(path([[5,0],[90,0]]));
    expect(target.preserveInk).toBe(true);expect(instance.previewErase(zigzag()).map(stroke=>stroke.id)).toEqual([target.id]);expect(instance.addStroke(zigzag()).gesture).toBe("erase");expect(instance.getContentStrokes()).toHaveLength(0);
    expect(instance.undo()).toBe("erase");expect(instance.getContentStrokes()[0].points).toEqual(target.points);expect(instance.redo()).toBe("erase");
    instance.configure({scratchErase:false});expect(instance.addStroke(zigzag()).gesture).toBeUndefined();
  });
  test("gesture is opt-in and can be toggled live", () => {
    const instance = engine();
    instance.addStroke(path([[0,0],[100,0]]));
    expect(instance.previewErase(zigzag())).toHaveLength(0);
    instance.configure({ scratchErase: true });
    expect(instance.previewErase(zigzag())).toHaveLength(1);
    instance.configure({ scratchErase: false });
    expect(instance.addStroke(zigzag()).gesture).toBeUndefined();
    expect(instance.getContentStrokes()).toHaveLength(2);
  });

  test("steady medium and slow hatching stays sketch ink, including over a target and on batched pen-up", () => {
    for (const sensitivity of [0,27,100]) for (const period of [150,320]) {
      const instance = engine({scratchErase:true, scratchSensitivity:sensitivity});
      const target = instance.addStroke([{x:0,y:0},{x:80,y:0}], {sketch:true});
      const points = timedRetrace([period]), state = {active:false}, live = [];
      for (const point of points) {
        live.push(point);
        expect(instance.previewEraseTargets(live,state,true).active).toBe(false);
      }
      const ink = instance.addStroke(points,{sketch:true});
      expect(ink.sketch).toBe(true);
      expect(instance.getContentStrokes().map(s=>s.id)).toEqual([target.id,ink.id]);
      expect(instance.previewEraseTargets(points).active).toBe(true);
    }
  });

  test("compact, quick sketch scrubs latch on the sixth turn without waiting for pen-up", () => {
    // Rounded turn positions and times relative to the start of a small pen scrub.
    const vertices = [[1.8,2.4,0],[0,5.3,159],[3.1,0,241],[.9,8.8,329],[4.1,5.2,383],
      [2.3,11.6,457],[6.7,5.5,534],[5.7,8.6,575]];
    for (const angle of [0,.7,Math.PI/2]) {
      const points = transform(vertices.map(([x,y,t])=>({x,y,t})),angle);
      const instance = engine({scratchErase:true}), state = {active:false};
      const target = instance.addStroke([points[0]],{sketch:true});
      expect(instance.previewEraseTargets(points).active).toBe(false);
      expect(instance.previewEraseTargets(points.map(p=>({...p,t:3*p.t})),null,true).active).toBe(false);
      expect(instance.previewEraseTargets(points,state,true)).toMatchObject({active:true,strokeIds:[target.id]});
      expect(state.activationIndex).toBe(6);
      expect(instance.addStroke(points,{sketch:true})).toMatchObject({gesture:"erase",erasedStrokeIds:[target.id]});
    }
  });

  test("sensitivity changes the shortest confident scrub in both preview and batched pen-up", () => {
    for (const [sensitivity, turns] of [[0,6],[50,6],[100,5]]) {
      const points = zigzag().filter((_, i) => i % 16 === 0).slice(0, turns + 2);
      const instance = engine({scratchErase:true, scratchSensitivity:sensitivity});
      const target = instance.addStroke(path([[0,0],[90,0]]));
      expect(instance.previewEraseTargets(points.slice(0,-1)).active).toBe(false);
      expect(analyzeEraseGesture(points, sensitivity)?.reversals).toBe(turns);
      expect(instance.previewEraseTargets(points)).toMatchObject({active:true, strokeIds:[target.id]});
      expect(instance.addStroke(points)).toMatchObject({gesture:"erase",erasedStrokeIds:[target.id]});
      expect(instance.undo()).toBe("erase");
    }
  });

  test("lower recognition sensitivity rejects an uneven zigzag accepted at the standard setting", () => {
    const points = zigzag().filter((_, i) => i % 16 === 0).map((p,i) => ({...p,t:i*80+(i%2)*6}));
    const instance = engine({scratchErase:true});
    expect(instance.previewEraseTargets(points).active).toBe(true);
    instance.setScratchSensitivity(0);
    expect(instance.previewEraseTargets(points).active).toBe(false);
    expect(instance.addStroke(points).gesture).toBeUndefined();
  });

  test("a recognized scrub selects the same adjacent letters at every sensitivity", () => {
    const row = {
      left: [[-10,-16],[-1.5,-16],[-1.5,13],[-10,13]],
      middle: [[2,-16],[2,14],[10,14],[10,-16]],
      right: [[22,-16],[16,-16],[16,14],[22,14]]
    };
    const points = Array.from({length:9}, (_,i) => ({x:1.5*i,y:i%2?16:-16,t:80*i}));
    const expected = ["left","middle"];
    for (const sensitivity of [0,25,50,75,100]) {
      const instance = engine({scratchErase:true, scratchSensitivity:sensitivity, automaticFormatting:false});
      for (const [id,vertices] of Object.entries(row)) instance.addStroke(path(vertices),{id});
      instance.compileWetStrokes();
      const state = {active:false}, live = [];
      for (const point of points) { live.push(point); instance.previewEraseTargets(live,state); }
      expect(instance.previewEraseTargets(live,state)).toMatchObject({active:true,strokeIds:expected});
      expect(instance.previewEraseTargets(points).strokeIds).toEqual(expected);
      expect(instance.addStroke(live,{eraseState:state,erasePoints:live}).erasedStrokeIds).toEqual(expected);
      expect(instance.getContentStrokes().map(s=>s.id)).toEqual(["right"]);
      expect(instance.undo()).toBe("erase");
      expect(instance.getContentStrokes().map(s=>s.id)).toEqual(Object.keys(row));
    }
  });

  test("fine and enlarged ink retain their standard hit boundaries across sensitivity changes", () => {
    const instance = engine({scratchErase:true});
    const add = (id,x,width) => instance.addStroke([{x,y:-18},{x,y:0}],
      {id,preserveInk:true,ink:{version:1,penType:"standard",width}});
    add("fine",-3,.5); add("thick",-9.5,6); add("distant",-10,6);
    instance.widths.set(["thick","distant"],150);
    const points=zigzag();
    for (const sensitivity of [0,50,100]) {
      instance.setScratchSensitivity(sensitivity);
      expect(instance.previewEraseTargets(points).strokeIds).toEqual(["fine","thick"]);
    }
    expect(instance.addStroke(points).erasedStrokeIds).toEqual(["fine","thick"]);
  });

  test("short cursive loops cannot take the high-sensitivity shortcut", () => {
    const instance = engine({scratchErase:true,scratchSensitivity:100});
    const loop = [[0,0],[-13,13],[3,-1],[-23,30],[18,-7],[-6,28],[21,-2]].map(([x,y],i)=>({x,y,t:100*i}));
    expect(instance.previewEraseTargets(loop).active).toBe(false);
    expect(instance.previewEraseTargets(zigzag().slice(0,97).map(({x,y})=>({x,y}))).active).toBe(false);
    expect(instance.previewEraseTargets(wave()).active).toBe(false);
  });

  test("preview and commit select the same strokes; undo never restores the eraser", () => {
    const instance = engine({ scratchErase: true });
    const target = instance.addStroke(path([[5,0],[90,0]]));
    const neighbour = instance.addStroke(path([[5,60],[90,60]]));
    const snapshot = instance.serialize();
    expect(instance.previewErase(zigzag()).map((stroke) => stroke.id)).toEqual([target.id]);
    expect(instance.serialize()).toBe(snapshot);
    expect(instance.addStroke(zigzag()).gesture).toBe("erase");
    expect(instance.getContentStrokes().map((stroke) => stroke.id)).toEqual([neighbour.id]);
    expect(instance.undo()).toBe("erase");
    expect(instance.getContentStrokes().map((stroke) => stroke.id)).toEqual([target.id, neighbour.id]);
    expect(instance.redo()).toBe("erase");
    expect(instance.getContentStrokes()).toHaveLength(1);
  });

  test("only touched strokes inside a compiled text node are deleted and its VDB shrinks", () => {
    const instance = engine({ scratchErase: true });
    const a = createStroke(path([[5,0],[90,0]]));
    const b = createStroke(path([[5,35],[90,35]]));
    instance.document.addNode({ id: "text", kind: "text", strokes: [a,b], bbox: { minX: 5, minY: 0, maxX: 90, maxY: 35 },
      renderMode: "text", recognizedText: "old", lines: [{ id: "row", strokeIds: [a.id,b.id], bbox: a.bbox, baseline: 35 }] });
    instance.addStroke(zigzag());
    expect(instance.getNodes()).toHaveLength(1);
    const node = instance.getNodes()[0];
    expect(node.strokes.map((stroke) => stroke.id)).toEqual([b.id]);
    expect(node.lines[0].strokeIds).toEqual([b.id]);
    expect(node.bbox.minY).toBe(35);
    expect(node.recognizedText).toBeUndefined();
    expect(node.vdb.cells.every(([,y]) => y >= 2)).toBe(true);
    instance.undo();
    expect(instance.getNodes()[0].recognizedText).toBe("old");
    expect(instance.getNodes()[0].strokes).toHaveLength(2);
    instance.redo();
    const loaded = engine(); loaded.load(instance.serialize());
    expect(loaded.getNodes()[0].strokes).toHaveLength(1);
  });

  test("motion activates deletion independently of the length or existence of touched ink", () => {
    expect(analyzeEraseGesture(zigzag()).sharp).toBe(true);
    expect(analyzeEraseGesture(wave())).toBeNull();
    const targets = [createStroke(path([[0,0],[100,0]])), createStroke(path([[-100,0],[200,0]]))];
    expect(findEraseTargets(wave(), targets)).toEqual([]);
    expect(findEraseTargets(zigzag(), targets)).toHaveLength(2);
    expect(findEraseTargets(zigzag(), [targets[1]])).toEqual([targets[1]]);
    const instance = engine({scratchErase:true}), state = {active:false}, points = zigzag();
    expect(instance.previewEraseTargets(points,state)).toMatchObject({active:true,strokeIds:[],highlightIds:[]});
    expect(state.active).toBe(true);
    const target = instance.addStroke(path([[200,-100],[200,150]]));
    points.push(...path([[96,-18],[210,50]]).slice(1));
    expect(instance.previewErase(points,state).map(stroke=>stroke.id)).toEqual([target.id]);
    expect(instance.addStroke(points,{eraseState:state})).toMatchObject({gesture:"erase",erasedStrokeIds:[target.id]});
    expect(instance.getContentStrokes()).toEqual([]);
    expect(instance.undo()).toBe("erase");expect(instance.getContentStrokes()[0].id).toBe(target.id);
  });

  test("an empty or protected-only eraser contact adds no ink/history and preserves Redo", () => {
    for (const protectedOnly of [false,true]) {
      const instance = engine({scratchErase:true});
      if(protectedOnly) { instance.document.addWetStroke(createStroke(path([[0,0],[100,0]]))); instance.eraseTargetFilter = () => false; }
      const extra = instance.addStroke(path([[0,100],[100,100]]));instance.undo();
      const snapshot = instance.serialize(), count = instance.history.undoCount;
      expect(instance.addStroke(zigzag())).toMatchObject({gesture:"erase",changed:false,erasedStrokeIds:[],erasedHighlightIds:[]});
      expect(instance.serialize()).toBe(snapshot);expect(instance.history.undoCount).toBe(count);
      expect(instance.redo()).toBe("stroke");expect(instance.getContentStrokes().some(stroke=>stroke.id===extra.id)).toBe(true);
    }
  });

  test("all 19 generated scratches activate on empty paper and on a small part of a long stroke", () => {
    expect(scratchContours).toHaveLength(19);
    for (const [index,vertices] of scratchContours.entries()) for(const scale of [.8,1,1.5]) for(const angle of [0,.4,Math.PI/2,2.3]) {
      const points = transform(vertices.map(([x,y],i)=>({x:x*scale,y:y*scale,t:i*5})),angle);
      expect(analyzeEraseGesture(points),`scratch ${index}, scale ${scale}, angle ${angle}`).not.toBeNull();
      const instance = engine({scratchErase:true}), state = {active:false}, live = [];
      for(const point of points) { live.push(point);instance.previewErase(live,state); }
      expect(state.active,`live scratch ${index}`).toBe(true);
      const first = points[0], target = createStroke([{x:first.x-1000,y:first.y},{x:first.x+1000,y:first.y}]);
      expect(findEraseTargets(points,[target]).map(stroke=>stroke.id),`long target ${index}`).toEqual([target.id]);
      expect(instance.addStroke(points,{eraseState:state}).changed).toBe(false);
      expect(instance.getContentStrokes()).toEqual([]);
    }
  });

  test("generated letters/symbols and their live prefixes do not activate the scratch eraser", () => {
    const heldout = require("./fixtures/glyphs");
    const records = [...require("../engine/handwriting-profiles.json").templates,...heldout.templates,...heldout.test];
    for (const record of records) for(const [index,vertices] of record.strokes.entries()) {
      const points = [], state = {active:false}, label = `${record.id}, stroke ${index}`;
      for (const [i,[x,y]] of vertices.entries()) {
        points.push({x,y});
        if(i%6===0 || i===vertices.length-1) {
          expect(findEraseTargets(points,()=>{throw new Error(`false activation: ${label}`);},state),label).toEqual([]);
          expect(state.active,label).toBe(false);
        }
      }
    }
  });

  test("uneven cursive retraces stay ink at every preview and pen-up, including over other ink", () => {
    for (const bow of [0, 4]) {
      const instance = engine({ scratchErase: true, automaticFormatting: false });
      const target = instance.addStroke([{ x: 0, y: 0 }, { x: 80, y: 0 }]);
      const points = timedRetrace([60, 190], bow), state = { active: false }, live = [];
      expect(analyzeEraseGesture(points)).toBeNull();
      for (const point of points) {
        live.push(point);
        expect(instance.previewEraseTargets(live, state)).toMatchObject({ active: false, strokeIds: [] });
      }
      const ink = instance.addStroke(live, { eraseState: state, erasePoints: live });
      expect(ink.gesture).toBeUndefined();
      expect(instance.getContentStrokes().map(s => s.id)).toEqual([target.id, ink.id]);
    }
  });

  test("rhythmic cursive advancing along a line stays ink even when the last stroke doubles back", () => {
    const letters = Array.from({length:7}, (_,i) => [
      ...Array.from({length:8}, (_,j)=>[j*(14+i),j%2 ? 12 : 0,j*70]), [70,35,720]
    ]);
    for (const vertices of letters) for (const [scale, angle, duration] of [[1, 0, 1], [1.5, .7, .5], [1, Math.PI / 2, 2]]) {
      const points = transform(vertices.map(([x, y, t]) => ({ x: x * scale, y: y * scale, t: 5000 + t * duration })), angle);
      const instance = engine({ scratchErase: true, automaticFormatting: false });
      const target = instance.addStroke([{ x: 400, y: 500 }, { x: 600, y: 500 }]);
      const live = [], state = { active: false };
      for (const point of points) {
        live.push(point);
        expect(instance.previewEraseTargets(live, state).active).toBe(false);
      }
      expect(analyzeEraseGesture(points)).toBeNull();
      const ink = instance.addStroke(points);
      expect(instance.getContentStrokes().map(s => s.id)).toEqual([target.id, ink.id]);
    }
  });

  test("broad generated scrubs still activate when rotated, scaled or performed slowly", () => {
    const scrubs = [12,16,20].map(width => Array.from({length:10},(_,i)=>
      [i*width,i%2 ? 28 : -28,i*80]));
    for (const vertices of scrubs) for (const duration of [.5, 1, 2]) for (const angle of [0, .7, Math.PI / 2]) {
      const points = transform(vertices.map(([x, y, t]) => ({ x: x * 1.5, y: y * 1.5, t: t * duration })), angle);
      const instance = engine({ scratchErase: true });
      const target = instance.addStroke([{ x: 400, y: 500 }, { x: 600, y: 500 }]);
      const state = { active: false };
      expect(instance.previewEraseTargets(points, state)).toMatchObject({ active: true, strokeIds: [target.id] });
      expect(instance.addStroke(points, { eraseState: state })).toMatchObject({ gesture: "erase", erasedStrokeIds: [target.id] });
    }
  });

  test("tall cursive loops that slow down midway never arm an eraser over ink", () => {
    const loops = [1,2,3,4].map(bow => timedRetrace([70,180],bow).map(p=>[p.x,p.y,p.t]));
    for (const vertices of loops) for (const duration of [.5, 1, 2]) {
      const points = transform(vertices.map(([x,y,t]) => ({x,y,t:t * duration})), .7);
      const instance = engine({ scratchErase: true, automaticFormatting: false });
      const target = instance.addStroke([{ x: 400, y: 500 }, { x: 600, y: 500 }]);
      const state = { active: false }, live = [];
      for (const point of points) {
        live.push(point);
        expect(instance.previewEraseTargets(live, state).active).toBe(false);
      }
      const ink = instance.addStroke(live, { eraseState: state });
      expect(instance.getContentStrokes().map(s => s.id)).toEqual([target.id, ink.id]);
    }
    const scrub = timedRetrace([90,110],4).map(p=>[p.x,p.y,p.t]);
    expect(analyzeEraseGesture(scrub.map(([x,y,t]) => ({x,y,t})))).not.toBeNull();
  });

  test("regular bent scrubs activate at the same turnaround across speeds and preview batches", () => {
    for (const speed of [.5, 1, 2]) for (const batch of [1, 4, 50]) {
      const instance = engine({ scratchErase: true });
      const points = timedRetrace([95 * speed, 115 * speed], 4);
      const target = instance.addStroke([{ x: 0, y: 0 }, { x: 80, y: 0 }]);
      const live = [], state = { active: false };
      for (let i = 0; i < points.length; i += batch) {
        live.push(...points.slice(i, i + batch));
        if (live.length < points.length) instance.previewEraseTargets(live, state);
      }
      if (batch === 1) expect(state.active).toBe(true);
      expect(instance.addStroke(live, { eraseState: state, erasePoints: live })).toMatchObject({
        gesture: "erase", erasedStrokeIds: [target.id]
      });
      expect(state.activationIndex).toBe(12);
      expect(instance.undo()).toBe("erase");
      expect(instance.getContentStrokes().map(s => s.id)).toEqual([target.id]);
    }
  });

  test("a missing or repeated turn timestamp cannot confirm a weak bent scrub", () => {
    for (const t of [undefined, 0]) {
      const untimed = points => points.map(point => ({ ...point, t }));
      const instance = engine({ scratchErase: true });
      expect(instance.previewEraseTargets(untimed(timedRetrace([95], 4))).active).toBe(false);
      expect(instance.previewEraseTargets(untimed(zigzag())).active).toBe(true);
      expect(instance.previewEraseTargets(untimed(zigzag()),null,true).active).toBe(false);
    }
  });

  test("smooth narrow waves, generated waves and tiny pen jitter stay ink even over a target", () => {
    const target = createStroke([{x:-100,y:0},{x:1000,y:0}]);
    const examples = [wave(),wave(30),...require("./fixtures/contours").waves.map(vertices=>path(vertices,1)),
      zigzag().map(p=>({...p,x:p.x*.1,y:p.y*.1}))];
    for(const points of examples) {
      const state = {active:false};expect(findEraseTargets(points,[target],state)).toEqual([]);expect(state.active).toBe(false);
    }
  });

  test("captureInk and explicit skipErase preserve a scratch as original ink", () => {
    const instance = engine({scratchErase:true}), target = instance.addStroke(path([[0,0],[100,0]]));
    instance.document.captureInk = true;
    const state = {active:false};expect(instance.previewEraseTargets(zigzag(),state).active).toBe(false);expect(state.active).toBe(false);
    expect(instance.addStroke(zigzag()).preserveInk).toBe(true);
    instance.document.captureInk = false;
    expect(instance.addStroke(zigzag(),{skipErase:true,preserveInk:true}).gesture).toBeUndefined();
    expect(instance.getContentStrokes()).toHaveLength(3);expect(instance.getContentStrokes()[0].id).toBe(target.id);
  });

  test("ordinary crosses, loops, bends and distant waves do not erase", () => {
    const target = createStroke(path([[0,0],[100,0]]));
    for (const points of [path([[50,-30],[50,30]]), path([[0,-10],[50,10],[100,-10]]),
      path([[0,-20],[100,-20],[100,20],[0,20],[0,-20]]), wave().map((point) => ({...point,y:point.y+100}))]) {
      expect(findEraseTargets(points, [target])).toHaveLength(0);
    }
    expect(findEraseTargets(zigzag(), [createStroke([{ x:50, y:50 }])])).toHaveLength(0);
  });

  test("activation is latched until pen-up; a single later contact deletes the whole stroke", () => {
    const instance=engine({scratchErase:true});
    const initial=instance.addStroke(path([[0,0],[100,0]]));
    const later=instance.addStroke(path([[200,-100],[200,150]]));
    const state={active:false};
    expect(instance.previewErase(zigzag().slice(0,35),state)).toHaveLength(0);
    expect(state.active).toBe(false);
    expect(instance.previewErase(zigzag(),state).map((stroke)=>stroke.id)).toEqual([initial.id]);
    expect(state.active).toBe(true);
    const continued=zigzag().concat(path([[96,-18],[200,50]]).slice(1));
    expect(instance.previewErase(continued,state).map((stroke)=>stroke.id)).toEqual([initial.id,later.id]);
    expect(instance.addStroke(continued,{eraseState:state}).gesture).toBe("erase");
    expect(instance.getContentStrokes()).toHaveLength(0);
    instance.undo();expect(instance.getContentStrokes()).toHaveLength(2);
    expect(findEraseTargets(path([[190,50],[210,50]]),[later])).toHaveLength(0);
  });

  test("an activated eraser follows real ink contact rather than empty space inside the gesture hull", () => {
    const initial=createStroke(path([[0,0],[100,0]]));
    const inHull=createStroke([{x:12,y:0},{x:13,y:0}]);
    expect(findEraseTargets(zigzag(),[initial,inHull]).map((stroke)=>stroke.id)).toEqual([initial.id]);
  });

  test("the selection follows rotated ink rather than its axis-aligned bounding box", () => {
    for (const angle of [0.4, Math.PI/2, 2.2]) {
      const target = createStroke(transform(path([[5,0],[90,0]]), angle));
      const outside = createStroke(transform(path([[5,50],[90,50]]), angle));
      expect(findEraseTargets(transform(zigzag(),angle),[target,outside]).map((stroke) => stroke.id)).toEqual([target.id]);
    }
  });

  test("scratch then lasso selects untouched interior ink live and commits as one erase", () => {
    for (const live of [false,true]) {
      const instance=engine({scratchErase:true}), inside=instance.addStroke(path([[180,70],[200,80]]),{preserveInk:true});
      const outside=instance.addStroke(path([[320,80],[340,80]]),{preserveInk:true});
      const points=zigzag(), state={active:false}, before=instance.serialize(), count=instance.history.undoCount;
      if(live)instance.previewEraseTargets(points,state);
      points.push(...path([[96,-18],[120,0],[260,0],[260,160],[120,160],[120,5]]).slice(1));
      const preview=instance.previewEraseTargets(points,state);
      expect(preview.active).toBe(true);expect(preview.regions.length).toBeGreaterThan(0);expect(preview.strokeIds).toEqual([inside.id]);
      expect(instance.serialize()).toBe(before);
      expect(instance.addStroke(points,{eraseState:state}).erasedStrokeIds).toEqual([inside.id]);
      expect(instance.history.undoCount).toBe(count+1);expect(instance.getContentStrokes().map(s=>s.id)).toEqual([outside.id]);
      expect(instance.undo()).toBe("erase");expect(instance.serialize()).toBe(before);
      expect(instance.redo()).toBe("erase");expect(instance.getContentStrokes().map(s=>s.id)).toEqual([outside.id]);
    }
  });

  test("lasso contour and targets match pen-up when every raw point receives a preview", () => {
    for(const steps of [1,16,100]) {
      const instance=engine({scratchErase:true}),target=instance.addStroke([{x:180,y:80}],{preserveInk:true});
      const points=path([[0,-18],[12,18],[24,-18],[36,18],[48,-18],[60,18],[72,-18],[84,18],[96,-18],
        [120,0],[260,0],[260,160],[120,160],[120,0]],steps),live=[],state={active:false};
      let preview;
      for(const point of points) { live.push(point);preview=instance.previewEraseTargets(live,state); }
      const direct=instance.previewEraseTargets(points);
      expect(preview.regions).toEqual(direct.regions);expect(preview.strokeIds).toEqual([target.id]);
      expect(direct.strokeIds).toEqual(preview.strokeIds);
      expect(Math.min(...direct.regions[0].map(p=>p.x))).toBeGreaterThanOrEqual(119);
      expect(Math.min(...direct.regions[0].map(p=>p.y))).toBeGreaterThanOrEqual(-1);
    }
  });

  test("generated scratch activation gives the same lasso contour for live and batched input", () => {
    for(const vertices of scratchContours) {
      const instance=engine({scratchErase:true}),[lastX,lastY]=vertices.at(-1),x=lastX+150,y=lastY+80;
      const points=vertices.map(([x,y])=>({x,y})).concat(path([[x,y],[x+160,y],[x+160,y+160],[x,y+160],[x,y]]));
      const live=[],state={active:false};let preview;
      for(const point of points) { live.push(point);preview=instance.previewEraseTargets(live,state); }
      expect(preview.regions.length).toBeGreaterThan(0);expect(preview.regions).toEqual(instance.previewEraseTargets(points).regions);
    }
  });

  test("lasso closure is independent of rotation, direction and event density", () => {
    for(const scale of [.8,1.5])for(const angle of [0,.6,Math.PI/2])for(const direction of [-1,1])for(const steps of [32,160]) {
      const instance=engine({scratchErase:true});
      const map=points=>transform(points.map(p=>({...p,x:p.x*scale,y:p.y*scale})),angle);
      const target=instance.addStroke(map([{x:210,y:100},{x:215,y:100}]),{preserveInk:true});
      const points=map(zigzag()),state={active:false};instance.previewEraseTargets(points,state);
      const arc=part=>Array.from({length:steps+1},(_,i)=>({x:210+90*Math.cos(Math.PI+direction*Math.PI*2*part*i/steps),
        y:100+90*Math.sin(Math.PI+direction*Math.PI*2*part*i/steps)}));
      const open=points.concat(map(arc(.65)));
      expect(instance.previewEraseTargets(open,{...state}).strokeIds).toEqual([]);
      const closed=points.concat(map(arc(.94))),preview=instance.previewEraseTargets(closed,{...state});
      expect(preview.regions.length).toBeGreaterThan(0);expect(preview.strokeIds).toEqual([target.id]);
    }
  });

  test("concave lasso follows the traced region and not its hull or bounding box", () => {
    const instance=engine({scratchErase:true});
    const inside=instance.addStroke([{x:150,y:100},{x:160,y:100}],{preserveInk:true});
    const notch=instance.addStroke([{x:230,y:100},{x:240,y:100}],{preserveInk:true});
    const points=zigzag().concat(path([[96,-18],[120,0],[300,0],[300,40],[180,40],[180,160],[120,160],[120,0]]).slice(1));
    expect(instance.previewEraseTargets(points).strokeIds).toEqual([inside.id]);
    expect(instance.addStroke(points).erasedStrokeIds).toEqual([inside.id]);expect(instance.getContentStrokes()[0].id).toBe(notch.id);
  });

  test("a gap within a fifth of the outline's size closes while a widely open outline does not", () => {
    const instance=engine({scratchErase:true}),target=instance.addStroke([{x:180,y:80}],{preserveInk:true});
    const outline=gap=>zigzag().concat(path([[96,-18],[120,0],[260,0],[260,160],[120,160],[120,gap]]).slice(1));
    expect(instance.previewEraseTargets(outline(80)).regions).toEqual([]);
    expect(instance.previewEraseTargets(outline(30)).strokeIds).toEqual([target.id]);
  });

  test("lasso removes sparse crossings of the virtual closing edge and compiled interior ink only", () => {
    const instance=engine({scratchErase:true});
    const inner=createStroke([{x:180,y:80}],{id:"inner"}),outside=createStroke([{x:350,y:80}],{id:"outside"});
    instance.document.addNode({id:"text",kind:"text",strokes:[inner,outside],bbox:require("../engine/geometry").bboxOfStrokes([inner,outside])});
    const crossing=instance.addStroke([{x:105,y:15},{x:135,y:15}],{preserveInk:true});
    const points=zigzag().concat(path([[96,-18],[120,0],[260,0],[260,160],[120,160],[120,30]]).slice(1));
    expect(instance.previewEraseTargets(points).strokeIds.sort()).toEqual([inner.id,crossing.id].sort());
    instance.addStroke(points);expect(instance.getNodes()[0].strokes.map(s=>s.id)).toEqual([outside.id]);
    instance.undo();expect(instance.getNodes()[0].strokes.map(s=>s.id)).toEqual([inner.id,outside.id]);
  });

  test("a closed lasso stays selected after moving away, supports a second loop and skips move gaps", () => {
    const instance=engine({scratchErase:true}), a=instance.addStroke([{x:170,y:80}],{preserveInk:true});
    const b=instance.addStroke([{x:370,y:80}],{preserveInk:true}), gap=instance.addStroke([{x:260,y:80}],{preserveInk:true});
    const points=zigzag(),state={active:false};instance.previewEraseTargets(points,state);
    points.push(...path([[96,-18],[120,0],[220,0],[220,150],[120,150],[120,0]]).slice(1));
    expect(instance.previewEraseTargets(points,state).strokeIds).toEqual([a.id]);
    points.push(...path([[120,0],[320,0],[420,0],[420,150],[320,150],[320,0],[500,-50]]).slice(1));
    expect(instance.previewEraseTargets(points,state).strokeIds).toEqual([a.id,b.id]);
    expect(instance.previewEraseTargets(points).strokeIds).toEqual([a.id,b.id]);
    const disconnected=createStroke([{x:100,y:80},{x:240,y:80,move:true}]);
    expect(findEraseTargets(points,[disconnected])).toEqual([]);
    expect(instance.addStroke(points,{eraseState:state}).erasedStrokeIds).toEqual([a.id,b.id]);
    expect(instance.getContentStrokes()[0].id).toBe(gap.id);
  });

  test("loops require scratch activation; open strokes, retracing and tiny loops add no lasso area", () => {
    const loop=path([[120,0],[240,0],[240,150],[120,150],[120,0]]);
    const instance=engine({scratchErase:true}),target=instance.addStroke([{x:170,y:80}],{preserveInk:true});
    expect(instance.previewEraseTargets(loop)).toMatchObject({active:false,regions:[],strokeIds:[]});
    for(const continuation of [path([[96,-18],[240,-18],[96,-18],[240,-18],[96,-18]]),
      path([[96,-18],[110,-18],[110,-10],[104,-10],[104,-18]]),path([[96,-18],[240,-18],[240,140]])]) {
      const result=instance.previewEraseTargets(zigzag().concat(continuation.slice(1)));
      expect(result.active).toBe(true);expect(result.regions).toEqual([]);expect(result.strokeIds).toEqual([]);
    }
    instance.document.captureInk=true;expect(instance.previewEraseTargets(zigzag().concat(loop)).regions).toEqual([]);
    expect(instance.addStroke(zigzag().concat(loop)).gesture).toBeUndefined();instance.document.captureInk=false;
    instance.configure({scratchErase:false});expect(instance.previewEraseTargets(zigzag().concat(loop)).strokeIds).toEqual([]);
    expect(instance.getContentStrokes()[0].id).toBe(target.id);
  });

  test("move breaks cannot close an unfinished lasso and preserve previously completed regions", () => {
    const instance=engine({scratchErase:true}),target=instance.addStroke([{x:180,y:80}],{preserveInk:true});
    const points=zigzag(),state={active:false};instance.previewEraseTargets(points,state);
    points.push(...path([[96,-18],[120,0],[260,0],[260,160],[120,160]]).slice(1),{x:120,y:0,move:true});
    expect(instance.previewEraseTargets(points,state)).toMatchObject({regions:[],strokeIds:[]});
    points.push(...path([[120,0],[260,0],[260,160],[120,160],[120,0]]).slice(1));
    expect(instance.previewEraseTargets(points,state).strokeIds).toEqual([target.id]);
    points.push({x:500,y:500,move:true},{x:600,y:600});
    expect(instance.previewEraseTargets(points,state).strokeIds).toEqual([target.id]);
  });

  test("overlapping lasso regions retain their union including ink in the overlap", () => {
    const instance=engine({scratchErase:true});
    const targets=[150,220,290].map(x=>instance.addStroke([{x,y:80}],{preserveInk:true}));
    const outside=instance.addStroke([{x:350,y:80}],{preserveInk:true});
    const points=zigzag().concat(path([[96,-18],[120,0],[260,0],[260,160],[120,160],[120,0],
      [180,-10],[320,-10],[320,150],[180,150],[180,-10]]).slice(1));
    const preview=instance.previewEraseTargets(points);
    expect(preview.regions).toHaveLength(2);expect(preview.strokeIds).toEqual(targets.map(s=>s.id));
    instance.addStroke(points);expect(instance.getContentStrokes().map(s=>s.id)).toEqual([outside.id]);
  });

  test("lasso erasing respects hidden/protected ink and consumes an empty region without history", () => {
    const instance=engine({scratchErase:true});
    instance.addStroke([{x:170,y:80}],{preserveInk:true});instance.eraseTargetFilter=()=>false;
    const undone=instance.addStroke([{x:400,y:80}],{preserveInk:true});instance.undo();
    const points=zigzag().concat(path([[96,-18],[120,0],[240,0],[240,150],[120,150],[120,0]]).slice(1));
    const before=instance.serialize(),count=instance.history.undoCount;
    expect(instance.previewEraseTargets(points).regions.length).toBeGreaterThan(0);
    expect(instance.addStroke(points)).toMatchObject({gesture:"erase",changed:false});
    expect(instance.serialize()).toBe(before);expect(instance.history.undoCount).toBe(count);
    expect(instance.redo()).toBe("stroke");expect(instance.getContentStrokes().some(s=>s.id===undone.id)).toBe(true);
  });

  test("removing the final stroke clears bindings and barriers; redo and reload keep it deleted", () => {
    const instance = engine({scratchErase:true,lineMinVoxels:4});
    instance.addStroke(path([[0,0],[100,0]]));
    instance.compileWetStrokes();
    const targetId = instance.getNodes()[0].id;
    instance.document.addNode({id:"reference",kind:"drawing",strokes:[createStroke(path([[0,100],[80,100]]))],
      bbox:{minX:0,minY:100,maxX:80,maxY:100},targetNodeId:targetId,targetLineId:"line",groupedNodeIds:[targetId]});
    instance.addStroke(zigzag());
    expect(instance.getNodes()).toHaveLength(1);
    expect(instance.getNodes()[0].targetNodeId).toBeNull();
    expect(instance.getNodes()[0].groupedNodeIds).toEqual([]);
    expect(instance.document.barrierCells.size).toBe(0);
    instance.undo();
    expect(instance.getNodes()).toHaveLength(2);
    expect(instance.document.barrierCells.size).toBeGreaterThan(0);
    instance.redo();
    const loaded = engine(); loaded.load(instance.serialize());
    expect(loaded.getContentStrokes()).toHaveLength(1);
  });
});

describe("arrow primitive gestures", () => {
  test("all 25 arrow variants are recognized on input, after preview and after compilation", () => {
    for (const [index, contour] of arrowContours.entries()) {
      for (const mode of ["input", "preview", "compiled"]) {
        const instance = engine({scratchErase:true});
        for (const [createdAt,duration,...vertices] of contour) {
          const points=vertices.map(([x,y],sample)=>({x,y,t:duration*sample/(vertices.length-1)}));
          instance.addStroke(points,{createdAt,startedAt:createdAt-duration});
          if(mode==="preview") instance.preparePrimitiveStrokes();
          if(mode==="compiled") instance.compileWetStrokes();
        }
        expect(instance.getContentStrokes(),`arrow ${index}, ${mode}`).toHaveLength(1);
        expect(instance.getContentStrokes()[0].primitive,`arrow ${index}, ${mode}`).toBe("arrow");
      }
    }
  });
  test("all saved arrows remain gestures with autoformatting off, including between previews",()=>{
    for(const [index,contour]of arrowContours.entries())for(const preview of [false,true]){
      const instance=engine({automaticFormatting:false,arrowGestures:true,scratchErase:false});
      for(const [createdAt,duration,...vertices]of contour){instance.addStroke(vertices.map(([x,y],sample)=>({x,y,t:duration*sample/(vertices.length-1)})),{createdAt,startedAt:createdAt-duration});if(preview)instance.preparePrimitiveStrokes();}
      expect(instance.getContentStrokes(),`arrow ${index}, preview ${preview}`).toHaveLength(1);expect(instance.getContentStrokes()[0].primitive).toBe("arrow");instance.compileWetStrokes();expect(instance.getContentStrokes()[0].primitive).toBe("arrow");
    }
  });

  test("saved arrows inside text nodes reprocess once and Undo permanently restores their exact ink", () => {
    const instance=engine();
    const nodes=arrowContours.map((contour,index)=> {
      const strokes=contour.map(([end,duration,...vertices],part)=>createStroke(vertices.map(([x,y],sample)=>({
        x:x+index*400,y:y+100,t:duration*sample/(vertices.length-1)
      })),{id:`arrow-${index}-${part}`,createdAt:10000*index+end}));
      return {id:`old-${index}`,kind:"text",strokes,bbox:require("../engine/geometry").bboxOfStrokes(strokes)};
    });
    instance.load(JSON.stringify({nodes}));
    const before=instance.document.captureState();
    expect(instance.reprocessArrows()).toBe(25);
    expect(instance.getContentStrokes()).toHaveLength(25);
    expect(instance.getNodes().every((node)=>node.primitive==="arrow")).toBe(true);
    expect(instance.reprocessArrows()).toBe(0);
    const arrows=instance.getContentStrokes().map((stroke)=>stroke.arrow);
    expect(instance.undo()).toBe("arrows");
    const rejected={...before,nodes:before.nodes.map(node=>({...node,strokes:node.strokes.map(stroke=>({...stroke,preserveInk:true}))}))};
    expect(instance.document.captureState()).toEqual(rejected);
    expect(instance.reprocessArrows()).toBe(0);
    const rejectedReload=engine();rejectedReload.load(instance.serialize());
    expect(rejectedReload.reprocessArrows()).toBe(0);
    expect(rejectedReload.getContentStrokes().map(stroke=>({id:stroke.id,points:stroke.points,preserveInk:stroke.preserveInk})))
      .toEqual(rejected.nodes.flatMap(node=>node.strokes.map(stroke=>({id:stroke.id,points:stroke.points,preserveInk:true}))));
    expect(instance.redo()).toBe("arrows");
    const restored=engine();restored.load(instance.serialize());
    expect(restored.getContentStrokes().map((stroke)=>stroke.arrow)).toEqual(arrows);
  });

  test("arrow contours work in every orientation without distorting the detected shaft", () => {
    for(const [index,contour] of arrowContours.entries()) for(let turn=0;turn<8;turn+=1) {
      const instance=engine();
      for(const [createdAt,duration,...vertices] of contour) {
        const points=transform(vertices.map(([x,y],sample)=>({x,y,t:duration*sample/(vertices.length-1)})),turn*Math.PI/4);
        instance.addStroke(points,{createdAt,startedAt:createdAt-duration});
      }
      const strokes=instance.getContentStrokes();
      expect(strokes,`arrow ${index}, turn ${turn}`).toHaveLength(1);
      expect(strokes[0].primitive,`arrow ${index}, turn ${turn}`).toBe("arrow");
      const raw=contour.flatMap(([, ,...vertices])=>vertices.map(([x,y])=>({x,y})));
      const bbox=require("../engine/geometry").computeBBox(raw);
      const extent=Math.hypot(bbox.maxX-bbox.minX,bbox.maxY-bbox.minY);
      const shaft=strokes[0].arrow.shaft;
      expect(Math.hypot(shaft.at(-1).x-shaft[0].x,shaft.at(-1).y-shaft[0].y)).toBeGreaterThan(extent*0.6);
      const original=transform(raw,turn*Math.PI/4);
      for(const endpoint of [shaft[0],shaft.at(-1)]) expect(original.some(point=>point.x===endpoint.x&&point.y===endpoint.y)).toBe(true);
    }
  });

  test("reprocessing retains unrelated ink and bindings in a mixed compiled node", () => {
    const instance=engine();
    const contour=arrowContours[0];
    const strokes=contour.map(([end,duration,...vertices],index)=>createStroke(vertices.map(([x,y],sample)=>({x,y,t:sample*duration/(vertices.length-1)})),{
      id:`part-${index}`,createdAt:end
    }));
    const unrelated=createStroke([{x:300,y:20},{x:302,y:24},{x:301,y:30}],{id:"ink",createdAt:6000});
    instance.document.addNode({id:"mixed",kind:"text",strokes:strokes.concat(unrelated),bbox:require("../engine/geometry").bboxOfStrokes(strokes.concat(unrelated))});
    const reference=createStroke([{x:500,y:20},{x:500,y:30}],{createdAt:10000});
    instance.document.addNode({id:"reference",kind:"drawing",strokes:[reference],bbox:reference.bbox,targetNodeId:"mixed"});
    expect(instance.reprocessArrows()).toBe(1);
    expect(instance.document.getNode("mixed").strokes).toEqual([unrelated]);
    expect(instance.document.getNode("reference").targetNodeId).toBe("mixed");
    expect(instance.getNodes().filter((node)=>node.primitive==="arrow")).toHaveLength(1);
    instance.undo();
    expect(instance.document.getNode("mixed").strokes).toHaveLength(4);
  });

  test("reprocessing a complete compiled arrow preserves its node identity and incoming references", () => {
    const instance=engine();
    const strokes=arrowContours[0].map(([end,duration,...vertices])=>createStroke(vertices.map(([x,y],sample)=>({x,y,t:sample*duration/(vertices.length-1)})),{createdAt:end}));
    instance.document.addNode({id:"old-arrow",kind:"text",strokes,bbox:require("../engine/geometry").bboxOfStrokes(strokes)});
    const reference=createStroke([{x:500,y:20},{x:500,y:30}],{createdAt:10000});
    instance.document.addNode({id:"reference",kind:"drawing",strokes:[reference],bbox:reference.bbox,targetNodeId:"old-arrow",groupedNodeIds:["old-arrow"]});
    expect(instance.reprocessArrows()).toBe(1);
    expect(instance.document.getNode("old-arrow").primitive).toBe("arrow");
    expect(instance.document.getNode("reference").targetNodeId).toBe("old-arrow");
    expect(instance.document.getNode("reference").groupedNodeIds).toEqual(["old-arrow"]);
  });

  test("three quick strokes form a single arrow in all eight directions and either endpoint", () => {
    for (let turn = 0; turn < 8; turn += 1) {
      for (const reverse of [false,true]) {
        const instance = engine();
        const shaft = path([[0,0],[200,0]]);
        instance.addStroke(transform(reverse ? shaft.reverse() : shaft, turn * Math.PI / 4 + 0.08), { createdAt: 1000 });
        instance.addStroke(transform(path([[200,0],[174,-18]]), turn * Math.PI / 4 + 0.08), { createdAt: 1300 });
        const arrow = instance.addStroke(transform(path([[174,18],[200,0]]), turn * Math.PI / 4 + 0.08), { createdAt: 1600 });
        expect(arrow.primitive).toBe("arrow");
        expect(instance.getContentStrokes()).toHaveLength(1);
        expect(arrow.angle).toBeCloseTo(turn*45+0.08*180/Math.PI,6);
        const [tail,tip]=transform([{x:0,y:0},{x:200,y:0}],turn*Math.PI/4+0.08);
        expect(arrow.arrow.shaft[0]).toEqual(tail);
        expect(arrow.arrow.shaft.at(-1)).toEqual(tip);
        expect({x:arrow.points.at(-1).x,y:arrow.points.at(-1).y}).toEqual(tip);
        expect(arrow.arrow.head.length).toBeGreaterThan(20);
      }
    }
  });

  test("continuous return gesture is detected and extracted as a primitive", () => {
    const raw = createStroke(path([[0,0],[200,0],[173,-20],[200,0],[173,20]]));
    expect(detectArrow(raw)?.kind).toBe("arrow");
    const primitives = extractPrimitives([raw], { cellSize:16 });
    expect(primitives.shapes[0].shape.kind).toBe("arrow");
    expect(primitives.shapes[0].stroke.primitive).toBe("arrow");
    const instance = engine();
    expect(instance.addStroke(raw.points).primitive).toBe("arrow");
    instance.preparePrimitiveStrokes();
    instance.compileWetStrokes();
    expect(instance.getNodes()[0].primitive).toBe("arrow");
    expect(instance.getNodes()[0].barrier).toBe(false);
    expect(instance.getNodes()[0].vdb.cells.length).toBeGreaterThan(0);
  });

  test("a gently curved shaft retains its angle, endpoints and full bow", () => {
    const shaft = Array.from({length:81}, (_,i) => ({x:200*i/80,y:12*4*(i/80)*(1-i/80),t:i*5}));
    const instance = engine();
    instance.addStroke(transform(shaft,0.16),{createdAt:1000});
    instance.preparePrimitiveStrokes();
    instance.addStroke(transform(path([[200,0],[172,-15]]),0.16),{createdAt:1500});
    const arrow = instance.addStroke(transform(path([[200,0],[177,21]]),0.16),{createdAt:2000});
    expect(arrow.primitive).toBe("arrow");
    expect(arrow.arrow.curvature).toBeGreaterThan(8);
    expect(arrow.arrow.curvature).toBeLessThan(13);
    const a=arrow.arrow.shaft[0], b=arrow.arrow.shaft.at(-1), m=arrow.arrow.shaft[16];
    expect(Math.abs((b.x-a.x)*(m.y-a.y)-(b.y-a.y)*(m.x-a.x))/200).toBeGreaterThan(8);
    expect(arrow.angle).toBeCloseTo(.16*180/Math.PI,6);
    const original=transform(shaft,.16);
    expect(arrow.arrow.shaft[0]).toEqual({x:original[0].x,y:original[0].y});
    expect(arrow.arrow.shaft.at(-1)).toEqual({x:original.at(-1).x,y:original.at(-1).y});
  });

  test("asymmetric bows and gentle S curves become analytic cubics with fixed endpoints rather than smoothed jitter", () => {
    for(const [c1,c2] of [[55,8],[42,-35]]) for(const rotation of [.23,1.37,3.6]) {
      const offset=u=>3*u*(1-u)*(c1*(1-u)+c2*u);
      const shaft=Array.from({length:241},(_,i)=>{const u=i/240;return {x:240*u,
        y:offset(u)+.7*Math.sin(53*Math.PI*u)*Math.sin(Math.PI*u),t:i*3};});
      const norm=Math.hypot(240,-3*c2),tx=240/norm,ty=-3*c2/norm;
      const a=[240-30*tx+20*ty,-30*ty-20*tx],b=[240-24*tx-22*ty,-24*ty+22*tx];
      const instance=engine();
      instance.addStroke(transform(shaft,rotation),{id:"shaft",createdAt:1000});
      instance.addStroke(transform(path([[240,0],a]),rotation),{id:"first-wing",createdAt:1300});
      const arrow=instance.addStroke(transform(path([b,[240,0]]),rotation),{id:"last-wing",createdAt:1600});
      expect(arrow.primitive).toBe("arrow");
      const expected=transform(Array.from({length:33},(_,i)=>({x:240*i/32,y:offset(i/32)})),rotation);
      expect(arrow.arrow.shaft[0]).toEqual(expected[0]);
      expect(arrow.arrow.shaft.at(-1)).toEqual(expected.at(-1));
      const errors=arrow.arrow.shaft.map((point,i)=>Math.hypot(point.x-expected[i].x,point.y-expected[i].y));
      expect(Math.max(...errors)).toBeLessThan(.2);
      const d=require("../src/ink-outline").prepareStrokePath(arrow).d;
      expect(d.match(/ C /g)).toHaveLength(1);
      expect(d.match(/ Q /g)).toHaveLength(2);
      expect(d).not.toContain(" L ");
      const before=structuredClone(arrow.arrow);
      instance.preparePrimitiveStrokes();instance.compileWetStrokes();instance.undo();instance.redo();
      const loaded=engine();loaded.load(instance.serialize());
      expect(loaded.getContentStrokes()[0].arrow).toEqual(before);
      expect(loaded.getContentStrokes()[0].originalStrokes).toHaveLength(3);
    }
  });

  test("the original pen endpoint is retained in the source while the fitted head follows the tangent", () => {
    for(const mode of ["continuous","shaft-wing","v-head","three-apex"]) for(const rotation of [.31,2.1]) {
      const instance=engine(),raw=mode==="continuous" ? [path([[0,0],[200,0],[173,-20],[200,0],[176,23]])]
        : mode==="shaft-wing" ? [path([[0,0],[200,0],[173,-20]]),path([[200,0],[176,23]])]
        : mode==="v-head" ? [path([[0,0],[200,0]]),path([[173,-20],[200,0],[176,23]])]
        : [path([[0,0],[200,0]]),path([[200,0],[173,-20]]),path([[176,23],[201,1]])];
      const transformed=raw.map(points=>transform(points,rotation));
      for(const [i,points] of transformed.entries())instance.addStroke(points,{createdAt:1000+i*300});
      const arrow=instance.getContentStrokes()[0];
      expect(arrow.primitive,mode).toBe("arrow");
      expect({x:arrow.points[0].x,y:arrow.points[0].y}).toEqual({x:transformed[0][0].x,y:transformed[0][0].y});
      const last=transformed.at(-1).at(-1);
      expect(arrow.originalStrokes.at(-1).points.at(-1)).toMatchObject({x:last.x,y:last.y});
      const [a,,tip,,b]=arrow.arrow.headCurve, control=arrow.arrow.shaftCurve[2];
      expect(Math.hypot(a.x-tip.x,a.y-tip.y)).toBeCloseTo(arrow.arrow.headLength,8);
      expect(Math.hypot(b.x-tip.x,b.y-tip.y)).toBeCloseTo(arrow.arrow.headLength,8);
      expect((a.x-b.x)*(tip.x-control.x)+(a.y-b.y)*(tip.y-control.y)).toBeCloseTo(0,8);
      if(mode==="three-apex")expect(arrow.arrow.shaft.at(-1)).toEqual({x:last.x,y:last.y});
    }
  });

  test("continuous arrows retain a gentle bow and tolerate imperfect retracing", () => {
    for (const rotation of [0,0.7,Math.PI/2,2.4]) {
      const shaft = Array.from({length:81}, (_,i) => ({x:200*i/80,y:10*4*(i/80)*(1-i/80),t:i*5}));
      const head = path([[200,0],[172,-18],[198,2],[175,21]]);
      const arrow = detectArrow(createStroke(transform(shaft.concat(head.slice(1)),rotation)));
      expect(arrow?.kind).toBe("arrow");
      expect(arrow.arrow.curvature).toBeGreaterThan(5);
      expect(arrow.angle).toBeCloseTo(rotation*180/Math.PI,6);
    }
  });

  test("slightly bowed head arms and a rounded shaft tip are recognized", () => {
    const shaft = path([[0,0],[198,1]]);
    const arm = (a,b) => Array.from({length:21},(_,i) => {
      const u=i/20;
      return {x:a[0]+(b[0]-a[0])*u,y:a[1]+(b[1]-a[1])*u+2*Math.sin(Math.PI*u)};
    });
    const points = shaft.concat(arm([198,1],[173,-19]).slice(1),arm([173,-19],[199,2]).slice(1),arm([199,2],[174,22]).slice(1));
    expect(detectArrow(createStroke(points))?.kind).toBe("arrow");
    const instance=engine();
    instance.addStroke(shaft,{createdAt:1000});
    instance.addStroke(arm([198,1],[173,-19]),{createdAt:1300});
    expect(instance.addStroke(arm([199,2],[174,22]),{createdAt:1600}).primitive).toBe("arrow");
  });

  test("the short timing window is measured at pen-down rather than after a long head stroke", () => {
    const instance=engine();
    instance.addStroke(path([[0,0],[200,0]]),{createdAt:1000});
    instance.addStroke(path([[200,0],[175,-20]]),{startedAt:1300,createdAt:6000});
    expect(instance.addStroke(path([[200,0],[175,20]]),{startedAt:6300,createdAt:10000}).primitive).toBe("arrow");
  });

  test("smooth pen head mirrors unequal arms around the shaft and stays stable through preview", () => {
    const instance = engine();
    const arrow = instance.addStroke(path([[0,0],[200,0],[170,-18],[200,0],[176,23]]));
    const head = arrow.arrow.head;
    const a=head[0], b=head.at(-1), tip=arrow.arrow.shaft.at(-1);
    expect(a.x).toBeCloseTo(b.x,8);
    expect(a.y).toBeCloseTo(-b.y,8);
    expect(arrow.arrow.headLength).toBeCloseTo((Math.hypot(30,18)+Math.hypot(24,23))/2,8);
    expect(head).toContainEqual(tip);
    expect({x:arrow.points.at(-1).x,y:arrow.points.at(-1).y}).toEqual(b);
    expect(head.some((point) => Math.abs(point.y-tip.y)>2 && Math.abs(point.y-tip.y)<8)).toBe(true);
    const original = JSON.parse(JSON.stringify(arrow));
    for (let pass=0;pass<3;pass+=1) instance.preparePrimitiveStrokes();
    expect(instance.getWetStrokes()[0]).toEqual(original);
    instance.compileWetStrokes();
    expect(instance.getNodes()[0].arrow).toEqual(original.arrow);
  });

  test("line and a single V-shaped head also form an arrow", () => {
    const instance = engine();
    instance.addStroke(path([[0,0],[200,0]]), { createdAt:1000 });
    const arrow = instance.addStroke(path([[175,-20],[200,0],[175,20]]), {createdAt:1400});
    expect(arrow.primitive).toBe("arrow");
  });

  test("arrow survives compile, undo/redo and reload without losing its geometry", () => {
    const instance = engine();
    instance.addStroke(path([[0,0],[200,0]]), { createdAt:1000 });
    instance.addStroke(path([[200,0],[175,-20]]), {createdAt:1300});
    const arrow = instance.addStroke(path([[200,0],[175,20]]), {createdAt:1600});
    instance.compileWetStrokes();
    expect(instance.getNodes()[0].primitive).toBe("arrow");
    expect(instance.getWetStrokes()).toHaveLength(0);
    expect(instance.undo()).toBe("compile");
    expect(instance.getNodes()).toHaveLength(0);
    expect(instance.getWetStrokes()).toHaveLength(3);
    expect(instance.getWetStrokes().at(-1).preserveInk).toBe(true);
    expect(instance.redo()).toBe("compile");
    const loaded = engine(); loaded.load(instance.serialize());
    expect(loaded.getNodes()[0].arrow).toEqual(arrow.arrow);
    expect(loaded.getNodes()[0].strokes[0].arrow).toEqual(arrow.arrow);
    expect(loaded.getNodes()[0].strokes[0].points).toEqual(arrow.points);
    expect(loaded.getNodes()[0].closed).toBe(false);
  });

  test("the next two contacts can complete a line after a pause, preview or compile", () => {
    for (const mode of ["compile","preview"]) {
      const instance = engine();
      instance.addStroke(path([[0,0],[200,0]]), {createdAt:1000});
      if (mode === "preview") instance.preparePrimitiveStrokes(); else instance.compileWetStrokes();
      expect(instance.getContentStrokes()[0].primitive).toBe("line");
      instance.addStroke(path([[200,0],[175,-20]]), {createdAt:6500});
      instance.preparePrimitiveStrokes();
      instance.addStroke(path([[200,0],[175,20]]), {createdAt:12000});
      expect(instance.getContentStrokes().map(s=>s.primitive)).toEqual(["arrow"]);
      instance.undo();expect(instance.getContentStrokes().some(s=>s.primitive==="line")).toBe(true);
    }
  });

  test("a loose head at the original pen tip can skip one unrelated contact, but not two", () => {
    for(const skipped of [0,1,2]) {
      const instance=engine();
      instance.addStroke(path([[0,0],[240,55]]),{createdAt:1000});
      instance.preparePrimitiveStrokes();
      expect(instance.getContentStrokes()[0].primitive).toBe("line");
      for(let i=0;i<skipped;i++)instance.addStroke([{x:500,y:500+i}],{createdAt:2000+i});
      const arrow=instance.addStroke(path([[221,36],[252,56],[218,70]]),{createdAt:7000});
      expect(arrow.primitive==="arrow").toBe(skipped<2);
      if (skipped<2) expect(arrow.arrow.shaft.at(-1)).toEqual({x:240,y:55});
    }
  });

  test("timeouts, unrelated ticks, ordinary angles and disabled recognition stay separate", () => {
    for (const options of [{delay:3000}, {arrowGestures:false,delay:300}]) {
      const instance = engine(options);
      instance.addStroke(path([[0,0],[200,0]]), {createdAt:1000});
      instance.addStroke(path([[200,0],[175,-20]]), {createdAt:1000+options.delay});
      const result = instance.addStroke(path([[200,0],[175,20]]), {createdAt:1300+options.delay});
      expect(result.primitive).not.toBe("arrow");
    }
    for (const vertices of [ [[0,0],[200,0],[200,100]], [[0,0],[200,0],[170,-20],[160,-40],[120,20]],
      [[0,0],[200,0],[170,-20],[200,0],[170,-30]] ]) {
      expect(detectArrow(createStroke(path(vertices)))).toBeNull();
    }
  });
});
