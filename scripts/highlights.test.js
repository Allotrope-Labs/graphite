const {test,expect} = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const path = require("path");
const {GraphiteEngine} = require("../engine");
const {GraphiteDocument} = require("../engine/document");
const {createStroke,bboxOfStrokes} = require("../engine/geometry");
const {BackgroundEngine} = require("../engine/background");
const {packState} = require("../engine/background-state");
const {drain} = require("../engine/cooperative");
const geometry = require("../engine/highlight-geometry");
const {sourceIndex,resolveAnchor} = require("../engine/highlight-anchors");
const {HighlightRenderer,highlightPath,highlightsPath} = require("../src/highlights/renderer");
const {analyzeEraseGesture} = require("../engine/erase-gesture");

const engine = options => new GraphiteEngine({cellSize:16,smoothingCells:0,blockingMaxGapCells:0,arrowGestures:false,...options});
const line = (x,y,right) => [{x,y},{x:right,y}];
const ink = (id,x,y = 0,right = x+20) => ({...createStroke(line(x,y,right),{id,createdAt:1000}),preserveInk:true});
const field = (e,id,strokes,metadata = {}) => e.document.addNode({id,kind:"text",strokes,bbox:bboxOfStrokes(strokes),createdAt:1000,...metadata});
const allPolygons = mark => mark.fragments.flatMap(fragment => geometry.fragmentPolygons(mark,fragment));
const contains = (polygons,p) => polygons.some(polygon => geometry.containsPoint(p,polygon));
const sampleCoverage = (polygons,step = 1.25) => {
  const points = [], box = geometry.polygonsBounds(polygons);
  if (!box) return points;
  for (let y = Math.floor(box.minY)-1; y <= box.maxY+1; y += step) for (let x = Math.floor(box.minX)-1; x <= box.maxX+1; x += step)
    if (contains(polygons,{x,y})) points.push(`${x},${y}`);
  return points;
};
const interpolate = vertices => {
  const result = [];
  for (let i = 1; i < vertices.length; i++) {
    const a = vertices[i-1], b = vertices[i];
    for (let step = 0; step < 12; step++) result.push({x:a[0]+(b[0]-a[0])*step/12,y:a[1]+(b[1]-a[1])*step/12,t:result.length*4});
  }
  const [x,y] = vertices.at(-1); return result.concat({x,y,t:result.length*4});
};
const scrub = (x = 10,y = 0) => interpolate(Array.from({length:9},(_,i) => [x+(i%2 ? 30 : 0),y-3+i*.75]));

test("chisel sweep has the exact tap footprint, connects sparse samples and keeps one winding through reversals",() => {
  const nib = geometry.nibPolygon({x:1.25,y:-3.5});
  expect(geometry.signedArea(nib)).toBeCloseTo(72,10);
  expect(geometry.sweepPolygons([{x:1.25,y:-3.5}])[0]).toEqual(nib);
  const points = [{x:0,y:0},{x:120,y:0},{x:20,y:0},{x:80,y:40},{x:30,y:30}];
  const polygons = geometry.sweepPolygons(points);
  expect(polygons.every(polygon => geometry.signedArea(polygon)>0)).toBe(true);
  expect(contains(polygons,{x:60,y:0})).toBe(true);
  const point = geometry.nibPolygon({x:0,y:0})[0];
  expect(contains(polygons,point)).toBe(true);
  const reflected = geometry.sweepPolygons(points,geometry.HIGHLIGHT_NIB,[0,4],[-1,0,0,1,0,0]);
  expect(reflected.every(polygon => geometry.signedArea(polygon)>0)).toBe(true);
});

test("arbitrary ownership splits preserve pre-transform geometry and nonzero duplicate sweeps remain idempotent",() => {
  const e = engine();field(e,"left",[ink("left-source",10,0,45)]);field(e,"right",[ink("right-source",70,0,105)]);
  const points = [{x:-10.25,y:0},{x:120.75,y:0},{x:20,y:0},{x:110,y:0}];
  const mark = e.addHighlight(points), original = geometry.sweepPolygons(points);
  expect(mark.fragments.length).toBeGreaterThan(2);
  expect(sampleCoverage(allPolygons(mark))).toEqual(sampleCoverage(original));
  const one = geometry.compoundPath(original);
  expect(geometry.compoundPath(Array.from({length:100},()=>original).flat())).toBe(one);
  const duplicate = e.addHighlight(points);
  expect(highlightsPath([mark,duplicate])).toBe(highlightsPath([mark]));
  expect(mark.fragments.some(fragment => fragment.anchor?.strokeIds.includes("left-source"))).toBe(true);
  expect(mark.fragments.some(fragment => fragment.anchor?.strokeIds.includes("right-source"))).toBe(true);
});

test("move breaks never paint phantom bridges and single-point marks are selectable by their real rotated nib",() => {
  const e = engine(), mark = e.addHighlight([{x:0,y:0},{x:100,y:100,move:true},{x:120,y:100}]);
  const polygons = allPolygons(mark);
  expect(contains(polygons,{x:50,y:50})).toBe(false);
  expect(contains(polygons,{x:0,y:0})).toBe(true);
  const tap = e.addHighlight([{x:300,y:300}]);
  expect(e.highlights.at({x:300,y:307}).map(target=>target.id)).toContain(tap.id);
  expect(e.highlights.at({x:307,y:300}).map(target=>target.id)).not.toContain(tap.id);
});

test("pen-lift footprints keep their original stable owners without leaving a free duplicate behind",() => {
  const e=engine();field(e,"left",[ink("left-source",0,0,40)]);field(e,"right",[ink("right-source",200,100,240)]);
  const mark=e.addHighlight([{x:20,y:0},{x:220,y:100,move:true}]);
  expect(mark.fragments).toHaveLength(2);
  expect(mark.fragments[0].anchor?.strokeIds).toContain("left-source");
  expect(mark.fragments[1].anchor?.strokeIds).toContain("right-source");
  e.tools.transformFields(["left"],{dx:50});
  const polygons=allPolygons(e.highlights.get(mark.id));
  expect(contains(polygons,{x:20,y:0})).toBe(false);expect(contains(polygons,{x:70,y:0})).toBe(true);
  expect(contains(polygons,{x:220,y:100})).toBe(true);expect(contains(polygons,{x:120,y:50})).toBe(false);
});

