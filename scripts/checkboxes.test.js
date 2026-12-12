const { test, expect } = require("bun:test");
const path = require("path");
const { GraphiteEngine } = require("../engine");
const { createStroke, normalizeStroke, computeBBox } = require("../engine/geometry");
const { fitCheckbox, checkboxPoints } = require("../engine/checkboxes");
const { isFieldBarrier, isFieldContent } = require("../engine/field-policy");
const { transformStroke } = require("../engine/tools/geometry");
const { prepareStrokePath } = require("../src/ink-outline");
const { BackgroundEngine } = require("../engine/background");

const options = { cellSize:16, deferPrimitives:true, scratchErase:false, arrowGestures:false };
function points(vertices, steps=8) {
  return vertices.flatMap(([x,y],i)=>i===vertices.length-1?[{x,y}]:Array.from({length:steps},(_,j)=>({
    x:x+(vertices[i+1][0]-x)*j/steps,y:y+(vertices[i+1][1]-y)*j/steps
  }))).map((point,i)=>({...point,t:i*8,pressure:.7}));
}
const square = (size=32) => points([[100,100],[100+size,100],[100+size,100+size],[100,100+size],[100,100]]);
const mark = (box,state) => checkboxPoints(box.bbox,state).slice(5);
const getBox = engine => engine.getContentStrokes().find(stroke=>stroke.primitive==="checkbox");
function expectExampleSize(box,raw,cellSize) {
  const original=computeBBox(raw),size=Math.max(cellSize,Math.round(Math.max(original.maxX-original.minX,original.maxY-original.minY)/cellSize*4)*cellSize/4);
  expect(box.bbox.maxX-box.bbox.minX).toBeCloseTo(size,8);
  expect(box.bbox.maxY-box.bbox.minY).toBeCloseTo(size,8);
  expect((box.bbox.minX+box.bbox.maxX)/2).toBeCloseTo((original.minX+original.maxX)/2,8);
  expect((box.bbox.minY+box.bbox.maxY)/2).toBeCloseTo((original.minY+original.maxY)/2,8);
}

test("each box at different sizes and orientations is recognized live and on reopening compiled ink",()=>{
  const fixtures=require("./fixtures/contours").boxes;expect(fixtures).toHaveLength(21);
  for(const deferred of [false,true]){
    const engine=new GraphiteEngine({...options,symbols:{enabled:true,mode:"suggest"}});
    for(const [i,path]of fixtures.entries()){
      const raw=path.map(([x,y],j)=>({x,y,t:j*8}));
      const stroke=engine.addStroke(raw,{id:`example-${i}`,createdAt:1000+i*2000,deferRecognition:deferred});
      expect(stroke.primitive,`example ${i}`).toBe("checkbox");
      expect(stroke.originalStrokes[0].points).toEqual(createStroke(raw).points);
      expectExampleSize(stroke,raw,options.cellSize);
    }
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes()).toHaveLength(21);
    expect(engine.getContentStrokes().every(stroke=>stroke.primitive==="checkbox")).toBe(true);
  }
  const source=new GraphiteEngine(options);
  fixtures.forEach((path,i)=>source.document.addNode({id:`field-${i}`,kind:"text",strokes:[createStroke(path.map(([x,y])=>({x,y})),{id:`saved-${i}`})]}));
  const original=source.serialize(),loaded=new GraphiteEngine(options);loaded.load(original);
  expect(loaded.getContentStrokes().filter(stroke=>stroke.primitive==="checkbox")).toHaveLength(21);
  const disabled=new GraphiteEngine({...options,automaticFormatting:false});disabled.load(original);
  expect(disabled.getContentStrokes().some(stroke=>stroke.primitive)).toBe(false);
});

