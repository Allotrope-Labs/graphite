const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { snapPrimitiveStroke } = require("../engine/snapping");

function path(vertices) {
  const points = [];
  for (let side = 1; side < vertices.length; side += 1) {
    for (let step = 0; step < 20; step += 1) {
      const fraction = step / 20;
      points.push({
        x: vertices[side - 1][0] + (vertices[side][0] - vertices[side - 1][0]) * fraction,
        y: vertices[side - 1][1] + (vertices[side][1] - vertices[side - 1][1]) * fraction,
        t: points.length * 10
      });
    }
  }
  const last = vertices[vertices.length - 1];
  points.push({ x: last[0], y: last[1], t: points.length * 10 });
  return points;
}

function primitive(kind, vertices) {
  return {
    ...createStroke(vertices.map(([x, y]) => ({ x, y }))),
    primitive: kind, barrier: true
  };
}

function engine() {
  return new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0 });
}

function coordinates(stroke) {
  return stroke.points.map(({ x, y }) => [x, y]);
}

const angle = () => primitive("angle", [[0, 0], [200, 0], [200, 120]]);
const openBox = () => primitive("open-rectangle", [[0, 0], [200, 0], [200, 120], [0, 120]]);

describe("directed endpoint snapping", () => {
  test("a fast long line keeps its pen-down anchor beside an existing figure", () => {
    const points=Array.from({length:41},(_,i)=>({x:102.3+i*6,y:125.7+i*.15,t:i*2}));
    const target=primitive("rectangle",[[0,0],[100,0],[100,120],[0,120],[0,0]]);
    expect(snapPrimitiveStroke(createStroke(points),[{stroke:target}],{cellSize:16})).toBeNull();
    const instance=engine();instance.setCanvas({mode:"a4-grid"});
    instance.document.addNode({id:"box",kind:"shape",primitive:"rectangle",barrier:true,strokes:[target],bbox:target.bbox});
    instance.addStroke(points,{id:"flick"});instance.preparePrimitiveStrokes();
    expect(instance.getWetStrokes()[0].primitive).toBe("line");
    expect(instance.getWetStrokes()[0].points[0].x).toBe(points[0].x);
    expect(instance.getWetStrokes()[0].points[0].y).toBe(points[0].y);
    instance.compileWetStrokes();
    expect(instance.getNodes().find((node)=>node.primitive==="line").strokes[0].points[0]).toEqual(createStroke(points).points[0]);
  });

  test("short finishing line snaps to a line endpoint and creates an angle", () => {
    const target = primitive("line", [[0, 0], [200, 0]]);
    const result = snapPrimitiveStroke(createStroke(path([[205, 4], [205, 122]])), [{ stroke: target }], { cellSize: 16 });
    expect(result.stroke.primitive).toBe("angle");
    expect(coordinates(result.stroke)).toEqual([[0, 0], [200, 0], [200, 122]]);
    expect(result.targets).toHaveLength(1);
  });

  test("line continuation combines into one straight line", () => {
    const target = primitive("line", [[0, 0], [200, 0]]);
    const result = snapPrimitiveStroke(createStroke(path([[206, 3], [320, 3]])), [{ stroke: target }]);
    expect(result.stroke.primitive).toBe("line");
    expect(coordinates(result.stroke)).toEqual([[0, 0], [320, 0]]);
  });

  test("an angle's free ends only attract strokes going towards closure", () => {
    const target = angle();
    const good = snapPrimitiveStroke(createStroke(path([[203, 125], [5, 125]])), [{ stroke: target }]);
    expect(good.stroke.primitive).toBe("open-rectangle");
    expect(coordinates(good.stroke)).toEqual([[0, 0], [200, 0], [200, 120], [0, 120]]);
    for (const vertices of [
      [[203, 124], [350, 124]],
      [[203, 124], [203, 250]],
      [[-3, 4], [-3, -120]]
    ]) {
      expect(snapPrimitiveStroke(createStroke(path(vertices)), [{ stroke: target }])).toBeNull();
    }
  });

  test("the open side can be drawn in either direction", () => {
    for (const vertices of [ [[-4, 5], [-4, 117]], [[4, 117], [4, 5]] ]) {
      const target = openBox();
      const result = snapPrimitiveStroke(createStroke(path(vertices)), [{ stroke: target }]);
      expect(result.stroke.primitive).toBe("rectangle");
      expect(result.stroke.points).toHaveLength(5);
      expect(result.stroke.bbox).toEqual({ minX: 0, minY: 0, maxX: 200, maxY: 120 });
      expect(result.targets).toHaveLength(1);
    }
  });

  test("an open rectangle does not attract strokes away from its missing side", () => {
    const target = openBox();
    for (const vertices of [
      [[-4, 3], [-110, 3]],
      [[-4, 3], [-4, -110]],
      [[-4, 117], [-4, 230]]
    ]) expect(snapPrimitiveStroke(createStroke(path(vertices)), [{ stroke: target }])).toBeNull();
  });

  test("two complementary angles produce one rectangle in either pen direction", () => {
    const vertices = [[203, 124], [-3, 124], [-3, 4]];
    for (const points of [path(vertices), path(vertices.slice().reverse())]) {
      const result = snapPrimitiveStroke(createStroke(points), [{ stroke: angle() }]);
      expect(result.stroke.primitive).toBe("rectangle");
      expect(result.targets).toHaveLength(1);
      expect(result.stroke.bbox).toEqual({ minX: 0, minY: 0, maxX: 200, maxY: 120 });
    }
  });

  test("angle completion works for all corner orientations, including mirrored ones", () => {
    for (const flipX of [-1, 1]) {
      for (const flipY of [-1, 1]) {
        for (let quarter = 0; quarter < 4; quarter += 1) {
          const transform = (vertices) => vertices.map(([x, y]) => {
            for (let turn = 0; turn < quarter; turn += 1) [x, y] = [-y, x];
            return [x * flipX + 500, y * flipY + 500];
          });
          const target = primitive("angle", transform([[0, 0], [200, 0], [200, 120]]));
          const result = snapPrimitiveStroke(createStroke(path(transform([[203, 124], [-3, 124], [-3, 4]]))), [{ stroke: target }]);
          expect(result?.stroke.primitive).toBe("rectangle");
          expect(result?.targets).toHaveLength(1);
        }
      }
    }
  });

  test("a completed rectangle exposes corners without being consumed", () => {
    const target = primitive("rectangle", [[0, 0], [200, 0], [200, 120], [0, 120], [0, 0]]);
    const result = snapPrimitiveStroke(createStroke(path([[205, 124], [310, 124]])), [{ stroke: target }]);
    expect(coordinates(result.stroke)[0]).toEqual([200, 120]);
    expect(result.targets).toHaveLength(0);
  });

  test("nearby text, curves and distant endpoints are not pulled into shapes", () => {
    expect(snapPrimitiveStroke(createStroke(path([[230, 0], [230, 120]])), [{ stroke: angle() }])).toBeNull();
    const curve = Array.from({ length: 30 }, (_, index) => ({ x: 200 + 40 * Math.sin(index / 8), y: index * 4 }));
    expect(snapPrimitiveStroke(createStroke(curve), [{ stroke: angle() }])).toBeNull();
    const tiny = primitive("line", [[0, 0], [8, 0]]);
    expect(snapPrimitiveStroke(createStroke(path([[7, 3], [8, 7]])), [{ stroke: tiny }])).toBeNull();
  });
});

