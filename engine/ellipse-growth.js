// Keep a true ellipse, changing its local side bounds only where ink needs
// room. Moving the centre is essential: increasing radii alone moves both ends.
function fitEllipseBounds(ellipse, points, clearance) {
  if (!points.length) return ellipse;
  const cos = Math.cos(ellipse.rotation), sin = Math.sin(ellipse.rotation);
  const local = points.map(point => {
    const x = point.x - ellipse.cx, y = point.y - ellipse.cy;
    return { x: x * cos + y * sin, y: -x * sin + y * cos };
  });
  const bounds = { left:-ellipse.rx, right:ellipse.rx, top:-ellipse.ry, bottom:ellipse.ry };
  const rho = (point, box) => Math.hypot(
    (point.x - (box.left + box.right) / 2) / Math.max(1e-6, (box.right - box.left) / 2 - clearance),
    (point.y - (box.top + box.bottom) / 2) / Math.max(1e-6, (box.bottom - box.top) / 2 - clearance));
  let changed = false;
  for (let pass = 0; pass < 64; pass++) {
    let worst = null, error = 1 + 1e-9;
    for (const point of local) { const value = rho(point, bounds); if (value > error) { worst = point; error = value; } }
    if (!worst) break;
    const x = worst.x - (bounds.left + bounds.right) / 2, y = worst.y - (bounds.top + bounds.bottom) / 2;
    const sx = x < 0 ? "left" : "right", sy = y < 0 ? "top" : "bottom";
    const rx = Math.max(1e-6, (bounds.right - bounds.left) / 2 - clearance);
    const ry = Math.max(1e-6, (bounds.bottom - bounds.top) / 2 - clearance);
    const u = Math.abs(x) / rx, v = Math.abs(y) / ry;
    const choices = [];
    const propose = (growX, growY) => {
      if (![growX, growY].every(value => Number.isFinite(value) && value >= 0)) return;
      const box = { ...bounds };
      box[sx] += Math.sign(x || 1) * growX;
      box[sy] += Math.sign(y || 1) * growY;
      choices.push({ box, cost:(box.right - box.left) * (box.bottom - box.top) });
    };
    if (v < 1) propose(Math.max(0, 2 * rx * ((u + 1) / (1 + Math.sqrt(1 - v * v)) - 1)) + 1e-7, 0);
    if (u < 1) propose(0, Math.max(0, 2 * ry * ((v + 1) / (1 + Math.sqrt(1 - u * u)) - 1)) + 1e-7);
    const scale = u + v + 2 - Math.sqrt(2 * (u + 1) * (v + 1));
    propose(2 * rx * Math.max(0, scale - 1) + 1e-7, 2 * ry * Math.max(0, scale - 1) + 1e-7);
    // Prefer one-sided growth. Near an ellipse's corner, expanding both
    // affected axes can be much smaller than stretching one axis excessively.
    choices.sort((a, b) => a.cost - b.cost);
    if (!choices.length) break;
    Object.assign(bounds, choices[0].box); changed = true;
  }
  if (!changed) return ellipse;
  const x = (bounds.left + bounds.right) / 2, y = (bounds.top + bounds.bottom) / 2;
  return { ...ellipse, cx:ellipse.cx + x * cos - y * sin, cy:ellipse.cy + x * sin + y * cos,
    rx:(bounds.right - bounds.left) / 2, ry:(bounds.bottom - bounds.top) / 2 };
}

module.exports = { fitEllipseBounds };
