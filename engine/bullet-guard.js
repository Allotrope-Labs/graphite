// A permissive physical sanity check, not a prescribed bullet gesture. Look
// for ONE substantial round trip; subsequent hatching may be completely chaotic.
// No pen-up gap is ever used to close a loop.
const { penPaths, samplePath } = require("./gesture-tokens");
// Measure the whole marker in canvas pixels, before any template scaling.
const MAX_BULLET_SIZE_PX = 20;
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);

function bulletMotion(strokes, cellSize = 32) {
  const paths=penPaths(strokes),all=paths.flat();
  if(!all.length)return {tap:false,loop:false};
  const xs=all.map(p=>p.x),ys=all.map(p=>p.y);
  const width=Math.max(...xs)-Math.min(...xs),height=Math.max(...ys)-Math.min(...ys),size=Math.max(width,height);
  if(size>MAX_BULLET_SIZE_PX)return {tap:false,loop:false};
  const length=paths.reduce((s,p)=>s+p.slice(1).reduce((n,q,i)=>n+distance(p[i],q),0),0);
  // A tap is actual near-stationary ink, not a small densely written letter.
  const tap=paths.length===1&&size<=Math.min(1.5,cellSize*.06)&&length<=Math.max(.5,size*2.5);
  if(tap||size<.5)return {tap,loop:false};
  for(const raw of paths){
    if(raw.length<5)continue;
    const p=samplePath(raw,Math.min(129,Math.max(49,Math.ceil(length/size*16))));
    for(let i=0;i<p.length-7;i++){
      let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity,travel=0,area=0;
      for(let j=i;j<p.length;j++){
        const q=p[j];minX=Math.min(minX,q.x);maxX=Math.max(maxX,q.x);minY=Math.min(minY,q.y);maxY=Math.max(maxY,q.y);
        if(j>i){travel+=distance(p[j-1],q);area+=(p[j-1].x-p[i].x)*(q.y-p[i].y)-(q.x-p[i].x)*(p[j-1].y-p[i].y);}
        if(j-i<7)continue;
        const w=maxX-minX,h=maxY-minY,span=Math.max(w,h),gap=distance(p[i],p[j]);
        if(w<width*.7||h<height*.7||Math.min(w,h)<span*.3||gap>span*.38||travel<span*2||travel>span*6)continue;
        // Signed enclosed area rejects retraces, bow-ties and zigzags. Closure
        // and area are local to this subpath, so an outline + inner fill passes.
        if(Math.abs(area)/2<w*h*.42)continue;
        const cx=(minX+maxX)/2,cy=(minY+maxY)/2;
        let turn=0,absolute=0;
        for(let k=i+1;k<=j;k++){
          const a=p[k-1],b=p[k];
          if(Math.hypot((a.x-cx)/w,(a.y-cy)/h)<.12||Math.hypot((b.x-cx)/w,(b.y-cy)/h)<.12)continue;
          const delta=Math.atan2((a.x-cx)*(b.y-cy)-(a.y-cy)*(b.x-cx),(a.x-cx)*(b.x-cx)+(a.y-cy)*(b.y-cy));
          turn+=delta;absolute+=Math.abs(delta);
        }
        if(Math.abs(turn)>Math.PI*1.45&&Math.abs(turn)>absolute*.68)return {tap:false,loop:true};
      }
    }
  }
  return {tap:false,loop:false};
}

module.exports={bulletMotion,MAX_BULLET_SIZE_PX};
