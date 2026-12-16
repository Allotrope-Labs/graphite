const { InkPathSegments, strokePathData } = require("./stroke-path");
const { baseStrokeWidth, isHandwriting } = require("../engine/ink-style");

const OUTLINE_TOLERANCE = .015;
const MAX_CURVE_DEPTH = 9;
const clampFactor = value => Number.isFinite(value) ? Math.max(.15, Math.min(1, value)) : 1;
const widthValue = width => Number.isFinite(width) && width > 0 ? width : 2;
const number = value => Math.round(value * 10000) / 10000;
const xy = point => `${number(point.x)} ${number(point.y)}`;
const emptyBounds = () => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
function include(bounds, point, radius = 0) {
  bounds.minX = Math.min(bounds.minX, point.x - radius); bounds.minY = Math.min(bounds.minY, point.y - radius);
  bounds.maxX = Math.max(bounds.maxX, point.x + radius); bounds.maxY = Math.max(bounds.maxY, point.y + radius);
}
function mergeBounds(target, source) {
  target.minX = Math.min(target.minX, source.minX); target.minY = Math.min(target.minY, source.minY);
  target.maxX = Math.max(target.maxX, source.maxX); target.maxY = Math.max(target.maxY, source.maxY);
  return target;
}
const finiteBounds = bounds => Number.isFinite(bounds.minX) ? { ...bounds } : { minX: 0, minY: 0, maxX: 0, maxY: 0 };
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, factor: (a.factor + b.factor) / 2 });

function diskPath(point, radius) {
  const r = number(radius);
  return `M ${number(point.x + radius)} ${number(point.y)} A ${r} ${r} 0 1 1 ${number(point.x - radius)} ${number(point.y)}`
    + ` A ${r} ${r} 0 1 1 ${number(point.x + radius)} ${number(point.y)} Z`;
}

// During a scale gesture every radius changes. Writing the same SVG tokens
// into one reusable ASCII block avoids a string and a rope per coordinate.
// Only use fixed-point formatting where four decimal places are exact in
// the shortest round-trip representation. Keep JS formatting for outliers.
class OutlineBuffer {
  constructor() {
    this.bytes = new Uint8Array(32768);
    this.decoder = new TextDecoder();
    this.reset();
  }
  reset() { this.length = 0; this.prefix = ''; }
  flush() {
    this.prefix += this.decoder.decode(this.bytes.subarray(0, this.length));
    this.length = 0;
  }
  text(s) {
    for (let i = 0; i < s.length; i++) this.bytes[this.length++] = s.charCodeAt(i);
  }
  coordinate(value) {
    let fixed = Math.round(value * 10000);
    if (!(Math.abs(fixed) < 1e12)) return this.text(String(fixed / 10000));
    const out = this.bytes;
    let n = this.length;
    if (fixed < 0) { out[n++] = 45; fixed = -fixed; }
    const whole = Math.floor(fixed / 10000);
    // Constant integer divisors on the hot path, including leading zeroes
    // after the decimal point. Large page offsets are less common.
    if (whole >= 10000) {
      let place = 10000;
      while (place * 10 <= whole) place *= 10;
      for (; place >= 10000; place /= 10) out[n++] = 48 + Math.floor(whole / place) % 10;
    }
    if (whole >= 1000) out[n++] = 48 + Math.floor(whole / 1000) % 10;
    if (whole >= 100) out[n++] = 48 + Math.floor(whole / 100) % 10;
    if (whole >= 10) out[n++] = 48 + Math.floor(whole / 10) % 10;
    out[n++] = 48 + whole % 10;
    const fraction = fixed - whole * 10000;
    if (fraction) {
      out[n++] = 46;
      out[n++] = 48 + Math.floor(fraction / 1000);
      if (fraction % 1000) out[n++] = 48 + Math.floor(fraction / 100) % 10;
      if (fraction % 100) out[n++] = 48 + Math.floor(fraction / 10) % 10;
      if (fraction % 10) out[n++] = 48 + fraction % 10;
    }
    this.length = n;
  }
  point(x, y) { this.coordinate(x); this.bytes[this.length++] = 32; this.coordinate(y); }
  begin() {
    // A sweep contains 14 numbers (at most 25 ASCII bytes each) and flags.
    if (this.length + 512 > this.bytes.length) this.flush();
    if (this.length || this.prefix) this.bytes[this.length++] = 32;
  }
  arc(radius, large, x, y) {
    this.text(' A '); this.point(radius, radius);
    this.text(large ? ' 0 1 1 ' : ' 0 0 1 '); this.point(x, y);
  }
  data() { this.flush(); return this.prefix; }
}

