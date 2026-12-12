const { computeBBox, strokeLength } = require("./geometry");
const { numericStroke } = require("./ink-guard");

const ARROW_GAP_MS = 1400;
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);

function samplePath(points, count = 48) {
  const lengths = [0];
  for (let i = 1; i < points.length; i += 1) lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
  const total = lengths.at(-1);
  if (!total) return points;
  let segment = 1;
  return Array.from({ length: count }, (_, i) => {
    if (i === 0 || i === count - 1) { const point = points[i === 0 ? 0 : points.length - 1]; return { x:point.x, y:point.y }; }
    const at = total * i / (count - 1);
    while (segment < points.length - 1 && lengths[segment] < at) segment += 1;
    const a = points[segment - 1], b = points[segment];
    const u = (at - lengths[segment - 1]) / (lengths[segment] - lengths[segment - 1] || 1);
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
  });
}

function fitShaft(points) {
  if (!points || points.length < 2) return null;
  const tail = points[0], tip = points[points.length - 1];
  const length = distance(tail, tip);
  if (length < 45 || strokeLength({ points }) > length * 1.45) return null;
  const samples = samplePath(points);
  const dx = (tip.x - tail.x) / length, dy = (tip.y - tail.y) / length;
  let aa = 0, ab = 0, bb = 0, ay = 0, by = 0, sum = 0, weight = 0, maxDeviation = 0;
  for (const point of samples) {
    const u = ((point.x - tail.x) * dx + (point.y - tail.y) * dy) / length;
    if (u < -0.09 || u > 1.09) return null;
    const across = -(point.x - tail.x) * dy + (point.y - tail.y) * dx;
    // A cubic transverse profile has two independent controls. Unlike a
    // symmetric bow it can retain an off-centre bend or a gentle S, while its
    // longitudinal coordinate and both endpoints stay fixed to the pen.
    const a = 3 * u * (1 - u) ** 2, b = 3 * u * u * (1 - u);
    aa += a * a; ab += a * b; bb += b * b;
    ay += a * across; by += b * across;
    const basis = 4 * u * (1 - u);
    sum += across * basis; weight += basis * basis;
    maxDeviation = Math.max(maxDeviation, Math.abs(across));
  }
  if (maxDeviation > length * 0.4) return null;
  const determinant = aa * bb - ab * ab;
  if (determinant < 1e-10) return null;
  let controlA = (ay * bb - by * ab) / determinant, controlB = (by * aa - ay * ab) / determinant;
  if (maxDeviation < 1.5) controlA = controlB = 0;
  const offset = u => 3 * u * (1 - u) * (controlA * (1 - u) + controlB * u);
  let error = 0, bend = 0;
  for (const point of samples) {
    const u = ((point.x - tail.x) * dx + (point.y - tail.y) * dy) / length;
    const across = -(point.x - tail.x) * dy + (point.y - tail.y) * dx;
    error += (across - offset(u)) ** 2;
  }
  if (Math.sqrt(error / samples.length) > Math.max(4, length * 0.055)) return null;
  for (let i = 0; i <= 64; i++) { const value = offset(i / 64); if (Math.abs(value) > Math.abs(bend)) bend = value; }
  if (Math.abs(bend) > length * 0.4) return null;
  // Recognition uses the broad bow's stable direction: a corrected apex can
  // move quite far from the first shaft endpoint and must not flip its wings.
  const broadBend = weight ? sum / weight : 0;
  const tangentX = dx + dy * 4 * broadBend / length;
  const tangentY = dy - dx * 4 * broadBend / length;
  const tangentLength = Math.hypot(tangentX, tangentY);
  return { points, tail, tip, length, dx, dy, bend, controlA, controlB,
    tangentX:tangentX / tangentLength, tangentY:tangentY / tangentLength };
}

