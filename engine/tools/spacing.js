const { tr } = require("../i18n");
const { bboxOfStrokes, computeBBox, pointToBBoxDistanceSq } = require("../geometry");
const { isComment } = require("../comment-ink");
const { visualInk, StrokeSpatialIndex } = require("../stroke-selection");
const { strokeIdentityIds } = require("../stroke-identity");
const { containsStroke } = require("./geometry");
const { partNode, splitByPart, topologyOf, resolveWaveTargets } = require("./field-topology");
const { equalValue } = require('../cooperative');

const DIRECTIONS = Object.freeze({ right: ["x", 1], left: ["x", -1], down: ["y", 1], up: ["y", -1] });

// Integrate actual ink length on either side of an infinite axis-aligned line.
// move markers never connect separate symbol paths; sampling density is irrelevant.
function sideMeasure(strokes, axis, boundary) {
  // Most units are individual strokes completely clear of the divider.
  // Use the actual visual hull (including symbol/arrow paths), never a
  // serialized bbox. A stroke on the line still needs the tie rules below.
  if (strokes.length === 1) {
    const ink = visualInk(strokes[0]);
    if (ink.points.length) {
      if ((axis === 'x' ? ink.bbox.minX : ink.bbox.minY) > boundary) return 1;
      if ((axis === 'x' ? ink.bbox.maxX : ink.bbox.maxY) < boundary) return -1;
    }
  }
  let score = 0, length = 0, first = 0;
  for (const stroke of strokes) {
    const points = visualInk(stroke).points;
    if (!first && points.length) first = Math.sign(points[0][axis] - boundary);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (b.move) continue;
      const size = Math.hypot(b.x - a.x, b.y - a.y), av = a[axis] - boundary, bv = b[axis] - boundary;
      length += size;
      if (av * bv < 0) {
        const fraction = Math.abs(av) / (Math.abs(av) + Math.abs(bv));
        score += size * (fraction * Math.sign(av) + (1 - fraction) * Math.sign(bv));
      } else score += size * Math.sign(av || bv);
    }
  }
  return Math.abs(score) > Math.max(1, length) * 1e-10 ? Math.sign(score) : first;
}

class SpacingSession {
  constructor(tools, point, options = {}) {
    if (!point || ![point.x, point.y].every(Number.isFinite)) throw new Error(tr("Некорректная граница раздвигания", "Choose a valid starting point for the Split Tool."));
    this.tools = tools; this.engine = tools.engine; this.document = this.engine.document;
    this.point = { x: point.x, y: point.y }; this.before = this.document.captureHistoryState();
    this.nodes = this.document.nodes.slice(); this.wet = this.document.wetStrokes.slice();
    this.sourceNodes = this.before.nodes; this.sourceWet = this.before.wetStrokes;
    this.strokes = this.sourceWet.concat(this.sourceNodes.flatMap(node => node.strokes));
    this.visibleIds = new Set(this.strokes.filter(stroke => this.engine.strokeInteractionFilter?.(stroke) !== false).map(stroke => stroke.id));
    this.canvas = { ...this.document.canvas }; this.cache = new Map(); this.deferred = true;
    this.closed = false; this.changed = false; this.direction = null; this.transform = { dx: 0, dy: 0, scale: 1 };
    this.widthFor = options.widthFor || (stroke => this.engine.widths.width(stroke));
    this.boundsForNode = options.boundsForNode;
    this.selection = { nodeIds: [], strokeIds: [], bbox: null };
    this.originals = []; this.wetOriginals = []; this.units = this.buildUnits();
    this.sides = new Map();
  }

