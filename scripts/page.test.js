const { test, expect } = require("bun:test");
const { fixture, reconstruct, writingSession, engineFor } = require("./fixtures/page");
const { GraphiteEngine } = require("../engine");
const corpus = fixture();

test("compilation keeps writing intact across sessions and reload", () => {
  const strokes = reconstruct(corpus.page), engine = engineFor(strokes);
  expect(writingSession(strokes)).toHaveLength(256);
  const original = new Map(strokes.map(stroke => [stroke.id, stroke.points]));
  engine.preparePrimitiveStrokes(); engine.compileWetStrokes();
  expect(engine.getContentStrokes().filter(stroke => stroke.symbol)).toHaveLength(0);
  const loaded = new GraphiteEngine(corpus.options); loaded.load(engine.serialize());
  expect(loaded.getContentStrokes()).toHaveLength(original.size);
  for (const stroke of loaded.getContentStrokes()) expect(stroke.points, stroke.id).toEqual(original.get(stroke.id));
}, 30000);

test("warm unchanged page passes do not repeat expensive recognition", () => {
  const engine = engineFor(writingSession(reconstruct(corpus.page)));
  engine.preparePrimitiveStrokes();
  let calls = 0;
  const matcher = engine.symbolMatcher, recognize = matcher.recognizeLegacy.bind(matcher);
  matcher.recognizeLegacy = (...args) => { calls++; return recognize(...args); };
  engine.preparePrimitiveStrokes(); engine.preparePrimitiveStrokes();
  expect(calls).toBe(0);
}, 30000);

function mixedPage() {
  const { symbolReplacement } = require('../engine/symbols');
  const { bboxOfStrokes } = require('../engine/geometry');
  const { calibration } = require('./fixtures/glyphs');
  const engine = new GraphiteEngine(corpus.options), doc = engine.document;
  const paths = calibration['⇒'].map((path, i) => doc.createStroke(
    path.map(([x,y], j) => ({x:120+x, y:160+y, t:j*4, pressure:.4+.05*(j%3)})),
    {id:`part-${i}`, startedAt:200+i*500, createdAt:500+i*500}));
  const arrow = symbolReplacement(paths, {symbol:'⇒',confidence:1}, bboxOfStrokes(paths), 16);
  const neighbor = structuredClone(corpus.page.wetStrokes[0]);
  doc.addWetStroke(arrow);
  doc.addWetStroke(neighbor);
  return { engine, paths, neighbor, arrow };
}

test('a multi-stroke substitution survives reload with every pen lift and pressure sample', () => {
  const {engine, paths, neighbor} = mixedPage();
  const loaded = new GraphiteEngine(corpus.options);
  loaded.load(engine.serialize());
  expect(loaded.getContentStrokes()).toHaveLength(2);
  const originals = reconstruct(loaded.document.serializationData());
  expect(originals).toHaveLength(paths.length+1);
  expect(originals.find(s=>s.id===neighbor.id)).toMatchObject({points:neighbor.points,createdAt:neighbor.createdAt});
  for (const {id,points,startedAt,createdAt} of paths) {
    const start = startedAt ?? (createdAt - points.at(-1).t + points[0].t);
    expect(originals.find(s=>s.id===id)).toMatchObject({points,startedAt:start,createdAt});
  }
});

test('targeted restoration leaves neighboring ink intact and is idempotent', () => {
  const {engine, paths, neighbor, arrow} = mixedPage();
  const previous = structuredClone(engine.getContentStrokes().find(s=>s.id===neighbor.id));
  expect(engine.restoreAutomaticInk([neighbor.id])).toBe(0);
  expect(engine.restoreAutomaticInk([arrow.id])).toBe(1);
  expect(engine.restoreAutomaticInk([arrow.id])).toBe(0);
  const restored = engine.getContentStrokes();
  expect(restored.find(s=>s.id===neighbor.id)).toEqual(previous);
  expect(restored).toHaveLength(paths.length+1);
  for (const {id,points} of paths) {
    expect(restored.find(s=>s.id===id)).toMatchObject({points,preserveInk:true});
  }
});

test('restoring multiple symbols preserves original paths, timing and history', () => {
  const engine=new GraphiteEngine(corpus.options);
  const glyphs = require('./fixtures/glyphs').braces.examples.slice(0,6).map(({points,origin})=>
    points.map(([x,y],j)=>({x:origin[0]+x,y:origin[1]+y,t:j*6,pressure:.4+j%4*.05})));
  for (const [i,points] of glyphs.entries()) engine.addStroke(points,{id:`s-${i}`,startedAt:i*3000+1000,createdAt:i*3000+1500});
  const geometry=e=>e.getContentStrokes().map(({id,points,createdAt,startedAt})=>({id,points,createdAt,startedAt})).sort((a,b)=>a.id.localeCompare(b.id));
  const expected=geometry(engine);
  engine.preparePrimitiveStrokes();engine.compileWetStrokes();
  expect(engine.restoreSymbols()).toBe(glyphs.length);
  const loaded=new GraphiteEngine(corpus.options);loaded.load(engine.serialize());
  expect(geometry(loaded)).toEqual(expected);
  expect(engine.undo()).toBe('restore-symbols');
  expect(engine.getContentStrokes().filter(s=>s.symbol)).toHaveLength(glyphs.length);
  expect(engine.redo()).toBe('restore-symbols');expect(geometry(engine)).toEqual(expected);
});
