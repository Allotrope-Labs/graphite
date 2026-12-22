const { test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { rectanglePolygon, contains, encloses, fragments, bounds, orderCards } = require("../engine/flashcard-geometry");
const { normalizeFlashcards } = require("../engine/flashcards");
const { canCombineSources } = require("../engine/stroke-identity");
const { BackgroundEngine } = require("../engine/background");
const { hash, random, particle, particlesInRect, disperseParticle, countForArea, ParticleCache } = require("../src/flashcards/dust");
const { revealContour, revealRadius, progress, maskOpacity, createRevealMask, dustMaskRadius, createMaskJob } = require("../src/flashcards/reveal");
const path = require("path");

function setup() {
  const engine = new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0, symbols: { enabled: false }, arrowGestures: false });
  const rectangle = createStroke([{x:0,y:0},{x:200,y:0},{x:200,y:100},{x:0,y:100},{x:0,y:0}], { id: "frame", primitive: "rectangle", barrier: true });
  rectangle.primitive = "rectangle"; rectangle.barrier = true;
  engine.document.addWetStroke(rectangle);
  return { engine, rectangle };
}

test("empty rectangle cards keep geometry and VDB untouched; creation/removal are single undo entries", () => {
  const { engine, rectangle } = setup(), points = rectangle.points, grid = engine.document.grid.cells;
  const card = engine.flashcards.create(rectangle.id);
  expect(card.ownerStrokeIds).toEqual([rectangle.id]); expect(engine.history.undoCount).toBe(1);
  expect(engine.getContentStrokes()[0]).toBe(rectangle); expect(rectangle.points).toBe(points); expect(engine.document.grid.cells).toBe(grid);
  expect(engine.flashcards.create(rectangle.id)).toBe(false); expect(engine.flashcards.create("missing")).toBe(false);
  expect(engine.history.undoCount).toBe(1);
  engine.undo(); expect(engine.flashcards.all).toEqual([]); expect(engine.getContentStrokes()).toHaveLength(1);
  engine.redo(); expect(engine.flashcards.get(card.id)).not.toBeNull();
  engine.flashcards.remove(card.id); expect(engine.getContentStrokes()).toHaveLength(1); expect(engine.history.undoCount).toBe(2);
  engine.undo(); expect(engine.flashcards.get(card.id)).not.toBeNull();
});

test("card ownership survives compilation, logical origins, JSON and semantic deletion", () => {
  const { engine, rectangle } = setup(); rectangle.originIds = ["side-a", "side-b"];
  const card = engine.flashcards.create(rectangle.id);
  engine.compileWetStrokes(); expect(engine.flashcards.owner(card)?.primitive).toBe("rectangle");
  const restored = new GraphiteEngine(); restored.load(engine.serialize());
  expect(restored.flashcards.get(card.id)).toEqual(card); expect(restored.flashcards.owner(card)?.id).toBe(rectangle.id);
  restored.document.removeStrokes([rectangle.id]); expect(restored.flashcards.all).toEqual([]);
  const old = new GraphiteEngine(); old.load('{"format":"graphite","version":3,"wetStrokes":[],"nodes":[]}'); expect(old.flashcards.all).toEqual([]);
});

test("batch owner lookup matches individual resolution through aliases, ambiguous owners and compilation", () => {
  const { engine, rectangle } = setup(); rectangle.originIds = ["source-a", "source-b"];
  const card = engine.flashcards.create(rectangle.id);
  const assertOwners = () => {
    const owners = engine.flashcards.owners();
    for (const record of engine.flashcards.all) expect(owners.get(record.id) || null).toBe(engine.flashcards.owner(record));
  };
  assertOwners();
  engine.document.flashcards = [{ ...card, ownerStrokeIds: ["source-a", "source-b"] }]; assertOwners();
  const duplicate = createStroke(rectangle.points, {id:"other-frame"});
  duplicate.primitive="rectangle"; duplicate.originIds=["source-a"]; engine.document.addWetStroke(duplicate);
  assertOwners(); expect(engine.flashcards.owners().get(card.id)).toBeNull();
  duplicate.primitive="ellipse"; assertOwners();
  engine.document.flashcards = [card]; engine.compileWetStrokes(); assertOwners();
});