test("highlight addition never admits ordinary ink, touches recognition or mutates the pointerdown snapshot",() => {
  const e = engine({scratchErase:true,symbols:{enabled:true}}), snapshot = geometry.highlightSnapshot();
  e.addStroke = () => {throw Error("ordinary addStroke called");};
  const mark = e.addHighlight([{x:0,y:0,t:1},{x:100,y:0,t:9}],{snapshot});
  expect(mark.nib).toEqual({width:18,height:4,angle:75});
  expect(Object.isFrozen(snapshot)).toBe(true);expect(Object.isFrozen(mark.points[0])).toBe(true);
  expect(e.getContentStrokes()).toEqual([]);expect(e.document.grid.cells.size).toBe(0);
  expect(e.recentGestureStrokes).toEqual([]);expect(e.symbolSuggestions).toEqual([]);
  expect(e.compileWetStrokes()).toBeNull();expect(e.hasContent()).toBe(true);
  expect(e.setCanvas({mode:"a4-grid"})).toBe(false);
});

test("v6 highlight-only save/load and cooperative serialization preserve all source data and immutable history",() => {
  const e = engine(), mark = e.addHighlight(line(20,30,200),{id:"mark",createdAt:123});
  const saved = e.serialize(), data = JSON.parse(saved);
  expect(data.version).toBe(6);expect(data.highlightLayer).toEqual({version:1,color:"#5b8def",opacity:.25});
  expect(data.highlights[0]).toEqual(mark);expect(data.highlights[0].d).toBeUndefined();
  expect(e.document.captureHistoryState().highlights[0]).toBe(mark);
  expect(drain(e.document.serializeSteps())).toBe(saved);
  expect(e.undo()).toBe("highlight");expect(e.getHighlights()).toEqual([]);
  expect(e.redo()).toBe("highlight");expect(e.getHighlights()[0]).toEqual(mark);
  const loaded = engine();loaded.load(saved);
  expect(loaded.getHighlights()).toEqual([mark]);expect(Object.isFrozen(loaded.getHighlights()[0].fragments)).toBe(true);
  expect(loaded.getContentStrokes()).toEqual([]);
  const bad = JSON.parse(saved);bad.highlights[0].fragments[0].transform[0] = 0;bad.highlights[0].fragments[0].transform[3] = 0;
  expect(()=>loaded.load(JSON.stringify(bad))).toThrow("Повреждена подсветка");
  expect(loaded.getHighlights()).toEqual([mark]);
  expect(GraphiteDocument.fromJSON('{"format":"graphite","version":4,"wetStrokes":[],"nodes":[]}').highlights).toEqual([]);
});

test("cooperative serializer yields through dense highlights and ordinary dynamics with byte-identical JSON",() => {
  const e = engine(), points = Array.from({length:1800},(_,i)=>({x:i*.5,y:Math.sin(i/20),t:i}));
  e.addHighlight(points);
  e.document.addWetStroke({...ink("dense",0),points,bbox:geometry.polygonsBounds([points]),
    ink:{version:1,penType:"handwriting",width:2,color:null},
    inkDynamics:{version:1,profile:"handwriting-v1",source:"pressure",factors:points.map(()=>.4)}});
  const steps = e.document.serializeSteps();let yields = 0, result;
  do { result = steps.next();if (!result.done) yields++; } while (!result.done);
  expect(yields).toBeGreaterThan(15);expect(result.value).toBe(e.serialize());
});

test("stable leaf anchors survive compilation, recognition many-to-one and restoration without node IDs",() => {
  const e = engine(), a = ink("source-a",10), b = ink("source-b",70);
  e.document.addWetStroke(a);e.document.addWetStroke(b);
  const mark = e.addHighlight(line(5,0,100));
  const addresses = mark.fragments.filter(fragment=>fragment.anchor).map(fragment=>fragment.anchor.strokeIds);
  expect(addresses.flat()).toContain("source-a");expect(addresses.flat()).toContain("source-b");
  e.compileWetStrokes();expect(e.getHighlights()[0]).toEqual(mark);
  const node = e.getNodes()[0], combined = {...a,id:"canonical",originIds:[a.id,b.id],originalStrokes:[a,b],points:line(10,0,90),bbox:{minX:10,minY:0,maxX:90,maxY:0}};
  e.document.nodes = [{...node,id:"new-node",strokes:[combined],bbox:combined.bbox}];e.document.rebuildIndexesAndGrid();
  e.highlights.reconcile();expect(e.getHighlights()[0]).toEqual(mark);
  const index = sourceIndex(e.document);
  for (const fragment of mark.fragments.filter(fragment=>fragment.anchor)) expect(resolveAnchor(fragment,index).some(owner=>owner.stroke.id==="canonical")).toBe(true);
  e.restoreAutomaticInk();expect(e.getHighlights()[0]).toEqual(mark);
  expect(JSON.stringify(e.getHighlights())).not.toContain("new-node");
});

test("replaying multiple pending strokes reconciles anchors only after every source is restored",() => {
  const e=engine({deferPrimitives:true});
  e.addStroke(line(10,0,60),{id:"pending-a",createdAt:1000,startedAt:1000,deferRecognition:true});
  e.addStroke(line(210,0,260),{id:"pending-b",createdAt:10000,startedAt:10000,deferRecognition:true});
  expect(e.getWetStrokes().every(stroke=>stroke.pendingPrimitive)).toBe(true);
  const mark=e.addHighlight(line(0,0,280)),path=highlightPath(mark);
  expect(mark.fragments.some(fragment=>fragment.anchor?.strokeIds.includes("pending-b"))).toBe(true);
  expect(e.resolvePendingPrimitives()).toBe(2);
  expect(e.highlights.get(mark.id)).toEqual(mark);expect(highlightPath(e.highlights.get(mark.id))).toBe(path);
  e.compileWetStrokes();expect(e.highlights.get(mark.id)).toEqual(mark);
  expect(e.undo()).toBe("compile");expect(e.highlights.get(mark.id)).toEqual(mark);
  expect(e.redo()).toBe("compile");expect(e.highlights.get(mark.id)).toEqual(mark);
});

