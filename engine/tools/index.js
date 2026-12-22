const { tr } = require("../i18n");
const { createId, computeBBox } = require("../geometry");
const { summarizeCluster } = require("../clustering");
const { topologyOf, partIds, remapNodeReferences, partNode, splitByPart, resolveWaveTargets } = require("./field-topology");
const { pathsCross, strokeSide, sideOfPath, gestureCrossesField, transformStroke, refreshNode, distanceToPath } = require("./geometry");
const { FieldResolver } = require("./field-resolver");
const { legacyArrowTarget } = require("../arrow-fields");

function descriptorFor(node, strokes, split = false) {
  const { topology, vdb, ...descriptor } = node;
  const result = { ...descriptor, strokes };
  if (split) for (const key of ["recognizedText", "recognition", "renderMode", "lines", "baseline"]) delete result[key];
  if (split && result.kind === "text") Object.assign(result, summarizeCluster(strokes));
  refreshNode(result);
  return result;
}

function nodeFromParts(source, parts, joins, id) {
  const ids = new Set(parts.flatMap(part => part.strokeIds)), strokes = source.strokes.filter(stroke => ids.has(stroke.id));
  const base = parts.length === 1 ? partNode(source, parts[0], strokes) : { kind: "drawing", strokes, createdAt: source.createdAt };
  const node = descriptorFor(base, strokes);
  node.id = id;
  node.autoMergeLocked = true;
  node.topology = { parts, joins };
  return node;
}

function components(parts, joins) {
  const remaining = new Set(parts.map(part => part.id)), result = [];
  while (remaining.size) {
    const queue = [remaining.values().next().value], group = new Set(queue);
    remaining.delete(queue[0]);
    for (let i = 0; i < queue.length; i++) for (const join of joins) {
      const other = join.fromPartId === queue[i] ? join.toPartId : join.toPartId === queue[i] ? join.fromPartId : null;
      if (other && remaining.delete(other)) { group.add(other); queue.push(other); }
    }
    result.push(group);
  }
  return result;
}

// These edges participate only in connectivity. They must not create VDB cells,
// draw a tether or count as extra paperclips removed by the scissors gesture.
function attachmentEdges(node, topology, parts, cellSize) {
  const attached = parts.filter(({ descriptor: d }) => d.waveTargetStrokeId || d.arrowAttachmentResolved && d.arrowTargetStrokeId !== null);
  if (!attached.length) return [];
  const owner = new Map(), edges = [];
  for (const part of parts) for (const id of part.strokeIds) owner.set(id, part.id);
  let originalGroups;
  for (const part of attached) {
    const descriptor = part.descriptor;
    if (descriptor.arrowAttachmentResolved && descriptor.arrowTargetStrokeId === undefined) {
      originalGroups ||= components(topology.parts, topology.joins);
      const connected = originalGroups.find(ids => ids.has(part.id));
      const excluded = new Set(topology.parts.filter(p => connected.has(p.id)).flatMap(p => p.strokeIds));
      const arrow = node.strokes.find(stroke => stroke.id === part.strokeIds[0]);
      descriptor.arrowTargetStrokeId = legacyArrowTarget(arrow, node.strokes, excluded, cellSize);
    }
    const target = owner.get(descriptor.waveTargetStrokeId || descriptor.arrowTargetStrokeId);
    if (target && target !== part.id) edges.push({ fromPartId: part.id, toPartId: target });
  }
  return edges;
}

function retainCompatibleJoins(parts, joins, separations) {
  const groups = new Map(parts.map(part => [part.id, new Set([part.id])])), retained = [];
  for (const join of joins) {
    const a = groups.get(join.fromPartId), b = groups.get(join.toPartId);
    const conflict = a !== b && separations.some(item =>
      item.leftPartIds.some(id => a.has(id)) && item.rightPartIds.some(id => b.has(id)) ||
      item.rightPartIds.some(id => a.has(id)) && item.leftPartIds.some(id => b.has(id)));
    if (conflict) continue;
    if (a !== b) {
      const combined = new Set([...a, ...b]);
      for (const id of combined) groups.set(id, combined);
    }
    retained.push(join);
  }
  return retained;
}

