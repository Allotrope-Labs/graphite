const { createId, bboxOfStrokes, unionBBox, rasterizeStroke, pointToBBoxDistanceSq, strokeSeparation } = require("../geometry");
const { summarizeCluster } = require("../clustering");
const { isFieldContent } = require("../field-policy");

const copy = value => JSON.parse(JSON.stringify(value));
const point = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);

// Keep document order, including repeated physical IDs. Unnormalized input
// may list a stroke in several parts, just as the old filters allowed.
function splitByPart(strokes,parts) {
  const buckets=parts.map(()=>[]), owners=new Map();
  for(let i=0;i<parts.length;i++)for(const id of parts[i].strokeIds){
    const prior=owners.get(id);
    if(prior===undefined)owners.set(id,i);
    else if(prior!==i) return parts.map(part=>{
      const ids=new Set(part.strokeIds);return strokes.filter(stroke=>ids.has(stroke.id));
    });
  }
  for(const stroke of strokes){
    const i=owners.get(stroke.id);
    if(i!==undefined)buckets[i].push(stroke);
  }
  return buckets;
}

function normalizeTopology(raw, strokes) {
  if (!raw || !Array.isArray(raw.parts)) return null;
  const available = new Set(strokes.map(stroke => stroke.id)), used = new Set(), ids = new Set();
  const parts = [];
  for (const part of raw.parts) {
    if (!part || typeof part.id !== "string" || ids.has(part.id)) continue;
    const strokeIds = (Array.isArray(part.strokeIds) ? part.strokeIds : []).filter(id => available.has(id) && !used.has(id));
    if (!strokeIds.length) continue;
    ids.add(part.id); strokeIds.forEach(id => used.add(id));
    const descriptor = part.descriptor && typeof part.descriptor === "object" ? copy(part.descriptor) : {};
    for (const key of ["strokes", "topology", "vdb"]) delete descriptor[key];
    // Null means there is no longer a target. Do not infer a new one on cut.
    if (descriptor.arrowTargetStrokeId != null && !available.has(descriptor.arrowTargetStrokeId)) descriptor.arrowTargetStrokeId = null;
    if (descriptor.waveTargetStrokeId != null && !available.has(descriptor.waveTargetStrokeId)) delete descriptor.waveTargetStrokeId;
    parts.push({ id: part.id, strokeIds, descriptor });
  }
  const missing = strokes.filter(stroke => !used.has(stroke.id)).map(stroke => stroke.id);
  if (missing.length) parts.push({ id: createId("part"), strokeIds: missing, descriptor: { kind: "drawing" } });
  const partIds = new Set(parts.map(part => part.id)), joins = [], joinIds = new Set();
  for (const join of Array.isArray(raw.joins) ? raw.joins : []) {
    if (!join || !partIds.has(join.fromPartId) || !partIds.has(join.toPartId) || join.fromPartId === join.toPartId ||
        !["bridge", "tether"].includes(join.kind) || !point(join.a) || !point(join.b)) continue;
    const id = typeof join.id === "string" ? join.id : createId("join");
    if (joinIds.has(id)) continue;
    joinIds.add(id);
    joins.push({ id, kind: join.kind, fromPartId: join.fromPartId, toPartId: join.toPartId,
      a: { x: join.a.x, y: join.a.y }, b: { x: join.b.x, y: join.b.y } });
  }
  return { parts, joins };
}

function topologyOf(node) {
  if (node.topology) return normalizeTopology(node.topology, node.strokes);
  const { strokes, vdb, topology, id, ...descriptor } = node;
  if (node.arrowAttachmentResolved) descriptor.arrowTargetStrokeId = null;
  if (node.primitive === "wave" && node.strokes[0]?.waveTargetStrokeId)
    descriptor.waveTargetStrokeId = node.strokes[0].waveTargetStrokeId;
  return { parts: [{ id, strokeIds: strokes.map(stroke => stroke.id), descriptor: copy(descriptor) }], joins: [] };
}

function partIds(node) { return new Set(node.topology?.parts.map(part => part.id) || [node.id]); }

