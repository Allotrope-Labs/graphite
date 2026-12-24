const {test,expect}=require("bun:test");
const path=require("path");
const {GraphiteEngine}=require("../engine");
const {BackgroundEngine}=require("../engine/background");
const {SymbolMatcher}=require("../engine/symbol-matcher");
const {bulletMotion}=require("../engine/bullet-guard");
const {points}=require("./ink-negative-fixtures");
const {cleanSample}=require("../engine/symbol-templates");
const options={cellSize:16,deferPrimitives:true,scratchErase:false,arrowGestures:false,symbols:{enabled:true}};
const ink=vertices=>points(vertices).map(p=>({...p,pressure:.65}));
const loop=()=>Array.from({length:65},(_,i)=>({x:200+(6+.3*Math.sin(i))*Math.cos(i*Math.PI/32),
  y:100+5*Math.sin(i*Math.PI/32),pressure:.7,t:i*11}));
const fill=()=>[{x:196,y:98},{x:204,y:102},{x:197,y:102},{x:204,y:98},{x:200,y:104},{x:197,y:97},{x:203,y:102}];
const bullet=s=>["•","◦"].includes(s?.symbol?.value);

test("bullet sanity accepts rough outlines with arbitrary fill, separately lifted fill, spirals and taps",()=>{
  const spiral=Array.from({length:121},(_,i)=>{
    const r=6*(1-i/150),a=i*Math.PI*6/120;return {x:200+r*Math.cos(a),y:100+r*Math.sin(a)};
  });
  for(const gestureMode of ["off","soft","veto"])for(const strokes of [[loop().concat(fill())],[loop(),fill()],[spiral]]){
    const original=JSON.stringify(strokes),matcher=new SymbolMatcher({gestureMode});
    expect(bulletMotion(strokes,16).loop).toBe(true);
    expect(matcher.recognize(strokes,{cellSize:16,bulletLead:true})?.symbol).toBe("•");
    expect(JSON.stringify(strokes)).toBe(original);
  }
  expect(new SymbolMatcher().recognize([[{x:0,y:0},{x:.1,y:.1}]],{cellSize:16,bulletLead:true})?.symbol).toBe("•");
});

test("letters, retraced hatch and pen lifts cannot learn a bullet even from mislabeled personal ink",()=>{
  const contours=[[[0,0],[0,16],[8,0],[8,16],[12,12]],[[0,0],[0,16],[8,0],[8,16],[16,0],[16,16]],
    [[0,0],[12,12],[0,12],[12,0],[0,0],[12,12]],[[0,0],[0,12],[3,0],[3,12],[6,0],[6,12],[9,0],[9,12]]];
  for(const gestureMode of ["off","soft","veto"])for(const vertices of contours)for(const scale of [.3,1,2]){
    const strokes=[points(vertices,scale)],sample=cleanSample({symbol:"•",strokes});
    const matcher=new SymbolMatcher({gestureMode,sensitivity:1,samples:[sample]});
    expect(matcher.recognize(strokes,{cellSize:16,bulletLead:true})?.symbol).not.toBe("•");
    expect(matcher.recognize(strokes,{cellSize:16,bulletLead:true})?.symbol).not.toBe("◦");
  }
  const lifted=loop().map((p,i)=>({...p,...(i%10===0?{move:true}:{})}));
  expect(bulletMotion([{points:lifted}],16).loop).toBe(false);
});

test("text-like dense strokes beside a word survive the complete input path",()=>{
  for(const mode of ["free-dots","a4-grid"])for(const vertices of [
    [[0,0],[0,16],[8,0],[8,16],[12,12]],[[0,0],[0,16],[8,0],[8,16],[16,0],[16,16]]]){
    const engine=new GraphiteEngine(options);engine.setCanvas({mode});
    engine.addStroke(ink(vertices),{id:"letter",createdAt:1000,startedAt:800});
    engine.addStroke(ink([[24,0],[30,16],[36,0],[44,16]]),{id:"next",createdAt:1400,startedAt:1100});
    engine.preparePrimitiveStrokes({writingOnly:true});engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().some(bullet)).toBe(false);
    expect(engine.getContentStrokes().every(s=>!s.primitive)).toBe(true);
  }
});

