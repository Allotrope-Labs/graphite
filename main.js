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
    if (stroke.primitive === "line" && raw.anchorStart === true)
      stroke.anchorStart = true;
    if (raw.barrier === true) {
      stroke.barrier = true;
    }
    if (Number.isFinite(raw.angle)) {
      stroke.angle = raw.angle;
    }
    const arrow = normalizeArrow(raw.arrow);
    if (arrow)
      stroke.arrow = arrow;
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
    if (raw.wave && Number.isFinite(raw.wave.amplitude) && Number.isFinite(raw.wave.wavelength) && Number.isFinite(raw.wave.cycles) && Number.isFinite(raw.wave.angle)) {
      stroke.wave = {
        angle: raw.wave.angle,
        amplitude: raw.wave.amplitude,
        wavelength: raw.wave.wavelength,
        cycles: raw.wave.cycles,
        phase: Number.isFinite(raw.wave.phase) ? raw.wave.phase : 0,
        baseline: raw.wave.baseline && typeof raw.wave.baseline === "object" ? {
          cx: Number.isFinite(raw.wave.baseline.cx) ? raw.wave.baseline.cx : 0,
          cy: Number.isFinite(raw.wave.baseline.cy) ? raw.wave.baseline.cy : 0,
          dx: Number.isFinite(raw.wave.baseline.dx) ? raw.wave.baseline.dx : 1,
          dy: Number.isFinite(raw.wave.baseline.dy) ? raw.wave.baseline.dy : 0
        } : null,
        score: Number.isFinite(raw.wave.score) ? raw.wave.score : 0,
        residual: Number.isFinite(raw.wave.residual) ? raw.wave.residual : 0,
        peakSpread: Number.isFinite(raw.wave.peakSpread) ? raw.wave.peakSpread : 0
      };
    }
    return stroke;
  }
  function normalizeArrow(raw) {
    if (!raw || !Number.isFinite(raw.angle) || !Number.isFinite(raw.curvature) || !Number.isFinite(raw.headLength))
      return null;
    const normalizePath = (points) => Array.isArray(points) ? points.filter((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y)).map(({ x, y }) => ({ x, y })) : [];
    const shaft = normalizePath(raw.shaft), head = normalizePath(raw.head);
    if (shaft.length < 2 || head.length < 3)
      return null;
    return { angle: raw.angle, curvature: raw.curvature, headLength: raw.headLength, shaft, head };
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
  var segmentBoundsCache = new WeakMap;
  function strokeSegments(points) {
    let segments = segmentBoundsCache.get(points);
    if (segments)
      return segments;
    segments = Array.from({ length: Math.max(1, points.length - 1) }, (_, index) => {
      const a = points[index], b = points[Math.min(index + 1, points.length - 1)];
      return {
        a,
        b,
        minX: Math.min(a.x, b.x),
        maxX: Math.max(a.x, b.x),
        minY: Math.min(a.y, b.y),
        maxY: Math.max(a.y, b.y)
      };
    });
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
      const { a: a1, b: a2 } = segmentA;
      for (const segmentB of segmentsB) {
        const dx = Math.max(0, segmentA.minX - segmentB.maxX, segmentB.minX - segmentA.maxX);
        const dy = Math.max(0, segmentA.minY - segmentB.maxY, segmentB.minY - segmentA.maxY);
        if (best && dx * dx + dy * dy >= best.distanceSq)
          continue;
        const { a: b1, b: b2 } = segmentB;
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
    if (!Array.isArray(points) || points.length === 0 || !Number.isFinite(cellSize) || cellSize <= 0) {
      return cells;
    }
    const lengths = new Map;
    const threshold = cellSize * 0.4;
    for (let i = 0;i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (!length)
        continue;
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
          if (covered + 0.00000001 >= threshold)
            cells.add(key);
        }
        if (next === 1)
          break;
        const crossX = nextX <= nextY;
        const crossY = nextY <= nextX;
        if (crossX) {
          cx += sx;
          nextX += stepX;
        }
        if (crossY) {
          cy += sy;
          nextY += stepY;
        }
        t = next;
      }
    }
    if (!cells.size) {
      let seed = cellKey(...pointToCell(points[0].x, points[0].y, cellSize)), longest = 0;
      for (const [key, length] of lengths)
        if (length > longest) {
          seed = key;
          longest = length;
        }
      cells.add(seed);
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

// engine/paper.js
var require_paper = __commonJS((exports2, module2) => {
  var { computeBBox } = require_geometry();
  var PAPER_WIDTH_CELLS = 40;
  var PAPER_MARGIN_CELLS = 4;
  function normalizeCanvas(raw = {}, cellSize = 16) {
    if (!raw || typeof raw !== "object")
      raw = {};
    return {
      mode: raw.mode === "a4-grid" ? "a4-grid" : "free-dots",
      widthCells: Number.isFinite(raw.widthCells) ? Math.max(8, Math.min(200, Math.round(raw.widthCells))) : PAPER_WIDTH_CELLS,
      cellSize: Number.isFinite(raw.cellSize) && raw.cellSize >= 4 && raw.cellSize <= 128 ? raw.cellSize : cellSize,
      height: Number.isFinite(raw.height) ? Math.max(400, raw.height) : 2400
    };
  }
  function marginX(canvas) {
    return canvas?.mode === "a4-grid" ? (canvas.widthCells - PAPER_MARGIN_CELLS) * canvas.cellSize : null;
  }
  function paperRegion(item, canvas) {
    const edge = marginX(canvas);
    if (edge === null || !item?.bbox)
      return null;
    return (item.bbox.minX + item.bbox.maxX) / 2 >= edge ? "margin" : "body";
  }
  function samePaperRegion(a, b, canvas) {
    return marginX(canvas) === null || paperRegion(a, canvas) === paperRegion(b, canvas);
  }
  function magnetizeLineEnd(points, canvas) {
    if (canvas?.mode !== "a4-grid")
      return points;
    const step = canvas.cellSize / 2, radius = Math.min(6, step / 2);
    const snap = (value) => {
      const nearest = Math.round(value / step) * step;
      return Math.abs(value - nearest) <= radius ? nearest : value;
    };
    const [a, b] = points;
    const start = { ...a };
    const dx = b.x - a.x, dy = b.y - a.y;
    const end = { ...b, x: start.x + dx, y: start.y + dy };
    if (Math.abs(dx) < 0.00000001)
      end.y = snap(end.y);
    else if (Math.abs(dy) < 0.00000001)
      end.x = snap(end.x);
    else if (Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.00000001) {
      const candidates = [(snap(end.x) - end.x) / Math.sign(dx), (snap(end.y) - end.y) / Math.sign(dy)];
      const shift = candidates.sort((a2, b2) => Math.abs(a2) - Math.abs(b2))[0] || 0;
      end.x += shift * Math.sign(dx);
      end.y += shift * Math.sign(dy);
    }
    return [start, end];
  }
  function magnetizeStroke(stroke, canvas) {
    if (canvas?.mode !== "a4-grid" || !["line", "rectangle", "angle", "open-rectangle"].includes(stroke.primitive))
      return stroke;
    if (stroke.primitive === "line" && stroke.anchorStart === true) {
      const points2 = magnetizeLineEnd(stroke.points, canvas);
      if (points2.every((point, index) => Math.abs(point.x - stroke.points[index].x) < 0.00000001 && Math.abs(point.y - stroke.points[index].y) < 0.00000001))
        return stroke;
      return { ...stroke, points: points2, bbox: computeBBox(points2) };
    }
    const step = canvas.cellSize / 2;
    const radius = Math.min(6, step / 2);
    const snap = (value) => {
      const nearest = Math.round(value / step) * step;
      return Math.abs(value - nearest) <= radius ? nearest : value;
    };
    const points = stroke.points.map((point) => ({ ...point, x: snap(point.x), y: snap(point.y) }));
    if (points.every((point, index) => point.x === stroke.points[index].x && point.y === stroke.points[index].y))
      return stroke;
    for (let index = 1;index < points.length; index += 1) {
      const a = stroke.points[index - 1], b = stroke.points[index];
      const p = points[index - 1], q = points[index];
      const oldLength = Math.hypot(b.x - a.x, b.y - a.y), length = Math.hypot(q.x - p.x, q.y - p.y);
      if (oldLength > 0 && (length < oldLength * 0.65 || (b.x - a.x) * (q.x - p.x) + (b.y - a.y) * (q.y - p.y) < oldLength * length * 0.98))
        return stroke;
      if (Math.abs(Math.abs(b.x - a.x) - Math.abs(b.y - a.y)) < 0.01 && Math.abs(Math.abs(q.x - p.x) - Math.abs(q.y - p.y)) > 0.01)
        return stroke;
    }
    const result = { ...stroke, points, bbox: computeBBox(points) };
    if (stroke.primitive === "line") {
      const a = points[0], b = points[points.length - 1];
      result.angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI % 180 + 180) % 180;
    }
    return result;
  }
  module2.exports = { PAPER_WIDTH_CELLS, normalizeCanvas, marginX, paperRegion, samePaperRegion, magnetizeStroke, magnetizeLineEnd };
});

// engine/clustering.js
var require_clustering = __commonJS((exports2, module2) => {
  var {
    bboxOfStrokes,
    bboxGapX,
    bboxGapY,
    computePrincipalAngle,
    createId,
    median,
    parseCellKey,
    strokeSeparation,
    strokeTimeGap
  } = require_geometry();
  var { samePaperRegion } = require_paper();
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
    if (!samePaperRegion(a, b, options.canvas))
      return false;
    const gap = strokeTimeGap(a, b);
    const radiusX = gap <= options.fastTimeGapMs ? options.xRadiusFast : options.xRadiusSlow;
    const minX = bboxGapX(a.bbox, b.bbox) / radiusX;
    const minY = bboxGapY(a.bbox, b.bbox) / options.yRadius;
    if (minX * minX + minY * minY > 1 || barrierBlocksPair(a, b, options))
      return false;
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
      canvas: options.canvas,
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

// engine/arrows.js
var require_arrows = __commonJS((exports2, module2) => {
  var { computeBBox, strokeLength } = require_geometry();
  var ARROW_GAP_MS = 1400;
  var distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  function samplePath(points, count = 48) {
    const lengths = [0];
    for (let i = 1;i < points.length; i += 1)
      lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]));
    const total = lengths.at(-1);
    if (!total)
      return points;
    let segment = 1;
    return Array.from({ length: count }, (_, i) => {
      const at = total * i / (count - 1);
      while (segment < points.length - 1 && lengths[segment] < at)
        segment += 1;
      const a = points[segment - 1], b = points[segment];
      const u = (at - lengths[segment - 1]) / (lengths[segment] - lengths[segment - 1] || 1);
      return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
    });
  }
  function fitShaft(points) {
    if (!points || points.length < 2)
      return null;
    const tail = points[0], tip = points[points.length - 1];
    const length = distance(tail, tip);
    if (length < 45 || strokeLength({ points }) > length * 1.45)
      return null;
    const samples = samplePath(points);
    const dx = (tip.x - tail.x) / length, dy = (tip.y - tail.y) / length;
    let sum = 0, weight = 0, maxDeviation = 0;
    for (const point of samples) {
      const u = ((point.x - tail.x) * dx + (point.y - tail.y) * dy) / length;
      if (u < -0.09 || u > 1.09)
        return null;
      const across = -(point.x - tail.x) * dy + (point.y - tail.y) * dx;
      const basis = 4 * u * (1 - u);
      sum += across * basis;
      weight += basis * basis;
      maxDeviation = Math.max(maxDeviation, Math.abs(across));
    }
    if (maxDeviation > length * 0.4)
      return null;
    const bend = weight ? sum / weight : 0;
    let error = 0;
    for (const point of samples) {
      const u = ((point.x - tail.x) * dx + (point.y - tail.y) * dy) / length;
      const across = -(point.x - tail.x) * dy + (point.y - tail.y) * dx;
      error += (across - bend * 4 * u * (1 - u)) ** 2;
    }
    if (Math.sqrt(error / samples.length) > Math.max(4, length * 0.055))
      return null;
    const tangentX = dx + dy * 4 * bend / length;
    const tangentY = dy - dx * 4 * bend / length;
    const tangentLength = Math.hypot(tangentX, tangentY);
    return { points, tail, tip, length, dx, dy, bend, tangentX: tangentX / tangentLength, tangentY: tangentY / tangentLength };
  }
  function fitWing(points, shaft) {
    if (points.length < 2)
      return null;
    const start = points[0], end = points[points.length - 1];
    const near = distance(start, shaft.tip) < distance(end, shaft.tip) ? start : end;
    const far = near === start ? end : start;
    if (distance(near, shaft.tip) > Math.max(12, Math.min(24, shaft.length * 0.16)))
      return null;
    const outer = points.reduce((best, point) => distance(point, shaft.tip) > distance(best, shaft.tip) ? point : best, far);
    const length = distance(near, outer);
    if (length < 7 || length > Math.min(100, shaft.length * 0.85) || strokeLength({ points }) > length * 1.7 + 4)
      return null;
    const vx = outer.x - near.x, vy = outer.y - near.y;
    let error = 0;
    for (const point of samplePath(points, 24)) {
      const u = Math.max(0, Math.min(1, ((point.x - near.x) * vx + (point.y - near.y) * vy) / (length * length)));
      error += distance(point, { x: near.x + u * vx, y: near.y + u * vy }) ** 2;
    }
    if (Math.sqrt(error / 24) > Math.max(4, length * 0.2))
      return null;
    const x = outer.x - shaft.tip.x, y = outer.y - shaft.tip.y;
    const back = -x * shaft.tangentX - y * shaft.tangentY;
    const side = -x * shaft.tangentY + y * shaft.tangentX;
    if (back < length * 0.22 || Math.abs(side) < length * 0.14 || Math.abs(side) > Math.hypot(back, side) * 0.98)
      return null;
    return { length, back, side };
  }
  function makeArrow(stroke, shaft, a, b) {
    if (a.side * b.side >= 0 || Math.max(a.length, b.length) > Math.min(a.length, b.length) * 2.6)
      return null;
    const angle = Math.round(Math.atan2(shaft.dy, shaft.dx) / (Math.PI / 4)) * Math.PI / 4;
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const cx = (shaft.tail.x + shaft.tip.x) / 2, cy = (shaft.tail.y + shaft.tip.y) / 2;
    const tail = { x: cx - dx * shaft.length / 2, y: cy - dy * shaft.length / 2 };
    const bend = Math.abs(shaft.bend) < 1.5 ? 0 : shaft.bend * 0.85;
    const shaftPoints = Array.from({ length: 33 }, (_, index) => {
      const u = index / 32, offset = bend * 4 * u * (1 - u);
      return { x: tail.x + dx * shaft.length * u - dy * offset, y: tail.y + dy * shaft.length * u + dx * offset };
    });
    const tip = shaftPoints[shaftPoints.length - 1];
    const tangent = { x: dx + dy * 4 * bend / shaft.length, y: dy - dx * 4 * bend / shaft.length };
    const norm = Math.hypot(tangent.x, tangent.y);
    tangent.x /= norm;
    tangent.y /= norm;
    const headLength = Math.max(9, Math.min(48, (a.length + b.length) / 2, shaft.length * 0.32));
    const back = headLength * 0.82, width = headLength * 0.57;
    const arm = (sign) => Array.from({ length: 13 }, (_, index) => {
      const u = index / 12;
      const lateral = sign * width * (u + 0.13 * Math.sin(Math.PI * u));
      return { x: tip.x - tangent.x * back * u - tangent.y * lateral, y: tip.y - tangent.y * back * u + tangent.x * lateral };
    });
    const left = arm(1), right = arm(-1);
    const head = left.slice(1).reverse();
    const cornerA = left[1], cornerB = right[1];
    for (let index = 1;index <= 6; index += 1) {
      const u = index / 6;
      head.push({
        x: (1 - u) ** 2 * cornerA.x + 2 * (1 - u) * u * tip.x + u * u * cornerB.x,
        y: (1 - u) ** 2 * cornerA.y + 2 * (1 - u) * u * tip.y + u * u * cornerB.y
      });
    }
    head.push(...right.slice(2));
    const all = shaftPoints.concat(left.slice(1), left.slice(0, -1).reverse(), right.slice(1));
    const firstTime = stroke.points[0].t || 0, lastTime = stroke.points[stroke.points.length - 1].t || firstTime;
    const points = all.map((point, index) => ({ ...point, pressure: 0.5, t: firstTime + (lastTime - firstTime) * index / (all.length - 1) }));
    const degrees = (angle * 180 / Math.PI % 360 + 360) % 360;
    return {
      ...stroke,
      points,
      bbox: computeBBox(points),
      primitive: "arrow",
      barrier: true,
      angle: degrees,
      arrow: { angle: degrees, curvature: bend, headLength, shaft: shaftPoints, head }
    };
  }
  function shaftCandidates(stroke) {
    const vertices = require_primitives().simplifyPoints(stroke.points, 3);
    if (vertices.length < 3 || vertices.length > 24)
      return [];
    const result = [];
    for (let index = 1;index < vertices.length - 1; index += 1) {
      const tipIndex = stroke.points.indexOf(vertices[index]);
      const shaft = fitShaft(stroke.points.slice(0, tipIndex + 1));
      if (shaft)
        result.push({ shaft, tipIndex });
    }
    return result;
  }
  function continuousArrow(stroke) {
    for (const { shaft, tipIndex } of shaftCandidates(stroke)) {
      const rest = stroke.points.slice(tipIndex);
      const vertices = require_primitives().simplifyPoints(rest, 3);
      if (vertices.length < 4)
        continue;
      for (let first = 1;first < vertices.length - 2; first += 1) {
        const firstIndex = rest.indexOf(vertices[first]);
        const a = fitWing(rest.slice(0, firstIndex + 1), shaft);
        if (!a)
          continue;
        for (let apex = first + 1;apex < vertices.length - 1; apex += 1) {
          const apexIndex = rest.indexOf(vertices[apex]);
          const tolerance = Math.max(12, Math.min(42, shaft.length * 0.25));
          if (distance(vertices[apex], shaft.tip) > tolerance)
            continue;
          const advance = (vertices[apex].x - shaft.tip.x) * shaft.dx + (vertices[apex].y - shaft.tip.y) * shaft.dy;
          const aligned = advance > 4 ? fitShaft(shaft.points.concat(vertices[apex])) : shaft;
          if (!aligned)
            continue;
          const headShaft = { ...aligned, tip: vertices[apex] };
          const returned = fitWing(rest.slice(firstIndex, apexIndex + 1), headShaft);
          if (!returned || returned.side * a.side <= 0)
            continue;
          const b = fitWing(rest.slice(apexIndex), headShaft);
          if (!b)
            continue;
          const result = makeArrow(stroke, aligned, a, b);
          if (result)
            return result;
        }
      }
    }
    return null;
  }
  function recognizeArrow(stroke, recent, startedAt = stroke.createdAt) {
    const continuous = continuousArrow(stroke);
    if (continuous)
      return { stroke: continuous, consumed: [] };
    const candidates = recent.filter((item) => item.createdAt <= startedAt);
    let pending = false;
    for (let index = candidates.length - 1;index >= 0; index -= 1) {
      const candidate = candidates[index];
      for (const points of [candidate.points, candidate.points.slice().reverse()]) {
        const shaft = fitShaft(points);
        if (!shaft)
          continue;
        const head = require_primitives().simplifyPoints(stroke.points, 2);
        if (startedAt - candidate.createdAt <= ARROW_GAP_MS)
          for (let apex = 1;apex < head.length - 1; apex += 1) {
            const apexIndex = stroke.points.indexOf(head[apex]);
            const a = fitWing(stroke.points.slice(0, apexIndex + 1), shaft), b = fitWing(stroke.points.slice(apexIndex), shaft);
            if (a && b) {
              const arrow = makeArrow(stroke, shaft, a, b);
              if (arrow)
                return { stroke: arrow, consumed: [candidate.id] };
            }
          }
        const wing = fitWing(stroke.points, shaft);
        if (!wing)
          continue;
        for (const other of candidates.slice(index + 1)) {
          const firstGap = (other.startedAt ?? other.createdAt) - candidate.createdAt;
          if (firstGap < 0 || firstGap > ARROW_GAP_MS || startedAt - other.createdAt > ARROW_GAP_MS)
            continue;
          const previousWing = fitWing(other.points, shaft);
          if (!previousWing)
            continue;
          const arrow = makeArrow(stroke, shaft, previousWing, wing);
          if (arrow)
            return { stroke: arrow, consumed: [candidate.id, other.id] };
        }
        if (startedAt - candidate.createdAt <= ARROW_GAP_MS)
          pending = true;
      }
      if (startedAt - candidate.createdAt <= ARROW_GAP_MS)
        for (const { shaft, tipIndex } of shaftCandidates(candidate)) {
          const a = fitWing(candidate.points.slice(tipIndex), shaft), b = fitWing(stroke.points, shaft);
          if (!a || !b)
            continue;
          const arrow = makeArrow(stroke, shaft, a, b);
          if (arrow)
            return { stroke: arrow, consumed: [candidate.id] };
        }
    }
    return pending ? { pending: true } : null;
  }
  module2.exports = { ARROW_GAP_MS, continuousArrow, recognizeArrow };
});