test("normalization strips runtime data, rejects malformed records, and protects rectangle membership", () => {
  const { engine, rectangle } = setup(), card = engine.flashcards.create(rectangle.id);
  expect(normalizeFlashcards([null, {}, { id: "a", ownerStrokeIds: ["x", "x", 1], revealed: true }, { id: "a", ownerStrokeIds: ["z"] }]))
    .toEqual([{ id: "a", ownerStrokeIds: ["x"], createdAt: 0 }]);
  const other = createStroke([{x:0,y:0},{x:1,y:1}], {id:"other"});
  expect(canCombineSources([rectangle, other], [], [], [card])).toBe(false);
  other.primitive = "ellipse"; engine.document.addWetStroke(other); expect(engine.flashcards.create(other.id)).toBe(false);
});

test("convex rectangle coverage clips sparse crossings, dots and pen lifts using the real polygon", () => {
  const shape = { primitive: "rectangle", points: [{x:50,y:0},{x:100,y:50},{x:50,y:100},{x:0,y:50},{x:50,y:0}] };
  const polygon = rectanglePolygon(shape);
  expect(contains({x:50,y:50},polygon)).toBe(true); expect(contains({x:2,y:2},polygon)).toBe(false);
  expect(rectanglePolygon({...shape,primitive:"ellipse"})).toBeNull();
  expect(rectanglePolygon({...shape,points:[{x:0,y:0},{x:0,y:0},{x:0,y:0},{x:0,y:0}]})).toBeNull();
  const crossing = [{x:-10,y:50},{x:110,y:50}];
  expect(bounds(fragments(crossing,[polygon]))).toEqual({minX:0,minY:50,maxX:100,maxY:50});
  expect(fragments([{x:-10,y:50},{x:110,y:50,move:true}],[polygon])).toEqual([]);
  expect(fragments([{x:50,y:50}],[polygon])).toHaveLength(1);
  expect(fragments(crossing,[polygon],true)).toHaveLength(4);
  expect(orderCards([{id:"parent",polygon:[{x:-10,y:-10},{x:110,y:-10},{x:110,y:110},{x:-10,y:110}]},{id:"child",polygon}]).map(card=>card.id)).toEqual(["child","parent"]);
});

test("bounded nesting checks match exhaustive order for rotated, equal, overlapping and distant rectangles",()=>{
  const cards=Array.from({length:100},(_,i)=>{
    const angle=(i%5)*.3,size=20+(i%12)*20,x=i%4*200,y=Math.floor(i/16)*200;
    const polygon=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>({x:x+(a*Math.cos(angle)-b*Math.sin(angle))*size,y:y+(a*Math.sin(angle)+b*Math.cos(angle))*size}));
    return {id:`c${i}`,polygon};
  });
  cards.push({id:"equal",polygon:cards[0].polygon});
  const exhaustive=cards.map((card,index)=>({...card,order:index,depth:cards.filter(parent=>parent!==card&&encloses(parent.polygon,card.polygon)&&!encloses(card.polygon,parent.polygon)).length}))
    .sort((a,b)=>b.depth-a.depth||a.order-b.order);
  expect(orderCards(cards)).toEqual(exhaustive);
});

test("absolute-time dust is deterministic, bounded and varied across all three opacity groups", () => {
  const seed = hash("card"), opacity = new Set();
  for (let i=0;i<300;i++) {
    const p = particle(seed,i,12345,600,400); expect(p).toEqual(particle(seed,i,12345,600,400));
    expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThan(600); expect(p.y).toBeGreaterThanOrEqual(0); expect(p.y).toBeLessThan(400);
    opacity.add(p.opacity);
  }
  expect([...opacity].sort()).toEqual([.25,.5,.75]); expect(countForArea(1e12)).toBe(2400);
  expect(particle(seed,1,10,600,400)).not.toEqual(particle(seed,1,11,600,400));
});

