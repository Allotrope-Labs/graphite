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
    const stroke = createStroke(raw.points, {
      id: raw.id,
      createdAt: raw.createdAt,
      bbox: raw.bbox
    });
    if (typeof raw.primitive === "string") {
      stroke.primitive = raw.primitive;
    }
    if (raw.barrier === true) {
      stroke.barrier = true;
    }
    if (Number.isFinite(raw.angle)) {
      stroke.angle = raw.angle;
    }
    if (raw.ellipse && Number.isFinite(raw.ellipse.cx) && Number.isFinite(raw.ellipse.cy) && Number.isFinite(raw.ellipse.rx) && Number.isFinite(raw.ellipse.ry) && Number.isFinite(raw.ellipse.rotation)) {
      stroke.ellipse = {
        cx: raw.ellipse.cx,
        cy: raw.ellipse.cy,
        rx: raw.ellipse.rx,
        ry: raw.ellipse.ry,
        rotation: raw.ellipse.rotation
      };
    }
    if (raw.ellipseBase && Number.isFinite(raw.ellipseBase.cx) && Number.isFinite(raw.ellipseBase.cy) && raw.ellipseBase.rx > 0 && Number.isFinite(raw.ellipseBase.rx) && raw.ellipseBase.ry > 0 && Number.isFinite(raw.ellipseBase.ry) && Number.isFinite(raw.ellipseBase.rotation)) {
      stroke.ellipseBase = { ...raw.ellipseBase };
    }
    return stroke;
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
  function fillLCorners(cells) {
    const candidates = new Set;
    for (const key of cells) {
      const [cx, cy] = parseCellKey(key);
      for (let dx = -1;dx <= 1; dx += 1) {
        for (let dy = -1;dy <= 1; dy += 1) {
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
      if (east && south || east && north || west && south || west && north) {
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
    const rows = new Map;
    const columns = new Map;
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
      for (let i = 1;i < xs.length; i += 1) {
        const gap = xs[i] - xs[i - 1] - 1;
        if (gap > 0 && gap <= maxGap) {
          for (let x = xs[i - 1] + 1;x < xs[i]; x += 1) {
            result.add(cellKey(x, cy));
          }
        }
      }
    }
    for (const [cx, ys] of columns) {
      ys.sort((a, b) => a - b);
      for (let i = 1;i < ys.length; i += 1) {
        const gap = ys[i] - ys[i - 1] - 1;
        if (gap > 0 && gap <= maxGap) {
          for (let y = ys[i - 1] + 1;y < ys[i]; y += 1) {
            result.add(cellKey(cx, y));
          }
        }
      }
    }
    return result;
  }
  function blockCellSet(cells, options = {}) {
    const maxGapCells = Number.isFinite(options.maxGapCells) ? Math.max(0, Math.round(options.maxGapCells)) : 0;
    if (maxGapCells <= 0) {
      return new Set(cells);
    }
    const passes = Number.isFinite(options.passes) ? Math.max(1, Math.round(options.passes)) : 2;
    let result = new Set(cells);
    for (let pass = 0;pass < passes; pass += 1) {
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
    parseCellKey,
    strokeSeparation,
    strokeTimeGap
  } = require_geometry();
  var CLUSTER_DEFAULTS = {
    xRadiusFast: 64,
    xRadiusSlow: 24,
    yRadius: 20,
    fastTimeGapMs: 400,
    lineTolerancePx: 16
  };
  function barrierBlocksPair(a, b, options) {
    const barrierCells = options.barrierCells;
    if (!barrierCells || barrierCells.size === 0) {
      return false;
    }
    const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
    const minCx = Math.floor(Math.min(a.bbox.minX, b.bbox.minX) / cellSize);
    const minCy = Math.floor(Math.min(a.bbox.minY, b.bbox.minY) / cellSize);
    const maxCx = Math.floor(Math.max(a.bbox.maxX, b.bbox.maxX) / cellSize);
    const maxCy = Math.floor(Math.max(a.bbox.maxY, b.bbox.maxY) / cellSize);
    for (const key of barrierCells) {
      const [cx, cy] = parseCellKey(key);
      if (cx >= minCx && cx <= maxCx && cy >= minCy && cy <= maxCy) {
        return true;
      }
    }
    return false;
  }
  function shouldMerge(a, b, options) {
    if (barrierBlocksPair(a, b, options)) {
      return false;
    }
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
      fastTimeGapMs: Number.isFinite(options.fastTimeGapMs) ? options.fastTimeGapMs : CLUSTER_DEFAULTS.fastTimeGapMs,
      barrierCells: options.barrierCells || null,
      cellSize: Number.isFinite(options.cellSize) ? options.cellSize : 32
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

// engine/primitives.js
var require_primitives = __commonJS((exports2, module2) => {
  var { computeBBox, strokeLength } = require_geometry();
  var PRIMITIVE_DEFAULTS = {
    lineMinVoxels: 12,
    lineMaxAngleDeviationDeg: 60,
    lineMaxMeanAngleDeviationDeg: 25,
    lineMaxDeviationRatio: 0.045,
    lineMaxDeviationCells: 0.6,
    lineMaxDeviationPx: 14,
    lineAngleStepDegrees: 45,
    speedSensitivity: 0.15,
    speedBonusMax: 0.6,
    shapeRdpCells: 0.7,
    shapeMinSideCells: 0.75,
    shapeAngleToleranceDeg: 26,
    shapeClosureCells: 0.9,
    ellipseMinSizeCells: 2,
    ellipseClosureCells: 3,
    ellipseMinAspect: 0.2,
    ellipseCoverageGapDeg: 50,
    ellipseClosingDot: 0,
    ellipseSmoothPoints: 72,
    ellipseClearancePx: 3,
    ellipseEnclosureRatio: 0.7,
    ellipseMaxExpansionScale: 1.6
  };
  function strokeSpeed(stroke) {
    const points = stroke && Array.isArray(stroke.points) ? stroke.points : [];
    if (points.length < 2) {
      return 0;
    }
    const first = points[0];
    const last = points[points.length - 1];
    const duration = Number.isFinite(first.t) && Number.isFinite(last.t) ? Math.max(0, last.t - first.t) : 0;
    return duration > 0 ? strokeLength(stroke) / duration : 0;
  }
  function speedSensitivity(stroke, options = {}) {
    const speed = strokeSpeed(stroke);
    const sensitivity = Number.isFinite(options.speedSensitivity) ? options.speedSensitivity : PRIMITIVE_DEFAULTS.speedSensitivity;
    const maxBonus = Number.isFinite(options.speedBonusMax) ? options.speedBonusMax : PRIMITIVE_DEFAULTS.speedBonusMax;
    const bonus = Math.min(maxBonus, Math.max(0, speed) * sensitivity);
    return {
      speed,
      factor: 1 + bonus
    };
  }
  function lineQuality(points, first, last, chord, cellSize) {
    if (points.length < 3) {
      return {
        maxAngleDeviation: 0,
        meanAngleDeviation: 0,
        maxDeviation: 0
      };
    }
    const chordX = last.x - first.x;
    const chordY = last.y - first.y;
    const chordAngle = Math.atan2(chordY, chordX);
    const normalX = -chordY / chord;
    const normalY = chordX / chord;
    const sampleDistance = Math.max(6, cellSize * 0.5);
    let previousSample = points[0];
    let maxAngleDeviation = 0;
    let angleSum = 0;
    let angleCount = 0;
    let maxDeviation = 0;
    for (let index = 1;index < points.length; index += 1) {
      const current = points[index];
      const sampleDx = current.x - previousSample.x;
      const sampleDy = current.y - previousSample.y;
      if (Math.hypot(sampleDx, sampleDy) >= sampleDistance) {
        let delta = Math.atan2(sampleDy, sampleDx) - chordAngle;
        delta = Math.atan2(Math.sin(delta), Math.cos(delta));
        const deviation = Math.abs(delta);
        maxAngleDeviation = Math.max(maxAngleDeviation, deviation);
        angleSum += deviation;
        angleCount += 1;
        previousSample = current;
      }
      const distance = Math.abs((current.x - first.x) * normalX + (current.y - first.y) * normalY);
      maxDeviation = Math.max(maxDeviation, distance);
    }
    return {
      maxAngleDeviation,
      meanAngleDeviation: angleCount > 0 ? angleSum / angleCount : 0,
      maxDeviation
    };
  }
  function normalizeLineAngle(degrees) {
    const normalized = (degrees % 180 + 180) % 180;
    return normalized === 180 ? 0 : normalized;
  }
  function detectLine(stroke, options = {}) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) {
      return null;
    }
    const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
    const minVoxels = Number.isFinite(options.lineMinVoxels) ? options.lineMinVoxels : PRIMITIVE_DEFAULTS.lineMinVoxels;
    const minLength = Math.max(1, cellSize * minVoxels);
    const length = strokeLength(stroke);
    if (length <= minLength) {
      return null;
    }
    const first = stroke.points[0];
    const last = stroke.points[stroke.points.length - 1];
    const chord = Math.hypot(last.x - first.x, last.y - first.y);
    if (chord <= 0) {
      return null;
    }
    const straightness = chord / length;
    const sensitivity = speedSensitivity(stroke, options);
    const quality = lineQuality(stroke.points, first, last, chord, cellSize);
    const baseDeviation = Math.max(Math.min(cellSize * PRIMITIVE_DEFAULTS.lineMaxDeviationCells, PRIMITIVE_DEFAULTS.lineMaxDeviationPx), chord * PRIMITIVE_DEFAULTS.lineMaxDeviationRatio);
    const maxDeviation = Math.min(baseDeviation * sensitivity.factor, Math.max(PRIMITIVE_DEFAULTS.lineMaxDeviationPx, chord * PRIMITIVE_DEFAULTS.lineMaxDeviationRatio));
    if (quality.maxAngleDeviation * 180 / Math.PI > PRIMITIVE_DEFAULTS.lineMaxAngleDeviationDeg || quality.meanAngleDeviation * 180 / Math.PI > PRIMITIVE_DEFAULTS.lineMaxMeanAngleDeviationDeg || quality.maxDeviation > maxDeviation) {
      return null;
    }
    const angleStep = PRIMITIVE_DEFAULTS.lineAngleStepDegrees * Math.PI / 180;
    const rawAngle = Math.atan2(last.y - first.y, last.x - first.x);
    const snappedAngle = Math.round(rawAngle / angleStep) * angleStep;
    const half = chord / 2;
    const midX = (first.x + last.x) / 2;
    const midY = (first.y + last.y) / 2;
    const dx = Math.cos(snappedAngle) * half;
    const dy = Math.sin(snappedAngle) * half;
    const points = [
      {
        ...first,
        x: midX - dx,
        y: midY - dy
      },
      {
        ...last,
        x: midX + dx,
        y: midY + dy
      }
    ];
    return {
      angle: normalizeLineAngle(snappedAngle * 180 / Math.PI),
      points,
      bbox: computeBBox(points),
      length,
      chord,
      straightness,
      maxDeviation: quality.maxDeviation,
      maxAngleDeviation: quality.maxAngleDeviation,
      meanAngleDeviation: quality.meanAngleDeviation,
      speed: sensitivity.speed,
      speedFactor: sensitivity.factor,
      voxels: length / cellSize
    };
  }
  function pointSegmentDistanceSq(point, start, end) {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (dx === 0 && dy === 0) {
      return (point.x - start.x) ** 2 + (point.y - start.y) ** 2;
    }
    let t = ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy);
    t = Math.max(0, Math.min(1, t));
    const x = start.x + t * dx;
    const y = start.y + t * dy;
    return (point.x - x) ** 2 + (point.y - y) ** 2;
  }
  function simplifyPoints(points, epsilon) {
    if (!Array.isArray(points) || points.length <= 2) {
      return points ? points.slice() : [];
    }
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    const epsilonSq = epsilon * epsilon;
    while (stack.length > 0) {
      const [start, end] = stack.pop();
      let bestDistance = -1;
      let bestIndex = -1;
      for (let index = start + 1;index < end; index += 1) {
        const distance = pointSegmentDistanceSq(points[index], points[start], points[end]);
        if (distance > bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      }
      if (bestDistance > epsilonSq && bestIndex > 0) {
        keep[bestIndex] = 1;
        stack.push([start, bestIndex]);
        stack.push([bestIndex, end]);
      }
    }
    return points.filter((_, index) => keep[index] === 1);
  }
  function axisDeviation(a, b) {
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    const quarter = Math.PI / 2;
    const wrapped = (angle % quarter + quarter) % quarter;
    return Math.min(wrapped, quarter - wrapped);
  }
  function cornerDeviation(a, b, c) {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const bcx = c.x - b.x;
    const bcy = c.y - b.y;
    const lengthA = Math.hypot(abx, aby);
    const lengthB = Math.hypot(bcx, bcy);
    if (lengthA <= 0 || lengthB <= 0) {
      return Math.PI;
    }
    const cosine = Math.max(-1, Math.min(1, (abx * bcx + aby * bcy) / (lengthA * lengthB)));
    return Math.abs(Math.acos(cosine) - Math.PI / 2);
  }
  function removeCollinear(points, tolerance) {
    const result = points.slice();
    const toleranceSq = tolerance * tolerance;
    let changed = true;
    while (changed && result.length > 3) {
      changed = false;
      for (let index = 1;index < result.length - 1; index += 1) {
        if (pointSegmentDistanceSq(result[index], result[index - 1], result[index + 1]) <= toleranceSq) {
          result.splice(index, 1);
          changed = true;
          break;
        }
      }
    }
    return result;
  }
  function snapVertices(vertices, bbox) {
    const midX = (bbox.minX + bbox.maxX) / 2;
    const midY = (bbox.minY + bbox.maxY) / 2;
    const snapped = [];
    for (const vertex of vertices) {
      const x = vertex.x <= midX ? bbox.minX : bbox.maxX;
      const y = vertex.y <= midY ? bbox.minY : bbox.maxY;
      const previous = snapped[snapped.length - 1];
      if (!previous || Math.hypot(previous.x - x, previous.y - y) > 0.5) {
        snapped.push({ ...vertex, x, y });
      }
    }
    return snapped;
  }
  function resamplePath(points, count = 128) {
    const distances = [0];
    for (let index = 1;index < points.length; index += 1) {
      distances.push(distances[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y));
    }
    const total = distances[distances.length - 1];
    if (!total) {
      return points.slice(0, 1);
    }
    const sampled = [];
    let segment = 1;
    for (let index = 0;index < count; index += 1) {
      const distance = total * index / (count - 1);
      while (segment < points.length - 1 && distances[segment] < distance) {
        segment += 1;
      }
      const start = points[segment - 1];
      const end = points[segment];
      const length = distances[segment] - distances[segment - 1];
      const fraction = length > 0 ? (distance - distances[segment - 1]) / length : 0;
      sampled.push({
        ...start,
        x: start.x + (end.x - start.x) * fraction,
        y: start.y + (end.y - start.y) * fraction
      });
    }
    return sampled;
  }
  function contourFitsSegments(points, segments, size) {
    const distances = resamplePath(points).map((point) => Math.sqrt(Math.min(...segments.map(([a, b]) => pointSegmentDistanceSq(point, a, b))))).sort((a, b) => a - b);
    const mean = distances.reduce((sum, distance) => sum + distance, 0) / distances.length;
    return mean <= Math.max(0.5, size * 0.025) && distances[Math.floor(distances.length * 0.9)] <= Math.max(1, size * 0.06);
  }
  function rectangleVertices(points, bbox) {
    const size = Math.min(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
    if (size <= 0)
      return null;
    const tolerance = Math.max(1, size * 0.04);
    const vertices = simplifyPoints(points, tolerance);
    if (Math.hypot(vertices[0].x - vertices[vertices.length - 1].x, vertices[0].y - vertices[vertices.length - 1].y) <= size * 0.2) {
      vertices.pop();
    }
    let changed = true;
    while (changed && vertices.length > 4) {
      changed = false;
      for (let index = 0;index < vertices.length; index += 1) {
        if (pointSegmentDistanceSq(vertices[index], vertices[(index + vertices.length - 1) % vertices.length], vertices[(index + 1) % vertices.length]) <= tolerance * tolerance) {
          vertices.splice(index, 1);
          changed = true;
          break;
        }
      }
    }
    if (vertices.length !== 4)
      return null;
    const angleTolerance = PRIMITIVE_DEFAULTS.shapeAngleToleranceDeg * Math.PI / 180;
    const segments = vertices.map((vertex, index) => [vertex, vertices[(index + 1) % 4]]);
    if (vertices.some((vertex, index) => cornerDeviation(vertices[(index + 3) % 4], vertex, vertices[(index + 1) % 4]) > angleTolerance) || !contourFitsSegments(points, segments, size)) {
      return null;
    }
    const perimeter = segments.reduce((sum, [a, b]) => sum + Math.hypot(b.x - a.x, b.y - a.y), 0);
    const length = strokeLength({ points });
    if (length < perimeter * 0.85 || length > perimeter * 1.25) {
      return null;
    }
    return vertices;
  }
  function intervalCoverage(intervals, length) {
    intervals.sort((a, b) => a[0] - b[0]);
    let covered = 0;
    let end = 0;
    for (const [from, to] of intervals) {
      covered += Math.max(0, to - Math.max(end, from));
      end = Math.max(end, to);
    }
    return covered / length;
  }
  function fitRectangleSides(points) {
    const bbox = computeBBox(points);
    const size = Math.min(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
    if (size <= 0)
      return null;
    const vertices = simplifyPoints(points, Math.max(1, size * 0.035));
    while (vertices.length > 4) {
      let bestIndex = 0;
      let bestDistance = Infinity;
      for (let index = 0;index < vertices.length; index += 1) {
        const distance = pointSegmentDistanceSq(vertices[index], vertices[(index + vertices.length - 1) % vertices.length], vertices[(index + 1) % vertices.length]);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      }
      vertices.splice(bestIndex, 1);
    }
    if (vertices.length !== 4)
      return null;
    const segments = vertices.map((point, index) => [point, vertices[(index + 1) % 4]]);
    const lengths = segments.map(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y));
    if (lengths.some((length2) => length2 < size * 0.45))
      return null;
    let sign = 0;
    for (let index = 0;index < 4; index += 1) {
      const [a, b] = segments[index];
      const c = vertices[(index + 2) % 4];
      if (cornerDeviation(a, b, c) > Math.PI / 5 || axisDeviation(a, b) > Math.PI * 0.21)
        return null;
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (sign && Math.sign(cross) !== sign)
        return null;
      sign = Math.sign(cross);
    }
    const perimeter = lengths.reduce((sum, length2) => sum + length2, 0);
    const length = strokeLength({ points });
    if (length < perimeter * 0.85 || length > perimeter * 1.45)
      return null;
    const samples = resamplePath(points, 160);
    const intervals = [[], [], [], []];
    const distances = [];
    for (let index = 0;index < samples.length; index += 1) {
      const point = samples[index];
      const errors = segments.map(([a2, b2]) => pointSegmentDistanceSq(point, a2, b2));
      const side = errors.indexOf(Math.min(...errors));
      distances.push(Math.sqrt(errors[side]) / lengths[side]);
      if (index === 0)
        continue;
      const [a, b] = segments[side];
      const project = (p) => Math.max(0, Math.min(lengths[side], ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / lengths[side]));
      const from = project(samples[index - 1]);
      const to = project(point);
      intervals[side].push([Math.min(from, to), Math.max(from, to)]);
    }
    const coverage = intervals.map((side, index) => intervalCoverage(side, lengths[index]));
    if (coverage.some((value) => value < 0.65) || coverage.reduce((sum, value, index) => sum + value * lengths[index], 0) / perimeter < 0.87)
      return null;
    distances.sort((a, b) => a - b);
    const mean = distances.reduce((sum, value) => sum + value, 0) / distances.length;
    if (mean > 0.04 + 0.5 / size || distances[Math.floor(distances.length * 0.85)] > 0.09 + 1 / size)
      return null;
    return { vertices, score: mean };
  }
  function detectShape(stroke, options = {}) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 3) {
      return null;
    }
    const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
    const sensitivity = speedSensitivity(stroke, options);
    const rawBBox = computeBBox(stroke.points);
    const size = Math.min(rawBBox.maxX - rawBBox.minX, rawBBox.maxY - rawBBox.minY);
    if (size < cellSize * PRIMITIVE_DEFAULTS.shapeMinSideCells) {
      return null;
    }
    const rectangle = fitRectangleSides(stroke.points);
    if (rectangle) {
      const snapped2 = snapVertices(rectangle.vertices, computeBBox(rectangle.vertices));
      const points2 = snapped2.concat([{ ...snapped2[0] }]);
      return {
        kind: "rectangle",
        points: points2,
        bbox: computeBBox(points2),
        vertices: snapped2,
        closed: true,
        speed: sensitivity.speed,
        speedFactor: sensitivity.factor
      };
    }
    const rawFirst = stroke.points[0];
    const rawLast = stroke.points[stroke.points.length - 1];
    const closureTolerance = Math.min(cellSize * PRIMITIVE_DEFAULTS.shapeClosureCells * sensitivity.factor, size * 0.2);
    const closed = Math.hypot(rawLast.x - rawFirst.x, rawLast.y - rawFirst.y) <= closureTolerance;
    if (closed) {
      const vertices2 = rectangleVertices(stroke.points, rawBBox);
      const axisTolerance2 = PRIMITIVE_DEFAULTS.shapeAngleToleranceDeg * Math.PI / 180;
      if (!vertices2 || vertices2.some((vertex, index) => axisDeviation(vertex, vertices2[(index + 1) % 4]) > axisTolerance2)) {
        return null;
      }
      const snapped2 = snapVertices(vertices2, rawBBox);
      if (snapped2.length !== 4)
        return null;
      const points2 = snapped2.concat([{ ...snapped2[0] }]);
      return {
        kind: "rectangle",
        points: points2,
        bbox: rawBBox,
        vertices: snapped2,
        closed: true,
        speed: sensitivity.speed,
        speedFactor: sensitivity.factor
      };
    }
    const epsilon = Math.max(2, Math.min(cellSize * PRIMITIVE_DEFAULTS.shapeRdpCells * sensitivity.factor, size * 0.06));
    let vertices = simplifyPoints(stroke.points, epsilon);
    if (vertices.length < 3) {
      return null;
    }
    if (vertices.length > 4) {
      vertices = removeCollinear(vertices, epsilon * 1.5);
    }
    if (vertices.length < 3 || vertices.length > 4) {
      return null;
    }
    const axisTolerance = (PRIMITIVE_DEFAULTS.shapeAngleToleranceDeg + Math.max(0, sensitivity.factor - 1) * 12) * Math.PI / 180;
    const cornerTolerance = axisTolerance;
    const segments = [];
    for (let index = 1;index < vertices.length; index += 1) {
      segments.push([vertices[index - 1], vertices[index]]);
    }
    for (const [a, b] of segments) {
      if (axisDeviation(a, b) > axisTolerance) {
        return null;
      }
    }
    if (!contourFitsSegments(stroke.points, segments, size)) {
      return null;
    }
    for (let index = 1;index < vertices.length - 1; index += 1) {
      if (cornerDeviation(vertices[index - 1], vertices[index], vertices[index + 1]) > cornerTolerance) {
        return null;
      }
    }
    const bbox = computeBBox(vertices);
    const minSide = cellSize * PRIMITIVE_DEFAULTS.shapeMinSideCells;
    if (bbox.maxX - bbox.minX < minSide || bbox.maxY - bbox.minY < minSide) {
      return null;
    }
    const snapped = snapVertices(vertices, bbox);
    if (snapped.length !== vertices.length) {
      return null;
    }
    const kind = snapped.length === 3 ? "angle" : "open-rectangle";
    const points = snapped;
    return {
      kind,
      points,
      bbox: computeBBox(points),
      vertices: snapped,
      closed: false,
      speed: sensitivity.speed,
      speedFactor: sensitivity.factor,
      rdpEpsilon: epsilon
    };
  }
  function fitEllipse(points) {
    const bbox = computeBBox(points);
    const originX = (bbox.minX + bbox.maxX) / 2;
    const originY = (bbox.minY + bbox.maxY) / 2;
    const scale = Math.max(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY) / 2;
    if (scale <= 0) {
      return null;
    }
    const matrix = Array.from({ length: 5 }, () => Array(6).fill(0));
    for (const point of points) {
      const x2 = (point.x - originX) / scale;
      const y2 = (point.y - originY) / scale;
      const row = [x2 * x2, x2 * y2, y2 * y2, x2, y2];
      for (let a2 = 0;a2 < 5; a2 += 1) {
        for (let b2 = 0;b2 < 5; b2 += 1) {
          matrix[a2][b2] += row[a2] * row[b2];
        }
        matrix[a2][5] += row[a2];
      }
    }
    for (let column = 0;column < 5; column += 1) {
      let pivot = column;
      for (let row = column + 1;row < 5; row += 1) {
        if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) {
          pivot = row;
        }
      }
      if (Math.abs(matrix[pivot][column]) < 0.000000001) {
        return null;
      }
      [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
      const divisor = matrix[column][column];
      for (let index = column;index <= 5; index += 1) {
        matrix[column][index] /= divisor;
      }
      for (let row = 0;row < 5; row += 1) {
        if (row === column)
          continue;
        const factor = matrix[row][column];
        for (let index = column;index <= 5; index += 1) {
          matrix[row][index] -= factor * matrix[column][index];
        }
      }
    }
    const [a, b, c, d, e] = matrix.map((row) => row[5]);
    const determinant = a * c - b * b / 4;
    if (a <= 0 || c <= 0 || determinant <= 0) {
      return null;
    }
    const x = (b * e / 2 - c * d) / (2 * determinant);
    const y = (b * d / 2 - a * e) / (2 * determinant);
    const k = 1 + a * x * x + b * x * y + c * y * y;
    const root = Math.hypot(a - c, b);
    const small = (a + c - root) / 2;
    const large = (a + c + root) / 2;
    if (small <= 0 || k <= 0) {
      return null;
    }
    return {
      cx: originX + x * scale,
      cy: originY + y * scale,
      rx: Math.sqrt(k / small) * scale,
      ry: Math.sqrt(k / large) * scale,
      rotation: 0.5 * Math.atan2(b, a - c) + Math.PI / 2
    };
  }
  function sampleEllipse(ellipse, count = 72) {
    const points = [];
    const cosR = Math.cos(ellipse.rotation);
    const sinR = Math.sin(ellipse.rotation);
    for (let index = 0;index <= count; index += 1) {
      const angle = Math.PI * 2 * index / count;
      const x = Math.cos(angle) * ellipse.rx;
      const y = Math.sin(angle) * ellipse.ry;
      points.push({
        x: ellipse.cx + x * cosR - y * sinR,
        y: ellipse.cy + x * sinR + y * cosR,
        pressure: 0.5,
        t: index
      });
    }
    return points;
  }
  function ellipseRho(ellipse, point) {
    const local = ellipseLocalPoint(ellipse, point);
    return Math.hypot(local.x, local.y);
  }
  function ellipseLocalPoint(ellipse, point) {
    const dx = point.x - ellipse.cx;
    const dy = point.y - ellipse.cy;
    const cosR = Math.cos(ellipse.rotation);
    const sinR = Math.sin(ellipse.rotation);
    const localX = dx * cosR + dy * sinR;
    const localY = -dx * sinR + dy * cosR;
    return { x: localX / ellipse.rx, y: localY / ellipse.ry };
  }
  function pointAtPathDistance(points, distance) {
    if (!points.length) {
      return null;
    }
    if (distance <= 0) {
      return points[0];
    }
    let travelled = 0;
    for (let index = 1;index < points.length; index += 1) {
      const previous = points[index - 1];
      const current = points[index];
      const segment = Math.hypot(current.x - previous.x, current.y - previous.y);
      if (travelled + segment >= distance) {
        const f = segment > 0 ? (distance - travelled) / segment : 0;
        return {
          x: previous.x + (current.x - previous.x) * f,
          y: previous.y + (current.y - previous.y) * f,
          t: previous.t
        };
      }
      travelled += segment;
    }
    return points[points.length - 1];
  }
  function closingTangentDot(points, totalLength, offset, step) {
    if (totalLength <= offset * 2 + step * 2) {
      return 1;
    }
    const startA = pointAtPathDistance(points, offset);
    const startB = pointAtPathDistance(points, offset + step);
    const endA = pointAtPathDistance(points, totalLength - offset - step);
    const endB = pointAtPathDistance(points, totalLength - offset);
    if (!startA || !startB || !endA || !endB) {
      return 0;
    }
    const ax = startB.x - startA.x;
    const ay = startB.y - startA.y;
    const bx = endB.x - endA.x;
    const by = endB.y - endA.y;
    const lengthA = Math.hypot(ax, ay);
    const lengthB = Math.hypot(bx, by);
    if (lengthA === 0 || lengthB === 0) {
      return 0;
    }
    return (ax * bx + ay * by) / (lengthA * lengthB);
  }
  function detectEllipse(stroke, options = {}) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 8) {
      return null;
    }
    const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
    const points = stroke.points;
    const first = points[0];
    const last = points[points.length - 1];
    const sensitivity = speedSensitivity(stroke, options);
    const boost = Number.isFinite(options.ellipseSensitivity) ? Math.max(0.5, Math.min(2, options.ellipseSensitivity)) : 1;
    const closureTolerance = cellSize * PRIMITIVE_DEFAULTS.ellipseClosureCells * sensitivity.factor * boost;
    if (Math.hypot(last.x - first.x, last.y - first.y) > closureTolerance) {
      return null;
    }
    const fitPoints = resamplePath(points);
    const ellipse = fitEllipse(fitPoints);
    if (!ellipse || ellipse.rx < cellSize * PRIMITIVE_DEFAULTS.ellipseMinSizeCells || ellipse.ry < cellSize * PRIMITIVE_DEFAULTS.ellipseMinSizeCells) {
      return null;
    }
    const aspect = Math.min(ellipse.rx, ellipse.ry) / Math.max(ellipse.rx, ellipse.ry);
    if (aspect < PRIMITIVE_DEFAULTS.ellipseMinAspect) {
      return null;
    }
    const errors = fitPoints.map((point) => Math.abs(ellipseRho(ellipse, point) - 1));
    const rms = Math.sqrt(errors.reduce((sum, error) => sum + error * error, 0) / errors.length);
    errors.sort((a, b) => a - b);
    if (rms > 0.065 + (boost - 1) * 0.02 || errors[Math.floor(errors.length * 0.9)] > 0.13 + (boost - 1) * 0.03) {
      return null;
    }
    if (rectangleVertices(points, computeBBox(points)) || fitRectangleSides(points)) {
      return null;
    }
    const normalized = points.map((point) => ellipseLocalPoint(ellipse, point));
    if (simplifyPoints(normalized, 0.015).length <= 9) {
      return null;
    }
    const angles = fitPoints.map((point) => ellipseLocalPoint(ellipse, point)).map((point) => Math.atan2(point.y, point.x));
    let winding = 0;
    let travel = 0;
    for (let index = 1;index < angles.length; index += 1) {
      const delta = Math.atan2(Math.sin(angles[index] - angles[index - 1]), Math.cos(angles[index] - angles[index - 1]));
      winding += delta;
      travel += Math.abs(delta);
    }
    if (Math.abs(winding) < Math.PI * 1.7 || Math.abs(winding) > Math.PI * 2.35 || travel - Math.abs(winding) > Math.PI * 0.3) {
      return null;
    }
    angles.sort((a, b) => a - b);
    let maxGap = Math.PI * 2 - (angles[angles.length - 1] - angles[0]);
    for (let index = 1;index < angles.length; index += 1) {
      maxGap = Math.max(maxGap, angles[index] - angles[index - 1]);
    }
    const coverageGap = (PRIMITIVE_DEFAULTS.ellipseCoverageGapDeg + (boost - 1) * 8) * Math.PI / 180;
    if (maxGap > coverageGap) {
      return null;
    }
    const totalLength = strokeLength(stroke);
    const offset = Math.min(cellSize * 0.5, totalLength * 0.03);
    const step = Math.min(cellSize * 0.25, totalLength * 0.02);
    const closingDot = PRIMITIVE_DEFAULTS.ellipseClosingDot - (boost - 1) * 0.25;
    if (closingTangentDot(points, totalLength, offset, step) < closingDot) {
      return null;
    }
    const smoothed = sampleEllipse(ellipse, PRIMITIVE_DEFAULTS.ellipseSmoothPoints);
    return {
      kind: "ellipse",
      points: smoothed,
      bbox: computeBBox(smoothed),
      ellipse,
      closed: true,
      speed: sensitivity.speed,
      speedFactor: sensitivity.factor,
      smoothed: true
    };
  }
  function scaleEllipse(ellipse, scale) {
    return {
      ...ellipse,
      rx: ellipse.rx * scale,
      ry: ellipse.ry * scale
    };
  }
  function expandEllipseToPoints(ellipse, points, options = {}) {
    const clearance = Number.isFinite(options.clearancePx) ? Math.max(0, options.clearancePx) : PRIMITIVE_DEFAULTS.ellipseClearancePx;
    const normalizedClearance = clearance / Math.min(ellipse.rx, ellipse.ry);
    let maxRho = 1;
    for (const point of points) {
      maxRho = Math.max(maxRho, ellipseRho(ellipse, point) + normalizedClearance);
    }
    if (maxRho <= 1) {
      return {
        ellipse,
        points: sampleEllipse(ellipse, PRIMITIVE_DEFAULTS.ellipseSmoothPoints)
      };
    }
    const expanded = scaleEllipse(ellipse, maxRho);
    return {
      ellipse: expanded,
      points: sampleEllipse(expanded, PRIMITIVE_DEFAULTS.ellipseSmoothPoints)
    };
  }
  function ellipseStrokeCoverage(ellipse, stroke, margin = 1) {
    const points = stroke && Array.isArray(stroke.points) ? stroke.points : [];
    let inside = 0;
    let length = 0;
    for (let index = 1;index < points.length; index += 1) {
      const start = ellipseLocalPoint(ellipse, points[index - 1]);
      const end = ellipseLocalPoint(ellipse, points[index]);
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const a = dx * dx + dy * dy;
      const segmentLength = Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
      length += segmentLength;
      if (a === 0)
        continue;
      const b = 2 * (start.x * dx + start.y * dy);
      const c = start.x * start.x + start.y * start.y - margin * margin;
      const discriminant = b * b - 4 * a * c;
      if (discriminant < 0)
        continue;
      const root = Math.sqrt(discriminant);
      const from = Math.max(0, (-b - root) / (2 * a));
      const to = Math.min(1, (-b + root) / (2 * a));
      inside += Math.max(0, to - from) * segmentLength;
    }
    if (length === 0) {
      return points.length > 0 && ellipseRho(ellipse, points[0]) <= margin ? 1 : 0;
    }
    return inside / length;
  }
  function ellipseTouchesStroke(ellipse, stroke, margin = 1) {
    return ellipseStrokeCoverage(ellipse, stroke, margin) > 0 || (stroke && stroke.points || []).some((point) => ellipseRho(ellipse, point) <= margin);
  }
  function ellipseContainsStroke(ellipse, stroke) {
    return Array.isArray(stroke.points) && stroke.points.length > 0 && stroke.points.every((point) => ellipseRho(ellipse, point) <= 1);
  }
  function ellipseVdbCoverage(ellipse, vdb) {
    if (!vdb || !Array.isArray(vdb.cells) || vdb.cells.length === 0 || !(vdb.cellSize > 0)) {
      return 0;
    }
    let covered = 0;
    const samples = 8;
    const cellSize = vdb.cellSize;
    const sampleRadius = cellSize * Math.SQRT1_2 / Math.min(ellipse.rx, ellipse.ry);
    for (const [cx, cy] of vdb.cells) {
      const center = { x: (cx + 0.5) * cellSize, y: (cy + 0.5) * cellSize };
      const rho = ellipseRho(ellipse, center);
      if (rho + sampleRadius <= 1) {
        covered += 1;
        continue;
      }
      if (rho - sampleRadius > 1)
        continue;
      for (let y = 0;y < samples; y += 1) {
        for (let x = 0;x < samples; x += 1) {
          if (ellipseRho(ellipse, {
            x: (cx + (x + 0.5) / samples) * cellSize,
            y: (cy + (y + 0.5) / samples) * cellSize
          }) <= 1) {
            covered += 1 / (samples * samples);
          }
        }
      }
    }
    return covered / vdb.cells.length;
  }
  function expandEllipseToStrokes(ellipse, strokes, options = {}) {
    const base = options.baseEllipse || ellipse;
    const maxScale = Number.isFinite(options.maxExpansionScale) ? Math.max(1, options.maxExpansionScale) : PRIMITIVE_DEFAULTS.ellipseMaxExpansionScale;
    const clearance = Number.isFinite(options.clearancePx) ? Math.max(0, options.clearancePx) : PRIMITIVE_DEFAULTS.ellipseClearancePx;
    const candidates = new Set;
    const content = new Set(strokes.filter((stroke) => stroke && Array.isArray(stroke.points)));
    const groups = options.groups || [];
    for (const group of groups) {
      if (ellipseVdbCoverage(base, group.vdb) >= PRIMITIVE_DEFAULTS.ellipseEnclosureRatio) {
        for (const stroke of group.strokes || []) {
          if (content.has(stroke))
            candidates.add(stroke);
        }
      }
    }
    for (const stroke of content) {
      if (ellipseStrokeCoverage(base, stroke) >= PRIMITIVE_DEFAULTS.ellipseEnclosureRatio) {
        candidates.add(stroke);
      }
    }
    const points = [];
    for (const stroke of candidates) {
      let requiredScale = 0;
      for (const point of stroke.points)
        requiredScale = Math.max(requiredScale, ellipseRho(base, point));
      requiredScale += clearance / Math.min(base.rx, base.ry);
      if (requiredScale <= maxScale) {
        for (const point of stroke.points)
          points.push(point);
      }
    }
    return expandEllipseToPoints(ellipse, points, options);
  }
  function straightenEllipseStroke(stroke, options = {}) {
    const shape = detectEllipse(stroke, options);
    if (!shape) {
      return null;
    }
    return {
      stroke: {
        ...stroke,
        points: shape.points,
        bbox: shape.bbox,
        primitive: "ellipse",
        barrier: true,
        ellipse: shape.ellipse,
        ellipseBase: shape.ellipse
      },
      shape
    };
  }
  function straightenShapeStroke(stroke, options = {}) {
    const shape = detectShape(stroke, options);
    if (!shape) {
      return null;
    }
    return {
      stroke: {
        ...stroke,
        points: shape.points,
        bbox: shape.bbox,
        primitive: shape.kind,
        barrier: true
      },
      shape
    };
  }
  function straightenLineStroke(stroke, options = {}) {
    const line = detectLine(stroke, options);
    if (!line) {
      return null;
    }
    return {
      stroke: {
        ...stroke,
        points: line.points,
        bbox: line.bbox,
        primitive: "line",
        angle: line.angle,
        barrier: true
      },
      line
    };
  }
  function extractPrimitives(strokes, options = {}) {
    const lines = [];
    const shapes = [];
    const textStrokes = [];
    for (const stroke of strokes) {
      const prepared = preparedPrimitive(stroke);
      if (prepared) {
        if (prepared.line)
          lines.push(prepared);
        else
          shapes.push(prepared);
        continue;
      }
      const shapeResult = straightenShapeStroke(stroke, options);
      if (shapeResult) {
        shapes.push(shapeResult);
        continue;
      }
      const ellipseResult = straightenEllipseStroke(stroke, options);
      if (ellipseResult) {
        shapes.push(ellipseResult);
        continue;
      }
      const lineResult = straightenLineStroke(stroke, options);
      if (lineResult) {
        lines.push(lineResult);
      } else {
        textStrokes.push(stroke);
      }
    }
    return { lines, shapes, textStrokes };
  }
  function preparedPrimitive(stroke) {
    const kind = stroke.primitive;
    if (kind === "line") {
      return { stroke, line: { angle: stroke.angle, length: strokeLength(stroke), straightness: 1 } };
    }
    if (!["ellipse", "rectangle", "angle", "open-rectangle"].includes(kind)) {
      return null;
    }
    if (kind === "ellipse" && !stroke.ellipse)
      return null;
    return {
      stroke,
      shape: {
        kind,
        points: stroke.points,
        bbox: stroke.bbox,
        ellipse: stroke.ellipse,
        closed: kind === "ellipse" || kind === "rectangle"
      }
    };
  }
  function extractLineStrokes(strokes, options = {}) {
    const result = extractPrimitives(strokes, options);
    return {
      lines: result.lines,
      textStrokes: result.textStrokes.concat(result.shapes.map((item) => item.stroke))
    };
  }
  module2.exports = {
    PRIMITIVE_DEFAULTS,
    detectEllipse,
    detectLine,
    detectShape,
    ellipseContainsStroke,
    ellipseStrokeCoverage,
    ellipseTouchesStroke,
    ellipseVdbCoverage,
    expandEllipseToPoints,
    expandEllipseToStrokes,
    extractLineStrokes,
    extractPrimitives,
    normalizeLineAngle,
    speedSensitivity,
    simplifyPoints,
    straightenEllipseStroke,
    straightenLineStroke,
    straightenShapeStroke,
    strokeSpeed
  };
});

