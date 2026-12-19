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

test('verified storage keeps its own samples while history and spacing share only immutable normalized blocks',()=>{
  const original=makeEngine();
  const pen=(id,y)=>createStroke([{x:30,y},{x:42,y:y+4},{x:52,y,move:true}],{id,createdAt:1000,
    ink:{version:1,penType:'handwriting',width:3},inkDynamics:{version:1,profile:'handwriting-v1',source:'pressure',factors:[.3,.7,1]}});
  field(original,'field',[pen('compiled',20)]);
  original.document.addWetStroke(pen('wet',140));
  const text=original.serialize(), tree=JSON.parse(text), direct=makeEngine(), loaded=makeEngine();
  direct.load(text); loaded.load({verifiedGraphiteTree:tree});
  const before=loaded.serialize();
  expect(JSON.parse(before)).toEqual(JSON.parse(direct.serialize()));
  const history=loaded.document.captureHistoryState();
  for(const [source,live,copy] of [[tree.nodes[0].strokes[0],loaded.document.nodes[0].strokes[0],history.nodes[0].strokes[0]],
    [tree.wetStrokes[0],loaded.document.wetStrokes[0],history.wetStrokes[0]]]) {
    expect(live).not.toBe(copy);expect(live.ink).not.toBe(copy.ink);expect(live.inkDynamics).not.toBe(copy.inkDynamics);
    for(const [raw,samples,shared] of [[source.points,live.points,copy.points],
      [source.inkDynamics.factors,live.inkDynamics.factors,copy.inkDynamics.factors]]) {
      expect(samples).not.toBe(raw);expect(samples).toBe(shared);
      expect(Object.isFrozen(raw)).toBe(false);expect(Object.isFrozen(samples)).toBe(true);
    }
    expect(live.points.every(Object.isFrozen)).toBe(true);
    expect(source.points.every(p=>!Object.isFrozen(p))).toBe(true);
    source.points[0].x=-1000;source.inkDynamics.factors[0]=1;
    expect(live.points[0].x).toBe(30);expect(live.inkDynamics.factors[0]).toBe(.3);
  }
  const begin=()=>{const session=loaded.tools.beginSpacing({x:0,y:0});session.update({direction:'right',distance:7});return session;};
  begin().cancel();expect(loaded.serialize()).toBe(before);
  expect(begin().commit()).toBe(true);const after=loaded.serialize();
  for(const s of loaded.getContentStrokes()) {
    expect(s.points[0].x).toBe(37);expect(Object.isFrozen(s.points)).toBe(true);
    expect(s.points.every(Object.isFrozen)).toBe(true);expect(Object.isFrozen(s.inkDynamics.factors)).toBe(true);
    expect(loaded.document.copyHistoryStroke(s).points).toBe(s.points);
  }
  expect(loaded.undo()).toBe('spacing');expect(JSON.parse(loaded.serialize())).toEqual(JSON.parse(before));
  expect(loaded.redo()).toBe('spacing');expect(JSON.parse(loaded.serialize())).toEqual(JSON.parse(after));
  const stale=begin();loaded.document.addWetStroke(ink('added',100));const edited=loaded.serialize();
  expect(stale.commit()).toBe(false);expect(loaded.serialize()).toBe(edited);
});

test("spacing chooses all four infinite half-planes, stages wet and compiled ink, and records exactly one undo", () => {
  for (const [direction, axis, sign] of [["right","x",1],["left","x",-1],["down","y",1],["up","y",-1]]) {
    const engine = makeEngine(), points = (side, far = 0) => axis === "x"
      ? [{x:side * 80,y:far},{x:side * 100,y:far + 10}] : [{x:far,y:side * 80},{x:far + 10,y:side * 100}];
    field(engine,"moving",[createStroke(points(sign),{id:"compiled"})]);
    field(engine,"fixed",[createStroke(points(-sign),{id:"fixed"})]);
    engine.document.addWetStroke(createStroke(points(sign,10000),{id:"wet"}));
    const before = engine.serialize(), nodes = engine.document.nodes, grid = engine.document.grid.cells;
    const session = engine.tools.beginSpacing({x:0,y:0});session.update({direction,distance:35});
    expect(session.selection.strokeIds.sort()).toEqual(["compiled","wet"]);
    expect(engine.serialize()).toBe(before);expect(engine.document.nodes).toBe(nodes);expect(engine.document.grid.cells).toBe(grid);
    expect(engine.history.undoCount).toBe(0);expect(session.commit()).toBe(true);expect(session.commit()).toBe(false);
    expect(engine.history.undoCount).toBe(1);expect(engine.document.getNode("moving").strokes[0].points[0][axis]).toBe(sign * 115);
    expect(engine.getWetStrokes()[0].points[0][axis]).toBe(sign * 115);expect(engine.document.getNode("fixed").strokes[0].points[0][axis]).toBe(-sign * 80);
    const after = engine.serialize();expect(engine.undo()).toBe("spacing");expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(before));
    expect(engine.redo()).toBe("spacing");expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(after));
    const loaded = makeEngine();loaded.load(after);expect(geometry(loaded)).toEqual(geometry(engine));
  }
});