test("cached broad-phase dust matches the independent uncached sampler exactly, including particle budget and tile order",()=>{
  function reference(seed,rect,seconds,budget,effect) {
    const result=[],expected=Math.max(1,(rect.maxX-rect.minX)*(rect.maxY-rect.minY)*28/128**2),rate=Math.min(1,budget/expected);
    const halo=32+(effect?(24+effect.reach*.6)*(effect.strength??1):0);
    for(let y=Math.floor((rect.minY-halo)/128);y<Math.ceil((rect.maxY+halo)/128);y++)for(let x=Math.floor((rect.minX-halo)/128);x<Math.ceil((rect.maxX+halo)/128);x++) {
      const tileSeed=(seed^Math.imul(x,73856093)^Math.imul(y,19349663))>>>0;
      for(let i=0;i<28;i++) {
        if(random(tileSeed,i,7)>=rate)continue;
        let p=particle(tileSeed,i,seconds,128,128,seed,x*128,y*128,true);p.x+=x*128;p.y+=y*128;
        if(effect)p=disperseParticle(p,effect);
        if(p.x<rect.minX||p.x>=rect.maxX||p.y<rect.minY||p.y>=rect.maxY)continue;
        if(result.length>=budget)return result;result.push(p);
      }
    }
    return result;
  }
  const cache=new ParticleCache(128),seed=hash("cache-parity");
  for(const rect of [{minX:0,minY:0,maxX:10,maxY:10},{minX:-65,minY:100,maxX:600,maxY:500},{minX:1e6,minY:2e6,maxX:1e6+1024,maxY:2e6+768}]) {
    for(const time of [0,12,12345])for(const budget of [0,25,2400])for(const t of [null,0,.2,1]) {
      const effect=t===null?null:{point:{x:(rect.minX+rect.maxX)/2,y:(rect.minY+rect.maxY)/2},reach:240,progress:t,strength:.6};
      expect([...particlesInRect(seed,rect,time,budget,effect,cache)]).toEqual(reference(seed,rect,time,budget,effect));
      expect(cache.tiles.size).toBeLessThanOrEqual(128);
    }
  }
  const tiny={minX:0,minY:0,maxX:10,maxY:10},before=cache.metrics.evaluated;
  [...particlesInRect(seed,tiny,1,2400,null,cache)];expect(cache.metrics.evaluated-before).toBeLessThan(25);
  const built=cache.metrics.builds;[...particlesInRect(seed,tiny,2,2400,null,cache)];expect(cache.metrics.builds).toBe(built);
  const large={minX:0,minY:0,maxX:4096,maxY:3072},beforeLarge=cache.metrics.builds;
  for(let i=0;i<2;i++)expect([...particlesInRect(seed,large,i,2400,null,cache)]).toEqual(reference(seed,large,i,2400,null));
  expect(cache.metrics.builds).toBe(beforeLarge);
  cache.clear();expect(cache.tiles.size).toBe(0);
});

test("Simplex dust stays temporally smooth across ordinary and skipped frames without integration", () => {
  const seed = hash("swirl"), distance = (a,b) => Math.hypot(...["x","y"].map((key,i) => {
    const extent = i ? 400 : 600, delta = Math.abs(a[key]-b[key]); return Math.min(delta,extent-delta);
  }));
  let travel = 0, curvature = 0;
  for (let i=0;i<100;i++) for (const time of [0,10,1000,12345]) {
    const a=particle(seed,i,time,600,400), b=particle(seed,i,time+1/60,600,400), c=particle(seed,i,time+1,600,400);
    expect(distance(a,b)).toBeLessThan(.3); expect(distance(a,c)).toBeLessThan(12);
    travel+=distance(a,c);
    const later=particle(seed,i,time+3,600,400);
    curvature+=Math.abs(distance(a,c)*3-distance(a,later));
    // Sampling a far-future frame must not affect an earlier sample.
    particle(seed,i,time+100000,600,400); expect(b).toEqual(particle(seed,i,time+1/60,600,400));
  }
  expect(travel).toBeGreaterThan(400); expect(curvature).toBeGreaterThan(10);
});