// Anchor a wave when it first joins ink, before a later addition can steal it.
// For older fields resolve on a detached topology before editing. A manual
// paperclip alone must stay cuttable; it does not imply a second, hidden edge.
function waveTargetStroke(wave, candidates, cellSize, document = null) {
  const region = require("../alternative-targets").waveRegion(wave, cellSize);
  const { samePaperRegion } = require("../paper");
  const { barrierBlocksPair } = require("../clustering");
  let best, hit = false, distance = Infinity;
  for (const other of candidates) {
    if (other.id === wave.id || other.primitive === "wave" || !!other.sketch !== !!wave.sketch || !isFieldContent(other) ||
        document && (!samePaperRegion(other,wave,document.canvas) || !wave.sketch && barrierBlocksPair(wave,other,document))) continue;
    const b = other.bbox, r = region?.box;
    const direct = !!r && b.maxX >= r.minX && b.minX <= r.maxX && b.maxY >= r.minY && b.minY <= r.maxY && region.matches(other);
    if (hit && !direct) continue;
    const gap = strokeSeparation(wave, other).distance;
    if (direct && !hit || gap < distance) { best = other; distance = gap; hit = direct; }
  }
  return best || null;
}

function resolveWaveTargets(strokes, topology, cellSize, document = null) {
  for (const { id, descriptor, strokeIds } of topology.parts) {
    if (descriptor.primitive !== "wave" || descriptor.waveTargetStrokeId ||
        topology.joins.some(join => join.fromPartId === id || join.toPartId === id)) continue;
    const wave = strokes.find(stroke => stroke.id === strokeIds[0]);
    if (!wave) continue;
    descriptor.waveTargetStrokeId = wave.waveTargetStrokeId || waveTargetStroke(wave, strokes, cellSize, document)?.id;
  }
  return topology;
}

function normalizeSeparations(raw) {
  return (Array.isArray(raw) ? raw : []).filter(item => item && Array.isArray(item.leftPartIds) && Array.isArray(item.rightPartIds))
    .map(item => ({ id: typeof item.id === "string" ? item.id : createId("separation"),
      leftPartIds: [...new Set(item.leftPartIds.filter(id => typeof id === "string"))],
      rightPartIds: [...new Set(item.rightPartIds.filter(id => typeof id === "string"))] }))
    .filter(item => item.leftPartIds.length && item.rightPartIds.length);
}

function canAutoMerge(a, b, separations, newNodeIds = new Set()) {
  a = Array.isArray(a) ? a : [a]; b = Array.isArray(b) ? b : [b];
  // Freshly compiled ink may extend one protected field, but cannot act as a
  // transitive bridge between protected/existing fields.
  if (a.some(node => node.autoMergeLocked) && b.some(node => !newNodeIds.has(node.id)) ||
      b.some(node => node.autoMergeLocked) && a.some(node => !newNodeIds.has(node.id))) return false;
  const left = new Set(a.flatMap(node => [...partIds(node)]));
  const right = new Set(b.flatMap(node => [...partIds(node)]));
  return !separations.some(item =>
    item.leftPartIds.some(id => left.has(id)) && item.rightPartIds.some(id => right.has(id)) ||
    item.rightPartIds.some(id => left.has(id)) && item.leftPartIds.some(id => right.has(id)));
}

function inheritTopology(group, cellSize, document = null) {
  const protectedNodes = group.filter(node => node.topology || node.autoMergeLocked || node.primitive ||
    node.strokes.some(stroke => stroke.primitive));
  if (!protectedNodes.length) return null;
  const topologies=protectedNodes.map(topologyOf);
  const parts = topologies.flatMap(t=>t.parts), joins = topologies.flatMap(t=>t.joins);
  const allStrokes = group.flatMap(node => node.strokes);
  const byId = new Map(allStrokes.map(stroke => [stroke.id, stroke]));
  const boxes=new Map(),changed=new Set();
  const unique=allStrokes.length===byId.size;
  const bounds=part=>{
    if(!boxes.has(part)){
      const ids=new Set(part.strokeIds);
      boxes.set(part,bboxOfStrokes(unique?part.strokeIds.map(id=>byId.get(id)):allStrokes.filter(s=>ids.has(s.id))));
    }
    return boxes.get(part);
  };
  for (const node of group.filter(node => !protectedNodes.includes(node))) {
    // Fitted elements stay atomic parts. Nearby handwriting must not become
    // part of a glyph/arrow/container descriptor when the fields merge.
    const contentParts = parts.filter(part => !part.descriptor.primitive &&
      !!byId.get(part.strokeIds[0])?.sketch === !!node.strokes[0]?.sketch);
    if (!contentParts.length) { parts.push(...topologyOf(node).parts); continue; }
    for (const stroke of node.strokes) {
      const center = { x: (stroke.bbox.minX + stroke.bbox.maxX) / 2, y: (stroke.bbox.minY + stroke.bbox.maxY) / 2 };
      let best = contentParts[0], distance = Infinity;
      for (const part of contentParts) {
        const bbox = bounds(part);
        const next = pointToBBoxDistanceSq(center.x, center.y, bbox);
        if (next < distance) { best = part; distance = next; }
      }
      if(unique)boxes.set(best,unionBBox(bounds(best),stroke.bbox));else boxes.delete(best);
      best.strokeIds.push(stroke.id);
      changed.add(best);
    }
  }
  if(changed.size){
    const updates=[...changed],groups=splitByPart(allStrokes,updates);
    updates.forEach((part,i)=>{
      for(const key of ['recognizedText','recognition','renderMode'])delete part.descriptor[key];
      if(part.descriptor.kind==='text')Object.assign(part.descriptor,summarizeCluster(groups[i]));
    });
  }
  return resolveWaveTargets(allStrokes, { parts, joins }, cellSize, document);
}

