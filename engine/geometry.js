const { normalizeSymbol } = require("./symbol-data");
const { normalizeColor } = require("./color-values");
const { normalizeCallout } = require("./callouts");
const { normalizeInk, normalizeInkDynamics } = require("./ink-style");
const { sealPoints, sealFactors, isSampleBlock } = require('./immutable-settings');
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
  const prepared=preparedBounds.get(points);
  if(prepared)return {...prepared};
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

// Only the JSON reader owns its input. Reuse already canonical samples there,
// including their key order, while normalizing imports and caller-owned ink.
function canonicalPoint(point) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.t) ||
      !Number.isFinite(point.pressure) || point.pressure < 0 || point.pressure > 1 || Object.is(point.pressure,-0)) return false;
  const keys = Object.keys(point);
  return keys[0]==='x' && keys[1]==='y' && keys[2]==='pressure' && keys[3]==='t' &&
    (keys.length===4 || keys.length===5 && keys[4]==='move' && point.move===true);
}

function createStroke(rawPoints, options = {}, owned = false, immutable = owned) {
  const source = Array.isArray(rawPoints) ? rawPoints : [];
  const prepared = immutable && preparedBounds.get(source);
  const points = prepared || owned === true && source.every(canonicalPoint) ? source : [];
  const ink = normalizeInk(options.ink), dynamics = ink?.penType === "handwriting" ? normalizeInkDynamics(options.inkDynamics, source.length) : null;
  const accepted = dynamics && points !== source ? [] : null;
  if (points !== source) for (let index=0;index<source.length;index++) {
    const point = normalizePoint(source[index]);
    if (point) {
      points.push(point);
      if (accepted) accepted.push(index);
    }
  }
  if (points.length === 0) {
    return null;
  }
  const bbox = isValidBBox(options.bbox) ? normalizeBBox(options.bbox) : prepared ? {...prepared} : computeBBox(points);
  if (dynamics && points.length !== source.length) dynamics.factors = accepted.map(index => dynamics.factors[index]);
  if (immutable) {
    sealPoints(points);
    if (dynamics) sealFactors(dynamics.factors);
  }
  return {
    id: typeof options.id === "string" && options.id ? options.id : createId("stroke"),
    points,
    bbox,
    createdAt: Number.isFinite(options.createdAt) ? options.createdAt : Date.now(),
    ...(options.comment === true ? { comment: true } : {}),
    ...(options.sketch === true ? { sketch: true, preserveInk: true } : {}),
    ...(typeof options.checkboxId === "string" && options.checkboxId ? { checkboxId:options.checkboxId } : {}),
    ...(Array.isArray(options.originIds) ? { originIds: [...new Set(options.originIds.filter(id => typeof id === "string" && id))] } : {}),
    ...(normalizeColor(options.color) ? { color: normalizeColor(options.color) } : {}),
    ...(ink ? { ink } : {}),
    ...(dynamics ? { inkDynamics: dynamics } : {})
  };
}

function normalizeStroke(raw, owned = false, immutable = owned) {
  if (Array.isArray(raw)) {
    return createStroke(raw,{},owned,immutable);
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
    sketch: raw.sketch,
    checkboxId: raw.checkboxId,
    originIds: raw.originIds
  },owned,immutable);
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
      const original = createStroke(source.points, source, owned);
      if (original && Number.isFinite(source.startedAt)) original.startedAt = source.startedAt;
      return original;
    }).filter(Boolean);
    if (sources.length) stroke.primitiveSources = sources;
  }
  if(Array.isArray(raw.originalStrokes))stroke.originalStrokes=raw.originalStrokes.filter(source=>source&&Array.isArray(source.points)).map(source=>{
    const original=createStroke(source.points,source,owned);
    if(original&&Number.isFinite(source.startedAt))original.startedAt=source.startedAt;
    return original;
  }).filter(Boolean);
  const symbol = normalizeSymbol(raw.symbol);
  if (symbol) stroke.symbol = symbol;
  if (raw.preserveInk === true) stroke.preserveInk = true;
  if (!stroke.primitive && !stroke.preserveInk && !raw.manualTransform && raw.recognitionPending === true) stroke.recognitionPending = true;
  if (!stroke.primitive && raw.writingText === true) stroke.writingText = true;
  if (!stroke.primitive && !stroke.writingText && raw.writingPending === true) stroke.writingPending = true;
  if (raw.manualTransform === true) stroke.manualTransform = true;
  if (typeof raw.ellipseId === "string" && raw.ellipseId) stroke.ellipseId = raw.ellipseId;
  if (raw.ellipseGrowthBound === true) stroke.ellipseGrowthBound = true;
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
  return Array.isArray(points) ? strokeGroupAngle([{points}]) : 0;
}

