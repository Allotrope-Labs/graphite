const { GraphiteEngine } = require("./index");
const { unpackStateSteps, metadataKeys, stageAppend } = require("./background-state");
const { cooperate, Cancelled, equalValue } = require("./cooperative");
const { isImmutableSettings, freezeSettings } = require('./immutable-settings');
const { StrokeSpatialIndex } = require('./stroke-selection');
const { groupBounds } = require('./content-index');
const { computeBBox, unionBBox } = require('./geometry');
const descriptor = node => ({...node,strokes:node.strokes.map(s=>s.id)});

// A successful full merge with exactly one isolated fit leaves the rest of
// the page at a fixed point. Adding a disjoint barrier cannot introduce an
// overlap or a bridge. Keep uncut bounds as well as the displayed coverage.
function lineFit(result) {
  const {nodes,removedNodes}=result.state;
  const stroke=result.changedStrokes[0],node=nodes?.[0];
  return result.live && result.formatted && nodes.length===1 && !removedNodes.length &&
    result.changedStrokes.length===1 && node.primitive==='line' && stroke.primitive==='line' &&
    node.strokes.length===1 && node.strokes[0]===stroke.id && result.grid.barriers &&
    !result.state.wetStrokes.length && {node,stroke};
}

function fieldExtent(node) {
  let box=unionBBox(node.bbox,groupBounds(node));
  for(const stroke of node.strokes)box=unionBBox(box,stroke.bbox);
  return box;
}

function* indexSettledPage(document,fit,packed,options) {
  if(!fit || !packed.revision || packed.wetStrokes.length || packed.symbolSuggestions?.length ||
      options.arrowGestures || options.geometrySnap!==false || options.symbols?.enabled ||
      metadataKeys.some(k=>document[k]?.length) || document.nodes.at(-1)?.id!==fit.node.id)return;
  const spatial=new StrokeSpatialIndex([],128,box=>box),ids=new Set();
  for(const node of document.nodes){
    if(node.topology || !node.strokes.length || node.primitive && node.primitive!=='line')return;
    for(const s of node.strokes){
      if(s.recognitionPending || s.primitive && s.primitive!=='line' || s.symbol || s.arrow || s.ellipse ||
          s.checkbox || s.originIds || !s.points.length || ids.has(s.id))return;
      ids.add(s.id);
    }
    spatial.add(fieldExtent(node));
    yield;
  }
  return {fit,spatial,ids,barriers:new Set(document.barrierCells),canvas:packed.canvas,fields:packed.fieldState};
}

