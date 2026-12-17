const { test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { SymbolMatcher, prepare } = require("../engine/symbol-matcher");
const { DEFAULT_TEMPLATES, CORE_SYMBOLS, ALL_SYMBOLS, PACKS, enabledSymbols } = require("../engine/symbol-catalog");
const { normalizeSymbolSettings, missingCalibration, cleanSample, importSamples, exportSamples } = require("../engine/symbol-templates");
const { BackgroundEngine } = require("../engine/background");
const {cleanSymbolPaths}=require("../engine/symbols");
const {computeBBox}=require("../engine/geometry");
const path = require("path");
const negativeInk = require("./ink-negative-fixtures");
const personalInk = require("./fixtures/glyphs").calibration;

const all = { version:2, enabled:true, packs:PACKS.map(pack=>pack.id) };
const seed = (symbol) => DEFAULT_TEMPLATES.templates.find((item) => item.symbol === symbol) ||
  require("../engine/symbol-vectors.json").templates.find(item=>item.symbol===symbol);
function ink(symbol, scale = 0.5, angle = 0) {
  return seed(symbol).strokes.map((stroke) => stroke.map(([x, y], index) => ({
    x: 200 + scale * (x * Math.cos(angle) - y * Math.sin(angle)),
    y: 100 + scale * (x * Math.sin(angle) + y * Math.cos(angle)), t: index * 10, pressure: 0.5
  })));
}

test("all eight pack combinations gate real matching while retaining core and personal recordings",()=>{
  const samples=ALL_SYMBOLS.filter(symbol=>symbol!=="•").map(symbol=>cleanSample(seed(symbol)));
  for(let mask=0;mask<8;mask++){
    const packs=PACKS.filter((_,i)=>mask&(1<<i)).map(pack=>pack.id),settings=normalizeSymbolSettings({packs,samples});
    const enabled=enabledSymbols(settings),matcher=new SymbolMatcher(settings);
    expect([...enabled]).toEqual(require("../engine/symbol-catalog").SYMBOL_CATEGORIES.filter(category=>!category.optional||packs.includes(category.id)).flatMap(category=>category.symbols));
    expect(matcher.templates.every(template=>enabled.has(template.symbol))).toBe(true);expect(settings.samples).toHaveLength(samples.length);
    expect(matcher.recognize(ink("★"),{cellSize:32})?.symbol).toBe("★");
    for(const pack of PACKS){const symbol=pack.symbols[0],result=matcher.recognize(ink(symbol),{cellSize:32})?.symbol;if(packs.includes(pack.id))expect(result).toBe(symbol);else expect(result).not.toBe(symbol);}
  }
});
test("per-sign and category switches gate templates, handwriting and geometric bullets without deleting samples",()=>{
  const {SYMBOL_CATEGORIES}=require("../engine/symbol-catalog"),samples=ALL_SYMBOLS.map(symbol=>cleanSample(seed(symbol)));
  for(const symbol of ALL_SYMBOLS){
    const settings=normalizeSymbolSettings({...all,samples,disabledSymbols:[symbol]}),matcher=new SymbolMatcher(settings);
    expect(enabledSymbols(settings).has(symbol)).toBe(false);expect(matcher.templates.some(template=>template.symbol===symbol)).toBe(false);
    expect(matcher.recognize(ink(symbol,symbol==="◦"?.16:.5),{cellSize:32,bulletLead:true})?.symbol).not.toBe(symbol);expect(settings.samples).toHaveLength(samples.length);
  }
  const bullets=new SymbolMatcher({...all,disabledSymbols:["◦","•"]});
  expect(bullets.recognize([[{x:20,y:20}]],{cellSize:32,bulletLead:true})).toBeNull();
  for(const category of SYMBOL_CATEGORIES){
    const settings=normalizeSymbolSettings({...all,packs:PACKS.filter(pack=>pack.id!==category.id).map(pack=>pack.id),disabledCategories:category.optional?[]:[category.id]});
    expect(category.symbols.every(symbol=>!enabledSymbols(settings).has(symbol))).toBe(true);
  }
});
test("calibration requires seven examples of every selected sign and ignores every deselected sign",()=>{
  const samples=CORE_SYMBOLS.flatMap(symbol=>Array.from({length:7},()=>cleanSample(seed(symbol))));
  const settings=normalizeSymbolSettings({samples,packs:["math"],disabledSymbols:PACKS.find(pack=>pack.id==="math").symbols.filter(symbol=>symbol!=="√")});
  expect(missingCalibration(settings)).toEqual(["√"]);
  settings.samples=[...settings.samples,...Array.from({length:7},()=>cleanSample(seed("√")))];expect(missingCalibration(settings)).toEqual([]);
  settings.samples=settings.samples.filter(sample=>sample.symbol!=="★");expect(missingCalibration(settings)).toEqual(["★"]);
  settings.disabledSymbols.push("★");expect(missingCalibration(settings)).toEqual([]);
  settings.disabledCategories=["core"];settings.packs=[];expect(missingCalibration(settings)).toEqual([]);expect(enabledSymbols(settings).size).toBe(0);
});

test("symbol modes migrate old settings and keep suggestions separate from automatic replacement", () => {
  expect(normalizeSymbolSettings().mode).toBe("off");
  expect(normalizeSymbolSettings({ enabled: true }).mode).toBe("auto");
  expect(normalizeSymbolSettings({ enabled: false }).mode).toBe("off");
  expect(normalizeSymbolSettings({ mode: "invalid" }).mode).toBe("off");
  for (const mode of ["auto", "suggest", "off"]) {
    const engine = new GraphiteEngine({ cellSize: 16, deferPrimitives: true, symbols: { ...all, mode } });
    for (const points of ink("★")) engine.addStroke(points, { createdAt: 1000 });
    engine.preparePrimitiveStrokes();
    expect(engine.getContentStrokes().filter(stroke => stroke.symbol)).toHaveLength(mode === "auto" ? 1 : 0);
    expect(engine.getSymbolSuggestions()).toHaveLength(mode === "suggest" ? 1 : 0);
    if (mode !== "suggest") continue;
    const original = engine.getContentStrokes().map(stroke => stroke.points);
    engine.compileWetStrokes();
    engine.preparePrimitiveStrokes(); // Compiled ink keeps its transient offer.
    const suggestion = engine.getSymbolSuggestions()[0];
    expect(suggestion.match.symbol).toBe("★");
    expect(engine.getContentStrokes().map(stroke => stroke.points)).toEqual(original);
    expect(engine.acceptSymbolSuggestion(suggestion)).toBe(true);
    expect(engine.getContentStrokes()[0].symbol.value).toBe("★");
    expect(engine.acceptSymbolSuggestion(suggestion)).toBe(false);
    expect(engine.undo()).toBe("symbols");
    expect(engine.getContentStrokes().map(stroke => stroke.points)).toEqual(original);
    expect(engine.getSymbolSuggestions()).toEqual([]);
    expect(engine.redo()).toBe("symbols");
    const loaded = new GraphiteEngine(engine.options); loaded.load(engine.serialize());
    expect(loaded.restoreSymbols()).toBe(1);
    expect(loaded.getContentStrokes().map(stroke => stroke.points)).toEqual(original);
  }
});

test("Undo permanently rejects the restored symbol's autoformatting through writing, history, workers and reload",async()=>{
  for(const background of [false,true]){
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:all});
    engine.addStroke(ink("★")[0],{id:"rejected-star",createdAt:1000});
    const original=engine.getContentStrokes()[0].points;
    const worker=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
    const run=async operation=>{
      const result=await worker.run(operation,engine.options,engine.document.captureState());
      engine.applyBackgroundResult(result,operation==="compile"?"compile":"preview");
    };
    try{
      if(background)await run("preview");else engine.compileWetStrokes();
      expect(engine.getContentStrokes()[0].symbol?.value).toBe("★");
      expect(engine.undo()).toBe(background?"symbols":"compile");
      expect(engine.getContentStrokes()[0]).toMatchObject({id:"rejected-star",preserveInk:true,points:original});
      // Crossing an older snapshot must not forget the explicit rejection.
      engine.undo();engine.redo();
      engine.addStroke([{x:600,y:400},{x:625,y:430}],{id:"new-writing",createdAt:5000});
      engine.preparePrimitiveStrokes();await run("preview");await run("compile");
      const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());
      loaded.preparePrimitiveStrokes();loaded.compileWetStrokes();
      const kept=loaded.getContentStrokes().find(stroke=>stroke.id==="rejected-star");
      expect(kept).toMatchObject({preserveInk:true,points:original});expect(kept.primitive).toBeUndefined();
      loaded.addStroke(ink("★")[0].map(point=>({...point,x:point.x+700})),{id:"fresh-star",createdAt:10000});
      loaded.compileWetStrokes();
      expect(loaded.getContentStrokes().find(stroke=>stroke.symbol)?.symbol.value).toBe("★");
    }finally{worker.close();}
  }
});

