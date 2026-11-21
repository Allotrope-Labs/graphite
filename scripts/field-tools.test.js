const { test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke, bboxOfStrokes } = require("../engine/geometry");
const { BackgroundEngine } = require("../engine/background");
const path = require("path");

const makeEngine = () => new GraphiteEngine({ cellSize: 16, smoothingCells: 1, blockingMaxGapCells: 16, arrowGestures: false });
function ink(id, x, y = 16, width = 12) {
  return { ...createStroke([{ x, y }, { x: x + width, y: y + 15 }], { id, createdAt: 1000 }), preserveInk: true };
}
function field(engine, id, strokes, metadata = {}) {
  return engine.document.addNode({ id, kind: "text", createdAt: 1000, strokes, bbox: bboxOfStrokes(strokes), ...metadata });
}
const geometry = engine => engine.getContentStrokes().map(stroke => ({ id: stroke.id, points: stroke.points })).sort((a,b)=>a.id.localeCompare(b.id));

test("flashcard owner survives deferred transform cancel, commit, history and reload without storing copied geometry", () => {
  const engine=makeEngine(),box=createStroke([{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100},{x:0,y:0}],{id:"frame"});
  box.primitive="rectangle";box.barrier=true;
  field(engine,"frame-node",[box],{kind:"shape",primitive:"rectangle",barrier:true,closed:true});
  field(engine,"answer",[ink("answer-ink",20,20)]);
  const card=engine.flashcards.create(box.id),before=engine.serialize(),grid=engine.document.grid.cells;
  const cancelled=engine.tools.beginTransform(["frame-node"],{deferred:true});cancelled.update({dx:130,scale:2});
  expect(engine.serialize()).toBe(before);expect(engine.document.grid.cells).toBe(grid);cancelled.cancel();
  const session=engine.tools.beginTransform(["frame-node"],{deferred:true});session.update({dx:130,scale:2});expect(session.commit()).toBe(true);
  expect(engine.flashcards.owner(card).bbox.maxX).toBe(330);expect(engine.flashcards.get(card.id)).toEqual(card);
  expect(Object.keys(card).sort()).toEqual(["createdAt","id","ownerStrokeIds"]);
  engine.undo();expect(engine.flashcards.owner(card).bbox.maxX).toBe(100);
  engine.redo();expect(engine.flashcards.owner(card).bbox.maxX).toBe(330);
  const loaded=makeEngine();loaded.load(engine.serialize());expect(loaded.flashcards.owner(card).bbox.maxX).toBe(330);
});

test("transform keeps overlapping fields distinct across compile, reload, configure and undo/redo", () => {
  const engine = makeEngine();
  field(engine, "a", [ink("a-ink", 0)]); field(engine, "b", [ink("b-ink", 120)]);
  const before = geometry(engine);
  expect(engine.tools.transformFields(["b"], { dx: -120 })).toBe(true);
  expect(engine.getNodes()).toHaveLength(2);
  expect(engine.document.grid.cells.get("0,1").size).toBe(2);
  engine.document.mergeContentNodesByFieldOverlap();
  expect(engine.getNodes()).toHaveLength(2);
  engine.addStroke([{ x: 4, y: 18 }, { x: 10, y: 23 }], { preserveInk: true });
  engine.compileWetStrokes();
  expect(engine.getNodes()).toHaveLength(2);
  const loaded = makeEngine(); loaded.load(engine.serialize()); loaded.configure({ smoothingCells: 2 });
  expect(loaded.getNodes()).toHaveLength(2);
  engine.undo(); engine.undo(); engine.undo();
  expect(geometry(engine)).toEqual(before);
  engine.redo(); expect(engine.document.getNode("b").bbox.minX).toBe(0);
});

test("container membership is directional, frozen, and supports uniform scale without moving the container from inside", () => {
  const engine = makeEngine();
  const box = createStroke([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }, { x: 0, y: 0 }], { id: "box-ink" });
  box.primitive = "rectangle"; box.barrier = true;
  field(engine, "box", [box], { primitive: "rectangle", kind: "shape", barrier: true, closed: true });
  field(engine, "inside", [ink("inside-ink", 20, 20)]);
  field(engine, "outside", [ink("outside-ink", 150, 20)]);
  engine.tools.transformFields(["inside"], { dx: 10 });
  expect(engine.document.getNode("box").bbox.minX).toBe(0);
  const session = engine.tools.beginTransform(["box"]);
  session.update({ dx: 130, scale: 2 }); session.commit();
  expect(engine.document.getNode("inside").bbox.minX).toBe(190);
  expect(engine.document.getNode("outside").bbox.minX).toBe(150);
  expect(engine.document.getNode("box").bbox.maxX).toBe(330);
});

