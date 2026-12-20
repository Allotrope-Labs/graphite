const { tr } = require("./i18n");
const { createId, isValidBBox, computeBBox } = require("./geometry");
const { strokeIdentityIds, resolvesStroke } = require("./stroke-identity");
const { rectanglePolygon, contains, clipSegment, bounds, transformPolygon } = require("./flashcard-geometry");
const { visualInk } = require("./stroke-selection");
const { transformStroke, refreshNode } = require("./tools/geometry");
const { retainedStrokes } = require("./retained-content");

const copy = value => structuredClone(value);
const ids = value => [...new Set((Array.isArray(value) ? value : []).filter(id => typeof id === "string" && id))];
const corners = box => [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY },
  { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }];

function normalizeReserves(raw) {
  const invalid = () => { throw new Error(tr("Повреждён резерв Graphite: исходный файл не изменён", "The saved content in this drawing is damaged. The original file is intact.")); };
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) invalid();
  const seen = new Set();
  return raw.map(value => {
    if (!value || typeof value.id !== "string" || !value.id || seen.has(value.id) ||
      !Array.isArray(value.wetStrokes) || !Array.isArray(value.nodes)) invalid();
    const validStroke = stroke => stroke && typeof stroke.id === "string" && stroke.id && Array.isArray(stroke.points) && stroke.points.length &&
      stroke.points.every(point => point && Number.isFinite(point.x) && Number.isFinite(point.y)) &&
      (!stroke.primitiveSources || Array.isArray(stroke.primitiveSources) && stroke.primitiveSources.every(validStroke)) &&
      (!stroke.symbol?.originalStrokes || Array.isArray(stroke.symbol.originalStrokes) && stroke.symbol.originalStrokes.every(validStroke));
    const wetStrokes = Array.isArray(value.wetStrokes) ? value.wetStrokes : [];
    const nodes = Array.isArray(value.nodes) ? value.nodes : [];
    if (!wetStrokes.every(validStroke) || !nodes.every(node => node && typeof node.id === "string" && node.id &&
      Array.isArray(node.strokes) && node.strokes.length && node.strokes.every(validStroke))) invalid();
    if (!wetStrokes.length && !nodes.length) invalid();
    const polygon = value.placement?.polygon;
    if (!Array.isArray(polygon) || polygon.length !== 4 || polygon.some(p => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) invalid();
    seen.add(value.id);
    // Archive payloads are already normalized document objects. Keep the full
    // descriptors rather than reconstructing them with lossy active mutators.
    const normalizeStroke = raw => {
      const stroke = copy(raw), {normalizeInk,normalizeInkDynamics} = require("./ink-style");
      const ink = normalizeInk(stroke.ink), dynamics = normalizeInkDynamics(stroke.inkDynamics,stroke.points.length);
      if (ink) stroke.ink = ink; else delete stroke.ink;
      if (dynamics) stroke.inkDynamics = dynamics; else delete stroke.inkDynamics;
      if (!isValidBBox(stroke.bbox)) stroke.bbox = computeBBox(stroke.points); return stroke;
    };
    return { id: value.id, ownerStrokeIds: ids(value.ownerStrokeIds), createdAt: Number.isFinite(value.createdAt) ? value.createdAt : 0,
      placement: { polygon: polygon.map(({ x, y }) => ({ x, y })) }, wetStrokes: wetStrokes.map(normalizeStroke), nodes: nodes.map(raw => {
        const node = copy(raw); node.strokes = node.strokes.map(normalizeStroke);
        if (!isValidBBox(node.bbox)) node.bbox = computeBBox(node.strokes.flatMap(stroke => stroke.points)); return node;
      }) };
  });
}

function geometryState(points, polygon, radius = 0) {
  if (!points.length) return { inside: false, touches: false };
  const inside = points.every(point => contains(point, polygon, radius));
  const touches = inside || points.some((point, index) => {
    const next = points[index + 1];
    return !!clipSegment(point, next && !next.move ? next : point, polygon, -radius);
  });
  return { inside, touches };
}