test("the returning veil has a gentle start and finish rather than a first-frame opacity jump", () => {
  const close={kind:"hide",started:100,duration:260}, alpha=time=>progress(close,100+time).eased;
  expect(alpha(0)).toBe(0); expect(alpha(13)).toBeLessThan(.01); expect(alpha(130)).toBe(.5);
  expect(alpha(247)).toBeGreaterThan(.99); expect(alpha(260)).toBe(1);
});

test("visible dust crosses seed-tile edges continuously instead of teleporting inside the card", () => {
  const seed=hash("tile-edges"), rect={minX:0,minY:0,maxX:640,maxY:480};
  const key=p=>`${p.color}:${p.shade}`;
  for(const time of [1,100,12345]) {
    const before=new Map([...particlesInRect(seed,rect,time)].map(p=>[key(p),p]));
    let matched=0;
    for(const p of particlesInRect(seed,rect,time+1/30)) {
      const previous=before.get(key(p));if(!previous)continue;
      expect(Math.hypot(p.x-previous.x,p.y-previous.y)).toBeLessThan(.4);matched++;
    }
    expect(matched).toBeGreaterThan(250);
  }
});

test("tap impulses move dust outward with faster nearby particles and leave opacity to the reveal mask",()=>{
  const effect={point:{x:80,y:50},reach:120,progress:0}, dot={radius:1,opacity:.75,color:.3,shade:.6};
  const near={...dot,x:92,y:66},far={...dot,x:152,y:146};
  const travel=(p,t)=>{const moved=disperseParticle(p,{...effect,progress:t});return Math.hypot(moved.x-p.x,moved.y-p.y);};
  expect(disperseParticle(near,effect)).toBe(near);
  for(const t of [.01,.1,.3,.7]) {
    expect(travel(near,t+.01)-travel(near,t)).toBeGreaterThan(travel(far,t+.01)-travel(far,t));
    const p=disperseParticle(near,{...effect,progress:t});
    expect(p.x).toBeGreaterThan(near.x);expect(p.y).toBeGreaterThan(near.y);
    expect((p.x-80)/(p.y-50)).toBeCloseTo((near.x-80)/(near.y-50),10);
    expect(p.opacity).toBe(near.opacity);
  }
  const center=disperseParticle({...dot,x:80,y:50},{...effect,progress:.5});
  expect(Number.isFinite(center.x)&&Number.isFinite(center.y)).toBe(true);
  expect(Math.hypot(center.x-80,center.y-50)).toBeGreaterThan(10);
  expect(disperseParticle(near,{...effect,progress:1}).opacity).toBe(near.opacity);
  const middle=disperseParticle(near,{...effect,progress:.3});
  disperseParticle(near,{...effect,progress:100});
  expect(disperseParticle(near,{...effect,progress:.3})).toEqual(middle);
  expect(disperseParticle(near,{...effect,progress:.3,strength:0})).toBe(near);
});

test("dust follows the same reveal mask 45ms behind and clears every corner by 400ms",()=>{
  const polygon=rectanglePolygon(setup().rectangle),contour=revealContour("delayed-dust");
  for(const point of [...polygon,{x:100,y:50}]) {
    const reveal={kind:"reveal",point,radius:revealRadius(point,polygon),started:100,duration:400};
    for(const time of [0,44,45,60,100,200,399,400]) {
      const radius=dustMaskRadius(reveal,100+time);
      expect(radius).toBe(reveal.radius*progress(reveal,100+time-45).eased);
      expect(radius).toBeLessThanOrEqual(reveal.radius*progress(reveal,100+time).eased);
      if(time<=45)expect(radius).toBe(0);
    }
    const radius=dustMaskRadius(reveal,500);
    for(const corner of polygon)expect(maskOpacity(contour,(corner.x-point.x)/radius,(corner.y-point.y)/radius)).toBe(1);
  }
});