test("spacing integrates length, respects disjoint visual paths, and leaves ink exactly on the boundary stationary", () => {
  const engine = makeEngine();
  const add = (id, points, extra = {}) => engine.document.addWetStroke({...createStroke(points,{id}),...extra});
  add("mostly-right",[{x:-10,y:0},{x:1,y:0},{x:2,y:0},{x:3,y:0},{x:40,y:0}]);
  add("mostly-left",[{x:-40,y:10},{x:-3,y:10},{x:-2,y:10},{x:-1,y:10},{x:10,y:10}]);
  add("tie-left",[{x:-20,y:20},{x:20,y:20}]);add("tie-right",[{x:20,y:30},{x:-20,y:30}]);
  add("boundary",[{x:0,y:-200},{x:0,y:200}]);add("dot",[{x:30,y:90}]);
  add("symbol",[{x:-1000,y:40},{x:-900,y:40}],{primitive:"symbol",symbol:{paths:[[{x:10,y:40},{x:30,y:40}],[{x:-5,y:40},{x:-6,y:40}]]}});
  add("broken",[{x:-1,y:50},{x:-2,y:50},{x:100,y:50,move:true},{x:104,y:50}]);
  const session = engine.tools.beginSpacing({x:0,y:0});session.update({direction:"right",distance:20});
  expect(session.selection.strokeIds.sort()).toEqual(["broken","dot","mostly-right","symbol","tie-right"]);
  session.update({direction:"left",distance:20});expect(session.selection.strokeIds.sort()).toEqual(["mostly-left","tie-left"]);
  session.cancel();expect(engine.history.undoCount).toBe(0);
});

test("spacing changes direction from original geometry, caches membership, and cancels/no-ops without rebuilding", () => {
  const engine = makeEngine();field(engine,"a",[ink("a",60)]);field(engine,"b",[ink("b",-100)]);
  const before=engine.serialize(), nodes=engine.document.nodes, grid=engine.document.grid.cells;
  let rebuilds=0;const rebuild=engine.document.rebuildIndexesAndGrid.bind(engine.document);
  engine.document.rebuildIndexesAndGrid=()=>{rebuilds++;return rebuild();};
  const session=engine.tools.beginSpacing({x:0,y:0});session.update({direction:"right",distance:200});const key=session.previewKey;
  session.update({direction:"left",distance:30});session.update({direction:"down",distance:45});session.update({direction:"right",distance:7});
  expect(session.previewKey).toBe(key);expect(session.originals[0].strokes[0].points[0].x).toBe(60);
  expect(engine.serialize()).toBe(before);session.cancel();expect(session.update({direction:"right",distance:20})).toBe(false);
  expect(rebuilds).toBe(0);expect(engine.document.nodes).toBe(nodes);expect(engine.document.grid.cells).toBe(grid);
  for(const distance of [0,40]) {
    const noOp=engine.tools.beginSpacing({x:0,y:500});noOp.update({direction:distance?"down":"right",distance});
    expect(noOp.commit()).toBe(false);
  }
  const returned=engine.tools.beginSpacing({x:0,y:0});returned.update({direction:"right",distance:30});returned.update({direction:"right",distance:0});
  expect(returned.commit()).toBe(false);expect(rebuilds).toBe(0);expect(engine.history.undoCount).toBe(0);
});

test("spacing splits ordinary OCR fields only on commit, preserves logical metadata and exclusions through reload", () => {
  const engine=makeEngine();field(engine,"word",[ink("left",-60),ink("right",60)],{
    recognizedText:"word",recognition:{confidence:1},renderMode:"text",baseline:30,lines:[{id:"line",strokeIds:["left","right"],bbox:{minX:-60,minY:16,maxX:72,maxY:31}}]});
  field(engine,"binding",[ink("ref",0,200)],{targetNodeId:"word",targetLineId:"line",groupedNodeIds:["word"],enclosedNodeIds:["word"]});
  engine.tags.add(["right"],"#spacing");engine.links.create(["left"],["right"]);engine.colors.set(["right"],{kind:"theme",role:"red"});
  const metadata=JSON.stringify([engine.tags.all,engine.links.all,engine.document.strokeColorGroups]),before=engine.serialize(),count=engine.history.undoCount;
  const session=engine.tools.beginSpacing({x:0,y:0});session.update({direction:"right",distance:50});expect(engine.serialize()).toBe(before);
  expect(session.commit()).toBe(true);expect(engine.history.undoCount).toBe(count+1);
  const fragments=engine.getNodes().filter(node=>node.strokes.some(stroke=>["left","right"].includes(stroke.id)));
  expect(fragments).toHaveLength(2);for(const node of fragments){expect(node.recognizedText).toBeUndefined();expect(node.renderMode).toBeUndefined();expect(node.autoMergeLocked).toBe(true);}
  expect(engine.document.separations).toHaveLength(1);expect(engine.document.getNode("binding").groupedNodeIds.sort()).toEqual(fragments.map(node=>node.id).sort());
  expect(engine.document.getNode("binding").targetLineId).toBeNull();expect(JSON.stringify([engine.tags.all,engine.links.all,engine.document.strokeColorGroups])).toBe(metadata);
  engine.document.mergeContentNodesByFieldOverlap();const loaded=makeEngine();loaded.load(engine.serialize());
  expect(loaded.getNodes()).toHaveLength(3);engine.undo();expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(before));engine.redo();expect(geometry(engine)).toEqual(geometry(loaded));
});

