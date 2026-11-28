// Markdown has its own upright coordinate system. A frame's point order is pen
// history, not a text baseline: it can start at any corner and wind either way.
function markdownLayout(polygon) {
  const edges = polygon.map((point, i) => {
    const next = polygon[(i + 1) % polygon.length], dx = next.x - point.x, dy = next.y - point.y;
    const length = Math.hypot(dx, dy), sign = dx < -1e-7 || Math.abs(dx) <= 1e-7 && dy < 0 ? -1 : 1;
    return { index: i, length, angle: Math.atan2(dy * sign, dx * sign) };
  });
  edges.sort((a, b) => Math.abs(Math.abs(a.angle) - Math.abs(b.angle)) > 1e-7 ? Math.abs(a.angle) - Math.abs(b.angle) : a.angle - b.angle);
  const horizontal = edges[0], a = polygon[(horizontal.index + 1) % 4], b = polygon[(horizontal.index + 2) % 4];
  return { width: horizontal.length, height: Math.hypot(b.x - a.x, b.y - a.y) };
}

function uprightMarkdownBox(polygon, layout) {
  const center = polygon.reduce((point, p) => ({ x: point.x + p.x / 4, y: point.y + p.y / 4 }), { x: 0, y: 0 });
  let scale = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length], dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    const nx = dy / length, ny = -dx / length, distance = Math.abs(nx * (center.x - a.x) + ny * (center.y - a.y));
    scale = Math.min(scale, distance / (Math.abs(nx) * layout.width / 2 + Math.abs(ny) * layout.height / 2));
  }
  const width = layout.width * scale, height = layout.height * scale;
  return { x: center.x - width / 2, y: center.y - height / 2, width, height, scale };
}

module.exports = { markdownLayout, uprightMarkdownBox };
