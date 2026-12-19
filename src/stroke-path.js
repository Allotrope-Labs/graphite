// Display-only rounding, after input-time pen smoothing. Never mutates the
// supplied geometry used for recognition and persistence; quadratic curves stay
// inside their local sample triangle. Scratch erasing has its own raw buffer.
// Filtered coordinates have ~16 decimal digits. SVG needs at most 3 here
// (<0.003 screen px error at 400%); keep exact numbers in the document, while
// avoiding multi-megabyte path parsing/flattening on every live frame.
const svgNumber = value => Math.round(value * 1000) / 1000;

function smoothDisplayTurn(a, b, c) {
  const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
  const lengthA = Math.hypot(ux, uy), lengthB = Math.hypot(vx, vy);
  const deviation = Math.hypot(a.x + c.x - 2 * b.x, a.y + c.y - 2 * b.y) / 8;
  const dot = ux * vx + uy * vy;
  return (dot >= lengthA * lengthB * .5 || (dot >= 0 && Math.max(lengthA, lengthB) <= 2)) && deviation <= .75;
}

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
      // Preserve deliberate corners and pen reversals; only soften small-scale
      // noise. The curve deviates by at most 0.75 document pixels here.
      if (smoothDisplayTurn(a, b, c)) {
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

// The immutable prefix / replaceable tail contract mirrors InkPath exactly.
// Factors travel separately from the recognition points. Coordinates are rounded
// at the same places as the SVG commands, so both renderers share a centerline.
const displayPoint = (point, factor) => ({ x: svgNumber(point.x), y: svgNumber(point.y), factor });
const displayMidpoint = (a, b) => ({ x: svgNumber((a.x + b.x) / 2), y: svgNumber((a.y + b.y) / 2), factor: (a.factor + b.factor) / 2 });
const displayLine = (from, to) => ({ type: "L", from, to });

class InkPathSegments {
  constructor() { this.count = 0; this.current = null; }

  add(point, factor = 1) {
    const added = [], value = { x: point.x, y: point.y, factor };
    if (point.move && this.count) {
      added.push(...this.tail());
      this.count = 0;
    }
    if (!this.count) {
      this.current = displayPoint(value, factor);
      added.push({ type: "M", to: this.current });
      this.before = null;
    } else if (this.count === 1) {
      const to = displayMidpoint(this.last, value);
      added.push(displayLine(this.current, to));
      this.current = to;
    } else {
      const to = displayMidpoint(this.last, value), control = displayPoint(this.last, this.last.factor);
      if (smoothDisplayTurn(this.before, this.last, value)) added.push({ type: "Q", from: this.current, control, to });
      else added.push(displayLine(this.current, control), displayLine(control, to));
      this.current = to;
    }
    this.before = this.last;
    this.last = value;
    this.count++;
    return added;
  }

  tail() {
    if (!this.count) return [];
    const point = this.last;
    return [displayLine(this.current, { x: svgNumber(this.count === 1 ? point.x + .01 : point.x),
      y: svgNumber(point.y), factor: point.factor })];
  }
}

function displayPathSegments(points, factors = []) {
  const builder = new InkPathSegments(), segments = [];
  for (let index = 0; index < (points?.length || 0); index++) segments.push(...builder.add(points[index], factors[index] ?? 1));
  segments.push(...builder.tail());
  return segments;
}

// The complete path has no mutable tail. Write the same commands as InkPath
// into reusable storage instead of allocating a string per coordinate.
function bufferedInkPath(points, buffer) {
  buffer.reset();
  let count=0;
  for (let i=0;i<=points.length;i++) {
    // At most a tail and a new M, or a pair of L commands, per sample.
    if (buffer.length+128>buffer.bytes.length) buffer.flush();
    const b=points[i-1], c=points[i];
    if (count && (!c || c.move)) {
      buffer.command(76); // L
      buffer.centerlinePoint(count===1 ? b.x+.01 : b.x,b.y);
      count=0;
    }
    if (!c) break;
    if (!count) {
      if (i) buffer.command(77); else buffer.text('M ');
      buffer.centerlinePoint(c.x,c.y);
    } else {
      if (count>1) {
        const smooth=smoothDisplayTurn(points[i-2],b,c);
        buffer.command(smooth ? 81 : 76); // Q or L
        buffer.centerlinePoint(b.x,b.y);
        if (smooth) buffer.bytes[buffer.length++]=32; else buffer.command(76);
      } else buffer.command(76);
      buffer.centerlinePoint((b.x+c.x)/2,(b.y+c.y)/2);
    }
    count++;
  }
  return buffer.data();
}

function strokePathData(points, smooth = false, buffer = null) {
  if (smooth && buffer) return bufferedInkPath(points, buffer);
  if (smooth) return new InkPath(points).data();
  if (!points?.length) return "";
  let data = `M ${points[0].x} ${points[0].y}`;
  for (let index = 1; index < points.length; index += 1) data += ` ${points[index].move?"M":"L"} ${points[index].x} ${points[index].y}`;
  if (points.length === 1) data += ` L ${points[0].x + 0.01} ${points[0].y}`;
  return data;
}

module.exports = { InkPath, strokePathData, InkPathSegments, displayPathSegments, smoothDisplayTurn, svgNumber };
