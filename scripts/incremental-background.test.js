const { test, expect } = require("bun:test");
const path = require("path");
const { GraphiteEngine } = require("../engine");
const { BackgroundEngine } = require("../engine/background");
const { packState, unpackState } = require("../engine/background-state");
const { createBackgroundProcessor } = require("../engine/background-processor");
const { fixture, reconstruct, writingSession, engineFor } = require("./fixtures/page");
const clone = value => structuredClone(value);
const versions = () => ({ points:new WeakMap(), next:0, sent:new Map() });
const state = engine => ({ ...engine.document, symbolSuggestions:[] });

test('versioned fields and metadata replay exact inputs across edits, cancellation, missing packets and restart', () => {
  const e = new GraphiteEngine(), d = e.document, sent = versions(), receiver = new Map();
  for (let i=0;i<4;i++) {
    const s = d.createStroke([{x:20*i,y:1},{x:20*i+10,y:6}],{id:`s${i}`});
    d.addNode({id:`f${i}`,kind:'drawing',strokes:[s],bbox:s.bbox});
  }
  d.strokeTags = [{id:'tags',strokeIds:['s0'],tags:['#first']}];
  d.recognitionProfile = {symbols:{mode:'auto',enabled:false}};
  const read = () => {
    const packet = clone(packState(state(e),sent)), result = unpackState(packet,receiver);
    expect(result).toEqual(unpackState(clone(packState(state(e)))));
    return {packet,result};
  };
  const first = read();
  first.result.nodes[1].bbox = null;
  first.result.nodes[1].strokes[0].color = '#ff7700';
  const warm = read().packet;
  expect(warm.nodes).toHaveLength(0); expect(warm.nodeOrder).toBeUndefined();
  expect(Object.hasOwn(warm,'recognitionProfile')).toBe(false);
  expect(Object.hasOwn(warm,'strokeTags')).toBe(false);
  d.strokeTags[0].tags[0] = '#second'; d.recognitionProfile.symbols.enabled=true;
  d.nodes[0].recognizedText = 'edited'; d.nodes.reverse();
  const changed = read().packet;
  expect(changed.nodes.map(n=>n.id)).toEqual(['f0']); expect(changed.samples.length).toBe(0);
  d.nodes.pop(); d.recognitionProfile = null; read();
  packState(state(e),sent);
  expect(()=>read()).toThrow('Missing worker input revision');
  expect(unpackState(clone(packState(state(e),versions())),receiver).nodes).toEqual(d.nodes);
});

test('compile delta preserves reordered but otherwise unchanged fields in both history directions',()=>{
  const e=new GraphiteEngine(), d=e.document;
  for(let i=0;i<4;i++){
    const stroke=d.createStroke([{x:i*40,y:60},{x:i*40+20,y:81}],{id:`s${i}`});
    d.addNode({id:`n${i}`,kind:'drawing',bbox:stroke.bbox,strokes:[stroke]});
  }
  const before=e.serialize(),nodeOrder=['n2','n0','n3','n1'];
  e.applyBackgroundResult({state:{wetStrokes:[],nodes:[],nodeOrder,removedNodes:[]},changedStrokes:[],grid:{delta:true,owners:new Map()}},'compile');
  const after=e.serialize();expect(d.nodes.map(n=>n.id)).toEqual(nodeOrder);
  e.undo();expect(e.serialize()).toBe(before);e.redo();expect(e.serialize()).toBe(after);
});

test('cancellation during decoding retains all remaining points for a metadata-only retry',async()=>{
  const e=new GraphiteEngine({scratchErase:false}),d=e.document,sent=versions();
  const points=Array.from({length:9000},(_,i)=>({x:i/80,y:Math.sin(i/8),pressure:(i%53)/53,t:i}));
  const ink=d.createStroke(points,{id:'long',preserveInk:true});
  d.addNode({id:'n',kind:'drawing',bbox:ink.bbox,strokes:[ink]});
  const packed=clone(packState(state(e),sent));
  let cancelled=false,decoded=0;
  const samples=packed.samples;
  packed.samples=new Proxy(samples,{get(target,key){
    if(key==='16384')cancelled=true;
    if(key===String(samples.length-1))decoded++;
    return target[key];
  }});
  const processJob=createBackgroundProcessor({yieldTask:async()=>{}});
  const result=await processJob({operation:'preview',options:e.options,packed,isCancelled:()=>cancelled});
  expect(result.cancelled).toBe(true);expect(decoded).toBe(1);
  d.strokeTags=[{id:'tag',strokeIds:['long'],tags:['#edited']}];
  const delta=clone(packState(state(e),sent));
  expect(delta.samples.length).toBe(0);expect(delta.nodes.length).toBe(0);
  const retry=await processJob({operation:'preview',packed:delta});
  const reference=await createBackgroundProcessor()({operation:'preview',options:e.options,packed:clone(packState(state(e),versions()))});
  expect(reference.error).toBeUndefined();expect(retry.error).toBeUndefined();
  for(const key of ['changedStrokes','nodeVdb','nodeGeometry','grid','state'])expect(retry[key]).toEqual(reference[key]);
});

