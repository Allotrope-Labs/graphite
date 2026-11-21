const EPS = 1e-7;

function bounds(points) {
  return { minX: Math.min(...points.map(p => p.x)), minY: Math.min(...points.map(p => p.y)),
    maxX: Math.max(...points.map(p => p.x)), maxY: Math.max(...points.map(p => p.y)) };
}

function rectanglePolygon(stroke) {
  if (stroke?.primitive !== "rectangle") return null;
  const points = (stroke.points || []).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
  const polygon = points.filter((p, i) => !i || Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) > EPS);
  if (polygon.length === 5 && Math.hypot(polygon[0].x - polygon[4].x, polygon[0].y - polygon[4].y) < EPS) polygon.pop();
  if (polygon.length !== 4) return null;
  const edges = polygon.map((p, i) => ({ x: polygon[(i + 1) % 4].x - p.x, y: polygon[(i + 1) % 4].y - p.y }));
  const lengths = edges.map(e => Math.hypot(e.x, e.y));
  if (lengths.some(n => n < EPS)) return null;
  const crosses = edges.map((e, i) => e.x * edges[(i + 1) % 4].y - e.y * edges[(i + 1) % 4].x);
  if (crosses.some(n => Math.abs(n) < EPS || Math.sign(n) !== Math.sign(crosses[0]))) return null;
  if (edges.some((e, i) => Math.abs(e.x * edges[(i + 1) % 4].x + e.y * edges[(i + 1) % 4].y) / (lengths[i] * lengths[(i + 1) % 4]) > .02)) return null;
  return polygon.map(({ x, y }) => ({ x, y }));
}

function area(polygon) {
  return polygon.reduce((sum, a, i) => { const b = polygon[(i + 1) % polygon.length]; return sum + a.x * b.y - a.y * b.x; }, 0) / 2;
}

function clipSegment(a, b, polygon, inset = 0) {
  const sign = Math.sign(area(polygon));
  let from = 0, to = 1;
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i], q = polygon[(i + 1) % polygon.length], dx = q.x - p.x, dy = q.y - p.y;
    const side = point => sign * (dx * (point.y - p.y) - dy * (point.x - p.x)) / Math.hypot(dx, dy) - inset;
    const first = side(a), last = side(b);
    if (first < 0 && last < 0) return null;
    if (first < 0) from = Math.max(from, first / (first - last));
    if (last < 0) to = Math.min(to, first / (first - last));
    if (from > to + EPS) return null;
  }
  return [from, to];
}

function contains(point, polygon, inset = 0) { return !!clipSegment(point, point, polygon, inset); }
function encloses(outer, inner) { return inner.every(p => contains(p, outer)); }
function overlaps(a, b) { return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY; }
function interpolate(a, b, t) { return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; }

// Keep pen lifts, sparse crossings, and isolated dots. Each fragment starts a new
// subpath; no synthetic pen-up connection can leak into selection or color weights.
function fragments(points, polygons, outside = false) {
  const result = [];
  for (let i = 0; i < (points || []).length; i++) {
    if (i > 0 && !points[i].move && (!points[i + 1] || points[i + 1].move)) continue;
    const a = points[i], b = points[i + 1] && !points[i + 1].move ? points[i + 1] : a;
    let intervals = outside ? [[0, 1]] : [];
    for (const polygon of polygons) {
      const hit = clipSegment(a, b, polygon);
      if (outside && hit) intervals = intervals.flatMap(([lo, hi]) => hit[1] < lo || hit[0] > hi ? [[lo, hi]] :
        [...(hit[0] > lo + EPS ? [[lo, Math.min(hi, hit[0])]] : []), ...(hit[1] < hi - EPS ? [[Math.max(lo, hit[1]), hi]] : [])]);
      else if (!outside && hit) intervals.push(hit);
    }
    for (const [lo, hi] of intervals) {
      result.push({ ...interpolate(a, b, lo), move: true });
      if (Math.hypot(a.x - b.x, a.y - b.y) > EPS) result.push(interpolate(a, b, hi));
    }
  }
  return result;
}

function transformPolygon(polygon, transform = {}) {
  const { scale = 1, dx = 0, dy = 0, origin = { x: 0, y: 0 } } = transform;
  return polygon.map(p => ({ x: origin.x + (p.x - origin.x) * scale + dx, y: origin.y + (p.y - origin.y) * scale + dy }));
}

// Descendants paint first; their concealed ancestors cover both answer and frame.
function orderCards(cards) {
  const boxes = cards.map(card => card.box || bounds(card.polygon));
  return cards.map((card, index) => ({ ...card, order: index,
    depth: cards.filter((parent, i) => parent !== card &&
      boxes[i].minX <= boxes[index].minX && boxes[i].minY <= boxes[index].minY &&
      boxes[i].maxX >= boxes[index].maxX && boxes[i].maxY >= boxes[index].maxY &&
      encloses(parent.polygon, card.polygon) && !encloses(card.polygon, parent.polygon)).length
  })).sort((a, b) => b.depth - a.depth || a.order - b.order);
}

module.exports = { rectanglePolygon, bounds, area, clipSegment, contains, encloses, overlaps, fragments, transformPolygon, orderCards };
