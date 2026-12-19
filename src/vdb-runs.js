const { runsFromPairs } = require('../engine/geometry');

// Keep whole runs, including the ends outside the window. Truncating a run
// would add a vertical border at the clip and change the dash origin.
function visit(rows, size, box, add) {
  if (!box) { for (const row of rows) add(row); return; }
  let first=0, last=rows.length;
  while (first<last) {
    const mid=(first+last)>>>1;
    if ((rows[mid].cy+1)*size<box.minY) first=mid+1;
    else last=mid;
  }
  for (let i=first;i<rows.length;i++) {
    const run=rows[i];
    if (run.cy*size>box.maxY) break;
    if (run.start*size<=box.maxX && (run.end+1)*size>=box.minX) add(run);
  }
}

function updateRuns(layer, box, svg) {
  const coverage=layer.coverage;
  if (!coverage || coverage.box===box) return;
  const {size,color,runs:old}=coverage, runs=new Map();
  const rect=(run,edge)=>{
    const key=`${edge}:${run.cy}:${run.start}:${run.end}`;
    const item=old.get(key) || svg('rect',{
      class:edge?'graphite-vdb-cell':'graphite-vdb-occupied',
      x:run.start*size,y:run.cy*size,width:(run.end-run.start+1)*size,height:size,fill:color,
      'fill-opacity':edge?'0.12':'0.06',
      ...(edge?{stroke:color,'stroke-opacity':'0.85','stroke-width':'1'}:{})
    });
    runs.set(key,item);
  };
  visit(coverage.cells,size,box,run=>rect(run,false));
  visit(coverage.boundary,size,box,run=>rect(run,true));
  for (const [key,item] of old) if (!runs.has(key)) item.remove();
  let index=0;
  for (const item of runs.values()) {
    const sibling=layer.children[index++];
    if (!sibling) layer.appendChild(item);
    else if (sibling!==item) layer.insertBefore(item,sibling);
  }
  coverage.runs=runs;
  coverage.box=box;
}

function setSurface(layer, vdb, color, box, svg) {
  const old=layer.coverage, size=vdb?.cellSize || 32;
  const reuse=old && old.size===size && old.color===color;
  if (old) {
    if (!reuse) for (const item of old.runs.values()) item.remove();
    for (const item of old.bindings) item.remove();
  }
  // Store the sorted geometry on this rendering variant only. A filtered
  // interaction surface can differ from its document node even at the same id.
  layer.coverage={size,color,runs:reuse?old.runs:new Map(),bindings:[],
    cells:runsFromPairs(vdb?.cells),boundary:runsFromPairs(vdb?.boundary)};
  updateRuns(layer,box,svg);
}

function windowFor(box, zoom, previous) {
  if (!box || !(zoom>0) || ![box.minX,box.maxX,box.minY,box.maxY].every(Number.isFinite) ||
      box.minX>=box.maxX || box.minY>=box.maxY) return null;
  const pad=192/zoom+1, guard=pad/3;
  if (previous && box.minX>=previous.minX+guard && box.minY>=previous.minY+guard &&
      box.maxX<=previous.maxX-guard && box.maxY<=previous.maxY-guard) return previous;
  return {minX:box.minX-pad,maxX:box.maxX+pad,minY:box.minY-pad,maxY:box.maxY+pad};
}

module.exports={setSurface,updateRuns,windowFor};
