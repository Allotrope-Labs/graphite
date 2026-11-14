const { computeBBox, strokeLength } = require("./geometry");

const PRIMITIVE_DEFAULTS = {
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
  ellipseClosureCells: 3.0,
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
  const duration = Number.isFinite(first.t) && Number.isFinite(last.t)
    ? Math.max(0, last.t - first.t)
    : 0;
  return duration > 0 ? strokeLength(stroke) / duration : 0;
}

function speedSensitivity(stroke, options = {}) {
  const speed = strokeSpeed(stroke);
  const sensitivity = Number.isFinite(options.speedSensitivity)
    ? options.speedSensitivity
    : PRIMITIVE_DEFAULTS.speedSensitivity;
  const maxBonus = Number.isFinite(options.speedBonusMax)
    ? options.speedBonusMax
    : PRIMITIVE_DEFAULTS.speedBonusMax;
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

  for (let index = 1; index < points.length; index += 1) {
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
    const distance =
      Math.abs(
        (current.x - first.x) * normalX + (current.y - first.y) * normalY
      );
    maxDeviation = Math.max(maxDeviation, distance);
  }
  return {
    maxAngleDeviation,
    meanAngleDeviation: angleCount > 0 ? angleSum / angleCount : 0,
    maxDeviation
  };
}

function normalizeLineAngle(degrees) {
  const normalized = ((degrees % 180) + 180) % 180;
  return normalized === 180 ? 0 : normalized;
}

function detectLine(stroke, options = {}) {
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) {
    return null;
  }
  const cellSize = Number.isFinite(options.cellSize) ? options.cellSize : 32;
  const minVoxels = Number.isFinite(options.lineMinVoxels)
    ? options.lineMinVoxels
    : PRIMITIVE_DEFAULTS.lineMinVoxels;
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
  const baseDeviation = Math.max(
    Math.min(
      cellSize * PRIMITIVE_DEFAULTS.lineMaxDeviationCells,
      PRIMITIVE_DEFAULTS.lineMaxDeviationPx
    ),
    chord * PRIMITIVE_DEFAULTS.lineMaxDeviationRatio
  );
  const maxDeviation = Math.min(
    baseDeviation * sensitivity.factor,
    Math.max(
      PRIMITIVE_DEFAULTS.lineMaxDeviationPx,
      chord * PRIMITIVE_DEFAULTS.lineMaxDeviationRatio
    )
  );
  if (
    (quality.maxAngleDeviation * 180) / Math.PI >
      PRIMITIVE_DEFAULTS.lineMaxAngleDeviationDeg ||
    (quality.meanAngleDeviation * 180) / Math.PI >
      PRIMITIVE_DEFAULTS.lineMaxMeanAngleDeviationDeg ||
    quality.maxDeviation > maxDeviation
  ) {
    return null;
  }

  const angleStep = (PRIMITIVE_DEFAULTS.lineAngleStepDegrees * Math.PI) / 180;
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
    angle: normalizeLineAngle((snappedAngle * 180) / Math.PI),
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
  let t =
    ((point.x - start.x) * dx + (point.y - start.y) * dy) /
    (dx * dx + dy * dy);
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
    for (let index = start + 1; index < end; index += 1) {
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
  const wrapped = ((angle % quarter) + quarter) % quarter;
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
  const cosine = Math.max(
    -1,
    Math.min(1, (abx * bcx + aby * bcy) / (lengthA * lengthB))
  );
  return Math.abs(Math.acos(cosine) - Math.PI / 2);
}

