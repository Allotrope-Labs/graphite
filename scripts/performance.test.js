const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke, strokeSeparation, closestPointsBetweenSegments } = require("../engine/geometry");

const makeEngine = () => new GraphiteEngine({ cellSize:16, smoothingCells:0, blockingMaxGapCells:0, scratchErase:false });
const handwriting = (offset = 0) => Array.from({ length:61 }, (_, index) => ({
  x: offset + index / 4, y: 10 * Math.sin(index / 10), t: index * 4
}));

describe("long writing regressions", () => {
  test("undo snapshots share unchanged geometry and stay isolated from preview, restore and later edits", () => {
    const engine = makeEngine();
    const first = engine.addStroke(handwriting());
    engine.addStroke(handwriting(80));
    const entries = engine.history.entries;
    expect(entries[0].after.wetStrokes[0]).toBe(entries[1].before.wetStrokes[0]);
    expect(entries[1].before.wetStrokes[0]).toBe(entries[1].after.wetStrokes[0]);
    expect(entries[0].after.wetStrokes[0].points).not.toBe(first.points);
    const saved = JSON.stringify(entries[0]);
    engine.preparePrimitiveStrokes();
    engine.compileWetStrokes();
    engine.undo();
    engine.getWetStrokes()[0].points[0].x += 500;
    expect(JSON.stringify(entries[0])).toBe(saved);
    engine.undo();
    expect(engine.getWetStrokes()).toHaveLength(1);
    expect(engine.getWetStrokes()[0].points[0].x).toBe(0);
    engine.redo();
    expect(engine.getWetStrokes()).toHaveLength(2);
  });

  test("cached recognition preserves preview and direct-compile geometry and invalidates when options change", () => {
    const cached = makeEngine(), direct = makeEngine();
    for (let index = 0; index < 20; index += 1) {
      cached.addStroke(handwriting(index * 40), { id:`stroke-${index}` });
      direct.addStroke(handwriting(index * 40), { id:`stroke-${index}` });
    }
    cached.preparePrimitiveStrokes();
    const stroke = cached.getWetStrokes()[0];
    const cache = cached.primitiveCache;
    const recognition = cache.get(stroke);
    expect(recognition).toBeDefined();
    cached.preparePrimitiveStrokes();
    expect(cache.get(stroke)).toBe(recognition);
    cached.compileWetStrokes(); direct.compileWetStrokes();
    const geometry = (engine) => engine.getNodes().map((node) => ({ kind:node.kind, primitive:node.primitive,
      strokes:node.strokes.map((item) => ({id:item.id,points:item.points})) }));
    expect(geometry(cached)).toEqual(geometry(direct));
    cached.configure({cellSize:8});
    expect(cached.primitiveCache).not.toBe(cache);
  });

  test("bounded segment search matches exhaustive nearest-segment selection", () => {
    const exhaustive = (a,b) => {
      let best = null;
      for (let i=0;i<Math.max(1,a.points.length-1);i+=1) {
        const p=a.points[i], q=a.points[Math.min(i+1,a.points.length-1)];
        for (let j=0;j<Math.max(1,b.points.length-1);j+=1) {
          const r=b.points[j], s=b.points[Math.min(j+1,b.points.length-1)];
          const result=closestPointsBetweenSegments(p.x,p.y,q.x,q.y,r.x,r.y,s.x,s.y);
          if (!best || result.distanceSq < best.distanceSq) best=result;
          if (best.distanceSq===0) return {dx:0,dy:0,distance:0};
        }
      }
      return {dx:best.pointB.x-best.pointA.x,dy:best.pointB.y-best.pointA.y,distance:Math.sqrt(best.distanceSq)};
    };
    for (let index=0;index<40;index+=1) {
      const a=createStroke(handwriting(index*0.5).slice(0,index%4===0?1:61));
      const b=createStroke(handwriting(10+index).map((point,i) => ({...point,y:point.y+index*0.3+Math.sin(i)*2})));
      expect(strokeSeparation(a,b)).toEqual(exhaustive(a,b));
      expect(strokeSeparation(b,a)).toEqual(exhaustive(b,a));
    }
  });
});
