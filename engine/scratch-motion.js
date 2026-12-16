const { computeBBox, strokeLength } = require("./geometry");
const { pointSegmentDistanceSq } = require("./primitives");

const BEND = Math.PI / 5;
const MIN_TURN_SUM = 6 * Math.PI * 7 / 9;
const ABRUPT_RADIUS = .1;
// Charge distance tests and the more expensive per-corner passes. A single
// coalesced event can contain a whole word. Bound its total search cost, not
// its duration or sample rate. Use the same schedule regardless of frame rate.
const SEARCH_BUDGET = 262144;
const CORNER_COST = 24;
const WORK_PER_SAMPLE = 256;

function createScratchMotion() {
  return { length: 0, dx: 0, dy: 0, turnSum: 0, possibleAbrupt: 0, nextCheck: 0, work: null };
}

// A simplified polyline cannot have more total turning than the original.
// Also, at least two raw turns must exceed 90 degrees. For sub-radius samples
// leave that test to the exact arc-length check below.
function advanceScratch(motion, points, end, box) {
  const point = points[end];
  if (point.move) motion.nextCheck = Infinity;
  if (!end || end < motion.nextCheck) return null;
  const dx = point.x - points[end - 1].x, dy = point.y - points[end - 1].y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  if (!distance) return null;
  motion.length += distance;
  if (motion.turnSum < MIN_TURN_SUM || motion.possibleAbrupt < 2) {
    const dot = motion.dx * dx + motion.dy * dy;
    if (distance < ABRUPT_RADIUS) motion.possibleAbrupt = 2;
    if (dot < 0) motion.possibleAbrupt++;
    if (motion.length > distance) motion.turnSum += Math.abs(Math.atan2(motion.dx * dy - motion.dy * dx, dot));
    motion.dx = dx; motion.dy = dy;
  }
  if (end < 7 || motion.possibleAbrupt < 2 || motion.turnSum < MIN_TURN_SUM || motion.length < 60 ||
      Math.hypot(box.maxX - box.minX, box.maxY - box.minY) < 18) return null;
  const work = motion.work ||= createWorkspace();
  const before = work.remaining;
  const scratch = detectScratch(points, end, work);
  // Check every early prefix. Space out costly later checks, keeping every
  // original point for geometry, rhythm and lasso. Exhaustion preserves ink.
  if (work.remaining <= 0) motion.nextCheck = Infinity;
  else if (work.remaining < SEARCH_BUDGET * 2 / 3) {
    motion.nextCheck = end + Math.ceil((before - work.remaining) / WORK_PER_SAMPLE);
  }
  return scratch;
}

function analyzeEraseGesture(points) {
  if (!Array.isArray(points) || points.length < 8 || points.some(point => point.move)) return null;
  const bbox = computeBBox(points);
  if (Math.hypot(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY) < 18 || strokeLength({ points }) < 60) return null;
  const scratch = detectScratch(points, points.length - 1, createWorkspace());
  return scratch ? { points, bbox, ...scratch, sharp: true } : null;
}

function createWorkspace() {
  return { remaining: SEARCH_BUDGET, stack: [], fine: [], medium: [], coarse: [], broad: [], wide: [], merged: [] };
}

// Walk the RDP tree once in sample order. A split only survives a tolerance
// if its own distance AND every ancestor's distance exceed that tolerance.
// Keep raw indices so every pass sees the original timestamps and tangents.
function splitCorners(points, end, work) {
  const { stack, fine, medium, coarse, broad, wide } = work;
  fine.length = medium.length = coarse.length = broad.length = wide.length = 0;
  fine.push(0); medium.push(0); coarse.push(0); broad.push(0); wide.push(0);
  let left = 0, right = end, ceiling = Infinity;
  for (;;) {
    work.remaining -= right - left - 1;
    if (work.remaining < 0) return false;
    let best = .25, index = -1;
    const a = points[left], b = points[right];
    for (let i = left + 1; i < right; i++) {
      const d = pointSegmentDistanceSq(points[i], a, b);
      if (d > best) { best = d; index = i; }
    }
    if (index >= 0) {
      work.remaining -= CORNER_COST;
      ceiling = Math.min(ceiling, best);
      stack.push(right, ceiling);
      right = index;
      continue;
    }
    if (!stack.length) break;
    left = right;
    ceiling = stack.pop(); right = stack.pop();
    fine.push(left);
    if (ceiling > 1) medium.push(left);
    if (ceiling > 4) coarse.push(left);
    if (ceiling > 9) broad.push(left);
    if (ceiling > 16) wide.push(left);
  }
  fine.push(end); medium.push(end); coarse.push(end); broad.push(end); wide.push(end);
  return true;
}

function detectScratch(points, end, work) {
  if (!splitCorners(points, end, work)) return null;
  const { fine, medium, coarse, broad, wide, merged } = work;
  if (fine.length < 8) return null;
  // Original tolerances 2, .5, 3, followed by rhythm-only recovery at 2, .5,
  // 1 and 4. Equal vertex counts in these nested sets imply identical paths.
  return scratchReversals(points, coarse, end, false) ||
    (fine.length !== coarse.length && scratchReversals(points, fine, end, false)) ||
    (broad.length !== coarse.length && scratchReversals(points, broad, end, false)) ||
    mergedScratch(points, coarse, end, merged) ||
    (fine.length !== coarse.length && mergedScratch(points, fine, end, merged)) ||
    (medium.length !== coarse.length && medium.length !== fine.length && mergedScratch(points, medium, end, merged)) ||
    (wide.length !== coarse.length && mergedScratch(points, wide, end, merged)) || null;
}

