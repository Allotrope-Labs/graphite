const { bboxOfStrokes, expandBBox } = require('./geometry');
const { visualInk, inkIntersects } = require('./stroke-selection');
const { pointInPolygon, containsStroke } = require('./tools/geometry');

// The upper edge of a surrounding frame may sit in the search strip. Its
// lower edge is below the wave and must never set the text line's position.
function enclosesWave(stroke,wave) {
  if(stroke.primitive!=='rectangle' && !(stroke.primitive==='ellipse' && stroke.ellipse))return false;
  return containsStroke({primitive:stroke.primitive,ellipse:stroke.ellipse,strokes:[stroke]},wave);
}

// Measure against the baseline, not the individual crests. Otherwise the
// bottoms of equally high letters would appear to be on different lines.
function profile(stroke,axis) {
  const {points}=visualInk(stroke);
  let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity,foot;
  // A g or y can dip below the wave. Use the centre of the actual ink,
  // weighted by length so a pause or a dense tablet stream has no extra vote.
  let length=0,moment=0,previous;
  for(let i=0;i<points.length;i++){
    const p=points[i],x=p.x*axis.x+p.y*axis.y,y=p.x*axis.y-p.y*axis.x;
    left=Math.min(left,x);right=Math.max(right,x);
    if(y<bottom){bottom=y;foot=x;}
    top=Math.max(top,y);
    if(i && !p.move){
      const d=Math.hypot(p.x-points[i-1].x,p.y-points[i-1].y);
      length+=d;moment+=d*(previous+y)/2;
    }
    previous=y;
  }
  const level=length ? moment/length : (bottom+top)/2;
  return {stroke,left,right,bottom,foot,level,top,width:right-left,height:top-bottom,center:(left+right)/2};
}

function handwrittenLoop(stroke) {
  const {points,bbox}=visualInk(stroke);
  if(stroke.primitive || points.length<4 || points.some(p=>p.move))return false;
  const size=Math.min(bbox.maxX-bbox.minX,bbox.maxY-bbox.minY);
  return size>0 && Math.hypot(points[0].x-points.at(-1).x,points[0].y-points.at(-1).y)<=size*.22;
}

function isDot(s,cell) {
  return s.width<=cell*.38 && s.height<=cell*.35 && s.width<=s.height+cell*.22;
}

// The top of an i can be well below the tallest letter in a joined stroke.
// Match the lower end of a dot/flick to a local peak, not the word's box or
// the nearest point on a neighbouring ascender. Pen lifts split the path.
function dotAboveStem(base,mark,cell,axis) {
  if(mark.bottom<=base.level || base.height<cell*.25)return false;
  const reach=cell*.9,drift=cell*.3;
  if(mark.bottom>base.top+reach || mark.foot<base.left-drift || mark.foot>base.right+drift)return false;
  const {points}=visualInk(base.stroke);
  const height=p=>p.x*axis.y-p.y*axis.x;
  for(let i=0;i<points.length;i++){
    const p=points[i],x=p.x*axis.x+p.y*axis.y;
    if(Math.abs(x-mark.foot)>drift)continue;
    const y=height(p),gap=mark.bottom-y;
    if(y<base.level || gap<0 || gap>reach)continue;
    const before=i>0 && !p.move,after=i+1<points.length && !points[i+1].move;
    if(!before && !after)continue;
    if(before && height(points[i-1])>y)continue;
    if(after && height(points[i+1])>y)continue;
    return true;
  }
  return false;
}

