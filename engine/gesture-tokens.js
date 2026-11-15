// Ordered pen trajectories. Sampling is by travelled distance, never by time
// or event count; a pen-up is a boundary, not a segment of the gesture.
const { simplifyPoints } = require("./primitives");
const DIRECTIONS = ["R", "DR", "D", "DL", "L", "UL", "U", "UR"];
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
const angleDelta = (a,b) => Math.atan2(Math.sin(b-a),Math.cos(b-a));

function penPaths(strokes) {
  const paths=[];
  for(const stroke of strokes || []) {
    let path=[];
    for(const raw of stroke.points || stroke) {
      if(raw.move && path.length){paths.push(path);path=[];}
      const point={x:raw.x ?? raw[0],y:raw.y ?? raw[1]};
      if(!Number.isFinite(point.x)||!Number.isFinite(point.y))continue;
      if(!path.length||distance(path.at(-1),point)>1e-6)path.push(point);
    }
    if(path.length)paths.push(path);
  }
  return paths;
}

function samplePath(path,count=24) {
  const lengths=[0];
  for(let i=1;i<path.length;i++)lengths.push(lengths.at(-1)+distance(path[i-1],path[i]));
  let segment=1;
  return Array.from({length:count},(_,i)=>{
    if(path.length===1)return {...path[0]};
    const at=lengths.at(-1)*i/(count-1);
    while(segment<path.length-1&&lengths[segment]<at)segment++;
    const a=path[segment-1],b=path[segment],u=(at-lengths[segment-1])/(lengths[segment]-lengths[segment-1]||1);
    return {x:a.x+(b.x-a.x)*u,y:a.y+(b.y-a.y)*u};
  });
}

function tokenizeGesture(strokes) {
  const raw=penPaths(strokes);
  if(!raw.length||raw.length>12)return null;
  const points=raw.flat();
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const p of points){minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);}
  const width=maxX-minX,height=maxY-minY,size=Math.max(width,height,1e-6);
  const normalize=p=>({x:(p.x-minX)/size,y:(p.y-minY)/size});
  const paths=raw.map(path=>{
    const sampled=samplePath(path).map(normalize);
    const vertices=simplifyPoints(path,Math.max(.25,size*.035)).map(normalize);
    const segments=[],turns=[];
    for(let i=1;i<vertices.length;i++){
      const a=vertices[i-1],b=vertices[i],length=distance(a,b),angle=Math.atan2(b.y-a.y,b.x-a.x);
      if(length<.025)continue;
      // Keep neighbouring direction bins stable around their shared boundary.
      const previous=segments.at(-1);
      const direction=previous&&Math.abs(angleDelta(previous.angle,angle))<Math.PI/12
        ? previous.direction : ((Math.round(angle/(Math.PI/4))%8)+8)%8;
      if(previous){const value=angleDelta(previous.angle,angle);turns.push(value);}
      segments.push({angle,direction,length});
    }
    const length=path.slice(1).reduce((sum,p,i)=>sum+distance(path[i],p),0)/size;
    return {sampled,vertices,segments,turns,length,closed:distance(path[0],path.at(-1))/size<.18,
      tokens:segments.map(s=>DIRECTIONS[s.direction])};
  });
  return {paths,size,width:width/size,height:height/size,aspect:width/Math.max(height,1e-6),
    length:paths.reduce((sum,p)=>sum+p.length,0)};
}

// Dynamic alignment tolerates extra slow/jittery pen samples but preserves
// the direction and order of meaningful runs, including between pen paths.
function pathCost(a,b,closed=false) {
  let best=Infinity;
  const count=a.sampled.length;
  for(let shift=0;shift<(closed?count-1:1);shift+=closed?3:1){
    let previous=new Float64Array(count+1).fill(Infinity);previous[0]=0;
    for(let i=1;i<=count;i++){
      const row=new Float64Array(count+1).fill(Infinity);
      for(let j=Math.max(1,i-4);j<=Math.min(count,i+4);j++){
        const p=a.sampled[i-1],q=b.sampled[(j-1+shift)%count];
        const pa=a.sampled[Math.max(0,i-2)],qa=b.sampled[(Math.max(0,j-2)+shift)%count];
        const dx=p.x-pa.x,dy=p.y-pa.y,ex=q.x-qa.x,ey=q.y-qa.y;
        const norm=Math.hypot(dx,dy)*Math.hypot(ex,ey);
        const direction=norm>1e-8?(1-Math.max(-1,Math.min(1,(dx*ex+dy*ey)/norm)))*.1:0;
        row[j]=Math.hypot(p.x-q.x,p.y-q.y)+direction+
          Math.min(previous[j-1],previous[j]+.025,row[j-1]+.025);
      }
      previous=row;
    }
    best=Math.min(best,previous[count]/count);
  }
  return best;
}

function gestureDistance(candidate,reference,{cyclic=false}={}) {
  if(!candidate||!reference||candidate.paths.length!==reference.paths.length)return Infinity;
  if(Math.abs(Math.atan(candidate.aspect)-Math.atan(reference.aspect))>.55)return Infinity;
  let score=0;
  for(let i=0;i<candidate.paths.length;i++){
    const a=candidate.paths[i],b=reference.paths[i];
    if(Math.abs(Math.log((a.length+.02)/(b.length+.02)))>1.2)return Infinity;
    score+=pathCost(a,b,cyclic&&a.closed&&b.closed)+Math.min(.15,Math.abs(a.length-b.length)*.025);
  }
  return score/candidate.paths.length;
}

module.exports={DIRECTIONS,penPaths,samplePath,tokenizeGesture,gestureDistance,angleDelta};
