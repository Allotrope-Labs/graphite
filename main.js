var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);

// engine/geometry.js
var require_geometry = __commonJS((exports2, module2) => {
  var idCounter = 0;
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
      return { x, y, pressure, t };
    }
    return null;
  }
  function computeBBox(points) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of points) {
      if (point.x < minX)
        minX = point.x;
      if (point.y < minY)
        minY = point.y;
      if (point.x > maxX)
        maxX = point.x;
      if (point.y > maxY)
        maxY = point.y;
    }
    if (!Number.isFinite(minX)) {
      return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    }
    return { minX, minY, maxX, maxY };
  }
  function isValidBBox(bbox) {
    return Boolean(bbox && Number.isFinite(bbox.minX) && Number.isFinite(bbox.minY) && Number.isFinite(bbox.maxX) && Number.isFinite(bbox.maxY) && bbox.minX <= bbox.maxX && bbox.minY <= bbox.maxY);
  }
  function normalizeBBox(bbox) {
    return { minX: bbox.minX, minY: bbox.minY, maxX: bbox.maxX, maxY: bbox.maxY };
  }
  function createStroke(rawPoints, options = {}) {
    const points = [];
    const source = Array.isArray(rawPoints) ? rawPoints : [];
    for (const raw of source) {
      const point = normalizePoint(raw);
      if (point) {
        points.push(point);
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
      createdAt: Number.isFinite(options.createdAt) ? options.createdAt : Date.now()
    };
  }
  function normalizeStroke(raw) {
    if (Array.isArray(raw)) {
      return createStroke(raw);
    }
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.points)) {
      return null;
    }
    return createStroke(raw.points, {
      id: raw.id,
      createdAt: raw.createdAt,
      bbox: raw.bbox
    });
  }
  function unionBBox(a, b) {
    if (!a)
      return b || null;
    if (!b)
      return a;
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
      const ddx2 = px - ax;
      const ddy2 = py - ay;
      return ddx2 * ddx2 + ddy2 * ddy2;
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
    if (value > 0)
      return 1;
    if (value < 0)
      return -1;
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
    return Math.min(pointSegmentDistanceSq(ax, ay, cx, cy, dx, dy), pointSegmentDistanceSq(bx, by, cx, cy, dx, dy), pointSegmentDistanceSq(cx, cy, ax, ay, bx, by), pointSegmentDistanceSq(dx, dy, ax, ay, bx, by));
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
    for (let i = 0;i < countA; i += 1) {
      const a1 = pa[i];
      const a2 = pa[Math.min(i + 1, pa.length - 1)];
      for (let j = 0;j < countB; j += 1) {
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
    let degrees = 0.5 * Math.atan2(2 * sxy, sxx - syy) * 180 / Math.PI;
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
    for (let i = 1;i < points.length; i += 1) {
      length += Math.sqrt((points[i].x - points[i - 1].x) ** 2 + (points[i].y - points[i - 1].y) ** 2);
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
    for (let i = 1;i < candidates.length; i += 1) {
      if (candidates[i].distanceSq < best.distanceSq) {
        best = candidates[i];
      }
    }
    return best;
  }
  function strokeSeparation(a, b) {
    const pa = a.points;
    const pb = b.points;
    if (pa.length === 0 || pb.length === 0) {
      return { dx: Infinity, dy: Infinity, distance: Infinity };
    }
    let best = null;
    const countA = Math.max(1, pa.length - 1);
    const countB = Math.max(1, pb.length - 1);
    for (let i = 0;i < countA; i += 1) {
      const a1 = pa[i];
      const a2 = pa[Math.min(i + 1, pa.length - 1)];
      for (let j = 0;j < countB; j += 1) {
        const b1 = pb[j];
        const b2 = pb[Math.min(j + 1, pb.length - 1)];
        const result = closestPointsBetweenSegments(a1.x, a1.y, a2.x, a2.y, b1.x, b1.y, b2.x, b2.y);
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
    const cells = new Set;
    if (!Array.isArray(points) || points.length === 0) {
      return cells;
    }
    const addPoint = (x, y) => {
      const [cx, cy] = pointToCell(x, y, cellSize);
      cells.add(cellKey(cx, cy));
    };
    if (points.length === 1) {
      addPoint(points[0].x, points[0].y);
      return cells;
    }
    const step = Math.max(0.5, cellSize / 2);
    for (let i = 0;i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.sqrt(dx * dx + dy * dy);
      const steps = Math.max(1, Math.ceil(length / step));
      for (let s = 0;s <= steps; s += 1) {
        const t = s / steps;
        addPoint(a.x + dx * t, a.y + dy * t);
      }
    }
    return cells;
  }
  function dilateCellSet(cells, radiusCells) {
    if (!Number.isFinite(radiusCells) || radiusCells <= 0) {
      return new Set(cells);
    }
    const radius = Math.round(radiusCells);
    const result = new Set;
    for (const key of cells) {
      const [cx, cy] = parseCellKey(key);
      for (let dx = -radius;dx <= radius; dx += 1) {
        for (let dy = -radius;dy <= radius; dy += 1) {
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
    const result = new Set;
    for (const key of cells) {
      const [cx, cy] = parseCellKey(key);
      let keep = true;
      for (let dx = -radius;dx <= radius && keep; dx += 1) {
        for (let dy = -radius;dy <= radius; dy += 1) {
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
  function extractBoundary(cells) {
    const boundary = new Set;
    for (const key of cells) {
      const [cx, cy] = parseCellKey(key);
      if (!cells.has(cellKey(cx + 1, cy)) || !cells.has(cellKey(cx - 1, cy)) || !cells.has(cellKey(cx, cy + 1)) || !cells.has(cellKey(cx, cy - 1))) {
        boundary.add(key);
      }
    }
    return boundary;
  }
  function cellPairs(cells) {
    return Array.from(cells).map(parseCellKey).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }
  function pairsToCellSet(pairs) {
    const cells = new Set;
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
    const rows = new Map;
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
      for (let i = 1;i < xs.length; i += 1) {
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
  module2.exports = {
    bboxCenter,
    bboxGapX,
    bboxGapY,
    bboxHeight,
    bboxOfStrokes,
    bboxOverlapX,
    bboxOverlapY,
    bboxWidth,
    boxesWithinDistance,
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
});

// engine/vdb-grid.js
var require_vdb_grid = __commonJS((exports2, module2) => {
  var {
    cellKey,
    cellPairs,
    dilateCellSet,
    expandBBox,
    extractBoundary,
    pointToCell,
    rasterizeStroke
  } = require_geometry();

  class VDBGrid {
    constructor(cellSize = 8) {
      this.cellSize = cellSize;
      this.cells = new Map;
      this.owners = new Map;
    }
    registerCells(ownerId, cells) {
      let ownerCells = this.owners.get(ownerId);
      if (!ownerCells) {
        ownerCells = new Set;
        this.owners.set(ownerId, ownerCells);
      }
      for (const key of cells) {
        if (ownerCells.has(key)) {
          continue;
        }
        ownerCells.add(key);
        let bucket = this.cells.get(key);
        if (!bucket) {
          bucket = new Set;
          this.cells.set(key, bucket);
        }
        bucket.add(ownerId);
      }
    }
    registerStroke(ownerId, points) {
      this.registerCells(ownerId, rasterizeStroke(points, this.cellSize));
    }
    unregisterOwner(ownerId) {
      const ownerCells = this.owners.get(ownerId);
      if (!ownerCells) {
        return;
      }
      for (const key of ownerCells) {
        const bucket = this.cells.get(key);
        if (!bucket) {
          continue;
        }
        bucket.delete(ownerId);
        if (bucket.size === 0) {
          this.cells.delete(key);
        }
      }
      this.owners.delete(ownerId);
    }
    hasOwner(ownerId) {
      return this.owners.has(ownerId);
    }
    getOwnerCells(ownerId) {
      return new Set(this.owners.get(ownerId) || []);
    }
    getOwnerCellPairs(ownerId) {
      return cellPairs(this.getOwnerCells(ownerId));
    }
    queryOwnersInCellRange(minCx, minCy, maxCx, maxCy) {
      const owners = new Set;
      for (let cx = minCx;cx <= maxCx; cx += 1) {
        for (let cy = minCy;cy <= maxCy; cy += 1) {
          const bucket = this.cells.get(cellKey(cx, cy));
          if (!bucket) {
            continue;
          }
          for (const ownerId of bucket) {
            owners.add(ownerId);
          }
        }
      }
      return owners;
    }
    queryOwnersInBBox(bbox, margin = 0) {
      const expanded = expandBBox(bbox, margin);
      const [minCx, minCy] = pointToCell(expanded.minX, expanded.minY, this.cellSize);
      const [maxCx, maxCy] = pointToCell(expanded.maxX, expanded.maxY, this.cellSize);
      return this.queryOwnersInCellRange(minCx, minCy, maxCx, maxCy);
    }
    queryNearPoint(x, y, radius) {
      return this.queryOwnersInBBox({ minX: x, minY: y, maxX: x, maxY: y }, radius);
    }
    isFree(bbox, margin = 0, ignoreOwner = null) {
      const owners = this.queryOwnersInBBox(bbox, margin);
      if (!ignoreOwner) {
        return owners.size === 0;
      }
      for (const ownerId of owners) {
        if (ownerId !== ignoreOwner) {
          return false;
        }
      }
      return true;
    }
    getBoundary(ownerId, paddingCells) {
      return extractBoundary(dilateCellSet(this.getOwnerCells(ownerId), paddingCells));
    }
    clear() {
      this.cells.clear();
      this.owners.clear();
    }
    get cellCount() {
      return this.cells.size;
    }
  }
  module2.exports = { VDBGrid };
});

// engine/clustering.js
var require_clustering = __commonJS((exports2, module2) => {
  var {
    bboxOfStrokes,
    computePrincipalAngle,
    createId,
    median,
    strokeSeparation,
    strokeTimeGap
  } = require_geometry();
  var CLUSTER_DEFAULTS = {
    xRadiusFast: 40,
    xRadiusSlow: 24,
    yRadius: 16,
    fastTimeGapMs: 400,
    lineTolerancePx: 14
  };
  function shouldMerge(a, b, options) {
    const gap = strokeTimeGap(a, b);
    const radiusX = gap <= options.fastTimeGapMs ? options.xRadiusFast : options.xRadiusSlow;
    const separation = strokeSeparation(a, b);
    const nx = Math.abs(separation.dx) / radiusX;
    const ny = Math.abs(separation.dy) / options.yRadius;
    return nx * nx + ny * ny <= 1;
  }
  function clusterStrokes(strokes, options = {}) {
    const config = {
      xRadiusFast: Number.isFinite(options.xRadiusFast) ? options.xRadiusFast : CLUSTER_DEFAULTS.xRadiusFast,
      xRadiusSlow: Number.isFinite(options.xRadiusSlow) ? options.xRadiusSlow : CLUSTER_DEFAULTS.xRadiusSlow,
      yRadius: Number.isFinite(options.yRadius) ? options.yRadius : CLUSTER_DEFAULTS.yRadius,
      fastTimeGapMs: Number.isFinite(options.fastTimeGapMs) ? options.fastTimeGapMs : CLUSTER_DEFAULTS.fastTimeGapMs
    };
    const grid = options.grid || null;
    const indexById = new Map;
    for (let i = 0;i < strokes.length; i += 1) {
      indexById.set(strokes[i].id, i);
    }
    const parent = strokes.map((_, index) => index);
    const find = (index) => {
      let root = index;
      while (parent[root] !== root) {
        root = parent[root];
      }
      while (parent[index] !== index) {
        const next = parent[index];
        parent[index] = root;
        index = next;
      }
      return root;
    };
    const union = (a, b) => {
      const rootA = find(a);
      const rootB = find(b);
      if (rootA !== rootB) {
        parent[rootB] = rootA;
      }
    };
    const searchRadius = Math.max(config.xRadiusFast, config.yRadius);
    for (let i = 0;i < strokes.length; i += 1) {
      const stroke = strokes[i];
      if (!grid) {
        for (let j = i + 1;j < strokes.length; j += 1) {
          if (shouldMerge(stroke, strokes[j], config)) {
            union(i, j);
          }
        }
        continue;
      }
      const candidates = grid.queryOwnersInBBox(stroke.bbox, searchRadius);
      for (const ownerId of candidates) {
        const j = indexById.get(ownerId);
        if (j === undefined || j <= i) {
          continue;
        }
        if (shouldMerge(stroke, strokes[j], config)) {
          union(i, j);
        }
      }
    }
    const groups = new Map;
    for (let i = 0;i < strokes.length; i += 1) {
      const root = find(i);
      if (!groups.has(root)) {
        groups.set(root, []);
      }
      groups.get(root).push(strokes[i]);
    }
    return Array.from(groups.values());
  }
  function buildLines(strokes, options = {}) {
    const tolerance = Number.isFinite(options.lineTolerancePx) ? options.lineTolerancePx : CLUSTER_DEFAULTS.lineTolerancePx;
    const sorted = strokes.slice().sort((a, b) => a.bbox.maxY - b.bbox.maxY || a.bbox.minX - b.bbox.minX);
    const groups = [];
    for (const stroke of sorted) {
      let best = null;
      let bestDifference = Infinity;
      for (const group of groups) {
        const difference = Math.abs(stroke.bbox.maxY - group.baselineValue);
        if (difference <= tolerance && difference < bestDifference) {
          best = group;
          bestDifference = difference;
        }
      }
      if (!best) {
        best = { strokes: [], bottoms: [], baselineValue: stroke.bbox.maxY };
        groups.push(best);
      }
      best.strokes.push(stroke);
      best.bottoms.push(stroke.bbox.maxY);
      best.baselineValue = median(best.bottoms);
    }
    const lines = groups.map((group) => {
      const points = [];
      for (const stroke of group.strokes) {
        for (const point of stroke.points) {
          points.push(point);
        }
      }
      return {
        id: createId("line"),
        strokeIds: group.strokes.map((stroke) => stroke.id),
        bbox: bboxOfStrokes(group.strokes),
        baseline: median(group.strokes.map((stroke) => stroke.bbox.maxY)),
        angle: computePrincipalAngle(points)
      };
    });
    lines.sort((a, b) => a.baseline - b.baseline || a.bbox.minX - b.bbox.minX);
    return lines;
  }
  function summarizeCluster(strokes, options = {}) {
    const lines = buildLines(strokes, options);
    let angle = 0;
    let weight = 0;
    for (const line of lines) {
      const lineWeight = Math.max(1, line.strokeIds.length);
      angle += line.angle * lineWeight;
      weight += lineWeight;
    }
    if (weight > 0) {
      angle /= weight;
    }
    return {
      lines,
      angle,
      baseline: lines.length > 0 ? median(lines.map((line) => line.baseline)) : 0
    };
  }
  module2.exports = {
    CLUSTER_DEFAULTS,
    buildLines,
    clusterStrokes,
    shouldMerge,
    summarizeCluster
  };
});

// engine/document.js
var require_document = __commonJS((exports2, module2) => {
  var { VDBGrid } = require_vdb_grid();
  var { summarizeCluster } = require_clustering();
  var {
    bboxOfStrokes,
    cellPairs,
    closeCellSet,
    createId,
    createStroke,
    dilateCellSet,
    extractBoundary,
    isValidBBox,
    normalizeStroke,
    pairsToCellSet,
    rasterizeStroke
  } = require_geometry();
  var DOCUMENT_FORMAT = "graphite";
  var DOCUMENT_VERSION = 3;
  var DEFAULT_CELL_SIZE = 32;
  var DEFAULT_PADDING_CELLS = 0;
  var DEFAULT_SMOOTHING_CELLS = 2;
  function cloneValue(value) {
    if (typeof structuredClone === "function") {
      return structuredClone(value);
    }
    return JSON.parse(JSON.stringify(value));
  }
  function isContentNode(node) {
    return Boolean(node) && (!node.kind || node.kind === "text" || node.kind === "drawing");
  }
  function applyNodeMetadata(target, source, fallbackBBox) {
    if (!source) {
      return;
    }
    if (Array.isArray(source.lines)) {
      target.lines = source.lines.filter((line) => line && typeof line === "object").map((line) => ({
        id: typeof line.id === "string" ? line.id : createId("line"),
        strokeIds: Array.isArray(line.strokeIds) ? line.strokeIds.filter((id) => typeof id === "string") : [],
        bbox: isValidBBox(line.bbox) ? { ...line.bbox } : { ...fallbackBBox },
        baseline: Number.isFinite(line.baseline) ? line.baseline : 0,
        angle: Number.isFinite(line.angle) ? line.angle : 0
      }));
    }
    if (Number.isFinite(source.angle)) {
      target.angle = source.angle;
    }
    if (Number.isFinite(source.baseline)) {
      target.baseline = source.baseline;
    }
    if (typeof source.targetNodeId === "string" || source.targetNodeId === null) {
      target.targetNodeId = source.targetNodeId;
    }
    if (typeof source.targetLineId === "string" || source.targetLineId === null) {
      target.targetLineId = source.targetLineId;
    }
    if (Array.isArray(source.groupedNodeIds)) {
      target.groupedNodeIds = source.groupedNodeIds.filter((id) => typeof id === "string");
    }
    if (typeof source.fromNodeId === "string" || source.fromNodeId === null) {
      target.fromNodeId = source.fromNodeId;
    }
    if (typeof source.toNodeId === "string" || source.toNodeId === null) {
      target.toNodeId = source.toNodeId;
    }
    if (Array.isArray(source.enclosedNodeIds)) {
      target.enclosedNodeIds = source.enclosedNodeIds.filter((id) => typeof id === "string");
    }
    if (source.alignment && Number.isFinite(source.alignment.top) && Number.isFinite(source.alignment.bottom)) {
      target.alignment = {
        top: source.alignment.top,
        bottom: source.alignment.bottom,
        side: typeof source.alignment.side === "string" ? source.alignment.side : null
      };
    }
  }

  class GraphiteDocument {
    constructor(options = {}) {
      this.cellSize = Number.isFinite(options.cellSize) ? options.cellSize : DEFAULT_CELL_SIZE;
      this.paddingCells = Number.isFinite(options.paddingCells) ? Math.max(0, Math.round(options.paddingCells)) : DEFAULT_PADDING_CELLS;
      this.smoothingCells = Number.isFinite(options.smoothingCells) ? Math.max(0, Math.round(options.smoothingCells)) : DEFAULT_SMOOTHING_CELLS;
      this.grid = new VDBGrid(this.cellSize);
      this.wetStrokes = [];
      this.nodes = [];
      this.wetIndex = new Map;
      this.nodeIndex = new Map;
      this.canvasHeight = Number.isFinite(options.canvasHeight) ? options.canvasHeight : 2400;
    }
    getWetStrokes() {
      return this.wetStrokes;
    }
    getNodes() {
      return this.nodes;
    }
    getWetStroke(id) {
      return this.wetIndex.get(id) || null;
    }
    getNode(id) {
      return this.nodeIndex.get(id) || null;
    }
    setCanvasHeight(height) {
      if (Number.isFinite(height)) {
        this.canvasHeight = height;
      }
    }
    getPaddingCells() {
      return this.paddingCells;
    }
    configure(options = {}) {
      let changed = false;
      if (Number.isFinite(options.cellSize) && options.cellSize > 0 && options.cellSize !== this.cellSize) {
        this.cellSize = options.cellSize;
        changed = true;
      }
      if (Number.isFinite(options.paddingCells) && options.paddingCells >= 0 && Math.round(options.paddingCells) !== this.paddingCells) {
        this.paddingCells = Math.max(0, Math.round(options.paddingCells));
        changed = true;
      }
      if (Number.isFinite(options.smoothingCells) && options.smoothingCells >= 0 && Math.round(options.smoothingCells) !== this.smoothingCells) {
        this.smoothingCells = Math.max(0, Math.round(options.smoothingCells));
        changed = true;
      }
      if (!changed) {
        return false;
      }
      this.grid = new VDBGrid(this.cellSize);
      this.rebuildIndexesAndGrid();
      this.mergeContentNodesByFieldOverlap();
      return true;
    }
    captureState() {
      return {
        wetStrokes: cloneValue(this.wetStrokes),
        nodes: cloneValue(this.nodes)
      };
    }
    restoreState(state) {
      if (!state) {
        return;
      }
      this.wetStrokes = cloneValue(state.wetStrokes || []);
      this.nodes = cloneValue(state.nodes || []);
      this.rebuildIndexesAndGrid();
      this.mergeContentNodesByFieldOverlap();
    }
    rebuildIndexesAndGrid() {
      this.wetIndex.clear();
      this.nodeIndex.clear();
      this.grid.clear();
      for (const stroke of this.wetStrokes) {
        this.wetIndex.set(stroke.id, stroke);
        this.grid.registerStroke(stroke.id, stroke.points);
      }
      const paddingCells = this.getPaddingCells();
      for (const node of this.nodes) {
        this.nodeIndex.set(node.id, node);
        const cells = this.computeNodeCells(node);
        node.vdb = {
          cellSize: this.cellSize,
          paddingCells,
          cells: cellPairs(cells),
          boundary: cellPairs(extractBoundary(dilateCellSet(cells, paddingCells)))
        };
        this.grid.registerCells(node.id, cells);
      }
    }
    computeNodeCells(node) {
      const cells = new Set;
      for (const stroke of node.strokes || []) {
        for (const key of rasterizeStroke(stroke.points, this.cellSize)) {
          cells.add(key);
        }
      }
      if (cells.size > 0) {
        return this.smoothingCells > 0 ? closeCellSet(cells, this.smoothingCells) : cells;
      }
      if (node.vdb && Array.isArray(node.vdb.cells) && Number.isFinite(node.vdb.cellSize) && node.vdb.cellSize === this.cellSize) {
        for (const key of pairsToCellSet(node.vdb.cells)) {
          cells.add(key);
        }
      }
      return cells;
    }
    getNodeOccupiedCells(node) {
      return this.computeNodeCells(node);
    }
    mergeContentNodesByFieldOverlap(options = {}) {
      const contentNodes = this.nodes.filter((node) => isContentNode(node));
      if (contentNodes.length < 2) {
        return { merged: 0, idMap: new Map, affectedIds: new Set };
      }
      const paddingCells = this.getPaddingCells();
      const parent = contentNodes.map((_, index) => index);
      const find = (index) => {
        let root = index;
        while (parent[root] !== root) {
          root = parent[root];
        }
        while (parent[index] !== index) {
          const next = parent[index];
          parent[index] = root;
          index = next;
        }
        return root;
      };
      const union = (a, b) => {
        const rootA = find(a);
        const rootB = find(b);
        if (rootA !== rootB) {
          parent[rootB] = rootA;
        }
      };
      const occupiedById = new Map;
      const cellOwner = new Map;
      for (let i = 0;i < contentNodes.length; i += 1) {
        const node = contentNodes[i];
        const cells = this.getNodeOccupiedCells(node);
        occupiedById.set(node.id, cells);
        const field = dilateCellSet(cells, paddingCells);
        for (const key of field) {
          const owner = cellOwner.get(key);
          if (owner === undefined) {
            cellOwner.set(key, i);
          } else if (owner !== i) {
            union(owner, i);
          }
        }
      }
      const groups = new Map;
      for (let i = 0;i < contentNodes.length; i += 1) {
        const root = find(i);
        if (!groups.has(root)) {
          groups.set(root, []);
        }
        groups.get(root).push(i);
      }
      const idMap = new Map;
      const affectedIds = new Set;
      const replacements = new Map;
      const removedIds = new Set;
      const lineTolerancePx = Number.isFinite(options.lineTolerancePx) ? options.lineTolerancePx : undefined;
      for (const indices of groups.values()) {
        if (indices.length < 2) {
          continue;
        }
        const group = indices.map((index) => contentNodes[index]);
        const primary = group[0];
        const strokes = [];
        const seenStrokeIds = new Set;
        const cells = new Set;
        let kind = "drawing";
        for (const node of group) {
          affectedIds.add(node.id);
          if (node.kind === "text") {
            kind = "text";
          }
          for (const stroke of node.strokes || []) {
            if (!seenStrokeIds.has(stroke.id)) {
              seenStrokeIds.add(stroke.id);
              strokes.push(stroke);
            }
          }
          for (const key of occupiedById.get(node.id) || []) {
            cells.add(key);
          }
        }
        const summary = summarizeCluster(strokes, { lineTolerancePx });
        const bbox = bboxOfStrokes(strokes);
        const mergedNode = {
          id: primary.id,
          kind,
          strokes,
          bbox,
          createdAt: Math.min(...group.map((node) => Number.isFinite(node.createdAt) ? node.createdAt : Date.now())),
          lines: summary.lines,
          angle: summary.angle,
          baseline: summary.baseline,
          vdb: {
            cellSize: this.cellSize,
            paddingCells,
            cells: cellPairs(cells),
            boundary: cellPairs(extractBoundary(dilateCellSet(cells, paddingCells)))
          }
        };
        replacements.set(primary.id, mergedNode);
        for (let k = 1;k < group.length; k += 1) {
          idMap.set(group[k].id, primary.id);
          removedIds.add(group[k].id);
        }
      }
      if (replacements.size === 0) {
        return { merged: 0, idMap, affectedIds };
      }
      const nextNodes = [];
      for (const node of this.nodes) {
        if (removedIds.has(node.id)) {
          continue;
        }
        nextNodes.push(replacements.get(node.id) || node);
      }
      this.nodes = nextNodes;
      for (const node of this.nodes) {
        if (typeof node.targetNodeId === "string") {
          const mapped = idMap.get(node.targetNodeId);
          if (mapped) {
            node.targetNodeId = mapped;
            node.targetLineId = null;
          } else if (affectedIds.has(node.targetNodeId)) {
            node.targetLineId = null;
          }
        }
        if (typeof node.fromNodeId === "string" && idMap.has(node.fromNodeId)) {
          node.fromNodeId = idMap.get(node.fromNodeId);
        }
        if (typeof node.toNodeId === "string" && idMap.has(node.toNodeId)) {
          node.toNodeId = idMap.get(node.toNodeId);
        }
        if (Array.isArray(node.groupedNodeIds)) {
          node.groupedNodeIds = Array.from(new Set(node.groupedNodeIds.map((id) => idMap.get(id) || id)));
        }
        if (Array.isArray(node.enclosedNodeIds)) {
          node.enclosedNodeIds = Array.from(new Set(node.enclosedNodeIds.map((id) => idMap.get(id) || id)));
        }
      }
      this.rebuildIndexesAndGrid();
      return { merged: replacements.size, idMap, affectedIds };
    }
    createStroke(rawPoints, options = {}) {
      return createStroke(rawPoints, options);
    }
    addWetStroke(stroke) {
      if (!stroke || typeof stroke.id !== "string") {
        return null;
      }
      if (this.wetIndex.has(stroke.id)) {
        return this.wetIndex.get(stroke.id);
      }
      if (this.nodeIndex.has(stroke.id)) {
        stroke.id = createId("stroke");
      }
      this.wetStrokes.push(stroke);
      this.wetIndex.set(stroke.id, stroke);
      this.grid.registerStroke(stroke.id, stroke.points);
      return stroke;
    }
    removeWetStroke(id) {
      const stroke = this.wetIndex.get(id);
      if (!stroke) {
        return null;
      }
      const index = this.wetStrokes.indexOf(stroke);
      if (index !== -1) {
        this.wetStrokes.splice(index, 1);
      }
      this.wetIndex.delete(id);
      this.grid.unregisterOwner(id);
      return stroke;
    }
    addNode(node) {
      if (!node || typeof node.id !== "string") {
        return null;
      }
      if (this.nodeIndex.has(node.id)) {
        return this.nodeIndex.get(node.id);
      }
      if (this.wetIndex.has(node.id)) {
        node.id = createId("node");
      }
      const cells = this.computeNodeCells(node);
      const paddingCells = this.getPaddingCells();
      const boundary = extractBoundary(dilateCellSet(cells, paddingCells));
      node.vdb = {
        cellSize: this.cellSize,
        paddingCells,
        cells: cellPairs(cells),
        boundary: cellPairs(boundary)
      };
      this.nodes.push(node);
      this.nodeIndex.set(node.id, node);
      this.grid.registerCells(node.id, cells);
      return node;
    }
    removeNode(id) {
      const node = this.nodeIndex.get(id);
      if (!node) {
        return null;
      }
      const index = this.nodes.indexOf(node);
      if (index !== -1) {
        this.nodes.splice(index, 1);
      }
      this.nodeIndex.delete(id);
      this.grid.unregisterOwner(id);
      return node;
    }
    createBakeRecord(clusters, options = {}) {
      const paddingCells = Number.isFinite(options.paddingCells) ? Math.max(0, Math.round(options.paddingCells)) : this.getPaddingCells();
      const nodes = [];
      const strokes = [];
      for (const cluster of clusters) {
        const descriptor = cluster && !Array.isArray(cluster) && Array.isArray(cluster.strokes) ? cluster : null;
        const clusterStrokes = descriptor ? descriptor.strokes : cluster;
        if (!Array.isArray(clusterStrokes) || clusterStrokes.length === 0) {
          continue;
        }
        const kind = descriptor && typeof descriptor.kind === "string" ? descriptor.kind : "drawing";
        const meta = descriptor && descriptor.meta && typeof descriptor.meta === "object" ? descriptor.meta : {};
        const occupied = new Set;
        for (const stroke of clusterStrokes) {
          const cells = this.grid.getOwnerCells(stroke.id);
          if (cells.size > 0) {
            for (const key of cells) {
              occupied.add(key);
            }
          } else {
            for (const key of rasterizeStroke(stroke.points, this.cellSize)) {
              occupied.add(key);
            }
          }
        }
        const boundary = extractBoundary(dilateCellSet(occupied, paddingCells));
        const bbox = bboxOfStrokes(clusterStrokes);
        const node = {
          id: createId("node"),
          kind,
          strokes: clusterStrokes.slice(),
          bbox,
          createdAt: Date.now(),
          vdb: {
            cellSize: this.cellSize,
            paddingCells,
            cells: cellPairs(occupied),
            boundary: cellPairs(boundary)
          }
        };
        applyNodeMetadata(node, meta, bbox);
        nodes.push(node);
        for (const stroke of clusterStrokes) {
          strokes.push(stroke);
        }
      }
      return { nodes, strokes };
    }
    applyBake(record) {
      if (!record) {
        return;
      }
      for (const stroke of record.strokes) {
        this.removeWetStroke(stroke.id);
      }
      for (const node of record.nodes) {
        this.addNode(node);
      }
    }
    revertBake(record) {
      if (!record) {
        return;
      }
      for (const node of record.nodes) {
        this.removeNode(node.id);
      }
      for (const stroke of record.strokes) {
        this.addWetStroke(stroke);
      }
    }
    getContentStrokes() {
      const strokes = this.wetStrokes.slice();
      for (const node of this.nodes) {
        for (const stroke of node.strokes || []) {
          strokes.push(stroke);
        }
      }
      return strokes;
    }
    normalizeNode(raw) {
      if (!raw || typeof raw !== "object") {
        return null;
      }
      const strokes = [];
      if (Array.isArray(raw.strokes)) {
        for (const rawStroke of raw.strokes) {
          const stroke = normalizeStroke(rawStroke);
          if (stroke) {
            strokes.push(stroke);
          }
        }
      }
      const id = typeof raw.id === "string" && raw.id ? raw.id : createId("node");
      const bbox = isValidBBox(raw.bbox) ? raw.bbox : bboxOfStrokes(strokes);
      const paddingCells = this.getPaddingCells();
      const cells = this.computeNodeCells({ strokes, vdb: raw.vdb });
      const boundary = extractBoundary(dilateCellSet(cells, paddingCells));
      const node = {
        id,
        kind: typeof raw.kind === "string" && raw.kind ? raw.kind : "drawing",
        strokes,
        bbox: { minX: bbox.minX, minY: bbox.minY, maxX: bbox.maxX, maxY: bbox.maxY },
        createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
        vdb: {
          cellSize: this.cellSize,
          paddingCells,
          cells: cellPairs(cells),
          boundary: cellPairs(boundary)
        }
      };
      applyNodeMetadata(node, raw, node.bbox);
      if (Array.isArray(node.lines)) {
        const strokeIds = new Set(strokes.map((stroke) => stroke.id));
        for (const line of node.lines) {
          line.strokeIds = line.strokeIds.filter((id2) => strokeIds.has(id2));
        }
      }
      return node;
    }
    serialize() {
      return JSON.stringify({
        format: DOCUMENT_FORMAT,
        version: DOCUMENT_VERSION,
        canvas: { height: Math.round(this.canvasHeight) },
        wetStrokes: this.wetStrokes,
        nodes: this.nodes
      });
    }
    static fromJSON(raw, options = {}) {
      const document2 = new GraphiteDocument(options);
      if (typeof raw !== "string" || raw.trim() === "") {
        return document2;
      }
      let data;
      try {
        data = JSON.parse(raw);
      } catch (error) {
        return document2;
      }
      if (Array.isArray(data)) {
        for (const rawStroke of data) {
          const stroke = normalizeStroke(rawStroke);
          if (stroke) {
            document2.addWetStroke(stroke);
          }
        }
        return document2;
      }
      if (!data || typeof data !== "object") {
        return document2;
      }
      if (data.canvas && Number.isFinite(data.canvas.height)) {
        document2.canvasHeight = data.canvas.height;
      }
      const wetList = Array.isArray(data.wetStrokes) ? data.wetStrokes : [];
      const nodeList = Array.isArray(data.nodes) ? data.nodes : [];
      for (const rawStroke of wetList) {
        const stroke = normalizeStroke(rawStroke);
        if (stroke) {
          document2.addWetStroke(stroke);
        }
      }
      for (const rawNode of nodeList) {
        const node = document2.normalizeNode(rawNode);
        if (node) {
          document2.addNode(node);
        }
      }
      if (wetList.length === 0 && nodeList.length === 0 && Array.isArray(data.strokes)) {
        for (const rawStroke of data.strokes) {
          const stroke = normalizeStroke(rawStroke);
          if (stroke) {
            document2.addWetStroke(stroke);
          }
        }
      }
      return document2;
    }
  }
  module2.exports = {
    DEFAULT_CELL_SIZE,
    DEFAULT_PADDING_CELLS,
    DEFAULT_SMOOTHING_CELLS,
    DOCUMENT_FORMAT,
    DOCUMENT_VERSION,
    GraphiteDocument
  };
});

// engine/classify.js
var require_classify = __commonJS((exports2, module2) => {
  var {
    bboxCenter,
    bboxHeight,
    bboxWidth,
    pointToBBoxDistanceSq,
    strokeLength
  } = require_geometry();
  var CLASSIFIER_DEFAULTS = {
    ruleMinWidth: 48,
    ruleMaxHeight: 18,
    ruleMaxInclination: 28,
    bracketMinHeight: 44,
    bracketMaxWidth: 44,
    bracketMaxWidthRatio: 0.55,
    bracketMinVerticality: 1.6,
    bracketMinInclination: 50,
    bracketMaxStraightness: 0.93,
    connectorMinLength: 70,
    connectorMinStraightness: 0.8,
    enclosureMinSize: 75,
    enclosureMinThickness: 35,
    enclosureMinLengthFactor: 2,
    bulletMaxSize: 18,
    bulletMinGap: 10,
    bulletMaxGap: 80,
    bulletMinLeftGap: 20,
    bulletMaxVerticalDelta: 26,
    arrowHeadMaxLength: 30,
    arrowHeadMaxDistance: 18,
    arrowHeadMinAngleDelta: 20
  };
  function strokeMetrics(stroke) {
    const bbox = stroke.bbox;
    const width = bboxWidth(bbox);
    const height = bboxHeight(bbox);
    const length = strokeLength(stroke);
    const first = stroke.points[0];
    const last = stroke.points[stroke.points.length - 1];
    const chord = Math.sqrt((last.x - first.x) ** 2 + (last.y - first.y) ** 2);
    const straightness = length > 0 ? chord / length : 0;
    const rawAngle = Math.atan2(last.y - first.y, last.x - first.x) * 180 / Math.PI;
    let inclination = Math.abs(rawAngle);
    if (inclination > 90) {
      inclination = 180 - inclination;
    }
    return {
      width,
      height,
      length,
      chord,
      straightness,
      inclination,
      closed: chord <= Math.max(8, length * 0.12),
      pointCount: stroke.points.length,
      center: bboxCenter(bbox)
    };
  }
  function isEnclosure(metrics, config) {
    const big = Math.max(metrics.width, metrics.height);
    const small = Math.min(metrics.width, metrics.height);
    return metrics.closed && big >= config.enclosureMinSize && small >= config.enclosureMinThickness && metrics.length >= big * config.enclosureMinLengthFactor;
  }
  function isBracket(metrics, config) {
    return metrics.height >= config.bracketMinHeight && metrics.width <= Math.max(config.bracketMaxWidth, metrics.height * config.bracketMaxWidthRatio) && metrics.height / Math.max(metrics.width, 1) >= config.bracketMinVerticality && metrics.inclination >= config.bracketMinInclination && metrics.straightness <= config.bracketMaxStraightness;
  }
  function isRule(metrics, config) {
    return metrics.width >= config.ruleMinWidth && metrics.height <= config.ruleMaxHeight && metrics.inclination <= config.ruleMaxInclination && metrics.length >= config.ruleMinWidth * 0.8;
  }
  function isConnector(metrics, config) {
    return metrics.length >= config.connectorMinLength && metrics.straightness >= config.connectorMinStraightness;
  }
  function isBulletCandidate(stroke, strokes, metrics, config) {
    if (Math.max(metrics.width, metrics.height) > config.bulletMaxSize) {
      return false;
    }
    if (!metrics.closed && metrics.length > config.bulletMaxSize) {
      return false;
    }
    let nearestGap = Infinity;
    let nearestVerticalDelta = Infinity;
    let nearestLeftGap = Infinity;
    for (const other of strokes) {
      if (other.id === stroke.id) {
        continue;
      }
      const verticalDelta = Math.abs(bboxCenter(other.bbox).y - metrics.center.y);
      if (verticalDelta > config.bulletMaxVerticalDelta) {
        continue;
      }
      if (other.bbox.minX >= stroke.bbox.maxX - 2) {
        const gap = other.bbox.minX - stroke.bbox.maxX;
        if (gap < nearestGap) {
          nearestGap = gap;
          nearestVerticalDelta = verticalDelta;
        }
      }
      if (other.bbox.maxX <= stroke.bbox.minX + 2) {
        const gap = stroke.bbox.minX - other.bbox.maxX;
        if (gap < nearestLeftGap) {
          nearestLeftGap = gap;
        }
      }
    }
    return Number.isFinite(nearestGap) && nearestGap >= config.bulletMinGap && nearestGap <= config.bulletMaxGap && nearestVerticalDelta <= config.bulletMaxVerticalDelta && nearestLeftGap >= config.bulletMinLeftGap;
  }
  function classifyWetStrokes(strokes, options = {}) {
    const config = {
      ...CLASSIFIER_DEFAULTS,
      ...options
    };
    const structural = [];
    const remaining = [];
    const metricsById = new Map;
    for (const stroke of strokes) {
      const metrics = strokeMetrics(stroke);
      metricsById.set(stroke.id, metrics);
      if (isEnclosure(metrics, config)) {
        structural.push({ kind: "enclosure", strokes: [stroke], metrics });
      } else if (isBracket(metrics, config)) {
        structural.push({ kind: "bracket", strokes: [stroke], metrics });
      } else if (isRule(metrics, config)) {
        structural.push({ kind: "rule", strokes: [stroke], metrics });
      } else if (isConnector(metrics, config)) {
        structural.push({ kind: "connector", strokes: [stroke], metrics });
      } else {
        remaining.push(stroke);
      }
    }
    const bullets = [];
    const textStrokes = [];
    for (const stroke of remaining) {
      const metrics = metricsById.get(stroke.id);
      if (isBulletCandidate(stroke, remaining, metrics, config)) {
        bullets.push({ kind: "bullet", strokes: [stroke], metrics });
      } else {
        textStrokes.push(stroke);
      }
    }
    const absorbed = new Set;
    for (const item of structural) {
      if (item.kind !== "connector") {
        continue;
      }
      const connector = item.strokes[0];
      const connectorMetrics = item.metrics;
      const first = connector.points[0];
      const last = connector.points[connector.points.length - 1];
      for (const stroke of textStrokes) {
        if (absorbed.has(stroke.id) || item.strokes.length >= 4) {
          continue;
        }
        const metrics = metricsById.get(stroke.id);
        if (metrics.closed || metrics.length > config.arrowHeadMaxLength) {
          continue;
        }
        const distanceToStart = pointToBBoxDistanceSq(first.x, first.y, stroke.bbox);
        const distanceToEnd = pointToBBoxDistanceSq(last.x, last.y, stroke.bbox);
        if (Math.min(distanceToStart, distanceToEnd) > config.arrowHeadMaxDistance * config.arrowHeadMaxDistance) {
          continue;
        }
        const angleDelta = Math.abs(metrics.inclination - connectorMetrics.inclination);
        if (angleDelta < config.arrowHeadMinAngleDelta) {
          continue;
        }
        item.strokes.push(stroke);
        absorbed.add(stroke.id);
      }
    }
    return {
      textStrokes: textStrokes.filter((stroke) => !absorbed.has(stroke.id)),
      structural: structural.concat(bullets)
    };
  }
  module2.exports = {
    CLASSIFIER_DEFAULTS,
    classifyWetStrokes,
    strokeMetrics
  };
});

// engine/binding.js
var require_binding = __commonJS((exports2, module2) => {
  var {
    bboxCenter,
    bboxHeight,
    bboxOverlapX,
    bboxOverlapY,
    bboxWidth,
    pointInBBox,
    pointToBBoxDistanceSq
  } = require_geometry();
  var BINDING_DEFAULTS = {
    ruleSearchMargin: 40,
    ruleMinOverlapRatio: 0.2,
    underlineMaxDistance: 36,
    bracketSearchDistance: 150,
    bracketVerticalMargin: 12,
    bracketMinOverlapRatio: 0.15,
    connectorEndpointRadius: 40,
    bulletSearchDistance: 70,
    bulletMaxVerticalDelta: 30
  };
  function isContentNode(node) {
    return Boolean(node) && (!node.kind || node.kind === "text" || node.kind === "drawing");
  }
  function nodesFromOwners(document2, owners) {
    const nodes = [];
    for (const ownerId of owners) {
      const node = document2.getNode(ownerId);
      if (node && isContentNode(node)) {
        nodes.push(node);
      }
    }
    return nodes;
  }
  function nodesInBBox(document2, bbox, margin = 0) {
    return nodesFromOwners(document2, document2.grid.queryOwnersInBBox(bbox, margin));
  }
  function nearestNodeAtPoint(document2, x, y, radius) {
    const owners = document2.grid.queryNearPoint(x, y, radius);
    let best = null;
    let bestDistance = Infinity;
    for (const node of nodesFromOwners(document2, owners)) {
      const distance = pointToBBoxDistanceSq(x, y, node.bbox);
      if (distance < bestDistance) {
        best = node;
        bestDistance = distance;
      }
    }
    return best;
  }
  function nodeVdbBounds(node) {
    if (node.vdb && Array.isArray(node.vdb.boundary) && node.vdb.boundary.length > 0) {
      const cellSize = Number.isFinite(node.vdb.cellSize) ? node.vdb.cellSize : 32;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const pair of node.vdb.boundary) {
        if (!Array.isArray(pair) || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) {
          continue;
        }
        const x = pair[0] * cellSize;
        const y = pair[1] * cellSize;
        if (x < minX)
          minX = x;
        if (y < minY)
          minY = y;
        if (x + cellSize > maxX)
          maxX = x + cellSize;
        if (y + cellSize > maxY)
          maxY = y + cellSize;
      }
      if (Number.isFinite(minX)) {
        return { minX, minY, maxX, maxY };
      }
    }
    return node.bbox;
  }
  function bindRule(item, context) {
    const config = { ...BINDING_DEFAULTS, ...context.options || {} };
    const bbox = item.strokes[0].bbox;
    const y = item.metrics ? item.metrics.center.y : bboxCenter(bbox).y;
    const candidates = nodesInBBox(context.document, bbox, config.ruleSearchMargin);
    let best = null;
    let bestScore = -Infinity;
    for (const node of candidates) {
      const regions = Array.isArray(node.lines) && node.lines.length > 0 ? node.lines : [{ id: null, bbox: node.bbox }];
      for (const region of regions) {
        const regionBBox = region.bbox || node.bbox;
        const minWidth = Math.min(bboxWidth(bbox), bboxWidth(regionBBox));
        if (minWidth <= 0) {
          continue;
        }
        const overlapRatio = bboxOverlapX(bbox, regionBBox) / minWidth;
        if (overlapRatio < config.ruleMinOverlapRatio) {
          continue;
        }
        const height = Math.max(1, bboxHeight(regionBBox));
        let kind = null;
        if (y > regionBBox.minY + height * 0.25 && y < regionBBox.maxY - height * 0.1) {
          kind = "strikethrough";
        } else if (y >= regionBBox.maxY - 2 && y <= regionBBox.maxY + config.underlineMaxDistance) {
          kind = "underline";
        }
        if (!kind) {
          continue;
        }
        const targetY = kind === "underline" ? regionBBox.maxY : bboxCenter(regionBBox).y;
        const verticalDistance = Math.abs(y - targetY);
        const score = overlapRatio * 2 - verticalDistance / 60;
        if (score > bestScore) {
          best = { node, lineId: region.id || null, kind };
          bestScore = score;
        }
      }
    }
    if (best) {
      return {
        kind: best.kind,
        meta: {
          targetNodeId: best.node.id,
          targetLineId: best.lineId
        }
      };
    }
    return bindConnector(item, context);
  }
  function bindBracket(item, context) {
    const config = { ...BINDING_DEFAULTS, ...context.options || {} };
    const bbox = item.strokes[0].bbox;
    const strips = [
      {
        side: "left",
        box: {
          minX: bbox.minX - config.bracketSearchDistance,
          maxX: bbox.minX - 2,
          minY: bbox.minY - config.bracketVerticalMargin,
          maxY: bbox.maxY + config.bracketVerticalMargin
        }
      },
      {
        side: "right",
        box: {
          minX: bbox.maxX + 2,
          maxX: bbox.maxX + config.bracketSearchDistance,
          minY: bbox.minY - config.bracketVerticalMargin,
          maxY: bbox.maxY + config.bracketVerticalMargin
        }
      }
    ];
    let chosen = null;
    for (const strip of strips) {
      const nodes = nodesInBBox(context.document, strip.box, 0).filter((node) => {
        const minHeight = Math.min(bboxHeight(node.bbox), bboxHeight(bbox));
        if (minHeight <= 0) {
          return false;
        }
        return bboxOverlapY(node.bbox, bbox) / minHeight >= config.bracketMinOverlapRatio;
      });
      if (nodes.length === 0) {
        continue;
      }
      const score = nodes.length + nodes.reduce((sum, node) => {
        return sum + Math.min(bboxOverlapY(node.bbox, bbox), bboxHeight(bbox));
      }, 0) / 1000;
      if (!chosen || score > chosen.score) {
        chosen = { side: strip.side, nodes, score };
      }
    }
    if (!chosen) {
      return { kind: "bracket", meta: { groupedNodeIds: [], alignment: null } };
    }
    const grouped = chosen.nodes.slice().sort((a, b) => a.bbox.minY - b.bbox.minY || a.bbox.minX - b.bbox.minX);
    let top = Infinity;
    let bottom = -Infinity;
    for (const node of grouped) {
      const bounds = nodeVdbBounds(node);
      if (bounds.minY < top)
        top = bounds.minY;
      if (bounds.maxY > bottom)
        bottom = bounds.maxY;
    }
    return {
      kind: "bracket",
      meta: {
        groupedNodeIds: grouped.map((node) => node.id),
        alignment: grouped.length > 0 ? { top, bottom, side: chosen.side } : null
      }
    };
  }
  function bindConnector(item, context) {
    const config = { ...BINDING_DEFAULTS, ...context.options || {} };
    const stroke = item.strokes[0];
    const first = stroke.points[0];
    const last = stroke.points[stroke.points.length - 1];
    const from = nearestNodeAtPoint(context.document, first.x, first.y, config.connectorEndpointRadius);
    const to = nearestNodeAtPoint(context.document, last.x, last.y, config.connectorEndpointRadius);
    return {
      kind: "connector",
      meta: {
        fromNodeId: from ? from.id : null,
        toNodeId: to ? to.id : null
      }
    };
  }
  function bindBullet(item, context) {
    const config = { ...BINDING_DEFAULTS, ...context.options || {} };
    const stroke = item.strokes[0];
    const center = bboxCenter(stroke.bbox);
    const candidates = nodesInBBox(context.document, stroke.bbox, config.bulletSearchDistance);
    let best = null;
    let bestScore = Infinity;
    for (const node of candidates) {
      if (node.bbox.minX <= stroke.bbox.maxX + 2) {
        continue;
      }
      const verticalDelta = Math.abs(bboxCenter(node.bbox).y - center.y);
      if (verticalDelta > config.bulletMaxVerticalDelta) {
        continue;
      }
      const gap = node.bbox.minX - stroke.bbox.maxX;
      if (gap > config.bulletSearchDistance) {
        continue;
      }
      const score = verticalDelta + gap * 0.2;
      if (score < bestScore) {
        best = node;
        bestScore = score;
      }
    }
    if (!best) {
      return null;
    }
    return {
      kind: "bullet",
      meta: { targetNodeId: best.id }
    };
  }
  function bindEnclosure(item, context) {
    const bbox = item.strokes[0].bbox;
    const candidates = nodesInBBox(context.document, bbox, 0);
    const enclosed = [];
    for (const node of candidates) {
      const center = bboxCenter(node.bbox);
      if (!pointInBBox(center.x, center.y, bbox)) {
        continue;
      }
      const overlapArea = bboxOverlapX(node.bbox, bbox) * bboxOverlapY(node.bbox, bbox);
      const nodeArea = Math.max(1, bboxWidth(node.bbox) * bboxHeight(node.bbox));
      if (overlapArea / nodeArea < 0.5) {
        continue;
      }
      enclosed.push(node);
    }
    enclosed.sort((a, b) => a.bbox.minY - b.bbox.minY || a.bbox.minX - b.bbox.minX);
    return {
      kind: "enclosure",
      meta: { enclosedNodeIds: enclosed.map((node) => node.id) }
    };
  }
  function bindStructuralItem(item, context) {
    switch (item.kind) {
      case "rule":
        return bindRule(item, context);
      case "bracket":
        return bindBracket(item, context);
      case "connector":
        return bindConnector(item, context);
      case "bullet":
        return bindBullet(item, context);
      case "enclosure":
        return bindEnclosure(item, context);
      default:
        return { kind: item.kind, meta: {} };
    }
  }
  module2.exports = {
    BINDING_DEFAULTS,
    bindBracket,
    bindBullet,
    bindConnector,
    bindEnclosure,
    bindRule,
    bindStructuralItem,
    isContentNode,
    nodeVdbBounds
  };
});

// engine/pipeline.js
var require_pipeline = __commonJS((exports2, module2) => {
  var { clusterStrokes, summarizeCluster } = require_clustering();
  var { classifyWetStrokes } = require_classify();
  var { bindStructuralItem } = require_binding();
  var EMPTY_RECORD = { nodes: [], strokes: [] };

  class CompilePipeline {
    constructor(options = {}) {
      this.document = options.document;
      this.options = options.options || options;
      this.paddingCells = Number.isFinite(this.options.paddingCells) ? Math.max(0, Math.round(this.options.paddingCells)) : 0;
      this.structuralModifiersEnabled = this.options.structuralModifiers === true;
      this.classifierOptions = this.options.classifier || {};
      this.bindingOptions = this.options.binding || {};
      this.clusterOptions = {
        xRadiusFast: this.options.clusterXRadiusFast,
        xRadiusSlow: this.options.clusterXRadiusSlow,
        yRadius: this.options.clusterYRadius,
        fastTimeGapMs: this.options.fastTimeGapMs
      };
      this.lineOptions = {
        lineTolerancePx: this.options.lineTolerancePx
      };
    }
    run() {
      const wetStrokes = this.document.getWetStrokes();
      if (wetStrokes.length === 0) {
        return null;
      }
      const classified = this.structuralModifiersEnabled ? classifyWetStrokes(wetStrokes, this.classifierOptions) : { textStrokes: wetStrokes, structural: [] };
      const clusters = classified.textStrokes.length > 0 ? clusterStrokes(classified.textStrokes, {
        ...this.clusterOptions,
        grid: this.document.grid
      }) : [];
      const textDescriptors = clusters.map((strokes) => {
        const summary = summarizeCluster(strokes, this.lineOptions);
        return {
          strokes,
          kind: "text",
          meta: {
            lines: summary.lines,
            angle: summary.angle,
            baseline: summary.baseline
          }
        };
      });
      const textRecord = textDescriptors.length > 0 ? this.document.createBakeRecord(textDescriptors, {
        paddingCells: this.paddingCells
      }) : EMPTY_RECORD;
      if (textRecord.nodes.length > 0) {
        this.document.applyBake(textRecord);
      }
      this.document.mergeContentNodesByFieldOverlap({
        lineTolerancePx: this.options.lineTolerancePx
      });
      const structuralDescriptors = [];
      for (const item of classified.structural) {
        const bound = bindStructuralItem(item, {
          document: this.document,
          options: this.bindingOptions
        });
        if (!bound) {
          const summary = summarizeCluster(item.strokes, this.lineOptions);
          structuralDescriptors.push({
            strokes: item.strokes,
            kind: "text",
            meta: {
              lines: summary.lines,
              angle: summary.angle,
              baseline: summary.baseline
            }
          });
          continue;
        }
        structuralDescriptors.push({
          strokes: item.strokes,
          kind: bound.kind,
          meta: bound.meta
        });
      }
      const structuralRecord = structuralDescriptors.length > 0 ? this.document.createBakeRecord(structuralDescriptors, {
        paddingCells: this.paddingCells
      }) : EMPTY_RECORD;
      if (structuralRecord.nodes.length > 0) {
        this.document.applyBake(structuralRecord);
      }
      const nodes = textRecord.nodes.concat(structuralRecord.nodes);
      if (nodes.length === 0) {
        return null;
      }
      return {
        nodes,
        strokes: textRecord.strokes.concat(structuralRecord.strokes)
      };
    }
  }
  module2.exports = { CompilePipeline };
});

// engine/history.js
var require_history = __commonJS((exports2, module2) => {
  class HistoryStack {
    constructor(limit = 200) {
      this.limit = limit;
      this.entries = [];
      this.index = 0;
    }
    record(entry) {
      if (!entry) {
        return;
      }
      this.entries.length = this.index;
      this.entries.push(entry);
      if (this.entries.length > this.limit) {
        this.entries.shift();
      }
      this.index = this.entries.length;
    }
    undo() {
      if (this.index === 0) {
        return null;
      }
      this.index -= 1;
      return this.entries[this.index];
    }
    redo() {
      if (this.index >= this.entries.length) {
        return null;
      }
      const entry = this.entries[this.index];
      this.index += 1;
      return entry;
    }
    clear() {
      this.entries.length = 0;
      this.index = 0;
    }
    canUndo() {
      return this.index > 0;
    }
    canRedo() {
      return this.index < this.entries.length;
    }
    get undoCount() {
      return this.index;
    }
    get redoCount() {
      return this.entries.length - this.index;
    }
  }
  module2.exports = { HistoryStack };
});

// engine/index.js
var require_engine = __commonJS((exports2, module2) => {
  var { GraphiteDocument } = require_document();
  var { CompilePipeline } = require_pipeline();
  var { HistoryStack } = require_history();
  var ENGINE_DEFAULTS = {
    cellSize: 32,
    clusterXRadiusFast: 40,
    clusterXRadiusSlow: 24,
    clusterYRadius: 16,
    fastTimeGapMs: 400,
    lineTolerancePx: 14,
    paddingCells: 0,
    smoothingCells: 2,
    structuralModifiers: false,
    historyLimit: 200
  };
  function pickNumber(value, fallback) {
    return Number.isFinite(value) ? value : fallback;
  }

  class GraphiteEngine {
    constructor(options = {}) {
      this.options = {
        ...ENGINE_DEFAULTS,
        ...options,
        cellSize: pickNumber(options.cellSize, ENGINE_DEFAULTS.cellSize),
        clusterXRadiusFast: pickNumber(options.clusterXRadiusFast, ENGINE_DEFAULTS.clusterXRadiusFast),
        clusterXRadiusSlow: pickNumber(options.clusterXRadiusSlow, ENGINE_DEFAULTS.clusterXRadiusSlow),
        clusterYRadius: pickNumber(options.clusterYRadius, ENGINE_DEFAULTS.clusterYRadius),
        fastTimeGapMs: pickNumber(options.fastTimeGapMs, ENGINE_DEFAULTS.fastTimeGapMs),
        lineTolerancePx: pickNumber(options.lineTolerancePx, ENGINE_DEFAULTS.lineTolerancePx),
        paddingCells: Math.max(0, pickNumber(options.paddingCells, ENGINE_DEFAULTS.paddingCells)),
        smoothingCells: Math.max(0, pickNumber(options.smoothingCells, ENGINE_DEFAULTS.smoothingCells)),
        historyLimit: pickNumber(options.historyLimit, ENGINE_DEFAULTS.historyLimit),
        structuralModifiers: typeof options.structuralModifiers === "boolean" ? options.structuralModifiers : ENGINE_DEFAULTS.structuralModifiers,
        classifier: options.classifier && typeof options.classifier === "object" ? options.classifier : {},
        binding: options.binding && typeof options.binding === "object" ? options.binding : {}
      };
      this.history = new HistoryStack(this.options.historyLimit);
      this.document = new GraphiteDocument({
        cellSize: this.options.cellSize,
        paddingCells: this.options.paddingCells,
        smoothingCells: this.options.smoothingCells
      });
      this.pipeline = this.createPipeline();
    }
    createPipeline() {
      return new CompilePipeline({
        document: this.document,
        options: this.options
      });
    }
    configure(options = {}) {
      if (Number.isFinite(options.cellSize)) {
        this.options.cellSize = options.cellSize;
      }
      if (Number.isFinite(options.paddingCells)) {
        this.options.paddingCells = Math.max(0, options.paddingCells);
      }
      if (Number.isFinite(options.smoothingCells)) {
        this.options.smoothingCells = Math.max(0, options.smoothingCells);
      }
      const changed = this.document.configure({
        cellSize: this.options.cellSize,
        paddingCells: this.options.paddingCells,
        smoothingCells: this.options.smoothingCells
      });
      this.pipeline = this.createPipeline();
      return changed;
    }
    load(raw) {
      this.document = GraphiteDocument.fromJSON(raw, {
        cellSize: this.options.cellSize,
        paddingCells: this.options.paddingCells,
        smoothingCells: this.options.smoothingCells
      });
      this.document.rebuildIndexesAndGrid();
      this.document.mergeContentNodesByFieldOverlap({
        lineTolerancePx: this.options.lineTolerancePx
      });
      this.pipeline = this.createPipeline();
      this.history.clear();
      return {
        canvasHeight: this.document.canvasHeight,
        wetStrokes: this.document.wetStrokes.length,
        nodes: this.document.nodes.length
      };
    }
    addStroke(rawPoints, meta = {}) {
      const stroke = this.document.createStroke(rawPoints, meta);
      if (!stroke) {
        return null;
      }
      const before = this.document.captureState();
      this.document.addWetStroke(stroke);
      this.history.record({
        label: "stroke",
        before,
        after: this.document.captureState()
      });
      return stroke;
    }
    compileWetStrokes() {
      const before = this.document.captureState();
      const record = this.pipeline.run();
      if (!record) {
        this.document.restoreState(before);
        return null;
      }
      this.history.record({
        label: "compile",
        before,
        after: this.document.captureState()
      });
      return record;
    }
    undo() {
      const entry = this.history.undo();
      if (!entry) {
        return null;
      }
      this.document.restoreState(entry.before);
      return entry.label;
    }
    redo() {
      const entry = this.history.redo();
      if (!entry) {
        return null;
      }
      this.document.restoreState(entry.after);
      return entry.label;
    }
    canUndo() {
      return this.history.canUndo();
    }
    canRedo() {
      return this.history.canRedo();
    }
    getWetStrokes() {
      return this.document.getWetStrokes();
    }
    getNodes() {
      return this.document.getNodes();
    }
    getContentStrokes() {
      return this.document.getContentStrokes();
    }
    queryNearPoint(x, y, radius) {
      return this.document.grid.queryNearPoint(x, y, radius);
    }
    isAreaFree(bbox, margin = 0) {
      return this.document.grid.isFree(bbox, margin);
    }
    setCanvasHeight(height) {
      this.document.setCanvasHeight(height);
    }
    serialize(canvasHeight) {
      if (Number.isFinite(canvasHeight)) {
        this.document.setCanvasHeight(canvasHeight);
      }
      return this.document.serialize();
    }
  }
  module2.exports = { ENGINE_DEFAULTS, GraphiteEngine };
});

// src/legacy-settings.js
var require_legacy_settings = __commonJS((exports2, module2) => {
  var { PluginSettingTab, Setting } = require("obsidian");
  var { ENGINE_DEFAULTS } = require_engine();
  var DEFAULT_DEBUG_SETTINGS = {
    cellSize: ENGINE_DEFAULTS.cellSize,
    paddingCells: ENGINE_DEFAULTS.paddingCells,
    smoothingCells: ENGINE_DEFAULTS.smoothingCells
  };

  class GraphiteDebugSettingsTab extends PluginSettingTab {
    constructor(app, plugin) {
      super(app, plugin);
      this.plugin = plugin;
    }
    display() {
      const { containerEl } = this;
      containerEl.empty();
      containerEl.createEl("h2", { text: "Graphite: отладка VDB" });
      containerEl.createEl("p", {
        text: "Настройки применяются ко всем открытым листам Graphite."
      });
      new Setting(containerEl).setName("Разрешение VDB").setDesc("Размер вокселя в пикселях. Чем больше значение, тем ниже разрешение.").addSlider((slider) => {
        slider.setLimits(8, 96, 8).setValue(this.plugin.debugSettings.cellSize).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ cellSize: value });
        });
      });
      new Setting(containerEl).setName("Паддинг VDB (воксели)").setDesc("Отступ дебажной VDB-границы от штрихов в целых вокселях.").addSlider((slider) => {
        slider.setLimits(0, 8, 1).setValue(this.plugin.debugSettings.paddingCells).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ paddingCells: value });
        });
      });
      new Setting(containerEl).setName("Сглаживание VDB (воксели)").setDesc("Морфологическое закрытие: заполняет щели и делает блоки монолитнее.").addSlider((slider) => {
        slider.setLimits(0, 4, 1).setValue(this.plugin.debugSettings.smoothingCells).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ smoothingCells: value });
        });
      });
      new Setting(containerEl).setName("Сбросить настройки").setDesc(`Вернуть разрешение ${DEFAULT_DEBUG_SETTINGS.cellSize}px, паддинг ${DEFAULT_DEBUG_SETTINGS.paddingCells} вокс. и сглаживание ${DEFAULT_DEBUG_SETTINGS.smoothingCells} вокс.`).addButton((button) => {
        button.setButtonText("Сбросить").onClick(() => {
          this.plugin.setDebugSettings({ ...DEFAULT_DEBUG_SETTINGS });
          this.display();
        });
      });
    }
  }
  module2.exports = {
    DEFAULT_DEBUG_SETTINGS,
    GraphiteDebugSettingsTab
  };
});

