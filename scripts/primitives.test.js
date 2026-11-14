const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { GraphiteDocument } = require("../engine/document");
const { createStroke } = require("../engine/geometry");
const {
  detectEllipse,
  detectShape,
  ellipseContainsStroke,
  ellipseStrokeCoverage,
  ellipseVdbCoverage,
  expandEllipseToStrokes,
  extractPrimitives
} = require("../engine/primitives");

function ellipsePoints(rx = 100, ry = rx, options = {}) {
  const { rotation = 0, count = 160, start = 0, turns = 1, noise = 0, uneven = false } = options;
  return Array.from({ length: count + 1 }, (_, index) => {
    const fraction = uneven ? (index / count) ** 2 : index / count;
    const angle = start + fraction * Math.PI * 2 * turns;
    const wobble = 1 + noise * Math.sin(angle * 7);
    const x = rx * Math.cos(angle) * wobble;
    const y = ry * Math.sin(angle) * wobble;
    return {
      x: x * Math.cos(rotation) - y * Math.sin(rotation),
      y: x * Math.sin(rotation) + y * Math.cos(rotation),
      t: index * 8
    };
  });
}

function pathPoints(vertices, steps = 30) {
  const points = [];
  for (let side = 1; side < vertices.length; side += 1) {
    for (let index = 0; index < steps; index += 1) {
      const fraction = index / steps;
      points.push({
        x: vertices[side - 1][0] + (vertices[side][0] - vertices[side - 1][0]) * fraction,
        y: vertices[side - 1][1] + (vertices[side][1] - vertices[side - 1][1]) * fraction,
        t: points.length * 8
      });
    }
  }
  const last = vertices[vertices.length - 1];
  points.push({ x: last[0], y: last[1], t: points.length * 8 });
  return points;
}

const circle = { cx: 0, cy: 0, rx: 100, ry: 100, rotation: 0 };
const line = (a, b) => createStroke([{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }]);

