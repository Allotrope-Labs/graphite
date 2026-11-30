const { sameColor } = require("./color-values");
// Transfer pen samples as one numeric buffer. Structured-cloning hundreds of
// thousands of tiny point objects would itself block the UI before work starts.
function packState(state, versions = null) {
  const byId = new Map();
  for (const stroke of state.wetStrokes) byId.set(stroke.id, stroke);
  for (const node of state.nodes) for (const stroke of node.strokes) byId.set(stroke.id, stroke);
  let length = 0;
  for (const stroke of byId.values()) length += stroke.points.length * 4;
  const samples = new Float64Array(length);
  const strokes = [];
  const geometryVersions = [];
  let offset = 0;
  for (const stroke of byId.values()) {
    const start = offset;
    for (const point of stroke.points) {
      samples[offset++] = point.x;
      samples[offset++] = point.y;
      samples[offset++] = point.pressure ?? 0.5;
      samples[offset++] = point.t ?? 0;
    }
    const moves = stroke.points.flatMap((point, index) => point.move ? [index] : []);
    strokes.push({ ...stroke, points: [start, stroke.points.length], ...(moves.length ? { moves } : {}) });
    if (versions) {
      if (!versions.points.has(stroke.points)) versions.points.set(stroke.points, ++versions.next);
      geometryVersions.push([stroke.id, versions.points.get(stroke.points)]);
    }
  }
   const reserves = state.contentReserves || [];
   const retainedStrokeIds = [...new Set((state.retainedStrokeIds || []).concat(reserves.flatMap(reserve =>
     (reserve.wetStrokes || []).concat((reserve.nodes || []).flatMap(node => node.strokes || [])).flatMap(require("./stroke-identity").strokeIdentityIds))))];
   return { samples, strokes, geometryVersions, canvas: state.canvas, separations: state.separations || [], strokeLinks:state.strokeLinks || [], fileLinks:state.fileLinks || [], strokeTags:state.strokeTags || [], strokeWidthModifiers:state.strokeWidthModifiers || [], strokeColorGroups:state.strokeColorGroups || [], flashcards:state.flashcards || [],
    markdownEmbeds: state.markdownEmbeds || [], retainedStrokeIds,
    contentReserves: reserves.map(reserve => ({ id: reserve.id, ownerStrokeIds: reserve.ownerStrokeIds, wetStrokes: [],
      nodes: (reserve.nodes || []).map(node => ({ ...require("./retained-content").nodeReferences(node), strokes: [] })) })),
    symbolSuggestions: state.symbolSuggestions,
    wetStrokes: state.wetStrokes.map((stroke) => stroke.id),
    nodes: state.nodes.map((node) => ({ ...node, strokes: node.strokes.map((stroke) => stroke.id) })) };
}

function unpackState(packed, previous = null) {
  const byId = new Map();
  const versions = new Map(packed.geometryVersions);
  for (const stroke of packed.strokes) {
    const cached = previous?.get(stroke.id);
    if (cached && cached.version === versions.get(stroke.id) &&
      // Processing replaces geometry on these objects. A cancelled result has
      // not updated the caller's version, so never reuse its speculative points.
      cached.points === cached.stroke.points &&
      cached.stroke.primitive === stroke.primitive && cached.stroke.barrier === stroke.barrier &&
      cached.stroke.primitiveDraft === stroke.primitiveDraft &&
      cached.stroke.pendingPrimitive === stroke.pendingPrimitive &&
      cached.stroke.writingText === stroke.writingText && cached.stroke.writingPending === stroke.writingPending &&
       cached.stroke.preserveInk === stroke.preserveInk && sameColor(cached.stroke.color, stroke.color) &&
       cached.stroke.comment === stroke.comment &&
       Boolean(cached.stroke.callout) === Boolean(stroke.callout) && sameColor(cached.stroke.callout?.color, stroke.callout?.color) &&
       JSON.stringify(cached.stroke.originIds) === JSON.stringify(stroke.originIds) &&
      cached.stroke.ellipseId === stroke.ellipseId && cached.stroke.manualTransform === stroke.manualTransform &&
      Boolean(cached.stroke.primitiveSources) === Boolean(stroke.primitiveSources)) {
      byId.set(stroke.id, cached.stroke);
      continue;
    }
    const [start, count] = stroke.points;
    const moves = new Set(stroke.moves || []);
    const points = Array.from({ length: count }, (_, index) => {
      const offset = start + index * 4;
      return { x: packed.samples[offset], y: packed.samples[offset + 1],
        pressure: packed.samples[offset + 2], t: packed.samples[offset + 3], ...(moves.has(index) ? { move: true } : {}) };
    });
    const { moves: ignored, ...metadata } = stroke;
    byId.set(stroke.id, { ...metadata, points });
  }
  if (previous) {
    previous.clear();
    for (const [id, stroke] of byId) previous.set(id, { version: versions.get(id), stroke, points: stroke.points });
  }
  return { canvas: packed.canvas, separations: packed.separations || [], strokeLinks:packed.strokeLinks || [], fileLinks:packed.fileLinks || [], strokeTags:packed.strokeTags || [], strokeWidthModifiers:packed.strokeWidthModifiers || [], strokeColorGroups:packed.strokeColorGroups || [], flashcards:packed.flashcards || [],
    markdownEmbeds: packed.markdownEmbeds || [], contentReserves: packed.contentReserves || [], retainedStrokeIds: packed.retainedStrokeIds || [], wetStrokes: packed.wetStrokes.map((id) => byId.get(id)),
    nodes: packed.nodes.map((node) => ({ ...node, strokes: node.strokes.map((id) => byId.get(id)) })) };
}

module.exports = { packState, unpackState };
