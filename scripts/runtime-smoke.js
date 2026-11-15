// Integration smoke against the shipped worker bundle, not the source module.
const assert = require("assert/strict");
const path = require("path");
const { BackgroundEngine } = require("../engine/background");
const { GraphiteEngine } = require("../engine");
const { ALL_SYMBOLS, DEFAULT_TEMPLATES } = require("../engine/symbol-catalog");
const { cleanSample } = require("../engine/symbol-templates");
const { points, digits } = require("./ink-negative-fixtures");
const handwriting = require("./fixtures/glyphs").templates;

async function main() {
  const background = new BackgroundEngine(path.resolve(__dirname, "../engine-worker.js"));
  const checks = [];
  const run = async (engine, operation) => {
    const result = await background.run(operation, engine.options, {
      wetStrokes: engine.getWetStrokes(), nodes: engine.getNodes(), canvas: engine.document.canvas
    });
    assert.ok(result);
    engine.applyBackgroundResult(result, operation === "compile" ? "compile" : "preview");
  };
  try {
    assert.equal(ALL_SYMBOLS.length, 28);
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

    const integralSample=handwriting.find(s=>s.id==="integral");
    const doubleIntegral=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true}});
    for(const [i,p] of integralSample.strokes.concat(integralSample.strokes.map(p=>p.map(([x,y])=>[x+65,y+2]))).entries())
      doubleIntegral.addStroke(p.map(([x,y])=>({x:x+300,y:y+200})),{id:`integral-${i}`,createdAt:1000+i*700});
    const integralOriginals=doubleIntegral.getWetStrokes().map(s=>s.points);
    for(const operation of ["primitive-preview","preview","compile"])await run(doubleIntegral,operation);
    assert.deepEqual(doubleIntegral.getContentStrokes().map(s=>s.symbol?.value),["∬"]);
    assert.equal(doubleIntegral.restoreSymbols(),1);
    assert.deepEqual(doubleIntegral.getContentStrokes().map(s=>s.points),integralOriginals);
    const loops=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true}});
    for(const [i,y] of [200,230].entries())loops.addStroke(Array.from({length:49},(_,j)=>({
      x:300+12*Math.cos(j*Math.PI/24),y:y+12*Math.sin(j*Math.PI/24)})),{createdAt:1000+i*300});
    for(const operation of ["primitive-preview","preview","compile"])await run(loops,operation);
    assert.ok(loops.getContentStrokes().every(s=>!["∫","∬"].includes(s.symbol?.value)));
    checks.push("two adjacent integrals become ∬; two stacked circles do not become an integral");

    for(const gestureMode of ["off","veto","soft"])for(const symbol of ["√","∞"]){
      const current=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true,gestureMode}});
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
    ellipse.addStroke([{x:280,y:300},{x:408,y:300}],{preserveInk:true});await run(ellipse,"primitive-preview");
    assert.ok(ellipse.getWetStrokes().find(s=>s.ellipse).ellipse.rx>base.rx);
    await run(ellipse,"compile");const node=ellipse.getNodes().find(n=>n.ellipse),before={...node.ellipse};
    ellipse.addStroke([{x:280,y:310},{x:425,y:310}],{preserveInk:true});await run(ellipse,"primitive-preview");
    assert.ok(node.ellipse.rx>before.rx);assert.deepEqual(node.strokes[0].ellipse,node.ellipse);
    assert.deepEqual(node.bbox,node.strokes[0].bbox);
    const loaded=new GraphiteEngine(ellipse.options);loaded.load(ellipse.serialize());
    assert.deepEqual(loaded.getNodes().find(n=>n.id===node.id).ellipse,node.ellipse);
    assert.equal(ellipse.undo(),"stroke");assert.deepEqual(ellipse.getNodes().find(n=>n.id===node.id).ellipse,before);
    checks.push("ellipses grow around later ink before and after compile with node geometry, reload and undo parity");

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
      const current=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true}});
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
        assert.equal(recorded.getContentStrokes()[0].symbol?.source,"handwriting");
        recorded.restoreSymbols();
        assert.deepEqual(recorded.getContentStrokes().map(s=>({id:s.id,points:s.points})),original);
      }else if(sample.negative)assert.ok(recorded.getContentStrokes().every(s=>!s.symbol),id);
      else assert.ok(recorded.getContentStrokes().every(s=>s.symbol?.value!=="◦"),id);
    }
    checks.push("bundled handwriting profiles recognise a brace, preserve 0/ж, reject checkbox-to-bullet and restore original metadata");
    console.log(JSON.stringify({runtime:"engine-worker.js",valid:true,checks}));
  } finally { background.close(); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
