const { test, expect } = require("bun:test");
const path = require("path");
const { BackgroundEngine } = require("../engine/background");
const { GraphiteEngine } = require("../engine");
const waveContours = require("./fixtures/contours").waves;

const workerPath = path.resolve(__dirname, "../engine/worker.js");
const options = { cellSize:16, paddingCells:1, smoothingCells:1, blockingMaxGapCells:4 };
const state = (engine) => ({ wetStrokes: engine.getWetStrokes(), nodes: engine.getNodes() });
const geometry = (engine) => engine.getNodes().map((node) => ({kind:node.kind,primitive:node.primitive,
  strokes:node.strokes, bbox:node.bbox, vdb:node.vdb, arrow:node.arrow}));

test("deferred extensions and closure update a saved corner and its field in place", async () => {
  const engine = new GraphiteEngine({...options, deferPrimitives:true, lineMinVoxels:6});
  const background = new BackgroundEngine(workerPath);
  const sides = [[[100,200],[100,400]], [[100,400],[300,400]], [[300,400],[300,230]],
    [[300,200],[300,130]], [[100,130],[140,130]]];
  try {
    let id;
    for (const [i,vertices] of sides.entries()) {
      engine.addStroke(vertices.map(([x,y])=>({x,y})),{createdAt:1000+i*2000,deferRecognition:true});
      const op=i===0?"compile":"preview";
      engine.applyBackgroundResult(await background.run(op,engine.options,engine.document.captureState()),op);
      const [node]=engine.getNodes();
      id ??= node.id;
      expect(engine.getWetStrokes()).toHaveLength(0);
      expect(node.id).toBe(id);
      expect(node.primitive).toBe(["line","angle","open-rectangle","open-rectangle","rectangle"][i]);
      expect(node.strokes[0].primitive).toBe(node.primitive);
      if(i>=3)expect(node.bbox.minY).toBe(130);
    }
    expect(engine.getNodes()[0].closed).toBe(true);
    expect(engine.getNodes()[0].strokes[0].originalStrokes).toHaveLength(5);
  } finally { background.close(); }
});

test("source and bundled workers preserve width-only edits, fixed groups and resets", async () => {
  for (const filename of [workerPath, path.resolve(__dirname, "../engine-worker.js")]) {
    const background = new BackgroundEngine(filename);
    try {
      const engine = new GraphiteEngine({ ...options, arrowGestures: false });
      const a = engine.addStroke([{ x: 100, y: 100 }, { x: 140, y: 120 }], { preserveInk: true });
      const b = engine.addStroke([{ x: 120, y: 80 }, { x: 120, y: 140 }], { preserveInk: true });
      engine.widths.set([a.id], 30); const input = () => ({ ...engine.document.captureState(), canvas: engine.document.canvas });
      await background.run("preview", engine.options, input()); engine.widths.set([a.id], 80);
      const expected = engine.document.captureState().strokeWidthModifiers;
      engine.applyBackgroundResult(await background.run("compile", engine.options, input()), "compile");
      expect(engine.widths.all).toEqual(expected); expect(engine.widths.increase(b)).toBe(0);
      engine.undo(); expect(engine.widths.all).toEqual(expected); engine.redo(); expect(engine.widths.all).toEqual(expected);
      engine.widths.set([a.id], 0); engine.applyBackgroundResult(await background.run("preview", engine.options, input()), "preview");
      expect(engine.widths.all).toEqual([]);
    } finally { background.close(); }
  }
});

test("source and bundled workers preserve tag-only edits, fixed membership, and history", async () => {
  for (const filename of [workerPath, path.resolve(__dirname, "../engine-worker.js")]) {
    const background = new BackgroundEngine(filename);
    try {
      const engine = new GraphiteEngine({ ...options, arrowGestures:false });
      const a = engine.addStroke([{x:100,y:100},{x:140,y:120}], { preserveInk:true });
      const b = engine.addStroke([{x:120,y:80},{x:120,y:140}], { preserveInk:true });
      engine.tags.add([a.id], "#first");
      const input = () => ({ ...engine.document.captureState(), canvas:engine.document.canvas });
      await background.run("preview", engine.options, input());
      engine.tags.add([a.id], "#second");
      const expected = engine.document.captureState().strokeTags;
      engine.applyBackgroundResult(await background.run("compile", engine.options, input()), "compile");
      expect(engine.tags.all).toEqual(expected); expect(engine.tags.tags(b)).toEqual([]);
      expect(engine.tags.resolve([a.id])).toHaveLength(1);
      engine.undo(); expect(engine.tags.all).toEqual(expected); engine.redo(); expect(engine.tags.all).toEqual(expected);
      engine.tags.remove([a.id]);
      engine.applyBackgroundResult(await background.run("preview", engine.options, input()), "preview");
      expect(engine.tags.all).toEqual([]);
    } finally { background.close(); }
  }
});