test("near-threshold suggestions rescue distance-only misses and reject text, invalid topology and negatives", () => {
  const samples = require("./fixtures/glyphs"), sample = samples.test.find(s => s.id === "short-arrow");
  const matcher = new SymbolMatcher(all), options = { cellSize: sample.cellSize, isolated: true };
  expect(matcher.recognize(sample.strokes, options)).toBeNull();
  expect(matcher.recognizeCandidate(sample.strokes, options)).toMatchObject({ symbol: "→", nearThreshold: true });
  expect(matcher.recognizeCandidate(sample.strokes, { ...options, inWord: true })).toBeNull();
  for (const s of samples.templates.concat(samples.test).filter(s => s.negative)) {
    const context = { cellSize: s.cellSize, bulletLead: true, inferredBullet: true, isolated: true };
    if (matcher.recognize(s.strokes, context)) continue;
    expect(matcher.recognizeCandidate(s.strokes, context), s.id).toBeNull();
  }
  for (const gestureMode of ["off", "veto", "soft"]) {
    const m = new SymbolMatcher({ ...all, gestureMode });
    // A V lacks the mandatory crossbar of ∀ even when it looks like a template.
    const v = [[{x:0,y:0},{x:20,y:40},{x:40,y:0}]];
    expect(m.recognizeCandidate(v, { cellSize: 16 })?.symbol).not.toBe("∀");
  }
}, 30000);

test("source and bundled workers transfer indicator-only results and accept after compile without losing raw ink", async () => {
  const fixture = require("./fixtures/glyphs").test.find(s => s.id === "short-arrow");
  for (const workerFile of ["../engine/worker.js", "../engine-worker.js"]) for (const mode of ["auto", "suggest"]) {
    const engine = new GraphiteEngine({ cellSize: fixture.cellSize, deferPrimitives: true,
      scratchErase: false, symbols: { ...all, mode } });
    if (fixture.source.canvas) engine.setCanvas(fixture.source.canvas);
    for (const stroke of fixture.source.strokes) engine.addStroke(stroke.points, stroke);
    engine.preparePrimitiveStrokes({ symbols: false });
    const original = engine.getContentStrokes().map(stroke => stroke.points);
    const worker = new BackgroundEngine(path.resolve(__dirname, workerFile));
    const state = () => ({ wetStrokes: engine.getWetStrokes(), nodes: engine.getNodes(), canvas: engine.document.canvas,
      symbolSuggestions: engine.getSymbolSuggestions().map(({points, ...item}) => item) });
    try {
      const preview = await worker.run("preview", engine.options, state());
      expect(preview.symbolChanged).toBe(0);
      expect(preview.symbolSuggestions).toHaveLength(1);
      engine.applyBackgroundResult(preview, "preview");
      engine.applyBackgroundResult(await worker.run("compile", engine.options, state()), "compile");
      engine.applyBackgroundResult(await worker.run("preview", engine.options, state()), "preview");
      const suggestion = engine.getSymbolSuggestions()[0];
      expect(suggestion.match.symbol).toBe("→");
      expect(engine.getContentStrokes().map(stroke => stroke.points)).toEqual(original);
      expect(engine.acceptSymbolSuggestion(suggestion)).toBe(true);
      expect(engine.getContentStrokes()[0].symbol.value).toBe("→");
      engine.restoreSymbols();
      expect(engine.getContentStrokes().map(stroke => stroke.points)).toEqual(original);
    } finally { worker.close(); }
  }
});

test("edited or reconfigured suggestion cannot replace stale ink", () => {
  const engine = new GraphiteEngine({ cellSize: 16, symbols: { ...all, mode: "suggest" }, deferPrimitives: true });
  engine.addStroke(ink("★")[0]); engine.preparePrimitiveStrokes();
  const suggestion = engine.getSymbolSuggestions()[0];
  engine.getContentStrokes()[0].points = engine.getContentStrokes()[0].points.map(p => ({ ...p, x: p.x + 1 }));
  expect(engine.acceptSymbolSuggestion(suggestion)).toBe(false);
  engine.preparePrimitiveStrokes();
  const next = engine.getSymbolSuggestions()[0];
  engine.configure({ symbols: { enabled: false, mode: "off" } });
  expect(engine.acceptSymbolSuggestion(next)).toBe(false);
});

test("near-threshold matching cannot assemble a cross or bent arrow from disconnected letter parts", () => {
  const contours = [
    { symbol: "✗", strokes: [ [[13,1],[15,0],[15,8],[14,21],[12,35],[8,50],[0,63]],
      [[35,7],[34,5],[33,13],[29,29],[28,42],[30,51],[34,50]] ] },
    { symbol: "↵", strokes: [ [[21,3],[18,0],[12,1],[6,5],[2,13],[3,24],[7,35],[14,42],[19,45],[17,51],[10,60],[3,64],[1,61]],
      [[31,41],[33,40],[31,46],[30,54],[30,60],[34,62],[39,57],[44,50],[47,46],[46,55],[46,63],[48,66],[53,61]] ] }
  ];
  for (const contour of contours) {
    const sample = cleanSample({ symbol: contour.symbol, strokes: contour.strokes });
    const matcher = new SymbolMatcher({ enabled: true, samples: [sample] });
    // Topology must still veto a near candidate even if calibration favours it.
    matcher.recognizeGroup = (_, options) => options.nearThreshold ? {
      symbol: contour.symbol, source: "personal", distance: .07, nearThreshold: true
    } : null;
    expect(matcher.recognizeCandidate(contour.strokes, { cellSize: 16 })).toBeNull();
  }
});

test("all three symbol modes leave independent completed geometry available", () => {
  const shapes = [
    { kind: "rectangle", points: [[0,0],[240,0],[240,160],[0,160],[0,0]] },
    { kind: "angle", points: [[0,0],[240,0],[240,160]] },
    { kind: "arrow", points: [[0,0],[240,0],[200,-30],[240,0],[200,30]] },
    { kind: "wave", points: Array.from({length:81},(_,i)=>[i*5,25*Math.sin(i*Math.PI/10)]) }
  ];
  for (const mode of ["auto", "suggest", "off"]) for (const shape of shapes) {
    const engine = new GraphiteEngine({ cellSize: 16, deferPrimitives: true, symbols: { enabled: true, mode } });
    engine.addStroke(shape.points.map(([x,y])=>({x:x+300,y:y+300})));
    engine.preparePrimitiveStrokes(); engine.compileWetStrokes();
    expect(engine.getContentStrokes().map(stroke=>stroke.primitive), `${mode}:${shape.kind}`).toEqual([shape.kind]);
    expect(engine.getSymbolSuggestions()).toEqual([]);
  }
});

test("clean glyphs fit compactly inside both drawn dimensions while braces keep exact top and bottom",()=>{
  for(const symbol of ALL_SYMBOLS.filter(s=>s!=="•"))for(const [width,height] of [[30,90],[90,30],[50,50]]){
    const box={minX:200,minY:100,maxX:200+width,maxY:100+height};
    const clean=computeBBox(cleanSymbolPaths(symbol,box,16).flat());
    expect((clean.minX+clean.maxX)/2).toBeCloseTo(200+width/2,6);
    expect((clean.minY+clean.maxY)/2).toBeCloseTo(100+height/2,6);
    expect(clean.maxX-clean.minX).toBeLessThanOrEqual(width*.9+1e-6);
    if(["{","}"].includes(symbol)){
      expect(clean.minY).toBeCloseTo(box.minY,6);expect(clean.maxY).toBeCloseTo(box.maxY,6);
      expect(clean.maxX-clean.minX).toBeCloseTo(width*.9,6);
    }else expect(clean.maxY-clean.minY).toBeLessThanOrEqual(height*.9+1e-6);
  }
  const dot=computeBBox(cleanSymbolPaths("•",{minX:0,minY:0,maxX:.01,maxY:.01},16).flat());
  expect(dot.maxX-dot.minX).toBeCloseTo(16*.13,6);
});

test("result arrow turns down and right while old leftward ink remains recognizable",()=>{
  const matcher=new SymbolMatcher(all),paths=cleanSymbolPaths("↵",{minX:200,minY:100,maxX:280,maxY:160},16);
  expect(paths[0].at(-1).x).toBeGreaterThan(paths[0][0].x);
  expect(paths[0].at(-1).y).toBeGreaterThan(paths[0][0].y);
  expect(paths[1][1].x).toBeGreaterThan(paths[1][0].x);
  expect(paths[1][1].x).toBeGreaterThan(paths[1].at(-1).x);
  for(const strokes of [ink("↵"),ink("↵").map(p=>p.map(q=>({...q,x:500-q.x})))]){
    expect(matcher.recognize(strokes,{cellSize:32})?.symbol).toBe("↵");
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,symbols:all});
    for(const [i,p] of strokes.entries())engine.addStroke(p,{createdAt:1000+i*300});
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());
    const symbol=loaded.getContentStrokes()[0].symbol;
    expect(symbol?.value).toBe("↵");expect(symbol.paths[0].at(-1).x).toBeGreaterThan(symbol.paths[0][0].x);
    expect(loaded.restoreSymbols()).toBe(1);
  }
});

