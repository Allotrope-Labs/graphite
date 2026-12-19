const assert = require('node:assert/strict');
const { GraphiteEngine } = require('../engine');
const { bboxOfStrokes, cellPairs, extractBoundary, prepareInk } = require('../engine/geometry');
const { summarizeCluster } = require('../engine/clustering');
const { primeField } = require('../engine/field-cells');
const { drain } = require('../engine/cooperative');
const config = {liveFields:true,deferPrimitives:true,cellSize:16,paddingCells:1,smoothingCells:3,
  blockingMaxGapCells:16,scratchErase:false,arrowGestures:false,geometrySnap:false,gridSnap:false,automaticFormatting:true};
function arc(x,y,n=64,w=12,h=12) {
  return Array.from({length:n},(_,j)=>({x:x+w*j/(n-1),y:y+h*Math.sin(Math.PI*j/(n-1)),pressure:.6,t:j}));
}
function block(d,id,count,samples,x=48,y=424,columns=32) {
  const strokes=Array.from({length:count},(_,i)=>d.createStroke(arc(x+(i%columns)*20,y+24*Math.floor(i/columns),samples),
    {id:`${id}s${i}`,createdAt:1e9+i*5000,preserveInk:true}));
  return {id,kind:'text',createdAt:1e9,strokes,bbox:bboxOfStrokes(strokes),...summarizeCluster(strokes,d.mergeOptions)};
}
function fixture({n=32,p=64,far=0,ellipse=false,pair=false,hand=false}={}) {
  const e=new GraphiteEngine(config),d=e.document;
  d.nodes=[block(d,'A',n,p,48,424,pair?16:32)];
  if(pair)d.nodes.push(block(d,'B',n,p,456,424,16));
  if(hand)for(const s of d.nodes[0].strokes){
    s.ink={version:1,penType:'handwriting',width:2,color:null};
    s.inkDynamics={version:1,profile:'handwriting-v1',source:'pressure',factors:s.points.map((_,j)=>.6+.3*Math.sin(j*.07))};
  }
  if(ellipse){
    const oval={cx:10000,cy:10000,rx:100,ry:100,rotation:0};
    const s=d.createStroke(Array.from({length:65},(_,i)=>({x:10000+100*Math.cos(i*Math.PI/32),y:10000+100*Math.sin(i*Math.PI/32),t:i,pressure:.5})),{id:'oval',createdAt:1e9});
    Object.assign(s,{primitive:'ellipse',ellipse:oval,ellipseBase:{...oval},barrier:true});
    d.nodes.push({id:'E',kind:'shape',primitive:'ellipse',barrier:true,ellipse:oval,closed:true,strokes:[s],bbox:s.bbox,createdAt:s.createdAt});
  }
  for(let i=0;i<far;i++)d.nodes.push(block(d,`R${i}`,1,64,2000+i%64*160,1000+Math.floor(i/64)*160));
  d.rebuildIndexesAndGrid();d.content.prepareSpatial();drain(d.content.referenceSteps());
  for(const node of d.nodes)primeField(d,node);
  if(ellipse)e.adaptEllipses(null,true);
  return e;
}
function append(e,i,p=64,preserveInk=true){
  const startedAt=2e12+i*5000;
  return e.addStroke(arc(48+i%32*20,400-24*Math.floor(i/32),p),{id:`p${i}`,startedAt,createdAt:startedAt+p,preserveInk,deferRecognition:p>192});
}
function verify(d) {
  const node=d.nodeIndex.get('A'),ref=new GraphiteEngine(config).document;
  ref.nodes=structuredClone(d.nodes);ref.rebuildIndexesAndGrid();
  const cells=ref.computeNodeCells(ref.nodes[0]);
  assert.deepEqual(node.vdb.cells,cellPairs(cells));
  assert.deepEqual(node.vdb.boundary,cellPairs(extractBoundary(ref.nodeBoundaryCells(ref.nodes[0],cells,node.vdb.paddingCells))));
  assert.deepEqual(d.grid.getOwnerCellPairs(node.id),node.vdb.cells);
}
function mount(e,vdb=false){
  const v=require('./view-fixture').makeView();v.engine=e;v.plugin.debugSettings=e.options;
  e.commentVisibilityFilter=e.strokeInteractionFilter=s=>v.isStrokeVisible(s);
  v.preferences={...v.preferences,showVdb:vdb};v.syncVdbVisibility();v.renderAll();return v;
}
module.exports={fixture,append,arc,verify,mount};