test("worker cache respects a color-only edit before primitive replacement and compilation", async () => {
  const background=new BackgroundEngine(workerPath);
  try {
    const engine=new GraphiteEngine({...options,lineMinVoxels:4});
    const stroke=engine.document.createStroke([{x:0,y:80},{x:200,y:80}],{id:"colored-line"});
    engine.document.addWetStroke(stroke);
    // Leave speculative geometry in the worker, then retry the same points with new metadata.
    await background.run("primitive-preview",engine.options,state(engine));
    expect(stroke.primitive).toBeUndefined();
    engine.setStrokeColor([stroke.id],"#e05252");
    engine.applyBackgroundResult(await background.run("compile",engine.options,state(engine)),"compile");
    expect(engine.getContentStrokes()[0].color).toBe("#e05252");
    expect(engine.getContentStrokes()[0].primitive).toBe("line");
    const loaded=new GraphiteEngine(options);loaded.load(engine.serialize());
    expect(loaded.getContentStrokes()[0].color).toBe("#e05252");
  } finally {background.close();}
});

test("worker preview grows compiled ellipses and transfers node geometry and VDB", async () => {
  const background=new BackgroundEngine(workerPath);
  try {
    const engine=new GraphiteEngine({...options,deferPrimitives:true});
    engine.addStroke(Array.from({length:81},(_,i)=>({x:300+100*Math.cos(i*Math.PI/40),y:300+100*Math.sin(i*Math.PI/40)})));
    engine.compileWetStrokes();
    const node=engine.getNodes()[0], before={...node.ellipse};
    // Raw restored state can reach the worker before an inline adaptation.
    engine.document.addWetStroke(engine.document.createStroke([{x:280,y:300},{x:425,y:300}]));
    const result=await background.run("primitive-preview",engine.options,state(engine));
    expect(result.nodeGeometry).toHaveLength(1);
    engine.applyBackgroundResult(result,"preview");
    expect(node.ellipse.rx).toBeGreaterThan(before.rx);
    expect(node.strokes[0].ellipse).toEqual(node.ellipse);
    expect(node.bbox).toEqual(node.strokes[0].bbox);
    expect(engine.document.grid.getOwnerCells(node.id)).toEqual(new Set(node.vdb.cells.map(([x,y])=>`${x},${y}`)));
    const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());
    expect(loaded.getNodes()[0].ellipse).toEqual(node.ellipse);
  } finally {background.close();}
});