test("spacing preserves paperclipped blocks, nested containers and atomic logical origins", () => {
  const engine=makeEngine();field(engine,"clip-a",[ink("clip-left",-20)]);field(engine,"clip-b",[ink("clip-right",70)]);
  const joined=engine.tools.mergeFields(["clip-a","clip-b"]);
  // Longer right-hand member makes the whole explicit block belong to the right.
  joined.strokes[1]={...joined.strokes[1],points:[{x:70,y:16},{x:170,y:31}],bbox:{minX:70,minY:16,maxX:170,maxY:31}};
  const rectangle=(id,x,y,size)=>{const stroke=createStroke([{x,y},{x:x+size,y},{x:x+size,y:y+size},{x,y:y+size},{x,y}],{id});return {...stroke,primitive:"rectangle",barrier:true};};
  const outer=rectangle("outer",200,200,200),inner=rectangle("inner",220,220,80);
  engine.document.addWetStroke(outer);field(engine,"inner-node",[inner],{primitive:"rectangle",kind:"shape"});
  field(engine,"inside",[ink("inside",240,240)]);
  engine.document.addWetStroke({...ink("alias-left",-60,500),originIds:["shared"]});
  engine.document.addWetStroke({...ink("alias-right",30,500,100),originIds:["shared"]});
  const session=engine.tools.beginSpacing({x:210,y:0});session.update({direction:"right",distance:40});
  expect(session.selection.strokeIds.sort()).toEqual(["inner","inside","outer"]);session.commit();
  expect(engine.getWetStrokes().find(stroke=>stroke.id==="outer").bbox.minX).toBe(240);expect(engine.document.getNode("inside").bbox.minX).toBe(280);
  const second=engine.tools.beginSpacing({x:0,y:0});second.update({direction:"right",distance:30});
  expect(second.selection.strokeIds).toContain("clip-left");expect(second.selection.strokeIds).toContain("clip-right");
  expect(second.selection.strokeIds).toContain("alias-left");expect(second.selection.strokeIds).toContain("alias-right");second.commit();
  expect(engine.document.getNode(joined.id).topology.joins).toHaveLength(1);
  expect(engine.document.getNode(joined.id).strokes.find(stroke=>stroke.id==="clip-left").bbox.minX).toBe(10);
});

test("sketch mode ignores an ordinary enclosure during transform and spacing", () => {
  for (const wet of [false,true]) {
    const engine=makeEngine(),stroke=createStroke([{x:-100,y:-100},{x:100,y:-100},{x:100,y:100},{x:-100,y:100},{x:-100,y:-100}],{id:"frame"});
    stroke.primitive="rectangle";stroke.barrier=true;field(engine,"frame",[stroke],{primitive:"rectangle",kind:"shape"});
    const sketch=engine.addStroke([{x:40,y:0},{x:48,y:8}],{sketch:true});
    if (!wet) engine.compileWetStrokes();
    const session=engine.tools.beginSpacing({x:0,y:0});session.update({direction:"right",distance:200});
    expect(session.selection.strokeIds).toEqual([sketch.id]);session.cancel();
    engine.tools.transformFields(["frame"],{dx:200});
    expect(engine.getContentStrokes().find(s=>s.sketch).bbox.minX).toBe(40);
  }
});

test("spacing never separates content from its enclosing frame, even when the frame alone belongs to the other side", () => {
  const engine=makeEngine(),stroke=createStroke([{x:-100,y:-100},{x:100,y:-100},{x:100,y:100},{x:-100,y:100},{x:-100,y:-100}],{id:"frame"});
  stroke.primitive="rectangle";stroke.barrier=true;field(engine,"frame",[stroke],{primitive:"rectangle",kind:"shape"});
  field(engine,"inside",[ink("inside",40,0)]);
  const session=engine.tools.beginSpacing({x:0,y:0});session.update({direction:"right",distance:200});
  expect(session.selection.strokeIds.sort()).toEqual(["frame","inside"]);session.commit();engine.adaptEllipses();
  expect(engine.document.getNode("frame").bbox.minX).toBe(100);expect(engine.document.getNode("frame").bbox.maxX).toBe(300);
  expect(engine.document.getNode("inside").bbox.minX).toBe(240);
});