test("moving ink out of an ellipse never makes that ellipse follow, including delayed adaptation and redo", () => {
  const engine = makeEngine(), ellipse = { cx: 100, cy: 100, rx: 80, ry: 60, rotation: 0 };
  const points = Array.from({ length: 81 }, (_, i) => ({ x: 100 + 80 * Math.cos(i * Math.PI / 40), y: 100 + 60 * Math.sin(i * Math.PI / 40) }));
  const stroke = { ...createStroke(points, { id: "oval" }), primitive: "ellipse", barrier: true, ellipse, ellipseBase: ellipse };
  field(engine, "ellipse", [stroke], { kind: "shape", primitive: "ellipse", barrier: true, ellipse });
  field(engine, "inside", [ink("ink", 140, 95)]);
  engine.tools.transformFields(["inside"], { dx: 30 });
  engine.adaptEllipses();
  expect(engine.document.getNode("ellipse").ellipse).toEqual(ellipse);
  engine.undo(); engine.redo();
  expect(engine.document.getNode("ellipse").ellipse).toEqual(ellipse);
});

test("scissors redistribute whole strokes, leave no barrier, and prevent fresh ink from bridging both sides", () => {
  const engine = makeEngine();
  field(engine, "word", [ink("left", 0), ink("right", 80), ink("crossing", 20, 48, 70)]);
  const original = geometry(engine), barriers = [...engine.document.barrierCells];
  const result = engine.tools.separateFields([{ x: 50, y: -30 }, { x: 50, y: 110 }]);
  expect(result.nodeIds).toHaveLength(2);
  expect(geometry(engine).sort((a, b) => a.id.localeCompare(b.id))).toEqual(original.sort((a, b) => a.id.localeCompare(b.id)));
  expect([...engine.document.barrierCells]).toEqual(barriers);
  expect(engine.getContentStrokes()).toHaveLength(3);
  const separation = engine.document.separations[0];
  engine.addStroke([{ x: 10, y: 20 }, { x: 100, y: 20 }], { preserveInk: true });
  engine.compileWetStrokes();
  expect(engine.getNodes()).toHaveLength(2);
  expect(engine.document.separations).toContainEqual(separation);
  const loaded = makeEngine(); loaded.load(engine.serialize());
  expect(loaded.getNodes()).toHaveLength(2);
  expect(loaded.document.separations).toEqual(engine.document.separations);
});

test("paperclip really merges nodes with a cuttable bridge or tether, preserving geometry and ownership", () => {
  for (const [gap, kind] of [[35, "bridge"], [300, "tether"]]) {
    const engine = makeEngine();
    field(engine, "a", [ink("left", 0)]); field(engine, "b", [ink("right", gap)]);
    const original = geometry(engine);
    const merged = engine.tools.mergeFields(["a", "b"]);
    expect(engine.getNodes()).toHaveLength(1);
    expect(geometry(engine)).toEqual(original);
    expect(merged.topology.joins[0].kind).toBe(kind);
    engine.tools.transformFields([merged.id], { dx: 20, scale: 2 });
    expect(engine.getContentStrokes().find(stroke => stroke.id === "right").bbox.minX).toBe(gap * 2 + 20);
    const join = engine.getNodes()[0].topology.joins[0], x = (join.a.x + join.b.x) / 2;
    engine.tools.separateFields([{ x, y: -100 }, { x, y: 200 }]);
    expect(engine.getNodes()).toHaveLength(2);
    expect(engine.getNodes().every(node => node.autoMergeLocked)).toBe(true);
    engine.undo(); expect(engine.getNodes()).toHaveLength(1);
    engine.redo(); expect(engine.getNodes()).toHaveLength(2);
  }
});

