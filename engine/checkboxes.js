const { computeBBox, strokeLength } = require("./geometry");
const { sameInkKind } = require("./comment-ink");

const MIN_CHECKBOX_CELLS = .8;
const MAX_CHECKBOX_CELLS = 3;
const MARK_GAP_MS = 1600;

function checkboxPoints(box, state = "empty") {
  const { minX:x, minY:y } = box, size = box.maxX-x;
  const point = (u,v,move=false) => ({x:x+u*size,y:y+v*size,pressure:.5,t:0,...(move?{move:true}:{})});
  const points = [point(0,0),point(1,0),point(1,1),point(0,1),point(0,0)];
  if (state === "check") points.push(point(.2,.5,true),point(.42,.72),point(.8,.28));
  if (state === "cross") points.push(point(.25,.25,true),point(.75,.75),point(.75,.25,true),point(.25,.75));
  return points;
}

function fitCheckbox(stroke, options = {}) {
  if (!stroke?.points?.length || stroke.primitive && stroke.primitive !== "rectangle" || stroke.preserveInk || stroke.manualTransform ||
      stroke.writingText || options.automaticFormatting === false || options.recognizeRectangles === false) return null;
  const cell = options.cellSize || 32, originals=require("./ink-sources").inkSources([stroke]);
  // A multi-stroke frame may already have magnetized partial sides. Measure
  // its immutable pen sources so those intermediate fits cannot move it.
  const box = computeBBox(originals.flatMap(source=>{
    const b=source.bbox||computeBBox(source.points);
    return [{x:b.minX,y:b.minY},{x:b.maxX,y:b.maxY}];
  }));
  const width = box.maxX-box.minX, height = box.maxY-box.minY;
  if (Math.min(width,height) < cell*MIN_CHECKBOX_CELLS-1e-7 || Math.max(width,height) > cell*MAX_CHECKBOX_CELLS+1e-7 ||
      Math.min(width,height)/Math.max(width,height) < .6 || stroke.points.some(point=>point.move)) return null;
  // Four covered sides distinguish a box from a small oval/0. Analysis is
  // bounded even for a driver delivering thousands of points on one contact.
  const { fitRectangleSides } = require("./primitives");
  if (!fitRectangleSides(stroke.points.length>256 ? sample(stroke.points,256) : stroke.points,1.4,
    {minSideCoverage:.4,minCoverage:.74,minLengthRatio:.74,axisTolerance:.6})) return null;
  // Keep the drawn scale and centre. Only the side length snaps to quarter
  // cells; sub-cell outlines get the minimum one-cell display size.
  const size = Math.max(cell,Math.round(Math.max(width,height)/(cell/4))*(cell/4));
  const cx = (box.minX+box.maxX)/2, cy = (box.minY+box.maxY)/2;
  const bbox = {minX:cx-size/2,minY:cy-size/2,maxX:cx+size/2,maxY:cy+size/2};
  const result = require("./ink-style").inheritCanonicalInk({...stroke,primitive:"checkbox",barrier:false,
    points:checkboxPoints(bbox),bbox,checkbox:{state:"empty",outlineCount:originals.length},
    originalStrokes:originals},[stroke]);
  delete result.pendingPrimitive; delete result.writingPending; delete result.writingText;
  delete result.primitiveDraft; delete result.primitiveSources;
  return result;
}

function sample(points, count=64) {
  if(points.length<=count)return points;
  return Array.from({length:count},(_,i)=>points[Math.round(i*(points.length-1)/(count-1))]);
}