test("spacing freezes multiline rectangle/ellipse membership across all directions, wet/compiled storage, history and reload", () => {
  for(const primitive of ["rectangle","ellipse"])for(const wetFrame of [false,true])for(const frameFirst of [false,true]) {
    const engine=makeEngine(),ellipse={cx:100,cy:100,rx:100,ry:80,rotation:0};
    const points=primitive==="rectangle" ? [[0,0],[200,0],[200,200],[0,200],[0,0]].map(([x,y])=>({x,y}))
      : Array.from({length:81},(_,i)=>({x:100+100*Math.cos(i*Math.PI/40),y:100+80*Math.sin(i*Math.PI/40)}));
    const frame={...createStroke(points,{id:"frame"}),primitive,barrier:true,...(primitive==="ellipse"?{ellipse,ellipseBase:ellipse}:{})};
    const addFrame=()=>wetFrame?engine.document.addWetStroke(frame):field(engine,"frame-node",[frame],{kind:"shape",primitive,ellipse:frame.ellipse});
    if(frameFirst)addFrame();
    const rows=[ink("row-1",130,55),ink("row-2",40,90),ink("row-3",120,125)];
    const outside=ink("outside",220,90);field(engine,"recognized",[...rows,outside],{recognizedText:"three lines and outside",renderMode:"text",
      lines:rows.map((stroke,i)=>({id:`line-${i}`,strokeIds:[stroke.id],bbox:stroke.bbox}))});
    engine.document.addWetStroke(ink("wet-row",80,125));
    const inner={...createStroke([{x:70,y:70},{x:110,y:70},{x:110,y:110},{x:70,y:110},{x:70,y:70}],{id:"inner"}),primitive:"rectangle",barrier:true};
    field(engine,"nested",[inner],{kind:"shape",primitive:"rectangle"});
    engine.document.addWetStroke(ink("nested-ink",80,80,5));
    // Visible symbol paths, rather than its obsolete recognition samples, determine membership.
    engine.document.addWetStroke({...ink("symbol",-500,-500),primitive:"symbol",symbol:{paths:[[{x:110,y:145},{x:125,y:145}]]}});
    // A stroke crossing the enclosure and one in the ellipse's bounding-box corner stay independent.
    engine.document.addWetStroke(ink("crossing",190,100,40));
    if(primitive==="ellipse")field(engine,"corner",[ink("corner",180,30,5)]);
    if(!frameFirst)addFrame();
    engine.document.rebuildIndexesAndGrid();
    const before=engine.serialize(),original=geometry(engine),session=engine.tools.beginSpacing({x:100,y:100});
    const group=["frame","row-1","row-2","row-3","wet-row","inner","nested-ink","symbol"];
    expect(session.units.find(unit=>unit.some(stroke=>stroke.id==="frame")).map(stroke=>stroke.id).sort()).toEqual(group.slice().sort());
    for(const direction of ["right","left","down","up","right","down"]) {
      session.update({direction,distance:300});const selected=new Set(session.selection.strokeIds),moves=selected.has("frame");
      for(const id of group)expect(selected.has(id)).toBe(moves);
      expect(engine.serialize()).toBe(before);
    }
    const direction=session.selection.strokeIds.includes("frame")?"down":"up",dy=direction==="down"?300:-300;
    session.update({direction,distance:300});const selected=new Set(session.selection.strokeIds);expect(selected.has("frame")).toBe(true);
    expect(session.commit()).toBe(true);engine.adaptEllipses();
    for(const stroke of engine.getContentStrokes()) {
      const old=original.find(item=>item.id===stroke.id),delta=selected.has(stroke.id)?dy:0;
      expect(stroke.points.map(p=>({x:p.x,y:p.y}))).toEqual(old.points.map(p=>({x:p.x,y:p.y+delta})));
    }
    expect(engine.history.undoCount).toBe(1);const after=engine.serialize();engine.undo();expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(before));
    engine.redo();expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(after));
    const loaded=makeEngine();loaded.load(after);expect(geometry(loaded)).toEqual(geometry(engine));
  }
});

test("spacing connects enclosure membership transitively through paperclips and logical origins while leaving outside ink independent", () => {
  const engine=makeEngine(),frame={...createStroke([{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100},{x:0,y:0}],{id:"frame"}),primitive:"rectangle",barrier:true};
  field(engine,"frame-node",[frame],{kind:"shape",primitive:"rectangle"});
  field(engine,"inside-node",[{...ink("inside",70,30),originIds:["shared"]}]);
  field(engine,"alias-node",[{...ink("alias",200,200),originIds:["shared"]}]);
  field(engine,"clipped-node",[ink("clipped",250,200)]);engine.tools.mergeFields(["alias-node","clipped-node"]);
  field(engine,"outside-node",[ink("outside",170,300)]);
  const session=engine.tools.beginSpacing({x:100,y:100});session.update({direction:"left",distance:100});
  const ids=["alias","clipped","frame","inside"].sort();
  const unit=session.units.find(group=>group.some(stroke=>stroke.id==="frame"));expect(unit.map(stroke=>stroke.id).sort()).toEqual(ids);
  for(const direction of ["right","left","up","down","right"]) {
    session.update({direction,distance:200});const selected=new Set(session.selection.strokeIds);
    for(const id of ids)expect(selected.has(id)).toBe(selected.has("frame"));
  }
  const originalOutside=engine.document.getNode("outside-node").bbox;session.update({direction:"up",distance:200});
  expect(session.selection.strokeIds.sort()).toEqual(ids);expect(session.commit()).toBe(true);expect(engine.document.getNode("outside-node").bbox).toEqual(originalOutside);
});