function fitWing(points, shaft) {
  if (points.length < 2) return null;
  const start = points[0], end = points[points.length - 1];
  const near = distance(start, shaft.tip) < distance(end, shaft.tip) ? start : end;
  const far = near === start ? end : start;
  if (distance(near, shaft.tip) > Math.max(12, Math.min(24, shaft.length * 0.16))) return null;
  // Pen-up hooks can turn a short wing back on itself. Measure the farthest
  // ink, not just the last sample, and weight fit error by travelled distance.
  const outer = points.reduce((best, point) => distance(point, shaft.tip) > distance(best, shaft.tip) ? point : best, far);
  const length = distance(near, outer);
  if (length < 7 || length > Math.min(100, shaft.length * 0.85) || strokeLength({ points }) > length * 1.7 + 4) return null;
  if (distance(near, shaft.tip) > Math.max(5, length * 0.62)) return null;
  const vx = outer.x - near.x, vy = outer.y - near.y;
  let error = 0;
  for (const point of samplePath(points, 24)) {
    const u = Math.max(0, Math.min(1, ((point.x-near.x)*vx+(point.y-near.y)*vy)/(length*length)));
    error += distance(point, {x:near.x+u*vx,y:near.y+u*vy}) ** 2;
  }
  if (Math.sqrt(error/24) > Math.max(4.5, length*0.24)) return null;
  const x = outer.x - shaft.tip.x, y = outer.y - shaft.tip.y;
  const back = -x * shaft.tangentX - y * shaft.tangentY;
  const side = -x * shaft.tangentY + y * shaft.tangentX;
  if (back < length * 0.22 || Math.abs(side) < length * 0.14 || Math.abs(side) > Math.hypot(back,side) * 0.98) return null;
  return { length, back, side, near, far, outer };
}

function makeArrow(stroke, shaft, a, b) {
  if (a.side * b.side >= 0 || Math.max(a.length, b.length) > Math.min(a.length, b.length) * 3) return null;
  // The shaft must dominate the head. Two intersecting strokes of a digit/#
  // can otherwise supply long, shallow "wings" around an arbitrary endpoint.
  if (Math.max(a.length, b.length) > shaft.length * 0.72 ||
    a.back < Math.hypot(a.back, a.side) * 0.3 || b.back < Math.hypot(b.back, b.side) * 0.3) return null;
  const finalPoint = stroke.points.at(-1);
  const endsAtApex = b.near === finalPoint;
  if (endsAtApex && distance(finalPoint, shaft.tip) > 1e-8) {
    const anchored = fitShaft(shaft.points.slice(0, -1).concat(finalPoint));
    if (!anchored) return null;
    shaft = anchored;
  }
  const angle = Math.atan2(shaft.dy, shaft.dx);
  const { dx, dy, bend } = shaft;
  const shaftPoints = Array.from({ length: 33 }, (_, index) => {
    const u = index / 32, offset = 3 * u * (1 - u) * (shaft.controlA * (1 - u) + shaft.controlB * u);
    if (!index) return { x:shaft.tail.x, y:shaft.tail.y };
    if (index === 32) return { x:shaft.tip.x, y:shaft.tip.y };
    return { x:shaft.tail.x + dx * shaft.length * u - dy * offset,
      y:shaft.tail.y + dy * shaft.length * u + dx * offset };
  });
  const tip = shaftPoints[shaftPoints.length - 1];
  const shaftCurve = [shaftPoints[0],
    { x:shaft.tail.x + dx * shaft.length / 3 - dy * shaft.controlA, y:shaft.tail.y + dy * shaft.length / 3 + dx * shaft.controlA },
    { x:shaft.tip.x - dx * shaft.length / 3 - dy * shaft.controlB, y:shaft.tip.y - dy * shaft.length / 3 + dx * shaft.controlB }, tip];
  const tangent = { x:dx + dy * 3 * shaft.controlB / shaft.length, y:dy - dx * 3 * shaft.controlB / shaft.length };
  const norm = Math.hypot(tangent.x, tangent.y);
  tangent.x /= norm; tangent.y /= norm;
  const headLength = (a.length + b.length) / 2;
  // Mirror a single head about the actual cubic tangent. Only its scale and
  // traversal order come from the pen, including for strongly curved shafts.
  const canonicalWing = wing => {
    const back = headLength * Math.cos(Math.PI / 5);
    const side = Math.sign(wing.side) * headLength * Math.sin(Math.PI / 5);
    return { length:headLength, side, far:{ x:tip.x - tangent.x * back - tangent.y * side,
      y:tip.y - tangent.y * back + tangent.x * side } };
  };
  a = canonicalWing(a);
  b = canonicalWing(b);
  const control = wing => {
    const bow = Math.sign(wing.side) * Math.min(wing.length * .06, 3);
    return { x:(tip.x + wing.far.x) / 2 - tangent.y * 2 * bow,
      y:(tip.y + wing.far.y) / 2 + tangent.x * 2 * bow };
  };
  const arm = (wing, control) => Array.from({ length: 13 }, (_, index) => {
    const u = index / 12;
    if (!index) return { ...tip };
    if (index === 12) return { x:wing.far.x, y:wing.far.y };
    return { x:(1 - u) ** 2 * tip.x + 2 * u * (1 - u) * control.x + u * u * wing.far.x,
      y:(1 - u) ** 2 * tip.y + 2 * u * (1 - u) * control.y + u * u * wing.far.y };
  });
  const controlA = control(a), controlB = control(b);
  const left = arm(a, controlA), right = arm(b, controlB);
  // Sample the same quadratics used by the vector renderer.
  const head = left.slice().reverse().concat(right.slice(1));
  const all = shaftPoints.concat(left.slice(1), left.slice(0, -1).reverse(), right.slice(1),
    endsAtApex ? right.slice(0, -1).reverse() : []);
  const firstTime = stroke.points[0].t || 0, lastTime = stroke.points[stroke.points.length - 1].t || firstTime;
  const points = all.map((point, index) => ({ ...point, pressure: 0.5, t: firstTime + (lastTime - firstTime) * index / (all.length - 1) }));
  const degrees = ((angle * 180 / Math.PI) % 360 + 360) % 360;
  return require("./ink-style").inheritCanonicalInk({ ...stroke, points, bbox: computeBBox(points), primitive: "arrow", barrier: false, angle: degrees,
    originalStrokes:require("./ink-sources").inkSources([stroke]),
    arrow: { angle: degrees, curvature: bend, headLength, shaft: shaftPoints, head, shaftCurve,
      headCurve:[head[0], controlA, tip, controlB, head.at(-1)] } }, [stroke]);
}

