const { sameColor } = require("./color-values");
const { equalValue } = require("./cooperative");
const { isImmutableSettings } = require('./immutable-settings');
const { changedSlots } = require('./field-revisions');
const metadataKeys = ['separations','strokeLinks','fileLinks','webLinks','strokeTags','strokeWidthModifiers',
  'strokeColorGroups','flashcards','markdownEmbeds','contentReserves','retainedStrokeIds'];
const received = new WeakMap();

// As in history, point arrays, VDBs and nested stroke data are replaced on edit.
// The enclosing records and stroke lists can change in place.
function sameRecord(record, snapshot, node = false) {
  if (!snapshot) return false;
  const keys = Object.keys(record);
  if (keys.length !== Object.keys(snapshot).length) return false;
  for (const key of keys) {
    if (node && key === 'strokes') {
      if (record.strokes.length !== snapshot.strokes.length || record.strokes.some((s,i)=>s.id !== snapshot.strokes[i])) return false;
    } else if (!Object.hasOwn(snapshot,key) || record[key] !== snapshot[key]) return false;
  }
  return true;
}

function* packDelta(packet, nodes, versions, slots, sent) {
  const last = versions.page;
  const revision = (last?.revision || 0) + 1;
  const descriptors = new Map(), metadata = {};
  packet.revision = revision;
  packet.nodes = [];
  for (const node of nodes) {
    let descriptor = last?.descriptors.get(node.id);
    if (!sameRecord(node,descriptor,true)) {
      descriptor = {...node,strokes:node.strokes.map(s=>s.id)};
      packet.nodes.push(descriptor);
    }
    descriptors.set(node.id,descriptor);
    if (descriptors.size % 64 === 0) yield;
  }
  const order = slots ? last.order.concat(nodes.filter((n,i)=>slots[i]>=last.order.length).map(n=>n.id)) : nodes.map(node=>node.id);
  if (last && versions.appendOrder!==false && order.length>last.order.length && (slots || last.order.every((id,i)=>order[i]===id))) {
    packet.appendOrder = {revision:last.revision,offset:last.order.length,ids:order.slice(last.order.length)};
  } else if (!last || (slots ? order.length!==last.order.length : !equalValue(last.order,order))) packet.nodeOrder = order;
  for (const key of [...metadataKeys,'recognitionProfile']) {
    const value = packet[key];
    if (last && equalValue(last.metadata[key],value)) {
      metadata[key] = last.metadata[key];
      delete packet[key];
    } else {
      // Metadata may be edited in place, e.g. a vault rename between jobs.
      metadata[key] = isImmutableSettings(value) ? value : structuredClone(value);
    }
  }
  if(slots){
    // The dispatcher's shallow copy still shares these two maps. Only advance
    // the acknowledged base after the last postMessage or fallback clone.
    versions.commit=()=>{
      for(const [id,s] of sent)versions.sent.set(id,s);
      for(const [id,n] of descriptors)last.descriptors.set(id,n);
      delete versions.commit;
    };
  } else versions.sent=sent;
  versions.page = {revision,descriptors:slots?last.descriptors:descriptors,order,metadata};
  return packet;
}

function expandDelta(packet, previous) {
  const last = packet.revision === 1 ? null : received.get(previous);
  if (!previous || packet.revision !== (last?.revision || 0) + 1) throw new Error('Missing worker input revision');
  const tail=packet.appendOrder;
  if(tail && (!last || packet.nodeOrder || tail.revision!==last.revision || tail.offset!==last.order.length))
    throw new Error('Missing worker order revision');
  const order = tail ? last.order.concat(tail.ids) : packet.nodeOrder || last.order;
  const changes = new Map(packet.nodes.map(node=>[node.id,node]));
  const descriptors = new Map();
  for (const id of order) {
    const input = changes.get(id) || last?.descriptors.get(id);
    if (!input) throw new Error(`Missing worker node: ${id}`);
    descriptors.set(id,input);
  }
  const metadata = {...last?.metadata};
  for (const key of [...metadataKeys,'recognitionProfile']) if (Object.hasOwn(packet,key)) metadata[key] = packet[key];
  // Retain the accepted INPUT even for jobs cancelled during recognition.
  // The next packet refers to that input, never to speculative output.
  received.set(previous,{revision:packet.revision,descriptors,order,metadata});
  if (!last) previous.clear();
  return {...packet,...metadata,nodes:[...descriptors.values()]};
}