test("spacing clamps the entire A4 group at visual edges, permits downward growth and leaves free canvas unlimited", () => {
  for(const [direction,expected] of [["left",-20],["right",28],["up",-10],["down",1000]]) {
    const engine=makeEngine();engine.setCanvas({mode:"a4-grid",widthCells:8});field(engine,"a",[ink("a",20,10,80)]);
    const point={x:direction==="left"?200:direction==="right"?-10:0,y:direction==="up"?200:-10};
    const session=engine.tools.beginSpacing(point,{widthFor:()=>0});session.update({direction,distance:1000});
    expect(session.transform[direction==="left"||direction==="right"?"dx":"dy"]).toBe(expected);session.commit();
  }
  const engine=makeEngine();field(engine,"a",[ink("a",20,10)]);const session=engine.tools.beginSpacing({x:100,y:0});
  session.update({direction:"left",distance:1000});expect(session.transform.dx).toBe(-1000);session.commit();expect(engine.getNodes()[0].bbox.minX).toBe(-980);
  const a4=makeEngine();a4.setCanvas({mode:"a4-grid",widthCells:8});field(a4,"a",[ink("a",20,10,80)]);
  const clamped=a4.tools.beginSpacing({x:0,y:0},{widthFor:()=>8});clamped.update({direction:"right",distance:1000});expect(clamped.transform.dx).toBe(24);
  const reserved=ink("reserved",100,20,20);
  a4.document.contentReserves=[{id:"reserve",ownerStrokeIds:["a"],createdAt:1,placement:{polygon:[{x:20,y:10},{x:100,y:10},{x:100,y:40},{x:20,y:40}]},wetStrokes:[reserved],nodes:[]}];
  const group=a4.tools.beginSpacing({x:0,y:0},{widthFor:()=>8});group.update({direction:"right",distance:1000});expect(group.transform.dx).toBe(4);
});

test("spacing clamps multiline container contents by the enclosing outline on A4", () => {
  const engine=makeEngine();engine.setCanvas({mode:"a4-grid",widthCells:20});
  const frame={...createStroke([{x:40,y:40},{x:300,y:40},{x:300,y:220},{x:40,y:220},{x:40,y:40}],{id:"frame"}),primitive:"rectangle",barrier:true};
  field(engine,"frame-node",[frame],{kind:"shape",primitive:"rectangle"});
  field(engine,"top",[ink("top",230,70)]);field(engine,"bottom",[ink("bottom",230,160)]);
  const session=engine.tools.beginSpacing({x:170,y:0},{widthFor:()=>4});session.update({direction:"right",distance:500});
  expect(session.selection.strokeIds.sort()).toEqual(["bottom","frame","top"]);expect(session.transform.dx).toBe(18);session.commit();
  expect(engine.document.getNode("frame-node").bbox.maxX).toBe(318);expect(engine.document.getNode("top").bbox.minX).toBe(248);
  expect(engine.document.getNode("bottom").bbox.minX).toBe(248);
});

test("spacing moves owned nested reserves once and retains flashcards and embeds across undo and reload", () => {
  const engine=makeEngine(),frame=createStroke([{x:100,y:100},{x:300,y:100},{x:300,y:300},{x:100,y:300},{x:100,y:100}],{id:"frame"});
  frame.primitive="rectangle";frame.barrier=true;field(engine,"frame-node",[frame],{primitive:"rectangle",kind:"shape"});
  const card=engine.flashcards.create("frame"),embed=engine.embeds.attach("frame","Source");expect(embed).toBeTruthy();
  const hidden=ink("hidden",150,150),child=ink("child",170,170);
  const polygon=frame.points.slice(0,4).map(({x,y})=>({x,y}));
  engine.document.contentReserves=[{id:"parent",ownerStrokeIds:["frame"],createdAt:1,placement:{polygon},wetStrokes:[hidden],nodes:[]},
    {id:"child-reserve",ownerStrokeIds:["hidden"],createdAt:2,placement:{polygon},wetStrokes:[child],nodes:[]}];
  const before=engine.serialize(),session=engine.tools.beginSpacing({x:50,y:50});
  session.update({direction:"right",distance:75});expect(session.selection.strokeIds).toEqual(["frame"]);session.commit();
  expect(engine.reserves.get("parent").wetStrokes[0].bbox.minX).toBe(225);expect(engine.reserves.get("child-reserve").wetStrokes[0].bbox.minX).toBe(245);
  expect(engine.flashcards.get(card.id)).toEqual(card);expect(engine.embeds.get(embed.id)).toEqual(embed);expect(engine.embeds.owner(embed).bbox.minX).toBe(175);
  const after=engine.serialize();engine.undo();expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(before));engine.redo();expect(JSON.parse(engine.serialize())).toEqual(JSON.parse(after));
  const loaded=makeEngine();loaded.load(after);expect(loaded.reserves.get("child-reserve").wetStrokes[0].bbox.minX).toBe(245);expect(loaded.embeds.get(embed.id)).toEqual(embed);
});

