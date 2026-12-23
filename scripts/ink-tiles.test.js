const {test,expect}=require('bun:test');
const {runInNewContext}=require('node:vm');
const {join}=require('node:path');
const {InkTiles,TileCache,tilesFor,pack}=require('../src/ink-tiles');
const {prepareStrokePath}=require('../src/ink-outline');
const {StrokeViewport}=require('../src/stroke-viewport');
const {RenderFrames}=require('../src/render-frames');

const box={minX:0,minY:0,maxX:512,maxY:512};
const bitmap=()=>({width:516,height:516,closed:0,close(){this.closed++;}});
function stroke(id,x=10){
  return {id,points:[{x,y:20},{x:x+10,y:25},{x:x+20,y:30}],ink:{version:1,penType:'handwriting',width:2,color:'#01aBcD'},
    inkDynamics:{version:1,profile:'handwriting-v1',source:'pressure',factors:[.25,.5,1]}};
}

test('tile edges include the sampling gutter, phase and exact geometry are independent keys',()=>{
  const [left,right]=tilesFor({...box,minX:-512},1,2);
  expect(left.box).toEqual({minX:-514,minY:-2,maxX:2,maxY:514});
  expect(right.box.minX).toBe(-2);
  expect(tilesFor(box,1,1,0,0,true)[0].key).not.toBe(right.key);
  const t=tilesFor({...box,minX:.25,minY:.75},1,1,.25,.75,true)[0];
  expect([t.left,t.top]).toEqual([.25,.75]);
  expect(tilesFor(box,2,3)).toEqual([]);
  expect(tilesFor({...box,maxX:Infinity},1,100)).toEqual([]);
});

test('LRU closes replaced and evicted bitmaps once; editing the seam expires both neighbours',()=>{
  const cache=new TileCache(2*516*516*4),[a,b,c]=tilesFor({...box,maxX:1536},1,3);
  const x=bitmap(),y=bitmap(),z=bitmap(),replacement=bitmap();
  cache.put(a,x);cache.put(b,y);cache.touch(a.key);cache.put(c,z);
  expect([x.closed,y.closed,z.closed]).toEqual([0,1,0]);
  cache.put(a,replacement);expect(x.closed).toBe(1);
  cache.put(c,null);expect(z.closed).toBe(1);
  const other=bitmap();cache.put(b,other);
  cache.invalidate({minX:510,minY:8,maxX:511,maxY:10});
  expect([other.closed,replacement.closed,cache.bytes]).toEqual([1,1,0]);
  expect([...cache.items.keys()]).toEqual([c.key]);
  for(let i=0;i<300;i++)cache.put({key:i},null);
  expect(cache.items.size).toBe(256);
  cache.invalidate();expect(cache.items.size).toBe(0);
});

function packed(records){
  const iter=pack(records,'#222222',{},r=>r.rank+1);
  let result;do{result=iter.next();}while(!result.done);
  return result.value;
}
test('private tile payload preserves moves, width, pressure and resolved color without recognition history',()=>{
  const a=stroke('a'),b=stroke('b');a.points[2].move=true;a.originalStrokes=[a];b.color='#A02040';
  const payload=packed([a,b].map((stroke,rank)=>({stroke,rank,width:3,count:3})));
  const {items,samples}=structuredClone(payload,{transfer:[payload.samples.buffer]});
  expect(items.map(i=>[i.start,i.end,i.color,i.width])).toEqual([[0,12,'#01abcd',3],[12,24,'#a02040',3]]);
  expect([...samples.slice(0,12)]).toEqual([10,20,0,.25,20,25,0,.5,30,30,1,1]);
  expect(items[0].stroke.originalStrokes).toBeUndefined();
  expect(payload.samples.byteLength).toBe(0);
  expect(a.points[2].x).toBe(30);expect(a.inkDynamics.factors).toEqual([.25,.5,1]);
});