test("source and bundled workers retain directional ellipse growth and analytic arrow geometry", async () => {
  for(const filename of [workerPath,path.resolve(__dirname,"../engine-worker.js")]) {
    const background=new BackgroundEngine(filename);
    try {
      const config={...options,deferPrimitives:true,symbols:{enabled:false},scratchErase:false};
      const engine=new GraphiteEngine(config);
      engine.addStroke(Array.from({length:121},(_,i)=>({x:300+100*Math.cos(i*Math.PI/60),
        y:300+70*Math.sin(i*Math.PI/60)})),{id:"oval",createdAt:1000});
      engine.compileWetStrokes();
      const base={...engine.getContentStrokes()[0].ellipse};
      engine.document.addWetStroke({...engine.document.createStroke([{x:390,y:300},{x:430,y:300}],{id:"content",createdAt:5000}),preserveInk:true});
      const shaft=Array.from({length:81},(_,i)=>{const u=i/80;return {x:600+220*u,y:700+3*u*(1-u)*(38*(1-u)-15*u),t:i*5};});
      const points=shaft.concat([{x:795,y:675,t:500},{x:820,y:700,t:600},{x:794,y:721,t:700}]);
      engine.document.addWetStroke(engine.document.createStroke(points,{id:"arrow",createdAt:10000}));
      const input=()=>({...engine.document.captureState(),canvas:engine.document.canvas});
      const direct=new GraphiteEngine(config);direct.load(engine.serialize());direct.preparePrimitiveStrokes();
      engine.applyBackgroundResult(await background.run("primitive-preview",engine.options,input()),"preview");
      const oval=engine.getContentStrokes().find(stroke=>stroke.id==="oval"),arrow=engine.getContentStrokes().find(stroke=>stroke.id==="arrow");
      expect(oval.ellipse.cx-oval.ellipse.rx).toBeCloseTo(base.cx-base.rx,6);
      expect(oval.ellipse.cy).toBeCloseTo(base.cy,6);expect(oval.ellipse.ry).toBe(base.ry);
      expect(oval.ellipse.cx+oval.ellipse.rx).toBeGreaterThan(432);
      expect(arrow.arrow).toEqual(direct.getContentStrokes().find(stroke=>stroke.id==="arrow").arrow);
      expect(arrow.arrow.shaftCurve).toHaveLength(4);expect(arrow.arrow.headCurve).toHaveLength(5);
      const curves=structuredClone(arrow.arrow),ellipse={...oval.ellipse};
      engine.applyBackgroundResult(await background.run("compile",engine.options,input()),"compile");
      engine.undo();engine.redo();
      const loaded=new GraphiteEngine(config);loaded.load(engine.serialize());loaded.preparePrimitiveStrokes();
      expect(loaded.getContentStrokes().find(stroke=>stroke.id==="oval").ellipse).toEqual(ellipse);
      expect(loaded.getContentStrokes().find(stroke=>stroke.id==="arrow").arrow).toEqual(curves);
    } finally {background.close();}
  }
});

test("worker cache respects metadata-only ellipse exclusions before geometry is changed", async () => {
  const {packState}=require("../engine/background-state"),{createBackgroundProcessor}=require("../engine/background-processor");
  const engine=new GraphiteEngine({...options,deferPrimitives:true});
  engine.addStroke(Array.from({length:81},(_,i)=>({x:300+100*Math.cos(i*Math.PI/40),y:300+100*Math.sin(i*Math.PI/40)})),{id:"oval"});
  engine.compileWetStrokes();
  const base={...engine.getContentStrokes()[0].ellipse};
  const stroke={...engine.document.createStroke([{x:390,y:300},{x:420,y:300}],{id:"content"}),preserveInk:true,ellipseExclusions:["oval"]};
  engine.document.addWetStroke(stroke);
  const processor=createBackgroundProcessor(),versions={points:new WeakMap(),next:0};
  const input=()=>({...engine.document.captureState(),canvas:engine.document.canvas});
  const run=id=>processor({id,operation:"primitive-preview",options:engine.options,packed:structuredClone(packState(input(),versions))});
  const first=await run(1);expect(first.error).toBeUndefined();expect(first.nodeGeometry).toHaveLength(0);
  delete stroke.ellipseExclusions;
  const second=await run(2);expect(second.error).toBeUndefined();expect(second.nodeGeometry).toHaveLength(1);
  expect(second.nodeGeometry[0].ellipse.cx).toBeGreaterThan(300);
  expect(second.nodeGeometry[0].ellipse.cx-second.nodeGeometry[0].ellipse.rx).toBeCloseTo(base.cx-base.rx,6);
});

test("discarded ellipse previews cannot poison the worker cache on retry", async () => {
  const background = new BackgroundEngine(workerPath);
  try {
    for (const operation of ["primitive-preview", "preview"]) {
      const engine = new GraphiteEngine({ ...options, deferPrimitives: true });
      engine.addStroke(Array.from({length:81},(_,i)=>({x:300+100*Math.cos(i*Math.PI/40),y:300+100*Math.sin(i*Math.PI/40)})));
      engine.compileWetStrokes();
      const node = engine.getNodes()[0], before = { ...node.ellipse };
      engine.document.addWetStroke(engine.document.createStroke([{x:390,y:300},{x:420,y:300}]));
      const input = () => ({ ...state(engine), canvas: engine.document.canvas });
      const discarded = await background.run(operation, engine.options, input());
      expect(discarded.nodeGeometry).toHaveLength(1);
      expect(node.ellipse).toEqual(before);
      const retry = await background.run(operation, engine.options, input());
      expect(retry.changed).toBeGreaterThan(0);
      expect(retry.nodeGeometry).toHaveLength(1);
      expect(retry.changedIds).toContain(node.strokes[0].id);
      engine.applyBackgroundResult(retry, "preview");
      expect(node.ellipse.rx).toBeGreaterThan(before.rx);
      expect(node.strokes[0].ellipse).toEqual(node.ellipse);
      expect(node.bbox).toEqual(node.strokes[0].bbox);
      const accepted = await background.run(operation, engine.options, input());
      expect(accepted.changed).toBe(0);
      expect(accepted.nodeGeometry).toHaveLength(0);
    }
  } finally { background.close(); }
});