function nodeGeometry(node, polygon, engine, textBounds) {
  const states = (node.strokes || []).map(stroke => geometryState(visualInk(stroke).points, polygon, engine.widths.width(stroke) / 2));
  for (const join of node.topology?.joins || []) states.push(geometryState([join.a, join.b], polygon, 1));
  const descriptors = [node, ...(node.topology?.parts || []).map(part => part.descriptor)];
  for (const descriptor of descriptors) {
    if (descriptor?.renderMode !== "text" || !descriptor.recognizedText) continue;
    const boxes = textBounds?.(descriptor) || (descriptor.lines?.length ? descriptor.lines : [{ bbox: descriptor.bbox, baseline: descriptor.baseline }]).map((line, i) => {
      const box = line.bbox || descriptor.bbox, size = Math.max(10, Math.min(120, Math.max(12, box.maxY - box.minY) * .74));
      const baseline = Number.isFinite(line.baseline) ? line.baseline : box.maxY - size * .18;
      return { minX: box.minX, minY: baseline - size, maxX: Math.max(box.maxX, box.minX + (descriptor.recognizedText.split(/\r?\n/)[i] || "").length * size), maxY: baseline + size * .3 };
    });
    for (const box of boxes.filter(isValidBBox)) states.push(geometryState(corners(box).concat(corners(box)[0]), polygon));
  }
  return { inside: states.length > 0 && states.every(state => state.inside), touches: states.some(state => state.touches) };
}

function transformNode(original, transform) {
  const p = point => transformPolygon([point], transform)[0];
  const node = { ...original, strokes: original.strokes.map(stroke => transformStroke(stroke, transform)) };
  refreshNode(node);
  if (Number.isFinite(original.baseline)) node.baseline = p({ x: 0, y: original.baseline }).y;
  if (original.lines) node.lines = original.lines.map(line => ({ ...line,
    bbox: bounds(transformPolygon(corners(line.bbox), transform)), baseline: p({ x: 0, y: line.baseline }).y }));
  if (original.topology) node.topology = { ...original.topology,
    joins: original.topology.joins.map(join => ({ ...join, a: p(join.a), b: p(join.b) })),
    parts: original.topology.parts.map(part => {
      const strokes = original.strokes.filter(stroke => part.strokeIds.includes(stroke.id));
      const { strokes: ignored, ...descriptor } = transformNode({ ...part.descriptor, strokes }, transform);
      return { ...part, descriptor };
    }) };
  return node;
}