test("reduced catalogue has exactly the requested symbols and resumes existing core calibration", () => {
  expect(CORE_SYMBOLS).toHaveLength(10); expect(CORE_SYMBOLS).toContain("*"); expect(CORE_SYMBOLS).toContain("•");
  expect(new Set(ALL_SYMBOLS)).toEqual(new Set(["{","}","◦","•","★","*","⇒","Δ","#","↵","→","←","↑","↓","≈","≠","∫","∬","∑","∠","∀","∅","⇔","√","∞"]));
  for(const symbol of ["□","✓","✗"])expect(enabledSymbols({})).not.toContain(symbol);
  const samples = CORE_SYMBOLS.flatMap((symbol) => Array.from({ length: 7 }, () => cleanSample(seed(symbol))));
  const settings = normalizeSymbolSettings({ samples });
  expect(missingCalibration(settings)).toEqual([]);
  settings.samples=settings.samples.slice(0,-1); expect(missingCalibration(settings)).toEqual(["}"]);
  expect(enabledSymbols({})).not.toContain("λ");
  expect(enabledSymbols({ greek: ["λ"] })).not.toContain("λ");
  expect(enabledSymbols({ greek: ["λ"] })).not.toContain("α");
});

test("nonempty defaults recognise core signs and preserve directions", () => {
  const matcher = new SymbolMatcher(all);
  for (const symbol of CORE_SYMBOLS.filter((value) => value !== "•")) {
    const result = matcher.recognize(ink(symbol, symbol === "◦" ? 0.16 : 0.5), { cellSize: 32,bulletLead:symbol==="◦" });
    expect(result?.symbol, symbol).toBe(symbol);
  }
  for (const symbol of ["→", "←", "↑", "↓", "↵", "#", "{", "}", "∀", "∅", "⇔"]) {
    expect(matcher.recognize(ink(symbol), { cellSize: 32 })?.symbol, symbol).toBe(symbol);
  }
});

test("cloud matching survives different stroke order, reverse pen direction and slight tilt", () => {
  const matcher = new SymbolMatcher({...all,sensitivity:1});
  for (const symbol of ["#", "*", "→", "⇒", "⇔"]) {
    const strokes = ink(symbol, 0.4, 0.08).reverse().map((stroke) => stroke.reverse());
    expect(matcher.recognize(strokes, { cellSize: 32 })?.symbol, symbol).toBe(symbol);
  }
  expect(matcher.recognize(ink("✗", 0.5, Math.PI / 2), { cellSize: 32 })?.symbol).toBeUndefined();
  expect(matcher.recognize(ink("→", 0.5, Math.PI / 2), { cellSize: 32 })?.symbol).toBe("↓");
});

test("intentional => and <=> compositions survive mandatory structure gates while exact mislabeled word groups do not",()=>{
  for(const [label,symbol] of [["=>","⇒"],["<=>","⇔"]]){
    const paths=[[[0,-10],[60,-10]],[[0,10],[60,10]],[[40,-30],[70,0],[40,30]],
      ...(symbol==="⇔"?[[[20,-30],[-10,0],[20,30]]]:[])];
    const samples=[cleanSample({symbol,strokes:paths.map(vertices=>negativeInk.points(vertices))})];
    const symbols={...all,sensitivity:.75,samples};
    for(const scale of [.5,1])for(const reverse of [false,true]){
      const strokes=paths.map(vertices=>negativeInk.points(vertices,scale));
      if(reverse){strokes.reverse();strokes.forEach(points=>points.reverse());}
      expect(new SymbolMatcher(symbols).recognize(strokes,{cellSize:16})?.symbol,label).toBe(symbol);
      const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols});
      for(const [i,points] of strokes.entries())engine.addStroke(points,{createdAt:1000+i*300});
      engine.preparePrimitiveStrokes();engine.compileWetStrokes();
      expect(engine.getContentStrokes().map(stroke=>stroke.symbol?.value),label).toEqual([symbol]);
    }
  }
  for(const symbol of ["⇒","⇔"]){
    const strokes=Array.from({length:symbol==="⇒" ? 4 : 6},(_,i)=>({points:negativeInk.points([[i*12,0],[i*12+5,18],[i*12+11,2]])}));
    const matcher=new SymbolMatcher({sensitivity:1,samples:[cleanSample({symbol,strokes:strokes.map(stroke=>stroke.points)})]});
    expect(matcher.recognize(strokes,{cellSize:16,final:true})?.symbol).not.toBe(symbol);
  }
});

test("removed symbols stay excluded even when legacy samples and pack selections exist", () => {
  const text=[[[0,0],[20,18],[40,0]],[[0,24],[20,42],[40,24]],[[0,48],[20,66],[40,48]]];
  const legacy=require("../engine/symbol-vectors.json").templates.filter(t=>["□","✓","✗","≡","!","?","∏","λ","↪"].includes(t.symbol));
  const samples=legacy.map(t=>cleanSample(t));
  const matcher=new SymbolMatcher({packs:["math","greek","type","journal"],greek:["λ"],samples,sensitivity:1});
  expect(matcher.templates.every(t=>ALL_SYMBOLS.includes(t.symbol))).toBe(true);
  for(const sample of samples) expect(matcher.recognize(sample.strokes,{cellSize:32})?.symbol).not.toBe(sample.symbol);
  expect(matcher.recognize(text,{cellSize:32})?.symbol).not.toBe("≡");
  expect(normalizeSymbolSettings({samples}).samples).toHaveLength(samples.length);
});

test("strict symbol sensitivity is configurable", () => {
  expect(normalizeSymbolSettings({}).sensitivity).toBe(.75);
  expect(normalizeSymbolSettings({sensitivity:9}).sensitivity).toBe(1);
});

test("3 cannot become a right brace even with an exact mislabeled personal template", async () => {
  const shapes=[negativeInk.digits["3"][0],[[0,0],[28,0],[46,16],[40,30],[20,40],[43,48],[50,65],[35,80],[0,80]],
    Array.from({length:81},(_,i)=>[25+23*Math.sin(i*Math.PI/40),i])];
  const samples=shapes.map(vertices=>cleanSample({symbol:"}",strokes:[negativeInk.points(vertices)]}));
  const symbols={enabled:true,sensitivity:1,samples};
  const matcher=new SymbolMatcher(symbols);
  for(const vertices of shapes)for(const scale of [.5,1,1.3])for(const angle of [-.15,0,.15])for(const reverse of [false,true]) {
    const points=negativeInk.points(vertices,scale,angle);if(reverse)points.reverse();
    expect(matcher.recognize([points],{cellSize:16})?.symbol).not.toBe("}");
    for(const deferred of [false,true]) {
      const engine=new GraphiteEngine({cellSize:16,symbols,deferPrimitives:deferred});
      engine.addStroke(points);engine.preparePrimitiveStrokes();engine.compileWetStrokes();
      expect(engine.getContentStrokes().some(stroke=>stroke.symbol?.value==="}")).toBe(false);
    }
  }
  const engine=new GraphiteEngine({cellSize:16,symbols,deferPrimitives:true});
  engine.addStroke(negativeInk.points(shapes[0]));
  const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try {
    engine.applyBackgroundResult(await background.run("compile",engine.options,{
      wetStrokes:engine.getWetStrokes(),nodes:[],canvas:engine.document.canvas}),"compile");
    expect(engine.getContentStrokes().some(stroke=>stroke.symbol?.value==="}")).toBe(false);
  } finally {background.close();}
  const genuine=new SymbolMatcher({sensitivity:1,samples:["{","}"].map(symbol=>cleanSample(seed(symbol)))});
  for(const symbol of ["{","}"])for(const angle of [-.15,0,.15])for(const reverse of [false,true]) {
    const strokes=ink(symbol,.5,angle);
    if(reverse)strokes[0].reverse();
    expect(genuine.recognize(strokes,{cellSize:32})?.symbol,`${symbol} angle=${angle} reversed=${reverse} ${JSON.stringify(genuine.recognize(strokes,{cellSize:32,diagnostics:true}))}`).toBe(symbol);
  }
}, 20000);

test("sample sheets preserve exact raw ink through preview, worker, compile, undo and reload", async () => {
  const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,symbols:all});
  engine.load(JSON.stringify({format:"graphite",version:3,captureInk:true,canvas:{mode:"a4-grid",cellSize:16},wetStrokes:[],nodes:[]}));
  const paths=[...ink("□"),[{x:300,y:300,t:1},{x:800,y:300,t:400}],...ink("→")];
  for(const points of paths)engine.addStroke(points);
  const originals=engine.getWetStrokes().map(stroke=>stroke.points);
  const originalById=new Map(engine.getWetStrokes().map(stroke=>[stroke.id,stroke.points]));
  expect(engine.getWetStrokes().every(stroke=>stroke.preserveInk&&!stroke.primitive)).toBe(true);
  engine.preparePrimitiveStrokes();
  expect(engine.getWetStrokes().map(stroke=>stroke.points)).toEqual(originals);
  const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try {
    engine.applyBackgroundResult(await background.run("compile",engine.options,{
      wetStrokes:engine.getWetStrokes(),nodes:[],canvas:engine.document.canvas}),"compile");
    expect(engine.getContentStrokes().every(stroke=>stroke.preserveInk&&!stroke.primitive)).toBe(true);
    const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());
    expect(loaded.document.captureInk).toBe(true);
    for(const stroke of loaded.getContentStrokes())expect(stroke.points).toEqual(originalById.get(stroke.id));
    expect(engine.undo()).toBe("compile");expect(engine.redo()).toBe("compile");
    loaded.addStroke([{x:0,y:400},{x:400,y:400}]);loaded.preparePrimitiveStrokes();
    expect(loaded.getContentStrokes().every(stroke=>stroke.preserveInk&&!stroke.primitive)).toBe(true);
  } finally {background.close();}
});