test("worker honors saved writing ownership beyond the original ellipse, including metadata-only cache changes", async () => {
  const background = new BackgroundEngine(workerPath);
  try {
    const engine = new GraphiteEngine({ ...options, deferPrimitives: true });
    engine.addStroke(Array.from({ length: 81 }, (_, i) => ({
      x: 300 + 100 * Math.cos(i * Math.PI / 40), y: 300 + 100 * Math.sin(i * Math.PI / 40)
    })), { id: "enclosure" });
    engine.compileWetStrokes();
    const node = engine.getNodes()[0], base = { ...node.ellipse };
    const stroke = { ...engine.document.createStroke([
      { x: 410, y: 290 }, { x: 420, y: 310 }, { x: 435, y: 290 }, { x: 480, y: 310 }
    ], { id: "writing" }), preserveInk: true };
    engine.document.addWetStroke(stroke);
    const input = () => ({ ...state(engine), canvas: engine.document.canvas });
    const outside = await background.run("primitive-preview", engine.options, input());
    engine.applyBackgroundResult(outside, "preview");
    expect(node.ellipse).toEqual(base);
    stroke.ellipseId = "enclosure";
    const preview = await background.run("primitive-preview", engine.options, input());
    engine.applyBackgroundResult(preview, "preview");
    expect(node.ellipse.cx + node.ellipse.rx).toBeGreaterThan(480);
    expect(require("../engine/primitives").ellipseContainsStroke(node.ellipse, stroke)).toBe(true);
    const expanded = { ...node.ellipse };
    engine.applyBackgroundResult(await background.run("compile", engine.options, input()), "compile");
    const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize()); loaded.preparePrimitiveStrokes();
    expect(loaded.getContentStrokes().find(item => item.id === "enclosure").ellipse).toEqual(expanded);
    expect(loaded.getContentStrokes().find(item => item.id === "writing").ellipseId).toBe("enclosure");
  } finally { background.close(); }
});

test("background preview and compile match inline geometry, barriers and undo/reload", async () => {
  const background = new BackgroundEngine(workerPath);
  try {
    const engine = new GraphiteEngine(options), direct = new GraphiteEngine(options);
    const paths = [ [[0,0],[200,0],[175,-20],[200,0],[175,20]],
      [[0,100],[5,120],[10,100],[15,120],[20,100]], [[300,0],[600,0]] ];
    for (let index=0;index<paths.length;index+=1) {
      const points=paths[index].map(([x,y],i)=>({x,y,t:i*8}));
      engine.addStroke(points,{id:`stroke-${index}`,createdAt:1000+index*3000});
      direct.addStroke(points,{id:`stroke-${index}`,createdAt:1000+index*3000});
    }
    const original=engine.getWetStrokes()[1];
    const preview=await background.run("preview",engine.options,state(engine));
    engine.applyBackgroundResult(preview,"preview");
    direct.preparePrimitiveStrokes();
    expect(engine.getWetStrokes()).toEqual(direct.getWetStrokes());
    expect(engine.getWetStrokes()[1]).toBe(original);
    const compiled=await background.run("compile",engine.options,state(engine));
    engine.applyBackgroundResult(compiled,"compile");
    direct.compileWetStrokes();
    expect(geometry(engine)).toEqual(geometry(direct));
    expect(engine.document.barrierCells).toEqual(direct.document.barrierCells);
    expect(new Set(engine.document.grid.cells.keys())).toEqual(new Set(direct.document.grid.cells.keys()));
    for (const node of engine.getNodes()) {
      expect(engine.document.grid.getOwnerCells(node.id)).toEqual(new Set(node.vdb.cells.map(([x,y])=>`${x},${y}`)));
    }
    expect(engine.undo()).toBe("compile");
    expect(engine.getWetStrokes()).toHaveLength(paths.length);
    expect(engine.redo()).toBe("compile");
    const loaded=new GraphiteEngine(options); loaded.load(engine.serialize());
    expect(geometry(loaded)).toEqual(geometry(engine));
  } finally { background.close(); }
});

