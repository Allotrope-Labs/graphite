const { computeBBox } = require("./geometry");
const { simplifyPoints } = require("./primitives");

// Returning within 20% of the loop's size closes it. Arc-length sampling keeps
// the result independent of coalesced-event density and speed.
const STEP = 4;
const MIN_AREA = 64;
const MIN_LENGTH = 40;
const EPSILON = 1e-7;
const MAX_SAMPLES = 768;

function distance(a,b) { return Math.hypot(b.x-a.x,b.y-a.y); }
function cross(a,b) { return a.x*b.y-b.x*a.y; }
function overlaps(a,b) { return a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY; }

function onSegment(point,a,b) {
  return point.x >= Math.min(a.x,b.x)-EPSILON && point.x <= Math.max(a.x,b.x)+EPSILON &&
    point.y >= Math.min(a.y,b.y)-EPSILON && point.y <= Math.max(a.y,b.y)+EPSILON &&
    Math.abs((b.x-a.x)*(point.y-a.y)-(b.y-a.y)*(point.x-a.x)) <= EPSILON;
}

function segmentsTouch(a,b,c,d) {
  if(Math.max(a.x,b.x)+EPSILON < Math.min(c.x,d.x) || Math.max(c.x,d.x)+EPSILON < Math.min(a.x,b.x) ||
    Math.max(a.y,b.y)+EPSILON < Math.min(c.y,d.y) || Math.max(c.y,d.y)+EPSILON < Math.min(a.y,b.y)) return false;
  const side=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
  const ac=side(a,b,c),ad=side(a,b,d),ca=side(c,d,a),cb=side(c,d,b);
  return ((ac>=-EPSILON && ad<=EPSILON) || (ad>=-EPSILON && ac<=EPSILON)) &&
    ((ca>=-EPSILON && cb<=EPSILON) || (cb>=-EPSILON && ca<=EPSILON));
}

function createEraseLasso(points,startIndex) {
  const point = points[startIndex];
  return { count:startIndex+1, last:{x:point.x,y:point.y}, remaining:STEP, samples:[{x:point.x,y:point.y,length:0,area:0}],
    regions:[], version:0, floor:0, open:null };
}

function loopCandidate(samples,start,end,bbox) {
  const first = samples[start], last = samples[end], length = last.length-first.length, gap = distance(first,last);
  if (length < MIN_LENGTH || gap > length*.25 || gap > distance(samples[end-1],first)) return null;
  const width = bbox.maxX-bbox.minX, height = bbox.maxY-bbox.minY;
  const area = Math.abs(last.area-first.area+cross(last,first))/2;
  const perimeter = length+gap, diagonal = Math.hypot(width,height);
  // Long retraces and the activation scribble are not an enclosed region.
  if (Math.min(width,height) < 8 || diagonal < 18 || area < MIN_AREA ||
    area < width*height*.1 || area/perimeter**2 < .02 || gap > diagonal*.2) return null;
  return {start,end,bbox:{...bbox},area,gap};
}

function simpleLoop(points) {
  const count=points.length;
  for(let i=0;i<count;i++)for(let j=i+2;j<count;j++) {
    if(i===0 && j===count-1)continue;
    const a=points[i],b=points[(i+1)%count],c=points[j],d=points[(j+1)%count];
    if(segmentsTouch(a,b,c,d))return false;
  }
  return true;
}

function regionPoints(samples,start,end) {
  const points=simplifyPoints(samples.slice(start,end+1),.5).map(({x,y})=>({x,y}));
  if(distance(points[0],points.at(-1)) < EPSILON)points.pop();
  return simpleLoop(points) ? points : null;
}

function compactTrace(lasso) {
  if(lasso.floor) {
    lasso.samples=lasso.samples.slice(lasso.floor);
    if(lasso.open) { lasso.open.start-=lasso.floor;lasso.open.end-=lasso.floor; }
    lasso.floor=0;
  }
  if(lasso.samples.length <= MAX_SAMPLES)return;
  // Keep the recent half at full pen resolution and simplify only old travel.
  // A long move before an outline must neither grow quadratically nor prevent
  // a subsequent small loop from being recognized.
  const samples=lasso.samples, middle=Math.floor(samples.length/2), older=samples.slice(0,middle);
  let tolerance=.5, kept=simplifyPoints(older,tolerance);
  while(kept.length > MAX_SAMPLES/4)kept=simplifyPoints(older,tolerance*=2);
  const required=new Set(kept.concat(samples.slice(middle)));
  if(lasso.open) { required.add(samples[lasso.open.start]);required.add(samples[lasso.open.end]); }
  const indices=new Map();let area=0, previous=null;
  lasso.samples=samples.flatMap((sample,index)=>{
    if(!required.has(sample))return [];
    if(previous)area+=cross(previous,sample);
    previous=sample;indices.set(index,indices.size);
    return [{...sample,area}];
  });
  if(lasso.open) { lasso.open.start=indices.get(lasso.open.start);lasso.open.end=indices.get(lasso.open.end); }
}

