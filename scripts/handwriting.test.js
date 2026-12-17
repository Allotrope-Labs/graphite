const { test, expect } = require("bun:test");
const path = require("path");
const training = require("../engine/handwriting-profiles.json").templates;
const heldout = require("./fixtures/glyphs");
const { SymbolMatcher, pathsOf } = require("../engine/symbol-matcher");
const { ALL_SYMBOLS } = require("../engine/symbol-catalog");
const { GraphiteEngine } = require("../engine");
const { BackgroundEngine } = require("../engine/background");
const { replay, outputOf } = require("./glyph-replay");
const { points } = require("./ink-negative-fixtures");
const { cleanSample } = require("../engine/symbol-templates");

test("runtime training and synthetic cases use disjoint IDs and only cases carry raw events", () => {
  const ids = new Set();
  for (const sample of [...training,...heldout.templates,...heldout.test]) {
    expect(ids.has(sample.id),sample.id).toBe(false);
    ids.add(sample.id);
    if (!sample.negative) expect(ALL_SYMBOLS.includes(sample.label)||["□","✓","✗"].includes(sample.label)).toBe(true);
    expect(sample.strokes.length).toBeGreaterThan(0);
  }
  expect(training.every(sample => !sample.source)).toBe(true);
  expect(heldout.templates.every(sample => sample.source?.strokes.length > 0)).toBe(true);
});

test("object-point pen lifts remain separate matcher paths", () => {
  const strokes = [{ points: [{ x: 0, y: 0 }, { x: 0, y: 20 },
    { x: 100, y: 0, move: true }, { x: 100, y: 20 }] }];
  expect(pathsOf(strokes)).toEqual([[{ x: 0, y: 0 }, { x: 0, y: 20 }], [{ x: 100, y: 0 }, { x: 100, y: 20 }]]);
});

test("synthetic digits, letters and incomplete arrows survive the complete input path", () => {
  for (const sample of heldout.templates.filter(s => s.negative)) {
    const result = replay(sample);
    expect(result.some(s => s.symbol), sample.id).toBe(false);
    expect(result, sample.id).toEqual(replay(sample, false));
  }
});

test("a generated narrow checkbox cannot be relabelled as a hollow bullet", () => {
  const sample = heldout.templates.find(s => s.id === "narrow-box");
  expect(new SymbolMatcher().recognize(sample.strokes, { cellSize: sample.cellSize, bulletLead: true, inferredBullet: true })?.symbol).not.toBe("◦");
  expect(replay(sample).some(s => s.output === "◦")).toBe(false);
});

test("reported r/E/V contours cannot masquerade as symbols even with mislabeled calibration", () => {
  const fixtures=require("./letter-confusion-fixtures");
  for(const [letter,variants] of Object.entries(fixtures))for(const paths of variants){
    for(const scale of [.5,1])for(const reverse of [false,true]){
      const strokes=paths.map(p=>points(reverse?p.slice().reverse():p,scale));
      const forbidden=({r:["✓"],E:["∑","{"],V:["∀","✓"]})[letter];
      const matcher=new SymbolMatcher({sensitivity:1,samples:forbidden.map(symbol=>cleanSample({symbol,strokes}))});
      for(const symbol of forbidden)expect(matcher.recognize(strokes,{cellSize:16})?.symbol,letter).not.toBe(symbol);
      const engine=new GraphiteEngine({cellSize:16,lineMinVoxels:12,scratchErase:false,deferPrimitives:true,symbols:{enabled:true}});
      for(const [i,p] of strokes.entries())engine.addStroke(p,{createdAt:1000+i*300});
      engine.preparePrimitiveStrokes({symbols:false});engine.preparePrimitiveStrokes();engine.compileWetStrokes();
      expect(engine.getContentStrokes().some(s=>forbidden.includes(s.symbol?.value)),letter).toBe(false);
    }
  }
});

test("generated list bullets beside text are recognized only up to 20 canvas pixels", () => {
  for(const sample of heldout.templates.filter(s=>["◦","•"].includes(s.label)))for(const textFirst of [false,true]){
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true}});
    const marker=sample.strokes.map(p=>p.map(([x,y])=>({x:x+200,y:y+100})));
    const box=require("../engine/symbol-matcher").metrics(pathsOf(marker));
    const text=points([[box.maxX+8,box.minY],[box.maxX+16,box.maxY],[box.maxX+24,box.minY],[box.maxX+32,box.maxY]])
      .map(p=>({...p,x:p.x-300,y:p.y-300}));
    const writeText=()=>engine.addStroke(text,{preserveInk:true,createdAt:textFirst?800:2200});
    if(textFirst)writeText();
    for(const [i,p] of marker.entries())engine.addStroke(p,{createdAt:1000+i*300});
    if(!textFirst)writeText();
    engine.preparePrimitiveStrokes({symbols:false});engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().filter(s=>s.symbol).map(s=>s.symbol.value),sample.id).toEqual(box.size<=20?[sample.label]:[]);
    expect(engine.getContentStrokes().find(s=>s.preserveInk).points).toEqual(require("../engine/geometry").createStroke(text).points);
  }
});