// Detached ink must belong to this glyph. A dot can be the lower contact
// (! ? : ;) or the upper one (i j); a breve is wider but shallow and centred.
function companion(base,mark,cell,axis) {
  const gap=mark.bottom-base.top;
  // A dot drawn with a quick flick can be slightly taller than a tap.
  const flick=mark.width<=cell*.3 && mark.height<=cell*.4;
  if(!isDot(base,cell) && (isDot(mark,cell) || flick))return dotAboveStem(base,mark,cell,axis);
  if(gap<0)return false;
  const scale=Math.max(cell,base.height),offset=Math.abs(mark.center-base.center);
  if(isDot(base,cell)){
    if(isDot(mark,cell))return offset<=cell*.32 && gap<=cell*1.15;
    // On a slanted ! the dot lines up with the foot, not the stem's centre.
    if(mark.height>=cell*.85 && mark.height<=cell*2.5 && mark.width<=mark.height*.55 &&
      Math.abs(mark.foot-base.center)<=cell*.25 && gap<=cell*1.1)return true;
    const narrow=mark.width<=cell*.35 && offset<=cell*.25;
    return mark.height>=cell*.45 && mark.height<=cell*2.5 && mark.width<=mark.height*1.15 &&
      gap<=Math.max(cell*(narrow ? .85 : .55),mark.height*.45) && offset<=Math.max(cell*.28,mark.width*.4);
  }
  if(base.height<cell*.25 || gap>Math.min(cell,scale*.65))return false;
  // A short apostrophe may sit just above the following cursive letter.
  if(gap<=cell*.2 && mark.width<=scale*.4 && mark.height<=scale*.5 && offset<=base.width*.5)return true;
  const cap=base.width<scale*.4 && mark.width<=scale*1.4 && gap<=scale*.22;
  return (cap || mark.width<=Math.min(base.width*1.15,scale*1.1)) && mark.height<=scale*.42 &&
    offset<=Math.max(scale*.25,base.width*.35) && gap<=scale*.45;
}

function nearestRow(hits,cell) {
  // Estimate the row from the closest band of ink, not the single lowest
  // point or the entire strip (which can contain a much denser upper row).
  hits.sort((a,b)=>a.level-b.level);
  // Keep low dots selectable, but don't let a run of punctuation outvote
  // the letters. Anchor on a body only if its foot reaches the closest band.
  const slack=cell*.65;
  const body=hits.find(p=>!isDot(p,cell) && p.bottom<=hits[0].level+slack && p.level<=hits[0].level+cell*1.5);
  const line=body ? hits.filter(p=>!isDot(p,cell) && p.level<=body.level+cell) : [hits[0]];
  const middle=Math.floor(line.length/2);
  const level=(line[middle].level+line[line.length-1-middle].level)/2;
  const bottom=line.sort((a,b)=>a.bottom-b.bottom)[line.length-1-middle].bottom;
  // Tall ascenders can reach above the band if their feet are on the line.
  // Detached dots above it need a matching letter, not just an empty gap.
  hits.sort((a,b)=>a.bottom-b.bottom || b.height-a.height);
  const row=[];
  for(const hit of hits){
    if(hit.bottom>level+slack)break;
    if(hit.level>level+slack && hit.bottom>level+cell*.4)continue;
    if(hit.bottom>bottom+slack && hit.width<cell*.35 && hit.height<cell*.35)continue;
    // A low comma can graze the box of a neighbouring stem. For strokes
    // above the line, require one to cover the other's centre to block it.
    if(hit.bottom>level && row.some(p=>hit.bottom>p.top && Math.abs(hit.center-p.center)<=Math.max(hit.width,p.width)/2))continue;
    row.push(hit);
  }
  return row;
}

function nearestWaveInk(seeds,axis,cell,query) {
  const selected=new Set();
  if(!seeds.length)return selected;
  const profiles=new Map();
  const measure=s=>{
    if(!profiles.has(s))profiles.set(s,profile(s,axis));
    return profiles.get(s);
  };
  const row=nearestRow(seeds.map(measure),cell);
  const bounds=bboxOfStrokes(row.map(({stroke})=>visualInk(stroke)));
  const nearby=query(expandBBox(bounds,cell*1.5));
  for(const {stroke} of row)selected.add(stroke);
  for(const base of row){
    const loop=handwrittenLoop(base.stroke),outline=visualInk(base.stroke);
    for(const other of nearby){
      if(selected.has(other))continue;
      const part=measure(other);
      if(part.right<base.left-cell*.5 || part.left>base.right+cell*.5)continue;
      if(loop){
        if(part.bottom>=base.bottom && part.top<=base.top && part.left>=base.left && part.right<=base.right &&
          visualInk(other).points.every(p=>pointInPolygon(p,outline.points)))selected.add(other);
        continue;
      }
      // Only a direct crossbar or detached mark can complete a letter. It
      // cannot itself start a new search through unrelated touching ink.
      const crossing=part.top<=base.top+cell*.25 && part.bottom>=base.bottom-cell*.25 && inkIntersects(base.stroke,other,1e-5);
      if(crossing || companion(base,part,cell,axis))selected.add(other);
    }
  }
  return selected;
}

module.exports={nearestWaveInk,enclosesWave};
