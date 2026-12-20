const { test, expect } = require('bun:test');
const { GraphiteEngine } = require('../engine');
const { points: sample } = require('./ink-negative-fixtures');
const points = vertices => sample(vertices).map(({x,y,t})=>({x:x-300,y:y-300,t}));
const { packState } = require('../engine/background-state');
const { createBackgroundProcessor } = require('../engine/background-processor');
const { cellPairs, extractBoundary, bboxOfStrokes } = require('../engine/geometry');

const config = {liveFields:true, deferPrimitives:true, cellSize:16, scratchErase:false,
  arrowGestures:false, automaticFormatting:false, geometrySnap:false};
const ink = (x,y=100) => points([[x,y],[x+8,y+12],[x+16,y]]);
const { fixture, append, arc, verify } = require('./live-fields-fixture');

const basin=[{x:8,y:8},{x:8,y:168},{x:264,y:168},{x:264,y:8}];
const underline=y=>Array.from({length:101},(_,i)=>({x:80+i,y:y+7*Math.sin(i*6*Math.PI/100)}));
const markOptions={...config,automaticFormatting:true,smoothingCells:3,blockingMaxGapCells:16};

test('dots and fitted waves inside filled VDB cells follow the existing field through history and reload',()=>{
  for(const liveFields of [true,false]){
    const e=new GraphiteEngine({...markOptions,liveFields}),d=e.document;
    const draw=(points,id,createdAt,preserveInk=false)=>{
      e.addStroke(points,{id,createdAt,preserveInk});
      if(!liveFields)e.compileWetStrokes();
    };
    draw(basin,'ink',1000,true);
    const id=d.nodes[0].id;
    expect(d.grid.getOwnerCells(id).has('8,3')).toBe(true);
    expect(d.computeNodeCells(d.nodes[0],{applyBlocking:false}).has('8,3')).toBe(false);
    draw([{x:136,y:56}],'dot',4000);
    expect(d.nodes).toHaveLength(1);
    if(liveFields){e.undo();expect(d.nodes[0].strokes.map(s=>s.id)).toEqual(['ink']);e.redo();}
    draw(underline(96),'wave',8000);
    expect(d.nodes).toHaveLength(1);expect(d.nodes[0].id).toBe(id);
    expect(d.content.find('wave').primitive).toBe('wave');
    expect(d.nodes[0].topology.parts.find(p=>p.descriptor.primitive==='wave').strokeIds).toEqual(['wave']);
    checkGrid(d);
    const loaded=new GraphiteEngine(markOptions);loaded.load(e.serialize());
    expect(loaded.getNodes()).toHaveLength(1);
    loaded.tools.transformFields([id],{dx:32,dy:0});
    expect(loaded.document.content.find('dot').points[0].x).toBe(168);
    expect(loaded.document.content.find('wave').bbox.minX).toBeCloseTo(d.content.find('wave').bbox.minX+32);
  }
});

test('a batch of neighbouring marks joins the field even when the marks cluster first',()=>{
  const dot=[{x:136,y:56}];
  for(const pair of [[dot,[{x:148,y:56}]],[dot,underline(62)],[underline(62),underline(80)]]){
    const e=new GraphiteEngine({...markOptions,liveFields:false});
    e.addStroke(basin,{id:'ink',createdAt:100,preserveInk:true});e.compileWetStrokes();
    const id=e.getNodes()[0].id;
    pair.forEach((points,i)=>e.addStroke(points,{id:`mark${i}`,createdAt:4000+i*500}));
    const imported=new GraphiteEngine(markOptions);imported.load(e.serialize());
    e.compileWetStrokes();
    for(const engine of [e,imported]){
      expect(engine.getNodes()).toHaveLength(1);
      expect(engine.getNodes()[0].id).toBe(id);
      expect(engine.getNodes()[0].strokes.map(s=>s.id).sort()).toEqual(['ink','mark0','mark1']);
      checkGrid(engine.document);
    }
  }
});

test('a mark already attached to handwriting cannot pull it into an overlapping filled gap',()=>{
  const e=new GraphiteEngine({...markOptions,liveFields:false});
  e.addStroke(basin,{id:'ink',createdAt:100,preserveInk:true});e.compileWetStrokes();
  e.addStroke(ink(130,56),{id:'letter',createdAt:4000,preserveInk:true});
  e.addStroke([{x:136,y:56}],{id:'dot',createdAt:4500});e.compileWetStrokes();
  const loaded=new GraphiteEngine(markOptions);loaded.load(e.serialize());
  expect(loaded.getNodes().map(node=>node.strokes.map(s=>s.id))).toEqual([['ink'],['letter','dot']]);
});

test('marks use occupied cells, not bounding boxes or another layer; ordinary strokes still ignore fill',()=>{
  for(const sketch of [false,true]){
    const e=new GraphiteEngine(markOptions);
    e.addStroke(basin,{id:'ink',preserveInk:true,sketch,createdAt:100});
    e.addStroke([{x:136,y:56},{x:136.5,y:56.2}],{id:'tap',createdAt:2000});
    expect(e.getNodes()).toHaveLength(sketch?2:1);
    e.addStroke(ink(96,112),{id:'letter',createdAt:4000,preserveInk:true});
    expect(e.getNodes()).toHaveLength(sketch?3:2);
  }
  const e=new GraphiteEngine({...markOptions,blockingMaxGapCells:0});
  e.addStroke(basin,{preserveInk:true,createdAt:100});e.addStroke([{x:136,y:56}],{createdAt:4000});
  expect(e.getNodes()).toHaveLength(2);
});