// engine/document.js
var require_document = __commonJS((exports2, module2) => {
  var { VDBGrid } = require_vdb_grid();
  var { clusterStrokes, summarizeCluster } = require_clustering();
  var { ellipseContainsStroke } = require_primitives();
  var {
    bboxGapX,
    bboxOfStrokes,
    blockCellSet,
    cellPairs,
    closeCellSet,
    createId,
    createStroke,
    dilateCellSet,
    extractBoundary,
    isValidBBox,
    normalizeStroke,
    pairsToCellSet,
    parseCellKey,
    rasterizeStroke,
    strokeTimeGap
  } = require_geometry();
  var DOCUMENT_FORMAT = "graphite";
  var DOCUMENT_VERSION = 3;
  var DEFAULT_CELL_SIZE = 32;
  var DEFAULT_PADDING_CELLS = 0;
  var DEFAULT_SMOOTHING_CELLS = 2;
  var DEFAULT_BLOCKING_MAX_GAP_CELLS = 16;
  var BLOCKING_PASSES = 2;
  function cloneValue(value) {
    if (typeof structuredClone === "function") {
      return structuredClone(value);
    }
    return JSON.parse(JSON.stringify(value));
  }
  function isContentNode(node) {
    return Boolean(node) && (!node.kind || node.kind === "text" || node.kind === "drawing");
  }
  function isBarrierNode(node) {
    return Boolean(node) && (node.kind === "line" || node.barrier === true);
  }
  function ellipseRhoAt(ellipse, x, y) {
    const dx = x - ellipse.cx;
    const dy = y - ellipse.cy;
    const cosR = Math.cos(ellipse.rotation);
    const sinR = Math.sin(ellipse.rotation);
    const localX = dx * cosR + dy * sinR;
    const localY = -dx * sinR + dy * cosR;
    return Math.hypot(localX / ellipse.rx, localY / ellipse.ry);
  }
  function nodeInsideEllipse(node, ellipse) {
    const strokes = node.strokes || [];
    return strokes.length > 0 && strokes.every((stroke) => ellipseContainsStroke(ellipse, stroke));
  }
  function textBaseline(node) {
    if (node && Number.isFinite(node.baseline)) {
      return node.baseline;
    }
    let bottom = -Infinity;
    for (const stroke of node && node.strokes || []) {
      if (stroke && stroke.bbox && Number.isFinite(stroke.bbox.maxY)) {
        bottom = Math.max(bottom, stroke.bbox.maxY);
      }
    }
    if (Number.isFinite(bottom)) {
      return bottom;
    }
    return node && node.bbox && Number.isFinite(node.bbox.maxY) ? node.bbox.maxY : 0;
  }
  function strokeHasPointTime(stroke) {
    return Boolean(stroke && Array.isArray(stroke.points) && stroke.points.some((point) => Number.isFinite(point.t) && point.t > 0));
  }
  function textBaselines(node) {
    const baselines = [];
    if (node && Array.isArray(node.lines)) {
      for (const line of node.lines) {
        if (line && Number.isFinite(line.baseline)) {
          baselines.push(line.baseline);
        }
      }
    }
    if (baselines.length === 0) {
      baselines.push(textBaseline(node));
    }
    return baselines;
  }
  function baselineDistance(a, b) {
    let best = Infinity;
    for (const baselineA of textBaselines(a)) {
      for (const baselineB of textBaselines(b)) {
        best = Math.min(best, Math.abs(baselineA - baselineB));
      }
    }
    return best;
  }
  function textNodeTimeGap(a, b) {
    let best = Infinity;
    for (const strokeA of a && a.strokes || []) {
      if (!strokeHasPointTime(strokeA)) {
        continue;
      }
      for (const strokeB of b && b.strokes || []) {
        if (!strokeHasPointTime(strokeB)) {
          continue;
        }
        const gap = strokeTimeGap(strokeA, strokeB);
        if (gap < best) {
          best = gap;
          if (best === 0) {
            return 0;
          }
        }
      }
    }
    return best;
  }
  function shouldBridgeTextNodes(a, b, options) {
    if (!a || !b || a.kind !== "text" || b.kind !== "text") {
      return false;
    }
    const xRadius = Number.isFinite(options.bridgeXRadiusPx) ? options.bridgeXRadiusPx : 0;
    const yRadius = Number.isFinite(options.bridgeYRadiusPx) ? options.bridgeYRadiusPx : 0;
    const maxTimeGap = Number.isFinite(options.bridgeTimeGapMs) ? options.bridgeTimeGapMs : 0;
    if (xRadius <= 0 || yRadius <= 0 || maxTimeGap <= 0) {
      return false;
    }
    const dx = bboxGapX(a.bbox, b.bbox);
    const dy = baselineDistance(a, b);
    if ((dx / xRadius) ** 2 + (dy / yRadius) ** 2 > 1) {
      return false;
    }
    const timeGap = textNodeTimeGap(a, b);
    return Number.isFinite(timeGap) && timeGap <= maxTimeGap;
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
    if (typeof source.primitive === "string") {
      target.primitive = source.primitive;
    }
    if (Number.isFinite(source.angle)) {
      target.angle = source.angle;
    }
    if (typeof source.barrier === "boolean") {
      target.barrier = source.barrier;
    }
    if (source.ellipse && Number.isFinite(source.ellipse.cx) && Number.isFinite(source.ellipse.cy) && Number.isFinite(source.ellipse.rx) && Number.isFinite(source.ellipse.ry) && Number.isFinite(source.ellipse.rotation)) {
      target.ellipse = {
        cx: source.ellipse.cx,
        cy: source.ellipse.cy,
        rx: source.ellipse.rx,
        ry: source.ellipse.ry,
        rotation: source.ellipse.rotation
      };
    }
    if (source.renderMode === "text" || source.renderMode === "ink") {
      target.renderMode = source.renderMode;
    }
    if (typeof source.recognizedText === "string") {
      target.recognizedText = source.recognizedText;
    }
    if (source.recognition && typeof source.recognition === "object") {
      target.recognition = {
        provider: typeof source.recognition.provider === "string" ? source.recognition.provider : null,
        language: typeof source.recognition.language === "string" ? source.recognition.language : null,
        confidence: Number.isFinite(source.recognition.confidence) ? source.recognition.confidence : null,
        createdAt: Number.isFinite(source.recognition.createdAt) ? source.recognition.createdAt : Date.now(),
        candidates: Array.isArray(source.recognition.candidates) ? source.recognition.candidates.filter((item) => typeof item === "string") : []
      };
    }
  }

  class GraphiteDocument {
    constructor(options = {}) {
      this.cellSize = Number.isFinite(options.cellSize) ? options.cellSize : DEFAULT_CELL_SIZE;
      this.paddingCells = Number.isFinite(options.paddingCells) ? Math.max(0, Math.round(options.paddingCells)) : DEFAULT_PADDING_CELLS;
      this.smoothingCells = Number.isFinite(options.smoothingCells) ? Math.max(0, Math.round(options.smoothingCells)) : DEFAULT_SMOOTHING_CELLS;
      this.blockingMaxGapCells = Number.isFinite(options.blockingMaxGapCells) ? Math.max(0, Math.round(options.blockingMaxGapCells)) : DEFAULT_BLOCKING_MAX_GAP_CELLS;
      this.grid = new VDBGrid(this.cellSize);
      this.wetStrokes = [];
      this.nodes = [];
      this.wetIndex = new Map;
      this.nodeIndex = new Map;
      this.barrierCells = new Set;
      this.mergeOptions = {};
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
    setNodeText(nodeId, text, meta = {}) {
      const node = this.getNode(nodeId);
      if (!node || typeof text !== "string" || text.trim().length === 0) {
        return false;
      }
      const nextText = text.trim();
      const provider = typeof meta.provider === "string" ? meta.provider : null;
      const language = typeof meta.language === "string" ? meta.language : null;
      if (node.renderMode === "text" && node.recognizedText === nextText && node.recognition && node.recognition.provider === provider && node.recognition.language === language) {
        return false;
      }
      node.renderMode = "text";
      node.recognizedText = nextText;
      node.recognition = {
        provider,
        language,
        confidence: Number.isFinite(meta.confidence) ? meta.confidence : null,
        createdAt: Number.isFinite(meta.createdAt) ? meta.createdAt : Date.now(),
        candidates: Array.isArray(meta.candidates) ? meta.candidates.filter((item) => typeof item === "string") : []
      };
      return true;
    }
    clearNodeText(nodeId) {
      const node = this.getNode(nodeId);
      if (!node || node.renderMode !== "text") {
        return false;
      }
      node.renderMode = "ink";
      delete node.recognizedText;
      delete node.recognition;
      return true;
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
      if (Number.isFinite(options.blockingMaxGapCells) && options.blockingMaxGapCells >= 0 && Math.round(options.blockingMaxGapCells) !== this.blockingMaxGapCells) {
        this.blockingMaxGapCells = Math.max(0, Math.round(options.blockingMaxGapCells));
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
      this.barrierCells.clear();
      for (const stroke of this.wetStrokes) {
        this.wetIndex.set(stroke.id, stroke);
        this.grid.registerStroke(stroke.id, stroke.points);
        if (stroke.barrier === true || stroke.primitive === "line") {
          for (const key of this.grid.getOwnerCells(stroke.id)) {
            this.barrierCells.add(key);
          }
        }
      }
      for (const node of this.nodes) {
        if (!isBarrierNode(node)) {
          continue;
        }
        for (const key of this.computeNodeCells(node, { applyBarriers: false })) {
          this.barrierCells.add(key);
        }
      }
      const paddingCells = this.getPaddingCells();
      for (const node of this.nodes) {
        this.nodeIndex.set(node.id, node);
        const cells = this.computeNodeCells(node);
        node.vdb = {
          cellSize: this.cellSize,
          paddingCells,
          cells: cellPairs(cells),
          boundary: cellPairs(extractBoundary(this.nodeBoundaryCells(node, cells, paddingCells)))
        };
        this.grid.registerCells(node.id, cells);
      }
    }
    computeNodeCells(node, options = {}) {
      let cells = new Set;
      for (const stroke of node.strokes || []) {
        for (const key of rasterizeStroke(stroke.points, this.cellSize)) {
          cells.add(key);
        }
      }
      if (cells.size > 0) {
        if (options.applySmoothing !== false && !isBarrierNode(node) && this.smoothingCells > 0) {
          cells = closeCellSet(cells, this.smoothingCells);
        }
      } else if (node.vdb && Array.isArray(node.vdb.cells) && Number.isFinite(node.vdb.cellSize) && node.vdb.cellSize === this.cellSize) {
        cells = pairsToCellSet(node.vdb.cells);
      }
      if (options.applyBlocking !== false && !isBarrierNode(node) && this.blockingMaxGapCells > 0 && cells.size > 0) {
        cells = blockCellSet(cells, {
          maxGapCells: this.blockingMaxGapCells,
          passes: BLOCKING_PASSES
        });
      }
      if (options.applyBarriers !== false && !isBarrierNode(node) && this.barrierCells.size > 0) {
        for (const key of this.barrierCells) {
          cells.delete(key);
        }
      }
      if (options.applyEllipseClip !== false && !isBarrierNode(node) && cells.size > 0) {
        for (const ellipseNode of this.nodes) {
          if (ellipseNode === node || ellipseNode.primitive !== "ellipse" || !ellipseNode.ellipse || !nodeInsideEllipse(node, ellipseNode.ellipse)) {
            continue;
          }
          for (const key of Array.from(cells)) {
            const [cx, cy] = parseCellKey(key);
            const x = (cx + 0.5) * this.cellSize;
            const y = (cy + 0.5) * this.cellSize;
            if (ellipseRhoAt(ellipseNode.ellipse, x, y) > 1) {
              cells.delete(key);
            }
          }
        }
      }
      return cells;
    }
    getNodeOccupiedCells(node) {
      return this.computeNodeCells(node);
    }
    barrierBlocksBridge(a, b) {
      if (this.barrierCells.size === 0 || !a || !b || !a.bbox || !b.bbox) {
        return false;
      }
      const bbox = {
        minX: Math.min(a.bbox.minX, b.bbox.minX),
        minY: Math.min(a.bbox.minY, b.bbox.minY),
        maxX: Math.max(a.bbox.maxX, b.bbox.maxX),
        maxY: Math.max(a.bbox.maxY, b.bbox.maxY)
      };
      const minCx = Math.floor(bbox.minX / this.cellSize);
      const minCy = Math.floor(bbox.minY / this.cellSize);
      const maxCx = Math.floor(bbox.maxX / this.cellSize);
      const maxCy = Math.floor(bbox.maxY / this.cellSize);
      for (const key of this.barrierCells) {
        const [cx, cy] = parseCellKey(key);
        if (cx >= minCx && cx <= maxCx && cy >= minCy && cy <= maxCy) {
          return true;
        }
      }
      return false;
    }
    nodeBoundaryCells(node, cells, paddingCells) {
      const field = dilateCellSet(cells, paddingCells);
      if (!isBarrierNode(node)) {
        for (const key of this.barrierCells) {
          field.delete(key);
        }
      }
      return field;
    }
    getWetVdbPreview() {
      const contentCells = new Set;
      const barrierCells = new Set;
      for (const stroke of this.wetStrokes) {
        const target = stroke.barrier === true || stroke.primitive === "line" ? barrierCells : contentCells;
        for (const key of this.grid.getOwnerCells(stroke.id)) {
          target.add(key);
        }
      }
      const cutCells = new Set(this.barrierCells);
      for (const key of barrierCells) {
        cutCells.add(key);
      }
      for (const key of cutCells) {
        contentCells.delete(key);
      }
      const paddingCells = this.getPaddingCells();
      const contentField = dilateCellSet(contentCells, paddingCells);
      for (const key of cutCells) {
        contentField.delete(key);
      }
      return {
        cellSize: this.cellSize,
        paddingCells,
        boundary: cellPairs(extractBoundary(contentField)),
        barrierBoundary: cellPairs(extractBoundary(dilateCellSet(barrierCells, paddingCells)))
      };
    }
    mergeContentNodesByFieldOverlap(options = this.mergeOptions) {
      const contentNodes = this.nodes.filter((node) => isContentNode(node));
      if (contentNodes.length < 2) {
        return { merged: 0, idMap: new Map, affectedIds: new Set };
      }
      const paddingCells = this.getPaddingCells();
      const barrierField = dilateCellSet(this.barrierCells, paddingCells);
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
        const cells = this.computeNodeCells(node, { applyBlocking: false });
        occupiedById.set(node.id, cells);
        const field = dilateCellSet(cells, paddingCells);
        for (const key of field) {
          if (barrierField.has(key)) {
            continue;
          }
          const owner = cellOwner.get(key);
          if (owner === undefined) {
            cellOwner.set(key, i);
          } else if (owner !== i) {
            union(owner, i);
          }
        }
      }
      for (let i = 0;i < contentNodes.length; i += 1) {
        for (let j = i + 1;j < contentNodes.length; j += 1) {
          if (!this.barrierBlocksBridge(contentNodes[i], contentNodes[j]) && shouldBridgeTextNodes(contentNodes[i], contentNodes[j], options)) {
            union(i, j);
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
        const allRenderedText = group.every((node) => node.renderMode === "text" && typeof node.recognizedText === "string");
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
        if (allRenderedText) {
          const recognition = group.find((node) => node.recognition);
          mergedNode.renderMode = "text";
          mergedNode.recognizedText = group.map((node) => node.recognizedText).join(`
`);
          if (recognition) {
            mergedNode.recognition = { ...recognition.recognition };
          }
        }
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
      const boundary = extractBoundary(this.nodeBoundaryCells(node, cells, paddingCells));
      node.vdb = {
        cellSize: this.cellSize,
        paddingCells,
        cells: cellPairs(cells),
        boundary: cellPairs(boundary)
      };
      this.nodes.push(node);
      this.nodeIndex.set(node.id, node);
      this.grid.registerCells(node.id, cells);
      if (isBarrierNode(node)) {
        this.rebuildIndexesAndGrid();
      }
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
      if (isBarrierNode(node)) {
        this.rebuildIndexesAndGrid();
      }
      return node;
    }
    createBakeRecord(clusters, options = {}) {
      const paddingCells = Number.isFinite(options.paddingCells) ? Math.max(0, Math.round(options.paddingCells)) : this.getPaddingCells();
      const nodes = [];
      const strokes = [];
      for (const cluster of clusters) {
        const descriptor = cluster && !Array.isArray(cluster) && Array.isArray(cluster.strokes) ? cluster : null;
        const clusterStrokes2 = descriptor ? descriptor.strokes : cluster;
        if (!Array.isArray(clusterStrokes2) || clusterStrokes2.length === 0) {
          continue;
        }
        const kind = descriptor && typeof descriptor.kind === "string" ? descriptor.kind : "drawing";
        const meta = descriptor && descriptor.meta && typeof descriptor.meta === "object" ? descriptor.meta : {};
        const occupied = new Set;
        for (const stroke of clusterStrokes2) {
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
        const bbox = bboxOfStrokes(clusterStrokes2);
        const node = {
          id: createId("node"),
          kind,
          strokes: clusterStrokes2.slice(),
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
        for (const stroke of clusterStrokes2) {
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
    getEllipseContentGroups(wetStrokes = this.wetStrokes) {
      const groups = [];
      const addGroup = (strokes, node = { strokes }) => {
        if (strokes.length === 0)
          return;
        const cells = this.computeNodeCells(node, {
          applyBarriers: false,
          applyEllipseClip: false
        });
        groups.push({
          strokes,
          vdb: { cellSize: this.cellSize, cells: cellPairs(cells) }
        });
      };
      for (const node of this.nodes) {
        addGroup(node.strokes || [], node);
      }
      const wetContent = wetStrokes.filter((stroke) => stroke.barrier !== true && !stroke.primitive);
      const clusters = clusterStrokes(wetContent, {
        xRadiusFast: this.mergeOptions.bridgeXRadiusPx,
        yRadius: this.mergeOptions.bridgeYRadiusPx,
        fastTimeGapMs: this.mergeOptions.bridgeTimeGapMs,
        cellSize: this.cellSize
      });
      for (const strokes of clusters)
        addGroup(strokes);
      for (const stroke of wetStrokes) {
        if (stroke.barrier === true || stroke.primitive)
          addGroup([stroke]);
      }
      return groups;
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
    DEFAULT_BLOCKING_MAX_GAP_CELLS,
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
  var { expandEllipseToStrokes, extractPrimitives } = require_primitives();
  var { computeBBox, rasterizeStroke } = require_geometry();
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
      const primitive = extractPrimitives(wetStrokes, {
        cellSize: this.options.cellSize,
        lineMinVoxels: this.options.lineMinVoxels,
        ellipseSensitivity: this.options.ellipseSensitivity
      });
      const ellipseGroups = primitive.shapes.some((item) => item.shape.kind === "ellipse") ? this.document.getEllipseContentGroups(primitive.textStrokes.concat(primitive.lines.concat(primitive.shapes).map((item) => item.stroke))) : [];
      const ellipseContent = ellipseGroups.flatMap((group) => group.strokes);
      for (const item of primitive.shapes) {
        if (item.shape.kind !== "ellipse" || !item.shape.ellipse) {
          continue;
        }
        const content = ellipseContent.filter((stroke) => stroke.id !== item.stroke.id);
        const expanded = expandEllipseToStrokes(item.shape.ellipse, content, {
          baseEllipse: item.stroke.ellipseBase || item.shape.ellipse,
          groups: ellipseGroups
        });
        if (expanded.ellipse.rx <= item.shape.ellipse.rx + 0.01 && expanded.ellipse.ry <= item.shape.ellipse.ry + 0.01) {
          continue;
        }
        item.shape = {
          ...item.shape,
          ellipse: expanded.ellipse,
          points: expanded.points,
          bbox: computeBBox(expanded.points)
        };
        item.stroke = {
          ...item.stroke,
          points: expanded.points,
          bbox: item.shape.bbox,
          ellipse: expanded.ellipse
        };
      }
      const barrierCells = new Set(this.document.barrierCells);
      for (const item of primitive.lines.concat(primitive.shapes)) {
        for (const key of rasterizeStroke(item.stroke.points, this.document.cellSize)) {
          barrierCells.add(key);
        }
      }
      const classified = this.structuralModifiersEnabled ? classifyWetStrokes(primitive.textStrokes, this.classifierOptions) : { textStrokes: primitive.textStrokes, structural: [] };
      const clusters = classified.textStrokes.length > 0 ? clusterStrokes(classified.textStrokes, {
        ...this.clusterOptions,
        grid: this.document.grid,
        barrierCells,
        cellSize: this.document.cellSize
      }) : [];
      const lineDescriptors = primitive.lines.map(({ stroke, line }) => ({
        strokes: [stroke],
        kind: "line",
        meta: {
          primitive: "line",
          angle: line.angle,
          barrier: true,
          length: line.length,
          straightness: line.straightness
        }
      }));
      const shapeDescriptors = primitive.shapes.map(({ stroke, shape }) => ({
        strokes: [stroke],
        kind: "shape",
        meta: {
          primitive: shape.kind,
          barrier: true,
          closed: shape.closed,
          speed: shape.speed,
          speedFactor: shape.speedFactor,
          ellipse: shape.ellipse || null
        }
      }));
      const textDescriptors = lineDescriptors.concat(shapeDescriptors).concat(clusters.map((strokes) => {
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
      }));
      const textRecord = textDescriptors.length > 0 ? this.document.createBakeRecord(textDescriptors, {
        paddingCells: this.paddingCells
      }) : EMPTY_RECORD;
      if (textRecord.nodes.length > 0) {
        this.document.applyBake(textRecord);
      }
      this.document.mergeContentNodesByFieldOverlap({
        lineTolerancePx: this.options.lineTolerancePx,
        bridgeXRadiusPx: this.options.clusterXRadiusFast,
        bridgeYRadiusPx: this.options.clusterYRadius,
        bridgeTimeGapMs: this.options.fastTimeGapMs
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

// engine/snapping.js
var require_snapping = __commonJS((exports2, module2) => {
  var { computeBBox } = require_geometry();
  var {
    straightenLineStroke,
    straightenShapeStroke,
    simplifyPoints
  } = require_primitives();
  var OPEN_KINDS = new Set(["line", "angle", "open-rectangle"]);
  var SNAP_DISTANCE_PX = 18;
  var DIRECTION_COS = Math.cos(Math.PI / 6);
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
  function asPrimitive(stroke, options, target = false) {
    if (OPEN_KINDS.has(stroke.primitive) || stroke.primitive === "rectangle") {
      return stroke;
    }
    if (stroke.primitive || stroke.barrier)
      return null;
    const shape = straightenShapeStroke(stroke, options);
    if (shape)
      return shape.stroke;
    const cellSize = options.cellSize || 32;
    const minimum = target ? Math.max(48, cellSize * 1.5) : Math.max(16, cellSize * 0.5);
    const line = straightenLineStroke(stroke, { ...options, lineMinVoxels: minimum / cellSize });
    return line ? line.stroke : null;
  }
  function neighbour(points, index) {
    return points[index === 0 ? 1 : points.length - 2];
  }
  function allowsContinuation(stroke, index, direction) {
    const points = stroke.points;
    const end = points.length - 1;
    if (stroke.primitive === "rectangle" || index !== 0 && index !== end)
      return true;
    if (stroke.primitive === "open-rectangle") {
      return directionDot(vector(points[index], points[index === 0 ? end : 0]), direction) >= DIRECTION_COS;
    }
    if (stroke.primitive === "angle") {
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
      target,
      index,
      point: points[index],
      join: OPEN_KINDS.has(target.stroke.primitive) && (index === 0 || index === points.length - 1)
    }));
  }
  function moveEndpoint(points, index, anchor, locked) {
    const adjacent = index === 0 ? 1 : points.length - 2;
    const edge = vector(points[index], points[adjacent]);
    const delta = vector(points[index], anchor);
    points[index] = { ...points[index], x: anchor.x, y: anchor.y };
    if (locked.has(adjacent))
      return;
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
    const locked = new Set;
    if (start) {
      moveEndpoint(points, 0, start.point, locked);
      locked.add(0);
    }
    if (end)
      moveEndpoint(points, last, end.point, locked);
    for (let index = 1;index < points.length; index += 1) {
      if (distance(points[index - 1], points[index]) < 8 || directionDot(vector(stroke.points[index - 1], stroke.points[index]), vector(points[index - 1], points[index])) < DIRECTION_COS)
        return null;
    }
    return points;
  }
  function oriented(points, firstIndex) {
    return firstIndex === 0 ? points : points.slice().reverse();
  }
  function partialRectangle(stroke) {
    const points = simplifyPoints(stroke.points, 1);
    if (points.length !== 5)
      return null;
    let turnSign = 0;
    for (let index = 1;index < points.length; index += 1) {
      const edge = vector(points[index - 1], points[index]);
      if (Math.min(Math.abs(edge.x), Math.abs(edge.y)) > 1 || Math.hypot(edge.x, edge.y) < 8)
        return null;
      if (index < 2)
        continue;
      const previous = vector(points[index - 2], points[index - 1]);
      const turn = previous.x * edge.y - previous.y * edge.x;
      if (Math.abs(directionDot(previous, edge)) > 0.1 || turnSign && Math.sign(turn) !== turnSign)
        return null;
      turnSign = Math.sign(turn);
    }
    const first = points[0];
    const last = points[points.length - 1];
    const missing = vector(last, first);
    const incoming = vector(points[points.length - 2], last);
    if (directionDot(incoming, missing) < DIRECTION_COS)
      return null;
    return { ...stroke, primitive: "open-rectangle", barrier: true, points, bbox: computeBBox(points) };
  }
  function mergePaths(stroke, points, start, end, options) {
    const a = start && start.join ? start : null;
    const b = end && end.join ? end : null;
    if (!a && !b)
      return null;
    let joined = points;
    const targets = [];
    if (a && b && a.target === b.target) {
      if (a.index === b.index)
        return null;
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
    const combined = { ...stroke, points: joined, bbox: computeBBox(joined) };
    const shape = straightenShapeStroke(combined, options);
    if (shape)
      return { stroke: shape.stroke, targets };
    const partial = partialRectangle(combined);
    if (partial)
      return { stroke: partial, targets };
    const line = straightenLineStroke(combined, { ...options, lineMinVoxels: 0 });
    return line ? { stroke: line.stroke, targets } : null;
  }
  function snapPrimitiveStroke(rawStroke, rawTargets, options = {}) {
    if (rawTargets.length === 0)
      return null;
    const stroke = asPrimitive(rawStroke, options);
    if (!stroke || !OPEN_KINDS.has(stroke.primitive))
      return null;
    const radius = Number.isFinite(options.snapDistancePx) ? Math.max(0, options.snapDistancePx) : SNAP_DISTANCE_PX;
    const ends = [stroke.points[0], stroke.points[stroke.points.length - 1]];
    const targets = rawTargets.filter((target) => {
      const bbox = target.stroke.bbox || computeBBox(target.stroke.points);
      return ends.some((point) => point.x >= bbox.minX - radius && point.x <= bbox.maxX + radius && point.y >= bbox.minY - radius && point.y <= bbox.maxY + radius);
    }).map((target) => ({
      ...target,
      stroke: asPrimitive(target.stroke, options, true)
    })).filter((target) => target.stroke);
    if (targets.length === 0)
      return null;
    const anchors = targets.flatMap(anchorsFor);
    const last = stroke.points.length - 1;
    const choices = [0, last].map((index) => {
      const point = stroke.points[index];
      const away = vector(point, neighbour(stroke.points, index));
      return anchors.filter((anchor) => {
        if (distance(point, anchor.point) > Math.min(radius, Math.hypot(away.x, away.y) * 0.4))
          return false;
        if (!allowsContinuation(anchor.target.stroke, anchor.index, away))
          return false;
        return !anchor.join || allowsContinuation(stroke, index, vector(anchor.point, neighbour(anchor.target.stroke.points, anchor.index)));
      }).sort((a, b) => distance(point, a.point) - distance(point, b.point)).slice(0, 6);
    });
    let best = null;
    for (const start of choices[0].concat(null)) {
      for (const end of choices[1].concat(null)) {
        if (!start && !end)
          continue;
        if (start && end && distance(start.point, end.point) < 8)
          continue;
        const points = snapPoints(stroke, start, end);
        if (!points)
          continue;
        const merged = mergePaths(stroke, points, start, end, options);
        const snapped = { ...stroke, points, bbox: computeBBox(points) };
        const count = Number(Boolean(start)) + Number(Boolean(end));
        const score = count * 100 + (merged ? 25 : 0) - (start ? distance(stroke.points[0], start.point) : 0) - (end ? distance(stroke.points[last], end.point) : 0);
        if (!best || score > best.score) {
          best = { score, stroke: merged ? merged.stroke : snapped, targets: merged ? merged.targets : [] };
        }
      }
    }
    if (best && best.stroke.primitive === "line") {
      const [a, b] = best.stroke.points;
      best.stroke.angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI % 180 + 180) % 180;
    }
    return best;
  }
  module2.exports = { snapPrimitiveStroke };
});

// engine/index.js
var require_engine = __commonJS((exports2, module2) => {
  var { GraphiteDocument } = require_document();
  var { CompilePipeline } = require_pipeline();
  var { HistoryStack } = require_history();
  var {
    expandEllipseToStrokes,
    extractPrimitives
  } = require_primitives();
  var { computeBBox } = require_geometry();
  var { snapPrimitiveStroke } = require_snapping();
  var ENGINE_DEFAULTS = {
    cellSize: 32,
    clusterXRadiusFast: 64,
    clusterXRadiusSlow: 24,
    clusterYRadius: 20,
    fastTimeGapMs: 400,
    lineTolerancePx: 16,
    lineMinVoxels: 12,
    ellipseSensitivity: 1,
    paddingCells: 0,
    smoothingCells: 2,
    blockingMaxGapCells: 16,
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
        lineMinVoxels: pickNumber(options.lineMinVoxels, ENGINE_DEFAULTS.lineMinVoxels),
        ellipseSensitivity: pickNumber(options.ellipseSensitivity, ENGINE_DEFAULTS.ellipseSensitivity),
        paddingCells: Math.max(0, pickNumber(options.paddingCells, ENGINE_DEFAULTS.paddingCells)),
        smoothingCells: Math.max(0, pickNumber(options.smoothingCells, ENGINE_DEFAULTS.smoothingCells)),
        blockingMaxGapCells: Math.max(0, pickNumber(options.blockingMaxGapCells, ENGINE_DEFAULTS.blockingMaxGapCells)),
        historyLimit: pickNumber(options.historyLimit, ENGINE_DEFAULTS.historyLimit),
        structuralModifiers: typeof options.structuralModifiers === "boolean" ? options.structuralModifiers : ENGINE_DEFAULTS.structuralModifiers,
        classifier: options.classifier && typeof options.classifier === "object" ? options.classifier : {},
        binding: options.binding && typeof options.binding === "object" ? options.binding : {}
      };
      this.history = new HistoryStack(this.options.historyLimit);
      this.document = new GraphiteDocument({
        cellSize: this.options.cellSize,
        paddingCells: this.options.paddingCells,
        smoothingCells: this.options.smoothingCells,
        blockingMaxGapCells: this.options.blockingMaxGapCells
      });
      this.document.mergeOptions = this.getMergeOptions();
      this.pipeline = this.createPipeline();
    }
    getMergeOptions() {
      return {
        lineTolerancePx: this.options.lineTolerancePx,
        bridgeXRadiusPx: this.options.clusterXRadiusFast,
        bridgeYRadiusPx: this.options.clusterYRadius,
        bridgeTimeGapMs: this.options.fastTimeGapMs
      };
    }
    createPipeline() {
      return new CompilePipeline({
        document: this.document,
        options: this.options
      });
    }
    configure(options = {}) {
      const previousMergeOptions = { ...this.document.mergeOptions || {} };
      if (Number.isFinite(options.cellSize)) {
        this.options.cellSize = options.cellSize;
      }
      if (Number.isFinite(options.paddingCells)) {
        this.options.paddingCells = Math.max(0, options.paddingCells);
      }
      if (Number.isFinite(options.smoothingCells)) {
        this.options.smoothingCells = Math.max(0, options.smoothingCells);
      }
      if (Number.isFinite(options.blockingMaxGapCells)) {
        this.options.blockingMaxGapCells = Math.max(0, options.blockingMaxGapCells);
      }
      if (Number.isFinite(options.clusterXRadiusFast)) {
        this.options.clusterXRadiusFast = Math.max(1, options.clusterXRadiusFast);
      }
      if (Number.isFinite(options.clusterXRadiusSlow)) {
        this.options.clusterXRadiusSlow = Math.max(1, options.clusterXRadiusSlow);
      }
      if (Number.isFinite(options.clusterYRadius)) {
        this.options.clusterYRadius = Math.max(1, options.clusterYRadius);
      }
      if (Number.isFinite(options.fastTimeGapMs)) {
        this.options.fastTimeGapMs = Math.max(0, options.fastTimeGapMs);
      }
      if (Number.isFinite(options.lineTolerancePx)) {
        this.options.lineTolerancePx = Math.max(1, options.lineTolerancePx);
      }
      if (Number.isFinite(options.lineMinVoxels)) {
        this.options.lineMinVoxels = Math.max(1, options.lineMinVoxels);
      }
      if (Number.isFinite(options.ellipseSensitivity)) {
        this.options.ellipseSensitivity = Math.max(0.5, Math.min(2, options.ellipseSensitivity));
      }
      this.document.mergeOptions = this.getMergeOptions();
      const mergeOptionsChanged = Object.keys(this.document.mergeOptions).some((key) => this.document.mergeOptions[key] !== previousMergeOptions[key]);
      let changed = this.document.configure({
        cellSize: this.options.cellSize,
        paddingCells: this.options.paddingCells,
        smoothingCells: this.options.smoothingCells,
        blockingMaxGapCells: this.options.blockingMaxGapCells
      });
      if (mergeOptionsChanged) {
        this.document.mergeContentNodesByFieldOverlap();
        changed = true;
      }
      this.pipeline = this.createPipeline();
      return changed;
    }
    load(raw) {
      this.document = GraphiteDocument.fromJSON(raw, {
        cellSize: this.options.cellSize,
        paddingCells: this.options.paddingCells,
        smoothingCells: this.options.smoothingCells,
        blockingMaxGapCells: this.options.blockingMaxGapCells
      });
      this.document.mergeOptions = this.getMergeOptions();
      this.document.rebuildIndexesAndGrid();
      this.document.mergeContentNodesByFieldOverlap();
      this.pipeline = this.createPipeline();
      this.history.clear();
      return {
        canvasHeight: this.document.canvasHeight,
        wetStrokes: this.document.wetStrokes.length,
        nodes: this.document.nodes.length
      };
    }
    preparePrimitiveStrokes() {
      let changed = 0;
      const primitive = extractPrimitives(this.document.wetStrokes, this.options);
      for (const item of primitive.lines.concat(primitive.shapes)) {
        const stroke = this.document.getWetStroke(item.stroke.id);
        if (stroke === item.stroke)
          continue;
        Object.assign(stroke, item.stroke);
        changed += 1;
      }
      const groups = primitive.shapes.some((item) => item.shape.kind === "ellipse") ? this.document.getEllipseContentGroups() : [];
      const contentStrokes = groups.flatMap((group) => group.strokes);
      for (const stroke of this.document.wetStrokes) {
        if (stroke.primitive !== "ellipse" || !stroke.ellipse) {
          continue;
        }
        stroke.ellipseBase = stroke.ellipseBase || { ...stroke.ellipse };
        const expanded = expandEllipseToStrokes(stroke.ellipse, contentStrokes.filter((item) => item.id !== stroke.id), {
          baseEllipse: stroke.ellipseBase,
          groups
        });
        if (expanded.ellipse.rx <= stroke.ellipse.rx + 0.01 && expanded.ellipse.ry <= stroke.ellipse.ry + 0.01) {
          continue;
        }
        stroke.ellipse = expanded.ellipse;
        stroke.points = expanded.points;
        stroke.bbox = computeBBox(expanded.points);
        changed += 1;
      }
      if (changed > 0) {
        this.document.rebuildIndexesAndGrid();
      }
      return changed;
    }
    getWetVdbPreview() {
      return this.document.getWetVdbPreview();
    }
    addStroke(rawPoints, meta = {}) {
      let stroke = this.document.createStroke(rawPoints, meta);
      if (!stroke) {
        return null;
      }
      const before = this.document.captureState();
      const targets = this.document.wetStrokes.map((item) => ({ stroke: item }));
      for (const node of this.document.nodes) {
        if ((node.kind === "line" || node.kind === "shape") && node.strokes.length === 1) {
          targets.push({ node, stroke: { ...node.strokes[0], primitive: node.primitive || node.strokes[0].primitive } });
        }
      }
      const snapped = snapPrimitiveStroke(stroke, targets, this.options);
      if (snapped) {
        stroke = snapped.stroke;
        for (const target of snapped.targets) {
          if (!target.node)
            this.document.removeWetStroke(target.stroke.id);
        }
      }
      const saved = snapped ? snapped.targets.filter((target) => target.node) : [];
      if (saved.length > 0) {
        const node = saved[0].node;
        node.strokes = [stroke];
        node.bbox = stroke.bbox;
        node.primitive = stroke.primitive;
        node.kind = stroke.primitive === "line" ? "line" : "shape";
        node.barrier = true;
        node.closed = stroke.primitive === "rectangle";
        if (stroke.primitive === "line")
          node.angle = stroke.angle;
        else
          delete node.angle;
        const replacedIds = new Set(saved.slice(1).map((target) => target.node.id));
        this.document.nodes = this.document.nodes.filter((item) => !replacedIds.has(item.id));
        for (const item of this.document.nodes) {
          for (const key of ["targetNodeId", "fromNodeId", "toNodeId"]) {
            if (replacedIds.has(item[key]))
              item[key] = node.id;
          }
          if (item.targetNodeId === node.id)
            item.targetLineId = null;
          for (const key of ["groupedNodeIds", "enclosedNodeIds"]) {
            if (Array.isArray(item[key]))
              item[key] = Array.from(new Set(item[key].map((id) => replacedIds.has(id) ? node.id : id)));
          }
        }
      } else {
        this.document.addWetStroke(stroke);
      }
      if (snapped)
        this.document.rebuildIndexesAndGrid();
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
    setNodeText(nodeId, text, meta = {}) {
      const before = this.document.captureState();
      if (!this.document.setNodeText(nodeId, text, meta)) {
        return false;
      }
      this.history.record({
        label: "recognize",
        before,
        after: this.document.captureState()
      });
      return true;
    }
    setNodesText(items) {
      if (!Array.isArray(items) || items.length === 0) {
        return false;
      }
      const before = this.document.captureState();
      let changed = false;
      for (const item of items) {
        if (!item || typeof item.nodeId !== "string") {
          continue;
        }
        if (this.document.setNodeText(item.nodeId, item.text, item.meta || {})) {
          changed = true;
        }
      }
      if (!changed) {
        return false;
      }
      this.history.record({
        label: "recognize",
        before,
        after: this.document.captureState()
      });
      return true;
    }
    clearNodeText(nodeId) {
      const before = this.document.captureState();
      if (!this.document.clearNodeText(nodeId)) {
        return false;
      }
      this.history.record({
        label: "restore-ink",
        before,
        after: this.document.captureState()
      });
      return true;
    }
    clearNodesText(nodeIds) {
      if (!Array.isArray(nodeIds) || nodeIds.length === 0) {
        return false;
      }
      const before = this.document.captureState();
      let changed = false;
      for (const nodeId of nodeIds) {
        if (this.document.clearNodeText(nodeId)) {
          changed = true;
        }
      }
      if (!changed) {
        return false;
      }
      this.history.record({
        label: "restore-ink",
        before,
        after: this.document.captureState()
      });
      return true;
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
  var { Notice, PluginSettingTab, Setting } = require("obsidian");
  var { ENGINE_DEFAULTS } = require_engine();
  var DEFAULT_DEBUG_SETTINGS = {
    cellSize: ENGINE_DEFAULTS.cellSize,
    paddingCells: ENGINE_DEFAULTS.paddingCells,
    smoothingCells: ENGINE_DEFAULTS.smoothingCells,
    blockingMaxGapCells: ENGINE_DEFAULTS.blockingMaxGapCells,
    clusterXRadiusFast: ENGINE_DEFAULTS.clusterXRadiusFast,
    clusterXRadiusSlow: ENGINE_DEFAULTS.clusterXRadiusSlow,
    clusterYRadius: ENGINE_DEFAULTS.clusterYRadius,
    fastTimeGapMs: ENGINE_DEFAULTS.fastTimeGapMs,
    lineTolerancePx: ENGINE_DEFAULTS.lineTolerancePx,
    lineMinVoxels: ENGINE_DEFAULTS.lineMinVoxels,
    ellipseSensitivity: ENGINE_DEFAULTS.ellipseSensitivity,
    recognitionLanguage: "auto"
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
      new Setting(containerEl).setName("Блокировка VDB: макс. щель (воксели)").setDesc("Заполняет L-углы и горизонтальные/вертикальные щели до указанной длины.").addSlider((slider) => {
        slider.setLimits(0, 16, 1).setValue(this.plugin.debugSettings.blockingMaxGapCells).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ blockingMaxGapCells: value });
        });
      });
      containerEl.createEl("h3", { text: "Кластеризация" });
      new Setting(containerEl).setName("Горизонтальный радиус: быстро (px)").setDesc("Радиус по горизонтали, если следующий штрих начат в пределах быстрой паузы.").addSlider((slider) => {
        slider.setLimits(24, 120, 4).setValue(this.plugin.debugSettings.clusterXRadiusFast).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ clusterXRadiusFast: value });
        });
      });
      new Setting(containerEl).setName("Горизонтальный радиус: пауза (px)").setDesc("Радиус по горизонтали после более длинной паузы между штрихами.").addSlider((slider) => {
        slider.setLimits(12, 80, 2).setValue(this.plugin.debugSettings.clusterXRadiusSlow).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ clusterXRadiusSlow: value });
        });
      });
      new Setting(containerEl).setName("Вертикальный радиус (px)").setDesc("Вертикальное расстояние, при котором штрихи ещё считаются одной строкой.").addSlider((slider) => {
        slider.setLimits(8, 40, 2).setValue(this.plugin.debugSettings.clusterYRadius).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ clusterYRadius: value });
        });
      });
      new Setting(containerEl).setName("Быстрая пауза (мс)").setDesc("Пауза после отпускания пера, в течение которой действует быстрый горизонтальный радиус.").addSlider((slider) => {
        slider.setLimits(100, 1000, 50).setValue(this.plugin.debugSettings.fastTimeGapMs).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ fastTimeGapMs: value });
        });
      });
      new Setting(containerEl).setName("Допуск строки (px)").setDesc("Насколько низ штриха может отличаться, чтобы попасть в ту же строку.").addSlider((slider) => {
        slider.setLimits(8, 32, 2).setValue(this.plugin.debugSettings.lineTolerancePx).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ lineTolerancePx: value });
        });
      });
      new Setting(containerEl).setName("Линия: мин. длина (воксели)").setDesc("Кривая длиннее этого порога заменяется прямой, если она похожа на линию.").addSlider((slider) => {
        slider.setLimits(4, 32, 1).setValue(this.plugin.debugSettings.lineMinVoxels).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ lineMinVoxels: value });
        });
      });
      new Setting(containerEl).setName("Эллипс: чувствительность").setDesc("Больше значение — эллипс распознаётся при более сильном дрожании и нахлёсте.").addSlider((slider) => {
        slider.setLimits(0.5, 2, 0.1).setValue(this.plugin.debugSettings.ellipseSensitivity).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ ellipseSensitivity: value });
        });
      });
      if (this.plugin.recognitionEnabled) {
        containerEl.createEl("h3", { text: "Распознавание" });
        new Setting(containerEl).setName("Язык рукописи").setDesc("Авто выбирает русский или английский по кандидатам распознавания.").addDropdown((dropdown) => {
          dropdown.addOptions({
            auto: "Авто",
            ru: "Русский",
            en: "English"
          }).setValue(this.plugin.debugSettings.recognitionLanguage || "auto").onChange((value) => {
            this.plugin.setDebugSettings({ recognitionLanguage: value });
          });
        });
        new Setting(containerEl).setName("Windows Ink helper").setDesc("Локальное распознавание работает без сети. Проверьте, что helper собран.").addButton((button) => {
          button.setButtonText("Проверить").onClick(() => {
            new Notice(this.plugin.isRecognitionAvailable() ? "Windows Ink helper готов." : "Windows Ink helper не найден. Соберите native/windows-ink-helper/build.ps1.");
          });
        }).addButton((button) => {
          button.setButtonText("Распознать лист").onClick(() => {
            const view = this.plugin.getActiveGraphiteView();
            if (!view) {
              new Notice("Откройте файл .gph или .graphite.");
              return;
            }
            view.recognizeText();
          });
        });
      }
      new Setting(containerEl).setName("Сбросить настройки").setDesc("Вернуть стандартные значения VDB и кластеризации.").addButton((button) => {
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

// src/recognition/index.js
var require_recognition = __commonJS((exports2, module2) => {
  var PROVIDER_ID = "windows-ink";
  var HELPER_RELATIVE_PATH = "native/windows-ink-helper/WindowsInkHelper.exe";
  var DEFAULT_TIMEOUT_MS = 15000;
  function getHelperPath(pluginDir) {
    return require("path").join(pluginDir, HELPER_RELATIVE_PATH);
  }
  function isAvailable(pluginDir) {
    if (typeof process === "undefined" || process.platform !== "win32") {
      return false;
    }
    try {
      return require("fs").existsSync(getHelperPath(pluginDir));
    } catch (error) {
      return false;
    }
  }
  function strokesForLine(node, line) {
    const byId = new Map;
    for (const stroke of node.strokes || []) {
      byId.set(stroke.id, stroke);
    }
    const ids = Array.isArray(line.strokeIds) ? line.strokeIds : [];
    const strokes = [];
    for (const id of ids) {
      const stroke = byId.get(id);
      if (stroke) {
        strokes.push(stroke);
      }
    }
    return strokes;
  }
  function buildLineInputs(node) {
    const lines = Array.isArray(node.lines) && node.lines.length > 0 ? node.lines : [
      {
        id: `${node.id || "node"}:line`,
        strokeIds: (node.strokes || []).map((stroke) => stroke.id),
        bbox: node.bbox
      }
    ];
    const output = [];
    for (const line of lines) {
      const strokes = strokesForLine(node, line);
      if (strokes.length === 0) {
        continue;
      }
      output.push({
        id: typeof line.id === "string" ? line.id : `${node.id || "node"}:line`,
        bbox: line.bbox || node.bbox,
        strokes: strokes.map((stroke) => ({
          points: (stroke.points || []).map((point) => [
            Number(point.x),
            Number(point.y),
            Number.isFinite(point.t) ? Number(point.t) : 0
          ])
        }))
      });
    }
    if (output.length === 0 && Array.isArray(node.strokes) && node.strokes.length > 0) {
      output.push({
        id: `${node.id || "node"}:line`,
        bbox: node.bbox,
        strokes: node.strokes.map((stroke) => ({
          points: (stroke.points || []).map((point) => [
            Number(point.x),
            Number(point.y),
            Number.isFinite(point.t) ? Number(point.t) : 0
          ])
        }))
      });
    }
    return output;
  }
  function countScript(text, pattern) {
    return (text.match(pattern) || []).length;
  }
  function scoreText(text, language) {
    if (!text) {
      return -1000;
    }
    const cyrillic = countScript(text, /[\u0400-\u04FF]/g);
    const latin = countScript(text, /[A-Za-z]/g);
    const letters = cyrillic + latin;
    if (letters === 0) {
      return -100;
    }
    const preferred = language === "ru" ? cyrillic : latin;
    const foreign = language === "ru" ? latin : cyrillic;
    return preferred * 2 - foreign + Math.min(letters, 40) * 0.01;
  }
  function chooseCandidate(results) {
    let best = null;
    for (const result of results) {
      const candidates = Array.isArray(result.candidates) ? result.candidates : [];
      if (candidates.length === 0) {
        continue;
      }
      const text = candidates[0];
      const score = scoreText(text, result.language);
      if (!best || score > best.score) {
        best = { text, score, language: result.language, candidates };
      }
    }
    return best;
  }
  function runHelper(pluginDir, payload, timeoutMs) {
    return new Promise((resolve, reject) => {
      const helperPath = getHelperPath(pluginDir);
      const { spawn } = require("child_process");
      const child = spawn(helperPath, [], {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"]
      });
      let stdout = "";
      let stderr = "";
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        child.kill();
        reject(new Error("Windows Ink helper timed out"));
      }, Number.isFinite(timeoutMs) ? timeoutMs : DEFAULT_TIMEOUT_MS);
      const finish = (error, value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (error) {
          reject(error);
        } else {
          resolve(value);
        }
      };
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", (error) => finish(error));
      child.on("close", (code) => {
        if (code !== 0) {
          finish(new Error(stderr.trim() || stdout.trim() || `Windows Ink helper exited with code ${String(code)}`));
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          if (!parsed || parsed.ok !== true) {
            finish(new Error(parsed && (parsed.message || parsed.error) || "Windows Ink helper returned an invalid response"));
            return;
          }
          finish(null, parsed);
        } catch (error) {
          finish(new Error(`Windows Ink helper returned invalid JSON: ${error.message}`));
        }
      });
      child.stdin.write(JSON.stringify(payload), "utf8");
      child.stdin.end();
    });
  }
  async function recognizeNode(node, options = {}) {
    const pluginDir = options.pluginDir;
    if (!pluginDir || !isAvailable(pluginDir)) {
      return {
        ok: false,
        provider: PROVIDER_ID,
        error: "provider_unavailable",
        message: "Windows Ink helper is not installed."
      };
    }
    const lines = buildLineInputs(node);
    if (lines.length === 0) {
      return {
        ok: false,
        provider: PROVIDER_ID,
        error: "no_strokes",
        message: "The node has no handwriting strokes."
      };
    }
    const languageMode = options.language === "ru" || options.language === "en" ? options.language : "auto";
    const languages = languageMode === "auto" ? ["ru", "en"] : [languageMode];
    const requestLines = [];
    for (const line of lines) {
      for (const language of languages) {
        requestLines.push({
          id: `${line.id}::${language}`,
          language,
          strokes: line.strokes
        });
      }
    }
    let response;
    try {
      response = await runHelper(pluginDir, { language: languages[0], lines: requestLines }, options.timeoutMs);
    } catch (error) {
      return {
        ok: false,
        provider: PROVIDER_ID,
        error: "helper_failed",
        message: error.message
      };
    }
    const byLine = new Map;
    for (const result of response.lines || []) {
      const separator = result.id.lastIndexOf("::");
      const lineId = separator >= 0 ? result.id.slice(0, separator) : result.id;
      if (!byLine.has(lineId)) {
        byLine.set(lineId, []);
      }
      byLine.get(lineId).push(result);
    }
    const output = [];
    for (const line of lines) {
      const results = byLine.get(line.id) || [];
      const best = chooseCandidate(results);
      if (!best) {
        output.push({
          id: line.id,
          text: "",
          candidates: [],
          language: languages[0],
          error: "no_candidate"
        });
        continue;
      }
      output.push({
        id: line.id,
        text: best.text,
        candidates: best.candidates,
        language: best.language,
        bbox: line.bbox
      });
    }
    return {
      ok: true,
      provider: PROVIDER_ID,
      lines: output,
      text: output.map((line) => line.text).join(`
`).trim(),
      availableRecognizers: response.availableRecognizers || []
    };
  }
  module2.exports = {
    PROVIDER_ID,
    buildLineInputs,
    getHelperPath,
    isAvailable,
    recognizeNode
  };
});

