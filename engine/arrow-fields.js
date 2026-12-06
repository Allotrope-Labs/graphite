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
  const arrows = nodes.flatMap((node, index) => {
    const arrow = standaloneArrow(node), ray = arrow && tailRay(arrow, cellSize);
    return ray ? [{ index, ray }] : [];
  });
  if (!arrows.length) return [];
  const owners = new Map(), ink = [];
  nodes.forEach((node, index) => {
    const parts = node.topology?.parts || [{ descriptor: node, strokeIds: node.strokes.map(stroke => stroke.id) }];
    for (const part of parts) for (const stroke of node.strokes) {
      if (!part.strokeIds.includes(stroke.id) || (stroke.primitive || part.descriptor.primitive) === "arrow") continue;
      owners.set(stroke, index); ink.push(stroke);
    }
  });
  const spatial = new StrokeSpatialIndex(ink, cellSize * 4), order = new Map(ink.map((stroke, index) => [stroke, index]));
  return arrows.map(({ index, ray }) => {
    const hits = spatial.query(ray.bbox, ray.width).flatMap(stroke => {
      const owner = owners.get(stroke);
      if (owner === index || !samePaperRegion(nodes[index], nodes[owner], canvas)) return [];
      const distance = inkDistanceInRay(stroke, ray);
      return Number.isFinite(distance) ? [{ owner, distance, order: order.get(stroke) }] : [];
    }).sort((a, b) => a.distance - b.distance || a.order - b.order);
    return { index, targets: [...new Set(hits.map(hit => hit.owner))] };
  });
}

module.exports = { ARROW_SEARCH_CELLS, arrowFieldCandidates };