test("inactive legacy symbols retain metadata, original ink and personal recordings through reload", () => {
  const {normalizeSymbol}=require("../engine/symbol-data");
  const legacy=require("../engine/symbol-vectors.json").templates.find(template=>template.symbol==="!");
  const points=legacy.strokes.flatMap((path,index)=>path.map(([x,y],i)=>({x,y,...(index&&!i?{move:true}:{})})));
  const symbol=normalizeSymbol({value:"!",paths:legacy.strokes.map(path=>path.map(([x,y])=>({x,y}))),
    originalStrokes:[{id:"legacy-original",points}]});
  const engine=new GraphiteEngine({symbols:all});
  engine.document.addWetStroke({id:"legacy",createdAt:1000,primitive:"symbol",symbol,points,bbox:require("../engine/geometry").computeBBox(points)});
  const loaded=new GraphiteEngine({symbols:all});loaded.load(engine.serialize());loaded.preparePrimitiveStrokes();
  expect(loaded.getContentStrokes()[0].symbol.value).toBe("!");
  expect(loaded.restoreSymbols()).toBe(1);
  expect(loaded.getWetStrokes()[0].points).toEqual(points);
  expect(loaded.prepareSymbolStrokes()).toBe(0);
});

test("size and word context protect punctuation, letters and thin strokes", () => {
  const matcher = new SymbolMatcher(all);
  const dot = [[{ x: 0, y: 0 }, { x: 0.01, y: 0 }]];
  expect(matcher.recognize(dot, { cellSize: 32 })).toBeNull();
  expect(matcher.recognize(dot, { cellSize: 32, bulletLead: true })?.symbol).toBe("•");
  expect(matcher.recognize([[{ x: 0, y: 0 }, { x: 1, y: 5 }]], { cellSize: 32, bulletLead: true })).toBeNull();
  expect(matcher.recognize(ink("◦", 1), { cellSize: 32 })).toBeNull();
  expect(matcher.recognize(ink("✓"), { cellSize: 32, inWord: true })).toBeNull();
  expect(matcher.recognize(dot, { cellSize: 32, inWord: true, bulletLead: true })?.symbol).toBe("•");
  const thin = prepare([[[0, 0], [1, 100], [0, 200]]]);
  expect(Math.max(...thin.cloud.map((p) => p.x)) - Math.min(...thin.cloud.map((p) => p.x))).toBeLessThan(0.01);
});

test("personal samples supplement defaults with priority and JSON round trips reject bad data", () => {
  const sample = cleanSample(seed("★"));
  const matcher = new SymbolMatcher({ samples: [sample] });
  expect(matcher.templates.some((item) => item.symbol === "□")).toBe(false);
  expect(matcher.templates.some((item) => item.symbol === "★" && !item.personal)).toBe(true);
  expect(matcher.recognize(ink("★"), { cellSize: 32 })?.source).toBe("personal");
  expect(importSamples(exportSamples([sample]))).toEqual([sample]);
  expect(() => importSamples('{"format":"graphite-templates","version":1,"templates":[{"symbol":"wrong","strokes":[]}]}')).toThrow();
});

test("personal connected asterisks, upright checks and narrow root ascents survive size and pen-direction changes",()=>{
  const fixtures=require("./fixtures/glyphs").variants;
  for(const gestureMode of ["off","veto","soft"]){
    const matcher=new SymbolMatcher({...all,gestureMode,samples:fixtures.map(s=>cleanSample(s))});
    for(const sample of fixtures.filter(sample=>ALL_SYMBOLS.includes(sample.symbol)))for(const scale of [.8,1,1.2])for(const reverse of [false,true]){
      const paths=sample.strokes.map(p=>p.map(([x,y],i)=>({x:300+x*scale,y:200+y*scale,t:i*11,pressure:.6})));
      if(reverse)paths.forEach(p=>p.reverse());
      expect(matcher.recognize(paths,{cellSize:16})?.symbol,`${sample.id}/${scale}/${reverse}/${gestureMode}`).toBe(sample.symbol);
      expect(matcher.recognize(paths,{cellSize:16,inWord:true})).toBeNull();
    }
  }
});

test("personal variants compete against fixed negative profiles without globally displacing bullet or checkbox evidence",()=>{
  const fixtures=require("./fixtures/glyphs").variants,matcher=new SymbolMatcher({...all,samples:fixtures.map(s=>cleanSample(s))});
  const star=fixtures.find(s=>s.id==="asterisk");
  const paths=star.strokes.map(p=>p.map(([x,y])=>({x:300+x*.85,y:200+y})));
  // The fixed positive bank has no matching pen-count variant; its nearest
  // ordinary handwriting used to veto this otherwise valid personal winner.
  const profile=matcher.handwritingMatch(paths);
  expect(profile.negative.distance).toBeLessThan(.1);
  expect(profile.positive?.distance??Infinity).toBeGreaterThan(profile.negative.distance);
  expect(matcher.recognize(paths,{cellSize:16})?.symbol).toBe("*");
  for(const id of ["small-ring","open-box"]){
    const sample=require("./fixtures/glyphs").test.find(s=>s.id===id);
    expect(matcher.recognize(sample.strokes,{cellSize:sample.cellSize,bulletLead:true,inferredBullet:true,isolated:true})?.symbol).toBe(sample.label==="□"?undefined:sample.label);
  }
});

test("new personal variants survive source worker preview, compile and exact original-metadata restoration",async()=>{
  const fixtures=require("./fixtures/glyphs").variants,symbols={...all,samples:fixtures.map(s=>cleanSample(s))};
  const worker=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try{
    for(const sample of fixtures.filter(sample=>ALL_SYMBOLS.includes(sample.symbol))){
      const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols});
      const points=sample.strokes[0].map(([x,y],i)=>({x:300+x,y:200+y,t:i*11,pressure:.4+(i%3)*.1}));
      engine.addStroke(points,{id:sample.id,startedAt:1000,createdAt:1800});
      const original=engine.getWetStrokes()[0].points;
      for(const operation of ["primitive-preview","preview","compile"]){
        engine.applyBackgroundResult(await worker.run(operation,engine.options,{
          wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas
        }),operation==="compile"?"compile":"preview");
      }
      expect(engine.getContentStrokes().map(s=>s.symbol?.value),sample.id).toEqual([sample.symbol]);
      const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());
      expect(loaded.restoreSymbols()).toBe(1);
      expect(loaded.getContentStrokes()[0].points).toEqual(original);
      expect(engine.undo()).toBe("compile");expect(engine.redo()).toBe("compile");
    }
  }finally{worker.close();}
});

test("connected-symbol support still rejects wrongly calibrated digits, symmetric V and letter r",()=>{
  const letters=require("./letter-confusion-fixtures");
  for(const [symbol,variants] of [["*",Object.values(negativeInk.digits)],["✓",[...letters.r,...letters.V]]]){
    for(const strokes of variants){
      const paths=strokes.map(p=>negativeInk.points(p)),matcher=new SymbolMatcher({sensitivity:1,samples:[cleanSample({symbol,strokes:paths})]});
      expect(matcher.recognize(paths,{cellSize:16})?.symbol).not.toBe(symbol);
    }
  }
});

test("multi-stroke symbols compile, undo, reload and restore exact original pen samples", () => {
  const engine = new GraphiteEngine({ symbols: all, scratchErase: false, arrowGestures: false });
  const strokes = ink("#");
  for (let i = 0; i < strokes.length; i += 1) engine.addStroke(strokes[i], { createdAt: 1000 + i * 100 });
  const originals = engine.getWetStrokes().map((stroke) => stroke.points);
  engine.compileWetStrokes();
  expect(engine.getNodes()).toHaveLength(1);
  expect(engine.getNodes()[0].kind).toBe("symbol");
  expect(engine.getNodes()[0].symbol.value).toBe("#");
  expect(engine.undo()).toBe("compile");
  expect(engine.getWetStrokes().map((stroke) => stroke.points)).toEqual(originals);
  engine.redo();
  const loaded = new GraphiteEngine({ symbols: all }); loaded.load(engine.serialize());
  expect(loaded.getNodes()[0].strokes[0].symbol.value).toBe("#");
  expect(loaded.restoreSymbols()).toBe(1);
  expect(loaded.getWetStrokes().map((stroke) => stroke.points)).toEqual(originals);
  expect(loaded.prepareSymbolStrokes()).toBe(0);
  const restored=new GraphiteEngine({symbols:all});restored.load(loaded.serialize());
  expect(restored.prepareSymbolStrokes()).toBe(0);
  expect(loaded.undo()).toBe("restore-symbols");
  expect(loaded.getNodes()[0].symbol.value).toBe("#");
});

