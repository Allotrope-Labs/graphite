const { test, expect } = require("bun:test");
const path = require("path");
const { GraphiteEngine } = require("../engine");
const { GraphiteDocument } = require("../engine/document");
const { FIELD_DEFAULTS, fieldProfile, documentFieldState } = require("../engine/field-profile");
const { createStroke } = require("../engine/geometry");
const { detectLine, detectShape, detectEllipse, detectWave, extractPrimitives } = require("../engine/primitives");
const { BackgroundEngine } = require("../engine/background");
const { points: sample } = require("./ink-negative-fixtures");
const config={cellSize:16,geometrySnap:false,arrowGestures:false,scratchErase:false,symbols:{enabled:false}};
const line=()=>sample([[0,0],[400,12]]);

test("prepared symbol matcher survives formatter and mode toggles but refreshes changed recognition inputs",()=>{
  const {normalizeSymbolSettings}=require("../engine/symbol-templates"),symbols=normalizeSymbolSettings({mode:"auto"});
  const engine=new GraphiteEngine({...config,symbols}),matcher=engine.symbolMatcher;
  expect(matcher).toBeTruthy();const document=engine.document,before=engine.serialize();
  for(let i=0;i<6;i++){
    engine.configureRecognition({automaticFormatting:false});expect(engine.symbolMatcher).toBeNull();
    engine.configureRecognition({automaticFormatting:true});expect(engine.symbolMatcher).toBe(matcher);
    engine.configureRecognition({symbols:{...symbols,mode:"off",enabled:false}});expect(engine.symbolMatcher).toBeNull();
    engine.configureRecognition({symbols:{...symbols,mode:"suggest"}});expect(engine.symbolMatcher).toBe(matcher);
  }
  expect(engine.document).toBe(document);expect(engine.serialize()).toBe(before);expect(engine.history.undoCount).toBe(0);
  engine.configureRecognition({symbols:{...symbols,sensitivity:.9}});const changed=engine.symbolMatcher;expect(changed).not.toBe(matcher);
  engine.configure({symbols:{...symbols,sensitivity:.9}});expect(engine.symbolMatcher).toBe(changed);
  engine.configure({automaticFormatting:false});expect(engine.symbolMatcher).toBeNull();
  engine.configure({automaticFormatting:true});expect(engine.symbolMatcher).toBe(changed);
  expect(new GraphiteEngine({...config,symbols,automaticFormatting:false},{symbolMatcher:matcher}).symbolMatcher).toBeNull();
  expect(new GraphiteEngine({...config,symbols:{...symbols,enabled:false,mode:"off"}},{symbolMatcher:matcher}).symbolMatcher).toBeNull();
});