test("dispersing dust keeps its source tiles across changing crops and obeys the particle budget",()=>{
  const seed=hash("dispersal-crop"),full={minX:0,minY:0,maxX:900,maxY:700},key=p=>`${p.color}:${p.shade}`;
  const effect={point:{x:350,y:300},reach:240,progress:.3},crop={minX:420,minY:180,maxX:650,maxY:440};
  const dots=[...particlesInRect(seed,full,50,2400,effect)];
  const expected=dots.filter(p=>p.x>=crop.minX&&p.x<crop.maxX&&p.y>=crop.minY&&p.y<crop.maxY);
  expect([...particlesInRect(seed,crop,50,2400,effect)]).toEqual(expected);
  const idle=new Map([...particlesInRect(seed,full,50)].map(p=>[key(p),p]));
  expect(expected.some(p=>idle.get(key(p))?.x<crop.minX)).toBe(true);
  for(const budget of [0,1,25,2400]) {
    const sample=[...particlesInRect(seed,full,50,budget,effect)];
    expect(sample.length).toBeLessThanOrEqual(budget);
    expect(sample).toEqual([...particlesInRect(seed,full,50,budget,effect)]);
  }
  expect([...particlesInRect(seed,full,50,2400,{...effect,progress:0})])
    .toEqual([...particlesInRect(seed,full,50)]);
});

test("fixed reveal contours stay connected and clear the farthest corner from every click location", () => {
  const { rectangle }=setup(), polygon=rectanglePolygon(rectangle), contour=revealContour("card");
  expect(contour).toEqual(revealContour("card")); expect(contour).toHaveLength(96);
  expect(Math.max(...contour.map(p=>p.radius))-Math.min(...contour.map(p=>p.radius))).toBeGreaterThan(.1);
  for(const point of [...polygon,{x:100,y:50}]) {
    const radius=revealRadius(point,polygon);
    for (const corner of polygon) expect(maskOpacity(contour,(corner.x-point.x)/radius,(corner.y-point.y)/radius)).toBe(1);
  }
});

test("reveal gradient has a compact smooth tail without hard contour or texture boundaries",()=>{
  const contour=revealContour("feather"),radius=contour[0].radius;
  expect(maskOpacity(contour,0,0)).toBe(1);
  expect(maskOpacity(contour,radius*.74,0)).toBe(1);
  const values=Array.from({length:45},(_,i)=>maskOpacity(contour,radius*(.74+i*.01),0));
  expect(values.filter(v=>v>0&&v<1).length).toBeGreaterThan(40);
  for(let i=1;i<values.length;i++){expect(values[i]).toBeLessThanOrEqual(values[i-1]);expect(values[i-1]-values[i]).toBeLessThan(.035);}
  expect(maskOpacity(contour,radius*1.18,0)).toBe(0);expect(maskOpacity(contour,1.55,1.55)).toBe(0);
});

test("shared reveal geometry preserves every alpha byte of independently evaluated masks",()=>{
  let image;
  const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:value=>{image=value;}};
  const doc={createElement:()=>({getContext:()=>ctx})};
  for(const id of ["first-cold-mask","second-cached-geometry","rotated-frame"]) {
    const mask=createRevealMask(doc,id),contour=revealContour(id);
    expect(mask.canvas.width).toBe(512);expect(mask.factor).toBe(256/164);
    let mismatches=0;
    for(let y=0;y<512;y++)for(let x=0;x<512;x++) {
      const alpha=Math.round(255*maskOpacity(contour,(x+.5-256)/164,(y+.5-256)/164));
      if(image.data[(y*512+x)*4+3]!==alpha)mismatches++;
    }
    expect(mismatches).toBe(0);
  }
});