test("field and partial transforms freeze ownership, move each fragment once, scale the entire footprint and undo atomically",() => {
  const e = engine();field(e,"word",[ink("left",10),ink("right",80)]);
  const mark = e.addHighlight(line(0,0,120)), before = e.serialize(), count = e.history.undoCount;
  const selection = {nodeIds:["word"],strokeIds:["right"],bbox:{minX:80,minY:0,maxX:100,maxY:0}};
  const session = e.tools.beginTransform([],{selection,deferred:true});
  session.update({scale:2,dx:30,dy:40,origin:{x:50,y:0}});
  expect(e.serialize()).toBe(before);expect(session.highlightFragmentIds.size).toBeGreaterThan(0);
  const preview = highlightsPath(e.getHighlights(),{moving:session,document:e.document});
  expect(session.commit()).toBe(true);expect(e.history.undoCount).toBe(count+1);
  const changed = e.getHighlights()[0];expect(highlightsPath([changed])).toBe(preview);
  for (const fragment of changed.fragments) {
    const original = mark.fragments.find(item=>item.id===fragment.id), isRight = fragment.anchor?.strokeIds.includes("right");
    expect(fragment.transform).toEqual(isRight ? [2,0,0,2,-20,40] : original.transform);
    if (isRight) {
      const old = geometry.polygonsBounds(geometry.fragmentPolygons(mark,original)), next = geometry.polygonsBounds(geometry.fragmentPolygons(changed,fragment));
      expect(next.maxY-next.minY).toBeCloseTo((old.maxY-old.minY)*2,10);
    }
  }
  const after = e.serialize();expect(e.undo()).toBe("transform");expect(JSON.parse(e.serialize())).toEqual(JSON.parse(before));
  expect(e.redo()).toBe("transform");expect(JSON.parse(e.serialize())).toEqual(JSON.parse(after));
});

test("mark-only transforms have no node/stroke membership and cancellation/zero motion produce no Undo",() => {
  const e = engine(), mark = e.addHighlight(line(10,20,100)), before = e.serialize(), count = e.history.undoCount;
  for (const finish of ["cancel","zero"]) {
    const session = e.tools.beginTargetTransform({kind:"highlight",id:mark.id},{deferred:true});
    expect(session.selection.strokeIds).toEqual([]);expect(session.nodeIds).toEqual([]);
    session.update({scale:2,dx:20});
    if (finish === "cancel") session.cancel(); else {session.update({});expect(session.commit()).toBe(false);}
    expect(e.serialize()).toBe(before);expect(e.history.undoCount).toBe(count);
  }
  const session = e.highlights.beginTransform(mark.id,{deferred:true});session.update({scale:3,dx:15,dy:30});
  const preview = highlightsPath([mark],{moving:session});expect(session.commit()).toBe(true);
  expect(highlightsPath(e.getHighlights())).toBe(preview);expect(e.getContentStrokes()).toEqual([]);
  expect(e.undo()).toBe("highlight-transform");expect(JSON.parse(e.serialize())).toEqual(JSON.parse(before));
});

test("deferred mark and field transforms reject intervening style history without reverting the edit",() => {
  for (const kind of ["highlight","field"]) {
    const e=engine();field(e,"word",[ink("source",0,0,100)]);const mark=e.addHighlight(line(0,0,100));
    const session=e.tools.beginTargetTransform({kind,id:kind==="highlight" ? mark.id : "word"},{deferred:true});
    session.update({scale:2,dx:25});expect(e.setStrokeColor(["source"],"#124578")).toBe(true);
    const count=e.history.undoCount,expected=e.serialize();
    expect(session.commit()).toBe(false);expect(e.history.undoCount).toBe(count);expect(e.serialize()).toBe(expected);
    expect(e.undo()).toBe("text-color");expect(e.highlights.get(mark.id)).toEqual(mark);
  }
});

test("free marks never attach to later ink; deleting an owner preserves location and permanently orphans fragments",() => {
  const e = engine(), free = e.addHighlight(line(0,0,100));field(e,"later",[ink("later",0,0,100)]);
  e.highlights.reconcile();expect(e.getHighlights()[0]).toBe(free);
  const attached = e.addHighlight(line(0,0,100)), original = highlightPath(attached);
  expect(attached.fragments.some(fragment=>fragment.anchor)).toBe(true);
  e.document.removeStrokes(["later"]);
  const orphan = e.highlights.get(attached.id);expect(orphan.fragments.every(fragment=>!fragment.anchor)).toBe(true);
  expect(highlightPath(orphan)).toBe(original);
  field(e,"replacement",[ink("later",0,0,100)]);e.highlights.reconcile();
  expect(e.highlights.get(attached.id)).toBe(orphan);
  e.tools.transformFields(["replacement"],{dx:200});expect(highlightPath(e.highlights.get(attached.id))).toBe(original);
});

test("spacing side selection ignores highlights while attached fragments follow and extend A4 visual bounds",() => {
  const e = engine();e.setCanvas({mode:"a4-grid",widthCells:20});
  field(e,"left",[ink("left",30,30,50)]);field(e,"right",[ink("right",210,30,230)]);
  e.addHighlight(line(-1000,100,1000));
  const mark = e.addHighlight(line(205,30,310));
  const session = e.tools.beginSpacing({x:100,y:0},{widthFor:()=>0});session.update({direction:"right",distance:1000});
  expect(session.selection.strokeIds).toEqual(["right"]);
  const moving = [...session.highlightFragmentIds];expect(moving.length).toBeGreaterThan(0);
  const expectedMax = Math.max(...mark.fragments.filter(fragment=>moving.includes(fragment.id)).map(fragment=>geometry.polygonsBounds(geometry.fragmentPolygons(mark,fragment)).maxX),230);
  expect(session.transform.dx).toBeCloseTo(320-expectedMax,8);
  expect(session.commit()).toBe(true);
  const moved = e.highlights.get(mark.id);
  expect(moved.fragments.some(fragment=>fragment.transform[4]>0)).toBe(true);
  expect(e.getHighlights()[0].fragments.every(fragment=>fragment.transform[4]===0)).toBe(true);
});