// Validate a single new field against the accepted input AND the last fit.
// Stage the two records separately. Only commit after all dependencies have
// been checked, so even a cancelled speculative fit can use the normal decoder.
function* stageAppend(packet,previous,fit) {
  const tail=packet.appendOrder,last=received.get(previous);
  if(!last || !tail || packet.nodeOrder || tail.revision!==last.revision || packet.revision!==last.revision+1 ||
      tail.offset!==last.order.length || tail.ids.length!==1 || packet.removed.length || packet.wetStrokes.length ||
      packet.strokes.length!==2 || packet.nodes.length!==2 || packet.symbolSuggestions?.length ||
      metadataKeys.some(k=>Object.hasOwn(packet,k)) || Object.hasOwn(packet,'recognitionProfile'))return;
  const [confirmed,node]=packet.nodes, [prior,added]=packet.strokes;
  if(node.id!==tail.ids[0] || last.descriptors.has(node.id) || node.strokes.length!==1 || node.strokes[0]!==added.id ||
      previous.has(added.id) || !added.points || !equalValue(confirmed,fit.node) || prior.id!==fit.stroke.id)return;
  const changes=[];
  for(const record of [prior,added]){
    const {moves,...header}=record;
    const points=record.points ? yield* unpackPoints(packet.samples,record) : previous.get(record.id)?.input.points;
    if(!points)return;
    const input={...header,points};
    changes.push({input,points,stroke:{...input},version:packet.geometryVersions.find(([id])=>id===input.id)?.[1]});
  }
  if(!equalValue(changes[0].input,fit.stroke))return;
  return {node,stroke:changes[1].input,profile:last.metadata.recognitionProfile,commit(){
    last.revision=packet.revision;
    last.order.push(node.id);
    for(const n of packet.nodes)last.descriptors.set(n.id,n);
    for(const item of changes)previous.set(item.input.id,item);
  }};
}

// Transfer pen samples as one numeric buffer. Structured-cloning hundreds of
// thousands of tiny point objects would itself block the UI before work starts.
function packState(state, versions = null) {
  return require('./cooperative').drain(packStateSteps(state,versions));
}