test("every example contour is recognized from raw ink by source and bundled workers in every symbol mode",async()=>{
  const fixtures=require("./fixtures/contours").boxes;
  for(const filename of ["../engine/worker.js","../engine-worker.js"]){
    const worker=new BackgroundEngine(path.resolve(__dirname,filename));
    try {
      for(const mode of ["auto","suggest","off"]){
        const config={...options,symbols:{enabled:mode!=="off",mode,samples:[]}},engine=new GraphiteEngine(config);
        fixtures.forEach((path,i)=>engine.document.addWetStroke(createStroke(path.map(([x,y])=>({x,y})),{id:`example-${i}`})));
        const originals=new Map(engine.getWetStrokes().map(stroke=>[stroke.id,stroke.points]));
        for(const operation of ["primitive-preview","preview","compile"]){
          const result=await worker.run(operation,engine.options,engine.document.captureState());
          expect(result).not.toBeNull();engine.applyBackgroundResult(result,operation==="compile"?"compile":"preview");
          const content=engine.getContentStrokes();expect(content,`${filename}/${mode}/${operation}`).toHaveLength(21);
          for(const stroke of content){
            expect(stroke.primitive,`${filename}/${mode}/${operation}/${stroke.id}`).toBe("checkbox");
            expect(stroke.originalStrokes[0].points).toEqual(originals.get(stroke.id));
            expectExampleSize(stroke,originals.get(stroke.id),config.cellSize);
          }
          expect(engine.getSymbolSuggestions()).toHaveLength(0);
        }
        const loaded=new GraphiteEngine(config);loaded.load(engine.serialize());
        expect(loaded.getContentStrokes().filter(stroke=>stroke.primitive==="checkbox")).toHaveLength(21);
      }
    } finally { worker.close(); }
  }
},20000);

test("checkboxes retain their drawn size rounded to quarter cells with a one-cell minimum and unsnapped centre",()=>{
  const sizes=[[.8,1],[.9,1],[1,1],[1.12,1],[1.125,1.25],[1.3,1.25],[1.5,1.5],[1.8,1.75],[2.1,2],[2.14,2.25],[2.7,2.75],[3,3]];
  for(const cellSize of [16,32])for(const [cells,expected] of sizes)for(const reverse of [false,true]){
    const engine=new GraphiteEngine({...options,cellSize,symbols:{enabled:false}});
    engine.setCanvas({mode:"a4-grid",cellSize});
    const raw=square(cellSize*cells).map(point=>({...point,x:point.x+3.125,y:point.y+6.375}));
    const box=engine.addStroke(reverse?raw.slice().reverse():raw,{id:"box",createdAt:1000});
    expect(box.primitive,`${cellSize}/${cells}/${reverse}`).toBe("checkbox");
    expect(box.symbol).toBeUndefined();expect(box.checkbox.state).toBe("empty");
    expect(box.bbox.maxX-box.bbox.minX).toBeCloseTo(cellSize*expected,8);expect(box.bbox.maxY-box.bbox.minY).toBeCloseTo(cellSize*expected,8);
    expectExampleSize(box,raw,cellSize);
    expect(isFieldBarrier(box)).toBe(false);expect(isFieldContent(box)).toBe(true);
    engine.compileWetStrokes();expect(getBox(engine).checkbox.state).toBe("empty");
    expectExampleSize(getBox(engine),raw,cellSize);
    const loaded=new GraphiteEngine({...options,cellSize});loaded.load(engine.serialize());expectExampleSize(getBox(loaded),raw,cellSize);
    expect(engine.document.barrierCells.size).toBe(0);
  }
});

test("uneven checkbox contours use the longer drawn side without shifting their centre",()=>{
  for(const [width,height,expected] of [[1.3,1.1,1.25],[1.1,1.3,1.25],[2.1,1.7,2],[1.7,2.1,2],[.9,.82,1]]){
    const raw=points([[103.125,106.375],[103.125+16*width,106.375],[103.125+16*width,106.375+16*height],
      [103.125,106.375+16*height],[103.125,106.375]]),box=fitCheckbox(createStroke(raw),options);
    expect(box).not.toBeNull();expect(box.bbox.maxX-box.bbox.minX).toBeCloseTo(expected*16,8);expectExampleSize(box,raw,16);
  }
});

test("small ovals, numbers, unfinished corners and out-of-range boxes are not checkboxes",()=>{
  const bullet=require("./fixtures/glyphs").templates.find(sample=>sample.id==="ring-23");
  for(const raw of [square(16*.79),square(16*3.01),points([[0,0],[40,0],[40,12],[0,12],[0,0]]),
    ...bullet.strokes.map(path=>path.map(([x,y])=>({x,y}))),
    points([[0,0],[24,0],[24,24]]),points([[0,0],[24,0],[24,24],[0,24]]),
    ...[0,1].map(lean=>Array.from({length:121},(_,i)=>({x:100+16*Math.cos(i*Math.PI/60)+lean*i/30,y:100+16*Math.sin(i*Math.PI/60)})))]){
    expect(fitCheckbox(createStroke(raw),options)).toBeNull();
  }
  for(const override of [{automaticFormatting:false},{recognizeRectangles:false}])expect(fitCheckbox(createStroke(square()),{...options,...override})).toBeNull();
  for(const meta of [{preserveInk:true},{manualTransform:true},{writingText:true}])expect(fitCheckbox({...createStroke(square()),...meta},options)).toBeNull();
});

