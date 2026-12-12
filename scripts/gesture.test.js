const {test,expect}=require("bun:test");
const path=require("path");
const {tokenizeGesture,gestureDistance,penPaths}=require("../engine/gesture-tokens");
const {GestureGrammar,gestureStructure,trainingPrograms}=require("../engine/gesture-grammar");
const {DEFAULT_TEMPLATES}=require("../engine/symbol-catalog");
const {SymbolMatcher}=require("../engine/symbol-matcher");
const {cleanSample,normalizeSymbolSettings,exportSamples,importSamples}=require("../engine/symbol-templates");
const {GraphiteEngine}=require("../engine");
const {BackgroundEngine}=require("../engine/background");
const training=require("../engine/handwriting-profiles.json");
const negative=require("./ink-negative-fixtures");
const seed=symbol=>(DEFAULT_TEMPLATES.templates.find(s=>s.symbol===symbol)||require("../engine/symbol-vectors.json").templates.find(s=>s.symbol===symbol)).strokes;
const ink=(symbol,scale=.5,angle=0)=>seed(symbol).map(p=>p.map(([x,y],i)=>({
  x:300+scale*(x*Math.cos(angle)-y*Math.sin(angle)),y:300+scale*(x*Math.sin(angle)+y*Math.cos(angle)),t:i*17,pressure:.7
})));

test("trajectory sampling preserves pen order and direction without event-density, scale or timing bias",()=>{
  const strokes=[[[0,0],[20,40],[80,0]],[[0,60],[100,60]]];
  const a=tokenizeGesture(strokes);
  const dense=strokes.map(p=>p.flatMap((q,i)=>i===p.length-1?[q]:Array.from({length:13},(_,j)=>[
    q[0]+(p[i+1][0]-q[0])*j/13,q[1]+(p[i+1][1]-q[1])*j/13
  ])).map(([x,y],i)=>({x:800+x*3,y:-300+y*3,pressure:i%2,t:i*i})));
  const before=JSON.stringify(dense);
  expect(gestureDistance(a,tokenizeGesture(dense))).toBeLessThan(1e-10);
  expect(gestureDistance(a,tokenizeGesture(strokes.slice().reverse()))).toBeGreaterThan(.25);
  expect(gestureDistance(a,tokenizeGesture(strokes.map(p=>p.slice().reverse())))).toBeGreaterThan(.25);
  expect(a.paths[0].tokens).toEqual(["DR","UR"]);
  expect(JSON.stringify(dense)).toBe(before);
  const joined=dense.flatMap((p,i)=>p.map((q,j)=>({...q,...(i&&!j?{move:true}:{})})));
  expect(penPaths([{points:joined}])).toHaveLength(2);
  expect(gestureDistance(a,tokenizeGesture([{points:joined}]))).toBeLessThan(1e-10);
});

test("all derived programs are valid training/canon trajectories and closed start positions are tolerated",()=>{
  const refs=trainingPrograms(),ids=new Set(training.templates.map(s=>s.id));
  for(const ref of refs){
    expect(ref.trajectory.paths.length).toBeGreaterThan(0);
    expect(ref.trajectory.paths.every(p=>p.sampled.every(q=>Number.isFinite(q.x)&&Number.isFinite(q.y)))).toBe(true);
    if(ref.source==="training")expect(ids.has(ref.id)).toBe(true);
    else expect(ref.source).toBe("canon");
  }
  expect(refs.filter(r=>r.source==="training")).toHaveLength(training.templates.length);
  const g=new GestureGrammar(),square=seed("◦")[0].slice(0,-1),shifted=square.slice(1).concat(square.slice(0,1));
  shifted.push(shifted[0]);
  expect(g.verify("◦",[shifted]).status).toBe("support");
  expect(new SymbolMatcher().recognize(ink("#"),{cellSize:32})?.symbol).toBe("#");
});

test("real competing trajectory vetoes a shape substitution; soft penalizes it and off retains appearance",()=>{
  // Runtime TRAINING contour: its central retrace used to exclude the brace.
  // All modes now recognize it correctly. Inject the former competing result
  // to exercise the verifier independently of that fixed appearance mistake.
  const sample=training.templates.find(s=>s.id==="Фигурная скобка левая:11"),options={cellSize:16};
  const run=gestureMode=>{
    const matcher=new SymbolMatcher({gestureMode,packs:["math"]});
    expect(matcher.recognize(sample.strokes,options)?.symbol).toBe("{");
    matcher.recognizeShape=()=>({symbol:"∫",source:"default",distance:.04,confidence:.8});
    return matcher.recognize(sample.strokes,options);
  };
  const off=run("off"),veto=run("veto"),soft=run("soft");
  expect(off?.symbol).toBe("∫");expect(veto).toBeNull();
  expect(soft?.symbol).toBe(off.symbol);expect(soft.gesture.status).toBe("contradiction");
  expect(soft.confidence).toBeLessThan(off.confidence);expect(soft.distance).toBeGreaterThan(off.distance);
  const grammar=new GestureGrammar();
  expect(grammar.verify("unknown",sample.strokes).factor).toBe(1);
  expect(grammar.verify("∫",sample.strokes,{ranked:[]}).factor).toBe(1);
});