test("reserves relocate placements, carry fragments through transforms and restore, and deleted marks never resurrect",() => {
  const e = engine();
  const frame = createStroke([{x:0,y:0},{x:180,y:0},{x:180,y:120},{x:0,y:120},{x:0,y:0}],{id:"frame"});frame.primitive="rectangle";frame.barrier=true;
  field(e,"frame-node",[frame],{primitive:"rectangle",kind:"shape"});field(e,"inside",[ink("inside",30,40,130)]);
  const mark = e.addHighlight(line(30,40,130)), original = highlightPath(mark), reserve = e.reserves.archive(e.reserves.analyze("frame"));
  expect(reserve).toBeTruthy();const archived = e.highlights.get(mark.id);
  expect(archived.fragments.every(fragment=>fragment.placement.kind==="reserve")).toBe(true);
  expect(e.highlights.bounds(mark.id)).toBeNull();expect(highlightPath(archived,{reserveId:reserve.id})).toBe(original);
  expect(e.tools.transformFields(["frame-node"],{scale:2,dx:10,dy:20})).toBe(true);
  expect(e.highlights.get(mark.id).fragments.every(fragment=>fragment.transform[0]===2 && fragment.transform[4]===10)).toBe(true);
  const loaded = engine();loaded.load(e.serialize());expect(loaded.highlights.get(mark.id)).toEqual(e.highlights.get(mark.id));
  const preview = loaded.reserves.preview(reserve.id,{mode:"beside",gap:16});
  expect(preview.highlights).toHaveLength(1);expect(loaded.reserves.restore(reserve.id,{mode:"beside",gap:16})).toBe(true);
  expect(loaded.highlights.get(mark.id).fragments.every(fragment=>fragment.placement.kind==="active")).toBe(true);
  const restored = loaded.highlights.get(mark.id), expectedDx = 10+preview.transform.dx;
  expect(restored.fragments.every(fragment=>fragment.transform[4]===expectedDx)).toBe(true);
  expect(loaded.undo()).toBe("content-reserve-restore");expect(loaded.highlights.get(mark.id).fragments[0].placement.kind).toBe("reserve");
  expect(loaded.deleteHighlight(mark.id)).toBe(true);expect(loaded.reserves.restore(reserve.id)).toBe(true);expect(loaded.getHighlights()).toEqual([]);
});

test("worker packets omit highlight geometry and stale results preserve local highlight edits and history",async () => {
  const e = engine();e.document.addWetStroke(ink("ink",0));const mark = e.addHighlight(line(0,0,100));
  const state = {...e.document.captureState(),canvas:e.document.canvas}, packed = packState(state);
  expect(packed.highlights).toBeUndefined();expect(packed.highlightLayer).toBeUndefined();
  const worker = new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try {
    const result = await worker.run("compile",e.options,state);
    const move = e.highlights.beginTransform(mark.id);move.update({dx:20});move.commit();
    const added = e.addHighlight(line(200,100,300)), expected = JSON.parse(JSON.stringify(e.getHighlights()));
    e.applyBackgroundResult(result,"compile");expect(e.getHighlights()).toEqual(expected);
    e.undo();expect(e.getHighlights()).toEqual(expected);e.redo();expect(e.getHighlights()).toEqual(expected);
    e.deleteHighlight(added.id);e.applyBackgroundResult(result,"compile");expect(e.highlights.get(added.id)).toBeNull();
  } finally {worker.close();}
});

test("marker-only scratches activate live and delete the whole mark atomically at pen-up",() => {
  const e = engine({scratchErase:true}), mark = e.addHighlight(line(0,0,120)), points = scrub(), state = {active:false};
  expect(analyzeEraseGesture(points)).not.toBeNull();
  const ordinary = ink("long-ink",-300,40,400);e.document.addWetStroke(ordinary);
  expect(e.previewEraseTargets(points,state).highlightIds).toEqual([mark.id]);expect(state.active).toBe(true);
  expect(e.getHighlights()).toEqual([mark]);
  const targets = e.previewEraseTargets(points,state);
  expect(targets.strokeIds).toEqual([]);expect(targets.highlightIds).toEqual([mark.id]);
  expect(e.previewErase(points,state)).toEqual([]);
  const count = e.history.undoCount, result = e.addStroke(points,{eraseState:state});
  expect(result.erasedHighlightIds).toEqual([mark.id]);expect(result.erasedStrokeIds).toEqual([]);
  expect(e.getHighlights()).toEqual([]);expect(e.getContentStrokes()).toEqual([ordinary]);expect(e.history.undoCount).toBe(count+1);
  expect(e.undo()).toBe("erase");expect(e.highlights.get(mark.id)).toEqual(mark);expect(e.redo()).toBe("erase");expect(e.getHighlights()).toEqual([]);
});

test("one scratch removes a briefly touched long ink stroke and the entire intersecting mark in one Undo",() => {
  const e = engine({scratchErase:true}), target = e.addStroke(line(-1000,0,1000),{preserveInk:true});
  const mark = e.addHighlight(line(0,0,350)), scratch = interpolate([[0,-18],[12,18],[24,-18],[36,18],[48,-18],[60,18],[72,-18],[84,18],[96,-18]]);
  const state = {active:false}, preview = e.previewErase(scratch,state);
  expect(preview.map(stroke=>stroke.id)).toEqual([target.id]);
  const result = e.previewEraseTargets(scratch,state);expect(result.strokeIds).toEqual([target.id]);expect(result.highlightIds).toEqual([mark.id]);
  const count = e.history.undoCount;expect(e.addStroke(scratch,{eraseState:state}).gesture).toBe("erase");
  expect(e.history.undoCount).toBe(count+1);expect(e.getHighlights()).toEqual([]);expect(e.getContentStrokes()).toEqual([]);
  expect(e.undo()).toBe("erase");expect(e.getHighlights()).toEqual([mark]);expect(e.getContentStrokes()[0].id).toBe(target.id);
});

test("lasso selects enclosed marker footprints and ink together, with fragment protection and one Undo",() => {
  const e=engine({scratchErase:true}),target=e.addStroke(line(170,80,190),{preserveInk:true});
  const mark=e.addHighlight(line(175,100,200)),outside=e.addHighlight(line(350,100,380));
  const scratch=interpolate([[0,-18],[12,18],[24,-18],[36,18],[48,-18],[60,18],[72,-18],[84,18],[96,-18]]);
  const points=scratch.concat(interpolate([[96,-18],[120,0],[260,0],[260,160],[120,160],[120,15]]).slice(1));
  const before=e.serialize(),count=e.history.undoCount;
  e.highlightInteractionFilter=()=>false;expect(e.previewEraseTargets(points).highlightIds).toEqual([]);
  e.highlightInteractionFilter=()=>true;e.highlightEraseFilter=()=>false;expect(e.previewEraseTargets(points).highlightIds).toEqual([]);
  e.highlightEraseFilter=()=>true;e.highlightVisibilityFilter=()=>false;expect(e.previewEraseTargets(points).highlightIds).toEqual([]);
  e.highlightVisibilityFilter=()=>true;
  expect(e.previewEraseTargets(points)).toMatchObject({strokeIds:[target.id],highlightIds:[mark.id]});
  expect(e.serialize()).toBe(before);
  expect(e.addStroke(points)).toMatchObject({erasedStrokeIds:[target.id],erasedHighlightIds:[mark.id]});
  expect(e.getHighlights().map(m=>m.id)).toEqual([outside.id]);expect(e.history.undoCount).toBe(count+1);
  expect(e.undo()).toBe("erase");expect(JSON.parse(e.serialize())).toEqual(JSON.parse(before));expect(e.redo()).toBe("erase");
});