function removeCollinear(points, tolerance) {
  const result = points.slice();
  const toleranceSq = tolerance * tolerance;
  let changed = true;
  while (changed && result.length > 3) {
    changed = false;
    for (let index = 1; index < result.length - 1; index += 1) {
      if (
        pointSegmentDistanceSq(
          result[index],
          result[index - 1],
          result[index + 1]
        ) <= toleranceSq
      ) {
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

// Sampling by travelled distance makes shape checks independent of pen speed
// and of how many pointer events happened to arrive at a corner.
function resamplePath(points, count = 128) {
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(distances[index - 1] + Math.hypot(
      points[index].x - points[index - 1].x,
      points[index].y - points[index - 1].y
    ));
  }
  const total = distances[distances.length - 1];
  if (!total) {
    return points.slice(0, 1);
  }
  const sampled = [];
  let segment = 1;
  for (let index = 0; index < count; index += 1) {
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
  const distances = resamplePath(points).map((point) => Math.sqrt(Math.min(
    ...segments.map(([a, b]) => pointSegmentDistanceSq(point, a, b))
  ))).sort((a, b) => a - b);
  const mean = distances.reduce((sum, distance) => sum + distance, 0) / distances.length;
  return mean <= Math.max(0.5, size * 0.025) &&
    distances[Math.floor(distances.length * 0.9)] <= Math.max(1, size * 0.06);
}

function rectangleVertices(points, bbox) {
  const size = Math.min(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
  if (size <= 0) return null;
  const tolerance = Math.max(1, size * 0.04);
  const vertices = simplifyPoints(points, tolerance);
  if (Math.hypot(vertices[0].x - vertices[vertices.length - 1].x,
    vertices[0].y - vertices[vertices.length - 1].y) <= size * 0.2) {
    vertices.pop();
  }
  // Include the seam in collinearity removal: the pen can start halfway along
  // a side, so the first point need not be a corner.
  let changed = true;
  while (changed && vertices.length > 4) {
    changed = false;
    for (let index = 0; index < vertices.length; index += 1) {
      if (pointSegmentDistanceSq(vertices[index],
        vertices[(index + vertices.length - 1) % vertices.length],
        vertices[(index + 1) % vertices.length]) <= tolerance * tolerance) {
        vertices.splice(index, 1);
        changed = true;
        break;
      }
    }
  }
  if (vertices.length !== 4) return null;
  const angleTolerance = PRIMITIVE_DEFAULTS.shapeAngleToleranceDeg * Math.PI / 180;
  const segments = vertices.map((vertex, index) => [vertex, vertices[(index + 1) % 4]]);
  if (vertices.some((vertex, index) => cornerDeviation(
    vertices[(index + 3) % 4], vertex, vertices[(index + 1) % 4]
  ) > angleTolerance) || !contourFitsSegments(points, segments, size)) {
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

// Match the ink to four sides, allowing a small gap or overdraw at the seam.
// Closure distance alone cannot distinguish an unfinished box from an oval.
function fitRectangleSides(points) {
  const bbox = computeBBox(points);
  const size = Math.min(bbox.maxX - bbox.minX, bbox.maxY - bbox.minY);
  if (size <= 0) return null;
  const vertices = simplifyPoints(points, Math.max(1, size * 0.035));
  // Reduce tiny bends and the pen-down/pen-up seam before measuring the four
  // actual sides. The sides need not lie on the extrema of the bounding box.
  while (vertices.length > 4) {
    let bestIndex = 0;
    let bestDistance = Infinity;
    for (let index = 0; index < vertices.length; index += 1) {
      const distance = pointSegmentDistanceSq(vertices[index],
        vertices[(index + vertices.length - 1) % vertices.length],
        vertices[(index + 1) % vertices.length]);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    vertices.splice(bestIndex, 1);
  }
  if (vertices.length !== 4) return null;
  const segments = vertices.map((point, index) => [point, vertices[(index + 1) % 4]]);
  const lengths = segments.map(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y));
  if (lengths.some((length) => length < size * 0.45)) return null;
  let sign = 0;
  for (let index = 0; index < 4; index += 1) {
    const [a, b] = segments[index];
    const c = vertices[(index + 2) % 4];
    if (cornerDeviation(a, b, c) > Math.PI / 5 || axisDeviation(a, b) > Math.PI * 0.21) return null;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (sign && Math.sign(cross) !== sign) return null;
    sign = Math.sign(cross);
  }
  const perimeter = lengths.reduce((sum, length) => sum + length, 0);
  const length = strokeLength({ points });
  if (length < perimeter * 0.85 || length > perimeter * 1.45) return null;
  const samples = resamplePath(points, 160);
  const intervals = [[], [], [], []];
  const distances = [];
  for (let index = 0; index < samples.length; index += 1) {
    const point = samples[index];
    const errors = segments.map(([a, b]) => pointSegmentDistanceSq(point, a, b));
    const side = errors.indexOf(Math.min(...errors));
    distances.push(Math.sqrt(errors[side]) / lengths[side]);
    if (index === 0) continue;
    const [a, b] = segments[side];
    const project = (p) => Math.max(0, Math.min(lengths[side],
      ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / lengths[side]));
    const from = project(samples[index - 1]);
    const to = project(point);
    intervals[side].push([Math.min(from, to), Math.max(from, to)]);
  }
  const coverage = intervals.map((side, index) => intervalCoverage(side, lengths[index]));
  if (coverage.some((value) => value < 0.65) ||
    coverage.reduce((sum, value, index) => sum + value * lengths[index], 0) / perimeter < 0.87) return null;
  distances.sort((a, b) => a - b);
  const mean = distances.reduce((sum, value) => sum + value, 0) / distances.length;
  if (mean > 0.04 + 0.5 / size || distances[Math.floor(distances.length * 0.85)] > 0.09 + 1 / size) return null;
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
    const snapped = snapVertices(rectangle.vertices, computeBBox(rectangle.vertices));
    const points = snapped.concat([{ ...snapped[0] }]);
    return {
      kind: "rectangle", points, bbox: computeBBox(points), vertices: snapped, closed: true,
      speed: sensitivity.speed, speedFactor: sensitivity.factor
    };
  }
  const rawFirst = stroke.points[0];
  const rawLast = stroke.points[stroke.points.length - 1];
  const closureTolerance = Math.min(
    cellSize * PRIMITIVE_DEFAULTS.shapeClosureCells * sensitivity.factor,
    size * 0.2
  );
  const closed = Math.hypot(rawLast.x - rawFirst.x, rawLast.y - rawFirst.y) <= closureTolerance;
  if (closed) {
    const vertices = rectangleVertices(stroke.points, rawBBox);
    const axisTolerance = PRIMITIVE_DEFAULTS.shapeAngleToleranceDeg * Math.PI / 180;
    if (!vertices || vertices.some((vertex, index) =>
      axisDeviation(vertex, vertices[(index + 1) % 4]) > axisTolerance
    )) {
      return null;
    }
    const snapped = snapVertices(vertices, rawBBox);
    if (snapped.length !== 4) return null;
    const points = snapped.concat([{ ...snapped[0] }]);
    return {
      kind: "rectangle", points, bbox: rawBBox, vertices: snapped, closed: true,
      speed: sensitivity.speed, speedFactor: sensitivity.factor
    };
  }
  const epsilon = Math.max(
    2,
    Math.min(cellSize * PRIMITIVE_DEFAULTS.shapeRdpCells * sensitivity.factor, size * 0.06)
  );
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
  const axisTolerance =
    ((PRIMITIVE_DEFAULTS.shapeAngleToleranceDeg +
      Math.max(0, sensitivity.factor - 1) * 12) *
      Math.PI) /
    180;
  const cornerTolerance = axisTolerance;
  const segments = [];
  for (let index = 1; index < vertices.length; index += 1) {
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
  for (let index = 1; index < vertices.length - 1; index += 1) {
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
  // Least-squares conic fit, in local coordinates to avoid loss of precision
  // far down a large canvas. Unlike covariance radii, this also fits elongated
  // ellipses and loops sampled non-uniformly around their perimeter.
  const matrix = Array.from({ length: 5 }, () => Array(6).fill(0));
  for (const point of points) {
    const x = (point.x - originX) / scale;
    const y = (point.y - originY) / scale;
    const row = [x * x, x * y, y * y, x, y];
    for (let a = 0; a < 5; a += 1) {
      for (let b = 0; b < 5; b += 1) {
        matrix[a][b] += row[a] * row[b];
      }
      matrix[a][5] += row[a];
    }
  }
  for (let column = 0; column < 5; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 5; row += 1) {
      if (Math.abs(matrix[row][column]) > Math.abs(matrix[pivot][column])) {
        pivot = row;
      }
    }
    if (Math.abs(matrix[pivot][column]) < 1e-9) {
      return null;
    }
    [matrix[column], matrix[pivot]] = [matrix[pivot], matrix[column]];
    const divisor = matrix[column][column];
    for (let index = column; index <= 5; index += 1) {
      matrix[column][index] /= divisor;
    }
    for (let row = 0; row < 5; row += 1) {
      if (row === column) continue;
      const factor = matrix[row][column];
      for (let index = column; index <= 5; index += 1) {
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
  for (let index = 0; index <= count; index += 1) {
    const angle = (Math.PI * 2 * index) / count;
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
  for (let index = 1; index < points.length; index += 1) {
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
  const boost = Number.isFinite(options.ellipseSensitivity)
    ? Math.max(0.5, Math.min(2, options.ellipseSensitivity))
    : 1;
  const closureTolerance =
    cellSize *
    PRIMITIVE_DEFAULTS.ellipseClosureCells *
    sensitivity.factor *
    boost;
  if (Math.hypot(last.x - first.x, last.y - first.y) > closureTolerance) {
    return null;
  }

  const fitPoints = resamplePath(points);
  const ellipse = fitEllipse(fitPoints);
  if (
    !ellipse ||
    ellipse.rx < cellSize * PRIMITIVE_DEFAULTS.ellipseMinSizeCells ||
    ellipse.ry < cellSize * PRIMITIVE_DEFAULTS.ellipseMinSizeCells
  ) {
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
  // Count straight runs in ellipse-normalized coordinates. A sampled polygon
  // can fit a circle quite well, but its actual sides still have sharp corners.
  const normalized = points.map((point) => ellipseLocalPoint(ellipse, point));
  if (simplifyPoints(normalized, 0.015).length <= 9) {
    return null;
  }

  const angles = fitPoints
    .map((point) => ellipseLocalPoint(ellipse, point))
    .map((point) => Math.atan2(point.y, point.x));
  let winding = 0;
  let travel = 0;
  for (let index = 1; index < angles.length; index += 1) {
    const delta = Math.atan2(Math.sin(angles[index] - angles[index - 1]), Math.cos(angles[index] - angles[index - 1]));
    winding += delta;
    travel += Math.abs(delta);
  }
  if (Math.abs(winding) < Math.PI * 1.7 || Math.abs(winding) > Math.PI * 2.35 || travel - Math.abs(winding) > Math.PI * 0.3) {
    return null;
  }
  angles.sort((a, b) => a - b);
  let maxGap = Math.PI * 2 - (angles[angles.length - 1] - angles[0]);
  for (let index = 1; index < angles.length; index += 1) {
    maxGap = Math.max(maxGap, angles[index] - angles[index - 1]);
  }
  const coverageGap =
    ((PRIMITIVE_DEFAULTS.ellipseCoverageGapDeg + (boost - 1) * 8) * Math.PI) /
    180;
  if (maxGap > coverageGap) {
    return null;
  }
  const totalLength = strokeLength(stroke);
  const offset = Math.min(cellSize * 0.5, totalLength * 0.03);
  const step = Math.min(cellSize * 0.25, totalLength * 0.02);
  const closingDot =
    PRIMITIVE_DEFAULTS.ellipseClosingDot - (boost - 1) * 0.25;
  if (closingTangentDot(points, totalLength, offset, step) < closingDot) {
    return null;
  }

  const smoothed = sampleEllipse(
    ellipse,
    PRIMITIVE_DEFAULTS.ellipseSmoothPoints
  );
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
  const clearance = Number.isFinite(options.clearancePx)
    ? Math.max(0, options.clearancePx)
    : PRIMITIVE_DEFAULTS.ellipseClearancePx;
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
  for (let index = 1; index < points.length; index += 1) {
    const start = ellipseLocalPoint(ellipse, points[index - 1]);
    const end = ellipseLocalPoint(ellipse, points[index]);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const a = dx * dx + dy * dy;
    const segmentLength = Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
    length += segmentLength;
    if (a === 0) continue;
    const b = 2 * (start.x * dx + start.y * dy);
    const c = start.x * start.x + start.y * start.y - margin * margin;
    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0) continue;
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
  return ellipseStrokeCoverage(ellipse, stroke, margin) > 0 ||
    ((stroke && stroke.points) || []).some((point) => ellipseRho(ellipse, point) <= margin);
}

function ellipseContainsStroke(ellipse, stroke) {
  return Array.isArray(stroke.points) && stroke.points.length > 0 &&
    stroke.points.every((point) => ellipseRho(ellipse, point) <= 1);
}

// Measure occupied VDB area, including fractional boundary cells, rather than
// its bounding box (which can contain large empty spaces).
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
    if (rho - sampleRadius > 1) continue;
    for (let y = 0; y < samples; y += 1) {
      for (let x = 0; x < samples; x += 1) {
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
  // Always select against the original loop. Selecting against an already
  // expanded preview would repeatedly capture its neighbours on every pass.
  const base = options.baseEllipse || ellipse;
  const maxScale = Number.isFinite(options.maxExpansionScale)
    ? Math.max(1, options.maxExpansionScale)
    : PRIMITIVE_DEFAULTS.ellipseMaxExpansionScale;
  const clearance = Number.isFinite(options.clearancePx)
    ? Math.max(0, options.clearancePx)
    : PRIMITIVE_DEFAULTS.ellipseClearancePx;
  const candidates = new Set();
  const content = new Set(strokes.filter((stroke) => stroke && Array.isArray(stroke.points)));
  const groups = options.groups || [];
  for (const group of groups) {
    if (ellipseVdbCoverage(base, group.vdb) >= PRIMITIVE_DEFAULTS.ellipseEnclosureRatio) {
      for (const stroke of group.strokes || []) {
        if (content.has(stroke)) candidates.add(stroke);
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
    // A long connector or stray tail must not blow a small loop up to screen
    // size. Reject that stroke instead of partially expanding through it.
    let requiredScale = 0;
    for (const point of stroke.points) requiredScale = Math.max(requiredScale, ellipseRho(base, point));
    requiredScale += clearance / Math.min(base.rx, base.ry);
    if (requiredScale <= maxScale) {
      for (const point of stroke.points) points.push(point);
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
      if (prepared.line) lines.push(prepared);
      else shapes.push(prepared);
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
  if (kind === "ellipse" && !stroke.ellipse) return null;
  return {
    stroke,
    shape: {
      kind, points: stroke.points, bbox: stroke.bbox,
      ellipse: stroke.ellipse,
      closed: kind === "ellipse" || kind === "rectangle"
    }
  };
}

function extractLineStrokes(strokes, options = {}) {
  const result = extractPrimitives(strokes, options);
  return {
    lines: result.lines,
    textStrokes: result.textStrokes.concat(
      result.shapes.map((item) => item.stroke)
    )
  };
}

module.exports = {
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











