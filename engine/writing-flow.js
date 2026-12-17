const { samePaperRegion } = require("./paper");
const { sameInkKind } = require("./comment-ink");

const WRITING_SETTLE_MS = 350;
const FLOW_GAP_MS = 1800;
const extent = s => Math.max(s.bbox.maxX-s.bbox.minX,s.bbox.maxY-s.bbox.minY);
const start = s => s.startedAt ?? s.createdAt;

function endpointsMeet(a,b) {
  const radius=Math.max(4,Math.min(12,Math.min(extent(a),extent(b))*.3));
  return [a.points[0],a.points.at(-1)].some(p=>[b.points[0],b.points.at(-1)]
    .some(q=>Math.hypot(p.x-q.x,p.y-q.y)<=radius));
}

// Infer a writing run from actual spatial progression, not merely fast input.
// Endpoint-connected box sides and isolated diagram strokes are not words.
function writingContext(stroke, content, options = {}) {
  const cell=options.cellSize||32,a=stroke.bbox,size=extent(stroke),height=a.maxY-a.minY;
  if(stroke.writingText)return {text:true,peers:[]};
  const peers=[];
  if(size>cell*8)return {text:false,peers};
  for(const other of content){
    if(other.id===stroke.id||other.primitive||!sameInkKind(stroke,other)||!samePaperRegion(stroke,other,options.canvas))continue;
    const b=other.bbox,h=b.maxY-b.minY,s=extent(other);
    if(other.writingText&&height<cell*.2&&size<=Math.max(cell*3,h*1.5)&&
      a.minY>=b.minY-cell*.3&&a.maxY<=b.maxY+cell*.3&&
      Math.max(0,a.minX-b.maxX,b.minX-a.maxX)<cell){peers.push(other);continue;}
    if(height<cell*.2)continue;
    if(h<cell*.2||s>cell*8||size>s*2.4||s>size*3)continue;
    const gap=Math.max(0,start(stroke)-other.createdAt,start(other)-stroke.createdAt);
    // Existing text can protect a later insertion too, but fresh unclassified
    // ink needs a real temporal flow as well as the same writing line.
    if(!other.writingText&&gap>FLOW_GAP_MS)continue;
    const overlap=Math.min(a.maxY,b.maxY)-Math.max(a.minY,b.minY);
    const sameLine=overlap>Math.min(height,h)*.35&&Math.abs(a.maxY-b.maxY)<Math.max(cell*.7,Math.max(height,h)*.6);
    const dx=Math.max(0,a.minX-b.maxX,b.minX-a.maxX);
    if(!stroke.writingText&&!other.writingText){
      const overlapX=Math.min(a.maxX,b.maxX)-Math.max(a.minX,b.minX);
      // Crossing/overlaid pen paths belong to a possible diagram glyph, not
      // evidence of horizontal writing progression. Existing words still
      // protect their later stems, dots and crossbars.
      if(overlapX>Math.min(a.maxX-a.minX,b.maxX-b.minX)*.3)continue;
    }
    const advance=Math.abs((a.minX+a.maxX-b.minX-b.maxX)/2);
    const inline=sameLine&&dx<=Math.max(cell*.8,Math.min(height,h)*.7)&&
      advance>Math.max(cell*.25,Math.min(size,s)*.28);
    const nextLine=other.writingText&&gap<=FLOW_GAP_MS&&
      a.minY>=b.minY+Math.min(height,h)*.65&&a.minY-b.maxY<Math.max(height,h)&&
      Math.abs(a.minX-b.minX)<cell*5;
    if((inline||nextLine)&&(!endpointsMeet(stroke,other)||other.writingText)){
      if(!other.writingText && options.symbolPair?.(stroke,other))continue;
      peers.push(other);
    }
  }
  // Circling an existing word can look like an inline advance between its
  // two halves. Only a recognized loop covering actual prior ink overrides
  // writing protection. An adjacent letter O still belongs to the line.
  if (peers.length && Math.min(a.maxX-a.minX,height) >= cell*3 && peers.some(({bbox:b}) =>
      a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY)) {
    const { detectEllipse, ellipseStrokeCoverage } = require("./primitives");
    const loop = detectEllipse(stroke, options);
    if (loop && peers.some(peer => peer.createdAt <= start(stroke) &&
        ellipseStrokeCoverage(loop.ellipse, peer) + 1e-9 >= require("./stroke-selection").ELLIPSE_SELECTION_RATIO)) {
      return {text:false,peers:[]};
    }
  }
  return {text:peers.length>0,peers};
}

function markWriting(strokes) {
  let changed=0;
  for(const stroke of strokes){
    if(stroke.primitive||stroke.writingText)continue;
    stroke.writingText=true;
    delete stroke.pendingPrimitive;
    delete stroke.writingPending;
    changed++;
  }
  return changed;
}

function uncertainPrimitive(stroke, options = {}) {
  // Small letter-scale completed contours need a short look-ahead even on a
  // blank page. Large standalone figures and long flicks retain pen-up speed.
  return extent(stroke)<(options.cellSize||32)*4;
}

module.exports={WRITING_SETTLE_MS,writingContext,markWriting,uncertainPrimitive};
