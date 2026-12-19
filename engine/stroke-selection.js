const { computeBBox, bboxOfStrokes, strokeSeparation, strokeLength, closestPointOnSegment } = require("./geometry");
const { detectEllipse, ellipseStrokeCoverage } = require("./primitives");

const geometryCache = new WeakMap();
const intersectionCache = new WeakMap();
const ELLIPSE_SELECTION_RATIO = 0.4;

function visualInk(stroke) {
  const references = [stroke.points, stroke.symbol, stroke.arrow];
  const cached = geometryCache.get(stroke);
  if (cached && references.every((value, i) => value === cached.references[i])) return cached.ink;
  const paths = stroke.symbol?.paths || (stroke.arrow ? [stroke.arrow.shaft, stroke.arrow.head] : null);
  const points = paths ? paths.flatMap(path => path.map((point, i) => ({ ...point, move: i === 0 || Boolean(point.move) }))) : stroke.points;
  const ink = { points, bbox: computeBBox(points) };
  geometryCache.set(stroke, { references, ink });
  return ink;
}

function overlap(a, b, padding = 0) {
  return a.minX <= b.maxX + padding && a.maxX + padding >= b.minX &&
    a.minY <= b.maxY + padding && a.maxY + padding >= b.minY;
}

function inkIntersects(a, b, tolerance = 2) {
  const first = visualInk(a), second = visualInk(b);
  if (!overlap(first.bbox, second.bbox, tolerance)) return false;
  let cache = intersectionCache.get(first);
  if (!cache) intersectionCache.set(first, cache = new WeakMap());
  let distance = cache.get(second);
  if (distance === undefined) { distance = strokeSeparation(first, second).distance; cache.set(second, distance); }
  return distance <= tolerance + 1e-7;
}

// An ink-only spatial index: VDB owners may cover large empty blocked regions.
class StrokeSpatialIndex {
  constructor(strokes, size = 64, bounds = stroke => visualInk(stroke).bbox) {
    this.bounds = bounds;
    this.size = Math.max(16, size); this.buckets = new Map(); this.large = [];
    for (const stroke of strokes) this.add(stroke);
  }
  add(stroke) {
      const range = this.range(this.bounds(stroke));
      if (!range.every(Number.isSafeInteger) || (range[2] - range[0] + 1) * (range[3] - range[1] + 1) > 2048) { this.large.push(stroke); return; }
      for (let x = range[0]; x <= range[2]; x++) for (let y = range[1]; y <= range[3]; y++) {
        const key = `${x},${y}`;
        if (!this.buckets.has(key)) this.buckets.set(key, []);
        this.buckets.get(key).push(stroke);
      }
  }
  remove(stroke, previous=this.bounds(stroke)) {
    const range=this.range(previous);
    if (!range.every(Number.isSafeInteger) || (range[2]-range[0]+1)*(range[3]-range[1]+1)>2048) {
      this.large=this.large.filter(value=>value!==stroke);
    } else for (let x=range[0];x<=range[2];x++) for (let y=range[1];y<=range[3];y++) {
      const key=`${x},${y}`, bucket=this.buckets.get(key);
      if (!bucket) continue;
      const i=bucket.indexOf(stroke);
      if (i!==-1) bucket.splice(i,1);
      if (!bucket.length) this.buckets.delete(key);
    }
  }
  relocate(stroke, previous) {
    this.remove(stroke,previous);
    this.add(stroke);
  }
  range(box) { return [Math.floor(box.minX / this.size), Math.floor(box.minY / this.size),
    Math.floor(box.maxX / this.size), Math.floor(box.maxY / this.size)]; }
  query(box, padding = 0) {
    const range = this.range({ minX:box.minX-padding,minY:box.minY-padding,maxX:box.maxX+padding,maxY:box.maxY+padding });
    const found = new Set(this.large);
    if (!range.every(Number.isSafeInteger) || (range[2]-range[0]+1)*(range[3]-range[1]+1) > 20000) {
      for (const bucket of this.buckets.values()) for (const stroke of bucket) found.add(stroke);
    } else for (let x=range[0];x<=range[2];x++) for (let y=range[1];y<=range[3];y++) {
      for (const stroke of this.buckets.get(`${x},${y}`) || []) found.add(stroke);
    }
    return [...found].filter(stroke => overlap(box, this.bounds(stroke), padding));
  }
}

function expandIntersections(seeds, candidates, tolerance = 2, index = new StrokeSpatialIndex(candidates)) {
  const selected = new Set(seeds), queue = [...seeds];
  for (let i=0;i<queue.length;i++) for (const stroke of index.query(visualInk(queue[i]).bbox,tolerance)) {
    if (!selected.has(stroke) && inkIntersects(queue[i],stroke,tolerance)) { selected.add(stroke); queue.push(stroke); }
  }
  return candidates.filter(stroke => selected.has(stroke));
}

function intersectionGroups(strokes) {
  const remaining = new Set(strokes), index = new StrokeSpatialIndex(strokes), groups = [];
  for (const stroke of strokes) {
    if (!remaining.has(stroke)) continue;
    const group = expandIntersections([stroke],strokes,2,index);
    for (const item of group) remaining.delete(item);
    groups.push({ strokes:group, bbox:bboxOfStrokes(group.map(visualInk)) });
  }
  return groups;
}