test('a cancelled grid rebuild accepts the input revision but retries with a complete field index',async()=>{
  const e=new GraphiteEngine({cellSize:16,smoothingCells:0,scratchErase:false}),d=e.document,sent=versions();
  for(let i=0;i<310;i++) {
    const stroke=d.createStroke([{x:40,y:i*100},{x:70,y:i*100+24}],{id:`s${i}`,preserveInk:true});
    d.addNode({id:`n${i}`,kind:'drawing',strokes:[stroke],bbox:stroke.bbox});
  }
  const processJob=createBackgroundProcessor({yieldTask:async()=>{}}),original=e.serialize();
  let checks=0;
  const interrupted=await processJob({operation:'preview',options:e.options,packed:clone(packState(state(e),sent)),
    isCancelled:()=>++checks>400});
  expect(interrupted.cancelled).toBe(true);
  expect(e.serialize()).toBe(original);
  const packed=clone(packState(state(e),sent));
  expect(packed.samples.length).toBe(0);expect(packed.nodes).toHaveLength(0);
  const retry=await processJob({operation:'preview',packed});
  const reference=await createBackgroundProcessor()({operation:'preview',options:e.options,packed:clone(packState(state(e),versions()))});
  expect(reference.error).toBeUndefined();expect(retry.error).toBeUndefined();
  for(const key of ['changedStrokes','nodeVdb','nodeGeometry','grid','state'])expect(retry[key]).toEqual(reference[key]);
  e.applyBackgroundResult(retry,'preview');expect(e.serialize()).toBe(original);
});

test('interrupted bake, merge and ellipse steps retry from the accepted input with a new recognition mode',async()=>{
  const e=new GraphiteEngine({cellSize:16,scratchErase:false}),d=e.document;
  const loop=Array.from({length:65},(_,i)=>({x:160+48*Math.cos(i*Math.PI/32),y:160+40*Math.sin(i*Math.PI/32)}));
  const shape={cx:160,cy:160,rx:48,ry:40,rotation:0};
  const s={...d.createStroke(loop,{id:'loop'}),primitive:'ellipse',ellipse:shape,ellipseBase:{...shape},barrier:true};
  d.addNode({id:'circle',kind:'shape',strokes:[s],primitive:'ellipse',ellipse:shape,bbox:s.bbox});
  for(let i=0;i<4;i++)e.addStroke([{x:40,y:300+i*110},{x:60,y:307+i*110}],{id:`ink${i}`,preserveInk:true});
  d.strokeTags=[{id:'tag',strokeIds:['ink0'],tags:['#ink']}];
  const original=e.serialize(),options={...e.options,automaticFormatting:false};
  const reference=await createBackgroundProcessor()({operation:'preview',options,packed:clone(packState(state(e),versions()))});
  expect(reference.error).toBeUndefined();
  for(const [proto,key] of [[GraphiteEngine.prototype,'adaptEllipseSteps'],[d.constructor.prototype,'applyBakeSteps'],[d.constructor.prototype,'mergeFieldSteps']]){
    let suspended=false;
    const sent=versions(),processor=createBackgroundProcessor({yieldTask:async()=>{}}),steps=proto[key];
    try {
      proto[key]=function*(...args){
        let count=0;
        for(const step of steps.apply(this,args)){
          if(++count===(key==='adaptEllipseSteps'?1:3))suspended=true;
          yield step;
        }
      };
      const result=await processor({operation:'compile',options:e.options,packed:clone(packState(state(e),sent)),isCancelled:()=>suspended});
      expect(result.cancelled,key).toBe(true);
    } finally {proto[key]=steps;}
    expect(e.serialize()).toBe(original);
    const packed=clone(packState(state(e),sent));
    expect(packed.samples).toHaveLength(0);expect(packed.nodes).toHaveLength(0);
    const retry=await processor({operation:'preview',options,packed});
    expect(retry.error).toBeUndefined();
    for(const field of ['changedStrokes','nodeVdb','nodeGeometry','grid','state','symbolSuggestions'])expect(retry[field]).toEqual(reference[field]);
  }
});