describe("shape recognition", () => {
  test("circles and ellipses keep their form across VDB resolutions and pen speeds", () => {
    for (const cellSize of [8, 16, 32, 48]) {
      for (const rx of [100, 160, 260]) {
        for (const start of [0, 0.4, Math.PI / 2]) {
          const stroke = createStroke(ellipsePoints(rx, 100, { start, noise: 0.025, uneven: true }));
          expect(detectShape(stroke, { cellSize })).toBeNull();
          expect(detectEllipse(stroke, { cellSize })?.kind).toBe("ellipse");
          expect(extractPrimitives([stroke], { cellSize }).shapes[0]?.shape.kind).toBe("ellipse");
        }
      }
    }
  });

  test("rotated elongated ellipses have accurate radii and center", () => {
    const stroke = createStroke(ellipsePoints(320, 80, { rotation: 0.7, uneven: true }));
    const result = detectEllipse(stroke);
    expect(result).not.toBeNull();
    expect(result.ellipse.rx).toBeCloseTo(320, 0);
    expect(result.ellipse.ry).toBeCloseTo(80, 0);
    expect(Math.hypot(result.ellipse.cx, result.ellipse.cy)).toBeLessThan(0.5);
  });

  test("small circles are not simplified into squares", () => {
    for (const radius of [18, 25, 40]) {
      const stroke = createStroke(ellipsePoints(radius));
      expect(detectShape(stroke, { cellSize: 8 })).toBeNull();
      expect(detectEllipse(stroke, { cellSize: 8 })?.kind).toBe("ellipse");
    }
  });

  test("noisy and sparsely sampled ellipses are not mistaken for rough rectangles", () => {
    for (const rx of [80, 160, 280]) {
      for (const rotation of [0, 0.3, 0.7]) {
        for (const count of [24, 80, 160]) {
          for (const turns of [0.96, 1, 1.06]) {
            const stroke = createStroke(ellipsePoints(rx, 80, { rotation, count, turns, noise: 0.035 }));
            expect(detectShape(stroke, { cellSize: 16 })).toBeNull();
          }
        }
      }
    }
  });

  test("rectangles are checked against their original sides, even when started mid-side", () => {
    for (const width of [100, 200, 400]) {
      for (const vertices of [
        [[0, 0], [width, 0], [width, 100], [0, 100], [0, 0]],
        [[width / 2, 0], [width, 0], [width, 100], [0, 100], [0, 0], [width / 2, 0]]
      ]) {
        const stroke = createStroke(pathPoints(vertices));
        expect(detectShape(stroke)?.kind).toBe("rectangle");
        for (const ellipseSensitivity of [0.5, 1, 2]) {
          expect(detectEllipse(stroke, { ellipseSensitivity })).toBeNull();
        }
      }
    }
  });

  test("dwelling at a corner does not bias recognition", () => {
    const points = pathPoints([[0, 0], [200, 0], [200, 120], [0, 120], [0, 0]]);
    points.splice(30, 0, ...Array.from({ length: 100 }, () => ({ ...points[30] })));
    expect(detectShape(createStroke(points))?.kind).toBe("rectangle");
    expect(detectEllipse(createStroke(points))).toBeNull();
  });

  test("hand-drawn rectangles tolerate minor jitter without turning into ellipses", () => {
    const points = pathPoints([[0, 0], [220, 0], [220, 140], [0, 140], [0, 0]]);
    const noisy = points.map((point, index) => ({
      ...point,
      x: point.x + Math.sin(index * 1.7) * 2,
      y: point.y + Math.sin(index * 0.9) * 2
    }));
    expect(detectShape(createStroke(noisy))?.kind).toBe("rectangle");
    expect(detectEllipse(createStroke(noisy), { ellipseSensitivity: 2 })).toBeNull();
  });

  test("slightly tilted rectangles keep their straight sides", () => {
    const angle = Math.PI / 15;
    const points = pathPoints([[100, 0], [200, 0], [200, 120], [0, 120], [0, 0], [100, 0]])
      .map((point) => ({
        ...point,
        x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
        y: point.x * Math.sin(angle) + point.y * Math.cos(angle)
      }));
    expect(detectShape(createStroke(points))?.kind).toBe("rectangle");
    expect(detectEllipse(createStroke(points), { ellipseSensitivity: 2 })).toBeNull();
  });

  test("rectangles tolerate an unfinished last side, seam overlap and bowed edges", () => {
    for (const vertices of [
      [[0, 0], [220, 0], [220, 140], [0, 140], [0, 22]],
      [[0, 0], [220, 0], [220, 140], [0, 140], [0, 0], [32, 0]],
      [[100, 0], [220, 0], [220, 140], [0, 140], [0, 0], [125, 0]]
    ]) {
      const points = pathPoints(vertices).map((point, index) => ({
        ...point, x: point.x + Math.sin(index * 0.15) * 4,
        y: point.y + Math.sin(index * 0.23) * 3
      }));
      expect(detectShape(createStroke(points))?.kind).toBe("rectangle");
      expect(detectEllipse(createStroke(points), { ellipseSensitivity: 2 })).toBeNull();
    }
  });

  test("rough rectangles with skewed sides and a seam tail remain rectangles", () => {
    for (const vertices of [
      [[0, 0], [215, 6], [222, 145], [-4, 137], [2, 18]],
      [[0, 0], [215, 6], [222, 145], [-4, 137], [2, -3], [28, 4]],
      [[0, 0], [140, 5], [148, 145], [4, 138], [-4, -5], [18, 6]]
    ]) {
      const stroke = createStroke(pathPoints(vertices));
      expect(detectShape(stroke)?.kind).toBe("rectangle");
      expect(detectEllipse(stroke, { ellipseSensitivity: 2 })).toBeNull();
    }
  });

  test("uneven corners and small closing gaps still produce rectangles", () => {
    const examples = Array.from({length:13}, (_,i) => {
      const w=72+7*i, h=60+13*(i%5), e=i%4;
      const outline=[[0,0],[w,1+e],[w-e,h],[1,h+e],[0,e]];
      return i%2 ? outline.reverse() : outline;
    });
    for (const vertices of examples) {
      const stroke = createStroke(pathPoints(vertices));
      expect(detectShape(stroke, { cellSize: 16 })?.kind).toBe("rectangle");
      expect(detectEllipse(stroke, { cellSize: 16, ellipseSensitivity: 2 })).toBeNull();
    }
  });

  test("recognition remains stable at large canvas coordinates and in reverse direction", () => {
    const points = ellipsePoints(160, 80, { rotation: 0.3, noise: 0.02 }).reverse()
      .map((point, index) => ({ ...point, x: point.x + 1e7, y: point.y + 1e7, t: index * 4 }));
    const ellipse = detectEllipse(createStroke(points))?.ellipse;
    expect(ellipse).toBeDefined();
    expect(Math.abs(ellipse.cx - 1e7)).toBeLessThan(1);
    expect(Math.abs(ellipse.cy - 1e7)).toBeLessThan(1);
  });

  test("open corners and rectangles remain supported", () => {
    expect(detectShape(createStroke(pathPoints([[0, 0], [200, 0], [200, 120]])))?.kind).toBe("angle");
    expect(detectShape(createStroke(pathPoints([[0, 0], [200, 0], [200, 120], [0, 120]])))?.kind).toBe("open-rectangle");
  });

  test("arcs, repeated loops and angular closed shapes are not ellipses", () => {
    const hexagon = Array.from({ length: 7 }, (_, index) => [
      120 * Math.cos(index * Math.PI / 3), 120 * Math.sin(index * Math.PI / 3)
    ]);
    for (const points of [
      ellipsePoints(100, 100, { turns: 0.75 }),
      ellipsePoints(100, 100, { turns: 2 }),
      pathPoints([[0, -120], [120, 100], [-120, 100], [0, -120]]),
      pathPoints([[0, -120], [120, 0], [0, 120], [-120, 0], [0, -120]]),
      pathPoints(hexagon)
    ]) {
      expect(detectEllipse(createStroke(points), { ellipseSensitivity: 2 })).toBeNull();
    }
  });
});

