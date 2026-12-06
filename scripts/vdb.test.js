const { test, expect } = require("bun:test");
const { rasterizeStroke, createStroke, bboxOfStrokes } = require("../engine/geometry");
const { VDBGrid } = require("../engine/vdb-grid");
const { GraphiteEngine } = require("../engine");

const path = (vertices) => vertices.map(([x,y]) => ({x,y}));

test("an additional voxel requires 40% of a cell side in ink, including the exact threshold", () => {
  for (const cellSize of [8,16,32,96]) {
    const first={x:cellSize/2,y:cellSize/2};
    expect(rasterizeStroke([first,{x:cellSize*1.399,y:first.y}],cellSize)).toEqual(new Set(["0,0"]));
    expect(rasterizeStroke([first,{x:cellSize*1.4,y:first.y}],cellSize)).toEqual(new Set(["0,0","1,0"]));
    expect(rasterizeStroke([first,{x:cellSize,y:first.y}],cellSize)).toEqual(new Set(["0,0"]));
  }
});

test("voxel coverage is independent of sample count, direction and negative world coordinates", () => {
  const sparse=path([[-32,-8],[54,-8]]);
  const dense=Array.from({length:431},(_,index)=>({x:-32+index*0.2,y:-8}));
  const expected=new Set(["-2,-1","-1,-1","0,-1","1,-1","2,-1"]);
  for(const points of [sparse,sparse.slice().reverse(),dense,dense.slice().reverse()]) {
    expect(rasterizeStroke(points,16)).toEqual(expected);
  }
});

test("corner grazes and endpoint-only cells stay empty; diagonal traversal keeps its real cells", () => {
  expect(rasterizeStroke(path([[1,1],[31,31]]),16)).toEqual(new Set(["0,0","1,1"]));
  expect(rasterizeStroke(path([[0,15],[32,17]]),16)).toEqual(new Set(["0,0","1,1"]));
  expect(rasterizeStroke(path([[32,8],[0,8]]),16)).toEqual(new Set(["0,0","1,0"]));
});

test("coverage accumulates across samples, and short marks and dots retain one voxel", () => {
  expect(rasterizeStroke(path([[8,8],[16,8],[18,8],[20,8],[22.4,8]]),16)).toEqual(new Set(["0,0","1,0"]));
  expect(rasterizeStroke(path([[15,8],[17,8]]),16).size).toBe(1);
  expect(rasterizeStroke(path([[-16,-16]]),16)).toEqual(new Set(["-1,-1"]));
  expect(rasterizeStroke([],16).size).toBe(0);
});

test("wet grid, compiled VDB and reload apply the same voxel admission threshold", () => {
  const options={cellSize:16,paddingCells:0,smoothingCells:0,blockingMaxGapCells:0};
  const engine=new GraphiteEngine(options);
  const stroke=createStroke(path([[8,8],[22.3,8]]),{id:"ink"});
  engine.document.addWetStroke(stroke);
  const expected=rasterizeStroke(stroke.points,16);
  expect(expected).toEqual(new Set(["0,0"]));
  expect(engine.document.grid.getOwnerCells(stroke.id)).toEqual(expected);
  engine.compileWetStrokes();
  expect(engine.document.grid.getOwnerCells(engine.getNodes()[0].id)).toEqual(expected);
  const loaded=new GraphiteEngine(options);loaded.load(engine.serialize());
  expect(loaded.document.grid.getOwnerCells(loaded.getNodes()[0].id)).toEqual(expected);
  const grid=new VDBGrid(16);grid.registerStroke("stroke",stroke.points);
  expect(grid.isFree({minX:16,minY:0,maxX:31,maxY:15})).toBe(true);
});

const fieldOptions = { cellSize:16, paddingCells:0, smoothingCells:0, blockingMaxGapCells:16 };
function mark(id, vertices, metadata = {}) {
  return { ...createStroke(path(vertices), { id, createdAt:1000 }), preserveInk:!metadata.primitive, ...metadata };
}
function addField(engine, id, strokes, metadata = {}) {
  return engine.document.addNode({ id, strokes, bbox:bboxOfStrokes(strokes), kind:"text", createdAt:1000, ...metadata });
}
const ownerOf = (engine, id) => engine.getNodes().find(node => node.strokes.some(stroke => stroke.id === id));
function arrowMark(id, shaft = [[100,100],[250,100]]) {
  const [x,y] = shaft.at(-1), head = path([[x-12,y-10],[x,y],[x-12,y+10]]);
  return mark(id, shaft.concat([[x-12,y-10],[x,y],[x-12,y+10]]), { preserveInk:false, primitive:"arrow", barrier:true,
    arrow:{angle:0,curvature:0,headLength:16,shaft:path(shaft),head} });
}

