// Display-only rounding, after input-time pen smoothing. Never mutates the
// supplied geometry used for recognition and persistence; quadratic curves stay
// inside their local sample triangle. Scratch erasing has its own raw buffer.
// Filtered coordinates have ~16 decimal digits. SVG needs at most 3 here
// (<0.003 screen px error at 400%); keep exact numbers in the document, while
// avoiding multi-megabyte path parsing/flattening on every live frame.
const svgNumber = value => Math.round(value * 1000) / 1000;

class InkPath {
  constructor(points = []) {
    this.prefix = "";
    this.count = 0;
    for (const point of points) this.add(point);
  }

  add(point) {
    if(point.move && this.count) {
      this.prefix=this.data()+` M ${svgNumber(point.x)} ${svgNumber(point.y)}`;
      this.before=null;this.last=point;this.count=1;return;
    }
    if (!this.count) {
      this.prefix = `M ${svgNumber(point.x)} ${svgNumber(point.y)}`;
    } else if (this.count === 1) {
      this.prefix += ` L ${svgNumber((this.last.x + point.x) / 2)} ${svgNumber((this.last.y + point.y) / 2)}`;
    } else {
      const a = this.before, b = this.last, c = point;
      const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
      const lengthA = Math.hypot(ux, uy), lengthB = Math.hypot(vx, vy);
      // Preserve deliberate corners and pen reversals; only soften small-scale
      // noise. The curve deviates by at most 0.75 document pixels here.
      const deviation = Math.hypot(a.x + c.x - 2 * b.x, a.y + c.y - 2 * b.y) / 8;
      const dot = ux * vx + uy * vy;
      const smoothTurn = dot >= lengthA * lengthB * 0.5 || (dot >= 0 && Math.max(lengthA, lengthB) <= 2);
      if (smoothTurn && deviation <= 0.75) {
        this.prefix += ` Q ${svgNumber(b.x)} ${svgNumber(b.y)} ${svgNumber((b.x + c.x) / 2)} ${svgNumber((b.y + c.y) / 2)}`;
      } else {
        this.prefix += ` L ${svgNumber(b.x)} ${svgNumber(b.y)} L ${svgNumber((b.x + c.x) / 2)} ${svgNumber((b.y + c.y) / 2)}`;
      }
    }
    this.before = this.last;
    this.last = point;
    this.count += 1;
  }

  data() {
    if (!this.count) return "";
    const { x, y } = this.last;
    return `${this.prefix} L ${svgNumber(this.count === 1 ? x + 0.01 : x)} ${svgNumber(y)}`;
  }
}

function strokePathData(points, smooth = false) {
  if (smooth) return new InkPath(points).data();
  if (!points?.length) return "";
  let data = `M ${points[0].x} ${points[0].y}`;
  for (let index = 1; index < points.length; index += 1) data += ` ${points[index].move?"M":"L"} ${points[index].x} ${points[index].y}`;
  if (points.length === 1) data += ` L ${points[0].x + 0.01} ${points[0].y}`;
  return data;
}

module.exports = { InkPath, strokePathData };
