// Browser worker, bundled into main.js. Never take ownership of document
// buffers: these are private packed samples, in document order, for one tile.
import { handwritingStroke, prepareStrokePath, PreviewOutline } from './ink-outline';
const paths = new Map();
let pathBytes = 0, surface;

// During motion use round, tapered sweeps directly in Path2D. Constructing and
// parsing a string with two SVG arcs for every pair dominates cold tiles. The
// two tangents join the endpoint disks; a contained disk adds no new area.
function sweep(a,b,width,{path}) {
  const r=width*a.factor/2, s=width*b.factor/2;
  const dx=b.x-a.x, dy=b.y-a.y, distance=Math.hypot(dx,dy);
  if(distance<=Math.abs(r-s)+1e-10){
    const p=s>r?b:a, radius=Math.max(r,s);
    path.moveTo(p.x+radius,p.y);path.arc(p.x,p.y,radius,0,2*Math.PI);
  }else{
    const angle=Math.atan2(dy,dx), tangent=Math.acos((r-s)/distance);
    const start=angle-tangent,end=angle+tangent;
    path.moveTo(a.x+r*Math.cos(start),a.y+r*Math.sin(start));
    path.arc(b.x,b.y,s,start,end);path.arc(a.x,a.y,r,end,start+2*Math.PI);
  }
  path.closePath();
}
const preview=new PreviewOutline({reset(){this.path=new Path2D();},data(){return this.path;}},sweep);

function geometry(item, samples, tile) {
  const stroke = item.stroke;
  const moving = !tile.exact && handwritingStroke(stroke);
  const key = moving ? `${item.token}:${tile.scale}` : item.token;
  const hit = paths.get(key);
  if (hit) {
    paths.delete(key); paths.set(key,hit);
    return hit;
  }
  if (!stroke.symbol && !stroke.arrow) {
    const points = stroke.points = [], factors = [];
    for (let i=item.start; i<item.end; i+=4) {
      points.push({x:samples[i],y:samples[i+1],move:!!samples[i+2]});
      if (stroke.inkDynamics) factors.push(samples[i+3]);
    }
    if (stroke.inkDynamics) stroke.inkDynamics.factors = factors;
  }
  let entry;
  if(moving){
    const path=preview.path(stroke,item.width,1,0,0,null,.1/tile.scale);
    entry={path,outline:true,bytes:256+stroke.points.length*512};
  }else{
    const {d,outline} = prepareStrokePath(stroke,item.width);
    entry = {path:new Path2D(d),outline,bytes:256+d.length*2};
  }
  paths.set(key,entry); pathBytes += entry.bytes;
  // The native path allocation isn't directly measurable. Bound its proxy
  // separately from the main thread's exact RGBA residency accounting.
  while (pathBytes>16*1024*1024) {
    const key=paths.keys().next().value;
    pathBytes-=paths.get(key).bytes; paths.delete(key);
  }
  return entry;
}

self.onmessage = ({data}) => {
  const {id,tile,items,samples,size,pad} = data;
  try {
    const side = size+2*pad;
    surface ||= new OffscreenCanvas(side,side);
    const ctx=surface.getContext('2d');
    ctx.resetTransform(); ctx.clearRect(0,0,side,side);
    ctx.setTransform(tile.scale,0,0,tile.scale,pad-tile.left,pad-tile.top);
    ctx.lineJoin=ctx.lineCap='round';
    for (const item of items) {
      const {path,outline}=geometry(item,samples,tile);
      if (outline || ['•','■'].includes(item.stroke.symbol?.value)) {
        ctx.fillStyle=item.color; ctx.fill(path);
      }
      if (!outline) {
        ctx.lineWidth=item.width; ctx.strokeStyle=item.color; ctx.stroke(path);
      }
    }
    if (ctx.isContextLost?.()) throw Error('Lost ink tile context');
    const bitmap=surface.transferToImageBitmap();
    self.postMessage({id,bitmap},[bitmap]);
  } catch (error) { self.postMessage({id,error:String(error)}); }
};