class ContentReserves {
  constructor(engine) { this.engine = engine; }
  get all() { return this.engine.document.contentReserves; }
  get(id) { return this.all.find(reserve => reserve.id === id) || null; }
  forStroke(stroke) { return this.all.filter(reserve => resolvesStroke(stroke, new Set(reserve.ownerStrokeIds))); }
  count(reserve) { return reserve.wetStrokes.length + reserve.nodes.length; }
  analyze(strokeId, { textBounds } = {}) {
    const document = this.engine.document, owner = document.getContentStrokes().find(stroke => stroke.id === strokeId), polygon = rectanglePolygon(owner);
    if (!polygon) return null;
    const ownerIds = new Set(strokeIdentityIds(owner));
    const objects = document.wetStrokes.map(stroke => ({ kind: "wet", value: stroke, strokes: [stroke],
      state: geometryState(visualInk(stroke).points, polygon, this.engine.widths.width(stroke) / 2) }))
      .concat(document.nodes.map(node => ({ kind: "node", value: node, strokes: node.strokes, state: nodeGeometry(node, polygon, this.engine, textBounds) })));
    // Shared logical identities are indivisible. References to other nodes are
    // not ownership and must never pull external geometry into a reserve.
    const byAlias = new Map(), parent = objects.map((_, index) => index);
    const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
    objects.forEach((object, i) => { for (const alias of object.strokes.flatMap(strokeIdentityIds)) {
      if (byAlias.has(alias)) parent[find(i)] = find(byAlias.get(alias)); else byAlias.set(alias, i);
    } });
    const groups = new Map(); objects.forEach((object, i) => { const root = find(i); if (!groups.has(root)) groups.set(root, []); groups.get(root).push(object); });
    const selected = [], crossing = [];
    for (const group of groups.values()) {
      if (group.some(object => object.strokes.some(stroke => resolvesStroke(stroke, ownerIds)))) continue;
      if (group.every(object => object.state.inside)) selected.push(...group);
      else if (group.some(object => object.state.touches)) crossing.push(...group);
    }
    const references = [document, owner.points, document.strokeWidthModifiers, ...objects.flatMap(object =>
      [object.value, object.value.topology, object.value.lines, object.value.recognizedText, ...object.strokes.flatMap(stroke => [stroke, stroke.points, stroke.symbol, stroke.arrow])])];
    return { ownerId: owner.id, ownerStrokeIds: strokeIdentityIds(owner), polygon, selected, crossing, references,
      wetStrokes: selected.filter(object => object.kind === "wet").map(object => object.value),
      nodes: selected.filter(object => object.kind === "node").map(object => object.value), count: selected.length, crossingCount: crossing.length, textBounds,
      fingerprint: JSON.stringify([polygon, document.strokeWidthModifiers, objects.map(object => [object.kind, object.value, object.state])]) };
  }
  valid(analysis) {
    const next = analysis && this.analyze(analysis.ownerId, { textBounds: analysis.textBounds });
    return !!next && next.fingerprint === analysis.fingerprint && next.references.length === analysis.references.length && next.references.every((value, i) => value === analysis.references[i]);
  }
  archive(analysis) {
    if (!this.valid(analysis)) return false;
    if (!analysis.count) return null;
    const document = this.engine.document, wet = new Set(analysis.wetStrokes), nodes = new Set(analysis.nodes);
    const reserve = { id: createId("content-reserve"), ownerStrokeIds: [...analysis.ownerStrokeIds], createdAt: Date.now(),
      placement: { polygon: copy(analysis.polygon) }, wetStrokes: analysis.wetStrokes.slice(), nodes: analysis.nodes.slice() };
    document.wetStrokes = document.wetStrokes.filter(stroke => !wet.has(stroke));
    document.nodes = document.nodes.filter(node => !nodes.has(node));
    document.contentReserves = [...this.all, reserve];
    this.engine.highlights.reconcile();
    document.rebuildIndexesAndGrid();
    return reserve;
  }
  record(label, before) {
    this.engine.recentGestureStrokes = []; this.engine.symbolSuggestions = [];
    this.engine.primitiveCache = new WeakMap(); this.engine.pipeline = this.engine.createPipeline();
    this.engine.history.record({ label, before, after: this.engine.document.captureHistoryState() });
  }
  preview(id, { mode = "replace", gap = 16 } = {}) {
    const reserve = this.get(id); if (!reserve) return null;
    const box = bounds(reserve.placement.polygon), transform = mode === "beside" ? { dx: box.maxX - box.minX + gap, dy: 0 } : { dx: 0, dy: 0 };
    const wetStrokes = reserve.wetStrokes.map(stroke => transformStroke(stroke, transform));
    const nodes = reserve.nodes.map(node => transformNode(node, transform));
    const strokes = wetStrokes.concat(nodes.flatMap(node => node.strokes));
    const { overlaps } = require("./flashcard-geometry");
    const collisions = this.engine.getContentStrokes().filter(stroke => !resolvesStroke(stroke, new Set(reserve.ownerStrokeIds)) &&
      strokes.some(item => overlaps(visualInk(stroke).bbox, visualInk(item).bbox)));
    const highlights = this.engine.highlights.all.map(mark => ({mark,fragments:mark.fragments.filter(fragment =>
      fragment.placement.kind === "reserve" && fragment.placement.reserveId === reserve.id)})).filter(item => item.fragments.length);
    return { reserve, mode, transform, wetStrokes, nodes, highlights, collisions, polygon: transformPolygon(reserve.placement.polygon, transform) };
  }
  restore(id, options = {}) {
    const preview = this.preview(id, options); if (!preview) return false;
    const document = this.engine.document, reserve = preview.reserve;
    const others = retainedStrokes(document).filter(stroke => !reserve.wetStrokes.includes(stroke) && !reserve.nodes.some(node => node.strokes.includes(stroke)));
    const available = new Set(others.flatMap(strokeIdentityIds));
    if (reserve.wetStrokes.concat(reserve.nodes.flatMap(node => node.strokes)).some(stroke => strokeIdentityIds(stroke).some(id => available.has(id)))) return false;
    const nodeIds = new Set(document.nodes.concat(this.all.filter(item => item !== reserve).flatMap(item => item.nodes)).map(node => node.id));
    if (reserve.nodes.some(node => nodeIds.has(node.id))) return false;
    const before = document.captureHistoryState();
    if (preview.mode === "replace") document.markdownEmbeds = document.markdownEmbeds.filter(embed => !embed.ownerStrokeIds.some(id => reserve.ownerStrokeIds.includes(id)));
    // Descendant packages stay separate; move only those owned by restored ink.
    this.transformOwned(reserve.wetStrokes.concat(reserve.nodes.flatMap(node => node.strokes)).flatMap(strokeIdentityIds), preview.transform);
    document.wetStrokes = document.wetStrokes.concat(preview.wetStrokes);
    document.nodes = document.nodes.concat(preview.nodes);
    document.contentReserves = this.all.filter(item => item.id !== id);
    this.engine.highlights.reconcile();
    document.rebuildIndexesAndGrid(); this.record("content-reserve-restore", before); return true;
  }
  delete(id) {
    const reserve = this.get(id); if (!reserve) return false;
    const document = this.engine.document, before = document.captureHistoryState();
    document.contentReserves = this.all.filter(reserve => reserve.id !== id);
    this.engine.highlights.reconcile();
    const retained = require("./retained-content").retainedNodes(document), remaining = new Set(retained.map(node => node.id));
    const removed = new Set(reserve.nodes.filter(node => !remaining.has(node.id)).map(node => node.id));
    require("./retained-content").editNodeReferences(retained, node => {
      for (const key of ["targetNodeId", "fromNodeId", "toNodeId"]) if (removed.has(node[key])) {
        node[key] = null; if (key === "targetNodeId") node.targetLineId = null;
      }
      for (const key of ["groupedNodeIds", "enclosedNodeIds"]) if (Array.isArray(node[key])) node[key] = node[key].filter(id => !removed.has(id));
    });
    require("./stroke-links").pruneStrokeLinks(document);
    this.record("content-reserve-delete", before); return true;
  }
  transformOwned(selectedIds, transform, source = this.all, {highlights = true} = {}) {
    const selected = new Set(selectedIds), moved = new Set();
    let changed = true;
    while (changed) { changed = false; for (const reserve of source) if (!moved.has(reserve.id) && reserve.ownerStrokeIds.some(id => selected.has(id))) {
      moved.add(reserve.id); for (const stroke of reserve.wetStrokes.concat(reserve.nodes.flatMap(node => node.strokes))) for (const id of strokeIdentityIds(stroke)) selected.add(id);
      changed = true;
    } }
    this.engine.document.contentReserves = source.map(reserve => moved.has(reserve.id) ? { ...reserve,
      placement: { polygon: transformPolygon(reserve.placement.polygon, transform) },
      wetStrokes: reserve.wetStrokes.map(stroke => transformStroke(stroke, transform)), nodes: reserve.nodes.map(node => transformNode(node, transform)) } : reserve);
    if (highlights) this.engine.highlights.transformOwned(selectedIds,transform);
    return moved;
  }
}
module.exports = { ContentReserves, normalizeReserves, transformNode };