function markKind(stroke) {
  const { simplifyPoints } = require("./primitives");
  const paths=[];
  for(const point of stroke.points) {
    if(!paths.length||point.move)paths.push([]);
    paths.at(-1).push(point);
  }
  if(paths.length>4)return null;
  const lines=paths.map(points=>{
    const a=points[0],b=points.at(-1),length=strokeLength({points});
    return {a,b,length,straight:length>0&&Math.hypot(b.x-a.x,b.y-a.y)/length>.78};
  });
  if(lines.length===2&&crosses(lines[0],lines[1]))return "cross";
  if(paths.length!==1)return null;
  const points=simplifyPoints(sample(paths[0],128),Math.max(.3,strokeLength(stroke)*.06));
  if(points.length===3){
    const [a,b,c]=points,dx1=b.x-a.x,dy1=b.y-a.y,dx2=c.x-b.x,dy2=c.y-b.y;
    if(dx1>0&&dy1>0&&dx2>0&&dy2<0&&Math.hypot(dx2,dy2)>Math.hypot(dx1,dy1)*.65)return "check";
    if(dx1<0&&dy1>0&&dx2<0&&dy2<0&&Math.hypot(dx1,dy1)>Math.hypot(dx2,dy2)*.65)return "check";
  }
  // A continuous X often retraces one arm through the centre.
  if(points.length>=4&&points.length<=6){
    const diagonals=points.slice(1).map((b,i)=>({a:points[i],b,length:Math.hypot(b.x-points[i].x,b.y-points[i].y),straight:true}));
    for(let i=0;i<diagonals.length;i++)for(let j=i+2;j<diagonals.length;j++)if(crosses(diagonals[i],diagonals[j]))return "cross";
  }
  return lines[0].straight ? "line" : null;
}

function crosses(left,right) {
  if(!left.straight||!right.straight)return false;
  const a=left.a,b=left.b,c=right.a,d=right.b,ux=b.x-a.x,uy=b.y-a.y,vx=d.x-c.x,vy=d.y-c.y;
  if(Math.abs(ux)<left.length*.2||Math.abs(uy)<left.length*.2||Math.abs(vx)<right.length*.2||Math.abs(vy)<right.length*.2)return false;
  const denominator=ux*vy-uy*vx;
  if(Math.abs(denominator)<left.length*right.length*.5)return false;
  const t=((c.x-a.x)*vy-(c.y-a.y)*vx)/denominator,u=((c.x-a.x)*uy-(c.y-a.y)*ux)/denominator;
  return t>.12&&t<.88&&u>.12&&u<.88;
}

function checkboxTarget(document,stroke,filter) {
  const a=stroke.points[0],owners=document.grid.queryNearPoint(a.x,a.y,document.cellSize);
  for(const id of owners){
    const node=document.getNode(id),strokes=node?.strokes||[document.getWetStroke(id)];
    for(const box of strokes){
      if(box?.primitive!=="checkbox"||!box.checkbox||!sameInkKind(stroke,box)||filter?.(box)===false)continue;
      const b=box.bbox,size=b.maxX-b.minX,margin=size*.25;
      if(a.x<b.minX-margin||a.x>b.maxX+margin||a.y<b.minY-margin||a.y>b.maxY+margin)continue;
      if(stroke.bbox.minX<b.minX-margin||stroke.bbox.maxX>b.maxX+margin||stroke.bbox.minY<b.minY-margin||stroke.bbox.maxY>b.maxY+margin)continue;
      // Writing along the outside edge is not an edit of the contained mark.
      const cx=(stroke.bbox.minX+stroke.bbox.maxX)/2,cy=(stroke.bbox.minY+stroke.bbox.maxY)/2;
      if(cx<=b.minX+size*.08||cx>=b.maxX-size*.08||cy<=b.minY+size*.08||cy>=b.maxY-size*.08)continue;
      // A tap/jitter is ink, never a clear command.
      if(strokeLength(stroke)<size*.22||Math.hypot(stroke.bbox.maxX-stroke.bbox.minX,stroke.bbox.maxY-stroke.bbox.minY)<size*.18)continue;
      return {stroke:box,node};
    }
  }
  return null;
}

function diagonal(stroke) {
  const a=stroke.points[0],b=stroke.points.at(-1),length=Math.hypot(b.x-a.x,b.y-a.y);
  return markKind(stroke)==="line"&&Math.abs(b.x-a.x)>length*.2&&Math.abs(b.y-a.y)>length*.2;
}

function crossPair(a,b) {
  return crosses({a:a.points[0],b:a.points.at(-1),length:strokeLength(a),straight:diagonal(a)},
    {a:b.points[0],b:b.points.at(-1),length:strokeLength(b),straight:diagonal(b)});
}

