// Integration smoke against the shipped worker bundle, not the source module.
const assert = require("assert/strict");
const path = require("path");
const { BackgroundEngine } = require("../engine/background");
const { GraphiteEngine } = require("../engine");
const { documentFieldState } = require("../engine/field-profile");
const { ellipseContainsStroke } = require("../engine/primitives");
const { ALL_SYMBOLS, DEFAULT_TEMPLATES } = require("../engine/symbol-catalog");
const { cleanSample } = require("../engine/symbol-templates");
const { points, digits } = require("./ink-negative-fixtures");
const handwriting = require("./fixtures/glyphs").templates;

async function main() {
  const background = new BackgroundEngine(path.resolve(__dirname, "../engine-worker.js"));
  const checks = [];
  const state = engine => ({ ...engine.document, fieldState:documentFieldState(engine.document),
    symbolSuggestions:engine.getSymbolSuggestions().map(({points,...item})=>item) });
  const run = async (engine, operation) => {
    const result = await background.run(operation, engine.options, state(engine));
    assert.ok(result);
    engine.applyBackgroundResult(result, operation === "compile" ? "compile" : "preview");
  };
  try {
    const {StorageCodec}=require('../src/storage/codec');
    const codec=new StorageCodec(()=>require('../engine/background').createWorker(path.resolve(__dirname,'../engine-worker.js')));
    try{
      assert.equal(await codec.probe(),true);
      const input=require('./fixtures/storage/document').documentFixture(4101);
      const message={task:'encode',input:JSON.stringify(input),format:'grph'};
      const a=await codec.run(message,{session:23,revision:1});
      const b=await codec.run(message,{session:23,revision:2,previous:a.cache});
      assert.equal(b.stats.encoded,0);assert.equal(b.stats.reused,a.stats.blocks);
      const back=await codec.run({task:'convert',input:b.bytes,format:'json'},{session:23,transfer:true});
      assert.deepEqual(JSON.parse(new TextDecoder().decode(back.bytes)),input);
      const {sha,utf8}=require('../engine/storage/primitives');
      const compact=JSON.stringify(require('./fixtures/storage/document').compactFixture());
      const plan=await codec.run({task:'compare',input:utf8(compact),format:'compact'},{session:25,transfer:true});
      assert.equal(plan.from,'json');assert.equal(plan.sizes.json,utf8(compact).length);
      assert.ok(plan.sizes.compact<plan.sizes.grph);assert.equal(plan.compacted,1);
      const packed=await codec.run({task:'convert',input:utf8(compact),format:'compact'},{session:25,transfer:true});
      assert.equal(await sha(packed.bytes),plan.after);assert.equal(packed.bytes.length,plan.targetBytes);
      const saved=await codec.run({task:'encode',input:compact,format:'grph',profile:'compact'},{session:25,previous:packed.cache});
      assert.equal(saved.stats.encoded,0);assert.equal(await sha(saved.bytes),plan.after);
      checks.push('storage worker compares three formats and reproduces the verified Compact plan on save');
      const controller=new AbortController();
      const interrupted=codec.run(message,{session:24,signal:controller.signal});
      await Promise.resolve();controller.abort();await assert.rejects(interrupted);
      const c=await codec.run(message,{session:24,previous:a.cache});
      assert.deepEqual(await require('../engine/storage/reader').readDocument(c.bytes),input);
      assert.equal(c.stats.reused,0);
      checks.push('storage worker validates gzip, reuses confirmed blocks, restores after cancellation and isolates sessions');
    }finally{codec.close();}
    assert.equal(ALL_SYMBOLS.length, 25);
    for(const symbol of ["□","✓","✗"])assert.ok(!ALL_SYMBOLS.includes(symbol));
    const sheet=new GraphiteEngine({cellSize:16});
    sheet.setCanvas({mode:"free-dots",cellSize:16});
    sheet.enableInkCapture();
    sheet.addStroke(points(digits["3"][0]));
    const loadedSheet=new GraphiteEngine();loadedSheet.load(sheet.serialize());
    assert.equal(loadedSheet.document.captureInk,true);
    assert.equal(loadedSheet.document.canvas.cellSize,16);
    assert.deepEqual(loadedSheet.getContentStrokes()[0].points,sheet.getContentStrokes()[0].points);
    checks.push("capture mode preserves a generated sample through reload");
    const three = points(digits["3"][0]);
    const engine = new GraphiteEngine({cellSize:16,deferPrimitives:true,symbols:{enabled:true,sensitivity:1,
      samples:[cleanSample({symbol:"}",strokes:[three]})]}});
    engine.addStroke(three);
    await run(engine,"compile");
    assert.ok(engine.getContentStrokes().every(stroke=>!stroke.symbol));
    checks.push("3 stays ink despite exact brace-labelled calibration");

    const gestureOptions={cellSize:16,automaticFormatting:false,arrowGestures:true,scratchErase:true,symbols:{enabled:true}};
    const gestures=new GraphiteEngine(gestureOptions);
    gestures.addStroke(points([[5,300],[90,300]]),{id:"raw-gesture-target",createdAt:1000});
    const rawPoints=structuredClone(gestures.getContentStrokes()[0].points);
    gestures.addStroke(points([[0,0],[200,0]]),{id:"raw-arrow-shaft",createdAt:3000});
    for(const operation of ["primitive-preview","preview"])await run(gestures,operation);
    const arrow=gestures.addStroke(points([[175,-20],[200,0],[175,20]]),{id:"raw-arrow-head",startedAt:3200,createdAt:3400});
    assert.equal(arrow.primitive,"arrow");
    assert.deepEqual(gestures.getContentStrokes().find(stroke=>stroke.id==="raw-gesture-target").points,rawPoints);
    const erase=points([[0,282],[12,318],[24,282],[36,318],[48,282],[60,318],[72,282],[84,318],[96,282]]);
    assert.equal(gestures.addStroke(erase).gesture,"erase");assert.equal(gestures.undo(),"erase");assert.equal(gestures.redo(),"erase");
    for(const operation of ["primitive-preview","preview","compile"])await run(gestures,operation);
    const gestureReload=new GraphiteEngine(gestureOptions);gestureReload.load(gestures.serialize());
    assert.equal(gestureReload.getContentStrokes().length,1);assert.deepEqual(gestureReload.getContentStrokes()[0].arrow,arrow.arrow);
    checks.push("arrow and scratch-erase gestures stay independent of autoformatting through worker previews, Undo, compile and reload");

    const linked=new GraphiteEngine({cellSize:16,smoothingCells:0,blockingMaxGapCells:0,symbols:{enabled:false}});
    for(const [id,x]of [["source",100],["target",400]])linked.addStroke([{x,y:100},{x:x+20,y:110}],{id,preserveInk:true});
    const link=linked.links.create(["source"],["target"]);
    for(const operation of ["primitive-preview","preview","compile"])await run(linked,operation);
    const reopened=new GraphiteEngine();reopened.load(linked.serialize());
    assert.deepEqual(reopened.links.all,[link]);assert.deepEqual(reopened.links.targets(link).map(s=>s.id),["target"]);
    assert.equal(reopened.links.remove(link.id),true);assert.equal(reopened.getContentStrokes().length,2);
    checks.push("stroke links survive bundled-worker previews, compilation and reload; unlink preserves all ink");

    const deferred = new GraphiteEngine({cellSize:16,lineMinVoxels:4,deferPrimitives:true,symbols:{enabled:false}});
    for(const [i,vertices] of [[[0,100],[240,100]],[[240,100],[240,260]]].entries()){
      deferred.addStroke(vertices.map(([x,y])=>({x,y})),{id:`side-${i}`,createdAt:1000+i*300});
      if(i===0)assert.ok(deferred.getWetStrokes().every(stroke=>!stroke.primitive&&stroke.pendingPrimitive));
      else assert.deepEqual(deferred.getWetStrokes().map(stroke=>stroke.primitive),["angle"]);
    }
    await run(deferred,"primitive-preview");
    assert.deepEqual(deferred.getWetStrokes().map(stroke=>stroke.primitive),["angle"]);
    checks.push("a line waits, but its completed corner appears on pen-up with symbols disabled");

    const shortInk=new GraphiteEngine({cellSize:16,lineMinVoxels:12,deferPrimitives:true,scratchErase:false,symbols:{enabled:true}});
    const shortOriginals=[];
    for(const [i,vertices] of [[[300,300],[364,301]],[[367,303],[367,355]]].entries()){
      shortOriginals.push(shortInk.document.createStroke(vertices.map(([x,y])=>({x,y}))).points);
      shortInk.addStroke(vertices.map(([x,y])=>({x,y})),{createdAt:1000+i*300});
    }
    assert.deepEqual(shortInk.getWetStrokes().map(s=>s.primitive),["angle"]);
    assert.deepEqual(shortInk.getWetStrokes()[0].primitiveSources.map(s=>s.points),shortOriginals);
    for(const operation of ["primitive-preview","preview","compile"])await run(shortInk,operation);
    assert.deepEqual(shortInk.getContentStrokes().map(s=>s.primitive),["angle"]);
    checks.push("short first and finishing sides assemble below the configured standalone minimum and survive worker compilation");

    for(const cells of [24,24.1]){
      const flourish=new GraphiteEngine({cellSize:16,lineMinVoxels:4,deferPrimitives:true,symbols:{enabled:false}});
      const result=flourish.addStroke([{x:300,y:300,t:0},{x:300+16*cells,y:300,t:400}]);
      assert.equal(result.primitive,cells>24?"line":undefined);
      await run(flourish,"primitive-preview");
      assert.deepEqual(flourish.getWetStrokes().map(s=>s.primitive),["line"]);
    }
    checks.push("exactly 24 local voxels waits; a line longer than 24 converts on pen-up");

    const writingOptions={cellSize:16,deferPrimitives:true,scratchErase:false,arrowGestures:false,symbols:{enabled:true}};
    const held=new GraphiteEngine(writingOptions);
    held.addStroke(points([[0,0],[30,0],[30,40]]),{id:"held-corner",createdAt:1000});
    held.addStroke(points([[200,200],[400,200]]),{id:"ordinary-line",createdAt:3000});
    assert.equal(held.getWetStrokes()[0].writingPending,true);
    await run(held,"writing-preview");
    assert.equal(held.getWetStrokes().find(s=>s.id==="held-corner").primitive,"angle");
    assert.equal(held.getWetStrokes().find(s=>s.id==="ordinary-line").primitive,undefined);
    const writing=new GraphiteEngine(writingOptions);
    writing.addStroke(points([[0,0],[30,0],[30,40]]),{id:"writing-corner",startedAt:800,createdAt:1000});
    const writingState=()=>state(writing);
    const discardedWriting=await background.run("writing-preview",writing.options,writingState());
    assert.equal(discardedWriting.changedStrokes[0].primitive,"angle");
    writing.addStroke(points([[42,0],[47,40],[55,0],[65,40]]),{id:"next-letter",startedAt:1200,createdAt:2400});
    const writingOriginals=writing.getWetStrokes().map(s=>({id:s.id,points:s.points}));
    for(const operation of ["writing-preview","primitive-preview","preview","compile"])await run(writing,operation);
    assert.ok(writing.getContentStrokes().every(s=>s.writingText&&!s.primitive));
    const reloadedWriting=new GraphiteEngine(writingOptions);reloadedWriting.load(writing.serialize());
    await run(reloadedWriting,"compile");
    assert.deepEqual(reloadedWriting.getContentStrokes().map(s=>({id:s.id,points:s.points})),writingOriginals);
    checks.push("writing-preview settles only held geometry; resumed writing discards speculative geometry and preserves pen data through compile/reload");

    const integralSample=handwriting.find(s=>s.id==="integral");
    const doubleIntegral=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true,packs:["math"]}});
    for(const [i,p] of integralSample.strokes.concat(integralSample.strokes.map(p=>p.map(([x,y])=>[x+65,y+2]))).entries())
      doubleIntegral.addStroke(p.map(([x,y])=>({x:x+300,y:y+200})),{id:`integral-${i}`,createdAt:1000+i*700});
    const integralOriginals=doubleIntegral.getWetStrokes().map(s=>s.points);
    for(const operation of ["primitive-preview","preview","compile"])await run(doubleIntegral,operation);
    assert.deepEqual(doubleIntegral.getContentStrokes().map(s=>s.symbol?.value),["∬"]);
    assert.equal(doubleIntegral.restoreSymbols(),1);
    assert.deepEqual(doubleIntegral.getContentStrokes().map(s=>s.points),integralOriginals);
    const loops=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true,packs:["math"]}});
    for(const [i,y] of [200,230].entries())loops.addStroke(Array.from({length:49},(_,j)=>({
      x:300+12*Math.cos(j*Math.PI/24),y:y+12*Math.sin(j*Math.PI/24)})),{createdAt:1000+i*300});
    for(const operation of ["primitive-preview","preview","compile"])await run(loops,operation);
    assert.ok(loops.getContentStrokes().every(s=>!["∫","∬"].includes(s.symbol?.value)));
    checks.push("two adjacent integrals become ∬; two stacked circles do not become an integral");

    for(const gestureMode of ["off","veto","soft"])for(const symbol of ["√","∞"]){
      const current=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true,gestureMode,packs:["math"]}});
      const paths=DEFAULT_TEMPLATES.templates.find(s=>s.symbol===symbol).strokes;
      current.addStroke(paths[0].map(([x,y],i)=>({x:300+x*.5,y:300+y*.5,t:i*11,pressure:.7})),{startedAt:1000,createdAt:1300});
      const original=current.getWetStrokes()[0].points;
      await run(current,"primitive-preview");assert.equal(current.getWetStrokes()[0].primitive,undefined);
      for(const operation of ["preview","compile"])await run(current,operation);
      assert.deepEqual(current.getContentStrokes().map(s=>s.symbol?.value),[symbol]);
      assert.equal(current.restoreSymbols(),1);assert.deepEqual(current.getContentStrokes()[0].points,original);
    }
    checks.push("√ and continuous ∞ wait for symbol preview, recognize in all gesture modes and restore exact pen data");

    const ellipse=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:false},smoothingCells:0,blockingMaxGapCells:0});
    ellipse.addStroke(Array.from({length:81},(_,i)=>({x:300+100*Math.cos(i*Math.PI/40),y:300+100*Math.sin(i*Math.PI/40)})));
    const base={...ellipse.getWetStrokes()[0].ellipse};
    ellipse.addStroke([{x:280,y:300},{x:408,y:300}],{preserveInk:true});
    assert.ok(ellipse.getWetStrokes().find(s=>s.ellipse).ellipse.rx>base.rx);
    await run(ellipse,"primitive-preview");
    assert.ok(ellipse.getWetStrokes().find(s=>s.ellipse).ellipse.rx>base.rx);
    await run(ellipse,"compile");const node=ellipse.getNodes().find(n=>n.ellipse),before={...node.ellipse};
    // Growth can shift the centre too. Use a long enough owned stroke that the
    // fitted radius itself must exceed the original geometric-guess limit.
    const crossing=ellipse.addStroke([{x:395,y:310},{x:600,y:310}],{preserveInk:true});
    assert.ok(node.ellipse.rx>before.rx);assert.equal(ellipse.lastStrokeChange.nodesChanged,true);
    assert.ok(node.ellipse.rx>base.rx*1.6);assert.equal(crossing.ellipseId,node.strokes[0].id);
    assert.ok(ellipseContainsStroke(node.ellipse,crossing));
    await run(ellipse,"primitive-preview");
    assert.ok(node.ellipse.rx>before.rx);assert.deepEqual(node.strokes[0].ellipse,node.ellipse);
    assert.deepEqual(node.bbox,node.strokes[0].bbox);
    const loaded=new GraphiteEngine(ellipse.options);loaded.load(ellipse.serialize());
    assert.deepEqual(loaded.getNodes().find(n=>n.id===node.id).ellipse,node.ellipse);
    assert.equal(loaded.getWetStrokes().find(s=>s.id===crossing.id).ellipseId,node.strokes[0].id);
    assert.equal(ellipse.undo(),"stroke");assert.deepEqual(ellipse.getNodes().find(n=>n.id===node.id).ellipse,before);
    checks.push("writing started inside existing ellipses fits past the original scale limit with worker, reload and undo parity");

    const retryEllipse=new GraphiteEngine(ellipse.options);
    retryEllipse.addStroke(Array.from({length:81},(_,i)=>({x:300+100*Math.cos(i*Math.PI/40),y:300+100*Math.sin(i*Math.PI/40)})));
    retryEllipse.compileWetStrokes();
    const retryNode=retryEllipse.getNodes()[0];
    retryEllipse.document.addWetStroke(retryEllipse.document.createStroke([{x:390,y:300},{x:420,y:300}]));
    const retryState=()=>state(retryEllipse);
    const discarded=await background.run("primitive-preview",retryEllipse.options,retryState());
    assert.equal(discarded.nodeGeometry.length,1);
    const retried=await background.run("primitive-preview",retryEllipse.options,retryState());
    assert.equal(retried.nodeGeometry.length,1);assert.ok(retried.changedIds.includes(retryNode.strokes[0].id));
    retryEllipse.applyBackgroundResult(retried,"preview");
    assert.ok(ellipseContainsStroke(retryNode.ellipse,retryEllipse.getWetStrokes()[0]));
    checks.push("discarded bundled-worker ellipse previews retry with current geometry instead of stale cached changes");

    const fields=new GraphiteEngine({cellSize:16,smoothingCells:0,blockingMaxGapCells:0,symbols:{enabled:false}});
    const {bboxOfStrokes}=require("../engine/geometry");
    for(const [id,x] of [["left",0],["right",300]]){
      const stroke=fields.document.createStroke([{x,y:16},{x:x+12,y:31}],{id,createdAt:1000});
      fields.document.addNode({id,kind:"text",strokes:[stroke],bbox:bboxOfStrokes([stroke]),createdAt:1000});
    }
    fields.tools.mergeFields(["left","right"]);
    assert.equal(fields.getNodes().length,1);assert.equal(fields.getNodes()[0].topology.joins[0].kind,"tether");
    fields.tools.separateFields([{x:150,y:-20},{x:150,y:100}]);
    const savedSeparations=fields.document.separations;
    assert.equal(fields.getNodes().length,2);assert.ok(savedSeparations.length);
    // The separated node receives a new ID; transform by the right stroke owner.
    const rightField=fields.getNodes().find(node=>node.strokes.some(stroke=>stroke.id==="right"));
    fields.tools.transformFields([rightField.id],{dx:-300});
    fields.addStroke([{x:2,y:20},{x:10,y:25}],{preserveInk:true});
    await run(fields,"compile");
    assert.equal(fields.getNodes().length,2);assert.deepEqual(fields.document.separations,savedSeparations);
    assert.equal(fields.document.barrierCells.size,0);
    checks.push("field topology, whole-stroke scissors, persistent exclusions and transformed overlap survive bundled-worker compilation");

    const capture = new GraphiteEngine({symbols:{enabled:true}});
    capture.load(JSON.stringify({format:"graphite",version:3,captureInk:true,wetStrokes:[],nodes:[]}));
    capture.addStroke([{x:0,y:0,t:0},{x:500,y:0,t:300}]);
    const original = capture.getWetStrokes()[0].points;
    await run(capture,"compile");
    assert.deepEqual(capture.getContentStrokes()[0].points,original);
    assert.equal(capture.getContentStrokes()[0].preserveInk,true);
    assert.equal(JSON.parse(capture.serialize()).captureInk,true);
    checks.push("sample sheet preserves original pen geometry");

    const bullet = new GraphiteEngine({cellSize:16,deferPrimitives:true,symbols:{enabled:true}});
    bullet.addStroke([{x:20,y:100},{x:20.1,y:100.1}]);
    bullet.addStroke(Array.from({length:25},(_,i)=>({x:28+i,y:90+20*(i%8)/7})),{createdAt:Date.now()+100});
    await run(bullet,"preview");
    assert.equal(bullet.getWetStrokes().filter(stroke=>stroke.symbol?.value==="•").length,1);
    checks.push("lead bullet recognises next to raw text");

    for(const standaloneBullets of [false,true]){
      const current=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true,standaloneBullets}});
      current.addStroke([{x:20,y:100,pressure:.7,t:0},{x:20.1,y:100.1,pressure:.6,t:25}],{id:"late-bullet",createdAt:1000});
      const original=current.getWetStrokes()[0].points;
      for(const operation of ["primitive-preview","preview","compile"])await run(current,operation);
      if(standaloneBullets)assert.equal(current.getContentStrokes()[0].symbol?.value,"•");
      else{
        assert.equal(current.getNodes().length,0);assert.deepEqual(current.getWetStrokes()[0].points,original);
        current.addStroke(Array.from({length:25},(_,i)=>({x:30+i,y:90+20*(i%8)/7})),{preserveInk:true,createdAt:30000});
        for(const operation of ["preview","compile"])await run(current,operation);
        assert.equal(current.getContentStrokes().find(s=>s.id==="late-bullet").symbol?.value,"•");
      }
    }
    checks.push("standalone bullets are opt-in; default raw markers survive compile and recognize with text added after a long pause");

    for(const symbol of ["↵","{","}","≈"]){
      const current=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true,packs:["arrows","math"]}});
      let paths;
      if(symbol==="≈")paths=[7,4].map((amp,j)=>Array.from({length:41},(_,i)=>({
        x:300+i*1.8+j*8,y:300+j*20+amp*Math.sin(i*Math.PI*2/40)+.05*i,pressure:.6,t:i*12
      })));
      else if(["{","}"].includes(symbol))paths=require("../engine/handwriting-profiles.json").templates
        .find(s=>s.id==="Фигурная скобка левая:11").strokes.map(p=>p.map(([x,y])=>({x:300+(symbol==="{"?x:-x),y:200+y,pressure:.7,t:17})));
      else paths=DEFAULT_TEMPLATES.templates.find(s=>s.symbol===symbol).strokes.map(p=>p.map(([x,y])=>({x:300+x*.6,y:200+y*.5})));
      if(["{","}"].includes(symbol))current.configure({symbols:{enabled:true,samples:[cleanSample({symbol,strokes:paths})]}});
      const originals=[];
      for(const[i,p]of paths.entries()){
        current.addStroke(p,{createdAt:1000+i*2200});originals.push(current.getWetStrokes().at(-1).points);
        await run(current,"primitive-preview");
        if(symbol==="≈"&&!i)await run(current,"preview");
      }
      for(const operation of ["preview","compile"])await run(current,operation);
      assert.equal(current.getContentStrokes().length,1);
      const clean=current.getContentStrokes()[0];assert.equal(clean.symbol?.value,symbol);
      const box=require("../engine/geometry").computeBBox(originals.flat());
      assert.ok(clean.bbox.maxX-clean.bbox.minX<=(box.maxX-box.minX)*.9+1e-6);
      if(["{","}"].includes(symbol)){
        assert.equal(clean.bbox.minY,box.minY);assert.equal(clean.bbox.maxY,box.maxY);
      }else assert.ok(clean.bbox.maxY-clean.bbox.minY<=(box.maxY-box.minY)*.9+1e-6);
      if(symbol==="↵")assert.ok(clean.symbol.paths[0].at(-1).x>clean.symbol.paths[0][0].x);
      assert.equal(current.restoreSymbols(),1);assert.deepEqual(current.getContentStrokes().map(s=>s.points),originals);
    }
    checks.push("compact glyph bounds, exact brace height with central retrace, down-right result arrow and unequal approximation bars survive bundled preview/compile");

    for(const id of ["left-brace","letter-zh","digit-0","narrow-box"]){
      const sample=handwriting.find(s=>s.id===id);
      assert.ok(sample,id);
      const recorded=new GraphiteEngine({cellSize:sample.cellSize,deferPrimitives:true,scratchErase:false,symbols:{enabled:true}});
      recorded.setCanvas(sample.source.canvas);
      for(const stroke of sample.source.strokes)recorded.addStroke(stroke.points,stroke);
      const original=recorded.getWetStrokes().map(s=>({id:s.id,points:s.points}));
      for(const operation of ["primitive-preview","preview","compile"])await run(recorded,operation);
      if(id==="left-brace"){
        assert.equal(recorded.getContentStrokes()[0].symbol?.value,"{");
        assert.equal(recorded.getContentStrokes()[0].symbol?.source,"brace");
        recorded.restoreSymbols();
        assert.deepEqual(recorded.getContentStrokes().map(s=>({id:s.id,points:s.points})),original);
      }else if(sample.negative)assert.ok(recorded.getContentStrokes().every(s=>!s.symbol),id);
      else assert.ok(recorded.getContentStrokes().every(s=>s.symbol?.value!=="◦"),id);
    }
    checks.push("bundled handwriting profiles recognise a brace, preserve 0/ж, reject checkbox-to-bullet and restore original metadata");
    const personalFixtures=require("./fixtures/glyphs").variants;
    for(const sample of personalFixtures.filter(sample=>ALL_SYMBOLS.includes(sample.symbol))){
      const current=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,
        symbols:{enabled:true,packs:["math"],samples:personalFixtures.map(s=>cleanSample(s))}});
      current.addStroke(sample.strokes[0].map(([x,y],i)=>({x:300+x,y:200+y,pressure:.6,t:i*13})),
        {id:sample.id,startedAt:1000,createdAt:1800});
      const original=current.getWetStrokes()[0].points;
      for(const operation of ["primitive-preview","preview","compile"])await run(current,operation);
      assert.deepEqual(current.getContentStrokes().map(s=>s.symbol?.value),[sample.symbol],sample.id);
      const loaded=new GraphiteEngine(current.options);loaded.load(current.serialize());
      assert.equal(loaded.restoreSymbols(),1);assert.deepEqual(loaded.getContentStrokes()[0].points,original);
    }
    checks.push("personal continuous asterisks, narrow roots and infinity survive bundled preview/compile and exact ink restoration");
    const tallBraces=require("./fixtures/glyphs").tallBraces;
    for(const cellSize of [16,32]){
      const current=new GraphiteEngine({cellSize,deferPrimitives:true,scratchErase:false,symbols:{enabled:true,sensitivity:.75,
        samples:require("./fixtures/glyphs").braces.samples.map(sample=>cleanSample(sample))}});
      for(const [i,sample] of tallBraces.entries())current.addStroke(sample.points.map(([x,y],j)=>({
        x:sample.origin[0]+x,y:sample.origin[1]+y,pressure:.6,t:j*13
      })),{id:sample.id,startedAt:1000+i*2500,createdAt:1800+i*2500});
      const originals=new Map(current.getWetStrokes().map(s=>[s.id,s.points]));
      for(const operation of ["writing-preview","primitive-preview","preview","compile"])await run(current,operation);
      assert.equal(current.getContentStrokes().length,7);
      for(const sample of tallBraces){
        const clean=current.getContentStrokes().find(s=>s.id===sample.id),ys=originals.get(sample.id).map(p=>p.y);
        assert.equal(clean.symbol?.value,sample.symbol,sample.id);
        assert.equal(clean.bbox.minY,Math.min(...ys));assert.equal(clean.bbox.maxY,Math.max(...ys));
      }
      const loaded=new GraphiteEngine(current.options);loaded.load(current.serialize());
      assert.equal(loaded.restoreSymbols(),7);
      for(const stroke of loaded.getContentStrokes())assert.deepEqual(stroke.points,originals.get(stroke.id));
    }
    checks.push("all seven 231–425 px braces survive bundled writing/geometry/symbol preview, compilation, exact-height rendering and original-ink restoration at cell sizes 16/32");
    console.log(JSON.stringify({runtime:"engine-worker.js",valid:true,checks}));
  } finally { background.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
