const {
  bboxCenter,
  bboxHeight,
  bboxWidth,
  pointToBBoxDistanceSq,
  strokeLength
} = require("./geometry");

const CLASSIFIER_DEFAULTS = {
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
  const rawAngle = (Math.atan2(last.y - first.y, last.x - first.x) * 180) / Math.PI;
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
  return (
    metrics.closed &&
    big >= config.enclosureMinSize &&
    small >= config.enclosureMinThickness &&
    metrics.length >= big * config.enclosureMinLengthFactor
  );
}

function isBracket(metrics, config) {
  return (
    metrics.height >= config.bracketMinHeight &&
    metrics.width <= Math.max(config.bracketMaxWidth, metrics.height * config.bracketMaxWidthRatio) &&
    metrics.height / Math.max(metrics.width, 1) >= config.bracketMinVerticality &&
    metrics.inclination >= config.bracketMinInclination &&
    metrics.straightness <= config.bracketMaxStraightness
  );
}

function isRule(metrics, config) {
  return (
    metrics.width >= config.ruleMinWidth &&
    metrics.height <= config.ruleMaxHeight &&
    metrics.inclination <= config.ruleMaxInclination &&
    metrics.length >= config.ruleMinWidth * 0.8
  );
}

function isConnector(metrics, config) {
  return (
    metrics.length >= config.connectorMinLength &&
    metrics.straightness >= config.connectorMinStraightness
  );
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
    const verticalDelta = Math.abs(
      bboxCenter(other.bbox).y - metrics.center.y
    );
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
  return (
    Number.isFinite(nearestGap) &&
    nearestGap >= config.bulletMinGap &&
    nearestGap <= config.bulletMaxGap &&
    nearestVerticalDelta <= config.bulletMaxVerticalDelta &&
    nearestLeftGap >= config.bulletMinLeftGap
  );
}

function classifyWetStrokes(strokes, options = {}) {
  const config = {
    ...CLASSIFIER_DEFAULTS,
    ...options
  };
  const structural = [];
  const remaining = [];
  const metricsById = new Map();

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

  const absorbed = new Set();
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
      if (
        Math.min(distanceToStart, distanceToEnd) >
        config.arrowHeadMaxDistance * config.arrowHeadMaxDistance
      ) {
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

module.exports = {
  CLASSIFIER_DEFAULTS,
  classifyWetStrokes,
  strokeMetrics
};