class TransformSession {
  constructor(tools, nodeIds, options = {}) {
    this.tools = tools;
    this.engine = tools.engine;
    this.document = this.engine.document; this.history = this.engine.history;
    this.historyIndex = this.history.index; this.historyHead = this.history.entries.at(-1);
    this.selection = options.selection || tools.resolver.selection(nodeIds);
    if (!this.selection.strokeIds.length) throw new Error(tr("Нет штрихов для трансформации", "There are no strokes to transform."));
    // UI gestures stage their frozen membership and transform parameters. The
    // default programmatic session still applies each update synchronously.
    this.deferred = options.deferred === true;
    this.remapSplits = options.remapSplits === true; this.splitNodeIds = new Map();
    const ids = new Set(this.selection.strokeIds), document = this.engine.document, sourceNodes = options.sourceNodes || document.nodes, next = [];
    const affected = new Set(sourceNodes.filter(node=>node.strokes.some(stroke=>ids.has(stroke.id))));
    const whole = [...affected].every(node=>node.strokes.every(stroke=>ids.has(stroke.id)));
    if (whole && !options.before && !options.sourceNodes && !options.sourceWet && !options.remapSplits &&
      !document.wetStrokes.some(stroke=>ids.has(stroke.id)) && document.canUpdateFields([...affected])) {
      this.fields = new Set([...affected].map(node=>node.id));
    }
    this.before = options.before || document.captureHistoryState({fields:this.fields});
    if (!whole) for (const node of sourceNodes) {
      if (!affected.has(node)) { next.push(node); continue; }
      const moving = node.strokes.filter(stroke => ids.has(stroke.id));
      if (!moving.length || moving.length === node.strokes.length) { next.push(node); continue; }
      const stationary = node.strokes.filter(stroke => !ids.has(stroke.id));
      const left = descriptorFor(node, stationary, true), right = descriptorFor(node, moving, true);
      const topology = topologyOf(node), remapping = new Map();
      const stationaryParts = [], movingParts = [];
      for (const part of topology.parts) {
        const groups = [part.strokeIds.filter(id => !ids.has(id)), part.strokeIds.filter(id => ids.has(id))];
        const children = groups.map(strokeIds => {
          if (!strokeIds.length) return null;
          const members=new Set(strokeIds);
          const strokes = node.strokes.filter(stroke => members.has(stroke.id));
          const descriptor = descriptorFor(partNode(node, part, strokes), strokes, true);
          delete descriptor.strokes;
          return { id: groups.every(group => group.length) ? createId("part") : part.id, strokeIds, descriptor };
        });
        if (children[0]) stationaryParts.push(children[0]);
        if (children[1]) movingParts.push(children[1]);
        remapping.set(part.id, children.filter(Boolean).map(part => part.id));
      }
      left.autoMergeLocked = right.autoMergeLocked = true;
      left.topology = { parts: stationaryParts, joins: [] };
      right.id = createId("node");
      this.splitNodeIds.set(node.id, [left.id, right.id]);
      right.topology = { parts: movingParts, joins: [] };
      this.nextSeparations = (this.nextSeparations || options.separations || document.separations).map(item => ({ ...item,
        leftPartIds: item.leftPartIds.flatMap(id => remapping.get(id) || [id]),
        rightPartIds: item.rightPartIds.flatMap(id => remapping.get(id) || [id])
      })).concat({ id: createId("separation"), leftPartIds: stationaryParts.map(part => part.id), rightPartIds: movingParts.map(part => part.id) });
      next.push(left, right);
    }
    this.partitioned = !whole && next.length !== sourceNodes.length;
    if (this.deferred) this.draftNodes = whole ? sourceNodes.slice() : next;
    else if (this.partitioned) {
      document.nodes = next;
      document.separations = this.nextSeparations;
      document.rebuildIndexesAndGrid();
    }
    // The draft only reads originals. transformStroke builds replacement
    // geometry and refreshNode replaces line and topology descriptors.
    const moving = whole ? [...affected] : next.filter(node => node.strokes.some(stroke => ids.has(stroke.id)));
    this.originals = moving.map(node=>document.copyHistoryNode(node));
    this.wetOriginals = (options.sourceWet || document.wetStrokes).filter(stroke => ids.has(stroke.id))
      .map(stroke=>document.copyHistoryStroke(stroke));
    this.stationaryEllipseIds = [];
    const collect = stroke => {
      if (stroke.primitive === 'ellipse' && stroke.ellipse && !ids.has(stroke.id)) this.stationaryEllipseIds.push(stroke.id);
    };
    for (const node of sourceNodes) node.strokes.forEach(collect);
    (options.sourceWet || document.wetStrokes).forEach(collect);
    this.reserveOriginals = (options.reserves || document.contentReserves).slice();
    this.highlightOriginals = options.highlights || document.highlights;
    this.highlightFragmentIds = this.engine.highlights.fragmentIdsForStrokes(
      this.originals.flatMap(node => node.strokes).concat(this.wetOriginals).flatMap(require("../stroke-identity").strokeIdentityIds),
      {source:this.highlightOriginals,reserves:this.reserveOriginals});
    this.nodeIds = this.originals.map(node => node.id);
    this.changed = false;
    this.closed = false;
    this.applied = false;
  }