test('a wave under text uses its three-cell action strip but cannot cross a divider',()=>{
  for(const liveFields of [true,false])for(const divider of [true,false]){
    const e=new GraphiteEngine({...markOptions,liveFields});
    e.addStroke(ink(100,40),{id:'text',createdAt:100,preserveInk:true});
    if(!liveFields)e.compileWetStrokes();
    if(divider){
      const s=Object.assign(e.document.createStroke([{x:20,y:72},{x:240,y:72}],{id:'line'}),{primitive:'line',barrier:true});
      e.document.addNode({id:'barrier',kind:'line',primitive:'line',strokes:[s],bbox:s.bbox});
    }
    e.addStroke(underline(96),{id:'wave',createdAt:4000});
    if(!liveFields)e.compileWetStrokes();
    expect(e.document.content.find('wave').primitive).toBe('wave');
    expect(e.getNodes()).toHaveLength(divider?3:1);
  }
});

test('dense dilation preserves first visits, including negative and sparse cell coordinates',()=>{
  const {dilateCellSet,dilateCellSteps}=require('../engine/geometry');
  const {drain}=require('../engine/cooperative');
  const cells=new Set(Array.from({length:140},(_,i)=>`${i*7%13-7},${i*11%17-10}`));
  for(const radius of [0,1,2.5,8,9,16,17]){
    expect([...dilateCellSet(cells,radius)]).toEqual([...drain(dilateCellSteps(cells,radius))]);
  }
  cells.add('-999999,150');
  expect([...dilateCellSet(cells,3)]).toEqual([...drain(dilateCellSteps(cells,3))]);
});

test('large paperclip chooses the first closest pair for facing edges, corners, gaps and ties',()=>{
  const resolver=fixture().tools.resolver;
  const group=points=>({strokes:points.map(p=>({points:[p]}))});
  const block=(x,y)=>Array.from({length:96},(_,i)=>({x:(x+i%8)*16+8,y:(y+2*Math.floor(i/8))*16+8}));
  const left=block(-10,-14).reverse();
  for(const right of [block(0,-14),block(-10,20),block(0,12),block(0,-13),block(-8,-12)]){
    for(const [a,b] of [[left,right],[right,left]]){
      let best={distance:Infinity};
      for(const p of a)for(const q of b){
        const distance=Math.hypot(p.x-q.x,p.y-q.y);
        if(distance<best.distance)best={a:p,b:q,distance};
      }
      expect(resolver.nearest(group(a),group(b))).toEqual(best);
    }
  }
});

test('joining and extending a cached surface matches a fresh grid across smoothing and blocking limits',()=>{
  for(const [smoothingCells,blockingMaxGapCells] of [[0,0],[3,16],[8,48],[9,49]])for(const clip of [false,true]){
    const e=fixture({n:64,pair:true,far:1}),d=e.document;
    Object.assign(d,{smoothingCells,blockingMaxGapCells});d.rebuildIndexesAndGrid();
    const check=()=>{
      const fresh=new GraphiteEngine({...e.options,smoothingCells,blockingMaxGapCells}).document;
      fresh.nodes=structuredClone(d.nodes);fresh.rebuildIndexesAndGrid();
      expect(fieldState(d)).toEqual(fieldState(fresh));
      for(const node of d.nodes)expect(d.grid.getOwnerCellPairs(node.id)).toEqual(node.vdb.cells);
    };
    if(clip)e.tools.mergeFields(['A','B']);
    else e.addStroke(arc(349,430,64,119,0),{id:'bridge',createdAt:2e12,preserveInk:true});
    expect(d.nodes.length).toBe(2);check();
    for(const i of [0,1,21]){append(e,i);check();}
    e.undo();check();e.redo();check();
  }
});

test('redo of a manual field edit preserves unrelated enclosures awaiting fitting',()=>{
  const e=fixture({n:2,ellipse:true,pair:true}),d=e.document;
  const s=d.createStroke([{x:10075,y:10000},{x:10097,y:10000}],{id:'inner',preserveInk:true});
  d.addNode({id:'inner-node',kind:'text',strokes:[s],bbox:s.bbox,createdAt:1e9});
  const before=e.serialize(),session=e.tools.beginTransform(['A'],{deferred:true});
  session.update({dx:4,dy:8});expect(session.commit()).toBe(true);
  const moved=e.serialize();
  e.tools.mergeFields(['A','B']);const joined=e.serialize();
  expect(e.undo()).toBe('paperclip');expect(e.serialize()===moved).toBe(true);
  expect(e.undo()).toBe('transform');expect(e.serialize()===before).toBe(true);
  expect(e.redo()).toBe('transform');expect(e.serialize()===moved).toBe(true);
  expect(e.redo()).toBe('paperclip');expect(e.serialize()===joined).toBe(true);
  expect(e.adaptEllipses()).toBeGreaterThan(0);
  expect(d.nodeIndex.get('E').ellipse.rx).toBeGreaterThan(100);
});

