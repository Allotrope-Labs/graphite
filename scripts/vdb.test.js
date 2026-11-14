const { test, expect } = require("bun:test");
const { rasterizeStroke, createStroke } = require("../engine/geometry");
const { VDBGrid } = require("../engine/vdb-grid");
const { GraphiteEngine } = require("../engine");

const path = (vertices) => vertices.map(([x,y]) => ({x,y}));

test("an additional voxel requires 40% of a cell side in ink, including the exact threshold", () => {
  for (const cellSize of [8,16,32,96]) {
    const first={x:cellSize/2,y:cellSize/2};
    expect(rasterizeStroke([first,{x:cellSize*1.399,y:first.y}],cellSize)).toEqual(new Set(["0,0"]));
    expect(rasterizeStroke([first,{x:cellSize*1.4,y:first.y}],cellSize)).toEqual(new Set(["0,0","1,0"]));
    expect(rasterizeStroke([first,{x:cellSize,y:first.y}],cellSize)).toEqual(new Set(["0,0"]));
  }
});

test("voxel coverage is independent of sample count, direction and negative world coordinates", () => {
  const sparse=path([[-32,-8],[54,-8]]);
  const dense=Array.from({length:431},(_,index)=>({x:-32+index*0.2,y:-8}));
  const expected=new Set(["-2,-1","-1,-1","0,-1","1,-1","2,-1"]);
  for(const points of [sparse,sparse.slice().reverse(),dense,dense.slice().reverse()]) {
    expect(rasterizeStroke(points,16)).toEqual(expected);
  }
});

test("corner grazes and endpoint-only cells stay empty; diagonal traversal keeps its real cells", () => {
  expect(rasterizeStroke(path([[1,1],[31,31]]),16)).toEqual(new Set(["0,0","1,1"]));
  expect(rasterizeStroke(path([[0,15],[32,17]]),16)).toEqual(new Set(["0,0","1,1"]));
  expect(rasterizeStroke(path([[32,8],[0,8]]),16)).toEqual(new Set(["0,0","1,0"]));
});

test("coverage accumulates across samples, and short marks and dots retain one voxel", () => {
  expect(rasterizeStroke(path([[8,8],[16,8],[18,8],[20,8],[22.4,8]]),16)).toEqual(new Set(["0,0","1,0"]));
  expect(rasterizeStroke(path([[15,8],[17,8]]),16).size).toBe(1);
  expect(rasterizeStroke(path([[-16,-16]]),16)).toEqual(new Set(["-1,-1"]));
  expect(rasterizeStroke([],16).size).toBe(0);
});

test("wet grid, compiled VDB and reload apply the same voxel admission threshold", () => {
  const options={cellSize:16,paddingCells:0,smoothingCells:0,blockingMaxGapCells:0};
  const engine=new GraphiteEngine(options);
  const stroke=createStroke(path([[8,8],[22.3,8]]),{id:"ink"});
  engine.document.addWetStroke(stroke);
  const expected=rasterizeStroke(stroke.points,16);
  expect(expected).toEqual(new Set(["0,0"]));
  expect(engine.document.grid.getOwnerCells(stroke.id)).toEqual(expected);
  engine.compileWetStrokes();
  expect(engine.document.grid.getOwnerCells(engine.getNodes()[0].id)).toEqual(expected);
  const loaded=new GraphiteEngine(options);loaded.load(engine.serialize());
  expect(loaded.document.grid.getOwnerCells(loaded.getNodes()[0].id)).toEqual(expected);
  const grid=new VDBGrid(16);grid.registerStroke("stroke",stroke.points);
  expect(grid.isFree({minX:16,minY:0,maxX:31,maxY:15})).toBe(true);
});