  update(transform = {}) {
    if (this.closed) return false;
    const scale = transform.scale ?? 1, dx = transform.dx ?? 0, dy = transform.dy ?? 0;
    const origin = transform.origin || { x: 0, y: 0 };
    if (![scale, dx, dy, origin.x, origin.y].every(Number.isFinite) || scale < 0.01 || scale > 100) return false;
    this.transform = { scale, dx, dy, origin:{ x:origin.x, y:origin.y } };
    this.changed = Math.abs(scale - 1) > 1e-8 || Math.abs(dx) > 1e-8 || Math.abs(dy) > 1e-8;
    if (this.deferred) return true;
    this.applyTransform();
    return true;
  }

  applyTransform() {
    const { scale, dx, dy, origin } = this.transform;
    const p = point => ({ x: origin.x + (point.x - origin.x) * scale + dx, y: origin.y + (point.y - origin.y) * scale + dy });
    const moveInk = stroke => {
      const result = transformStroke(stroke, this.transform);
      // A stationary enclosure must not follow a manual move. Remember the
      // particular enclosures, so a newly drawn loop can still enclose this ink.
      if (this.stationaryEllipseIds.length) result.ellipseExclusions = [...new Set(
        (stroke.ellipseExclusions || []).concat(this.stationaryEllipseIds))];
      return result;
    };
    const replacements = new Map(this.originals.map(original => {
      // Originals are detached once at gesture start; transformed members are
      // replaced below, so cloning every source pen sample again is redundant.
      const node = { ...original };
      node.strokes = original.strokes.map(moveInk);
      node.autoMergeLocked = true;
      if (Number.isFinite(original.length)) node.length = original.length * scale;
      refreshNode(node);
      if (Number.isFinite(original.baseline)) node.baseline = p({ x: 0, y: original.baseline }).y;
      if (original.lines) node.lines = node.lines.map((line, index) => ({ ...line,
        baseline: p({ x: 0, y: original.lines[index].baseline }).y }));
      if (node.topology) {
        node.topology = { ...node.topology };
        node.topology.joins = node.topology.joins.map(join => ({ ...join, a: p(join.a), b: p(join.b) }));
        const groups=splitByPart(node.strokes,node.topology.parts);
        node.topology.parts = node.topology.parts.map((part,i) => {
          const strokes = groups[i];
          const descriptor = descriptorFor({ ...part.descriptor, strokes }, strokes);
          if (Number.isFinite(part.descriptor.length)) descriptor.length = part.descriptor.length * scale;
          if (Number.isFinite(part.descriptor.baseline)) descriptor.baseline = p({ x: 0, y: part.descriptor.baseline }).y;
          if (descriptor.lines) descriptor.lines = descriptor.lines.map((line, index) => ({ ...line,
            baseline: p({ x: 0, y: part.descriptor.lines[index].baseline }).y }));
          delete descriptor.strokes;
          return { ...part, descriptor };
        });
      }
      return [node.id, node];
    }));
    this.applied = true;
    const liveNodes = this.engine.document.nodeIndex;
    this.engine.document.nodes = (this.draftNodes || this.engine.document.nodes).map(node => replacements.get(node.id) ||
      (this.remapSplits && !this.splitNodeIds.has(node.id) ? liveNodes.get(node.id) : null) || node);
    if (this.wetOriginals.length) {
      const wet = new Map(this.wetOriginals.map(stroke => [stroke.id, moveInk(stroke)]));
      this.engine.document.wetStrokes = this.engine.document.wetStrokes.map(stroke => wet.get(stroke.id) || stroke);
    }
    this.engine.reserves.transformOwned(this.originals.flatMap(node => node.strokes).concat(this.wetOriginals).flatMap(require("../stroke-identity").strokeIdentityIds), this.transform, this.reserveOriginals, {highlights:false});
    if (this.highlightFragmentIds.size) {
      this.engine.document.highlights = require("../highlights").transformHighlights(this.highlightOriginals,this.highlightFragmentIds,this.transform);
      this.engine.document.highlightRevision++;
    }
    if (this.nextSeparations) this.engine.document.separations = this.nextSeparations;
    if (this.remapSplits && this.splitNodeIds.size) require("./field-topology").remapSplitReferences(this.engine.document, this.splitNodeIds);
    if (this.fields) this.document.updateFields(this.nodeIds.map(id=>liveNodes.get(id)),[...replacements.values()]);
    else this.engine.document.rebuildIndexesAndGrid();
    return true;
  }

