const { normalizeSymbol } = require("./symbol-data");
const { normalizeColor } = require("./color-values");
const { normalizeCallout } = require("./callouts");
const { normalizeInk, normalizeInkDynamics } = require("./ink-style");
let idCounter = 0;

function createId(prefix = "id") {
  idCounter += 1;
  const stamp = Date.now().toString(36);
  const counter = idCounter.toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${stamp}_${counter}_${random}`;
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function normalizePoint(raw) {
  if (Array.isArray(raw)) {
    const x = Number(raw[0]);
    const y = Number(raw[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }
    const pressure = Number.isFinite(Number(raw[2])) ? clamp01(Number(raw[2])) : 0.5;
    const t = Number.isFinite(Number(raw[3])) ? Number(raw[3]) : 0;
    return { x, y, pressure, t };
  }
  if (raw && typeof raw === "object") {
    const x = Number(raw.x);
    const y = Number(raw.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }
    const pressure = Number.isFinite(Number(raw.pressure)) ? clamp01(Number(raw.pressure)) : 0.5;
    const t = Number.isFinite(Number(raw.t)) ? Number(raw.t) : 0;
    return { x, y, pressure, t, ...(raw.move === true ? { move: true } : {}) };
  }
  return null;
}

function computeBBox(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  return { minX, minY, maxX, maxY };
}

function isValidBBox(bbox) {
  return Boolean(
    bbox &&
      Number.isFinite(bbox.minX) &&
      Number.isFinite(bbox.minY) &&
      Number.isFinite(bbox.maxX) &&
      Number.isFinite(bbox.maxY) &&
      bbox.minX <= bbox.maxX &&
      bbox.minY <= bbox.maxY
  );
}

function normalizeBBox(bbox) {
  return { minX: bbox.minX, minY: bbox.minY, maxX: bbox.maxX, maxY: bbox.maxY };
}

function createStroke(rawPoints, options = {}) {
  const points = [];
  const source = Array.isArray(rawPoints) ? rawPoints : [];
  const ink = normalizeInk(options.ink), dynamics = ink?.penType === "handwriting" ? normalizeInkDynamics(options.inkDynamics, source.length) : null;
  const accepted = dynamics ? [] : null;
  for (const [index, raw] of source.entries()) {
    const point = normalizePoint(raw);
    if (point) {
      points.push(point);
      if (accepted) accepted.push(index);
    }
  }
  if (points.length === 0) {
    return null;
  }
  const bbox = isValidBBox(options.bbox) ? normalizeBBox(options.bbox) : computeBBox(points);
  return {
    id: typeof options.id === "string" && options.id ? options.id : createId("stroke"),
    points,
    bbox,
    createdAt: Number.isFinite(options.createdAt) ? options.createdAt : Date.now(),
    ...(options.comment === true ? { comment: true } : {}),
    ...(typeof options.checkboxId === "string" && options.checkboxId ? { checkboxId:options.checkboxId } : {}),
    ...(Array.isArray(options.originIds) ? { originIds: [...new Set(options.originIds.filter(id => typeof id === "string" && id))] } : {}),
    ...(normalizeColor(options.color) ? { color: normalizeColor(options.color) } : {}),
    ...(ink ? { ink } : {}),
    ...(dynamics ? { inkDynamics: accepted.length === source.length ? dynamics : { ...dynamics, factors: accepted.map(index => dynamics.factors[index]) } } : {})
  };
}

function normalizeStroke(raw) {
  if (Array.isArray(raw)) {
    return createStroke(raw);
  }
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.points)) {
    return null;
  }
  const stroke = createStroke(raw.points, {
    id: raw.id,
    createdAt: raw.createdAt,
    bbox: raw.bbox,
    color: raw.color,
    ink: raw.ink,
    inkDynamics: raw.inkDynamics,
    comment: raw.comment,
    checkboxId: raw.checkboxId,
    originIds: raw.originIds
  });
  if (!stroke) return null;
  if (typeof raw.primitive === "string") {
    stroke.primitive = raw.primitive;
  }
  if(stroke.primitive==="checkbox"){
    const checkbox=require("./checkboxes").normalizeCheckbox(raw.checkbox);
    if(checkbox)stroke.checkbox=checkbox;
  }
  const callout = normalizeCallout(raw.callout, stroke);
  if (callout) stroke.callout = callout;
  if (raw.primitiveDraft === true && ["line", "angle", "open-rectangle"].includes(stroke.primitive)) stroke.primitiveDraft = true;
  if (Array.isArray(raw.primitiveSources)) {
    const sources = raw.primitiveSources.slice(0, 12).map(source => {
      if (!source || !Array.isArray(source.points)) return null;
      const original = createStroke(source.points, source);
      if (original && Number.isFinite(source.startedAt)) original.startedAt = source.startedAt;
      return original;
    }).filter(Boolean);
    if (sources.length) stroke.primitiveSources = sources;
  }
  if(Array.isArray(raw.originalStrokes))stroke.originalStrokes=raw.originalStrokes.filter(source=>source&&Array.isArray(source.points)).map(source=>{
    const original=createStroke(source.points,source);
    if(original&&Number.isFinite(source.startedAt))original.startedAt=source.startedAt;
    return original;
  }).filter(Boolean);
  const symbol = normalizeSymbol(raw.symbol);
  if (symbol) stroke.symbol = symbol;
  if (raw.preserveInk === true) stroke.preserveInk = true;
  if (!stroke.primitive && raw.writingText === true) stroke.writingText = true;
  if (!stroke.primitive && !stroke.writingText && raw.writingPending === true) stroke.writingPending = true;
  if (raw.manualTransform === true) stroke.manualTransform = true;
  if (typeof raw.ellipseId === "string" && raw.ellipseId) stroke.ellipseId = raw.ellipseId;
  if (Array.isArray(raw.ellipseExclusions)) {
    const ids = [...new Set(raw.ellipseExclusions.filter(id => typeof id === "string" && id))];
    if (ids.length) stroke.ellipseExclusions = ids;
  }
  if (Number.isFinite(raw.startedAt)) stroke.startedAt = raw.startedAt;
  if (!stroke.primitive && raw.pendingPrimitive === true) stroke.pendingPrimitive = true;
  if (stroke.primitive === "line" && raw.anchorStart === true) stroke.anchorStart = true;
  if (raw.barrier === true && require("./field-policy").isFieldBarrier(raw)) {
    stroke.barrier = true;
  } else if (["wave", "arrow", "symbol", "checkbox"].includes(stroke.primitive)) {
    stroke.barrier = false;
  }
  if (Number.isFinite(raw.angle)) {
    stroke.angle = raw.angle;
  }
  const arrow = normalizeArrow(raw.arrow);
  if (arrow) stroke.arrow = arrow;
  if (
    raw.ellipse &&
    Number.isFinite(raw.ellipse.cx) &&
    Number.isFinite(raw.ellipse.cy) &&
    Number.isFinite(raw.ellipse.rx) &&
    Number.isFinite(raw.ellipse.ry) &&
    Number.isFinite(raw.ellipse.rotation)
  ) {
    stroke.ellipse = {
      cx: raw.ellipse.cx,
      cy: raw.ellipse.cy,
      rx: raw.ellipse.rx,
      ry: raw.ellipse.ry,
      rotation: raw.ellipse.rotation
    };
  }
  if (
    raw.ellipseBase &&
    Number.isFinite(raw.ellipseBase.cx) &&
    Number.isFinite(raw.ellipseBase.cy) &&
    raw.ellipseBase.rx > 0 && Number.isFinite(raw.ellipseBase.rx) &&
    raw.ellipseBase.ry > 0 && Number.isFinite(raw.ellipseBase.ry) &&
    Number.isFinite(raw.ellipseBase.rotation)
  ) {
    stroke.ellipseBase = { ...raw.ellipseBase };
  }
  if (
    raw.wave &&
    Number.isFinite(raw.wave.amplitude) &&
    Number.isFinite(raw.wave.wavelength) &&
    Number.isFinite(raw.wave.cycles) &&
    Number.isFinite(raw.wave.angle)
  ) {
    stroke.wave = {
      angle: raw.wave.angle,
      amplitude: raw.wave.amplitude,
      wavelength: raw.wave.wavelength,
      cycles: raw.wave.cycles,
      phase: Number.isFinite(raw.wave.phase) ? raw.wave.phase : 0,
      baseline:
        raw.wave.baseline && typeof raw.wave.baseline === "object"
          ? {
              cx: Number.isFinite(raw.wave.baseline.cx) ? raw.wave.baseline.cx : 0,
              cy: Number.isFinite(raw.wave.baseline.cy) ? raw.wave.baseline.cy : 0,
              dx: Number.isFinite(raw.wave.baseline.dx) ? raw.wave.baseline.dx : 1,
              dy: Number.isFinite(raw.wave.baseline.dy) ? raw.wave.baseline.dy : 0
            }
          : null,
      score: Number.isFinite(raw.wave.score) ? raw.wave.score : 0,
      residual: Number.isFinite(raw.wave.residual) ? raw.wave.residual : 0,
      peakSpread: Number.isFinite(raw.wave.peakSpread) ? raw.wave.peakSpread : 0
    };
  }
  if (stroke.primitive) {
    if (stroke.ink) stroke.ink = { ...stroke.ink, penType: "standard" };
    delete stroke.inkDynamics;
  }
  return stroke;
}

function normalizeArrow(raw) {
  if (!raw || !Number.isFinite(raw.angle) || !Number.isFinite(raw.curvature) || !Number.isFinite(raw.headLength)) return null;
  const normalizePath = (points) => Array.isArray(points) ? points.filter((point) =>
    point && Number.isFinite(point.x) && Number.isFinite(point.y)
  ).map(({ x, y, move }) => ({ x, y, ...(move?{move:true}:{}) })) : [];
  const shaft = normalizePath(raw.shaft), head = normalizePath(raw.head);
  if (shaft.length < 2 || head.length < 3) return null;
  const shaftCurve = normalizePath(raw.shaftCurve), headCurve = normalizePath(raw.headCurve);
  return { angle: raw.angle, curvature: raw.curvature, headLength: raw.headLength, shaft, head,
    ...(shaftCurve.length === 4 ? { shaftCurve } : {}), ...(headCurve.length === 5 ? { headCurve } : {}) };
}

function unionBBox(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY)
  };
}

function bboxOfStrokes(strokes) {
  let bbox = null;
  for (const stroke of strokes) {
    bbox = unionBBox(bbox, stroke.bbox);
  }
  return bbox || { minX: 0, minY: 0, maxX: 0, maxY: 0 };
}

function expandBBox(bbox, margin) {
  return {
    minX: bbox.minX - margin,
    minY: bbox.minY - margin,
    maxX: bbox.maxX + margin,
    maxY: bbox.maxY + margin
  };
}

function boxesWithinDistance(a, b, distance) {
  const dx = Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
  const dy = Math.max(0, b.minY - a.maxY, a.minY - b.maxY);
  return dx * dx + dy * dy <= distance * distance;
}

function pointSegmentDistanceSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) {
    const ddx = px - ax;
    const ddy = py - ay;
    return ddx * ddx + ddy * ddy;
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ddx = px - cx;
  const ddy = py - cy;
  return ddx * ddx + ddy * ddy;
}

function orientation(ax, ay, bx, by, cx, cy) {
  const value = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (value > 0) return 1;
  if (value < 0) return -1;
  return 0;
}

function segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
  const o1 = orientation(ax, ay, bx, by, cx, cy);
  const o2 = orientation(ax, ay, bx, by, dx, dy);
  const o3 = orientation(cx, cy, dx, dy, ax, ay);
  const o4 = orientation(cx, cy, dx, dy, bx, by);
  return o1 !== o2 && o3 !== o4;
}

function segmentSegmentDistanceSq(ax, ay, bx, by, cx, cy, dx, dy) {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) {
    return 0;
  }
  return Math.min(
    pointSegmentDistanceSq(ax, ay, cx, cy, dx, dy),
    pointSegmentDistanceSq(bx, by, cx, cy, dx, dy),
    pointSegmentDistanceSq(cx, cy, ax, ay, bx, by),
    pointSegmentDistanceSq(dx, dy, ax, ay, bx, by)
  );
}

function strokeDistanceSq(a, b) {
  const pa = a.points;
  const pb = b.points;
  if (pa.length === 0 || pb.length === 0) {
    return Infinity;
  }
  let best = Infinity;
  const countA = Math.max(1, pa.length - 1);
  const countB = Math.max(1, pb.length - 1);
  for (let i = 0; i < countA; i += 1) {
    const a1 = pa[i];
    const a2 = pa[Math.min(i + 1, pa.length - 1)];
    for (let j = 0; j < countB; j += 1) {
      const b1 = pb[j];
      const b2 = pb[Math.min(j + 1, pb.length - 1)];
      const distance = segmentSegmentDistanceSq(a1.x, a1.y, a2.x, a2.y, b1.x, b1.y, b2.x, b2.y);
      if (distance < best) {
        best = distance;
        if (best === 0) {
          return 0;
        }
      }
    }
  }
  return best;
}

function strokeDistance(a, b) {
  return Math.sqrt(strokeDistanceSq(a, b));
}

function bboxWidth(bbox) {
  return Math.max(0, bbox.maxX - bbox.minX);
}

function bboxHeight(bbox) {
  return Math.max(0, bbox.maxY - bbox.minY);
}

function bboxCenter(bbox) {
  return {
    x: (bbox.minX + bbox.maxX) / 2,
    y: (bbox.minY + bbox.maxY) / 2
  };
}

function bboxGapX(a, b) {
  return Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
}

function bboxGapY(a, b) {
  return Math.max(0, b.minY - a.maxY, a.minY - b.maxY);
}

function bboxOverlapX(a, b) {
  return Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
}

function bboxOverlapY(a, b) {
  return Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
}

function pointInBBox(x, y, bbox) {
  return x >= bbox.minX && x <= bbox.maxX && y >= bbox.minY && y <= bbox.maxY;
}

function pointToBBoxDistanceSq(x, y, bbox) {
  const dx = Math.max(bbox.minX - x, 0, x - bbox.maxX);
  const dy = Math.max(bbox.minY - y, 0, y - bbox.maxY);
  return dx * dx + dy * dy;
}

function median(values) {
  if (!Array.isArray(values) || values.length === 0) {
    return 0;
  }
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[middle];
  }
  return (sorted[middle - 1] + sorted[middle]) / 2;
}

function computePrincipalAngle(points) {
  if (!Array.isArray(points) || points.length < 2) {
    return 0;
  }
  let meanX = 0;
  let meanY = 0;
  for (const point of points) {
    meanX += point.x;
    meanY += point.y;
  }
  meanX /= points.length;
  meanY /= points.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const point of points) {
    const dx = point.x - meanX;
    const dy = point.y - meanY;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx + syy === 0) {
    return 0;
  }
  let degrees = (0.5 * Math.atan2(2 * sxy, sxx - syy) * 180) / Math.PI;
  while (degrees > 90) {
    degrees -= 180;
  }
  while (degrees < -90) {
    degrees += 180;
  }
  return degrees;
}

function strokeStartTime(stroke) {
  if (stroke && Array.isArray(stroke.points) && stroke.points.length > 0) {
    const first = stroke.points[0];
    if (Number.isFinite(first.t)) {
      return first.t;
    }
  }
  return Number.isFinite(stroke && stroke.createdAt) ? stroke.createdAt : 0;
}

function strokeEndTime(stroke) {
  if (stroke && Array.isArray(stroke.points) && stroke.points.length > 0) {
    const last = stroke.points[stroke.points.length - 1];
    if (Number.isFinite(last.t)) {
      return last.t;
    }
  }
  return Number.isFinite(stroke && stroke.createdAt) ? stroke.createdAt : 0;
}

function strokeTimeKnown(stroke) {
  if (stroke && Array.isArray(stroke.points)) {
    for (const point of stroke.points) {
      if (Number.isFinite(point.t) && point.t !== 0) {
        return true;
      }
    }
  }
  return Boolean(stroke && Number.isFinite(stroke.createdAt) && stroke.createdAt !== 0);
}

function strokeTimeGap(a, b) {
  if (!strokeTimeKnown(a) || !strokeTimeKnown(b)) {
    return Infinity;
  }
  const aStart = strokeStartTime(a);
  const aEnd = strokeEndTime(a);
  const bStart = strokeStartTime(b);
  const bEnd = strokeEndTime(b);
  if (aEnd < bStart) {
    return bStart - aEnd;
  }
  if (bEnd < aStart) {
    return aStart - bEnd;
  }
  return 0;
}

function strokeLength(stroke) {
  const points = stroke && Array.isArray(stroke.points) ? stroke.points : [];
  let length = 0;
  for (let i = 1; i < points.length; i += 1) {
    if (points[i].move) continue;
    length += Math.sqrt(
      (points[i].x - points[i - 1].x) ** 2 + (points[i].y - points[i - 1].y) ** 2
    );
  }
  return length;
}

function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) {
    return { x: ax, y: ay };
  }
  let t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy);
  t = Math.max(0, Math.min(1, t));
  return { x: ax + t * dx, y: ay + t * dy };
}

function closestPointsBetweenSegments(ax, ay, bx, by, cx, cy, dx, dy) {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) {
    const x = (ax + bx) / 2;
    const y = (ay + by) / 2;
    return {
      pointA: { x, y },
      pointB: { x, y },
      distanceSq: 0
    };
  }
  const candidates = [];
  let point = closestPointOnSegment(ax, ay, cx, cy, dx, dy);
  candidates.push({
    pointA: { x: ax, y: ay },
    pointB: point,
    distanceSq: (ax - point.x) ** 2 + (ay - point.y) ** 2
  });
  point = closestPointOnSegment(bx, by, cx, cy, dx, dy);
  candidates.push({
    pointA: { x: bx, y: by },
    pointB: point,
    distanceSq: (bx - point.x) ** 2 + (by - point.y) ** 2
  });
  point = closestPointOnSegment(cx, cy, ax, ay, bx, by);
  candidates.push({
    pointA: point,
    pointB: { x: cx, y: cy },
    distanceSq: (cx - point.x) ** 2 + (cy - point.y) ** 2
  });
  point = closestPointOnSegment(dx, dy, ax, ay, bx, by);
  candidates.push({
    pointA: point,
    pointB: { x: dx, y: dy },
    distanceSq: (dx - point.x) ** 2 + (dy - point.y) ** 2
  });
  let best = candidates[0];
  for (let i = 1; i < candidates.length; i += 1) {
    if (candidates[i].distanceSq < best.distanceSq) {
      best = candidates[i];
    }
  }
  return best;
}

const segmentBoundsCache = new WeakMap();

function strokeSegments(points) {
  let segments = segmentBoundsCache.get(points);
  if (segments) return segments;
  segments = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index], next = points[index + 1];
    const b = next && !next.move ? next : a;
    if (b === a && index > 0 && !a.move) continue;
    segments.push({ a, b, minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) });
  }
  segmentBoundsCache.set(points, segments);
  return segments;
}

function strokeSeparation(a, b) {
  const pa = a.points;
  const pb = b.points;
  if (pa.length === 0 || pb.length === 0) {
    return { dx: Infinity, dy: Infinity, distance: Infinity };
  }
  let best = null;
  const segmentsA = strokeSegments(pa), segmentsB = strokeSegments(pb);
  for (const segmentA of segmentsA) {
    const a1 = segmentA.a, a2 = segmentA.b;
    for (const segmentB of segmentsB) {
      const dx = Math.max(0, segmentA.minX - segmentB.maxX, segmentB.minX - segmentA.maxX);
      const dy = Math.max(0, segmentA.minY - segmentB.maxY, segmentB.minY - segmentA.maxY);
      if (best && dx * dx + dy * dy >= best.distanceSq) continue;
      const b1 = segmentB.a, b2 = segmentB.b;
      const result = closestPointsBetweenSegments(
        a1.x,
        a1.y,
        a2.x,
        a2.y,
        b1.x,
        b1.y,
        b2.x,
        b2.y
      );
      if (!best || result.distanceSq < best.distanceSq) {
        best = result;
        if (best.distanceSq === 0) {
          return { dx: 0, dy: 0, distance: 0 };
        }
      }
    }
  }
  return {
    dx: best.pointB.x - best.pointA.x,
    dy: best.pointB.y - best.pointA.y,
    distance: Math.sqrt(best.distanceSq)
  };
}

function cellKey(cx, cy) {
  return `${cx},${cy}`;
}

function parseCellKey(key) {
  const separator = key.indexOf(",");
  return [Number(key.slice(0, separator)), Number(key.slice(separator + 1))];
}

function pointToCell(x, y, cellSize) {
  return [Math.floor(x / cellSize), Math.floor(y / cellSize)];
}

function rasterizeStroke(points, cellSize) {
  const cells = new Set();
  if (!Array.isArray(points) || points.length === 0 || !Number.isFinite(cellSize) || cellSize <= 0) {
    return cells;
  }
  if (points.some((point, index) => index > 0 && point.move)) {
    let start = 0;
    for (let end = 1; end <= points.length; end += 1) {
      if (end < points.length && !points[end].move) continue;
      for (const key of rasterizeStroke(points.slice(start, end), cellSize)) cells.add(key);
      start = end;
    }
    return cells;
  }
  // Keep a seed for dots/short marks. An additional voxel needs at least 40%
  // of one cell side in travelled ink; a corner graze or endpoint is not ink.
  const lengths = new Map();
  const threshold = cellSize * 0.4;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    if (b.move) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) continue;
    let [cx, cy] = pointToCell(a.x, a.y, cellSize);
    const sx = Math.sign(dx), sy = Math.sign(dy);
    const stepX = dx ? cellSize / Math.abs(dx) : Infinity;
    const stepY = dy ? cellSize / Math.abs(dy) : Infinity;
    let nextX = dx ? ((cx + (sx > 0 ? 1 : 0)) * cellSize - a.x) / dx : Infinity;
    let nextY = dy ? ((cy + (sy > 0 ? 1 : 0)) * cellSize - a.y) / dy : Infinity;
    let t = 0;
    while (t < 1) {
      const next = Math.min(1, nextX, nextY);
      if (next > t) {
        const key = cellKey(cx, cy);
        const covered = (lengths.get(key) || 0) + (next - t) * length;
        lengths.set(key, covered);
        if (covered + 1e-8 >= threshold) cells.add(key);
      }
      if (next === 1) break;
      // Cross both axes at a corner, avoiding zero-length side voxels.
      const crossX = nextX <= nextY;
      const crossY = nextY <= nextX;
      if (crossX) { cx += sx; nextX += stepX; }
      if (crossY) { cy += sy; nextY += stepY; }
      t = next;
    }
  }
  if (!cells.size) {
    let seed = cellKey(...pointToCell(points[0].x, points[0].y, cellSize)), longest = 0;
    for (const [key, length] of lengths) if (length > longest) { seed = key; longest = length; }
    cells.add(seed);
  }
  return cells;
}

function dilateCellSet(cells, radiusCells) {
  if (!Number.isFinite(radiusCells) || radiusCells <= 0) {
    return new Set(cells);
  }
  const radius = Math.round(radiusCells);
  const result = new Set();
  for (const key of cells) {
    const [cx, cy] = parseCellKey(key);
    for (let dx = -radius; dx <= radius; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        result.add(cellKey(cx + dx, cy + dy));
      }
    }
  }
  return result;
}

function erodeCellSet(cells, radiusCells) {
  if (!Number.isFinite(radiusCells) || radiusCells <= 0) {
    return new Set(cells);
  }
  const radius = Math.round(radiusCells);
  const result = new Set();
  for (const key of cells) {
    const [cx, cy] = parseCellKey(key);
    let keep = true;
    for (let dx = -radius; dx <= radius && keep; dx += 1) {
      for (let dy = -radius; dy <= radius; dy += 1) {
        if (!cells.has(cellKey(cx + dx, cy + dy))) {
          keep = false;
          break;
        }
      }
    }
    if (keep) {
      result.add(key);
    }
  }
  return result;
}

function closeCellSet(cells, radiusCells) {
  if (!Number.isFinite(radiusCells) || radiusCells <= 0) {
    return new Set(cells);
  }
  return erodeCellSet(dilateCellSet(cells, radiusCells), radiusCells);
}

function fillLCorners(cells) {
  const candidates = new Set();
  for (const key of cells) {
    const [cx, cy] = parseCellKey(key);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        if (dx === 0 && dy === 0) {
          continue;
        }
        const candidate = cellKey(cx + dx, cy + dy);
        if (!cells.has(candidate)) {
          candidates.add(candidate);
        }
      }
    }
  }

  const additions = [];
  for (const key of candidates) {
    const [cx, cy] = parseCellKey(key);
    const east = cells.has(cellKey(cx + 1, cy));
    const west = cells.has(cellKey(cx - 1, cy));
    const south = cells.has(cellKey(cx, cy + 1));
    const north = cells.has(cellKey(cx, cy - 1));
    if ((east && south) || (east && north) || (west && south) || (west && north)) {
      additions.push(key);
    }
  }

  const result = new Set(cells);
  for (const key of additions) {
    result.add(key);
  }
  return result;
}

function bridgeCellRuns(cells, maxGapCells) {
  if (!Number.isFinite(maxGapCells) || maxGapCells <= 0) {
    return new Set(cells);
  }
  const maxGap = Math.round(maxGapCells);
  const result = new Set(cells);
  const rows = new Map();
  const columns = new Map();

  for (const key of cells) {
    const [cx, cy] = parseCellKey(key);
    if (!rows.has(cy)) {
      rows.set(cy, []);
    }
    rows.get(cy).push(cx);
    if (!columns.has(cx)) {
      columns.set(cx, []);
    }
    columns.get(cx).push(cy);
  }

  for (const [cy, xs] of rows) {
    xs.sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i += 1) {
      const gap = xs[i] - xs[i - 1] - 1;
      if (gap > 0 && gap <= maxGap) {
        for (let x = xs[i - 1] + 1; x < xs[i]; x += 1) {
          result.add(cellKey(x, cy));
        }
      }
    }
  }

  for (const [cx, ys] of columns) {
    ys.sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i += 1) {
      const gap = ys[i] - ys[i - 1] - 1;
      if (gap > 0 && gap <= maxGap) {
        for (let y = ys[i - 1] + 1; y < ys[i]; y += 1) {
          result.add(cellKey(cx, y));
        }
      }
    }
  }

  return result;
}

function blockCellSet(cells, options = {}) {
  const maxGapCells = Number.isFinite(options.maxGapCells)
    ? Math.max(0, Math.round(options.maxGapCells))
    : 0;
  if (maxGapCells <= 0) {
    return new Set(cells);
  }
  const passes = Number.isFinite(options.passes)
    ? Math.max(1, Math.round(options.passes))
    : 2;
  let result = new Set(cells);
  for (let pass = 0; pass < passes; pass += 1) {
    const before = result.size;
    result = fillLCorners(result);
    result = bridgeCellRuns(result, maxGapCells);
    if (result.size === before) {
      break;
    }
  }
  return result;
}

function extractBoundary(cells) {
  const boundary = new Set();
  for (const key of cells) {
    const [cx, cy] = parseCellKey(key);
    if (
      !cells.has(cellKey(cx + 1, cy)) ||
      !cells.has(cellKey(cx - 1, cy)) ||
      !cells.has(cellKey(cx, cy + 1)) ||
      !cells.has(cellKey(cx, cy - 1))
    ) {
      boundary.add(key);
    }
  }
  return boundary;
}

function cellPairs(cells) {
  return Array.from(cells)
    .map(parseCellKey)
    .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

function pairsToCellSet(pairs) {
  const cells = new Set();
  if (!Array.isArray(pairs)) {
    return cells;
  }
  for (const pair of pairs) {
    if (Array.isArray(pair) && Number.isFinite(pair[0]) && Number.isFinite(pair[1])) {
      cells.add(cellKey(pair[0], pair[1]));
    }
  }
  return cells;
}

function mergeCellRuns(cells) {
  const rows = new Map();
  for (const key of cells) {
    const [cx, cy] = parseCellKey(key);
    if (!rows.has(cy)) {
      rows.set(cy, []);
    }
    rows.get(cy).push(cx);
  }
  const runs = [];
  for (const [cy, xs] of rows) {
    xs.sort((a, b) => a - b);
    let start = xs[0];
    let end = xs[0];
    for (let i = 1; i < xs.length; i += 1) {
      if (xs[i] === end + 1) {
        end = xs[i];
        continue;
      }
      runs.push({ cy, start, end });
      start = xs[i];
      end = xs[i];
    }
    runs.push({ cy, start, end });
  }
  runs.sort((a, b) => a.cy - b.cy || a.start - b.start);
  return runs;
}

module.exports = {
  normalizeArrow,
  bboxCenter,
  bboxGapX,
  bboxGapY,
  bboxHeight,
  bboxOfStrokes,
  bboxOverlapX,
  bboxOverlapY,
  bboxWidth,
  blockCellSet,
  boxesWithinDistance,
  bridgeCellRuns,
  cellKey,
  cellPairs,
  closeCellSet,
  closestPointOnSegment,
  closestPointsBetweenSegments,
  computeBBox,
  computePrincipalAngle,
  createId,
  createStroke,
  dilateCellSet,
  erodeCellSet,
  expandBBox,
  extractBoundary,
  fillLCorners,
  isValidBBox,
  median,
  mergeCellRuns,
  normalizePoint,
  normalizeStroke,
  pairsToCellSet,
  parseCellKey,
  pointInBBox,
  pointToBBoxDistanceSq,
  pointToCell,
  rasterizeStroke,
  strokeDistance,
  strokeDistanceSq,
  strokeEndTime,
  strokeLength,
  strokeSeparation,
  strokeStartTime,
  strokeTimeGap,
  strokeTimeKnown,
  unionBBox
};

