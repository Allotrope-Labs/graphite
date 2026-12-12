const { GraphiteEngine } = require("./index");
const { unpackState } = require("./background-state");
const { cooperate, Cancelled, equalValue } = require("./cooperative");
const metadataKeys=["separations","strokeLinks","fileLinks","strokeTags","strokeWidthModifiers",
  "strokeColorGroups","flashcards","markdownEmbeds","contentReserves","retainedStrokeIds"];

function createBackgroundProcessor({yieldTask,symbolMatcher}={}) {
 const previousStrokes = new Map();
 let engine, optionsKey, requestedOptions = {}, matcherGeneration = 0;
 return async ({ id, operation, options, packed, cancellation, isCancelled }) => {
  const receivedAt=performance.now();
  const signal=cancellation&&new Int32Array(cancellation);
  const cancelled=()=>isCancelled?.()||(signal&&Atomics.load(signal,0)!==0);
  try {
    if(options)requestedOptions=options;
    // Transport can omit unchanged preferences while a new wet packet carries
    // a different captured profile. Resolve that profile on every request.
    const currentOptions={...requestedOptions,...packed.recognitionProfile};
    // Accuracy and calibration belong to the packet; master/mode switches
    // belong to the current user choice, including for an older saved packet.
    if(typeof requestedOptions.automaticFormatting==="boolean")currentOptions.automaticFormatting=requestedOptions.automaticFormatting;
    if(requestedOptions.symbols)currentOptions.symbols={...currentOptions.symbols,
      mode:requestedOptions.symbols.mode,enabled:requestedOptions.symbols.enabled};
    const nextKey=JSON.stringify(currentOptions);
    // Canvas height and viewport extent cannot invalidate recognition geometry.
    if(!engine||optionsKey!==nextKey){
       engine=new GraphiteEngine(currentOptions,{symbolMatcher});optionsKey=nextKey;matcherGeneration++;
    }
    const unpackAt=performance.now(),state=unpackState(packed,previousStrokes),document=engine.document;
    const beforeVdb=new Map(state.nodes.map(node=>[node.id,node.vdb]));
    const previousNodes=new Map(document.nodes.map(node=>[node.id,node]));
    state.nodes=state.nodes.map(node=>{
      const old=previousNodes.get(node.id);
      if(!old||!equalValue(old,node))return node;
      return old;
    });
    const sameInk=state.wetStrokes.length===document.wetStrokes.length&&state.nodes.length===document.nodes.length&&
      state.wetStrokes.every((s,i)=>s===document.wetStrokes[i])&&state.nodes.every((n,i)=>n===document.nodes[i]);
     const oldCanvas=document.canvas;
     if(state.canvas)document.canvas={...state.canvas};
     document.canvasModeStored=state.canvasModeStored === true;
     const fieldChanged=state.fieldState&&!equalValue(require("./field-profile").documentFieldState(document),state.fieldState);
     if(fieldChanged){require("./field-profile").installFieldState(document,state.fieldState);engine.syncFieldOptions();}
     document.recognitionProfile=state.recognitionProfile;
    const paperChanged=["mode","cellSize","widthCells"].some(k=>oldCanvas[k]!==document.canvas[k]);
    document.wetStrokes=state.wetStrokes;document.nodes=state.nodes;
    for(const key of metadataKeys)if(!equalValue(document[key],state[key]))document[key]=state[key];
    if(!sameInk||paperChanged||fieldChanged)document.rebuildIndexesAndGrid();
    engine.pipeline=engine.createPipeline();
    engine.setSymbolSuggestions(packed.symbolSuggestions||[]);
    const before=new Map(document.getContentStrokes().map(stroke=>[stroke.id,{...stroke}]));
    const beforeGrid=new Map(document.grid.owners),beforeBarriers=document.barrierCells;
    const beforeNodes=new Map(document.nodes.map(node=>[node.id,{ellipse:node.ellipse,bbox:node.bbox,strokes:node.strokes.map(s=>s.id)}]));
    const prepareAt=performance.now();
    const primitiveOnly=operation==="primitive-preview"||operation==="writing-preview";
    const changed=await cooperate(engine.preparePrimitiveSteps({symbols:!primitiveOnly,
      writingOnly:operation==="writing-preview",final:operation==="compile"}),{cancelled,budgetMs:4,yieldTask});
    const compileAt=performance.now();
    if(operation==="compile")await cooperate(engine.pipeline.steps({prepare:false}),{cancelled,budgetMs:4,yieldTask});
    if(cancelled())throw new Cancelled();
    const changedStrokes=document.getContentStrokes().filter(stroke=>!equalValue(before.get(stroke.id),stroke));
    const updates={wetStrokes:document.wetStrokes.map(s=>s.id),canvasModeStored:document.canvasModeStored};
    for(const key of metadataKeys.filter(k=>!["contentReserves","retainedStrokeIds"].includes(k)))
      if(!equalValue(document[key],state[key]))updates[key]=document[key];
    // Reserve references are small but only sent if the operation changed them.
    const reserveRefs=reserves=>reserves.map(reserve=>({id:reserve.id,nodes:reserve.nodes.map(require("./retained-content").nodeReferences)}));
    if(!equalValue(reserveRefs(document.contentReserves),reserveRefs(state.contentReserves)))updates.reserveReferences=reserveRefs(document.contentReserves);
    if(operation==="compile")updates.nodes=document.nodes.map(node=>({...node,strokes:node.strokes.map(s=>s.id)}));
    const nodeVdb=operation!=="compile"?document.nodes.filter(node=>!equalValue(beforeVdb.get(node.id),node.vdb)).map(node=>[node.id,node.vdb]):undefined;
    const ownerUpdates=new Map([...new Set([...beforeGrid.keys(),...document.grid.owners.keys()])]
      .filter(id=>!equalValue(beforeGrid.get(id),document.grid.owners.get(id)))
      .map(id=>[id,document.grid.owners.get(id)||new Set()]));
    for(const [id] of nodeVdb||[])ownerUpdates.set(id,document.grid.owners.get(id)||new Set());
    const result={id,changed:changed+(nodeVdb?.length||0),symbolChanged:engine.lastSymbolChange||0,changedIds:changedStrokes.map(s=>s.id),changedStrokes,
      symbolSuggestions:!primitiveOnly?engine.getSymbolSuggestions().map(({points,...item})=>item):undefined,
      state:updates,durationMs:performance.now()-prepareAt,
      timings:{unpackMs:prepareAt-unpackAt,prepareMs:compileAt-prepareAt,compileMs:performance.now()-compileAt,totalMs:performance.now()-receivedAt},
      diagnostics:{matcherGeneration,rankings:engine.symbolMatcher?.stats.rankings||0,features:engine.symbolMatcher?.stats.features||0,
        transferredPoints:packed.samples.length/4,transferredStrokes:packed.strokes.length},
      nodeVdb,
      nodeGeometry:operation!=="compile"?document.nodes.filter(node=>!equalValue(beforeNodes.get(node.id),{
        ellipse:node.ellipse,bbox:node.bbox,strokes:node.strokes.map(s=>s.id)})).map(node=>({id:node.id,ellipse:node.ellipse,bbox:node.bbox,
          kind:node.kind,primitive:node.primitive,closed:node.closed,barrier:node.barrier,strokes:node.strokes.map(s=>s.id)})):undefined,
      grid:{delta:true,owners:ownerUpdates,
        barriers:equalValue(beforeBarriers,document.barrierCells)?undefined:document.barrierCells}};
    return result;
  } catch(error) {
    if(error instanceof Cancelled)return {id,cancelled:true};
    return {id,error:error.stack||String(error)};
  }
 };
}
module.exports={createBackgroundProcessor};