test("legacy wet symbol packets keep all old packs until compilation, then adopt the v2 selection",()=>{
  const {PACKS,DEFAULT_TEMPLATES}=require("../engine/symbol-catalog"),packs=PACKS.map(pack=>pack.id);
  const source=new GraphiteEngine({...config,deferPrimitives:true,symbols:{enabled:true,mode:"auto",version:1,packs:[]}});
  const points=DEFAULT_TEMPLATES.templates.find(item=>item.symbol==="∫").strokes[0].map(([x,y])=>({x:300+x*.5,y:300+y*.5}));
  source.addStroke(points,{id:"legacy-integral"});const raw=source.serialize();
  const current={enabled:true,mode:"auto",version:2,packs:[]};
  const loaded=new GraphiteEngine({...config,deferPrimitives:true,symbols:current});loaded.load(raw);
  expect(loaded.options.symbols).toMatchObject({version:2,packs});expect(loaded.pendingRecognition.symbols.packs).toEqual([]);
  const restarted=new GraphiteEngine({...config,symbols:current});restarted.load(loaded.serialize());expect(restarted.options.symbols.packs).toEqual(packs);
  loaded.compileWetStrokes();expect(loaded.getContentStrokes()[0].symbol?.value).toBe("∫");expect(loaded.options.symbols.packs).toEqual([]);
  loaded.addStroke(points.map(point=>({...point,y:point.y+400})),{id:"v2-integral"});loaded.compileWetStrokes();
  expect(loaded.getContentStrokes().find(stroke=>stroke.id==="v2-integral").symbol).toBeUndefined();
  const v2=new GraphiteEngine({...config,symbols:current});v2.addStroke(points);const roundtrip=new GraphiteEngine({...config,symbols:current});roundtrip.load(v2.serialize());expect(roundtrip.options.symbols.packs).toEqual([]);
});
test("wet symbol mode changes use the current mode with a reused matcher and after history or reopening",()=>{
  const {normalizeSymbolSettings}=require("../engine/symbol-templates"),{DEFAULT_TEMPLATES}=require("../engine/symbol-catalog");
  const symbols=normalizeSymbolSettings({mode:"auto"}),engine=new GraphiteEngine({...config,deferPrimitives:true,symbols});
  const paths=DEFAULT_TEMPLATES.templates.find(item=>item.symbol==="*").strokes.map(path=>path.map(([x,y])=>({x:300+x*.5,y:300+y*.5})));
  for(const points of paths)engine.addStroke(points,{deferRecognition:true});
  const raw=engine.getContentStrokes().map(stroke=>stroke.points),saved=engine.serialize(),matcher=engine.symbolMatcher;
  for(const mode of ["suggest","off","suggest","auto"]){
    engine.configureRecognition({symbols:{...symbols,mode,enabled:mode!=="off"}});
    expect(engine.symbolMatcher).toBe(mode==="off"?null:matcher);engine.prepareSymbolStrokes();
    expect(engine.getSymbolSuggestions()).toHaveLength(mode==="suggest"?1:0);
    if(mode!=="auto")expect(engine.getContentStrokes().map(stroke=>stroke.points)).toEqual(raw);
    else expect(engine.getContentStrokes()[0].symbol?.value).toBe("*");
  }
  engine.configureRecognition({symbols:{...symbols,mode:"off",enabled:false}});
  engine.undo();engine.redo();expect(engine.symbolMatcher).toBeNull();
  expect(engine.options.symbols.mode).toBe("off");expect(engine.document.recognitionProfile.symbols.mode).toBe("off");
  for(const mode of ["suggest","off"]){
    const reopened=new GraphiteEngine({...config,deferPrimitives:true,symbols:{...symbols,mode,enabled:mode!=="off"}});reopened.load(saved);
    reopened.preparePrimitiveStrokes();expect(reopened.getContentStrokes().some(stroke=>stroke.symbol)).toBe(false);
    expect(reopened.getSymbolSuggestions()).toHaveLength(mode==="suggest"?1:0);
  }
});
test("formatter off immediately gates existing wet ink, saved stroke profiles and new ink through history and restart",()=>{
  const engine=new GraphiteEngine({...config,deferPrimitives:true});
  const stroke=engine.addStroke(line(),{deferRecognition:true,id:"old"});
  stroke.recognitionProfile={automaticFormatting:true};
  engine.configureRecognition({automaticFormatting:false});engine.preparePrimitiveStrokes();
  expect(engine.options.automaticFormatting).toBe(false);expect(stroke.primitive).toBeUndefined();
  engine.addStroke(line().map(point=>({...point,y:point.y+400})),{id:"new"});
  engine.undo();engine.redo();engine.preparePrimitiveStrokes();
  expect(engine.options.automaticFormatting).toBe(false);expect(engine.getContentStrokes().some(stroke=>stroke.primitive)).toBe(false);
  const reopened=new GraphiteEngine({...config,automaticFormatting:false});reopened.load(engine.serialize());reopened.compileWetStrokes();
  expect(reopened.getContentStrokes().some(stroke=>stroke.primitive)).toBe(false);
  expect(extractPrimitives([stroke],{...config,automaticFormatting:false}).lines).toHaveLength(0);
  engine.configureRecognition({automaticFormatting:true});engine.preparePrimitiveStrokes();
  expect(engine.getContentStrokes().find(stroke=>stroke.id==="new").primitive).toBeUndefined();
});
test("source and bundled workers and fallback apply current master and symbol modes over an old wet profile",async()=>{
  const {normalizeSymbolSettings}=require("../engine/symbol-templates"),{DEFAULT_TEMPLATES}=require("../engine/symbol-catalog");
  const {createBackgroundProcessor}=require("../engine/background-processor"),{packState}=require("../engine/background-state");
  const symbols=normalizeSymbolSettings({mode:"auto"}),source=new GraphiteEngine({...config,deferPrimitives:true,symbols});
  for(const path of DEFAULT_TEMPLATES.templates.find(item=>item.symbol==="*").strokes)source.addStroke(path.map(([x,y])=>({x:300+x*.5,y:300+y*.5})),{deferRecognition:true});
  source.addStroke(line().map(point=>({...point,y:point.y+700})),{id:"line",deferRecognition:true});
  const state=source.document.captureState();
  for(const filename of ["../engine/worker.js","../engine-worker.js",null]){
    const worker=filename?new BackgroundEngine(path.resolve(__dirname,filename)):null,process=createBackgroundProcessor({yieldTask:()=>Promise.resolve()});
    try{
      for(const [index,mode]of ["suggest","off","auto","disabled"].entries()){
        const desired={...source.options,automaticFormatting:mode!=="disabled",symbols:{...symbols,mode:mode==="disabled"?"auto":mode,enabled:mode!=="off"}};
        const result=worker?await worker.run("preview",desired,state):await process({id:index,operation:"preview",options:desired,packed:structuredClone(packState(state))});
        expect(result.error).toBeUndefined();expect(result.symbolChanged,`${filename}/${mode}`).toBe(mode==="auto"?1:0);
        expect(result.symbolSuggestions).toHaveLength(mode==="suggest"?1:0);
        expect(result.changedStrokes.some(stroke=>stroke.id==="line"&&stroke.primitive==="line")).toBe(mode!=="disabled");
      }
    }finally{worker?.close();}
  }
},30000);
test("category and sign exclusions survive wet snapshots, restart, worker compilation and subsequent packets",async()=>{
  const {normalizeSymbolSettings}=require("../engine/symbol-templates"),{CORE_SYMBOLS,DEFAULT_TEMPLATES}=require("../engine/symbol-catalog");
  const {createBackgroundProcessor}=require("../engine/background-processor"),{packState}=require("../engine/background-state");
  const selected=normalizeSymbolSettings({mode:"auto",disabledSymbols:CORE_SYMBOLS.filter(symbol=>symbol!=="★")}),disabled={...selected,disabledCategories:["core"]};
  const paths=DEFAULT_TEMPLATES.templates.find(item=>item.symbol==="★").strokes.map(path=>path.map(([x,y])=>({x:300+x*.5,y:300+y*.5})));
  for(const filename of ["../engine/worker.js","../engine-worker.js",null]){
    const worker=filename?new BackgroundEngine(path.resolve(__dirname,filename)):null,process=createBackgroundProcessor({yieldTask:()=>Promise.resolve()});
    try{
      const source=new GraphiteEngine({...config,symbols:selected});for(const points of paths)source.addStroke(points,{deferRecognition:true});source.configureRecognition({symbols:disabled});
      const resumed=new GraphiteEngine({...config,symbols:disabled});resumed.load(source.serialize());
      expect(resumed.options.symbols.disabledSymbols).toEqual(selected.disabledSymbols);expect(resumed.options.symbols.disabledCategories).toEqual([]);expect(resumed.pendingRecognition.symbols.disabledCategories).toEqual(["core"]);
      let sent=false;const compile=async()=>{const state=resumed.document.captureState(),desired={...resumed.options,...resumed.pendingRecognition};const result=worker?await worker.run("compile",desired,state):await process({id:1,operation:"compile",options:sent?undefined:desired,packed:structuredClone(packState(state))});sent=true;expect(result.error).toBeUndefined();resumed.applyBackgroundResult(result,"compile");};
      await compile();expect(resumed.getContentStrokes().some(stroke=>stroke.symbol?.value==="★")).toBe(true);expect(resumed.options.symbols.disabledCategories).toEqual(["core"]);
      for(const points of paths)resumed.addStroke(points.map(point=>({...point,y:point.y+400})),{deferRecognition:true});await compile();
      expect(resumed.getContentStrokes().filter(stroke=>stroke.symbol?.value==="★")).toHaveLength(1);
    }finally{worker?.close();}
  }
});