test("cutting then paperclipping overrides only the selected exclusion and retains unrelated exclusions", () => {
  const engine = makeEngine();
  field(engine, "word", [ink("left", 0), ink("middle", 70), ink("right", 140)]);
  engine.tools.separateFields([{ x: 40, y: -20 }, { x: 40, y: 70 }]);
  engine.tools.separateFields([{ x: 110, y: -20 }, { x: 110, y: 70 }]);
  expect(engine.getNodes()).toHaveLength(3);
  const [a, b] = engine.getNodes();
  engine.tools.mergeFields([a.id, b.id]);
  expect(engine.getNodes()).toHaveLength(2);
  expect(engine.document.separations.length).toBeGreaterThan(0);
  const loaded = makeEngine(); loaded.load(engine.serialize());
  expect(loaded.getNodes()).toHaveLength(2);
});

test("cancelled/identity transforms restore state and history", () => {
  const engine = makeEngine();
  field(engine, "a", [ink("ink", 20)]);
  const before = JSON.parse(engine.serialize()), undoCount = engine.history.undoCount;
  const session = engine.tools.beginTransform(["a"]);
  expect(session.update({ scale: -1 })).toBe(false);
  session.update({ dx: 50 }); session.cancel();
  expect(JSON.parse(engine.serialize())).toEqual(before); expect(engine.history.undoCount).toBe(undoCount);
  expect(engine.tools.transformFields(["a"], {})).toBe(false);
  expect(JSON.parse(engine.serialize())).toEqual(before);
});

test("deferred transforms preserve live geometry and grid until one exact commit", () => {
  const engine = makeEngine();
  field(engine,"a",[ink("a-ink",20)]); field(engine,"b",[ink("b-ink",300)]);
  engine.tools.mergeFields(["a","b"]);
  field(engine,"stationary",[ink("stationary-ink",600)]);
  engine.document.rebuildIndexesAndGrid();
  const document = engine.document, nodes = document.nodes, before = engine.serialize();
  const original = nodes[0], points = original.strokes[0].points, vdb = original.vdb;
  const grid = [...document.grid.cells].map(([key,owners])=>[key,[...owners]]);
  const reference = makeEngine();reference.load(before);
  let rebuilds = 0, computations = 0;
  const rebuild = document.rebuildIndexesAndGrid.bind(document), compute = document.computeNodeCells.bind(document);
  document.rebuildIndexesAndGrid = () => { rebuilds++; return rebuild(); };
  document.computeNodeCells = (...args) => { computations++; return compute(...args); };
  const session = engine.tools.beginTransform([original.id],{deferred:true});
  for(let i=1;i<=12;i++)session.update({dx:i*.7,dy:i*-.3,scale:1+i*.025,origin:{x:35,y:20}});
  expect(rebuilds).toBe(0);expect(computations).toBe(0);
  expect(document.nodes).toBe(nodes);expect(nodes[0].strokes[0].points).toBe(points);expect(nodes[0].vdb).toBe(vdb);
  expect(engine.serialize()).toBe(before);
  expect([...document.grid.cells].map(([key,owners])=>[key,[...owners]])).toEqual(grid);
  expect(session.commit()).toBe(true);expect(rebuilds).toBe(1);expect(computations).toBeGreaterThan(0);
  reference.tools.transformFields([original.id],session.transform);
  expect(geometry(engine)).toEqual(geometry(reference));
  expect(engine.getNodes().map(node=>({bbox:node.bbox,vdb:node.vdb,topology:node.topology})))
    .toEqual(reference.getNodes().map(node=>({bbox:node.bbox,vdb:node.vdb,topology:node.topology})));
  expect(engine.history.undoCount).toBe(2);
  expect(engine.undo()).toBe("transform");expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(before));
});