test("idle-chunked reveal masks preserve all alpha bytes and upload only on completion",()=>{
  let image,uploads=0;
  const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:value=>{image=value;uploads++;}};
  const doc={createElement:()=>({getContext:()=>ctx})},id="chunked-mask",contour=revealContour(id),job=createMaskJob(doc,id,contour);
  for(let i=0;i<127;i++){expect(job.step(4)).toBe(false);expect(uploads).toBe(0);}
  expect(job.step(4)).toBe(true);expect(uploads).toBe(1);
  let mismatches=0;
  for(let y=0;y<512;y++)for(let x=0;x<512;x++)if(image.data[(y*512+x)*4+3]!==Math.round(255*maskOpacity(contour,(x+.5-256)/164,(y+.5-256)/164)))mismatches++;
  expect(mismatches).toBe(0);
});

test("first idle mask chunks share cold polar geometry and safely resume after an abandoned job",()=>{
  const filename=path.resolve(__dirname,"../src/flashcards/reveal.js"),module={exports:{}};
  const context={module,require:require("module").createRequire(filename)};
  require("vm").runInNewContext(require("fs").readFileSync(filename,"utf8"),context);
  const cold=context.module.exports;let uploads=0,image;
  const ctx={createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData:value=>{uploads++;image=value;}};
  const doc={createElement:()=>({getContext:()=>ctx})};
  const abandoned=cold.createMaskJob(doc,"abandoned");
  for(let i=0;i<20;i++)expect(abandoned.step(4)).toBe(false);
  expect(uploads).toBe(0);
  const resumed=cold.createMaskJob(doc,"resumed");let chunks=0;
  while(!resumed.step(4)&&++chunks<260)expect(uploads).toBe(0);
  expect(chunks).toBeGreaterThan(128);expect(chunks).toBeLessThan(260);expect(uploads).toBe(1);
  const contour=revealContour("resumed");let mismatches=0;
  for(let y=0;y<512;y++)for(let x=0;x<512;x++)if(image.data[(y*512+x)*4+3]!==Math.round(255*maskOpacity(contour,(x+.5-256)/164,(y+.5-256)/164)))mismatches++;
  expect(mismatches).toBe(0);
});

test("dust keeps local density on huge cards, stable overlapping tiles and a strict shared budget", () => {
  const seed = hash("huge-card"), a = {minX:100000,minY:200000,maxX:100800,maxY:200600};
  const dots = [...particlesInRect(seed,a,50)], next = {...a,minX:a.minX+128,maxX:a.maxX+128};
  expect(dots.length).toBeGreaterThan(740); expect(dots.length).toBeLessThan(900);
  const shared = dots.filter(p=>p.x>=next.minX), moved = [...particlesInRect(seed,next,50)].filter(p=>p.x<a.maxX);
  expect(shared).toEqual(moved);
  expect([...particlesInRect(seed,a,50,25)].length).toBeLessThanOrEqual(25);
  expect([...particlesInRect(seed,a,50,0)]).toEqual([]);
});

test("a changing camera crop clips the same card-local particles rather than resampling them",()=>{
  const seed=hash("camera-crop"),full={minX:0,minY:0,maxX:900,maxY:700};
  const all=[...particlesInRect(seed,full,50)];
  for(const crop of [full,{minX:220,minY:150,maxX:520,maxY:450},{minX:40,minY:70,maxX:850,maxY:650}]) {
    const expected=all.filter(p=>p.x>=crop.minX&&p.x<crop.maxX&&p.y>=crop.minY&&p.y<crop.maxY);
    expect([...particlesInRect(seed,crop,50)]).toEqual(expected);
  }
});