// Convex hull of two disks = the exact sweep of a linearly varying round nib.
// Nested endpoint disks need only the larger disk; external tangents eliminate
// miters entirely. Every closed subpath has the same positive winding, including
// reversed segments. One opaque compound SVG path with nonzero fill is the union
// at crossings/loops, and comment opacity is applied once to the whole path.
function diskSweep(a, b, width, buffer) {
  const ra = width * clampFactor(a.factor) / 2, rb = width * clampFactor(b.factor) / 2;
  const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy);
  if (distance <= Math.abs(ra - rb) + 1e-10) {
    const disk = diskPath(ra >= rb ? a : b, Math.max(ra, rb));
    if (!buffer) return disk;
    buffer.begin(); buffer.text(disk); return;
  }
  const ux = dx / distance, uy = dy / distance, q = Math.max(-1, Math.min(1, (ra - rb) / distance));
  const side = Math.sqrt(Math.max(0, 1 - q * q));
  const nx = ux * q - uy * side, ny = uy * q + ux * side;
  const mx = ux * q + uy * side, my = uy * q - ux * side;
  if (buffer) {
    const x = a.x + ra * mx, y = a.y + ra * my;
    buffer.begin(); buffer.text('M '); buffer.point(x,y);
    buffer.text(' L '); buffer.point(b.x + rb * mx, b.y + rb * my);
    buffer.arc(rb, q < 0, b.x + rb * nx, b.y + rb * ny);
    buffer.text(' L '); buffer.point(a.x + ra * nx, a.y + ra * ny);
    buffer.arc(ra, q > 0, x, y); buffer.text(' Z');
    return;
  }
  const aTop = { x: a.x + ra * nx, y: a.y + ra * ny }, bTop = { x: b.x + rb * nx, y: b.y + rb * ny };
  const aBottom = { x: a.x + ra * mx, y: a.y + ra * my }, bBottom = { x: b.x + rb * mx, y: b.y + rb * my };
  // Travel CCW from lower side in SVG coordinates; both end arcs use sweep=1.
  return `M ${xy(aBottom)} L ${xy(bBottom)} A ${number(rb)} ${number(rb)} 0 ${q < 0 ? 1 : 0} 1 ${xy(bTop)}`
    + ` L ${xy(aTop)} A ${number(ra)} ${number(ra)} 0 ${q > 0 ? 1 : 0} 1 ${xy(aBottom)} Z`;
}

function flattenQuadratic(from, control, to, width, emit, tolerance, depth = 0) {
  // Difference between a quadratic and its chord is bounded by this midpoint
  // error. Include radius variation in subdivision so thin extrema are kept.
  const error = Math.hypot(from.x + to.x - 2 * control.x, from.y + to.y - 2 * control.y) / 4;
  const radiusError = Math.abs(from.factor + to.factor - 2 * control.factor) * width / 8;
  if (depth >= MAX_CURVE_DEPTH || error + radiusError <= tolerance) { emit(from, to); return; }
  const a = midpoint(from, control), b = midpoint(control, to), mid = midpoint(a, b);
  flattenQuadratic(from, a, mid, width, emit, tolerance, depth + 1);
  flattenQuadratic(mid, b, to, width, emit, tolerance, depth + 1);
}

function segmentOutline(segment, width, bounds, tolerance = OUTLINE_TOLERANCE, buffer, boundsOnly = false) {
  if (segment.type === "M") {
    include(bounds, segment.to, width * clampFactor(segment.to.factor) / 2);
    if (boundsOnly) return '';
    const disk = diskPath(segment.to, width * clampFactor(segment.to.factor) / 2);
    if (!buffer) return disk;
    buffer.begin(); buffer.text(disk); return '';
  }
  let result = "";
  const emit = (a, b) => {
    include(bounds, a, width * clampFactor(a.factor) / 2); include(bounds, b, width * clampFactor(b.factor) / 2);
    if (boundsOnly) return;
    if (buffer) diskSweep(a, b, width, buffer);
    else result += (result ? " " : "") + diskSweep(a, b, width);
  };
  if (segment.type === "Q") flattenQuadratic(segment.from, segment.control, segment.to, width, emit, tolerance);
  else emit(segment.from, segment.to);
  return result;
}

