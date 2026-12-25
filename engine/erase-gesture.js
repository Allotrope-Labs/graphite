const { computeBBox, strokeSeparation } = require("./geometry");
const { createScratchMotion, advanceScratch, analyzeEraseGesture } = require("./scratch-motion");
const { createEraseLasso, updateEraseLasso, pathTouchesEraseRegions, polygonsTouchEraseRegions } = require("./erase-lasso");
const contactCaches = new WeakMap();

function contactCache(points, state) {
  if (!state || typeof state !== "object") return null;
  let cache = contactCaches.get(state);
  if (!cache || cache.points !== points || cache.length > points.length ||
    cache.first !== points[0] || cache.last !== points[cache.length - 1]) {
    cache = { points, length: 0, first: points[0], bbox: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
      targets: new WeakMap(), motion: state.active ? null : createScratchMotion(state.sensitivity, state.sketch) };
    contactCaches.set(state, cache);
  }
  for (let index = cache.length; index < points.length; index++) {
    const { x, y } = points[index], box = cache.bbox;
    box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
    box.minY = Math.min(box.minY, y); box.maxY = Math.max(box.maxY, y);
    if (cache.motion) {
      const gesture = advanceScratch(cache.motion, points, index, box);
      if (gesture) {
        // Latch the first confirmed turnaround even on a coalesced pen-up.
        // The outgoing endpoint and all later travel belong to the lasso.
        state.active = true;
        state.activationIndex = gesture.endIndex;
        cache.motion = null;
      }
    }
  }
  cache.length = points.length; cache.last = points.at(-1);
  return cache;
}

function activateEraseGesture(points, state = null) {
  if (!Array.isArray(points) || !points.length) return false;
  if (state?.eraseMode==='hardware') { state.active=true;return true; }
  if (points.length < 2) return false;
  state ||= { active: false };
  contactCache(points, state);
  return !!state.active;
}

function eraseRegions(points,state) {
  if (state?.eraseMode==='hardware' || !Array.isArray(points) || points.length < 2) return [];
  const cache = contactCache(points,state);
  if (!cache) return [];
  if (!cache.lasso) cache.lasso = createEraseLasso(points,Math.min(points.length-1,state.activationIndex ?? 0));
  updateEraseLasso(cache.lasso,points);
  return cache.lasso.regions;
}

function previewEraseRegions(points,state) {
  return state?.active ? eraseRegions(points,state).map(region=>region.points) : [];
}

// Both the spatial query and the exact hit test use the same ink-width allowance.
function eraseTolerance(width) {
  return 3 + Math.max(0, width - 2) / 2;
}

function findEraseTargets(points, strokes, state = null, widthFor = () => 2) {
  state ||= {active:false};
  // Activation is motion-only, including on empty paper. Ordinary writing must
  // reject before obtaining the document or performing any segment searches.
  if (!activateEraseGesture(points, state)) return [];
  const cache = contactCache(points, state);
  const regions = eraseRegions(points,state), regionVersion = cache.lasso?.version;
  const bboxOfGesture = cache?.bbox || computeBBox(points);
  if(typeof strokes==="function")strokes=strokes(bboxOfGesture);
  if(!strokes.length)return [];
  const tails = new Map();
  const touching = strokes.filter((stroke) => {
    const bbox = stroke.bbox || computeBBox(stroke.points);
    const tolerance = eraseTolerance(widthFor(stroke));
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

module.exports = { analyzeEraseGesture,activateEraseGesture,eraseTolerance,findEraseTargets,findHighlightEraseTargets,previewEraseRegions };