test("cancelled background jobs settle without applying stale work and can restart", async () => {
  const background = new BackgroundEngine(workerPath);
  try {
    const engine=new GraphiteEngine(options);
    engine.addStroke([{x:0,y:0},{x:300,y:0}]);
    const pending=background.run("compile",engine.options,state(engine));
    const worker = background.worker;
    background.cancel();
    expect(await pending).toBeNull();
    expect(background.worker).toBe(worker);
    expect(engine.getWetStrokes()).toHaveLength(1);
    const next=await background.run("compile",engine.options,state(engine));
    expect(background.worker).toBe(worker);
    expect(next.state.nodes[0].primitive).toBe("line");
  } finally { background.close(); }
});

test("obsolete preview jobs coalesce without packing queued ink or restarting the worker", async () => {
  const background = new BackgroundEngine(workerPath);
  try {
    const engine = new GraphiteEngine(options);
    engine.addStroke([{ x: 0, y: 0 }, { x: 300, y: 0 }]);
    const first = background.run("compile", engine.options, state(engine)), worker = background.worker;
    let reads = 0;
    const superseded = { get wetStrokes() { reads++; throw new Error("obsolete queued state was packed"); }, nodes: [] };
    const second = background.run("preview", engine.options, superseded);
    const third = background.run("compile", engine.options, state(engine));
    expect(await first).toBeNull(); expect(await second).toBeNull(); expect(reads).toBe(0);
    expect((await third).state.nodes[0].primitive).toBe("line");
    expect(background.worker).toBe(worker); expect(background.pending).toBeNull(); expect(background.running).toBeNull();
  } finally { background.close(); }
});

test("deferred pen-up replay matches worker geometry, metadata-only updates, compile and undo", async () => {
  const background=new BackgroundEngine(workerPath);
  try {
    for(const mode of ["free-dots","a4-grid"]) {
      const config={...options,lineMinVoxels:4,deferPrimitives:true,symbols:{enabled:true}};
      const engine=new GraphiteEngine(config),direct=new GraphiteEngine(config);
      engine.setCanvas({mode});direct.setCanvas({mode});
      const paths=[[[20,100],[240,100]],[[240,100],[240,260]],
        [[400,400],[600,400],[575,380],[600,400],[575,420]],[[750,300],[759,307],[753,312]]];
      for(const [i,vertices] of paths.entries())for(const e of [engine,direct])e.addStroke(vertices.map(([x,y],j)=>({x,y,t:j*100})),
        {id:`pending-${i}`,createdAt:1000+i*500,startedAt:800+i*500});
      expect(engine.getWetStrokes().map(stroke=>stroke.primitive)).toEqual(["angle","arrow",undefined]);
      expect(engine.getWetStrokes().at(-1).pendingPrimitive).toBe(true);
      const loaded=new GraphiteEngine(config);loaded.load(engine.serialize());
      const before=loaded.getWetStrokes().map(stroke=>({id:stroke.id,primitive:stroke.primitive,points:stroke.points}));
      expect(loaded.getWetStrokes().at(-1).pendingPrimitive).toBe(true);
      const input=()=>({...state(engine),canvas:engine.document.canvas});
      const first=await background.run("primitive-preview",engine.options,input());
      engine.applyBackgroundResult(first,"preview");direct.preparePrimitiveStrokes({symbols:false});
      expect(engine.getWetStrokes()).toEqual(direct.getWetStrokes());
      expect(engine.getWetStrokes().some(stroke=>stroke.primitive==="angle")).toBe(true);
      expect(engine.getWetStrokes().some(stroke=>stroke.primitive==="arrow")).toBe(true);
      expect(engine.getWetStrokes().every(stroke=>!stroke.pendingPrimitive)).toBe(true);
      const second=await background.run("primitive-preview",engine.options,input());
      expect(second.changed).toBe(0);
      engine.applyBackgroundResult(second,"preview");
      engine.applyBackgroundResult(await background.run("compile",engine.options,input()),"compile");direct.compileWetStrokes();
      expect(geometry(engine)).toEqual(geometry(direct));
      expect(engine.undo()).toBe("compile");expect(engine.redo()).toBe("compile");
      loaded.compileWetStrokes();expect(geometry(loaded)).toEqual(geometry(direct));
      expect(loaded.undo()).toBe("compile");
      expect(loaded.getWetStrokes().map(stroke=>({id:stroke.id,primitive:stroke.primitive,points:stroke.points}))).toEqual(before);
      expect(loaded.getWetStrokes().at(-1).pendingPrimitive).toBe(true);
    }
  } finally {background.close();}
});