function shaftCandidates(stroke) {
  const vertices = require("./primitives").simplifyPoints(stroke.points, 3);
  if (vertices.length < 3 || vertices.length > 24) return [];
  const result = [];
  for (let index = 1; index < vertices.length - 1; index += 1) {
    const tipIndex = stroke.points.indexOf(vertices[index]);
    const shaft = fitShaft(stroke.points.slice(0, tipIndex + 1));
    if (shaft) result.push({shaft,tipIndex});
  }
  return result;
}

function continuousArrow(stroke) {
  if (stroke.preserveInk || stroke.primitive) return null;
  if(stroke.points.some(p=>p.move))return null;
  if(stroke.points.length>1024)stroke={...stroke,originalStrokes:require("./ink-sources").inkSources([stroke]),points:samplePath(stroke.points,1024)};
  const box = stroke.bbox || computeBBox(stroke.points);
  const extent = Math.max(box.maxX - box.minX, box.maxY - box.minY);
  // Closed/near-closed handwriting (0, 8, infinity) has no tail distinct from
  // its head. Local bends must not be reinterpreted as a shaft and two wings.
  if (stroke.points.length < 3 || distance(stroke.points[0], stroke.points.at(-1)) < extent * 0.3) return null;
  for (const {shaft,tipIndex} of shaftCandidates(stroke)) {
    const rest = stroke.points.slice(tipIndex);
    const vertices = require("./primitives").simplifyPoints(rest, 3);
    if (vertices.length < 4) continue;
    // Find the outward wing, then the return to the apex. Neither retracing
    // nor the second apex has to reproduce exactly the original pen samples.
    for (let first = 1; first < vertices.length - 2; first += 1) {
      const firstIndex = rest.indexOf(vertices[first]);
      const a = fitWing(rest.slice(0, firstIndex + 1), shaft);
      if (!a) continue;
      for (let apex = first + 1; apex < vertices.length - 1; apex += 1) {
        const apexIndex = rest.indexOf(vertices[apex]);
        const tolerance = Math.max(12, Math.min(42, shaft.length * 0.25));
        if (distance(vertices[apex], shaft.tip) > tolerance) continue;
        const advance = (vertices[apex].x-shaft.tip.x)*shaft.dx+(vertices[apex].y-shaft.tip.y)*shaft.dy;
        const aligned = advance > 4 ? fitShaft(shaft.points.concat(vertices[apex])) : shaft;
        if (!aligned) continue;
        const headShaft = {...aligned,tip:vertices[apex]};
        const returned = fitWing(rest.slice(firstIndex, apexIndex + 1), headShaft);
        if (!returned || returned.side * a.side <= 0) continue;
        const b = fitWing(rest.slice(apexIndex), headShaft);
        if (!b) continue;
        const result = makeArrow(stroke, aligned, a, b);
        if (result) return result;
      }
    }
  }
  return null;
}

