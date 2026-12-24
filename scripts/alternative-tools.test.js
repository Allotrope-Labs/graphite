const { describe, test, expect } = require("bun:test");
require('../engine/i18n').setLanguage('ru');
const { GraphiteEngine } = require("../engine");
const { createStroke, bboxOfStrokes } = require("../engine/geometry");
const { packState, unpackState } = require("../engine/background-state");
const { waveTargets } = require("../src/alternative-targets");
const { createAlternativeActionRegistry } = require("../src/alternative-actions");
const { ALTERNATIVE_TOOL_GROUP, TEST_TEXT_COLOR, runAlternativeTool } = require("../src/alternative-tools");
const { AlternativeMenuScope } = require("../src/alternative-tools/menu-scope");
const { rectangleTargets } = require("../engine/alternative-targets");

const ink = (id, vertices) => createStroke(vertices.map(([x,y,move]) => ({x,y,...(move ? {move:true} : {})})), {id,createdAt:1000});
function wave() {
  const shape = ink("wave",Array.from({length:101},(_,i) => [i,100+5*Math.sin(i*Math.PI/10)]));
  shape.primitive = "wave";
  return shape;
}

describe("alternative tool group", () => {
  test("configured fixed slots reject rectangle-only actions and all-empty layouts suppress the indicator", () => {
    const registry=createAlternativeActionRegistry(),shape=wave(),text=ink("text",[[40,70],[40,80]]);
    registry.configure({wave:["callout","text-color","text-color"],ellipse:[null,null,null],rectangle:[null,"callout",null]});
    expect(registry.menus.get("wave").slots.map(slot=>slot.toolId)).toEqual([null,"text-color","text-color"]);
    expect(registry.resolve(shape,{strokes:[shape,text]}).id).toBe("wave");
    registry.configure({wave:[null,null,null]});expect(registry.resolve(shape,{strokes:[shape,text]})).toBeNull();
  });
  test("each shape retains three independent slots for the same tool or inline width control",()=>{
    const registry=createAlternativeActionRegistry();
    for(const primitive of ["ellipse","wave","rectangle"])for(const id of ["text-color","stroke-width"]){
      registry.configure({[primitive]:Array(3).fill(id)});const slots=registry.menus.get(primitive).slots;
      expect(slots.map(slot=>slot.toolId)).toEqual(Array(3).fill(id));expect(new Set(slots.map(slot=>slot.id)).size).toBe(3);expect(slots.every(slot=>registry.toolFor(slot)?.id===id)).toBe(true);
    }
  });
  test("rectangle common selection excludes crossing, touching, source, bbox-only and partial logical ink", () => {
    const shape=ink("frame",[[50,0],[100,50],[50,100],[0,50],[50,0]]);shape.primitive="rectangle";
    const strokes=[shape,ink("inside",[[40,40],[60,60]]),ink("crossing",[[40,40],[120,50]]),
      ink("touch",[[40,40],[100,50]]),ink("bbox-only",[[2,2],[5,5]]),
      ink("pen-jump",[[40,40],[150,50,true]]),ink("source",[[45,45],[55,55]]),
      ink("part-a",[[45,45],[50,50]]),ink("part-b",[[120,50],[130,50]])];
    shape.primitiveSources=[strokes[6]];strokes[7].originIds=["logical"];strokes[8].originIds=["logical"];
    expect(rectangleTargets(shape,{strokes}).map(stroke=>stroke.id)).toEqual(["inside"]);
  });
  test("rectangle common edits keep the frame and do not expand to crossing intersection chains", () => {
    const engine=new GraphiteEngine(),shape=ink("frame",[[0,0],[100,0],[100,100],[0,100],[0,0]]);shape.primitive="rectangle";
    const text=ink("inside",[[40,40],[60,60]]),cross=ink("cross",[[50,50],[150,50]]);
    for(const stroke of [shape,text,cross])engine.document.addWetStroke(stroke);
    const registry=createAlternativeActionRegistry();registry.configure({rectangle:["quick-highlight",null,null]});
    expect(runAlternativeTool(registry.tools.get("quick-highlight"),{engine,stroke:shape})).toBe(true);
    expect(engine.getContentStrokes()).toContain(shape);expect(text.color).toEqual({kind:"theme",role:"red"});expect(cross.color).toBeUndefined();
    expect(engine.history.undoCount).toBe(1);engine.undo();expect(engine.widths.all).toEqual([]);
  });
  test("rectangle scopes never expose a hidden path through a shared logical identity", () => {
    const engine=new GraphiteEngine(),shape=ink("frame",[[0,0],[100,0],[100,100],[0,100],[0,0]]);shape.primitive="rectangle";
    const first=ink("visible",[[20,20],[30,30]]),hidden=ink("hidden",[[40,40],[50,50]]);
    first.originIds=hidden.originIds=["original"];
    for(const stroke of [shape,first,hidden])engine.document.addWetStroke(stroke);
    const owner={},view={engine,alternativeMenu:owner,cancelPreviewWork(){},pauseRecognition(){},isStrokeVisible:stroke=>stroke.id!=="hidden"};
    const scope=owner.scope=AlternativeMenuScope.create(owner,view,shape);
    expect(scope.targets).toEqual([]);expect(scope.allows("text-color")).toBe(false);expect(scope.allows("callout")).toBe(true);
    scope.close(false);
  });
  test("forbidden actions cannot call dynamic labels, factories, early pickers or dispatch", () => {
    const engine=new GraphiteEngine(),shape=wave();engine.document.addWetStroke(shape);let calls=0;
    const registry=createAlternativeActionRegistry();registry.registerTool({id:"callout",run(){calls++;},labelFor(){calls++;},createControl(){calls++;}});
    const tool=registry.tools.get("callout"),view={engine,colorPicker:{session:{strokeId:shape.id},close(){calls++;}}};
    expect(tool.labelFor({view,stroke:shape})).toBe("");expect(tool.createControl({view,stroke:shape})).toBe(false);
    expect(runAlternativeTool(tool,{engine,view,stroke:shape})).toBe(false);expect(tool.run({engine,stroke:shape})).toBe(false);expect(calls).toBe(0);
  });
  test("a menu-owned scope survives consumption and compile replacement but rejects geometry, visibility and foreign owners", () => {
    const engine=new GraphiteEngine({cellSize:16}),shape=wave(),text=ink("text",[[40,70],[40,80]]);text.preserveInk=true;
    engine.document.addWetStroke(shape);engine.document.addWetStroke(text);
    const owner={},view={engine,alternativeMenu:owner,cancelPreviewWork(){},pauseRecognition(){},isStrokeVisible:()=>true};
    const scope=owner.scope=AlternativeMenuScope.create(owner,view,shape);expect(scope.valid).toBe(true);
    const registry=createAlternativeActionRegistry();expect(runAlternativeTool(registry.tools.get("text-color"),{engine,stroke:shape,scope})).toBe(false);
    engine.setStrokeColor(scope.sourceIds,TEST_TEXT_COLOR,{consumeStrokeId:scope.waveId});scope.didCommit();expect(scope.valid).toBe(true);
    engine.compileWetStrokes();expect(scope.valid).toBe(true);
    view.isStrokeVisible=()=>false;expect(scope.valid).toBe(false);view.isStrokeVisible=()=>true;
    const current=scope.targets[0];current.points=current.points.map(point=>({...point,x:point.x+1}));expect(scope.valid).toBe(false);
    scope.close(false);expect(view.widthSession).toBeNull();expect(scope.valid).toBe(false);
  });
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

  test("quick highlight takes configured color and width in one reversible action and validates before mutation",()=>{
    const engine=new GraphiteEngine({cellSize:16}),text=ink("text",[[40,70],[40,80]]),shape=wave();text.preserveInk=true;
    engine.document.addWetStroke(text);engine.document.addWetStroke(shape);
    const before=engine.serialize(),points=text.points,count=engine.history.undoCount;
    for(const options of [{color:"bad"},{color:"#112233",increase:NaN},{increase:151},{increase:1.5}])expect(engine.quickHighlightStrokes([text.id],{...options,consumeStrokeId:shape.id})).toBe(false);
    expect(engine.serialize()).toBe(before);expect(engine.history.undoCount).toBe(count);
    const registry=createAlternativeActionRegistry(),slot=registry.menus.get("wave").slots[0];
    const view={plugin:{settings:{appearance:{quickHighlight:{color:"#338855",increase:120}}}},engine,renderAll(){},markDirty(){},saveNow(){},cancelPreviewWork(){},captureColorFeedback(){}};
    expect(runAlternativeTool(registry.toolFor(slot),{engine,view,stroke:shape,slot})).toBe(true);
    expect(text.color).toBe("#338855");expect(engine.widths.increase(text)).toBe(120);expect(text.points).toBe(points);expect(engine.history.undoCount).toBe(count+1);
    engine.undo();expect(engine.serialize()).toBe(before);engine.redo();
    const loaded=new GraphiteEngine();loaded.load(engine.serialize());expect(loaded.colors.selection([text.id]).color).toBe("#338855");expect(loaded.widths.increase(loaded.getContentStrokes()[0])).toBe(120);
    expect(loaded.quickHighlightStrokes([text.id],{color:{kind:"theme",role:"green"},increase:0})).toBe(true);expect(loaded.widths.all).toHaveLength(0);
  });

  test("a wave takes the direct crossbar but stops before a chain, bbox-only hits and pen-up bridges", () => {
    const shape=wave();
    const strokes=[shape,ink("seed",[[40,80],[40,20]]),ink("crossing",[[35,25],[160,25]]),
      ink("chain",[[150,25],[150,0]]),ink("nearby",[[145,2],[145,8]]),
      ink("jump",[[30,40],[50,40,true]]),ink("below",[[40,120],[60,125]]),
      ink("distant",[[40,-20],[60,-25]]),ink("source",[[60,70],[65,75]])];
    shape.primitiveSources=[strokes.at(-1)];
    expect(waveTargets(shape,{strokes,cellSize:16}).map(stroke=>stroke.id)).toEqual(["seed","crossing"]);
    expect(waveTargets({...shape,points:[shape.points[0]]},{strokes})).toEqual([]);
  });

  test('wave actions and indexed color inheritance stop at the handwritten line even between letters',()=>{
    const shape=wave(),otherWave={...wave(),id:'previous',points:ink('p',[[0,60],[100,60]]).points};
    otherWave.bbox=require('../engine/geometry').computeBBox(otherWave.points);
    const upper=ink('upper',[[10,52],[22,62],[39,54],[45,67]]),between=ink('gap',[[50,53],[53,65]]);
    const word=ink('word',[[10,74],[18,88],[29,76],[40,86]]),next=ink('next',[[65,86],[70,75]]);
    upper.color='#ff8800';word.color='#007700';
    const strokes=[shape,upper,otherWave,between,word,next];
    const engine=new GraphiteEngine({cellSize:16});
    for(const s of strokes)engine.document.addWetStroke(s);
    const {inheritWaveColor,waveHasTargets}=require('../engine/alternative-targets');
    expect(waveHasTargets(shape,{strokes:[otherWave]})).toBe(false);
    for(const context of [{strokes},{index:engine.document.content}]){
      expect(waveTargets(shape,context).map(s=>s.id)).toEqual(['word','next']);
      const copy={...shape};inheritWaveColor(copy,context);expect(copy.color).toBe(word.color);
    }
  });

  test('a wave inside a frame selects the word and both i dots, not the frame or writing above it',()=>{
    const shape=wave(),frame=ink('frame',[[-220,50],[220,50],[220,152],[-220,152],[-220,50]]);
    frame.primitive='rectangle';frame.color='#aa1122';
    const above=ink('above',[[-125,31],[-120,20],[-115,30]]);
    const word=[ink('d',[[0,88],[9,68],[5,87],[9,87]]),ink('i',[[32,93],[32,84]]),ink('dot',[[33,77]]),
      ink('i2',[[52,93],[54,83]]),ink('dot2',[[56,76]]),ink('end',[[91,79],[96,90],[99,86]])];
    word[0].color='#225588';
    const engine=new GraphiteEngine({cellSize:16});
    const {waveHasTargets,inheritWaveColor}=require('../engine/alternative-targets');
    expect(waveHasTargets(shape,{strokes:[frame,above]})).toBe(false);
    for(const stroke of [above,frame,...word,shape])engine.document.addWetStroke(stroke);
    const owner={},view={engine,pauseRecognition(){}};
    const scope=owner.scope=AlternativeMenuScope.create(owner,view,shape);
    expect(scope.targets.map(s=>s.id)).toEqual(word.map(s=>s.id));
    scope.close(false);
    inheritWaveColor(shape,{index:engine.document.content,cellSize:16});
    expect(shape.color).toBe(word[0].color);
  });

  test('descenders crossing a slanted wave do not discard the rest of the row or pull down the row above',()=>{
    for(const angle of [0,-.12])for(const reverse of [false,true]){
      const shape=wave(),upper=ink('upper',[[30,48],[42,53],[34,66],[47,48]]);
      const row=[ink('g',[[10,78],[8,85],[16,79],[4,109],[20,82]]),ink('a',[[23,83],[26,75],[34,82]]),
        ink('stem',[[42,67],[41,85]]),ink('bar',[[36,74],[46,74]]),ink('comma',[[50,86],[53,84],[49,99]]),
        ink('short',[[63,78],[67,83],[72,78]]),ink('leftDot',[[63,72]]),ink('rightDot',[[67,72]]),
        ink('bang',[[85,62],[85,77]]),ink('point',[[84,89]])];
      // Extra samples at the pen lift must not weight the descender more.
      row[0].points.splice(4,0,...Array(60).fill(row[0].points[3]));
      const strokes=[shape,upper,...row];
      for(const s of strokes){
        s.points=s.points.map(({x,y})=>({x:x*Math.cos(angle)-y*Math.sin(angle),y:x*Math.sin(angle)+y*Math.cos(angle)}));
        s.bbox=require('../engine/geometry').computeBBox(s.points);
      }
      if(reverse)shape.points.reverse();
      expect(waveTargets(shape,{strokes}).map(s=>s.id)).toEqual(row.map(s=>s.id));
    }
  });

  test('low dots on successive slanted exclamations do not set the baseline for the word',()=>{
    const row=[ink('o',[[11,65],[3,68],[4,77],[13,73],[11,65]]),ink('d',[[19,72],[32,45],[25,72],[31,70]]),
      ink('y',[[42,60],[39,72],[47,64],[35,84],[55,72]]),ink('e',[[59,66],[65,61],[60,72],[65,70]]),
      ink('first',[[79,45],[71,67]]),ink('p1',[[70,75],[71,77]]),
      ink('second',[[89,45],[80,71]]),ink('p2',[[79,84],[80,87]]),
      ink('third',[[99,50],[88,75]]),ink('p3',[[87,84],[88,88]])];
    const strokes=[ink('previous',[[15,40],[20,54],[26,47]]),...row];
    for(const slope of [-.04,0,.04]){
      const shape=wave();
      shape.points=shape.points.map(p=>({...p,y:p.y+(p.x-50)*slope}));
      shape.bbox=require('../engine/geometry').computeBBox(shape.points);
      expect(waveTargets(shape,{strokes}).map(s=>s.id)).toEqual(row.map(s=>s.id));
    }
  });

  test('a comma grazing the edge of a t does not hide the stem or its crossbar',()=>{
    const row=[ink('a',[[56,67],[50,80],[60,74],[65,81]]),ink('stem',[[78,60],[76,73],[79,78]]),
      ink('bar',[[87,69],[72,67]]),ink('comma',[[85,83],[83,86],[86,82],[78.5,98]])];
    const engine=new GraphiteEngine({cellSize:16});
    for(const s of row)engine.document.addWetStroke(s);
    for(const context of [{strokes:row},{index:engine.document.content}])expect(waveTargets(wave(),context)).toEqual(row);
  });

  test('exclamation dots match the foot of a tilted stem even across a wide gap',()=>{
    for(const stem of [[[87,56],[83,73]],[[88,57],[84,77]]]){
      const row=[ink('a',[[24,78],[20,88],[34,83]]),ink('l',[[55,60],[48,86],[52,85]]),
        ink('bang',stem),ink('point',[[81,90],[80,92]])];
      const strokes=[...row,ink('unrelated',[[60,44],[61,60]])];
      expect(waveTargets(wave(),{strokes})).toEqual(row);
    }
  });

  test('an isolated low dot only picks up its aligned stem, not other strokes at that height',()=>{
    const dot=ink('point',[[50,92],[50,90]]),stem=ink('bang',[[60,55],[52,73]]);
    const strokes=[dot,stem,ink('beside',[[42,55],[44,73]]),ink('above',[[51,40],[51,50]])];
    expect(waveTargets(wave(),{strokes}).map(s=>s.id)).toEqual(['point','bang']);
  });

  test('an i dot follows the local stem in joined writing, even below a taller ascender',()=>{
    const word=ink('joined',[[11,77],[13,92],[26,78],[26,91],[36,81],[34,90],[48,67],[45,91],[61,69]]);
    const dot=ink('dot',[[38,72],[37,69],[37,72]]);
    const strokes=[word,dot,ink('between peaks',[[54,70]]),ink('above',[[36,54]])];
    expect(waveTargets(wave(),{strokes}).map(s=>s.id)).toEqual(['joined','dot']);
  });

  test('a short i keeps a high or slanted pen flick over its tip but not a neighbouring dot',()=>{
    for(const [stem,mark] of [
      [[[39,85],[44,82],[46,77],[43,86],[46,85]],[[53,64],[51,66],[50,69.5]]],
      [[[44,86],[46,74]],[[49,58.5],[48.5,61]]]
    ]){
      const strokes=[ink('i',stem),ink('dot',mark),ink('aside',[[55,64]]),ink('above',[[46,52]])];
      const engine=new GraphiteEngine({cellSize:16});
      for(const s of strokes)engine.document.addWetStroke(s);
      for(const context of [{strokes},{index:engine.document.content}]){
        expect(waveTargets(wave(),context).map(s=>s.id)).toEqual(['i','dot']);
      }
    }
  });

  test('detached accents and punctuation complete once, including beyond the initial strip',()=>{
    for(const [label,bottom,top] of [
      ['i',[[50,86],[50,61]],[[51,51]]],
      ['й',[[43,67],[43,85],[57,68],[57,86]],[[45,60],[50,63],[56,59]]],
      [':',[[50,86]],[[51,72]]],[';',[[49,88],[52,83]],[[51,70]]],
      ['!',[[50,86]],[[50,78],[51,58]]],['?',[[50,86]],[[43,65],[47,58],[55,58],[58,65],[50,73],[50,78]]]
    ]){
      const shape=wave(),strokes=[ink('bottom',bottom),ink('top',top),ink('above',[[50,39],[50,46]]),ink('aside',[[71,59],[73,61]])];
      expect(waveTargets(shape,{strokes}).map(s=>s.id),label).toEqual(['bottom','top']);
    }
  });

  test('a handwritten loop includes disconnected hatching inside the contour, not the corners or heart notch',()=>{
    for(const path of [Array.from({length:41},(_,i)=>[50+28*Math.cos(i*Math.PI/20),55+30*Math.sin(i*Math.PI/20)]),
      [[50,42],[36,25],[24,31],[22,51],[50,85],[78,51],[76,31],[64,25],[50,41]]]){
      const outline=ink('outline',path),hatch=ink('hatch',[[34,45],[63,48],[34,50],[62,52],[36,54]]);
      const shade=ink('shade',[[43,60],[58,57]]),corner=ink('outside',[[23,25],[24,26]]);
      const strokes=[corner,outline,hatch,shade];
      if(path.length<12)strokes.push(ink('notch',[[49,30],[51,32]]));
      expect(waveTargets(wave(),{strokes}).map(s=>s.id)).toEqual(['outline','hatch','shade']);
    }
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
      expect(engine.undo()).toBe("stroke");
      expect(engine.getContentStrokes().find(stroke=>stroke.id==="inherited")).toMatchObject({preserveInk:true,points:shape.originalStrokes[0].points});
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
