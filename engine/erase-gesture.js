const { computeBBox, strokeLength, strokeSeparation } = require("./geometry");
const { simplifyPoints } = require("./primitives");
const { createEraseLasso, updateEraseLasso, pathTouchesEraseRegions, polygonsTouchEraseRegions } = require("./erase-lasso");
const contactCaches = new WeakMap();

function contactCache(points, state) {
  if (!state || typeof state !== "object") return null;
  let cache = contactCaches.get(state);
  if (!cache || cache.points !== points || cache.length > points.length ||
    cache.first !== points[0] || cache.last !== points[cache.length - 1]) {
    cache = { points, length: 0, first: points[0], bbox: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
      targets: new WeakMap(), prefixes: new Map(), analyzed: -1, active: false };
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

function analyzeEraseGesture(points, simplified) {
  if (!Array.isArray(points) || points.length < 8 || points.some(point => point.move)) return null;
  const bbox = computeBBox(points);
  if (Math.hypot(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY) < 18 || strokeLength({ points }) < 60) return null;
  simplified ||= simplifyPoints(points, 2);
  // Coarse corners suppress pen wobble; a finer pass preserves tight retraces
  // and a broader pass tolerates rounded/large handwriting. All use raw turns.
  const scratch = scratchReversals(points, simplified) || scratchReversals(points, simplifyPoints(points, .5)) || scratchReversals(points, simplifyPoints(points, 3));
  return scratch ? { points, bbox, ...scratch, sharp: true } : null;
}

function scratchReversals(points, simplified) {
  let reversals = 0, sharp = 0, abrupt = 0, previousSign = 0, previousAngle = 0;
  let xx = 0, xy = 0, yy = 0;
  let angleSum = 0, bends = 0;
  const reset = () => { reversals = sharp = abrupt = previousSign = xx = xy = yy = angleSum = 0; };
  const nearCorner = (index, direction, remaining) => {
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
    const signedAngle = Math.atan2(ax * by - ay * bx, ax * bx + ay * by), angle = Math.abs(signedAngle);
    if (angle >= Math.PI / 5) bends++;
    // A scratch is a run of near-reversals, not accumulated bends anywhere in
    // a word. Alternating turns reject stars/loops; almost straight retracing
    // has an unstable cross-product sign and may legitimately turn either way.
    if (angle <= Math.PI * 13 / 18) { reset(); continue; }
    const sign = Math.sign(signedAngle);
    if (sign === previousSign && Math.max(angle, previousAngle) < Math.PI * 11 / 12) reset();
    const lengthA = Math.hypot(ax, ay), lengthB = Math.hypot(bx, by);
    if (!reversals) { xx = ax * ax / lengthA ** 2; xy = ax * ay / lengthA ** 2; yy = ay * ay / lengthA ** 2; }
    xx += bx * bx / lengthB ** 2; xy += bx * by / lengthB ** 2; yy += by * by / lengthB ** 2;
    reversals++; previousSign = sign; previousAngle = angle; angleSum += angle;
    // A smooth sine can also have large simplified angles. Confirm abrupt
    // turns on the original pen samples, independently of their event density.
    const rawIndex = points.indexOf(b);
    const radius = Math.max(1.2, Math.min(lengthA, lengthB) * .1);
    const before = nearCorner(rawIndex, -1, radius), after = nearCorner(rawIndex, 1, radius);
    const ux = b.x - before.x, uy = b.y - before.y, vx = after.x - b.x, vy = after.y - b.y;
    if (Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) > Math.PI / 2) sharp++;
    const rawBefore = nearCorner(rawIndex, -1, .1), rawAfter = nearCorner(rawIndex, 1, .1);
    const rx = b.x - rawBefore.x, ry = b.y - rawBefore.y, sx = rawAfter.x - b.x, sy = rawAfter.y - b.y;
    if (Math.abs(Math.atan2(rx * sy - ry * sx, rx * sx + ry * sy)) > Math.PI / 2) abrupt++;
    // The direction tensor ignores forward/backward sign and canvas rotation.
    // Most preceding bends must belong to this run, so a few retraced letters
    // near the end of ordinary writing cannot unexpectedly switch tools.
    // Strong alignment tolerates one rounded turnaround in a tight scrub.
    const alignment = Math.hypot(xx - yy, 2 * xy) / (xx + yy);
    const deliberate = angleSum / reversals >= Math.PI * 5 / 6 && alignment > .85 && (sharp >= 5 || sharp >= 4 && alignment > .92);
    const angularZigzag = sharp >= reversals * .9 && angleSum / reversals >= Math.PI * 7 / 9 && alignment > .75;
    if (reversals >= 6 && reversals >= bends * .8 && abrupt >= 2 && (deliberate || angularZigzag)) {
      // The lasso starts at the confirmed turnaround, excluding the outgoing
      // segment's still-growing endpoint.
      return { reversals, endIndex: rawIndex };
    }
  }
  return null;
}

function firstActivationIndex(points,end) {
  // RDP may choose a different turnaround once later ink is appended. Resolve
  // the first accepted raw prefix once, only after activation, so a batched
  // pen-up uses exactly the origin that point-by-point preview would latch.
  const prefix=points.slice(0,7);
  for(let index=7;index<end;index++) {
    prefix.push(points[index]);
    const gesture=analyzeEraseGesture(prefix);
    if(gesture)return gesture.endIndex;
  }
  return 0;
}

function activateEraseGesture(points, state = null) {
  if (!Array.isArray(points) || points.length < 2) return false;
  const cache = contactCache(points, state);
  if (state?.active) return true;
  const box = cache?.bbox || computeBBox(points);
  if (points.length < 8 || Math.hypot(box.maxX - box.minX, box.maxY - box.minY) < 18) return false;
  let active = cache?.active || false;
  let activationIndex = cache?.activationIndex;
  if (cache?.analyzed !== points.length) {
    let activationEnd=points.length;
    const corners = simplifyPoints(points, 2);
    let gesture = analyzeEraseGesture(points, corners);
    active = !!gesture;
    if (gesture) activationIndex = gesture.endIndex;
    // Pen-up can arrive before the first preview frame. Recover an activating
    // prefix even if the later continuation changed RDP's corner selection.
    // Cache activation indices only: no raw-path copies or document geometry.
    let end = 0;
    for (let index = 7; !active && index < corners.length - 1; index++) {
      while (points[end] !== corners[index]) end++;
      if (cache?.prefixes.has(end)) gesture = cache.prefixes.get(end);
      else {
        const prefix = analyzeEraseGesture(points.slice(0, end + 1));
        gesture = prefix ? {endIndex:prefix.endIndex} : null;
        if (cache) {
          cache.prefixes.set(end, gesture);
          if (cache.prefixes.size > 64) cache.prefixes.delete(cache.prefixes.keys().next().value);
        }
      }
      active = !!gesture;
      if (gesture) { activationIndex = gesture.endIndex;activationEnd=end+1; }
    }
    if(active && state)activationIndex=firstActivationIndex(points,activationEnd);
    if (cache) { cache.analyzed = points.length; cache.active = active; cache.activationIndex = activationIndex; }
  }
  if (active && state) { state.active = true;state.activationIndex = activationIndex; }
  return active;
}

function eraseRegions(points,state) {
  if (!Array.isArray(points) || points.length < 2) return [];
  const cache = contactCache(points,state);
  if (!cache) return [];
  if (!cache.lasso) cache.lasso = createEraseLasso(points,Math.min(points.length-1,state.activationIndex ?? 0));
  updateEraseLasso(cache.lasso,points);
  return cache.lasso.regions;
}

function previewEraseRegions(points,state) {
  return state?.active ? eraseRegions(points,state).map(region=>region.points) : [];
}

function findEraseTargets(points, strokes, state = null, widthFor = () => 2) {
  if (!Array.isArray(points) || points.length < 2) return [];
  state ||= {active:false};
  // Activation is motion-only, including on empty paper. Ordinary writing must
  // reject before obtaining the document or performing any segment searches.
  if (!activateEraseGesture(points, state)) return [];
  const cache = contactCache(points, state);
  const regions = eraseRegions(points,state), regionVersion = cache.lasso.version;
  const bboxOfGesture = cache?.bbox || computeBBox(points);
  if(typeof strokes==="function")strokes=strokes(bboxOfGesture);
  if(!strokes.length)return [];
  const tails = new Map();
  const touching = strokes.filter((stroke) => {
    const bbox = stroke.bbox || computeBBox(stroke.points);
    const tolerance = 3 + Math.max(0, widthFor(stroke) - 2) / 2;
    const previous = cache?.targets.get(stroke);
    const reusable = previous?.points === stroke.points && previous.tolerance === tolerance;
    if (reusable && (previous.touching || previous.regionVersion === regionVersion && (previous.enclosed || previous.count === points.length))) return previous.touching || previous.enclosed;
    let touching = reusable ? previous.touching : false;
    if ((!reusable || previous.count !== points.length) && !(bbox.maxX < bboxOfGesture.minX - tolerance || bbox.minX > bboxOfGesture.maxX + tolerance ||
      bbox.maxY < bboxOfGesture.minY - tolerance || bbox.minY > bboxOfGesture.maxY + tolerance)) {
      const start = reusable ? Math.max(0, previous.count - 1) : 0;
      // Only new segments can add contact. Share one immutable tail across all
      // targets with this checked offset, including the segment at the seam.
      if (!tails.has(start)) tails.set(start, { points: points.slice(start) });
      touching = strokeSeparation(tails.get(start), stroke).distance <= tolerance;
    }
    const enclosed = !touching && (reusable && previous.regionVersion === regionVersion ? previous.enclosed :
      regions.length > 0 && pathTouchesEraseRegions(stroke.points,regions,bbox));
    cache?.targets.set(stroke, { points: stroke.points, tolerance, count: points.length, regionVersion, touching, enclosed });
    return touching || enclosed;
  });
  return touching;
}

function findHighlightEraseTargets(points,highlights,state = null,{isFragmentVisible} = {}) {
  state ||= {active:false};
  if (!activateEraseGesture(points, state) || !highlights.all.length) return [];
  const { pathTouchesPolygons } = require("./highlight-geometry");
  const regions = eraseRegions(points,state);
  return highlights.all.filter(mark => {
    const polygons = highlights.polygons(mark,{isFragmentVisible});
    return pathTouchesPolygons(points,polygons) || regions.length && polygonsTouchEraseRegions(polygons,regions);
  }).map(mark => mark.id);
}

module.exports = { analyzeEraseGesture,activateEraseGesture,findEraseTargets,findHighlightEraseTargets,previewEraseRegions };
