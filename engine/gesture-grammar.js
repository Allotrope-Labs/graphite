const {tokenizeGesture,gestureDistance,penPaths,samplePath}=require("./gesture-tokens");
const programs=require("./gesture-programs.json");
const {DEFAULT_TEMPLATES}=require("./symbol-catalog");
const training=require("./handwriting-profiles.json");
let shared;

function variants(sample) {
  const paths=penPaths(sample.strokes),spec=programs.symbols[sample.symbol]||{};
  const result=[paths];
  if(spec.reverse)result.push(paths.map(path=>path.slice().reverse()));
  if(spec.unorderedCanon&&paths.length>1){
    result.push(paths.slice().reverse(),paths.slice(1).concat([paths[0]]));
    result.push(paths.map(path=>path.slice().reverse()),paths.slice().reverse().map(path=>path.slice().reverse()));
  }
  return result;
}

function reference(sample,label,source,negative=false) {
  const trajectory=tokenizeGesture(sample.strokes);
  return trajectory?{label,source,negative,trajectory,id:sample.id}:null;
}

function trainingPrograms() {
  if(!shared)shared=training.templates.map(s=>reference(s,s.label,"training",s.negative)).filter(Boolean)
    .concat(DEFAULT_TEMPLATES.templates.flatMap(sample=>variants(sample).map(strokes=>
      reference({strokes},sample.symbol,"canon"))).filter(Boolean));
  return shared;
}

function properCrossing(a,b,c,d) {
  const dx=b.x-a.x,dy=b.y-a.y,ex=d.x-c.x,ey=d.y-c.y,den=dx*ey-dy*ex;
  if(Math.abs(den)<1e-8||Math.abs(den)/Math.max(1e-8,Math.hypot(dx,dy)*Math.hypot(ex,ey))<.25)return false;
  const u=((c.x-a.x)*ey-(c.y-a.y)*ex)/den,v=((c.x-a.x)*dy-(c.y-a.y)*dx)/den;
  // A crossing can fall exactly on a sampled vertex (notably the centre at
  // pen-down of the canonical eight). Near-tangent contacts do not count.
  return u>=-1e-6&&u<=1+1e-6&&v>=-1e-6&&v<=1+1e-6;
}

// Only unambiguous physical constraints are hard requirements. Learned drawing
// orders are evidence, not a mandate to write every letter the same way.
function gestureStructure(symbol,strokes) {
  const g=tokenizeGesture(strokes);
  if(!g)return false;
  if(programs.symbols[symbol]?.onePath&&g.paths.length!==1)return false;
  if(programs.symbols[symbol]?.rule==="root"){
    const p=g.paths[0].vertices;
    if(p.length<4||g.width<.45||g.height<.3)return false;
    // Optional small lead-in; down to the low tick, a dominant ascent, then
    // a real rightward overbar. A V, 7 or bare corner cannot supply all three.
    for(const vertices of [p,p.slice().reverse()])for(let i=1;i<vertices.length-2;i++)for(let j=i+1;j<vertices.length-1;j++){
      const start=vertices[0],low=vertices[i],high=vertices[j],end=vertices.at(-1);
      if(low.y-start.y>.12&&low.y-high.y>.45&&high.x-low.x>.08&&
        end.x-high.x>.2&&Math.abs(end.y-high.y)<.18&&low.y> end.y+.4)return true;
    }
    return false;
  }
  if(programs.symbols[symbol]?.rule==="figure-eight"){
    const p=samplePath(penPaths(strokes)[0],65).map(q=>({x:q.x/g.size,y:q.y/g.size}));
    if(!g.paths[0].closed||g.aspect<1.2||g.aspect>4.5||g.length<2)return false;
    // One continuous self-crossing loop with two lateral lobes, not two
    // separate circles, an open wave, a plain oval or a vertical digit eight.
    for(let i=1;i<p.length;i++)for(let j=i+3;j<p.length;j++){
      if(i===1&&j===p.length-1)continue;
      if(properCrossing(p[i-1],p[i],p[j-1],p[j])){
        const middle=p.slice(i,j),rest=p.slice(j).concat(p.slice(0,i));
        if(middle.length<5||rest.length<5)continue;
        const center=part=>part.reduce((sum,q)=>sum+q.x,0)/part.length;
        if(Math.abs(center(middle)-center(rest))>.23)return true;
      }
    }
    return false;
  }
  return true;
}

