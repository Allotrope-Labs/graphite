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