function* packStateSteps(state, versions = null, staged = false) {
  const last=versions?.page;
  let slots=last && !state.wetStrokes.length && changedSlots(state.nodes,last.fields,state.fieldsRevision);
  // Only a growing list with the same source IDs in the same order can
  // skip removal detection. All other edits use the complete descriptor diff.
  if(slots)for(const pos of slots){
    if(pos>=last.order.length)continue;
    const node=state.nodes[pos],old=last.descriptors.get(node.id);
    if(last.order[pos]!==node.id || !old || old.strokes.some((id,i)=>node.strokes[i]?.id!==id)){slots=null;break;}
  }
  const nodes=slots ? slots.map(i=>state.nodes[i]) : state.nodes;
  const byId = new Map();
  for (const stroke of state.wetStrokes) {
    byId.set(stroke.id, stroke);
    if (byId.size % 512 === 0) yield;
  }
  let unique=true;
  for (const node of nodes) for (const stroke of node.strokes) {
    if(byId.has(stroke.id))unique=false;
    byId.set(stroke.id, stroke);
    if (byId.size % 512 === 0) yield;
  }
  let length = 0;
  const incremental=!!versions?.sent;
  const sent = incremental && new Map();
  const changed=[],removed=[];
  for(const [id,stroke] of byId){
    const cached=versions?.sent?.get(id);
    const same = sameRecord(stroke,cached);
    if (incremental) {
      sent.set(id,same ? cached : {...stroke});
      if (sent.size % 128 === 0) yield;
    }
    if(same)continue;
    changed.push(stroke);
    if(!cached||cached.points!==stroke.points)length+=stroke.points.length*4;
  }
  if(incremental && !slots)for(const id of versions.sent.keys())if(!byId.has(id))removed.push(id);
  const samples = new Float64Array(length);
  const strokes = [];
  const geometryVersions = [];
  let offset = 0;
  for (const stroke of changed) {
    const start = offset;
    const reuseGeometry=incremental&&versions.sent.get(stroke.id)?.points===stroke.points;
    const moves = [];
    if (!reuseGeometry) for (const point of stroke.points) {
      if (point.move) moves.push((offset-start)/4);
      samples[offset++] = point.x;
      samples[offset++] = point.y;
      samples[offset++] = point.pressure ?? 0.5;
      samples[offset++] = point.t ?? 0;
      if (offset % 32768 === 0) yield;
    }
    strokes.push({ ...stroke, points: reuseGeometry?null:[start, stroke.points.length], ...(moves.length ? { moves } : {}) });
    if (versions) {
      if (!versions.points.has(stroke.points)) versions.points.set(stroke.points, ++versions.next);
      geometryVersions.push([stroke.id, versions.points.get(stroke.points)]);
    }
  }
   const reserves = state.contentReserves || [];
   const retainedStrokeIds = [...new Set((state.retainedStrokeIds || []).concat(reserves.flatMap(reserve =>
     (reserve.wetStrokes || []).concat((reserve.nodes || []).flatMap(node => node.strokes || [])).flatMap(require("./stroke-identity").strokeIdentityIds))))];
    const packet = { samples, strokes, geometryVersions, incremental, removed, fieldState: state.fieldState, canvas: state.canvas, canvasModeStored: state.canvasModeStored === true, separations: state.separations || [], strokeLinks:state.strokeLinks || [], fileLinks:state.fileLinks || [], webLinks:state.webLinks || [], strokeTags:state.strokeTags || [], strokeWidthModifiers:state.strokeWidthModifiers || [], strokeColorGroups:state.strokeColorGroups || [], flashcards:state.flashcards || [],
    markdownEmbeds: state.markdownEmbeds || [], retainedStrokeIds,
    contentReserves: reserves.map(reserve => ({ id: reserve.id, ownerStrokeIds: reserve.ownerStrokeIds, wetStrokes: [],
      nodes: (reserve.nodes || []).map(node => ({ ...require("./retained-content").nodeReferences(node), strokes: [] })) })),
     symbolSuggestions: state.symbolSuggestions,
     recognitionProfile: state.recognitionProfile,
    wetStrokes: state.wetStrokes.map((stroke) => stroke.id) };
  if (incremental) {
    yield* packDelta(packet,nodes,versions,slots,sent);
    if(unique && !state.wetStrokes.length && versions.page.descriptors.size+(packet.appendOrder && slots?packet.appendOrder.ids.length:0)===state.nodes.length)
      versions.page.fields=state.fieldsRevision;
    if(!staged)versions.commit?.();
    return packet;
  }
  packet.nodes = state.nodes.map(node=>({...node,strokes:node.strokes.map(s=>s.id)}));
  return packet;
}

function unpackState(packed, previous = null) {
  return require('./cooperative').drain(unpackStateSteps(packed,previous));
}

function* unpackPoints(samples,stroke) {
  const [start,count]=stroke.points, points=new Array(count);
  const moves=stroke.moves && new Set(stroke.moves);
  for(let i=0,o=start;i<count;i++,o+=4) {
    const point={x:samples[o],y:samples[o+1],pressure:samples[o+2],t:samples[o+3]};
    if(moves?.has(i))point.move=true;
    points[i]=point;
    if ((i+1)%4096===0) yield;
  }
  return points;
}