  commit() {
    if (this.closed) return false;
    if (this.deferred && (this.engine.document !== this.document || this.engine.document.highlights !== this.highlightOriginals ||
      this.engine.history !== this.history || this.history.index !== this.historyIndex || this.history.entries.at(-1) !== this.historyHead)) {
      this.closed = true; return false;
    }
    if (!this.changed) {
      if (this.applied || !this.deferred && this.partitioned) this.engine.document.restoreState(this.before);
      this.closed = true; return false;
    }
    if (this.deferred) this.applyTransform();
    this.tools.record(this.label || "transform", this.before, this.fields);
    this.closed = true;
    return true;
  }

  cancel() {
    if (this.closed) return;
    this.closed = true;
    if (this.applied || !this.deferred && this.partitioned) this.engine.document.restoreState(this.before);
  }
}

class FieldTools {
  constructor(engine) { this.engine = engine; this.resolver = new FieldResolver(engine); }

  record(label, before, fields = null) {
    this.engine.recentGestureStrokes = [];
    this.engine.primitiveCache = new WeakMap();
    this.engine.pipeline = this.engine.createPipeline();
    // Manual field edits have no deferred enclosure pass. Redo must not fit
    // stationary ellipses elsewhere on a previously loaded page.
    this.engine.history.record({ label, before, after: this.engine.document.captureHistoryState({fields}), exactGeometry:true });
  }

  beginTransform(nodeIds, options) { return new TransformSession(this, Array.isArray(nodeIds) ? nodeIds : [nodeIds], options); }

  // Typed candidates extend the existing tap cycle without inventing VDB nodes
  // for highlights. Legacy field-only callers keep resolver.at/beginTransform.
  candidatesAt(point,radius = 0) {
    return this.resolver.at(point,radius).map(node => ({kind:"field",id:node.id}))
      .concat(this.engine.highlights.at(point,radius,{transformableOnly:true}));
  }

  beginTargetTransform(target,options) {
    return target?.kind === "highlight" ? this.engine.highlights.beginTransform(target.id,options)
      : this.beginTransform(target?.id || target,options);
  }

  beginSpacing(point, options) { return new (require("./spacing").SpacingSession)(this, point, options); }

  transformFields(nodeIds, transform) {
    const session = this.beginTransform(nodeIds);
    try { if (!session.update(transform)) { session.cancel(); return false; } return session.commit(); }
    catch (error) { session.cancel(); throw error; }
  }

  // Intentionally internal/programmatic: there is no command or menu item.
  unlockFieldMerge(nodeId) {
    const node = this.engine.document.getNode(nodeId);
    if (!node?.autoMergeLocked) return false;
    const before = this.engine.document.captureHistoryState();
    delete node.autoMergeLocked;
    const ids = partIds(node);
    this.engine.document.separations = this.engine.document.separations.map(item => ({ ...item,
      leftPartIds: item.leftPartIds.filter(id => !ids.has(id)), rightPartIds: item.rightPartIds.filter(id => !ids.has(id))
    })).filter(item => item.leftPartIds.length && item.rightPartIds.length);
    this.record("unlock-field-merge", before);
    return true;
  }

