const { computeBBox } = require("./geometry");
const { expandIntersections, ellipseTargets, visualInk, inkIntersects } = require("./stroke-selection");
const { strokeIdentityIds } = require("./stroke-identity");

const WAVE_INTERACTION_CELLS = 3;
const INTERIOR_EPSILON = 1e-5;

function boxesOverlap(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

function ownStrokeIds(stroke) {
  return new Set(strokeIdentityIds(stroke));
}

function otherStrokes(shape, strokes) {
  const ownIds = ownStrokeIds(shape);
  return strokes.filter(stroke => stroke.points?.length && stroke.bbox &&
    ![...ownStrokeIds(stroke)].some(id => ownIds.has(id)));
}

function hasOtherStroke(shape, strokes, box, matches) {
  const own = ownStrokeIds(shape);
  return strokes.some(stroke => stroke.points?.length && stroke.bbox && boxesOverlap(box, stroke.bbox) &&
    !strokeIdentityIds(stroke).some(id => own.has(id)) && matches(stroke));
}

// Clip actual ink segments against a convex interior. Sparse samples that
// cross a shape count, but a bounding-box overlap or a pen-up jump does not.
function preparePolygon(polygon) {
  if (polygon.length < 3) return null;
  let area = 0;
  const edges = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    area += a.x * b.y - a.y * b.x;
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    if (length) edges.push({ a, dx, dy, length });
  }
  return Math.abs(area) < INTERIOR_EPSILON ? null : { sign:Math.sign(area), edges };
}

function strokeInPolygon(stroke, polygon, inset = INTERIOR_EPSILON) {
  if (!polygon) return false;
  const {sign, edges} = polygon;
  for (let i = 0; i < stroke.points.length; i++) {
    const start = stroke.points[i];
    const end = stroke.points[i + 1] && !stroke.points[i + 1].move ? stroke.points[i + 1] : start;
    let from = 0, to = 1;
    for (let j = 0; j < edges.length; j++) {
      const {a, dx, dy, length} = edges[j];
      const first = sign * (dx * (start.y - a.y) - dy * (start.x - a.x)) / length - inset;
      const last = sign * (dx * (end.y - a.y) - dy * (end.x - a.x)) / length - inset;
      if (first < 0 && last < 0) { to = -1; break; }
      if (first < 0) from = Math.max(from, first / (first - last));
      else if (last < 0) to = Math.min(to, first / (first - last));
      if (from > to) break;
    }
    if (from <= to) return true;
  }
  return false;
}

function rectangleHasTargets(shape, { strokes = [] } = {}) {
  const polygon = shape.points?.length >= 4 ? shape.points : [
    { x: shape.bbox.minX, y: shape.bbox.minY }, { x: shape.bbox.maxX, y: shape.bbox.minY },
    { x: shape.bbox.maxX, y: shape.bbox.maxY }, { x: shape.bbox.minX, y: shape.bbox.maxY }
  ];
  const prepared = preparePolygon(polygon);
  return hasOtherStroke(shape, strokes, shape.bbox, stroke => strokeInPolygon(stroke, prepared));
}

// Common rectangle actions select complete logical ink, never intersection
// chains or the bounding box of a rotated frame. Rectangle primitives are
// convex, so endpoints strictly inside every half-plane prove containment of
// each real segment; a `move` jump introduces no extra connecting segment.
function rectangleTargets(shape, { strokes = [] } = {}) {
  if (shape.primitive !== "rectangle") return [];
  const polygon = (shape.points || []).filter((point,index,points) => !index || point.x !== points[index-1].x || point.y !== points[index-1].y);
  if (polygon.length > 1 && polygon[0].x === polygon.at(-1).x && polygon[0].y === polygon.at(-1).y) polygon.pop();
  if (polygon.length < 3 || polygon.some(point => point.move)) return [];
  const area = polygon.reduce((sum,a,i) => { const b=polygon[(i+1)%polygon.length]; return sum+a.x*b.y-a.y*b.x; },0);
  if (Math.abs(area) < INTERIOR_EPSILON) return [];
  const sign = Math.sign(area);
  const inside = point => polygon.every((a,i) => { const b=polygon[(i+1)%polygon.length], dx=b.x-a.x, dy=b.y-a.y;
    return sign*(dx*(point.y-a.y)-dy*(point.x-a.x)) > INTERIOR_EPSILON*Math.hypot(dx,dy); });
  const candidates = otherStrokes(shape,strokes), contained = new Set(candidates.filter(stroke => {
    const ink = visualInk(stroke); return ink.points?.length && ink.points.every(inside);
  }));
  // Restored symbols can expose several visible paths of one logical stroke.
  // A partial selection must never let an identity-based mutation reach the
  // remaining paths outside the frame.
  const excluded = new Set(candidates.filter(stroke => !contained.has(stroke)).flatMap(strokeIdentityIds));
  return candidates.filter(stroke => contained.has(stroke) && !strokeIdentityIds(stroke).some(id => excluded.has(id)));
}

function alternativeTargets(shape, { strokes = [], cellSize = 16 } = {}) {
  if (!shape) return [];
  if (shape.primitive === "rectangle") return rectangleTargets(shape,{strokes});
  if (shape.primitive === "wave") return waveTargets(shape,{strokes,cellSize});
  if (shape.primitive !== "ellipse") return [];
  const box=shape.bbox, ellipse=shape.ellipseBase || shape.ellipse || (box && {
    cx:(box.minX+box.maxX)/2,cy:(box.minY+box.maxY)/2,rx:(box.maxX-box.minX)/2,ry:(box.maxY-box.minY)/2,rotation:0 });
  return ellipseTargets(ellipse,otherStrokes(shape,strokes));
}

