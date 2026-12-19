const {test,expect}=require('bun:test');
const {makeView}=require('./view-fixture');
const {inkPaintedBounds}=require('../src/ink-outline');
function scene(){
  const v=makeView(),d=v.engine.document;
  const strokes=Array.from({length:700},(_,i)=>d.createStroke([{x:i*18,y:10},{x:i*18+12,y:14}],{id:`s${i}`}));
  d.addNode({id:'one',kind:'drawing',bbox:{minX:0,minY:10,maxX:12600,maxY:14},strokes});
  d.rebuildIndexesAndGrid();v.viewportMode='strokes';v.viewportDiagnostics=true;v.zoom=1;
  v.flashcards.layout=()=>({box:{minX:0,minY:0,maxX:400,maxY:100},scroll:{},left:0,top:0});
  v.renderAll();return v;
}
test('panning within one field keeps document order, independent pin owners, wet ink and bounded DOM',()=>{
  const v=scene(),d=v.engine.document,all=d.nodes[0].strokes,ink=v.viewportScheduler.ink;
  const release=ink.pin('tool',['s699']),other=ink.pin('menu',['s699']);
  for(const x of [50,900,2300,7600,3400,110,10]){
    v.syncNodeWindow({minX:x,minY:0,maxX:x+400,maxY:100});
    expect(v.strokePaths.size).toBeLessThan(120);expect(v.strokePaths.has('s699')).toBe(true);
    const mounted=all.filter(s=>v.strokePaths.has(s.id));
    for(const s of all)if(s.points[0].x>=x&&s.points[0].x<=x+400)expect(v.strokePaths.has(s.id)).toBe(true);
    expect(v.renderedNodes.get('one').strokes).toEqual(mounted);
    expect(v.pathCache.size).toBe(v.strokePaths.size);release();
  }
  other();v.syncNodeWindow({minX:0,minY:0,maxX:400,maxY:100});
  expect(v.strokePaths.has('s699')).toBe(false);expect(ink.pins.size).toBe(0);
  expect(v.viewportLog.every(e=>!e.missed.length)).toBe(true);
  v.viewportMode='strokes-shadow';v.renderAll();expect(v.strokePaths.size).toBe(700);
  v.viewportMode='auto';v.renderAll();expect(v.strokePaths.size).toBeLessThan(60);
  v.viewportMode='full';v.renderAll();expect(v.strokePaths.size).toBe(700);
});
test('paint bounds include isolated cap and cubic arrow control hull',()=>{
  const p={x:1,y:2};expect(inkPaintedBounds({points:[p]},2).maxX).toBeCloseTo(2.01,8);
  const arrow={shaft:[p,p],head:[p,p],shaftCurve:[p,{x:-120,y:4},{x:300,y:4},p]};
  const b=inkPaintedBounds({primitive:'arrow',points:[p],arrow},2);
  expect(b.minX).toBeLessThan(-120);expect(b.maxX).toBeGreaterThan(300);
});

test('auto keeps compact pages stable across a round trip, but still reacts to edits and growth',()=>{
  const v=scene(), d=v.engine.document, node=d.nodes[0];
  v.viewportDiagnostics=false;v.viewportMode='auto';
  v.flashcards.layout=()=>({box:{minX:0,minY:0,maxX:4100,maxY:300},scroll:{},left:0,top:0});
  v.renderAll();
  const paths=new Map(v.strokePaths),scheduler=v.viewportScheduler;
  expect(paths.size).toBe(700);
  const plan=scheduler.plan;
  scheduler.plan=()=>{throw Error('replanned a pure camera move');};
  for(const x of [0,1300,3000,8700,5400,300,0])v.syncNodeWindow({minX:x,minY:0,maxX:x+4100,maxY:300});
  expect(v.viewportScheduler===scheduler).toBe(true);
  for(const [id,path] of paths)expect(v.strokePaths.get(id)===path).toBe(true);
  scheduler.plan=plan;
  const stroke=node.strokes[0];stroke.points=[{x:11,y:13},{x:16,y:21}];
  v.syncNodeWindow(v.flashcards.viewport(),false,[],new Set([node]));
  expect(v.strokePaths.get(stroke.id).getAttribute('d')).toContain('11 13');
  for(let i=700;i<1300;i++){
    const s=d.createStroke([{x:18*i,y:10},{x:18*i+10,y:16}],{id:`s${i}`});
    node.strokes.push(s);scheduler.ink.add(node,s,i,()=>2);
  }
  v.syncNodeWindow({minX:22000,minY:0,maxX:23400,maxY:300});
  expect(v.strokePaths.has('s1299')).toBe(true);
  expect(v.strokePaths.size).toBeLessThan(120);
  expect(v.viewportMode).toBe('auto');
});

test('duplicate scroll callbacks retain the predicted strip and still update pins',()=>{
  const v=scene(),ink=v.viewportScheduler.ink;
  ink.camera=null;
  const box={minX:0,minY:0,maxX:400,maxY:100},next={...box,minX:40,maxX:440};
  ink.query(v,box,[],'strokes',0);
  const paths=plan=>plan.groups.get(v.engine.document.nodes[0]).map(s=>s.id);
  const projected=paths(ink.query(v,next,[],'strokes',10));
  expect(projected).toContain('s50');
  const release=ink.pin('selection',['s699']);
  expect(paths(ink.query(v,next,[],'strokes',12))).toEqual([...projected,'s699']);
  release();
  expect(paths(ink.query(v,next,[],'strokes',15))).toEqual(projected);
  expect(paths(ink.query(v,next,[],'strokes',200))).not.toContain('s50');
});

test('auto budgets use indexed counts even after an in-place edit and removal',()=>{
  const v=scene(), ink=v.viewportScheduler.ink, s=ink.records.get('s0').stroke;
  const points=ink.points,characters=ink.characters;
  s.points=Array(11000).fill({x:10,y:12});s.inkDynamics={};
  ink.relocate([s],()=>2);
  expect(ink.points).toBe(points+10998);
  expect(ink.fits()).toBe(false);
  s.points=[];
  ink.remove(s.id);
  expect(ink.points).toBe(points-2);
  expect(ink.characters).toBe(characters-88);
  expect(ink.fits()).toBe(true);
});