test("recognized glyphs, icons and waves join ordinary fields regardless of compile order and retain atomic geometry", () => {
  for (const primitive of ["symbol","wave"]) for (const order of ["together","fit-first","ink-first"]) {
    const engine = new GraphiteEngine(fieldOptions);
    const fitted = mark("fit", [[20,100],[28,110],[32,100]], { primitive, barrier:true,
      ...(primitive === "symbol" ? {symbol:{value:"★",paths:[path([[20,100],[28,110],[32,100]])]}} : {}) });
    const ink = mark("ink", [[50,100],[58,110]]);
    if (order === "ink-first") { engine.document.addWetStroke(ink); engine.compileWetStrokes(); }
    engine.document.addWetStroke(fitted);
    if (order === "fit-first") engine.compileWetStrokes();
    if (order !== "ink-first") engine.document.addWetStroke(ink);
    engine.compileWetStrokes();
    expect(engine.getNodes()).toHaveLength(1);
    expect(engine.document.barrierCells.size).toBe(0);
    expect(ownerOf(engine,"fit").topology.parts.find(part => part.descriptor.primitive === primitive).strokeIds).toEqual(["fit"]);
    expect(engine.getContentStrokes().find(stroke => stroke.id === "fit").points).toEqual(fitted.points);
    const loaded = new GraphiteEngine(fieldOptions); loaded.load(engine.serialize());
    expect(loaded.getNodes()).toHaveLength(1);
    expect(loaded.document.barrierCells.size).toBe(0);
    expect(loaded.getContentStrokes().find(stroke => stroke.id === "fit").barrier).toBe(false);
  }
});

test("lines, angles and open rectangles separate nearby handwriting while a wave permits the same attachment", () => {
  for (const primitive of ["line","angle","open-rectangle","wave"]) {
    const engine = new GraphiteEngine(fieldOptions);
    engine.document.addWetStroke(mark("left", [[25,100],[30,105]]));
    engine.document.addWetStroke(mark("right", [[50,100],[55,105]]));
    engine.document.addWetStroke(mark("divider", [[40,40],[40,160]], { primitive, barrier:true }));
    engine.compileWetStrokes();
    if (primitive === "wave") {
      expect(engine.getNodes()).toHaveLength(1);
      expect(engine.document.barrierCells.size).toBe(0);
    } else {
      expect(engine.getNodes()).toHaveLength(3);
      expect(ownerOf(engine,"left")).not.toBe(ownerOf(engine,"right"));
      expect(engine.document.barrierCells.size).toBeGreaterThan(0);
    }
  }
});

test("arrows attach to the nearest real stroke behind their tail within four voxels, including a sparse segment", () => {
  for (const cellSize of [8,16,32]) for (const targetKind of ["ink","symbol","rectangle"]) {
    const engine = new GraphiteEngine({...fieldOptions,cellSize});
    const nearX = 100 - cellSize * 3, farX = 100 - cellSize * 3.75;
    const metadata = targetKind === "ink" ? {} : { primitive:targetKind, barrier:true };
    const vertices = targetKind === "rectangle" ? [[nearX-30,60],[nearX,60],[nearX,140],[nearX-30,140],[nearX-30,60]]
      : [[nearX,60],[nearX,140]];
    engine.document.addWetStroke(mark("target",vertices,metadata));
    engine.document.addWetStroke(mark("far",[[farX,90],[farX,110]],{primitive:"line",barrier:true}));
    engine.document.addWetStroke(arrowMark("arrow"));
    engine.compileWetStrokes();
    expect(ownerOf(engine,"arrow")).toBe(ownerOf(engine,"target"));
    expect(ownerOf(engine,"arrow")).not.toBe(ownerOf(engine,"far"));
    expect(engine.document.barrierCells.has("10,6")).toBe(false);
    const loaded = new GraphiteEngine(fieldOptions); loaded.load(engine.serialize());
    expect(ownerOf(loaded,"arrow")).toBe(ownerOf(loaded,"target"));
  }
});

test("arrow attachment uses the curved tail tangent and ignores ink at the head and along the shaft", () => {
  const engine = new GraphiteEngine(fieldOptions);
  engine.document.addWetStroke(mark("tail",[[76,72],[84,80]]));
  engine.document.addWetStroke(mark("chord",[[50,100],[54,104]]));
  engine.document.addWetStroke(mark("head",[[240,100],[245,108]]));
  engine.document.addWetStroke(mark("side",[[150,128],[160,128]]));
  engine.document.addWetStroke(arrowMark("arrow",[[100,100],[110,110],[140,130],[190,120],[250,100]]));
  engine.compileWetStrokes();
  expect(ownerOf(engine,"arrow")).toBe(ownerOf(engine,"tail"));
  for (const id of ["chord","head","side"]) expect(ownerOf(engine,"arrow")).not.toBe(ownerOf(engine,id));
  // New writing at an attached shaft still cannot use that shaft as a bridge.
  engine.document.addWetStroke(mark("new-side",[[185,115],[195,123]])); engine.compileWetStrokes();
  expect(ownerOf(engine,"arrow")).not.toBe(ownerOf(engine,"new-side"));
});