test("deferred partial enclosure freezes ownership and stages exclusions without touching the document", () => {
  const engine = makeEngine();
  field(engine,"word",[ink("inside",20,20),ink("outside",150,20),ink("other",300,20)]);
  engine.tools.separateFields([{x:220,y:-40},{x:220,y:100}]);
  const box = createStroke([{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100},{x:0,y:0}],{id:"box"});
  box.primitive="rectangle";box.barrier=true;
  field(engine,"container",[box],{kind:"shape",primitive:"rectangle",barrier:true});
  engine.document.rebuildIndexesAndGrid();
  const document=engine.document,before=engine.serialize(),nodes=document.nodes,separations=document.separations;
  let rebuilds=0;const rebuild=document.rebuildIndexesAndGrid.bind(document);
  document.rebuildIndexesAndGrid=()=>{rebuilds++;return rebuild();};
  for(const finish of ["cancel","identity","commit"]){
    const session=engine.tools.beginTransform(["container"],{deferred:true});
    expect(session.partitioned).toBe(true);
    expect(session.selection.strokeIds.sort()).toEqual(["box","inside"]);
    session.update({dx:130});
    expect(document.nodes).toBe(nodes);expect(document.separations).toBe(separations);
    expect(engine.serialize()).toBe(before);expect(rebuilds).toBe(0);
    if(finish==="cancel")session.cancel();
    else if(finish==="identity"){session.update({});expect(session.commit()).toBe(false);}
    else expect(session.commit()).toBe(true);
  }
  expect(rebuilds).toBe(1);expect(engine.getNodes()).toHaveLength(4);
  expect(engine.getContentStrokes().find(stroke=>stroke.id==="inside").bbox.minX).toBe(150);
  expect(engine.getContentStrokes().find(stroke=>stroke.id==="outside").bbox.minX).toBe(150);
  const {canAutoMerge}=require("../engine/tools/field-topology"),nodeFor=id=>engine.getNodes().find(node=>node.strokes.some(stroke=>stroke.id===id));
  for(const id of ["inside","outside"])expect(canAutoMerge(nodeFor(id),nodeFor("other"),document.separations)).toBe(false);
  expect(canAutoMerge(nodeFor("inside"),nodeFor("outside"),document.separations)).toBe(false);
  engine.undo();expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(before));
});

test("background compile preserves locked field topology, explicit cuts and service joins", async () => {
  const engine = makeEngine();
  field(engine, "a", [ink("left", 0)]); field(engine, "b", [ink("right", 300)]);
  engine.tools.mergeFields(["a", "b"]);
  const joined = engine.getNodes()[0].topology;
  const loaded = makeEngine(); loaded.load(engine.serialize());
  expect(loaded.getNodes()[0].topology).toEqual(joined);
  loaded.tools.separateFields([{ x: 150, y: -20 }, { x: 150, y: 80 }]);
  loaded.addStroke([{ x: 0, y: 18 }, { x: 310, y: 18 }], { preserveInk: true });
  const worker = new BackgroundEngine(path.resolve(__dirname, "../engine/worker.js"));
  try {
    const result = await worker.run("compile", loaded.options, { ...loaded.document.captureState(), canvas: loaded.document.canvas });
    loaded.applyBackgroundResult(result, "compile");
    expect(loaded.getNodes()).toHaveLength(2);
    expect(loaded.document.separations.length).toBeGreaterThan(0);
    expect(loaded.getContentStrokes()).toHaveLength(3);
  } finally { worker.close(); }
});

test("a container detaching part of a protected field preserves all inherited exclusions", () => {
  const engine = makeEngine();
  field(engine, "word", [ink("inside", 20, 20), ink("outside", 150, 20), ink("other", 300, 20)]);
  engine.tools.separateFields([{ x: 220, y: -40 }, { x: 220, y: 100 }]);
  const box = createStroke([{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100},{x:0,y:0}], {id:"box"});
  box.primitive="rectangle";box.barrier=true;
  field(engine,"container",[box],{kind:"shape",primitive:"rectangle",barrier:true});
  engine.tools.transformFields(["container"],{dx:10});
  const nodes=engine.getNodes().filter(node=>node.id!=="container");
  expect(nodes).toHaveLength(3);
  const {canAutoMerge}=require("../engine/tools/field-topology");
  const nodeFor=id=>nodes.find(node=>node.strokes.some(stroke=>stroke.id===id));
  for(const id of ["inside","outside"])expect(canAutoMerge(nodeFor(id),nodeFor("other"),engine.document.separations)).toBe(false);
  expect(engine.getContentStrokes().find(stroke=>stroke.id==="inside").bbox.minX).toBe(30);
  expect(engine.getContentStrokes().find(stroke=>stroke.id==="outside").bbox.minX).toBe(150);
  expect(engine.document.getNode(nodeFor("inside").id)).toBeDefined();
  engine.undo();expect(engine.getNodes()).toHaveLength(3);
  engine.redo();expect(engine.getNodes()).toHaveLength(4);
});

test("atomic multi-stroke primitives cannot be split or partially captured by a container", () => {
  const engine=makeEngine();
  field(engine,"symbol",[ink("symbol-left",20,20),ink("symbol-right",150,20)],{kind:"symbol",primitive:"symbol"});
  const original=geometry(engine);
  expect(engine.tools.separateFields([{x:100,y:-30},{x:100,y:100}])).toBeNull();
  expect(geometry(engine)).toEqual(original);
  const box=createStroke([{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100},{x:0,y:0}],{id:"box"});
  field(engine,"box",[box],{primitive:"rectangle",kind:"shape"});
  engine.tools.transformFields(["box"],{dx:50});
  expect(engine.document.getNode("symbol").bbox.minX).toBe(20);
});