test("loop-bearing letters and text do not bypass ordinary-ink competition in list position",()=>{
  const fixture=require("./fixtures/glyphs"),samples=fixture.templates.concat(fixture.test);
  for(const id of ["loop-word","joined-word","letter-s"]){
    const sample=samples.find(s=>s.id===id);
    for(const gestureMode of ["off","soft","veto"]){
      const engine=new GraphiteEngine({...options,symbols:{enabled:true,gestureMode}});
      engine.setCanvas(sample.source.canvas);
      for(const stroke of sample.source.strokes)engine.addStroke(stroke.points,stroke);
      const box=require("../engine/geometry").bboxOfStrokes(engine.getWetStrokes());
      const x=box.maxX+8,y=(box.minY+box.maxY)/2;
      engine.addStroke(ink([[x,y-10],[x+5,y+10],[x+15,y-10],[x+25,y+10]].map(([x,y])=>[x-300,y-300])),{
        createdAt:sample.source.strokes.at(-1).createdAt+300
      });
      for(const pass of [{writingOnly:true,symbols:false},{symbols:false},{}])engine.preparePrimitiveStrokes(pass);
      engine.compileWetStrokes();
      expect(engine.getContentStrokes().some(bullet),`${id}/${gestureMode}`).toBe(false);
    }
  }
});

test("synthetic bullets respect the size limit in both input orders",()=>{
  const fixture=require("./fixtures/glyphs");
  const oversized=new Set(["dot-23","ring-23"]);
  for(const sample of fixture.templates.concat(fixture.test).filter(s=>["•","◦"].includes(s.label)))
    expect(bulletMotion(sample.strokes,16).loop,sample.id).toBe(!oversized.has(sample.id));
  for(const sample of fixture.templates.filter(s=>["•","◦"].includes(s.label))){
    for(const markerFirst of [true,false]){
      const engine=new GraphiteEngine(options);
      const marker=sample.strokes.map(p=>p.map(([x,y])=>({x:x+200,y:y+100})));
      const box=require("../engine/geometry").computeBBox(marker.flat());
      const x=box.maxX+8,y=(box.minY+box.maxY)/2;
      const word=ink([[x,y-12],[x+6,y+12],[x+15,y-12],[x+25,y+12],[x+35,y-12]].map(([x,y])=>[x-300,y-300]));
      const strokes=markerFirst?marker.concat([word]):[word].concat(marker);
      for(const [i,p] of strokes.entries())engine.addStroke(p,{createdAt:1000+i*300,startedAt:900+i*300});
      for(const pass of [{writingOnly:true,symbols:false},{symbols:false},{}])engine.preparePrimitiveStrokes(pass);
      engine.compileWetStrokes();
      expect(engine.getContentStrokes().some(bullet),`${sample.id}/${markerFirst}`).toBe(!oversized.has(sample.id));
    }
  }
});

test("small standalone corners wait, settle as geometry, and do not advance ordinary line preview",()=>{
  const engine=new GraphiteEngine(options);
  engine.addStroke(ink([[0,0],[30,0],[30,40]]),{id:"corner",createdAt:1000});
  engine.addStroke(ink([[200,200],[400,200]]),{id:"line",createdAt:3000});
  expect(engine.getWetStrokes().find(s=>s.id==="corner").writingPending).toBe(true);
  expect(engine.getWetStrokes().every(s=>!s.primitive)).toBe(true);
  engine.preparePrimitiveStrokes({writingOnly:true,symbols:false});
  expect(engine.getWetStrokes().find(s=>s.id==="corner").primitive).toBe("angle");
  expect(engine.getWetStrokes().find(s=>s.id==="line").primitive).toBeUndefined();
  engine.preparePrimitiveStrokes({symbols:false});
  expect(engine.getWetStrokes().find(s=>s.id==="line").primitive).toBe("line");
});

test('F and T keep their pen paths even when a preview has already fitted the corner',()=>{
  const stem=[[0,0],[1,80]],cap=[[0,0],[52,1]],bar=[[0,39],[40,41]];
  for(const paths of [[stem,cap,bar],[cap,stem,bar],[[[0,80],[0,0],[52,1]],bar],
    [stem,[[-14,1],[38,0]]],[[[38,0],[-14,1]],stem]]){
    for(const liveFields of [true,false])for(const pause of [true,false])for(const height of [36,80]){
      const e=new GraphiteEngine({...options,liveFields,scratchErase:true,arrowGestures:true});
      const raw=paths.map(p=>points(p,height/80));
      for(const [i,path] of raw.entries()){
        e.addStroke(path,{id:`part${i}`,startedAt:900+i*550,createdAt:1000+i*550});
        if(pause)e.preparePrimitiveStrokes({writingOnly:true,symbols:false});
      }
      e.preparePrimitiveStrokes();e.compileWetStrokes();
      const loaded=new GraphiteEngine(e.options);loaded.load(e.serialize());
      for(const model of [e,loaded]){
        const result=model.getContentStrokes();
        expect(result).toHaveLength(paths.length);
        expect(result.every(s=>s.writingText&&!s.primitive)).toBe(true);
        for(const [i,path] of raw.entries())expect(result.find(s=>s.id===`part${i}`).points).toEqual(require('../engine/geometry').createStroke(path).points);
      }
    }
  }
});