test("background compilation retains consumed strokes as symbol originals", async () => {
  const engine = new GraphiteEngine({ symbols: all, arrowGestures: false });
  for (const points of ink("#")) engine.addStroke(points);
  const background = new BackgroundEngine(path.resolve(__dirname, "../engine/worker.js"));
  try {
    const result = await background.run("compile", engine.options, {
      wetStrokes: engine.getWetStrokes(), nodes: [], canvas: engine.document.canvas
    });
    expect(engine.applyBackgroundResult(result, "compile")).toBe(true);
    expect(engine.getNodes()[0].symbol.value).toBe("#");
    expect(engine.getNodes()[0].strokes[0].symbol.originalStrokes).toHaveLength(4);
    expect(engine.undo()).toBe("compile"); expect(engine.getWetStrokes()).toHaveLength(4);
  } finally { background.close(); }
});

test("preview worker replacement is undoable and preserves pen-up geometry through reload", async () => {
  const engine = new GraphiteEngine({ symbols: all, arrowGestures: false });
  for (const points of ink("#")) engine.addStroke(points);
  const background = new BackgroundEngine(path.resolve(__dirname, "../engine/worker.js"));
  try {
    const result = await background.run("preview", engine.options, { wetStrokes: engine.getWetStrokes(), nodes: [], canvas: engine.document.canvas });
    expect(result.symbolChanged).toBe(1);
    engine.applyBackgroundResult(result, "preview"); expect(engine.getWetStrokes()).toHaveLength(1);
    const loaded = new GraphiteEngine(); loaded.load(engine.serialize());
    expect(loaded.getWetStrokes()[0].points.filter((point) => point.move)).toHaveLength(3);
    expect(engine.undo()).toBe("symbols"); expect(engine.getWetStrokes()).toHaveLength(4);
  } finally { background.close(); }
});

test("core symbols survive the full pen input path with existing gestures enabled", () => {
  for (const symbol of CORE_SYMBOLS.filter((value) => !["•", "◦"].includes(value))) {
    const engine = new GraphiteEngine({ symbols: { enabled: true }, arrowGestures: true });
    for (const points of ink(symbol)) engine.addStroke(points);
    engine.compileWetStrokes();
    expect(engine.getNodes().some((node) => node.symbol?.value === symbol || (symbol === "→" && node.primitive === "arrow")), symbol).toBe(true);
  }
});

test("fast geometry leaves short glyph candidates raw until recognition and preserves exact originals", () => {
  for (const symbol of CORE_SYMBOLS.filter(value => value !== "•")) {
    const paths = ink(symbol, symbol === "◦" ? .16 : .5);
    const engine = new GraphiteEngine({ symbols: {...all,standaloneBullets:true,
      samples:symbol==="◦"?[cleanSample({symbol,strokes:paths})]:[]}, arrowGestures:false });
    for (const [i, points] of paths.entries()) {
      engine.addStroke(points, {createdAt:1000+i*500,startedAt:700+i*500});
      engine.preparePrimitiveStrokes({symbols:false});
      if (symbol === "□") expect(engine.getWetStrokes()[0].primitive).toBeUndefined();
    }
    engine.preparePrimitiveStrokes(); engine.compileWetStrokes();
    expect(engine.getContentStrokes().map(stroke => stroke.symbol?.value),symbol).toEqual([symbol]);
    expect(engine.restoreSymbols(),symbol).toBe(1);
    expect(engine.getWetStrokes().map(stroke => stroke.points.map(({x,y,t}) => ({x,y,t}))),symbol)
      .toEqual(paths.map(points => points.map(({x,y,t}) => ({x,y,t}))));
  }
});

test("geometry owns corners and waves before symbol arbitration and after creation", () => {
  const corner = [{x:220,y:200},{x:284,y:200},{x:284,y:264}];
  const waves = [0,28].map(offset => Array.from({length:161}, (_,i) =>
    ({x:450+i,y:220+offset+10*Math.sin(i*Math.PI*6/160),t:i*8})));
  const symbols = {enabled:true,packs:["math"],samples:[
    cleanSample({symbol:"✓",strokes:[corner]}),cleanSample({symbol:"≈",strokes:waves})]};
  for (const mode of ["free-dots","a4-grid"]) for (const stage of ["fast","preview","compile"]) {
    const engine = new GraphiteEngine({cellSize:16,lineMinVoxels:6,symbols,arrowGestures:false});
    engine.setCanvas({mode});
    for (const [i,points] of [corner,...waves].entries()) {
      engine.addStroke(points,{id:`stable-${i}`,createdAt:1000+i*500});
      if (stage === "fast") engine.preparePrimitiveStrokes({symbols:false});
    }
    if (stage === "compile") {
      engine.compileWetStrokes();
      expect(engine.getContentStrokes().map(s=>s.primitive)).toEqual(["angle","wave","wave"]);
      continue;
    }
    engine.preparePrimitiveStrokes();
    expect(engine.getWetStrokes().map(s=>s.primitive)).toEqual(["angle","wave","wave"]);
    const frozen = engine.getWetStrokes().map(s=>({id:s.id,primitive:s.primitive,points:s.points}));
    for (const stroke of engine.getWetStrokes()) stroke.primitiveSources = [{...stroke,primitive:undefined}];
    expect(engine.prepareSymbolStrokes()).toBe(0);
    engine.addStroke([{x:800,y:300},{x:810,y:305},{x:805,y:315}],{id:"neighbor",createdAt:2500});
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    const existing = e=>e.getContentStrokes().filter(s=>s.id.startsWith("stable-")).map(s=>({id:s.id,primitive:s.primitive,points:s.points}));
    expect(existing(engine)).toEqual(frozen);
    expect(engine.undo()).toBe("compile");expect(existing(engine)).toEqual(frozen);
    expect(engine.redo()).toBe("compile");expect(existing(engine)).toEqual(frozen);
    const loaded = new GraphiteEngine(engine.options);loaded.load(engine.serialize());
    loaded.preparePrimitiveStrokes();loaded.compileWetStrokes();
    expect(existing(loaded)).toEqual(frozen);
  }
});

test("retained symbol groups recognise their canonical symbols", () => {
  for (const pack of PACKS) {
    const matcher = new SymbolMatcher({packs:[pack.id]});
    for (const symbol of pack.symbols) expect(matcher.recognize(ink(symbol), { cellSize: 32 })?.symbol, symbol).toBe(symbol);
  }
});

test("retained mathematical and logical signs survive complete deferred input", () => {
  for(const symbol of ["≠","∫","∬","∑","∀","∅","⇔","↵","∠"]) {
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,symbols:all,scratchErase:false});
    for(const [i,points] of ink(symbol).entries())engine.addStroke(points,{createdAt:1000+i*300,startedAt:900+i*300});
    engine.compileWetStrokes();
    expect(engine.getContentStrokes().map(stroke=>stroke.symbol?.value||stroke.primitive||"ink"),symbol).toEqual([symbol]);
  }
});

test("two stacked circles cannot become an integral, including joined paths and mislabeled calibration", () => {
  const circles=[0,30].map(y=>Array.from({length:49},(_,i)=>({x:300+12*Math.cos(i*Math.PI/24),y:200+y+12*Math.sin(i*Math.PI/24),t:i*5})));
  const variants=[circles,[circles.flatMap((p,i)=>p.map((q,j)=>({...q,...(i&&!j?{move:true}:{})})))],
    [circles.flat()],circles.map(p=>p.slice(0,-3))];
  for(const strokes of variants){
    const symbols={enabled:true,sensitivity:1,samples:[cleanSample({symbol:"∫",strokes})]};
    expect(new SymbolMatcher(symbols).recognize(strokes,{cellSize:16})?.symbol).not.toBe("∫");
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols});
    for(const [i,p] of strokes.entries())engine.addStroke(p,{createdAt:1000+i*300});
    engine.preparePrimitiveStrokes({symbols:false});engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().some(s=>["∫","∬"].includes(s.symbol?.value))).toBe(false);
  }
});