class GestureGrammar {
  constructor(settings={}) {
    const recent=samples=>{
      const counts=new Map();
      return (samples||[]).slice().reverse().filter(s=>{
        const count=counts.get(s.symbol)||0;counts.set(s.symbol,count+1);return count<30;
      }).map(s=>reference(s,s.symbol,s.source==="personal"?"personal":"recorded")).filter(Boolean);
    };
    this.references=trainingPrograms().concat(recent(settings.samples),recent(settings.defaultTemplates));
    this.labels=new Set(this.references.filter(r=>!r.negative).map(r=>r.label));
    this.cache=new WeakMap();
  }

  analyze(strokes) {
    const key=strokes.length===1?(strokes[0].points||strokes[0]):null;
    if(key&&this.cache.has(key))return this.cache.get(key);
    const trajectory=tokenizeGesture(strokes);
    if(!trajectory)return {ranked:[],trajectory:null};
    const shortlist=[];
    // Fast pruning: impossible path counts/aspects never enter the
    // dynamic aligner. References retain their actual pen order and direction.
    for(const ref of this.references){
      const other=ref.trajectory;
      if(other.paths.length!==trajectory.paths.length)continue;
      if(Math.abs(Math.atan(other.aspect)-Math.atan(trajectory.aspect))>.45)continue;
      let coarse=0;
      for(let i=0;i<trajectory.paths.length;i++){
        const a=trajectory.paths[i].sampled,b=other.paths[i].sampled;
        coarse+=Math.hypot(a[0].x-b[0].x,a[0].y-b[0].y)+Math.hypot(a.at(-1).x-b.at(-1).x,a.at(-1).y-b.at(-1).y);
      }
      coarse/=trajectory.paths.length*2;
      if(programs.symbols[ref.label]?.cyclic)coarse*=.4;
      if(coarse<.6)shortlist.push({ref,coarse});
    }
    const counts=new Map(),ranked=[];
    for(const {ref} of shortlist.sort((a,b)=>a.coarse-b.coarse)){
      const key=`${ref.label}:${ref.source}`;
      if((counts.get(key)||0)>=4)continue;counts.set(key,(counts.get(key)||0)+1);
      const score=gestureDistance(trajectory,ref.trajectory,{cyclic:programs.symbols[ref.label]?.cyclic});
      if(Number.isFinite(score))ranked.push({label:ref.label,negative:ref.negative,source:ref.source,distance:score,id:ref.id});
    }
    ranked.sort((a,b)=>a.distance-b.distance);
    const result={trajectory,ranked,positive:ranked.find(r=>!r.negative),negative:ranked.find(r=>r.negative)};
    if(key)this.cache.set(key,result);
    return result;
  }

  verify(symbol,strokes,analysis=this.analyze(strokes)) {
    if(!gestureStructure(symbol,strokes))return {status:"contradiction",factor:.45,reason:"structure",distance:Infinity};
    if(programs.symbols[symbol]?.contextOnly||!this.labels.has(symbol))return {status:"neutral",factor:1};
    const own=analysis.ranked.find(r=>!r.negative&&r.label===symbol);
    const rival=analysis.ranked.find(r=>r.negative||r.label!==symbol);
    const contradiction=rival&&rival.distance<.09&&(!own||own.distance>rival.distance+.06);
    return {status:contradiction?"contradiction":own?.distance<.13?"support":"neutral",
      factor:contradiction?.65:1,distance:own?.distance??Infinity,
      reason:contradiction?rival.label:undefined};
  }
}

module.exports={GestureGrammar,gestureStructure,trainingPrograms,programs};
