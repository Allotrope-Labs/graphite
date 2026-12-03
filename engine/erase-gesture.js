const { computeBBox, strokeLength, strokeSeparation } = require("./geometry");
const { simplifyPoints } = require("./primitives");
const contactCaches = new WeakMap();

function contactCache(points, state) {
  if (!state || typeof state !== "object") return null;
  let cache = contactCaches.get(state);
  if (!cache || cache.points !== points || cache.length > points.length ||
    cache.first !== points[0] || cache.last !== points[cache.length - 1]) {
    cache = { points, length: 0, first: points[0], bbox: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
      targets: new WeakMap(), prefixes: new Map(), analyzed: -1 };
    contactCaches.set(state, cache);
  }
  for (let index = cache.length; index < points.length; index++) {
    const { x, y } = points[index], box = cache.bbox;
    box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
    box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y);
  }
  cache.length = points.length; cache.last = points.at(-1);
  return cache;
}

function convexHull(points) {
  const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const half = (items) => {
    const result = [];
    for (const point of items) {
      while (result.length > 1 && cross(result[result.length - 2], result[result.length - 1], point) <= 0) result.pop();
      result.push(point);
    }
    return result.slice(0, -1);
  };
  return half(sorted).concat(half(sorted.slice().reverse()));
}

function insideHull(point, hull, margin = 2) {
  return hull.every((a, index) => {
    const b = hull[(index + 1) % hull.length];
    return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x) >= -margin * Math.hypot(b.x - a.x, b.y - a.y);
  });
}

function analyzeEraseGesture(points, simplified) {
  if (!Array.isArray(points) || points.length < 6) return null;
  const bbox = computeBBox(points);
  if (Math.max(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY) < 18) return null;
  simplified ||= simplifyPoints(points, 2);
  let turns = 0;
  let sharp = 0;
  let previousSign = 0;
  const nearCorner = (index, direction) => {
    let remaining = 1.2;
    let point = points[index];
    for (let next = index + direction; next >= 0 && next < points.length; next += direction) {
      const target = points[next];
      const length = Math.hypot(target.x - point.x, target.y - point.y);
      if (length >= remaining) {
        const u = remaining / length;
        return { x: point.x + (target.x - point.x) * u, y: point.y + (target.y - point.y) * u };
      }
      remaining -= length;
      point = target;
    }
    return point;
  };
  for (let index = 1; index < simplified.length - 1; index += 1) {
    const a = simplified[index - 1], b = simplified[index], c = simplified[index + 1];
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    if (Math.min(Math.hypot(ax, ay), Math.hypot(bx, by)) < 3) continue;
    const angle = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
    if (Math.abs(angle) < Math.PI / 5) continue;
    const sign = Math.sign(angle);
    if (sign !== previousSign) {
      turns += 1;
      // A narrow but smoothly rounded sine can have a large RDP angle too.
      // A deletion corner must also turn abruptly at the original pen scale.
      const rawIndex = points.indexOf(b);
      const before = nearCorner(rawIndex, -1), after = nearCorner(rawIndex, 1);
      const ux = b.x - before.x, uy = b.y - before.y, vx = after.x - b.x, vy = after.y - b.y;
      const localAngle = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
      if (localAngle > Math.PI / 2 && Math.abs(angle) > Math.PI * 0.46) sharp += 1;
      previousSign = sign;
    }
  }
  if (turns < 3 || strokeLength({ points }) < 40) return null;
  const hull = convexHull(points);
  if (hull.length < 3) return null;
  return { points, bbox, hull, sharp: sharp >= 3 };
}

function gestureCoverage(stroke, gesture) {
  let covered = 0, length = 0;
  for (let index = 1; index < stroke.points.length; index += 1) {
    const a = stroke.points[index - 1], b = stroke.points[index];
    if (b.move) continue;
    const segmentLength = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(segmentLength / 3));
    for (let step = 0; step < steps; step += 1) {
      const u = (step + 0.5) / steps;
      if (insideHull({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, gesture.hull)) covered += segmentLength / steps;
    }
    length += segmentLength;
  }
  return length > 0 ? covered / length : Number(insideHull(stroke.points[0], gesture.hull));
}