test('bundled worker keeps isolated pressure dots, separate runs and canonical curves at the same scale',async()=>{
  const build=await Bun.build({entrypoints:[join(__dirname,'../src/ink-tile-worker.js')],target:'browser',format:'iife'});
  const draws=[],replies=[],self={postMessage(data){replies.push(data);}};
  class Path2D {
    constructor(d){this.d=d;this.arcs=[];}
    moveTo(){} closePath(){}
    arc(x,y,r){this.arcs.push([x,y,r]);}
  }
  class OffscreenCanvas {
    getContext(){return this;} resetTransform(){} clearRect(){} setTransform(){}
    fill(p){draws.push([this.fillStyle,p]);}
    transferToImageBitmap(){return bitmap();}
  }
  runInNewContext(await build.outputs[0].text(),{self,TextDecoder,OffscreenCanvas,Path2D});
  const s=stroke('a');s.points[1].move=true;
  for(const exact of [false,true,false]){
    const data=packed([{stroke:s,count:3,rank:0,width:2}]);
    self.onmessage({data:{...data,id:draws.length,tile:{scale:1,left:0,top:0,exact},size:512,pad:2}});
  }
  expect(replies.map(r=>r.error)).toEqual([undefined,undefined,undefined]);
  expect(draws[0][0]).toBe('#01abcd');
  const arcs=draws[0][1].arcs;
  expect(arcs.some(([x,y,r])=>x===10&&y===20&&r===.25)).toBe(true);
  expect(arcs.some(([x])=>x>10.01&&x<20)).toBe(false);
  expect(arcs.at(-2)).toEqual([30,30,1]);
  expect(draws[1][1].d).toBe(prepareStrokePath(s,2).d);
  expect(draws[2][1]).toBe(draws[0][1]);
});

// A deterministic window and worker boundary: replies may arrive after a
// reset or in a different order, and timeouts do not need a real 10s wait.
function fixture(){
  const timers=new Set(),frames=new Set(),sent=[],restored=[];
  const classes=()=>{const names=new Set();return {add:name=>names.add(name),remove:name=>names.delete(name),contains:name=>names.has(name)};};
  const w={devicePixelRatio:1,Blob,URL,getComputedStyle:()=>({stopColor:'#aaaaaa'}),
    requestAnimationFrame(f){frames.add(f);return f;},cancelAnimationFrame(f){frames.delete(f);},
    setTimeout(f){timers.add(f);return f;},clearTimeout(f){timers.delete(f);},
    Worker:class {postMessage(data){sent.push(data);}terminate(){this.stopped=true;}}};
  const tick=()=>{const batch=[...frames];frames.clear();for(const fn of batch)fn((view.renderFrames.last||0)+10);};
  const node={strokes:[stroke('a'),stroke('b',600),stroke('c',1100)]},doc={nodes:[node]};
  const ink=new StrokeViewport(doc,()=>2),view={engine:{document:doc},viewportScheduler:{ink},zoom:1,
    svg:{ownerDocument:{defaultView:w}},nodeGroup:{style:{opacity:'.8'},classList:classes(),hasAttribute:()=>false},canvasOrigin:{x:0,y:0},
    nodeViewport:{order:new Map([[node,0]]),pinned:[]},renderFrames:new RenderFrames(w),
    inkPaints:{defs:{querySelector:()=>({})},bind(){}},cameraLayout:()=>({box}),syncNodeWindow:b=>restored.push(b)};
  const tiles=new InkTiles(view,'');tiles.bind(ink,'day');tiles.dpr=1;
  function show(){
    tiles.canvas={style:{},classList:classes()};tiles.ctx={clearRect(){},drawImage(){}};
    const [tile]=tilesFor(box,1,1);tiles.cache.put(tile,bitmap());tiles.draw(box,[tile],1,1);tiles.deferred=true;
    expect(tiles.canvas.classList.contains('is-visible')).toBe(true);
    expect(view.nodeGroup.classList.contains('is-rasterized')).toBe(true);
    expect(view.nodeGroup.style.opacity).toBe('.8');
  }
  function send(){
    tiles.request(tilesFor({...box,maxX:1536},1,3),[]);
    for(let i=0;i<10&&sent.length<2;i++)tick();
    expect(sent.length).toBe(2);return tiles.worker;
  }
  return {view,ink,node,tiles,sent,send,timers,frames,show,restored};
}

