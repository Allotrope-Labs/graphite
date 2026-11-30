const { CATALOG } = require("./symbol-catalog");
const { normalizeColor } = require("./color-values");

function normalizeSymbol(raw) {
  if (!raw || !CATALOG.has(raw.value) || !Array.isArray(raw.paths)) return null;
  const paths = raw.paths.slice(0, 12).map((path) => Array.isArray(path) ? path.slice(0, 4096).filter((p) =>
    p && Number.isFinite(p.x) && Number.isFinite(p.y)).map(({ x, y, move }) => ({ x, y, ...(move?{move:true}:{}) })) : []).filter((path) => path.length);
  if (!paths.length) return null;
  return { value: raw.value, paths, confidence: Number.isFinite(raw.confidence) ? raw.confidence : 0,
    source: typeof raw.source === "string" ? raw.source : "default",
    originalStrokes: Array.isArray(raw.originalStrokes) ? raw.originalStrokes.slice(0, 12).filter((stroke) => stroke && typeof stroke === "object").map((stroke) => ({
      id: typeof stroke.id === "string" ? stroke.id : "original", createdAt: stroke.createdAt,
      ...(Array.isArray(stroke.originIds) ? {originIds:[...new Set(stroke.originIds.filter(id=>typeof id==="string"&&id))]} : {}),
      ...(normalizeColor(stroke.color) ? { color: normalizeColor(stroke.color) } : {}),
      ...(stroke.comment === true ? { comment: true } : {}),
      ...(Number.isFinite(stroke.startedAt) ? { startedAt: stroke.startedAt } : {}),
      points: (Array.isArray(stroke.points) ? stroke.points : []).slice(0, 8192)
        .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => ({ ...p }))
    })).filter((stroke) => stroke.points.length) : [] };
}

module.exports = { normalizeSymbol };
