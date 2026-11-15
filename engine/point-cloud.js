// $P+ adaptation from the supplied PointCloudRecognizerPlus.cs / Gesture.cs.
// Copyright (c) 2017 Radu-Daniel Vatavu. BSD-3-Clause; see docs/THIRD_PARTY_NOTICES.md.
// Stroke-aware resampling/angles and centroid translation; uniform scale only.
const N = 32;
const d = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
function prepareCloud(strokes) {
  const paths=strokes.map(s=>(s.points||s).map(p=>({x:p.x??p[0],y:p.y??p[1]}))).filter(s=>s.length);
  if(!paths.length)return null;
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity,total=0;
  const lengths=paths.map(s=>s.reduce((sum,p,i)=>{minX=Math.min(minX,p.x);minY=Math.min(minY,p.y);maxX=Math.max(maxX,p.x);maxY=Math.max(maxY,p.y);return sum+(i?d(s[i-1],p):0);},0));
  total=lengths.reduce((a,b)=>a+b,0);const size=Math.max(maxX-minX,maxY-minY);
  if(size<1e-6||!Number.isFinite(size))return null;
  const counts=paths.map(()=>2);
  for(let left=N-counts.length*2;left>0;left--){let best=0;for(let i=1;i<paths.length;i++)if(lengths[i]/counts[i]>lengths[best]/counts[best])best=i;counts[best]++;}
  const cloud=[];
  paths.forEach((path,id)=>{
    const cumulative=[0];for(let i=1;i<path.length;i++)cumulative.push(cumulative.at(-1)+d(path[i-1],path[i]));
    let segment=1;const sampled=[];
    for(let i=0;i<counts[id];i++){
      const at=lengths[id]*i/(counts[id]-1);while(segment<path.length-1&&cumulative[segment]<at)segment++;
      const a=path[Math.max(0,segment-1)],b=path[Math.min(segment,path.length-1)];const u=path.length===1?0:(at-cumulative[segment-1])/(cumulative[segment]-cumulative[segment-1]||1);
      sampled.push({x:(a.x+(b.x-a.x)*u-minX)/size,y:(a.y+(b.y-a.y)*u-minY)/size,stroke:id,turn:0});
    }
    for(let i=1;i<sampled.length-1;i++){const a=sampled[i-1],b=sampled[i],c=sampled[i+1],norm=d(a,b)*d(b,c);
      if(norm>1e-10)sampled[i].turn=Math.acos(Math.max(-1,Math.min(1,((b.x-a.x)*(c.x-b.x)+(b.y-a.y)*(c.y-b.y))/norm)))/Math.PI;}
    cloud.push(...sampled);
  });
  const cx=cloud.reduce((s,p)=>s+p.x,0)/cloud.length,cy=cloud.reduce((s,p)=>s+p.y,0)/cloud.length;
  for(const p of cloud){p.x-=cx;p.y-=cy;}
  return {cloud,aspect:(maxX-minX)/Math.max(.001,maxY-minY),size,length:total/size,paths:paths.length};
}
function cloudDistance(a,b,coarse=false) {
  const directed=(source,target)=>{const matched=new Uint8Array(target.length);let sum=0,count=0;
    for(let j=0;j<source.length;j+=coarse?4:1){const p=source[j];let best=Infinity,index=0;
      for(let i=0;i<target.length;i++){const q=target[i],v=(p.x-q.x)**2+(p.y-q.y)**2+(coarse?0:((p.turn-q.turn)*.5)**2);if(v<best){best=v;index=i;}}
      sum+=Math.sqrt(best);matched[index]=1;count++;}
    if(!coarse)for(let i=0;i<target.length;i++)if(!matched[i]){let best=Infinity;const q=target[i];for(const p of source)best=Math.min(best,Math.hypot(p.x-q.x,p.y-q.y,(p.turn-q.turn)*.5));sum+=best;count++;}
    return sum/count;};
  // The reference $P+ takes the smaller directed cost, with unmatched recovery.
  return Math.min(directed(a,b),directed(b,a));
}
function matchCloud(candidate,templates,limit=8) {
  if(!candidate)return [];
  const shortlist=[];
  for(const template of templates){const ref=template.prepared;
    if(candidate.length/ref.length<.5||candidate.length/ref.length>2)continue;
    const aspect=Math.abs(Math.atan(candidate.aspect)-Math.atan(ref.aspect));if(aspect>.5)continue;
    const coarse=cloudDistance(candidate.cloud,ref.cloud,true)+aspect*.03;
    if(coarse<.16)shortlist.push({template,coarse});}
  return shortlist.sort((a,b)=>a.coarse-b.coarse).slice(0,limit).map(({template})=>({label:template.label,
    distance:cloudDistance(candidate.cloud,template.prepared.cloud)+Math.abs(candidate.paths-template.prepared.paths)*.012,template})).sort((a,b)=>a.distance-b.distance);
}
module.exports={prepareCloud,cloudDistance,matchCloud};
