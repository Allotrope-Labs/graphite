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

// A handwritten serif often has two humps. Treat the whole pen contact as
// one bar and measure its height at the stem, not at the ends of the humps.
function serifJunction(stem,bar,cell) {
  const {minX,minY,maxX,maxY}=stem.bbox,height=maxY-minY;
  if(height<cell*.65 || maxX-minX>height*.52)return;
  const first=stem.points[0],last=stem.points.at(-1);
  if(Math.abs(first.y-last.y)<height*.7)return;
  const box=bar.bbox,width=box.maxX-box.minX;
  if(width<.2*height || width>2.6*height || box.maxY-box.minY>width*.5 ||
    Math.abs(bar.points[0].x-bar.points.at(-1).x)<width*.8)return;
  const [top,bottom]=first.y<last.y?[first,last]:[last,first];
  for(const end of [top,bottom]){
    if(Math.min(end.x-box.minX,box.maxX-end.x)<Math.max(2,width*.13))continue;
    for(let i=1;i<bar.points.length;i++){
      const a=bar.points[i-1],b=bar.points[i];
      if(a.x===b.x || end.x<Math.min(a.x,b.x) || end.x>Math.max(a.x,b.x))continue;
      const y=a.y+(b.y-a.y)*(end.x-a.x)/(b.x-a.x);
      if(Math.abs(y-end.y)<=Math.max(4,height*.21))return end===top?'top':'bottom';
    }
  }
}

// A T meets the interior of its cap. An I has the same junction at both
// ends, in any drawing order. An F meets the interior of its stem.
// Check those junctions on pen coordinates, before snapping can move the
// junction to an endpoint. Two sides meeting at a corner are still ambiguous.
function crossbarPeers(stroke, nearby, options) {
  const cell=options.cellSize||32;
  if(extent(stroke)>8*cell || extent(stroke)<cell*.3)return [];
  const recent=nearby.filter(s=>s.id!==stroke.id && s.createdAt<=start(stroke) &&
    start(stroke)-s.createdAt<=FLOW_GAP_MS && !s.manualTransform && !s.preserveInk &&
    (!s.primitive || (s.primitive==='line'||s.primitive==='angle') && s.originalStrokes?.length) &&
    sameInkKind(stroke,s) && samePaperRegion(stroke,s,options.canvas))
    .sort((a,b)=>b.createdAt-a.createdAt).slice(0,2);
  if(!recent.length)return [];
  // Prefer a complete I before trying either pair: when the stem comes last,
  // both bars may already have been straightened independently.
  const groups=recent.map(peer=>[peer]);
  if(recent.length===2)groups.unshift(recent);
  for(const peers of groups){
    const sources=[stroke,...peers.flatMap(item=>item.originalStrokes || [item])];
    if(sources.length>3 || sources.some(s=>!s.bbox || extent(s)>8*cell || s.points.some(p=>p.move)))continue;
    for(const stem of sources){
      const ends=sources.filter(s=>s!==stem).map(bar=>serifJunction(stem,bar,cell));
      if(ends.length===1 ? ends[0] : ends.includes('top') && ends.includes('bottom'))return peers;
    }
  }
  const {simplifyPoints}=require('./primitives');
  const lines=[];
  for(const item of [stroke,...recent]){
    if(extent(item)>8*cell)return [];
    for(const source of item.originalStrokes || [item]){
      const p=source.points;
      if(!source.bbox || p.some(q=>q.move))return [];
      const sample=p.length<=96?p:Array.from({length:96},(_,i)=>p[Math.round(i*(p.length-1)/95)]);
      const vertices=simplifyPoints(sample,Math.max(1.5,extent(source)*.09));
      if(vertices.length<2 || lines.length+vertices.length-1>3)return [];
      for(let i=1;i<vertices.length;i++){
        const a=vertices[i-1],b=vertices[i],dx=Math.abs(a.x-b.x),dy=Math.abs(a.y-b.y);
        if(Math.min(dx,dy)>.3*Math.max(dx,dy))return [];
        lines.push(dx>dy ? {left:Math.min(a.x,b.x),right:Math.max(a.x,b.x),y:(a.y+b.y)/2,width:dx} :
          {top:a.y<b.y?a:b,bottom:a.y<b.y?b:a,height:dy});
      }
    }
    if(item===stroke)continue;
    const stem=lines.find(l=>l.height),bars=lines.filter(l=>l.width).sort((a,b)=>a.y-b.y);
    if(!stem || bars.length!==lines.length-1 || stem.height<.65*cell ||
      bars.some(b=>b.width<.22*stem.height || b.width>1.45*stem.height))continue;
    const {top,bottom,height}=stem,[cap,mid]=bars;
    if(!cap || Math.abs(cap.y-top.y)>.17*height)continue;
    const peers=recent.slice(0,recent.indexOf(item)+1);
    if(!mid && Math.min(top.x-cap.left,cap.right-top.x)>=.18*cap.width)return peers;
    if(!mid || Math.abs(cap.left-top.x)>.22*height)continue;
    const t=(mid.y-top.y)/height,x=top.x+t*(bottom.x-top.x);
    if(t>=.25 && t<=.75 && Math.abs(mid.left-x)<=.22*height && mid.right>x+.16*height)return peers;
  }
  return [];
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

module.exports={WRITING_SETTLE_MS,writingContext,markWriting,uncertainPrimitive,crossbarPeers};