  buildUnits() {
    const parts = new Map();
    for (const node of this.sourceNodes) if (node.topology) parts.set(node,splitByPart(node.strokes,node.topology.parts));
    const groups = this.sourceWet.map(stroke => [stroke]).concat(this.sourceNodes.flatMap(node =>
      node.primitive || node.topology?.joins.length ? [node.strokes] : node.topology
        ? node.topology.parts.flatMap((part,i) => {
          const strokes = parts.get(node)[i];
          return part.descriptor.primitive ? [strokes] : strokes.map(stroke => [stroke]);
        }) : node.strokes.map(stroke => [stroke])));
    // Many physical strokes may share one logical origin. Keep that identity atomic.
    const parents = groups.map((_, i) => i), sizes = groups.map(group => group.length), aliases = new Map(), groupByStroke = new Map();
    const find = i => parents[i] === i ? i : (parents[i] = find(parents[i]));
    const join = (a, b) => {
      a = find(a); b = find(b); if (a === b) return;
      if (sizes[a] < sizes[b]) [a, b] = [b, a];
      parents[b] = a; sizes[a] += sizes[b];
    };
    groups.forEach((group, i) => group.forEach(stroke => groupByStroke.set(stroke.id, i)));
    groups.forEach((group, i) => { for (const id of group.flatMap(strokeIdentityIds)) {
      if (aliases.has(id)) join(i, aliases.get(id)); else aliases.set(id, i);
    } });
    // Ordinary text may split at the spacing boundary. Attached annotations
    // follow their nearest ordinary member instead of being stranded behind it.
    for (const node of this.sourceNodes) {
      if (node.topology && !node.topology.joins.length && node.strokes.some(s => s.primitive === "wave")) {
        for (const part of resolveWaveTargets(node.strokes, topologyOf(node), this.document.cellSize, this.document).parts) {
          const target = part.descriptor.waveTargetStrokeId;
          if (target) join(groupByStroke.get(part.strokeIds[0]), groupByStroke.get(target));
        }
      }
      const ordinary = node.strokes.filter(stroke => !isComment(stroke));
      if (!ordinary.length) continue;
      for (const stroke of node.strokes.filter(isComment)) {
        const x = (stroke.bbox.minX + stroke.bbox.maxX) / 2, y = (stroke.bbox.minY + stroke.bbox.maxY) / 2;
        let parent = ordinary[0], distance = Infinity;
        for (const candidate of ordinary) {
          const next = pointToBBoxDistanceSq(x, y, candidate.bbox);
          if (next < distance) { parent = candidate; distance = next; }
        }
        join(groupByStroke.get(stroke.id), groupByStroke.get(parent.id));
      }
    }
    // Spacing treats an enclosure and every contained stroke as one frozen unit,
    // in both directions. This is independent of text lines, nodes and draw order.
    const shapes = this.sourceNodes.flatMap(node => node.topology
      ? node.topology.parts.map((part,i) => partNode(node, part, parts.get(node)[i])) : [node])
      .concat(this.strokes.map(stroke => ({ primitive:stroke.primitive, ellipse:stroke.ellipse, strokes:[stroke] })))
      .filter(node => ["rectangle", "ellipse"].includes(node.primitive) && node.strokes.length);
    const index = shapes.length && new StrokeSpatialIndex(this.strokes), seen = new Set();
    for (const shape of shapes) {
      const key = shape.strokes.map(stroke => stroke.id).join("\0");
      if (seen.has(key)) continue;
      seen.add(key);
      const owner = groupByStroke.get(shape.strokes[0].id);
      for (const stroke of shape.strokes) join(owner, groupByStroke.get(stroke.id));
      for (const stroke of index.query(bboxOfStrokes(shape.strokes.map(visualInk)))) {
        if (!!shape.strokes[0].sketch !== !!stroke.sketch) continue;
        if (containsStroke(shape, visualInk(stroke))) join(owner, groupByStroke.get(stroke.id));
      }
    }
    const units = new Map(); groups.forEach((group, i) => { const root = find(i);
      if (!units.has(root)) units.set(root, []); units.get(root).push(...group);
    });
    return [...units.values()];
  }

