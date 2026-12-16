const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke, bboxOfStrokes, rasterizeStroke, parseCellKey, strokeSeparation, closestPointsBetweenSegments } = require("../engine/geometry");

const makeEngine = () => new GraphiteEngine({ cellSize:16, smoothingCells:0, blockingMaxGapCells:0, scratchErase:false });
const handwriting = (offset = 0) => Array.from({ length:61 }, (_, index) => ({
  x: offset + index / 4, y: 10 * Math.sin(index / 10), t: index * 4
}));

test("flashcard dust work is bounded by viewport and budget rather than document extent", () => {
  const {particlesInRect,hash}=require("../src/flashcards/dust"),seed=hash("large");
  const near={minX:0,minY:0,maxX:1024,maxY:768},far={minX:1e9,minY:1e9,maxX:1e9+1024,maxY:1e9+768};
  const local=[...particlesInRect(seed,near,100)],remote=[...particlesInRect(seed,far,100)];
  expect(local.length).toBeGreaterThan(1230);expect(remote.length).toBeGreaterThan(1230);
  expect(local.length).toBeLessThan(1450);expect(remote.length).toBeLessThan(1450);
  const bounded=[...particlesInRect(seed,{minX:0,minY:0,maxX:4096,maxY:4096},100)];
  expect(bounded.length).toBeLessThanOrEqual(2400);expect(bounded.length).toBeGreaterThan(2150);
});