test("checkbox outlines assembled from separate sides retain every source",()=>{
  const engine=new GraphiteEngine(options);
  for(const [i,vertices] of [[[100,100],[132,100]],[[132,100],[132,132]],[[132,132],[100,132]],[[100,132],[100,100]]].entries()){
    engine.addStroke(points(vertices),{id:`side-${i}`,createdAt:1000+i*300});
  }
  engine.preparePrimitiveStrokes();expect(getBox(engine)?.checkbox.state).toBe("empty");
  expect(engine.getContentStrokes()).toHaveLength(1);expect(getBox(engine).originalStrokes).toHaveLength(4);
  engine.addStroke(mark(getBox(engine),"check"),{createdAt:5000});
  expect(getBox(engine).originalStrokes).toHaveLength(5);
  expect(engine.restoreAutomaticInk()).toBe(1);expect(engine.getContentStrokes()).toHaveLength(5);
});

test("multi-stroke checkbox sizes and centres follow the drawn outline on both papers",()=>{
  for(const cellSize of [16,32])for(const mode of ["free-dots","a4-grid"])for(const [cells,expected] of [[1.3,1.25],[1.8,1.75],[2.1,2]]){
    const engine=new GraphiteEngine({...options,cellSize}),x=103.125,y=106.375,size=cellSize*cells;
    engine.setCanvas({mode,cellSize});
    const vertices=[[x,y],[x+size,y],[x+size,y+size],[x,y+size],[x,y]],raw=[];
    for(let i=0;i<4;i++){
      const side=points(vertices.slice(i,i+2));raw.push(...side);
      engine.addStroke(side,{id:`side-${i}`,createdAt:1000+i*300});
    }
    engine.preparePrimitiveStrokes();const box=getBox(engine);
    expect(box,`${cellSize}/${mode}/${cells}`).toBeDefined();expect(box.originalStrokes).toHaveLength(4);
    expect(box.bbox.maxX-box.bbox.minX).toBeCloseTo(expected*cellSize,8);expectExampleSize(box,raw,cellSize);
  }
});

test("legacy checkbox symbols remain readable and restorable without entering the active catalogue",()=>{
  const {symbolReplacement}=require("../engine/symbols"),raw=createStroke(square(),{id:"legacy"});
  const symbol=symbolReplacement([raw],{symbol:"□",confidence:1,source:"default"},raw.bbox,16);
  const engine=new GraphiteEngine(options);engine.document.addWetStroke(symbol);engine.compileWetStrokes();
  const loaded=new GraphiteEngine(options);loaded.load(engine.serialize());
  expect(loaded.getContentStrokes()[0].symbol.value).toBe("□");expect(prepareStrokePath(loaded.getContentStrokes()[0]).d).not.toBe("");
  expect(loaded.restoreSymbols()).toBe(1);expect(loaded.getContentStrokes()[0].points).toEqual(raw.points);
});

test("checkbox marks replace each other, stay centered and remain one geometric object",()=>{
  const engine=new GraphiteEngine(options),box=engine.addStroke(square(),{id:"box",createdAt:1000});
  for(const [i,state] of ["check","cross","check"].entries()){
    const result=engine.addStroke(mark(box,state).map(point=>({...point,x:point.x+1,y:point.y-1})),{createdAt:2000+i*2000});
    expect(result.gesture).toBe("checkbox");expect(getBox(engine).checkbox.state).toBe(state);
    expect(getBox(engine).points).toEqual(checkboxPoints(box.bbox,state));expect(engine.getContentStrokes()).toHaveLength(1);
    const rendered=prepareStrokePath(getBox(engine));expect(rendered.outline).toBe(false);
    expect(rendered.d.match(/M /g)).toHaveLength(state==="cross"?3:2);
  }
  const before=getBox(engine).points;
  for(const raw of [[{x:116,y:116}],points([[116,116],[116.5,116.4]])]){
    const tap=engine.addStroke(raw,{createdAt:9000});expect(tap.gesture).toBeUndefined();
    expect(getBox(engine).points).toEqual(before);
  }
});

