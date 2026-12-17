const { GraphiteEngine } = require("./index");
const { unpackStateSteps, metadataKeys } = require("./background-state");
const { cooperate, Cancelled, equalValue } = require("./cooperative");
const { isImmutableSettings, freezeSettings } = require('./immutable-settings');
const descriptor = node => ({...node,strokes:node.strokes.map(s=>s.id)});

function createBackgroundProcessor({yieldTask,symbolMatcher}={}) {
 const previousStrokes = new Map();
 let engine, optionsKey, requestedOptions = {}, matcherGeneration = 0;
 return async ({ id, operation, options, packed, cancellation, isCancelled }) => {
  const receivedAt=performance.now();
  const signal=cancellation&&new Int32Array(cancellation);
  const cancelled=()=>isCancelled?.()||(signal&&Atomics.load(signal,0)!==0);
  // Finish accepting the input revision even if its computation was cancelled.
  // A subsequent delta may already refer to it, including its preferences.
  if(options)requestedOptions={...options};
  const schedule={budgetMs:yieldTask ? 3 : 4,yieldTask:yieldTask || (globalThis.scheduler?.yield ? ()=>globalThis.scheduler.yield() : undefined)};
  try {
    const state=await cooperate(unpackStateSteps(packed,previousStrokes),schedule);
    return await cooperate(processSteps(state),{...schedule,cancelled});
  } catch(error) {
    // A suspended rebuild or merge can leave a partial grid. Keep only the
    // accepted input, never resume an abandoned engine on the next request.
    engine=null;
    if(error instanceof Cancelled)return {id,cancelled:true};
    return {id,error:error.stack||String(error)};
  }
  function* processSteps(state) {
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
    const inputNodes=operation==='compile' && packed.revision ? new Map() : null;
    const beforeVdb=new Map(),beforeNodes=new Map();
    for(let i=0;i<state.nodes.length;i++) {
      const node=state.nodes[i],old=document.nodeIndex.get(node.id);
      if (inputNodes) inputNodes.set(node.id,descriptor(node));
      if (operation!=='compile') {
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
    const prepareAt=performance.now();
    const primitiveOnly=operation==="primitive-preview"||operation==="writing-preview";
    const changed=yield* engine.preparePrimitiveSteps({symbols:!primitiveOnly,
      writingOnly:operation==="writing-preview",final:operation==="compile"});
    const compileAt=performance.now();
    if(operation==="compile")yield* engine.pipeline.steps({prepare:false});
    if(cancelled())throw new Cancelled();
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
    if(operation==="compile") {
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
    const nodeVdb=operation!=='compile'?[]:undefined,nodeGeometry=nodeVdb?[]:undefined;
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
    // A loop can acquire its base descriptor without growing. Such an edit
    // still needs publishing, even though the recognizer reports zero fits.
    const previewDelta=nodeVdb && (changedStrokes.length || nodeGeometry.length || ownerUpdates.size || barriers ||
      Object.keys(updates).some(key=>key!=='wetStrokes' && key!=='canvasModeStored') || !equalValue(updates.wetStrokes,packed.wetStrokes));
    const result={id,changed:changed+(nodeVdb?.length||0) || (previewDelta ? 1 : 0),symbolChanged:engine.lastSymbolChange||0,changedIds:changedStrokes.map(s=>s.id),changedStrokes,
      symbolSuggestions:!primitiveOnly?engine.getSymbolSuggestions().map(({points,...item})=>item):undefined,
      state:updates,durationMs:performance.now()-prepareAt,
      timings:{unpackMs:prepareAt-receivedAt,prepareMs:compileAt-prepareAt,compileMs:performance.now()-compileAt,totalMs:performance.now()-receivedAt},
      diagnostics:{matcherGeneration,rankings:engine.symbolMatcher?.stats.rankings||0,features:engine.symbolMatcher?.stats.features||0,
        transferredPoints:packed.samples.length/4,transferredStrokes:packed.strokes.length,
        transferredNodes:packed.nodes.length,transferredProfile:!!packed.recognitionProfile,inputRevision:packed.revision},
      nodeVdb,nodeGeometry,
      grid:{delta:true,owners:ownerUpdates,barriers}};
    return result;
  }
 };
}
module.exports={createBackgroundProcessor};