test('a compiled field wakes an enclosing ellipse and preserves exact VDB, saved order and history',async()=>{
  const e=new GraphiteEngine({cellSize:16,scratchErase:false}),d=e.document;
  const shape={cx:180,cy:140,rx:50,ry:40,rotation:0};
  const loop=Array.from({length:65},(_,i)=>({x:180+50*Math.cos(Math.PI*i/32),y:140+40*Math.sin(Math.PI*i/32)}));
  const s={...d.createStroke(loop,{id:'loop'}),primitive:'ellipse',ellipse:shape,ellipseBase:{...shape},barrier:true};
  d.addNode({id:'ellipse',strokes:[s],bbox:s.bbox,kind:'shape',ellipse:shape,primitive:'ellipse',barrier:true});
  e.adaptEllipses(null,true);
  const saved=d.ellipseGroups().saved;
  expect(saved.settled.has(s)).toBe(true);
  const tail=d.createStroke([{x:185,y:140},{x:305,y:150}],{id:'tail',preserveInk:true});
  tail.ellipseId=s.id;
  d.addWetStroke(tail);
  const before=e.serialize();
  const field={id:'new',kind:'drawing',bbox:tail.bbox,strokes:['tail'],vdb:{cellSize:16,cells:[],boundary:[]}};
  e.applyBackgroundResult({state:{nodes:[field],nodeOrder:['ellipse','new'],removedNodes:[],wetStrokes:[]},changedStrokes:[],
    grid:{delta:true,owners:new Map([['tail',new Set()],['new',d.grid.getOwnerCells('tail')]])}},'compile');
  expect(d.ellipseGroups().saved).toBe(saved);expect(saved.settled.has(s)).toBe(false);
  const groups=d.getEllipseContentGroups(),all=d.ellipseGroups().saved.query(s,new Set());
  expect(all).toEqual(groups);
  const expanded=require('../engine/primitives').expandEllipseToStrokes(shape,[tail],{baseEllipse:shape,ellipseId:s.id,groups});
  const beforeGrowth=d.captureHistoryState();
  expect(e.adaptEllipses()).toBe(1);expect(s.ellipse).toEqual(expanded.ellipse);
  const grid=structuredClone(d.grid.cells);d.nodeFieldCache=new WeakMap();d.rebuildIndexesAndGrid();expect(d.grid.cells).toEqual(grid);
  const after=e.serialize();
  e.history.record({label:'grow',before:beforeGrowth,after:d.captureHistoryState()});
  e.undo();e.undo();expect(e.serialize()).toBe(before);
  e.redo();e.redo();expect(e.serialize()).toBe(after);
});

test("sketch mode protects exact pen input in previews, worker bake and round-trip", async () => {
  const engine = new GraphiteEngine({cellSize:16,automaticFormatting:true,arrowGestures:true,scratchErase:true});
  const process = createBackgroundProcessor(), sent = versions();
  const ink = {version:1,penType:"handwriting",color:"#336699",width:3.5};
  const points = Array.from({length:60},(_,i)=>({x:15+i*3,y:32+(i%3)*.2,t:i*2,pressure:.4}));
  const inkDynamics = {version:1,profile:"handwriting-v1",source:"pressure",factors:points.map(()=>.45)};
  engine.addStroke(points,{id:"sketch",sketch:true,ink,inkDynamics,deferRecognition:true});
  engine.addStroke(points,{id:"ordinary",preserveInk:true});
  for (const operation of ["writing-preview","primitive-preview","preview","compile"]) {
    const result = await process({id:1,operation,options:engine.options,packed:clone(packState(state(engine),sent))});
    expect(result.error).toBeUndefined(); engine.applyBackgroundResult(result,operation);
    const stroke = engine.getContentStrokes().find(s=>s.id==="sketch");
    expect(stroke).toMatchObject({sketch:true,preserveInk:true,ink,inkDynamics,points});
    expect(stroke.primitive).toBeUndefined(); expect(stroke.writingText).toBeUndefined();
  }
  engine.load(engine.serialize());
  expect(engine.getNodes()).toHaveLength(2);
  expect(engine.getContentStrokes().find(s=>s.sketch)).toMatchObject({ink,inkDynamics,points});
});

