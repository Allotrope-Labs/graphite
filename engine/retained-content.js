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
module.exports = { retainedStrokes, retainedIds, retainedNodes, editNodeReferences, nodeReferences, applyReserveReferences };
