const {test,expect}=require("bun:test");
const path=require("path");
const {GraphiteEngine}=require("../engine");
const {SymbolMatcher,metrics,pathsOf}=require("../engine/symbol-matcher");
const {cleanSample}=require("../engine/symbol-templates");
const {BackgroundEngine}=require("../engine/background");
const fixtures=require("./fixtures/glyphs").braces;
const tallBraces=require("./fixtures/glyphs").tallBraces;
const heldout=require("./fixtures/glyphs");
const {points,digits}=require("./ink-negative-fixtures");
const letters=require("./letter-confusion-fixtures");
const symbols={enabled:true,sensitivity:.75,samples:fixtures.samples.map(sample=>cleanSample(sample))};
const options={cellSize:16,deferPrimitives:true,scratchErase:false,symbols};
const ink=(example,scale=1,reverse=false)=>{
  const p=example.points.map(([x,y],i)=>({x:example.origin[0]+x*scale,y:example.origin[1]+y*scale,
    t:i*7,pressure:.37+(i%7)*.02}));
  return reverse?p.reverse():p;
};
const output=engine=>engine.getContentStrokes().map(s=>s.symbol?.value||s.primitive||"ink");
function write(engine,examples=fixtures.examples){
  for(const [i,example] of examples.entries())engine.addStroke(ink(example),{
    id:example.id,startedAt:1000+i*2500,createdAt:1800+i*2500
  });
}
function verify(engine,examples=fixtures.examples){
  const content=engine.getContentStrokes();
  expect(content).toHaveLength(examples.length);
  for(const example of examples){
    const stroke=content.find(s=>s.id===example.id),ys=ink(example).map(p=>p.y);
    expect(stroke.symbol?.value,example.id).toBe(example.symbol);
    expect(stroke.bbox.minY).toBeCloseTo(Math.min(...ys),6);
    expect(stroke.bbox.maxY).toBeCloseTo(Math.max(...ys),6);
  }
}

test("all 16 generated braces recognize in either pen direction and at natural size variations",()=>{
  for(const gestureMode of ["off","veto","soft"]){
    const matcher=new SymbolMatcher({...symbols,gestureMode});
    for(const example of fixtures.examples)for(const scale of [.8,1,1.2])for(const reverse of [false,true])
      expect(matcher.recognize([ink(example,scale,reverse)],{cellSize:16})?.symbol,example.id).toBe(example.symbol);
  }
},15000);

test("generated braces survive geometry, compilation, save/load and exact original-ink restoration",()=>{
  for(const examples of [fixtures.examples,tallBraces])for(const cellSize of [16,32]){
    const engine=new GraphiteEngine({...options,cellSize});write(engine,examples);
    const originals=new Map(engine.getWetStrokes().map(s=>[s.id,s.points]));
    engine.preparePrimitiveStrokes({symbols:false});
    expect(output(engine)).toEqual(Array(examples.length).fill("ink"));
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();verify(engine,examples);
    const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());verify(loaded,examples);
    expect(loaded.restoreSymbols()).toBe(examples.length);
    for(const stroke of loaded.getContentStrokes())expect(stroke.points).toEqual(originals.get(stroke.id));
    loaded.preparePrimitiveStrokes();loaded.compileWetStrokes();
    expect(loaded.getContentStrokes().every(s=>s.preserveInk&&!s.symbol)).toBe(true);
  }
});

test("source and shipped workers recognize all generated braces without geometry stealing their ink",async()=>{
  for(const file of ["../engine/worker.js","../engine-worker.js"])for(const cellSize of [16,32]){
    const examples=fixtures.examples.concat(tallBraces);
    const worker=new BackgroundEngine(path.resolve(__dirname,file)),engine=new GraphiteEngine({...options,cellSize});write(engine,examples);
    try{
      for(const operation of ["writing-preview","primitive-preview","preview","compile"]){
        const result=await worker.run(operation,engine.options,{
          wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas
        });
        expect(result).toBeTruthy();
        engine.applyBackgroundResult(result,operation==="compile"?"compile":"preview");
        if(operation==="primitive-preview")expect(output(engine)).toEqual(Array(examples.length).fill("ink"));
      }
      verify(engine,examples);
    }finally{worker.close();}
  }
},15000);

test("all seven tall braces recognize without taller training, in either pen direction and all gesture modes",()=>{
  for(const gestureMode of ["off","veto","soft"]){
    const matcher=new SymbolMatcher({...symbols,gestureMode});
    for(const example of tallBraces)for(const scale of [.8,1,1.2])for(const reverse of [false,true])for(const cellSize of [16,32]){
      const match=matcher.recognize([ink(example,scale,reverse)],{cellSize});
      expect(match?.symbol,example.id).toBe(example.symbol);
    }
  }
},15000);

