const { computeBBox, strokeLength } = require("./geometry");
const { pointSegmentDistanceSq } = require("./primitives");
const { normalizeScratchSensitivity } = require("./scratch-sensitivity");

const BEND = Math.PI / 5;
const ABRUPT_RADIUS = .1;
// Charge distance tests and the more expensive per-corner passes. A single
// coalesced event can contain a whole word. Bound its total search cost, not
// its duration or sample rate. Use the same schedule regardless of frame rate.
const SEARCH_BUDGET = 262144;
const CORNER_COST = 24;
const WORK_PER_SAMPLE = 256;

// Below 50% require a steadier beat for sharp zigzags and a faster tempo
// for the speed shortcut. Only a confident scrub can trigger at five turns.
function thresholds(sensitivity, sketch) {
  const bias = (normalizeScratchSensitivity(sensitivity) - 50) / 50;
  const strict = Math.max(0, -bias), minTurns = bias >= .5 ? 5 : 6;
  return { minTurns, minTurnSum: minTurns * Math.PI * 7 / 9,
    // Sketch requires a quick beat even at maximum sensitivity. This lets
    // short pen flicks qualify without demanding a large excursion on paper.
    sketch, maxSweepMs: 112 + 8 * bias,
    minLength: sketch ? 36 : 60, minSpan: sketch ? 10 : 18, minLeg: sketch ? 2.5 : 3,
    fastMs: 50 - 20 * strict, crispVariation: .1 - .05 * strict,
    maxVariation: .25 + .05 * Math.max(0, bias), earlyVariation: .10 + .10 * Math.max(0, bias - .5) };
}

function createScratchMotion(sensitivity, sketch = false) {
  return { limits: thresholds(sensitivity, sketch), length: 0, dx: 0, dy: 0, turnSum: 0, possibleAbrupt: 0, nextCheck: 0, work: null };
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
  const { minTurns, minTurnSum, minLength, minSpan } = motion.limits;
  if (motion.turnSum < minTurnSum || motion.possibleAbrupt < 2) {
    const dot = motion.dx * dx + motion.dy * dy;
    if (distance < ABRUPT_RADIUS) motion.possibleAbrupt = 2;
    if (dot < 0) motion.possibleAbrupt++;
    if (motion.length > distance) motion.turnSum += Math.abs(Math.atan2(motion.dx * dy - motion.dy * dx, dot));
    motion.dx = dx; motion.dy = dy;
  }
  if (end < minTurns + 1 || motion.possibleAbrupt < 2 || motion.turnSum < minTurnSum || motion.length < minLength ||
      Math.hypot(box.maxX - box.minX, box.maxY - box.minY) < minSpan) return null;
  const work = motion.work ||= createWorkspace(motion.limits);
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

function analyzeEraseGesture(points, sensitivity, sketch = false) {
  const limits = thresholds(sensitivity, sketch);
  if (!Array.isArray(points) || points.length < limits.minTurns + 2 || points.some(point => point.move)) return null;
  const bbox = computeBBox(points);
  if (Math.hypot(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY) < limits.minSpan || strokeLength({ points }) < limits.minLength) return null;
  const scratch = detectScratch(points, points.length - 1, createWorkspace(limits));
  return scratch ? { points, bbox, ...scratch, sharp: true } : null;
}

function createWorkspace(limits) {
  return { limits, remaining: SEARCH_BUDGET, stack: [], fine: [], medium: [], coarse: [], broad: [], wide: [], merged: [], turns: [] };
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
  const { fine, medium, coarse, broad, wide } = work;
  if (fine.length < work.limits.minTurns + 2) return null;
  // Original tolerances 2, .5, 3, followed by rhythm-only recovery at 2, .5,
  // 1 and 4. Equal vertex counts in these nested sets imply identical paths.
  return scratchReversals(points, coarse, end, work, false) ||
    (fine.length !== coarse.length && scratchReversals(points, fine, end, work, false)) ||
    (broad.length !== coarse.length && scratchReversals(points, broad, end, work, false)) ||
    mergedScratch(points, coarse, end, work) ||
    (fine.length !== coarse.length && mergedScratch(points, fine, end, work)) ||
    (medium.length !== coarse.length && medium.length !== fine.length && mergedScratch(points, medium, end, work)) ||
    (wide.length !== coarse.length && mergedScratch(points, wide, end, work)) || null;
}

function mergedScratch(points, corners, end, work) {
  if (corners.length < work.limits.minTurns + 2) return null;
  const { merged } = work;
  merged.length = 0; merged.push(0);
  let a = points[0];
  for (let i = 1; i < corners.length - 1; i++) {
    const b = points[corners[i]], c = points[corners[i + 1]];
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    if (Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by)) < BEND) continue;
    merged.push(corners[i]); a = b;
  }
  merged.push(end);
  return scratchReversals(points, merged, end, work, true);
}

