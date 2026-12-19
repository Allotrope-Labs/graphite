const { strokeIdentityIds } = require("./stroke-identity");

// Retention is deliberately separate from active geometry. Never use this walk
// for hit testing, compilation, erasing or the VDB grid.
function retainedStrokes(document) {
  return document.getContentStrokes().concat((document.contentReserves || []).flatMap(reserve =>
    (reserve.wetStrokes || []).concat((reserve.nodes || []).flatMap(node => node.strokes || []))));
}
function retainedIds(document) {
  return new Set(retainedStrokes(document).flatMap(strokeIdentityIds).concat(document.retainedStrokeIds || []));
}

// A single pruning pass can resolve hundreds of groups. Use positions (not
// IDs) to preserve order and ambiguous matches across the page and reserves.
// This snapshot is never installed in the live document's spatial index.
function* retainedIndexSteps(document) {
  const strokes = retainedStrokes(document), aliases = new Map();
  const retained = new Set(document.retainedStrokeIds || []);
  for (let i=0; i<strokes.length; i++) {
    for (const id of strokeIdentityIds(strokes[i])) {
      let matches = aliases.get(id);
      if (!matches) aliases.set(id, matches=[]);
      matches.push(i);
    }
    if ((i+1)%128===0) yield;
  }
  return {
    has: id => aliases.has(id) || retained.has(id),
    resolve(ids) {
      const positions = new Set();
      for (const id of ids) for (const i of aliases.get(id) || []) positions.add(i);
      return [...positions].sort((a,b)=>a-b).map(i=>strokes[i]);
    }
  };
}
function retainedIndex(document) {
  return require('./cooperative').drain(retainedIndexSteps(document));
}
function retainedNodes(document) { return document.nodes.concat((document.contentReserves || []).flatMap(reserve => reserve.nodes || [])); }
function editNodeReferences(nodes, update) {
  const edit = node => {
    update(node);
    // History caches own detached topology objects by identity. Replace the
    // descriptor chain before editing references, never mutate cached children.
    if (node.topology) node.topology = { ...node.topology, parts: node.topology.parts.map(part => {
      const descriptor = { ...part.descriptor }; edit(descriptor); return { ...part, descriptor };
    }) };
  };
  for (const node of nodes) edit(node);
}
function remapMergedFields(nodes,idMap,affectedIds) {
  editNodeReferences(nodes,node=>{
    if (idMap.has(node.targetNodeId) || affectedIds.has(node.targetNodeId)) {
      node.targetNodeId=idMap.get(node.targetNodeId) || node.targetNodeId;
      node.targetLineId=null;
    }
    for (const key of ['fromNodeId','toNodeId']) if (idMap.has(node[key])) node[key]=idMap.get(node[key]);
    for (const key of ['groupedNodeIds','enclosedNodeIds']) if (Array.isArray(node[key])) {
      node[key]=[...new Set(node[key].map(id=>idMap.get(id) || id))];
    }
  });
}
const referenceKeys = ["targetNodeId", "targetLineId", "fromNodeId", "toNodeId", "groupedNodeIds", "enclosedNodeIds"];
function nodeReferences(node) {
  return { id: node.id, ...Object.fromEntries(referenceKeys.filter(key => key in node).map(key => [key, node[key]])),
    ...(node.lines ? { lines: node.lines.map(line => ({ id: line.id })) } : {}),
    ...(node.topology ? { topology: { parts: node.topology.parts.map(part => ({ id: part.id, descriptor: nodeReferences(part.descriptor) })) } } : {}) };
}
function applyReserveReferences(document, references) {
  const byId = new Map((references || []).map(reserve => [reserve.id, reserve]));
  const update = (node, source) => {
    if (!source) return node;
    const result = { ...node }; for (const key of referenceKeys) if (key in source) result[key] = source[key];
    if (node.topology && source.topology) result.topology = { ...node.topology, parts: node.topology.parts.map((part, i) => ({ ...part, descriptor: update(part.descriptor, source.topology.parts[i]?.descriptor) })) };
    return result;
  };
  document.contentReserves = document.contentReserves.map(reserve => {
    const source = byId.get(reserve.id); if (!source) return reserve;
    const nodes = new Map(source.nodes.map(node => [node.id, node]));
    return { ...reserve, nodes: reserve.nodes.map(node => update(node, nodes.get(node.id))) };
  });
}
module.exports = { retainedStrokes, retainedIds, retainedIndex, retainedIndexSteps, retainedNodes, editNodeReferences, remapMergedFields, nodeReferences, applyReserveReferences };
