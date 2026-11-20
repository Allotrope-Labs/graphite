const {describe,test,expect}=require("bun:test");
const {GraphiteEngine}=require("../engine");
const {createStroke,bboxOfStrokes}=require("../engine/geometry");
const {ellipseTargets,selectGestureTargets,intersectionGroups,visualInk,inkIntersects}=require("../engine/stroke-selection");
const {strokeIdentityIds,canCombineSources}=require("../engine/stroke-identity");
const {packState,unpackState}=require("../engine/background-state");
const ink=(id,vertices)=>createStroke(vertices.map(([x,y,move])=>({x,y,...(move?{move:true}:{})})),{id,createdAt:1000});
const engine=()=>new GraphiteEngine({cellSize:16,smoothingCells:0,blockingMaxGapCells:0,scratchErase:false,symbols:{enabled:false}});
function setup(){
  const e=engine(),a=ink("a",[[0,0],[20,0]]),b=ink("b",[[100,100],[120,100]]),c=ink("c",[[200,200],[220,200]]);
  for(const s of [a,b,c]){s.preserveInk=true;e.document.addWetStroke(s);}
  return {e,a,b,c};
}

describe("stroke link geometry",()=>{
  test("ellipse selection uses actual segment length at the inclusive 40% boundary, not sample counts",()=>{
    const ellipse={cx:0,cy:0,rx:20,ry:20,rotation:0};
    for(const [ratio,selected] of [[.399,false],[.4,true],[.401,true]]){
      const length=40/ratio,stroke=ink("s",[[-length/2,0],[length/2,0]]);
      expect(ellipseTargets(ellipse,[stroke]).length>0).toBe(selected);
      const dense=ink("s",Array.from({length:101},(_,i)=>[-length/2+length*i/100,0]));
      expect(ellipseTargets(ellipse,[dense]).length>0).toBe(selected);
    }
    const rotation=.7,stroke=ink("r",[[-50*Math.cos(rotation),-50*Math.sin(rotation)],[50*Math.cos(rotation),50*Math.sin(rotation)]]);
    expect(ellipseTargets({...ellipse,ry:10,rotation},[stroke])).toEqual([stroke]);
  });
  test("dots and pen-up gaps never manufacture selection or intersection bridges",()=>{
    const ellipse={cx:0,cy:0,rx:20,ry:20,rotation:0},dot=ink("dot",[[0,0]]),jump=ink("jump",[[-100,0],[100,0,true]]);
    expect(ellipseTargets(ellipse,[dot,jump]).map(s=>s.id)).toEqual(["dot"]);
    const symbol={...ink("symbol",[[-50,0],[50,0]]),symbol:{paths:[[{x:-50,y:0}],[{x:50,y:0}]]}};
    expect(inkIntersects(symbol,ink("cross",[[0,-10],[0,10]]))).toBe(false);
    expect(visualInk(symbol).points[1].move).toBe(true);
    const arrow={...ink("arrow",[[-100,0],[100,0]]),arrow:{shaft:[{x:-100,y:0},{x:-50,y:0}],
      head:[{x:50,y:-20},{x:50,y:20,move:true}]}};
    expect(inkIntersects(arrow,ink("middle",[[0,-10],[0,10]]))).toBe(false);
    expect(inkIntersects(arrow,ink("head-gap",[[40,0],[60,0]]))).toBe(false);
  });
  test("selection expands by real visible ink intersections, not overlapping bboxes",()=>{
    const a=ink("a",[[0,0],[20,0]]),b=ink("b",[[10,0],[10,50]]),c=ink("c",[[10,50],[60,50]]),
      unrelated=ink("u",[[0,20],[5,30]]);
    expect(ellipseTargets({cx:10,cy:0,rx:12,ry:4,rotation:0},[a,b,c,unrelated]).map(s=>s.id)).toEqual(["a","b","c"]);
    expect(intersectionGroups([a,b,c,unrelated]).map(g=>g.strokes.length)).toEqual([3,1]);
  });
  test("underlining selects the closest row in both directions including a descending letter",()=>{
    const strokes=[ink("low-a",[[10,40],[10,60]]),ink("low-b",[[30,40],[30,64]]),
      ink("high",[[20,10],[20,30]]),ink("outside",[[100,40],[100,60]])];
    for(const points of [[{x:0,y:62},{x:60,y:62}],[{x:60,y:62},{x:0,y:62}]])
      expect(selectGestureTargets(points,strokes,{cellSize:16}).strokes.map(s=>s.id)).toEqual(["low-a","low-b"]);
  });
  test("underlining follows a slanted row rather than a neighbouring row",()=>{
    for(const angle of [-.3,.3])for(const reverse of [false,true]) {
      const project=({x,y})=>({x:x*Math.cos(angle)-y*Math.sin(angle),y:x*Math.sin(angle)+y*Math.cos(angle)});
      const strokes=[ink("low-a",[[10,40],[10,60]]),ink("low-b",[[30,40],[30,60]]),ink("high",[[20,10],[20,30]])];
      for(const stroke of strokes){stroke.points=stroke.points.map(project);stroke.bbox=require("../engine/geometry").computeBBox(stroke.points);}
      const points=[{x:0,y:65},{x:60,y:65}].map(project);if(reverse)points.reverse();
      expect(selectGestureTargets(points,strokes,{cellSize:16}).strokes.map(s=>s.id)).toEqual(["low-a","low-b"]);
    }
  });
  test("striking selects crossed ink and closed ellipses cannot fall through to strike selection",()=>{
    const strokes=[ink("a",[[0,0],[0,40]]),ink("b",[[20,0],[20,40]]),ink("far",[[80,0],[80,40]])];
    expect(selectGestureTargets([{x:-10,y:20},{x:30,y:20}],strokes).strokes.map(s=>s.id)).toEqual(["a","b"]);
    const points=Array.from({length:81},(_,i)=>({x:100+40*Math.cos(i*Math.PI/40),y:100+40*Math.sin(i*Math.PI/40)}));
    const contourOnly=ink("outside",[[140,90],[140,110]]);
    const result=selectGestureTargets(points,[contourOnly],{cellSize:16});
    expect(result.kind).toBe("ellipse");expect(result.strokes).toHaveLength(0);
    expect(selectGestureTargets([{x:400,y:400},{x:450,y:400}],strokes).strokes).toHaveLength(0);
    const rows=[ink("lower",[[10,40],[10,60]]),ink("upper",[[10,10],[10,30]])];
    expect(selectGestureTargets([{x:0,y:50},{x:30,y:50}],rows).strokes.map(s=>s.id)).toEqual(["lower"]);
  });
});