// Cursive can reverse on a steady beat while travelling along the line.
// Measure the first six turns of this run so a later descender cannot rotate
// the axis and make the preceding letter look like a stationary scrub.
function retracesBand(start, turns, crisp, early, fastSketch) {
  let axisX = 0, axisY = 0, shortest = Infinity, longest = 0;
  const sweeps = early ? 4 : 5;
  for (let i = 1; i <= sweeps; i++) {
    const dx = turns[i].x - turns[i - 1].x, dy = turns[i].y - turns[i - 1].y;
    axisX += i % 2 ? dx : -dx;
    axisY += i % 2 ? dy : -dy;
    const lengthSq = dx * dx + dy * dy;
    shortest = Math.min(shortest, lengthSq);
    longest = Math.max(longest, lengthSq);
  }
  // A deliberately wide, sharp zigzag also repeats its sweep length. Require
  // closer agreement for early activation, before the usual sixth return.
  if (crisp && longest <= shortest * (early ? 1.15 : 1.25) ** 2) return true;
  // With only five turns, require two complete returns to the same narrow
  // band. A short lead-in or a single tall loop is not enough evidence.
  if (early) {
    const dx = turns[4].x - turns[0].x, dy = turns[4].y - turns[0].y;
    const lengthSq = axisX * axisX + axisY * axisY;
    return lengthSq > 0 && longest <= shortest * 1.35 ** 2 && Math.abs(dx * axisY - dy * axisX) <= .08 * lengthSq;
  }
  // A tall loop between shorter strokes can retrace the same narrow band.
  // Reject it only when the span changes substantially AND the hand slows
  // down mid-run. Neither a slow scrub nor a change of size alone is enough.
  if (longest > shortest * 1.8 ** 2) {
    const entry = turns[1].t - turns[0].t;
    const middle = Math.max(turns[2].t - turns[1].t, turns[3].t - turns[2].t, turns[4].t - turns[3].t);
    if (middle > entry * 1.15) return false;
  }
  axisX /= 5; axisY /= 5;
  const heightSq = axisX * axisX + axisY * axisY;
  if (!heightSq) return false;
  // Compare returns to the same side (i to i+2). Give the first pair more
  // weight, before the hand starts travelling towards the target. Each return
  // spans two sweeps, so the weights 3,3,2,2 cover 20 sweep heights.
  const dx = 3 * (turns[2].x - turns[0].x + turns[3].x - turns[1].x) +
    2 * (turns[4].x - turns[2].x + turns[5].x - turns[3].x);
  const dy = 3 * (turns[2].y - turns[0].y + turns[3].y - turns[1].y) +
    2 * (turns[4].y - turns[2].y + turns[5].y - turns[3].y);
  const drift = Math.abs(dx * axisY - dy * axisX) / (20 * heightSq);
  // On small, fast sketch scrubs a little sideways travel can be a large
  // fraction of the sweep height. Still bound drift to reject travelling ink.
  if (drift <= .10 || fastSketch && drift <= .22) return true;
  if (drift > .18) return false;

  // Allow a wider band when the hand speeds up into the scrub. Compare the
  // first four sweeps with the last pair. Limit the lead-in by distance so
  // holding the pen still before a letter cannot manufacture acceleration.
  const first = turns[0], last = turns[5];
  const approach = Math.hypot(first.x - start.x, first.y - start.y) / Math.sqrt(heightSq);
  const period = (last.t - first.t) / 5;
  const lead = Math.min(first.t - start.t, period * Math.min(2, .5 + approach));
  const initial = (lead + turns[3].t - first.t) / 4;
  const final = (last.t - turns[3].t) / 2;
  // A short entry hook or one rushed leg cannot establish a faster rhythm.
  // Require the same 25% timing tolerance within the final pair.
  if (lead < period / 2 || Math.abs(last.t - turns[4].t - final) > final * .25) return false;
  return drift <= .11 + (initial / final - 1) / 6;
}

