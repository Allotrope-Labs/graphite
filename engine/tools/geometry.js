const { computeBBox, bboxOfStrokes, closestPointOnSegment } = require("../geometry");
const { ellipseContainsStroke } = require("../primitives");
const { isSampleBlock, sealPoints } = require('../immutable-settings');

function distanceToPath(p, points) {
  let best = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[i + 1] && !points[i + 1].move ? points[i + 1] : a;
    const q = closestPointOnSegment(p.x, p.y, a.x, a.y, b.x, b.y);
    best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y));
  }
  return best;
}

function segmentIntersection(a, b, c, d) {
  const cross = (x, y) => x.x * y.y - x.y * y.x;
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const denominator = cross(r, s), q = { x: c.x - a.x, y: c.y - a.y };
  if (Math.abs(denominator) < 1e-9) {
    return Math.min(distanceToPath(a, [c, d]), distanceToPath(b, [c, d]),
      distanceToPath(c, [a, b]), distanceToPath(d, [a, b])) < 1e-7;
  }
  const t = cross(q, s) / denominator, u = cross(q, r) / denominator;
  return t >= -1e-8 && t <= 1 + 1e-8 && u >= -1e-8 && u <= 1 + 1e-8;
}

function pathsCross(a, b) {
  for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) {
    if (!a[i].move && !b[j].move && segmentIntersection(a[i - 1], a[i], b[j - 1], b[j])) return true;
  }
  return false;
}

function pointInPolygon(p, polygon) {
  if (distanceToPath(p, polygon.concat(polygon[0] || [])) < 1e-6) return true;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function containsStroke(shape, stroke) {
  if (shape.primitive === "ellipse" && shape.ellipse) return ellipseContainsStroke(shape.ellipse, stroke);
  if (shape.primitive === "rectangle") return stroke.points.every(p => pointInPolygon(p, shape.strokes[0].points));
  return false;
}

// Signed distance to the nearest segment of the finite scissors gesture.
function sideOfPath(p, path) {
  let best = Infinity, side = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], dx = b.x - a.x, dy = b.y - a.y;
    if (!dx && !dy) continue;
    const q = closestPointOnSegment(p.x, p.y, a.x, a.y, b.x, b.y);
    const distance = Math.hypot(p.x - q.x, p.y - q.y);
    if (distance < best) { best = distance; side = Math.sign(dx * (p.y - a.y) - dy * (p.x - a.x)); }
  }
  return side;
}

function strokeSide(stroke, path) {
  let score = 0;
  for (let i = 1; i < stroke.points.length; i++) {
    const a = stroke.points[i - 1], b = stroke.points[i];
    if (b.move) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    // Split the length integral at crossings, independent of pen sample density.
    const fractions = [0, 1];
    for (let j = 1; j < path.length; j++) {
      const c = path[j - 1], d = path[j], dx = b.x - a.x, dy = b.y - a.y;
      const sx = d.x - c.x, sy = d.y - c.y, denominator = dx * sy - dy * sx;
      if (Math.abs(denominator) < 1e-9) continue;
      const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator;
      const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / denominator;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) fractions.push(t);
    }
    fractions.sort((x, y) => x - y);
    for (let j = 1; j < fractions.length; j++) {
      const t = (fractions[j - 1] + fractions[j]) / 2;
      score += length * (fractions[j] - fractions[j - 1]) * sideOfPath({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, path);
    }
  }
  return Math.sign(score) || sideOfPath(stroke.points[0], path) || 1;
}

function gestureCrossesField(path, node) {
  const size = node.vdb?.cellSize;
  if (!size) return false;
  const bbox = computeBBox(path);
  for (const [cx, cy] of node.vdb.cells || []) {
    const x = cx * size, y = cy * size;
    if (x > bbox.maxX || x + size < bbox.minX || y > bbox.maxY || y + size < bbox.minY) continue;
    const polygon = [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }, { x, y }];
    if (path.some(p => p.x >= x && p.x <= x + size && p.y >= y && p.y <= y + size) || pathsCross(path, polygon)) return true;
  }
  return false;
}

