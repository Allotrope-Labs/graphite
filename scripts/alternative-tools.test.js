const { describe, test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { createStroke, bboxOfStrokes } = require("../engine/geometry");
const { packState, unpackState } = require("../engine/background-state");
const { waveTargets } = require("../src/alternative-targets");
const { createAlternativeActionRegistry } = require("../src/alternative-actions");
const { ALTERNATIVE_TOOL_GROUP, TEST_TEXT_COLOR, runAlternativeTool } = require("../src/alternative-tools");

const ink = (id, vertices) => createStroke(vertices.map(([x,y,move]) => ({x,y,...(move ? {move:true} : {})})), {id,createdAt:1000});
function wave() {
  const shape = ink("wave",Array.from({length:101},(_,i) => [i,100+5*Math.sin(i*Math.PI/10)]));
  shape.primitive = "wave";
  return shape;
}

describe("alternative tool group", () => {
  test("empty rectangle action creates one card, cancels stale work and routes existing cards to their persistent menu", () => {
    const engine=new GraphiteEngine({symbols:{enabled:false}}),shape=ink("frame",[[0,0],[200,0],[200,100],[0,100],[0,0]]);
    shape.primitive="rectangle";engine.document.addWetStroke(shape);
    const registry=createAlternativeActionRegistry(),menu=registry.resolve(shape,{strokes:[shape]}),slot=menu.slots[0],tool=registry.toolFor(slot);
    const calls=[],view={engine,cancelPreviewWork:()=>calls.push("cancel"),renderAll:()=>calls.push("render"),markDirty:()=>calls.push("dirty"),saveNow:()=>calls.push("save"),flashcards:{appear:()=>calls.push("appear"),openMenu:id=>calls.push(id)}};
    const card=runAlternativeTool(tool,{engine,view,stroke:shape,slot});
    expect(card.ownerStrokeIds).toEqual([shape.id]);expect(calls).toEqual(["cancel","appear","render","dirty","save"]);
    expect(engine.history.undoCount).toBe(1);expect(engine.getContentStrokes()).toEqual([shape]);
    calls.length=0;expect(tool.labelFor({view,stroke:shape})).toBe("Меню флеш-карточки");
    expect(runAlternativeTool(tool,{engine,view,stroke:shape,slot})).toBe(false);expect(calls).toEqual([card.id]);expect(engine.history.undoCount).toBe(1);
  });
  test("the wave orders quick highlight, color and width in its three slots", () => {
    const registry=createAlternativeActionRegistry(),shape=wave(),stroke=ink("text",[[40,70],[40,80]]);
    const menu=registry.resolve(shape,{strokes:[shape,stroke],cellSize:16});
    expect(menu.id).toBe("wave");expect(menu.slots.map(slot=>slot.toolId)).toEqual(["quick-highlight","text-color","stroke-width"]);
    expect(registry.toolFor(menu.slots[0]).group).toBe(ALTERNATIVE_TOOL_GROUP);
    expect(registry.menus.get("primitive").slots.every(slot=>slot.toolId===null)).toBe(true);
    expect(require("../src/pie-menu").PIE_SECTORS.some(sector=>["quick-highlight","text-color"].includes(sector.toolId))).toBe(false);
  });

  test("quick highlight changes connected wet and compiled ink atomically and preserves unselected group members", () => {
    const engine=new GraphiteEngine({cellSize:16,smoothingCells:0,blockingMaxGapCells:0,symbols:{enabled:false}});
    const first=ink("first",[[40,80],[40,20]]),crossing=ink("crossing",[[35,25],[160,25]]),outside=ink("outside",[[200,25],[220,30]]);
    for(const stroke of [first,crossing,outside])stroke.preserveInk=true;
    engine.document.addWetStroke(first);
    engine.document.addNode({id:"compiled",kind:"text",strokes:[crossing,outside],bbox:bboxOfStrokes([crossing,outside])});
    const ids=[first.id,crossing.id,outside.id];
    engine.setStrokeColor(ids,"#123456");engine.widths.set(ids,30);
    const colorGroup=engine.colors.all[0].id,widthGroup=engine.widths.all[0].id,points=first.points;
    const shape=wave();engine.document.addWetStroke(shape);
    const count=engine.history.undoCount,registry=createAlternativeActionRegistry(),slot=registry.menus.get("wave").slots[0];
    expect(runAlternativeTool(registry.toolFor(slot),{engine,stroke:shape,slot})).toBe(true);
    for(const stroke of [first,crossing]) {
      expect(stroke.color).toEqual({kind:"theme",role:"red"});expect(engine.widths.width(stroke)).toBe(3.5);
    }
    expect(first.points).toBe(points);expect(outside.color).toBe("#123456");expect(engine.widths.increase(outside)).toBe(30);
    expect(engine.colors.all.find(group=>group.id===colorGroup).strokeIds).toEqual([outside.id]);
    expect(engine.widths.get(widthGroup).strokeIds).toEqual([outside.id]);
    expect(engine.getContentStrokes().some(stroke=>stroke.id===shape.id)).toBe(false);expect(engine.history.undoCount).toBe(count+1);
    expect(engine.undo()).toBe("quick-highlight");expect(engine.getContentStrokes().some(stroke=>stroke.id===shape.id)).toBe(true);
    for(const stroke of engine.widths.resolve(ids)) {expect(stroke.color).toBe("#123456");expect(engine.widths.increase(stroke)).toBe(30);}
    expect(engine.redo()).toBe("quick-highlight");engine.compileWetStrokes();
    const loaded=new GraphiteEngine();loaded.load(engine.serialize());
    for(const stroke of loaded.widths.resolve([first.id,crossing.id])) {
      expect(stroke.color).toEqual({kind:"theme",role:"red"});expect(loaded.widths.increase(stroke)).toBe(75);
    }
    expect(loaded.getContentStrokes().some(stroke=>stroke.id===shape.id)).toBe(false);
  });

  test("quick highlight sets absolute 75%, consumes an already highlighted wave and rejects stale sources", () => {
    for(const [color,increase] of [[{kind:"theme",role:"red"},150],["#123456",75],[{kind:"theme",role:"red"},75]]) {
      const engine=new GraphiteEngine({cellSize:16}),shape=wave(),text=ink("text",[[40,70],[40,80]]);
      text.color=color;text.preserveInk=true;engine.document.addWetStroke(text);engine.widths.set([text.id],increase);engine.document.addWetStroke(shape);
      const count=engine.history.undoCount,registry=createAlternativeActionRegistry(),slot=registry.menus.get("wave").slots[0],tool=registry.toolFor(slot);
      expect(runAlternativeTool(tool,{engine,stroke:shape,slot})).toBe(true);
      expect(text.color).toEqual({kind:"theme",role:"red"});expect(engine.widths.increase(text)).toBe(75);
      expect(engine.getContentStrokes()).toEqual([text]);expect(engine.history.undoCount).toBe(count+1);
      expect(runAlternativeTool(tool,{engine,stroke:shape,slot})).toBe(false);
      expect(engine.quickHighlightStrokes([text.id])).toBe(false);expect(engine.quickHighlightStrokes(["missing"])).toBe(false);
      expect(engine.history.undoCount).toBe(count+1);
      expect(engine.undo()).toBe("quick-highlight");expect(engine.widths.resolve([text.id])[0].color).toEqual(color);
      expect(engine.widths.increase(engine.widths.resolve([text.id])[0])).toBe(increase);
      expect(engine.getContentStrokes().some(stroke=>stroke.id===shape.id)).toBe(true);
    }
  });

  test("selection follows intersections transitively without bbox-only hits or pen-up bridges", () => {
    const shape=wave();
    const strokes=[shape,ink("seed",[[40,80],[40,20]]),ink("crossing",[[35,25],[160,25]]),
      ink("chain",[[150,25],[150,0]]),ink("nearby",[[145,2],[145,8]]),
      ink("jump",[[30,40],[50,40,true]]),ink("below",[[40,120],[60,125]]),
      ink("distant",[[40,-20],[60,-25]]),ink("source",[[60,70],[65,75]])];
    shape.primitiveSources=[strokes.at(-1)];
    expect(waveTargets(shape,{strokes,cellSize:16}).map(stroke=>stroke.id)).toEqual(["seed","crossing","chain"]);
    expect(waveTargets({...shape,points:[shape.points[0]]},{strokes})).toEqual([]);
  });

  test("color is one history entry, preserves geometry/VDB and survives compile and reload", () => {
    const engine=new GraphiteEngine({cellSize:16,smoothingCells:0,blockingMaxGapCells:0});
    const first=ink("first",[[20,20],[40,30]]),second=ink("second",[[100,20],[120,30]]);
    first.preserveInk=true;second.preserveInk=true;
    engine.document.addWetStroke(first);
    const node=engine.document.addNode({id:"field",kind:"text",strokes:[second],bbox:bboxOfStrokes([second])});
    const points=first.points,grid=engine.document.grid.cells,vdb=node.vdb;
    expect(engine.setStrokeColor([first.id,second.id],TEST_TEXT_COLOR)).toBe(true);
    expect(first.points).toBe(points);expect(engine.document.grid.cells).toBe(grid);expect(node.vdb).toBe(vdb);
    expect(engine.history.undoCount).toBe(1);
    expect(engine.setStrokeColor([first.id,second.id],TEST_TEXT_COLOR)).toBe(false);
    expect(engine.setStrokeColor(["missing"],TEST_TEXT_COLOR)).toBe(false);
    expect(engine.setStrokeColor([first.id],"bad-color")).toBe(false);
    expect(engine.history.undoCount).toBe(1);
    expect(engine.undo()).toBe("text-color");expect(engine.getContentStrokes().every(stroke=>!stroke.color)).toBe(true);
    expect(engine.redo()).toBe("text-color");
    engine.compileWetStrokes();
    const loaded=new GraphiteEngine();loaded.load(engine.serialize());
    expect(loaded.getContentStrokes().map(stroke=>stroke.color)).toEqual([TEST_TEXT_COLOR,TEST_TEXT_COLOR]);
  });

  test("rotated and reversed waves resolve the same connected strokes", () => {
    for(const angle of [0,.5,-.4])for(const reverse of [false,true]) {
      const project=point=>({...point,x:point.x*Math.cos(angle)-point.y*Math.sin(angle),y:point.x*Math.sin(angle)+point.y*Math.cos(angle)});
      const shape=wave(),strokes=[ink("seed",[[40,80],[40,20]]),ink("crossing",[[35,25],[160,25]]),ink("below",[[40,120],[60,125]])];
      shape.points=shape.points.map(project);if(reverse)shape.points.reverse();
      shape.bbox=require("../engine/geometry").computeBBox(shape.points);
      shape.wave={baseline:{dx:Math.cos(angle),dy:Math.sin(angle)}};
      for(const stroke of strokes){stroke.points=stroke.points.map(project);stroke.bbox=require("../engine/geometry").computeBBox(stroke.points);}
      expect(waveTargets(shape,{strokes:[shape,...strokes],cellSize:16}).map(stroke=>stroke.id)).toEqual(["seed","crossing"]);
    }
  });

  test("symbol color survives normalization and explicit restoration of original ink", () => {
    const {symbolReplacement}=require("../engine/symbols");
    const engine=new GraphiteEngine(),original=ink("check",[[10,20],[20,30],[40,5]]);
    const symbol=symbolReplacement([original],{symbol:"✓",confidence:1,source:"default"},original.bbox,16);
    engine.document.addWetStroke(symbol);engine.setStrokeColor([symbol.id],TEST_TEXT_COLOR);
    const loaded=new GraphiteEngine();loaded.load(engine.serialize());
    expect(loaded.getContentStrokes()[0].color).toBe(TEST_TEXT_COLOR);
    expect(loaded.restoreSymbols()).toBe(1);
    expect(loaded.getContentStrokes()[0].color).toBe(TEST_TEXT_COLOR);
    expect(loaded.getContentStrokes()[0].points).toEqual(original.points);
  });

  test("a cached primitive and worker state keep newly applied colors on unchanged points", () => {
    const engine=new GraphiteEngine({cellSize:16,lineMinVoxels:4});
    const stroke=ink("line",[[0,80],[200,80]]);engine.document.addWetStroke(stroke);
    engine.warmPrimitiveCache(stroke);
    const versions={points:new WeakMap(),next:0},previous=new Map();
    const state=()=>({wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes()});
    unpackState(packState(state(),versions),previous);
    engine.setStrokeColor([stroke.id],TEST_TEXT_COLOR);
    expect(unpackState(packState(state(),versions),previous).wetStrokes[0].color).toBe(TEST_TEXT_COLOR);
    engine.compileWetStrokes();expect(engine.getContentStrokes()[0].color).toBe(TEST_TEXT_COLOR);
    const loaded=new GraphiteEngine();loaded.load(engine.serialize());
    expect(loaded.getContentStrokes()[0].color).toBe(TEST_TEXT_COLOR);
  });

  test("runner resolves live context after compilation and refuses a deleted gesture", () => {
    const engine=new GraphiteEngine({cellSize:16,smoothingCells:0,blockingMaxGapCells:0});
    const shape=wave(),stroke=ink("text",[[40,70],[40,80]]);stroke.preserveInk=true;
    engine.document.addWetStroke(shape);engine.document.addWetStroke(stroke);
    const registry=createAlternativeActionRegistry(),slot=registry.menus.get("wave").slots[1],tool=registry.toolFor(slot);
    engine.compileWetStrokes();const count=engine.history.undoCount;
    expect(runAlternativeTool(tool,{engine,stroke:shape,slot})).toBe(true);
    expect(engine.getContentStrokes().find(item=>item.id===stroke.id).color).toBe(TEST_TEXT_COLOR);
    expect(engine.getContentStrokes().find(item=>item.id===shape.id)).toBeUndefined();
    expect(engine.history.undoCount).toBe(count+1);
    expect(engine.undo()).toBe("text-color");
    expect(engine.getContentStrokes().find(item=>item.id===shape.id)).toBeDefined();
    expect(engine.getContentStrokes().find(item=>item.id===stroke.id).color).toBeUndefined();
    expect(engine.redo()).toBe("text-color");
    expect(runAlternativeTool(tool,{engine,stroke:shape,slot})).toBe(false);
  });

  test("a raw handwritten wave enables the action and keeps its color through the shipped worker", async () => {
    const {BackgroundEngine}=require("../engine/background");
    const background=new BackgroundEngine(require("path").resolve(__dirname,"../engine-worker.js"));
    try {
      const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:false}});
      const text=ink("text",[[380,260],[380,290]]);text.preserveInk=true;engine.document.addWetStroke(text);
      const contour=require("./fixtures/contours").waves[0].map(([x,y])=>({x:300+x,y:300+y}));
      engine.addStroke(contour,{id:"raw-wave",createdAt:10000});engine.preparePrimitiveStrokes();
      const shape=engine.getContentStrokes().find(stroke=>stroke.id==="raw-wave");
      expect(shape.primitive).toBe("wave");
      const registry=createAlternativeActionRegistry(),menu=registry.resolve(shape,{strokes:engine.getContentStrokes(),cellSize:16});
      expect(menu.id).toBe("wave");
      expect(runAlternativeTool(registry.toolFor(menu.slots[1]),{engine,stroke:shape,slot:menu.slots[1]})).toBe(true);
      const result=await background.run("compile",engine.options,{wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes(),canvas:engine.document.canvas});
      engine.applyBackgroundResult(result,"compile");
      const loaded=new GraphiteEngine();loaded.load(engine.serialize());
      expect(loaded.getContentStrokes().find(stroke=>stroke.id===text.id).color).toBe(TEST_TEXT_COLOR);
      expect(loaded.getContentStrokes().find(stroke=>stroke.id===shape.id)).toBeUndefined();
    } finally {background.close();}
  });

  test("applying the same color again still consumes the new wave as one undoable action", () => {
    const engine=new GraphiteEngine({cellSize:16}),shape=wave(),text=ink("text",[[40,70],[40,80]]);
    text.color=TEST_TEXT_COLOR;text.preserveInk=true;
    engine.document.addWetStroke(text);engine.document.addWetStroke(shape);
    const registry=createAlternativeActionRegistry(),slot=registry.menus.get("wave").slots[1];
    expect(runAlternativeTool(registry.toolFor(slot),{engine,stroke:shape,slot})).toBe(true);
    expect(engine.getContentStrokes().map(stroke=>stroke.id)).toEqual(["text"]);
    expect(engine.history.undoCount).toBe(1);engine.undo();
    expect(engine.getContentStrokes().find(stroke=>stroke.id==="wave")).toBeDefined();
    expect(engine.getContentStrokes().find(stroke=>stroke.id==="text").color).toBe(TEST_TEXT_COLOR);
  });

  test("a newly drawn wave inherits colored text on pen-up, through preview, compile, history and reload", () => {
    for(const compiled of [false,true]) {
      const engine=new GraphiteEngine({cellSize:16,deferPrimitives:true,scratchErase:false,symbols:{enabled:false}});
      const text=ink("text",[[380,260],[380,290]]);text.color=TEST_TEXT_COLOR;text.preserveInk=true;
      engine.document.addWetStroke(text);if(compiled)engine.compileWetStrokes();
      const contour=require("./fixtures/contours").waves[0].map(([x,y])=>({x:300+x,y:300+y}));
      const shape=engine.addStroke(contour,{id:"inherited",createdAt:10000});
      expect(shape.primitive).toBe("wave");expect(shape.color).toBe(TEST_TEXT_COLOR);
      expect(engine.undo()).toBe("stroke");expect(engine.getContentStrokes().some(stroke=>stroke.id==="inherited")).toBe(false);
      expect(engine.redo()).toBe("stroke");
      expect(engine.getContentStrokes().find(stroke=>stroke.id==="inherited").color).toBe(TEST_TEXT_COLOR);
      engine.preparePrimitiveStrokes();engine.compileWetStrokes();
      const loaded=new GraphiteEngine();loaded.load(engine.serialize());
      expect(loaded.getContentStrokes().find(stroke=>stroke.id==="inherited").color).toBe(TEST_TEXT_COLOR);
    }
  });

  test("worker transfers inherited color even when the wave geometry is unchanged", async () => {
    const {BackgroundEngine}=require("../engine/background");
    const background=new BackgroundEngine(require("path").resolve(__dirname,"../engine/worker.js"));
    try {
      const engine=new GraphiteEngine({cellSize:16}),shape=wave(),text=ink("text",[[40,70],[40,80]]);
      text.color=TEST_TEXT_COLOR;text.preserveInk=true;
      engine.document.addWetStroke(text);engine.document.addWetStroke(shape);
      const result=await background.run("primitive-preview",engine.options,{wetStrokes:engine.getWetStrokes(),nodes:engine.getNodes()});
      expect(result.changedStrokes.find(stroke=>stroke.id==="wave").color).toBe(TEST_TEXT_COLOR);
      engine.applyBackgroundResult(result,"preview");
      expect(engine.getContentStrokes().find(stroke=>stroke.id==="wave").color).toBe(TEST_TEXT_COLOR);
    } finally {background.close();}
  });
});