test("two adjacent handwritten integrals form a double integral in the persistent worker and restore both sources", async () => {
  const recorded=require("./fixtures/glyphs").templates.find(s=>s.id==="integral");
  const originals=recorded.strokes.concat(recorded.strokes.map(p=>p.map(([x,y])=>[x+65,y+2])))
    .map((p,i)=>p.map(([x,y],j)=>({x:x+300,y:y+200,t:j*5,pressure:.4+i*.1})));
  for(const reverse of [false,true]){
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:all});
    const strokes=reverse?originals.slice().reverse().map(p=>p.slice().reverse()):originals;
    for(const [i,p] of strokes.entries())engine.addStroke(p,{id:`integral-${i}`,createdAt:1000+i*700,startedAt:800+i*700});
    const expected=engine.getWetStrokes().map(s=>({id:s.id,points:s.points}));
    const worker=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
    try{
      for(const operation of ["primitive-preview","preview","compile"]){
        const result=await worker.run(operation,engine.options,{wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas});
        engine.applyBackgroundResult(result,operation==="compile"?"compile":"preview");
      }
      expect(engine.getContentStrokes().map(s=>s.symbol?.value)).toEqual(["∬"]);
      const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());
      expect(loaded.getContentStrokes()[0].symbol.paths).toHaveLength(2);
      expect(loaded.restoreSymbols()).toBe(1);
      expect(loaded.getContentStrokes().map(s=>({id:s.id,points:s.points}))).toEqual(expected);
      expect(engine.undo()).toBe("compile");expect(engine.undo()).toBe("symbols");
      expect(engine.getWetStrokes().map(s=>({id:s.id,points:s.points}))).toEqual(expected);
    }finally{worker.close();}
  }
});

test("a small open bullet stays hollow at the start of a list", () => {
  const matcher = new SymbolMatcher(all);
  expect(matcher.recognize(ink("◦", 0.08), { cellSize: 32, bulletLead: true })?.symbol).toBe("◦");
});

test("lead bullets survive adjacent long text in either drawing order, paper mode and worker path", async () => {
  const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try {
    for(const mode of ["free-dots","a4-grid"])for(const symbol of ["•","◦"])for(const textFirst of [false,true])for(const worker of [false,true]) {
      const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,symbols:all,arrowGestures:false});
      engine.setCanvas({mode});
      const marker=symbol==="•"?[{x:20,y:100},{x:20.1,y:100.1}]:
        Array.from({length:49},(_,i)=>({x:20+4*Math.cos(i*Math.PI/24),y:100+4*Math.sin(i*Math.PI/24)}));
      const text=Array.from({length:7},(_,i)=>Array.from({length:25},(_,j)=>({x:28+i*28+j,y:90+20*(j%8)/7})));
      const writeText=()=>{for(const [i,points] of text.entries())engine.addStroke(points,{id:`word-${i}`,createdAt:1000+i*100});};
      if(textFirst)writeText();
      engine.addStroke(marker,{id:"marker",createdAt:textFirst?2000:800});
      if(!textFirst)writeText();
      const wordOriginals=engine.getWetStrokes().filter(stroke=>stroke.id!=="marker").map(stroke=>stroke.points);
      if(worker) {
        for(const operation of ["primitive-preview","preview"])engine.applyBackgroundResult(await background.run(operation,engine.options,{
          wetStrokes:engine.getWetStrokes(),nodes:[],canvas:engine.document.canvas}),"preview");
      } else {engine.preparePrimitiveStrokes({symbols:false});engine.preparePrimitiveStrokes();}
      expect(engine.getWetStrokes().find(stroke=>stroke.id==="marker")?.symbol?.value,`${mode} ${symbol} textFirst=${textFirst} worker=${worker}`).toBe(symbol);
      expect(engine.getWetStrokes().filter(stroke=>stroke.id!=="marker").map(stroke=>stroke.points)).toEqual(wordOriginals);
      engine.compileWetStrokes();
      const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());
      expect(loaded.getContentStrokes().filter(stroke=>stroke.symbol?.value===symbol)).toHaveLength(1);
    }
  } finally {background.close();}
});

test("dots inside, above or after word ink cannot acquire list context", () => {
  for(const standaloneBullets of [false,true])for(const mode of ["free-dots","a4-grid"])for(const [label,word] of [
    ["overlap",[{x:16,y:90},{x:24,y:100},{x:16,y:110}]],
    ["letter-dot",[{x:20,y:105},{x:20,y:125}]],
    ["trailing",[{x:2,y:90},{x:15,y:110}]]
  ]) {
    const engine=new GraphiteEngine({cellSize:16,symbols:{...all,standaloneBullets},arrowGestures:false,deferPrimitives:true});engine.setCanvas({mode});
    engine.addStroke(word,{preserveInk:true});engine.addStroke([{x:20,y:100},{x:20.1,y:100.1}]);
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().some(stroke=>stroke.symbol?.value==="•"),`${mode} ${label}`).toBe(false);
  }
});

test("isolated bullets require opt-in and delayed adjacent text can finish them after compilation and reload",async()=>{
  const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try{
    for(const mode of ["free-dots","a4-grid"])for(const symbol of ["•","◦"])for(const worker of [false,true]){
      for(const standaloneBullets of [false,true]){
        const options={cellSize:16,deferPrimitives:true,scratchErase:false,arrowGestures:false,symbols:{...all,standaloneBullets}};
        let engine=new GraphiteEngine(options);engine.setCanvas({mode});
        const marker=symbol==="•"?[{x:20,y:100,pressure:.8,t:3},{x:20.1,y:100.1,pressure:.4,t:11}]:
          Array.from({length:49},(_,i)=>({x:20+4*Math.cos(i*Math.PI/24),y:100+4*Math.sin(i*Math.PI/24),pressure:.7,t:i*13}));
        engine.addStroke(marker,{id:"late-marker",createdAt:1000,startedAt:400});
        const original=engine.getWetStrokes()[0].points;
        const run=async(operation)=>{
          if(worker)engine.applyBackgroundResult(await background.run(operation,engine.options,{
            wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas}),operation==="compile"?"compile":"preview");
          else if(operation==="compile")engine.compileWetStrokes();
          else engine.preparePrimitiveStrokes({symbols:operation!=="primitive-preview"});
        };
        for(const operation of ["primitive-preview","preview","compile"])await run(operation);
        if(standaloneBullets){
          expect(engine.getContentStrokes()[0].symbol?.value).toBe(symbol);continue;
        }
        expect(engine.getNodes()).toHaveLength(0);expect(engine.getWetStrokes()[0].primitive).toBeUndefined();
        expect(engine.getWetStrokes()[0].points).toEqual(original);
        const loaded=new GraphiteEngine(options);loaded.load(engine.serialize());engine=loaded;
        const text=Array.from({length:30},(_,i)=>({x:30+i*2,y:92+16*(i%6)/5,pressure:.6,t:i*10}));
        engine.addStroke(text,{id:"late-text",preserveInk:true,createdAt:30000,startedAt:29000});
        for(const operation of ["primitive-preview","preview","compile"])await run(operation);
        expect(engine.getContentStrokes().find(s=>s.id==="late-marker")?.symbol?.value,`${mode}/${symbol}/${worker}`).toBe(symbol);
        expect(engine.getContentStrokes().find(s=>s.id==="late-text").points.map(p=>[p.x,p.y])).toEqual(text.map(p=>[p.x,p.y]));
        expect(engine.restoreSymbols()).toBe(1);
        expect(engine.getContentStrokes().find(s=>s.id==="late-marker").points).toEqual(original);
      }
    }
  }finally{background.close();}
});

test("thin retained symbols tolerate horizontal pen noise without stretching either axis", () => {
  const matcher = new SymbolMatcher(all);
  const strokes = ink("∫");
  strokes[0][1].x += 3;
  expect(matcher.recognize(strokes, {cellSize:32})?.symbol).toBe("∫");
});

test("large calibration cannot turn an O into a bullet or reserve it from ellipse fitting", () => {
  const sample=cleanSample({...seed("◦"),strokes:ink("◦",.5),cellSize:32});
  const matcher=new SymbolMatcher({samples:[sample]});
  for(const cellSize of [16,32,78]) {
    const marker=ink("◦",.2);
    expect(matcher.recognize(marker,{cellSize})).toBeNull();
    expect(matcher.recognizeCandidate(marker,{cellSize,bulletLead:true})?.symbol).toBe("◦");
    expect(matcher.reservesPrimitive({points:marker[0]},"ellipse",cellSize)).toBe(true);
    for(const axis of ["x","y"]) {
      const larger=marker.map(path=>path.map(p=>({...p,[axis]:p[axis]*1.0005})));
      expect(matcher.recognizeCandidate(larger,{cellSize,bulletLead:true})).toBeNull();
      expect(matcher.reservesPrimitive({points:larger[0]},"ellipse",cellSize)).toBe(false);
    }
    expect(matcher.recognize(ink("◦",.5),{cellSize,bulletLead:true})).toBeNull();
  }
});

test("standalone calibration accepts natural marker size without relabelling large circles or checkboxes",()=>{
  const loop=Array.from({length:49},(_,i)=>({x:300+10*Math.cos(i*Math.PI/24),y:300+8*Math.sin(i*Math.PI/24)}));
  const sample=cleanSample({symbol:"◦",strokes:[loop],cellSize:16});
  for(const standaloneBullets of [false,true]){
    const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,
      symbols:{enabled:true,standaloneBullets,samples:[sample]}});
    engine.addStroke(loop);engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes()[0].symbol?.value).toBe(standaloneBullets?"◦":undefined);
  }
  const matcher=new SymbolMatcher({standaloneBullets:true,samples:[sample]}),context={cellSize:16,bulletLead:true,isolated:true,standaloneBullet:true};
  const large=loop.map(p=>({x:300+(p.x-300)*3,y:300+(p.y-300)*3}));
  expect(matcher.recognize([large],context)?.symbol).not.toBe("◦");
  for(const paths of [ink("□"),negativeInk.digits["0"].map(p=>negativeInk.points(p))])
    expect(matcher.recognize(paths,context)?.symbol).not.toBe("◦");
});

