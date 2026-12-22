const {computeBBox,rasterizeStroke}=require('../geometry');
const {svgNumber,smoothDisplayTurn}=require('../../src/stroke-path');
const {prepareStrokePath}=require('../../src/ink-outline');
const {equalTree,stringify,utf8,join,sha,inflate}=require('./primitives');
const {baseStrokeWidth}=require('../ink-style');

// Unknown geometry and unfinished recognition must survive a Compact save
// verbatim, including fields introduced by a newer editor.
const ordinary=new Set(['id','points','bbox','createdAt','startedAt','originIds','color','ink','inkDynamics',
  'writingText','manualTransform','ellipseExclusions','ellipseGrowthBound']);
function eligible(s){
  const {ink,inkDynamics:d}=s;
  return Object.keys(s).every(k=>ordinary.has(k))&&(!s.originIds||Array.isArray(s.originIds))&&
    (!ink||ink.version===1&&['standard','handwriting'].includes(ink.penType)&&
      Object.keys(ink).every(k=>['version','penType','width','color'].includes(k)))&&
    (!d||ink?.penType==='handwriting'&&d.version===1&&d.profile==='handwriting-v1'&&['pressure','velocity'].includes(d.source)&&
      Object.keys(d).every(k=>['version','profile','source','factors'].includes(k))&&Array.isArray(d.factors)&&
      d.factors.length===s.points.length&&d.factors.every(Number.isFinite))&&!s.points.some(p=>p.move);
}
const offsets=[0,1,-1,2,-2,3,-3,4,-4,5,-5];
function coordinate(a,b,c,min,max){
  if(b===min||b===max||Number.isInteger(b*4096))return b;
  const center=Math.round(b*4096),value=svgNumber(b),left=svgNumber((a+b)/2),right=svgNumber((b+c)/2);
  for(const offset of offsets){
    const v=(center+offset)/4096;
    if(v>min&&v<max&&Math.abs(v-b)<=.0005&&svgNumber(v)===value&&
      svgNumber((a+v)/2)===left&&svgNumber((v+c)/2)===right)return v;
  }
  return b;
}
function turn(points,i){return smoothDisplayTurn(points[i-1],points[i],points[i+1]);}

// Called only for complete, packable strokes inside a single ink block. Freeze
// every accepted grid value. A neighbour can make another coordinate eligible;
// publish only a fixed point, never a sequence of small changes over saves.
function compactStroke(stroke,cellSize,width){
  const src=stroke.points,n=src.length;
  let extent=0;
  for(let i=1;i<n;i++)extent+=Math.abs(src[i].x-src[i-1].x)+Math.abs(src[i].y-src[i-1].y);
  // Bound work in the grid walker even for very large imported coordinates.
  if(extent>cellSize*32768)return src;
  const box=computeBBox(src),points=src.slice();
  for(let pass=0;pass<4;pass++){
    let changed=false;
    for(let i=1;i<n-1;i++){
      const a=points[i-1],b=points[i],c=points[i+1];
      const x=coordinate(a.x,b.x,c.x,box.minX,box.maxX),y=coordinate(a.y,b.y,c.y,box.minY,box.maxY);
      if(x===b.x&&y===b.y)continue;
      points[i]={...b,x,y};
      for(let k=Math.max(1,i-1);k<=Math.min(n-2,i+1);k++)if(turn(src,k)!==turn(points,k)){
        points[i]=b;break;
      }
      if(points[i]!==b)changed=true;
    }
    if(changed)continue;
    if(!pass||!equalTree(box,computeBBox(points)))return src;
    if(!equalTree([...rasterizeStroke(src,cellSize)],[...rasterizeStroke(points,cellSize)]))return src;
    const next={...stroke,points};
    if(prepareStrokePath(stroke).d!==prepareStrokePath(next).d)return src;
    if(width!==baseStrokeWidth(stroke)&&prepareStrokePath(stroke,width).d!==prepareStrokePath(next,width).d)return src;
    return points;
  }
  return src;
}

// Include every input to the visual checks in the reuse decision, including
// stroke boundaries, pending status and the cell size. Keep only compressed
// data between jobs; recover approved coordinates from it on a cache hit.
async function compactGroup(writer,id,items,points,plain,cellSize,widths){
  const candidates=[];let offset=0;
  for(const {s,finished,n} of items){
    if(finished&&n>=5&&n===s.points.length&&eligible(s))
      candidates.push({s,offset,n,width:widths?.width(s)??baseStrokeWidth(s)});
    offset+=n;
  }
  if(!candidates.length)return {};
  const context=stringify([cellSize,candidates.map(({s,offset,n,width})=>[offset,n,width,s.ink,s.inkDynamics])]);
  const key='compact:'+await sha(join([plain,utf8(context)])),old=writer.previous?.blocks.get(id);
  if(old?.key===key&&writer.previous.raw===writer.raw&&await sha(old.data)===old.hash){
    if(!old.changed)return {key};
    const data=old.mode==='raw'?old.data:await inflate(old.data,old.length);
    const stored=old.transform?require('./columns').decodeColumns(data,old.count):require('./points').decodePoints(data);
    const edits=[];
    for(const {s,offset,n} of candidates){
      const next=stored.slice(offset,offset+n);
      if(!equalTree(next,s.points))edits.push([s,next]);
    }
    return {key,edits};
  }
  let alternative;const edits=[];
  for(const {s,offset,n,width} of candidates){
    const next=compactStroke(s,cellSize,width);
    if(next===s.points)continue;
    alternative??=points.slice();
    for(let i=0;i<n;i++)alternative[offset+i]=next[i];
    edits.push([s,next]);
  }
  return {key,alternative,edits};
}
module.exports={compactGroup};