describe("stroke-based ellipse expansion", () => {
  test("crossing segments are measured by length, independent of point density", () => {
    expect(ellipseStrokeCoverage(circle, line([-200, 0], [200, 0]))).toBeCloseTo(0.5, 6);
    expect(ellipseStrokeCoverage(circle, line([-10, 0], [105, 0]))).toBeGreaterThan(0.95);
  });

  test("expands just beyond a selected stroke, with fixed pixel clearance", () => {
    const stroke = line([-20, 0], [105, 0]);
    const result = expandEllipseToStrokes(circle, [stroke]);
    expect(result.ellipse.rx).toBeCloseTo(108, 6);
    expect(ellipseContainsStroke(result.ellipse, stroke)).toBe(true);
  });

  test("rotated ellipses clear every segment of the enclosed ink", () => {
    const ellipse = { cx: 500, cy: 600, rx: 200, ry: 80, rotation: 0.6 };
    const points = [[-0.3, 0], [0.6, 0.1], [1.04, 0.05]].map(([x, y]) => ({
      x: ellipse.cx + x * ellipse.rx * Math.cos(ellipse.rotation) - y * ellipse.ry * Math.sin(ellipse.rotation),
      y: ellipse.cy + x * ellipse.rx * Math.sin(ellipse.rotation) + y * ellipse.ry * Math.cos(ellipse.rotation)
    }));
    const stroke = createStroke(points);
    const expanded = expandEllipseToStrokes(ellipse, [stroke]);
    expect(expanded.ellipse.rx).toBeGreaterThan(ellipse.rx);
    expect(expanded.ellipse.rx).toBeLessThan(220);
    expect(ellipseContainsStroke(expanded.ellipse, stroke)).toBe(true);
    expect(ellipseStrokeCoverage(expanded.ellipse, stroke)).toBeCloseTo(1, 6);
  });

  test("outside neighbours and crossing connectors cannot inflate a loop", () => {
    const distant = line([101, 0], [1500, 0]);
    const crossing = line([-1500, 0], [1500, 0]);
    const barrier = { ...line([-1500, 0], [1500, 0]), primitive: "line", barrier: true };
    expect(expandEllipseToStrokes(circle, [distant, crossing, barrier]).ellipse).toEqual(circle);
    const tail = line([-90, 0], [400, 0]);
    const group = { strokes: [tail], vdb: { cellSize: 10, cells: [[0, 0]] } };
    expect(expandEllipseToStrokes(circle, [tail], { groups: [group] }).ellipse).toEqual(circle);
  });

  test("a recognized shape can itself be circled", () => {
    const shape = { ...line([-20, 0], [105, 0]), primitive: "line", barrier: true };
    expect(expandEllipseToStrokes(circle, [shape]).ellipse.rx).toBeCloseTo(108, 6);
  });

  test("VDB coverage includes partial cells and honors the 70% threshold", () => {
    const vdb = { cellSize: 20, cells: [] };
    for (let x = -5; x < 5; x += 1) {
      for (let y = -5; y < 5; y += 1) vdb.cells.push([x, y]);
    }
    expect(ellipseVdbCoverage(circle, vdb)).toBeCloseTo(Math.PI / 4, 2);
    const stroke = line([90, 0], [120, 0]);
    const group = { strokes: [stroke], vdb };
    const expanded = expandEllipseToStrokes(circle, [stroke], { groups: [group] });
    expect(expanded.ellipse.rx).toBeCloseTo(123, 6);
    const smaller = { ...circle, rx: 90, ry: 90 };
    expect(ellipseVdbCoverage(smaller, vdb)).toBeLessThan(0.7);
    expect(expandEllipseToStrokes(smaller, [stroke], { groups: [group] }).ellipse).toEqual(smaller);
  });

  test("VDB selection at exactly 70% expands to ink, not to cell edges", () => {
    const local = line([10, 0], [20, 0]);
    const crossed = line([98, 0], [110, 0]);
    const vdb = { cellSize: 10, cells: Array.from({ length: 10 }, (_, index) => [index < 7 ? index : index + 20, 0]) };
    expect(ellipseVdbCoverage(circle, vdb)).toBe(0.7);
    const group = { strokes: [local, crossed], vdb };
    expect(expandEllipseToStrokes(circle, group.strokes, { groups: [group] }).ellipse.rx).toBeCloseTo(113, 6);
    group.vdb = { ...vdb, cells: vdb.cells.concat([[35, 0]]) };
    expect(expandEllipseToStrokes(circle, group.strokes, { groups: [group] }).ellipse).toEqual(circle);
  });

  test("selects a local object inside a large VDB without enclosing the whole node", () => {
    const local = line([-10, 0], [105, 0]);
    const remote = line([130, 0], [600, 0]);
    const group = { strokes: [local, remote], vdb: { cellSize: 100, cells: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [5, 0]] } };
    const expanded = expandEllipseToStrokes(circle, [local, remote], { groups: [group] });
    expect(expanded.ellipse.rx).toBeCloseTo(108, 6);
    expect(ellipseContainsStroke(expanded.ellipse, remote)).toBe(false);
  });
});