function transformStroke(stroke, transform) {
  const { scale = 1, dx = 0, dy = 0, origin = { x: 0, y: 0 } } = transform;
  const p = point => ({ ...point, x: origin.x + (point.x - origin.x) * scale + dx, y: origin.y + (point.y - origin.y) * scale + dy });
  const ellipse = value => value && ({ ...value, cx: p({ x: value.cx, y: value.cy }).x,
    cy: p({ x: value.cx, y: value.cy }).y, rx: value.rx * scale, ry: value.ry * scale });
  const result = { ...stroke, points: stroke.points.map(p), manualTransform: true };
  // Transformed samples are new objects with the same canonical schema. Keep
  // them eligible for sharing on commit and on the next gesture.
  if (isSampleBlock(stroke.points)) sealPoints(result.points);
  delete result.recognitionPending;
  delete result.pendingPrimitive;
  delete result.writingPending;
  delete result.ellipseGrowthBound;
  if (Number.isFinite(stroke.length)) result.length = stroke.length * scale;
  result.bbox = computeBBox(result.points);
  for (const key of ["ellipse", "ellipseBase"]) if (stroke[key]) result[key] = ellipse(stroke[key]);
  if (stroke.arrow) result.arrow = { ...stroke.arrow, curvature: stroke.arrow.curvature * scale, headLength: stroke.arrow.headLength * scale,
    shaft: stroke.arrow.shaft.map(p), head: stroke.arrow.head.map(p),
    ...(stroke.arrow.shaftCurve ? { shaftCurve:stroke.arrow.shaftCurve.map(p) } : {}),
    ...(stroke.arrow.headCurve ? { headCurve:stroke.arrow.headCurve.map(p) } : {}) };
  if (stroke.wave) result.wave = { ...stroke.wave, amplitude: stroke.wave.amplitude * scale, wavelength: stroke.wave.wavelength * scale,
    baseline: stroke.wave.baseline && { ...stroke.wave.baseline,
      cx: p({ x: stroke.wave.baseline.cx, y: stroke.wave.baseline.cy }).x,
      cy: p({ x: stroke.wave.baseline.cx, y: stroke.wave.baseline.cy }).y } };
  if (stroke.symbol) result.symbol = { ...stroke.symbol, paths: (stroke.symbol.paths || []).map(path => path.map(p)),
    originalStrokes: (stroke.symbol.originalStrokes || []).map(original => transformStroke(original, transform)) };
  if (stroke.primitiveSources) result.primitiveSources = stroke.primitiveSources.map(source => transformStroke(source, transform));
  if (stroke.originalStrokes) result.originalStrokes = stroke.originalStrokes.map(source => transformStroke(source, transform));
  if(stroke.checkbox)result.checkbox={...stroke.checkbox,...(stroke.checkbox.pending?{pending:transformStroke(stroke.checkbox.pending,transform)}:{})};
  return result;
}

function refreshNode(node) {
  node.bbox = bboxOfStrokes(node.strokes);
  const primitive = node.strokes.length === 1 ? node.strokes[0] : null;
  for (const key of ["ellipse", "arrow", "wave", "symbol"]) {
    if (primitive?.[key]) node[key] = primitive[key];
    else delete node[key];
  }
  if (node.lines) node.lines = node.lines.map(line => {
    const strokes = node.strokes.filter(stroke => line.strokeIds.includes(stroke.id)), bbox = bboxOfStrokes(strokes);
    return { ...line, bbox, baseline: bbox.maxY };
  });
  if (Number.isFinite(node.baseline)) node.baseline = node.bbox.maxY;
}

module.exports = { distanceToPath, pathsCross, pointInPolygon, containsStroke, strokeSide, sideOfPath, gestureCrossesField, transformStroke, refreshNode };