test("compiled text supplies later bullet context only on its own side of the A4 margin",async()=>{
  const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try{
    for(const worker of [false,true])for(const crossing of [false,true]){
      const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:all});engine.setCanvas({mode:"a4-grid"});
      const x=crossing?580:520;
      engine.addStroke(Array.from({length:25},(_,i)=>({x:x+i*1.5,y:90+20*(i%8)/7})),
        {id:"compiled-word",preserveInk:true,createdAt:1000});
      engine.compileWetStrokes();expect(engine.getNodes()).toHaveLength(1);
      engine.addStroke([{x:x-12,y:100},{x:x-11.9,y:100.1}],{id:"later-marker",createdAt:30000});
      if(worker)engine.applyBackgroundResult(await background.run("preview",engine.options,{
        wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas}),"preview");
      else engine.preparePrimitiveStrokes();
      expect(engine.getContentStrokes().find(s=>s.id==="later-marker").symbol?.value).toBe(crossing?undefined:"•");
      expect(engine.getNodes()[0].strokes[0].id).toBe("compiled-word");
    }
  }finally{background.close();}
});

test("unequal, shifted approximation bars survive pen-up previews and worker/history without becoming separate waves",async()=>{
  const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try{
    for(const mode of ["free-dots","a4-grid"])for(const worker of [false,true])for(const reverse of [false,true]){
      const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:all});engine.setCanvas({mode});
      const paths=[7,4].map((amp,j)=>Array.from({length:41},(_,i)=>({
        x:300+i*1.8+j*8,y:300+j*20+amp*Math.sin(i*Math.PI*2/40)+.05*i,pressure:.6,t:i*12
      })));
      if(reverse)paths.reverse().forEach(p=>p.reverse());
      const run=async operation=>{
        if(worker)engine.applyBackgroundResult(await background.run(operation,engine.options,{
          wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas}),operation==="compile"?"compile":"preview");
        else if(operation==="compile")engine.compileWetStrokes();
        else engine.preparePrimitiveStrokes({symbols:operation!=="primitive-preview"});
      };
      for(const [i,p]of paths.entries()){
        engine.addStroke(p,{id:`approx-${i}`,createdAt:1000+i*2200});
        await run("primitive-preview");
        if(!i){await run("preview");expect(engine.getContentStrokes()[0].symbol).toBeUndefined();}
      }
      await run("preview");await run("compile");
      expect(engine.getContentStrokes().map(s=>s.symbol?.value),`${mode}/${worker}/${reverse}`).toEqual(["≈"]);
      const loaded=new GraphiteEngine(engine.options);loaded.load(engine.serialize());expect(loaded.restoreSymbols()).toBe(1);
      expect(loaded.getContentStrokes().map(s=>s.points.map(p=>[p.x,p.y,p.pressure,p.t])))
        .toEqual(paths.map(p=>p.map(q=>[q.x,q.y,q.pressure,q.t])));
      expect(loaded.undo()).toBe("restore-symbols");expect(loaded.getContentStrokes()[0].symbol?.value).toBe("≈");
    }
  }finally{background.close();}
});

test("approximation structure tolerates unequal slopes but rejects equals, crossings and repeated waves",()=>{
  const matcher=new SymbolMatcher(all);
  for(const [a,b,shift,slope]of [[4,4,0,0],[7,4,8,.05],[4,8,-5,-.12]]){
    const paths=[a,b].map((amp,j)=>Array.from({length:41},(_,i)=>({x:300+i*1.8+j*shift,
      y:300+j*20+amp*Math.sin(i*Math.PI*2/40)+slope*i})));
    expect(matcher.recognize(paths,{cellSize:16})?.symbol).toBe("≈");
  }
  for(const cycles of [0,3,4]){
    const paths=[0,20].map(offset=>Array.from({length:81},(_,i)=>({x:300+i,y:300+offset+8*Math.sin(i*Math.PI*2*cycles/80)})));
    expect(matcher.recognize(paths,{cellSize:16})?.symbol).not.toBe("≈");
  }
  const crossing=[0,1].map(j=>Array.from({length:49},(_,i)=>({x:300+i*1.5,
    y:300+(j?20:-20)+(j?-1:1)*i*.9+5*Math.sin(i*Math.PI*2/48)})));
  expect(matcher.recognize(crossing,{cellSize:16})?.symbol).not.toBe("≈");
});

test("symbol path breaks leave empty space empty for VDB and erase contacts", () => {
  const {rasterizeStroke,strokeSeparation,normalizeStroke}=require("../engine/geometry");
  const stroke={points:[{x:0,y:0},{x:0,y:20},{x:100,y:0,move:true},{x:100,y:20}]};
  const cells=rasterizeStroke(stroke.points,10);
  expect([...cells].some((key)=>key.startsWith("5,"))).toBe(false);
  expect(strokeSeparation(stroke,{points:[{x:50,y:5},{x:50,y:15}]}).distance).toBe(50);
  expect(normalizeStroke(stroke).points[2].move).toBe(true);
  expect(rasterizeStroke([{x:0,y:0},{x:100,y:0,move:true},{x:50,y:100,move:true}],10).size).toBe(3);
  expect(strokeSeparation({points:[{x:0,y:0},{x:100,y:0,move:true}]},{points:[{x:50,y:0}]}).distance).toBe(50);
});

test("word ink and ordinary punctuation do not become symbols; list bullets are geometric", () => {
  const engine=new GraphiteEngine({symbols:{enabled:true},arrowGestures:false});
  engine.setCanvas({mode:"a4-grid"});
  engine.addStroke([{x:20,y:40},{x:20.01,y:40}]);
  engine.addStroke([{x:40,y:30},{x:48,y:50},{x:56,y:30},{x:64,y:50}]);
  engine.addStroke([{x:80,y:60},{x:80.01,y:60}]);
  engine.prepareSymbolStrokes();
  expect(engine.getWetStrokes().filter((stroke)=>stroke.symbol?.value==="•")).toHaveLength(1);
  expect(engine.getWetStrokes().some((stroke)=>!stroke.symbol&&stroke.bbox.minX===80)).toBe(true);
});

test("vertical strokes and parallel bars never acquire punctuation dots", () => {
  const matcher=new SymbolMatcher(all);
  for(const paths of [[negativeInk.parallel[0]],negativeInk.parallel]) {
    expect(matcher.recognize(paths.map((vertices)=>negativeInk.points(vertices)),{cellSize:32})?.symbol).not.toBe("!");
    const engine=new GraphiteEngine({symbols:all});
    for(const vertices of paths)engine.addStroke(negativeInk.points(vertices));
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().some((stroke)=>["!","?"].includes(stroke.symbol?.value))).toBe(false);
  }
});

test("ordinary digits and infinity cannot become arrow gestures through input, preview or reprocessing", () => {
  for(const [name,paths] of Object.entries({...negativeInk.digits,infinity:negativeInk.infinity}))for(const scale of [.5,1,2])for(const angle of [0,.6,Math.PI/2]) {
    const engine=new GraphiteEngine({symbols:all});
    for(const [i,vertices] of paths.entries())engine.addStroke(negativeInk.points(vertices,scale,angle),{createdAt:1000+i*500});
    expect(engine.getContentStrokes().some((stroke)=>stroke.primitive==="arrow"),`${name} input`).toBe(false);
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();engine.reprocessArrows();
    expect(engine.getContentStrokes().some((stroke)=>stroke.primitive==="arrow"),`${name} compiled`).toBe(false);
  }
});

test("retraced vector zero outlines cannot assemble an inner rectangle while adjacent 1 and 2 stay ink", () => {
  const heldout = require("./fixture-data").readFixture("recognition-heldout").templates;
  const zero = heldout.filter(sample => sample.negative && sample.label === "0" && sample.source === "hershey:futuram");
  for (const sample of zero) for (const fast of [false,true]) {
    const engine = new GraphiteEngine({cellSize:16,symbols:all});
    for (const [i,vertices] of sample.strokes.entries()) {
      engine.addStroke(vertices.map(([x,y],j) => ({x:200+x*.72,y:200+y*.72,t:j*12})),
        {createdAt:10000+i*600,startedAt:9700+i*600});
      if (fast) engine.preparePrimitiveStrokes({symbols:false});
    }
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().some(stroke => stroke.primitive),sample.id).toBe(false);
  }
  for (const fast of [false,true]) {
    const engine = new GraphiteEngine({cellSize:16,symbols:all});
    const vertices = negativeInk.digits["1"].concat(negativeInk.digits["2"]);
    for (const [i,stroke] of vertices.entries()) {
      const offset=i<negativeInk.digits["1"].length?0:60;
      engine.addStroke(negativeInk.points(stroke).map(point => ({...point,x:point.x+offset})),{createdAt:10000+i*600});
      if (fast) engine.preparePrimitiveStrokes({symbols:false});
    }
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes().some(stroke => stroke.primitive)).toBe(false);
  }
});