describe("preview and compilation", () => {
  function makeEngine() {
    return new GraphiteEngine({ cellSize: 16, smoothingCells: 0, blockingMaxGapCells: 0 });
  }

  test("preview and compile preserve the same shape and never chain-expand", () => {
    const engine = makeEngine();
    engine.addStroke(line([-20, 0], [108, 0]).points);
    const outside = line([110, 0], [118, 0]);
    engine.document.addNode({ id: "outside", kind: "text", strokes: [outside], bbox: outside.bbox });
    engine.addStroke(ellipsePoints());
    engine.preparePrimitiveStrokes();
    const preview = engine.getWetStrokes().find((stroke) => stroke.primitive === "ellipse");
    expect(preview).toBeDefined();
    const before = { ...preview.ellipse };
    expect(before.rx).toBeGreaterThan(110);
    expect(before.rx).toBeLessThan(112);
    for (let pass = 0; pass < 4; pass += 1) engine.preparePrimitiveStrokes();
    expect(preview.ellipse).toEqual(before);
    const record = engine.compileWetStrokes();
    expect(record.nodes.find((node) => node.primitive === "ellipse").ellipse).toEqual(before);
    expect(record.nodes.filter((node) => node.kind === "shape")).toHaveLength(1);
    expect(engine.undo()).toBe("compile");
    engine.compileWetStrokes();
    expect(engine.getNodes().find((node) => node.primitive === "ellipse").ellipse).toEqual(before);
  });

  test("direct compilation and preview use the same recognition and expansion", () => {
    const raw = [line([-20, 0], [108, 0]).points, ellipsePoints()];
    const previewed = makeEngine();
    const direct = makeEngine();
    for (const points of raw) {
      previewed.addStroke(points);
      direct.addStroke(points);
    }
    previewed.preparePrimitiveStrokes();
    previewed.compileWetStrokes();
    direct.compileWetStrokes();
    expect(previewed.getNodes().find((node) => node.primitive === "ellipse").ellipse)
      .toEqual(direct.getNodes().find((node) => node.primitive === "ellipse").ellipse);
  });

  test("saved nodes retain outside VDB and allow circling one of their objects", () => {
    const engine = makeEngine();
    const local = line([-10, 0], [108, 0]);
    const remote = line([140, 0], [280, 0]);
    engine.document.addNode({ id: "content", kind: "text", strokes: [local, remote], bbox: { minX: -10, minY: 0, maxX: 280, maxY: 0 } });
    engine.addStroke(ellipsePoints());
    engine.preparePrimitiveStrokes();
    engine.compileWetStrokes();
    const ellipse = engine.getNodes().find((node) => node.primitive === "ellipse").ellipse;
    expect(ellipse.rx).toBeGreaterThan(110);
    expect(ellipse.rx).toBeLessThan(112);
    expect(engine.getNodes().find((node) => node.id === "content").vdb.cells.some(([x]) => x >= 15)).toBe(true);
  });

  test("70% of an actual saved VDB selects its ink without expanding to voxel corners", () => {
    const engine = new GraphiteEngine({ cellSize: 10, smoothingCells: 0, blockingMaxGapCells: 0 });
    const strokes = Array.from({ length: 19 }, (_, index) => line([-90, -90 + index * 10], [90, -90 + index * 10]));
    engine.document.addNode({ id: "filled", kind: "drawing", strokes, bbox: { minX: -90, minY: -90, maxX: 90, maxY: 90 } });
    const groups = engine.document.getEllipseContentGroups();
    expect(ellipseVdbCoverage(circle, groups[0].vdb)).toBeGreaterThan(0.7);
    engine.addStroke(ellipsePoints());
    engine.preparePrimitiveStrokes();
    const ellipse = engine.getWetStrokes().find((stroke) => stroke.primitive === "ellipse").ellipse;
    expect(ellipse.rx).toBeGreaterThan(129);
    expect(ellipse.rx).toBeLessThan(132);
    expect(strokes.every((stroke) => ellipseContainsStroke(ellipse, stroke))).toBe(true);
  });

  test("saved wet previews retain their original selection ellipse after reload", () => {
    const engine = makeEngine();
    engine.addStroke(line([-20, 0], [108, 0]).points);
    engine.addStroke(ellipsePoints());
    engine.preparePrimitiveStrokes();
    const before = engine.getWetStrokes().find((stroke) => stroke.primitive === "ellipse");
    const loaded = makeEngine();
    loaded.load(engine.serialize());
    const after = loaded.getWetStrokes().find((stroke) => stroke.primitive === "ellipse");
    expect(after.ellipseBase).toEqual(before.ellipseBase);
    loaded.preparePrimitiveStrokes();
    expect(after.ellipse).toEqual(before.ellipse);
  });

  test("partly circled VDB does not lose the outside object's occupied cells", () => {
    const document = new GraphiteDocument({ cellSize: 10, smoothingCells: 0, blockingMaxGapCells: 0 });
    const local = line([-20, 0], [20, 0]);
    const remote = line([150, 0], [180, 0]);
    const node = { id: "content", kind: "text", strokes: [local, remote] };
    document.nodes = [node, { id: "ellipse", kind: "shape", primitive: "ellipse", barrier: true, ellipse: circle, strokes: [] }];
    const cells = document.computeNodeCells(node);
    expect(cells.has("15,0")).toBe(true);
    expect(cells.has("18,0")).toBe(true);
  });
});
