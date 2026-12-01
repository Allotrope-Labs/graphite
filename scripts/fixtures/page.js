const { GraphiteEngine } = require("../../engine");
const { computeBBox } = require("../../engine/geometry");

function reconstruct(page) {
  return page.wetStrokes.concat(page.nodes.flatMap(node => node.strokes))
    .flatMap(stroke => stroke.symbol?.originalStrokes || [stroke])
    .map(stroke => ({ ...stroke, bbox: computeBBox(stroke.points) }))
    .sort((a, b) => a.createdAt - b.createdAt);
}

function writingSession(strokes) {
  const sessions = [[]];
  for (const stroke of strokes) {
    const last = sessions.at(-1).at(-1);
    if (last && (stroke.startedAt ?? stroke.createdAt) - last.createdAt > 10000) sessions.push([]);
    sessions.at(-1).push(stroke);
  }
  return sessions.sort((a, b) => b.length - a.length)[0];
}

function fixture() {
  const options = { cellSize:16, scratchErase:false, deferPrimitives:true, symbols:{enabled:true} };
  const engine = new GraphiteEngine(options);
  // A pause separates two writing sessions. The longer one has enough
  // points to exercise cooperative decoding on worker restart.
  for (let i=0;i<320;i++) {
    const startedAt = 1000+i*320+(i>=64 ? 20000 : 0);
    const points = Array.from({length:56},(_,j) => ({
      x:60+32*(i%20)+j*.38, y:80+70*Math.floor(i/20)+(10+i%4)*Math.sin(j*Math.PI/17),
      pressure:.5+.2*Math.sin(j/5), t:j*4
    }));
    engine.document.addWetStroke(engine.document.createStroke(points,{id:`ink-${i}`,startedAt,createdAt:startedAt+220}));
  }
  return {options,page:engine.document.serializationData()};
}

function engineFor(strokes, corpus = fixture()) {
  const engine = new GraphiteEngine(corpus.options);
  engine.document.canvas = { ...corpus.page.canvas };
  engine.document.setCanvasHeight(corpus.page.canvas.height);
  for (const stroke of structuredClone(strokes)) engine.document.addWetStroke(stroke);
  return engine;
}

module.exports = { fixture, reconstruct, writingSession, engineFor };