test("v6 roundtrip has one cell-size source and preserves its own profile and unrelated metadata",()=>{
  const engine=new GraphiteEngine({...config,paddingCells:3,clusterXRadiusFast:100});engine.addStroke(line(),{id:"ink",preserveInk:true});
  engine.document.extraData={custom:{enabled:false}};
  const data=JSON.parse(engine.serialize());expect(data.version).toBe(6);expect(data.fieldProfile.version).toBe(1);expect(data.fieldProfile.cellSize).toBeUndefined();
  const loaded=new GraphiteEngine({...config,cellSize:64,paddingCells:0,clusterXRadiusFast:24});loaded.load(JSON.stringify(data));
  expect(documentFieldState(loaded.document)).toEqual(documentFieldState(engine.document));expect(JSON.parse(loaded.serialize()).custom).toEqual({enabled:false});
  expect(loaded.history.undoCount).toBe(0);
});
test("legacy files use the immutable baseline and their stored cell size before building occupancy",()=>{
  const baseline={...FIELD_DEFAULTS,cellSize:48,paddingCells:3,smoothingCells:0,clusterXRadiusFast:88};
  const source={version:5,canvas:{mode:"free-dots",cellSize:16},wetStrokes:[createStroke(line(),{id:"ink"})]};
  for(const defaults of [{cellSize:96,paddingCells:8},{cellSize:8,paddingCells:0}]){
    const engine=new GraphiteEngine({...defaults,legacyFieldDefaults:baseline});engine.load(JSON.stringify(source));
    expect(documentFieldState(engine.document)).toEqual({...baseline,cellSize:16});expect(engine.document.grid.cellSize).toBe(16);
    expect(source.version).toBe(5);expect(engine.history.undoCount).toBe(0);
  }
  expect(documentFieldState(GraphiteDocument.fromJSON(JSON.stringify(source.wetStrokes),{legacyFieldDefaults:baseline}))).toEqual(baseline);
});
test("invalid mandatory v6 profiles reject atomically without replacing the loaded document",()=>{
  const engine=new GraphiteEngine(config);engine.addStroke(line(),{preserveInk:true});const document=engine.document,serialized=engine.serialize();
  const original=JSON.parse(serialized);
  for(const patch of [{fieldProfile:null},{fieldProfile:{...original.fieldProfile,version:2}},{fieldProfile:{...original.fieldProfile,paddingCells:.5}},
    {fieldProfile:{...original.fieldProfile,clusterYRadius:"20"}},{canvas:{...original.canvas,cellSize:0}},{version:8}]){
    expect(()=>engine.load(JSON.stringify({...original,...patch}))).toThrow();expect(engine.document).toBe(document);expect(engine.serialize()).toBe(serialized);
  }
});
test("explicit field rebuild keeps coordinates, links and exact partitions together through one undo",()=>{
  const engine=new GraphiteEngine(config);const a=engine.addStroke(sample([[0,0],[40,10]]),{id:"a",preserveInk:true});
  const b=engine.addStroke(sample([[300,0],[340,10]]),{id:"b",preserveInk:true});engine.compileWetStrokes();engine.tags.add([a.id],"#saved");
  const before=engine.document.captureState(),history=engine.history.undoCount;
  expect(engine.rebuildFields({...FIELD_DEFAULTS,cellSize:32,paddingCells:2,clusterXRadiusFast:120})).toBe(true);
  const after=engine.document.captureState();expect(engine.history.undoCount).toBe(history+1);
  expect(engine.getContentStrokes().find(stroke=>stroke.id===b.id).points).toEqual(b.points);
  expect(engine.undo()).toBe("field-profile");expect(engine.document.captureState()).toEqual(before);
  expect(engine.redo()).toBe("field-profile");expect(engine.document.captureState()).toEqual(after);
  expect(engine.rebuildFields(documentFieldState(engine.document))).toBe(false);
});
test("field rebuild preserves manual cuts, paperclip topology and logical addresses across reload and history",()=>{
  const engine=new GraphiteEngine({...config,smoothingCells:0}),ink=(id,x,y=20)=>({...createStroke([{x,y},{x:x+12,y:y+15}],{id}),preserveInk:true});
  engine.document.addNode({id:"word",kind:"text",createdAt:1000,strokes:[ink("left",0),ink("right",80)]});
  engine.tools.separateFields([{x:50,y:-30},{x:50,y:110}]);
  engine.document.addNode({id:"clip-a",kind:"text",createdAt:1000,strokes:[ink("a",500,500)]});
  engine.document.addNode({id:"clip-b",kind:"text",createdAt:1000,strokes:[ink("b",800,500)]});
  engine.tools.mergeFields(["clip-a","clip-b"]);engine.links.create(["left"],["right"]);engine.tags.add(["a"],"#kept");
  const before=engine.document.captureState(),count=engine.history.undoCount;
  const ownership=()=>engine.getNodes().map(node=>({id:node.id,ids:node.strokes.map(stroke=>stroke.id),topology:node.topology,locked:node.autoMergeLocked}));
  const original=structuredClone(ownership()),geometry=engine.getContentStrokes().map(({id,points})=>({id,points}));
  expect(engine.rebuildFields({...FIELD_DEFAULTS,cellSize:32,paddingCells:2,clusterXRadiusFast:120,clusterXRadiusSlow:80,clusterYRadius:40})).toBe(true);
  expect(ownership()).toEqual(original);expect(engine.document.separations).toEqual(before.separations);expect(engine.links.all).toEqual(before.strokeLinks);expect(engine.tags.all).toEqual(before.strokeTags);
  expect(engine.getContentStrokes().map(({id,points})=>({id,points}))).toEqual(geometry);expect(engine.history.undoCount).toBe(count+1);
  const after=engine.document.captureState(),loaded=new GraphiteEngine(config);loaded.load(engine.serialize());
  expect(loaded.document.captureState()).toEqual(after);engine.undo();expect(engine.document.captureState()).toEqual(before);engine.redo();expect(engine.document.captureState()).toEqual(after);
});
test("failed field rebuild restores profile, geometry, links and history atomically",()=>{
  const engine=new GraphiteEngine(config);engine.addStroke(line(),{id:"raw",preserveInk:true});
  const before=engine.document.captureState(),count=engine.history.undoCount;
  engine.document.mergeContentNodesByFieldOverlap=()=>{throw new Error("injected rebuild failure");};
  expect(()=>engine.rebuildFields({...FIELD_DEFAULTS,cellSize:32})).toThrow("injected rebuild failure");
  expect(engine.document.captureState()).toEqual(before);expect(engine.options.cellSize).toBe(16);expect(engine.history.undoCount).toBe(count);
});
test("recognition configuration waits for a started contact, then the entire wet packet and survives restart",()=>{
  const engine=new GraphiteEngine(config);engine.beginRecognitionBatch();const revision=engine.recognitionRevision;
  engine.configureRecognition({recognizeLines:false});expect(engine.recognitionRevision).toBe(revision);
  engine.addStroke(line(),{id:"first"});engine.endRecognitionBatch();expect(engine.options.recognizeLines).toBe(true);
  const loaded=new GraphiteEngine({...config,recognizeLines:false});loaded.load(engine.serialize());
  expect(loaded.options.recognizeLines).toBe(true);expect(loaded.pendingRecognition.recognizeLines).toBe(false);
  loaded.compileWetStrokes();expect(loaded.options.recognizeLines).toBe(false);expect(loaded.getContentStrokes()[0].primitive).toBe("line");
  loaded.addStroke(line().map(point=>({...point,y:point.y+300})),{id:"next"});loaded.preparePrimitiveStrokes();
  expect(loaded.getContentStrokes().find(stroke=>stroke.id==="next").primitive).toBeUndefined();
});
test("cancelled empty contacts drain queued recognition and cosmetic changes never revise it",()=>{
  const engine=new GraphiteEngine(config);const before=engine.recognitionRevision;
  expect(engine.configureRecognition({showVdb:false,density:"compact"})).toBe(false);expect(engine.recognitionRevision).toBe(before);
  engine.beginRecognitionBatch();engine.configureRecognition({wavePreset:"strict"});expect(engine.options.wavePreset).toBe("standard");
  engine.endRecognitionBatch();expect(engine.options.wavePreset).toBe("strict");
});
test("recognition cache includes options and disabled detectors/master keep raw ink",()=>{
  const stroke=createStroke(line()),cache=new WeakMap();expect(extractPrimitives([stroke],{cellSize:16},cache).lines[0].stroke.primitive).toBe("line");
  expect(extractPrimitives([stroke],{cellSize:16,recognizeLines:false},cache).textStrokes[0].primitive).toBeUndefined();
  const engine=new GraphiteEngine({...config,automaticFormatting:false});const ink=engine.addStroke(line(),{id:"raw"});engine.preparePrimitiveStrokes();engine.compileWetStrokes();
  expect(engine.getContentStrokes()[0].points).toEqual(ink.points);expect(engine.getContentStrokes()[0].primitive).toBeUndefined();
  const oval=createStroke(Array.from({length:81},(_,i)=>({x:150+80*Math.cos(i*Math.PI/40),y:150+50*Math.sin(i*Math.PI/40),t:i*8})));
  expect(detectEllipse(oval,{recognizeEllipses:false})).toBeNull();expect(detectLine(stroke,{recognizeLines:false})).toBeNull();
});
test("arrow gestures remain independent of automatic formatting through history, compile and reload",()=>{
  for(const paths of [[sample([[0,0],[200,0],[170,-20],[200,0],[175,25]])],[sample([[0,0],[200,0]]),sample([[170,-20],[200,0],[175,25]])],[sample([[0,0],[200,0]]),sample([[200,0],[170,-20]]),sample([[200,0],[175,25]])]]){
    const engine=new GraphiteEngine({...config,automaticFormatting:false,arrowGestures:true});let arrow;
    paths.forEach((points,index)=>{arrow=engine.addStroke(points,{id:`source-${index}`,createdAt:1000+index*300,startedAt:900+index*300});});
    expect(arrow.primitive).toBe("arrow");expect(engine.getContentStrokes()).toHaveLength(1);expect(engine.undo()).toBe("arrow");expect(engine.redo()).toBe("arrow");engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    const reloaded=new GraphiteEngine({...config,automaticFormatting:false,arrowGestures:true});reloaded.load(engine.serialize());expect(reloaded.getContentStrokes()[0].arrow).toEqual(arrow.arrow);
  }
  for(const mode of ["disabled","capture","preserve"]){const engine=new GraphiteEngine({...config,automaticFormatting:false,arrowGestures:mode!=="disabled"});if(mode==="capture")engine.document.captureInk=true;const points=sample([[0,0],[200,0],[170,-20],[200,0],[175,25]]),stroke=engine.addStroke(points,{preserveInk:mode==="preserve"});expect(stroke.primitive).toBeUndefined();expect(stroke.preserveInk).toBe(true);}
  for(const mode of ["compile","moved","timeout"]){const engine=new GraphiteEngine({...config,automaticFormatting:false,arrowGestures:true}),shaft=engine.addStroke(sample([[0,0],[200,0]]),{createdAt:1000});if(mode==="compile")engine.compileWetStrokes();if(mode==="moved")shaft.points=shaft.points.map(point=>({...point,y:point.y+500}));const head=engine.addStroke(sample([[170,-20],[200,0],[175,25]]),{createdAt:mode==="timeout"?10000:1400});expect(head.primitive,mode).toBeUndefined();expect(engine.getContentStrokes()).toHaveLength(2);}
});
test("strict, standard and soft presets accept geometric positives and reject non-geometric negatives",()=>{
  const rect=sample([[0,0],[200,0],[200,120],[0,120],[0,0]]),corner=sample([[0,0],[200,0],[200,120]]);
  const triangle=sample([[0,0],[200,0],[100,150],[0,0]]),oval=Array.from({length:81},(_,i)=>({x:150+100*Math.cos(i*Math.PI/40),y:150+70*Math.sin(i*Math.PI/40),t:i*8}));
  const zigzag=sample([[0,0],[50,50],[100,-50],[150,50],[200,-50],[250,0]]);
  for(const preset of ["strict","standard","soft"]){
    const options={cellSize:16,rectanglePreset:preset,cornerPreset:preset,wavePreset:preset};
    expect(detectShape(createStroke(rect),options)?.kind).toBe("rectangle");expect(detectShape(createStroke(corner),options)?.kind).toBe("angle");
    expect(detectShape(createStroke(triangle),options)).toBeNull();expect(detectShape(createStroke(oval),options)).toBeNull();expect(detectWave(createStroke(zigzag),options)).toBeNull();
    for(const contour of require("./fixtures/contours").waves)expect(detectWave(createStroke(contour.map(([x,y],i)=>({x,y,t:i*8}))),options)?.kind).toBe("wave");
  }
});
test("recognition presets have progressively wider measured shape and wave tolerances",()=>{
  const presets=["strict","standard","soft"];
  for(const [degrees,expected] of [[34,[false,true,true]],[40,[false,false,true]]]){
    const rectangle=createStroke(sample([[0,0],[200,0],[200,120],[0,120],[0,0]],1,degrees*Math.PI/180));
    expect(presets.map(rectanglePreset=>detectShape(rectangle,{cellSize:16,rectanglePreset})?.kind==="rectangle")).toEqual(expected);
  }
  for(const [degrees,expected] of [[24,[false,true,true]],[28,[false,false,true]]]){
    const corner=createStroke(sample([[0,0],[200,0],[200,120]],1,degrees*Math.PI/180).map((point,i)=>({...point,t:i*40})));
    expect(presets.map(cornerPreset=>detectShape(corner,{cellSize:16,cornerPreset})?.kind==="angle")).toEqual(expected);
  }
  for(const [distortion,expected] of [[20,[false,true,true]],[24,[false,false,true]]]){
    const wave=createStroke(Array.from({length:321},(_,i)=>{const u=i/320;return {x:640*u+distortion*Math.sin(10*Math.PI*u),y:40*Math.sin(6*Math.PI*u),t:i*8};}));
    expect(presets.map(wavePreset=>!!detectWave(wave,{cellSize:16,wavePreset}))).toEqual(expected);
  }
});
test("warm source and bundled workers refresh accuracy from each packet when transport omits unchanged options",async()=>{
  const {createBackgroundProcessor}=require("../engine/background-processor"),{packState}=require("../engine/background-state");
  const cases=[
    ["rectanglePreset","rectangle",sample([[0,0],[200,0],[200,120],[0,120],[0,0]],1,40*Math.PI/180)],
    ["cornerPreset","angle",sample([[0,0],[200,0],[200,120]],1,28*Math.PI/180).map((point,i)=>({...point,t:i*40}))],
    ["wavePreset","wave",Array.from({length:321},(_,i)=>{const u=i/320;return {x:640*u+24*Math.sin(10*Math.PI*u),y:40*Math.sin(6*Math.PI*u),t:i*8};})]
  ];
  for(const filename of ["../engine/worker.js","../engine-worker.js",null])for(const [key,kind,points]of cases){
    const worker=filename?new BackgroundEngine(path.resolve(__dirname,filename)):null,process=createBackgroundProcessor({yieldTask:()=>Promise.resolve()}),desired={...config,[key]:"soft"};
    try{
      for(const [index,preset]of ["strict","soft","strict"].entries()){
        const engine=new GraphiteEngine({...config,[key]:preset});engine.addStroke(points,{deferRecognition:true});const state=engine.document.captureState();
        const result=worker?await worker.run("compile",desired,state):await process({id:index,operation:"compile",options:index?undefined:desired,packed:structuredClone(packState(state))});
        expect(result.error).toBeUndefined();engine.applyBackgroundResult(result,"compile");expect(engine.getContentStrokes().some(stroke=>stroke.primitive===kind),`${filename}:${key}:${preset}`).toBe(preset==="soft");
      }
    }finally{worker?.close();}
  }
});
test("per-kind switches gate raw recognition while already formatted objects retain their geometry",()=>{
  const oval=Array.from({length:81},(_,i)=>({x:150+100*Math.cos(i*Math.PI/40),y:150+70*Math.sin(i*Math.PI/40),t:i*8}));
  const wave=require("./fixtures/contours").waves[0].map(([x,y],i)=>({x,y,t:i*8}));
  for(const [kind,flag,points] of [
    ["line","recognizeLines",line()],
    ["rectangle","recognizeRectangles",sample([[0,0],[200,0],[200,120],[0,120],[0,0]])],
    ["angle","recognizeAngles",sample([[0,0],[200,0],[200,120]])],
    ["open-rectangle","recognizeAngles",sample([[0,0],[200,0],[200,120],[0,120]])],
    ["ellipse","recognizeEllipses",oval],["wave","recognizeWaves",wave],
    ["arrow","arrowGestures",sample([[0,0],[200,0],[160,-40],[200,0],[160,40]])]
  ]){
    const stroke=createStroke(points),options={cellSize:16,lineMinVoxels:6,gridSnap:false};
    const enabled=extractPrimitives([stroke],options),formatted=[...enabled.lines,...enabled.shapes].map(item=>item.stroke);
    expect(formatted.map(ink=>ink.primitive),kind).toContain(kind);
    const disabled=extractPrimitives([stroke],{...options,[flag]:false});
    expect([...disabled.lines,...disabled.shapes].some(item=>item.stroke.primitive===kind),kind).toBe(false);
    const kept=extractPrimitives(formatted,{...options,[flag]:false,automaticFormatting:false});
    expect([...kept.lines,...kept.shapes].map(item=>item.stroke.points),kind).toEqual(formatted.map(ink=>ink.points));
  }
});
test("direction, paper and geometry snapping can be disabled independently",()=>{
  const stroke=createStroke(sample([[2.3,3.7],[402.3,45.7]])),options={cellSize:16,canvas:{mode:"a4-grid",cellSize:16}};
  const snapped=extractPrimitives([stroke],options).lines[0].stroke;
  const noGrid=extractPrimitives([stroke],{...options,gridSnap:false}).lines[0].stroke;
  const noAngle=detectLine(stroke,{...options,angleSnap:false,gridSnap:false});
  expect(snapped.points[1].y).toBe(snapped.points[0].y);expect(snapped.points[1].x%16).toBe(0);
  expect(noGrid.points[1].y).toBe(noGrid.points[0].y);expect(noGrid.points[1].x).not.toBe(snapped.points[1].x);
  expect(noAngle.points[1].y-noAngle.points[0].y).toBeCloseTo(42,8);
  const {snapPrimitiveStroke}=require("../engine/snapping"),target=createStroke(sample([[0,0],[200,0]])),finish=createStroke(sample([[205,4],[205,122]]));
  expect(snapPrimitiveStroke(finish,[{stroke:target}],{cellSize:16}).stroke.primitive).toBe("angle");
  expect(snapPrimitiveStroke(finish,[{stroke:target}],{cellSize:16,recognizeAngles:false}).stroke.primitive).not.toBe("angle");
  expect(snapPrimitiveStroke(finish,[{stroke:target}],{cellSize:16,geometrySnap:false})).toBeNull();
});
test("source, bundled worker and cooperative fallback honor the saved recognition snapshot and current field state",async()=>{
  const {createBackgroundProcessor}=require("../engine/background-processor"),{packState}=require("../engine/background-state");
  for(const filename of ["../engine/worker.js","../engine-worker.js",null]){
   const worker=filename?new BackgroundEngine(path.resolve(__dirname,filename)):null;
   try{
    const engine=new GraphiteEngine({...config,cellSize:24,paddingCells:2});engine.addStroke(line(),{deferRecognition:true});engine.configureRecognition({recognizeLines:false});
    const desired={...engine.options,recognizeLines:false},state=engine.document.captureState();
    const result=worker?await worker.run("compile",desired,state):await createBackgroundProcessor({yieldTask:()=>Promise.resolve()})({id:1,operation:"compile",options:desired,packed:structuredClone(packState(state))});
    expect(result.error).toBeUndefined();engine.applyBackgroundResult(result,"compile");
    expect(engine.getContentStrokes()[0].primitive).toBe("line");expect(engine.options.recognizeLines).toBe(false);
    const direct=new GraphiteEngine(config);direct.document.restoreState(state);Object.assign(direct.options,state.recognitionProfile);direct.syncFieldOptions();direct.compileWetStrokes();
    expect(engine.getNodes().map(node=>({kind:node.kind,vdb:node.vdb,strokes:node.strokes}))).toEqual(direct.getNodes().map(node=>({kind:node.kind,vdb:node.vdb,strokes:node.strokes})));
    expect(engine.document.fieldProfile).toEqual(fieldProfile({...FIELD_DEFAULTS,cellSize:24,paddingCells:2}));
   }finally{worker?.close();}
  }
});
