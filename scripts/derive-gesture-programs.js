// Read-only derivation report. Only runtime TRAINING records and canonical
// seeds are imported by the grammar; no heldout or live files enter this tool.
const {trainingPrograms,programs}=require("../engine/gesture-grammar");
const {createHash}=require("crypto");
const summary=process.argv.includes("--summary");
const refs=trainingPrograms(),symbols=Object.keys(programs.symbols).map(symbol=>{
  const positive=refs.filter(r=>r.label===symbol&&!r.negative);
  return {symbol,training:positive.filter(r=>r.source==="training").length,
    canon:positive.filter(r=>r.source==="canon").length,
    penCounts:[...new Set(positive.map(r=>r.trajectory.paths.length))].sort((a,b)=>a-b),
    ...(!summary?{tokenVariants:[...new Set(positive.map(r=>r.trajectory.paths.map(p=>p.tokens.join(" ")).join(" | ")))]}:{})};
});
console.log(JSON.stringify({version:programs.version,provenance:programs.provenance,
  digest:createHash("sha256").update(JSON.stringify(refs)).digest("hex"),
  training:refs.filter(r=>r.source==="training").length,
  canon:refs.filter(r=>r.source==="canon").length,
  negative:refs.filter(r=>r.negative).length,symbols},null,2));
