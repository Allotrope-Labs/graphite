const clamp = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
function parseHex(text) {
  const value = String(text).trim().replace(/^#/, "");
  return /^[\da-f]{3}$/i.test(value) ? `#${[...value].map(c => c + c).join("").toLowerCase()}` : /^[\da-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : null;
}
function hsvChannels(h, s, v) {
  h = ((h % 360) + 360) % 360 / 60;
  const c = v * s, x = c * (1 - Math.abs(h % 2 - 1)), m = v - c;
  const rgb = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return rgb.map(n => (n + m) * 255);
}
const hsvToRGB = (h, s, v) => hsvChannels(h, s, v).map(Math.round);
const rgbToHex = rgb => `#${rgb.map(n => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0")).join("")}`;
function rgbToHSV(rgb, lastH = 0) {
  const [r, g, b] = rgb.map(n => n / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  const h = !delta ? lastH : ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60 + 360) % 360;
  return { h, s: max ? delta / max : 0, v: max };
}
const hexToHSV = (hex, lastH = 0) => rgbToHSV([1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), lastH);
function triangle(radius = 82, center = 108) {
  // Pure hue at bottom-right, white at bottom-left, black at the top.
  return [120, 240, 0].map(offset => { const angle = (offset - 90) * Math.PI / 180; return { x: center + radius * Math.cos(angle), y: center + radius * Math.sin(angle) }; });
}
function weights(point, vertices) {
  const [a, b, c] = vertices, den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
  const u = ((b.y - c.y) * (point.x - c.x) + (c.x - b.x) * (point.y - c.y)) / den;
  const v = ((c.y - a.y) * (point.x - c.x) + (a.x - c.x) * (point.y - c.y)) / den;
  return [u, v, 1 - u - v];
}
function closestPoint(point, vertices) {
  if (weights(point, vertices).every(n => n >= 0)) return point;
  return vertices.map((a, i) => { const b = vertices[(i + 1) % 3], dx = b.x - a.x, dy = b.y - a.y;
    const t = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)); return { x: a.x + dx * t, y: a.y + dy * t };
  }).sort((a, b) => Math.hypot(a.x - point.x, a.y - point.y) - Math.hypot(b.x - point.x, b.y - point.y))[0];
}
function svAt(point, vertices) {
  const [pure, white] = weights(closestPoint(point, vertices), vertices).map(n => clamp(n));
  const v = clamp(pure + white); return { s: v ? clamp(pure / v) : 0, v };
}
function svPoint(s, v, vertices) {
  const fractions = [s * v, (1 - s) * v, 1 - v];
  return { x: vertices.reduce((n, p, i) => n + p.x * fractions[i], 0), y: vertices.reduce((n, p, i) => n + p.y * fractions[i], 0) };
}
class ColorWheel {
  constructor(doc) {
    this.canvas = doc.createElement("canvas"); this.canvas.width = this.canvas.height = 432;
    this.canvas.className = "graphite-color-wheel"; this.canvas.tabIndex = 0;
    this.canvas.setAttribute("role", "group"); this.canvas.setAttribute("aria-label", "Оттенок и треугольник насыщенности/яркости. Стрелки: оттенок, Shift: насыщенность, Alt: яркость");
    this.cache = doc.createElement("canvas"); this.cache.width = this.cache.height = 432;
  }
  point(event) { const r = this.canvas.getBoundingClientRect(); return { x: (event.clientX - r.left) * 216 / r.width, y: (event.clientY - r.top) * 216 / r.height }; }
  hit(event) { const p = this.point(event), distance = Math.hypot(p.x - 108, p.y - 108);
    return distance >= 87 && distance <= 108 ? "hue" : weights(p, triangle()).every(n => n >= -.025) ? "sv" : null; }
  update(event, hsv, kind) {
    const p = this.point(event);
    return kind === "hue" ? { ...hsv, h: (Math.atan2(p.y - 108, p.x - 108) * 180 / Math.PI + 450) % 360 } : { ...hsv, ...svAt(p, triangle()) };
  }
  draw(hsv) {
    const ctx = this.canvas.getContext("2d"); if (!ctx) return;
    if (this.lastH !== hsv.h) {
      this.lastH = hsv.h;
      const cache = this.cache.getContext("2d"), image = cache.createImageData(432, 432), vertices = triangle();
      if (!this.ring) {
        this.ring = new Uint8ClampedArray(image.data.length);
        for (let y = 0; y < 432; y++) for (let x = 0; x < 432; x++) {
          const dx = (x + .5) / 2 - 108, dy = (y + .5) / 2 - 108, d = Math.hypot(dx, dy);
          if (d < 88 || d > 108) continue;
          const rgb = hsvToRGB((Math.atan2(dy, dx) * 180 / Math.PI + 450) % 360, 1, 1), i = (y * 432 + x) * 4;
          this.ring[i] = rgb[0]; this.ring[i + 1] = rgb[1]; this.ring[i + 2] = rgb[2]; this.ring[i + 3] = 255;
        }
      }
      image.data.set(this.ring);
      const [a, b, c] = vertices, den = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y), pure = hsvChannels(hsv.h, 1, 1);
      const minX = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x) * 2)), maxX = Math.min(431, Math.ceil(Math.max(a.x, b.x, c.x) * 2));
      const minY = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y) * 2)), maxY = Math.min(431, Math.ceil(Math.max(a.y, b.y, c.y) * 2));
      for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
        const dx = (x + .5) / 2 - c.x, dy = (y + .5) / 2 - c.y;
        const p = ((b.y - c.y) * dx + (c.x - b.x) * dy) / den, w = ((c.y - a.y) * dx + (a.x - c.x) * dy) / den;
        if (p < 0 || w < 0 || p + w > 1) continue;
        const i = (y * 432 + x) * 4;
        for (let channel = 0; channel < 3; channel++) image.data[i + channel] = Math.round(pure[channel] * p + 255 * w);
        image.data[i + 3] = 255;
      }
      cache.putImageData(image, 0, 0);
    }
    ctx.clearRect(0, 0, 432, 432); ctx.drawImage(this.cache, 0, 0);
    const angle = (hsv.h - 90) * Math.PI / 180;
    for (const p of [{ x: 108 + 98 * Math.cos(angle), y: 108 + 98 * Math.sin(angle) }, svPoint(hsv.s, hsv.v, triangle())]) {
      ctx.beginPath(); ctx.arc(p.x * 2, p.y * 2, 9, 0, Math.PI * 2); ctx.lineWidth = 5; ctx.strokeStyle = "#111"; ctx.stroke(); ctx.lineWidth = 2; ctx.strokeStyle = "white"; ctx.stroke();
    }
  }
}
module.exports = { parseHex, hsvToRGB, rgbToHex, rgbToHSV, hexToHSV, triangle, weights, svAt, svPoint, closestPoint, ColorWheel };