test("source and bundled workers preserve card-only changes through compile and preview", async () => {
  for(const filename of ["../engine/worker.js","../engine-worker.js"]) {
    const background=new BackgroundEngine(path.resolve(__dirname,filename));
    try {
      const {engine,rectangle}=setup(),card=engine.flashcards.create(rectangle.id);
      const input=()=>({...engine.document.captureState(),canvas:engine.document.canvas});
      engine.applyBackgroundResult(await background.run("compile",engine.options,input()),"compile");
      expect(engine.flashcards.get(card.id)).toEqual(card); expect(engine.flashcards.owner(card)).not.toBeNull();
      engine.flashcards.remove(card.id);
      engine.applyBackgroundResult(await background.run("preview",engine.options,input()),"preview"); expect(engine.flashcards.all).toEqual([]);
    } finally { background.close(); }
  }
});

function textureFixture({ raster = false } = {}) {
  const { FlashcardRenderer } = require("../src/flashcards/renderer"), { prepareStrokePath } = require("../src/ink-outline");
  const { engine, rectangle } = setup(), contexts = [], paths = [], colors = new Map();
  const doc = { defaultView: {} };
  const element = () => ({ style: {}, getAttribute: () => null, setAttribute() {}, ownerDocument: doc });
  doc.createElement = tag => {
    const canvas = { width: 0, height: 0, ownerDocument: doc };
    const calls = [], ctx = { canvas, calls, save() {}, restore() {}, setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, clip() {},
      fill(path) { calls.push(["fill", path]); paths.push(path.d); },
      fillRect(...args) { calls.push(["fillRect", ...args]); }, createRadialGradient() { return { addColorStop() {} }; },
      getImageData(x, y, width, height) { const data = new Uint8ClampedArray(width * height * 4); data[3] = 255; return { data }; } };
    canvas.getContext = () => ctx; contexts.push(ctx); return canvas;
  };
  if (raster) doc.defaultView.Path2D = class { constructor(d) { this.d = d; } };
  const svg = () => element(), view = { engine, svg: element(), toolGroup: element(), strokePaths: new Map(), renderedNodes: new Map(),
    strokeWidth: stroke => engine.widths.width(stroke), nodeHasLinkedInk: () => false, isStrokeVisible: () => true };
  const controller = { view, cards: [], transitions: new Map(), isOpen: () => false }, renderer = new FlashcardRenderer(controller, svg);
  renderer.background = () => "#222222";
  renderer.color = value => {
    if (!colors.has(value)) colors.set(value, typeof value === "string" && /^#[\da-f]{6}$/i.test(value)
      ? value.slice(1).match(/../g).map(channel => parseInt(channel, 16)) : [70, 70, 70]);
    return colors.get(value);
  };
  const record = engine.flashcards.create(rectangle.id), basePolygon = rectanglePolygon(rectangle);
  const card = { id: record.id, owner: rectangle, record, basePolygon, polygon: basePolygon, box: bounds(basePolygon) }; controller.cards = [card];
  const add = (id, x, ink = { version: 1, penType: "handwriting", width: 6, color: "#d05040" }) => {
    const stroke = createStroke([{ x, y: 20 }, { x: x + 30, y: 40 }], { id, preserveInk: true }); stroke.ink = ink;
    stroke.inkDynamics = { version: 1, profile: "handwriting-v1", source: "pressure", factors: [.2, 1] };
    engine.document.addWetStroke(stroke); renderer.content = null; return stroke;
  };
  const texture = () => { const entry = renderer.texture(card); renderer.cache.set(card.id, entry); return entry; };
  return { renderer, view, engine, card, add, texture, contexts, paths, prepareStrokePath };
}

