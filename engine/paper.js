const { computeBBox } = require("./geometry");

const PAPER_WIDTH_PX = 640;
const PAPER_MARGIN_PX = 64;

function normalizeCanvas(raw = {}, cellSize = 16) {
  if (!raw || typeof raw !== "object") raw = {};
  const canvas = {
    mode: raw.mode === "a4-grid" ? "a4-grid" : "free-dots",
    cellSize: Number.isFinite(raw.cellSize) && raw.cellSize >= 4 && raw.cellSize <= 128 ? raw.cellSize : cellSize,
    height: Number.isFinite(raw.height) ? Math.max(400, raw.height) : 2400
  };
  const cells = Number.isFinite(raw.widthCells) ? Math.max(8, Math.min(200, Math.round(raw.widthCells))) : 40;
  if (canvas.mode === "free-dots") return { ...canvas, widthCells: cells };
  // Freeze both dimensions of a legacy sheet once, using its own saved grid.
  // Subsequent grid changes must never move the page edge or margin rule.
  const legacy = !Number.isFinite(raw.widthPx) && Number.isFinite(raw.widthCells);
  canvas.widthPx = legacy ? cells * canvas.cellSize :
    Number.isFinite(raw.widthPx) && raw.widthPx >= 32 && raw.widthPx <= 25600 ? raw.widthPx : PAPER_WIDTH_PX;
  const margin = legacy ? 4 * canvas.cellSize : Number.isFinite(raw.marginPx) && raw.marginPx > 0 ? raw.marginPx : PAPER_MARGIN_PX;
  canvas.marginPx = Math.min(canvas.widthPx / 2, margin);
  return canvas;
}

function marginX(canvas) {
  return canvas?.mode === "a4-grid" ? canvas.widthPx - canvas.marginPx : null;
}

// Only padding is clipped by cell centre. Actual ink keeps all occupied cells.
function marginCell(canvas) {
  const edge = marginX(canvas);
  return edge === null ? null : Math.ceil(edge / canvas.cellSize - .5);
}

function paperRegion(item, canvas) {
  const edge = marginX(canvas);
  if (edge === null || !item?.bbox) return null;
  return (item.bbox.minX + item.bbox.maxX) / 2 >= edge ? "margin" : "body";
}

function samePaperRegion(a, b, canvas) {
  return marginX(canvas) === null || paperRegion(a, canvas) === paperRegion(b, canvas);
}

function magnetizeLineEnd(points, canvas) {
  if (canvas?.mode !== "a4-grid") return points;
  const step = canvas.cellSize / 2, radius = Math.min(6, step / 2);
  const snap = (value) => {
    const nearest = Math.round(value / step) * step;
    return Math.abs(value - nearest) <= radius ? nearest : value;
  };
  const [a, b] = points;
  // A pen-down anchor is exact. Grid magnetism may adjust only the far end.
  const start = { ...a };
  const dx = b.x - a.x, dy = b.y - a.y;
  const end = { ...b, x: start.x + dx, y: start.y + dy };
  // Move a diagonal's end along its own direction without moving pen-down.
  // Keeping a zero shift makes the magnet stable once either axis is aligned.
  if (Math.abs(dx) < 1e-8) end.y = snap(end.y);
  else if (Math.abs(dy) < 1e-8) end.x = snap(end.x);
  else if (Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-8) {
    const candidates = [(snap(end.x) - end.x) / Math.sign(dx), (snap(end.y) - end.y) / Math.sign(dy)];
    const shift = candidates.sort((a,b) => Math.abs(a) - Math.abs(b))[0] || 0;
    end.x += shift * Math.sign(dx); end.y += shift * Math.sign(dy);
  }
  return [start, end];
}

function magnetizeStroke(stroke, canvas) {
  if (canvas?.mode !== "a4-grid" || !["line", "rectangle", "angle", "open-rectangle"].includes(stroke.primitive)) return stroke;
  if (stroke.primitive === "line" && stroke.anchorStart === true) {
    const points = magnetizeLineEnd(stroke.points, canvas);
    if (points.every((point,index) => Math.abs(point.x-stroke.points[index].x) < 1e-8 &&
      Math.abs(point.y-stroke.points[index].y) < 1e-8)) return stroke;
    return { ...stroke, points, bbox: computeBBox(points) };
  }
  // Half-cell nodes offer a useful fine scale without forcing freehand ink.
  // Leave distant vertices alone; never iterate towards another grid node.
  const step = canvas.cellSize / 2;
  const radius = Math.min(6, step / 2);
  const snap = (value) => {
    const nearest = Math.round(value / step) * step;
    return Math.abs(value - nearest) <= radius ? nearest : value;
  };
  const points = stroke.points.map((point) => ({ ...point, x: snap(point.x), y: snap(point.y) }));
  if (points.every((point, index) => point.x === stroke.points[index].x && point.y === stroke.points[index].y)) return stroke;
  // Avoid collapsing short sides or changing a diagonal's direction sharply.
  for (let index = 1; index < points.length; index += 1) {
    const a = stroke.points[index - 1], b = stroke.points[index];
    const p = points[index - 1], q = points[index];
    const oldLength = Math.hypot(b.x - a.x, b.y - a.y), length = Math.hypot(q.x - p.x, q.y - p.y);
    if (oldLength > 0 && (length < oldLength * 0.65 || ((b.x - a.x) * (q.x - p.x) + (b.y - a.y) * (q.y - p.y)) < oldLength * length * 0.98)) return stroke;
    if (Math.abs(Math.abs(b.x - a.x) - Math.abs(b.y - a.y)) < 0.01 &&
      Math.abs(Math.abs(q.x - p.x) - Math.abs(q.y - p.y)) > 0.01) return stroke;
  }
  const result = { ...stroke, points, bbox: computeBBox(points) };
  if (stroke.primitive === "line") {
    const a = points[0], b = points[points.length - 1];
    result.angle = ((Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI) % 180 + 180) % 180;
  }
  return result;
}

module.exports = { PAPER_WIDTH_PX, PAPER_MARGIN_PX, normalizeCanvas, marginX, marginCell, paperRegion, samePaperRegion, magnetizeStroke, magnetizeLineEnd };
