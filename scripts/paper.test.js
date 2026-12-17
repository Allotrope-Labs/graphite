const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke } = require("../engine/geometry");
const { magnetizeStroke, marginX } = require("../engine/paper");
const { BackgroundEngine } = require("../engine/background");
const path = require("path");

const makeEngine = (cellSize=16) => new GraphiteEngine({cellSize,paddingCells:1,smoothingCells:1,blockingMaxGapCells:4});
const ink = (x,y=60) => Array.from({length:41},(_,i)=>({x:x+Math.sin(i/40*Math.PI*2)*3,y:y+i/2,t:i*4,pressure:0.5}));
const rawLine = () => Array.from({length:81},(_,i)=>({x:2+i*3,y:34,t:i*4}));
const polyline = (vertices) => vertices.slice(1).flatMap((b,index) => {
  const a=vertices[index];
  return Array.from({length:24},(_,step)=>({x:a[0]+(b[0]-a[0])*step/23,y:a[1]+(b[1]-a[1])*step/23,t:(index*24+step)*4}));
});

describe("notebook paper", () => {
  test("fast diagonal flicks keep their exact first point through grid magnetism, preview, compile and reload", async () => {
    const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
    try {
      for (const cellSize of [16,28,32]) {
        const points=Array.from({length:41},(_,i)=>({x:cellSize*2+2+i*cellSize*.4*Math.cos(.9),
          y:cellSize*3+3+i*cellSize*.4*Math.sin(.9),t:i*2,pressure:.4}));
        const preview=makeEngine(cellSize),direct=makeEngine(cellSize),worker=makeEngine(cellSize);
        for(const engine of [preview,direct,worker]) {
          engine.setCanvas({mode:"a4-grid"});engine.addStroke(points,{id:"flick",createdAt:1000});
        }
        preview.preparePrimitiveStrokes();
        const expected=preview.getWetStrokes()[0].points;
        expect(expected[0].x).toBe(points[0].x);
        expect(expected[0].y).toBe(points[0].y);
        expect(expected[1].x-expected[0].x).toBeCloseTo(expected[1].y-expected[0].y,8);
        const snapped=preview.getWetStrokes()[0];
        expect(magnetizeStroke(snapped,preview.document.canvas)).toBe(snapped);
        preview.preparePrimitiveStrokes();expect(preview.getWetStrokes()[0].points).toEqual(expected);
        preview.compileWetStrokes();direct.compileWetStrokes();
        const result=await background.run("compile",worker.options,{wetStrokes:worker.getWetStrokes(),nodes:[],canvas:worker.document.canvas});
        worker.applyBackgroundResult(result,"compile");
        expect(direct.getContentStrokes()[0].points).toEqual(expected);
        expect(worker.getContentStrokes()[0].points).toEqual(expected);
        preview.undo();preview.redo();
        const loaded=makeEngine();loaded.load(preview.serialize());
        expect(loaded.getContentStrokes()[0].points).toEqual(expected);
        expect(loaded.getContentStrokes()[0].anchorStart).toBe(true);
        expect(magnetizeStroke(loaded.getContentStrokes()[0],loaded.document.canvas).points).toEqual(expected);
      }
    } finally {background.close();}
  });

  test("A4 uses a 640 px sheet and a 64 px margin independently of the VDB grid", () => {
    for (const size of [8,16,28,78,128]) {
      const engine=makeEngine(size);
      engine.setCanvas({mode:"a4-grid"});
      expect(engine.document.canvas).toMatchObject({widthPx:640,marginPx:64,cellSize:size});
      engine.addStroke(ink(565),{id:"body",preserveInk:true});
      engine.addStroke(ink(586),{id:"margin",preserveInk:true});
      engine.compileWetStrokes();
      const check=e=>{
        expect(e.document.canvas.widthPx).toBe(640);
        expect(marginX(e.document.canvas)).toBe(576);
        expect(e.getNodes().map(n=>n.paperRegion).sort()).toEqual(["body","margin"]);
      };
      check(engine);
      const profile=require("../engine/field-profile").documentFieldState(engine.document);
      engine.rebuildFields({...profile,cellSize:size===78?16:78});check(engine);
      engine.undo();check(engine);engine.redo();check(engine);
      const loaded=makeEngine();loaded.load(engine.serialize());check(loaded);
    }
  });

  test("legacy A4 dimensions are frozen at their original scale and legacy files without a mode stay free", () => {
    const engine=makeEngine(8);
    engine.load(JSON.stringify({canvas:{mode:"a4-grid",widthCells:40,cellSize:28,height:4500},nodes:[]}));
    const canvas=JSON.parse(engine.serialize()).canvas;
    expect(canvas).toEqual({mode:"a4-grid",widthPx:1120,marginPx:112,cellSize:28,height:4500});
    expect(marginX(canvas)).toBe(1008);
    const loaded=makeEngine(8); loaded.load(engine.serialize());
    expect(loaded.options.cellSize).toBe(28);
    expect(loaded.document.grid.cellSize).toBe(28);
    expect(loaded.document.canvas).toEqual(canvas);
    const legacy=makeEngine(); legacy.load(JSON.stringify({canvas:{height:2600,cellSize:28},strokes:[rawLine()]}));
    expect(legacy.document.canvas.mode).toBe("free-dots");
    expect(legacy.document.canvas.cellSize).toBe(legacy.document.grid.cellSize);
    expect(legacy.getWetStrokes()).toHaveLength(1);
    expect(legacy.setCanvas({mode:"a4-grid"})).toBe(false);
  });

  test("uninitialized files round-trip their paper scale while chosen empty sheets and legacy modes remain initialized", () => {
    for (const mode of ["a4-grid", "free-dots"]) {
      const engine = makeEngine();
      engine.setCanvas({mode, cellSize:28}, {initialized:false});
      const blank = engine.serialize(), loaded = makeEngine(8);
      expect(JSON.parse(blank).canvasModeStored).toBe(false);
      expect(loaded.load(blank).canvasModeStored).toBe(false);
      expect(loaded.document.canvas.mode).toBe(mode);
      expect(loaded.document.canvas.cellSize).toBe(28);
      expect(loaded.document.grid.cellSize).toBe(28);

      loaded.setCanvas({mode});
      expect(loaded.document.canvasModeStored).toBe(true);
      const reopened = makeEngine();
      expect(reopened.load(loaded.serialize()).canvasModeStored).toBe(true);
      expect(reopened.hasContent()).toBe(false);

      const legacy = JSON.parse(loaded.serialize()); delete legacy.canvasModeStored;
      expect(reopened.load(JSON.stringify(legacy)).canvasModeStored).toBe(true);
      expect(reopened.document.canvas.mode).toBe(mode);
    }
  });

  test("first ink and highlighting initialize either default sheet through Undo and reload while an empty scratch stays a no-op", () => {
    const scratch = polyline([[0,-18],[12,18],[24,-18],[36,18],[48,-18],[60,18],[72,-18],[84,18],[96,-18]]);
    for (const mode of ["a4-grid", "free-dots"]) for (const kind of ["stroke", "highlight"]) {
      const engine = new GraphiteEngine({cellSize:16,smoothingCells:0,scratchErase:true,symbols:{enabled:false}});
      engine.setCanvas({mode}, {initialized:false});
      const blank = engine.serialize();
      expect(engine.addStroke(scratch)).toMatchObject({gesture:"erase",changed:false});
      expect(engine.serialize()).toBe(blank);
      expect(engine.history.canUndo()).toBe(false);

      if (kind === "stroke") engine.addStroke(ink(100), {preserveInk:true});
      else engine.addHighlight(ink(100));
      expect(engine.document.canvasModeStored).toBe(true);
      expect(engine.undo()).toBe(kind);
      expect(engine.hasContent()).toBe(false);
      const reopened = makeEngine();
      expect(reopened.load(engine.serialize()).canvasModeStored).toBe(true);
      expect(reopened.document.canvas.mode).toBe(mode);
      expect(reopened.hasContent()).toBe(false);
      expect(engine.redo()).toBe(kind);
      expect(engine.hasContent()).toBe(true);
    }
  });

  test("source and bundled background work preserve canvas initialization through compile, Undo, Redo and reload", async () => {
    for (const filename of ["../engine/worker.js", "../engine-worker.js"]) {
      const engine = makeEngine(), background = new BackgroundEngine(path.resolve(__dirname, filename));
      try {
        engine.setCanvas({mode:"a4-grid"});
        engine.addStroke(ink(100), {id:"initialized-ink", preserveInk:true});
        const input = engine.document.captureState();
        for (const operation of ["primitive-preview", "preview", "compile"]) {
          const result = await background.run(operation, engine.options, input);
          expect(result.state.canvasModeStored).toBe(true);
          engine.applyBackgroundResult(result, operation === "compile" ? "compile" : "preview");
          expect(engine.document.canvasModeStored).toBe(true);
        }
        while (engine.history.canUndo()) engine.undo();
        expect(engine.hasContent()).toBe(false);
        expect(engine.document.canvasModeStored).toBe(true);
        while (engine.history.canRedo()) engine.redo();
        expect(engine.hasContent()).toBe(true);
        while (engine.history.canUndo()) engine.undo();
        const reopened = makeEngine();
        expect(reopened.load(engine.serialize()).canvasModeStored).toBe(true);
        expect(reopened.hasContent()).toBe(false);

        // A warm worker must not leak one document's lifetime metadata into the next.
        const blank = makeEngine(); blank.setCanvas({mode:"free-dots"}, {initialized:false});
        const result = await background.run("preview", blank.options, blank.document.captureState());
        expect(result.state.canvasModeStored).toBe(false);
        engine.applyBackgroundResult(result, "preview");
        expect(engine.document.canvasModeStored).toBe(true);
      } finally { background.close(); }
    }
  });

  test("fast main-text and margin strokes never merge, including later bakes and reload", () => {
    const engine=makeEngine(); engine.setCanvas({mode:"a4-grid"});
    engine.addStroke(ink(565),{createdAt:1000});
    engine.addStroke(ink(586),{createdAt:1100});
    engine.compileWetStrokes();
    expect(engine.getNodes()).toHaveLength(2);
    expect(new Set(engine.getNodes().map((node)=>node.paperRegion))).toEqual(new Set(["body","margin"]));
    engine.addStroke(ink(570,90),{createdAt:1200}); engine.compileWetStrokes();
    expect(engine.getNodes()).toHaveLength(2);
    engine.undo(); engine.redo();
    const loaded=makeEngine(); loaded.load(engine.serialize());
    expect(loaded.getNodes()).toHaveLength(2);
    const free=makeEngine(); free.addStroke(ink(565)); free.addStroke(ink(586)); free.compileWetStrokes();
    expect(free.getNodes()).toHaveLength(1);
  });

  test("magnetic paper preserves right angles and snaps only nearby grid coordinates", () => {
    const canvas={mode:"a4-grid",cellSize:28,widthPx:640,marginPx:64};
    const rectangle={...createStroke([[2,3],[282,3],[282,143],[2,143],[2,3]]),primitive:"rectangle",barrier:true};
    const snapped=magnetizeStroke(rectangle,canvas);
    expect(snapped.points.map(({x,y})=>[x,y])).toEqual([[0,0],[280,0],[280,140],[0,140],[0,0]]);
    expect(magnetizeStroke(snapped,canvas)).toBe(snapped);
    expect(magnetizeStroke(rectangle,{...canvas,mode:"free-dots"})).toBe(rectangle);
    const distant={...createStroke([[6.5,6.5],[286.5,6.5]]),primitive:"line"};
    expect(magnetizeStroke(distant,canvas)).toBe(distant);
    expect(magnetizeStroke({...rectangle,primitive:"arrow"},canvas).points).toBe(rectangle.points);
    for (const kind of ["angle","open-rectangle"]) {
      const corners=kind==="angle"?[[5,5],[325,5],[325,165]]:[[5,5],[325,5],[325,165],[5,165]];
      const result=magnetizeStroke({...createStroke(corners),primitive:kind},{...canvas,cellSize:32});
      expect(result.points.every((point)=>point.x%16===0&&point.y%16===0)).toBe(true);
    }
  });

  test("preview, direct compile, undo and reload keep the same magnetic line", () => {
    const preview=makeEngine(), direct=makeEngine();
    for (const engine of [preview,direct]) {engine.setCanvas({mode:"a4-grid"});engine.addStroke(rawLine(),{id:"line"});}
    preview.preparePrimitiveStrokes();
    const expected=preview.getWetStrokes()[0].points;
    expect(expected.map(({x,y})=>[x,y])).toEqual([[0,32],[240,32]]);
    for(let i=0;i<3;i+=1) preview.preparePrimitiveStrokes();
    expect(preview.getWetStrokes()[0].points).toEqual(expected);
    preview.compileWetStrokes(); direct.compileWetStrokes();
    expect(direct.getNodes()[0].strokes[0].points).toEqual(expected);
    preview.undo(); preview.redo();
    const loaded=makeEngine();loaded.load(preview.serialize());
    expect(loaded.getNodes()[0].strokes[0].points).toEqual(expected);
  });

  test("background processing uses document paper and keeps main text separate from margin notes", async () => {
    const background=new BackgroundEngine(path.resolve(__dirname,"../engine/worker.js"));
    try {
      const engine=makeEngine();engine.setCanvas({mode:"a4-grid"});
      engine.addStroke(ink(565));engine.addStroke(ink(586));engine.addStroke(rawLine());
      const result=await background.run("compile",engine.options,{wetStrokes:engine.getWetStrokes(),nodes:[],canvas:engine.document.canvas});
      engine.applyBackgroundResult(result,"compile");
      expect(engine.getNodes()).toHaveLength(3);
      expect(engine.getNodes().find((node)=>node.primitive==="line").strokes[0].points.map(({x,y})=>[x,y])).toEqual([[0,32],[240,32]]);
      expect(engine.getNodes().filter((node)=>node.paperRegion==="margin")).toHaveLength(1);
    } finally {background.close();}
  });

  test("malformed canvas metadata remains loadable and crossing ink retains its occupied cells", () => {
    const engine=makeEngine();engine.load('{"canvas":null,"nodes":[]}');
    expect(engine.document.canvas.mode).toBe("free-dots");
    engine.setCanvas({mode:"a4-grid"});
    const stroke=createStroke(ink(575));
    const node=engine.document.addNode({id:"crossing",kind:"text",strokes:[stroke],bbox:stroke.bbox});
    const cells=engine.document.grid.getOwnerCells(node.id);
    for(const key of require("../engine/geometry").rasterizeStroke(stroke.points,16)) expect(cells.has(key)).toBe(true);
  });

  test("paper leaves freehand ink, waves, ellipses and continuous arrows identical to free canvas", () => {
    const wave=require("./fixtures/contours").waves[0].map(([x,y],index)=>({x:x+2,y:y+102,t:index*4}));
    const ellipse=Array.from({length:101},(_,index)=>({x:200+80*Math.cos(index/100*Math.PI*2),y:200+50*Math.sin(index/100*Math.PI*2),t:index*4}));
    const arrow=polyline([[2,34],[202,34],[175,14],[202,34],[175,54]]);
    for (const [points,primitive] of [[ink(102),undefined],[wave,"wave"],[ellipse,"ellipse"],[arrow,"arrow"]]) {
      const paper=makeEngine(),free=makeEngine();paper.setCanvas({mode:"a4-grid"});
      for(const engine of [paper,free]) {
        engine.addStroke(points);engine.preparePrimitiveStrokes();
      }
      expect(paper.getWetStrokes()[0].primitive).toBe(primitive);
      expect(paper.getWetStrokes()[0].points).toEqual(free.getWetStrokes()[0].points);
      paper.compileWetStrokes();free.compileWetStrokes();
      expect(paper.getNodes()[0].strokes[0].points).toEqual(free.getNodes()[0].strokes[0].points);
    }
  });

  test("previewed magnetic shafts can become arrows and compiled notebook ink erases by partial contact and restores", () => {
    const engine=makeEngine();engine.setCanvas({mode:"a4-grid"});
    engine.addStroke(polyline([[2,34],[202,34]]),{createdAt:1000});engine.preparePrimitiveStrokes();
    engine.addStroke(polyline([[202,34],[176,16]]),{createdAt:1300});
    expect(engine.addStroke(polyline([[176,52],[202,34]]),{createdAt:1600}).primitive).toBe("arrow");
    expect(engine.getContentStrokes()[0].primitive).toBe("arrow");
    const eraser=makeEngine();eraser.setCanvas({mode:"a4-grid"});eraser.configure({scratchErase:true});
    eraser.addStroke(rawLine());eraser.preparePrimitiveStrokes();eraser.compileWetStrokes();
    const scratch=polyline([[0,14],[12,50],[24,14],[36,50],[48,14],[60,50],[72,14],[84,50],[96,14]]);
    expect(eraser.addStroke(scratch).gesture).toBe("erase");
    expect(eraser.getContentStrokes()).toHaveLength(0);
    eraser.undo();
    expect(eraser.getNodes()[0].strokes[0].points.map(({x,y})=>[x,y])).toEqual([[0,32],[240,32]]);
  });
});
