// A highlighter is swept, filled coverage, never an ordinary stroked path.
// All polygons have the same winding, including reflected imported matrices.
const HIGHLIGHT_COLOR = "#5b8def";
const HIGHLIGHT_OPACITY = 0.25;
const HIGHLIGHT_NIB = Object.freeze({ width: 18, height: 4, angle: 75 });
const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);
const EPSILON = 1e-9;

function normalizeNib(raw = {}) {
  return { width: Number.isFinite(raw.width) && raw.width > 0 ? raw.width : HIGHLIGHT_NIB.width,
    height: Number.isFinite(raw.height) && raw.height > 0 ? raw.height : HIGHLIGHT_NIB.height,
    angle: Number.isFinite(raw.angle) ? raw.angle : HIGHLIGHT_NIB.angle };
}

function highlightSnapshot() {
  return Object.freeze({ version: 1, color: HIGHLIGHT_COLOR, opacity: HIGHLIGHT_OPACITY, nib: HIGHLIGHT_NIB });
}

function normalizePoints(raw) {
  return (Array.isArray(raw) ? raw : []).filter(p => p && Number.isFinite(p.x) && Number.isFinite(p.y))
    .map(p => ({ x: p.x, y: p.y, ...(Number.isFinite(p.t) ? { t: p.t } : {}), ...(p.move ? { move: true } : {}) }));
}

function matrixOf(value = {}) {
  if (Array.isArray(value)) return value.length === 6 && value.every(Number.isFinite) ? value.slice() : IDENTITY.slice();
  const { scale = 1, dx = 0, dy = 0, origin = { x: 0, y: 0 } } = value;
  return [scale, 0, 0, scale, dx + origin.x * (1 - scale), dy + origin.y * (1 - scale)];
}

function multiplyMatrices(left, right) {
  const [a,b,c,d,e,f] = matrixOf(left), [g,h,i,j,k,l] = matrixOf(right);
  return [a*g+c*h, b*g+d*h, a*i+c*j, b*i+d*j, a*k+c*l+e, b*k+d*l+f];
}

function transformPoint(p, matrix) {
  const [a,b,c,d,e,f] = matrix;
  return { x: a*p.x+c*p.y+e, y: b*p.x+d*p.y+f };
}

function signedArea(polygon) {
  let area = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i+1)%polygon.length];
    area += a.x*b.y-b.x*a.y;
  }
  return area / 2;
}

function sameWinding(polygon) { return signedArea(polygon) < 0 ? polygon.slice().reverse() : polygon; }

function convexHull(points) {
  const sorted = points.slice().sort((a,b) => a.x-b.x || a.y-b.y)
    .filter((p,i,a) => !i || p.x !== a[i-1].x || p.y !== a[i-1].y);
  if (sorted.length < 3) return sorted;
  const cross = (a,b,c) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const half = list => {
    const hull = [];
    for (const p of list) {
      while (hull.length > 1 && cross(hull.at(-2),hull.at(-1),p) <= 0) hull.pop();
      hull.push(p);
    }
    return hull.slice(0,-1);
  };
  return half(sorted).concat(half(sorted.slice().reverse()));
}

function nibPolygon(point, nib = HIGHLIGHT_NIB) {
  const { width, height, angle } = normalizeNib(nib), radians = angle*Math.PI/180;
  const c = Math.cos(radians), s = Math.sin(radians);
  return [[-width/2,-height/2],[width/2,-height/2],[width/2,height/2],[-width/2,height/2]]
    .map(([x,y]) => ({ x: point.x+x*c-y*s, y: point.y+x*s+y*c }));
}

function sweepPolygon(a, b, nib = HIGHLIGHT_NIB) { return convexHull(nibPolygon(a,nib).concat(nibPolygon(b,nib))); }

function pointAt(points, at) {
  const last = points.length-1, index = Math.min(last,Math.max(0,Math.floor(at))), next = Math.min(last,index+1);
  const u = Math.min(1,Math.max(0,at-index)), a = points[index], b = points[next];
  if (!a) return null;
  return { x: a.x+(b.x-a.x)*u, y: a.y+(b.y-a.y)*u };
}