test("spacing rejects invalid updates and stale document gestures without recording history", () => {
  const engine=makeEngine();field(engine,"a",[ink("a",60)]);
  expect(()=>engine.tools.beginSpacing({x:NaN,y:0})).toThrow();const session=engine.tools.beginSpacing({x:0,y:0});
  for(const update of [{direction:"diagonal",distance:10},{direction:"right",distance:-1},{direction:"up",distance:Infinity}])expect(session.update(update)).toBe(false);
  session.update({direction:"right",distance:20});field(engine,"new",[ink("new",200)]);
  expect(session.commit()).toBe(false);expect(engine.document.getNode("a").bbox.minX).toBe(60);expect(engine.history.undoCount).toBe(0);
  const metadata=engine.tools.beginSpacing({x:0,y:0});metadata.update({direction:"right",distance:20});engine.tags.add(["a"],"#concurrent");
  const before=engine.serialize(),count=engine.history.undoCount;expect(metadata.commit()).toBe(false);expect(engine.serialize()).toBe(before);expect(engine.history.undoCount).toBe(count);
});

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
  const loaded = makeEngine(); loaded.load(engine.serialize()); loaded.preparePrimitiveStrokes();
  expect(loaded.document.getNode("ellipse").ellipse).toEqual(ellipse);
  expect(loaded.getContentStrokes().find(item => item.id === "ink").ellipseExclusions).toEqual(["oval"]);
  const newLoop = loaded.addStroke(Array.from({ length:121 }, (_, i) => ({
    x:230 + 55 * Math.cos(i * Math.PI / 60), y:100 + 40 * Math.sin(i * Math.PI / 60)
  })), { id:"new-oval", createdAt:10000 });
  loaded.preparePrimitiveStrokes();
  const enclosing = loaded.getContentStrokes().find(item => item.id === newLoop.id);
  expect(require("../engine/primitives").ellipseContainsStroke(enclosing.ellipse, loaded.getContentStrokes().find(item => item.id === "ink"))).toBe(true);
  expect(enclosing.ellipse.cx - enclosing.ellipse.rx).toBeLessThan(170);
  expect(loaded.document.getNode("ellipse").ellipse).toEqual(ellipse);
});