test("lasso containment uses transformed marker footprints rather than original points",() => {
  const e=engine({scratchErase:true}),inside=e.addHighlight(line(-100,-200,-70)),outside=e.addHighlight(line(170,80,200));
  const {transformHighlights}=require("../engine/highlights");
  e.document.highlights=transformHighlights(e.getHighlights(),inside.fragments.map(f=>f.id),{dx:280,dy:280});
  e.document.highlights=transformHighlights(e.getHighlights(),outside.fragments.map(f=>f.id),{dx:500,dy:500});
  e.document.highlightRevision++;
  const points=interpolate([[0,-18],[12,18],[24,-18],[36,18],[48,-18],[60,18],[72,-18],[84,18],[96,-18],
    [120,0],[260,0],[260,160],[120,160],[120,15]]);
  expect(e.previewEraseTargets(points).highlightIds).toEqual([inside.id]);
});

test("words, connected m/w, waves, formulas, underlines and ambiguous sharp zigzags over a marker remain writing",() => {
  const examples = [
    interpolate([[0,4],[10,-6],[20,4],[30,-6],[40,4],[50,-6],[60,4],[70,-6],[80,4]]),
    interpolate([[0,-6],[10,4],[20,-6],[30,4],[40,-6],[50,4],[60,-6],[70,4],[80,-6]]),
    interpolate([[0,0],[8,-6],[8,4],[16,-6],[16,4],[24,-6],[24,4],[34,0],[40,4],[48,-6],[48,4],[56,-6],[56,4],[70,0]]),
    Array.from({length:321},(_,i)=>({x:i/2,y:5*Math.sin(i*Math.PI/20),t:i*4})),
    interpolate([[0,0],[10,-4],[20,0],[30,-4],[40,0],[50,-4],[60,0],[70,-4],[80,0],[90,-4],[100,0]]),
    interpolate([[0,0],[110,0]]),
    interpolate([[0,-2],[20,2],[40,-2],[60,2],[80,-2],[100,2],[120,-2]]),
    interpolate([[0,-4],[20,-4],[20,4],[40,4],[40,-4],[60,-4],[60,4],[80,4],[80,-4],[100,-4]])
  ];
  for (const [i,points] of examples.entries()) {
    const e = engine({scratchErase:true}), mark = e.addHighlight(line(-10,0,180));
    expect(e.previewEraseTargets(points,{active:false}).highlightIds,`negative ${i}`).toEqual([]);
    const result = e.addStroke(points,{preserveInk:true});expect(result.gesture,`negative ${i}`).toBeUndefined();
    expect(e.highlights.get(mark.id),`negative ${i}`).toBe(mark);expect(e.getContentStrokes()).toHaveLength(1);
  }
});

test("marker scratch hit testing uses footprint rather than hull, and visibility/protection filters all fragments",() => {
  const e = engine({scratchErase:true}), mark = e.addHighlight([{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100}]);
  expect(e.previewEraseTargets(scrub(25,50)).highlightIds).toEqual([]);
  expect(e.previewEraseTargets(scrub()).highlightIds).toEqual([mark.id]);
  e.highlightEraseFilter = () => false;
  expect(e.previewEraseTargets(scrub()).highlightIds).toEqual([]);
  e.configure({scratchErase:false});expect(e.previewEraseTargets(scrub()).highlightIds).toEqual([]);
});

test("marker erasing is orientation/sample-density stable and stays latched through a continuation",() => {
  for (const radians of [0,.4,Math.PI/2,2.3]) {
    const rotate = points => points.map(point=>({...point,x:300+point.x*Math.cos(radians)-point.y*Math.sin(radians),
      y:200+point.x*Math.sin(radians)+point.y*Math.cos(radians)}));
    const e=engine({scratchErase:true}),mark=e.addHighlight(rotate(line(0,0,100))),scratch=rotate(scrub());
    expect(e.previewEraseTargets(scratch).highlightIds).toEqual([mark.id]);
    const samples=scratch.filter((point,i)=>i%3===0||i===scratch.length-1);
    expect(e.previewEraseTargets(samples).highlightIds).toEqual([mark.id]);
    const continuation=scratch.concat(rotate(interpolate([[10,3],[160,0],[170,-5],[180,5],[190,-5],[220,5]])).slice(1));
    expect(e.previewEraseTargets(continuation,{active:false}).highlightIds).toEqual([mark.id]);
  }
});

test("highlights inside empty containers attach to their stable sources and shared ownership applies one matrix only",() => {
  const e=engine(),frame=createStroke([{x:0,y:0},{x:140,y:0},{x:140,y:100},{x:0,y:100},{x:0,y:0}],{id:"frame"});
  frame.primitive="rectangle";frame.barrier=true;field(e,"frame-node",[frame],{primitive:"rectangle",kind:"shape"});
  const mark=e.addHighlight(line(30,40,100));expect(mark.fragments.every(fragment=>fragment.anchor?.strokeIds.includes("frame"))).toBe(true);
  expect(e.tools.transformFields(["frame-node"],{scale:2,dx:15})).toBe(true);
  expect(e.highlights.get(mark.id).fragments.every(fragment=>JSON.stringify(fragment.transform)===JSON.stringify([2,0,0,2,15,0]))).toBe(true);
});

test("cancelled or stale cooperative highlight additions never publish partial marks or history",async () => {
  const {cooperate,Cancelled}=require("../engine/cooperative");
  const e=engine();field(e,"field",[ink("source",0,0,100)]);
  const points=Array.from({length:1000},(_,i)=>({x:i/10,y:0,t:i})),count=e.history.undoCount;
  const task=e.addHighlightSteps(points),first=task.next();expect(first.done).toBe(false);task.return();
  expect(e.getHighlights()).toEqual([]);expect(e.history.undoCount).toBe(count);
  const stale=e.addHighlightSteps(points);expect(stale.next().done).toBe(false);e.addHighlight(line(200,100,300));
  expect(drain(stale)).toBeNull();expect(e.getHighlights()).toHaveLength(1);expect(e.history.undoCount).toBe(count+1);
  await expect(cooperate(e.addHighlightSteps(points),{cancelled:()=>true})).rejects.toBeInstanceOf(Cancelled);
  expect(e.getHighlights()).toHaveLength(1);
});

