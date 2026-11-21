const { hash, random } = require("./dust");
const SAMPLES = 96;
const MASK_SIZE = 512, MASK_RADIUS = 164, FEATHER_INNER = .74, FEATHER_OUTER = 1.18;
const DUST_MASK_DELAY = 45;
let maskGeometry;
const contourBounds = new WeakMap();

function revealContour(id) {
  const seed = hash(id), a = random(seed, 0) * Math.PI * 2, b = random(seed, 1) * Math.PI * 2;
  return Array.from({ length: SAMPLES }, (_, i) => {
    const angle = i / SAMPLES * Math.PI * 2;
    const radius = 1 + .075 * Math.sin(angle * 3 + a) + .025 * Math.sin(angle * 7 + b) + .012 * Math.cos(angle * 11 + a);
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, radius };
  });
}

function revealRadius(point, polygon) {
  // The broad feather must be fully opaque at even the farthest corner before
  // the final frame retires the mask. Leave room for bilinear interpolation.
  return Math.max(...polygon.map(p => Math.hypot(p.x - point.x, p.y - point.y))) / .56;
}

function progress(transition, now) {
  const t = Math.max(0, Math.min(1, (now - transition.started) / transition.duration));
  return { t, eased: transition.kind === "reveal" ? 1 - (1 - t) ** 3 : t * t * (3 - 2 * t) };
}

function dustMaskRadius(transition, now) {
  return transition.radius * progress(transition, now - DUST_MASK_DELAY).eased;
}

function maskOpacity(contour, x, y) {
  let limits = contourBounds.get(contour);
  if (!limits) {
    const radii = contour.map(p => p.radius);
    limits = { inner: (Math.min(...radii) * FEATHER_INNER) ** 2, outer: (Math.max(...radii) * FEATHER_OUTER) ** 2 };
    contourBounds.set(contour, limits);
  }
  const distanceSquared = x * x + y * y;
  // Conservative margins retain exact endpoint/interpolation behavior.
  if (distanceSquared < limits.inner * (1 - 1e-12)) return 1;
  if (distanceSquared > limits.outer * (1 + 1e-12)) return 0;
  const angle = (Math.atan2(y, x) + Math.PI * 2) % (Math.PI * 2), index = angle / (Math.PI * 2) * contour.length;
  return radialOpacity(contour, index, Math.hypot(x, y));
}
function radialOpacity(contour, index, distance) {
  const i = Math.floor(index), fraction = index - i;
  const radius = contour[i].radius * (1 - fraction) + contour[(i + 1) % contour.length].radius * fraction;
  const t = Math.max(0, Math.min(1, (distance / radius - FEATHER_INNER) / (FEATHER_OUTER - FEATHER_INNER)));
  return 1 - t * t * (3 - 2 * t);
}

function prepareMaskGeometry(rows = 16) {
  const center = MASK_SIZE / 2;
  // Pixel coordinates are identical for every card. Share their exact double-
  // precision polar coordinates (4.25 MiB), not quantized masks or contour shapes.
  // atan2/hypot are then paid once, rather than 262144 times for every reveal.
  if (!maskGeometry) {
    const pixels = MASK_SIZE * MASK_SIZE;
    maskGeometry = { index: new Uint8Array(pixels), fraction: new Float64Array(pixels), distance: new Float64Array(pixels), row: 0 };
  }
  const end = Math.min(MASK_SIZE, maskGeometry.row + rows);
  for (let y = maskGeometry.row; y < end; y++) for (let x = 0; x < MASK_SIZE; x++) {
      const px = (x + .5 - center) / MASK_RADIUS, py = (y + .5 - center) / MASK_RADIUS, i = y * MASK_SIZE + x;
      const angle = (Math.atan2(py, px) + Math.PI * 2) % (Math.PI * 2);
      const index = angle / (Math.PI * 2) * SAMPLES, whole = Math.floor(index);
      maskGeometry.index[i] = whole; maskGeometry.fraction[i] = index - whole; maskGeometry.distance[i] = Math.hypot(px, py);
  }
  maskGeometry.row = end; return end === MASK_SIZE;
}

function createMaskJob(doc, id, contour = revealContour(id)) {
  prepareMaskGeometry(0);
  const canvas = doc.createElement("canvas"); canvas.width = canvas.height = MASK_SIZE;
  const ctx = canvas.getContext?.("2d"); if (!ctx) return null;
  const image = ctx.createImageData(MASK_SIZE, MASK_SIZE), center = MASK_SIZE / 2;
  // A sampled smoothstep profile has a long, zero-slope tail on both ends.
  // Unlike a short blurred polygon edge, it remains soft when enlarged by zoom.
  const { index, fraction, distance } = maskGeometry, radii = contour.map(p => p.radius);
  radii.push(radii[0]);
  const inner = Math.min(...radii) * FEATHER_INNER, outer = Math.max(...radii) * FEATHER_OUTER;
  let row = 0;
  const result = { canvas, factor: center / MASK_RADIUS };
  return { result, step(rows = 16) {
    if (!prepareMaskGeometry(rows)) return false;
    const end = Math.min(MASK_SIZE, row + rows);
    for (let pixel = row * MASK_SIZE; pixel < end * MASK_SIZE; pixel++) {
    const i = pixel * 4, d = distance[pixel];
    image.data[i] = image.data[i + 1] = image.data[i + 2] = 255;
    if (d <= inner) { image.data[i + 3] = 255; continue; }
    if (d >= outer) continue;
    const k = index[pixel], f = fraction[pixel], radius = radii[k] * (1 - f) + radii[k + 1] * f;
    const t = Math.max(0, Math.min(1, (d / radius - FEATHER_INNER) / (FEATHER_OUTER - FEATHER_INNER)));
    image.data[i + 3] = Math.round(255 * (1 - t * t * (3 - 2 * t)));
    }
    row = end;
    if (row === MASK_SIZE) { ctx.putImageData(image, 0, 0); return true; }
    return false;
  } };
}

function createRevealMask(doc, id, contour = revealContour(id)) {
  prepareMaskGeometry(MASK_SIZE);
  const job = createMaskJob(doc, id, contour); if (!job) return null;
  job.step(MASK_SIZE); return job.result;
}

module.exports = { revealContour, revealRadius, progress, createRevealMask, maskOpacity, dustMaskRadius, createMaskJob, prepareMaskGeometry };