  mergeFields(nodeIds, options = {}) {
    const document = this.engine.document;
    const ids = new Set(nodeIds), nodes = document.nodes.filter(node => ids.has(node.id));
    if (nodes.length < 2) return null;
    const remapped = new Map(nodes.slice(1).map(node=>[node.id,nodes[0].id]));
    const dependents = document._content?.valid(document) ? document.content.dependents(remapped.keys()) :
      require('../content-index').ContentIndex.dependents(document.nodes,remapped.keys());
    const fields = document.canUpdateFields(nodes) ? new Set([...nodes,...dependents].map(node=>node.id)) : null;
    const before = document.captureHistoryState({fields});
    const topologies = nodes.map(node => resolveWaveTargets(node.strokes, topologyOf(node), document.cellSize, document));
    const topology = { parts: topologies.flatMap(item => item.parts), joins: topologies.flatMap(item => item.joins) };
    // nearest() measures center to center, one cell more than the empty gap.
    const threshold = Number.isFinite(options.bridgeMaxGapCells) ? Math.max(0, options.bridgeMaxGapCells) : 6;
    for (let i = 1; i < nodes.length; i++) {
      const nearest = this.resolver.nearest(nodes[i - 1], nodes[i]);
      const partAt = (node, parts, p) => {
        if(parts.length===1)return parts[0].id;
        const groups=splitByPart(node.strokes,parts);
        let best=parts[0],distance=Infinity;
        for(const [i,part] of parts.entries())for(const stroke of groups[i]){
          const next=distanceToPath(p,stroke.points);
          if(next<distance){best=part;distance=next;}
          if(!distance)return best.id;
        }
        return best.id;
      };
      topology.joins.push({ id: createId("join"), kind: nearest.distance <= (threshold + 1) * document.cellSize ? "bridge" : "tether",
        fromPartId: partAt(nodes[i - 1], topologies[i - 1].parts, nearest.a),
        toPartId: partAt(nodes[i], topologies[i].parts, nearest.b), a: nearest.a, b: nearest.b });
    }
    const strokes = nodes.flatMap(node => node.strokes), source = { strokes, createdAt: Math.min(...nodes.map(node => node.createdAt)) };
    const merged = nodeFromParts(source, topology.parts, topology.joins, nodes[0].id);
    // Only remove the explicitly overridden constraints; unrelated sides survive.
    const selectedParts = new Set(topology.parts.map(part => part.id));
    document.separations = document.separations.flatMap(item => {
      const leftInside = item.leftPartIds.filter(id => selectedParts.has(id)), rightInside = item.rightPartIds.filter(id => selectedParts.has(id));
      if (!leftInside.length || !rightInside.length) return [item];
      const leftOutside = item.leftPartIds.filter(id => !selectedParts.has(id)), rightOutside = item.rightPartIds.filter(id => !selectedParts.has(id));
      return [leftOutside.length && { ...item, leftPartIds: leftOutside },
        rightOutside.length && { ...item, id: createId("separation"), leftPartIds: leftInside, rightPartIds: rightOutside }].filter(Boolean);
    });
    document.nodes = document.nodes.flatMap(node => node.id === merged.id ? [merged] : ids.has(node.id) ? [] : [node]);
    remapNodeReferences([merged,...[...dependents].filter(node=>!ids.has(node.id)),
      ...document.contentReserves.flatMap(reserve=>reserve.nodes)],remapped);
    document.updateFields(nodes,[merged],{paperclip:true});
    this.record("paperclip", before, fields);
    if(fields && options.change)Object.assign(options.change,{previous:nodes,next:new Set([merged])});
    return merged;
  }