test("quick edit splits a field and joins a sketch with separate undo steps and persistent layer ownership", () => {
  const { ToolHost } = require("../src/tools");
  const engine = makeEngine(), host = new ToolHost({engine,zoom:1},{});
  host.mode = "quick-edit";
  field(engine,"word",[ink("left",0),ink("right",80),ink("crossing",20,48,70)]);
  field(engine,"draft",[{...ink("sketch",300),sketch:true}]);
  const original = geometry(engine);
  const apply = (start,end) => host.applyFieldGesture({start,points:[start,end],fromId:engine.tools.resolver.at(start,14)[0]?.id});
  expect(apply({x:50,y:-30},{x:50,y:110})).toBe(true);
  expect(engine.getNodes()).toHaveLength(3);
  expect(apply({x:85,y:23},{x:305,y:23})).toBe(true);
  expect(engine.getNodes()).toHaveLength(2);
  expect(engine.undo()).toBe("paperclip"); expect(engine.undo()).toBe("scissors");
  expect(engine.redo()).toBe("scissors"); expect(engine.redo()).toBe("paperclip");
  const loaded = makeEngine(); loaded.load(engine.serialize());
  const joined = loaded.getNodes().find(n=>n.strokes.some(s=>s.sketch));
  expect(joined.strokes.map(s=>s.id)).toContain("right");
  expect(joined.strokes.filter(s=>s.sketch).map(s=>s.id)).toEqual(["sketch"]);
  expect(geometry(loaded)).toEqual(original);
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

test("sketch mode keeps overlapping layers separate within and across compiles and reload", () => {
  for (const separate of [false,true]) {
    const engine = makeEngine();
    for (const sketch of [true,false,true,false]) {
      engine.addStroke([{x:25,y:25},{x:28,y:30}],{sketch,preserveInk:true});
      if (separate) engine.compileWetStrokes();
    }
    engine.compileWetStrokes();
    engine.load(engine.serialize()); engine.document.mergeContentNodesByFieldOverlap();
    expect(engine.getNodes()).toHaveLength(2);
    for (const node of engine.getNodes()) {
      expect(node.strokes).toHaveLength(2);
      expect(new Set(node.strokes.map(s=>!!s.sketch)).size).toBe(1);
    }
    expect(engine.getNodes().map(n=>!!n.strokes[0].sketch).sort()).toEqual([false,true]);
  }
});

test("sketch mode retains selectable wet and compiled cells on top of a note barrier", () => {
  const engine = makeEngine();
  const points = [{x:20,y:20},{x:300,y:20}];
  const line = {...createStroke(points,{id:"line"}),primitive:"line",barrier:true};
  field(engine,"line-field",[line],{kind:"line",primitive:"line",barrier:true});
  engine.addStroke(points,{sketch:true});
  expect(engine.getWetVdbPreview().boundary.length).toBeGreaterThan(0);
  engine.compileWetStrokes();
  const node = engine.getNodes().find(n=>n.strokes[0].sketch);
  expect(node.vdb.cells.length).toBeGreaterThan(0);
  expect(node.vdb.boundary.length).toBeGreaterThan(0);
});

test("sketch mode paperclip preserves layer attraction and cut ownership", () => {
  const engine = makeEngine();
  const append = (x,sketch) => engine.addStroke([{x,y:25},{x:x+5,y:35}],{sketch,preserveInk:true});
  append(20,false); append(420,true); engine.compileWetStrokes();
  const merged = engine.tools.mergeFields(engine.getNodes().map(n=>n.id));
  engine.tools.transformFields([merged.id],{dx:10});
  engine.load(engine.serialize());
  append(30,false); append(430,true); engine.compileWetStrokes();
  expect(engine.getNodes()).toHaveLength(1);
  append(30,true); engine.compileWetStrokes();
  expect(engine.getNodes()).toHaveLength(2);
  engine.tools.separateFields([{x:210,y:-100},{x:210,y:200}]);
  expect(engine.getNodes()).toHaveLength(3);
  for (const node of engine.getNodes()) expect(new Set(node.strokes.map(s=>!!s.sketch)).size).toBe(1);
});

test("paperclip fills six empty voxels with a cuttable field bridge and leaves seven empty", () => {
  for (const gap of [6, 7]) {
    const engine = new GraphiteEngine({cellSize:16, paddingCells:0, smoothingCells:0, blockingMaxGapCells:0});
    field(engine, "a", [ink("left", 1)]);
    field(engine, "b", [ink("right", 1 + (gap + 1) * 16)]);
    const merged = engine.tools.mergeFields(["a", "b"]);
    expect(engine.getNodes()).toHaveLength(1);
    expect(merged.topology.joins[0].kind).toBe(gap === 6 ? "bridge" : "tether");
    for (let x = 1; x <= gap; x++) {
      expect(merged.vdb.cells.some(([cx, cy]) => cx === x && cy === 1)).toBe(gap === 6);
    }
    engine.tools.separateFields([{x:56,y:0},{x:56,y:48}]);
    expect(engine.getNodes()).toHaveLength(2);
  }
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
  let rebuilds = 0, computations = 0, patches = 0;
  const update = document.updateFields.bind(document);
  document.updateFields = (...args) => { patches++; return update(...args); };
  const rebuild = document.rebuildIndexesAndGrid.bind(document), compute = document.computeNodeCells.bind(document);
  document.rebuildIndexesAndGrid = () => { rebuilds++; return rebuild(); };
  document.computeNodeCells = (...args) => { computations++; return compute(...args); };
  const session = engine.tools.beginTransform([original.id],{deferred:true});
  for(let i=1;i<=12;i++)session.update({dx:i*.7,dy:i*-.3,scale:1+i*.025,origin:{x:35,y:20}});
  expect(rebuilds).toBe(0);expect(computations).toBe(0);
  expect(document.nodes).toBe(nodes);expect(nodes[0].strokes[0].points).toBe(points);expect(nodes[0].vdb).toBe(vdb);
  expect(engine.serialize()).toBe(before);
  expect([...document.grid.cells].map(([key,owners])=>[key,[...owners]])).toEqual(grid);
  expect(patches).toBe(0);
  expect(session.commit()).toBe(true);expect(patches).toBe(1);expect(rebuilds).toBe(0);expect(computations).toBeGreaterThan(0);
  reference.tools.transformFields([original.id],session.transform);
  reference.document.rebuildIndexesAndGrid();
  expect([...document.grid.owners]).toEqual([...reference.document.grid.owners]);
  for (const [key,owners] of reference.document.grid.cells) expect([...document.grid.cells.get(key)]).toEqual([...owners]);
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
  field(engine,"word",[ink("letter",180,20)]);
  engine.document.mergeContentNodesByFieldOverlap();
  expect(engine.getNodes()).toHaveLength(2);
  engine.tools.transformFields(["box"],{dx:50});
  expect(engine.document.getNode("symbol").bbox.minX).toBe(20);
  const spacing=engine.tools.beginSpacing({x:100,y:0});spacing.update({direction:"right",distance:20});
  expect(spacing.selection.strokeIds.includes("symbol-left")).toBe(spacing.selection.strokeIds.includes("symbol-right"));
  spacing.cancel();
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

test("an attached rectangle or ellipse moves separate compiled and wet contents, nested containers and hidden ink exactly once", () => {
  for (const primitive of ["rectangle","ellipse"]) for (const legacy of [false,true]) {
    const engine=makeEngine(),ellipse={cx:100,cy:100,rx:100,ry:90,rotation:0};
    const points=primitive==="rectangle" ? [{x:0,y:0},{x:200,y:0},{x:200,y:200},{x:0,y:200},{x:0,y:0}]
      : Array.from({length:81},(_,i)=>({x:100+100*Math.cos(i*Math.PI/40),y:100+90*Math.sin(i*Math.PI/40)}));
    const frame={...createStroke(points,{id:"frame"}),primitive,barrier:true,...(primitive==="ellipse"?{ellipse,ellipseBase:ellipse}:{})};
    if(legacy) field(engine,"owner",[ink("owner",-200),frame]);
    else {
      field(engine,"owner",[ink("owner",-200)]);
      field(engine,"frame-node",[frame],{kind:"shape",primitive,barrier:true,ellipse:frame.ellipse});
      engine.tools.mergeFields(["owner","frame-node"]);
    }
    field(engine,"contents",[ink("inside",70,90),ink("outside",280,90)]);
    engine.document.addWetStroke(ink("wet",100,125));
    engine.document.addWetStroke({...ink("comment",110,60),comment:true});
    const nested={...createStroke([{x:60,y:60},{x:120,y:60},{x:120,y:120},{x:60,y:120},{x:60,y:60}],{id:"nested"}),primitive:"rectangle",barrier:true};
    engine.document.addWetStroke(nested);
    field(engine,"nested-content",[ink("nested-ink",80,80)]);
    engine.strokeInteractionFilter=stroke=>!stroke.comment;
    const session=engine.tools.beginTransform(["owner"],{deferred:true});
    expect(session.selection.strokeIds.sort()).toEqual(["owner","frame","inside","wet","comment","nested","nested-ink"].sort());
    // This external stroke will be inside the destination, but was not selected.
    session.update({dx:250,dy:30,scale:1.5}); expect(session.commit()).toBe(true);
    const stroke=id=>engine.getContentStrokes().find(item=>item.id===id);
    for(const [id,x,y] of [["frame",0,primitive==="ellipse"?10:0],["inside",70,90],["wet",100,125],["comment",110,60],["nested-ink",80,80]]) {
      expect(stroke(id).bbox.minX).toBeCloseTo(250+x*1.5,6);
      expect(stroke(id).bbox.minY).toBeCloseTo(30+y*1.5,6);
    }
    expect(stroke("outside").bbox.minX).toBe(280);
    engine.undo(); expect(stroke("inside").bbox.minX).toBe(70);expect(stroke("wet").bbox.minX).toBe(100);
    engine.redo();expect(stroke("wet").bbox.minX).toBe(400);
    const loaded=makeEngine();loaded.load(engine.serialize());
    expect(loaded.getContentStrokes().find(item=>item.id==="wet").bbox.minX).toBe(400);
  }
});

test('indexed selection agrees with exhaustive enclosure across rotated frames, projected ink and field splits',()=>{
  const {containsStroke}=require('../engine/tools/geometry');
  const {visualInk}=require('../engine/stroke-selection');
  for(const deferred of [false,true]) for(const split of [false,true]) {
    const e=makeEngine(), d=e.document;
    const ellipse={cx:500,cy:200,rx:140,ry:35,rotation:Math.PI/3};
    const xy=(x,y)=>({x:500+x*.5-y*Math.sin(ellipse.rotation),y:200+x*Math.sin(ellipse.rotation)+y*.5});
    const points=Array.from({length:65},(_,i)=>xy(140*Math.cos(i*Math.PI/32),35*Math.sin(i*Math.PI/32)));
    const loop={...createStroke(points,{id:'loop'}),primitive:'ellipse',ellipse,ellipseBase:ellipse,barrier:true};
    field(e,'frame',[loop],{kind:'shape',primitive:'ellipse',ellipse,barrier:true});
    const linked=ink('linked',1000,400);
    field(e,'attached',[linked]);e.tools.mergeFields(['frame','attached']);
    const inside=createStroke([xy(-135,0),xy(-120,2)],{id:'tip',originIds:['shared']});
    const outside={...ink('outside',-400),originIds:['shared']};
    field(e,'word',split?[inside,outside]:[inside]);
    if(!split)field(e,'other',[outside]);
    for(let i=0;i<40;i++){
      const x=(i%8-4)*36,y=(Math.floor(i/8)-2)*17;
      d.addWetStroke({...createStroke([xy(x,y),xy(x+5,y+2)],{id:`w${i}`}),sketch:i%9===0,comment:i%7===0});
    }
    d.addWetStroke({...ink('glyph',-300),primitive:'symbol',symbol:{paths:[[xy(2,3),xy(0,0)]]}});
    e.strokeInteractionFilter=s=>!s.comment;
    const selected=d.getNode('frame').strokes.concat(d.getContentStrokes().filter(s=>
      s.id!=='loop' && !s.sketch && containsStroke({primitive:'ellipse',ellipse},visualInk(s))));
    const expected=new Set(selected.map(s=>s.id));
    expect(expected.has('glyph')).toBe(true);expect(expected.has('outside')).toBe(false);
    const before=e.serialize();
    for(const commit of [false,true]) {
      const session=e.tools.beginTransform('frame',{deferred});
      expect(new Set(session.selection.strokeIds)).toEqual(expected);
      expect(session.selection.bbox).toEqual(bboxOfStrokes(selected.map(visualInk)));
      expect(session.partitioned).toBe(split);
      session.update({dx:6.125,dy:-3.75});
      if(deferred)expect(e.serialize()).toBe(before);
      if(!commit) {session.cancel();expect(e.serialize()).toBe(before);continue;}
      expect(session.commit()).toBe(true);
      expect(d.content.find('outside').points).toEqual(outside.points);
      expect(d.content.find('tip').points[0].x).toBe(inside.points[0].x+6.125);
      const after=e.serialize(),owners=[...d.grid.owners].map(([key,set])=>[key,[...set]]);
      expect(e.undo()).toBe('transform');expect(e.serialize()).toBe(before);
      expect(e.redo()).toBe('transform');expect(e.serialize()).toBe(after);
      d.rebuildIndexesAndGrid();expect(e.serialize()).toBe(after);
      expect([...d.grid.owners].map(([key,set])=>[key,[...set]])).toEqual(owners);
    }
  }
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