test("nested containers and a container inside a paperclipped field freeze complete enclosure membership", () => {
  const engine=makeEngine();
  const addBox=(id,x,width)=>{
    const stroke=createStroke([{x,y:0},{x:x+width,y:0},{x:x+width,y:100},{x,y:100},{x,y:0}],{id});
    stroke.primitive="rectangle";stroke.barrier=true;
    return field(engine,id,[stroke],{primitive:"rectangle",kind:"shape",barrier:true});
  };
  addBox("box",0,100);field(engine,"inside",[ink("inner",20,20)]);field(engine,"far",[ink("far-ink",300)]);
  engine.tools.mergeFields(["box","far"]);
  engine.tools.transformFields(["box"],{dx:100});
  expect(engine.document.getNode("inside").bbox.minX).toBe(120);
  expect(engine.document.getNode("box").strokes.find(stroke=>stroke.id==="far-ink").bbox.minX).toBe(400);
});

test("cut side assignment uses whole-stroke length rather than sample count with a stable tie", () => {
  const {strokeSide}=require("../engine/tools/geometry");
  const path=[{x:50,y:-30},{x:50,y:100}];
  const denseRight=Array.from({length:100},(_,i)=>({x:60-i/100,y:20}));
  const stroke=createStroke([{x:0,y:20},...denseRight]);
  expect(strokeSide(stroke,path)).toBe(1);
  const tie=createStroke([{x:0,y:20},{x:100,y:20}]);
  expect(strokeSide(tie,path)).toBe(strokeSide(tie,path));
  const engine=makeEngine();field(engine,"field",[stroke,ink("right",100)]);
  const before=geometry(engine);
  engine.tools.separateFields(path);
  expect(engine.getNodes()).toHaveLength(2);
  expect(geometry(engine)).toEqual(before);
});

test("uniform scaling updates all dimensional metadata and source ink through reload and symbol restore", () => {
  const engine=makeEngine(),source=ink("source",10,10);
  const arrow={angle:0,curvature:8,headLength:12,shaft:[{x:10,y:10},{x:50,y:10}],head:[{x:40,y:0},{x:50,y:10},{x:40,y:20}]};
  const stroke={...source,primitive:"arrow",arrow,primitiveSources:[source]};
  field(engine,"arrow",[stroke],{kind:"shape",primitive:"arrow",barrier:true,arrow,length:40});
  engine.tools.transformFields(["arrow"],{scale:2,dx:5,dy:7});
  const node=engine.document.getNode("arrow");
  expect(node.length).toBe(80);expect(node.arrow.curvature).toBe(16);expect(node.arrow.headLength).toBe(24);
  expect(node.arrow.shaft[0]).toEqual({x:25,y:27});
  expect(node.strokes[0].primitiveSources[0].bbox.minX).toBe(25);
  const loaded=makeEngine();loaded.load(engine.serialize());expect(loaded.getNodes()[0].arrow).toEqual(node.arrow);
  const symbol={...ink("symbol-ink",100),primitive:"symbol",symbol:{value:"∫",paths:[[...source.points]],originalStrokes:[source]}};
  field(engine,"symbol",[symbol],{kind:"symbol",primitive:"symbol"});
  engine.tools.transformFields(["symbol"],{scale:2,dx:5,dy:7});
  expect(engine.document.getNode("symbol").strokes[0].symbol.paths[0][0].x).toBe(25);
  expect(engine.restoreSymbols()).toBe(1);
  expect(engine.getWetStrokes()[0].bbox.minX).toBe(25);
});

