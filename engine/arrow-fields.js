const { closestPointOnSegment, computeBBox } = require("./geometry");
const { visualInk, StrokeSpatialIndex } = require("./stroke-selection");
const { samePaperRegion } = require("./paper");

const ARROW_SEARCH_CELLS = 4;

function standaloneArrow(node) {
  if (node.arrowAttachmentResolved || node.autoMergeLocked) return null;
  if (node.topology) {
    if (node.topology.parts.length !== 1) return null;
    const part = node.topology.parts[0];
    if (part.descriptor.arrowAttachmentResolved) return null;
    return standaloneArrow({ ...part.descriptor, strokes: node.strokes });
  }
  if (node.primitive !== "arrow" && !node.strokes.every(stroke => stroke.primitive === "arrow")) return null;
  return node.strokes.length === 1 ? node.strokes[0].arrow || node.arrow || null : null;
}

function tailRay(arrow, cellSize) {
  const tail = arrow.shaft[0];
  const next = (arrow.shaftCurve || arrow.shaft).find(point => Math.hypot(point.x - tail.x, point.y - tail.y) > 1e-7);
  if (!next) return null;
  const length = Math.hypot(next.x - tail.x, next.y - tail.y);
  const dx = (tail.x - next.x) / length, dy = (tail.y - next.y) / length;
  const reach = cellSize * ARROW_SEARCH_CELLS;
  return { tail, dx, dy, reach, width: cellSize / 2,
    bbox: computeBBox([tail, { x: tail.x + dx * reach, y: tail.y + dy * reach }]) };
}

// Clip real ink segments to a one-voxel-wide corridor behind the tail. Neither
// blocked/smoothed VDB cells nor pen-up jumps can provide an attachment point.
function inkDistanceInRay(stroke, ray) {
  const project = point => ({ x: (point.x - ray.tail.x) * ray.dx + (point.y - ray.tail.y) * ray.dy,
    y: -(point.x - ray.tail.x) * ray.dy + (point.y - ray.tail.y) * ray.dx });
  const points = visualInk(stroke).points;
  let distance = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = project(points[i]), b = project(points[i + 1] && !points[i + 1].move ? points[i + 1] : points[i]);
    let lo = 0, hi = 1;
    for (const [axis, min, max] of [["x", 0, ray.reach], ["y", -ray.width, ray.width]]) {
      const delta = b[axis] - a[axis];
      if (Math.abs(delta) < 1e-10) { if (a[axis] < min || a[axis] > max) hi = -1; }
      else {
        const from = (min - a[axis]) / delta, to = (max - a[axis]) / delta;
        lo = Math.max(lo, Math.min(from, to)); hi = Math.min(hi, Math.max(from, to));
      }
    }
    if (lo > hi) continue;
    const at = t => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    const start = at(lo), end = at(hi), nearest = closestPointOnSegment(0, 0, start.x, start.y, end.x, end.y);
    const next = Math.hypot(nearest.x, nearest.y);
    if (next <= ray.reach + 1e-7) distance = Math.min(distance, next);
  }
  return distance;
}

function arrowFieldCandidates(nodes, cellSize, canvas) {
  return require('./cooperative').drain(arrowFieldSteps(nodes,cellSize,canvas))
    .map(({index, targets}) => ({index, targets: [...targets.keys()]}));
}

function* arrowFieldSteps(nodes, cellSize, canvas) {
  const arrows = [];
  for (const [index,node] of nodes.entries()) {
    const arrow = standaloneArrow(node), ray = arrow && tailRay(arrow, cellSize);
    if (ray) arrows.push({index,ray});
    if (index%128===127) yield;
  }
  if (!arrows.length) return [];
  const owners = new Map(), order = new Map(), spatial = new StrokeSpatialIndex([],cellSize*4);
  let count=0;
  for (const [index,node] of nodes.entries()) {
    const parts = node.topology?.parts || [{ descriptor: node }];
    for (const part of parts) for (const stroke of node.strokes) {
      if (part.strokeIds && !part.strokeIds.includes(stroke.id) || (stroke.primitive || part.descriptor.primitive) === "arrow") continue;
      owners.set(stroke,index); order.set(stroke,count++); spatial.add(stroke);
      if (count%128===0) yield;
    }
  }
  const results=[];
  for (const {index,ray} of arrows) {
    yield;
    const hits=[];
    for (const stroke of spatial.query(ray.bbox, ray.width)) {
      const owner = owners.get(stroke);
      if (owner === index || !!stroke.sketch !== !!nodes[index].strokes[0].sketch || !samePaperRegion(nodes[index], nodes[owner], canvas)) continue;
      const distance = inkDistanceInRay(stroke, ray);
      if (Number.isFinite(distance)) hits.push({owner,strokeId:stroke.id,distance,order:order.get(stroke)});
      if (++count%32===0) yield;
    }
    hits.sort((a,b)=>a.distance-b.distance || a.order-b.order);
    // Keep the actual hit for each candidate. The closest field may be
    // excluded, and the chosen field can itself be split by scissors later.
    const targets = new Map();
    for (const hit of hits) if (!targets.has(hit.owner)) targets.set(hit.owner, hit.strokeId);
    results.push({index,targets});
  }
  return results;
}

// Older composites only recorded that the search finished. Restrict recovery
// to existing ink outside the arrow's manually joined component.
function legacyArrowTarget(arrow, strokes, excluded, cellSize) {
  const ray = arrow?.arrow && tailRay(arrow.arrow, cellSize);
  if (!ray) return null;
  let best = Infinity, target = null;
  for (const stroke of strokes) {
    if (excluded.has(stroke.id) || stroke.primitive === "arrow" || !!stroke.sketch !== !!arrow.sketch) continue;
    const distance = inkDistanceInRay(stroke, ray);
    if (distance < best) { best = distance; target = stroke.id; }
  }
  return target;
}

module.exports = { ARROW_SEARCH_CELLS, arrowFieldCandidates, arrowFieldSteps, legacyArrowTarget };
