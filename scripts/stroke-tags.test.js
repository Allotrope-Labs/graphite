const { test, expect } = require("bun:test");
const { GraphiteEngine } = require("../engine");
const { packState, unpackState } = require("../engine/background-state");
const { canCombineSources } = require("../engine/stroke-identity");
const { normalizeStrokeTags } = require("../engine/stroke-tags");

function fixture() {
  const engine = new GraphiteEngine({ arrowGestures: false });
  const a = engine.addStroke([{ x: 100, y: 100 }, { x: 110, y: 120 }]);
  const b = engine.addStroke([{ x: 120, y: 100 }, { x: 130, y: 120 }]);
  const c = engine.addStroke([{ x: 150, y: 100 }, { x: 160, y: 120 }]);
  return { engine, a, b, c };
}

test("multiple tags coexist with links, partial editing splits groups, Undo is atomic", () => {
  const { engine, a, b, c } = fixture();
  engine.links.create([a.id], [c.id]);
  expect(engine.tags.add([a.id, b.id], "#work")).toBe(true);
  const original = engine.tags.all[0].id;
  expect(engine.tags.add([a.id], "#WORK")).toBe(false);
  engine.tags.add([a.id], "#study");
  expect(engine.tags.tags(a)).toEqual(["#work", "#study"]); expect(engine.tags.tags(b)).toEqual(["#work"]);
  expect(engine.tags.all.find(group => group.id === original).strokeIds).toEqual([b.id]);
  engine.undo(); expect(engine.tags.all).toHaveLength(1); engine.redo();
  engine.tags.replace([a.id], "#work", "#local"); expect(engine.tags.tags(b)).toEqual(["#work"]);
  engine.tags.remove([a.id]); expect(engine.tags.tags(a)).toEqual([]); expect(engine.links.all).toHaveLength(1);
});

test("ellipse consumption is in first edit history and no-op does not consume ink", () => {
  const { engine, a, b, c } = fixture();
  expect(engine.tags.add([a.id], "bad tag", { consumeStrokeId: c.id })).toBe(false);
  expect(engine.getContentStrokes().some(stroke => stroke.id === c.id)).toBe(true);
  engine.tags.add([a.id, b.id], "#tag", { consumeStrokeId: c.id });
  expect(engine.getContentStrokes().some(stroke => stroke.id === c.id)).toBe(false);
  engine.undo(); expect(engine.tags.all).toHaveLength(0); expect(engine.getContentStrokes().some(stroke => stroke.id === c.id)).toBe(true);
});

test("tags survive JSON, worker packing and compilation and prune only final deletions", () => {
  const { engine, a, b } = fixture(); engine.tags.add([a.id, b.id], "#тест/😀");
  const state = engine.document.captureState();
  expect(unpackState(packState(state)).strokeTags).toEqual(state.strokeTags);
  const loaded = new GraphiteEngine(); loaded.load(engine.serialize()); expect(loaded.tags.all).toEqual(state.strokeTags);
  engine.pipeline.run(); expect(engine.tags.tags(engine.getContentStrokes().find(stroke => stroke.id === a.id))).toEqual(["#тест/😀"]);
  engine.document.removeStrokes([a.id]); expect(engine.tags.all[0].strokeIds).toEqual([b.id]);
  engine.document.removeStrokes([b.id]); expect(engine.tags.all).toEqual([]);
});

test("independent equal-tag selections prevent recognition combining or inherited tags", () => {
  const { engine, a, b, c } = fixture(); engine.tags.add([a.id], "#same"); engine.tags.add([b.id], "#same");
  expect(engine.tags.all).toHaveLength(2); expect(engine.tags.tags(c)).toEqual([]);
  expect(canCombineSources([a, b], [], engine.tags.all)).toBe(false);
  expect(canCombineSources([a, c], [], engine.tags.all)).toBe(false);
  expect(normalizeStrokeTags([{ id: "x", strokeIds: ["a", "a"], tags: ["#X", "#x"] }])).toEqual([{ id: "x", strokeIds: ["a"], tags: ["#X"] }]);
});

test("tagged field transforms, scissors and paperclip preserve logical membership", () => {
  const {engine,a,b,c}=fixture();engine.tags.add([a.id,b.id],"#fixed");engine.pipeline.run();
  const before=engine.document.captureState().strokeTags;
  const nodes=engine.getNodes();
  engine.tools.transformFields([nodes[0].id],{dx:50,dy:20,scale:1.2,origin:{x:100,y:100}});
  expect(engine.tags.all).toEqual(before);
  engine.tools.separateFields([{x:180,y:0},{x:180,y:300}]);expect(engine.tags.all).toEqual(before);
  if(engine.getNodes().length>1)engine.tools.mergeFields(engine.getNodes().map(node=>node.id));
  expect(engine.tags.all).toEqual(before);expect(engine.tags.tags(engine.tags.resolve([c.id])[0])).toEqual([]);
});