test("incremental transport sends zero warm points, metadata-only changes, exact move samples and deletions", () => {
  const engine = new GraphiteEngine({ cellSize:16 }), sent = versions(), received = new Map();
  const a = engine.document.createStroke([{x:.123456789,y:2,pressure:.23,t:4.125},{x:8,y:10,pressure:.82,t:12.375,move:true}],{id:"a"});
  engine.document.addWetStroke(a);
  let packed = packState(state(engine),sent), result = unpackState(clone(packed),received);
  expect(packed.samples.length/4).toBe(2); expect(result.wetStrokes[0].points).toEqual(a.points);
  const first = result.wetStrokes[0], points = first.points;
  packed = packState(state(engine),sent); result = unpackState(clone(packed),received);
  expect(packed.samples).toHaveLength(0); expect(packed.strokes).toHaveLength(0);
  expect(result.wetStrokes[0]).toBe(first);
  a.color = "#e05252";
  packed = packState(state(engine),sent); result = unpackState(clone(packed),received);
  expect(packed.samples).toHaveLength(0); expect(packed.strokes[0].points).toBeNull();
  expect(result.wetStrokes[0].points).toBe(points); expect(result.wetStrokes[0].color).toBe(a.color);
  const b = engine.document.createStroke([{x:50,y:60},{x:70,y:80}],{id:"b"}); engine.document.addWetStroke(b);
  packed = packState(state(engine),sent); result = unpackState(clone(packed),received);
  expect(packed.strokes.map(s=>s.id)).toEqual(["b"]); expect(packed.samples.length/4).toBe(2);
  engine.document.removeWetStroke("a");
  packed = packState(state(engine),sent); result = unpackState(clone(packed),received);
  expect(packed.removed).toEqual(["a"]); expect(received.has("a")).toBe(false);
  expect(result.wetStrokes.map(s=>s.id)).toEqual(["b"]);
});

test('transport restores independent wet and current calibration, including shared default templates',()=>{
  const {transferSteps,restoreLists}=require('../engine/background-state');
  const templates=key=>Array.from({length:21},(_,i)=>({id:`${key}-${i}`,strokes:[[[i,-i,.01*i,1.5*i]]]}));
  const defaultTemplates=templates('shared');
  const profile=key=>({symbols:{samples:templates(key),defaultTemplates}});
  const request={options:profile('current'),packed:{recognitionProfile:profile('wet'),nodes:[],strokes:[]}};
  const expected=clone(request),lists={};
  const send=(key,items)=>(lists[key]||=[]).push(...clone(items));
  require('../engine/cooperative').drain(transferSteps(request,send));
  const received=clone(request);
  restoreLists(received,lists);
  expect(received.options).toEqual(expected.options);
  expect(received.packed).toEqual(expected.packed);
  expect(received.options.symbols.defaultTemplates).toBe(received.packed.recognitionProfile.symbols.defaultTemplates);
});

test('calibration is sent in cancellable batches, once for a shared wet profile, and stays warm on retry',async()=>{
  const samples=Array.from({length:97},(_,i)=>({id:`s${i}`,symbol:'•',source:'personal',strokes:[[[i,3,.125,4],[i,4,.375,5]]]}));
  const engine=new GraphiteEngine({symbols:{enabled:false,mode:'off',samples}});
  engine.addStroke([{x:1,y:2},{x:3,y:4}],{preserveInk:true});
  const input=state(engine), profile=input.recognitionProfile;
  expect(profile.symbols).toBe(engine.options.symbols);
  for(const filename of ['../engine/worker.js','../engine-worker.js']){
    const background=new BackgroundEngine(path.resolve(__dirname,filename));
    try {
      const first=background.run('preview',engine.options,input),worker=background.worker;
      const post=worker.postMessage.bind(worker),parts=[],requests=[];
      let interrupt=true;
      worker.postMessage=(message,...args)=>{
        if(message.operation)requests.push(message);
        post(message,...args);
        if(message.items){
          parts.push(message.items);
          if(interrupt)background.cancel();
        }
      };
      const aborted=await first;
      expect(aborted===null).toBe(true);
      expect(parts).toHaveLength(1);
      expect(requests).toHaveLength(0);
      interrupt=false; parts.length=0;
      const retry=await background.run('preview',engine.options,input);
      expect(retry.diagnostics.inputRevision).toBe(1);
      expect(parts.length).toBeGreaterThan(1);
      expect(parts.flat()).toEqual(samples);
      expect(requests[0].options.symbols.samples).toHaveLength(0);
      expect(requests[0].packed.recognitionProfile.symbols.samples).toHaveLength(0);
      expect(engine.options.symbols.samples).toEqual(samples);
      expect(profile.symbols.samples).toEqual(samples);
      parts.length=0;
      const warm=await background.run('compile',engine.options,input);
      expect(warm.diagnostics.matcherGeneration).toBe(retry.diagnostics.matcherGeneration);
      expect(parts).toHaveLength(0);
      expect(requests[1].options).toBeUndefined();
      expect(requests[1].packed.recognitionProfile).toBeUndefined();
      expect(background.worker).toBe(worker);
    } finally {background.close();}
  }
});