test("a genuine line or scribble inside a marked checkbox clears only its mark",()=>{
  for(const raw of [points([[111,115],[120,115]]),points([[111,111],[120,114],[111,118],[120,121]])]){
    const engine=new GraphiteEngine(options),box=engine.addStroke(square(),{createdAt:1000});
    engine.addStroke(mark(box,"check"),{createdAt:2000});engine.compileWetStrokes();
    const result=engine.addStroke(raw,{createdAt:5000});expect(result.gesture).toBe("checkbox");
    expect(getBox(engine).checkbox.state).toBe("empty");expect(getBox(engine).points).toEqual(checkboxPoints(box.bbox));
    expect(engine.getContentStrokes()).toHaveLength(1);
  }
});

test("a clear gesture inside a checkbox takes precedence over the scratch eraser",()=>{
  const engine=new GraphiteEngine({...options,scratchErase:true}),box=engine.addStroke(square(),{createdAt:1000});
  engine.addStroke(mark(box,"check"),{createdAt:2000});
  const scribble=points([[110,110],[112,122],[114,110],[116,122],[118,110],[120,122],[122,110]]);
  expect(engine.addStroke(scribble,{createdAt:5000,eraseState:{active:true}}).gesture).toBe("checkbox");
  expect(getBox(engine).checkbox.state).toBe("empty");expect(engine.getContentStrokes()).toHaveLength(1);
});

test("two separate diagonal strokes form an attached X and an isolated first arm remains visible",()=>{
  for(const compiled of [false,true]){
    const engine=new GraphiteEngine(options),box=engine.addStroke(square(),{createdAt:1000});
    if(compiled)engine.compileWetStrokes();
    engine.addStroke(points([[112,112],[120,120]]),{id:"first-arm",createdAt:2000});
    expect(engine.getContentStrokes()).toHaveLength(2);expect(getBox(engine).checkbox.state).toBe("empty");
    if(compiled)engine.compileWetStrokes();
    expect(engine.addStroke(points([[120,112],[112,120]]),{createdAt:2300}).gesture).toBe("checkbox");
    expect(getBox(engine).checkbox.state).toBe("cross");expect(engine.getContentStrokes()).toHaveLength(1);
    expect(getBox(engine).points).toEqual(checkboxPoints(box.bbox,"cross"));
  }
});

test("opposite X replaces a check even when the first arm clears it, including after reload",()=>{
  let engine=new GraphiteEngine(options);const box=engine.addStroke(square(),{createdAt:1000});
  engine.addStroke(mark(box,"check"),{createdAt:2000});
  engine.addStroke(points([[112,112],[120,120]]),{createdAt:3000});expect(getBox(engine).checkbox.state).toBe("empty");
  const loaded=new GraphiteEngine(options);loaded.load(engine.serialize());engine=loaded;
  engine.addStroke(points([[120,112],[112,120]]),{createdAt:3300});
  expect(getBox(engine).checkbox.state).toBe("cross");expect(engine.getContentStrokes()).toHaveLength(1);
});

test("an X's first arm cannot be reformatted or replayed into a later clear gesture",()=>{
  for(const stage of ["preview","compile","reload"])for(const state of ["empty","check","cross"]){
    let engine=new GraphiteEngine({...options,lineMinVoxels:1});
    const box=engine.addStroke(square(),{id:"box",createdAt:1000});
    if(state!=="empty")engine.addStroke(mark(box,state),{createdAt:1500});
    engine.addStroke(points([[108,108],[124,124]],40),{id:"first-arm",createdAt:2000,deferRecognition:true});
    engine.preparePrimitiveStrokes();
    if(stage!=="preview")engine.compileWetStrokes();
    if(stage==="reload"){
      const loaded=new GraphiteEngine({...options,lineMinVoxels:1});loaded.load(engine.serialize());engine=loaded;
    }
    expect(engine.addStroke(points([[124,108],[108,124]]),{id:"second-arm",startedAt:2200,createdAt:2400}).gesture,`${stage}/${state}`).toBe("checkbox");
    for(let i=0;i<3;i++){
      engine.preparePrimitiveStrokes();engine.compileWetStrokes();
      expect(engine.getContentStrokes(),`${stage}/${state}/${i}`).toHaveLength(1);
      expect(getBox(engine).checkbox.state).toBe("cross");
      expect(getBox(engine).originalStrokes.map(source=>source.id)).toEqual(["box","first-arm","second-arm"]);
    }
  }
});