test("braces keep their original ink before symbol preview while repeated vertical waves stay geometry", () => {
  const matcher=new SymbolMatcher();
  const {createStroke}=require("../engine/geometry");
  const {DEFAULT_TEMPLATES}=require("../engine/symbol-catalog");
  for(const symbol of ["{","}"]){
    const paths=DEFAULT_TEMPLATES.templates.find(s=>s.symbol===symbol).strokes;
    const stroke=createStroke(points(paths[0]));
    expect(matcher.reservesPrimitive(stroke,"wave",16),symbol).toBe(true);
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true}});
    engine.addStroke(stroke.points);engine.preparePrimitiveStrokes({symbols:false});
    expect(engine.getWetStrokes()[0].points).toEqual(stroke.points);
    expect(engine.getWetStrokes()[0].primitive).toBeUndefined();
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().map(outputOf)).toEqual([symbol]);
  }
  for(const cycles of [3,4])for(const mode of ["free-dots","a4-grid"]){
    const stroke=createStroke(Array.from({length:241},(_,i)=>({x:300+12*Math.sin(i*Math.PI*2*cycles/240),y:200+i,t:i*8})));
    expect(matcher.reservesPrimitive(stroke,"wave",16)).toBe(false);
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true}});
    engine.setCanvas({mode});engine.addStroke(stroke.points);
    engine.preparePrimitiveStrokes({symbols:false});engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().map(outputOf)).toEqual(["wave"]);
  }
});

test("a brace's central pen retrace is accepted in either direction without changing its height",()=>{
  const sample=training.find(s=>s.id==="Фигурная скобка левая:11");
  for(const symbol of ["{","}"])for(const reverse of [false,true])for(const lean of [-.08,0,.08]){
    const strokes=sample.strokes.map(p=>(reverse?p.slice().reverse():p).map(([x,y])=>({
      x:300+(symbol==="{"?x:-x)+lean*y,y:200+y,pressure:.7,t:17
    })));
    const matcher=new SymbolMatcher({samples:[cleanSample({symbol,strokes})]});
    expect(matcher.recognize(strokes,{cellSize:16})?.symbol).toBe(symbol);
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:true,samples:[cleanSample({symbol,strokes})]}});
    for(const p of strokes)engine.addStroke(p);
    engine.preparePrimitiveStrokes({symbols:false});expect(engine.getWetStrokes()[0].primitive).toBeUndefined();
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    const result=engine.getContentStrokes()[0];expect(result.symbol?.value).toBe(symbol);
    const ys=strokes.flat().map(p=>p.y);
    expect(result.bbox.minY).toBeCloseTo(Math.min(...ys),6);expect(result.bbox.maxY).toBeCloseTo(Math.max(...ys),6);
  }
});

test("generated handwriting recognition agrees with the persistent worker and restores original point metadata", async () => {
  const sample = heldout.templates.find(s => s.id === "left-brace");
  const engine = new GraphiteEngine({ cellSize: sample.cellSize, deferPrimitives: true, scratchErase: false, symbols: { enabled: true } });
  engine.setCanvas(sample.source.canvas);
  for (const stroke of sample.source.strokes) engine.addStroke(stroke.points, stroke);
  const originals = engine.getWetStrokes().map(s => ({ id: s.id, points: s.points }));
  const worker = new BackgroundEngine(path.resolve(__dirname, "../engine/worker.js"));
  try {
    for (const operation of ["primitive-preview", "preview", "compile"]) {
      const result = await worker.run(operation, engine.options, { wetStrokes: engine.getWetStrokes(), nodes: engine.getNodes(), canvas: engine.document.canvas });
      engine.applyBackgroundResult(result, operation === "compile" ? "compile" : "preview");
    }
    expect(engine.getContentStrokes().map(outputOf)).toEqual(["{"]);
    expect(engine.getContentStrokes()[0].symbol.source).toBe("brace");
    const loaded = new GraphiteEngine(engine.options);
    loaded.load(engine.serialize());
    expect(loaded.restoreSymbols()).toBe(1);
    expect(loaded.getContentStrokes().map(s => ({ id: s.id, points: s.points }))).toEqual(originals);
  } finally { worker.close(); }
});