test('local hits match exhaustive ordered hits on boundaries, tethers and partial visibility',()=>{
  const e=fixture({n:48,pair:true}),r=e.tools.resolver,d=e.document;
  d.nodes[0].strokes[1].comment=true;d.rebuildIndexesAndGrid();
  const tether=e.tools.mergeFields(['A','B'],{bridgeMaxGapCells:0}).topology.joins[0];
  const inputs=[{x:(tether.a.x+tether.b.x)/2,y:(tether.a.y+tether.b.y)/2}];
  for(let i=-4;i<60;i++)inputs.push({x:i*16,y:416+i%4*16});
  for(const hidden of [false,true]){
    e.commentVisibilityFilter=e.strokeInteractionFilter=hidden?s=>!s.comment:null;
    for(const p of inputs)for(const radius of [0,12,18]){
      const actual=r.at(p,radius).map(n=>n.id);
      const candidates=r.candidates;r.candidates=()=>null;
      try{expect(actual).toEqual(r.at(p,radius).map(n=>n.id));}finally{r.candidates=candidates;}
    }
  }
});

test('paperclip and bridge transfer mounted ink and preserve untouched debug rectangles',()=>{
  for(const clip of [false,true]){
    const e=fixture({n:64,pair:true}),view=require('./live-fields-fixture').mount(e,true);
    const paths=new Map(view.strokePaths),change={};
    if(clip){e.tools.mergeFields(['A','B'],{change});view.syncRecognitionFields(change);}
    else {e.addStroke(arc(349,430,64,119,0),{id:'bridge',createdAt:2e12,preserveInk:true});view.syncStrokeChange();}
    expect(view.strokePaths.size).toBe(128+Number(!clip));
    for(const [id,path] of paths)expect(view.strokePaths.get(id)===path).toBe(true);
    const debug=view.renderedNodes.get('A').debugLayer, before=new Map(debug.coverage.runs);
    append(e,0);view.syncStrokeChange();
    let kept=0;
    for(const [id,rect] of before)if(debug.coverage.runs.has(id)){
      expect(debug.coverage.runs.get(id)===rect).toBe(true);kept++;
    }
    expect(kept).toBeGreaterThan(0);
  }
});

test('windowed handwriting catches up on scroll, movement and cancellation without changing the model',()=>{
  const {InkOutlinePath}=require('../src/ink-outline');
  const e=fixture({n:96,hand:true}),v=require('./live-fields-fixture').mount(e,true),host=v.toolHost;
  const before=e.serialize(),session=e.tools.beginTransform(['A'],{deferred:true});
  const left={minX:0,minY:0,maxX:150,maxY:600},right={...left,minX:200,maxX:900};
  v.flashcards.viewport=()=>left;host.gesture={session};
  const original=new Map([...v.strokePaths].map(([id,path])=>[id,path.getAttribute('d')]));
  const check=stroke=>{
    const transform=session.transform;
    const expected=new InkOutlinePath(stroke.points,stroke.inkDynamics.factors,2/transform.scale,{transform});
    expect(v.strokePaths.get(stroke.id).getAttribute('d')===expected.data()).toBe(true);
  };
  const strokes=e.document.nodes[0].strokes;
  session.update({scale:1.1,dx:.2,dy:0});host.renderTransformPreview(session);
  check(strokes[0]);
  expect(v.strokePaths.get(strokes[31].id).getAttribute('d')===original.get(strokes[31].id)).toBe(true);
  v.syncNodeWindow(right);
  strokes.forEach(check);
  v.syncNodeWindow(left);
  session.update({scale:.95,dx:-520.0003,dy:3});host.renderTransformPreview(session);
  check(strokes[31]);
  expect(before===e.serialize()).toBe(true);
  host.clearTransformPreview();session.cancel();host.gesture=null;
  for(const [id,path] of v.strokePaths)expect(path.getAttribute('d')===original.get(id)).toBe(true);
  expect(e.history.undoCount).toBe(0);
});

test('prepared ink matches raw samples, split raster and history cost across long packets',()=>{
  const {prepareInk,rasterizeStroke,runsFromPairs,mergeCellRuns,pairsToCellSet}=require('../engine/geometry');
  const {packedCost}=require('../engine/immutable-settings');
  for(const sketch of [true,false]){
    const raw=arc(-100,-80,4096,390,13).concat([{x:32,y:32,move:true},{x:34,y:32},{x:48,y:0,move:true}]);
    const batch=prepareInk(16,sketch);
    for(const point of raw)batch.add(point);
    const points=batch.finish(raw), e=fixture({n:1});
    const stroke=e.addStroke(points,{sketch,preserveInk:true});
    expect(stroke.points).toBe(points);
    expect([...rasterizeStroke(points,16,sketch)]).toEqual([...rasterizeStroke(raw,16,sketch)]);
    expect([...rasterizeStroke(points,25,!sketch)]).toEqual([...rasterizeStroke(raw,25,!sketch)]);
    expect(packedCost(points)).toBe(48+88*points.length+16);
    expect(e.history.entries.at(-1).after.nodes.at(-1).strokes.at(-1).points).toBe(points);
    const pairs=e.document.nodes.at(-1).vdb.cells;
    for(const input of [pairs,[...pairs,...pairs].reverse()])expect(runsFromPairs(input)).toEqual(mergeCellRuns(pairsToCellSet(input)));
  }
});