test("the tall-brace exception preserves context, capture protection and ordinary maximum glyph size",()=>{
  const matcher=new SymbolMatcher(symbols);
  for(const example of tallBraces){
    const strokes=[ink(example)];
    expect(matcher.isTallBrace(strokes,16),example.id).toBe(true);
    expect(matcher.recognize(strokes,{cellSize:16,inWord:true})).toBeNull();
    expect(matcher.recognizeBrace(strokes,{cellSize:16,bulletOnly:true})).toBeNull();
    expect(matcher.isTallBrace([ink(example).map(p=>({...p,x:300+(p.x-example.origin[0])*.02}))],16)).toBe(false);
    const engine=new GraphiteEngine(options);
    engine.addStroke(ink(example),{id:example.id,preserveInk:true});
    const original=engine.getWetStrokes()[0].points;
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().map(s=>s.symbol?.value)).toEqual([undefined]);
    expect(engine.getContentStrokes()[0].points).toEqual(original);
  }
  for(const vertices of [digits["1"],digits["3"],...letters.E]){
    const paths=vertices.map(p=>points(p).map(q=>({...q,y:q.y*8})));
    expect(matcher.isTallBrace(paths,16)).toBe(false);
  }
  const template=require("../engine/symbol-catalog").DEFAULT_TEMPLATES.templates.find(s=>s.symbol==="#");
  const engine=new GraphiteEngine(options);
  for(const [i,path] of template.strokes.entries())engine.addStroke(path.map(([x,y])=>({x:300+x*8,y:300+y*8})),{createdAt:1000+i*400});
  engine.prepareSymbolStrokes();
  expect(engine.getContentStrokes().every(s=>!s.symbol)).toBe(true);
});

test("tall ordinary-ink profiles do not turn into braces when stretched vertically",()=>{
  const matcher=new SymbolMatcher(symbols);
  const negatives=heldout.templates.concat(heldout.test,require("../engine/handwriting-profiles.json").templates).filter(s=>s.negative);
  let tallCandidates=0;
  for(const sample of negatives)for(const stretch of [2,4,8]){
    const strokes=sample.strokes.map(p=>p.map(([x,y])=>[x,y*stretch]));
    // Exercise the new over-limit route; shorter synthetic distortions still
    // use the unchanged ordinary-size matcher and aren't tall regressions.
    if(metrics(pathsOf(strokes)).size<=Math.max(sample.cellSize*5,matcher.calibratedMaxSize))continue;
    if(matcher.isTallBrace(strokes,sample.cellSize)){
      tallCandidates++;
      expect(["{","}"].includes(matcher.recognize(strokes,{cellSize:sample.cellSize})?.symbol),sample.id).toBe(false);
    }
    expect(matcher.recognizeBrace(strokes,{cellSize:sample.cellSize}),`${sample.id} ×${stretch}`).toBeNull();
  }
  expect(tallCandidates).toBeGreaterThan(0);
},20000);

test("brace training cannot relabel rounded E or 3, including wrong-side calibration",()=>{
  for(const vertices of [digits["3"],...letters.E])for(const symbol of ["{","}"]){
    const strokes=vertices.map(p=>points(p));
    const matcher=new SymbolMatcher({...symbols,sensitivity:1,samples:symbols.samples.concat(cleanSample({symbol,strokes}))});
    expect(["{","}"].includes(matcher.recognize(strokes,{cellSize:16})?.symbol)).toBe(false);
  }
});

test("both held-out negative partitions and real ordinary-ink profiles remain free of brace substitutions",()=>{
  const matcher=new SymbolMatcher(symbols);
  const negatives=heldout.templates.concat(heldout.test,require("../engine/handwriting-profiles.json").templates).filter(s=>s.negative);
  for(const sample of negatives){
    const result=matcher.recognize(sample.strokes,{cellSize:sample.cellSize,bulletLead:true,inferredBullet:true,isolated:true});
    expect(["{","}"].includes(result?.symbol),sample.id).toBe(false);
  }
},20000);

test("brace scoring keeps close handwriting context and letter-scale size protections",()=>{
  const matcher=new SymbolMatcher(symbols);
  for(const example of fixtures.examples){
    expect(matcher.recognize([ink(example)],{cellSize:16,inWord:true})).toBeNull();
    expect(["{","}"].includes(matcher.recognize([ink(example,.15)],{cellSize:16})?.symbol)).toBe(false);
  }
});