// src/main.js
var { Modal, Plugin, TextFileView, Notice } = require("obsidian");
var { GraphiteEngine } = require_engine();
var { bboxCenter, mergeCellRuns, pairsToCellSet } = require_geometry();
var { DEFAULT_DEBUG_SETTINGS, GraphiteDebugSettingsTab } = require_legacy_settings();
var {
  isAvailable: isRecognitionAvailable,
  recognizeNode
} = require_recognition();
var VIEW_TYPE = "graphite-canvas";
var EXTENSIONS = ["gph", "graphite"];
var SVG_NS = "http://www.w3.org/2000/svg";
var SAVE_DELAY_MS = 1e4;
var VDB_PREVIEW_DELAY_MS = 1000;
var TIMER_RADIUS = 20;
var TIMER_CIRCUMFERENCE = 2 * Math.PI * TIMER_RADIUS;
var MIN_SURFACE_HEIGHT = 2400;
var NODE_COLORS = ["#5b8def", "#e07a5f", "#3aa675", "#9b7ede", "#d9a441", "#4aa3c2"];
var RECOGNITION_ENABLED = false;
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

class RecognitionModal extends Modal {
  constructor(app, items, onApply) {
    super(app);
    this.items = Array.isArray(items) ? items : [];
    this.onApply = onApply;
    this.textareas = new Map;
  }
  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "Распознавание рукописи" });
    contentEl.createEl("p", {
      cls: "graphite-recognition-hint",
      text: "Проверьте текст. Штрихи останутся в файле и их можно будет вернуть."
    });
    for (const item of this.items) {
      const block = contentEl.createDiv({ cls: "graphite-recognition-item" });
      block.createDiv({
        cls: "graphite-recognition-meta",
        text: `${item.language || "auto"} · ${String(item.nodeId || "").slice(0, 20)}`
      });
      const textarea = block.createEl("textarea", {
        cls: "graphite-recognition-text"
      });
      textarea.value = item.text || "";
      textarea.rows = Math.max(2, (item.text || "").split(/\r?\n/).length + 1);
      textarea.spellcheck = false;
      this.textareas.set(item.nodeId, textarea);
      const candidates = Array.isArray(item.candidates) ? Array.from(new Set(item.candidates.filter(Boolean))).slice(0, 6) : [];
      if (candidates.length > 0) {
        const chips = block.createDiv({ cls: "graphite-recognition-candidates" });
        for (const candidate of candidates) {
          const chip = chips.createEl("button", {
            cls: "graphite-recognition-candidate",
            text: candidate
          });
          chip.addEventListener("click", () => {
            textarea.value = candidate;
            textarea.focus();
          });
        }
      }
    }
    const actions = contentEl.createDiv({ cls: "graphite-recognition-actions" });
    const apply = actions.createEl("button", {
      cls: "mod-cta",
      text: "Заменить штрихи текстом"
    });
    apply.addEventListener("click", () => {
      const edited = [];
      for (const item of this.items) {
        const textarea = this.textareas.get(item.nodeId);
        const text = textarea ? textarea.value.trim() : "";
        if (text) {
          edited.push({ ...item, text });
        }
      }
      this.close();
      if (edited.length > 0) {
        this.onApply(edited);
      }
    });
    const cancel = actions.createEl("button", { text: "Оставить рукопись" });
    cancel.addEventListener("click", () => this.close());
  }
  onClose() {
    this.contentEl.empty();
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
      smoothingCells: settings.smoothingCells,
      blockingMaxGapCells: settings.blockingMaxGapCells,
      clusterXRadiusFast: settings.clusterXRadiusFast,
      clusterXRadiusSlow: settings.clusterXRadiusSlow,
      clusterYRadius: settings.clusterYRadius,
      fastTimeGapMs: settings.fastTimeGapMs,
      lineTolerancePx: settings.lineTolerancePx,
      lineMinVoxels: settings.lineMinVoxels,
      ellipseSensitivity: settings.ellipseSensitivity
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
    this.vdbPreviewTimeout = null;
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
    this.hintEl.createDiv({ cls: "graphite-hint-title", text: "Холст Graphite" });
    this.hintEl.createDiv({
      cls: "graphite-hint-text",
      text: "Рисуйте мышью или пером. Через 10 секунд после отпускания штрихи компилируются в узлы и получают VDB-границу."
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
    this.timerEl.setAttribute("title", "VDB-превью через 1 секунду, компиляция через 10 секунд после последнего штриха");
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
    if (node.renderMode === "text" && typeof node.recognizedText === "string") {
      this.renderRecognizedText(node, nodeLayer, color);
    } else {
      for (const stroke of node.strokes || []) {
        nodeLayer.appendChild(this.createStrokePath(stroke));
      }
    }
    this.nodeGroup.appendChild(nodeLayer);
  }
  renderRecognizedText(node, nodeLayer, color) {
    const text = node.recognizedText || "";
    const textLines = text.split(/\r?\n/);
    const lines = Array.isArray(node.lines) && node.lines.length > 0 ? node.lines : [
      {
        bbox: node.bbox,
        baseline: Number.isFinite(node.baseline) ? node.baseline : null
      }
    ];
    for (let index = 0;index < Math.max(lines.length, textLines.length); index += 1) {
      const lineText = textLines[index] || "";
      if (!lineText) {
        continue;
      }
      const line = lines[Math.min(index, lines.length - 1)] || {};
      const bbox = line.bbox && Number.isFinite(line.bbox.minX) ? line.bbox : node.bbox;
      const height = Math.max(12, bbox.maxY - bbox.minY);
      const fontSize = Math.max(10, Math.min(120, height * 0.74));
      const baseline = Number.isFinite(line.baseline) ? line.baseline : bbox.maxY - fontSize * 0.18;
      const textElement = createSvgElement("text", {
        class: "graphite-recognized-text",
        x: bbox.minX,
        y: baseline,
        fill: color,
        "font-size": fontSize,
        "font-family": "'Segoe UI', 'SF Pro Text', system-ui, sans-serif",
        "font-weight": "500",
        "data-node-id": node.id
      });
      textElement.textContent = lineText;
      nodeLayer.appendChild(textElement);
    }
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
    this.renderWetVdbPreview();
    for (const stroke of this.engine.getWetStrokes()) {
      this.wetGroup.appendChild(this.createStrokePath(stroke));
    }
    this.updateHint();
  }
  renderWetVdbPreview() {
    const preview = this.engine.getWetVdbPreview();
    if (!preview || !Array.isArray(preview.boundary) || preview.boundary.length === 0) {
      return;
    }
    const cellSize = preview.cellSize || 32;
    const layer = createSvgElement("g", { class: "graphite-vdb-preview" });
    for (const run of mergeCellRuns(pairsToCellSet(preview.boundary))) {
      layer.appendChild(createSvgElement("rect", {
        class: "graphite-vdb-preview-cell",
        x: run.start * cellSize,
        y: run.cy * cellSize,
        width: (run.end - run.start + 1) * cellSize,
        height: cellSize,
        fill: "#5b8def",
        "fill-opacity": "0.08",
        stroke: "#5b8def",
        "stroke-opacity": "0.45",
        "stroke-width": "1",
        "stroke-dasharray": "4 3"
      }));
    }
    this.debugGroup.appendChild(layer);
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
        this.renderAll();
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
  async recognizeText() {
    if (!this.plugin.recognitionEnabled) {
      return;
    }
    if (typeof process !== "undefined" && process.platform !== "win32") {
      new Notice("Распознавание рукописи пока доступно только в Windows.");
      return;
    }
    const pluginDir = this.plugin.getPluginDirectory();
    if (!isRecognitionAvailable(pluginDir)) {
      new Notice("Windows Ink helper не найден. Соберите native/windows-ink-helper/build.ps1.");
      return;
    }
    const nodes = this.engine.getNodes().filter((node) => node.kind === "text" && node.renderMode !== "text" && Array.isArray(node.strokes) && node.strokes.length > 0);
    if (nodes.length === 0) {
      new Notice("Нет рукописных текстовых узлов для распознавания.");
      return;
    }
    const language = this.plugin.debugSettings.recognitionLanguage || "auto";
    const items = [];
    const failures = [];
    for (const node of nodes) {
      const result = await recognizeNode(node, { pluginDir, language });
      if (!result.ok || !result.text) {
        failures.push(node.id);
        continue;
      }
      const lines = Array.isArray(result.lines) ? result.lines : [];
      const languages = Array.from(new Set(lines.map((line) => line.language).filter(Boolean)));
      const candidates = lines.length === 1 && Array.isArray(lines[0].candidates) ? Array.from(new Set(lines[0].candidates)).slice(0, 8) : [];
      items.push({
        nodeId: node.id,
        text: result.text,
        language: languages.length === 1 ? languages[0] : "mixed",
        candidates,
        provider: result.provider
      });
    }
    if (items.length === 0) {
      new Notice("Не удалось распознать рукопись.");
      return;
    }
    if (failures.length > 0) {
      new Notice(`Не распознано узлов: ${failures.length}.`);
    }
    new RecognitionModal(this.app, items, (edited) => {
      this.applyRecognition(edited).catch((error) => {
        console.error("Graphite Files: recognition apply failed", error);
        new Notice("Не удалось применить распознанный текст.");
      });
    }).open();
  }
  async applyRecognition(items) {
    const changed = this.engine.setNodesText(items.map((item) => ({
      nodeId: item.nodeId,
      text: item.text,
      meta: {
        provider: item.provider,
        language: item.language,
        candidates: item.candidates
      }
    })));
    if (!changed) {
      return;
    }
    this.renderAll();
    this.dirty = true;
    await this.saveNow();
    new Notice(`Распознано узлов: ${items.length}.`);
  }
  async restoreText() {
    const ids = this.engine.getNodes().filter((node) => node.renderMode === "text").map((node) => node.id);
    if (ids.length === 0) {
      new Notice("Нет распознанных текстовых узлов.");
      return;
    }
    if (!this.engine.clearNodesText(ids)) {
      return;
    }
    this.renderAll();
    this.dirty = true;
    await this.saveNow();
    new Notice(`Возвращена рукопись: ${ids.length}.`);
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
    this.scheduleVdbPreview();
  }
  scheduleVdbPreview() {
    if (this.vdbPreviewTimeout) {
      clearTimeout(this.vdbPreviewTimeout);
    }
    this.vdbPreviewTimeout = setTimeout(() => {
      this.vdbPreviewTimeout = null;
      this.prepareVdbPreview();
    }, VDB_PREVIEW_DELAY_MS);
  }
  prepareVdbPreview() {
    if (!this.ready || this.drawing) {
      return;
    }
    const changed = this.engine.preparePrimitiveStrokes();
    this.renderAll();
    if (changed > 0) {
      this.dirty = true;
    }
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
    if (this.vdbPreviewTimeout) {
      clearTimeout(this.vdbPreviewTimeout);
      this.vdbPreviewTimeout = null;
    }
    this.timerRing.style.strokeDashoffset = "0";
    this.timerText.textContent = "✓";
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
      new Notice("Не удалось скомпилировать островки Graphite");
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
    if (this.vdbPreviewTimeout) {
      clearTimeout(this.vdbPreviewTimeout);
      this.vdbPreviewTimeout = null;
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
      new Notice("Не удалось сохранить файл Graphite");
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
      smoothingCells: settings.smoothingCells,
      blockingMaxGapCells: settings.blockingMaxGapCells,
      clusterXRadiusFast: settings.clusterXRadiusFast,
      clusterXRadiusSlow: settings.clusterXRadiusSlow,
      clusterYRadius: settings.clusterYRadius,
      fastTimeGapMs: settings.fastTimeGapMs,
      lineTolerancePx: settings.lineTolerancePx,
      lineMinVoxels: settings.lineMinVoxels,
      ellipseSensitivity: settings.ellipseSensitivity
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
      smoothingCells: Number.isFinite(saved && saved.smoothingCells) ? saved.smoothingCells : DEFAULT_DEBUG_SETTINGS.smoothingCells,
      blockingMaxGapCells: Number.isFinite(saved && saved.blockingMaxGapCells) ? saved.blockingMaxGapCells : DEFAULT_DEBUG_SETTINGS.blockingMaxGapCells,
      clusterXRadiusFast: Number.isFinite(saved && saved.clusterXRadiusFast) ? saved.clusterXRadiusFast : DEFAULT_DEBUG_SETTINGS.clusterXRadiusFast,
      clusterXRadiusSlow: Number.isFinite(saved && saved.clusterXRadiusSlow) ? saved.clusterXRadiusSlow : DEFAULT_DEBUG_SETTINGS.clusterXRadiusSlow,
      clusterYRadius: Number.isFinite(saved && saved.clusterYRadius) ? saved.clusterYRadius : DEFAULT_DEBUG_SETTINGS.clusterYRadius,
      fastTimeGapMs: Number.isFinite(saved && saved.fastTimeGapMs) ? saved.fastTimeGapMs : DEFAULT_DEBUG_SETTINGS.fastTimeGapMs,
      lineTolerancePx: Number.isFinite(saved && saved.lineTolerancePx) ? saved.lineTolerancePx : DEFAULT_DEBUG_SETTINGS.lineTolerancePx,
      lineMinVoxels: Number.isFinite(saved && saved.lineMinVoxels) ? saved.lineMinVoxels : DEFAULT_DEBUG_SETTINGS.lineMinVoxels,
      ellipseSensitivity: Number.isFinite(saved && saved.ellipseSensitivity) ? saved.ellipseSensitivity : DEFAULT_DEBUG_SETTINGS.ellipseSensitivity,
      recognitionLanguage: saved && (saved.recognitionLanguage === "ru" || saved.recognitionLanguage === "en" || saved.recognitionLanguage === "auto") ? saved.recognitionLanguage : "auto"
    };
    this.recognitionEnabled = RECOGNITION_ENABLED;
    this.registerView(VIEW_TYPE, (leaf) => new GraphiteView(leaf, this));
    this.registerExtensions(EXTENSIONS, VIEW_TYPE);
    this.addSettingTab(new GraphiteDebugSettingsTab(this.app, this));
    if (RECOGNITION_ENABLED) {
      this.addCommand({
        id: "recognize-handwriting",
        name: "Распознать рукописный текст",
        callback: () => {
          const view = this.getActiveGraphiteView();
          if (!view) {
            new Notice("Откройте файл .gph или .graphite.");
            return;
          }
          view.recognizeText();
        }
      });
      this.addCommand({
        id: "restore-handwriting",
        name: "Вернуть рукопись вместо текста",
        callback: () => {
          const view = this.getActiveGraphiteView();
          if (!view) {
            new Notice("Откройте файл .gph или .graphite.");
            return;
          }
          view.restoreText();
        }
      });
    }
  }
  getActiveGraphiteView() {
    return this.app.workspace.getActiveViewOfType(GraphiteView);
  }
  isRecognitionAvailable() {
    return isRecognitionAvailable(this.getPluginDirectory());
  }
  getPluginDirectory() {
    const adapter = this.app.vault.adapter;
    let dir = this.manifest && this.manifest.dir ? this.manifest.dir : "";
    if (!dir && this.manifest && this.manifest.id) {
      const configDir = this.app.vault.configDir || ".obsidian";
      dir = `${configDir}/plugins/${this.manifest.id}`;
    }
    if (!dir) {
      return "";
    }
    if (adapter && typeof adapter.getFullPath === "function") {
      try {
        const nodePath = require("path");
        if (nodePath.isAbsolute(dir)) {
          return dir;
        }
      } catch (error) {
        return dir;
      }
      return adapter.getFullPath(dir);
    }
    if (adapter && typeof adapter.basePath === "string") {
      try {
        return require("path").join(adapter.basePath, dir);
      } catch (error) {
        return `${adapter.basePath}/${dir}`;
      }
    }
    return dir;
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