test('closed cards and links keep complete tiles; missing coverage, reveals and edits restore SVG',()=>{
  const {tiles,view,ink,node,show,restored}=fixture();
  node.strokes[0].sketch=true;ink.relocate([node.strokes[0]],()=>2);
  const card={id:'frame',owner:node.strokes[0],box},layer={parentNode:view.zoomGroup={}},group={parentNode:layer};
  const polygon={parentNode:group,classList:{contains:()=>false}},guard={group,polygon,owner:card.owner};
  const renderer={layer,guards:new Map([[card.id,guard]])};
  view.engine.document.flashcards=[{}];view.flashcards={cards:[card],ownerIds:new Set(['a']),renderer};
  view.linkVisualIds=new Set(['b']);
  expect(tiles.records(ink,{box:{...box,maxX:1536}}).map(r=>r.stroke.id)).toEqual(['b','c']);
  show();expect(tiles.viewport(box,true,false)).toBe(true);
  group.parentNode=null;
  expect(tiles.viewport(box,true,false)).toBe(false);expect(restored).toEqual([box]);group.parentNode=layer;
  const cards=view.flashcards;
  for(const block of [{sketchMode:true},{sketchFadeUntil:Infinity},{flashcards:{cards:[]}},
      {flashcards:{...cards,transitions:new Map([['frame',{}]])}},{flashcards:{...cards,revealed:new Set(['frame'])}},
      {flashcards:{...cards,renderer:{layer,guards:new Map()}}},{flashcards:{...cards,cards:[{...card,transform:{dy:2}}]}}]){
    const old={...view};Object.assign(view,block);show();expect(tiles.viewport(box,true,false)).toBe(false);
    for(const key of Object.keys(block))view[key]=old[key];
  }
  node.strokes[0].comment=true;ink.relocate([node.strokes[0]],()=>2);
  show();expect(tiles.viewport(box,true,false)).toBe(false);tiles.reset();
});

test('worker uses the SVG link paint unless the stroke has an assigned color',()=>{
  const {tiles,view,node,send,sent}=fixture();
  view.linkVisualIds=new Set(['a','b']);node.strokes[1].color='#bb3311';
  view.inkPaints.linkStop={};
  tiles.win.getComputedStyle=stop=>({stopColor:stop===view.inkPaints.linkStop?'rgb(20, 45, 99)':'#222222'});
  send();expect(sent.map(job=>job.items[0].color)).toEqual(['rgb(20, 45, 99)','#bb3311']);
  tiles.invalidateTheme('night');expect(tiles.linkColor).toBeNull();tiles.reset();
});

test('tutorial preview occupies the compiled ink slot and omits replaced founders',()=>{
  const {tiles,view,ink,node}=fixture(),order=[],attrs={};
  view.fundingWidget={unsubscribe(){}};view.foundersLayer={plan:{hidden:new Set(['b'])}};
  view.zoomGroup={insertBefore:(el,before)=>order.push([el,before])};
  view.svg.ownerDocument.createElementNS=()=>({setAttribute(k,v){attrs[k]=v;},appendChild(c){c.parentNode=this;},remove(){order.pop();}});
  view.svg.ownerDocument.createElement=()=>({style:{},setAttribute(){},addEventListener(){},classList:view.nodeGroup.classList,
    getContext:()=>({clearRect(){},drawImage(){}})});
  expect(tiles.records(ink,{box:{...box,maxX:1536}}).map(r=>r.stroke)).toEqual([node.strokes[0],node.strokes[2]]);
  const [tile]=tilesFor(box,1,1);tiles.cache.put(tile,bitmap());view.zoom=2;
  tiles.draw(box,[tile],2,1);expect(tiles.viewport(box,true,false)).toBe(true);
  expect(order).toEqual([[tiles.canvas.parentNode,view.nodeGroup]]);expect(attrs.transform).toBe('translate(0 0) scale(0.5)');
  tiles.reset();expect(order).toHaveLength(0);
});