test("multi-stroke markers retain every raw path until the complete symbol pass", () => {
  const samples=Object.entries(personalInk).map(([symbol,strokes])=>cleanSample({symbol,strokes}));
  for(const symbol of ["⇒","#"])for(const cellSize of [16,32]) {
    const engine=new GraphiteEngine({cellSize,symbols:{enabled:true,samples}});
    for(const [i,vertices] of personalInk[symbol].entries()) {
      engine.addStroke(negativeInk.points(vertices),{createdAt:10000+i*4000,startedAt:10000+i*4000-2100});
      expect(engine.getContentStrokes().some((stroke)=>stroke.primitive==="arrow"),symbol).toBe(false);
      engine.preparePrimitiveStrokes();
    }
    engine.preparePrimitiveStrokes();engine.compileWetStrokes();
    expect(engine.getContentStrokes(),symbol).toHaveLength(1);
    expect(engine.getContentStrokes()[0].symbol?.value,symbol).toBe(symbol);
    expect(engine.getContentStrokes()[0].symbol.originalStrokes,symbol).toHaveLength(personalInk[symbol].length);
  }
});

test("a hash is not an arrow even when personal symbol recognition is disabled", () => {
  for(const angle of [0,.4,Math.PI/2,Math.PI]) {
    const engine=new GraphiteEngine();
    for(const [i,vertices] of personalInk["#"].entries())engine.addStroke(negativeInk.points(vertices,1,angle),{createdAt:1000+i*500});
    expect(engine.getContentStrokes().some((stroke)=>stroke.primitive==="arrow")).toBe(false);
    engine.compileWetStrokes();engine.reprocessArrows();
    expect(engine.getContentStrokes().some((stroke)=>stroke.primitive==="arrow")).toBe(false);
  }
});

test("recent symbol completion uses originals across worker previews, reload and undo", async () => {
  const symbol="⇒",samples=[cleanSample({symbol,strokes:personalInk[symbol]})];
  const engine=new GraphiteEngine({symbols:{enabled:true,samples}});
  const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
  try {
    for(const [i,vertices] of personalInk[symbol].entries()) {
      engine.addStroke(negativeInk.points(vertices),{createdAt:1000+i*500});
      const result=await background.run("preview",engine.options,{wetStrokes:engine.getWetStrokes(),nodes:[],canvas:engine.document.canvas});
      engine.applyBackgroundResult(result,"preview");
    }
    expect(engine.getWetStrokes()).toHaveLength(1);
    expect(engine.getWetStrokes()[0].symbol?.value).toBe(symbol);
    expect(engine.getWetStrokes()[0].symbol.originalStrokes).toHaveLength(4);
    const loaded=new GraphiteEngine({symbols:{enabled:true,samples}});loaded.load(engine.serialize());
    expect(loaded.restoreSymbols()).toBe(1);expect(loaded.getWetStrokes()).toHaveLength(4);
    expect(engine.undo()).toBe("symbols");expect(engine.getWetStrokes().length).toBeGreaterThan(1);
    expect(engine.redo()).toBe("symbols");expect(engine.getWetStrokes()[0].symbol?.value).toBe(symbol);
  } finally {background.close();}
});

test("calibrated filled bullets use raw size up to and including 20 px", () => {
  const sample=cleanSample({symbol:"•",strokes:personalInk["•"]});
  const matcher=new SymbolMatcher({samples:[sample]});
  // The personal sample is 28 px tall before scaling.
  for(const height of [5,20,20.01,28]) {
    const paths=personalInk["•"].map(vertices=>negativeInk.points(vertices,height/28));
    expect(matcher.recognizeCandidate(paths,{cellSize:32,bulletLead:true})?.symbol).toBe(height<=20?"•":undefined);
  }
  const engine=new GraphiteEngine({symbols:{enabled:true,standaloneBullets:true,samples:[sample]}});
  engine.setCanvas({mode:"free-dots"});
  engine.addStroke(negativeInk.points(personalInk["•"][0],20/28));engine.prepareSymbolStrokes();
  expect(engine.getContentStrokes()[0].symbol?.value).toBe("•");
  for(const vertices of negativeInk.digits["0"])expect(matcher.recognize([negativeInk.points(vertices)],{cellSize:32,bulletLead:true})).toBeNull();
  const tap=new GraphiteEngine({symbols:{enabled:true,samples:[sample]}});
  tap.setCanvas({mode:"free-dots"});tap.addStroke([{x:300,y:300}]);tap.prepareSymbolStrokes();
  expect(tap.getContentStrokes()[0].symbol).toBeUndefined();
});

test("personal punctuation examples cannot teach the matcher to turn standalone stems into exclamation marks", () => {
  const matcher=new SymbolMatcher({samples:[cleanSample({symbol:"!",strokes:personalInk["!"]})]});
  expect(matcher.recognize([negativeInk.points(personalInk["!"][0])],{cellSize:32})).toBeNull();
  expect(matcher.recognize(negativeInk.parallel.map((vertices)=>negativeInk.points(vertices)),{cellSize:32})?.symbol).not.toBe("!");
});

test("personal calibration protects digits and accepts continuous horizontal infinity", () => {
  const samples=Object.entries(personalInk).map(([symbol,strokes])=>cleanSample({symbol,strokes}));
  const matcher=new SymbolMatcher({...all,samples});
  for(const [name,paths] of Object.entries(negativeInk.digits)) {
    expect(matcher.recognize(paths.map((vertices)=>negativeInk.points(vertices)),{cellSize:32}),name).toBeNull();
  }
  expect(matcher.recognize(negativeInk.infinity.map(vertices=>negativeInk.points(vertices)),{cellSize:32})?.symbol).toBe("∞");
});

test("angular 2 cannot inherit a personal sigma without the central sigma cusp", () => {
  const symbols = {enabled:true,packs:["math"],samples:[cleanSample({symbol:"∑",strokes:personalInk["∑"]})]};
  const matcher = new SymbolMatcher(symbols);
  for (const angle of [-.15,0,.15]) {
    expect(matcher.recognize([negativeInk.points(personalInk["∑"][0],1,angle)],{cellSize:16})?.symbol).toBe("∑");
    for (const scale of [.5,1]) for (const reverse of [false,true]) {
      const points = negativeInk.points([[0,0],[40,0],[0,70],[50,70]],scale,angle);
      if (reverse) points.reverse();
      expect(matcher.recognize([points],{cellSize:16,isolated:true})).toBeNull();
      for (const fast of [false,true]) {
        const engine = new GraphiteEngine({cellSize:16,symbols});
        engine.addStroke(points,{createdAt:1000});
        if (fast) engine.preparePrimitiveStrokes({symbols:false});
        engine.preparePrimitiveStrokes();engine.compileWetStrokes();
        expect(engine.getContentStrokes().some(s=>s.primitive)).toBe(false);
      }
    }
  }
});

test('a web link on only the first arm prevents a star from expanding its hit area after reopen',async()=>{
  const {readDocument}=require('../engine/storage/reader'),{encodeDocument}=require('../engine/storage/writer');
  for(const binary of [false,true])for(const whole of [false,true]){
    const options={cellSize:16,symbols:all,arrowGestures:false},e=new GraphiteEngine(options);
    const ids=ink('*').map(points=>e.addStroke(points,{deferRecognition:true}).id);
    expect(ids).toHaveLength(3);const selected=whole?ids:ids.slice(0,1);
    expect(e.destinations.add(selected,'https://example.org/')).toBe(true);
    async function reopen(engine){
      const raw=engine.serialize(),bytes=binary?(await encodeDocument(raw,{verify:true})).bytes:raw;
      const loaded=new GraphiteEngine(options);loaded.load({verifiedGraphiteTree:await readDocument(bytes)});return loaded;
    }
    const loaded=await reopen(e);loaded.prepareSymbolStrokes({final:true});
    expect(loaded.getContentStrokes().length).toBe(whole?1:3);
    const next=await reopen(loaded);expect(next.document.webLinks[0].sourceStrokeIds).toEqual(selected);
    expect(next.document.content.resolve(selected).flatMap(require('../engine/stroke-identity').strokeIdentityIds)).toEqual(selected);
    next.restoreSymbols();expect(next.document.content.resolve(selected).map(s=>s.id)).toEqual(selected);
  }
});
test("separate neighboring markers are not swallowed by a larger group", () => {
  const engine=new GraphiteEngine({symbols:all,arrowGestures:false});
  for(const [offset,symbol] of [[0,"*"],[85,"*"],[170,"*"]])for(const points of ink(symbol)) {
    engine.addStroke(points.map((point)=>({...point,x:point.x+offset})));
  }
  engine.prepareSymbolStrokes();
  expect(engine.getContentStrokes().map((stroke)=>stroke.symbol?.value).sort()).toEqual(["*","*","*"]);
});
