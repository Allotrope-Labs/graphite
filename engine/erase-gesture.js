const { computeBBox, strokeLength, strokeSeparation } = require("./geometry");
const { simplifyPoints } = require("./primitives");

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

function analyzeEraseGesture(points) {
  if (!Array.isArray(points) || points.length < 6) return null;
  const bbox = computeBBox(points);
  if (Math.max(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY) < 18) return null;
  const simplified = simplifyPoints(points, 2);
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
  const bboxOfGesture = computeBBox(points);
  // Live input appends samples in place; geometry caches require an immutable
  // point-array version for each preview, shared by all contact checks.
  const gestureStroke = { points: points.slice() };
  const touching = strokes.filter((stroke) => {
    const bbox = stroke.bbox || computeBBox(stroke.points);
    const tolerance = 3 + Math.max(0, widthFor(stroke) - 2) / 2;
    if (bbox.maxX < bboxOfGesture.minX - tolerance || bbox.minX > bboxOfGesture.maxX + tolerance ||
      bbox.maxY < bboxOfGesture.minY - tolerance || bbox.minY > bboxOfGesture.maxY + tolerance) return false;
    return strokeSeparation(gestureStroke, stroke).distance <= tolerance;
  });
  if (!touching.length) return [];
  if (!state?.active) {
    // Coverage activates the eraser once per pen-down. After activation the
    // actual pen path, not its convex hull, determines every victim by touch.
    const activates = (gesture) => gesture && touching.some((stroke) => gestureCoverage(stroke, gesture) >= 0.85);
    const gesture = analyzeEraseGesture(points);
    let active = activates(gesture);
    if (!active && !gesture) {
      // Pointer-up may precede the next animation frame. Also inspect earlier
      // corners so a long continuation cannot undo a valid activation.
      // A valid full gesture already has the hull of every earlier prefix;
      // repeating coverage checks cannot help when it covers too little ink.
      const corners = simplifyPoints(points, 2);
      for (let index = 4; !active && index < corners.length - 1; index += 1) {
        active = activates(analyzeEraseGesture(points.slice(0, points.indexOf(corners[index]) + 1)));
      }
    }
    if (!active) return [];
    if (state) state.active = true;
  }
  return touching;
}

module.exports = { analyzeEraseGesture, findEraseTargets };