// Splitting any straight segment at arbitrary fractions preserves exactly its
// coverage: (A→B)⊕nib = ((A→C)⊕nib) ∪ ((C→B)⊕nib). No clipping approximation.
function sweepPolygons(points, nib = HIGHLIGHT_NIB, interval = [0,points.length-1], matrix = IDENTITY) {
  if (!points.length) return [];
  const from = Math.max(0,Math.min(points.length-1,interval[0])), to = Math.max(from,Math.min(points.length-1,interval[1]));
  const polygons = [];
  if (from === to) polygons.push(nibPolygon(pointAt(points,from),nib));
  else for (let i = Math.floor(from); i < Math.ceil(to); i++) {
    const start = Math.max(from,i), end = Math.min(to,i+1);
    if (end <= start || !points[i+1]) continue;
    if (points[i+1].move) {
      if (start === i && (!i || points[i].move)) polygons.push(nibPolygon(points[i],nib));
      if (end === to && end === i+1 && (i+1 === points.length-1 || points[i+2]?.move)) polygons.push(nibPolygon(points[i+1],nib));
    } else polygons.push(sweepPolygon(pointAt(points,start),pointAt(points,end),nib));
  }
  const m = matrixOf(matrix);
  return polygons.map(polygon => sameWinding(polygon.map(p => transformPoint(p,m))));
}

function fragmentPolygons(mark, fragment, transform) {
  const matrix = transform ? multiplyMatrices(matrixOf(transform),fragment.transform || IDENTITY) : matrixOf(fragment.transform || IDENTITY);
  return sweepPolygons(mark.points,mark.nib,fragment.interval,matrix);
}

function polygonsBounds(polygons) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const polygon of polygons) for (const p of polygon) {
    minX = Math.min(minX,p.x); minY = Math.min(minY,p.y); maxX = Math.max(maxX,p.x); maxY = Math.max(maxY,p.y);
  }
  return minX === Infinity ? null : { minX,minY,maxX,maxY };
}

function containsPoint(p, polygon, radius = 0) {
  return polygon.length >= 3 && polygon.every((a,i) => {
    const b = polygon[(i+1)%polygon.length];
    return (b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x) >= -EPSILON-radius*Math.hypot(b.x-a.x,b.y-a.y);
  });
}

function clipSegment(a,b,polygon) {
  let lo = 0, hi = 1;
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i], q = polygon[(i+1)%polygon.length], dx = q.x-p.x, dy = q.y-p.y;
    const value = dx*(a.y-p.y)-dy*(a.x-p.x), slope = dx*(b.y-a.y)-dy*(b.x-a.x);
    if (Math.abs(slope) <= EPSILON) { if (value < -EPSILON) return null; continue; }
    const t = -value/slope;
    if (slope > 0) lo = Math.max(lo,t); else hi = Math.min(hi,t);
    if (lo > hi+EPSILON) return null;
  }
  return [Math.max(0,lo),Math.min(1,hi)];
}

function pathTouchesPolygons(points, polygons) {
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[i+1] && !points[i+1].move ? points[i+1] : a;
    if (polygons.some(polygon => clipSegment(a,b,polygon))) return true;
  }
  return false;
}

function polygonsIntersect(a,b) {
  return a.some(p => containsPoint(p,b)) || b.some(p => containsPoint(p,a)) ||
    a.some((p,i) => clipSegment(p,a[(i+1)%a.length],b));
}

function polygonPath(polygon) {
  if (polygon.length < 3) return "";
  const wound = sameWinding(polygon);
  let start = 0;
  for (let i = 1; i < wound.length; i++) if (wound[i].x < wound[start].x || wound[i].x === wound[start].x && wound[i].y < wound[start].y) start = i;
  return wound.slice(start).concat(wound.slice(0,start)).map((p,i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join("")+"Z";
}

function compoundPath(polygons) {
  // Exact duplicates are harmless mathematically, but eliminating them also
  // makes exact repeat edges identical inputs to the rasterizer.
  const paths = new Set();
  for (const polygon of polygons) paths.add(polygonPath(polygon));
  return [...paths].join("");
}

module.exports = { HIGHLIGHT_COLOR,HIGHLIGHT_OPACITY,HIGHLIGHT_NIB,IDENTITY,highlightSnapshot,normalizeNib,normalizePoints,
  matrixOf,multiplyMatrices,transformPoint,signedArea,sameWinding,convexHull,nibPolygon,sweepPolygon,pointAt,sweepPolygons,
  fragmentPolygons,polygonsBounds,containsPoint,clipSegment,pathTouchesPolygons,polygonsIntersect,polygonPath,compoundPath };