function createBackgroundProcessor({yieldTask,symbolMatcher}={}) {
 const previousStrokes = new Map();
 let engine, optionsKey, settled, requestedOptions = {}, matcherGeneration = 0;
 return async ({ id, operation, options, packed, cancellation, isCancelled }) => {
  const receivedAt=performance.now();
  const signal=cancellation&&new Int32Array(cancellation);
  const cancelled=()=>isCancelled?.()||(signal&&Atomics.load(signal,0)!==0);
  // Finish accepting the input revision even if its computation was cancelled.
  // A subsequent delta may already refer to it, including its preferences.
   if(options && !equalValue(requestedOptions,options))settled=null;
   if(options)requestedOptions={...options};
   const schedule={budgetMs:yieldTask ? 2 : 4,yieldTask:yieldTask || (globalThis.scheduler?.yield ? ()=>globalThis.scheduler.yield() : undefined)};
   try {
    const base=settled;
    settled=null;
    if(base && operation==='primitive-preview' && !cancelled() && equalValue(base.fields,packed.fieldState) &&
        equalValue(base.canvas,packed.canvas)){
      const staged=await cooperate(stageAppend(packed,previousStrokes,base.fit),schedule);
      if(staged && !cancelled()){
        const local=await cooperate(isolatedSteps(base,staged),schedule);
        if(local){
          staged.commit();
          if(cancelled())throw new Cancelled();
          return local;
        }
      }
    }
    const state=await cooperate(unpackStateSteps(packed,previousStrokes),schedule);
    return await cooperate(processSteps(state),{...schedule,cancelled});
  } catch(error) {
    // A suspended rebuild or merge can leave a partial grid. Keep only the
    // accepted input, never resume an abandoned engine on the next request.
    engine=settled=null;
    if(error instanceof Cancelled)return {id,cancelled:true};
    return {id,error:error.stack||String(error)};
  }
  function* isolatedSteps(base,staged) {
    const {node,stroke,profile}=staged, size=engine.document.cellSize;
    if(!stroke.recognitionPending || !stroke.pendingPrimitive || stroke.originalStrokes || stroke.originIds ||
        stroke.primitive || stroke.sketch || stroke.manualTransform || stroke.preserveInk || stroke.ellipseId ||
        node.topology || node.primitive || !node.vdb || !stroke.points.length || stroke.points.length>4096 ||
        base.ids.has(stroke.id) || !equalValue(stroke.bbox,computeBBox(stroke.points)))return;
    const field={...node,strokes:[{...stroke}]};
    const gap=Math.max(8,engine.document.paddingCells+2)*size;
    if(base.spatial.query(fieldExtent(field),gap).length)return;
    // Run the very same recognizer on a private field. A different kind of
    // fit (especially an enclosure) requires the ordinary dependency pass.
    const state={nodes:[field],wetStrokes:[],canvas:packed.canvas,fieldState:packed.fieldState,
      canvasModeStored:packed.canvasModeStored,recognitionProfile:profile};
    for(const key of metadataKeys)state[key]=[];
    const result=yield* processSteps(state,true);
    const fit=lineFit(result);
    if(!fit || fit.node.id!==node.id || !equalValue(fit.stroke.originalStrokes?.[0]?.points,stroke.points))return;
    const box=fieldExtent(engine.document.nodes[0]);
    if(base.spatial.query(box,gap).length)return;
    for(const key of result.grid.barriers)base.barriers.add(key);
    result.grid.barriers=new Set(base.barriers);
    delete result.state.nodeOrder;
    result.state.replaceAt=packed.appendOrder.offset;
    result.diagnostics.local=true;
    base.ids.add(stroke.id);base.spatial.add(box);base.fit=fit;settled=base;
    return result;
  }
  function* processSteps(state,isolated=false) {
    // Transport can omit unchanged preferences while a new wet packet carries
    // a different captured profile. Resolve that profile on every request.
    const currentOptions={...requestedOptions,...state.recognitionProfile};
    // Accuracy and calibration belong to the packet; master/mode switches
    // belong to the current user choice, including for an older saved packet.
    if(typeof requestedOptions.automaticFormatting==="boolean")currentOptions.automaticFormatting=requestedOptions.automaticFormatting;
    if(requestedOptions.symbols){
      const symbols=currentOptions.symbols, {mode,enabled}=requestedOptions.symbols;
      if (!symbols || mode!==symbols.mode || enabled!==symbols.enabled) {
        const effective={...symbols,mode,enabled};
        currentOptions.symbols=isImmutableSettings(symbols)?freezeSettings(effective):effective;
      }
    }
    // Canvas height and viewport extent cannot invalidate recognition geometry.
    if(!engine||!equalValue(optionsKey,currentOptions)){
       engine=new GraphiteEngine(currentOptions,{symbolMatcher});optionsKey=currentOptions;matcherGeneration++;
    }
    const document=engine.document;
    const live=document.liveFields && operation!=='compile';
    const fields=operation==='compile'||live;
    const inputNodes=fields && (packed.revision||live) ? new Map() : null;
    const beforeVdb=new Map(),beforeNodes=new Map();
    for(let i=0;i<state.nodes.length;i++) {
      const node=state.nodes[i],old=document.nodeIndex.get(node.id);
      if (inputNodes) inputNodes.set(node.id,descriptor(node));
      if (!fields) {
        beforeVdb.set(node.id,node.vdb);
        beforeNodes.set(node.id,{ellipse:node.ellipse,bbox:node.bbox,strokes:node.strokes.map(s=>s.id)});
      }
      if(old && equalValue(old,node))state.nodes[i]=old;
      if (i%64===0) yield;
    }
    const sameInk=state.wetStrokes.length===document.wetStrokes.length&&state.nodes.length===document.nodes.length&&
      state.wetStrokes.every((s,i)=>s===document.wetStrokes[i])&&state.nodes.every((n,i)=>n===document.nodes[i]);
     const oldCanvas=document.canvas;
     if(state.canvas)document.canvas={...state.canvas};
     document.canvasModeStored=state.canvasModeStored === true;
     const fieldChanged=state.fieldState&&!equalValue(require("./field-profile").documentFieldState(document),state.fieldState);
     if(fieldChanged){require("./field-profile").installFieldState(document,state.fieldState);engine.syncFieldOptions();}
     document.recognitionProfile=state.recognitionProfile;
    const paperChanged=["mode","cellSize","widthPx","marginPx"].some(k=>oldCanvas[k]!==document.canvas[k]);
    if (!sameInk) {document.wetStrokes=state.wetStrokes;document.nodes=state.nodes;}
    for(const key of metadataKeys)if(!equalValue(document[key],state[key]))document[key]=structuredClone(state[key]);
    if(!sameInk||paperChanged||fieldChanged)yield* document.rebuildGridSteps();
    engine.pipeline=engine.createPipeline();
    engine.setSymbolSuggestions(packed.symbolSuggestions||[]);
    const before=new Map();
    for (const stroke of document.getContentStrokes()) {
      before.set(stroke.id,{...stroke});
      if (before.size%128===0) yield;
    }
    const beforeGrid=new Map(document.grid.owners),beforeBarriers=document.barrierCells;
    const beforeCounts=live && document.barrierCounts;
    const prepareAt=performance.now();
    const primitiveOnly=operation==="primitive-preview"||operation==="writing-preview";
    const params={symbols:!primitiveOnly,writingOnly:operation==='writing-preview',final:operation==='compile'||operation==='settle'};
    if(live && document.wetStrokes.length)yield* require('./live-fields').publishLegacy(document);
    const changed=live ? yield* require('./live-fields').recognizeFields(engine,params) : yield* engine.preparePrimitiveSteps(params);
    const compileAt=performance.now();
    if(operation==="compile")yield* engine.pipeline.steps({prepare:false});
    if(!isolated && cancelled())throw new Cancelled();
    const changedStrokes=[];
    let count=0;
    for(const stroke of document.getContentStrokes()) {
      if(!equalValue(before.get(stroke.id),stroke))changedStrokes.push(stroke);
      if(++count%128===0)yield;
    }
    const updates={wetStrokes:document.wetStrokes.map(s=>s.id),canvasModeStored:document.canvasModeStored};
    for(const key of metadataKeys.filter(k=>!["contentReserves","retainedStrokeIds"].includes(k)))
      if(!equalValue(document[key],state[key]))updates[key]=document[key];
    // Reserve references are small but only sent if the operation changed them.
    const reserveRefs=reserves=>reserves.map(reserve=>({id:reserve.id,nodes:reserve.nodes.map(require("./retained-content").nodeReferences)}));
    if(!equalValue(reserveRefs(document.contentReserves),reserveRefs(state.contentReserves)))updates.reserveReferences=reserveRefs(document.contentReserves);
    if(fields) {
      updates.nodes=[];
      const edited = new Set(changedStrokes.map(s=>s.id));
      if (inputNodes) updates.nodeOrder=[];
      for (const field of document.nodes) {
        const node=descriptor(field);
        if (inputNodes) updates.nodeOrder.push(node.id);
        if (!inputNodes || node.strokes.some(id=>edited.has(id)) || !equalValue(node,inputNodes.get(node.id))) updates.nodes.push(node);
        inputNodes?.delete(node.id);
        if(++count%64===0)yield;
      }
      if (inputNodes) updates.removedNodes = [...inputNodes.keys()];
    }
    const nodeVdb=!fields?[]:undefined,nodeGeometry=nodeVdb?[]:undefined;
    if(nodeVdb) for (const node of document.nodes) {
      if(!equalValue(beforeVdb.get(node.id),node.vdb))nodeVdb.push([node.id,node.vdb]);
      const geometry={ellipse:node.ellipse,bbox:node.bbox,strokes:node.strokes.map(s=>s.id)};
      if(!equalValue(beforeNodes.get(node.id),geometry))nodeGeometry.push({id:node.id,...geometry,
        kind:node.kind,primitive:node.primitive,closed:node.closed,barrier:node.barrier});
      if(++count%64===0)yield;
    }
    const ownerUpdates=new Map();
    for (const id of new Set([...beforeGrid.keys(),...document.grid.owners.keys()])) {
      const cells=document.grid.owners.get(id);
      if (!equalValue(beforeGrid.get(id),cells))ownerUpdates.set(id,cells||new Set());
      if(++count%128===0)yield;
    }
    for(const [id] of nodeVdb||[])ownerUpdates.set(id,document.grid.owners.get(id)||new Set());
    const barriers=equalValue(beforeBarriers,document.barrierCells)?undefined:document.barrierCells;
    // Overlapping barriers can change multiplicity without changing the set
    // of blocked cells. Keep the renderer's growth index exact in both cases.
    let barrierCounts;
    if(beforeCounts && document.barrierCounts){
      barrierCounts=new Map();
      if(beforeCounts!==document.barrierCounts){
        for(const [key,n] of document.barrierCounts)if(beforeCounts.get(key)!==n)barrierCounts.set(key,n);
        for(const key of beforeCounts.keys())if(!document.barrierCounts.has(key))barrierCounts.set(key,0);
      }
    }
    // A loop can acquire its base descriptor without growing. Such an edit
    // still needs publishing, even though the recognizer reports zero fits.
    const previewDelta=nodeVdb && (changedStrokes.length || nodeGeometry.length || ownerUpdates.size || barriers ||
      Object.keys(updates).some(key=>key!=='wetStrokes' && key!=='canvasModeStored') || !equalValue(updates.wetStrokes,packed.wetStrokes));
    const liveDelta=live && (updates.nodes.length || updates.removedNodes.length || ownerUpdates.size || barriers);
    const result={id,live,formatted:live && !!changed,changed:changed+(nodeVdb?.length||0) || (liveDelta||previewDelta ? 1 : 0),symbolChanged:engine.lastSymbolChange||0,changedIds:changedStrokes.map(s=>s.id),changedStrokes,
      symbolSuggestions:!primitiveOnly?engine.getSymbolSuggestions().map(({points,...item})=>item):undefined,
      state:updates,durationMs:performance.now()-prepareAt,
      timings:{unpackMs:prepareAt-receivedAt,prepareMs:compileAt-prepareAt,compileMs:performance.now()-compileAt,totalMs:performance.now()-receivedAt},
      diagnostics:{appendOrder:true,matcherGeneration,rankings:engine.symbolMatcher?.stats.rankings||0,features:engine.symbolMatcher?.stats.features||0,
        transferredPoints:packed.samples.length/4,transferredStrokes:packed.strokes.length,
        transferredNodes:packed.nodes.length,transferredProfile:!!packed.recognitionProfile,inputRevision:packed.revision},
      nodeVdb,nodeGeometry,
       grid:{delta:true,owners:ownerUpdates,barriers,barrierCounts}};
    if(!isolated && operation==='primitive-preview' && !symbolMatcher){
      const fit=lineFit(result);
      if(fit && updates.nodeOrder?.length===state.nodes.length && updates.nodeOrder.every((id,i)=>state.nodes[i].id===id))
        settled=yield* indexSettledPage(document,fit,packed,currentOptions);
    }
    return result;
  }
 };
}
module.exports={createBackgroundProcessor};