function recognizeArrow(stroke, recent, startedAt = stroke.createdAt, lineIds = new Set()) {
  if (stroke.primitive || stroke.preserveInk || stroke.points.some(point=>point.move)) return null;
  const continuous = continuousArrow(stroke);
  if (continuous) return { stroke: continuous, consumed: [] };
  const candidates = recent.filter((item) => require("./comment-ink").sameInkKind(stroke, item) && !item.primitive && !item.preserveInk &&
    !item.points.some(point=>point.move) && item.createdAt <= startedAt);
  let pending = false;
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const candidate = candidates[index];
    for (const points of [candidate.points, candidate.points.slice().reverse()]) {
      const shaft = fitShaft(points);
      if (!shaft) continue;
      const head = require("./primitives").simplifyPoints(stroke.points, 2);
      const originalTip = lineIds.has(candidate.id) && points === candidate.points;
      if (originalTip || startedAt - candidate.createdAt <= ARROW_GAP_MS) for (let apex = 1; apex < head.length - 1; apex += 1) {
        const apexIndex=stroke.points.indexOf(head[apex]);
        const a = fitWing(stroke.points.slice(0,apexIndex+1), shaft), b = fitWing(stroke.points.slice(apexIndex), shaft);
        if (a && b) {
          const arrow = makeArrow(stroke, shaft, a, b);
          if (arrow && !numericStroke(stroke)) {arrow.originalStrokes=require("./ink-sources").inkSources([candidate,stroke]);return { stroke: require("./ink-style").inheritCanonicalInk(arrow, [candidate,stroke]), consumed: [candidate.id] };}
        }
      }
      const wing = fitWing(stroke.points, shaft);
      if (!wing) continue;
      for (const other of candidates.slice(index + 1)) {
        const firstGap = (other.startedAt ?? other.createdAt) - candidate.createdAt;
        if (firstGap < 0 || (!originalTip && (firstGap > ARROW_GAP_MS || startedAt - other.createdAt > ARROW_GAP_MS))) continue;
        const previousWing = fitWing(other.points, shaft);
        if (!previousWing) continue;
        const arrow = makeArrow(stroke, shaft, previousWing, wing);
        if (arrow) {arrow.originalStrokes=require("./ink-sources").inkSources([candidate,other,stroke]);return { stroke: require("./ink-style").inheritCanonicalInk(arrow, [candidate,other,stroke]), consumed: [candidate.id, other.id] };}
      }
      if (originalTip || startedAt - candidate.createdAt <= ARROW_GAP_MS) pending = true;
    }
    // A common two-stroke form is shaft + first wing, followed by the other
    // wing. Its shaft is deliberately not a standalone straight line.
    if (startedAt - candidate.createdAt <= ARROW_GAP_MS) for (const {shaft,tipIndex} of shaftCandidates(candidate)) {
      const a=fitWing(candidate.points.slice(tipIndex),shaft), b=fitWing(stroke.points,shaft);
      if (!a || !b) continue;
      const arrow=makeArrow(stroke,shaft,a,b);
      if (arrow) {arrow.originalStrokes=require("./ink-sources").inkSources([candidate,stroke]);return {stroke:require("./ink-style").inheritCanonicalInk(arrow, [candidate,stroke]),consumed:[candidate.id]};}
    }
  }
  return pending ? { pending: true } : null;
}

module.exports = { ARROW_GAP_MS, continuousArrow, recognizeArrow };