test("highlight-only cooperative additions yield and cancel without publishing or overwriting a changed model",async () => {
  const {cooperate,Cancelled}=require("../engine/cooperative"),e=engine();
  const points=Array.from({length:4096},(_,i)=>({x:i/8,y:Math.sin(i/40),t:i}));
  const before=e.serialize(),task=e.addHighlightSteps(points);
  expect(task.next().done).toBe(false);expect(e.serialize()).toBe(before);task.return();
  expect(e.getHighlights()).toEqual([]);expect(e.history.undoCount).toBe(0);
  let cancelled=false,yields=0;
  await expect(cooperate(e.addHighlightSteps(points),{budgetMs:0,cancelled:()=>cancelled,
    yieldTask:async()=>{yields++;cancelled=true;}})).rejects.toBeInstanceOf(Cancelled);
  expect(yields).toBe(1);expect(e.serialize()).toBe(before);expect(e.history.undoCount).toBe(0);
  const stale=e.addHighlightSteps(points);expect(stale.next().done).toBe(false);
  const mark=e.addHighlight([{x:800,y:50}]);expect(drain(stale)).toBeNull();expect(e.getHighlights()).toEqual([mark]);
  const loaded=e.addHighlightSteps(points);expect(loaded.next().done).toBe(false);e.load(before);
  expect(drain(loaded)).toBeNull();expect(e.getHighlights()).toEqual([]);
});

test("visibility, interaction and erase fragment filters intersect rather than bypassing one another",() => {
  const e=engine({scratchErase:true}),mark=e.addHighlight(line(0,0,120));
  e.highlightVisibilityFilter=()=>false;e.highlightInteractionFilter=()=>true;e.highlightEraseFilter=()=>true;
  expect(e.highlights.bounds(mark.id)).toBeNull();expect(e.highlights.at({x:20,y:0})).toEqual([]);
  expect(e.highlights.polygons(mark,{isFragmentVisible:()=>true})).toEqual([]);
  expect(e.previewEraseTargets(scrub()).highlightIds).toEqual([]);
  e.highlightVisibilityFilter=()=>true;e.highlightInteractionFilter=()=>false;
  expect(e.highlights.bounds(mark.id)).not.toBeNull();expect(e.highlights.at({x:20,y:0})).toEqual([]);
  expect(e.previewEraseTargets(scrub()).highlightIds).toEqual([]);
  e.highlightInteractionFilter=()=>true;e.highlightEraseFilter=()=>false;
  expect(e.highlights.at({x:20,y:0})).toEqual([{kind:"highlight",id:mark.id}]);
  expect(e.previewEraseTargets(scrub()).highlightIds).toEqual([]);
  e.highlightEraseFilter=()=>true;expect(e.previewEraseTargets(scrub()).highlightIds).toEqual([mark.id]);
});

test("direct root transforms reject protected fragments at admission and commit without changing owner transport",() => {
  const e=engine();field(e,"word",[ink("source",0,0,100)]);const mark=e.addHighlight(line(0,0,180));
  const protectedFragment=mark.fragments.find(fragment=>fragment.anchor),before=e.serialize(),count=e.history.undoCount;
  e.highlightInteractionFilter=fragment=>fragment.id!==protectedFragment.id;
  expect(e.highlights.at({x:175,y:0})).toEqual([{kind:"highlight",id:mark.id}]);
  expect(e.tools.candidatesAt({x:175,y:0})).toEqual([]);
  expect(()=>e.highlights.beginTransform(mark.id,{deferred:true})).toThrow("защищена");
  expect(e.serialize()).toBe(before);expect(e.history.undoCount).toBe(count);
  e.highlightInteractionFilter=()=>true;const session=e.highlights.beginTransform(mark.id,{deferred:true});session.update({dx:25});
  e.highlightInteractionFilter=()=>false;expect(session.commit()).toBe(false);expect(e.serialize()).toBe(before);
  expect(e.tools.transformFields(["word"],{dx:30})).toBe(true);
  expect(e.highlights.get(mark.id).fragments.find(fragment=>fragment.id===protectedFragment.id).transform[4]).toBe(30);
});

test("cooperative additions reject stale metadata/history even when source geometry is unchanged",() => {
  const e=engine();field(e,"word",[ink("source",0,0,100)]);
  const points=Array.from({length:1000},(_,i)=>({x:i/10,y:0,t:i})),task=e.addHighlightSteps(points);
  expect(task.next().done).toBe(false);expect(e.setStrokeColor(["source"],"#124578")).toBe(true);
  const count=e.history.undoCount;expect(drain(task)).toBeNull();expect(e.getHighlights()).toEqual([]);
  expect(e.history.undoCount).toBe(count);expect(e.undo()).toBe("text-color");
});

class FakeElement {
  constructor(tag,doc) {this.tagName=tag;this.ownerDocument=doc;this.children=[];this.attributes={};this.listeners={};this.style={setProperty:(key,value)=>{this.style[key]=value;}};}
  get firstChild() {return this.children[0] || null;}
  setAttribute(key,value) {this.attributes[key]=String(value);}
  getAttribute(key) {return this.attributes[key] ?? null;}
  removeAttribute(key) {delete this.attributes[key];}
  appendChild(element) {element.remove();element.parentNode=this;this.children.push(element);return element;}
  insertBefore(element,before) {element.remove();element.parentNode=this;const index=this.children.indexOf(before);this.children.splice(index<0?this.children.length:index,0,element);return element;}
  removeChild(element) {element.remove();return element;}
  addEventListener(type,listener) {(this.listeners[type] ||= []).push(listener);}
  emit(type,event) {for(const listener of this.listeners[type] || [])listener(event);}
  setPointerCapture(id) {this.captured=id;}
  remove() {if(this.parentNode)this.parentNode.children.splice(this.parentNode.children.indexOf(this),1);this.parentNode=null;}
}