test('wavy serifs, hooked T caps and bottom-first I keep their unsnapped contacts',()=>{
  const cap=[[-10,-2],[-4,-6],[6,-1],[22,-5]],stem=[[0,0],[-7,33]],base=[[-17,32],[-8,28],[2,31],[12,28]];
  for(const paths of [[cap,stem,base],[base,stem,cap],[cap,base,stem],[stem,base,cap],
    [[[0,0],[2,21],[-7,39]],[[-11,8],[-6,1],[-1,-1],[21,3],[36,3]]],
    [[[-12,0],[32,1]],[[0,-1],[-2,20]],[[-16,19],[35,16]]]]){
    for(const liveFields of [true,false])for(const pause of [true,false]){
      const e=new GraphiteEngine({...options,liveFields,lineMinVoxels:1});
      for(const [i,p] of paths.entries()){
        e.addStroke(ink(p),{id:`part${i}`,startedAt:900+i*450,createdAt:1000+i*450});
        if(pause)e.preparePrimitiveStrokes({symbols:false});
      }
      e.preparePrimitiveStrokes();e.compileWetStrokes();
      const result=e.getContentStrokes();
      expect(result).toHaveLength(paths.length);
      for(const [i,p] of paths.entries()){
        const stroke=result.find(s=>s.id===`part${i}`);
        expect(stroke.writingText && !stroke.primitive).toBe(true);
        expect(stroke.points).toEqual(require('../engine/geometry').createStroke(ink(p)).points);
      }
    }
  }
});

test('settling each individual side of a live box never drops the retained field',()=>{
  const e=new GraphiteEngine({...options,liveFields:true});
  const sides=[[[0,0],[0,36]],[[0,0],[26,0]],[[0,36],[26,36]],[[26,0],[26,36]]];
  for(const [i,side] of sides.entries()){
    e.addStroke(ink(side),{id:`side${i}`,createdAt:1000+i*550});
    e.preparePrimitiveStrokes({writingOnly:true,symbols:false});
    expect(e.getContentStrokes().map(s=>s.primitive)).toEqual([[undefined,'angle','open-rectangle','checkbox'][i]]);
  }
  expect(e.getContentStrokes()[0].originalStrokes).toHaveLength(4);
});

test('a D with a straight stem and a curved bowl stays ink at checkbox and rectangle sizes',()=>{
  const outline=[[0,0],[0,80],[21,80],[42,74],[54,60],[58,40],[54,20],[42,6],[21,0],[0,0]];
  for(const height of [24,40,60,96])for(const path of [outline,outline.slice().reverse()]){
    const e=new GraphiteEngine({...options,liveFields:true,rectanglePreset:'soft'});
    const raw=points(path,height/80),s=e.addStroke(raw,{id:'D'});
    expect(s.primitive).toBeUndefined();
    e.preparePrimitiveStrokes();
    const loaded=new GraphiteEngine(e.options);loaded.load(e.serialize());
    expect(loaded.getContentStrokes()[0].primitive).toBeUndefined();
    expect(loaded.getContentStrokes()[0].points).toEqual(require('../engine/geometry').createStroke(raw).points);
  }
});

test("writing flow protects G/P/O, straight stems and crossbars through previews, compile, history and reload",()=>{
  const shapes=[[[0,0],[30,0],[30,40]],[[0,40],[0,0],[30,0],[30,40]],
    Array.from({length:65},(_,i)=>[15+15*Math.cos(i*Math.PI/32),20+20*Math.sin(i*Math.PI/32)])];
  for(const shape of shapes)for(const mode of ["free-dots","a4-grid"]){
    const engine=new GraphiteEngine({...options,lineMinVoxels:1});engine.setCanvas({mode});
    engine.addStroke(ink(shape),{id:"first",createdAt:1000,startedAt:700});
    engine.addStroke(ink([[42,0],[47,40],[55,0],[65,40]]),{id:"second",createdAt:1700,startedAt:1200});
    engine.addStroke(ink([[76,0],[76,40]]),{id:"stem",createdAt:1950,startedAt:1800});
    engine.addStroke(ink([[68,20],[84,20]]),{id:"crossbar",createdAt:2200,startedAt:2050});
    const originals=engine.getWetStrokes().map(s=>({id:s.id,points:s.points}));
    expect(engine.getWetStrokes().every(s=>s.writingText)).toBe(true);
    for(const pass of [{symbols:false,writingOnly:true},{symbols:false},{}])engine.preparePrimitiveStrokes(pass);
    engine.compileWetStrokes();
    expect(engine.getContentStrokes().every(s=>!s.primitive&&s.writingText)).toBe(true);
    const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());
    loaded.preparePrimitiveStrokes();loaded.compileWetStrokes();loaded.reprocessArrows();
    expect(loaded.getContentStrokes().map(s=>({id:s.id,points:s.points}))).toEqual(originals);
    expect(loaded.getContentStrokes().every(s=>s.writingText&&!s.primitive)).toBe(true);
    engine.undo();engine.redo();
    expect(engine.getContentStrokes().every(s=>!s.primitive)).toBe(true);
  }
});