test("outside ink, hidden checkboxes, other ink kinds and raw capture are not consumed",()=>{
  for(const mode of ["outside","edge","hidden","comment","capture","preserve","disabled"]){
    const engine=new GraphiteEngine(options),box=engine.addStroke(square(),{createdAt:1000});
    engine.addStroke(mark(box,"check"),{createdAt:2000});
    if(mode==="hidden")engine.strokeInteractionFilter=()=>false;
    if(mode==="capture")engine.document.captureInk=true;
    if(mode==="disabled")engine.configure({automaticFormatting:false});
    const raw=mode==="outside"?points([[80,115],[120,115]]):mode==="edge"?points([[108,box.bbox.minY],[124,box.bbox.minY]]):points([[112,115],[120,115]]);
    const result=engine.addStroke(raw,{createdAt:5000,...(mode==="comment"?{comment:true}:{}),...(mode==="preserve"?{preserveInk:true}:{})});
    expect(result.gesture,mode).toBeUndefined();expect(getBox(engine).checkbox.state,mode).toBe("check");
    expect(engine.getContentStrokes(),mode).toHaveLength(2);
  }
});

test("checkbox state, source ink and attached marks survive history, compile, transforms and serialization",()=>{
  const engine=new GraphiteEngine(options),raw=square(),box=engine.addStroke(raw,{id:"box",createdAt:1000});
  engine.addStroke(mark(box,"check"),{id:"check",createdAt:2000});
  expect(engine.undo()).toBe("checkbox");expect(getBox(engine).checkbox.state).toBe("empty");
  expect(engine.redo()).toBe("checkbox");expect(getBox(engine).checkbox.state).toBe("check");
  engine.compileWetStrokes();const geometry=structuredClone(getBox(engine));
  expect(engine.undo()).toBe("compile");expect(getBox(engine).checkbox.state).toBe("check");engine.redo();
  const moved=transformStroke(getBox(engine),{scale:2,dx:55,dy:75});
  for(const [i,point] of checkboxPoints(moved.bbox,"check").entries()){
    expect(moved.points[i].x).toBeCloseTo(point.x,8);expect(moved.points[i].y).toBeCloseTo(point.y,8);
  }
  expect(moved.originalStrokes[0].points[0].x).toBe(raw[0].x*2+55);
  const loaded=new GraphiteEngine(options);loaded.load(engine.serialize());
  expect(getBox(loaded)).toEqual(geometry);
  expect(loaded.restoreAutomaticInk()).toBe(1);expect(loaded.getContentStrokes()).toHaveLength(2);
  expect(loaded.getContentStrokes().find(stroke=>stroke.id==="box").points).toEqual(createStroke(raw).points);
});

test("checkboxes retain full outline source ink and do not grow with repeated mark replacements",()=>{
  const engine=new GraphiteEngine(options),box=engine.addStroke(square(),{createdAt:1000});
  for(let i=0;i<50;i++)engine.addStroke(mark(box,i%2?"cross":"check"),{createdAt:2000+i*2000});
  expect(getBox(engine).originalStrokes).toHaveLength(2);
  const invalid={...getBox(engine),checkbox:{state:"unknown",pending:{points:[{x:0,y:0}]}}};
  expect(normalizeStroke(invalid).checkbox).toBeUndefined();
});

test("source and bundled workers retain checkbox state across incremental previews and compilation",async()=>{
  for(const filename of ["../engine/worker.js","../engine-worker.js"]){
    const worker=new BackgroundEngine(path.resolve(__dirname,filename)),engine=new GraphiteEngine(options);
    try{
      const box=engine.addStroke(square(),{createdAt:1000}),input=()=>engine.document.captureState();
      for(const [i,state] of ["check","cross","check"].entries()){
        engine.addStroke(mark(box,state),{createdAt:2000+i*2000});
        for(const operation of ["primitive-preview","compile"]){
          const result=await worker.run(operation,engine.options,input());expect(result.error).toBeUndefined();
          engine.applyBackgroundResult(result,operation==="compile"?"compile":"preview");
          expect(getBox(engine).checkbox.state,`${filename}/${operation}/${state}`).toBe(state);
          expect(getBox(engine).points).toEqual(checkboxPoints(box.bbox,state));
        }
      }
    }finally{worker.close();}
  }
});