test('prepared blocks give the same angles before and after the 16-stroke threshold',()=>{
  const {prepareInk,computePrincipalAngle,strokeGroupAngle,createStroke,strokeSeparation}=require('../engine/geometry');
  const {summarizeCluster,shouldMerge}=require('../engine/clustering');
  const raw=[],live=[];
  for(let i=0;i<17;i++){
    const points=arc(-51+i*19.4123,31+i%2,1024+i*13,19,11);
    if(i%3===2)points[419].move=true;
    const batch=prepareInk(16);
    for(const point of points)batch.add(point);
    raw.push(createStroke(points,{id:`s${i}`}));
    live.push(createStroke(batch.finish(points),{id:`s${i}`},false,true));
    expect(strokeGroupAngle(live)).toBe(computePrincipalAngle(raw.flatMap(s=>s.points)));
    expect(summarizeCluster(live).angle).toBe(summarizeCluster(raw).angle);
  }
  const opts={xRadiusFast:24,xRadiusSlow:24,yRadius:20,fastTimeGapMs:400};
  for(const distance of [0,9.99,10,10.001,19.9,20,20.001,32])for(const sketch of [true,false]){
    const a={...live[2],sketch},p=a.points[0],b=createStroke([{x:p.x,y:p.y-distance}],{sketch});
    const sep=strokeSeparation(a,b),factor=sketch?.5:1;
    expect(shouldMerge(a,b,opts)).toBe((sep.dx/(24*factor))**2+(sep.dy/(20*factor))**2<=1);
  }
});

test('a prepared contact rejects edits of the same length and closes exactly once',()=>{
  const {prepareInk,takePathDistances,hasPenLift,rasterizeStroke}=require('../engine/geometry');
  const raw=arc(-17,-23,2049,480),batch=prepareInk(16);
  for(const p of raw)batch.add(p);
  for(const change of [{move:true},{pressure:.25},{x:5},{y:5},{t:42}]){
    const edited=raw.slice();edited[1024]={...raw[1024],...change};
    expect(batch.finish(edited)).toBe(edited);
  }
  const accepted=batch.finish(raw);
  expect(accepted).not.toBe(raw);
  expect(hasPenLift(accepted)).toBe(false);
  expect(takePathDistances(accepted).length).toBe(raw.length);
  expect(batch.finish(raw)).toBe(accepted);
  expect(takePathDistances(accepted)).toBeUndefined();
  expect(()=>batch.add(raw[0])).toThrow();
  for(const size of [16,12,16])expect([...rasterizeStroke(accepted,size)]).toEqual([...rasterizeStroke(raw,size)]);
  const invalid=prepareInk(16),bad=[raw[0],{x:NaN,y:0}];
  bad.forEach(p=>invalid.add(p));expect(invalid.finish(bad)).toBe(bad);
});

test('long-line probes respect isolated subpaths, time, layer and barriers',()=>{
  const {createStroke,strokeSeparation}=require('../engine/geometry');
  const {shouldMerge}=require('../engine/clustering');
  const points=arc(-180,0,1025,5);
  points[512]={x:0,y:0,move:true,t:512};points[513].move=true;
  const a=createStroke(points),opts={xRadiusFast:64,xRadiusSlow:24,yRadius:20,fastTimeGapMs:400,cellSize:16};
  for(const x of [-85,0,19.79,19.8,24,24.001,64,64.001])for(const t of [1424,1425]){
    const b=createStroke([{x,y:0,t}]),sep=strokeSeparation(a,b);
    const reference=(sep.dx/(t===1424?64:24))**2+(sep.dy/20)**2<=1;
    const probe=shouldMerge(a,b,opts,true);
    if(probe!==null)expect(probe).toBe(reference);
    expect(shouldMerge(a,b,opts)).toBe(reference);
    expect(shouldMerge(a,{...b,sketch:true},opts,true)).toBe(false);
    expect(shouldMerge(a,b,{...opts,barrierCells:new Set(['-1,0'])},true)).toBe(false);
  }
});

test('append after OCR or clearing OCR restores the exact previous rendering on undo',()=>{
  for(const clear of [false,true]){
    const e=fixture({ellipse:true}),d=e.document;
    d.setNodeText('A','sample',{provider:'local'});if(clear)d.clearNodeText('A');
    const before=fieldState(d);
    append(e,0);
    expect(e.lastStrokeChange.field.surface).toBe('delta');
    for(const key of ['renderMode','recognition','recognizedText'])expect(Object.hasOwn(d.nodes[0],key)).toBe(false);
    verify(d);const after=fieldState(d);
    e.undo();expect(fieldState(d)).toEqual(before);e.redo();expect(fieldState(d)).toEqual(after);
  }
});