function remapNodeReferences(nodes, idMap) {
  const remap = node => {
    for (const key of ["targetNodeId", "fromNodeId", "toNodeId"]) if (idMap.has(node[key])) {
      node[key] = idMap.get(node[key]);
      if (key === "targetNodeId") node.targetLineId = null;
    }
    for (const key of ["groupedNodeIds", "enclosedNodeIds"]) if (Array.isArray(node[key])) {
      node[key] = [...new Set(node[key].map(id => idMap.get(id) || id).filter(id => id !== node.id))];
    }
  };
  for (const node of nodes) {
    remap(node);
    if (node.topology) node.topology = { ...node.topology, parts: node.topology.parts.map(part => {
      const descriptor = { ...part.descriptor }; remap(descriptor);
      return { ...part, descriptor };
    }) };
  }
}

function topologyCells(document, node, options) {
  const cells = new Set();
  const groups=splitByPart(node.strokes,node.topology.parts);
  for (const [i,part] of node.topology.parts.entries()) {
    const strokes = groups[i];
    const descriptor = { ...part.descriptor, strokes, bbox: bboxOfStrokes(strokes) };
    // The descriptor is ephemeral. The part is stable and the cell cache
    // verifies geometry, layer, barrier policy and grid options independently.
    for (const key of document.computeNodeCells(descriptor, options, part)) cells.add(key);
  }
  for (const join of node.topology.joins) if (join.kind === "bridge") {
    for (const key of rasterizeStroke([join.a, join.b], document.cellSize)) cells.add(key);
  }
  return cells;
}

// A split is one-to-many, unlike paperclip's ID replacement. Keep collection
// references to both fragments and resolve singular bindings to the nearer one.
function remapSplitReferences(document, splits) {
  const nodes = new Map(document.nodes.map(node => [node.id, node]));
  const update = node => {
    let result = node;
    const assign = (key, value) => { if (result === node) result = { ...node }; result[key] = value; };
    for (const key of ["groupedNodeIds", "enclosedNodeIds"]) if (node[key]?.some(id => splits.has(id))) {
      assign(key, [...new Set(node[key].flatMap(id => splits.get(id) || [id]).filter(id => id !== node.id))]);
    }
    for (const key of ["targetNodeId", "fromNodeId", "toNodeId"]) if (splits.has(node[key])) {
      const point = { x:(node.bbox.minX + node.bbox.maxX) / 2, y:(node.bbox.minY + node.bbox.maxY) / 2 };
      const candidates = splits.get(node[key]).map(id => nodes.get(id)).filter(item => item && item.id !== node.id);
      candidates.sort((a,b) => pointToBBoxDistanceSq(point.x,point.y,a.bbox) - pointToBBoxDistanceSq(point.x,point.y,b.bbox));
      assign(key,candidates[0]?.id || null); if (key === "targetNodeId") assign("targetLineId",null);
    }
    if (node.topology) {
      const parts = node.topology.parts.map(part => { const descriptor = update(part.descriptor); return descriptor === part.descriptor ? part : { ...part, descriptor }; });
      if (parts.some((part,i) => part !== node.topology.parts[i])) assign("topology",{ ...node.topology,parts });
    }
    return result;
  };
  document.nodes = document.nodes.map(update);
  document.contentReserves = document.contentReserves.map(reserve => {
    const next = reserve.nodes.map(update); return next.some((node,i) => node !== reserve.nodes[i]) ? { ...reserve,nodes:next } : reserve;
  });
}

function pruneTopology(node) {
  if (!node.topology) return;
  node.topology = normalizeTopology(node.topology, node.strokes);
}

function partNode(node, part, strokes) {
  return { ...copy(part.descriptor || {}), id: part.id, strokes,
    bbox: bboxOfStrokes(strokes), createdAt: node.createdAt };
}

module.exports = { copy, normalizeTopology, topologyOf, partIds, splitByPart, normalizeSeparations, canAutoMerge,
  resolveWaveTargets, waveTargetStroke,
  inheritTopology, remapNodeReferences, remapSplitReferences, topologyCells, pruneTopology, partNode };