function ellipseTargets(ellipse, strokes) {
  if (!(ellipse?.rx > 0 && ellipse?.ry > 0)) return [];
  const seeds = strokes.filter(stroke => ellipseStrokeCoverage(ellipse,visualInk(stroke)) + 1e-9 >= ELLIPSE_SELECTION_RATIO);
  return expandIntersections(seeds,strokes);
}

function distanceToInk(point, stroke) {
  const points = visualInk(stroke).points;
  let distance = Infinity;
  for (let i=0;i<points.length;i++) {
    const a=points[i], b=points[i+1] && !points[i+1].move ? points[i+1] : a;
    const q=closestPointOnSegment(point.x,point.y,a.x,a.y,b.x,b.y);
    distance=Math.min(distance,Math.hypot(q.x-point.x,q.y-point.y));
  }
  return distance;
}

function lineTargets(points, strokes, cellSize) {
  const gesture = { points, bbox:computeBBox(points) };
  const first=points[0],last=points.at(-1),chord=Math.hypot(last.x-first.x,last.y-first.y);
  if (chord < 4 || strokeLength(gesture) > chord * 1.8) return [];
  let dx=(last.x-first.x)/chord,dy=(last.y-first.y)/chord;
  if (dx<0 || (dx===0 && dy<0)) { dx=-dx;dy=-dy; }
  const project=p=>({u:p.x*dx+p.y*dy,v:p.x*dy-p.y*dx}); // v points above the gesture
  const path=points.map(project), minU=Math.min(...path.map(p=>p.u)),maxU=Math.max(...path.map(p=>p.u));
  const baseline=u=>{
    let best=Infinity,value=0;
    for(let i=1;i<path.length;i++) {
      const a=path[i-1],b=path[i],t=Math.max(0,Math.min(1,(u-a.u)/(b.u-a.u || 1)));
      const gap=Math.abs(a.u+(b.u-a.u)*t-u);
      if(gap<best){best=gap;value=a.v+(b.v-a.v)*t;}
    }
    return value;
  };
  const above=[],extents=new Map();
  for(const stroke of strokes) {
    const ink=visualInk(stroke), projected=ink.points.map(project);
    const lo=Math.min(...projected.map(p=>p.u)),hi=Math.max(...projected.map(p=>p.u));
    if(hi<minU || lo>maxU)continue;
    const samples=[];
    for(let i=0;i<projected.length;i++) {
      const a=projected[i],b=projected[i+1]&&!ink.points[i+1].move?projected[i+1]:a;
      const left=Math.max(minU,Math.min(a.u,b.u)),right=Math.min(maxU,Math.max(a.u,b.u));
      if(left>right)continue;
      for(const u of [left,right,(left+right)/2]) {
        const t=Math.max(0,Math.min(1,(u-a.u)/(b.u-a.u || 1)));
        samples.push(a.v+(b.v-a.v)*t-baseline(u));
      }
    }
    if(!samples.length)continue;
    const bottom=Math.min(...samples),top=Math.max(...samples),height=top-bottom;
    extents.set(stroke,{bottom,top,height});
    // Descenders can cross a legitimate underline. The body must be above it.
    if(top>2 && bottom>=-Math.max(3,height*.35) && bottom<=cellSize*3) above.push({stroke,bottom,top,height});
  }
  const seeds=new Set(strokes.filter(stroke=>inkIntersects(gesture,stroke)));
  const strikesBody=[...seeds].some(stroke=>{
    const extent=extents.get(stroke);
    return extent&&extent.bottom < -Math.max(3,extent.height*.35);
  });
  if(above.length&&!strikesBody) {
    const nearest=above.reduce((a,b)=>Math.max(0,a.bottom)<Math.max(0,b.bottom)?a:b);
    const tolerance=Math.max(cellSize*.35,Math.min(cellSize,nearest.height*.65));
    for(const item of above) if(Math.abs(item.bottom-nearest.bottom)<=tolerance) seeds.add(item.stroke);
  }
  return expandIntersections([...seeds],strokes);
}

function selectGestureTargets(points, strokes, {cellSize=16} = {}) {
  if(points.length<2)return {kind:"none",strokes:[]};
  const shape=detectEllipse({points,bbox:computeBBox(points)},{cellSize});
  if(shape)return {kind:"ellipse",strokes:ellipseTargets(shape.ellipse,strokes)};
  // Failed closed loops never fall through to crossing selection.
  const box=computeBBox(points),size=Math.max(box.maxX-box.minX,box.maxY-box.minY);
  if(size>8 && Math.hypot(points[0].x-points.at(-1).x,points[0].y-points.at(-1).y)<size*.25)
    return {kind:"none",strokes:[]};
  return {kind:"line",strokes:lineTargets(points,strokes,cellSize)};
}

module.exports = { ELLIPSE_SELECTION_RATIO, visualInk, inkIntersects, StrokeSpatialIndex,
  expandIntersections, intersectionGroups, ellipseTargets, selectGestureTargets, distanceToInk };