class InkOutlinePath {
  constructor(points = [], factors = [], width = 2, options = {}) {
    // new InkOutlinePath(width) is convenient for live input.
    if (typeof points === "number") { width = points; points = []; factors = []; }
    this.width = widthValue(width);
    this.centerline = new InkPathSegments();
    this.prefix = "";
    this.prefixBounds = emptyBounds();
    this.tail = "";
    this.tailBounds = emptyBounds();
    this.version = 0;
    const transform = options.transform || options;
    this.scale = Number.isFinite(transform.scale) && transform.scale !== 0 ? transform.scale : 1;
    const origin = transform.origin || { x: 0, y: 0 };
    this.translateX = (Number.isFinite(transform.dx) ? transform.dx : 0) + (Number.isFinite(origin.x) ? origin.x : 0) * (1 - this.scale);
    this.translateY = (Number.isFinite(transform.dy) ? transform.dy : 0) + (Number.isFinite(origin.y) ? origin.y : 0) * (1 - this.scale);
    this.transformed = this.scale !== 1 || this.translateX !== 0 || this.translateY !== 0;
    this.tolerance = OUTLINE_TOLERANCE / Math.abs(this.scale);
    this.boundsOnly = options.boundsOnly === true;
    this.segments = this.boundsOnly ? null : options.segmentCache;
    this.buffer = this.boundsOnly || this.segments ? null : options.buffer;
    this.buffer?.reset();
    this.segmentIndex = 0;
    for (let i = 0; i < points.length; i++) this.add(points[i], factors[i] ?? 1, true);
    // The tail is replaced by the next sample when callers keep appending.
    // Keep it separate from the immutable prefix even in buffered builds.
    if (this.buffer) {
      this.prefix = this.buffer.data();
      this.buffer = null;
    }
    if (this.centerline.count) this.updateTail();
    if (this.segments) this.segments.length = this.segmentIndex;
  }

  localSegment(segment) {
    if (!this.transformed) return segment;
    const local = point => ({ x: (point.x - this.translateX) / this.scale,
      y: (point.y - this.translateY) / this.scale, factor: point.factor });
    return { type: segment.type, to: local(segment.to), ...(segment.from ? { from: local(segment.from) } : {}),
      ...(segment.control ? { control: local(segment.control) } : {}) };
  }

  outline(segment, bounds) {
    const local = this.localSegment(segment);
    if (!this.segments) return segmentOutline(local,this.width,bounds,this.tolerance,this.buffer,this.boundsOnly);
    // Compare *after* rounding the displayed centerline and mapping it back
    // into local coordinates. Fractional motion can change individual tangents.
    const index = this.segmentIndex++, saved = this.segments[index];
    if (saved && saved.width === this.width && saved.tolerance === this.tolerance &&
        saved.local.type === local.type && samePoint(saved.local.from,local.from) &&
        samePoint(saved.local.to,local.to) && samePoint(saved.local.control,local.control)) {
      mergeBounds(bounds,saved.bounds);
      return saved.data;
    }
    const box = emptyBounds(), data = segmentOutline(local,this.width,box,this.tolerance);
    this.segments[index] = {local,width:this.width,tolerance:this.tolerance,data,bounds:box};
    mergeBounds(bounds,box);
    return data;
  }

  add(point, factor = 1, batch = false) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return this;
    const display = this.transformed ? { x: point.x * this.scale + this.translateX,
      y: point.y * this.scale + this.translateY, move: point.move } : point;
    for (const segment of this.centerline.add(display, clampFactor(factor))) {
      const d = this.outline(segment,this.prefixBounds);
      if (d) this.prefix += (this.prefix ? " " : "") + d;
    }
    // Only the former endpoint changes when a sample arrives. Rebuild this
    // bounded tail; the committed prefix is an immutable string rope.
    if (!batch) this.updateTail();
    this.version++;
    this.cached = null;
    return this;
  }

  updateTail() {
    this.tailBounds = emptyBounds();
    this.tail = this.centerline.tail().map(segment => this.outline(segment,this.tailBounds)).join(' ');
  }

  data() {
    return this.cached ??= this.prefix + (this.prefix && this.tail ? " " : "") + this.tail;
  }
  toString() { return this.data(); }
  bounds() { return finiteBounds(mergeBounds({ ...this.prefixBounds }, this.tailBounds)); }
}

function buildInkOutline(points, factors, width = 2) { return new InkOutlinePath(points || [], factors || [], width).data(); }
function handwritingStroke(stroke) { return isHandwriting(stroke) && !stroke.icon && !stroke.iconPaths && !stroke.paths; }
const outlineCache = new WeakMap();
let renderBuffer;
const samePoint = (a,b) => a === b || !!(a && b && a.x===b.x && a.y===b.y && a.factor===b.factor);

