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

// Raw targets and explicitly marked drafts may be assembled. Final primitives
// remain independent anchors for a new stroke.
function rawTarget(stroke) {
  const { primitive, barrier, ...raw } = stroke;
  return raw;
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
  test("cached neighbour fits keep live sources, profile changes and the exact uncached snap result",()=>{
    const e=engine(),raw=createStroke(path([[200,2],[200,120]]),{id:'vertical'});
    const target=createStroke(path([[0,0],[200,0]]),{id:'horizontal'});
    const check=()=>{
      const options={...e.options,fitProfile:e.primitiveCache};
      const reference=snapPrimitiveStroke(raw,[{stroke:target}],e.options);
      expect(snapPrimitiveStroke(raw,[{stroke:target}],options)).toEqual(reference);
      return reference;
    };
    expect(check()?.stroke.primitive).toBe('angle');
    target.color='#123456';target.originIds=['original'];target.createdAt+=37;check();
    target.writingText=true;expect(check()).toBeNull();delete target.writingText;
    e.configure({recognizeLines:false});expect(check()).toBeNull();
    e.configure({recognizeLines:true,angleSnap:false});check();
    Object.assign(target,createStroke(path([[0,120],[0,0],[200,0]]),{id:'corner'}));check();check();
    Object.assign(target,createStroke(path([[0,0],[200,0]]),{id:'replaced'}));check();
  });
  test("successive extensions stay in one corner, including closure at the unsnapped pen lift", () => {
    for (const reverse of [false,true]) for (const save of [false,true]) {
      let instance = new GraphiteEngine({cellSize:16,lineMinVoxels:6,deferPrimitives:true,scratchErase:false});
      const sides = [ [[125,150],[125,315]], [[127,315],[276,310]], [[276,315],[342,320]],
        [[344,316],[398,322]], [[398,318],[398,267]], [[400,265],[284,264]] ];
      for (const [i,side] of sides.entries()) {
        instance.addStroke(path(reverse ? side.slice().reverse() : side), {id:`s${i}`,createdAt:1000+i*12000});
        instance.preparePrimitiveStrokes();
        if (save) {
          instance.compileWetStrokes();
          const loaded = new GraphiteEngine(instance.options); loaded.load(instance.serialize()); instance = loaded;
        }
        expect(instance.getContentStrokes()).toHaveLength(1);
        const current = instance.getContentStrokes()[0];
        expect(current.primitive).toBe(["line","angle","angle","angle","open-rectangle","rectangle"][i]);
        expect(current.originalStrokes.map(s=>s.id)).toEqual(sides.slice(0,i+1).map((_,j)=>`s${j}`));
        if(i>=3) {
          expect(current.bbox.minY).toBeCloseTo(150,5);
          expect(current.bbox.maxX).toBeCloseTo(398,0);
        }
      }
    }
  });

  test("extending either free arm aligns both ends and remains undoable in both drawing directions", () => {
    for (const x of [120,220]) for (const reverse of [false,true]) for(const rotate of [false,true]) {
      const instance = new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false});
      const transform = points => path(points.map(([a,b])=>rotate ? [b,a] : [a,b]));
      instance.addStroke(transform([[120,210],[120,390],[220,390],[220,210]]),{createdAt:1000});
      const extension = [[x,209],[x+3,136]];
      instance.addStroke(transform(reverse ? extension.reverse() : extension),{createdAt:3000});
      const [box] = instance.getContentStrokes();
      expect(instance.getContentStrokes()).toHaveLength(1);
      expect(box.primitive).toBe("open-rectangle");
      expect(box.points).toHaveLength(4);
      const axis = rotate ? "x" : "y";
      expect(box.points[0][axis]).toBeCloseTo(136,0);
      expect(box.points.at(-1)[axis]).toBe(box.points[0][axis]);
      instance.undo(); instance.undo();
      expect(instance.getContentStrokes()[0].points[0][axis]).toBe(210);
      instance.redo(); instance.redo();
      instance.addStroke(transform([[122,135],[150,136]]),{createdAt:6000});
      expect(instance.getContentStrokes().map(s=>s.primitive)).toEqual(["rectangle"]);
    }
  });
  test("Undo rejects only the fitted contact and preserves exact ink through preview and reload", () => {
    for (const stage of ["immediate", "preview", "compiled"]) {
      const instance = new GraphiteEngine({cellSize:16, deferPrimitives:true, scratchErase:false});
      const points = path([[220,200],[225,330],[410,327]]);
      instance.addStroke(points, {id:"corner", deferRecognition:stage === "preview"});
      if (stage === "preview") instance.preparePrimitiveStrokes();
      if (stage === "compiled") instance.compileWetStrokes();
      expect(instance.getContentStrokes()[0].primitive).toBe("angle");
      instance.undo();
      instance.preparePrimitiveStrokes();
      const loaded = new GraphiteEngine(instance.options); loaded.load(instance.serialize());
      loaded.preparePrimitiveStrokes(); loaded.compileWetStrokes();
      for (const current of [instance, loaded]) {
        expect(current.getContentStrokes()[0]).toMatchObject({preserveInk:true, points:createStroke(points).points});
        expect(current.getContentStrokes()[0].primitive).toBeUndefined();
      }
      instance.undo(); expect(instance.getContentStrokes()).toHaveLength(0);
      instance.redo(); expect(instance.getContentStrokes()[0].preserveInk).toBe(true);
      instance.redo(); expect(instance.getContentStrokes()[0].primitive).toBe("angle");
    }
  });
  test("two short sides assemble a corner immediately even below the standalone minimum", () => {
    for(const symbols of [{enabled:false},{enabled:true}])for(const deferPrimitives of [false,true]){
      const instance=new GraphiteEngine({cellSize:16,lineMinVoxels:12,symbols,deferPrimitives,scratchErase:false});
      const strokes=[path([[300,300],[364,301]]),path([[367,303],[367,355]])];
      for(const [i,points] of strokes.entries()){
        instance.addStroke(points,{createdAt:1000+i*500});
        if(i===0)expect(instance.getWetStrokes()[0].primitive).toBeUndefined();
        else expect(instance.getWetStrokes().map(s=>s.primitive)).toEqual(["angle"]);
        instance.preparePrimitiveStrokes({symbols:false});
      }
      instance.preparePrimitiveStrokes();instance.compileWetStrokes();
      expect(instance.getContentStrokes().map(s=>s.primitive)).toEqual(["angle"]);
    }
    const target=primitive("line",[[300,300],[500,300]]);
    const short=createStroke(path([[504,302],[504,340]]));
    const snapped=snapPrimitiveStroke(short,[{stroke:target}],{cellSize:16,lineMinVoxels:12});
    expect(snapped.stroke.primitive).toBe("line");
    expect(coordinates(snapped.stroke)[0]).toEqual([500,300]);
    expect(snapped.targets).toHaveLength(0);
  });

  test("short sides close rectangles on pen-up and undo/reload retain every assembly stage", () => {
    for(const mode of ["free-dots","a4-grid"])for(const symbols of [{enabled:false},{enabled:true}])for(const reverse of [false,true]){
      let instance=new GraphiteEngine({cellSize:16,lineMinVoxels:48,deferPrimitives:true,symbols,scratchErase:false,arrowGestures:false});
      instance.setCanvas({mode});
      const sides=[[[240,240],[304,240]],[[304,240],[304,288]],[[304,288],[240,288]],[[240,288],[240,240]]];
      const originals=[];
      for(const [i,side] of sides.entries()){
        const raw=path(reverse?side.slice().reverse():side);
        originals.push(createStroke(raw).points);
        instance.addStroke(raw,{id:`side-${i}`,createdAt:1000+i*700,startedAt:800+i*700});
        expect(instance.getWetStrokes()).toHaveLength(1);
        const stroke=instance.getWetStrokes()[0];
        expect(stroke.primitive).toBe([undefined,"angle","open-rectangle","rectangle"][i]);
        if(i===0)expect(stroke.points).toEqual(originals[0]);
        else expect(stroke.primitiveSources.map(s=>s.points)).toEqual(originals);
        if(i===1){
          const loaded=new GraphiteEngine(instance.options);loaded.load(instance.serialize());instance=loaded;
        }
      }
      expect(instance.undo()).toBe("stroke");
      expect(instance.getWetStrokes()[0].primitive).toBe("open-rectangle");
      expect(instance.getWetStrokes()[1]).toMatchObject({preserveInk:true,points:originals[3]});
      expect(instance.redo()).toBe("stroke");
      expect(instance.getWetStrokes()[0].primitive).toBe("rectangle");
    }
  });

  test("proximity or collinear short ink alone cannot create a standalone line", () => {
    for(const next of [[[367,302],[420,302]],[[367,325],[420,325]]]){
      const instance=new GraphiteEngine({cellSize:16,lineMinVoxels:12,deferPrimitives:true,scratchErase:false});
      const paths=[path([[300,300],[364,300]]),path(next)];
      for(const [i,points] of paths.entries())instance.addStroke(points,{createdAt:1000+i*500});
      expect(instance.getWetStrokes().every(s=>!s.primitive)).toBe(true);
      instance.preparePrimitiveStrokes();instance.compileWetStrokes();
      expect(instance.getContentStrokes().map(s=>s.points)).toEqual(paths.map(p=>createStroke(p).points));
    }
  });

  test("fitting a crossing glyph stroke cannot manufacture a short-side endpoint join", () => {
    const sample=require("./fixtures/glyphs").templates.find(s=>s.id==="not-equal");
    const instance=new GraphiteEngine({cellSize:sample.cellSize,lineMinVoxels:12,deferPrimitives:true,
      scratchErase:false,symbols:{enabled:true,packs:["math"]}});
    instance.setCanvas(sample.source.canvas);
    for(const source of sample.source.strokes)instance.addStroke(source.points,source);
    expect(instance.getWetStrokes()).toHaveLength(3);
    expect(instance.getWetStrokes().every(s=>!s.primitive)).toBe(true);
    instance.preparePrimitiveStrokes({symbols:false});instance.preparePrimitiveStrokes();instance.compileWetStrokes();
    expect(instance.getContentStrokes().map(s=>s.symbol?.value)).toEqual(["≠"]);
  });

  test("only standalone lines longer than 24 local voxels convert immediately", () => {
    for(const cellSize of [16,32])for(const min of [4,48])for(const cells of [12,24,24.1,28]){
      const instance=new GraphiteEngine({cellSize,lineMinVoxels:min,deferPrimitives:true,scratchErase:false});
      const points=path([[300,300],[300+cellSize*cells,300]]);
      const result=instance.addStroke(points);
      expect(result.primitive).toBe(cells>24?"line":undefined);
      if(cells<=24)expect(result.points).toEqual(createStroke(points).points);
      else expect(result.primitiveDraft).toBe(true);
    }
  });

  test("fast strokes below 24 voxels can still complete a corner instead of triggering a standalone flick", () => {
    const instance=new GraphiteEngine({cellSize:16,lineMinVoxels:12,deferPrimitives:true,scratchErase:false});
    for(const [i,side] of [[[300,300],[520,300]],[[520,300],[520,520]]].entries()){
      instance.addStroke(path(side).map(p=>({...p,t:p.t/10})),{createdAt:1000+i*200});
      expect(instance.getWetStrokes().map(s=>s.primitive)).toEqual(i===0?[undefined]:["angle"]);
    }
  });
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
    const target = rawTarget(primitive("line", [[0, 0], [200, 0]]));
    const result = snapPrimitiveStroke(createStroke(path([[205, 4], [205, 122]])), [{ stroke: target }], { cellSize: 16 });
    expect(result.stroke.primitive).toBe("angle");
    expect(coordinates(result.stroke)).toEqual([[0, 0], [200, 0], [200, 122]]);
    expect(result.targets).toHaveLength(1);
  });

  test("line continuation combines into one straight line", () => {
    const target = rawTarget(primitive("line", [[0, 0], [200, 0]]));
    const result = snapPrimitiveStroke(createStroke(path([[206, 3], [320, 3]])), [{ stroke: target }], {cellSize:16,lineMinVoxels:12});
    expect(result.stroke.primitive).toBe("line");
    expect(coordinates(result.stroke)).toEqual([[0, 0], [320, 0]]);
  });

  test("an angle's free ends only attract strokes going towards closure", () => {
    const target = rawTarget(angle());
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
      const target = rawTarget(openBox());
      const result = snapPrimitiveStroke(createStroke(path(vertices)), [{ stroke: target }]);
      expect(result.stroke.primitive).toBe("rectangle");
      expect(result.stroke.points).toHaveLength(5);
      expect(result.stroke.bbox).toEqual({ minX: 0, minY: 0, maxX: 200, maxY: 120 });
      expect(result.targets).toHaveLength(1);
    }
  });

  test("an undone side can be redrawn from either end after a pause and closed with a short gesture", () => {
    for (const reverse of [false,true]) for (const fromStart of [false,true]) {
      const instance = new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false});
      const draw = (v,t) => instance.addStroke(path(reverse ? v.slice().reverse() : v), {createdAt:t});
      draw([[100,200],[100,100],[250,100]],1000);
      draw([[250,100],[250,190]],1500);
      instance.undo(); instance.undo();
      const side = draw(fromStart ? [[103,203],[146,201]] : [[251,102],[254,135]],9000);
      expect(side.primitive).toBe("open-rectangle");
      const box = draw(fromStart ? [[254,198],[252,185]] : [[246,203],[219,199]],15000);
      expect(box.primitive).toBe("rectangle");
      expect(box.bbox).toEqual({minX:100,minY:100,maxX:250,maxY:200});
      expect(instance.getWetStrokes()).toHaveLength(1);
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
      const result = snapPrimitiveStroke(createStroke(points), [{ stroke: rawTarget(angle()) }]);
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
          const target = rawTarget(primitive("angle", transform([[0, 0], [200, 0], [200, 120]])));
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

describe("finalized figures in documents", () => {
  test("calibrated symbols leave four-stroke assembly available through both preview passes and undo/reload", () => {
    const { cleanSample } = require("../engine/symbol-templates");
    const symbols = { enabled: true, samples: [cleanSample({ symbol: "#", strokes: [
      [[0,0],[0,300]], [[100,0],[100,300]], [[0,100],[300,100]], [[0,200],[300,200]]
    ] })] };
    for (const mode of ["free-dots", "a4-grid"]) {
      let instance = new GraphiteEngine({ cellSize:16, lineMinVoxels:6, symbols, smoothingCells:0, blockingMaxGapCells:0 });
      instance.setCanvas({mode});
      const sides = [[[240,240],[440,240]], [[444,243],[444,360]], [[436,364],[240,364]], [[237,356],[237,244]]];
      for (const [index, side] of sides.entries()) {
        instance.addStroke(path(side), {id:`side-${index}`,createdAt:10000+index*1000,startedAt:9500+index*1000});
        instance.preparePrimitiveStrokes({symbols:false});
        instance.preparePrimitiveStrokes();
        expect(instance.getWetStrokes()).toHaveLength(1);
        expect(instance.getWetStrokes()[0].primitive).toBe(["line","angle","open-rectangle","rectangle"][index]);
        if (index === 1) {
          const loaded = new GraphiteEngine(instance.options); loaded.load(instance.serialize()); instance = loaded;
          expect(instance.getWetStrokes()[0].primitiveDraft).toBe(true);
          expect(instance.getWetStrokes()[0].primitiveSources).toHaveLength(2);
        }
      }
      expect(instance.undo()).toBe("stroke");
      expect(instance.getWetStrokes()[0].primitive).toBe("open-rectangle");
      expect(instance.redo()).toBe("stroke");
      expect(instance.getWetStrokes()[0].primitive).toBe("rectangle");
      instance.compileWetStrokes();
      expect(instance.getNodes()).toHaveLength(1);
      expect(instance.getNodes()[0].strokes[0].primitiveSources).toBeUndefined();
    }
  });

  test("an abandoned wet draft becomes an independent snap anchor after the assembly gap", () => {
    const instance = engine();
    instance.addStroke(path([[0,0],[200,0]]), {createdAt:1000});
    instance.preparePrimitiveStrokes();
    const original = instance.getWetStrokes()[0], points = original.points;
    instance.addStroke([{x:500,y:500}], {createdAt:3000,preserveInk:true});
    instance.addStroke(path([[204,3],[204,120]]), {createdAt:6500,startedAt:6000});
    expect(instance.getWetStrokes()).toHaveLength(3);
    expect(original.points).toBe(points);
    expect(original.primitive).toBe("line");
    expect(coordinates(instance.getWetStrokes()[2])[0]).toEqual([200,0]);
  });

  test("preview keeps line, angle and U drafts open until the fourth side closes the rectangle", () => {
    const instance = engine();
    instance.addStroke(path([[0, 0], [200, 0]]));
    instance.preparePrimitiveStrokes();
    expect(instance.getWetStrokes()[0].primitiveDraft).toBe(true);
    instance.addStroke(path([[204, 3], [204, 120]]));
    expect(instance.getWetStrokes()).toHaveLength(1);
    expect(instance.getWetStrokes()[0].primitive).toBe("angle");
    instance.addStroke(path([[196, 124], [0, 124]]));
    instance.preparePrimitiveStrokes();
    expect(instance.getWetStrokes()[0].primitive).toBe("open-rectangle");
    instance.addStroke(path([[-3, 116], [-3, 4]]));
    expect(instance.getWetStrokes()).toHaveLength(1);
    expect(instance.getWetStrokes()[0].primitive).toBe("rectangle");
    expect(instance.getWetStrokes()[0].primitiveDraft).not.toBe(true);
    instance.compileWetStrokes();
    expect(instance.getNodes().map(node => node.primitive)).toEqual(["rectangle"]);
  });

  test("a saved angle stays final across adjacent input, undo, redo and reload", () => {
    const instance = engine();
    instance.addStroke(path([[0, 0], [200, 0], [200, 120]]));
    instance.compileWetStrokes();
    const originalId = instance.getNodes()[0].id;
    instance.addStroke(path([[204, 124], [-3, 124], [-3, 4]]));
    expect(instance.getNodes()).toHaveLength(1);
    expect(instance.getNodes()[0].id).toBe(originalId);
    expect(instance.getNodes()[0].primitive).toBe("angle");
    expect(instance.getWetStrokes()).toHaveLength(1);
    expect(instance.undo()).toBe("stroke");
    expect(instance.getNodes()[0].primitive).toBe("angle");
    expect(instance.getWetStrokes()[0].preserveInk).toBe(true);
    instance.undo();
    expect(instance.getWetStrokes()).toHaveLength(0);
    instance.redo();
    instance.redo();
    expect(instance.getNodes()[0].primitive).toBe("angle");
    const loaded = engine();
    loaded.load(instance.serialize());
    expect(loaded.getNodes()[0].primitive).toBe("angle");
    expect(loaded.getNodes()[0].strokes[0].primitive).toBe("angle");
  });

  test("finishing strokes cannot consume a saved U", () => {
    const instance = engine();
    instance.addStroke(path([[0, 0], [200, 0], [200, 120], [0, 120]]));
    instance.compileWetStrokes();
    instance.addStroke(path([[-3, 3], [-3, 65]]));
    expect(instance.getNodes()[0].primitive).toBe("open-rectangle");
    expect(instance.getWetStrokes()).toHaveLength(1);
    expect(instance.getNodes()[0].strokes[0].points.some((point) => point.x === 0 && point.y === 65)).toBe(false);
    instance.addStroke(path([[3, 62], [3, 118]]));
    expect(instance.getNodes()[0].primitive).toBe("open-rectangle");
    expect(instance.getNodes()).toHaveLength(1);
  });

  test("two saved sides cannot be joined or consumed by a later stroke", () => {
    const instance = engine();
    for (const stroke of [primitive("line", [[0, 0], [200, 0]]), primitive("line", [[200, 120], [0, 120]])]) {
      instance.document.addNode({
        id: stroke.id + "_node", kind: "line", primitive: "line", barrier: true,
        strokes: [stroke], bbox: stroke.bbox
      });
    }
    instance.addStroke(path([[204, 3], [204, 116]]));
    expect(instance.getNodes()).toHaveLength(2);
    expect(instance.getNodes().every(node => node.primitive === "line")).toBe(true);
    expect(instance.getWetStrokes()).toHaveLength(1);
    instance.addStroke(path([[-4, 3], [-4, 117]]));
    expect(instance.getNodes()[0].primitive).toBe("line");
    instance.undo();
    instance.undo();
    expect(instance.getNodes()).toHaveLength(2);
    expect(instance.getNodes().every((node) => node.primitive === "line")).toBe(true);
  });

  test("saved-node references remain attached to their independent figures", () => {
    const instance = engine();
    const a = primitive("line", [[0, 0], [200, 0]]);
    const b = primitive("line", [[200, 120], [0, 120]]);
    for (const [id, stroke] of [["a", a], ["b", b]]) instance.document.addNode({
      id, kind: "line", primitive: "line", barrier: true, strokes: [stroke], bbox: stroke.bbox
    });
    instance.document.addNode({ id: "reference", kind: "connector", strokes: [], bbox: a.bbox,
      fromNodeId: "a", toNodeId: "b", groupedNodeIds: ["a", "b"], enclosedNodeIds: ["b"] });
    instance.addStroke(path([[204, 3], [204, 116]]));
    const reference = instance.getNodes().find((node) => node.id === "reference");
    expect(reference.fromNodeId).toBe("a");
    expect(reference.toNodeId).toBe("b");
    expect(reference.groupedNodeIds).toEqual(["a", "b"]);
    expect(reference.enclosedNodeIds).toEqual(["b"]);
  });

  test("a saved open rectangle remains final after reload", () => {
    const instance = engine();
    instance.addStroke(path([[0, 0], [200, 0], [200, 120], [0, 120]]));
    instance.compileWetStrokes();
    instance.addStroke(path([[3, 3], [3, 65]]));
    const loaded = engine();
    loaded.load(instance.serialize());
    loaded.addStroke(path([[-3, 62], [-3, 118]]));
    expect(loaded.getNodes()).toHaveLength(1);
    expect(loaded.getNodes()[0].primitive).toBe("open-rectangle");
    expect(loaded.getWetStrokes().length).toBeGreaterThan(0);
  });
});