// engine/primitives.js
var require_primitives = __commonJS((exports2, module2) => {
  var { computeBBox, strokeLength } = require_geometry();
  var { continuousArrow } = require_arrows();
  var { magnetizeStroke, magnetizeLineEnd } = require_paper();
  var PRIMITIVE_DEFAULTS = {
    lineMinVoxels: 12,
    lineSensitivity: 1,
    lineFlickMinSpeed: 1,
    lineFlickMinVoxels: 12,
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
    ellipseMaxExpansionScale: 1.6,
    waveMinLengthCells: 4,
    waveMinCycles: 1.5,
    waveMaxCycles: 20,
    waveMinWavelengthCells: 0.75,
    waveMinAmplitudeCells: 0.3,
    waveMinAmplitudeRatio: 0.015,
    waveMaxAmplitudeRatio: 0.5,
    waveMinPathRatio: 1.015,
    waveMinSineFit: 0.75,
    waveMaxResidualRatio: 0.3,
    waveMaxBacktrackRatio: 0.22,
    waveCrossingDeviationRatio: 0.45,
    wavePeakSpreadRatio: 0.3,
    waveRegularization: 0.4,
    waveSamplePoints: 160,
    waveSmoothPointsPerCycle: 28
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
    const lineSensitivity = Number.isFinite(options.lineSensitivity) ? Math.max(0.5, Math.min(2, options.lineSensitivity)) : PRIMITIVE_DEFAULTS.lineSensitivity;
    const quality = lineQuality(stroke.points, first, last, chord, cellSize);
    const baseDeviation = Math.max(Math.min(cellSize * PRIMITIVE_DEFAULTS.lineMaxDeviationCells, PRIMITIVE_DEFAULTS.lineMaxDeviationPx), chord * PRIMITIVE_DEFAULTS.lineMaxDeviationRatio);
    const maxDeviation = lineSensitivity * Math.min(baseDeviation * sensitivity.factor, Math.max(PRIMITIVE_DEFAULTS.lineMaxDeviationPx, chord * PRIMITIVE_DEFAULTS.lineMaxDeviationRatio));
    if (quality.maxAngleDeviation * 180 / Math.PI > Math.min(85, PRIMITIVE_DEFAULTS.lineMaxAngleDeviationDeg * lineSensitivity) || quality.meanAngleDeviation * 180 / Math.PI > PRIMITIVE_DEFAULTS.lineMaxMeanAngleDeviationDeg * lineSensitivity || quality.maxDeviation > maxDeviation) {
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
    const anchorStart = sensitivity.speed >= PRIMITIVE_DEFAULTS.lineFlickMinSpeed && length > cellSize * PRIMITIVE_DEFAULTS.lineFlickMinVoxels;
    let points = [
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
    if (anchorStart) {
      points = magnetizeLineEnd([
        { ...first },
        { ...last, x: first.x + Math.cos(snappedAngle) * chord, y: first.y + Math.sin(snappedAngle) * chord }
      ], options.canvas);
    }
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
      anchorStart,
      voxels: length / cellSize
    };
  }
  function solveLinearSystem(matrix, vector) {
    const size = vector.length;
    const rows = matrix.map((row, index) => row.concat([vector[index]]));
    for (let column = 0;column < size; column += 1) {
      let pivot = column;
      for (let row = column + 1;row < size; row += 1) {
        if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) {
          pivot = row;
        }
      }
      if (Math.abs(rows[pivot][column]) < 0.000000001) {
        return null;
      }
      [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
      const divisor = rows[column][column];
      for (let index = column;index <= size; index += 1) {
        rows[column][index] /= divisor;
      }
      for (let row = 0;row < size; row += 1) {
        if (row === column)
          continue;
        const factor = rows[row][column];
        if (factor === 0)
          continue;
        for (let index = column;index <= size; index += 1) {
          rows[row][index] -= factor * rows[column][index];
        }
      }
    }
    return rows.map((row) => row[size]);
  }
  function linearResidualSse(t, values) {
    let meanT = 0;
    let meanValue = 0;
    for (let index = 0;index < t.length; index += 1) {
      meanT += t[index];
      meanValue += values[index];
    }
    meanT /= t.length;
    meanValue /= t.length;
    let covariance = 0;
    let variance = 0;
    for (let index = 0;index < t.length; index += 1) {
      covariance += (t[index] - meanT) * (values[index] - meanValue);
      variance += (t[index] - meanT) ** 2;
    }
    const slope = variance > 0 ? covariance / variance : 0;
    const offset = meanValue - slope * meanT;
    let sse = 0;
    for (let index = 0;index < t.length; index += 1) {
      const residual = values[index] - (offset + slope * t[index]);
      sse += residual * residual;
    }
    return { sse, slope, offset };
  }
  function fitHarmonic(t, values, omega) {
    const matrix = Array.from({ length: 4 }, () => Array(4).fill(0));
    const vector = Array(4).fill(0);
    const basis = new Array(t.length);
    for (let index = 0;index < t.length; index += 1) {
      const row = [
        1,
        t[index] - 0.5,
        Math.sin(omega * t[index]),
        Math.cos(omega * t[index])
      ];
      basis[index] = row;
      for (let a = 0;a < 4; a += 1) {
        for (let b = 0;b < 4; b += 1) {
          matrix[a][b] += row[a] * row[b];
        }
        vector[a] += row[a] * values[index];
      }
    }
    const coefficients = solveLinearSystem(matrix, vector);
    if (!coefficients) {
      return null;
    }
    let sse = 0;
    for (let index = 0;index < t.length; index += 1) {
      const row = basis[index];
      let predicted = 0;
      for (let term = 0;term < 4; term += 1) {
        predicted += coefficients[term] * row[term];
      }
      sse += (values[index] - predicted) ** 2;
    }
    return {
      coefficients,
      sse,
      amplitude: Math.hypot(coefficients[2], coefficients[3])
    };
  }
  function smoothSeries(values, window2) {
    if (!Number.isFinite(window2) || window2 < 3 || values.length < window2) {
      return values.slice();
    }
    const radius = Math.floor(window2 / 2);
    return values.map((_, index) => {
      let sum = 0;
      let count = 0;
      for (let offset = -radius;offset <= radius; offset += 1) {
        const sample = index + offset;
        if (sample < 0 || sample >= values.length)
          continue;
        sum += values[sample];
        count += 1;
      }
      return count > 0 ? sum / count : 0;
    });
  }
  function waveOscillationStats(t, residual, cycles, amplitude) {
    const smoothed = smoothSeries(residual, 3);
    const crossings = [];
    for (let index = 1;index < smoothed.length; index += 1) {
      const previous = smoothed[index - 1];
      const current = smoothed[index];
      if (previous === 0 || current === 0 || Math.sign(previous) === Math.sign(current)) {
        continue;
      }
      const fraction = previous / (previous - current);
      crossings.push(t[index - 1] + (t[index] - t[index - 1]) * fraction);
    }
    const expected = cycles * 2;
    if (crossings.length < Math.max(3, Math.floor(expected) - 1)) {
      return null;
    }
    if (crossings.length > Math.ceil(expected) + 2) {
      return null;
    }
    const gaps = [];
    for (let index = 1;index < crossings.length; index += 1) {
      gaps.push(crossings[index] - crossings[index - 1]);
    }
    const meanGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
    if (!(meanGap > 0)) {
      return null;
    }
    const variance = gaps.reduce((sum, gap) => sum + (gap - meanGap) ** 2, 0) / gaps.length;
    const deviation = Math.sqrt(variance) / meanGap;
    if (deviation > PRIMITIVE_DEFAULTS.waveCrossingDeviationRatio || Math.max(...gaps) > meanGap * 2.2 || Math.min(...gaps) < meanGap * 0.35) {
      return null;
    }
    const peaks = [];
    for (let index = 0;index < crossings.length - 1; index += 1) {
      const from = crossings[index];
      const to = crossings[index + 1];
      let peak = 0;
      let peakValue = 0;
      for (let sample = 0;sample < t.length; sample += 1) {
        if (t[sample] <= from || t[sample] >= to)
          continue;
        if (Math.abs(smoothed[sample]) > peak) {
          peak = Math.abs(smoothed[sample]);
          peakValue = smoothed[sample];
        }
      }
      if (peak > 0) {
        peaks.push({ value: peakValue, magnitude: peak });
      }
    }
    if (peaks.length < 2) {
      return null;
    }
    const positive = peaks.filter((peak) => peak.value > 0);
    const negative = peaks.filter((peak) => peak.value < 0);
    if (positive.length === 0 || negative.length === 0) {
      return null;
    }
    const peakSizes = peaks.map((peak) => peak.magnitude);
    const maxPeak = Math.max(...peakSizes);
    const minPeak = Math.min(...peakSizes);
    if (minPeak < maxPeak * PRIMITIVE_DEFAULTS.wavePeakSpreadRatio || minPeak < amplitude * 0.35 || maxPeak > amplitude * 1.75) {
      return null;
    }
    return {
      crossings: crossings.length,
      gaps,
      peakSpread: minPeak / maxPeak
    };
  }
  function fitWaveBends(t, values, span) {
    const baseline = linearResidualSse(t, values);
    const residual = smoothSeries(values.map((value, index) => value - baseline.offset - baseline.slope * t[index]), 3);
    const sorted = residual.slice().sort((a, b) => a - b);
    const range = sorted[Math.floor(sorted.length * 0.95)] - sorted[Math.floor(sorted.length * 0.05)];
    if (range < 3)
      return null;
    const threshold = Math.max(1.5, range * 0.17);
    const extrema = [];
    let direction = 0;
    let low = 0;
    let high = 0;
    for (let index = 1;index < residual.length; index += 1) {
      if (direction === 0) {
        if (residual[index] < residual[low])
          low = index;
        if (residual[index] > residual[high])
          high = index;
        if (residual[high] - residual[low] >= threshold) {
          direction = high > low ? 1 : -1;
        }
      } else if (direction > 0) {
        if (residual[index] >= residual[high])
          high = index;
        else if (residual[high] - residual[index] >= threshold) {
          extrema.push({ index: high, t: t[high], value: residual[high], sign: 1 });
          direction = -1;
          low = index;
        }
      } else {
        if (residual[index] <= residual[low])
          low = index;
        else if (residual[index] - residual[low] >= threshold) {
          extrema.push({ index: low, t: t[low], value: residual[low], sign: -1 });
          direction = 1;
          high = index;
        }
      }
    }
    const lastExtreme = direction > 0 ? high : low;
    const hasTerminalExtreme = extrema.length > 0 && lastExtreme > extrema[extrema.length - 1].index && Math.abs(residual[lastExtreme] - extrema[extrema.length - 1].value) >= threshold;
    if (hasTerminalExtreme) {
      extrema.push({ index: lastExtreme, t: t[lastExtreme], value: residual[lastExtreme], sign: direction });
    }
    const confirmed = hasTerminalExtreme ? extrema.slice(0, -1) : extrema;
    if (confirmed.length < 4)
      return null;
    const gaps = [];
    const swings = [];
    for (let index = 1;index < confirmed.length; index += 1) {
      gaps.push(confirmed[index].t - confirmed[index - 1].t);
      swings.push(Math.abs(confirmed[index].value - confirmed[index - 1].value));
    }
    const meanGap = gaps.reduce((sum, value) => sum + value, 0) / gaps.length;
    const periods = gaps.slice(1).map((gap, index) => gap + gaps[index]);
    const meanPeriod = periods.reduce((sum, value) => sum + value, 0) / periods.length;
    const deviation = Math.sqrt(periods.reduce((sum, value) => sum + (value - meanPeriod) ** 2, 0) / periods.length) / meanPeriod;
    const medianSwing = swings.slice().sort((a, b) => a - b)[Math.floor(swings.length / 2)];
    if (gaps.some((gap) => gap <= 0) || deviation > 0.6 || Math.max(...periods) > meanPeriod * 2.6 || Math.min(...periods) * span < 6 || Math.min(...swings) < medianSwing * 0.22 || Math.max(...swings) > medianSwing * 4.5)
      return null;
    const period = 2 * meanGap;
    if (period * span < 7 || confirmed[0].t > period * 2.5 || 1 - confirmed[confirmed.length - 1].t > period * 2.5 || confirmed[confirmed.length - 1].t - confirmed[0].t < 0.5)
      return null;
    let error = 0;
    let count = 0;
    let straightBends = 0;
    for (let side = 1;side < confirmed.length; side += 1) {
      const a = confirmed[side - 1];
      const b = confirmed[side];
      for (let index = a.index;index <= b.index; index += 1) {
        const fraction = (t[index] - a.t) / (b.t - a.t);
        const predicted = (a.value + b.value) / 2 + (a.value - b.value) / 2 * Math.cos(Math.PI * fraction);
        error += ((residual[index] - predicted) / Math.abs(b.value - a.value)) ** 2;
        count += 1;
      }
      const trim = Math.max(1, Math.floor((b.index - a.index) * 0.1));
      const start = a.index + trim;
      const end = b.index - trim + 1;
      if (end - start >= 5) {
        const straight = linearResidualSse(t.slice(start, end), residual.slice(start, end));
        if (Math.sqrt(straight.sse / (end - start)) / Math.abs(b.value - a.value) < 0.015)
          straightBends += 1;
      }
    }
    const fitError = Math.sqrt(error / count);
    if (fitError > 0.24)
      return null;
    const amplitude = medianSwing / 2;
    return {
      extrema,
      confirmed,
      amplitude,
      period,
      baseline,
      residual,
      fitError,
      straightBendRatio: straightBends / gaps.length,
      peakSpread: Math.min(...swings) / Math.max(...swings)
    };
  }
  function regularizeWaveBends(bends) {
    const strength = PRIMITIVE_DEFAULTS.waveRegularization;
    const first = bends.confirmed[0];
    const last = bends.confirmed[bends.confirmed.length - 1];
    const spacing = (last.t - first.t) / (bends.confirmed.length - 1);
    const envelopes = new Map([-1, 1].map((sign) => {
      const peaks = bends.confirmed.filter((point) => point.sign === sign);
      return [sign, linearResidualSse(peaks.map((point) => point.t), peaks.map((point) => point.value))];
    }));
    const extrema = bends.extrema.map((point, index) => {
      if (index >= bends.confirmed.length)
        return { ...point };
      const t = point.t + strength * (first.t + index * spacing - point.t);
      const envelope = envelopes.get(point.sign);
      const target = envelope.offset + envelope.slope * t;
      return { ...point, t, value: point.value + strength * (target - point.value) };
    });
    const swings = extrema.slice(1, bends.confirmed.length).map((point, index) => Math.abs(point.value - extrema[index].value));
    const amplitude = swings.slice().sort((a, b) => a - b)[Math.floor(swings.length / 2)] / 2;
    return { extrema, amplitude, peakSpread: Math.min(...swings) / Math.max(...swings) };
  }
  function detectWave(stroke, options = {}) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 8) {
      return null;
    }
    const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
    const length = strokeLength(stroke);
    if (length <= cellSize * PRIMITIVE_DEFAULTS.waveMinLengthCells) {
      return null;
    }
    const samples = resamplePath(stroke.points, PRIMITIVE_DEFAULTS.waveSamplePoints);
    if (samples.length < 16) {
      return null;
    }
    let meanX = 0;
    let meanY = 0;
    for (const point of samples) {
      meanX += point.x;
      meanY += point.y;
    }
    meanX /= samples.length;
    meanY /= samples.length;
    let covarianceXX = 0;
    let covarianceXY = 0;
    let covarianceYY = 0;
    for (const point of samples) {
      const dx = point.x - meanX;
      const dy = point.y - meanY;
      covarianceXX += dx * dx;
      covarianceXY += dx * dy;
      covarianceYY += dy * dy;
    }
    if (covarianceXX + covarianceYY <= 0) {
      return null;
    }
    let axisAngle = 0.5 * Math.atan2(2 * covarianceXY, covarianceXX - covarianceYY);
    let axisX = Math.cos(axisAngle);
    let axisY = Math.sin(axisAngle);
    let normalX = -axisY;
    let normalY = axisX;
    let along = [];
    let across = [];
    let minAlong = Infinity;
    let maxAlong = -Infinity;
    for (const point of samples) {
      const dx = point.x - meanX;
      const dy = point.y - meanY;
      const u = dx * axisX + dy * axisY;
      along.push(u);
      across.push(dx * normalX + dy * normalY);
      minAlong = Math.min(minAlong, u);
      maxAlong = Math.max(maxAlong, u);
    }
    if (along[along.length - 1] < along[0]) {
      axisX = -axisX;
      axisY = -axisY;
      normalX = -normalX;
      normalY = -normalY;
      axisAngle = Math.atan2(axisY, axisX);
      for (let index = 0;index < along.length; index += 1) {
        along[index] = -along[index];
        across[index] = -across[index];
      }
      const previousMin = minAlong;
      minAlong = -maxAlong;
      maxAlong = -previousMin;
    }
    const span = maxAlong - minAlong;
    if (!(span > 0) || length / span < PRIMITIVE_DEFAULTS.waveMinPathRatio) {
      return null;
    }
    let backward = 0;
    for (let index = 1;index < along.length; index += 1) {
      if (along[index] < along[index - 1]) {
        backward += along[index - 1] - along[index];
      }
    }
    if (backward > span * PRIMITIVE_DEFAULTS.waveMaxBacktrackRatio) {
      return null;
    }
    const minAmplitude = Math.max(cellSize * PRIMITIVE_DEFAULTS.waveMinAmplitudeCells, span * PRIMITIVE_DEFAULTS.waveMinAmplitudeRatio);
    const maxAmplitude = span * PRIMITIVE_DEFAULTS.waveMaxAmplitudeRatio;
    if (maxAmplitude < minAmplitude) {
      return null;
    }
    const normalized = along.map((value) => (value - minAlong) / span);
    const linear = linearResidualSse(normalized, across);
    if (linear.sse / normalized.length < minAmplitude * minAmplitude * 0.2) {
      return null;
    }
    const maxCycles = Math.min(PRIMITIVE_DEFAULTS.waveMaxCycles, span / (cellSize * PRIMITIVE_DEFAULTS.waveMinWavelengthCells));
    if (maxCycles < PRIMITIVE_DEFAULTS.waveMinCycles) {
      return null;
    }
    const bends = fitWaveBends(normalized, across, span);
    if (bends && bends.straightBendRatio > 0.75)
      return null;
    const totalLength = length;
    const first = samples[0];
    const last = samples[samples.length - 1];
    const firstAlong = (first.x - meanX) * axisX + (first.y - meanY) * axisY;
    const lastAlong = (last.x - meanX) * axisX + (last.y - meanY) * axisY;
    const reversed = lastAlong < firstAlong;
    const evaluate = (cycles) => {
      const fit = fitHarmonic(normalized, across, Math.PI * 2 * cycles);
      if (!fit) {
        return null;
      }
      if (fit.amplitude < minAmplitude || fit.amplitude > maxAmplitude) {
        return null;
      }
      const explained = 1 - fit.sse / linear.sse;
      if (explained < PRIMITIVE_DEFAULTS.waveMinSineFit) {
        return null;
      }
      const residual = Math.sqrt(fit.sse / normalized.length);
      if (residual / fit.amplitude > PRIMITIVE_DEFAULTS.waveMaxResidualRatio) {
        return null;
      }
      const residualSeries = across.map((value, index) => value - (linear.offset + linear.slope * normalized[index]));
      const oscillation = waveOscillationStats(normalized, residualSeries, cycles, fit.amplitude);
      if (!oscillation) {
        return null;
      }
      return { fit, explained, residual, oscillation };
    };
    const candidates = [];
    const step = 0.1;
    for (let cycles = PRIMITIVE_DEFAULTS.waveMinCycles;cycles <= maxCycles; cycles += step) {
      const fit = fitHarmonic(normalized, across, Math.PI * 2 * cycles);
      if (fit) {
        candidates.push({ cycles, sse: fit.sse });
      }
    }
    candidates.sort((a, b) => a.sse - b.sse);
    const tried = new Set;
    for (const candidate of candidates) {
      const key = candidate.cycles.toFixed(2);
      if (tried.has(key))
        continue;
      tried.add(key);
      if (tried.size > 6)
        break;
      const result = evaluate(candidate.cycles);
      if (!result)
        continue;
      const { fit, explained, residual } = result;
      const omega = Math.PI * 2 * candidate.cycles;
      const firstPoint = samples[0];
      const lastPoint = samples[samples.length - 1];
      const startT = Number.isFinite(firstPoint.t) ? firstPoint.t : 0;
      const endT = Number.isFinite(lastPoint.t) ? lastPoint.t : samples.length - 1;
      const pointCount = Math.max(48, Math.min(400, Math.ceil(candidate.cycles * PRIMITIVE_DEFAULTS.waveSmoothPointsPerCycle)));
      const points2 = [];
      for (let index = 0;index <= pointCount; index += 1) {
        const fraction = index / pointCount;
        const position = reversed ? 1 - fraction : fraction;
        const u = minAlong + position * span;
        const value = fit.coefficients[0] + fit.coefficients[1] * (position - 0.5) + fit.coefficients[2] * Math.sin(omega * position) + fit.coefficients[3] * Math.cos(omega * position);
        points2.push({
          x: meanX + axisX * u + normalX * value,
          y: meanY + axisY * u + normalY * value,
          pressure: 0.5,
          t: startT + (endT - startT) * fraction
        });
      }
      const angle2 = normalizeLineAngle(axisAngle * 180 / Math.PI);
      const wave2 = {
        angle: angle2,
        amplitude: fit.amplitude,
        wavelength: span / candidate.cycles,
        cycles: candidate.cycles,
        phase: Math.atan2(fit.coefficients[3], fit.coefficients[2]),
        baseline: { cx: meanX, cy: meanY, dx: axisX, dy: axisY },
        score: explained,
        residual,
        peakSpread: result.oscillation.peakSpread
      };
      const sensitivity2 = speedSensitivity(stroke, options);
      return {
        kind: "wave",
        points: points2,
        bbox: computeBBox(points2),
        angle: angle2,
        wave: wave2,
        amplitude: fit.amplitude,
        wavelength: wave2.wavelength,
        cycles: wave2.cycles,
        length: totalLength,
        span,
        closed: false,
        smoothed: true,
        speed: sensitivity2.speed,
        speedFactor: sensitivity2.factor
      };
    }
    if (!bends)
      return null;
    const bendCycles = 1 / bends.period;
    const minBendAmplitude = Math.max(1.5, cellSize * 0.12, span * 0.005);
    if (bendCycles < PRIMITIVE_DEFAULTS.waveMinCycles || bendCycles > PRIMITIVE_DEFAULTS.waveMaxCycles || bends.period * span < Math.max(7, cellSize * 0.5) || bends.amplitude < minBendAmplitude || bends.amplitude > maxAmplitude)
      return null;
    const regularized = regularizeWaveBends(bends);
    const points = [];
    const firstTime = Number.isFinite(samples[0].t) ? samples[0].t : 0;
    const lastTime = Number.isFinite(samples[samples.length - 1].t) ? samples[samples.length - 1].t : samples.length - 1;
    const anchors = [
      { t: normalized[0], value: bends.residual[0], sign: 0 },
      ...regularized.extrema,
      { t: normalized[normalized.length - 1], value: bends.residual[bends.residual.length - 1], sign: 0 }
    ];
    for (let side = 1;side < anchors.length; side += 1) {
      const a = anchors[side - 1];
      const b = anchors[side];
      if (b.t <= a.t)
        continue;
      const steps = Math.max(4, Math.ceil((b.t - a.t) / bends.period * PRIMITIVE_DEFAULTS.waveSmoothPointsPerCycle));
      for (let step2 = side === 1 ? 0 : 1;step2 <= steps; step2 += 1) {
        const fraction = step2 / steps;
        const position = a.t + (b.t - a.t) * fraction;
        const blend = a.sign && b.sign ? (1 - Math.cos(Math.PI * fraction)) / 2 : a.sign ? 1 - Math.cos(Math.PI * fraction / 2) : Math.sin(Math.PI * fraction / 2);
        const value = a.value + (b.value - a.value) * blend + bends.baseline.offset + bends.baseline.slope * position;
        const u = minAlong + position * span;
        points.push({
          x: meanX + axisX * u + normalX * value,
          y: meanY + axisY * u + normalY * value,
          pressure: 0.5,
          t: firstTime + (lastTime - firstTime) * position
        });
      }
    }
    const angle = normalizeLineAngle(axisAngle * 180 / Math.PI);
    const wave = {
      angle,
      amplitude: regularized.amplitude,
      wavelength: bends.period * span,
      cycles: bendCycles,
      phase: 0,
      baseline: { cx: meanX, cy: meanY, dx: axisX, dy: axisY },
      score: 1 - bends.fitError * bends.fitError,
      residual: bends.fitError * bends.amplitude,
      peakSpread: regularized.peakSpread
    };
    const sensitivity = speedSensitivity(stroke, options);
    return {
      kind: "wave",
      points,
      bbox: computeBBox(points),
      angle,
      wave,
      amplitude: wave.amplitude,
      wavelength: wave.wavelength,
      cycles: wave.cycles,
      length,
      span,
      closed: false,
      smoothed: true,
      speed: sensitivity.speed,
      speedFactor: sensitivity.factor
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
        anchorStart: line.anchorStart,
        angle: line.angle,
        barrier: true
      },
      line
    };
  }
  function straightenWaveStroke(stroke, options = {}) {
    const wave = detectWave(stroke, options);
    if (!wave) {
      return null;
    }
    return {
      stroke: {
        ...stroke,
        points: wave.points,
        bbox: wave.bbox,
        primitive: "wave",
        angle: wave.angle,
        wave: wave.wave,
        barrier: true
      },
      shape: wave
    };
  }
  function extractPrimitives(strokes, options = {}, cache = null) {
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
      const cached = cache?.get(stroke);
      if (cached && cached.points === stroke.points) {
        if (cached.result?.line)
          lines.push(cached.result);
        else if (cached.result?.shape)
          shapes.push(cached.result);
        else
          textStrokes.push(stroke);
        continue;
      }
      const remember = (result) => cache?.set(stroke, { points: stroke.points, result });
      const arrow = options.arrowGestures !== false ? detectArrow(stroke) : null;
      if (arrow) {
        const result = { stroke: {
          ...stroke,
          points: arrow.points,
          bbox: arrow.bbox,
          primitive: "arrow",
          barrier: true,
          angle: arrow.angle,
          arrow: arrow.arrow
        }, shape: arrow };
        remember(result);
        shapes.push(result);
        continue;
      }
      const shapeResult = straightenShapeStroke(stroke, options);
      if (shapeResult) {
        remember(shapeResult);
        shapes.push(shapeResult);
        continue;
      }
      const ellipseResult = straightenEllipseStroke(stroke, options);
      if (ellipseResult) {
        remember(ellipseResult);
        shapes.push(ellipseResult);
        continue;
      }
      const waveResult = straightenWaveStroke(stroke, options);
      if (waveResult) {
        remember(waveResult);
        shapes.push(waveResult);
        continue;
      }
      const lineResult = straightenLineStroke(stroke, options);
      if (lineResult) {
        remember(lineResult);
        lines.push(lineResult);
      } else {
        remember(null);
        textStrokes.push(stroke);
      }
    }
    if (options.canvas?.mode === "a4-grid") {
      for (const item of lines.concat(shapes)) {
        const stroke = magnetizeStroke(item.stroke, options.canvas);
        if (stroke === item.stroke)
          continue;
        item.stroke = stroke;
        if (item.line)
          item.line = { ...item.line, points: stroke.points, bbox: stroke.bbox, angle: stroke.angle };
        if (item.shape)
          item.shape = { ...item.shape, points: stroke.points, bbox: stroke.bbox };
      }
    }
    return { lines, shapes, textStrokes };
  }
  function detectArrow(stroke) {
    if (!stroke || !Array.isArray(stroke.points))
      return null;
    const result = continuousArrow(stroke);
    return result ? {
      kind: "arrow",
      points: result.points,
      bbox: result.bbox,
      angle: result.angle,
      arrow: result.arrow,
      closed: false,
      smoothed: true
    } : null;
  }
  function preparedPrimitive(stroke) {
    const kind = stroke.primitive;
    if (kind === "line") {
      return { stroke, line: { angle: stroke.angle, length: strokeLength(stroke), straightness: 1 } };
    }
    if (!["ellipse", "rectangle", "angle", "open-rectangle", "wave", "arrow"].includes(kind)) {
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
        wave: stroke.wave,
        arrow: stroke.arrow,
        angle: stroke.angle,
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
    detectArrow,
    detectEllipse,
    detectLine,
    detectShape,
    detectWave,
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
    straightenWaveStroke,
    strokeSpeed
  };
});

