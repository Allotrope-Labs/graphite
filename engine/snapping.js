const { computeBBox, strokeLength } = require("./geometry");
const { numericStroke } = require("./ink-guard");
const { originIds } = require("./stroke-identity");
const {
  straightenLineStroke,
  straightenShapeStroke,
  simplifyPoints
} = require("./primitives");

const OPEN_KINDS = new Set(["line", "angle", "open-rectangle"]);
const SNAP_DISTANCE_PX = 18;
const DIRECTION_COS = Math.cos(Math.PI / 6);

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function vector(a, b) {
  return { x: b.x - a.x, y: b.y - a.y };
}

function directionDot(a, b) {
  const length = Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y);
  return length > 0 ? (a.x * b.x + a.y * b.y) / length : -1;
}

function asPrimitive(stroke, options) {
  if (OPEN_KINDS.has(stroke.primitive) || stroke.primitive === "rectangle") {
    return stroke;
  }
  if (stroke.primitive || stroke.barrier) return null;
  if (stroke.preserveInk || stroke.writingText) return null;
  if (numericStroke(stroke)) return null;
  const shape = straightenShapeStroke(stroke, options);
  if (shape) return shape.stroke;
  // These are temporary assembly candidates, not standalone line conversions.
  // Both the first side and the finishing side may be below lineMinVoxels.
  const cellSize = options.cellSize || 32;
  const minimum = Math.max(16, cellSize * 0.5);
  const line = straightenLineStroke(stroke, { ...options, lineMinVoxels: minimum / cellSize });
  return line ? line.stroke : null;
}

function neighbour(points, index) {
  return points[index === 0 ? 1 : points.length - 2];
}

function allowsContinuation(stroke, index, direction) {
  const points = stroke.points;
  const end = points.length - 1;
  if (stroke.primitive === "rectangle" || (index !== 0 && index !== end)) return true;
  if (stroke.primitive === "open-rectangle") {
    return directionDot(vector(points[index], points[index === 0 ? end : 0]), direction) >= DIRECTION_COS;
  }
  if (stroke.primitive === "angle") {
    // An L can only turn towards its missing opposite corner at either end.
    const expected = index === 0 ? vector(points[1], points[2]) : vector(points[1], points[0]);
    return directionDot(expected, direction) >= DIRECTION_COS;
  }
  const outward = vector(neighbour(points, index), points[index]);
  const dot = directionDot(outward, direction);
  return dot >= DIRECTION_COS || Math.abs(dot) <= 0.5;
}

function anchorsFor(target) {
  const points = target.stroke.points;
  const count = target.stroke.primitive === "rectangle" ? points.length - 1 : points.length;
  return Array.from({ length: count }, (_, index) => ({
    target, index, point: points[index],
    join: !target.final && OPEN_KINDS.has(target.stroke.primitive) && (index === 0 || index === points.length - 1)
  }));
}

function moveEndpoint(points, index, anchor, locked) {
  const adjacent = index === 0 ? 1 : points.length - 2;
  const edge = vector(points[index], points[adjacent]);
  const delta = vector(points[index], anchor);
  points[index] = { ...points[index], x: anchor.x, y: anchor.y };
  if (locked.has(adjacent)) return;
  if (Math.abs(edge.x) > Math.abs(edge.y) * 2) {
    points[adjacent].y = anchor.y;
  } else if (Math.abs(edge.y) > Math.abs(edge.x) * 2) {
    points[adjacent].x = anchor.x;
  } else {
    points[adjacent].x += delta.x;
    points[adjacent].y += delta.y;
  }
}

function snapPoints(stroke, start, end) {
  const points = stroke.points.map((point) => ({ ...point }));
  const last = points.length - 1;
  const locked = new Set();
  if (start) {
    moveEndpoint(points, 0, start.point, locked);
    locked.add(0);
  }
  if (end) moveEndpoint(points, last, end.point, locked);
  for (let index = 1; index < points.length; index += 1) {
    if (distance(points[index - 1], points[index]) < 8 || directionDot(
      vector(stroke.points[index - 1], stroke.points[index]),
      vector(points[index - 1], points[index])
    ) < DIRECTION_COS) return null;
  }
  return points;
}

function oriented(points, firstIndex) {
  return firstIndex === 0 ? points : points.slice().reverse();
}

function partialRectangle(stroke) {
  const points = simplifyPoints(stroke.points, 1);
  if (points.length !== 5) return null;
  let turnSign = 0;
  for (let index = 1; index < points.length; index += 1) {
    const edge = vector(points[index - 1], points[index]);
    if (Math.min(Math.abs(edge.x), Math.abs(edge.y)) > 1 || Math.hypot(edge.x, edge.y) < 8) return null;
    if (index < 2) continue;
    const previous = vector(points[index - 2], points[index - 1]);
    const turn = previous.x * edge.y - previous.y * edge.x;
    if (Math.abs(directionDot(previous, edge)) > 0.1 || (turnSign && Math.sign(turn) !== turnSign)) return null;
    turnSign = Math.sign(turn);
  }
  const first = points[0];
  const last = points[points.length - 1];
  const missing = vector(last, first);
  const incoming = vector(points[points.length - 2], last);
  if (directionDot(incoming, missing) < DIRECTION_COS) return null;
  return { ...stroke, primitive: "open-rectangle", primitiveDraft: true, barrier: true, points, bbox: computeBBox(points) };
}