// Keep both sums in exactly the original document/sample order. Only a
// leading block can contribute a precomputed sum without reassociation.
function strokeGroupAngle(strokes) {
  const first=strokes[0]?.points, seeded=preparedStats.get(first);
  if(strokes.length===1 && seeded?.angle!==undefined)return seeded.angle;
  let count=0, meanX=seeded?.sumX ?? 0, meanY=seeded?.sumY ?? 0;
  for(const {points} of strokes){
    if(!count && seeded){count=points.length;continue;}
    count+=points.length;
    const chunks=preparedStats.get(points)?.chunks;
    if(chunks)for(const xy of chunks){
      for(let i=0;i<xy.length;i+=2){meanX+=xy[i];meanY+=xy[i+1];}
    }else for(let i=0;i<points.length;i++){
      meanX+=points[i].x;meanY+=points[i].y;
    }
  }
  if(count<2)return 0;
  meanX /= count;
  meanY /= count;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const {points} of strokes) {
    const chunks=preparedStats.get(points)?.chunks;
    if(chunks)for(const xy of chunks){
      for(let i=0;i<xy.length;i+=2){
        const dx=xy[i]-meanX,dy=xy[i+1]-meanY;
        sxx+=dx*dx;syy+=dy*dy;sxy+=dx*dy;
      }
    }else for(let i=0;i<points.length;i++) {
      const point=points[i];
      const dx = point.x - meanX;
      const dy = point.y - meanY;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }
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
  if(strokes.length===1 && seeded)seeded.angle=degrees;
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
const SEGMENT_BLOCK = 12;

function boxDistanceSq(a, b) {
  const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
  const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
  return dx * dx + dy * dy;
}

function strokeSegments(points) {
  const cached = segmentBoundsCache.get(points);
  if (cached) return cached;
  const segments = [], blocks = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index], next = points[index + 1];
    const b = next && !next.move ? next : a;
    if (b === a && index > 0 && !a.move) continue;
    segments.push({ a, b, minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) });
  }
  for (let start = 0; start < segments.length; start += SEGMENT_BLOCK) {
    const end = Math.min(start + SEGMENT_BLOCK, segments.length);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = start; i < end; i++) {
      const s = segments[i];
      minX = Math.min(minX,s.minX); maxX = Math.max(maxX,s.maxX);
      minY = Math.min(minY,s.minY); maxY = Math.max(maxY,s.maxY);
    }
    blocks.push({start,end,minX,minY,maxX,maxY});
  }
  const index = {segments,blocks};
  segmentBoundsCache.set(points, index);
  return index;
}