test('revision snapshots retain old bytes and dropped packets never advance the accepted fields',()=>{
  const {stableSnapshot}=require('../engine/serialization');
  const {packStateSteps,unpackState}=require('../engine/background-state');
  const {drain}=require('../engine/cooperative');
  const e=fixture({n:40,far:8}),d=e.document,versions={points:new WeakMap(),next:0,sent:new Map()},receiver=new Map();
  const state=()=>({...d,fieldsRevision:e.fieldRevision()});
  const snapshot=()=>stableSnapshot(d.serializationData(),e.fieldRevision());
  const check=()=>{
    expect(JSON.stringify(snapshot())).toBe(e.serialize());
    const packet=structuredClone(packState(state(),versions));
    expect(unpackState(packet,receiver)).toEqual(unpackState(structuredClone(packState(state()))));
  };
  const old=snapshot(),bytes=e.serialize();check();
  append(e,0);const partial=snapshot(),partialBytes=e.serialize();
  expect(partial.nodes[1]).toBe(old.nodes[1]);
  const abandoned={...versions};drain(packStateSteps(state(),abandoned,true));
  expect(versions.sent.has('p0')).toBe(false);
  append(e,1);check();
  e.addStroke(arc(50,9000),{id:'new-field',preserveInk:true});check();
  d.setNodeText('R1','ambient');check();d.clearNodeText('R1');check();
  e.undo();check();e.redo();check();
  expect(drain(d.serializeSteps([],old))).toBe(bytes);
  expect(drain(d.serializeSteps([],partial))).toBe(partialBytes);
});

test('dense contacts after a paperclip keep the exact union, owner order and undo boundaries',()=>{
  const e=fixture({n:48,pair:true}), d=e.document, before=fieldState(d);
  e.tools.mergeFields(['A','B']);
  const joined=fieldState(d);
  for(let i=0;i<9;i++){
    append(e,i);verify(d);
    expect([...d.grid.owners.keys()]).toEqual(d.nodes.map(n=>n.id));
    expect(d.content.owner.get(d.content.find('p'+i))).toBe(d.nodes[0]);
  }
  const end=fieldState(d);
  for(let i=0;i<9;i++)e.undo();
  expect(fieldState(d)).toEqual(joined);e.undo();expect(fieldState(d)).toEqual(before);
  for(let i=0;i<10;i++)e.redo();
  expect(fieldState(d)).toEqual(end);checkGrid(d);
});

test('first contact detaches caller geometry and a later transform cannot edit its history',()=>{
  const e=fixture({n:64}),d=e.document, samples=arc(48,400), factors=samples.map(()=>.8);
  const stroke=e.addStroke(samples,{id:'owned',preserveInk:true,ink:{version:1,penType:'handwriting',width:2,color:null},
    inkDynamics:{version:1,profile:'handwriting-v1',source:'pressure',factors}});
  const snapshot=fieldState(d);
  samples[0].x=500;factors[0]=.2;
  expect(stroke.points[0].x).toBe(48);expect(stroke.inkDynamics.factors[0]).toBe(.8);
  const session=e.tools.beginTransform(['A'],{deferred:true});session.update({dx:15,dy:-5});session.commit();
  e.undo();expect(fieldState(d)).toEqual(snapshot);e.undo();e.redo();expect(fieldState(d)).toEqual(snapshot);
});
function checkGrid(d) {
  for (const node of d.nodes) {
    const cells=d.computeNodeCells({...node});
    expect(node.vdb.cells).toEqual(cellPairs(cells));
    expect(node.vdb.boundary).toEqual(cellPairs(extractBoundary(d.nodeBoundaryCells(node,cells,d.fieldPadding(node.strokes)))));
    expect(d.grid.getOwnerCellPairs(node.id)).toEqual(node.vdb.cells);
    for(const stroke of node.strokes)expect(d.content.owner.get(stroke)===node,stroke.id).toBe(true);
  }
}

function fieldState(d) {
  // Line IDs are freshly assigned on every fit, including in part descriptors.
  const nodes=JSON.parse(JSON.stringify(d.nodes,(key,value)=>key==='lines'?
    value.map(({id,...line})=>line):value));
  return {nodes,separations:structuredClone(d.separations),
    owners:[...d.grid.cells].map(([cell,bucket])=>[cell,[...bucket]]).sort(([a],[b])=>a.localeCompare(b))};
}

async function recognize(engine,operation='settle') {
  const packed=structuredClone(packState(engine.document.captureState()));
  const result=await createBackgroundProcessor({yieldTask:async()=>{}})({operation,options:engine.options,packed});
  expect(result.error).toBeUndefined();
  return result;
}

function checkRecognitionIndexes(engine) {
  const d=engine.document, index=d.content, ref=new GraphiteEngine(engine.options).document;
  ref.nodes=structuredClone(d.nodes);ref.rebuildIndexesAndGrid();
  expect(fieldState(d)).toEqual(fieldState(ref));
  expect(d.barrierCells).toEqual(ref.barrierCells);
  expect(d.barrierCounts).toEqual(ref.barrierCounts);
  expect([...d.grid.owners.keys()]).toEqual([...ref.grid.owners.keys()]);
  const baseline=ref.content,ids=list=>[...list].map(x=>x.id);
  expect(index.nodeIds).toEqual(baseline.nodeIds);
  expect(index.lastSavedTime).toBe(baseline.lastSavedTime);
  expect(index.latestSavedInk?.id).toBe(baseline.latestSavedInk?.id);
  expect(index.savedContacts).toEqual(baseline.savedContacts);
  for(const key of ['pending','mixedComments','tethered','rank','owner','offsets','ellipseOffsets'])
    expect(index[key]).toEqual(baseline[key]);
  for(const key of ['direct','aliases','byPrimitive']){
    expect([...index[key].keys()].sort()).toEqual([...baseline[key].keys()].sort());
    for(const id of baseline[key].keys()){
      const lookup=i=>key==='byPrimitive'?i.primitives(id):i.resolve([id],key==='direct');
      expect(lookup(index)).toEqual(lookup(baseline));
    }
  }
  for(const node of d.nodes){
    expect(d.nodeIndex.get(node.id)).toBe(node);
    expect(ids(index.dependents([node.id])).sort()).toEqual(ids(baseline.dependents([node.id])).sort());
    expect(index.query(node.bbox)).toEqual(baseline.query(node.bbox));
    for(const s of node.strokes)expect(index.find(s.id)).toBe(s);
  }
  const groups=doc=>{
    const {saved}=doc.ellipseGroups();
    return [...saved.rank.keys()].sort((a,b)=>saved.rank.get(a)-saved.rank.get(b)).map(g=>[ids(g.strokes),g.vdb,saved.boxes.get(g)]);
  };
  expect(groups(d)).toEqual(groups(ref));checkGrid(d);
}