test("a backdrop fills the whole binding bounding box, including empty contour interiors", () => {
  const { tagBoxes } = require("../src/stroke-tags/backdrops");
  expect(tagBoxes([{ points:[{x:0,y:0},{x:300,y:0},{x:0,y:200,move:true},{x:20,y:210}] }]))
    .toEqual([{minX:0,minY:0,maxX:300,maxY:210}]);
});

test("backdrop boxes keep independent bindings separate and follow logical symbol addresses", () => {
  const {tagBoxes,renderBackdrops}=require("../src/stroke-tags/backdrops");
  const strokes=[{id:"a",points:[{x:0,y:0},{x:10,y:10}]},{id:"symbol",originIds:["b"],points:[{x:40,y:20},{x:50,y:30}]},
    {id:"c",points:[{x:200,y:0},{x:210,y:10}]},{id:"untagged",points:[{x:600,y:600}]}];
  const groups=[{id:"one",strokeIds:["a","b"],tags:["#same","#second"]},{id:"two",strokeIds:["c"],tags:["#same"]}];
  expect(tagBoxes(strokes,groups)).toEqual([{minX:0,minY:0,maxX:50,maxY:30},{minX:200,minY:0,maxX:210,maxY:10}]);
  expect(tagBoxes(strokes,groups,{movingIds:new Set(["symbol"]),transform:{dx:50,dy:40,scale:2,origin:{x:40,y:20}}}))
    .toEqual([{minX:0,minY:0,maxX:110,maxY:80},{minX:200,minY:0,maxX:210,maxY:10}]);
  const parent={appendChild(){}},svg=(tag,attrs)=>({tag,attrs,children:[],appendChild(el){this.children.push(el);}});
  const layer=renderBackdrops(parent,strokes,svg,groups);
  expect(layer.children).toHaveLength(1);expect(layer.children[0].attrs.d.match(/M/g)).toHaveLength(2);
});

test("detached backdrop layers resolve the current theme radius from the document", () => {
  const {renderBackdrops}=require("../src/stroke-tags/backdrops");
  const body={},children=[],doc={body,defaultView:{getComputedStyle:element=>({getPropertyValue:()=>element===body?"2px":"",fontSize:"16px"})}};
  const parent={ownerDocument:doc,isConnected:false,appendChild:el=>children.push(el)};
  const svg=(tag,attrs)=>({tag,attrs,children:[],appendChild(el){this.children.push(el);}});
  renderBackdrops(parent,[{points:[{x:0,y:0},{x:10,y:0}]}],svg);
  expect(children[0].children[0].attrs.d).toStartWith("M-2 -4");
});

test("composite ink keeps non-primary tag addresses through restoration and whole-stroke edits", () => {
  const {engine,a,b}=fixture(),{symbolReplacement}=require("../engine/symbols"),{bboxOfStrokes}=require("../engine/geometry");
  engine.tags.add([b.id],"#original");
  const symbol=symbolReplacement([a,b],{symbol:"✓",confidence:1,source:"default"},bboxOfStrokes([a,b]),16);
  engine.document.removeStrokes([a.id,b.id],null,{preserveLinks:true});engine.document.addWetStroke(symbol);
  const loaded=new GraphiteEngine();loaded.load(engine.serialize());
  expect(loaded.tags.strokes(loaded.tags.all[0])).toHaveLength(1);
  loaded.tags.add([symbol.id],"#whole");loaded.restoreSymbols();
  expect(loaded.tags.tags(loaded.tags.resolve([a.id])[0])).toEqual(["#original","#whole"]);
  expect(loaded.tags.tags(loaded.tags.resolve([b.id])[0])).toEqual(["#original","#whole"]);
});

test("mixed no-op members retain their original independent group", () => {
  const {engine,a,b,c}=fixture();engine.tags.add([a.id,b.id],"#one");engine.tags.add([c.id],"#two");
  const original=engine.tags.all[0];engine.tags.add([a.id,c.id],"#one");
  expect(engine.tags.all[0]).toBe(original);expect(engine.tags.all[0].strokeIds).toEqual([a.id,b.id]);
  expect(engine.tags.tags(c)).toEqual(["#two","#one"]);
});