function findEraseTargets(points, strokes, state = null, widthFor = () => 2) {
  if (!Array.isArray(points) || points.length < 2) return [];
  const cache = contactCache(points, state);
  const bboxOfGesture = cache?.bbox || computeBBox(points);
  let gestures;
  if (!state?.active) {
    if (points.length < 6 || Math.max(bboxOfGesture.maxX - bboxOfGesture.minX, bboxOfGesture.maxY - bboxOfGesture.minY) < 18) return [];
    if (cache?.analyzed === points.length) gestures = cache.gestures;
    else {
      const corners = simplifyPoints(points, 2), gesture = analyzeEraseGesture(points, corners);
      gestures = gesture ? [gesture] : [];
      // A lift can precede preview. Retain the original prefix activation rule,
      // but never re-simplify the same fixed prefix on every animation frame.
      if (!gesture) {
        let end = 0;
        for (let index = 4; index < corners.length - 1; index++) {
          while (points[end] !== corners[index]) end++;
          let prefix;
          if (cache?.prefixes.has(end)) prefix = cache.prefixes.get(end);
          else {
            const result = analyzeEraseGesture(points.slice(0, end + 1));
            // Coverage only needs the hull; do not retain copies of raw paths.
            prefix = result ? { hull: result.hull } : null;
            if (cache) {
              cache.prefixes.set(end, prefix);
              if (cache.prefixes.size > 64) cache.prefixes.delete(cache.prefixes.keys().next().value);
            }
          }
          if (prefix) gestures.push(prefix);
        }
      }
      if (cache) { cache.analyzed = points.length; cache.gestures = gestures; }
    }
    // Ordinary writing must not perform nearest-segment searches against the
    // document before it even has enough turns to be an erasing gesture.
    if (!gestures.length) return [];
  }
  if(typeof strokes==="function")strokes=strokes();
  if(!strokes.length)return [];
  const tails = new Map();
  const touching = strokes.filter((stroke) => {
    const bbox = stroke.bbox || computeBBox(stroke.points);
    const tolerance = 3 + Math.max(0, widthFor(stroke) - 2) / 2;
    const previous = cache?.targets.get(stroke);
    const reusable = previous?.points === stroke.points && previous.tolerance === tolerance;
    if (reusable && (previous.touching || previous.count === points.length)) return previous.touching;
    let touching = false;
    if (!(bbox.maxX < bboxOfGesture.minX - tolerance || bbox.minX > bboxOfGesture.maxX + tolerance ||
      bbox.maxY < bboxOfGesture.minY - tolerance || bbox.minY > bboxOfGesture.maxY + tolerance)) {
      const start = reusable ? Math.max(0, previous.count - 1) : 0;
      // Only new segments can add contact. Share one immutable tail across all
      // targets with this checked offset, including the segment at the seam.
      if (!tails.has(start)) tails.set(start, { points: points.slice(start) });
      touching = strokeSeparation(tails.get(start), stroke).distance <= tolerance;
    }
    cache?.targets.set(stroke, { points: stroke.points, tolerance, count: points.length, touching });
    return touching;
  });
  if (!touching.length) return [];
  if (!state?.active) {
    // Coverage activates the eraser once per pen-down. After activation the
    // actual pen path, not its convex hull, determines every victim by touch.
    const active = gestures.some(gesture => touching.some(stroke => gestureCoverage(stroke, gesture) >= 0.85));
    if (!active) return [];
    if (state) state.active = true;
  }
  return touching;
}