function applyCheckboxMark(document,stroke,filter) {
  const target=checkboxTarget(document,stroke,filter);if(!target)return null;
  const box=target.stroke,kind=markKind(stroke),previous=box.checkbox;
  let state=kind==="check"||kind==="cross"?kind:"empty",sources=[stroke],consume=[];
  if(kind==="line"){
    const pending=previous.pending,gap=(stroke.startedAt??stroke.createdAt)-(pending?.createdAt??-Infinity);
    if(pending&&gap>=0&&gap<=MARK_GAP_MS&&crossPair(pending,stroke)){
      state="cross";sources=[pending,stroke];
    }else if(previous.state==="empty"){
      // The first arm of an X in an empty checkbox stays visible as real ink
      // until a second arm proves the mark. An unrelated line is never lost.
      const candidates=document.content.query(box.bbox).filter(item=>item.id!==box.id&&!item.primitive&&
        (!item.preserveInk||item.checkboxId===box.id)&&
        item.bbox.maxX>=box.bbox.minX&&item.bbox.minX<=box.bbox.maxX&&item.bbox.maxY>=box.bbox.minY&&item.bbox.minY<=box.bbox.maxY&&sameInkKind(item,stroke)&&
        filter?.(item)!==false&&(stroke.startedAt??stroke.createdAt)>=item.createdAt&&
        (stroke.startedAt??stroke.createdAt)-item.createdAt<=MARK_GAP_MS&&crossPair(item,stroke)&&
        checkboxTarget(document,item,filter)?.stroke===box).sort((a,b)=>b.createdAt-a.createdAt);
      if(!candidates.length){
        if(!diagonal(stroke))return null;
        // Keep the tentative arm as visible source ink, but never let a worker
        // format/replay it as a fresh clear command while the X is unfinished.
        stroke.checkboxId=box.id;stroke.preserveInk=true;
        return {...target,pending:true,changed:false};
      }
      const first=candidates[0];
      if(!require("./stroke-identity").canCombineSources([first,stroke],document.strokeLinks,document.strokeTags,document.flashcards,
        document.strokeWidthModifiers,document.fileLinks,document.strokeColorGroups,document.markdownEmbeds,document.contentReserves,document.webLinks))return null;
      state="cross";sources=[first,stroke];consume=[first.id];
    }
  }
  if(previous.state==="empty"&&state==="empty")return null;
  const source=require("./ink-sources").inkSources([stroke])[0];
  if(consume.length)document.removeStrokes(consume);
  const outlineCount=previous.outlineCount||1;
  box.checkbox={state,outlineCount,...(kind==="line"&&state==="empty"&&diagonal(stroke)?{pending:source}:{})};
  box.points=checkboxPoints(box.bbox,state);
  // Current source ink stays recoverable; repeated toggles never grow a
  // document-sized edit log inside an otherwise tiny geometric object.
  box.originalStrokes=[...(box.originalStrokes?.slice(0,outlineCount)||[]),...require("./ink-sources").inkSources(sources)];
  if(target.node){
    target.node.bbox=computeBBox(target.node.strokes.flatMap(item=>item.points));
    const cells=document.computeNodeCells(target.node),paddingCells=document.getPaddingCells();
    const {cellPairs,extractBoundary}=require("./geometry");
    target.node.vdb={cellSize:document.cellSize,paddingCells,cells:cellPairs(cells),
      boundary:cellPairs(extractBoundary(document.nodeBoundaryCells(target.node,cells,paddingCells)))};
    document.grid.registerCells(target.node.id,cells);
  }
  else document.grid.registerStroke(box.id,box.points);
  document.invalidateContent();
  return {...target,nodesChanged:Boolean(target.node)||consume.length>0,changed:true};
}

function normalizeCheckbox(raw) {
  if(!raw||!["empty","check","cross"].includes(raw.state))return null;
  const result={state:raw.state};
  if(Number.isInteger(raw.outlineCount)&&raw.outlineCount>0&&raw.outlineCount<=12)result.outlineCount=raw.outlineCount;
  const pending=Array.isArray(raw.pending?.points)&&raw.pending.points.length<=4096&&require("./geometry").createStroke(raw.pending.points,raw.pending);
  if(pending){if(Number.isFinite(raw.pending.startedAt))pending.startedAt=raw.pending.startedAt;result.pending=pending;}
  return result;
}

module.exports={MIN_CHECKBOX_CELLS,MAX_CHECKBOX_CELLS,fitCheckbox,checkboxPoints,checkboxTarget,applyCheckboxMark,normalizeCheckbox,markKind};