test('confirmed isolated fits match a fresh worker through cancellation, nearby input and undo',async()=>{
  const e=fixture({n:4,far:12}),d=e.document,job=createBackgroundProcessor({yieldTask:async()=>{}});
  const versions={points:new WeakMap(),next:0,sent:new Map()};
  const send=(worker,cache,isCancelled)=>worker({operation:'primitive-preview',options:e.options,isCancelled,
    packed:structuredClone(packState({...d,fieldsRevision:e.fieldRevision(),fieldState:require('../engine/field-profile').documentFieldState(d)},cache))});
  for(const [i,y] of [10000,10160,10320,10480,10496,11000].entries()){
    const startedAt=2e12+i*5000;
    e.addStroke([{x:46,y,t:0,pressure:.5},{x:350,y,t:25,pressure:.6}],{id:'line'+i,startedAt,createdAt:startedAt+25});
    if(i===2){
      let calls=0;
      expect((await send(job,versions,()=>++calls>=3)).cancelled).toBe(true);
    }
    const ref=await send(createBackgroundProcessor()),r=await send(job,versions);
    expect(r.error).toBeUndefined();expect(ref.error).toBeUndefined();
    if(i===1 || i===3)expect(r.diagnostics.local).toBe(true);
    if(i===4)expect(r.diagnostics.local).toBeUndefined();
    for(const k of ['changed','formatted','changedStrokes','grid'])expect(r[k]).toEqual(ref[k]);
    expect(r.state.nodes).toEqual(ref.state.nodes);
    if(r.diagnostics.local){
      const before=e.serialize(),bad=structuredClone(r);bad.state.replaceAt--;
      expect(e.applyBackgroundResult(bad,'preview')).toBe(false);expect(e.serialize()).toBe(before);
      expect(r.state.nodeOrder).toBeUndefined();expect(r.state.replaceAt).toBe(d.nodes.length-1);
    }
    expect(e.applyBackgroundResult(structuredClone(r),'preview',{})).toBe(true);
    checkRecognitionIndexes(e);
  }
  const latest=e.serialize();e.undo();checkRecognitionIndexes(e);e.redo();expect(e.serialize()).toBe(latest);
});

for(const overlap of [false,true])test(`settle keeps ${overlap?'coincident':'new'} line barriers, aliases and saved contact history exact`,async()=>{
  const options={...config,automaticFormatting:true,gridSnap:false};
  const e=new GraphiteEngine(options),d=e.document;
  const p=[{x:20,y:100,t:0,pressure:.3},{x:300,y:100,t:5,pressure:.6}];
  const old=d.createStroke(overlap?p:ink(34,110),{id:'old',createdAt:50});
  const flags=overlap?{primitive:'line',barrier:true}:{};
  Object.assign(old,flags);
  d.addNode({id:'first',kind:overlap?'line':'text',strokes:[old],bbox:old.bbox,createdAt:50,...flags});
  const far=d.createStroke(ink(600),{id:'far',createdAt:45});
  d.addNode({id:'reference',kind:'text',strokes:[far],bbox:far.bbox,createdAt:45,targetNodeId:'first'});
  d.rebuildIndexesAndGrid();
  const raw=e.addStroke(p,{id:'new',createdAt:20000}),original=structuredClone(raw.points);
  const index=d.content, spatial=index.prepareSpatial(),grid=d.grid,cache=d.ellipseGroups().saved;
  const owner=index.owner.get(raw),remote=d.getNode('reference'), remoteGroup=cache.byFirst.get(far);
  expect(index.dependents(['first']).has(remote)).toBe(true);
  const result=await recognize(e),change={};
  expect(result.grid.barrierCounts.size).toBeGreaterThan(0);
  expect(new Set(result.grid.barrierCounts.values())).toEqual(new Set([overlap?2:1]));
  expect(!!result.grid.barriers).toBe(!overlap);
  e.applyBackgroundResult(structuredClone(result),'preview',change);
  expect(change.previous).toContain(owner);
  expect(change.next.size).toBe(overlap?1:2);
  expect(d.content===index && index.spatial===spatial && grid===d.grid && d.ellipseGroups().saved===cache).toBe(true);
  expect(d.getNode('reference')).toBe(remote);expect(cache.byFirst.get(far)).toBe(remoteGroup);
  expect(index.find('new').primitive).toBe('line');expect(index.owner.has(raw)).toBe(false);
  expect(index.pending.size).toBe(0);checkRecognitionIndexes(e);
  const loaded=new GraphiteEngine(options);loaded.load(e.serialize());
  expect(loaded.document.barrierCounts).toEqual(d.barrierCounts);checkGrid(loaded.document);
  expect(e.undo()).toBe('format');expect(d.content.find('new').points).toEqual(original);
  expect(d.content.find('new').preserveInk).toBe(true);
  expect(d.barrierCells.size>0).toBe(overlap);checkGrid(d);
  expect(e.undo()).toBe('stroke');expect(d.content.find('new')).toBeUndefined();
  expect(e.redo()).toBe('stroke');expect(e.redo()).toBe('format');
  expect(d.barrierCells).toEqual(loaded.document.barrierCells);checkGrid(d);
  loaded.addStroke(ink(632),{id:'next',createdAt:40000});checkGrid(loaded.document);
});