test('slow link motion uses complete tiles and places the destination pulse below them',()=>{
  const {tiles,view,ink,node}=fixture(),order=[view.nodeGroup];
  const {StrokeLinkNavigation}=require('../src/stroke-links/navigation');
  const svg=()=>({setAttribute(){},appendChild(){},classList:view.nodeGroup.classList,remove(){order.splice(order.indexOf(this),1);}});
  view.svg.ownerDocument.createElementNS=svg;
  view.svg.ownerDocument.createElement=()=>({style:{},setAttribute(){},addEventListener(){},classList:view.nodeGroup.classList,
    getContext:()=>({clearRect(){},drawImage(){}})});
  view.nodeGroup.parentNode=view.zoomGroup={insertBefore:(el,before)=>order.splice(order.indexOf(before),0,el)};
  const navigation=new StrokeLinkNavigation(view,svg);
  view.strokeLinks={navigation};navigation.motion={};view.motionQuery={matches:true};
  view.engine.widths={bounds:()=>box};view.inkTiles=tiles;
  ink.load={paths:800};tiles.lastBox={...box,minY:1,maxY:513};
  const [tile]=tilesFor(box,1,1);tiles.cache.put(tile,bitmap());
  expect(tiles.viewport(box,true,false)).toBe(true);expect(tiles.foreign).toBeTruthy();
  navigation.showHighlight([node.strokes[0]]);
  expect(order).toEqual([navigation.highlight,tiles.foreign,view.nodeGroup]);
  const release=ink.pin('tool',['a']);
  expect(tiles.viewport(box,true,false)).toBe(false);expect(tiles.showing).toBe(false);
  release();tiles.reset();
});

test('a pause on sparse trailing paper prefetches even a slow reverse wheel gesture',()=>{
  const {tiles,ink,view,node,show}=fixture();
  view.engine.document.canvas={mode:'a4-grid'};view.surfaceWidth=512;
  for(let i=3;i<1300;i++)ink.add(node,stroke('row'+i),i,()=>2);
  ink.fine=true;ink.load={paths:0,points:0,weight:0};
  tiles.plan({...box,minY:512,maxY:1024},false);
  expect(tiles.queue.has(tilesFor(box,1,1)[0].key)).toBe(true);
  expect(tiles.showing).toBeFalsy();
  show();tiles.hide(false);view.wheelScroll={};tiles.lastBox={...box,minY:2,maxY:514};
  expect(tiles.viewport(box,true,false)).toBe(true);expect(tiles.showing).toBe(true);tiles.reset();
});

test('in-place relocation retires geometry even when bounds and array identity are unchanged',()=>{
  const {ink,tiles,node}=fixture(),a=node.strokes[0],r=ink.records.get('a'),token=tiles.token(r),before=r.box;
  const [first,second]=tilesFor({...box,maxX:1024},1,2),x=bitmap(),y=bitmap();
  tiles.cache.put(first,x);tiles.cache.put(second,y);
  a.points[1].y+=1;ink.relocate([a],()=>2);
  expect(r.box).toEqual(before);expect(tiles.token(r)).not.toBe(token);
  expect([x.closed,y.closed]).toEqual([1,0]);tiles.reset();
});

test('same-document bind retains only matching tiles, theme and full reset release resources',()=>{
  const {ink,tiles,node,view}=fixture(),[a,b]=tilesFor({...box,maxX:1024},1,2),x=bitmap(),y=bitmap();
  for(const tile of [a,b])tile.tokens=tiles.records(ink,tile).map(r=>tiles.token(r));
  tiles.cache.put(a,x);tiles.cache.put(b,y);
  node.strokes[0].color='#ff0000';
  const next=new StrokeViewport(ink.document,()=>2);view.viewportScheduler.ink=next;
  tiles.bind(next,'day');expect(ink.invalidate).toBeNull();expect([x.closed,y.closed]).toEqual([1,0]);
  tiles.bind(next,'night');expect(y.closed).toBe(1);expect(tiles.cache.bytes).toBe(0);
  tiles.reset();expect(next.invalidate).toBeNull();
});

