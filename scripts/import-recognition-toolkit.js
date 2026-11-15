// Offline, deterministic subset builder. Raw toolkit files never ship with the plugin.
// bun scripts/import-recognition-toolkit.js "C:/.../Graphite-Impoving-Toolkit" --inspect
// bun scripts/import-recognition-toolkit.js "C:/.../Graphite-Impoving-Toolkit"
const fs = require("fs"), path = require("path"), readline = require("readline");
const { prepare, metrics, pathsOf } = require("../engine/symbol-matcher");
const { ALL_SYMBOLS } = require("../engine/symbol-catalog");
const { writeFixture } = require("./fixture-data");
const root = process.argv[2];
if (!root) throw new Error("Supply the local toolkit directory.");
const inspect = process.argv.includes("--inspect");
const commands = {
  checkmark:"✓", times:"✗", square:"□", Box:"□", circ:"◦", bullet:"•", rightarrow:"→", to:"→", Rightarrow:"⇒", hookrightarrow:"↪",
  star:"★", ast:"*", triangle:"Δ", Delta:"Δ", lbrace:"{", rbrace:"}", textbraceleft:"{", textbraceright:"}", textnumbersign:"#",
  infty:"∞", int:"∫", sum:"∑", prod:"∏", sqrt:"√", partial:"∂", nabla:"∇", approx:"≈", neq:"≠", equiv:"≡", pm:"±",
  propto:"∝", angle:"∠", perp:"⊥", parallel:"∥", therefore:"∴", because:"∵", forall:"∀", exists:"∃", nexists:"∄",
  in:"∈", notin:"∉", subset:"⊂", supset:"⊃", cup:"∪", cap:"∩", emptyset:"∅", Leftrightarrow:"⇔",
  alpha:"α", beta:"β", gamma:"γ", lambda:"λ", mu:"μ", pi:"π", sigma:"σ", phi:"φ", theta:"θ", omega:"ω", Omega:"Ω", epsilon:"ε",
  leftarrow:"←", uparrow:"↑", downarrow:"↓", textless:"<", textgreater:">", land:"∧", lor:"∨", wedge:"∧", vee:"∨"
};
const hash = (text) => { let h=2166136261; for(const c of text) h=Math.imul(h^c.charCodeAt(0),16777619); return h>>>0; };
function compact(strokes) {
  if (!Array.isArray(strokes) || !strokes.length || strokes.length>8 || strokes.some(s=>!Array.isArray(s)||!s.length)) return null;
  const paths=pathsOf(strokes), box=metrics(paths);
  if(!Number.isFinite(box.size)||box.size<3||box.length/box.size>18) return null;
  const samples=prepare(paths).paths;
  return samples.map(s=>s.map(p=>[Math.round(p.x*10000)/100,Math.round(p.y*10000)/100]));
}
const pools=new Map(), counts=new Map();
function offer(label, strokes, source, id, negative=false, partition=null) {
  const clean=compact(strokes); if(!clean) return;
  const rank=hash(`${source}:${id}`), split=partition||(rank%5===0?"test":"train"), key=`${negative?"negative":"positive"}:${label}:${split}`;
  if(!pools.has(key))pools.set(key,[]);
  const pool=pools.get(key);pool.push({label,strokes:clean,source,id,rank});pool.sort((a,b)=>a.rank-b.rank);if(pool.length>96)pool.pop();
}
async function main() {
  let rows=0;
  for await (const line of readline.createInterface({input:fs.createReadStream(path.join(root,"detexify.sql")),crlfDelay:Infinity})) {
    const fields=line.split("\t");if(fields.length!==3||!/^\d+$/.test(fields[0]))continue;
    rows++;const key=fields[1];counts.set(key,(counts.get(key)||0)+1);
    if(inspect)continue;
    const name=key.replace(/^.*?-OT1-/,"").replace(/^_/,"");
    const label=commands[name]||(/^[0-9!?]$/.test(name)?name:null);
    const negative=/^[0-9]$/.test(name)||/^math(?:cal|frak|bb)\{[0123456789OIlSZB]\}$/.test(name);
    if(!label&&!negative)continue;
    try {offer(label||name,JSON.parse(fields[2].replace(/\\\\/g,"\\")),"detexify",fields[0],negative);}catch{}
  }
  if(inspect){console.log(JSON.stringify({rows,labels:counts.size,keys:[...counts].filter(([key])=>/[-_][0-9!?]$|right.*arrow|checkmark|brace|mathbb\{[012]\}/.test(key)),fonts:Object.entries(JSON.parse(fs.readFileSync(path.join(root,"hersheytext.json"),"utf8"))).map(([id,font])=>({id,name:font.name,count:font.chars.length}))}));return;}
  const fonts=JSON.parse(fs.readFileSync(path.join(root,"hersheytext.json"),"utf8"));
  const fontIds=Object.keys(fonts).filter(id=>/^(futural|futuram|timesi|timesib|timesr|timesrb|scriptc|scripts|cursive)$/.test(id));
  const fontKeys=fontIds.length?fontIds:Object.keys(fonts).filter(id=>/Sans|Serif|Script/.test(fonts[id].name));
  for(const fontId of fontKeys)for(const character of "0123456789OIlSZB") {
    // This JSON starts at ! (ASCII 33), not a space. Check against futural's
    // exclamation mark and 0/1/2 contours before assigning digit labels.
    const glyph=fonts[fontId].chars[character.charCodeAt(0)-33];if(!glyph)continue;
    const strokes=[];let current=null;
    for(const match of glyph.d.matchAll(/([ML])|(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)) {
      if(match[1]==="M"){current=[];strokes.push(current);}else if(match[2]&&current)current.push([Number(match[2]),Number(match[3])]);
    }
    // Three slants are derived font shapes, explicitly not handwritten samples.
    for(const slant of [-.12,0,.12])offer(character,strokes.map(s=>s.map(([x,y])=>[x+slant*y,y])),`hershey:${fontId}`,`${character}:${slant}`,true,
      ["futuram","scripts"].includes(fontId)?"test":"train");
  }
  // Pick geometrically diverse candidates from separate train/test reservoirs.
  function select(pool, limit) {
    const prepared=pool.map(item=>prepare(item.strokes).cloud.filter((_,i)=>i%3===0));
    const d=(a,b)=>a.reduce((sum,p)=>sum+Math.min(...b.map(q=>(p.x-q.x)**2+(p.y-q.y)**2)),0)/a.length;
    const selected=[],remaining=new Set(pool.map((_,i)=>i));
    const nearest=pool.map(()=>Infinity);
    while(remaining.size&&selected.length<limit){
      let best=remaining.values().next().value;
      for(const i of remaining)if(nearest[i]>nearest[best])best=i;
      selected.push(best);remaining.delete(best);
      for(const i of remaining)nearest[i]=Math.min(nearest[i],d(prepared[i],prepared[best])+d(prepared[best],prepared[i]));
    }
    return selected.map(i=>{const {rank,...item}=pool[i];return item;});
  }
  const training=[],testing=[];
  for(const [key,pool] of pools){const [kind,,split]=key.split(":");const limit=split==="test"?4:kind==="negative"?12:8;
    for(const item of select(pool,limit))(split==="test"?testing:training).push({...item,negative:kind==="negative"});}
  const metadata={version:1,selection:"Detexify: deterministic source-id hash split; diverse farthest-point subset; <=8 positive / 12 negative training and <=4 test per class. Hershey: whole futuram/scripts fonts held out, including all their slants.",sources:{detexifyRows:rows,detexifyLicense:"ODbL-1.0",detexifyUrl:"https://github.com/kirel/detexify-data",hersheyFonts:fontKeys,hersheyKind:"derived vector fonts, not handwriting"},counts:{training:training.length,testing:testing.length}};
  const active = new Set(ALL_SYMBOLS), runtime = training.filter(sample => sample.negative || active.has(sample.label));
  fs.writeFileSync(path.resolve(__dirname,"../engine/recognition-subset.json"),JSON.stringify({...metadata,
    runtimeSelection:"All negative guards and positive templates from the active symbol catalog only.",
    counts:{...metadata.counts,selectedTraining:training.length,training:runtime.length},templates:runtime})+"\n");
  writeFixture("recognition-heldout",{...metadata,templates:testing});
  console.log(JSON.stringify({...metadata,labels:[...new Set(training.map(s=>s.label))]}));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
