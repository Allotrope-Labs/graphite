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

test('a pane flushes input before the camera and viewport; cancellation survives a popout',()=>{
  const {RenderFrames}=require('../src/render-frames');
  const window=()=>({frames:new Set(),requestAnimationFrame(f){this.frames.add(f);return f;},cancelAnimationFrame(f){this.frames.delete(f);},
    tick(t){const batch=[...this.frames];this.frames.clear();for(const f of batch)f(t);}});
  const a=window(),b=window(),q=new RenderFrames(a),calls=[];
  const stale=q.request('viewport',()=>calls.push('stale'));
  q.request('camera',t=>{
    q.cancel(stale);calls.push(t);q.request('viewport',()=>calls.push(q.time));
    q.request('camera',t=>calls.push(t));
  });
  q.request('input',()=>calls.push('pen'));
  expect(a.frames.size).toBe(1);a.tick(100);
  expect(calls).toEqual(['pen',100,100]);expect(q.time).toBeNull();
  q.rebind(b);expect(a.frames.size).toBe(0);b.tick(101);
  expect(calls).toEqual(['pen',100,100,101]);
  q.request('background',()=>calls.push('cancelled'));q.dispose();expect(b.frames.size).toBe(0);
});

test('camera snapshot uses the actual rounded position, pane offset and subpixel correction',()=>{
  const {readCamera,cameraLayout}=require('../src/render-frames');
  const view={renderFrames:{},canvasOrigin:{x:-100,y:-200},zoom:2,cameraOffset:{x:.25,y:-.25},maxCameraLeft:w=>500-w,
    svg:{getBoundingClientRect:()=>({left:14.25,top:28.75})},scrollEl:{clientWidth:400,clientHeight:300,scrollHeight:700,
      scrollLeft:6,scrollTop:35,getBoundingClientRect:()=>({left:20,top:40,right:420,bottom:340})}};
  const state=readCamera(view);
  expect([state.maxLeft,state.maxTop]).toEqual([100,400]);
  state.left=10.5;state.top=100.75;
  expect(cameraLayout(view).box).toEqual({minX:-94.75,minY:-161.625,maxX:105.25,maxY:-11.625});
  view.panInertia={animation:{}};expect(cameraLayout(view)).toBeNull();
});

test('camera stamps are consumed once; visible paths and pins beat the budget, retention expires in slices',()=>{
  const v=scene(),scheduler=v.viewportScheduler,ink=scheduler.ink;
  scheduler.mode='auto';v.viewportDiagnostics=false;ink.camera=null;
  v.renderFrames={period:8,time:200};v.flashcards.requestViewport=()=>{};
  const move=(x,t,width=400)=>{
    v.cameraStamp=t;v.renderFrames.time=t+90;
    v.syncNodeWindow({minX:x,minY:0,maxX:x+width,maxY:100});
    expect(v.cameraStamp).toBeUndefined();expect(v.pathCache.size).toBe(v.strokePaths.size);
    for(const {stroke} of ink.index.query({minX:x,minY:0,maxX:x+width,maxY:100}))expect(v.strokePaths.has(stroke.id)).toBe(true);
  };
  move(0,100,3400);move(30,116,3400);
  expect(ink.camera.time).toBe(116);expect(ink.camera.forecast.minX).toBeCloseTo(217.5);
  move(40,116,3400);expect(ink.camera.forecast).toBeNull();
  const unpin=ink.pin('selection',['s699']);move(8000,500);
  expect(v.strokePaths.has('s699')).toBe(true);expect(v.strokePaths.has('s0')).toBe(true);
  unpin();const before=v.strokePaths.size;move(8000,1100);
  expect(v.strokePaths.size).toBeGreaterThanOrEqual(before-96);
  for(let i=0;i<5;i++)move(8000,1700+i*16);
  expect(v.strokePaths.has('s0')).toBe(false);expect(v.strokePaths.has('s699')).toBe(false);
  scheduler.cancelWindowWork();
});

test('a tile miss cannot consume the SVG continuation or its eviction wake-up',()=>{
  const {InkTiles,tilesFor}=require('../src/ink-tiles'),{RenderFrames}=require('../src/render-frames');
  const v=scene(),scheduler=v.viewportScheduler,ink=scheduler.ink;
  scheduler.mode='auto';v.viewportDiagnostics=false;ink.camera=null;
  const frames=v.renderFrames=new RenderFrames(v.svg.ownerDocument.defaultView);
  frames.period=4;
  const box={minX:8000,minY:0,maxX:8400,maxY:100};
  v.flashcards.layout=()=>({box,scroll:{},left:0,top:0});
  const tiles=v.inkTiles=new InkTiles(v,'');tiles.bind(ink,'day');
  // The camera has already requested a bitmap, but no worker reply arrives
  // while the visible vectors, overscan and removals are being scheduled.
  tiles.lastBox=box;tiles.dpr=1;tiles.dense=tiles.waiting=true;
  tiles.inflight.set(1,{tile:tilesFor(box,1,4)[0]});
  try{
    v.flashcards.requestViewport();frames.flush(10);
    expect(v.strokePaths.has('s0')).toBe(true);expect(v.strokePaths.has('s450')).toBe(true);
    expect(frames.pending()).toBe(true);
    for(let t=18;t<100&&frames.pending();t+=8)frames.flush(t);
    const deadline=scheduler.wakeAt;expect(Number.isFinite(deadline)).toBe(true);
    scheduler.cancelWindowWork();v.flashcards.requestViewport();frames.flush(deadline+10);
    expect(v.strokePaths.has('s0')).toBe(false);expect(ink.budget.expiry.size).toBe(0);
    expect(v.strokePaths.has('s450')).toBe(true);expect(frames.pending()).toBe(false);
  }finally{scheduler.cancelWindowWork();tiles.reset();frames.dispose();}
});