// Measure the rhythm of successive turnarounds, independent of pen event rate.
// Weak bends may only be bridged on a deep, regular retrace. On the original
// contours retain very fast scrubs, crisp regular zigzags and untimed input.
function confirmsRhythm(merged, count, angleSum, abrupt, sum, sumSquares, start, { turns, limits }) {
  const early = count === 5;
  if (!Number.isFinite(sum)) return !limits.sketch && !merged && !early;
  // Even perfectly regular hatching is ink in Sketch. Time the first returns,
  // independent of zoom, pen-down hesitation and any faster finish.
  if (limits.sketch) {
    const intervals = early ? 4 : 5;
    const elapsed = turns[intervals].t - turns[0].t;
    if (elapsed > intervals * limits.maxSweepMs) return false;
  }
  const mean = sum / (count - 1);
  const variation = Math.sqrt(Math.max(0, sumSquares / (count - 1) - mean * mean)) / mean;
  const crisp = !merged && abrupt === count && variation <= limits.crispVariation;
  const fast = !merged && mean <= limits.fastMs;
  const fastSketch = limits.sketch && !early && mean <= 90 && variation <= .2 && abrupt >= count - 1;
  if (!crisp && !fast && !fastSketch && !(angleSum / count >= Math.PI * 8 / 9 && variation <= limits.maxVariation)) return false;
  if (early && variation > limits.earlyVariation) return false;
  return (!early && fast && mean <= 30) || retracesBand(start, turns, crisp, early, fastSketch);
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

function scratchReversals(points, corners, end, work, merged) {
  const { turns, limits } = work;
  if (corners.length < limits.minTurns + 2) return null;
  let reversals = 0, sharp = 0, abrupt = 0, previousSign = 0, previousAngle = 0;
  let xx = 0, xy = 0, yy = 0, angleSum = 0, bends = 0;
  let previousTime, sum = 0, sumSquares = 0;
  for (let i = 1; i < corners.length - 1; i++) {
    const rawIndex = corners[i];
    const a = points[corners[i - 1]], b = points[rawIndex], c = points[corners[i + 1]];
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    const lengthA = Math.hypot(ax, ay), lengthB = Math.hypot(bx, by);
    if (Math.min(lengthA, lengthB) < limits.minLeg) continue;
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
    if (reversals < 6) turns[reversals] = b;
    reversals++; previousSign = sign; previousAngle = angle; previousTime = b.t; angleSum += angle;
    // Smooth waves may have large simplified angles. Check both radii on raw samples.
    if (sharpTurn(points, end, rawIndex, Math.max(1.2, Math.min(lengthA, lengthB) * .1))) sharp++;
    if (sharpTurn(points, end, rawIndex, ABRUPT_RADIUS)) abrupt++;
    if (reversals < limits.minTurns || reversals < bends * .8 || abrupt < 2) continue;
    const alignment = Math.hypot(xx - yy, 2 * xy) / (xx + yy);
    const deliberate = angleSum / reversals >= Math.PI * 5 / 6 && alignment > .85 && (sharp >= 5 || sharp >= 4 && alignment > .92);
    const angularZigzag = sharp >= reversals * .9 && angleSum / reversals >= Math.PI * 7 / 9 && alignment > .75;
    if ((deliberate || angularZigzag) && confirmsRhythm(merged, reversals, angleSum, abrupt, sum, sumSquares, points[0], work)) {
      return { reversals, endIndex: rawIndex };
    }
  }
  return null;
}

module.exports = { createScratchMotion, advanceScratch, analyzeEraseGesture };