test("fast worker previews retain geometric checkboxes and draft metadata across cached requests", async () => {
  const background = new BackgroundEngine(workerPath);
  const { DEFAULT_TEMPLATES } = require("../engine/symbol-catalog");
  const engine = new GraphiteEngine({...options,symbols:{enabled:true},arrowGestures:false});
  try {
    const points = require("../engine/symbol-vectors.json").templates.find(item => item.symbol === "□").strokes[0]
      .map(([x,y],i) => ({x:x*.35+200,y:y*.35+200,t:i*100}));
    engine.addStroke(points, {id:"box",createdAt:1000});
    const fast = await background.run("primitive-preview",engine.options,state(engine));
    expect(fast.symbolChanged).toBe(0);
    engine.applyBackgroundResult(fast,"preview");
    expect(engine.getWetStrokes()[0].primitive).toBe("checkbox");
    const drawnWidth=Math.max(...points.map(point=>point.x))-Math.min(...points.map(point=>point.x));
    const drawnHeight=Math.max(...points.map(point=>point.y))-Math.min(...points.map(point=>point.y));
    expect(engine.getWetStrokes()[0].bbox.maxX-engine.getWetStrokes()[0].bbox.minX)
      .toBe(Math.max(16,Math.round(Math.max(drawnWidth,drawnHeight)/4)*4));
    const preview = await background.run("preview",engine.options,state(engine));
    engine.applyBackgroundResult(preview,"preview");
    expect(engine.getWetStrokes()[0].checkbox.state).toBe("empty");
    const loaded = new GraphiteEngine(engine.options);loaded.load(engine.serialize());
    loaded.restoreAutomaticInk();
    expect(loaded.getWetStrokes()[0].points).toEqual(engine.document.createStroke(points).points);

    const shaft = new GraphiteEngine({...options,lineMinVoxels:6});
    shaft.addStroke([{x:0,y:0,t:0},{x:180,y:0,t:500}],{id:"shaft",createdAt:1000});
    const quick = await background.run("primitive-preview",shaft.options,state(shaft));
    shaft.applyBackgroundResult(quick,"preview");
    expect(shaft.getWetStrokes()[0].primitiveDraft).toBe(true);
    const compiled = await background.run("compile",shaft.options,state(shaft));
    shaft.applyBackgroundResult(compiled,"compile");
    expect(shaft.getContentStrokes()[0].primitiveDraft).toBeUndefined();
    expect(shaft.getContentStrokes()[0].primitiveSources).toBeUndefined();
    expect(shaft.undo()).toBe("compile");
    const restored = new GraphiteEngine(shaft.options); restored.load(shaft.serialize());
    restored.addStroke([{x:180,y:0},{x:155,y:-20}],{createdAt:1300});
    restored.addStroke([{x:180,y:0},{x:155,y:20}],{createdAt:1600});
    expect(restored.getContentStrokes().find(s=>s.id==="shaft").preserveInk).toBe(true);
    expect(restored.getContentStrokes().some(s=>s.primitive==="arrow")).toBe(false);
  } finally { background.close(); }
});

