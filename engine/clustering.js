const {
  bboxOfStrokes,
  bboxGapX,
  bboxGapY,
  computePrincipalAngle,
  createId,
  median,
  parseCellKey,
  strokeSeparation,
  strokeTimeGap
} = require("./geometry");
const { samePaperRegion } = require("./paper");

const CLUSTER_DEFAULTS = {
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
  if (!samePaperRegion(a, b, options.canvas)) return false;
  const gap = strokeTimeGap(a, b);
  const radiusX = gap <= options.fastTimeGapMs ? options.xRadiusFast : options.xRadiusSlow;
  const minX = bboxGapX(a.bbox, b.bbox) / radiusX;
  const minY = bboxGapY(a.bbox, b.bbox) / options.yRadius;
  if (minX * minX + minY * minY > 1 || barrierBlocksPair(a, b, options)) return false;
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
    fastTimeGapMs: Number.isFinite(options.fastTimeGapMs)
      ? options.fastTimeGapMs
      : CLUSTER_DEFAULTS.fastTimeGapMs,
    barrierCells: options.barrierCells || null,
    canvas: options.canvas,
    cellSize: Number.isFinite(options.cellSize) ? options.cellSize : 32
  };
  const grid = options.grid || null;
  const indexById = new Map();
  for (let i = 0; i < strokes.length; i += 1) {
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

  const searchRadius = Math.max(config.xRadiusFast, config.xRadiusSlow, config.yRadius);
  for (let i = 0; i < strokes.length; i += 1) {
    const stroke = strokes[i];
    if (!grid) {
      for (let j = i + 1; j < strokes.length; j += 1) {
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

  const groups = new Map();
  for (let i = 0; i < strokes.length; i += 1) {
    const root = find(i);
    if (!groups.has(root)) {
      groups.set(root, []);
    }
    groups.get(root).push(strokes[i]);
  }
  return Array.from(groups.values());
}

function buildLines(strokes, options = {}) {
  const tolerance = Number.isFinite(options.lineTolerancePx)
    ? options.lineTolerancePx
    : CLUSTER_DEFAULTS.lineTolerancePx;
  const sorted = strokes
    .slice()
    .sort((a, b) => a.bbox.maxY - b.bbox.maxY || a.bbox.minX - b.bbox.minX);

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

module.exports = {
  CLUSTER_DEFAULTS,
  buildLines,
  clusterStrokes,
  shouldMerge,
  summarizeCluster
};