// engine/document.js
var require_document = __commonJS((exports2, module2) => {
  var { VDBGrid } = require_vdb_grid();
  var { clusterStrokes, summarizeCluster } = require_clustering();
  var { ellipseContainsStroke } = require_primitives();
  var { normalizeCanvas, marginX, paperRegion, samePaperRegion } = require_paper();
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
    normalizeArrow,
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
    if (source.paperRegion === "body" || source.paperRegion === "margin")
      target.paperRegion = source.paperRegion;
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
    const arrow = normalizeArrow(source.arrow);
    if (arrow)
      target.arrow = arrow;
    if (Number.isFinite(source.angle)) {
      target.angle = source.angle;
    }
    if (typeof source.barrier === "boolean") {
      target.barrier = source.barrier;
    }
    if (typeof source.closed === "boolean")
      target.closed = source.closed;
    if (source.ellipse && Number.isFinite(source.ellipse.cx) && Number.isFinite(source.ellipse.cy) && Number.isFinite(source.ellipse.rx) && Number.isFinite(source.ellipse.ry) && Number.isFinite(source.ellipse.rotation)) {
      target.ellipse = {
        cx: source.ellipse.cx,
        cy: source.ellipse.cy,
        rx: source.ellipse.rx,
        ry: source.ellipse.ry,
        rotation: source.ellipse.rotation
      };
    }
    if (source.wave && Number.isFinite(source.wave.amplitude) && Number.isFinite(source.wave.wavelength) && Number.isFinite(source.wave.cycles) && Number.isFinite(source.wave.angle)) {
      target.wave = {
        angle: source.wave.angle,
        amplitude: source.wave.amplitude,
        wavelength: source.wave.wavelength,
        cycles: source.wave.cycles,
        phase: Number.isFinite(source.wave.phase) ? source.wave.phase : 0,
        baseline: source.wave.baseline && typeof source.wave.baseline === "object" ? {
          cx: Number.isFinite(source.wave.baseline.cx) ? source.wave.baseline.cx : 0,
          cy: Number.isFinite(source.wave.baseline.cy) ? source.wave.baseline.cy : 0,
          dx: Number.isFinite(source.wave.baseline.dx) ? source.wave.baseline.dx : 1,
          dy: Number.isFinite(source.wave.baseline.dy) ? source.wave.baseline.dy : 0
        } : null,
        score: Number.isFinite(source.wave.score) ? source.wave.score : 0,
        residual: Number.isFinite(source.wave.residual) ? source.wave.residual : 0,
        peakSpread: Number.isFinite(source.wave.peakSpread) ? source.wave.peakSpread : 0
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
      this.historyStrokeCache = new WeakMap;
      this.historyNodeCache = new WeakMap;
      this.canvas = normalizeCanvas(options.canvas, this.cellSize);
      this.canvasModeStored = false;
      this.canvasHeight = Number.isFinite(options.canvasHeight) ? options.canvasHeight : this.canvas.height;
      this.canvas.cellSize = this.cellSize;
      this.canvas.height = this.canvasHeight;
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
        this.canvas.height = height;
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
      this.canvas.cellSize = this.cellSize;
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
    captureHistoryState() {
      const copyStroke = (stroke) => {
        const cached = this.historyStrokeCache.get(stroke);
        const keys = Object.keys(stroke);
        if (cached && keys.length === cached.keys.length && keys.every((key) => cached.source[key] === stroke[key]))
          return cached.copy;
        const source = { ...stroke };
        const copy = cloneValue(stroke);
        this.historyStrokeCache.set(stroke, { keys, source, copy });
        return copy;
      };
      const copyNode = (node) => {
        const strokes = node.strokes.map(copyStroke);
        const keys = Object.keys(node).filter((key) => key !== "strokes");
        const cached = this.historyNodeCache.get(node);
        if (cached && keys.length === cached.keys.length && keys.every((key) => cached.source[key] === node[key]) && strokes.length === cached.copy.strokes.length && strokes.every((stroke, index) => stroke === cached.copy.strokes[index])) {
          return cached.copy;
        }
        const source = Object.fromEntries(keys.map((key) => [key, node[key]]));
        const copy = { ...cloneValue(source), strokes };
        this.historyNodeCache.set(node, { keys, source, copy });
        return copy;
      };
      return { wetStrokes: this.wetStrokes.map(copyStroke), nodes: this.nodes.map(copyNode) };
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
      const paperInk = marginX(this.canvas) !== null ? new Set(cells) : null;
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
      if (!isBarrierNode(node) && options.applyPaperClip !== false && marginX(this.canvas) !== null) {
        const edgeCell = this.canvas.widthCells - 4;
        const region = paperRegion(node.bbox ? node : { ...node, bbox: bboxOfStrokes(node.strokes || []) }, this.canvas);
        for (const key of cells) {
          const [cx] = parseCellKey(key);
          if (!paperInk.has(key) && (region === "margin" ? cx < edgeCell : cx >= edgeCell))
            cells.delete(key);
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
        if (marginX(this.canvas) !== null) {
          const edgeCell = this.canvas.widthCells - 4;
          const region = paperRegion(node, this.canvas);
          for (const key of field) {
            const [cx] = parseCellKey(key);
            if (!cells.has(key) && (region === "margin" ? cx < edgeCell : cx >= edgeCell))
              field.delete(key);
          }
        }
      }
      return field;
    }
    getWetVdbPreview() {
      const contentCells = new Set;
      const marginCells = new Set;
      const barrierCells = new Set;
      for (const stroke of this.wetStrokes) {
        const target = stroke.barrier === true || stroke.primitive === "line" ? barrierCells : paperRegion(stroke, this.canvas) === "margin" ? marginCells : contentCells;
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
        marginCells.delete(key);
      }
      const paddingCells = this.getPaddingCells();
      const contentField = dilateCellSet(contentCells, paddingCells);
      const marginField = dilateCellSet(marginCells, paddingCells);
      const edgeCell = marginX(this.canvas) === null ? null : this.canvas.widthCells - 4;
      if (edgeCell !== null) {
        for (const key of contentField) {
          if (parseCellKey(key)[0] >= edgeCell && !contentCells.has(key))
            contentField.delete(key);
        }
        for (const key of marginField) {
          if (parseCellKey(key)[0] < edgeCell && !marginCells.has(key))
            marginField.delete(key);
        }
      }
      for (const key of cutCells) {
        contentField.delete(key);
        marginField.delete(key);
      }
      return {
        cellSize: this.cellSize,
        paddingCells,
        boundary: cellPairs(new Set([...extractBoundary(contentField), ...extractBoundary(marginField)])),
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
        if (!samePaperRegion(contentNodes[a], contentNodes[b], this.canvas))
          return;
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
          const regionKey = marginX(this.canvas) === null ? key : `${paperRegion(node, this.canvas)}:${key}`;
          const owner = cellOwner.get(regionKey);
          if (owner === undefined) {
            cellOwner.set(regionKey, i);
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
          ...marginX(this.canvas) !== null ? { paperRegion: paperRegion(primary, this.canvas) } : {},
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
    removeStrokes(ids, replacement = null) {
      const selected = new Set(ids);
      this.wetStrokes = this.wetStrokes.filter((stroke) => !selected.has(stroke.id));
      const removedNodes = new Set;
      let replacementNode = null;
      this.nodes = this.nodes.filter((node) => {
        const remaining = node.strokes.filter((stroke) => !selected.has(stroke.id));
        if (remaining.length === node.strokes.length)
          return true;
        if (remaining.length === 0) {
          if (replacement && !replacementNode) {
            replacementNode = node;
            node.strokes = [replacement];
            node.kind = "shape";
            node.primitive = replacement.primitive;
            node.barrier = true;
            node.closed = false;
            node.arrow = replacement.arrow;
            node.angle = replacement.angle;
            node.bbox = { ...replacement.bbox };
            for (const key of ["lines", "baseline", "ellipse", "wave", "recognizedText", "recognition", "renderMode"])
              delete node[key];
            return true;
          }
          removedNodes.add(node.id);
          return false;
        }
        node.strokes = remaining;
        node.bbox = bboxOfStrokes(remaining);
        this.clearNodeText(node.id);
        if (Array.isArray(node.lines)) {
          node.lines = node.lines.map((line) => {
            const strokes = remaining.filter((stroke) => line.strokeIds.includes(stroke.id));
            const bbox = bboxOfStrokes(strokes);
            return { ...line, strokeIds: strokes.map((stroke) => stroke.id), bbox, baseline: bbox ? bbox.maxY : 0 };
          }).filter((line) => line.strokeIds.length);
        }
        if (Number.isFinite(node.baseline))
          node.baseline = node.bbox.maxY;
        return true;
      });
      for (const node of this.nodes) {
        for (const key of ["targetNodeId", "fromNodeId", "toNodeId"]) {
          if (removedNodes.has(node[key])) {
            node[key] = replacementNode ? replacementNode.id : null;
            if (key === "targetNodeId")
              node.targetLineId = null;
          }
        }
        if (node.targetLineId) {
          const target = this.nodes.find((item) => item.id === node.targetNodeId);
          if (!target?.lines?.some((line) => line.id === node.targetLineId))
            node.targetLineId = null;
        }
        for (const key of ["groupedNodeIds", "enclosedNodeIds"]) {
          if (Array.isArray(node[key]))
            node[key] = Array.from(new Set(node[key].flatMap((id) => removedNodes.has(id) ? replacementNode ? [replacementNode.id] : [] : [id])));
        }
      }
      this.rebuildIndexesAndGrid();
      return replacementNode;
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
        cellSize: this.cellSize,
        canvas: this.canvas,
        grid: this.grid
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
        canvas: { ...this.canvas, height: Math.round(this.canvasHeight) },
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
      document2.canvas = normalizeCanvas(data.canvas, document2.cellSize);
      if (Number.isFinite(data.canvas?.height))
        document2.canvasHeight = document2.canvas.height;
      if (data.canvas?.mode === "a4-grid" || data.canvas?.mode === "free-dots") {
        document2.canvasModeStored = true;
        document2.cellSize = document2.canvas.cellSize;
        document2.grid = new VDBGrid(document2.cellSize);
      } else {
        document2.canvas.cellSize = document2.cellSize;
      }
      document2.canvas.height = document2.canvasHeight;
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
  var { computeBBox, bboxOfStrokes, rasterizeStroke } = require_geometry();
  var { paperRegion } = require_paper();
  var EMPTY_RECORD = { nodes: [], strokes: [] };

  class CompilePipeline {
    constructor(options = {}) {
      this.document = options.document;
      this.primitiveCache = options.primitiveCache || null;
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
        lineSensitivity: this.options.lineSensitivity,
        ellipseSensitivity: this.options.ellipseSensitivity,
        arrowGestures: this.options.arrowGestures,
        canvas: this.document.canvas
      }, this.primitiveCache);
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
        canvas: this.document.canvas,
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
          ellipse: shape.ellipse || null,
          wave: shape.wave || null,
          arrow: shape.arrow || null,
          angle: shape.angle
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
            baseline: summary.baseline,
            paperRegion: paperRegion({ bbox: bboxOfStrokes(strokes) }, this.document.canvas)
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
    if (stroke.primitive === "line" && stroke.anchorStart === true)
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

// engine/erase-gesture.js
var require_erase_gesture = __commonJS((exports2, module2) => {
  var { computeBBox, strokeLength, strokeSeparation } = require_geometry();
  var { simplifyPoints } = require_primitives();
  function convexHull(points) {
    const sorted = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const half = (items) => {
      const result = [];
      for (const point of items) {
        while (result.length > 1 && cross(result[result.length - 2], result[result.length - 1], point) <= 0)
          result.pop();
        result.push(point);
      }
      return result.slice(0, -1);
    };
    return half(sorted).concat(half(sorted.slice().reverse()));
  }
  function insideHull(point, hull, margin = 2) {
    return hull.every((a, index) => {
      const b = hull[(index + 1) % hull.length];
      return (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x) >= -margin * Math.hypot(b.x - a.x, b.y - a.y);
    });
  }
  function analyzeEraseGesture(points) {
    if (!Array.isArray(points) || points.length < 6)
      return null;
    const bbox = computeBBox(points);
    if (Math.max(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY) < 18)
      return null;
    const simplified = simplifyPoints(points, 2);
    let turns = 0;
    let sharp = 0;
    let previousSign = 0;
    const nearCorner = (index, direction) => {
      let remaining = 1.2;
      let point = points[index];
      for (let next = index + direction;next >= 0 && next < points.length; next += direction) {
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
    for (let index = 1;index < simplified.length - 1; index += 1) {
      const a = simplified[index - 1], b = simplified[index], c = simplified[index + 1];
      const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
      if (Math.min(Math.hypot(ax, ay), Math.hypot(bx, by)) < 3)
        continue;
      const angle = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
      if (Math.abs(angle) < Math.PI / 5)
        continue;
      const sign = Math.sign(angle);
      if (sign !== previousSign) {
        turns += 1;
        const rawIndex = points.indexOf(b);
        const before = nearCorner(rawIndex, -1), after = nearCorner(rawIndex, 1);
        const ux = b.x - before.x, uy = b.y - before.y, vx = after.x - b.x, vy = after.y - b.y;
        const localAngle = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
        if (localAngle > Math.PI / 2 && Math.abs(angle) > Math.PI * 0.46)
          sharp += 1;
        previousSign = sign;
      }
    }
    if (turns < 3 || strokeLength({ points }) < 40)
      return null;
    const hull = convexHull(points);
    if (hull.length < 3)
      return null;
    return { points, bbox, hull, sharp: sharp >= 3 };
  }
  function gestureCoverage(stroke, gesture) {
    let covered = 0, length = 0;
    for (let index = 1;index < stroke.points.length; index += 1) {
      const a = stroke.points[index - 1], b = stroke.points[index];
      const segmentLength = Math.hypot(b.x - a.x, b.y - a.y);
      const steps = Math.max(1, Math.ceil(segmentLength / 3));
      for (let step = 0;step < steps; step += 1) {
        const u = (step + 0.5) / steps;
        if (insideHull({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, gesture.hull))
          covered += segmentLength / steps;
      }
      length += segmentLength;
    }
    return length > 0 ? covered / length : Number(insideHull(stroke.points[0], gesture.hull));
  }
  function findEraseTargets(points, strokes, state = null) {
    if (!Array.isArray(points) || points.length < 2)
      return [];
    const bboxOfGesture = computeBBox(points);
    const gestureStroke = { points: points.slice() };
    const touching = strokes.filter((stroke) => {
      const bbox = stroke.bbox || computeBBox(stroke.points);
      if (bbox.maxX < bboxOfGesture.minX - 3 || bbox.minX > bboxOfGesture.maxX + 3 || bbox.maxY < bboxOfGesture.minY - 3 || bbox.minY > bboxOfGesture.maxY + 3)
        return false;
      return strokeSeparation(gestureStroke, stroke).distance <= 3;
    });
    if (!touching.length)
      return [];
    if (!state?.active) {
      const activates = (gesture2) => gesture2 && touching.some((stroke) => gestureCoverage(stroke, gesture2) >= 0.5);
      const gesture = analyzeEraseGesture(points);
      let active = activates(gesture);
      if (!active && !gesture) {
        const corners = simplifyPoints(points, 2);
        for (let index = 4;!active && index < corners.length - 1; index += 1) {
          active = activates(analyzeEraseGesture(points.slice(0, points.indexOf(corners[index]) + 1)));
        }
      }
      if (!active)
        return [];
      if (state)
        state.active = true;
    }
    return touching;
  }
  module2.exports = { analyzeEraseGesture, findEraseTargets };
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
  var { computeBBox, createId } = require_geometry();
  var { snapPrimitiveStroke } = require_snapping();
  var { findEraseTargets } = require_erase_gesture();
  var { recognizeArrow, ARROW_GAP_MS } = require_arrows();
  var { normalizeCanvas, magnetizeStroke } = require_paper();
  var ENGINE_DEFAULTS = {
    cellSize: 32,
    clusterXRadiusFast: 64,
    clusterXRadiusSlow: 24,
    clusterYRadius: 20,
    fastTimeGapMs: 400,
    lineTolerancePx: 16,
    lineMinVoxels: 12,
    lineSensitivity: 1,
    ellipseSensitivity: 1,
    paddingCells: 0,
    smoothingCells: 2,
    blockingMaxGapCells: 16,
    structuralModifiers: false,
    scratchErase: false,
    arrowGestures: true,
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
        lineSensitivity: Math.max(0.5, Math.min(2, pickNumber(options.lineSensitivity, ENGINE_DEFAULTS.lineSensitivity))),
        ellipseSensitivity: pickNumber(options.ellipseSensitivity, ENGINE_DEFAULTS.ellipseSensitivity),
        paddingCells: Math.max(0, pickNumber(options.paddingCells, ENGINE_DEFAULTS.paddingCells)),
        smoothingCells: Math.max(0, pickNumber(options.smoothingCells, ENGINE_DEFAULTS.smoothingCells)),
        blockingMaxGapCells: Math.max(0, pickNumber(options.blockingMaxGapCells, ENGINE_DEFAULTS.blockingMaxGapCells)),
        historyLimit: pickNumber(options.historyLimit, ENGINE_DEFAULTS.historyLimit),
        scratchErase: typeof options.scratchErase === "boolean" ? options.scratchErase : ENGINE_DEFAULTS.scratchErase,
        arrowGestures: typeof options.arrowGestures === "boolean" ? options.arrowGestures : ENGINE_DEFAULTS.arrowGestures,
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
      this.primitiveCache = new WeakMap;
      this.pipeline = this.createPipeline();
      this.recentGestureStrokes = [];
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
        primitiveCache: this.primitiveCache,
        options: { ...this.options, canvas: this.document.canvas }
      });
    }
    configure(options = {}) {
      const previousLineSensitivity = this.options.lineSensitivity;
      this.primitiveCache = new WeakMap;
      for (const key of ["scratchErase", "arrowGestures"]) {
        if (typeof options[key] === "boolean") {
          if (this.options[key] !== options[key])
            this.recentGestureStrokes = [];
          this.options[key] = options[key];
        }
      }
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
      if (Number.isFinite(options.lineSensitivity)) {
        this.options.lineSensitivity = Math.max(0.5, Math.min(2, options.lineSensitivity));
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
      return changed || previousLineSensitivity !== this.options.lineSensitivity;
    }
    load(raw) {
      this.primitiveCache = new WeakMap;
      this.recentGestureStrokes = [];
      this.document = GraphiteDocument.fromJSON(raw, {
        cellSize: this.options.cellSize,
        paddingCells: this.options.paddingCells,
        smoothingCells: this.options.smoothingCells,
        blockingMaxGapCells: this.options.blockingMaxGapCells
      });
      this.document.mergeOptions = this.getMergeOptions();
      this.options.cellSize = this.document.cellSize;
      this.document.rebuildIndexesAndGrid();
      this.document.mergeContentNodesByFieldOverlap();
      this.pipeline = this.createPipeline();
      this.history.clear();
      return {
        canvasHeight: this.document.canvasHeight,
        canvas: this.document.canvas,
        canvasModeStored: this.document.canvasModeStored,
        wetStrokes: this.document.wetStrokes.length,
        nodes: this.document.nodes.length
      };
    }
    preparePrimitiveStrokes() {
      let changed = 0;
      const primitive = extractPrimitives(this.document.wetStrokes, { ...this.options, canvas: this.document.canvas }, this.primitiveCache);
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
    warmPrimitiveCache(stroke) {
      extractPrimitives([stroke], { ...this.options, canvas: this.document.canvas }, this.primitiveCache);
    }
    applyBackgroundResult(result, operation) {
      if (!result)
        return false;
      const before = operation === "compile" ? this.document.captureHistoryState() : null;
      const document2 = this.document;
      const existing = new Map(document2.getContentStrokes().map((stroke) => [stroke.id, stroke]));
      for (const stroke of result.changedStrokes)
        existing.set(stroke.id, stroke);
      document2.wetStrokes = result.state.wetStrokes.map((id) => existing.get(id));
      if (operation === "compile") {
        document2.nodes = result.state.nodes.map((node) => ({ ...node, strokes: node.strokes.map((id) => existing.get(id)) }));
      } else {
        for (const [id, vdb] of result.nodeVdb || []) {
          const node = document2.getNode(id);
          if (node)
            node.vdb = vdb;
        }
      }
      document2.wetIndex = new Map(document2.wetStrokes.map((stroke) => [stroke.id, stroke]));
      document2.nodeIndex = new Map(document2.nodes.map((node) => [node.id, node]));
      document2.grid.cells = result.grid.cells;
      document2.grid.owners = result.grid.owners;
      document2.barrierCells = result.grid.barriers;
      if (operation === "compile") {
        this.history.record({ label: "compile", before, after: document2.captureHistoryState() });
      }
      return true;
    }
    getWetVdbPreview() {
      return this.document.getWetVdbPreview();
    }
    addStroke(rawPoints, meta = {}) {
      this.lastStrokeChange = { nodesChanged: false };
      let stroke = this.document.createStroke(rawPoints, meta);
      if (!stroke) {
        return null;
      }
      const before = this.document.captureHistoryState();
      const eraseTargets = this.previewErase(stroke.points, meta.eraseState);
      if (eraseTargets.length) {
        this.lastStrokeChange.nodesChanged = true;
        this.document.removeStrokes(eraseTargets.map((item) => item.id));
        this.recentGestureStrokes = [];
        this.history.record({ label: "erase", before, after: this.document.captureHistoryState() });
        return { gesture: "erase", erasedStrokeIds: eraseTargets.map((item) => item.id) };
      }
      const existingIds = new Set(this.getContentStrokes().map((item) => item.id));
      const startedAt = Number.isFinite(meta.startedAt) ? meta.startedAt : stroke.createdAt;
      const rawStroke = { ...stroke, startedAt, points: stroke.points.map((point) => ({ ...point })) };
      const windowStart = this.recentGestureStrokes.reduce((earliest, item) => {
        const gap = startedAt - item.createdAt;
        return gap >= 0 && gap <= ARROW_GAP_MS ? Math.min(earliest, item.startedAt ?? item.createdAt) : earliest;
      }, startedAt);
      this.recentGestureStrokes = this.recentGestureStrokes.filter((item) => existingIds.has(item.id) && item.createdAt <= startedAt && windowStart - item.createdAt <= ARROW_GAP_MS);
      const arrow = this.options.arrowGestures ? recognizeArrow(stroke, this.recentGestureStrokes, startedAt) : null;
      if (arrow && arrow.stroke) {
        this.lastStrokeChange.nodesChanged = true;
        stroke = arrow.stroke;
        const replaced = this.document.removeStrokes(arrow.consumed, stroke);
        if (!replaced)
          this.document.addWetStroke(stroke);
        this.recentGestureStrokes = [];
        this.history.record({ label: "arrow", before, after: this.document.captureHistoryState() });
        return stroke;
      }
      const targets = this.document.wetStrokes.map((item) => ({ stroke: item }));
      for (const node of this.document.nodes) {
        if ((node.kind === "line" || node.kind === "shape") && node.strokes.length === 1) {
          targets.push({ node, stroke: { ...node.strokes[0], primitive: node.primitive || node.strokes[0].primitive } });
        }
      }
      const snapped = arrow && arrow.pending ? null : snapPrimitiveStroke(stroke, targets, this.options);
      if (snapped) {
        stroke = magnetizeStroke(snapped.stroke, this.document.canvas);
        for (const target of snapped.targets) {
          if (!target.node)
            this.document.removeWetStroke(target.stroke.id);
        }
      }
      const saved = snapped ? snapped.targets.filter((target) => target.node) : [];
      if (saved.length > 0) {
        this.lastStrokeChange.nodesChanged = true;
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
      if (!snapped)
        this.recentGestureStrokes.push(rawStroke);
      this.history.record({
        label: "stroke",
        before,
        after: this.document.captureHistoryState()
      });
      return stroke;
    }
    previewErase(points, state = null) {
      return this.options.scratchErase ? findEraseTargets(points, this.getContentStrokes(), state) : [];
    }
    reprocessArrows() {
      const before = this.document.captureHistoryState();
      const strokes = this.getContentStrokes().filter((stroke) => !stroke.primitive || stroke.primitive === "line").sort((a, b) => a.createdAt - b.createdAt);
      let recent = [], count = 0;
      for (const stroke of strokes) {
        const duration = Math.max(0, (stroke.points.at(-1)?.t || 0) - (stroke.points[0]?.t || 0));
        const startedAt = stroke.createdAt - duration;
        const windowStart = recent.reduce((earliest, item) => {
          const gap = startedAt - item.createdAt;
          return gap >= 0 && gap <= ARROW_GAP_MS ? Math.min(earliest, item.startedAt ?? item.createdAt) : earliest;
        }, startedAt);
        recent = recent.filter((item) => item.createdAt <= startedAt && windowStart - item.createdAt <= ARROW_GAP_MS);
        const result = recognizeArrow(stroke, recent, startedAt);
        if (!result?.stroke) {
          recent.push({ ...stroke, startedAt });
          continue;
        }
        const selected = new Set([stroke.id, ...result.consumed]);
        const wasCompiled = this.document.nodes.some((node) => node.strokes.some((item) => selected.has(item.id)));
        const replaced = this.document.removeStrokes([...selected], result.stroke);
        if (!replaced) {
          if (wasCompiled) {
            const arrow = result.stroke;
            this.document.addNode({
              id: createId("node"),
              kind: "shape",
              primitive: "arrow",
              barrier: true,
              closed: false,
              strokes: [arrow],
              bbox: arrow.bbox,
              createdAt: arrow.createdAt,
              angle: arrow.angle,
              arrow: arrow.arrow
            });
          } else
            this.document.addWetStroke(result.stroke);
        }
        recent = recent.filter((item) => !selected.has(item.id));
        count += 1;
      }
      if (count) {
        this.recentGestureStrokes = [];
        this.primitiveCache = new WeakMap;
        this.pipeline = this.createPipeline();
        this.history.record({ label: "arrows", before, after: this.document.captureHistoryState() });
      }
      return count;
    }
    compileWetStrokes() {
      if (this.document.wetStrokes.length === 0)
        return null;
      const before = this.document.captureHistoryState();
      const record = this.pipeline.run();
      if (!record) {
        this.document.restoreState(before);
        return null;
      }
      this.history.record({
        label: "compile",
        before,
        after: this.document.captureHistoryState()
      });
      return record;
    }
    setNodeText(nodeId, text, meta = {}) {
      const before = this.document.captureHistoryState();
      if (!this.document.setNodeText(nodeId, text, meta)) {
        return false;
      }
      this.history.record({
        label: "recognize",
        before,
        after: this.document.captureHistoryState()
      });
      return true;
    }
    setNodesText(items) {
      if (!Array.isArray(items) || items.length === 0) {
        return false;
      }
      const before = this.document.captureHistoryState();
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
        after: this.document.captureHistoryState()
      });
      return true;
    }
    clearNodeText(nodeId) {
      const before = this.document.captureHistoryState();
      if (!this.document.clearNodeText(nodeId)) {
        return false;
      }
      this.history.record({
        label: "restore-ink",
        before,
        after: this.document.captureHistoryState()
      });
      return true;
    }
    clearNodesText(nodeIds) {
      if (!Array.isArray(nodeIds) || nodeIds.length === 0) {
        return false;
      }
      const before = this.document.captureHistoryState();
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
        after: this.document.captureHistoryState()
      });
      return true;
    }
    undo() {
      this.recentGestureStrokes = [];
      const entry = this.history.undo();
      if (!entry) {
        return null;
      }
      this.document.restoreState(entry.before);
      return entry.label;
    }
    redo() {
      this.recentGestureStrokes = [];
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
    setCanvas(options) {
      if (this.getContentStrokes().length)
        return false;
      this.history.clear();
      this.recentGestureStrokes = [];
      this.document.canvas = normalizeCanvas({ ...this.document.canvas, ...options }, this.options.cellSize);
      this.document.setCanvasHeight(this.document.canvas.height);
      this.options.cellSize = this.document.canvas.cellSize;
      this.primitiveCache = new WeakMap;
      this.document.configure({ cellSize: this.options.cellSize });
      this.pipeline = this.createPipeline();
      return true;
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

// engine/background-state.js
var require_background_state = __commonJS((exports2, module2) => {
  function packState(state, versions = null) {
    const byId = new Map;
    for (const stroke of state.wetStrokes)
      byId.set(stroke.id, stroke);
    for (const node of state.nodes)
      for (const stroke of node.strokes)
        byId.set(stroke.id, stroke);
    let length = 0;
    for (const stroke of byId.values())
      length += stroke.points.length * 4;
    const samples = new Float64Array(length);
    const strokes = [];
    const geometryVersions = [];
    let offset = 0;
    for (const stroke of byId.values()) {
      const start = offset;
      for (const point of stroke.points) {
        samples[offset++] = point.x;
        samples[offset++] = point.y;
        samples[offset++] = point.pressure ?? 0.5;
        samples[offset++] = point.t ?? 0;
      }
      strokes.push({ ...stroke, points: [start, stroke.points.length] });
      if (versions) {
        if (!versions.points.has(stroke.points))
          versions.points.set(stroke.points, ++versions.next);
        geometryVersions.push([stroke.id, versions.points.get(stroke.points)]);
      }
    }
    return {
      samples,
      strokes,
      geometryVersions,
      canvas: state.canvas,
      wetStrokes: state.wetStrokes.map((stroke) => stroke.id),
      nodes: state.nodes.map((node) => ({ ...node, strokes: node.strokes.map((stroke) => stroke.id) }))
    };
  }
  function unpackState(packed, previous = null) {
    const byId = new Map;
    const versions = new Map(packed.geometryVersions);
    for (const stroke of packed.strokes) {
      const cached = previous?.get(stroke.id);
      if (cached && cached.version === versions.get(stroke.id) && cached.stroke.primitive === stroke.primitive && cached.stroke.barrier === stroke.barrier) {
        byId.set(stroke.id, cached.stroke);
        continue;
      }
      const [start, count] = stroke.points;
      const points = Array.from({ length: count }, (_, index) => {
        const offset = start + index * 4;
        return {
          x: packed.samples[offset],
          y: packed.samples[offset + 1],
          pressure: packed.samples[offset + 2],
          t: packed.samples[offset + 3]
        };
      });
      byId.set(stroke.id, { ...stroke, points });
    }
    if (previous) {
      previous.clear();
      for (const [id, stroke] of byId)
        previous.set(id, { version: versions.get(id), stroke });
    }
    return {
      canvas: packed.canvas,
      wetStrokes: packed.wetStrokes.map((id) => byId.get(id)),
      nodes: packed.nodes.map((node) => ({ ...node, strokes: node.strokes.map((id) => byId.get(id)) }))
    };
  }
  module2.exports = { packState, unpackState };
});

// engine/background.js
var require_background = __commonJS((exports2, module2) => {
  var { packState } = require_background_state();

  class BackgroundEngine {
    constructor(workerPath) {
      this.workerPath = workerPath;
      this.worker = null;
      this.pending = null;
      this.nextId = 0;
      this.versions = { points: new WeakMap, next: 0 };
    }
    async run(operation, options, state) {
      this.cancel();
      if (!this.worker) {
        const { Worker } = require("worker_threads");
        const worker = new Worker(this.workerPath);
        this.worker = worker;
        worker.on("message", (result) => {
          if (this.worker !== worker || this.pending?.id !== result.id)
            return;
          const pending = this.pending;
          this.pending = null;
          if (result.error)
            pending.reject(new Error(result.error));
          else
            pending.resolve(result);
        });
        worker.on("error", (error) => {
          if (this.worker !== worker)
            return;
          this.worker = null;
          const pending = this.pending;
          this.pending = null;
          pending?.reject(error);
        });
        worker.on("exit", (code) => {
          if (this.worker !== worker)
            return;
          this.worker = null;
          const pending = this.pending;
          this.pending = null;
          pending?.reject(new Error(`Graphite background worker exited (${code})`));
        });
      }
      const id = ++this.nextId;
      return new Promise((resolve, reject) => {
        this.pending = { id, resolve, reject };
        try {
          const packed = packState(state, this.versions);
          this.worker.postMessage({ id, operation, options, packed }, [packed.samples.buffer]);
        } catch (error) {
          this.pending = null;
          reject(error);
        }
      });
    }
    cancel() {
      if (!this.pending)
        return;
      this.pending.resolve(null);
      this.pending = null;
      this.close();
    }
    close() {
      const worker = this.worker;
      this.worker = null;
      if (this.pending)
        this.pending.resolve(null);
      this.pending = null;
      if (worker)
        worker.terminate();
    }
  }
  module2.exports = { BackgroundEngine };
});

// src/stroke-path.js
var require_stroke_path = __commonJS((exports2, module2) => {
  class InkPath {
    constructor(points = []) {
      this.prefix = "";
      this.count = 0;
      for (const point of points)
        this.add(point);
    }
    add(point) {
      if (!this.count) {
        this.prefix = `M ${point.x} ${point.y}`;
      } else if (this.count === 1) {
        this.prefix += ` L ${(this.last.x + point.x) / 2} ${(this.last.y + point.y) / 2}`;
      } else {
        const a = this.before, b = this.last, c = point;
        const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
        const lengthA = Math.hypot(ux, uy), lengthB = Math.hypot(vx, vy);
        const deviation = Math.hypot(a.x + c.x - 2 * b.x, a.y + c.y - 2 * b.y) / 8;
        const dot = ux * vx + uy * vy;
        const smoothTurn = dot >= lengthA * lengthB * 0.5 || dot >= 0 && Math.max(lengthA, lengthB) <= 2;
        if (smoothTurn && deviation <= 0.75) {
          this.prefix += ` Q ${b.x} ${b.y} ${(b.x + c.x) / 2} ${(b.y + c.y) / 2}`;
        } else {
          this.prefix += ` L ${b.x} ${b.y} L ${(b.x + c.x) / 2} ${(b.y + c.y) / 2}`;
        }
      }
      this.before = this.last;
      this.last = point;
      this.count += 1;
    }
    data() {
      if (!this.count)
        return "";
      const { x, y } = this.last;
      return `${this.prefix} L ${this.count === 1 ? x + 0.01 : x} ${y}`;
    }
  }
  function strokePathData(points, smooth = false) {
    if (smooth)
      return new InkPath(points).data();
    if (!points?.length)
      return "";
    let data = `M ${points[0].x} ${points[0].y}`;
    for (let index = 1;index < points.length; index += 1)
      data += ` L ${points[index].x} ${points[index].y}`;
    if (points.length === 1)
      data += ` L ${points[0].x + 0.01} ${points[0].y}`;
    return data;
  }
  module2.exports = { InkPath, strokePathData };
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
    lineSensitivity: ENGINE_DEFAULTS.lineSensitivity,
    ellipseSensitivity: ENGINE_DEFAULTS.ellipseSensitivity,
    scratchErase: ENGINE_DEFAULTS.scratchErase,
    arrowGestures: ENGINE_DEFAULTS.arrowGestures,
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
      containerEl.createEl("h2", { text: "Graphite" });
      containerEl.createEl("p", {
        text: "Настройки применяются ко всем открытым листам Graphite."
      });
      containerEl.createEl("h3", { text: "Жесты пера" });
      new Setting(containerEl).setName("Штриховое удаление").setDesc("Заштрихуйте не менее 50% штриха зигзагом: до отпускания пера жест станет ластиком и удалит любой штрих, которого коснётся. Цели подсвечиваются красным; Undo возвращает удалённое.").addToggle((toggle) => toggle.setValue(this.plugin.debugSettings.scratchErase).onChange((value) => this.plugin.setDebugSettings({ scratchErase: value })));
      new Setting(containerEl).setName("Жест стрелки").setDesc("Линия и два коротких штриха у её конца с паузой до 1,4 секунды. Можно нарисовать всё одним движением с возвратом к кончику. Направление выравнивается с шагом 45°; лёгкий изгиб сохраняется.").addToggle((toggle) => toggle.setValue(this.plugin.debugSettings.arrowGestures).onChange((value) => this.plugin.setDebugSettings({ arrowGestures: value })));
      containerEl.createEl("h3", { text: "Отладка VDB" });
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
      containerEl.createEl("h3", { text: "Распознавание фигур" });
      new Setting(containerEl).setName("Линия: мин. длина (воксели)").setDesc("Кривая длиннее этого порога заменяется прямой, если она похожа на линию.").addSlider((slider) => {
        slider.setLimits(4, 32, 1).setValue(this.plugin.debugSettings.lineMinVoxels).setDynamicTooltip().onChange((value) => {
          this.plugin.setDebugSettings({ lineMinVoxels: value });
        });
      });
      new Setting(containerEl).setName("Прямая линия: чувствительность").setDesc("Больше значение — сильнее изогнутые и неровные штрихи превращаются в прямую. Минимальная длина задаётся отдельно. Стандартное значение: 1.").addSlider((slider) => slider.setLimits(0.5, 2, 0.1).setValue(this.plugin.debugSettings.lineSensitivity).setDynamicTooltip().onChange((value) => this.plugin.setDebugSettings({ lineSensitivity: value })));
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
      new Setting(containerEl).setName("Сбросить настройки").setDesc("Вернуть стандартные значения жестов, VDB и кластеризации.").addButton((button) => {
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
var { Modal, Plugin, TextFileView, Notice, TFolder, normalizePath } = require("obsidian");
var { GraphiteEngine } = require_engine();
var { BackgroundEngine } = require_background();
var { bboxCenter, mergeCellRuns, pairsToCellSet } = require_geometry();
var { InkPath, strokePathData } = require_stroke_path();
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
var MIN_ZOOM = 0.25;
var MAX_ZOOM = 4;
var ZOOM_STEP = 1.2;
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
    this.settingsCellSize = settings.cellSize;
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
      lineSensitivity: settings.lineSensitivity,
      ellipseSensitivity: settings.ellipseSensitivity,
      scratchErase: settings.scratchErase,
      arrowGestures: settings.arrowGestures
    });
    this.engine.setCanvas({ mode: "a4-grid" });
    this.canvasOrigin = { x: 0, y: 0 };
    this.surfaceWidth = 0;
    this.zoom = 1;
    this.layoutKey = null;
    this.ready = false;
    this.drawing = false;
    this.activePoints = null;
    this.activePath = null;
    this.activePointerId = null;
    this.surfaceHeight = MIN_SURFACE_HEIGHT;
    this.pendingCanvasHeight = 0;
    this.lastSerializedData = null;
    this.dirty = false;
    this.changeVersion = 0;
    this.savePromise = null;
    this.previewJob = null;
    this.timerFrame = null;
    this.saveTimeout = null;
    this.hideTimeout = null;
    this.vdbPreviewTimeout = null;
    this.timerDeadline = 0;
    this.timerDone = false;
    this.strokePaths = new Map;
    this.pathCache = new Map;
    this.wetRendered = new Map;
    this.activeRenderFrame = null;
    this.wetPreviewFrame = null;
    this.erasePreviewFrame = null;
    this.erasePreviewIds = new Set;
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
    this.marginEl = this.surfaceEl.createDiv({ cls: "graphite-paper-margin" });
    this.marginEl.setAttribute("aria-hidden", "true");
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
    this.buildCanvasChooser();
    this.buildTimer();
    this.zoomEl = this.contentEl.createEl("button", { cls: "graphite-zoom", text: "100%" });
    this.zoomEl.setAttribute("title", "Масштаб: Ctrl + колесо или Ctrl + +/−. Нажмите для 100% (Ctrl + 0).");
    this.zoomEl.setAttribute("aria-label", "Масштаб 100%. Вернуть 100%.");
    this.registerDomEvent(this.zoomEl, "click", () => this.setZoom(1));
    this.setSurfaceHeight(Math.max(MIN_SURFACE_HEIGHT, Math.round(window.innerHeight * 2.5)));
    this.registerDomEvent(this.scrollEl, "scroll", () => this.maybeGrow());
    this.registerDomEvent(this.scrollEl, "wheel", (event) => this.onWheel(event), { passive: false, capture: true });
    this.registerDomEvent(this.svg, "pointerdown", (event) => this.onPointerDown(event));
    this.registerDomEvent(this.svg, "pointermove", (event) => this.onPointerMove(event));
    this.registerDomEvent(this.svg, "pointerup", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "pointercancel", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "lostpointercapture", (event) => this.onPointerEnd(event));
    this.registerDomEvent(this.svg, "dragstart", (event) => event.preventDefault());
    this.registerDomEvent(window, "keydown", (event) => this.onKeyDown(event), { capture: true });
    this.ready = true;
    this.applyLoadedDocument();
  }
  async onClose() {
    this.abortActiveStroke();
    this.cancelTimer();
    this.backgroundEngine?.close();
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
    this.updateCanvasViewport();
  }
  buildCanvasChooser() {
    this.hintEl = this.contentEl.createDiv({ cls: "graphite-hint graphite-canvas-chooser" });
    this.hintEl.createDiv({ cls: "graphite-hint-title", text: "С чего начнём?" });
    this.hintEl.createDiv({ cls: "graphite-hint-text", text: "Выберите бумагу и начните писать. Формат сохранится в документе." });
    this.canvasButtons = new Map;
    for (const [mode, title, description] of [
      ["a4-grid", "\uD83D\uDCC4 Тетрадный лист", "А4 в клетку · для конспектов"],
      ["free-dots", "\uD83C\uDF0C Свободный холст", "Точки · для идей и больших схем"]
    ]) {
      const button = this.hintEl.createEl("button", { cls: "graphite-canvas-choice" });
      button.createSpan({ cls: "graphite-canvas-choice-title", text: title });
      button.createSpan({ cls: "graphite-hint-text", text: description });
      button.addEventListener("click", () => this.chooseCanvasMode(mode));
      this.canvasButtons.set(mode, button);
    }
  }
  async chooseCanvasMode(mode) {
    this.cancelTimer();
    if (!this.engine.setCanvas({ mode }))
      return;
    this.chooserDismissed = true;
    this.layoutKey = null;
    this.applyCanvasLayout();
    this.renderAll();
    this.markDirty();
    await this.saveNow();
  }
  updateCanvasViewport() {
    if (!this.svg || !this.surfaceEl)
      return;
    const canvas = this.engine.document.canvas;
    this.surfaceEl.style.height = `${this.surfaceHeight * this.zoom}px`;
    if (!this.surfaceWidth)
      return;
    this.surfaceEl.style.width = `${this.surfaceWidth * this.zoom}px`;
    this.surfaceEl.style.setProperty("--graphite-cell-size", `${canvas.cellSize * this.zoom}px`);
    this.surfaceEl.style.setProperty("--graphite-half-cell", `${canvas.cellSize * this.zoom / 2}px`);
    this.surfaceEl.style.setProperty("--graphite-margin-width", `${canvas.cellSize * 4 * this.zoom}px`);
    this.svg.setAttribute("viewBox", `${this.canvasOrigin.x} ${this.canvasOrigin.y} ${this.surfaceWidth} ${this.surfaceHeight}`);
    this.svg.setAttribute("preserveAspectRatio", "none");
    this.surfaceEl.style.backgroundPosition = `${-this.canvasOrigin.x * this.zoom}px ${-this.canvasOrigin.y * this.zoom}px`;
  }
  setZoom(value, anchor = null) {
    if (!this.ready || !this.surfaceWidth || !Number.isFinite(value))
      return;
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
    if (Math.abs(next - this.zoom) < 0.000001)
      return;
    const rect = this.scrollEl.getBoundingClientRect();
    const screen = anchor || {
      x: rect.left + this.scrollEl.clientWidth / 2,
      y: rect.top + this.scrollEl.clientHeight / 2
    };
    const before = this.svg.getBoundingClientRect();
    const worldX = this.canvasOrigin.x + (screen.x - before.left) / this.zoom;
    const worldY = this.canvasOrigin.y + (screen.y - before.top) / this.zoom;
    this.zoom = next;
    this.updateCanvasViewport();
    const after = this.svg.getBoundingClientRect();
    this.scrollEl.scrollLeft += after.left + (worldX - this.canvasOrigin.x) * next - screen.x;
    this.scrollEl.scrollTop += after.top + (worldY - this.canvasOrigin.y) * next - screen.y;
    this.maybeGrow();
    if (this.zoomEl) {
      this.zoomEl.textContent = `${Math.round(next * 100)}%`;
      this.zoomEl.setAttribute("aria-label", `Масштаб ${Math.round(next * 100)}%. Вернуть 100%.`);
    }
  }
  onWheel(event) {
    if (!event.ctrlKey || !this.ready)
      return;
    event.preventDefault();
    event.stopPropagation();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.scrollEl.clientHeight : 1);
    this.setZoom(this.zoom * Math.exp(-Math.max(-240, Math.min(240, delta)) * 0.002), { x: event.clientX, y: event.clientY });
  }
  applyCanvasLayout() {
    if (!this.surfaceEl)
      return;
    const canvas = this.engine.document.canvas;
    const key = `${canvas.mode}:${canvas.widthCells}:${canvas.cellSize}`;
    this.surfaceEl.classList.toggle("is-a4-grid", canvas.mode === "a4-grid");
    this.scrollEl.classList.toggle("is-a4-grid", canvas.mode === "a4-grid");
    if (key === this.layoutKey) {
      this.updateCanvasViewport();
      return;
    }
    this.layoutKey = key;
    if (canvas.mode === "a4-grid") {
      this.canvasOrigin = { x: 0, y: 0 };
      this.surfaceWidth = canvas.widthCells * canvas.cellSize;
      this.setSurfaceHeight(this.engine.document.canvasHeight);
      this.scrollEl.scrollLeft = 0;
      this.scrollEl.scrollTop = 0;
    } else {
      let minX = 0, minY = 0, maxX = 0, maxY = 0;
      for (const stroke of this.engine.getContentStrokes()) {
        minX = Math.min(minX, stroke.bbox.minX);
        minY = Math.min(minY, stroke.bbox.minY);
        maxX = Math.max(maxX, stroke.bbox.maxX);
        maxY = Math.max(maxY, stroke.bbox.maxY);
      }
      this.canvasOrigin = {
        x: Math.floor(minX / canvas.cellSize) * canvas.cellSize - 1200,
        y: Math.floor(minY / canvas.cellSize) * canvas.cellSize - 1200
      };
      this.surfaceWidth = Math.max((this.scrollEl.clientWidth || 800) / this.zoom, maxX) - this.canvasOrigin.x + 1200;
      this.setSurfaceHeight(Math.max(this.engine.document.canvasHeight - this.canvasOrigin.y, maxY - this.canvasOrigin.y + 1400, 3600));
      this.scrollEl.scrollLeft = -this.canvasOrigin.x * this.zoom;
      this.scrollEl.scrollTop = -this.canvasOrigin.y * this.zoom;
    }
    this.updateCanvasViewport();
  }
  canvasHeight() {
    return this.surfaceHeight + this.canvasOrigin.y;
  }
  maybeGrow() {
    if (!this.scrollEl) {
      return;
    }
    if ((this.scrollEl.scrollTop + this.scrollEl.clientHeight) / this.zoom > this.surfaceHeight - 600) {
      this.setSurfaceHeight(this.surfaceHeight + Math.max(1200, this.scrollEl.clientHeight / this.zoom));
    }
    if (this.engine.document.canvas.mode === "free-dots" && this.surfaceWidth) {
      if ((this.scrollEl.scrollLeft + this.scrollEl.clientWidth) / this.zoom > this.surfaceWidth - 600) {
        this.surfaceWidth += 1600;
      }
      if (this.scrollEl.scrollLeft / this.zoom < 200) {
        this.canvasOrigin.x -= 1200;
        this.surfaceWidth += 1200;
        this.updateCanvasViewport();
        this.scrollEl.scrollLeft += 1200 * this.zoom;
      }
      if (this.scrollEl.scrollTop / this.zoom < 200) {
        this.canvasOrigin.y -= 1200;
        this.setSurfaceHeight(this.surfaceHeight + 1200);
        this.scrollEl.scrollTop += 1200 * this.zoom;
      }
      this.updateCanvasViewport();
    }
  }
  ensureHeightFor(y) {
    if (y - this.canvasOrigin.y > this.surfaceHeight - 600) {
      this.setSurfaceHeight(y - this.canvasOrigin.y + 1400);
    }
  }
  adjustHeightToContent() {
    let maxY = 0;
    for (const stroke of this.engine.getWetStrokes())
      maxY = Math.max(maxY, stroke.bbox.maxY);
    for (const node of this.engine.getNodes()) {
      if (node.bbox && node.bbox.maxY > maxY) {
        maxY = node.bbox.maxY;
      }
    }
    if (maxY - this.canvasOrigin.y + 800 > this.surfaceHeight) {
      this.setSurfaceHeight(maxY - this.canvasOrigin.y + 1400);
    }
  }
  getPoint(event, rect = this.svg.getBoundingClientRect()) {
    let pressure = Number(event.pressure);
    if (!Number.isFinite(pressure) || pressure <= 0) {
      pressure = 0.5;
    }
    const x = (event.clientX - rect.left) / this.zoom + this.canvasOrigin.x;
    const y = (event.clientY - rect.top) / this.zoom + this.canvasOrigin.y;
    return {
      x,
      y,
      pressure: Math.min(1, Math.max(0, pressure)),
      t: Math.round(event.timeStamp)
    };
  }
  pathData(points, smooth = false) {
    return strokePathData(points, smooth);
  }
  createStrokePath(stroke) {
    const cached = this.pathCache.get(stroke.id);
    if (cached?.points === stroke.points && cached.arrow === stroke.arrow) {
      this.strokePaths.set(stroke.id, cached.path);
      return cached.path;
    }
    const path = createSvgElement("path", { class: "graphite-stroke" });
    path.setAttribute("d", stroke.primitive === "arrow" && stroke.arrow ? this.pathData(stroke.arrow.shaft) + " " + this.pathData(stroke.arrow.head) : this.pathData(stroke.points, !stroke.primitive));
    this.strokePaths.set(stroke.id, path);
    this.pathCache.set(stroke.id, { points: stroke.points, arrow: stroke.arrow, path });
    return path;
  }
  clearErasePreview() {
    if (this.erasePreviewFrame !== null)
      cancelAnimationFrame(this.erasePreviewFrame);
    this.erasePreviewFrame = null;
    for (const id of this.erasePreviewIds)
      this.strokePaths.get(id)?.classList.remove("graphite-erase-target");
    this.erasePreviewIds.clear();
    this.activePath?.classList.remove("graphite-erase-active");
  }
  scheduleErasePreview() {
    if (this.erasePreviewFrame !== null || !this.engine.options.scratchErase)
      return;
    this.erasePreviewFrame = requestAnimationFrame(() => {
      this.erasePreviewFrame = null;
      if (!this.drawing)
        return;
      const ids = new Set(this.engine.previewErase(this.activePoints, this.activeEraseState).map((stroke) => stroke.id));
      for (const id of this.erasePreviewIds) {
        if (!ids.has(id))
          this.strokePaths.get(id)?.classList.remove("graphite-erase-target");
      }
      for (const id of ids)
        this.strokePaths.get(id)?.classList.add("graphite-erase-target");
      this.erasePreviewIds = ids;
      this.activePath?.classList.toggle("graphite-erase-active", ids.size > 0);
    });
  }
  createActivePath(points) {
    const path = createSvgElement("path", { class: "graphite-stroke graphite-stroke-active" });
    path.setAttribute("d", this.pathData(points, true));
    return path;
  }
  scheduleActiveRender() {
    if (this.activeRenderFrame !== null)
      return;
    this.activeRenderFrame = requestAnimationFrame(() => {
      this.activeRenderFrame = null;
      if (this.drawing && this.activePath)
        this.activePath.setAttribute("d", this.activeInkPath.data());
    });
  }
  syncWetPaths() {
    const ids = new Set;
    for (const stroke of this.engine.getWetStrokes()) {
      ids.add(stroke.id);
      const previous = this.wetRendered.get(stroke.id);
      if (previous?.points === stroke.points && previous.arrow === stroke.arrow)
        continue;
      if (previous)
        previous.path.parentNode?.removeChild(previous.path);
      const path = this.createStrokePath(stroke);
      this.wetGroup.appendChild(path);
      this.wetRendered.set(stroke.id, { points: stroke.points, arrow: stroke.arrow, path });
    }
    for (const [id, item] of this.wetRendered) {
      if (ids.has(id))
        continue;
      item.path.parentNode?.removeChild(item.path);
      this.wetRendered.delete(id);
      this.strokePaths.delete(id);
      this.pathCache.delete(id);
    }
  }
  scheduleWetPreviewRender() {
    if (this.wetPreviewFrame !== null)
      return;
    this.wetPreviewFrame = requestAnimationFrame(() => {
      this.wetPreviewFrame = null;
      if (this.ready && !this.drawing)
        this.renderWetVdbPreview();
    });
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
    this.clearErasePreview();
    emptyElement(this.debugGroup);
    emptyElement(this.nodeGroup);
    emptyElement(this.wetGroup);
    emptyElement(this.activeGroup);
    this.strokePaths.clear();
    this.wetRendered.clear();
    const nodes = this.engine.getNodes();
    const nodeMap = new Map(nodes.map((node) => [node.id, node]));
    for (const node of nodes) {
      this.renderNode(node, nodeMap);
    }
    this.renderWetVdbPreview();
    this.syncWetPaths();
    for (const id of this.pathCache.keys()) {
      if (!this.strokePaths.has(id))
        this.pathCache.delete(id);
    }
    if (this.drawing && this.activePath) {
      this.activeGroup.appendChild(this.activePath);
      this.erasePreviewIds.clear();
      this.scheduleErasePreview();
    }
    this.updateHint();
  }
  renderWetVdbPreview() {
    if (this.wetPreviewLayer?.parentNode)
      this.wetPreviewLayer.parentNode.removeChild(this.wetPreviewLayer);
    this.wetPreviewLayer = null;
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
    this.wetPreviewLayer = layer;
  }
  updateHint() {
    if (!this.hintEl) {
      return;
    }
    const hasContent = this.engine.getWetStrokes().length > 0 || this.engine.getNodes().length > 0;
    this.hintEl.classList.toggle("is-hidden", hasContent || this.drawing || Boolean(this.chooserDismissed));
    for (const [mode, button] of this.canvasButtons || []) {
      const selected = mode === this.engine.document.canvas.mode;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    }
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
    this.activeEraseState = { active: false };
    this.activePointerId = event.pointerId;
    this.cancelTimer();
    if (this.hintEl) {
      this.hintEl.classList.add("is-hidden");
    }
    this.svg.classList.add("is-drawing");
    const point = this.getPoint(event);
    this.ensureHeightFor(point.y);
    this.activePoints = [point];
    this.activeStartedAt = Date.now();
    this.activeInkPath = new InkPath(this.activePoints);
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
    const samples = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
    const rect = this.svg.getBoundingClientRect();
    for (const sample of samples.length ? samples : [event]) {
      const point = this.getPoint(sample, rect);
      const last = this.activePoints[this.activePoints.length - 1];
      if (Math.abs(point.x - last.x) * this.zoom < 0.5 && Math.abs(point.y - last.y) * this.zoom < 0.5)
        continue;
      this.activePoints.push(point);
      this.activeInkPath.add(point);
      this.ensureHeightFor(point.y);
    }
    this.scheduleActiveRender();
    this.scheduleErasePreview();
  }
  onPointerEnd(event) {
    if (!this.drawing || event.pointerId !== this.activePointerId) {
      return;
    }
    if (event.type === "pointercancel" || event.type === "lostpointercapture") {
      this.abortActiveStroke();
      this.updateHint();
      if (this.engine.getWetStrokes().length)
        this.startTimer();
      return;
    }
    const point = this.getPoint(event);
    const last = this.activePoints[this.activePoints.length - 1];
    if (Math.hypot(point.x - last.x, point.y - last.y) * this.zoom > 0.5)
      this.activePoints.push(point);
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
    const previous = this.scrollEl.scrollTop;
    if (delta)
      this.scrollEl.scrollTop = previous + delta;
    if (this.scrollEl.scrollTop !== previous) {
      this.maybeGrow();
    }
    if (this.engine.document.canvas.mode === "free-dots") {
      const horizontal = event.clientX > rect.right - edge ? 18 : event.clientX < rect.left + edge ? -18 : 0;
      if (horizontal) {
        this.scrollEl.scrollLeft += horizontal;
        this.maybeGrow();
      }
    }
  }
  finishStroke() {
    const eraseState = this.activeEraseState;
    this.activeEraseState = null;
    this.clearErasePreview();
    if (this.activeRenderFrame !== null)
      cancelAnimationFrame(this.activeRenderFrame);
    this.activeRenderFrame = null;
    const points = this.activePoints;
    const path = this.activePath;
    const pointerId = this.activePointerId;
    this.drawing = false;
    this.activePoints = null;
    this.activeInkPath = null;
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
      const stroke = this.engine.addStroke(points, { startedAt: this.activeStartedAt, eraseState });
      if (stroke) {
        if (this.engine.lastStrokeChange.nodesChanged)
          this.renderAll();
        else {
          this.syncWetPaths();
        }
        this.markDirty();
      }
    }
    this.updateHint();
    this.startTimer();
    this.scheduleWetPreviewRender();
  }
  onKeyDown(event) {
    if (this.app.workspace.activeLeaf !== this.leaf) {
      return;
    }
    if (event.code === "Escape" && this.drawing) {
      event.preventDefault();
      this.abortActiveStroke();
      this.updateHint();
      if (this.engine.getWetStrokes().length)
        this.startTimer();
      return;
    }
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }
    const target = event.target;
    if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName || ""))
      return;
    const zoomIn = event.key === "+" || event.key === "=" || event.code === "Equal" || event.code === "NumpadAdd";
    const zoomOut = event.key === "-" || event.key === "−" || event.code === "Minus" || event.code === "NumpadSubtract";
    const zoomReset = event.code === "Digit0" || event.code === "Numpad0";
    if (!event.altKey && (zoomIn || zoomOut || zoomReset)) {
      event.preventDefault();
      event.stopPropagation();
      this.setZoom(zoomReset ? 1 : this.zoom * (zoomIn ? ZOOM_STEP : 1 / ZOOM_STEP));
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
    this.abortActiveStroke();
    this.cancelTimer();
    const label = this.engine.undo();
    if (!label) {
      return;
    }
    if (!this.engine.getContentStrokes().length)
      this.chooserDismissed = false;
    this.applyCanvasLayout();
    this.renderAll();
    this.markDirty();
    await this.saveNow();
  }
  async redo() {
    this.abortActiveStroke();
    this.cancelTimer();
    const label = this.engine.redo();
    if (!label) {
      return;
    }
    if (!this.engine.getContentStrokes().length)
      this.chooserDismissed = false;
    this.applyCanvasLayout();
    this.renderAll();
    this.markDirty();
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
    this.markDirty();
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
    this.markDirty();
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
  async prepareVdbPreview() {
    if (!this.ready || this.drawing) {
      return;
    }
    this.cancelPreviewWork();
    const background = this.runBackground("preview");
    if (background) {
      const result = await background;
      if (result === null)
        return;
      if (result) {
        if (result.changed > 0) {
          this.engine.applyBackgroundResult(result, "preview");
          if (this.engine.getNodes().length)
            this.renderAll();
          else
            this.syncWetPaths();
          this.markDirty();
        }
        this.renderWetVdbPreview();
        return;
      }
    }
    if (!this.ready || this.drawing)
      return;
    const job = { strokes: this.engine.getWetStrokes().slice(), index: 0, frame: null };
    this.previewJob = job;
    const step = () => {
      job.frame = null;
      if (this.previewJob !== job || !this.ready || this.drawing)
        return;
      const deadline = performance.now() + 4;
      while (job.index < job.strokes.length && performance.now() < deadline) {
        this.engine.warmPrimitiveCache(job.strokes[job.index++]);
      }
      if (job.index < job.strokes.length) {
        job.frame = requestAnimationFrame(step);
        return;
      }
      this.previewJob = null;
      const changed = this.engine.preparePrimitiveStrokes();
      if (changed > 0 && this.engine.getNodes().length)
        this.renderAll();
      else
        this.syncWetPaths();
      this.renderWetVdbPreview();
      if (changed > 0)
        this.markDirty();
    };
    job.frame = requestAnimationFrame(step);
  }
  cancelPreviewWork() {
    this.backgroundJob = null;
    this.backgroundEngine?.cancel();
    if (this.previewJob?.frame !== null && this.previewJob?.frame !== undefined) {
      cancelAnimationFrame(this.previewJob.frame);
    }
    this.previewJob = null;
  }
  runBackground(operation) {
    const wet = this.engine.getWetStrokes();
    const nodes = this.engine.getNodes();
    if (wet.length < 128 && nodes.reduce((total, node) => total + node.strokes.length, 0) < 256 && wet.reduce((total, stroke) => total + stroke.points.length, 0) < 12000)
      return null;
    if (this.backgroundUnavailable || typeof this.plugin.getPluginDirectory !== "function")
      return null;
    if (!this.backgroundEngine) {
      const directory = this.plugin.getPluginDirectory();
      if (!directory)
        return null;
      this.backgroundEngine = new BackgroundEngine(require("path").join(directory, "engine-worker.js"));
    }
    const job = { operation, version: this.changeVersion, document: this.engine.document };
    this.backgroundJob = job;
    return this.backgroundEngine.run(operation, this.engine.options, { wetStrokes: wet, nodes, canvas: this.engine.document.canvas }).then((result) => {
      if (this.backgroundJob !== job || this.drawing || !this.ready || job.version !== this.changeVersion || job.document !== this.engine.document)
        return null;
      this.backgroundJob = null;
      return result;
    }).catch((error) => {
      if (this.backgroundJob !== job)
        return null;
      this.backgroundJob = null;
      this.backgroundUnavailable = true;
      this.backgroundEngine.close();
      console.error("Graphite Files: background processing unavailable", error);
      return;
    });
  }
  updateTimerVisual(remainingMs) {
    const fraction = Math.max(0, Math.min(1, remainingMs / SAVE_DELAY_MS));
    this.timerRing.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE * (1 - fraction));
    this.timerText.textContent = String(Math.max(0, Math.ceil(remainingMs / 1000)));
  }
  completeTimer() {
    if (this.timerDone || !this.ready || this.drawing) {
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
    this.cancelPreviewWork();
    if (!this.ready || this.drawing)
      return;
    try {
      const background = this.engine.getWetStrokes().length ? this.runBackground("compile") : null;
      const result = background ? await background : undefined;
      if (result === null)
        return;
      const record = result ? this.engine.applyBackgroundResult(result, "compile") : this.engine.compileWetStrokes();
      if (record) {
        this.renderAll();
        this.markDirty();
      }
    } catch (error) {
      console.error("Graphite Files: compilation failed", error);
      new Notice("Не удалось скомпилировать островки Graphite");
    }
    await this.saveNow();
  }
  async reprocessArrows() {
    this.abortActiveStroke();
    this.cancelTimer();
    const count = this.engine.reprocessArrows();
    if (count) {
      this.renderAll();
      this.markDirty();
      await this.saveNow();
    }
    if (this.engine.getWetStrokes().length)
      this.startTimer();
    new Notice(count ? `Распознано стрелок: ${count}` : "Новых стрелок не найдено");
    return count;
  }
  cancelTimer() {
    this.cancelPreviewWork();
    if (this.wetPreviewFrame !== null)
      cancelAnimationFrame(this.wetPreviewFrame);
    this.wetPreviewFrame = null;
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
  markDirty() {
    this.dirty = true;
    this.changeVersion += 1;
  }
  async saveNow() {
    if (this.savePromise) {
      this.saveRequested = true;
      return this.savePromise;
    }
    if (!this.file || !this.dirty) {
      return;
    }
    this.savePromise = (async () => {
      do {
        this.saveRequested = false;
        const version = this.changeVersion;
        try {
          await this.save(false);
        } catch (error) {
          console.error("Graphite Files: failed to save drawing", error);
          new Notice("Не удалось сохранить файл Graphite");
          return;
        }
        if (version === this.changeVersion)
          this.dirty = false;
      } while (this.saveRequested && this.dirty);
    })();
    try {
      await this.savePromise;
    } finally {
      this.savePromise = null;
    }
  }
  applyDebugSettings(settings) {
    if (!this.engine || !settings) {
      return;
    }
    const resumeCompile = this.backgroundJob?.operation === "compile";
    const resumePreview = Boolean(this.previewJob || this.backgroundJob);
    const previousCellSize = this.engine.document.cellSize;
    this.cancelPreviewWork();
    const changed = this.engine.configure({
      cellSize: settings.cellSize !== this.settingsCellSize ? settings.cellSize : undefined,
      paddingCells: settings.paddingCells,
      smoothingCells: settings.smoothingCells,
      blockingMaxGapCells: settings.blockingMaxGapCells,
      clusterXRadiusFast: settings.clusterXRadiusFast,
      clusterXRadiusSlow: settings.clusterXRadiusSlow,
      clusterYRadius: settings.clusterYRadius,
      fastTimeGapMs: settings.fastTimeGapMs,
      lineTolerancePx: settings.lineTolerancePx,
      lineMinVoxels: settings.lineMinVoxels,
      lineSensitivity: settings.lineSensitivity,
      ellipseSensitivity: settings.ellipseSensitivity,
      scratchErase: settings.scratchErase,
      arrowGestures: settings.arrowGestures
    });
    if (Number.isFinite(settings.cellSize))
      this.settingsCellSize = settings.cellSize;
    if (changed && this.ready) {
      this.applyCanvasLayout();
      this.renderAll();
      this.adjustHeightToContent();
      if (this.engine.document.cellSize !== previousCellSize) {
        this.markDirty();
        this.saveNow();
      }
    }
    this.clearErasePreview();
    if (!this.engine.options.scratchErase)
      this.activeEraseState = { active: false };
    if (this.drawing)
      this.scheduleErasePreview();
    else if (resumeCompile)
      this.startTimer();
    else if (resumePreview)
      this.prepareVdbPreview();
  }
  applyLoadedDocument() {
    this.applyCanvasLayout();
    if (this.pendingCanvasHeight > 0) {
      this.setSurfaceHeight(Math.max(this.surfaceHeight, this.pendingCanvasHeight - this.canvasOrigin.y));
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
      if (this.serializedVersion === this.changeVersion)
        this.dirty = false;
      return;
    }
    this.cancelPreviewWork();
    const info = this.engine.load(data);
    if (!info.wetStrokes && !info.nodes && !info.canvasModeStored)
      this.engine.setCanvas({ mode: "a4-grid" });
    this.layoutKey = null;
    this.chooserDismissed = false;
    this.changeVersion += 1;
    this.lastSerializedData = data;
    this.pendingCanvasHeight = info.canvasHeight || 0;
    this.dirty = false;
    if (!this.ready) {
      return;
    }
    this.applyLoadedDocument();
  }
  getViewData() {
    const data = this.engine.serialize(this.canvasHeight());
    this.lastSerializedData = data;
    this.serializedVersion = this.changeVersion;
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
    this.activeEraseState = null;
    this.clearErasePreview();
    if (this.activeRenderFrame !== null)
      cancelAnimationFrame(this.activeRenderFrame);
    this.activeRenderFrame = null;
    this.drawing = false;
    this.activePoints = null;
    this.activeInkPath = null;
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
      lineSensitivity: Number.isFinite(saved?.lineSensitivity) ? Math.max(0.5, Math.min(2, saved.lineSensitivity)) : DEFAULT_DEBUG_SETTINGS.lineSensitivity,
      ellipseSensitivity: Number.isFinite(saved && saved.ellipseSensitivity) ? saved.ellipseSensitivity : DEFAULT_DEBUG_SETTINGS.ellipseSensitivity,
      scratchErase: typeof saved?.scratchErase === "boolean" ? saved.scratchErase : DEFAULT_DEBUG_SETTINGS.scratchErase,
      arrowGestures: typeof saved?.arrowGestures === "boolean" ? saved.arrowGestures : DEFAULT_DEBUG_SETTINGS.arrowGestures,
      recognitionLanguage: saved && (saved.recognitionLanguage === "ru" || saved.recognitionLanguage === "en" || saved.recognitionLanguage === "auto") ? saved.recognitionLanguage : "auto"
    };
    this.recognitionEnabled = RECOGNITION_ENABLED;
    this.registerView(VIEW_TYPE, (leaf) => new GraphiteView(leaf, this));
    this.registerExtensions(EXTENSIONS, VIEW_TYPE);
    this.addSettingTab(new GraphiteDebugSettingsTab(this.app, this));
    this.registerEvent(this.app.workspace.on("file-menu", (menu, file) => {
      menu.addItem((item) => item.setTitle("Создать файл Graphite").setIcon("pencil").onClick(() => this.createGraphiteFile(file)));
    }));
    this.addCommand({
      id: "recognize-arrows",
      name: "Распознать стрелки на текущем холсте",
      callback: () => {
        const view = this.getActiveGraphiteView();
        if (view)
          return view.reprocessArrows();
        new Notice("Откройте файл .gph или .graphite.");
      }
    });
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
  async createGraphiteFile(context) {
    const folder = context instanceof TFolder ? context : context?.parent || this.app.vault.getRoot();
    const prefix = folder.path && folder.path !== "/" ? `${folder.path}/` : "";
    let suffix = 0, path;
    do {
      path = normalizePath(`${prefix}Без названия${suffix ? ` ${suffix}` : ""}.graphite`);
      suffix += 1;
    } while (this.app.vault.getAbstractFileByPath(path));
    try {
      const engine = new GraphiteEngine(this.debugSettings);
      engine.setCanvas({ mode: "a4-grid" });
      const file = await this.app.vault.create(path, engine.serialize());
      await this.app.workspace.getLeaf(false).openFile(file);
      return file;
    } catch (error) {
      console.error("Graphite Files: failed to create drawing", error);
      new Notice("Не удалось создать файл Graphite");
      return null;
    }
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