function mergedScratch(points, corners, end, merged) {
  if (corners.length < 8) return null;
  merged.length = 0; merged.push(0);
  let a = points[0];
  for (let i = 1; i < corners.length - 1; i++) {
    const b = points[corners[i]], c = points[corners[i + 1]];
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    if (Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) < BEND) continue;
    merged.push(corners[i]); a = b;
  }
  merged.push(end);
  return scratchReversals(points, merged, end, true);
}

// Measure the rhythm of successive turnarounds, independent of pen event rate.
// Weak bends may only be bridged on a deep, regular retrace. On the original
// contours retain very fast scrubs, crisp regular zigzags and untimed input.
function confirmsRhythm(merged, count, angleSum, abrupt, sum, sumSquares) {
  if (!Number.isFinite(sum)) return !merged;
  const mean = sum / (count - 1);
  const variation = Math.sqrt(Math.max(0, sumSquares / (count - 1) - mean * mean)) / mean;
  return angleSum / count >= Math.PI * 8 / 9 && variation <= .25 ||
    !merged && (mean <= 50 || abrupt === count && variation <= .1);
}

function nearCorner(points, end, index, direction, remaining) {
  let point = points[index];
  for (let next = index + direction; next >= 0 && next <= end; next += direction) {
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
}

function sharpTurn(points, end, index, radius) {
  const b = points[index];
  const prev = points[index - 1], next = points[index + 1];
  const ax = b.x - prev.x, ay = b.y - prev.y, bx = next.x - b.x, by = next.y - b.y;
  // When both samples reach the radius, interpolation just scales the dot product.
  if (ax * ax + ay * ay >= radius * radius && bx * bx + by * by >= radius * radius) return ax * bx + ay * by < 0;
  const a = nearCorner(points, end, index, -1, radius), c = nearCorner(points, end, index, 1, radius);
  return (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0;
}

function scratchReversals(points, corners, end, merged) {
  if (corners.length < 8) return null;
  let reversals = 0, sharp = 0, abrupt = 0, previousSign = 0, previousAngle = 0;
  let xx = 0, xy = 0, yy = 0, angleSum = 0, bends = 0;
  let previousTime, sum = 0, sumSquares = 0;
  for (let i = 1; i < corners.length - 1; i++) {
    const rawIndex = corners[i];
    const a = points[corners[i - 1]], b = points[rawIndex], c = points[corners[i + 1]];
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    const lengthA = Math.hypot(ax, ay), lengthB = Math.hypot(bx, by);
    if (Math.min(lengthA, lengthB) < 3) continue;
    const signedAngle = Math.atan2(ax * by - ay * bx, ax * bx + ay * by), angle = Math.abs(signedAngle);
    if (angle >= BEND) bends++;
    // Alternating turns reject stars/loops. Almost straight retracing has an
    // unstable cross-product sign and may legitimately turn either way.
    if (angle <= Math.PI * 13 / 18) { reversals = 0; continue; }
    const sign = Math.sign(signedAngle);
    if (sign === previousSign && Math.max(angle, previousAngle) < Math.PI * 11 / 12) reversals = 0;
    if (!reversals) {
      sharp = abrupt = angleSum = sum = sumSquares = 0;
      xx = ax * ax / lengthA ** 2; xy = ax * ay / lengthA ** 2; yy = ay * ay / lengthA ** 2;
    } else {
      const dt = b.t - previousTime;
      sum += dt > 0 && Number.isFinite(dt) ? dt : NaN;
      sumSquares += dt * dt;
    }
    xx += bx * bx / lengthB ** 2; xy += bx * by / lengthB ** 2; yy += by * by / lengthB ** 2;
    reversals++; previousSign = sign; previousAngle = angle; previousTime = b.t; angleSum += angle;
    // Smooth waves may have large simplified angles. Check both radii on raw samples.
    if (sharpTurn(points, end, rawIndex, Math.max(1.2, Math.min(lengthA, lengthB) * .1))) sharp++;
    if (sharpTurn(points, end, rawIndex, ABRUPT_RADIUS)) abrupt++;
    if (reversals < 6 || reversals < bends * .8 || abrupt < 2) continue;
    const alignment = Math.hypot(xx - yy, 2 * xy) / (xx + yy);
    const deliberate = angleSum / reversals >= Math.PI * 5 / 6 && alignment > .85 && (sharp >= 5 || sharp >= 4 && alignment > .92);
    const angularZigzag = sharp >= reversals * .9 && angleSum / reversals >= Math.PI * 7 / 9 && alignment > .75;
    if ((deliberate || angularZigzag) && confirmsRhythm(merged, reversals, angleSum, abrupt, sum, sumSquares)) {
      return { reversals, endIndex: rawIndex };
    }
  }
  return null;
}

module.exports = { createScratchMotion, advanceScratch, analyzeEraseGesture };