describe("long writing regressions", () => {
  test("dense pen-up keeps exact ink and one history entry, then replay matches immediate recognition", () => {
    const config = { cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0, scratchErase: false, deferPrimitives: true };
    const deferred = new GraphiteEngine(config), direct = new GraphiteEngine(config);
    const vertices = [[10, 20], [240, 20], [212, 0], [240, 20], [212, 40]];
    const points = vertices.slice(1).flatMap(([x, y], side) => Array.from({ length: 90 }, (_, i) => {
      const a = vertices[side], u = i / 90;
      return { x: a[0] + (x - a[0]) * u, y: a[1] + (y - a[1]) * u, t: (side * 90 + i) * 4.125, pressure: .6 };
    })).concat({ x: 212, y: 40, t: 1485, pressure: .6 });
    const meta = { id: "dense-arrow", createdAt: 2000, startedAt: 500, color: "#e05252", comment: true };
    const stroke = deferred.addStroke(points, { ...meta, deferRecognition: true });
    direct.addStroke(points, meta);
    expect(stroke.points).toEqual(points); expect(stroke.pendingPrimitive).toBe(true); expect(stroke.primitive).toBeUndefined();
    expect(deferred.history.undoCount).toBe(1);
    deferred.preparePrimitiveStrokes({ symbols: false }); direct.preparePrimitiveStrokes({ symbols: false });
    expect(deferred.getContentStrokes()).toEqual(direct.getContentStrokes());
    expect(deferred.getContentStrokes()[0].primitive).toBe("arrow");
    expect(deferred.history.undoCount).toBe(1); expect(deferred.undo()).toBe("stroke");
    expect(deferred.getContentStrokes()[0]).toMatchObject({points,preserveInk:true});
    deferred.undo();expect(deferred.getContentStrokes()).toHaveLength(0);
    deferred.redo();
    deferred.redo(); deferred.preparePrimitiveStrokes({ symbols: false });
    expect(deferred.getContentStrokes()).toEqual(direct.getContentStrokes());
  });

  test("scratch contact checks only appended segments and invalidates replaced targets and changed widths", () => {
    const { findEraseTargets } = require("../engine/erase-gesture");
    let reads = 0;
    const point = (x, y) => ({ get x() { reads++; return x; }, get y() { reads++; return y; } });
    const points = Array.from({ length: 3000 }, (_, i) => point(i * .1, 0));
    const target = createStroke([{ x: 500, y: -10 }, { x: 500, y: 10 }]);
    const state = { active: true };
    expect(findEraseTargets(points, [target], state)).toEqual([]);
    reads = 0; findEraseTargets(points, [target], state);
    expect(reads).toBe(0);
    points.push(point(510, 0));
    expect(findEraseTargets(points, [target], state)).toEqual([target]);
    expect(reads).toBeLessThan(100);
    target.points = [{ x: 500, y: 30 }, { x: 500, y: 40 }]; target.bbox = require("../engine/geometry").computeBBox(target.points);
    expect(findEraseTargets(points, [target], state)).toEqual([]);
    expect(findEraseTargets(points, [target], state, () => 70)).toEqual([target]);
    expect(findEraseTargets(points, [target], state)).toEqual([]);
    expect(findEraseTargets([{ x: 0, y: 0 }, { x: 10, y: 0 }], [target], state)).toEqual([]);
  });

  test("ordinary ink rejects scratch erasing before any document segment search", () => {
    const { findEraseTargets } = require("../engine/erase-gesture");
    const points = Array.from({ length: 1600 }, (_, i) => ({ x: i * .1, y: i * .02 }));
    const target = { get bbox() { throw new Error("ordinary writing must not search target geometry"); } };
    expect(findEraseTargets(points, [target], { active: false })).toEqual([]);
  });

  test("unchanged rejected paths are cached and document enumeration stays lazy until motion activates", () => {
    const { findEraseTargets } = require("../engine/erase-gesture");
    let reads=0,enumerations=0;
    const points=Array.from({length:1600},(_,i)=>({get x(){reads++;return i*.1;},get y(){reads++;return i*.02;}})),state={active:false};
    const targets=()=>{enumerations++;return [];};
    findEraseTargets(points,targets,state);expect(enumerations).toBe(0);
    reads=0;findEraseTargets(points,targets,state);expect(reads).toBe(0);expect(enumerations).toBe(0);
    const scratch=Array.from({length:9},(_,i)=>({x:i*12,y:i%2?18:-18})),active={active:false};
    expect(findEraseTargets(scratch,targets,active)).toEqual([]);expect(active.active).toBe(true);expect(enumerations).toBe(1);
  });

  test("long smooth writing only reads appended samples and their immediate neighbours", () => {
    const { activateEraseGesture } = require("../engine/erase-gesture");
    const points = [], state = { active: false };
    let reads = 0;
    for (let i = 0; i < 1440; i++) {
      const y = 100 + 2 * Math.sin(i * .45) + 4 * Math.sin(i * .031);
      points.push({ get x() { reads++; return 100 + i * .5; }, get y() { reads++; return y; }, t: i * 5 });
      if (points.length % 4) continue;
      reads = 0;
      expect(activateEraseGesture(points, state)).toBe(false);
      expect(reads).toBeLessThan(64);
    }
  });

  test("one coalesced noisy word cannot trigger unlimited prefix scans or document searches", () => {
    const { findEraseTargets } = require("../engine/erase-gesture");
    let reads = 0;
    const points = Array.from({ length: 1800 }, (_, i) => {
      const y = 10 * Math.sin(i * .1) + 3 * Math.sin(i * .81);
      return { get x() { reads++; return i * .75; }, get y() { reads++; return y; }, t: i * 5 };
    });
    const targets = () => { throw new Error("unexpected eraser activation"); };
    const state = { active: false };
    expect(findEraseTargets(points, targets, state)).toEqual([]);
    expect(reads).toBeLessThan(5000000);
    reads = 0;
    points.push({ x: 1350, y: 12, t: 9000 });
    expect(findEraseTargets(points, targets, state)).toEqual([]);
    expect(reads).toBeLessThan(16);
  });

  test("lasso handles a long approach and reuses an unchanged region without rereading old samples or enclosed ink", () => {
    const {findEraseTargets}=require("../engine/erase-gesture");let reads=0;
    const point=(x,y)=>({get x(){reads++;return x;},get y(){reads++;return y;}});
    const points=[[0,0],[20000,0],[20200,0],[20200,200],[20000,200],[20000,10]].map(([x,y])=>point(x,y));
    const target={points:[point(20100,100),point(20120,100)],bbox:{minX:20100,minY:100,maxX:20120,maxY:100}},state={active:true};
    expect(findEraseTargets(points,[target],state)).toEqual([target]);
    reads=0;expect(findEraseTargets(points,[target],state)).toEqual([target]);expect(reads).toBe(0);
    points.push(point(20000,9.9));reads=0;expect(findEraseTargets(points,[target],state)).toEqual([target]);expect(reads).toBeLessThan(30);
  });

  test("SVG ink stays compact at subpixel precision without rounding the saved samples", () => {
    const { PenSmoothing } = require("../src/pen-smoothing"), { InkPath } = require("../src/stroke-path");
    const filter = new PenSmoothing(50), path = new InkPath();
    const points = Array.from({ length: 1000 }, (_, i) => filter.update({ x: i * .91, y: 100 + 3 * Math.sin(i * .12), t: i * 4.125 }));
    const saved = JSON.stringify(points);
    for (const p of points) path.add(p);
    const data = path.data();
    expect(data.length).toBeLessThan(36000);
    expect(data).not.toMatch(/\d+\.\d{4}/);
    const numbers = data.match(/-?\d+(?:\.\d+)?/g).map(Number), end = points.at(-1);
    expect(Math.abs(numbers.at(-2) - end.x) * 4).toBeLessThan(.0021);
    expect(Math.abs(numbers.at(-1) - end.y) * 4).toBeLessThan(.0021);
    expect(JSON.stringify(points)).toBe(saved);
  });

  test("undo snapshots share unchanged geometry and stay isolated from preview, restore and later edits", () => {
    const engine = makeEngine();
    const first = engine.addStroke(handwriting());
    engine.addStroke(handwriting(80));
    const entries = engine.history.entries;
    expect(entries[0].after.wetStrokes[0]).toBe(entries[1].before.wetStrokes[0]);
    expect(entries[1].before.wetStrokes[0]).toBe(entries[1].after.wetStrokes[0]);
    expect(entries[0].after.wetStrokes[0].points).not.toBe(first.points);
    const saved = JSON.stringify(entries[0]);
    engine.preparePrimitiveStrokes();
    engine.compileWetStrokes();
    engine.undo();
    engine.getWetStrokes()[0].points[0].x += 500;
    expect(JSON.stringify(entries[0])).toBe(saved);
    engine.undo();
    expect(engine.getWetStrokes()).toHaveLength(1);
    expect(engine.getWetStrokes()[0].points[0].x).toBe(0);
    engine.redo();
    expect(engine.getWetStrokes()).toHaveLength(2);
  });

  test("retracting an appended dot keeps stationary fields, grid owners and saved highlight objects without a rebuild", () => {
    const engine = makeEngine(), document = engine.document;
    document.nodes = Array.from({ length: 400 }, (_, i) => {
      const stroke = createStroke(handwriting(i % 10 * 80).map(p => ({ ...p, y:p.y + Math.floor(i / 10) * 80 })), { id:`pan-ink-${i}` });
      return { id:`pan-field-${i}`, kind:"text", strokes:[stroke], bbox:stroke.bbox };
    });
    document.rebuildIndexesAndGrid(); engine.addHighlight([{ x:20, y:4000 }, { x:80, y:4000 }]); engine.history.clear();
    const saved = engine.serialize(), nodes = document.nodes.slice(), highlights = document.highlights;
    const owners = new Map(document.grid.owners), checkpoint = engine.history.checkpoint();
    const dot = engine.addStroke([{ x:2000, y:2000 }], { preserveInk:true }), entry = engine.history.entries.at(-1);
    document.rebuildIndexesAndGrid = () => { throw new Error("Pan must not rebuild stationary geometry"); };
    document.mergeContentNodesByFieldOverlap = () => { throw new Error("Pan must not cluster stationary fields"); };
    expect(document.retractWetAppend(entry.before, entry.after)).toBe(true);
    expect(engine.history.rollback(checkpoint, entry)).toBe(true);
    expect(engine.serialize()).toBe(saved); expect(document.highlights).toBe(highlights);
    expect(document.grid.owners.size).toBe(owners.size); expect(document.grid.hasOwner(dot.id)).toBe(false);
    for (let i = 0; i < nodes.length; i++) {
      expect(document.nodes[i]).toBe(nodes[i]); expect(document.grid.owners.get(nodes[i].id)).toBe(owners.get(nodes[i].id));
    }
    expect(engine.history.bytes).toBe(0); expect(engine.history.retained.size).toBe(0);
  });

  test("append retraction declines recognition edits, barriers and replaced stationary geometry without changing the document", () => {
    for (const reason of ["node", "wet", "metadata", "barrier", "current-node", "current-stroke", "removed-stroke"]) {
      const engine = makeEngine(), document = engine.document;
      const wet = engine.addStroke(handwriting(), { preserveInk:true });
      const stroke = createStroke(handwriting(200)); document.addNode({ id:"saved", kind:"text", strokes:[stroke], bbox:stroke.bbox });
      const before = document.captureHistoryState();
      if (reason === "node") document.nodes[0].bbox = { ...document.nodes[0].bbox, maxX:1000 };
      if (reason === "wet") wet.writingText = true;
      if (reason === "metadata") document.separations = [{ id:"cut", strokeIds:[wet.id] }];
      const dot = document.createStroke([{ x:2000, y:2000 }]);
      if (reason === "barrier") { dot.primitive = "line"; dot.barrier = true; }
      document.addWetStroke(dot);
      const after = document.captureHistoryState();
      if (reason === "current-node") document.nodes[0].bbox = { ...document.nodes[0].bbox, maxX:2000 };
      if (reason === "current-stroke") stroke.points = [{ x:4000, y:4000 }];
      if (reason === "removed-stroke") document.nodes[0].strokes.pop();
      const saved = engine.serialize();
      expect(document.retractWetAppend(before, after), reason).toBe(false);
      expect(engine.serialize(), reason).toBe(saved); expect(document.getWetStroke(dot.id)).toBe(dot);
    }
  });

  test("cached recognition preserves preview and direct-compile geometry and invalidates when options change", () => {
    const cached = makeEngine(), direct = makeEngine();
    for (let index = 0; index < 20; index += 1) {
      cached.addStroke(handwriting(index * 40), { id:`stroke-${index}` });
      direct.addStroke(handwriting(index * 40), { id:`stroke-${index}` });
    }
    cached.preparePrimitiveStrokes();
    const stroke = cached.getWetStrokes()[0];
    const cache = cached.primitiveCache;
    const recognition = cache.get(stroke);
    expect(recognition).toBeDefined();
    cached.preparePrimitiveStrokes();
    expect(cache.get(stroke)).toBe(recognition);
    cached.compileWetStrokes(); direct.compileWetStrokes();
    const geometry = (engine) => engine.getNodes().map((node) => ({ kind:node.kind, primitive:node.primitive,
      strokes:node.strokes.map((item) => ({id:item.id,points:item.points})) }));
    expect(geometry(cached)).toEqual(geometry(direct));
    cached.configure({cellSize:8});
    expect(cached.primitiveCache).not.toBe(cache);
  });

  test("bounded segment search matches exhaustive nearest-segment selection", () => {
    const exhaustive = (a,b) => {
      let best = null;
      for (let i=0;i<Math.max(1,a.points.length-1);i+=1) {
        const p=a.points[i], q=a.points[Math.min(i+1,a.points.length-1)];
        for (let j=0;j<Math.max(1,b.points.length-1);j+=1) {
          const r=b.points[j], s=b.points[Math.min(j+1,b.points.length-1)];
          const result=closestPointsBetweenSegments(p.x,p.y,q.x,q.y,r.x,r.y,s.x,s.y);
          if (!best || result.distanceSq < best.distanceSq) best=result;
          if (best.distanceSq===0) return {dx:0,dy:0,distance:0};
        }
      }
      return {dx:best.pointB.x-best.pointA.x,dy:best.pointB.y-best.pointA.y,distance:Math.sqrt(best.distanceSq)};
    };
    for (let index=0;index<40;index+=1) {
      const a=createStroke(handwriting(index*0.5).slice(0,index%4===0?1:61));
      const b=createStroke(handwriting(10+index).map((point,i) => ({...point,y:point.y+index*0.3+Math.sin(i)*2})));
      expect(strokeSeparation(a,b)).toEqual(exhaustive(a,b));
      expect(strokeSeparation(b,a)).toEqual(exhaustive(b,a));
    }
  });
  test("pen lifts between blocks preserve the first equal-distance direction and isolated dots", () => {
    const origin={points:[{x:0,y:0}]};
    for(const n of [11,12,13,23,24,25]) {
      const points=Array.from({length:n},(_,i)=>({x:-n-3+i,y:0}));
      points.push({x:-3,y:0},{x:0,y:3,move:true},{x:0,y:6});
      const stroke={points};
      expect(strokeSeparation(origin,stroke)).toEqual({dx:-3,dy:0,distance:3});
      expect(strokeSeparation(stroke,origin)).toEqual({dx:3,dy:0,distance:3});
      stroke.points=[...points,{x:0,y:-2,move:true}];
      expect(strokeSeparation(origin,stroke)).toEqual({dx:0,dy:-2,distance:2});
      stroke.points=[...stroke.points,{x:0,y:2}];
      expect(strokeSeparation(origin,stroke)).toEqual({dx:0,dy:0,distance:0});
    }
  });
});