function findLoop(lasso,end) {
  const samples=lasso.samples,point=samples[end],bbox={minX:point.x,minY:point.y,maxX:point.x,maxY:point.y},candidates=[];
  for(let start=end-1;start>=lasso.floor;start--) {
    const p=samples[start];bbox.minX=Math.min(bbox.minX,p.x);bbox.minY=Math.min(bbox.minY,p.y);
    bbox.maxX=Math.max(bbox.maxX,p.x);bbox.maxY=Math.max(bbox.maxY,p.y);
    const candidate=loopCandidate(samples,start,end,bbox);
    if(candidate)candidates.push(candidate);
  }
  // Match the nearest return, rather than the last point merely within the
  // tolerance. That keeps a connector and the last scratch turns outside the
  // outline as the pen finishes closing it.
  candidates.sort((a,b)=>a.gap-b.gap || b.start-a.start);
  for(const candidate of candidates) {
    candidate.points=regionPoints(samples,candidate.start,end);
    if(candidate.points)return candidate;
  }
  return null;
}

function acceptSample(lasso,point) {
  const samples = lasso.samples, previous = samples.at(-1);
  samples.push({...point,length:previous.length+distance(previous,point),area:previous.area+cross(previous,point)});
  const end = samples.length-1;
  if(lasso.open) {
    const {start,slot,gap}=lasso.open, nextGap=distance(samples[start],point);
    if(nextGap > gap+STEP*.5) {
      // Once the endpoint leaves the closure, freeze that loop. A subsequent
      // lasso starts here, not on the far side of an already completed loop.
      lasso.floor=lasso.open.end;lasso.open=null;
    } else {
      if(nextGap < gap) { lasso.open.gap=nextGap;lasso.open.end=end; }
      const candidate=findLoop(lasso,end);
      if(candidate) {
        lasso.regions[slot]=candidate;lasso.version++;
        lasso.open={start:candidate.start,slot,gap:candidate.gap,end};
      }
      return;
    }
  }
  const best=findLoop(lasso,end);
  if (best) {
    const slot=lasso.regions.length;lasso.regions.push(best);
    lasso.open={start:best.start,slot,gap:distance(samples[best.start],point),end};
    lasso.version++;
  }
}

function updateEraseLasso(lasso,points) {
  for (let index = lasso.count; index < points.length; index++) {
    const source = points[index], target = {x:source.x,y:source.y,move:source.move};
    if (target.move) {
      const previous=lasso.samples.at(-1);
      lasso.samples.push({x:target.x,y:target.y,length:previous.length,area:previous.area});
      lasso.floor=lasso.samples.length-1;lasso.open=null;lasso.remaining=STEP;lasso.last=target;
      compactTrace(lasso);
      continue;
    }
    let length = distance(lasso.last,target);
    while (length >= lasso.remaining) {
      const u = lasso.remaining/length;
      lasso.last={x:lasso.last.x+(target.x-lasso.last.x)*u,y:lasso.last.y+(target.y-lasso.last.y)*u};
      acceptSample(lasso,lasso.last);compactTrace(lasso);length=distance(lasso.last,target);lasso.remaining=STEP;
    }
    lasso.remaining-=length;lasso.last={x:target.x,y:target.y};
  }
  lasso.count=points.length;
  return lasso.regions;
}

function containsPoint(point,polygon) {
  let inside = false;
  for (let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
    const a = polygon[i], b = polygon[j];
    if (onSegment(point,a,b)) return true;
    if ((a.y>point.y)!==(b.y>point.y) && point.x < (b.x-a.x)*(point.y-a.y)/(b.y-a.y)+a.x) inside=!inside;
  }
  return inside;
}

function pathTouchesEraseRegions(points,regions,bbox = computeBBox(points)) {
  for (const region of regions) {
    if (!overlaps(bbox,region.bbox)) continue;
    for (let i=0;i<points.length;i++) {
      const a = points[i], b = points[i+1] && !points[i+1].move ? points[i+1] : a;
      if (containsPoint(a,region.points)) return true;
      for (let j=0;j<region.points.length;j++) {
        const c = region.points[j], d = region.points[(j+1)%region.points.length];
        if (segmentsTouch(a,b,c,d)) return true;
      }
    }
  }
  return false;
}

function polygonsTouchEraseRegions(polygons,regions) {
  return polygons.some(polygon => pathTouchesEraseRegions(polygon.concat(polygon[0] || []),regions) ||
    regions.some(region => overlaps(computeBBox(polygon),region.bbox) && containsPoint(region.points[0],polygon)));
}

module.exports = { createEraseLasso,updateEraseLasso,pathTouchesEraseRegions,polygonsTouchEraseRegions };
