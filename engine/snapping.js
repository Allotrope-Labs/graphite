const { computeBBox, strokeLength } = require("./geometry");
const { numericStroke } = require("./ink-guard");
const { originIds } = require("./stroke-identity");
const {
  detectLine,
  detectShape,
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

// Existing wet neighbours are tested repeatedly at consecutive pen lifts.
// Cache only geometry, never a replacement stroke or its lineage. The engine
// replaces the profile token when recognition or canvas settings change.
const targetFits = new WeakMap();
function targetFit(stroke, options) {
  let cache = targetFits.get(options.fitProfile);
  if (!cache) targetFits.set(options.fitProfile,cache=new WeakMap());
  let fit = cache.get(stroke.points);
  if (!fit) {
    const cellSize = options.cellSize || 32;
    const shape = detectShape(stroke, options);
    const line = shape ? null : detectLine(stroke, {...options,lineMinVoxels:Math.max(16,cellSize*.5)/cellSize});
    fit = {shape, line, standalone:!!line && !!detectLine(stroke,options)};
    cache.set(stroke.points,fit);
  }
  return fit;
}

function asPrimitive(stroke, options, finishing = false) {
  if (OPEN_KINDS.has(stroke.primitive) || stroke.primitive === "rectangle") {
    return stroke;
  }
  if (stroke.primitive || stroke.barrier) return null;
  if (stroke.preserveInk || stroke.writingText) return null;
  if (!finishing && options.fitProfile) {
    const {shape,line} = targetFit(stroke,options);
    // A neighbour with no geometric fit cannot be snapped. Only run the
    // digit recognizer on candidates that would otherwise be accepted.
    if ((!shape && !line) || numericStroke(stroke)) return null;
    if (shape) return straightenShapeStroke(stroke,options,shape).stroke;
    return straightenLineStroke(stroke,options,line).stroke;
  }
  if (numericStroke(stroke)) return null;
  const shape = straightenShapeStroke(stroke, options);
  if (shape) return shape.stroke;
  // These are temporary assembly candidates, not standalone line conversions.
  // Both the first side and the finishing side may be below lineMinVoxels.
  const cellSize = options.cellSize || 32;
  const minimum = finishing ? 8 : Math.max(16, cellSize * 0.5);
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

// A stroke along an existing arm changes the dimensions of the draft. Keep
// the bend fixed and project the far end onto that arm's axis. For a U the
// other free end must move to the same level to keep a straight closing side.
function extendedArms(anchor, tip) {
  const { points } = anchor.target.stroke;
  const end = points[anchor.index], bend = neighbour(points, anchor.index);
  const axis = end.x === bend.x ? "y" : "x";
  const extended = points.slice();
  extended[anchor.index] = { ...end, [axis]:tip[axis] };
  if (points.length === 4) {
    const opposite = points.length - 1 - anchor.index;
    extended[opposite] = { ...points[opposite], [axis]:tip[axis] };
  }
  return extended;
}

function mergePaths(stroke, points, start, end, options) {
  const a = start && start.join ? start : null;
  const b = end && end.join ? end : null;
  if (!a && !b) return null;
  let joined = points;
  const targets = [];
  const extension = a?.extend ? a : b?.extend ? b : null;
  if (extension) {
    if (a && b) return null;
    joined = extendedArms(extension, points[a ? 1 : 0]);
    targets.push(extension.target);
  } else if (a && b && a.target === b.target) {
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
  // A short third side establishes direction. Match it to the opposite
  // side before bounding-box quantization can collapse the two vertices.
  if (targets.length === 1 && joined.length === 4 && stroke.primitive === "line" &&
      targets[0].stroke.primitive === "angle") {
    const path = a ? joined : joined.slice().reverse();
    const opposite = vector(path[1], path[0]);
    if (distance(path[2],path[3]) < distance(path[0],path[1]) &&
        directionDot(opposite, vector(path[2], path[3])) >= DIRECTION_COS) {
      const matched = { ...path[3], x:path[2].x + opposite.x, y:path[2].y + opposite.y };
      joined[a ? 3 : 0] = matched;
    }
  }
  const sources = [...new Set(targets.flatMap(target => target.stroke.originalStrokes || target.stroke.primitiveSources || [target.stroke])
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
  if (typeof rawTargets !== 'function' && !rawTargets.length) return null;
  const stroke = asPrimitive(rawStroke, options, true);
  if (!stroke || !OPEN_KINDS.has(stroke.primitive)) return null;
  // A deliberate long flick starts where the pen touched down, even beside
  // another shape. Shorter deferred strokes may instead prove a corner.
  const flick = stroke.primitive === "line" && stroke.anchorStart === true &&
    (!options.deferLines || strokeLength(rawStroke) > 24 * (options.cellSize || 32));
  const radius = Number.isFinite(options.snapDistancePx) ? Math.max(0, options.snapDistancePx) : SNAP_DISTANCE_PX;
  const ends = [stroke.points[0], stroke.points[stroke.points.length - 1]];
  if (typeof rawTargets === 'function') rawTargets = rawTargets(ends,radius);
  const short = stroke.primitive === "line" && distance(...ends) <= Math.max(16,(options.cellSize || 32) * .5);
  const targets = rawTargets.filter((target) => {
    const open = ["angle","open-rectangle"].includes(target.stroke.primitive);
    if (short && !open) return false;
    if (flick && !target.stroke.primitiveDraft && !open) return false;
    if (!require("./comment-ink").sameInkKind(rawStroke, target.stroke)) return false;
    const bbox = target.stroke.bbox || computeBBox(target.stroke.points);
    return ends.some((point) => point.x >= bbox.minX - radius && point.x <= bbox.maxX + radius &&
      point.y >= bbox.minY - radius && point.y <= bbox.maxY + radius);
  }).map((target) => {
    const fitted = asPrimitive(target.stroke, options);
    const assemblyOnly = !target.stroke.primitive && fitted?.primitive === "line" &&
      (!(options.fitProfile ? targetFit(target.stroke,options).standalone : detectLine(target.stroke,options)) || options.isPendingSymbolPath?.(target.stroke));
    // Autosave strips draft flags. Multi-contact assemblies still have their
    // original sides and can continue in-place under the same node identity.
    const resume = target.node && stroke.primitive === "line" && !target.stroke.manualTransform &&
      target.stroke.originalStrokes?.length && (target.latest && target.stroke.primitive === "line" ||
        target.stroke.originalStrokes.length > 1 && ["angle","open-rectangle"].includes(target.stroke.primitive));
    const draft = target.stroke.primitiveDraft === true || !!resume;
    return { ...target, assemblyOnly, draft,
      final: target.expired || (!!target.stroke.primitive && !draft),
      stroke: fitted };
  }).filter((target) => target.stroke && !(target.assemblyOnly && target.final));
  if (targets.length === 0) return null;
  const anchors = targets.flatMap(anchorsFor);
  // A third side may have stretched to match the first. Accept a closing
  // gesture at the original pen lift as well as at the displayed corner.
  for (const anchor of anchors) {
    const target = anchor.target.stroke;
    if (!anchor.join || target.primitive !== "open-rectangle" || target.points.length !== 4) continue;
    const source = target.originalStrokes?.at(-1);
    if (!source) continue;
    const adjacent = neighbour(target.points,anchor.index);
    for (const pair of [[source.points[0], source.points.at(-1)], [source.points.at(-1),source.points[0]]]) {
      if (distance(pair[0],adjacent) <= radius &&
          directionDot(vector(adjacent,anchor.point),vector(...pair)) >= DIRECTION_COS) anchor.rawPoint = pair[1];
    }
  }
  const last = stroke.points.length - 1;
  const choices = [0, last].map((index) => {
    const point = stroke.points[index];
    const away = vector(point, neighbour(stroke.points, index));
    return anchors.flatMap((anchor) => {
      const reach = anchor.target.draft ? radius : Math.min(radius, Math.hypot(away.x, away.y) * 0.4);
      const nearby = distance(point, anchor.point) <= reach;
      if (!nearby && !(anchor.rawPoint && distance(point,anchor.rawPoint) <= reach)) return [];
      // Fitting may rotate a crossing glyph stroke towards a short bar's end.
      // Assembly also needs an actual pen endpoint nearby, before that fit.
      const rawEnd = rawStroke.points[index === 0 ? 0 : rawStroke.points.length - 1];
      if (anchor.target.assemblyOnly && distance(rawEnd, anchor.point) > radius) return [];
      if (!allowsContinuation(anchor.target.stroke, anchor.index, away)) {
        if (!nearby || !(anchor.target.draft || anchor.target.node) || stroke.primitive !== "line") return [];
        const target = anchor.target.stroke;
        const outward = vector(neighbour(target.points,anchor.index),anchor.point);
        const dot = directionDot(outward,away);
        if (dot >= DIRECTION_COS && anchor.join &&
            (target.primitive === "angle" || target.primitive === "open-rectangle" && target.points.length === 4)) {
          return [{ ...anchor, extend:true }];
        }
        return dot >= DIRECTION_COS || Math.abs(dot) <= .5 ? [{ ...anchor,join:false }] : [];
      }
      if (anchor.join && !allowsContinuation(stroke, index,
        vector(anchor.point, neighbour(anchor.target.stroke.points, anchor.index)))) return [];
      return [anchor];
    }).sort((a, b) => distance(point, a.point) - distance(point, b.point)).slice(0, 6);
  });
  const pairs = [];
  for (const start of choices[0].concat(null)) {
    for (const end of choices[1].concat(null)) {
      if (start || end) pairs.push([start,end]);
    }
  }
  // Once a pen endpoint and its direction identify the missing side, both
  // corners are known. Pair them directly so a remote corner never becomes
  // a standalone target or a bridge to a neighbouring shape.
  if (stroke.primitive === "line" && options.recognizeRectangles !== false) {
    for (const side of [0, 1]) {
      for (const anchor of choices[side]) {
        const target = anchor.target.stroke;
        if (target.primitive !== "open-rectangle" || ![0,target.points.length-1].includes(anchor.index) ||
            !allowsContinuation(target,anchor.index,vector(ends[side],ends[1-side]))) continue;
        const other = anchors.find(item => item.target === anchor.target && item.index === target.points.length-1-anchor.index);
        const length = distance(ends[0], ends[1]);
        const gap = distance(anchor.point,other.point);
        if (length > gap * 1.75 || length < Math.min(gap * .25, 10)) continue;
        if (!choices[1-side].includes(other)) pairs.push(side ? [other,anchor] : [anchor,other]);
      }
    }
  }
  let best = null;
  for (const [start,end] of pairs) {
    if (start && end && (start.extend || end.extend)) continue;
    if (start?.join && end?.join && start.target !== end.target && (start.target.node || end.target.node)) continue;
    if (start && end && distance(start.point, end.point) < 8) continue;
    const points = snapPoints(stroke, start, end);
    if (!points) continue;
    const merged = mergePaths(stroke, points, start, end, options);
    const result = merged?.stroke || { ...stroke, points, bbox: computeBBox(points) };
    // Proximity alone must not turn two short text strokes into visible lines.
    if ([start, end].some(anchor => anchor?.target.assemblyOnly) &&
        (!merged || result.primitive === "line")) continue;
    if (options.deferLines && result.primitive === "line" &&
        ![start,end].some(anchor => anchor?.target.draft || anchor?.target.final)) continue;
    const count = Number(Boolean(start)) + Number(Boolean(end));
    const score = count * 100 + (merged ? 25 : 0) -
      (start ? Math.min(80,distance(stroke.points[0], start.point)) : 0) -
      (end ? Math.min(80,distance(stroke.points[last], end.point)) : 0);
    if (!best || score > best.score) {
      if (!require("./recognition-options").primitiveEnabled(result.primitive,options)) continue;
      best = { score, stroke: result, targets: merged ? merged.targets : [] };
    }
  }
  if (best && best.stroke.primitive === "line") {
    const [a, b] = best.stroke.points;
    best.stroke.angle = ((Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI) % 180 + 180) % 180;
  }
  return best;
}

module.exports = { snapPrimitiveStroke };