describe("stroke link document lifecycle",()=>{
  test("creation consumes only the ellipse as one undo, append deduplicates, unlink preserves all ink and colors",()=>{
    const {e,a,b,c}=setup(),shape=ink("ellipse",[[0,0],[50,50]]);shape.primitive="ellipse";a.color="#e05252";a.ellipseId=shape.id;
    e.document.addWetStroke(shape);
    const link=e.links.create([a.id],[a.id,b.id],{consumeStrokeId:shape.id});
    expect(link).toBeTruthy();expect(e.history.undoCount).toBe(1);expect(e.getContentStrokes()).not.toContain(shape);
    expect(a.color).toBe("#e05252");expect(a.ellipseId).toBeUndefined();expect(link.targetStrokeIds).toEqual([b.id]);
    expect(e.undo()).toBe("stroke-link-create");expect(e.links.all).toHaveLength(0);expect(e.getContentStrokes().some(s=>s.id===shape.id)).toBe(true);
    e.redo();expect(e.links.append(link.id,[c.id])).toBe(true);expect(e.links.append(link.id,[c.id,b.id])).toBe(false);
    expect(e.history.undoCount).toBe(2);expect(e.links.get(link.id).targetStrokeIds).toEqual([b.id,c.id]);
    expect(e.links.remove(link.id)).toBe(true);expect(e.getContentStrokes().map(s=>s.id)).toEqual([a.id,b.id,c.id]);
    expect(e.getContentStrokes()[0].color).toBe("#e05252");
  });
  test("true deletion prunes addresses but a broken link survives until its last source is removed",()=>{
    const {e,a,b,c}=setup(),link=e.links.create([a.id,c.id],[b.id]);
    e.document.removeStrokes([b.id]);expect(e.links.get(link.id).targetStrokeIds).toEqual([]);
    e.document.removeStrokes([a.id]);expect(e.links.get(link.id).sourceStrokeIds).toEqual([c.id]);
    e.document.removeStrokes([c.id]);expect(e.links.all).toHaveLength(0);
  });
  test("wet->node compilation and round trip preserve independent stroke references",()=>{
    const {e,a,b}=setup(),link=e.links.create([a.id],[b.id]);
    e.compileWetStrokes();expect(e.links.sources(link).map(s=>s.id)).toEqual([a.id]);
    const loaded=engine();loaded.load(e.serialize());
    expect(loaded.links.all).toEqual(e.links.all);expect(loaded.links.targets(link).map(s=>s.id)).toEqual([b.id]);
    loaded.tools.transformFields([loaded.getNodes().find(n=>n.strokes.some(s=>s.id===b.id)).id],{dx:90,dy:40});
    expect(loaded.links.targets(link)[0].points[0]).toMatchObject({x:190,y:140});
    expect(loaded.links.get(link.id).targetStrokeIds).toEqual([b.id]);
  });
  test("scissors and paperclip change field ownership without changing a link's selected strokes",()=>{
    const e=engine(),a=ink("a",[[0,16],[12,31]]),b=ink("b",[[80,16],[92,31]]),c=ink("c",[[200,16],[212,31]]);
    e.configure({smoothingCells:1,blockingMaxGapCells:16});
    e.document.addNode({id:"word",kind:"text",createdAt:1000,strokes:[a,b],bbox:bboxOfStrokes([a,b])});
    e.document.addNode({id:"other",kind:"text",createdAt:1000,strokes:[c],bbox:c.bbox});
    const link=e.links.create([a.id],[b.id,c.id]);
    const cut=e.tools.separateFields([{x:50,y:-30},{x:50,y:110}]);expect(cut).toBeTruthy();
    expect(e.links.get(link.id)).toEqual(link);expect(e.tools.mergeFields(cut.nodeIds)).toBeTruthy();
    expect(e.links.get(link.id)).toEqual(link);expect(e.links.targets(link).map(s=>s.id).sort()).toEqual([b.id,c.id]);
  });
  test("erasing the last source removes its link in the same undoable edit",()=>{
    const {e,a,b}=setup(),link=e.links.create([a.id],[b.id]);e.configure({scratchErase:true});
    const scratch=Array.from({length:9},(_,i)=>({x:i*3,y:i%2?12:-12}));
    const erased=e.addStroke(scratch);expect(erased.gesture).toBe("erase");expect(e.links.get(link.id)).toBeNull();
    e.undo();expect(e.links.get(link.id)).toEqual(link);expect(e.links.sources(link).map(s=>s.id)).toEqual([a.id]);
  });
  test("a composite symbol preserves a non-primary original address through save and restoration",()=>{
    const {symbolReplacement}=require("../engine/symbols"),{e,a,b,c}=setup();
    const link=e.links.create([a.id],[c.id]);
    const symbol=symbolReplacement([b,c],{symbol:"✓",confidence:1,source:"default"},bboxOfStrokes([b,c]),16);
    e.document.removeStrokes([b.id,c.id],null,{preserveLinks:true});e.document.addWetStroke(symbol);
    expect(e.links.targets(link).map(s=>s.id)).toEqual([b.id]);expect(strokeIdentityIds(symbol)).toContain(c.id);
    const loaded=engine();loaded.load(e.serialize());expect(loaded.links.targets(link).map(s=>s.id)).toEqual([b.id]);
    loaded.restoreSymbols();expect(loaded.links.targets(link).map(s=>s.id)).toEqual([c.id]);
    expect(loaded.links.get(link.id).targetStrokeIds).toEqual([c.id]);
  });
  test("recognition cannot mix source ownership or silently capture new ink into an existing source",()=>{
    const {e,a,b,c}=setup();e.links.create([a.id],[c.id]);
    expect(canCombineSources([a,b],e.links.all)).toBe(false);
    expect(canCombineSources([b,c],e.links.all)).toBe(false);
    const other=ink("unselected",[[300,300],[320,300]]);
    expect(canCombineSources([b,other],e.links.all)).toBe(true);
    e.links.create([b.id],[c.id]);expect(canCombineSources([a,b],e.links.all)).toBe(false);
  });
  test("pending primitive replay does not prune links while other addressed strokes are temporarily absent",()=>{
    const e=engine(),a=ink("a",[[100,100],[200,100]]),b=ink("b",[[400,400],[500,400]]);
    for(const stroke of [a,b]){stroke.pendingPrimitive=true;e.document.addWetStroke(stroke);}
    const link=e.links.create([a.id],[b.id]);e.resolvePendingPrimitives();
    expect(e.links.get(link.id)).toEqual(link);expect(e.links.sources(link).map(s=>s.id)).toEqual([a.id]);
    expect(e.links.targets(link).map(s=>s.id)).toEqual([b.id]);
  });
  test("later crossing ink does not join an old target; an explicit selection may extend it",()=>{
    const {e,a,b}=setup(),link=e.links.create([a.id],[b.id]);
    const later=ink("later",[[110,90],[110,120]]);later.preserveInk=true;e.document.addWetStroke(later);
    expect(e.links.targets(link).map(s=>s.id)).toEqual([b.id]);
    expect(canCombineSources([b,later],e.links.all)).toBe(false);
    const selection=ellipseTargets({cx:110,cy:100,rx:15,ry:5,rotation:0},[b,later]);
    expect(e.links.append(link.id,selection.map(s=>s.id))).toBe(true);
    expect(canCombineSources([b,later],e.links.all)).toBe(true);
  });
  test("worker packing and actual source worker compilation retain links and composite provenance",async()=>{
    const {BackgroundEngine}=require("../engine/background"),{e,a,b}=setup(),link=e.links.create([a.id],[b.id]);
    const state=()=>({...e.document.captureState(),canvas:e.document.canvas});
    const unpacked=unpackState(packState(state()));expect(unpacked.strokeLinks).toEqual(e.links.all);
    const background=new BackgroundEngine(require("path").resolve(__dirname,"../engine/worker.js"));
    try{
      const result=await background.run("compile",e.options,state());e.applyBackgroundResult(result,"compile");
      expect(e.links.get(link.id)).toEqual(link);expect(e.links.targets(link).map(s=>s.id)).toEqual([b.id]);
      const loaded=engine();loaded.load(e.serialize());expect(loaded.links.all).toEqual([link]);
    }finally{background.close();}
  });
});
