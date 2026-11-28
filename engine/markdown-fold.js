const { bounds, rectanglePolygon } = require("./flashcard-geometry");

const validRect = r => r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0;
const rectOf = polygon => { const b = bounds(polygon); return { x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY }; };
const rectPolygon = r => [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }];
const containsRect = (outer, inner) => validRect(outer) && validRect(inner) && outer.x <= inner.x + 1e-7 && outer.y <= inner.y + 1e-7 &&
  outer.x + outer.width >= inner.x + inner.width - 1e-7 && outer.y + outer.height >= inner.y + inner.height - 1e-7;
const relativeRect = (r, anchor) => ({ x: (r.x - anchor.x) / anchor.width, y: (r.y - anchor.y) / anchor.height, width: r.width / anchor.width, height: r.height / anchor.height });
const absoluteRect = (r, anchor) => ({ x: anchor.x + r.x * anchor.width, y: anchor.y + r.y * anchor.height, width: r.width * anchor.width, height: r.height * anchor.height });
const relativePoints = (points, anchor) => points.map(p => ({ ...p, x: (p.x - anchor.x) / anchor.width, y: (p.y - anchor.y) / anchor.height }));
const absolutePoints = (points, anchor) => points.map(p => ({ ...p, x: anchor.x + p.x * anchor.width, y: anchor.y + p.y * anchor.height }));
const pathLength = points => points.reduce((sum, p, i) => sum + (i && !p.move ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0), 0);

function normalizeFold(value) {
  const original = value?.original, points = original?.points;
  if (!validRect(value?.expanded) || !containsRect(value.expanded, { x: 0, y: 0, width: 1, height: 1 }) ||
    !Array.isArray(points) || points.length < 4 || points.length > 5 || points.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) ||
    !rectanglePolygon({ primitive: "rectangle", points })) return null;
  return { expanded: { ...value.expanded }, original: { points: points.map(p => ({ ...p })),
    ...(Number.isFinite(original.lengthRatio) ? { lengthRatio: original.lengthRatio } : {}),
    ...(typeof original.manualTransform === "boolean" ? { manualTransform: original.manualTransform } : {}) } };
}

function fitExpandedRect(outer, inner) {
  const width = Math.max(outer.width, inner.width), height = Math.max(outer.height, inner.height);
  return { x: Math.max(inner.x + inner.width - width, Math.min(inner.x, outer.x)),
    y: Math.max(inner.y + inner.height - height, Math.min(inner.y, outer.y)), width, height };
}

// Eight independent handles; expanded bounds can never cut through the anchor.
function resizeFoldRect(start, handle, dx, dy, inner = null, minimum = { width: 64, height: 28 }) {
  if (handle === "move") {
    let x = start.x + dx, y = start.y + dy;
    if (inner) {
      x = Math.max(inner.x + inner.width - start.width, Math.min(inner.x, x));
      y = Math.max(inner.y + inner.height - start.height, Math.min(inner.y, y));
    }
    return { ...start, x, y };
  }
  let left = start.x, top = start.y, right = left + start.width, bottom = top + start.height;
  if (handle.includes("w")) left = Math.min(left + dx, right - minimum.width, inner ? inner.x : Infinity);
  if (handle.includes("e")) right = Math.max(right + dx, left + minimum.width, inner ? inner.x + inner.width : -Infinity);
  if (handle.includes("n")) top = Math.min(top + dy, bottom - minimum.height, inner ? inner.y : Infinity);
  if (handle.includes("s")) bottom = Math.max(bottom + dy, top + minimum.height, inner ? inner.y + inner.height : -Infinity);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

module.exports = { validRect, rectOf, rectPolygon, containsRect, relativeRect, absoluteRect, relativePoints, absolutePoints, pathLength, normalizeFold, fitExpandedRect, resizeFoldRect };