test("renderer composes saved, live and moving marks in one nonzero fill below ink and supports visibility callbacks",() => {
  const e = engine(), doc = {createElementNS:(ns,tag)=>new FakeElement(tag,doc)}, svg = new FakeElement("svg",doc), nodeGroup = new FakeElement("g",doc);
  svg.appendChild(nodeGroup);const mark = e.addHighlight(line(0,0,100)), view = {engine:e,svg,nodeGroup};
  const renderer = new HighlightRenderer(view);view.highlightRenderer=renderer;
  expect(svg.children[0]).toBe(renderer.group);expect(renderer.group.children).toHaveLength(1);
  const base = renderer.sync();expect(renderer.path.attributes["fill-rule"]).toBe("nonzero");expect(renderer.path.attributes.opacity).toBe("0.25");
  expect(renderer.path.attributes.fill).toBe("#5b8def");expect(renderer.path.attributes.stroke).toBe("none");
  const points = line(0,0,100);renderer.sync({live:{points,snapshot:geometry.highlightSnapshot()}});
  const duplicate = renderer.d;expect(duplicate).toBe(base);expect(sampleCoverage(allPolygons(mark))).toEqual(sampleCoverage(geometry.sweepPolygons(points)));
  renderer.sync();expect(renderer.d).toBe(base);
  const moving = e.highlights.beginTransform(mark.id,{deferred:true});moving.update({scale:2,dx:5});
  const preview = renderer.sync({moving});expect(preview).not.toBe(base);moving.commit();expect(renderer.sync()).toBe(preview);
  expect(renderer.sync({isFragmentVisible:()=>false})).toBe("");expect(renderer.path).toBe(renderer.group.children[0]);
  renderer.destroy();expect(svg.children).toEqual([nodeGroup]);expect(duplicate.length).toBeGreaterThan(0);
});

test("ownership splitting leaves live and settled paths exactly identical until transforms diverge",() => {
  const e=engine();field(e,"word",[ink("first",10,0,40),ink("last",75,0,100)]);
  const points=line(-10,0,120),mark=e.addHighlight(points);expect(mark.fragments.length).toBeGreaterThan(2);
  expect(highlightPath(mark)).toBe(geometry.compoundPath(geometry.sweepPolygons(points)));
  const doc={createElementNS:(ns,tag)=>new FakeElement(tag,doc)},svg=new FakeElement("svg",doc),group=new FakeElement("g",doc);
  const view={engine:e,svg,highlightGroup:group},renderer=new HighlightRenderer(view);
  const saved=renderer.sync();expect(renderer.sync({live:{points}})).toBe(saved);
  const settled=renderer.settled;points.push({x:125,y:2});renderer.sync({live:{points}});expect(renderer.settled).toBe(settled);
  renderer.destroy();
});

test("incremental pen-lift live geometry removes obsolete tap edges and exactly matches settled coverage",() => {
  const e=engine(),doc={createElementNS:(ns,tag)=>new FakeElement(tag,doc)},renderer=new HighlightRenderer({engine:e,svg:new FakeElement("svg",doc)});
  const points=[],input=[{x:35.125,y:40.375},{x:204.625,y:128.125,move:true},{x:225.125,y:128.125},
    {x:125.375,y:80.125,move:true},{x:65.375,y:110.125,move:true}];
  for(const point of input){points.push(point);expect(renderer.sync({live:{points}})).toBe(geometry.compoundPath(geometry.sweepPolygons(points)));}
  const live=renderer.d,mark=e.addHighlight(points);expect(renderer.sync()).toBe(live);expect(highlightPath(mark)).toBe(live);renderer.destroy();
});

test("renderer follows changed document roots, visibility state and closed/stale transform previews",() => {
  const e=engine(),mark=e.addHighlight(line(0,0,120)),doc={createElementNS:(ns,tag)=>new FakeElement(tag,doc)};
  const renderer=new HighlightRenderer({engine:e,svg:new FakeElement("svg",doc)}),base=renderer.sync();
  const moving=e.highlights.beginTransform(mark.id,{deferred:true});moving.update({dx:30});
  expect(renderer.sync({moving})).not.toBe(base);e.deleteHighlight(mark.id);
  expect(renderer.sync({moving})).toBe("");e.undo();expect(renderer.sync({moving})).toBe(base);
  let visible=true;e.highlightVisibilityFilter=()=>visible;expect(renderer.sync()).toBe(base);
  visible=false;expect(renderer.sync()).toBe("");visible=true;expect(renderer.sync()).toBe(base);
  const saved=e.serialize(),session=e.highlights.beginTransform(mark.id,{deferred:true});session.update({dx:10});
  session.commit();expect(renderer.sync({moving:session})).toBe(highlightsPath(e.getHighlights()));
  e.load(saved);expect(renderer.sync({moving:session})).toBe(base);renderer.destroy();
});