test("drawing away from an active writing line remains immediate and a small multi-path box can settle",()=>{
  const engine=new GraphiteEngine(options);
  engine.addStroke(ink([[0,0],[5,40],[15,0],[25,40]]),{createdAt:1000});
  engine.addStroke(ink([[40,0],[45,40],[55,0],[65,40]]),{createdAt:1300});
  const figure=engine.addStroke(ink([[0,200],[100,200],[100,300]]),{createdAt:1500});
  expect(figure.primitive).toBe("angle");
  const small=new GraphiteEngine(options);
  for(const [i,v] of [[[0,0],[30,0]],[[30,0],[30,40]],[[30,40],[0,40]],[[0,40],[0,0]]].entries())
    small.addStroke(ink(v),{id:`side-${i}`,createdAt:1000+i*200});
  expect(small.getWetStrokes().every(s=>!s.primitive)).toBe(true);
  small.preparePrimitiveStrokes({writingOnly:true,symbols:false});
  expect(small.getWetStrokes().map(s=>s.primitive)).toEqual(["checkbox"]);
});

test("small single- and multi-path arrows wait for settle and writing can still protect their raw paths",()=>{
  const arrows=[[[[0,20],[50,20],[40,10],[50,20],[40,30]]],
    [[[0,20],[50,20]],[[40,10],[50,20],[40,30]]]];
  for(const paths of arrows)for(const resume of [false,true]){
    const engine=new GraphiteEngine({...options,arrowGestures:true,symbols:{enabled:false}});
    for(const [i,p] of paths.entries())engine.addStroke(ink(p),{id:`arrow-${i}`,createdAt:1000+i*200});
    expect(engine.getWetStrokes().every(s=>!s.primitive&&s.writingPending)).toBe(true);
    if(resume)engine.addStroke(ink([[60,10],[65,30],[75,10],[85,30]]),{createdAt:1500,startedAt:1400});
    engine.preparePrimitiveStrokes({writingOnly:true,symbols:false});
    if(resume){
      expect(engine.getWetStrokes().every(s=>!s.primitive)).toBe(true);
      engine.compileWetStrokes();
      expect(engine.getContentStrokes().every(s=>!s.primitive)).toBe(true);
    }else expect(engine.getWetStrokes().map(s=>s.primitive)).toEqual(["arrow"]);
  }
});

test("writing-only worker previews share metadata changes and survive a cancelled speculative result",async()=>{
  const worker=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try{
    const engine=new GraphiteEngine(options);
    engine.addStroke(ink([[0,0],[30,0],[30,40]]),{id:"first",createdAt:1000});
    const state=()=>({wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas});
    const speculative=await worker.run("writing-preview",engine.options,state());
    expect(speculative.changedStrokes[0].primitive).toBe("angle");
    engine.addStroke(ink([[42,0],[47,40],[55,0],[65,40]]),{id:"second",createdAt:1400});
    for(const operation of ["writing-preview","primitive-preview","preview","compile"]){
      const result=await worker.run(operation,engine.options,state());
      engine.applyBackgroundResult(result,operation==="compile"?"compile":"preview");
    }
    expect(engine.getContentStrokes().every(s=>s.writingText&&!s.primitive)).toBe(true);
  }finally{worker.close();}
});

test("worker preview propagates text protection to existing node strokes without changing their points",async()=>{
  const worker=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try{
    const engine=new GraphiteEngine(options);
    engine.addStroke(ink([[0,0],[5,40],[15,0],[25,40]]),{id:"saved",createdAt:1000});
    engine.compileWetStrokes();
    const original=engine.getContentStrokes()[0].points;
    engine.document.addWetStroke(engine.document.createStroke(ink([[38,0],[43,40],[53,0],[63,40]]),{
      id:"incoming",createdAt:1400,startedAt:1300
    }));
    const result=await worker.run("writing-preview",engine.options,{
      wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas
    });
    expect(result.changedStrokes.find(s=>s.id==="saved").writingText).toBe(true);
    engine.applyBackgroundResult(result,"preview");
    expect(engine.getContentStrokes().every(s=>s.writingText&&!s.primitive)).toBe(true);
    expect(engine.getContentStrokes().find(s=>s.id==="saved").points).toEqual(original);
  }finally{worker.close();}
});