test("worker never reclassifies created corners or neighboring waves, including legacy sources", async () => {
  const { cleanSample } = require("../engine/symbol-templates");
  const corner = [{x:220,y:200},{x:284,y:200},{x:284,y:264}];
  const waves = [0,28].map(offset => Array.from({length:161}, (_,i) =>
    ({x:450+i,y:220+offset+10*Math.sin(i*Math.PI*6/160),t:i*8})));
  const symbols = {enabled:true,packs:["math"],samples:[
    cleanSample({symbol:"✓",strokes:[corner]}),cleanSample({symbol:"≈",strokes:waves})]};
  const engine = new GraphiteEngine({...options,lineMinVoxels:6,symbols,arrowGestures:false});
  const background = new BackgroundEngine(workerPath);
  try {
    for (const [i,points] of [corner,...waves].entries()) {
      engine.addStroke(points,{id:`stable-${i}`,createdAt:1000+i*500});
      engine.applyBackgroundResult(await background.run("primitive-preview",engine.options,state(engine)),"preview");
    }
    expect(engine.getWetStrokes().map(s=>s.primitive)).toEqual(["angle","wave","wave"]);
    // Old documents can still carry raw samples attached to final geometry.
    for (const stroke of engine.getWetStrokes()) stroke.primitiveSources = [{...stroke,primitive:undefined}];
    const frozen = engine.getWetStrokes().map(s=>({id:s.id,primitive:s.primitive,points:s.points}));
    const snapshot = engine.serialize();
    for (let i=0;i<2;i++) {
      const result = await background.run("preview",engine.options,state(engine));
      expect(result.symbolChanged).toBe(0);
      engine.applyBackgroundResult(result,"preview");
      expect(engine.getWetStrokes().map(s=>({id:s.id,primitive:s.primitive,points:s.points}))).toEqual(frozen);
    }
    const compiled = await background.run("compile",engine.options,state(engine));
    engine.applyBackgroundResult(compiled,"compile");
    expect(engine.getContentStrokes().map(s=>({id:s.id,primitive:s.primitive,points:s.points}))).toEqual(frozen);
    expect(engine.undo()).toBe("compile");
    const loaded = new GraphiteEngine(engine.options);loaded.load(snapshot);
    loaded.preparePrimitiveStrokes();loaded.compileWetStrokes();
    expect(loaded.getContentStrokes().map(s=>({id:s.id,primitive:s.primitive,points:s.points}))).toEqual(frozen);
    expect(engine.redo()).toBe("compile");
  } finally { background.close(); }
});

test("packed background recognition preserves saved wave contours and repeated preview", async () => {
  const background = new BackgroundEngine(workerPath);
  try {
    const engine=new GraphiteEngine(options), direct=new GraphiteEngine(options);
    for (let index=0;index<waveContours.length;index+=1) {
      const points=waveContours[index].map(([x,y],sample)=>({x:x+index*700,y,pressure:0.3+sample%5/10,t:sample*4}));
      engine.addStroke(points,{id:`wave-${index}`,createdAt:index*3000});
      direct.addStroke(points,{id:`wave-${index}`,createdAt:index*3000});
    }
    direct.preparePrimitiveStrokes();
    const preview=await background.run("preview",engine.options,state(engine));
    engine.applyBackgroundResult(preview,"preview");
    expect(engine.getWetStrokes()).toEqual(direct.getWetStrokes());
    const again=await background.run("preview",engine.options,state(engine));
    expect(again.changed).toBe(0);
    engine.applyBackgroundResult(again,"preview");
    const compiled=await background.run("compile",engine.options,state(engine));
    engine.applyBackgroundResult(compiled,"compile");
    direct.compileWetStrokes();
    expect(geometry(engine)).toEqual(geometry(direct));
    expect(engine.getNodes().every((node)=>node.primitive==="wave")).toBe(true);
  } finally { background.close(); }
});

test("calibrated symbols coexist with small live waves and corners in the worker", async () => {
  const { cleanSample } = require("../engine/symbol-templates");
  const sample = cleanSample({ symbol: "#", strokes: [[[0,0],[0,300]],[[100,0],[100,300]],[[0,100],[300,100]],[[0,200],[300,200]]] });
  const engine = new GraphiteEngine({ ...options, symbols: { enabled: true, samples: [sample] } });
  const paths = [Array.from({ length: 161 }, (_, i) => ({ x: i, y: 12 * Math.sin(i / 160 * Math.PI * 6), t: i * 8 })),
    [{x:400,y:0},{x:520,y:0},{x:520,y:100}]];
  for (const [i, points] of paths.entries()) engine.addStroke(points, { id: `mixed-${i}`, createdAt: i * 10000 });
  const background = new BackgroundEngine(workerPath);
  try {
    const preview = await background.run("preview", engine.options, state(engine));
    engine.applyBackgroundResult(preview, "preview");
    expect(engine.getWetStrokes().map(s => s.primitive)).toEqual(["wave", "angle"]);
    const compiled = await background.run("compile", engine.options, state(engine));
    engine.applyBackgroundResult(compiled, "compile");
    expect(engine.getNodes().map(n => n.primitive).sort()).toEqual(["angle", "wave"]);
  } finally { background.close(); }
});