test("ToolHost tap-cycles typed candidates and supports mark drag, scoped keyboard and pen-accessible delete",() => {
  const {ToolHost}=require("../src/tools");
  const e=engine();field(e,"field",[ink("source",0,0,100)]);const mark=e.addHighlight(line(0,0,100));
  const doc={createElementNS:(ns,tag)=>new FakeElement(tag,doc)},svg=new FakeElement("svg",doc),toolGroup=new FakeElement("g",doc);
  const make=(tag,attrs={})=>{const element=new FakeElement(tag,doc);for(const [key,value] of Object.entries(attrs))element.setAttribute(key,value);return element;};
  const scroll={contains:target=>target===svg,focus(){},classList:{add(){},remove(){}}};
  const rendered={nodeLayer:make("g"),debugLayer:make("g")},view={engine:e,svg,toolGroup,zoom:1,scrollEl:scroll,
    renderedNodes:new Map([["field",rendered]]),strokePaths:new Map(),nodeGroup:make("g"),debugGroup:make("g"),
    getPoint:event=>({x:event.clientX,y:event.clientY}),resetLowerTaps(){},pauseRecognition(){},isStrokeVisible:()=>true,
    renderAll(){},markDirty(){},adjustHeightToContent(){},saveNow(){},strokeWidth:()=>2};
  svg.setPointerCapture=()=>{};svg.hasPointerCapture=()=>false;
  const host=new ToolHost(view,{svg:make,requestFrame:fn=>{host.scheduled=fn;return 1;},cancelFrame(){}});host.mode="transform";
  view.renderAll=()=>host.render();
  const event=(type,x=50,y=0)=>({type,clientX:x,clientY:y,isPrimary:true,button:0,pointerId:1,preventDefault(){},stopPropagation(){}});
  host.pointerDown(event("pointerdown"));host.pointerUp(event("pointerup"));expect(host.selectedIds).toEqual(["field"]);
  host.pointerDown(event("pointerdown"));host.pointerUp(event("pointerup"));expect(host.selectedHighlightIds).toEqual([mark.id]);
  expect(host.selectedIds).toEqual([]);expect(toolGroup.attributes["aria-hidden"]).toBe("false");
  const button=toolGroup.children.find(child=>child.attributes["data-highlight-delete"]==="true");
  expect(button.attributes.role).toBe("button");expect(button.attributes.tabindex).toBe("0");expect(button.attributes["pointer-events"]).toBe("all");
  host.pointerDown(event("pointerdown"));host.pointerMove(event("pointermove",80,25));host.flushTransform();
  expect(host.livePreview.highlightIds).toEqual([mark.id]);expect(host.gesture.session.selection.strokeIds).toEqual([]);
  host.pointerUp(event("pointerup",80,25));expect(e.highlights.get(mark.id).fragments[0].transform[4]).toBe(30);
  const key={code:"Delete",target:svg,preventDefault(){},stopPropagation(){}};
  expect(host.keyDown({...key,target:{tagName:"INPUT"}})).toBe(false);expect(host.keyDown({...key,target:{isContentEditable:true}})).toBe(false);
  expect(host.keyDown({...key,target:{}})).toBe(false);expect(e.highlights.get(mark.id)).not.toBeNull();
  expect(host.keyDown(key)).toBe(true);expect(e.getHighlights()).toEqual([]);expect(e.getContentStrokes()).toHaveLength(1);
  expect(e.undo()).toBe("highlight-delete");host.selectTarget({kind:"highlight",id:mark.id});host.updateBBox();host.render();
  const penButton=toolGroup.children.find(child=>child.attributes["data-highlight-delete"]==="true");
  expect(toolGroup.children.filter(child=>child.attributes["data-highlight-delete"]==="true")).toHaveLength(1);
  penButton.emit("pointerdown",event("pointerdown"));expect(penButton.captured).toBe(1);
  penButton.emit("pointercancel",event("pointercancel"));penButton.emit("pointerup",event("pointerup"));
  expect(e.highlights.get(mark.id)).not.toBeNull();
  penButton.emit("pointerdown",event("pointerdown"));penButton.emit("pointerup",event("pointerup"));
  expect(e.getHighlights()).toEqual([]);expect(toolGroup.attributes["aria-hidden"]).toBe("true");
});

test("settled and moving selection outlines never disclose hidden highlight fragments",() => {
  const {renderOverlay}=require("../src/tools/overlay"),e=engine();
  field(e,"left",[ink("visible",0,0,60)]);field(e,"right",[ink("hidden",200,0,260)]);
  const mark=e.addHighlight(line(0,0,260)),visible=fragment=>!fragment.anchor?.strokeIds.includes("hidden");
  e.highlightVisibilityFilter=visible;
  const doc={createElementNS:(ns,tag)=>new FakeElement(tag,doc)},layer=new FakeElement("g",doc);
  const make=(tag,attrs={})=>{const element=new FakeElement(tag,doc);for(const [key,value] of Object.entries(attrs))element.setAttribute(key,value);return element;};
  const view={engine:e,toolGroup:layer,zoom:1},host={view,svg:make,mode:"transform",selectedIds:[],selectedHighlightIds:[mark.id],
    bbox:e.highlights.bounds(mark.id),renderHighlightDelete(){}};
  renderOverlay(host);
  const expected=highlightPath(mark,{isFragmentVisible:visible});
  expect(layer.children.find(child=>child.tagName==="path").getAttribute("d")).toBe(expected);
  expect(expected).not.toBe(highlightPath(mark));
  host.gesture={session:e.highlights.beginTransform(mark.id,{deferred:true})};host.transformPreview={nodes:[]};
  renderOverlay(host);
  expect(host.transformOverlay.fieldLayer.children.find(child=>child.tagName==="path").getAttribute("d")).toBe(expected);
});

test("tool previews rebuild filled handwriting with the full staged transform and restore it on cancellation",() => {
  const {ToolHost}=require("../src/tools"),{prepareStrokePath}=require("../src/ink-outline"),e=engine();
  const stroke={...ink("handwriting",0),points:[{x:0,y:0},{x:1,y:1},{x:2,y:1.5},{x:4,y:4},{x:6,y:2}],
    ink:{version:1,penType:"handwriting",width:2,color:null},
    inkDynamics:{version:1,profile:"handwriting-v1",source:"pressure",factors:[.2,.4,.6,.8,1]}};
  stroke.bbox=geometry.polygonsBounds([stroke.points]);field(e,"word",[stroke]);
  const doc={createElementNS:(ns,tag)=>new FakeElement(tag,doc)},make=tag=>new FakeElement(tag,doc);
  const path=make("path"),rendered={nodeLayer:make("g"),debugLayer:make("g")},original=prepareStrokePath(stroke,2).d;
  path.setAttribute("d",original);
  const view={engine:e,strokeWidth:()=>2,strokePaths:new Map([[stroke.id,path]]),renderedNodes:new Map([["word",rendered]])};
  const host=new ToolHost(view,{svg:make}),session=e.tools.beginTransform(["word"],{deferred:true});
  const transform={scale:3,dx:13.125,dy:14.375,origin:{x:2.25,y:1.75}};session.update(transform);host.renderTransformPreview(session);
  expect(path.getAttribute("d")).toBe(prepareStrokePath(stroke,2,{transform}).d);
  expect(path.getAttribute("d")).not.toBe(original);expect(path.style["--graphite-stroke-width"]).toBe(String(2/3));
  session.cancel();host.clearTransformPreview();expect(path.getAttribute("d")).toBe(original);
  expect(path.style["--graphite-stroke-width"]).toBe("2");expect(rendered.nodeLayer.getAttribute("transform")).toBeNull();
});

test("typed transform candidates include precise highlight coverage without adding fictitious nodes",() => {
  const e = engine();field(e,"field",[ink("source",10,0,100)]);const mark=e.addHighlight(line(0,0,110));
  const candidates=e.tools.candidatesAt({x:30,y:0},0);
  expect(candidates).toEqual([{kind:"field",id:"field"},{kind:"highlight",id:mark.id}]);expect(e.getNodes()).toHaveLength(1);
  const tap=e.addHighlight([{x:400,y:400}]);expect(e.tools.candidatesAt({x:407,y:400},0)).toEqual([]);
  expect(e.tools.candidatesAt({x:400,y:407},0)).toEqual([{kind:"highlight",id:tap.id}]);
});