function strokeSeparation(a, b) {
  const pa = a.points;
  const pb = b.points;
  if (pa.length === 0 || pb.length === 0) {
    return { dx: Infinity, dy: Infinity, distance: Infinity };
  }
  // Preserve the exhaustive traversal order: equally close pairs can have
  // different dx/dy, which affects the anisotropic clustering threshold.
  const first = strokeSegments(pa), second = strokeSegments(pb);
  let bestA, bestB, distanceSq = Infinity;
  const candidates = [];
  for (const block of first.blocks) {
    candidates.length = 0;
    for (const other of second.blocks) {
      if (!bestA || boxDistanceSq(block, other) < distanceSq) candidates.push(other);
    }
    if (!candidates.length) continue;
    for (let i = block.start; i < block.end; i++) {
      const segmentA = first.segments[i], a1 = segmentA.a, a2 = segmentA.b;
      for (const other of candidates) {
        if (bestA && boxDistanceSq(segmentA, other) >= distanceSq) continue;
        for (let j = other.start; j < other.end; j++) {
          const segmentB = second.segments[j];
          if (bestA && boxDistanceSq(segmentA, segmentB) >= distanceSq) continue;
          const b1 = segmentB.a, b2 = segmentB.b;
          let d = segmentSegmentDistanceSq(a1.x,a1.y,a2.x,a2.y,b1.x,b1.y,b2.x,b2.y);
          if (Number.isNaN(d)) d = closestPointsBetweenSegments(a1.x,a1.y,a2.x,a2.y,b1.x,b1.y,b2.x,b2.y).distanceSq;
          if (d === 0) return { dx: 0, dy: 0, distance: 0 };
          if (!bestA || d < distanceSq) {
            bestA = segmentA; bestB = segmentB; distanceSq = d;
          }
        }
      }
    }
  }
  const best = closestPointsBetweenSegments(bestA.a.x,bestA.a.y,bestA.b.x,bestA.b.y,
    bestB.a.x,bestB.a.y,bestB.b.x,bestB.b.y);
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

const preparedBounds = new WeakMap();
const preparedStats = new WeakMap();
// Small lines use the original two-pass angle, even for very long strokes.
// Keep a bounded window of contiguous coordinates for those exact sums. The
// eviction queue holds no document, stroke, point or history references.
const ANGLE_CHUNK=1024, MAX_CHUNKS=1024, angleBlocks=[];
let chunkCount=0, pendingDistances;
function keepCoordinates(stats,chunks,count){
  if(!chunks || chunks.length>MAX_CHUNKS)return;
  while(chunkCount+chunks.length>MAX_CHUNKS){
    const oldest=angleBlocks.shift();
    chunkCount-=oldest.chunks.length;
    oldest.chunks=null;
  }
  const tail=count%ANGLE_CHUNK;
  if(tail)chunks[chunks.length-1]=chunks.at(-1).subarray(0,tail*2);
  stats.chunks=chunks;
  chunkCount+=chunks.length;
  angleBlocks.push(stats);
}
function hasPenLift(points) {
  const stats=preparedStats.get(points);
  return stats ? stats.moves>0 : points.some(p=>p.move);
}
function takePathDistances(points) {
  const stats=preparedStats.get(points);
  if(!stats || pendingDistances?.stats!==stats)return;
  const {distances}=pendingDistances;
  pendingDistances=undefined;
  return distances;
}
const rasters = new WeakMap();
// Return a detached Set to callers. The cached raster precedes smoothing,
// padding, blocking and clipping and has the original insertion order.
function rasterizeStroke(points, cellSize, sketch = false) {
  if (!isSampleBlock(points)) return rasterizeRaw(points,cellSize,sketch);
  let entry=rasters.get(points);
  if (!entry || entry.cellSize!==cellSize || entry.sketch!==!!sketch) {
    entry={cellSize,sketch:!!sketch,cells:rasterizeRaw(points,cellSize,sketch)};
    rasters.set(points,entry);
  }
  return new Set(entry.cells);
}

function rasterizeRaw(points, cellSize, sketch) {
  if (!Array.isArray(points) || points.length === 0 || !Number.isFinite(cellSize) || cellSize <= 0) {
    return new Set();
  }
  const state = new StrokeRaster(cellSize,sketch);
  for (const point of points) state.add(point);
  return state.finish();
}

// A subpath has its own length threshold and fallback seed even when
// another subpath already covered the very same cells.
class StrokeRaster {
  constructor(cellSize,sketch) {
    this.cellSize=cellSize;
    this.threshold=cellSize*(sketch ? .75 : .4);
    this.cells=new Set();
    this.lengths=new Map();
  }
  add(b) {
    const a=this.last;
    if (!a || b.move) {
      if (a) this.finish();
      this.first=this.last=b;
      this.hit=false;
      this.cx=this.cy=NaN;
      this.key=null;
      this.lengths.clear();
      return;
    }
    this.last=b;
    const {cellSize,lengths,threshold,cells}=this;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!length) return;
    let cx = Math.floor(a.x / cellSize), cy = Math.floor(a.y / cellSize);
    const sx = Math.sign(dx), sy = Math.sign(dy);
    const stepX = dx ? cellSize / Math.abs(dx) : Infinity;
    const stepY = dy ? cellSize / Math.abs(dy) : Infinity;
    let nextX = dx ? ((cx + (sx > 0 ? 1 : 0)) * cellSize - a.x) / dx : Infinity;
    let nextY = dy ? ((cy + (sy > 0 ? 1 : 0)) * cellSize - a.y) / dy : Infinity;
    let t = 0;
    while (t < 1) {
      const next = Math.min(1, nextX, nextY);
      if (next > t) {
        // Consecutive samples usually stay in the same cell. Flush on exit
        // so a return visit resumes the exact sum in first-visit order.
        if (cx !== this.cx || cy !== this.cy) {
          if (this.key !== null) lengths.set(this.key, this.covered);
          this.cx=cx; this.cy=cy; this.key=cellKey(cx, cy);
          this.covered=lengths.get(this.key) || 0;
          this.admitted=false;
        }
        this.covered += (next - t) * length;
        if (!this.admitted && this.covered + 1e-8 >= threshold) {
          this.admitted=this.hit=true; cells.add(this.key);
        }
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
  finish() {
    if (!this.hit && this.first) {
      if (this.key !== null) this.lengths.set(this.key, this.covered);
      let seed = cellKey(...pointToCell(this.first.x,this.first.y,this.cellSize)), longest = 0;
      for (const [key,length] of this.lengths) if (length>longest) { seed=key; longest=length; }
      this.cells.add(seed);
    }
    return this.cells;
  }
}

// The view appends only samples already accepted by smoothing. Keep its
// mutable preview separate from the canonical version passed to addStroke.
function prepareInk(cellSize,sketch=false) {
  const raster=new StrokeRaster(cellSize,sketch), points=[];
  const bbox={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
  let moves=0, valid=true, finished=false, sumX=0, sumY=0, chunks=null;
  let distances=sketch?null:[0];
  const moment={n:0,x:0,y:0,xx:0,yy:0,xy:0};
  return {
    add(raw) {
      if(finished)throw new Error('Cannot append to finished ink');
      const point=normalizePoint(raw);
      if (!point) {valid=false;return;}
      const previous=points[points.length-1];
      if(point.move || points.length>=MAX_CHUNKS*ANGLE_CHUNK)distances=null;
      if(distances && previous)distances.push(distances[points.length-1]+Math.hypot(point.x-previous.x,point.y-previous.y));
      sumX+=point.x;sumY+=point.y;
      // Same update and operation order as accumulate(m,{n:1,...}) for
      // a long line crossing the 16-stroke threshold in clustering.js.
      const dx=point.x-moment.x,dy=point.y-moment.y,n=moment.n+1,w=moment.n/n;
      moment.xx+=dx*dx*w;moment.yy+=dy*dy*w;moment.xy+=dx*dy*w;
      moment.x+=dx/n;moment.y+=dy/n;moment.n=n;
      if(points.length===ANGLE_CHUNK){
        const xy=new Float64Array(2*ANGLE_CHUNK);
        for(let i=0;i<ANGLE_CHUNK;i++){xy[i*2]=points[i].x;xy[i*2+1]=points[i].y;}
        chunks=[xy];
      }
      if(points.length===MAX_CHUNKS*ANGLE_CHUNK)chunks=null;
      if(chunks){
        const j=2*(points.length%ANGLE_CHUNK);
        if(!j)chunks.push(new Float64Array(2*ANGLE_CHUNK));
        const xy=chunks[chunks.length-1];xy[j]=point.x;xy[j+1]=point.y;
      }
      points.push(Object.freeze(point));
      if (point.move) moves++;
      if(point.x<bbox.minX)bbox.minX=point.x;
      if(point.y<bbox.minY)bbox.minY=point.y;
      if(point.x>bbox.maxX)bbox.maxX=point.x;
      if(point.y>bbox.maxY)bbox.maxY=point.y;
      raster.add(point);
    },
    finish(raw) {
      if (!valid || !points.length || points.length!==raw?.length) return raw;
      // An edit can replace coordinates without changing the packet length.
      // Compare only this contact. Normalize tuples and optional values on
      // mismatch so they use the same defaults as createStroke.
      for(let i=0;i<points.length;i++){
        const p=raw[i],q=points[i];
        if(p && p.x===q.x && p.y===q.y && p.t===q.t && p.pressure===q.pressure &&
           (p.move===true)===!!q.move)continue;
        const normalized=normalizePoint(p);
        if(!normalized || normalized.x!==q.x || normalized.y!==q.y || normalized.t!==q.t ||
           normalized.pressure!==q.pressure || normalized.move!==q.move)return raw;
      }
      if(finished)return points;
      finished=true;
      sealPoints(points,moves);
      preparedBounds.set(points,bbox);
      const stats={moves,sumX,sumY,moment:Object.freeze(moment)};
      preparedStats.set(points,stats);
      keepCoordinates(stats,chunks,points.length);
      // Only the most recent contact can benefit from immediate resampling.
      // The angle FIFO must not retain unused distance arrays for old lines.
      pendingDistances=distances && chunks ? {stats,distances} : undefined;
      distances=chunks=null;
      rasters.set(points,{cellSize,sketch:!!sketch,cells:raster.finish()});
      return points;
    }
  };
}

function dilateCellSet(cells, radiusCells) {
  if(!Number.isFinite(radiusCells))return new Set(cells);
  const radius=Math.round(radiusCells);
  if(cells instanceof Set && cells.size>=64 && cells.size<=32768 && radius>0 && radius<=16){
    const result=closeLocalCells(cells,radius,true);
    if(result)return result;
  }
  return require('./cooperative').drain(dilateCellSteps(cells,radiusCells));
}

function* dilateCellSteps(cells, radiusCells) {
  if (!Number.isFinite(radiusCells) || radiusCells <= 0) {
    return new Set(cells);
  }
  const radius = Math.round(radiusCells);
  const result = new Set();
  let count=0;
  for (const key of cells) {
    if (++count%256===0) yield;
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
  const radius = Math.round(radiusCells);
  if (cells instanceof Set && cells.size && cells.size <= 32768 && radius > 0 && radius <= 16) {
    const result = closeLocalCells(cells, radius);
    if (result) return result;
  }
  return erodeCellSet(dilateCellSet(cells, radiusCells), radiusCells);
}

// Small fields account for most grid rebuilding. Keep the expanded footprint in
// a bounded byte array instead of allocating string keys for every neighbour.
// The insertion order of the original dilation is significant to grid owners.
function closeLocalCells(cells, radius, dilationOnly=false) {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  const points = [];
  for (const key of cells) {
    const [x,y] = parseCellKey(key);
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) ||
        Math.max(Math.abs(x),Math.abs(y)) > Number.MAX_SAFE_INTEGER - 2*radius) return null;
    left = Math.min(left,x); right = Math.max(right,x);
    top = Math.min(top,y); bottom = Math.max(bottom,y);
    points.push(x,y);
  }
  const width = right-left+1+2*radius, height = bottom-top+1+2*radius;
  const area = width*height;
  if (area > 65536 || area > 4*cells.size*(2*radius+1)**2) return null;
  const filled = new Uint8Array(area), order = new Uint16Array(area);
  let count = 0;
  for (let i=0;i<points.length;i+=2) {
    const start = (points[i]-left)*height + (points[i+1]-top);
    for (let dx=0;dx<=2*radius;dx++) {
      const column = start+dx*height;
      for (let p=column;p<=column+2*radius;p++) if (!filled[p]) {
        filled[p]=1;
        order[count++]=p;
      }
    }
  }
  const closed = new Set();
  next: for (let i=0;i<count;i++) {
    const p = order[i], x = Math.floor(p/height), y = p%height;
    if(dilationOnly){closed.add(cellKey(left+(x-radius),top+(y-radius)));continue;}
    if (x<radius || x>=width-radius || y<radius || y>=height-radius) continue;
    for (let dx=-radius;dx<=radius;dx++) {
      const centre = p+dx*height;
      for (let q=centre-radius;q<=centre+radius;q++) if (!filled[q]) continue next;
    }
    closed.add(cellKey(left+(x-radius),top+(y-radius)));
  }
  return closed;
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
    const corners=result;
    result = bridgeCellRuns(corners, maxGapCells);
    options.stages?.push({corners,cells:result});
    if (result.size === before) {
      break;
    }
  }
  return result;
}

function isBoundaryCell(cells, key) {
  const [cx, cy] = parseCellKey(key);
  return !cells.has(cellKey(cx + 1, cy)) || !cells.has(cellKey(cx - 1, cy)) ||
    !cells.has(cellKey(cx, cy + 1)) || !cells.has(cellKey(cx, cy - 1));
}

function extractBoundary(cells) {
  const boundary = new Set();
  for (const key of cells) if (isBoundaryCell(cells, key)) boundary.add(key);
  return boundary;
}

// Adding cells can only hide existing edges at their four neighbours.
function extendCellBoundary(cells, boundary, additions) {
  const changed = new Set();
  for (const key of additions) {
    if (cells.has(key)) continue;
    cells.add(key);
    changed.add(key);
    const [x, y] = parseCellKey(key);
    for (const neighbour of [cellKey(x - 1, y), cellKey(x + 1, y), cellKey(x, y - 1), cellKey(x, y + 1)]) {
      if (boundary.has(neighbour)) changed.add(neighbour);
    }
  }
  for (const key of changed) {
    if (isBoundaryCell(cells, key)) boundary.add(key);
    else boundary.delete(key);
  }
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

function runsFromPairs(pairs) {
  const runs=[];
  let run;
  for(const pair of pairs || []) {
    if(!Array.isArray(pair) || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1]) ||
       run && (pair[1]<run.cy || pair[1]===run.cy && pair[0]<=run.end))return mergeCellRuns(pairsToCellSet(pairs));
    const [x,cy]=pair;
    if(run && cy===run.cy && x===run.end+1)run.end=x;
    else runs.push(run={cy,start:x,end:x});
  }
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
  strokeGroupAngle,
  preparedMoment:points=>preparedStats.get(points)?.moment,
  hasPenLift,
  takePathDistances,
  createId,
  createStroke,
  dilateCellSet,
  dilateCellSteps,
  erodeCellSet,
  expandBBox,
  extendCellBoundary,
  extractBoundary,
  fillLCorners,
  isValidBBox,
  median,
  mergeCellRuns,
  runsFromPairs,
  normalizePoint,
  normalizeStroke,
  pairsToCellSet,
  parseCellKey,
  pointInBBox,
  pointToBBoxDistanceSq,
  pointToCell,
  prepareInk,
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