test("background compilation keeps existing nodes and ellipse clipping consistent", async () => {
  const background = new BackgroundEngine(workerPath);
  try {
    const engine=new GraphiteEngine(options);
    const ink=Array.from({length:50},(_,index)=>({x:50+index*2,y:80+12*Math.sin(index/8),t:index*4}));
    engine.addStroke(ink,{createdAt:1000}); engine.compileWetStrokes();
    const id=engine.getNodes()[0].id;
    const direct=new GraphiteEngine(options); direct.load(engine.serialize());
    const ellipse=Array.from({length:121},(_,index)=>({x:100+95*Math.cos(index/120*Math.PI*2),
      y:80+60*Math.sin(index/120*Math.PI*2),t:1000+index*4}));
    engine.addStroke(ellipse,{id:"ellipse",createdAt:5000});
    direct.addStroke(ellipse,{id:"ellipse",createdAt:5000});
    const preview=await background.run("preview",engine.options,state(engine));
    engine.applyBackgroundResult(preview,"preview");
    direct.preparePrimitiveStrokes();
    expect(engine.getNodes()[0].vdb).toEqual(direct.getNodes()[0].vdb);
    const compiled=await background.run("compile",engine.options,state(engine));
    engine.applyBackgroundResult(compiled,"compile"); direct.compileWetStrokes();
    expect(geometry(engine)).toEqual(geometry(direct));
    expect(engine.getNodes()[0].id).toBe(id);
    expect(engine.getNodes().find((node)=>node.primitive==="ellipse")).toBeDefined();
  } finally { background.close(); }
});

test("background preview and direct compile recognize the saved continuous pen arrows", async () => {
  const background=new BackgroundEngine(workerPath);
  try {
    const engine=new GraphiteEngine(options);
    const contours=require("./fixtures/contours").arrows.filter((contour)=>contour.length===1);
    for(const [index,[[createdAt,duration,...vertices]]] of contours.entries()) {
      const stroke=engine.document.createStroke(vertices.map(([x,y],sample)=>({x:x+index*400,y,t:sample*duration/(vertices.length-1)})),{id:`raw-${index}`,createdAt:index*10000+createdAt});
      engine.document.addWetStroke(stroke);
    }
    const original=engine.serialize();
    const result=await background.run("preview",engine.options,state(engine));
    engine.applyBackgroundResult(result,"preview");
    expect(engine.getWetStrokes().every((stroke)=>stroke.primitive==="arrow")).toBe(true);
    const arrows=engine.getWetStrokes().map((stroke)=>stroke.arrow);
    const again=await background.run("preview",engine.options,state(engine));
    expect(again.changed).toBe(0);
    const direct=new GraphiteEngine(options);direct.load(original);
    const compiled=await background.run("compile",direct.options,state(direct));
    direct.applyBackgroundResult(compiled,"compile");
    expect(direct.getNodes()).toHaveLength(contours.length);
    expect(direct.getContentStrokes().map((stroke)=>stroke.arrow)).toEqual(arrows);
    expect(direct.getNodes().every((node)=>node.primitive==="arrow"&&!node.barrier&&node.closed===false)).toBe(true);
  } finally {background.close();}
});

test("background line sensitivity follows settings changes and keeps the thresholded grid equal to inline", async () => {
  const background=new BackgroundEngine(workerPath);
  try {
    const engine=new GraphiteEngine({...options,lineSensitivity:0.5});
    const points=Array.from({length:121},(_,index)=>({x:index*2.5,y:20*Math.sin(index/120*Math.PI),t:index*16}));
    engine.addStroke(points);
    const low=await background.run("preview",engine.options,state(engine));
    expect(low.changed).toBe(0);
    engine.configure({lineSensitivity:2});
    const direct=new GraphiteEngine({...options,lineSensitivity:2});direct.load(engine.serialize());
    const high=await background.run("preview",engine.options,state(engine));
    engine.applyBackgroundResult(high,"preview");direct.preparePrimitiveStrokes();
    expect(engine.getWetStrokes()[0].primitive).toBe("line");
    expect(engine.getWetStrokes()[0].points).toEqual(direct.getWetStrokes()[0].points);
    expect(engine.document.grid.getOwnerCells(engine.getWetStrokes()[0].id)).toEqual(direct.document.grid.getOwnerCells(direct.getWetStrokes()[0].id));
  } finally {background.close();}
});
