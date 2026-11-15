const { GraphiteEngine } = require("../engine");
const settings = {sensitivity:.75,samples:[]};

function outputOf(stroke) {
  if (stroke.symbol) return stroke.symbol.value;
  if (stroke.primitive === "arrow") {
    const angle = stroke.arrow?.angle ?? stroke.angle;
    return ({ 0: "→", 90: "↓", 180: "←", 270: "↑" })[angle] || `arrow:${angle}`;
  }
  return stroke.primitive || "ink";
}

function replay(sample, symbolsEnabled = true) {
  const engine = new GraphiteEngine({ cellSize: sample.cellSize,
    symbols: { ...settings, enabled: symbolsEnabled }, scratchErase: false, deferPrimitives: true });
  if (sample.source?.canvas) engine.setCanvas(sample.source.canvas);
  const strokes = sample.source?.strokes || sample.strokes.map((points, i) => ({
    points: points.map(([x, y]) => ({ x: x + 256, y: y + 256 })),
    createdAt: 1350 + i * 350, startedAt: 1150 + i * 350
  }));
  for (const stroke of strokes) engine.addStroke(stroke.points, {
    id: stroke.id, createdAt: stroke.createdAt, startedAt: stroke.startedAt
  });
  // The view's 650 ms primitive preview precedes its symbol preview.
  engine.preparePrimitiveStrokes({ symbols: false });
  engine.preparePrimitiveStrokes();
  engine.compileWetStrokes();
  return engine.getContentStrokes().map(stroke => ({
    output: outputOf(stroke), symbol: !!stroke.symbol, primitive: stroke.primitive || null
  }));
}

module.exports = {replay,outputOf};