// Marker-only activation deliberately uses the complete contact, not the ink
// detector's prefix latch. Letters (m/w), waves and formula zigzags progress
// across the page; an intentional scrub repeatedly traverses the same corridor.
function analyzeHighlightScratch(points) {
  if (!Array.isArray(points) || points.length < 9 || points.some(point => point.move)) return null;
  const corners = simplifyPoints(points,.5), gesture = analyzeEraseGesture(points,corners);
  if (!gesture?.sharp) return null;
  const box = gesture.bbox;
  const extent = Math.max(box.maxX-box.minX,box.maxY-box.minY), length = strokeLength({points});
  if (extent < 18 || length < 100 || length < extent*5.5) return null;
  if (Math.hypot(points.at(-1).x-points[0].x,points.at(-1).y-points[0].y) > extent*.65) return null;
  // Use a long chord, so a diagonal scrub has the same rules as a
  // horizontal one without introducing orientation-sensitive bbox heuristics.
  const farthest = origin => corners.reduce((best,point) => Math.hypot(point.x-origin.x,point.y-origin.y) > best.distance
    ? {point,distance:Math.hypot(point.x-origin.x,point.y-origin.y)} : best,{point:origin,distance:0});
  const start = farthest(corners[0]).point, end = farthest(start), longest = end.distance;
  const vector = longest ? {x:(end.point.x-start.x)/longest,y:(end.point.y-start.y)/longest} : null;
  if (!vector) return null;
  let previous = 0, reversals = 0, travel = 0, sharp = 0;
  for (let i = 1; i < corners.length; i++) {
    const a = corners[i-1], b = corners[i], dx = b.x-a.x, dy = b.y-a.y, projected = dx*vector.x+dy*vector.y;
    if (Math.abs(projected) < longest*.45) continue;
    const sign = Math.sign(projected); travel += Math.abs(projected);
    if (previous && previous !== sign) reversals++;
    previous = sign;
    if (i+1 < corners.length) {
      const c = corners[i+1], vx = c.x-b.x, vy = c.y-b.y;
      if (Math.abs(Math.atan2(dx*vy-dy*vx,dx*vx+dy*vy)) >= Math.PI*.68) sharp++;
    }
  }
  if (reversals < 5 || sharp < 5 || travel < longest*5) return null;
  return { ...gesture,length,reversals };
}

function footprintPathLength(points,polygons) {
  const { clipSegment } = require("./highlight-geometry");
  let covered = 0, length = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].move) continue;
    const a = points[i-1], b = points[i], size = Math.hypot(b.x-a.x,b.y-a.y);
    length += size;
    const intervals = polygons.map(polygon => clipSegment(a,b,polygon)).filter(Boolean).sort((a,b) => a[0]-b[0]);
    let from = 0, to = 0;
    for (const interval of intervals) {
      if (interval[0] > to) { covered += Math.max(0,to-from)*size; [from,to] = interval; }
      else to = Math.max(to,interval[1]);
    }
    covered += Math.max(0,to-from)*size;
  }
  return length > 0 ? covered/length : 0;
}

function findHighlightEraseTargets(points,highlights,state = null,{final = false,inkActive = false,isFragmentVisible} = {}) {
  if (!Array.isArray(points) || points.length < 2 || !highlights.all.length) return [];
  const { pathTouchesPolygons } = require("./highlight-geometry");
  // Ordinary erase activation may delete markers in the same shared operation.
  // The reverse relationship is intentionally absent.
  if (inkActive) return highlights.all.filter(mark => pathTouchesPolygons(points,highlights.polygons(mark,{isFragmentVisible}))).map(mark => mark.id);
  if (!final) return [];
  const scratch = analyzeHighlightScratch(points);
  if (!scratch) return [];
  const ids = highlights.all.filter(mark => footprintPathLength(points,highlights.polygons(mark,{isFragmentVisible})) >= .8).map(mark => mark.id);
  if (ids.length && state) state.highlightActive = true;
  return ids;
}

module.exports = { analyzeEraseGesture,findEraseTargets,analyzeHighlightScratch,findHighlightEraseTargets,footprintPathLength };
