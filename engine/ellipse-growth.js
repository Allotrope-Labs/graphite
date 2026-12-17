// sampleEllipse draws an inscribed polygon. In unit-circle coordinates each
// edge is a half-plane whose normal points halfway between adjacent vertices.
// Mirror points into one quadrant (the segment count is a multiple of four).
const ELLIPSE_SEGMENTS = 72;
const EDGE = Math.cos(Math.PI / ELLIPSE_SEGMENTS);
const NORMALS = Array.from({ length: ELLIPSE_SEGMENTS / 4 }, (_, i) => {
  const angle = (2 * i + 1) * Math.PI / ELLIPSE_SEGMENTS;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});

function fitEllipseBounds(ellipse, paths) {
  if (!paths.length) return ellipse;
  const cos = Math.cos(ellipse.rotation), sin = Math.sin(ellipse.rotation);
  const local = [];
  let left = -ellipse.rx, right = ellipse.rx, top = -ellipse.ry, bottom = ellipse.ry;
  for (const { points, clearance } of paths) for (const point of points) {
    const dx = point.x - ellipse.cx, dy = point.y - ellipse.cy;
    const x = dx * cos + dy * sin, y = -dx * sin + dy * cos;
    local.push({ x, y, clearance });
    left = Math.min(left, x - clearance); right = Math.max(right, x + clearance);
    top = Math.min(top, y - clearance); bottom = Math.max(bottom, y + clearance);
  }

  // Start with the necessary extents on all four sides. Otherwise fitting a
  // tall ascender first can push the opposite end of the word too far away.
  let rx = (right - left) / 2, ry = (bottom - top) / 2;
  let cx = (right + left) / 2, cy = (bottom + top) / 2;
  let centered;
  for (let pass = 0; pass < 64; pass++) {
    let worst, edge, excess = 1e-9;
    const minor = Math.min(rx, ry);
    let planes;
    for (const point of local) {
      const x = Math.abs(point.x - cx), y = Math.abs(point.y - cy);
      // Discs well inside the inscribed circle cannot hit a polygon edge.
      const safe = EDGE - point.clearance / minor;
      if (safe > 0 && (x / rx) ** 2 + (y / ry) ** 2 <= safe * safe) continue;
      planes ||= NORMALS.map(n => ({ n, x: n.x / rx, y: n.y / ry, length: Math.hypot(n.x / rx, n.y / ry) }));
      for (const plane of planes) {
        // A round cap must clear every edge. Convexity then covers the whole
        // segment joining consecutive caps, regardless of sampling density.
        const error = plane.x * x + plane.y * y + point.clearance * plane.length - EDGE;
        if (error > excess) { excess = error; worst = point; edge = plane; }
      }
    }
    if (!worst) break;
    if (pass === 0) {
      // Scaling both radii divides every projection by the same factor.
      // This gives a tight fallback for ink pressing on all four corners.
      const scale = 1 + excess / EDGE;
      centered = { cx, cy, rx: rx * scale, ry: ry * scale };
    }

    // Growing a radius by d and translating the centre by d fixes the opposite
    // edge. Compare the area cost of growing X, Y or both on the affected side.
    const x = worst.x - cx, y = worst.y - cy, { n, length } = edge;
    const both = excess / (EDGE + n.x + n.y);
    // The projected cap radius is convex in inverse radius. Interpolating to
    // zero inverse radius gives a safe upper bound for a single-axis fit.
    const single = gain => gain > excess ? excess / (gain - excess) : Infinity;
    const onlyX = single(n.x + edge.x * Math.abs(x) + worst.clearance * (length - edge.y));
    const onlyY = single(n.y + edge.y * Math.abs(y) + worst.clearance * (length - edge.x));
    const growBoth = both * (2 + both) < Math.min(onlyX, onlyY);
    const dx = rx * (growBoth ? both : onlyX <= onlyY ? onlyX : 0);
    const dy = ry * (growBoth ? both : onlyY < onlyX ? onlyY : 0);
    cx += x < 0 ? -dx : dx; cy += y < 0 ? -dy : dy;
    rx += dx; ry += dy;
    if (rx * ry >= centered.rx * centered.ry || pass === 63) {
      ({ cx, cy, rx, ry } = centered);
      break;
    }
  }
  if (rx === ellipse.rx && ry === ellipse.ry) return ellipse;
  return { ...ellipse, cx: ellipse.cx + cx * cos - cy * sin, cy: ellipse.cy + cx * sin + cy * cos, rx, ry };
}

module.exports = { ELLIPSE_SEGMENTS, fitEllipseBounds };