  separateFields(points, options = {}) {
    const path = (Array.isArray(points) ? points : []).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (path.length < 2 || path.every(p => Math.hypot(p.x - path[0].x, p.y - path[0].y) < 1)) return null;
    const document = this.engine.document, next = [], splits = [], newSeparations = [], bbox = computeBBox(path);
    const candidates = this.resolver.candidates(bbox,document.cellSize);
    const previous = [], changedNodes = [];
    let separations = document.separations;
    let removedJoins = 0;
    for (const node of document.nodes) {
      if (candidates && !candidates.has(node.id) && !this.resolver.needsDirectTest(node)) { next.push(node); continue; }
      const exposed = this.resolver.interactionNode(node);
      if (!exposed) { next.push(node); continue; }
      // The gesture must touch an occupied voxel (or a join). Use the existing
      // exact field as a broad phase before copying topology/rebuilding parts.
      if (!exposed.topology?.joins.length && ![...document.computeNodeCells(exposed)].some(key => {
        const [cx,cy] = key.split(",").map(Number), size = document.cellSize;
        return cx * size <= bbox.maxX && (cx + 1) * size >= bbox.minX &&
          cy * size <= bbox.maxY && (cy + 1) * size >= bbox.minY;
      })) { next.push(node); continue; }
      const topology = topologyOf(node), parts = [], remapping = new Map();
      let changed = false;
      const groupsByPart=splitByPart(node.strokes,topology.parts);
      for (const [index,part] of topology.parts.entries()) {
        const strokes = groupsByPart[index];
        const descriptor = partNode(node, part, strokes);
        const hitDescriptor = this.resolver.interactionNode(descriptor);
        if (!hitDescriptor) { parts.push(part); continue; }
        hitDescriptor.vdb = { cellSize: document.cellSize, cells: [...document.computeNodeCells(hitDescriptor)].map(key => key.split(",").map(Number)) };
        const left = [], right = [];
        if (!descriptor.primitive && gestureCrossesField(path, hitDescriptor)) for (const stroke of strokes) (strokeSide(stroke, path) < 0 ? left : right).push(stroke);
        if (!left.length || !right.length) { parts.push(part); continue; }
        changed = true;
        const children = [left, right].map(group => {
          const descriptor = descriptorFor(partNode(node, part, group), group, true);
          delete descriptor.strokes;
          return { id: createId("part"), strokeIds: group.map(stroke => stroke.id), descriptor };
        });
        remapping.set(part.id, children);
        parts.push(...children);
        newSeparations.push({ id: createId("separation"), leftPartIds: [children[0].id], rightPartIds: [children[1].id] });
      }
      const joins = [];
      for (const join of topology.joins) {
        if ((!this.engine.strokeInteractionFilter || exposed.topology?.joins.some(item => item.id === join.id)) && pathsCross(path, [join.a, join.b])) { changed = true; removedJoins++; continue; }
        const endpoint = (id, p) => remapping.has(id) ? remapping.get(id)[sideOfPath(p, path) < 0 ? 0 : 1].id : id;
        joins.push({ ...join, fromPartId: endpoint(join.fromPartId, join.a), toPartId: endpoint(join.toPartId, join.b) });
      }
      if (!changed) { next.push(node); continue; }
      previous.push(node);
      // Keep all previous exclusions when a part acquires new identities.
      separations = separations.map(item => ({ ...item,
        leftPartIds: item.leftPartIds.flatMap(id => remapping.has(id) ? remapping.get(id).map(part => part.id) : [id]),
        rightPartIds: item.rightPartIds.flatMap(id => remapping.has(id) ? remapping.get(id).map(part => part.id) : [id]) }));
      // A path around a gesture endpoint must not re-connect newly separated
      // parts through a third part of the same composite field.
      resolveWaveTargets(node.strokes, topology, document.cellSize, document);
      const attachments = attachmentEdges(node, topology, parts, document.cellSize);
      const edges = retainCompatibleJoins(parts, attachments.concat(joins), newSeparations);
      const compatibleJoins = edges.filter(edge => edge.kind);
      removedJoins += joins.length - compatibleJoins.length;
      const groups = components(parts, edges);
      const results = groups.map((ids, i) => nodeFromParts(node, parts.filter(part => ids.has(part.id)),
        compatibleJoins.filter(join => ids.has(join.fromPartId) && ids.has(join.toPartId)), i === 0 ? node.id : createId("node")));
      for (let i = 0; i < results.length; i++) for (let j = i + 1; j < results.length; j++) newSeparations.push({ id: createId("separation"),
        leftPartIds: [...partIds(results[i])], rightPartIds: [...partIds(results[j])] });
      next.push(...results); changedNodes.push(...results); splits.push(...results.map(result => result.id));
    }
    if (!splits.length && !removedJoins) return null;
    const fields = document.canUpdateFields(previous) && document.canUpdateFields(changedNodes) ? new Set(splits) : null;
    const before = document.captureHistoryState({fields});
    document.nodes = next;
    document.separations = separations.concat(newSeparations);
    document.updateFields(previous,changedNodes);
    this.record("scissors", before,fields);
    if(fields && options.change)Object.assign(options.change,{previous,next:new Set(changedNodes)});
    return { nodeIds: splits, removedJoins };
  }
}

module.exports = { FieldTools, TransformSession };