test("newly separated parts cannot rejoin through an alternate connection around the finite gesture", () => {
  const engine=makeEngine();
  const strokes=[ink("left",0,20),ink("right",80,20),ink("top",50,-100)];
  field(engine,"composite",strokes,{topology:{parts:[
    {id:"word",strokeIds:["left","right"],descriptor:{kind:"text"}},
    {id:"top",strokeIds:["top"],descriptor:{kind:"text"}}
  ],joins:[
    {id:"j1",kind:"tether",fromPartId:"word",toPartId:"top",a:{x:0,y:20},b:{x:50,y:-100}},
    {id:"j2",kind:"tether",fromPartId:"word",toPartId:"top",a:{x:80,y:20},b:{x:50,y:-100}}
  ]}});
  engine.document.rebuildIndexesAndGrid();
  engine.tools.separateFields([{x:50,y:0},{x:50,y:60}]);
  expect(engine.getNodes()).toHaveLength(2);
  expect(engine.getNodes().some(node=>node.strokes.some(stroke=>stroke.id==="left")&&node.strokes.some(stroke=>stroke.id==="right"))).toBe(false);
  engine.document.mergeContentNodesByFieldOverlap();expect(engine.getNodes()).toHaveLength(2);
});

test("transformed ellipse and wave metadata retain uniform scale and reload fidelity", () => {
  const engine=makeEngine(),ellipse={cx:100,cy:100,rx:80,ry:60,rotation:0};
  const oval={...createStroke(Array.from({length:81},(_,i)=>({x:100+80*Math.cos(i*Math.PI/40),y:100+60*Math.sin(i*Math.PI/40)})),{id:"oval"}),
    primitive:"ellipse",ellipse,ellipseBase:{...ellipse},barrier:true};
  field(engine,"ellipse",[oval],{kind:"shape",primitive:"ellipse",ellipse,barrier:true});
  field(engine,"inside",[ink("inside",100,100)]);
  engine.tools.transformFields(["ellipse"],{scale:2,dx:20,dy:-10,origin:{x:100,y:100}});
  expect(engine.document.getNode("ellipse").ellipse).toEqual({cx:120,cy:90,rx:160,ry:120,rotation:0});
  expect(engine.document.getNode("inside").bbox.minX).toBe(120);
  const wave={angle:0,amplitude:10,wavelength:40,cycles:2,baseline:{cx:300,cy:100,dx:1,dy:0}};
  const stroke={...ink("wave",300,100),primitive:"wave",wave};
  field(engine,"wave",[stroke],{kind:"shape",primitive:"wave",wave});
  engine.tools.transformFields(["wave"],{scale:0.5,dx:20,dy:10});
  expect(engine.document.getNode("wave").wave).toMatchObject({amplitude:5,wavelength:20,baseline:{cx:170,cy:60,dx:1,dy:0}});
  const loaded=makeEngine();loaded.load(engine.serialize());
  expect(loaded.document.getNode("ellipse").ellipse).toEqual(engine.document.getNode("ellipse").ellipse);
  expect(loaded.document.getNode("wave").wave).toMatchObject(engine.document.getNode("wave").wave);
});

test("programmatic unlocking is undoable and releases that field's exclusions without changing geometry", () => {
  const engine=makeEngine();field(engine,"word",[ink("a",0),ink("b",80)]);
  engine.tools.separateFields([{x:50,y:-20},{x:50,y:100}]);
  const [node]=engine.getNodes(),before=geometry(engine);
  expect(engine.tools.unlockFieldMerge(node.id)).toBe(true);
  expect(node.autoMergeLocked).toBeUndefined();expect(engine.document.separations).toHaveLength(0);
  expect(geometry(engine)).toEqual(before);
  expect(engine.undo()).toBe("unlock-field-merge");expect(engine.document.separations.length).toBeGreaterThan(0);
});

test("exclusions are checked across entire auto-merge groups and survive fresh ink independently of locks", () => {
  const engine=makeEngine();
  field(engine,"word",[ink("left",0),ink("right",80)]);
  engine.tools.separateFields([{x:50,y:-20},{x:50,y:100}]);
  const nodes=engine.getNodes(),parts=nodes.map(node=>node.topology.parts[0].id);
  // Exercise exclusion enforcement independently of the additional per-node lock.
  nodes.forEach(node=>{delete node.autoMergeLocked;});
  field(engine,"third",[ink("third",0,20,100)]);
  engine.document.mergeContentNodesByFieldOverlap();
  expect(engine.getNodes()).toHaveLength(2);
  expect(engine.getNodes().some(node=>parts.every(id=>node.topology?.parts.some(part=>part.id===id)))).toBe(false);
  const before=engine.document.captureHistoryState();
  engine.addStroke([{x:20,y:20},{x:100,y:20}],{preserveInk:true});engine.compileWetStrokes();
  expect(engine.getNodes()).toHaveLength(2);
  engine.document.restoreState(before);expect(engine.getNodes()).toHaveLength(2);
});