describe("field tool performance and equivalence", () => {
  const add = (engine,id,x,y=20) => {
    const strokes = [0,50,100].map((offset,i) => createStroke(handwriting(x+offset).map(p => ({...p,y:p.y+y})),{id:`${id}-${i}`}));
    return engine.document.addNode({id,kind:"text",strokes,bbox:bboxOfStrokes(strokes)});
  };
  function assertColdRebuild(document) {
    const snapshot = () => ({
      fields:document.nodes.map(node => ({id:node.id,vdb:node.vdb})),
      barriers:[...document.barrierCells],
      owners:[...document.grid.owners].map(([id,cells]) => [id,[...cells]])
    });
    const cached = snapshot();
    document.nodeCellCache = new WeakMap(); document.nodeFieldCache = new WeakMap(); document.normalizedTopologies = new WeakMap();
    document.rebuildIndexesAndGrid();
    expect(snapshot()).toEqual(cached);
  }

  test("a long vertical column queries local bridge boxes rather than every node pair",()=>{
    const engine=makeEngine(),document=engine.document;
    document.nodes=Array.from({length:800},(_,i)=>{
      const stroke=createStroke([{x:20,y:i*200},{x:35,y:i*200+10}],{id:`column-ink-${i}`,createdAt:i*100});
      return {id:`column-${i}`,kind:"text",strokes:[stroke],bbox:stroke.bbox};
    });
    document.rebuildIndexesAndGrid();
    let reads=0;
    for(const node of document.nodes){const box=node.bbox;Object.defineProperty(node,"bbox",{get(){reads++;return box;}});}
    const result=document.mergeContentNodesByFieldOverlap();
    expect(result.merged).toBe(0);expect(document.nodes).toHaveLength(800);
    expect(reads).toBeLessThan(800*20);
  });

  test("local transforms reuse stationary VDB and match cold rebuilds through clipping, topology, settings and history", () => {
    const engine = new GraphiteEngine({cellSize:16,smoothingCells:2,blockingMaxGapCells:16,scratchErase:false});
    engine.setCanvas({mode:"a4-grid"});
    for(let i=0;i<24;i++)add(engine,`n${i}`,20+(i%3)*180,40+Math.floor(i/3)*100);
    const document=engine.document; document.rebuildIndexesAndGrid();
    const stationary=document.getNode("n23").vdb;
    const compute=document.computeNodeCells.bind(document);let calls=0;
    document.computeNodeCells=(...args)=>{calls++;return compute(...args);};
    const session=engine.tools.beginTransform(["n0"]), source=JSON.stringify(session.originals);
    for(let i=0;i<8;i++)session.update({dx:10+i,dy:5+i,scale:1+i*.02});
    session.commit();
    expect(calls).toBe(8);expect(document.getNode("n23").vdb).toBe(stationary);
    expect(JSON.stringify(session.originals)).toBe(source);assertColdRebuild(document);
    engine.tools.mergeFields(["n0","n1"]);assertColdRebuild(document);
    engine.tools.separateFields([{x:70,y:-20},{x:70,y:110}]);assertColdRebuild(document);
    engine.tools.transformFields(["n2"],{dx:200});assertColdRebuild(document);

    const barrier=createStroke([{x:60,y:0},{x:60,y:900}],{id:"barrier-ink"});
    barrier.primitive="line";barrier.barrier=true;
    document.addNode({id:"barrier",kind:"line",barrier:true,primitive:"line",strokes:[barrier],bbox:barrier.bbox});
    assertColdRebuild(document);
    engine.tools.transformFields(["barrier"],{dx:35});assertColdRebuild(document);
    document.removeNode("barrier");assertColdRebuild(document);

    const ellipse={cx:250,cy:250,rx:230,ry:230,rotation:0};
    const oval=createStroke(Array.from({length:65},(_,i)=>({x:250+230*Math.cos(i*Math.PI/32),y:250+230*Math.sin(i*Math.PI/32)})),{id:"oval-ink"});
    Object.assign(oval,{primitive:"ellipse",barrier:true,ellipse});
    document.addNode({id:"oval",kind:"shape",primitive:"ellipse",barrier:true,ellipse,strokes:[oval],bbox:oval.bbox});
    assertColdRebuild(document);
    engine.tools.transformFields(["oval"],{scale:1.1,dx:20});assertColdRebuild(document);
    engine.configure({smoothingCells:1,paddingCells:1,cellSize:20});assertColdRebuild(document);
    engine.undo();assertColdRebuild(document);engine.redo();assertColdRebuild(document);
  });

  test("cell cache is isolated from callers and invalidates replaced ink and processing options", () => {
    const engine=makeEngine(),node=add(engine,"word",10),document=engine.document;
    const initial=document.computeNodeCells(node);initial.clear();
    expect(document.computeNodeCells(node).size).toBeGreaterThan(0);
    for(const options of [{applySmoothing:false},{applyBlocking:false},{applyBarriers:false},{}]) {
      expect(document.computeNodeCells(node,options)).toEqual(document.computeNodeCells({...node},options));
    }
    node.strokes[0].points=node.strokes[0].points.map(p=>({...p,x:p.x+75}));
    document.rebuildIndexesAndGrid();assertColdRebuild(document);
  });

  test("indexed nearest ink cells preserve exhaustive endpoint selection, including equal-distance ties and disconnected ink", () => {
    const engine=makeEngine(),size=engine.document.cellSize;
    const cells=node=>[...new Set(node.strokes.flatMap(stroke=>[...rasterizeStroke(stroke.points,size)]))]
      .map(key=>{const [x,y]=parseCellKey(key);return {x:(x+.5)*size,y:(y+.5)*size};});
    const exhaustive=(a,b)=>{
      let best={distance:Infinity};
      for(const p of cells(a))for(const q of cells(b)){
        const distance=Math.hypot(p.x-q.x,p.y-q.y);
        if(distance<best.distance)best={distance,a:p,b:q};
      }
      return best;
    };
    for(let i=0;i<12;i++){
      const a={strokes:[createStroke(Array.from({length:120},(_,j)=>({x:(j%15)*32,y:Math.floor(j/15)*32,move:true})))]};
      const b={strokes:[createStroke(Array.from({length:120},(_,j)=>({x:400+(i%3)*16+(j%15)*32,y:(i-6)*16+Math.floor(j/15)*32,move:true})))]};
      expect(engine.tools.resolver.nearest(a,b)).toEqual(exhaustive(a,b));
      expect(engine.tools.resolver.nearest(b,a)).toEqual(exhaustive(b,a));
    }
  });
});
