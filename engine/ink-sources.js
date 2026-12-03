// One lossless representation of pen-down sources for every automatic fit.
// These immutable arrays are never used as live recognition input after fitting.
function inkSources(strokes) {
  const byId=new Map();
  const visit=stroke=>{
    const sources=stroke.originalStrokes||stroke.symbol?.originalStrokes||stroke.primitiveSources;
    if(sources?.length){for(const source of sources)visit(source);return;}
    const {id,createdAt,startedAt,points,bbox,color,comment,originIds,ink,inkDynamics}=stroke;
    byId.set(id,{id,createdAt,startedAt,points,bbox,...(color?{color}:{}),...(comment?{comment:true}:{}),...(originIds?{originIds}: {}),
      ...(ink?{ink}:{}),...(inkDynamics?{inkDynamics}:{})});
  };
  for(const stroke of strokes)visit(stroke);
  return [...byId.values()].sort((a,b)=>a.createdAt-b.createdAt);
}
module.exports={inkSources};