test("a saved alternate pen order adds a personal program after import and settings reload",()=>{
  const strokes=ink("#").reverse().map(p=>p.slice().reverse()),before=new GestureGrammar();
  const first=before.analyze(strokes).ranked.find(r=>r.label==="#"&&!r.negative)?.distance??Infinity;
  const sample=cleanSample({symbol:"#",strokes});
  const settings=normalizeSymbolSettings(JSON.parse(JSON.stringify({samples:importSamples(exportSamples([sample])),gestureMode:"soft"})));
  const grammar=new GestureGrammar(settings),best=grammar.analyze(strokes).ranked[0];
  expect(best.label).toBe("#");expect(best.source).toBe("personal");
  expect(best.distance).toBeLessThan(1e-8);expect(best.distance).toBeLessThan(first);
  expect(grammar.verify("#",strokes).status).toBe("support");
  expect(settings.samples[0].strokes[0][0].slice(2)).toEqual([.7,strokes[0][0].t]);
  expect(new SymbolMatcher(settings).recognize(strokes,{cellSize:32})?.symbol).toBe("#");
});

test("root and infinity enforce one continuous path in every mode and tolerate modest drawing variation",()=>{
  for(const gestureMode of ["off","veto","soft"]){
    const matcher=new SymbolMatcher({gestureMode,packs:["math"]});
    for(const symbol of ["√","∞"])for(const scale of [.35,.65])for(const angle of [-.08,0,.08]){
      const strokes=ink(symbol,scale,angle);
      expect(gestureStructure(symbol,strokes),`${symbol}/${scale}/${angle}`).toBe(true);
      expect(matcher.recognize(strokes,{cellSize:32})?.symbol).toBe(symbol);
    }
    expect(matcher.recognize(negative.infinity.map(p=>negative.points(p)),{cellSize:32})?.symbol).toBe("∞");
    const root=ink("√")[0],split=[root.slice(0,3),root.slice(2)];
    expect(gestureStructure("√",split)).toBe(false);
    expect(matcher.recognize(split,{cellSize:32})?.symbol).not.toBe("√");
    const circles=[0,1].map(side=>Array.from({length:49},(_,i)=>({x:300+side*32+16*Math.cos(i*Math.PI/24),y:300+16*Math.sin(i*Math.PI/24)})));
    const lifted=circles.flatMap((p,i)=>p.map((q,j)=>({...q,...(i&&!j?{move:true}:{})})));
    const tangent=[Array.from({length:49},(_,i)=>[25+25*Math.cos(i*Math.PI/24),25*Math.sin(i*Math.PI/24)])
      .concat(Array.from({length:48},(_,i)=>[75-25*Math.cos((i+1)*Math.PI/24),25*Math.sin((i+1)*Math.PI/24)]))];
    for(const strokes of [circles,[lifted],tangent,[circles[0]],ink("≈"),negative.digits["8"],negative.digits["7"],ink("✓")]){
      expect(gestureStructure("∞",strokes)).toBe(false);
      expect(matcher.recognize(strokes,{cellSize:32})?.symbol).not.toBe("∞");
    }
  }
});

test("new symbols wait for symbol preview and preserve original metadata through worker, history and reload",async()=>{
  const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try{
    for(const mode of ["free-dots","a4-grid"])for(const gestureMode of ["off","veto","soft"])for(const symbol of ["√","∞"]){
      const options={cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true,gestureMode,packs:["math"]}};
      const engine=new GraphiteEngine(options);engine.setCanvas({mode});
      engine.addStroke(ink(symbol)[0],{id:`new-${symbol}`,startedAt:1000,createdAt:1300});
      const originals=engine.getWetStrokes().map(s=>({id:s.id,points:s.points,startedAt:s.startedAt,createdAt:s.createdAt}));
      expect(engine.getWetStrokes()[0].primitive).toBeUndefined();
      engine.preparePrimitiveStrokes({symbols:false});expect(engine.getWetStrokes()[0].primitive).toBeUndefined();
      for(const operation of ["preview","compile"]){
        const result=await background.run(operation,engine.options,{wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas});
        engine.applyBackgroundResult(result,operation);
      }
      expect(engine.getContentStrokes().map(s=>s.symbol?.value)).toEqual([symbol]);
      expect(engine.getContentStrokes()[0].symbol.originalStrokes).toEqual(originals);
      expect(engine.undo()).toBe("compile");expect(engine.redo()).toBe("compile");
      const loaded=new GraphiteEngine(options);loaded.load(engine.serialize());
      expect(loaded.getContentStrokes()[0].symbol.value).toBe(symbol);
      expect(loaded.restoreSymbols()).toBe(1);
      expect(loaded.getWetStrokes().map(s=>({id:s.id,points:s.points,startedAt:s.startedAt,createdAt:s.createdAt}))).toEqual(originals);
      loaded.preparePrimitiveStrokes();expect(loaded.getWetStrokes()[0].preserveInk).toBe(true);
    }
  }finally{background.close();}
});

test("capture and disabled symbols retain continuous new-symbol ink",()=>{
  for(const symbol of ["√","∞"])for(const captureInk of [false,true]){
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,symbols:{enabled:captureInk},scratchErase:false});
    if(captureInk)engine.enableInkCapture();
    engine.addStroke(ink(symbol)[0]);const original=engine.getWetStrokes()[0].points;
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().every(s=>!s.symbol)).toBe(true);
    expect(engine.getContentStrokes()[0].points).toEqual(original);
  }
});