test("both workers keep multi-session rankings warm across height, local input, compile and restart", async () => {
  for (const filename of ["../engine/worker.js","../engine-worker.js"]) {
    const engine = engineFor(writingSession(reconstruct(fixture().page))), background = new BackgroundEngine(path.resolve(__dirname,filename));
    try {
      const first = await background.run("preview",engine.options,state(engine)); engine.applyBackgroundResult(first,"preview");
      const second = await background.run("preview",engine.options,state(engine)); engine.applyBackgroundResult(second,"preview");
      expect(second.diagnostics.rankings).toBe(first.diagnostics.rankings);
      const metadata = engine.document.strokeLinks;
      engine.setCanvasHeight(engine.document.canvas.height+1000);
      const height = await background.run("preview",engine.options,state(engine)); engine.applyBackgroundResult(height,"preview");
      expect(height.diagnostics.transferredPoints).toBe(0); expect(height.changedStrokes).toHaveLength(0);
      expect(height.diagnostics.matcherGeneration).toBe(first.diagnostics.matcherGeneration);
      expect(height.diagnostics.rankings).toBe(first.diagnostics.rankings); expect(engine.document.strokeLinks).toBe(metadata);
      engine.document.addWetStroke(engine.document.createStroke([{x:40,y:10000},{x:45,y:10005}],{id:"remote",createdAt:Date.now(),preserveInk:true}));
      const local = await background.run("preview",engine.options,state(engine)); engine.applyBackgroundResult(local,"preview");
      expect(local.diagnostics.transferredPoints).toBe(2);
      expect(local.diagnostics.rankings-first.diagnostics.rankings).toBeLessThan(8);
      engine.applyBackgroundResult(await background.run("compile",engine.options,state(engine)),"compile");
      expect(engine.getContentStrokes().some(s=>s.symbol)).toBe(false);
      const node = engine.getNodes()[0], vdb = node.vdb;
      engine.document.addWetStroke({...engine.document.createStroke([{x:90,y:20000},{x:100,y:20010}],{id:"far"}),preserveInk:true});
      engine.applyBackgroundResult(await background.run("compile",engine.options,state(engine)),"compile");
      expect(engine.document.getNode(node.id)).toBe(node); expect(node.vdb).toBe(vdb);
      background.close();
      const restarted = await background.run("preview",engine.options,state(engine));
      expect(restarted.diagnostics.transferredPoints).toBeGreaterThan(10000);
      expect(restarted.diagnostics.matcherGeneration).toBe(1);
    } finally { background.close(); }
  }
},30000);

test("cancelled cooperative recognition cannot commit speculative strokes and retries match a clean run", async () => {
  const engine = engineFor(writingSession(reconstruct(fixture().page))), sent = versions();
  const before = engine.serialize(); let interrupted = false, yields = 0;
  const processJob = createBackgroundProcessor({ yieldTask:async()=>{ yields++; interrupted=true; } });
  const cancelled = await processJob({id:1,operation:"compile",options:engine.options,packed:clone(packState(state(engine),sent)),isCancelled:()=>interrupted});
  expect(cancelled.cancelled).toBe(true); expect(yields).toBeGreaterThan(0); expect(engine.serialize()).toBe(before);
  const retry = await processJob({id:2,operation:"compile",options:engine.options,packed:clone(packState(state(engine),sent))});
  expect(retry.error).toBeUndefined(); engine.applyBackgroundResult(clone(retry),"compile");
  const direct = engineFor(writingSession(reconstruct(fixture().page))); direct.compileWetStrokes();
  expect(engine.getContentStrokes().map(s=>({id:s.id,points:s.points,primitive:s.primitive})))
    .toEqual(direct.getContentStrokes().map(s=>({id:s.id,points:s.points,primitive:s.primitive})));
},30000);

test("transport failures restart cleanly rather than retaining unsent geometry versions", async () => {
  const engine = new GraphiteEngine({cellSize:16,scratchErase:false}), background = new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try {
    engine.addStroke([{x:0,y:0},{x:300,y:0}],{id:"line"});
    await expect(background.run("preview",engine.options,{...state(engine),symbolSuggestions:[()=>{}]})).rejects.toThrow();
    expect(background.worker).toBeNull();
    const result = await background.run("compile",engine.options,state(engine));
    expect(result.state.nodes[0].primitive).toBe("line"); expect(result.diagnostics.transferredPoints).toBeGreaterThan(0);
  } finally { background.close(); }
});