function* unpackStateSteps(packed, previous = null) {
  if (packed.revision) packed = expandDelta(packed,previous);
  else if (previous) received.delete(previous);
  const byId = new Map();
  if (packed.incremental) for(const [id,cached] of previous) {
    byId.set(id,cached.input||cached.stroke);
    if (byId.size%512===0) yield;
  }
  for(const id of packed.removed||[])byId.delete(id);
  const versions = new Map(packed.geometryVersions);
  let processed=0;
  for (const stroke of packed.strokes) {
    if (++processed%32===0) yield;
    const cached = previous?.get(stroke.id);
    if(packed.incremental){
      const {moves:ignored,...metadata}=stroke;
      let points=cached?.input?.points;
      if(stroke.points)points=yield* unpackPoints(packed.samples,stroke);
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
      cached.stroke.recognitionPending === stroke.recognitionPending &&
      cached.stroke.writingText === stroke.writingText && cached.stroke.writingPending === stroke.writingPending &&
       cached.stroke.preserveInk === stroke.preserveInk && sameColor(cached.stroke.color, stroke.color) &&
        cached.stroke.comment === stroke.comment && cached.stroke.sketch === stroke.sketch &&
        equalValue(cached.stroke.ink, stroke.ink) && equalValue(cached.stroke.inkDynamics, stroke.inkDynamics) &&
       Boolean(cached.stroke.callout) === Boolean(stroke.callout) && sameColor(cached.stroke.callout?.color, stroke.callout?.color) &&
       JSON.stringify(cached.stroke.originIds) === JSON.stringify(stroke.originIds) &&
        cached.stroke.ellipseId === stroke.ellipseId && cached.stroke.ellipseGrowthBound === stroke.ellipseGrowthBound &&
        cached.stroke.manualTransform === stroke.manualTransform &&
       cached.stroke.checkboxId === stroke.checkboxId &&
      equalValue(cached.stroke.ellipseExclusions, stroke.ellipseExclusions) &&
      equalValue(cached.stroke.primitiveSources, stroke.primitiveSources) &&
      equalValue(cached.stroke.originalStrokes, stroke.originalStrokes) &&
      equalValue(cached.stroke.checkbox, stroke.checkbox) &&
      equalValue(cached.stroke.symbol, stroke.symbol) && equalValue(cached.stroke.arrow, stroke.arrow)) {
      byId.set(stroke.id, cached.stroke);
      continue;
    }
    const points = yield* unpackPoints(packed.samples,stroke);
    const { moves: ignored, ...metadata } = stroke;
    byId.set(stroke.id, { ...metadata, points });
  }
  if (previous) {
    const prior=new Map(previous);
    previous.clear();
    for (const [id, input] of byId){
      const old=prior.get(id)?.stroke;
      const stroke=old&&(sameRecord(old,input)||equalValue(old,input))?old:{...input};
      byId.set(id,stroke);
      previous.set(id, { version: versions.get(id)??prior.get(id)?.version, input, stroke, points: stroke.points });
      if (previous.size%128===0) yield;
    }
  }
  const nodes=[];
  for (const node of packed.nodes) {
    nodes.push({...node,strokes:node.strokes.map(id=>byId.get(id))});
    if (nodes.length%128===0) yield;
  }
  return { fieldState: packed.fieldState, canvas: packed.canvas, canvasModeStored: packed.canvasModeStored === true, separations: packed.separations || [], strokeLinks:packed.strokeLinks || [], fileLinks:packed.fileLinks || [], webLinks:packed.webLinks || [], strokeTags:packed.strokeTags || [], strokeWidthModifiers:packed.strokeWidthModifiers || [], strokeColorGroups:packed.strokeColorGroups || [], flashcards:packed.flashcards || [],
    markdownEmbeds: packed.markdownEmbeds || [], contentReserves: packed.contentReserves || [], retainedStrokeIds: packed.retainedStrokeIds || [], wetStrokes: packed.wetStrokes.map((id) => byId.get(id)),
    recognitionProfile: packed.recognitionProfile, nodes };
}

// Large cold packets contain substantial geometry in originalStrokes, symbols
// and VDBs too. Split those records before structured cloning on the UI thread.
function* transferSteps(request, send) {
  const packet = request.packed;
  for (const key of ['strokes','nodes']) {
    const list = packet[key];
    if (list.length <= 64) continue;
    for (let i=0; i<list.length; i+=48) {
      send(key,list.slice(i,i+48));
      yield;
    }
    packet[key] = [];
  }
  // A pen profile may share its calibration with the current preferences, or
  // carry older samples of its own. Only replace arrays on the wire copies.
  const batches = new Map();
  for (const [owner,field] of [[request,'options'],[packet,'recognitionProfile']]) {
    for (const key of ['samples','defaultTemplates']) {
      const profile = owner[field], list = profile?.symbols?.[key];
      if (!Array.isArray(list) || list.length <= 8) continue;
      let part = batches.get(list);
      if (!part) {
        part = `${field}.${key}`;
        batches.set(list,part);
        for (let i=0; i<list.length; i+=8) {
          send(part,list.slice(i,i+8));
          yield;
        }
      }
      (request.calibration ||= []).push([field,key,part]);
      owner[field] = {...profile,symbols:{...profile.symbols,[key]:[]}};
    }
  }
  return request;
}

function restoreLists(request, lists) {
  for (const key of ['strokes','nodes']) if (lists[key]) request.packed[key] = lists[key];
  for (const [field,key,part] of request.calibration || []) {
    const owner = field === 'options' ? request : request.packed;
    owner[field].symbols[key] = lists[part];
  }
}

module.exports = { packState, packStateSteps, transferSteps, restoreLists, unpackState, unpackStateSteps, metadataKeys, stageAppend };