  select(direction) {
    if (this.cache.has(direction)) return this.cache.get(direction);
    const [axis, sign] = DIRECTIONS[direction], selected = new Set();
    // Opposite directions use the same frozen ink lengths, including units
    // lying exactly on the divider (zero belongs to neither side).
    if (!this.sides.has(axis)) this.sides.set(axis, this.units.map(unit => {
      const visible = unit.length === 1 ? unit : unit.filter(stroke => this.visibleIds.has(stroke.id));
      return sideMeasure(visible.length ? visible : unit, axis, this.point[axis]);
    }));
    const sides = this.sides.get(axis);
    this.units.forEach((unit, i) => {
      if (sides[i] === sign) for (const stroke of unit) selected.add(stroke.id);
    });
    const strokes = this.strokes.filter(stroke => selected.has(stroke.id));
    const selection = { nodeIds: this.nodes.filter(node => node.strokes.some(stroke => selected.has(stroke.id))).map(node => node.id),
      strokeIds: strokes.map(stroke => stroke.id), bbox: strokes.length ? bboxOfStrokes(strokes.map(visualInk)) : null };
    let session = null;
    if (strokes.length) {
      const { TransformSession } = require("./index");
      session = new TransformSession(this.tools, [], { deferred: true, before: this.before, selection, remapSplits:true,
        sourceNodes:this.sourceNodes, sourceWet:this.sourceWet, separations:this.before.separations, reserves:this.before.contentReserves,
        highlights:this.document.highlights });
      session.label = "spacing";
    }
    // Clamp the complete moving group, including attached archived descendants.
    let bounds = selection.bbox && { ...selection.bbox };
    const extend = box => { if (!box) return; if (!bounds) bounds = { ...box };
      else { bounds.minX = Math.min(bounds.minX, box.minX); bounds.minY = Math.min(bounds.minY, box.minY);
        bounds.maxX = Math.max(bounds.maxX, box.maxX); bounds.maxY = Math.max(bounds.maxY, box.maxY); } };
    const extendStroke = stroke => { const box = visualInk(stroke).bbox, radius = this.widthFor(stroke) / 2;
      extend({ minX: box.minX - radius, minY: box.minY - radius, maxX: box.maxX + radius, maxY: box.maxY + radius }); };
    for (const stroke of strokes) extendStroke(stroke);
    for (const node of session?.originals || []) if (this.boundsForNode) extend(this.boundsForNode(node));
    const ids = new Set(strokes.flatMap(strokeIdentityIds)), reserves = new Set();
    let more = true;
    while (more) { more = false; for (const reserve of this.before.contentReserves) if (!reserves.has(reserve.id) && reserve.ownerStrokeIds.some(id => ids.has(id))) {
      reserves.add(reserve.id); more = true;
      extend(computeBBox(reserve.placement.polygon));
      for (const stroke of reserve.wetStrokes.concat(reserve.nodes.flatMap(node => node.strokes))) {
        extendStroke(stroke); strokeIdentityIds(stroke).forEach(id => ids.add(id));
      }
    } }
    // Marker area participates in paper clamping only after ordinary side and
    // membership selection have been frozen above.
    if (session?.highlightFragmentIds.size) {
      const {fragmentPolygons,polygonsBounds} = require("../highlight-geometry");
      for (const mark of session.highlightOriginals) for (const fragment of mark.fragments) if (session.highlightFragmentIds.has(fragment.id))
        extend(polygonsBounds(fragmentPolygons(mark,fragment)));
    }
    const result = { session, selection, bounds }; this.cache.set(direction, result); return result;
  }

  update({ direction, distance = 0 } = {}) {
    if (this.closed || !DIRECTIONS[direction] || !Number.isFinite(distance) || distance < 0) return false;
    const next = this.select(direction), [axis, sign] = DIRECTIONS[direction];
    let amount = distance;
    if (this.canvas.mode === "a4-grid" && next.bounds) {
      const box = next.bounds, width = this.canvas.widthPx;
      const limit = axis === "x" ? sign < 0 ? box.minX : width - box.maxX : sign < 0 ? box.minY : Infinity;
      amount = Math.min(amount, Math.max(0, limit));
    }
    if (!next.selection.strokeIds.length) amount = 0;
    this.direction = direction; this.selection = next.selection; this.current = next.session;
    this.originals = this.current?.originals || []; this.wetOriginals = this.current?.wetOriginals || [];
    this.draftNodes = this.current?.draftNodes; this.previewKey = next;
    this.highlightOriginals = this.current?.highlightOriginals || this.document.highlights;
    this.highlightFragmentIds = this.current?.highlightFragmentIds || new Set();
    this.transform = { scale: 1, dx: axis === "x" ? sign * amount : 0, dy: axis === "y" ? sign * amount : 0 };
    this.changed = amount > 1e-8; this.current?.update(this.transform); return true;
  }

  commit() {
    if (this.closed) return false;
    this.closed = true;
    if (!this.changed || !this.current) return false;
    // A stale gesture must never overwrite a concurrent document edit.
    if (this.engine.document !== this.document || this.document.nodes.length !== this.nodes.length ||
      this.document.nodes.some((node, i) => node !== this.nodes[i]) || this.document.wetStrokes.length !== this.wet.length ||
      this.document.wetStrokes.some((stroke, i) => stroke !== this.wet[i]) ||
      !equalValue(this.document.captureHistoryState(), this.before) ||
      !equalValue(this.document.canvas, this.canvas)) return false;
    try { return this.current.commit(); } catch (error) { this.current.cancel(); throw error; }
  }

  cancel() { if (this.closed) return; this.closed = true; for (const entry of this.cache.values()) entry.session?.cancel(); }
}

module.exports = { SpacingSession, sideMeasure, DIRECTIONS };