function mergePaths(stroke, points, start, end, options) {
  const a = start && start.join ? start : null;
  const b = end && end.join ? end : null;
  if (!a && !b) return null;
  let joined = points;
  const targets = [];
  if (a && b && a.target === b.target) {
    if (a.index === b.index) return null;
    joined = joined.concat(oriented(b.target.stroke.points, b.index).slice(1));
    targets.push(a.target);
  } else {
    if (a) {
      const before = oriented(a.target.stroke.points, a.index).slice().reverse();
      joined = before.concat(joined.slice(1));
      targets.push(a.target);
    }
    if (b) {
      joined = joined.concat(oriented(b.target.stroke.points, b.index).slice(1));
      targets.push(b.target);
    }
  }
  const sources = [...new Set(targets.flatMap(target => target.stroke.primitiveSources || [target.stroke])
    .concat(stroke.primitiveSources || [stroke]))].sort((a, b) => a.createdAt - b.createdAt);
  const combined = require("./ink-style").inheritCanonicalInk({ ...stroke, originIds:originIds(sources), points: joined, bbox: computeBBox(joined), primitiveSources: sources,
    originalStrokes:require("./ink-sources").inkSources(sources) }, sources);
  const shape = straightenShapeStroke(combined, options);
  if (shape) {
    delete shape.stroke.anchorStart;
    return { stroke: shape.stroke, targets };
  }
  const partial = partialRectangle(combined);
  if (partial) return { stroke: partial, targets };
  const line = straightenLineStroke(combined, { ...options, lineMinVoxels: 0 });
  return line ? { stroke: line.stroke, targets } : null;
}

function snapPrimitiveStroke(rawStroke, rawTargets, options = {}) {
  if (options.automaticFormatting === false || options.geometrySnap === false) return null;
  if (rawTargets.length === 0) return null;
  const stroke = asPrimitive(rawStroke, options);
  if (!stroke || !OPEN_KINDS.has(stroke.primitive)) return null;
  // A deliberate long flick starts where the pen touched down, even beside
  // another shape. Shorter deferred strokes may instead prove a corner.
  if (stroke.primitive === "line" && stroke.anchorStart === true &&
    (!options.deferLines || strokeLength(rawStroke) > 24 * (options.cellSize || 32))) return null;
  const radius = Number.isFinite(options.snapDistancePx) ? Math.max(0, options.snapDistancePx) : SNAP_DISTANCE_PX;
  const ends = [stroke.points[0], stroke.points[stroke.points.length - 1]];
  const targets = rawTargets.filter((target) => {
    if (!require("./comment-ink").sameInkKind(rawStroke, target.stroke)) return false;
    const bbox = target.stroke.bbox || computeBBox(target.stroke.points);
    return ends.some((point) => point.x >= bbox.minX - radius && point.x <= bbox.maxX + radius &&
      point.y >= bbox.minY - radius && point.y <= bbox.maxY + radius);
  }).map((target) => {
    const fitted = asPrimitive(target.stroke, options);
    const assemblyOnly = !target.stroke.primitive && fitted?.primitive === "line" &&
      (!straightenLineStroke(target.stroke, options) || options.isPendingSymbolPath?.(target.stroke));
    return { ...target, assemblyOnly,
      final: !!target.node || target.expired || (!!target.stroke.primitive && target.stroke.primitiveDraft !== true),
      stroke: fitted };
  }).filter((target) => target.stroke && !(target.assemblyOnly && target.final));
  if (targets.length === 0) return null;
  const anchors = targets.flatMap(anchorsFor);
  const last = stroke.points.length - 1;
  const choices = [0, last].map((index) => {
    const point = stroke.points[index];
    const away = vector(point, neighbour(stroke.points, index));
    return anchors.filter((anchor) => {
      if (distance(point, anchor.point) > Math.min(radius, Math.hypot(away.x, away.y) * 0.4)) return false;
      // Fitting may rotate a crossing glyph stroke towards a short bar's end.
      // Assembly also needs an actual pen endpoint nearby, before that fit.
      const rawEnd = rawStroke.points[index === 0 ? 0 : rawStroke.points.length - 1];
      if (anchor.target.assemblyOnly && distance(rawEnd, anchor.point) > radius) return false;
      if (!allowsContinuation(anchor.target.stroke, anchor.index, away)) return false;
      return !anchor.join || allowsContinuation(stroke, index,
        vector(anchor.point, neighbour(anchor.target.stroke.points, anchor.index)));
    }).sort((a, b) => distance(point, a.point) - distance(point, b.point)).slice(0, 6);
  });
  let best = null;
  for (const start of choices[0].concat(null)) {
    for (const end of choices[1].concat(null)) {
      if (!start && !end) continue;
      if (start && end && distance(start.point, end.point) < 8) continue;
      const points = snapPoints(stroke, start, end);
      if (!points) continue;
      const merged = mergePaths(stroke, points, start, end, options);
      const snapped = { ...stroke, points, bbox: computeBBox(points) };
      // A short raw side can help prove a corner/closure, but proximity alone
      // must not turn two short collinear text strokes into visible lines.
      if ([start, end].some(anchor => anchor?.target.assemblyOnly) &&
        (!merged || merged.stroke.primitive === "line")) continue;
      if (options.deferLines && (merged?.stroke || snapped).primitive === "line") continue;
      const count = Number(Boolean(start)) + Number(Boolean(end));
      const score = count * 100 + (merged ? 25 : 0) -
        (start ? distance(stroke.points[0], start.point) : 0) -
        (end ? distance(stroke.points[last], end.point) : 0);
      if (!best || score > best.score) {
        const result = merged ? merged.stroke : snapped;
        if (!require("./recognition-options").primitiveEnabled(result.primitive,options)) continue;
        best = { score, stroke: result, targets: merged ? merged.targets : [] };
      }
    }
  }
  if (best && best.stroke.primitive === "line") {
    const [a, b] = best.stroke.points;
    best.stroke.angle = ((Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI) % 180 + 180) % 180;
  }
  return best;
}

module.exports = { snapPrimitiveStroke };