function ellipseHasTargets(shape, { strokes = [] } = {}) {
  const box = shape.bbox;
  const ellipse = shape.ellipse || { cx: (box.minX + box.maxX) / 2, cy: (box.minY + box.maxY) / 2,
    rx: (box.maxX - box.minX) / 2, ry: (box.maxY - box.minY) / 2, rotation: 0 };
  if (!(ellipse.rx > 0 && ellipse.ry > 0)) return false;
  const cos = Math.cos(ellipse.rotation), sin = Math.sin(ellipse.rotation);
  const local = point => ({ x: ((point.x - ellipse.cx) * cos + (point.y - ellipse.cy) * sin) / ellipse.rx,
    y: (-(point.x - ellipse.cx) * sin + (point.y - ellipse.cy) * cos) / ellipse.ry });
  return hasOtherStroke(shape, strokes, box, stroke => {
    for (let i = 0; i < stroke.points.length; i++) {
      const a = local(stroke.points[i]);
      const b = stroke.points[i + 1] && !stroke.points[i + 1].move ? local(stroke.points[i + 1]) : a;
      const dx = b.x - a.x, dy = b.y - a.y, lengthSq = dx * dx + dy * dy;
      const t = lengthSq ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / lengthSq)) : 0;
      if ((a.x + dx * t) ** 2 + (a.y + dy * t) ** 2 < 1 - INTERIOR_EPSILON) return true;
    }
    return false;
  });
}

function waveRegion(shape, cellSize) {
  const points = shape.points || [];
  if (points.length < 2) return null;
  const baseline = shape.wave?.baseline;
  let dx = baseline?.dx ?? points.at(-1).x - points[0].x;
  let dy = baseline?.dy ?? points.at(-1).y - points[0].y;
  const length = Math.hypot(dx, dy);
  if (!length) return null;
  if (dx < 0 || (Math.abs(dx) < 1e-8 && dy < 0)) { dx = -dx; dy = -dy; }
  const reach = Math.max(1, cellSize) * WAVE_INTERACTION_CELLS;
  const offset = { x: dy / length * reach, y: -dx / length * reach };
  const upper = points.map(point => ({ x: point.x + offset.x, y: point.y + offset.y }));
  const box = computeBBox(points.concat(upper));
  const strips = [];
  return { box, matches: stroke => {
    for (let i = 1; i < points.length; i++) {
      // Adjacent strips share edges: do not leave gaps at sampled wave Xs.
      if (points[i].move) continue;
      if (strips[i] === undefined) strips[i] = preparePolygon([points[i - 1], points[i], upper[i], upper[i - 1]]);
      if (strokeInPolygon(stroke, strips[i], 0)) return true;
    }
    return false;
  } };
}

function waveHasTargets(shape, { strokes = [], cellSize = 16, queryWave } = {}) {
  const region = waveRegion(shape, cellSize);
  // A connected component is nonempty iff it has a seed. Only the indicator
  // needs this predicate. Opening the menu still resolves the entire group.
  return Boolean(region && hasOtherStroke(shape, queryWave ? queryWave(region.box) : strokes, region.box, region.matches));
}

function waveTargets(shape, { strokes = [], cellSize = 16, index } = {}) {
  const region = waveRegion(shape, cellSize);
  if (!region) return [];
  if (index) {
    // Only the seeds lie inside the wave strip. Follow the whole connected
    // component, including remote ink, then restore document color priority.
    const ids = ownStrokeIds(shape), eligible = s => !s.sketch && s.points?.length && s.bbox &&
      !strokeIdentityIds(s).some(id=>ids.has(id));
    const queue = index.query(region.box).filter(s=>eligible(s) && boxesOverlap(region.box,s.bbox) && region.matches(s));
    const seen = new Set(queue);
    for (let i = 0; i < queue.length; i++) {
      const from = queue[i], box = visualInk(from).bbox;
      for (const s of index.query(box,INTERIOR_EPSILON)) {
        if (seen.has(s) || !eligible(s) || !inkIntersects(from,s,INTERIOR_EPSILON)) continue;
        seen.add(s); queue.push(s);
      }
    }
    return queue.sort((a,b)=>index.rank.get(a)-index.rank.get(b));
  }
  const candidates = otherStrokes(shape, strokes);
  const seeds = candidates.filter(stroke => boxesOverlap(region.box, stroke.bbox) && region.matches(stroke));
  return expandIntersections(seeds,candidates,INTERIOR_EPSILON);
}

function inheritWaveColor(shape, context) {
  if (shape.primitive !== "wave" || shape.color || shape.comment === true) return false;
  const color = waveTargets(shape, context.index ? context : { ...context, strokes: context.strokes.filter(stroke => !stroke.sketch) })
    .find(stroke => stroke.comment !== true && stroke.primitive !== "wave" && stroke.color)?.color;
  if (!color) return false;
  shape.color = color;
  return true;
}

module.exports = { rectangleHasTargets, rectangleTargets, alternativeTargets, ellipseHasTargets, waveRegion, waveHasTargets, waveTargets, inheritWaveColor, WAVE_INTERACTION_CELLS };
