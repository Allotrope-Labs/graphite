const {
  bboxCenter,
  bboxHeight,
  bboxOverlapX,
  bboxOverlapY,
  bboxWidth,
  pointInBBox,
  pointToBBoxDistanceSq
} = require("./geometry");

const BINDING_DEFAULTS = {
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

function nodesFromOwners(document, owners) {
  const nodes = [];
  for (const ownerId of owners) {
    const node = document.getNode(ownerId);
    if (node && isContentNode(node)) {
      nodes.push(node);
    }
  }
  return nodes;
}

function nodesInBBox(document, bbox, margin = 0) {
  return nodesFromOwners(document, document.grid.queryOwnersInBBox(bbox, margin));
}

function nearestNodeAtPoint(document, x, y, radius) {
  const owners = document.grid.queryNearPoint(x, y, radius);
  let best = null;
  let bestDistance = Infinity;
  for (const node of nodesFromOwners(document, owners)) {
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
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x + cellSize > maxX) maxX = x + cellSize;
      if (y + cellSize > maxY) maxY = y + cellSize;
    }
    if (Number.isFinite(minX)) {
      return { minX, minY, maxX, maxY };
    }
  }
  return node.bbox;
}

function bindRule(item, context) {
  const config = { ...BINDING_DEFAULTS, ...(context.options || {}) };
  const bbox = item.strokes[0].bbox;
  const y = item.metrics ? item.metrics.center.y : bboxCenter(bbox).y;
  const candidates = nodesInBBox(context.document, bbox, config.ruleSearchMargin);
  let best = null;
  let bestScore = -Infinity;

  for (const node of candidates) {
    const regions =
      Array.isArray(node.lines) && node.lines.length > 0
        ? node.lines
        : [{ id: null, bbox: node.bbox }];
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
      if (
        y > regionBBox.minY + height * 0.25 &&
        y < regionBBox.maxY - height * 0.1
      ) {
        kind = "strikethrough";
      } else if (
        y >= regionBBox.maxY - 2 &&
        y <= regionBBox.maxY + config.underlineMaxDistance
      ) {
        kind = "underline";
      }
      if (!kind) {
        continue;
      }
      const targetY =
        kind === "underline" ? regionBBox.maxY : bboxCenter(regionBBox).y;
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
  const config = { ...BINDING_DEFAULTS, ...(context.options || {}) };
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

  const grouped = chosen.nodes
    .slice()
    .sort((a, b) => a.bbox.minY - b.bbox.minY || a.bbox.minX - b.bbox.minX);
  let top = Infinity;
  let bottom = -Infinity;
  for (const node of grouped) {
    const bounds = nodeVdbBounds(node);
    if (bounds.minY < top) top = bounds.minY;
    if (bounds.maxY > bottom) bottom = bounds.maxY;
  }

  return {
    kind: "bracket",
    meta: {
      groupedNodeIds: grouped.map((node) => node.id),
      alignment:
        grouped.length > 0
          ? { top, bottom, side: chosen.side }
          : null
    }
  };
}

function bindConnector(item, context) {
  const config = { ...BINDING_DEFAULTS, ...(context.options || {}) };
  const stroke = item.strokes[0];
  const first = stroke.points[0];
  const last = stroke.points[stroke.points.length - 1];
  const from = nearestNodeAtPoint(
    context.document,
    first.x,
    first.y,
    config.connectorEndpointRadius
  );
  const to = nearestNodeAtPoint(
    context.document,
    last.x,
    last.y,
    config.connectorEndpointRadius
  );
  return {
    kind: "connector",
    meta: {
      fromNodeId: from ? from.id : null,
      toNodeId: to ? to.id : null
    }
  };
}

function bindBullet(item, context) {
  const config = { ...BINDING_DEFAULTS, ...(context.options || {}) };
  const stroke = item.strokes[0];
  const center = bboxCenter(stroke.bbox);
  const candidates = nodesInBBox(
    context.document,
    stroke.bbox,
    config.bulletSearchDistance
  );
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
    const overlapArea =
      bboxOverlapX(node.bbox, bbox) * bboxOverlapY(node.bbox, bbox);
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

module.exports = {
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
