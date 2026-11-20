// Display-only smoothing. Keep raw samples intact for recognition, erasing and
// persistence; quadratic curves stay inside their local sample triangle.
class InkPath {
  constructor(points = []) {
    this.prefix = "";
    this.count = 0;
    for (const point of points) this.add(point);
  }

  add(point) {
    if(point.move && this.count) {
      this.prefix=this.data()+` M ${point.x} ${point.y}`;
      this.before=null;this.last=point;this.count=1;return;
    }
    if (!this.count) {
      this.prefix = `M ${point.x} ${point.y}`;
    } else if (this.count === 1) {
      this.prefix += ` L ${(this.last.x + point.x) / 2} ${(this.last.y + point.y) / 2}`;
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
        this.prefix += ` Q ${b.x} ${b.y} ${(b.x + c.x) / 2} ${(b.y + c.y) / 2}`;
      } else {
        this.prefix += ` L ${b.x} ${b.y} L ${(b.x + c.x) / 2} ${(b.y + c.y) / 2}`;
      }
    }
    this.before = this.last;
    this.last = point;
    this.count += 1;
  }

  data() {
    if (!this.count) return "";
    const { x, y } = this.last;
    return `${this.prefix} L ${this.count === 1 ? x + 0.01 : x} ${y}`;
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