for(const scenario of ['locks','separations','paperclip','mixed','unlocked']){
  test(`live ${scenario} overlap follows full raster priority, line bindings, topology and history`,()=>{
    const options={...config,paddingCells:1,smoothingCells:1};
    const e=new GraphiteEngine(options),d=e.document;
    const add=(id,x,y,metadata={},flags={})=>{
      const stroke=Object.assign(d.createStroke(ink(x,y),{id:`${id}-ink`,createdAt:1000}),flags);
      return d.addNode({id,strokes:[stroke],bbox:stroke.bbox,createdAt:1000,kind:'text',...metadata});
    };
    // Reverse document order relative to the new stroke's first occupied cell.
    const lock=scenario==='locks';
    add('right',205,100,{autoMergeLocked:lock});
    let left=add('left',80,100,{autoMergeLocked:lock});
    if(scenario==='paperclip'||scenario==='mixed'){
      add('wave',90,166,{kind:'shape',primitive:'wave'},{primitive:'wave'});
      add('glyph',80,220,{kind:'symbol',primitive:'symbol'},{primitive:'symbol',symbol:{value:'◦'}});
      const ids=['left','wave','glyph'];
      if(scenario==='mixed'){add('sketch',126,155,{}, {sketch:true});ids.push('sketch');}
      left=e.tools.mergeFields(ids);
    }
    if(scenario==='separations')d.separations=[{id:'cut',leftPartIds:['left'],rightPartIds:['right']}];
    left.lines=[{id:'baseline',strokeIds:['left-ink'],bbox:left.bbox,angle:0,baseline:112}];
    add('reference',700,300,{targetNodeId:left.id,targetLineId:'baseline',groupedNodeIds:[left.id]});
    d.rebuildIndexesAndGrid();e.history.clear();
    const reference=new GraphiteEngine(options).document;
    reference.nodes=structuredClone(d.nodes);reference.separations=structuredClone(d.separations);reference.rebuildIndexesAndGrid();
    const before=fieldState(d),index=d.content;
    const fresh=e.addStroke([{x:85,y:105},{x:213,y:109}],{id:'new',preserveInk:true,createdAt:850});
    reference.addNode({id:'incoming',kind:'text',createdAt:fresh.createdAt,strokes:[structuredClone(fresh)],bbox:bboxOfStrokes([fresh])});
    reference.mergeContentNodesByFieldOverlap({...reference.mergeOptions,newNodeIds:new Set(['incoming'])});
    const expected=fieldState(reference);
    expect(reference.content.owner.get(reference.content.find('new')).id).toBe(scenario==='unlocked'?'right':'left');
    expect(fieldState(d)).toEqual(expected);checkGrid(d);
    expect(d.content===index).toBe(true);
    expect(d.content.owner.get(fresh).id).toBe(scenario==='unlocked'?'right':left.id);
    expect(e.history.entries[0].before.contact).toBe(true);
    expect(e.undo()).toBe('stroke');expect(fieldState(d)).toEqual(before);
    expect(e.redo()).toBe('stroke');expect(fieldState(d)).toEqual(expected);checkGrid(d);
  });
}
test('successive joins keep non-adjacent fields, aliases, dependencies and redo offsets in document order',()=>{
  const e=new GraphiteEngine({...config,paddingCells:0}),d=e.document;
  for(const [id,x] of [['a',500],['b',100],['c',1000],['d',300],['e',700],['f',1500]]){
    const s=d.createStroke(ink(x),{id:`ink-${id}`,createdAt:10});
    d.addNode({id,strokes:[s],bbox:s.bbox,createdAt:10,kind:'text'});
  }
  const remote=d.nodeIndex.get('f');
  Object.assign(remote,{targetNodeId:'d',targetLineId:'original',fromNodeId:'d',toNodeId:'e',groupedNodeIds:['b','a','d','e']});
  d.rebuildIndexesAndGrid();
  const index=d.content, spatial=index.prepareSpatial(),baseline=fieldState(d),grid=d.grid;
  const bridge=(x,end,id)=>e.addStroke([{x,y:106},{x:end,y:106}],{id,preserveInk:true});
  bridge(105,310,'first');
  expect(remote.targetNodeId).toBe('b');expect(remote.targetLineId).toBeNull();
  expect([...index.dependents(['d'])]).toEqual([]);expect([...index.dependents(['b'])]).toEqual([remote]);
  bridge(305,715,'second');
  expect(remote.fromNodeId).toBe('a');expect(remote.toNodeId).toBe('a');expect(remote.groupedNodeIds).toEqual(['a']);
  expect(d.nodes.map(n=>n.id)).toEqual(['a','c','f']);
  expect(d.retractFieldAppend(e.history.entries.at(-1),e.lastStrokeChange.field)).toBe(false);
  e.addStroke(ink(1240),{id:'new'});e.addStroke(ink(1510),{id:'later'});
  expect(d.content===index && d.content.spatial===spatial && d.grid===grid).toBe(true);
  expect(index.nodeIds).toEqual(d.nodes.map(n=>n.id));
  expect([...grid.owners.keys()]).toEqual(index.nodeIds);
  expect(index.resolve([...index.direct.keys()])).toEqual(d.getContentStrokes());
  expect(d.nodes.map(n=>index.position(n))).toEqual([0,1,2,3]);
  const end=fieldState(d);checkGrid(d);
  for(let i=0;i<4;i++)expect(e.undo()).toBe('stroke');
  expect(fieldState(d)).toEqual(baseline);
  for(let i=0;i<4;i++)expect(e.redo()).toBe('stroke');
  expect(fieldState(d)).toEqual(end);checkGrid(d);
});
test('pen up publishes one addressable owner and the contact owns its history',()=>{
  const e=new GraphiteEngine(config),d=e.document;
  e.addStroke(ink(100),{id:'first'});
  const field=e.tools.resolver.at({x:108,y:112})[0];
  expect(field).toBeDefined();expect(d.wetStrokes).toHaveLength(0);
  e.addStroke(ink(126),{id:'second'});
  expect(d.getNode(field.id).strokes.map(s=>s.id)).toEqual(['first','second']);
  expect(e.history.undoCount).toBe(2);expect(e.undo()).toBe('stroke');
  expect(d.getNode(field.id).strokes.map(s=>s.id)).toEqual(['first']);checkGrid(d);
  e.undo();expect(d.nodes).toHaveLength(0);e.redo();e.redo();checkGrid(d);
  expect(e.tools.resolver.at({x:133,y:111})[0].id).toBe(field.id);
});
test('local append preserves distant fields, indexes and exact occupancy on every pass',()=>{
  for (const paddingCells of [0,2]) {
    const e=new GraphiteEngine({...config,paddingCells,smoothingCells:2,blockingMaxGapCells:6});
    const d=e.document;e.addStroke(ink(5000));e.addStroke(ink(0));
    const fixed=d.nodes[0],vdb=fixed?.vdb,index=d.content,spatial=index.prepareSpatial(),owners=d.nodeIndex;
    for(let i=1;i<=100;i++){
      e.addStroke(ink(i*18,100+Math.round(14*Math.sin(i/3))));
      expect(d.nodes.length).toBe(2);expect(d.nodes[0]).toBe(fixed);expect(fixed.vdb).toBe(vdb);
      expect(d.content===index && d.content.spatial===spatial && d.nodeIndex===owners).toBe(true);
      if(i%7===0)checkGrid(d);
    }
    checkGrid(d);
  }
});
test('recent raw ink remains eligible for handwriting and for independent arrow gestures',()=>{
  const e=new GraphiteEngine({...config,automaticFormatting:true});
  for(const [i,path] of [[[0,0],[30,0],[30,40]],[[42,0],[47,40],[55,0],[65,40]]].entries())
    e.addStroke(points(path),{createdAt:1000+i*200,startedAt:900+i*200});
  expect(e.getNodes()).toHaveLength(1);expect(e.getContentStrokes().map(s=>s.writingText)).toEqual([true,true]);
  const a=new GraphiteEngine({...config,arrowGestures:true});
  a.addStroke(points([[0,0],[200,0]]),{id:'shaft',createdAt:1000,startedAt:900});
  const arrow=a.addStroke(points([[170,-20],[200,0],[175,25]]),{id:'head',createdAt:1300,startedAt:1200});
  expect(arrow.primitive).toBe('arrow');expect(a.getContentStrokes()).toHaveLength(1);checkGrid(a.document);
});
test('legacy wet ink and a delayed marker stay editable through storage and private recognition',async()=>{
  const opts={...config,automaticFormatting:true,symbols:{enabled:true,mode:'auto'}};
  const old=new GraphiteEngine({...opts,liveFields:false});
  old.addStroke(Array.from({length:49},(_,i)=>({x:20+4*Math.cos(i*Math.PI/24),y:100+4*Math.sin(i*Math.PI/24),t:i*11})),{id:'circle',createdAt:1000});
  const e=new GraphiteEngine(opts);e.load(old.serialize());
  const run=async (engine,operation)=>{
    const result=await recognize(engine,operation);
    if(result.changed)engine.applyBackgroundResult(result,'preview');
  };
  const id=e.tools.resolver.at({x:24,y:100})[0]?.id;expect(id).toBeTruthy();
  await run(e,'settle');expect(e.getContentStrokes()[0].symbol).toBeUndefined();
  const loaded=new GraphiteEngine(opts);loaded.load(e.serialize());
  loaded.addStroke(points([[30,92],[40,108],[50,92],[60,108],[70,92],[80,108]]),{id:'text',createdAt:50000});
  await run(loaded,'preview');
  expect(loaded.document.content.find('circle').symbol?.value).toBe('◦');
  expect(loaded.document.getNode(id)).toBeTruthy();expect(loaded.undo()).toBe('symbols');
  expect(loaded.document.content.find('circle').preserveInk).toBe(true);checkGrid(loaded.document);
});