test("flashcard palettes sample filled handwriting with saved width and color without copying answer paths into the cover", () => {
  const { renderer, add, texture, paths, prepareStrokePath } = textureFixture({ raster: true });
  const stroke = add("saved-outline", 20), entry = texture();
  expect(paths).toEqual([prepareStrokePath(stroke, 6).d]);
  expect(entry.palette.dominant[0]).toBe("rgb(208,80,64)");
  expect(renderer.sampleCanvas).not.toBe(entry.canvas);
  expect(entry.canvas.getContext().calls.some(call => call[0] === "fill")).toBe(false);
  expect(entry.canvas.getContext().calls.some(call => call[0] === "fillRect")).toBe(true);
});

test("flashcard sampling includes handwriting painted into a card from outside the centerline bounds", () => {
  const { renderer, add, card, texture, paths, prepareStrokePath } = textureFixture({ raster: true });
  const stroke = add("outside-centerline", -32); // Last center is x=-2; its round nib reaches x=1.
  expect(renderer.candidates(card)).toContain(stroke);
  texture(); expect(paths).toContain(prepareStrokePath(stroke, 6).d);
});

test("flashcard caches invalidate for saved ink, handwriting dynamics, highlights and theme", () => {
  const { renderer, view, engine, add, texture } = textureFixture({ raster: true }), stroke = add("cached-outline", 20);
  let previous = texture(); expect(texture()).toBe(previous);
  for (const edit of [
    () => { stroke.ink = { ...stroke.ink, width: 4, color: "#204080" }; },
    () => { stroke.inkDynamics = { ...stroke.inkDynamics, factors: [1, .2] }; },
    () => { engine.document.highlightRevision++; },
    () => { view.colorThemeKey = "new-theme"; },
    () => { renderer.themeRevision++; }
  ]) {
    edit(); const next = texture(); expect(next).not.toBe(previous); expect(texture()).toBe(next); previous = next;
  }
});

test("flashcard textures survive SVG window eviction but distinguish missing paths and changed paints", () => {
  const { renderer, view, add, texture } = textureFixture({ raster: true });
  const stroke = add("remounted-answer", 20);
  renderer.style = element => element?.style;
  const mount = fill => view.strokePaths.set(stroke.id, {style:{fill}});
  const missing = texture();
  mount("#d05040"); const mounted = texture(); expect(mounted).not.toBe(missing);
  const first = view.strokePaths.get(stroke.id);
  view.strokePaths.clear(); mount("#d05040");
  expect(texture()).toBe(mounted); expect(mounted.signature).not.toContain(first);
  mount("#22aa44"); const recolored = texture();
  expect(recolored).not.toBe(mounted); expect(recolored.palette.dominant[0]).toBe("rgb(34,170,68)");
});

test("flashcard highlighter sampling uses visible active coverage once before handwriting", () => {
  const { highlightsPath } = require("../src/highlights/renderer"), { HIGHLIGHT_COLOR } = require("../engine/highlight-geometry");
  const { renderer, view, engine, add, texture, paths, prepareStrokePath } = textureFixture({ raster: true }), stroke = add("over-highlight", 20);
  const mark = engine.highlights.add([{ x: 10, y: 30 }, { x: 100, y: 30 }], { id: "visible-mark" });
  engine.highlights.add([{ x: 20, y: 60 }, { x: 80, y: 60 }], { id: "hidden-mark" });
  engine.document.highlights.push({ ...mark, id: "reserve-mark", fragments: mark.fragments.map(fragment => ({ ...fragment,
    id: "reserved-" + fragment.id, placement: { kind: "reserve", reserveId: "archived" } })) });
  view.isHighlightFragmentVisible = (fragment, owner) => owner.id !== "hidden-mark";
  const entry = texture();
  expect(paths).toEqual([highlightsPath([mark]), prepareStrokePath(stroke, 6).d]);
  expect(entry.palette.accents.some(accent => accent.color === `rgb(${renderer.color(HIGHLIGHT_COLOR).join(",")})`)).toBe(true);
  view.isHighlightFragmentVisible = () => false;
  expect(texture()).not.toBe(entry);
});