function preparedOutline(stroke, width, options = {}, boundsOnly = false) {
  const transform = options.transform || options;
  const scale = Number.isFinite(transform.scale) && transform.scale !== 0 ? transform.scale : 1;
  const dx = Number.isFinite(transform.dx) ? transform.dx : 0, dy = Number.isFinite(transform.dy) ? transform.dy : 0;
  const ox = Number.isFinite(transform.origin?.x) ? transform.origin.x : 0, oy = Number.isFinite(transform.origin?.y) ? transform.origin.y : 0;
  const points = stroke.points || [], factors = strokeFactors(stroke), cached = outlineCache.get(stroke);
  const actualWidth = widthValue(width) / Math.abs(scale);
  const key = `${actualWidth}:${scale}:${dx}:${dy}:${ox}:${oy}`;
  if (cached?.points === points && cached.pointCount === points.length && cached.dynamics === stroke.inkDynamics &&
      cached.factors === factors && cached.factorCount === factors.length && cached.key === key) return cached;
  // A free canvas needs the exact pressure envelope of offscreen ink. Use the
  // identical subdivision and radius tests, without retaining SVG strings or
  // replacing the last rendered transform in the cache.
  if (boundsOnly) return {bounds:new InkOutlinePath(points,factors,actualWidth,{transform,boundsOnly:true}).bounds()};
  // A changing scale invalidates every segment. Retain the per-segment cache
  // for translations and the regular streaming path for live pen input.
  const buffer = options.transform && scale !== 1 && options.buffer;
  const segmentCache = options.transform && !buffer && (cached?.segmentCache || []);
  // Committed SVG is consumed as one string. Avoid keeping a rope of small
  // tangent and coordinate strings alive for every visited handwriting path.
  const pathOptions = segmentCache ? {...options,buffer:null,segmentCache} : !options.transform && !options.buffer
    ? {...options,buffer:renderBuffer ||= new OutlineBuffer()} : options;
  const path = new InkOutlinePath(points, factors, actualWidth, pathOptions);
  const entry = { points, pointCount: points.length, dynamics: stroke.inkDynamics, factors, factorCount: factors.length,
    key, d: path.data(), bounds: path.bounds(), segmentCache };
  outlineCache.set(stroke, entry);
  return entry;
}

function inkOutline(stroke, width = baseStrokeWidth(stroke)) {
  if (!handwritingStroke(stroke)) return "";
  return preparedOutline(stroke, width).d;
}

const NO_FACTORS = Object.freeze([]);
function strokeFactors(stroke) {
  const dynamics = stroke.inkDynamics, factors = dynamics?.factors;
  return dynamics?.version === 1 && dynamics.profile === "handwriting-v1" && ["pressure", "velocity"].includes(dynamics.source)
    && Array.isArray(factors) && factors.length === stroke.points?.length ? factors : NO_FACTORS;
}

function canonicalPath(stroke) {
  if (stroke.symbol) return (stroke.symbol.paths || []).map(points => strokePathData(points)).join(" ");
  if (stroke.primitive === "arrow" && stroke.arrow) {
    const { shaftCurve, headCurve, shaft, head } = stroke.arrow, p = point => `${point.x} ${point.y}`;
    const body = shaftCurve?.length === 4
      ? `M ${p(shaftCurve[0])} C ${p(shaftCurve[1])} ${p(shaftCurve[2])} ${p(shaftCurve[3])}` : strokePathData(shaft);
    const wings = headCurve?.length === 5
      ? `M ${p(headCurve[0])} Q ${p(headCurve[1])} ${p(headCurve[2])} Q ${p(headCurve[3])} ${p(headCurve[4])}` : strokePathData(head);
    return body + " " + wings;
  }
  return strokePathData(stroke.points, !stroke.primitive);
}

// Width includes the document modifier. Under a parent SVG scale compensate it
// BEFORE outlining; the transformed centerline matches commit, while ordinary
// pen width remains constant. Translation/rotation need no compensation.
function prepareStrokePath(stroke, width = baseStrokeWidth(stroke), options = {}) {
  if (typeof width === "object") { options = width; width = baseStrokeWidth(stroke); }
  if (!handwritingStroke(stroke)) return { d: canonicalPath(stroke), outline: false };
  return { d: preparedOutline(stroke, width, options).d, outline: true };
}

function inkPaintedBounds(stroke, width = baseStrokeWidth(stroke), options = {}) {
  const paths = stroke.symbol?.paths || (stroke.primitive === "arrow" && stroke.arrow ? [stroke.arrow.shaft, stroke.arrow.head] : [stroke.points || []]);
  if (handwritingStroke(stroke)) return { ...preparedOutline(stroke, width, options, true).bounds };
  const bounds = emptyBounds(), radius = widthValue(width) / 2;
  for (const path of paths) {
    for (const point of path) include(bounds, point, radius);
    if(path.length===1)include(bounds,{x:path[0].x+.01,y:path[0].y},radius);
  }
  if(stroke.primitive==='arrow'&&stroke.arrow)for(const curve of [stroke.arrow.shaftCurve,stroke.arrow.headCurve])
    for(const point of curve||[])include(bounds,point,radius);
  return finiteBounds(bounds);
}

module.exports = { OUTLINE_TOLERANCE, InkOutlinePath, OutlineBuffer, buildInkOutline, inkOutline, prepareStrokePath,
  inkPaintedBounds, handwritingStroke, diskSweep };