describe("drawing completion in documents", () => {
  test("four separate strokes finish a rectangle before the compile timer", () => {
    const instance = engine();
    instance.addStroke(path([[0, 0], [200, 0]]));
    instance.addStroke(path([[204, 3], [204, 120]]));
    expect(instance.getWetStrokes()).toHaveLength(1);
    expect(instance.getWetStrokes()[0].primitive).toBe("angle");
    instance.addStroke(path([[196, 124], [0, 124]]));
    expect(instance.getWetStrokes()[0].primitive).toBe("open-rectangle");
    instance.addStroke(path([[-3, 116], [-3, 4]]));
    expect(instance.getWetStrokes()).toHaveLength(1);
    expect(instance.getWetStrokes()[0].primitive).toBe("rectangle");
    instance.compileWetStrokes();
    expect(instance.getNodes()).toHaveLength(1);
    expect(instance.getNodes()[0].primitive).toBe("rectangle");
  });

  test("a saved angle can be completed by another angle, with undo and redo", () => {
    const instance = engine();
    instance.addStroke(path([[0, 0], [200, 0], [200, 120]]));
    instance.compileWetStrokes();
    const originalId = instance.getNodes()[0].id;
    instance.addStroke(path([[204, 124], [-3, 124], [-3, 4]]));
    expect(instance.getNodes()).toHaveLength(1);
    expect(instance.getNodes()[0].id).toBe(originalId);
    expect(instance.getNodes()[0].primitive).toBe("rectangle");
    expect(instance.getWetStrokes()).toHaveLength(0);
    expect(instance.undo()).toBe("stroke");
    expect(instance.getNodes()[0].primitive).toBe("angle");
    expect(instance.getWetStrokes()).toHaveLength(0);
    instance.redo();
    expect(instance.getNodes()[0].primitive).toBe("rectangle");
    const loaded = engine();
    loaded.load(instance.serialize());
    expect(loaded.getNodes()[0].primitive).toBe("rectangle");
    expect(loaded.getNodes()[0].strokes[0].primitive).toBe("rectangle");
  });

  test("partial finishing strokes can close a saved U in several steps", () => {
    const instance = engine();
    instance.addStroke(path([[0, 0], [200, 0], [200, 120], [0, 120]]));
    instance.compileWetStrokes();
    instance.addStroke(path([[-3, 3], [-3, 65]]));
    expect(instance.getNodes()[0].primitive).toBe("open-rectangle");
    expect(instance.getWetStrokes()).toHaveLength(0);
    expect(instance.getNodes()[0].strokes[0].points.some((point) => point.x === 0 && point.y === 65)).toBe(true);
    instance.addStroke(path([[3, 62], [3, 118]]));
    expect(instance.getNodes()[0].primitive).toBe("rectangle");
    expect(instance.getNodes()).toHaveLength(1);
  });

  test("two saved sides can be joined by an angle and then closed", () => {
    const instance = engine();
    for (const stroke of [primitive("line", [[0, 0], [200, 0]]), primitive("line", [[200, 120], [0, 120]])]) {
      instance.document.addNode({
        id: stroke.id + "_node", kind: "line", primitive: "line", barrier: true,
        strokes: [stroke], bbox: stroke.bbox
      });
    }
    instance.addStroke(path([[204, 3], [204, 116]]));
    expect(instance.getNodes()).toHaveLength(1);
    expect(instance.getNodes()[0].primitive).toBe("open-rectangle");
    expect(instance.getWetStrokes()).toHaveLength(0);
    instance.addStroke(path([[-4, 3], [-4, 117]]));
    expect(instance.getNodes()[0].primitive).toBe("rectangle");
    instance.undo();
    instance.undo();
    expect(instance.getNodes()).toHaveLength(2);
    expect(instance.getNodes().every((node) => node.primitive === "line")).toBe(true);
  });

  test("saved-node references survive joining two figures", () => {
    const instance = engine();
    const a = primitive("line", [[0, 0], [200, 0]]);
    const b = primitive("line", [[200, 120], [0, 120]]);
    for (const [id, stroke] of [["a", a], ["b", b]]) instance.document.addNode({
      id, kind: "line", primitive: "line", barrier: true, strokes: [stroke], bbox: stroke.bbox
    });
    instance.document.addNode({ id: "reference", kind: "connector", strokes: [], bbox: a.bbox,
      fromNodeId: "a", toNodeId: "b", groupedNodeIds: ["a", "b"], enclosedNodeIds: ["b"] });
    instance.addStroke(path([[204, 3], [204, 116]]));
    const merged = instance.getNodes().find((node) => node.primitive === "open-rectangle");
    const reference = instance.getNodes().find((node) => node.id === "reference");
    expect(reference.fromNodeId).toBe(merged.id);
    expect(reference.toNodeId).toBe(merged.id);
    expect(reference.groupedNodeIds).toEqual([merged.id]);
    expect(reference.enclosedNodeIds).toEqual([merged.id]);
  });

  test("a partially finished saved rectangle remains finishable after reload", () => {
    const instance = engine();
    instance.addStroke(path([[0, 0], [200, 0], [200, 120], [0, 120]]));
    instance.compileWetStrokes();
    instance.addStroke(path([[3, 3], [3, 65]]));
    const loaded = engine();
    loaded.load(instance.serialize());
    loaded.addStroke(path([[-3, 62], [-3, 118]]));
    expect(loaded.getNodes()).toHaveLength(1);
    expect(loaded.getNodes()[0].primitive).toBe("rectangle");
    expect(loaded.getWetStrokes()).toHaveLength(0);
  });
});
