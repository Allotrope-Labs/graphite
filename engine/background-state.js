const { sameColor } = require("./color-values");
const { equalValue } = require("./cooperative");
// Transfer pen samples as one numeric buffer. Structured-cloning hundreds of
// thousands of tiny point objects would itself block the UI before work starts.
function packState(state, versions = null) {
  const byId = new Map();
  for (const stroke of state.wetStrokes) byId.set(stroke.id, stroke);
  for (const node of state.nodes) for (const stroke of node.strokes) byId.set(stroke.id, stroke);
  let length = 0;
  const incremental=!!versions?.sent;
  const changed=[],removed=[];
  for(const [id,stroke] of byId){
    const cached=versions?.sent?.get(id);
    if(cached&&Object.keys(stroke).length===Object.keys(cached).length&&Object.keys(stroke).every(k=>cached[k]===stroke[k]))continue;
    changed.push(stroke);
    if(!cached||cached.points!==stroke.points)length+=stroke.points.length*4;
  }
  if(incremental)for(const id of versions.sent.keys())if(!byId.has(id))removed.push(id);
  const samples = new Float64Array(length);
  const strokes = [];
  const geometryVersions = [];
  let offset = 0;
  for (const stroke of changed) {
    const start = offset;
    const reuseGeometry=incremental&&versions.sent.get(stroke.id)?.points===stroke.points;
    for (const point of reuseGeometry?[]:stroke.points) {
      samples[offset++] = point.x;
      samples[offset++] = point.y;
      samples[offset++] = point.pressure ?? 0.5;
      samples[offset++] = point.t ?? 0;
    }
    const moves = reuseGeometry?[]:stroke.points.flatMap((point, index) => point.move ? [index] : []);
    strokes.push({ ...stroke, points: reuseGeometry?null:[start, stroke.points.length], ...(moves.length ? { moves } : {}) });
    if (versions) {
      if (!versions.points.has(stroke.points)) versions.points.set(stroke.points, ++versions.next);
      geometryVersions.push([stroke.id, versions.points.get(stroke.points)]);
    }
  }
  if(incremental)versions.sent=new Map([...byId].map(([id,stroke])=>[id,{...stroke}]));
   const reserves = state.contentReserves || [];
   const retainedStrokeIds = [...new Set((state.retainedStrokeIds || []).concat(reserves.flatMap(reserve =>
     (reserve.wetStrokes || []).concat((reserve.nodes || []).flatMap(node => node.strokes || [])).flatMap(require("./stroke-identity").strokeIdentityIds))))];
    return { samples, strokes, geometryVersions, incremental, removed, fieldState: state.fieldState, canvas: state.canvas, canvasModeStored: state.canvasModeStored === true, separations: state.separations || [], strokeLinks:state.strokeLinks || [], fileLinks:state.fileLinks || [], strokeTags:state.strokeTags || [], strokeWidthModifiers:state.strokeWidthModifiers || [], strokeColorGroups:state.strokeColorGroups || [], flashcards:state.flashcards || [],
    markdownEmbeds: state.markdownEmbeds || [], retainedStrokeIds,
    contentReserves: reserves.map(reserve => ({ id: reserve.id, ownerStrokeIds: reserve.ownerStrokeIds, wetStrokes: [],
      nodes: (reserve.nodes || []).map(node => ({ ...require("./retained-content").nodeReferences(node), strokes: [] })) })),
     symbolSuggestions: state.symbolSuggestions,
     recognitionProfile: state.recognitionProfile,
    wetStrokes: state.wetStrokes.map((stroke) => stroke.id),
    nodes: state.nodes.map((node) => ({ ...node, strokes: node.strokes.map((stroke) => stroke.id) })) };
}

function unpackState(packed, previous = null) {
  const byId = packed.incremental?new Map([...previous].map(([id,cached])=>[id,cached.input||cached.stroke])):new Map();
  for(const id of packed.removed||[])byId.delete(id);
  const versions = new Map(packed.geometryVersions);
  for (const stroke of packed.strokes) {
    const cached = previous?.get(stroke.id);
    if(packed.incremental){
      const {moves:ignored,...metadata}=stroke;
      let points=cached?.input?.points;
      if(stroke.points){
        const [start,count]=stroke.points,moves=new Set(stroke.moves||[]);
        points=Array.from({length:count},(_,i)=>{const o=start+i*4;return {x:packed.samples[o],y:packed.samples[o+1],pressure:packed.samples[o+2],t:packed.samples[o+3],...(moves.has(i)?{move:true}:{})};});
      }
      if(!points)throw new Error(`Missing worker geometry: ${stroke.id}`);
      byId.set(stroke.id,{...metadata,points});
      continue;
    }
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
        equalValue(cached.stroke.ink, stroke.ink) && equalValue(cached.stroke.inkDynamics, stroke.inkDynamics) &&
       Boolean(cached.stroke.callout) === Boolean(stroke.callout) && sameColor(cached.stroke.callout?.color, stroke.callout?.color) &&
       JSON.stringify(cached.stroke.originIds) === JSON.stringify(stroke.originIds) &&
       cached.stroke.ellipseId === stroke.ellipseId && cached.stroke.manualTransform === stroke.manualTransform &&
       cached.stroke.checkboxId === stroke.checkboxId &&
      equalValue(cached.stroke.ellipseExclusions, stroke.ellipseExclusions) &&
      equalValue(cached.stroke.primitiveSources, stroke.primitiveSources) &&
      equalValue(cached.stroke.originalStrokes, stroke.originalStrokes) &&
      equalValue(cached.stroke.checkbox, stroke.checkbox) &&
      equalValue(cached.stroke.symbol, stroke.symbol) && equalValue(cached.stroke.arrow, stroke.arrow)) {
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
    const prior=new Map(previous);
    previous.clear();
    for (const [id, input] of byId){
      const old=prior.get(id)?.stroke;
      const stroke=old&&equalValue(old,input)?old:{...input};
      byId.set(id,stroke);
      previous.set(id, { version: versions.get(id)??prior.get(id)?.version, input, stroke, points: stroke.points });
    }
  }
  return { fieldState: packed.fieldState, canvas: packed.canvas, canvasModeStored: packed.canvasModeStored === true, separations: packed.separations || [], strokeLinks:packed.strokeLinks || [], fileLinks:packed.fileLinks || [], strokeTags:packed.strokeTags || [], strokeWidthModifiers:packed.strokeWidthModifiers || [], strokeColorGroups:packed.strokeColorGroups || [], flashcards:packed.flashcards || [],
    markdownEmbeds: packed.markdownEmbeds || [], contentReserves: packed.contentReserves || [], retainedStrokeIds: packed.retainedStrokeIds || [], wetStrokes: packed.wetStrokes.map((id) => byId.get(id)),
    recognitionProfile: packed.recognitionProfile,
    nodes: packed.nodes.map((node) => ({ ...node, strokes: node.strokes.map((id) => byId.get(id)) })) };
}

module.exports = { packState, unpackState };
