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
    background.cancel();
    expect(await pending).toBeNull();
    expect(engine.getWetStrokes()).toHaveLength(1);
    const next=await background.run("compile",engine.options,state(engine));
    expect(next.state.nodes[0].primitive).toBe("line");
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
    expect(direct.getNodes().every((node)=>node.primitive==="arrow"&&node.barrier&&node.closed===false)).toBe(true);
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