test("an unattached arrow ignores empty VDB fill, pen-up jumps, out-of-range and wrong-direction ink", () => {
  for (const variant of ["fill","pen-up","too-far","head","side"]) {
    const engine = new GraphiteEngine({...fieldOptions,paddingCells:4,smoothingCells:2});
    const vertices = variant === "fill" ? [[40,50],[100,50],[40,150],[100,150]] : variant === "pen-up" ? [[60,40],[60,160]]
      : variant === "too-far" ? [[35,100],[35,105]] : variant === "head" ? [[250,100],[255,105]] : [[95,125],[100,130]];
    const ink = mark("ink",vertices);
    if (variant === "fill") ink.points[2].move = true;
    if (variant === "pen-up") ink.points[1].move = true;
    addField(engine,"existing",[ink]);
    engine.document.addWetStroke(arrowMark("arrow")); engine.compileWetStrokes();
    expect(ownerOf(engine,"arrow")).not.toBe(ownerOf(engine,"ink"));
    expect(ownerOf(engine,"arrow").arrowAttachmentResolved).toBe(true);
    expect(engine.document.barrierCells.size).toBe(0);
    const loaded = new GraphiteEngine(fieldOptions); loaded.load(engine.serialize());
    loaded.document.addWetStroke(mark("later",[[70,100],[75,105]])); loaded.compileWetStrokes();
    expect(ownerOf(loaded,"arrow")).not.toBe(ownerOf(loaded,"later"));
  }
});

test("an arrow field can be explicitly paperclipped and separated without losing its isolation", () => {
  const engine = new GraphiteEngine(fieldOptions);
  engine.document.addWetStroke(arrowMark("arrow")); engine.compileWetStrokes();
  const node = ownerOf(engine,"arrow");
  addField(engine,"word",[mark("ink",[[250,200],[258,210]])]);
  const joined = engine.tools.mergeFields([node.id,"word"]);
  expect(ownerOf(engine,"arrow")).toBe(ownerOf(engine,"ink"));
  const join = joined.topology.joins[0], x = (join.a.x+join.b.x)/2, y = (join.a.y+join.b.y)/2;
  engine.tools.separateFields([{x:x-40,y},{x:x+40,y}]);
  expect(ownerOf(engine,"arrow")).not.toBe(ownerOf(engine,"ink"));
  engine.document.mergeContentNodesByFieldOverlap();
  expect(ownerOf(engine,"arrow")).not.toBe(ownerOf(engine,"ink"));
});

test("source and bundled workers preserve field rules, arrow isolation and attached container contents through history and reload", async () => {
  const { BackgroundEngine } = require("../engine/background");
  for (const filename of ["../engine/worker.js","../engine-worker.js"]) {
    const background = new BackgroundEngine(require("path").resolve(__dirname,filename));
    try {
      const engine = new GraphiteEngine(fieldOptions);
      engine.document.addWetStroke(mark("word",[[400,300],[410,310]]));
      engine.document.addWetStroke(mark("glyph",[[430,300],[438,310]],{primitive:"symbol",symbol:{value:"★",paths:[path([[430,300],[438,310]])]}}));
      engine.document.addWetStroke(mark("wave",[[450,300],[458,310]],{primitive:"wave",barrier:true}));
      const frame = mark("frame",[[0,0],[80,0],[80,200],[0,200],[0,0]],{primitive:"rectangle",barrier:true});
      engine.document.addWetStroke(frame);
      engine.document.addWetStroke(mark("inside",[[30,90],[40,100]]));
      engine.document.addWetStroke(arrowMark("attached"));
      engine.document.addWetStroke(arrowMark("alone",[[100,500],[250,500]]));
      const input = () => ({...engine.document.captureState(),canvas:engine.document.canvas});
      engine.applyBackgroundResult(await background.run("compile",engine.options,input()),"compile");
      expect(ownerOf(engine,"glyph")).toBe(ownerOf(engine,"word"));
      expect(ownerOf(engine,"wave")).toBe(ownerOf(engine,"word"));
      expect(ownerOf(engine,"attached")).toBe(ownerOf(engine,"frame"));
      expect(ownerOf(engine,"inside")).not.toBe(ownerOf(engine,"frame"));
      expect(ownerOf(engine,"alone").arrowAttachmentResolved).toBe(true);
      const owner = ownerOf(engine,"frame").id;
      engine.tools.transformFields([owner],{dx:40,dy:20});
      expect(ownerOf(engine,"inside").bbox.minX).toBe(70);
      engine.undo();expect(ownerOf(engine,"inside").bbox.minX).toBe(30);
      engine.redo();expect(ownerOf(engine,"inside").bbox.minX).toBe(70);
      const loaded = new GraphiteEngine(fieldOptions);loaded.load(engine.serialize());
      expect(ownerOf(loaded,"inside").bbox.minX).toBe(70);
      loaded.document.addWetStroke(mark("later",[[70,500],[78,508]]));
      loaded.applyBackgroundResult(await background.run("compile",loaded.options,{...loaded.document.captureState(),canvas:loaded.document.canvas}),"compile");
      expect(ownerOf(loaded,"alone")).not.toBe(ownerOf(loaded,"later"));
    } finally { background.close(); }
  }
});