// src/main.js
var { Plugin, TextFileView, Notice } = require("obsidian");
var { GraphiteEngine } = require_engine();
var { bboxCenter, mergeCellRuns, pairsToCellSet } = require_geometry();
var { DEFAULT_DEBUG_SETTINGS, GraphiteDebugSettingsTab } = require_legacy_settings();
var VIEW_TYPE = "graphite-canvas";
var EXTENSIONS = ["gph", "graphite"];
var SVG_NS = "http://www.w3.org/2000/svg";
var SAVE_DELAY_MS = 1e4;
var TIMER_RADIUS = 20;
var TIMER_CIRCUMFERENCE = 2 * Math.PI * TIMER_RADIUS;
var MIN_SURFACE_HEIGHT = 2400;
var NODE_COLORS = ["#5b8def", "#e07a5f", "#3aa675", "#9b7ede", "#d9a441", "#4aa3c2"];
function createSvgElement(tag, attributes) {
  const element = document.createElementNS(SVG_NS, tag);
  if (attributes) {
    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, String(value));
    }
  }
  return element;
}
function emptyElement(element) {
  while (element && element.firstChild) {
    element.removeChild(element.firstChild);
  }
}

class GraphiteView extends TextFileView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    const settings = plugin && plugin.debugSettings ? plugin.debugSettings : {};
    this.engine = new GraphiteEngine({
      cellSize: settings.cellSize,
      paddingCells: settings.paddingCells,
      smoothingCells: settings.smoothingCells
    });
    this.ready = false;
    this.drawing = false;
    this.activePoints = null;
    this.activePath = null;
    this.activePointerId = null;
    this.surfaceHeight = MIN_SURFACE_HEIGHT;
    this.pendingCanvasHeight = 0;
    this.lastSerializedData = null;
    this.dirty = false;
    this.timerFrame = null;
    this.saveTimeout = null;
    this.hideTimeout = null;
    this.timerDeadline = 0;
    this.timerDone = false;
  }
  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return this.file ? this.file.basename : "Graphite";
  }
  getIcon() {
    return "pencil";
  }
  async onOpen() {
    this.contentEl.empty();
    this.contentEl.classList.add("graphite-view-content");
    this.scrollEl = this.contentEl.createDiv({ cls: "graphite-scroll" });
    this.surfaceEl = this.scrollEl.createDiv({ cls: "graphite-surface" });
    this.svg = createSvgElement("svg", { class: "graphite-svg" });
    this.debugGroup = createSvgElement("g", { class: "graphite-debug-group" });
    this.nodeGroup = createSvgElement("g", { class: "graphite-node-group" });
    this.wetGroup = createSvgElement("g", { class: "graphite-wet-group" });
    this.activeGroup = createSvgElement("g", { class: "graphite-active-group" });
    this.svg.appendChild(this.debugGroup);
    this.svg.appendChild(this.nodeGroup);
    this.svg.appendChild(this.wetGroup);
    this.svg.appendChild(this.activeGroup);
    this.surfaceEl.appendChild(this.svg);
    this.hintEl = this.contentEl.createDiv({ cls: "graphite-hint" });
    this.hintEl.createDiv({ cls: "graphite-hint-title", text: "РҐРѕР»СЃС‚ Graphite" });
    this.hintEl.createDiv({
      cls: "graphite-hint-text",
      text: "Р РёСЃСѓР№С‚Рµ РјС‹С€СЊСЋ РёР»Рё РїРµСЂРѕРј. Р§РµСЂРµР· 10 СЃРµРєСѓРЅРґ РїРѕСЃР»Рµ РѕС‚РїСѓСЃРєР°РЅРёСЏ С€С‚СЂРёС…Рё РєРѕРјРїРёР»РёСЂСѓСЋС‚СЃСЏ РІ СѓР·Р»С‹ Рё РїРѕР»СѓС‡Р°СЋС‚ VDB-РіСЂР°РЅРёС†Сѓ."
    });
    this.buildTimer();
    this.setSurfaceHeight(Math.max(MIN_SURFACE_HEIGHT, Math.round(window.innerHeight * 2.5)));
    this.registerDomEvent(this.scrollEl, "scroll", () => this.maybeGrow());
    this.registerDomEvent(this.svg, "pointerdown", (event) => this.onPointerDown(event));
    this.registerDomEvent(this.svg, "pointermove", (event) => this.onPointerMove(event));
    this.registerDomEvent(this.svg, "pointerup", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "pointercancel", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "lostpointercapture", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "dragstart", (event) => event.preventDefault());
    this.registerDomEvent(window, "keydown", (event) => this.onKeyDown(event));
    this.ready = true;
    this.applyLoadedDocument();
  }
  async onClose() {
    this.cancelTimer();
    await this.saveNow();
    this.ready = false;
  }
  buildTimer() {
    this.timerEl = this.contentEl.createDiv({ cls: "graphite-timer is-hidden" });
    this.timerEl.setAttribute("aria-live", "polite");
    this.timerEl.setAttribute("title", "РљРѕРјРїРёР»СЏС†РёСЏ С‡РµСЂРµР· 10 СЃРµРєСѓРЅРґ РїРѕСЃР»Рµ РїРѕСЃР»РµРґРЅРµРіРѕ С€С‚СЂРёС…Р°");
    const timerSvg = createSvgElement("svg", { viewBox: "0 0 48 48" });
    this.timerBg = createSvgElement("circle", {
      class: "graphite-timer-bg",
      cx: 24,
      cy: 24,
      r: TIMER_RADIUS
    });
    this.timerRing = createSvgElement("circle", {
      class: "graphite-timer-ring",
      cx: 24,
      cy: 24,
      r: TIMER_RADIUS
    });
    this.timerRing.style.strokeDasharray = String(TIMER_CIRCUMFERENCE);
    this.timerRing.style.strokeDashoffset = "0";
    timerSvg.appendChild(this.timerBg);
    timerSvg.appendChild(this.timerRing);
    this.timerEl.appendChild(timerSvg);
    this.timerText = this.timerEl.createSpan({ cls: "graphite-timer-text", text: "10" });
  }
  setSurfaceHeight(height) {
    this.surfaceHeight = Math.max(MIN_SURFACE_HEIGHT, Math.round(height));
    this.surfaceEl.style.height = `${this.surfaceHeight}px`;
  }
  maybeGrow() {
    if (!this.scrollEl) {
      return;
    }
    if (this.scrollEl.scrollTop + this.scrollEl.clientHeight > this.surfaceHeight - 600) {
      this.setSurfaceHeight(this.surfaceHeight + Math.max(1200, this.scrollEl.clientHeight));
    }
  }
  ensureHeightFor(y) {
    if (y > this.surfaceHeight - 600) {
      this.setSurfaceHeight(y + 1400);
    }
  }
  adjustHeightToContent() {
    let maxY = 0;
    for (const stroke of this.engine.getContentStrokes()) {
      for (const point of stroke.points) {
        if (point.y > maxY) {
          maxY = point.y;
        }
      }
    }
    for (const node of this.engine.getNodes()) {
      if (node.bbox && node.bbox.maxY > maxY) {
        maxY = node.bbox.maxY;
      }
    }
    if (maxY + 800 > this.surfaceHeight) {
      this.setSurfaceHeight(maxY + 1400);
    }
  }
  getPoint(event) {
    const rect = this.svg.getBoundingClientRect();
    let pressure = Number(event.pressure);
    if (!Number.isFinite(pressure) || pressure <= 0) {
      pressure = 0.5;
    }
    return {
      x: Math.round((event.clientX - rect.left) * 10) / 10,
      y: Math.round((event.clientY - rect.top) * 10) / 10,
      pressure: Math.min(1, Math.max(0, pressure)),
      t: Math.round(event.timeStamp)
    };
  }
  pathData(points) {
    if (!points || points.length === 0) {
      return "";
    }
    let data = `M ${points[0].x} ${points[0].y}`;
    for (let i = 1;i < points.length; i += 1) {
      data += ` L ${points[i].x} ${points[i].y}`;
    }
    if (points.length === 1) {
      data += ` L ${points[0].x + 0.01} ${points[0].y}`;
    }
    return data;
  }
  createStrokePath(stroke) {
    const path = createSvgElement("path", { class: "graphite-stroke" });
    path.setAttribute("d", this.pathData(stroke.points));
    return path;
  }
  createActivePath(points) {
    const path = createSvgElement("path", { class: "graphite-stroke graphite-stroke-active" });
    path.setAttribute("d", this.pathData(points));
    return path;
  }
  colorForNode(id) {
    let hash = 0;
    for (let i = 0;i < id.length; i += 1) {
      hash = hash * 31 + id.charCodeAt(i) >>> 0;
    }
    return NODE_COLORS[hash % NODE_COLORS.length];
  }
  renderBindings(node, nodeMap, debugLayer, color) {
    const targetIds = new Set;
    if (typeof node.targetNodeId === "string")
      targetIds.add(node.targetNodeId);
    for (const id of node.groupedNodeIds || [])
      targetIds.add(id);
    for (const id of node.enclosedNodeIds || [])
      targetIds.add(id);
    if (typeof node.fromNodeId === "string")
      targetIds.add(node.fromNodeId);
    if (typeof node.toNodeId === "string")
      targetIds.add(node.toNodeId);
    if (node.kind === "connector" && node.fromNodeId && node.toNodeId) {
      const from = nodeMap.get(node.fromNodeId);
      const to = nodeMap.get(node.toNodeId);
      if (from && to) {
        const a = bboxCenter(from.bbox);
        const b = bboxCenter(to.bbox);
        debugLayer.appendChild(createSvgElement("line", {
          class: "graphite-binding",
          x1: a.x,
          y1: a.y,
          x2: b.x,
          y2: b.y,
          stroke: color
        }));
      }
    }
    if (targetIds.size > 0) {
      const source = bboxCenter(node.bbox || { minX: 0, minY: 0, maxX: 0, maxY: 0 });
      for (const id of targetIds) {
        if (node.kind === "connector" && id === node.fromNodeId) {
          continue;
        }
        if (node.kind === "connector" && id === node.toNodeId) {
          continue;
        }
        const target = nodeMap.get(id);
        if (!target) {
          continue;
        }
        const targetCenter = bboxCenter(target.bbox);
        debugLayer.appendChild(createSvgElement("line", {
          class: "graphite-binding",
          x1: source.x,
          y1: source.y,
          x2: targetCenter.x,
          y2: targetCenter.y,
          stroke: color
        }));
      }
    }
    if (node.alignment && Number.isFinite(node.alignment.top) && Number.isFinite(node.alignment.bottom)) {
      const x1 = node.bbox.minX - 12;
      const x2 = node.bbox.maxX + 12;
      for (const y of [node.alignment.top, node.alignment.bottom]) {
        debugLayer.appendChild(createSvgElement("line", {
          class: "graphite-binding",
          x1,
          y1: y,
          x2,
          y2: y,
          stroke: color
        }));
      }
    }
  }
  renderNode(node, nodeMap) {
    const color = this.colorForNode(node.id);
    const debugLayer = createSvgElement("g", { class: "graphite-node-debug" });
    if (node.vdb && Array.isArray(node.vdb.cells)) {
      const cellSize = node.vdb.cellSize || 32;
      for (const run of mergeCellRuns(pairsToCellSet(node.vdb.cells))) {
        debugLayer.appendChild(createSvgElement("rect", {
          class: "graphite-vdb-occupied",
          x: run.start * cellSize,
          y: run.cy * cellSize,
          width: (run.end - run.start + 1) * cellSize,
          height: cellSize,
          fill: color,
          "fill-opacity": "0.06"
        }));
      }
    }
    if (node.vdb && Array.isArray(node.vdb.boundary)) {
      const cellSize = node.vdb.cellSize || 32;
      for (const run of mergeCellRuns(pairsToCellSet(node.vdb.boundary))) {
        debugLayer.appendChild(createSvgElement("rect", {
          class: "graphite-vdb-cell",
          x: run.start * cellSize,
          y: run.cy * cellSize,
          width: (run.end - run.start + 1) * cellSize,
          height: cellSize,
          fill: color,
          "fill-opacity": "0.12",
          stroke: color,
          "stroke-opacity": "0.85",
          "stroke-width": "1"
        }));
      }
    }
    this.renderBindings(node, nodeMap, debugLayer, color);
    this.debugGroup.appendChild(debugLayer);
    const nodeLayer = createSvgElement("g", { class: "graphite-node" });
    for (const stroke of node.strokes || []) {
      nodeLayer.appendChild(this.createStrokePath(stroke));
    }
    this.nodeGroup.appendChild(nodeLayer);
  }
  renderAll() {
    if (!this.ready) {
      return;
    }
    emptyElement(this.debugGroup);
    emptyElement(this.nodeGroup);
    emptyElement(this.wetGroup);
    emptyElement(this.activeGroup);
    const nodes = this.engine.getNodes();
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    for (const node of nodes) {
      this.renderNode(node, nodeMap);
    }
    for (const stroke of this.engine.getWetStrokes()) {
      this.wetGroup.appendChild(this.createStrokePath(stroke));
    }
    this.updateHint();
  }
  updateHint() {
    if (!this.hintEl) {
      return;
    }
    const hasContent = this.engine.getWetStrokes().length > 0 || this.engine.getNodes().length > 0;
    this.hintEl.classList.toggle("is-hidden", hasContent || this.drawing);
  }
  onPointerDown(event) {
    if (!this.ready || this.drawing) {
      return;
    }
    if (!event.isPrimary || event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.drawing = true;
    this.activePointerId = event.pointerId;
    this.cancelTimer();
    if (this.hintEl) {
      this.hintEl.classList.add("is-hidden");
    }
    this.svg.classList.add("is-drawing");
    const point = this.getPoint(event);
    this.ensureHeightFor(point.y);
    this.activePoints = [point];
    this.activePath = this.createActivePath(this.activePoints);
    this.activeGroup.appendChild(this.activePath);
    try {
      this.svg.setPointerCapture(event.pointerId);
    } catch (error) {
      console.error("Graphite Files: pointer capture failed", error);
    }
  }
  onPointerMove(event) {
    if (!this.drawing || event.pointerId !== this.activePointerId) {
      return;
    }
    event.preventDefault();
    this.autoScrollDuringDraw(event);
    const point = this.getPoint(event);
    const last = this.activePoints[this.activePoints.length - 1];
    if (Math.abs(point.x - last.x) < 0.5 && Math.abs(point.y - last.y) < 0.5) {
      return;
    }
    this.activePoints.push(point);
    this.activePath.setAttribute("d", this.pathData(this.activePoints));
    this.ensureHeightFor(point.y);
  }
  onPointerEnd(event) {
    if (!this.drawing || event.pointerId !== this.activePointerId) {
      return;
    }
    this.finishStroke();
  }
  autoScrollDuringDraw(event) {
    if (!this.scrollEl) {
      return;
    }
    const rect = this.scrollEl.getBoundingClientRect();
    const edge = 56;
    let delta = 0;
    if (event.clientY > rect.bottom - edge) {
      delta = 18;
    } else if (event.clientY < rect.top + edge) {
      delta = -18;
    }
    if (delta === 0) {
      return;
    }
    const previous = this.scrollEl.scrollTop;
    this.scrollEl.scrollTop = previous + delta;
    if (this.scrollEl.scrollTop !== previous) {
      this.maybeGrow();
    }
  }
  finishStroke() {
    const points = this.activePoints;
    const path = this.activePath;
    const pointerId = this.activePointerId;
    this.drawing = false;
    this.activePoints = null;
    this.activePath = null;
    this.activePointerId = null;
    this.svg.classList.remove("is-drawing");
    if (path && path.parentNode) {
      path.parentNode.removeChild(path);
    }
    if (pointerId !== null && this.svg.hasPointerCapture(pointerId)) {
      this.svg.releasePointerCapture(pointerId);
    }
    if (points && points.length > 0) {
      if (points.length === 1) {
        points.push({ ...points[0], x: points[0].x + 0.01, t: points[0].t + 1 });
      }
      const stroke = this.engine.addStroke(points);
      if (stroke) {
        this.wetGroup.appendChild(this.createStrokePath(stroke));
        this.dirty = true;
      }
    }
    this.updateHint();
    this.startTimer();
  }
  onKeyDown(event) {
    if (this.app.workspace.activeLeaf !== this.leaf) {
      return;
    }
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }
    if (event.code === "KeyZ" && !event.shiftKey) {
      event.preventDefault();
      this.undo();
      return;
    }
    if (event.code === "KeyY" || event.code === "KeyZ" && event.shiftKey) {
      event.preventDefault();
      this.redo();
    }
  }
  async undo() {
    this.cancelTimer();
    const label = this.engine.undo();
    if (!label) {
      return;
    }
    this.renderAll();
    this.dirty = true;
    await this.saveNow();
  }
  async redo() {
    this.cancelTimer();
    const label = this.engine.redo();
    if (!label) {
      return;
    }
    this.renderAll();
    this.dirty = true;
    await this.saveNow();
  }
  startTimer() {
    this.cancelTimer();
    this.timerDone = false;
    this.timerDeadline = performance.now() + SAVE_DELAY_MS;
    this.timerEl.classList.remove("is-hidden");
    this.timerEl.classList.remove("is-done");
    this.timerRing.style.strokeDashoffset = "0";
    this.timerText.textContent = "10";
    const tick = () => {
      if (this.timerDone) {
        return;
      }
      const remaining = this.timerDeadline - performance.now();
      if (remaining <= 0) {
        this.completeTimer();
        return;
      }
      this.updateTimerVisual(remaining);
      this.timerFrame = requestAnimationFrame(tick);
    };
    this.timerFrame = requestAnimationFrame(tick);
    this.saveTimeout = setTimeout(() => this.completeTimer(), SAVE_DELAY_MS + 50);
  }
  updateTimerVisual(remainingMs) {
    const fraction = Math.max(0, Math.min(1, remainingMs / SAVE_DELAY_MS));
    this.timerRing.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE * (1 - fraction));
    this.timerText.textContent = String(Math.max(0, Math.ceil(remainingMs / 1000)));
  }
  completeTimer() {
    if (this.timerDone) {
      return;
    }
    this.timerDone = true;
    if (this.timerFrame) {
      cancelAnimationFrame(this.timerFrame);
      this.timerFrame = null;
    }
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }
    this.timerRing.style.strokeDashoffset = "0";
    this.timerText.textContent = "вњ“";
    this.timerEl.classList.add("is-done");
    this.compileAndSave();
    this.hideTimeout = setTimeout(() => {
      this.timerEl.classList.add("is-hidden");
      this.timerEl.classList.remove("is-done");
      this.hideTimeout = null;
    }, 1400);
  }
  async compileAndSave() {
    try {
      const record = this.engine.compileWetStrokes();
      if (record) {
        this.renderAll();
        this.dirty = true;
      }
    } catch (error) {
      console.error("Graphite Files: compilation failed", error);
      new Notice("РќРµ СѓРґР°Р»РѕСЃСЊ СЃРєРѕРјРїРёР»РёСЂРѕРІР°С‚СЊ РѕСЃС‚СЂРѕРІРєРё Graphite");
    }
    await this.saveNow();
  }
  cancelTimer() {
    if (this.timerFrame) {
      cancelAnimationFrame(this.timerFrame);
      this.timerFrame = null;
    }
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout);
      this.saveTimeout = null;
    }
    if (this.hideTimeout) {
      clearTimeout(this.hideTimeout);
      this.hideTimeout = null;
    }
    this.timerDone = false;
    if (this.timerEl) {
      this.timerEl.classList.add("is-hidden");
      this.timerEl.classList.remove("is-done");
    }
  }
  async saveNow() {
    if (!this.file || !this.dirty) {
      return;
    }
    try {
      await this.save(false);
    } catch (error) {
      console.error("Graphite Files: failed to save drawing", error);
      new Notice("РќРµ СѓРґР°Р»РѕСЃСЊ СЃРѕС…СЂР°РЅРёС‚СЊ С„Р°Р№Р» Graphite");
      return;
    }
    this.dirty = false;
  }
  applyDebugSettings(settings) {
    if (!this.engine || !settings) {
      return;
    }
    const changed = this.engine.configure({
      cellSize: settings.cellSize,
      paddingCells: settings.paddingCells,
      smoothingCells: settings.smoothingCells
    });
    if (changed && this.ready) {
      this.renderAll();
      this.adjustHeightToContent();
    }
  }
  applyLoadedDocument() {
    if (this.pendingCanvasHeight > 0) {
      this.setSurfaceHeight(Math.max(this.surfaceHeight, this.pendingCanvasHeight));
    }
    this.pendingCanvasHeight = 0;
    this.renderAll();
    this.adjustHeightToContent();
    this.updateHint();
  }
  setViewData(data, clear) {
    if (this.drawing) {
      return;
    }
    if (this.lastSerializedData !== null && data === this.lastSerializedData) {
      this.dirty = false;
      if (this.ready) {
        this.applyLoadedDocument();
      }
      return;
    }
    const info = this.engine.load(data);
    this.lastSerializedData = data;
    this.pendingCanvasHeight = info.canvasHeight || 0;
    this.dirty = false;
    if (!this.ready) {
      return;
    }
    this.applyLoadedDocument();
  }
  getViewData() {
    const data = this.engine.serialize(this.surfaceHeight);
    this.lastSerializedData = data;
    return data;
  }
  clear() {
    this.cancelTimer();
    this.abortActiveStroke();
    if (this.debugGroup)
      emptyElement(this.debugGroup);
    if (this.nodeGroup)
      emptyElement(this.nodeGroup);
    if (this.wetGroup)
      emptyElement(this.wetGroup);
    if (this.activeGroup)
      emptyElement(this.activeGroup);
  }
  abortActiveStroke() {
    this.drawing = false;
    this.activePoints = null;
    if (this.activePath && this.activePath.parentNode) {
      this.activePath.parentNode.removeChild(this.activePath);
    }
    this.activePath = null;
    if (this.activePointerId !== null && this.svg && this.svg.hasPointerCapture(this.activePointerId)) {
      try {
        this.svg.releasePointerCapture(this.activePointerId);
      } catch (error) {
        console.error("Graphite Files: failed to release pointer capture", error);
      }
    }
    this.activePointerId = null;
    if (this.svg) {
      this.svg.classList.remove("is-drawing");
    }
  }
}
module.exports = class GraphiteFilesPlugin extends Plugin {
  async onload() {
    const saved = await this.loadData();
    this.debugSettings = {
      cellSize: Number.isFinite(saved && saved.cellSize) ? saved.cellSize : DEFAULT_DEBUG_SETTINGS.cellSize,
      paddingCells: Number.isFinite(saved && saved.paddingCells) ? saved.paddingCells : Number.isFinite(saved && saved.paddingPx) && Number.isFinite(saved && saved.cellSize) ? Math.max(0, Math.round(saved.paddingPx / saved.cellSize)) : DEFAULT_DEBUG_SETTINGS.paddingCells,
      smoothingCells: Number.isFinite(saved && saved.smoothingCells) ? saved.smoothingCells : DEFAULT_DEBUG_SETTINGS.smoothingCells
    };
    this.registerView(VIEW_TYPE, (leaf) => new GraphiteView(leaf, this));
    this.registerExtensions(EXTENSIONS, VIEW_TYPE);
    this.addSettingTab(new GraphiteDebugSettingsTab(this.app, this));
  }
  setDebugSettings(partial) {
    this.debugSettings = { ...this.debugSettings, ...partial };
    this.saveData(this.debugSettings);
    if (this.debugApplyTimer) {
      clearTimeout(this.debugApplyTimer);
    }
    this.debugApplyTimer = setTimeout(() => {
      this.debugApplyTimer = null;
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        const view = leaf.view;
        if (view && typeof view.applyDebugSettings === "function") {
          view.applyDebugSettings(this.debugSettings);
        }
      }
    }, 100);
  }
  onunload() {
    if (this.debugApplyTimer) {
      clearTimeout(this.debugApplyTimer);
      this.debugApplyTimer = null;
    }
  }
};