test('invalidated and terminated worker replies are closed instead of displayed',()=>{
  const {tiles,send,sent,timers,frames}=fixture(),worker=send();
  const respond=(index,image)=>worker.onmessage({data:{id:sent[index].id,bitmap:image}});
  const stale=bitmap(),fresh=bitmap(),late=bitmap();tiles.invalidate({minX:5,minY:5,maxX:40,maxY:40});
  respond(1,fresh);respond(0,stale);
  expect([stale.closed,fresh.closed,tiles.cache.items.size]).toEqual([1,0,1]);
  tiles.reset();respond(1,late);
  expect([late.closed,fresh.closed,timers.size,frames.size]).toEqual([1,1,0,0]);
  expect(worker.stopped).toBe(true);
});

test('a theme change restores SVG, retires old pixels and accepts no stale worker replies',()=>{
  const {ink,tiles,send,sent,show,restored,timers}=fixture(),worker=send();show();
  const token=tiles.token(ink.records.get('a')),previous=tiles.cache.items.values().next().value.bitmap;
  tiles.invalidateTheme('night');
  expect(restored).toEqual([box]);expect(previous.closed).toBe(1);expect(tiles.base).toBeNull();
  expect(tiles.queue.size).toBe(0);expect(tiles.theme).toBe('night');
  for(const {id} of sent){
    const image=bitmap();worker.onmessage({data:{id,bitmap:image}});expect(image.closed).toBe(1);
  }
  expect(tiles.token(ink.records.get('a'))).toBe(token);expect(tiles.worker).toBe(worker);
  expect([timers.size,tiles.inflight.size,tiles.cache.items.size]).toEqual([0,0,0]);tiles.reset();
});

test('a hidden pane stops packing tiles and resumes from the existing cache',()=>{
  const {tiles,frames,sent,show,restored,timers,view}=fixture();show();
  const [here,next]=tilesFor({...box,maxX:1024},1,2);
  tiles.request([here,next],[]);
  expect(frames.size).toBe(1);expect(tiles.queue.size).toBe(1);
  tiles.suspend();
  expect([frames.size,timers.size,tiles.queue.size,restored.length,sent.length]).toEqual([0,0,0,0,0]);
  expect(tiles.cache.items.has(here.key)).toBe(true);
  tiles.request([here,next],[]);
  expect([...tiles.queue.keys()]).toEqual([next.key]);expect(view.renderFrames.pending()).toBe(true);
  tiles.reset();expect(frames.size).toBe(0);
});

test('worker timeout restores the current SVG before discarding the underlay',()=>{
  const {tiles,view,send,show,restored,timers}=fixture(),worker=send();show();
  const canvas=tiles.canvas;timers.values().next().value();
  expect(restored).toEqual([box]);expect(view.nodeGroup.style.opacity).toBe('.8');
  expect(canvas.classList.contains('is-visible')).toBe(false);expect(tiles.disabled).toBe(true);
  expect(view.nodeGroup.classList.contains('is-rasterized')).toBe(false);
  expect([worker.stopped,timers.size,tiles.inflight.size]).toEqual([true,0,0]);
});

test('rapid appends stay above the old bitmap until a later overlapping owner forces SVG',()=>{
  const {tiles,view,ink,node,show,timers,restored}=fixture();show();
  const staged=[];view.svg.ownerDocument.createElementNS=()=>({setAttribute(){},appendChild(p){staged.push(p);},remove(){staged.length=0;}});
  view.zoomGroup={insertBefore(){}};view.createStrokePath=(s,detached)=>({id:s.id,detached});
  for(const id of ['first','second'])ink.add(node,stroke(id),node.strokes.length,()=>2,true);
  expect(staged).toEqual([{id:'first',detached:true},{id:'second',detached:true}]);
  expect(timers.size).toBe(1);expect(tiles.showing).toBe(true);
  const earlier={};view.nodeViewport.order.set(earlier,-1);
  ink.add(earlier,stroke('behind'),0,()=>2,true);
  expect(staged.length).toBe(0);expect(timers.size).toBe(0);expect(restored).toEqual([box]);
  expect(view.nodeGroup.style.opacity).toBe('.8');expect(view.nodeGroup.classList.contains('is-rasterized')).toBe(false);
});
