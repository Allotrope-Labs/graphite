const { CATALOG, DEFAULT_TEMPLATES, enabledSymbols } = require("./symbol-catalog");
const {prepareCloud,matchCloud}=require("./point-cloud");
const {rejectsSymbol}=require("./ink-guard");
const subset=require("./recognition-subset.json");
const handwriting=require("./handwriting-profiles.json");
const { GestureGrammar, gestureStructure }=require("./gesture-grammar");
const { bulletMotion, MAX_BULLET_SIZE_PX }=require("./bullet-guard");
const { strokeDistance }=require("./geometry");
const { BoundedCache } = require("./bounded-cache");
const { replacementAllowed, doubleArrowStructure } = require("./symbol-admissibility");
let preparedHandwriting;
let preparedBraceReferences;
const BRACES = ["{", "}"];
// Suggestions extend ONLY the distance floor, never topology, context, size,
// negative-example or ambiguity gates. Keep the band deliberately narrow.
const suggestionLimit = limit => Math.min(limit * 1.08, limit + .006);

const POINTS = 48;
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const profileSizes=new Map();
for(const sample of handwriting.templates.filter(s=>!s.negative))profileSizes.set(sample.label,
  Math.max(profileSizes.get(sample.label)||0,metrics(pathsOf(sample.strokes)).size));

function pathsOf(strokes) {
  const paths=[];
  for(const stroke of strokes){
    let path=[];
    for(const point of stroke.points||stroke){
      if(point.move&&path.length){paths.push(path);path=[];}
      path.push(Array.isArray(point)?{x:point[0],y:point[1]}:{x:point.x,y:point.y});
    }
    if(path.length)paths.push(path);
  }
  return paths;
}

function metrics(paths) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, length = 0;
  for (const path of paths) for (let i = 0; i < path.length; i += 1) {
    const point = path[i];
    minX = Math.min(minX, point.x); minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y);
    if (i) length += distance(path[i - 1], point);
  }
  const width = maxX - minX, height = maxY - minY;
  return { minX, minY, maxX, maxY, width, height, length, size: Math.max(width, height),
    aspect: width / Math.max(height, 0.001) };
}

// Resample each pen-down path separately: pen-up gaps never become ink. Short
// dot strokes receive samples too (important for !, ?, ∴ and ∵).
function resample(path, count) {
  if (path.length === 1) return Array.from({ length: count }, () => ({ ...path[0] }));
  const lengths = [0];
  for (let i = 1; i < path.length; i += 1) lengths.push(lengths[i - 1] + distance(path[i - 1], path[i]));
  const total = lengths.at(-1);
  let segment = 1;
  return Array.from({ length: count }, (_, index) => {
    const target = total * index / Math.max(1, count - 1);
    while (segment < lengths.length - 1 && lengths[segment] < target) segment += 1;
    const a = path[Math.max(0, segment - 1)], b = path[Math.min(segment, path.length - 1)];
    const fraction = (target - lengths[Math.max(0, segment - 1)]) / (lengths[segment] - lengths[segment - 1] || 1);
    return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
  });
}

function prepare(strokes) {
  const paths = pathsOf(strokes), box = metrics(paths);
  if (!paths.length || !Number.isFinite(box.size)) return null;
  const lengths = paths.map((path) => path.reduce((sum, point, i) => sum + (i ? distance(path[i - 1], point) : 0), 0));
  const counts = paths.map(() => 2);
  for (let remaining = POINTS - counts.length * 2; remaining > 0; remaining -= 1) {
    let best = 0;
    for (let i = 1; i < paths.length; i += 1) if (lengths[i] / counts[i] > lengths[best] / counts[best]) best = i;
    counts[best] += 1;
  }
  // Uniform scaling is deliberate: it preserves the original aspect ratio,
  // particularly for very narrow strokes, instead of inflating noise to a square.
  const scale = Math.max(box.size, 0.001);
  const sampled = paths.map((path, i) => resample(path, counts[i]).map((point) => ({
    x: (point.x - (box.minX + box.maxX) / 2) / scale,
    y: (point.y - (box.minY + box.maxY) / 2) / scale
  })));
  const cloud = sampled.flatMap((path, stroke) => path.map((point, index) => {
    const a = path[Math.max(0, index - 1)], b = path[Math.min(path.length - 1, index + 1)];
    const u = distance(a, point), v = distance(point, b);
    const cosine = u * v > 1e-8 ? clamp(((point.x - a.x) * (b.x - point.x) + (point.y - a.y) * (b.y - point.y)) / (u * v), -1, 1) : 1;
    return { ...point, stroke, turn: Math.acos(cosine) / Math.PI };
  }));
  const ordered = sampled.map((path) => resample(path, 16));
  return { paths: sampled, cloud, ordered, box };
}

// Match complete pen paths, allowing their order and drawing direction to
// change. A cloud alone can match a long vertical line to ! by ignoring the dot.
function pathDistance(candidate, reference, angle = 0) {
  if (candidate.paths.length !== reference.paths.length || candidate.paths.length > 6) return null;
  const costs = candidate.ordered.map((path) => reference.ordered.map((target) => {
    const rotated = path.map((point) => rotate(point, angle));
    const closed = distance(path[0], path.at(-1)) < 0.18 && distance(target[0], target.at(-1)) < 0.18;
    let best = Infinity;
    for (const reverse of [false, true]) for (let shift = 0; shift < (closed ? target.length : 1); shift += 1) {
      let sum = 0;
      for (let i = 0; i < rotated.length; i += 1) sum += distance(rotated[i], target[(shift + (reverse ? target.length - 1 - i : i)) % target.length]);
      best = Math.min(best, sum / rotated.length);
    }
    return best;
  }));
  const memo = new Map();
  const assign = (index, mask) => {
    if (index === costs.length) return 0;
    if (memo.has(mask)) return memo.get(mask);
    let best = Infinity;
    for (let j = 0; j < costs.length; j += 1) if (!(mask & (1 << j))) best = Math.min(best, costs[index][j] + assign(index + 1, mask | (1 << j)));
    memo.set(mask, best); return best;
  };
  return assign(0, 0) / costs.length;
}

function hasPunctuationDot(paths, box) {
  if (paths.length !== 2) return false;
  const parts = paths.map((path) => metrics([path])).sort((a, b) => b.size - a.size);
  const [body, dot] = parts;
  return dot.size <= body.size * 0.5 && dot.minY >= body.minY + body.height * 0.65 &&
    dot.maxY >= body.maxY + box.size * 0.04 &&
    Math.abs((dot.minX + dot.maxX - body.minX - body.maxX) / 2) <= box.size * 0.35;
}

function templatePaths(sample) {
  const paths = pathsOf(sample.strokes);
  if (["!", "?", "∴", "∵", ":", "∄"].includes(sample.symbol) || paths.length < 2) return paths;
  // A few old recordings include a distant isolated pen tap. Ignore
  // it in the in-memory training geometry, retaining the stored sample verbatim.
  return paths.filter((path, i) => {
    const part = metrics([path]);
    if (part.size > 3 || part.length > 5) return true;
    const others = metrics(paths.filter((_, j) => i !== j));
    const gap = Math.hypot(Math.max(0, part.minX - others.maxX, others.minX - part.maxX),
      Math.max(0, part.minY - others.maxY, others.minY - part.maxY));
    return gap <= others.size * 0.5;
  });
}

function isPlainLine(paths, box) {
  if (paths.length !== 1 || box.length < 1) return false;
  const path = paths[0], a = path[0], b = path.at(-1), chord = distance(a, b);
  if (chord < box.size * 0.8 || box.length > chord * 1.3) return false;
  return path.every((point) => Math.abs((b.x - a.x) * (point.y - a.y) -
    (b.y - a.y) * (point.x - a.x)) / chord < box.size * 0.035);
}

// A short approximation bar has one crest and trough, rather than a repeated
// geometric wave. Detrend its own endpoints so modest lean and unequal heights
// don't need a near-perfect match to one canonical two-bar cloud.
function approximationBar(path) {
  const box=metrics([path]);
  if(box.width<3||box.width<box.height*1.35||box.length>box.width*2.5)return false;
  const sampled=resample(path,49),p=sampled[0].x>sampled.at(-1).x?sampled.reverse():sampled;
  const a=p[0],b=p.at(-1),dx=b.x-a.x;
  if(dx<box.width*.7||Math.abs(b.y-a.y)>dx*.45)return false;
  let backward=0;
  for(let i=1;i<p.length;i++)backward+=Math.max(0,p[i-1].x-p[i].x);
  if(backward>box.width*.25)return false;
  const residual=p.map(q=>q.y-a.y-(q.x-a.x)*(b.y-a.y)/dx);
  if(Math.min(...residual)>-box.width*.025||Math.max(...residual)<box.width*.025||
    Math.max(...residual)-Math.min(...residual)<box.width*.1)return false;
  let direction=0,extreme=residual[0],turns=0;
  const threshold=Math.max(box.width*.025,(Math.max(...residual)-Math.min(...residual))*.2);
  for(const value of residual){
    if(!direction){if(Math.abs(value-extreme)>threshold){direction=Math.sign(value-extreme);extreme=value;}}
    else if((value-extreme)*direction>=0)extreme=value;
    else if(Math.abs(value-extreme)>threshold){turns++;direction=-direction;extreme=value;}
  }
  return turns>=1&&turns<=3;
}

function approximationPair(paths,box) {
  if(paths.length!==2||!paths.every(approximationBar))return false;
  const bars=paths.map(path=>({path,box:metrics([path])})).sort((a,b)=>(a.box.minY+a.box.maxY)-(b.box.minY+b.box.maxY));
  const [a,b]=bars,overlap=Math.min(a.box.maxX,b.box.maxX)-Math.max(a.box.minX,b.box.minX);
  const gap=(b.box.minY+b.box.maxY-a.box.minY-a.box.maxY)/2;
  if(Math.min(a.box.width,b.box.width)<box.width*.5||overlap<Math.min(a.box.width,b.box.width)*.55||
    gap<box.width*.08||gap>box.width*.85)return false;
  // Check separation across the shared horizontal span, not bounding boxes:
  // unequal wave amplitudes may overlap in Y while their actual ink stays apart.
  const yAt=(path,x)=>{
    for(let i=1;i<path.length;i++){
      const p=path[i-1],q=path[i];
      if(x>=Math.min(p.x,q.x)&&x<=Math.max(p.x,q.x)&&Math.abs(q.x-p.x)>1e-6)
        return p.y+(q.y-p.y)*(x-p.x)/(q.x-p.x);
    }
    return null;
  };
  for(let i=1;i<16;i++){
    const x=Math.max(a.box.minX,b.box.minX)+overlap*i/16,ay=yAt(a.path,x),by=yAt(b.path,x);
    if(ay===null||by===null||by-ay<box.width*.025)return false;
  }
  return true;
}

// A connected asterisk may retrace between its arms without lifting the pen.
// Require a real interior crossing with substantial ink before, between and
// after the visits; a V, isolated cross, oval or tiny pen wobble is insufficient.
function continuousAsterisk(paths,box) {
  if(paths.length!==1||box.aspect<.25||box.aspect>2.5||box.length<box.size*2.1||box.length>box.size*6)return false;
  const p=resample(paths[0],65);
  for(let i=1;i<p.length;i++)for(let j=i+5;j<p.length;j++){
    const a=p[i-1],b=p[i],c=p[j-1],d=p[j];
    const dx=b.x-a.x,dy=b.y-a.y,ex=d.x-c.x,ey=d.y-c.y,den=dx*ey-dy*ex;
    if(Math.abs(den)/Math.max(1e-8,Math.hypot(dx,dy)*Math.hypot(ex,ey))<.35)continue;
    const t=((c.x-a.x)*ey-(c.y-a.y)*ex)/den,u=((c.x-a.x)*dy-(c.y-a.y)*dx)/den;
    if(t<0||t>1||u<0||u>1)continue;
    const x=a.x+t*dx,y=a.y+t*dy;
    if(x<box.minX+box.width*.12||x>box.maxX-box.width*.12||y<box.minY+box.height*.18||y>box.maxY-box.height*.18)continue;
    if([p.slice(0,i),p.slice(i,j),p.slice(j)].every(part=>
      part.some(q=>Math.hypot(q.x-x,q.y-y)>box.size*.25)))return true;
  }
  return false;
}

function topologyCompatible(symbol, paths, box) {
  if (["⇒", "⇔"].includes(symbol)) return doubleArrowStructure(symbol, paths);
  if(["◦","•"].includes(symbol))return bulletMotion(paths).loop;
  if(symbol==="≈")return approximationPair(paths,box);
  if(["√","∞"].includes(symbol))return gestureStructure(symbol,paths);
  if(symbol==="∫"){
    if(paths.length!==1||box.height<box.width*1.15)return false;
    const path=paths[0];
    const sampled=resample(path,97),loops=new Set();
    for(let i=0;i<sampled.length-12;i++)for(let j=i+12;j<sampled.length;j++){
      if(distance(sampled[i],sampled[j])>box.size*.08)continue;
      const part=metrics([sampled.slice(i,j+1)]);
      if(part.height<box.height*.2||part.length<part.size*2.5||distance(sampled[i],sampled[j])>part.size*.25)continue;
      if(part.maxY<box.minY+box.height*.6)loops.add("top");
      if(part.minY>box.minY+box.height*.4)loops.add("bottom");
    }
    if(loops.size===2)return false;
    // A continuous open stem joins the two hooks. Two closed circles (even
    // stored in one stroke with pen lifts) cannot substitute for that stem.
    return Math.abs(path.at(-1).y-path[0].y)>box.height*.45&&
      distance(path[0],path.at(-1))>box.size*.55;
  }
  if(symbol==="∬"){
    if(paths.length!==2||!paths.every(p=>topologyCompatible("∫",[p],metrics([p]))))return false;
    const [a,b]=paths.map(p=>metrics([p])).sort((a,b)=>a.minX-b.minX);
    const height=Math.max(a.height,b.height),gap=(b.minX+b.maxX-a.minX-a.maxX)/2;
    return Math.min(a.height,b.height)>height*.6&&gap>height*.12&&gap<height*.85&&
      Math.min(a.maxY,b.maxY)-Math.max(a.minY,b.minY)>height*.65;
  }
  if(symbol==="✓"){
    if(paths.length!==1)return false;
    const p=resample(paths[0],49),bottom=p.reduce((best,q,i)=>q.y>p[best].y?i:best,0);
    if(bottom<6||bottom>p.length-7)return false;
    const [left,right]=[p[0],p.at(-1)].sort((a,b)=>a.x-b.x),tip=p[bottom];
    const short=tip.y-left.y,long=tip.y-right.y;
    // r has a stem/shoulder, not a downward then upward pair of check arms.
    // Symmetric V is a letter; a check has a shorter left arm.
    return tip.x>=left.x-box.width*.08&&tip.x<right.x-box.width*.1&&
      short>box.height*.12&&long>box.height*.45&&short<long*.82;
  }
  if(symbol==="∀"){
    // A V is incomplete without a real crossbar. Look at separated pen
    // segments too, so drawing the complete sign in one stroke remains valid.
    return paths.some(path=>{
      const p=resample(path,65);
      for(let i=0;i<p.length-4;i++)for(let j=i+4;j<p.length;j++){
        const a=p[i],b=p[j],y=(a.y+b.y)/2,dx=Math.abs(b.x-a.x);
        if(dx<box.width*.28||Math.abs(b.y-a.y)>dx*.3||y<box.minY+box.height*.18||y>box.minY+box.height*.8)continue;
        if(Math.min(a.x,b.x)>(box.minX+box.maxX)/2||Math.max(a.x,b.x)<(box.minX+box.maxX)/2)continue;
        if(p.slice(i,j+1).every(q=>Math.abs(q.y-y)<box.height*.09))return true;
      }
      return false;
    });
  }
  if(["≈","≠","#","*","⇒","⇔","∀","∅","→","←","↑","↓","↵"].includes(symbol)){
    // A pen-up lift may vary, but disconnected pieces of a word must not be
    // accepted as an arbitrary multi-stroke glyph on cloud similarity alone.
    const required={"≈":2,"≠":3,"#":4,"*":3,"⇒":3,"⇔":4};
    if(symbol==="*"&&paths.length===1)return continuousAsterisk(paths,box);
    if(required[symbol]&&paths.length<required[symbol])return false;
  }
  if (symbol === "≡") {
    if (paths.length !== 3) return false;
    const bars = paths.map(path=>({path,box:metrics([path])})).sort((a,b)=>a.box.minY-b.box.minY);
    for (const {path,box:bar} of bars) {
      const a=path[0],b=path.at(-1),chord=distance(a,b);
      if (Math.abs(b.y-a.y)>Math.abs(b.x-a.x)*.3 || chord<bar.length*.85 || bar.width<box.width*.55) return false;
      if (path.some(p=>Math.abs((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x))/Math.max(1,chord)>box.width*.1)) return false;
    }
    const widths=bars.map(bar=>bar.box.width),centers=bars.map(bar=>(bar.box.minY+bar.box.maxY)/2);
    const gaps=[centers[1]-centers[0],centers[2]-centers[1]];
    if (Math.max(...widths)>Math.min(...widths)*1.7 || Math.min(...gaps)<box.width*.06 ||
      Math.max(...gaps)>Math.min(...gaps)*2.6 ||
      Math.min(...bars.map(b=>b.box.maxX))-Math.max(...bars.map(b=>b.box.minX))<Math.min(...widths)*.55) return false;
  }
  if (symbol === "∑") {
    // A point cloud can confuse the top/bottom bars of an angular 2 (or Z)
    // with sigma. Sigma additionally turns right and back left at mid-height.
    // Check complete paths, independent of pen direction and minor tilt.
    const cusp = paths.some(path => {
      const sampled = resample(path, 33);
      for (let i = 3; i < sampled.length - 3; i++) {
        const point = sampled[i];
        if (point.y < box.minY + box.height * .2 || point.y > box.minY + box.height * .8) continue;
        if (point.x - Math.max(sampled[i-3].x, sampled[i+3].x) > box.width * .065&&
          Math.abs(sampled[i+3].y-sampled[i-3].y)>box.height*.16) return true;
      }
      return false;
    });
    if (!cusp) return false;
  }
  if (symbol === "#") {
    // A hash has four distinct crossings; two stems and one crossbar are
    // unfinished, even if a point cloud already resembles a training sample.
    const crossings = [], sampled = paths.map(path => resample(path, 24));
    for (let i = 0; i < sampled.length; i++) for (let j = i + 1; j < sampled.length; j++) {
      for (let a = 1; a < sampled[i].length; a++) for (let b = 1; b < sampled[j].length; b++) {
        const p = sampled[i][a - 1], q = sampled[j][b - 1];
        const rx = sampled[i][a].x - p.x, ry = sampled[i][a].y - p.y;
        const sx = sampled[j][b].x - q.x, sy = sampled[j][b].y - q.y, cross = rx * sy - ry * sx;
        if (Math.abs(cross) < 1e-8) continue;
        const t = ((q.x - p.x) * sy - (q.y - p.y) * sx) / cross;
        const u = ((q.x - p.x) * ry - (q.y - p.y) * rx) / cross;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const point = { x: p.x + rx * t, y: p.y + ry * t };
        if (crossings.every(other => distance(other, point) > box.size * .08)) crossings.push(point);
      }
    }
    if (crossings.length < 4) return false;
  }
  if (["Δ", "□", "■"].includes(symbol) && paths.length === 1 &&
    distance(paths[0][0], paths[0].at(-1)) > box.size * 0.45) return false;
  if (["{", "}"].includes(symbol)) {
    if (paths.length !== 1 || box.height < box.width) return false;
    // A brace protrudes OUT at mid-height; 3 bends IN between its two bowls.
    // Remove the end-to-end lean before comparing the middle with both
    // shoulders, so this is independent of pen direction and modest tilt.
    const sampled = resample(paths[0], 65), direction = symbol === "}" ? 1 : -1;
    const ends = [sampled[0], sampled.at(-1)].sort((a,b)=>a.y-b.y);
    if (ends[1].y-ends[0].y < box.height*.65) return false;
    const lean = (ends[1].x-ends[0].x)/(ends[1].y-ends[0].y);
    const outward = point=>direction*(point.x-lean*(point.y-box.minY));
    const band = (lo,hi)=>sampled.filter(point=>point.y>=box.minY+box.height*lo && point.y<=box.minY+box.height*hi);
    const middle=band(.32,.68),upper=band(.12,.3),lower=band(.7,.88);
    if (!middle.length || !upper.length || !lower.length) return false;
    const tip=Math.max(...middle.map(outward));
    // E's outer bars face the same way as its middle bar. A brace's central
    // point protrudes past the line joining its ends, even with a small lean.
    if(tip-Math.max(...ends.map(outward))<box.width*.08)return false;
    if (tip-Math.max(...upper.map(outward))<box.width*.06 ||
      tip-Math.max(...lower.map(outward))<box.width*.06) return false;
    const cusp=sampled.some((point,i)=>{
      if(i<4||i>=sampled.length-4||!middle.includes(point))return false;
      const a=sampled[i-4],b=sampled[i+4];
      if(outward(point)-Math.max(outward(a),outward(b))<=Math.max(box.width*.06,box.height*.015))return false;
      let before=i-1,after=i+1;
      // Inspect the shoulders, not just the tiny retraced tip. Natural braces
      // often move almost horizontally out and back at the centre; requiring
      // vertical progress inside that tip rejected even exact personal ink.
      // A little loop can return sideways before reaching either shoulder.
      // Leave the tip in BOTH dimensions instead of stopping inside that loop.
      while(before>0&&(outward(point)-outward(sampled[before])<box.width*.5||
        Math.abs(point.y-sampled[before].y)<box.height*.08))before--;
      while(after<sampled.length-1&&(outward(point)-outward(sampled[after])<box.width*.5||
        Math.abs(point.y-sampled[after].y)<box.height*.08))after++;
      const ys=sampled.slice(before,after+1).map(p=>p.y);
      return Math.max(...ys)-Math.min(...ys)>box.height*.1;
    });
    if(!cusp)return false;
  }
  return true;
}

function rotate(point, angle) {
  return { ...point, x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
    y: point.x * Math.sin(angle) + point.y * Math.cos(angle) };
}

// $P+ point-cloud distance with turning-angle features, bidirectional coverage
// and unmatched-point recovery. It is independent of stroke order/direction.
function cloudDistance(a, b) {
  function directed(source, target) {
    const matched = new Set();
    let sum = 0;
    for (const point of source) {
      let best = Infinity, selected = 0;
      for (let i = 0; i < target.length; i += 1) {
        const score = Math.hypot(point.x - target[i].x, point.y - target[i].y, (point.turn - target[i].turn) * 0.12);
        if (score < best) { best = score; selected = i; }
      }
      matched.add(selected); sum += best;
    }
    for (let i = 0; i < target.length; i += 1) if (!matched.has(i)) {
      let best = Infinity;
      for (const point of source) best = Math.min(best, distance(point, target[i]));
      sum += best;
    }
    return sum / (source.length + target.length - matched.size);
  }
  return (directed(a, b) + directed(b, a)) / 2;
}

// Protractor angular distance for the ordered pen paths. The fitted rotation
// is clamped, never normalised to the first point/indicative angle.
function protractor(a, b, maxRotation) {
  if (a.cloud.length !== b.cloud.length || a.paths.length !== b.paths.length) return null;
  let dot = 0, cross = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.cloud.length; i += 1) {
    const p = a.cloud[i], q = b.cloud[i];
    dot += p.x * q.x + p.y * q.y;
    cross += p.x * q.y - p.y * q.x;
    normA += p.x * p.x + p.y * p.y; normB += q.x * q.x + q.y * q.y;
  }
  const angle = clamp(Math.atan2(cross, dot), -maxRotation, maxRotation);
  const similarity = (dot * Math.cos(angle) + cross * Math.sin(angle)) / Math.sqrt(normA * normB || 1);
  return Math.acos(clamp(similarity, -1, 1)) / Math.PI;
}

function coarseDistance(a, b) {
  let sum = 0;
  // Sample only the source, compare against the complete target. Sampling both
  // sides loses corners when stroke order changes and can prefer a wrong glyph.
  for (let i = 0; i < a.length; i += 4) {
    let best = Infinity;
    for (const point of b) best = Math.min(best, (a[i].x - point.x) ** 2 + (a[i].y - point.y) ** 2);
    sum += Math.sqrt(best);
  }
  return sum / Math.ceil(a.length / 4);
}

function bulletCandidate(box, cellSize, context, personal, fallbackSize) {
  const sizes = personal.map((sample) => {
    const value = metrics(pathsOf(sample.strokes));
    return value.size;
  }).sort((a, b) => a - b);
  const maxSize = sizes.length ? clamp(sizes[Math.floor(sizes.length / 2)] * 1.6, cellSize * 0.12,
    context.standaloneBullet ? cellSize*5 : cellSize*2) : Math.max(cellSize*.25,Math.min(cellSize*2,fallbackSize||0));
  const maxLength = personal.length ? Math.max(...personal.map((sample) => metrics(pathsOf(sample.strokes)).length)) * 1.6 : maxSize * 12;
  return context.bulletLead === true && box.size <= maxSize && box.length <= Math.max(3, maxLength) &&
    (box.size <= cellSize * 0.25 || box.length / box.size >= 3.4) &&
    (box.size < 1.5 || Math.min(box.width, box.height) / Math.max(box.size, 0.001) >= 0.25);
}

function isSimpleLoop(paths, box) {
  if (paths.length !== 1 || box.size < 1) return false;
  const path = paths[0];
  if (distance(path[0], path.at(-1)) > box.size * 0.2) return false;
  const area = Math.abs(path.reduce((sum, point, i) => {
    const next = path[(i + 1) % path.length]; return sum + point.x * next.y - point.y * next.x;
  }, 0)) / 2;
  return 4 * Math.PI * area / (box.length * box.length) > 0.86;
}

function isHollowBullet(paths,box) {
  if(paths.length!==1||box.size<1||Math.min(box.width,box.height)<box.size*.3)return false;
  const p=paths[0];
  if(distance(p[0],p.at(-1))>box.size*.3)return false;
  const area=Math.abs(p.reduce((sum,a,i)=>{const b=p[(i+1)%p.length];return sum+a.x*b.y-a.y*b.x;},0))/2;
  const circumference=Math.PI*Math.sqrt((box.width**2+box.height**2)/2);
  const roundness=4*Math.PI*area/(box.length*box.length);
  return area/(box.width*box.height)>.55&&roundness>.56&&box.length<circumference*1.3;
}

function profileTemplates() {
  return preparedHandwriting || (preparedHandwriting=handwriting.templates.map(sample=>({
    ...sample,prepared:prepare(sample.strokes)
  })).concat(DEFAULT_TEMPLATES.templates.map(sample=>({id:`canonical:${sample.symbol}`,label:sample.symbol,
    negative:false,canonical:true,prepared:prepare(sample.strokes)}))).filter(sample=>sample.prepared));
}

function profileTopology(symbol,paths,box) {
  if(symbol==="•")return bulletMotion(paths).loop;
  if(["{","}","□","Δ","∑","✓","∀","∫","∬","√","∞"].includes(symbol)&&!topologyCompatible(symbol,paths,box))return false;
  if(symbol==="#"&&paths.length!==4)return false;
  if(symbol==="□")return paths.length===1&&box.length>=box.size*2.4;
  if(symbol==="◦")return isHollowBullet(paths,box);
  if(symbol==="≈")return approximationPair(paths,box);
  if(symbol==="*"){
    if(paths.length!==3&&!(paths.length===1&&continuousAsterisk(paths,box)))return false;
    // Large crossed letterforms in the negative sheets share the same graph;
    // retain the measured writing scale as well as the normalized geometry.
    if(box.size>(profileSizes.get("*")||72)*1.7)return false;
    if(paths.length===1)return true;
    const ends=paths.map(p=>[p[0],p.at(-1)]);
    return ends.every(([a,b])=>distance(a,b)>box.size*.35)&&
      ends.every(([a,b])=>Math.hypot((a.x+b.x)/2-(box.minX+box.maxX)/2,(a.y+b.y)/2-(box.minY+box.maxY)/2)<box.size*.22);
  }
  if(["→","←","↑","↓","⇒","⇔"].includes(symbol)){
    // Heads need ink on BOTH sides of the shaft, not a lone hooked endpoint.
    // Project every point into the expected shaft direction.
    const vertical=["↑","↓"].includes(symbol),backward=["←","↑","↵"].includes(symbol);
    const all=paths.flat(),u=p=>(vertical?p.y:p.x)*(backward?-1:1),v=p=>vertical?p.x:p.y;
    const min=Math.min(...all.map(u)),max=Math.max(...all.map(u)),span=max-min;
    const tip=all.filter(p=>u(p)>max-span*.08),tipV=tip.reduce((s,p)=>s+v(p),0)/Math.max(1,tip.length);
    const wings=all.filter(p=>u(p)>max-span*.5&&u(p)<max-span*.08);
    if(!wings.length)return false;
    const lo=Math.min(...wings.map(v)),hi=Math.max(...wings.map(v));
    return tipV-lo>box.size*.055&&hi-tipV>box.size*.055;
  }
  return true;
}

function suggestionConnected(symbol, paths, box, cellSize) {
  // Deliberately disconnected operators retain their normal topology rules.
  // Other near-threshold glyphs must form one actual ink graph; two neighbouring
  // letters/stems cannot become a cross or a bent arrow just by cloud proximity.
  if (["≈", "≠", "⇒", "⇔", "∬"].includes(symbol) || paths.length < 2) return true;
  const reached = new Set([0]), tolerance = Math.min(cellSize * .2, box.size * .08);
  for (const i of reached) for (let j = 0; j < paths.length; j++) {
    if (!reached.has(j) && strokeDistance({ points: paths[i] }, { points: paths[j] }) <= tolerance) reached.add(j);
  }
  return reached.size === paths.length;
}

function profileDistance(candidate, reference, scaleInvariant = false) {
  const a=candidate.box,b=reference.box;
  const aspect=Math.abs(Math.atan(a.aspect)-Math.atan(b.aspect));
  if(aspect>.4)return Infinity;
  const ratio=(a.length/Math.max(1,a.size))/(b.length/Math.max(1,b.size));
  if(ratio<.6||ratio>1.65)return Infinity;
  let ordered=Infinity,cloud=Infinity;
  for(const angle of [0,-Math.PI/18,Math.PI/18]){
    const value=pathDistance(candidate,reference,angle);
    if(value!==null)ordered=Math.min(ordered,value);
    const rotated=candidate.cloud.map(p=>rotate(p,angle));
    cloud=Math.min(cloud,(coarseDistance(rotated,reference.cloud)+coarseDistance(reference.cloud,rotated))/2);
  }
  const spatial=Number.isFinite(ordered)?ordered*.45+cloud*.55:cloud+.055*Math.abs(candidate.paths.length-reference.paths.length);
  return spatial+aspect*.025+(scaleInvariant?0:Math.min(.06,Math.abs(Math.log(Math.max(1,a.size)/Math.max(1,b.size)))*.025));
}

// Keep the original proportions AND a transverse view. A narrow brace shares
// most of its long stem with 1/|; the second view makes the central excursion
// matter without stretching noise to an arbitrary square. Both positives and
// ordinary-ink competitors use exactly the same two views and scale-free score.
function braceViews(strokes, tall = false) {
  const paths=pathsOf(strokes);
  if(paths.length!==1)return null;
  if(tall){
    const box=metrics(paths);
    // A structural brace can span many text lines without wider hooks. Compare
    // its transverse shape at a bounded aspect in BOTH views and for every
    // positive/negative reference; don't turn its height into evidence for 1/|.
    const scale=Math.min(16,.6/Math.max(.001,box.aspect));
    const normalized=paths.map(path=>path.map(p=>({x:(p.x-box.minX)*scale,y:p.y-box.minY})));
    return {prepared:prepare(normalized.map(path=>path.map(p=>({x:p.x/3,y:p.y})))),transverse:prepare(normalized)};
  }
  return {prepared:prepare(paths),transverse:prepare(paths.map(path=>path.map(p=>({x:p.x*3,y:p.y}))))};
}

function braceReference(sample) {
  const views=braceViews(sample.strokes);
  return views?.prepared&&views.transverse?{label:sample.label||sample.symbol,negative:!!sample.negative,
    ...views,tall:braceViews(sample.strokes,true)}:null;
}

function braceReferences() {
  return preparedBraceReferences||(preparedBraceReferences=handwriting.templates.concat(subset.templates,
    DEFAULT_TEMPLATES.templates).map(braceReference).filter(Boolean));
}

class SymbolMatcher {
  constructor(settings = {}) {
    this.settings = settings;
    this.gestureMode = ["off","veto","soft"].includes(settings.gestureMode) ? settings.gestureMode : "veto";
    this.gestures = this.gestureMode === "off" ? null : new GestureGrammar(settings);
    this.sensitivity = Number.isFinite(settings.sensitivity) ? clamp(settings.sensitivity,.5,1) : .75;
    this.enabled = enabledSymbols(settings);
    // Keep every recorded example on disk. Bound the hot working set per glyph
    // so recording a large local sample library cannot multiply input cost.
    const counts = new Map();
    const personal = (settings.samples || []).filter(sample=>this.enabled.has(sample.symbol)).reverse().filter((sample) => {
      const count = counts.get(sample.symbol) || 0; counts.set(sample.symbol, count + 1); return count < 30;
    }).reverse();
    this.groupCache = new BoundedCache();
    this.featureCache = new BoundedCache(8192, 48 * 1024 * 1024);
    this.rankingCache = new BoundedCache(8192, 24 * 1024 * 1024);
    this.stats = { rankings: 0, features: 0 };
    this.pointIds = new WeakMap();
    this.nextPointId = 0;
    this.calibratedMaxSize = Math.max(0, ...personal.map((sample) => Math.min(320, metrics(pathsOf(sample.strokes)).size * 1.3)));
    if(settings.handwritingProfiles!==false)this.calibratedMaxSize=Math.max(this.calibratedMaxSize,
      ...[...profileSizes].filter(([label])=>this.enabled.has(label)).map(([,size])=>Math.min(320,size*1.3)));
    const circleSizes = personal.filter((sample) => sample.symbol === "◦").map((sample) => metrics(pathsOf(sample.strokes)).size).sort((a, b) => a - b);
    this.calibratedCircleSize = circleSizes.length ? Math.min(96, circleSizes[Math.floor(circleSizes.length / 2)] * 1.8) : 0;
    this.personalBullets = personal.filter((sample) => sample.symbol === "•");
    this.personalBulletProfiles=this.personalBullets.map(sample=>prepare(sample.strokes)).filter(Boolean);
    this.personalHollowProfiles=personal.filter(sample=>sample.symbol==="◦").map(sample=>prepare(sample.strokes)).filter(Boolean);
    const profileSize=label=>{
      const sizes=handwriting.templates.filter(s=>!s.negative&&s.label===label).map(s=>metrics(pathsOf(s.strokes)).size).sort((a,b)=>a-b);
      return sizes[Math.floor(sizes.length/2)]||0;
    };
    this.hollowBulletSize=settings.handwritingProfiles===false?0:profileSize("◦")*1.6;
    this.filledBulletSize=settings.handwritingProfiles===false?0:profileSize("•")*1.6;
    this.calibratedGap = settings.handwritingProfiles===false?0:32;
    const extraDefaults = settings.defaultTemplates || [];
    const recorded = subset.templates.filter(s=>!s.negative).map(s=>({symbol:s.label,strokes:s.strokes,source:"dataset"}));
    this.templates = DEFAULT_TEMPLATES.templates.concat(extraDefaults, recorded, personal).filter((sample) => this.enabled.has(sample.symbol) && sample.symbol !== "•")
      .map((sample) => ({ ...sample, prepared: prepare(templatePaths(sample)), personal: sample.source === "personal" })).filter((sample) => sample.prepared);
    this.cloudTemplates=this.templates.map(template=>({...template,label:template.symbol,prepared:prepareCloud(templatePaths(template))})).filter(s=>s.prepared);
    this.personalProfiles=this.templates.filter(template=>template.personal).map(template=>({
      label:template.symbol,id:template.id,personal:true,prepared:template.prepared
    }));
    this.braceReferences=braceReferences().filter(ref=>ref.negative||this.enabled.has(ref.label))
      .concat(personal.filter(sample=>BRACES.includes(sample.symbol)).concat(extraDefaults.filter(sample=>this.enabled.has(sample.symbol)))
        .map(braceReference).filter(Boolean));
    this.braceCache=new WeakMap();
    this.tallBraceCache=new WeakMap();
    this.personalMinSize = new Map();
    this.personalMaxSize = new Map();
    for (const template of this.templates) if (template.personal) this.personalMinSize.set(template.symbol,
      Math.min(this.personalMinSize.get(template.symbol) ?? Infinity, template.prepared.box.size * 0.25));
    for (const template of this.templates) if (template.personal) this.personalMaxSize.set(template.symbol,
      Math.max(this.personalMaxSize.get(template.symbol) || 0, template.prepared.box.size));
    this.fragmentTemplates = this.templates.filter(template => template.prepared.paths.length > 1 && template.source !== "dataset")
      .flatMap(template => templatePaths(template).map(path => prepare([path]))).filter(Boolean);
    this.pendingPaths = new WeakMap();
    this.partialGroups = [];
    for (const template of this.templates.filter(t => t.source !== "dataset")) {
      const paths = templatePaths(template);
      if (paths.length < 2 || paths.length > 6) continue;
      for (let mask = 1; mask < (1 << paths.length) - 1; mask++) {
        const prepared = prepare(paths.filter((_, i) => mask & (1 << i)));
        this.partialGroups.push({ symbol: template.symbol, prepared });
      }
    }
  }

  handwritingMatch(strokes, options = {}) {
    const ids=strokes.map(s=>{
      const points=s.points||s;if(!this.pointIds.has(points))this.pointIds.set(points,++this.nextPointId);
      return this.pointIds.get(points);
    });
    const key=`profile:${ids.join(",")}`;
    if(this.groupCache.has(key))return this.groupCache.get(key);
    const candidate=this.features(strokes).prepared;
    if(!candidate)return null;
    const shortlists={positive:[],negative:[]},box=candidate.box;
    const topology=new Map(),paths=pathsOf(strokes);
    for(const sample of profileTemplates()){
      if(!sample.negative&&!this.enabled.has(sample.label))continue;
      if(Math.abs(sample.prepared.paths.length-candidate.paths.length)>1)continue;
      if(!sample.negative&&!sample.canonical){
        if(!topology.has(sample.label))topology.set(sample.label,profileTopology(sample.label,paths,box));
        if(!topology.get(sample.label))continue;
      }
      if(Math.abs(Math.atan(box.aspect)-Math.atan(sample.prepared.box.aspect))>.4)continue;
      const coarse=(coarseDistance(candidate.cloud,sample.prepared.cloud)+coarseDistance(sample.prepared.cloud,candidate.cloud))/2;
      if(coarse>.13)continue;
      shortlists[sample.negative?"negative":"positive"].push({sample,coarse});
    }
    const ranked=[];
    for(const list of Object.values(shortlists)){
      const counts=new Map();
      const finalists=list.sort((a,b)=>a.coarse-b.coarse).filter(({sample})=>{
        const count=counts.get(sample.label)||0;counts.set(sample.label,count+1);return count<2;
      }).slice(0,10);
      for(const {sample} of finalists){
        const score=profileDistance(candidate,sample.prepared);
        ranked.push({label:sample.label,negative:sample.negative,distance:score,id:sample.id});
      }
    }
    ranked.sort((a,b)=>a.distance-b.distance);
    const positive=ranked.find(s=>!s.negative),negative=ranked.find(s=>s.negative);
    const result={positive,negative,ranked};
    this.groupCache.set(key,result);return result;
  }

  personalMatch(strokes, symbol) {
    const ids=strokes.map(s=>{
      const points=s.points||s;if(!this.pointIds.has(points))this.pointIds.set(points,++this.nextPointId);
      return this.pointIds.get(points);
    });
    const key=`personal:${symbol}:${ids.join(",")}`;
    if(this.groupCache.has(key))return this.groupCache.get(key);
    const candidate=this.features(strokes).prepared;
    if(!candidate||!profileTopology(symbol,pathsOf(strokes),candidate.box))return null;
    // A personal legacy winner has already passed size, structure, ambiguity
    // and ordinary-ink cloud guards. Compare ALL its recordings in the same
    // metric as the negative profiles instead of vetoing it with fixed seeds.
    let best=null;
    for(const reference of this.personalProfiles.filter(ref=>ref.label===symbol)){
      const score=profileDistance(candidate,reference.prepared);
      if(Number.isFinite(score)&&(!best||score<best.distance))best={
        label:symbol,distance:score,id:reference.id,personal:true
      };
    }
    this.groupCache.set(key,best);return best;
  }

  isPendingGroup(strokes, match) {
    if (match.source === "geometry") return false;
    if (match.distance < .003 && match.source === "personal") return false;
    const candidate = this.features(strokes).prepared;
    return this.partialGroups.some(({symbol, prepared: reference}) => {
      if (reference.paths.length !== candidate.paths.length) return false;
      if (symbol === match.symbol && match.distance < .003) return false;
      if (Math.abs(Math.atan(candidate.box.aspect) - Math.atan(reference.box.aspect)) > .1) return false;
      if (coarseDistance(candidate.cloud, reference.cloud) > .025) return false;
      return pathDistance(candidate, reference) < Math.max(.018, match.distance * .7);
    });
  }

  isPendingPath(stroke, primitive, cellSize) {
    if (stroke.primitive || primitive !== "line") return false;
    const cached = this.pendingPaths.get(stroke.points);
    if (cached?.cellSize === cellSize) return cached.pending;
    const box = metrics(pathsOf([stroke]));
    if (box.size > cellSize * 5) {
      this.pendingPaths.set(stroke.points, {cellSize,pending:false});
      return false;
    }
    const candidate = prepare([stroke]);
    const pending = !!candidate && this.fragmentTemplates.some(reference => {
      if (Math.abs(Math.atan(box.aspect) - Math.atan(reference.box.aspect)) > .16) return false;
      const ratio = box.length / box.size / (reference.box.length / reference.box.size);
      return ratio > .8 && ratio < 1.25 &&
        coarseDistance(candidate.cloud, reference.cloud) < .035 && pathDistance(candidate, reference) < .065;
    });
    this.pendingPaths.set(stroke.points, {cellSize,pending});
    return pending;
  }

  maxCircleSize(cellSize, useCalibration) {
    const limit = useCalibration ? Math.max(cellSize * .85, this.calibratedCircleSize,
      Math.min(cellSize * 1.75, this.hollowBulletSize)) : cellSize * .85;
    return Math.min(MAX_BULLET_SIZE_PX, limit);
  }

  reservesPrimitive(stroke, kind, cellSize) {
    if (stroke.primitive || stroke.preserveInk) return false;
    // Reserve ambiguous short glyph ink before any visible geometry is made.
    // Structural corners and repeated waves belong to geometry; a brace-like
    // cusp keeps its original ink until the symbol pass can decide.
    if (kind === "line") return !stroke.anchorStart && this.isPendingPath(stroke, kind, cellSize);
    const box = metrics(pathsOf([stroke]));
    if(kind==="wave"&&this.settings.handwritingProfiles!==false){
      const paths=pathsOf([stroke]);
      return ["{","}"].some(symbol=>this.enabled.has(symbol)&&topologyCompatible(symbol,paths,box))||
        (this.enabled.has("≈")&&box.size<=Math.max(cellSize*5,this.personalMaxSize.get("≈")||0)&&
          paths.length===1&&approximationBar(paths[0]));
    }
    if (kind === "rectangle") return this.enabled.has("□") && box.aspect > .7 && box.aspect < 1.4 &&
      box.size <= Math.max(cellSize * 2.5, Math.min(cellSize * 5, (this.personalMaxSize.get("□") || 0) * 1.3));
    if (kind === "ellipse") return this.enabled.has("◦") && box.size <= this.maxCircleSize(cellSize, true);
    if(kind==="angle"&&this.settings.handwritingProfiles!==false){
      const profile=this.handwritingMatch([stroke]);
      return profile?.positive?.label==="∠"&&profile.positive.distance<.07&&
        (!profile.negative||profile.positive.distance+.012<profile.negative.distance);
    }
    return false;
  }

  recognizeGroup(strokes, options) {
    const ids = strokes.map((stroke) => {
      const points = stroke.points || stroke;
      if (!this.pointIds.has(points)) this.pointIds.set(points, ++this.nextPointId);
      return this.pointIds.get(points);
    });
    const key = `${ids.join(",")}:${strokes.map(s=>!!s.writingText)}:${options.cellSize}:${options.inWord}:${options.groupWriting}:${options.bulletIntent}:${options.bulletLead}:${options.inferredBullet}:${options.isolated}:${options.bulletOnly}:${options.standaloneBullet}:${!!options.nearThreshold}`;
    if (this.groupCache.has(key)) return this.groupCache.get(key);
    const result = this.recognize(strokes, options);
    this.groupCache.set(key, result);
    return result;
  }

  recognizeCandidate(strokes, options) {
    const recognized = this.recognizeGroup(strokes, options);
    if (recognized) return recognized;
    const match = this.recognizeGroup(strokes, { ...options, nearThreshold: true });
    if (!match?.nearThreshold) return null;
    const paths = pathsOf(strokes), box = metrics(paths);
    if (!topologyCompatible(match.symbol, paths, box) || !profileTopology(match.symbol, paths, box) ||
        !suggestionConnected(match.symbol, paths, box, options.cellSize || 32)) return null;
    // A near miss needs affirmative separation from ordinary ink. A negative
    // veto or a competing glyph cannot be rescued by asking for confirmation.
    const profile = this.handwritingMatch(strokes);
    const own = BRACES.includes(match.symbol) ? null : this.personalMatch(strokes, match.symbol);
    const positive = Math.min(own?.distance ?? Infinity,
      ...((profile?.ranked || []).filter(p => !p.negative && p.label === match.symbol).map(p => p.distance)));
    if (profile?.negative && (!Number.isFinite(positive) || positive + .012 >= profile.negative.distance)) return null;
    if (profile?.ranked.some(p => !p.negative && p.label !== match.symbol && p.distance <= positive + .012)) return null;
    const cloud = matchCloud(prepareCloud(strokes), this.cloudTemplates.filter(ref => ref.symbol === match.symbol), 4)[0];
    if (rejectsSymbol(strokes, cloud?.distance ?? match.distance, match.source === "personal" || match.source === "brace")) return null;
    if (this.gestures?.verify(match.symbol, strokes).status === "contradiction") return null;
    return match;
  }

  isTallBrace(strokes, cellSize = 32) {
    if(this.settings.handwritingProfiles===false)return false;
    const paths=pathsOf(strokes),box=metrics(paths);
    return paths.length===1&&box.height>Math.max(cellSize*5,this.calibratedMaxSize)&&
      box.width>=cellSize*.18&&box.width<=Math.max(cellSize*5,this.calibratedMaxSize)&&box.height>=box.width*2&&
      BRACES.some(symbol=>this.enabled.has(symbol)&&topologyCompatible(symbol,paths,box));
  }

  isSymbolPair(a,b) {
    const pa=pathsOf([a]),pb=pathsOf([b]),ba=metrics(pa),bb=metrics(pb);
    if(pa.length!==1||pb.length!==1)return false;
    const straight=(p,box)=>distance(p[0],p.at(-1))>=box.length*.94;
    if(straight(pa[0],ba)&&straight(pb[0],bb))return true;
    if(["{","}"].some(symbol=>topologyCompatible(symbol,pa,ba)&&topologyCompatible(symbol,pb,bb)))return true;
    const integral=(paths,box)=>{
      if(!topologyCompatible("∫",paths,box))return false;
      const middle=resample(paths[0],33).filter(p=>p.y>box.minY+box.height*.25&&p.y<box.minY+box.height*.75);
      return middle.length>3&&Math.max(...middle.map(p=>p.x))-Math.min(...middle.map(p=>p.x))<box.width*.5;
    };
    return integral(pa,ba)&&integral(pb,bb);
  }

  recognize(strokes, options = {}) {
    const match=this.recognizeShape(strokes,options);
    if(match?.symbol&&!this.enabled.has(match.symbol))return null;
    if (!replacementAllowed(strokes, match, options)) return null;
    if (match && !["◦", "•"].includes(match.symbol) && !topologyCompatible(match.symbol, pathsOf(strokes), metrics(pathsOf(strokes)))) return null;
    // Apply the floor to every route, including exact/canonical legacy matches
    // and profile fallback, so a tiny letter fragment cannot bypass it.
    if(match&&BRACES.includes(match.symbol)&&metrics(pathsOf(strokes)).size<
      Math.max(options.cellSize||32,this.personalMinSize.get(match.symbol)||0))return null;
    if(match&&["◦","•"].includes(match.symbol)){
      const motion=bulletMotion(strokes,options.cellSize||32);
      if(!motion.loop&&!(match.symbol==="•"&&motion.tap))return null;
    }
    if(options.diagnostics||options.profileDiagnostics||!this.gestures||!match)return match;
    const gesture=this.gestures.verify(match.symbol,strokes);
    if(this.gestureMode==="veto"&&gesture.status==="contradiction")return null;
    const factor=this.gestureMode==="soft"?gesture.factor:1;
    return {...match,confidence:match.confidence*factor,
      distance:match.distance+(1-factor)*.04,gesture:{status:gesture.status,mode:this.gestureMode,reason:gesture.reason}};
  }

  recognizeShape(strokes, options = {}) {
    if (!strokes.length || strokes.length > 12) return null;
    if (options.inWord && !options.bulletLead) return null;
    if(!options.diagnostics&&!options.profileDiagnostics){
      const brace=this.recognizeBrace(strokes,options);
      if(brace)return brace;
    }
    if(!options.bulletOnly&&!options.diagnostics&&!options.profileDiagnostics&&this.enabled.has("≈")){
      const paths=pathsOf(strokes),box=metrics(paths);
      if(box.size<=Math.max((options.cellSize||32)*5,this.personalMaxSize.get("≈")||0)&&approximationPair(paths,box))
        return {symbol:"≈",source:"structure",distance:.025,confidence:.9};
    }
    if(!options.bulletOnly&&!options.diagnostics&&!options.profileDiagnostics&&this.enabled.has("∬")){
      const paths=pathsOf(strokes);
      if(topologyCompatible("∬",paths,metrics(paths))){
        const parts=paths.map(p=>this.recognize([p],{cellSize:options.cellSize,isolated:true}));
        if(parts.every(p=>p?.symbol==="∫")){
          const distance=parts.reduce((sum,p)=>sum+p.distance,0)/2;
          return {symbol:"∬",source:"composed",distance,confidence:Math.min(...parts.map(p=>p.confidence))};
        }
      }
    }
    const legacy=this.recognizeLegacy(strokes,options);
    if(legacy&&["◦","•"].includes(legacy.symbol)&&!options.bulletLead)return null;
    if(options.standaloneBullet&&legacy&&["◦","•"].includes(legacy.symbol)){
      const box=metrics(pathsOf(strokes)),cellSize=options.cellSize||32;
      // Opt-in isolated markers have no text to disambiguate O/0. Small
      // geometric markers are allowed; larger ones must fit personal ink in
      // BOTH shape and measured writing size, not a scale-free cloud alone.
      const refs=legacy.symbol==="◦"?this.personalHollowProfiles:this.personalBulletProfiles,candidate=prepare(strokes);
      const own=Math.min(Infinity,...refs.filter(ref=>box.size>=ref.box.size*.55&&box.size<=ref.box.size*1.35)
        .map(ref=>profileDistance(candidate,ref)));
      if(own<.012)return legacy;
      const negative=this.settings.handwritingProfiles===false?null:this.handwritingMatch(strokes)?.negative;
      if(negative&&negative.distance<.1&&own+.008>=negative.distance)return null;
      if(box.size<=cellSize*(legacy.symbol==="◦"?.85:.12))return legacy;
      return own<.085?legacy:null;
    }
    if(options.standaloneBullet&&options.bulletOnly)return null;
    if(this.settings.handwritingProfiles===false)return legacy;
    if(options.diagnostics)return legacy;
    if(options.profileDiagnostics)return this.handwritingMatch(strokes,options);
    // Exact recorded/canonical positives retain their established precedence.
    // Do not replace them using a noisier nearest-neighbour profile.
    if(legacy&&legacy.source!=="geometry"&&legacy.distance<.012)return legacy;
    const profile=this.handwritingMatch(strokes,options);
    // Personal evidence only supports the existing non-bullet winner. Merging
    // it globally can displace a good checkbox/loop profile and change list
    // arbitration before a personal symbol has passed the original guards.
    const personal=legacy?.source==="personal"&&!["◦","•",...BRACES].includes(legacy.symbol)?
      this.personalMatch(strokes,legacy.symbol):null;
    const profilePositive=personal&&personal.distance<(profile?.positive?.distance??Infinity)?personal:profile?.positive;
    const profileNegative=profile?.negative;
    // A real loop can occur inside a letter too. List position is evidence,
    // never permission to bypass a substantially closer ordinary-ink contour.
    // Keep loose outline + chaotic fill permissive: a remote negative only
    // vetoes a large distance advantage, not ordinary nearest-neighbour noise.
    const negativeBullet=profileNegative&&(!profilePositive||
      profileNegative.distance+.008<profilePositive.distance)&&
      (profileNegative.distance<.035||
        (profileNegative.distance<.05&&profilePositive&&
          (!['◦','•'].includes(profilePositive.label)||profileNegative.distance+.025<profilePositive.distance))||
        (profileNegative.distance<.2&&profilePositive&&profileNegative.distance+.08<profilePositive.distance));
    if(legacy?.source==="geometry"&&!bulletMotion(strokes,options.cellSize||32).tap&&negativeBullet)return null;
    if(legacy?.source==="geometry"&&options.bulletLead&&!options.inferredBullet){
      const maxHollowSize=Math.max((options.cellSize||32)*.85,
        Math.min((options.cellSize||32)*1.75,this.hollowBulletSize*(options.cellSize||32)/16));
      if(legacy.symbol==="•"||(metrics(pathsOf(strokes)).size<=maxHollowSize&&
        (!profileNegative||profileNegative.distance>.025)))return legacy;
    }
    if(options.bulletOnly&&profilePositive&&!['◦','•'].includes(profilePositive.label)&&
      profilePositive.distance<.09&&(!profileNegative||profilePositive.distance+.008<profileNegative.distance))return null;
    const alternative=profile?.ranked.find(p=>!p.negative&&p.label!==profilePositive?.label);
    const profileLimit=.14*this.sensitivity;
    const profileWins=profilePositive&&profileTopology(profilePositive.label,pathsOf(strokes),metrics(pathsOf(strokes)))&&profilePositive.distance<(options.nearThreshold?suggestionLimit(profileLimit):profileLimit)&&
      (!profileNegative||profilePositive.distance+.008<profileNegative.distance)&&
      (!alternative||profilePositive.distance+.008<alternative.distance);
    // Real source contours compete against ordinary handwriting before falling
    // back to vector seeds. A close negative is a veto, not a replacement glyph.
    if(profileWins&&(!options.bulletOnly||["◦","•"].includes(profilePositive.label))&&
      (!options.inWord||["◦","•"].includes(profilePositive.label))&&
      (!["◦","•"].includes(profilePositive.label)||(options.bulletLead&&!options.standaloneBullet))){
      return {symbol:profilePositive.label,source:profilePositive.personal?"personal":"handwriting",distance:profilePositive.distance,
        rawDistance:profilePositive.distance,confidence:clamp(1-profilePositive.distance*5,0,1),
        ...(profilePositive.distance>=profileLimit?{nearThreshold:true}:{})};
    }
    const profileVeto=profileNegative&&profileNegative.distance<.1&&
      (!profilePositive||profileNegative.distance<profilePositive.distance+.006);
    if(profileVeto)return null;
    // An isolated scribble/dot has no list semantics. Geometry alone must not
    // turn punctuation into a marker just because no close negative was found.
    if(legacy?.source==="geometry"&&options.inferredBullet&&
      (!profilePositive||profilePositive.label!==legacy.symbol||profilePositive.distance>.13)){
      const candidate=legacy.symbol==="•"&&this.personalBulletProfiles.length?prepare(strokes):null;
      if(!candidate||!this.personalBulletProfiles.some(reference=>profileDistance(candidate,reference)<.1))return null;
    }
    if(legacy?.symbol==="*"&&!profileTopology("*",pathsOf(strokes),metrics(pathsOf(strokes))))return null;
    if(legacy&&["→","←","↑","↓","⇒","⇔"].includes(legacy.symbol)&&
      !profileTopology(legacy.symbol,pathsOf(strokes),metrics(pathsOf(strokes))))return null;
    // Without list context an isolated loop can equally be O/0 or punctuation.
    if(legacy?.symbol==="◦"&&!options.bulletLead&&profileNegative)return null;
    return legacy;
  }

  recognizeBrace(strokes, options = {}) {
    if(options.inWord||options.bulletOnly||this.settings.handwritingProfiles===false)return null;
    const paths=pathsOf(strokes),box=metrics(paths),cellSize=options.cellSize||32;
    const tall=box.size>Math.max(cellSize*5,this.calibratedMaxSize);
    if(paths.length!==1||box.height<box.width||box.size<cellSize||
      (tall&&!this.isTallBrace(strokes,cellSize)))return null;
    const possible=BRACES.filter(symbol=>this.enabled.has(symbol)&&
      box.size>=(this.personalMinSize.get(symbol)||cellSize)&&topologyCompatible(symbol,paths,box));
    if(!possible.length)return null;
    const key=strokes.length===1?(strokes[0].points||strokes[0]):null;
    const cache=tall?this.tallBraceCache:this.braceCache;
    let ranked=key&&cache.get(key);
    if(!ranked){
      const views=braceViews(strokes,tall);
      ranked=this.braceReferences.map(ref=>({label:ref.label,negative:ref.negative,
        distance:(profileDistance(views.prepared,(tall?ref.tall:ref).prepared,true)+
          profileDistance(views.transverse,(tall?ref.tall:ref).transverse,true))*.5})).sort((a,b)=>a.distance-b.distance);
      if(key)cache.set(key,ranked);
    }
    // No coarse two-per-class shortlist: it discarded the best personal brace
    // before ordered comparison. Only structurally plausible ink reaches here.
    const own=ranked.find(ref=>!ref.negative&&possible.includes(ref.label));
    const rival=ranked.find(ref=>ref.negative||ref.label!==own?.label);
    const limit=.08*this.sensitivity/.75;
    if(!own||own.distance>(options.nearThreshold?suggestionLimit(limit):limit)||
      (rival&&own.distance+.008*.75/this.sensitivity>=rival.distance))return null;
    const cloud=matchCloud(prepareCloud(strokes),this.cloudTemplates.filter(ref=>ref.symbol===own.label),4)[0];
    if(rejectsSymbol(strokes,cloud?.distance??own.distance,true))return null;
    return {symbol:own.label,source:"brace",distance:own.distance,rawDistance:own.distance,
      confidence:clamp(1-own.distance*5,0,1),...(own.distance>limit?{nearThreshold:true}:{})};
  }

  recognizeLegacy(strokes, options = {}) {
    const cellSize = options.cellSize || 32, originalPaths = pathsOf(strokes), box = metrics(originalPaths);
    const motion=options.bulletLead?bulletMotion(strokes,cellSize):{tap:false,loop:false};
    const simpleLoop = isSimpleLoop(originalPaths, box);
    const hollowBullet=isHollowBullet(originalPaths,box);
    const maxCircleSize = this.maxCircleSize(cellSize, options.bulletLead || options.isolated);
    // Original geometry gates precede all shape comparisons. Dots/commas never
    // enter the expensive matcher; larger O/0 loops cannot become a small bullet.
    if (this.enabled.has("◦") && hollowBullet && motion.loop && options.bulletLead && box.size >= cellSize*.18 && box.size <= maxCircleSize) {
      return { symbol: "◦", confidence: 1, source: "geometry", distance: 0 };
    }
    if (this.enabled.has("•") && (motion.tap||motion.loop) && !hollowBullet && !simpleLoop && bulletCandidate(box, cellSize, options, this.personalBullets,this.filledBulletSize)) {
      return { symbol: "•", confidence: 1, source: "geometry", distance: 0 };
    }
    if(options.geometryOnly)return null;
    if (box.size < cellSize * 0.18 || box.size > Math.max(cellSize * 5, this.calibratedMaxSize)) return null;
    const candidate = this.features(strokes).prepared;
    if (!candidate) return null;
    if (isPlainLine(originalPaths, box)) return null;
    if (simpleLoop && box.size > maxCircleSize) return null;
    // Repeated oscillations are structural waves, even when a personal math
    // sample happens to be close as a cloud. Symbol matching must not steal
    // the stroke before the wave recognizer gets to see it.
    if (originalPaths.length === 1 && box.length > cellSize * 4 &&
      !["{","}"].some(symbol=>topologyCompatible(symbol,originalPaths,box))&&
      originalPaths[0].length >= 8 && require("./primitives").detectWave(strokes[0].points ? strokes[0] : {
        points: originalPaths[0], bbox: { minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY }
      }, { cellSize })) return null;
    const ranked = this.rankLegacy(strokes, options, candidate, originalPaths, box, maxCircleSize);
    const best = ranked[0];
    if (options.diagnostics) return { candidates: ranked.slice(0, 3) };
    const limit=(best?.source === "personal" ? 0.095 : 0.075) * this.sensitivity;
    if (!best || best.rawDistance > (options.nearThreshold ? suggestionLimit(limit) : limit)) return null;
    if (best.symbol === "□" && box.size > Math.max(cellSize * 2.5, (this.personalMaxSize.get("□") || 0) * 1.3)) return null;
    const margin = (best.source === "personal" ? Math.max(0.002, best.distance * 0.1) : 0.012) / this.sensitivity;
    if (ranked[1] && ranked[1].distance - best.distance < margin && best.distance > 0.006) return null;
    const referenceCloud=prepareCloud(strokes);
    const cloudBest=matchCloud(referenceCloud,this.cloudTemplates.filter(s=>s.symbol===best.symbol),4)[0];
    if(!["!", "?"].includes(best.symbol) && rejectsSymbol(strokes,cloudBest?.distance??best.distance,best.source==="personal"))return null;
    return { ...best, confidence: clamp(1 - best.distance * 4, 0, 1),
      ...(best.rawDistance>limit?{nearThreshold:true}:{}) };
  }

  geometryKey(strokes) {
    return strokes.map(stroke => { const points = stroke.points || stroke;
      if (!this.pointIds.has(points)) this.pointIds.set(points, ++this.nextPointId);
      return this.pointIds.get(points);
    }).join(",");
  }

  features(strokes) {
    const key = this.geometryKey(strokes);
    if (this.featureCache.has(key)) return this.featureCache.get(key);
    this.stats.features++;
    const paths = pathsOf(strokes), prepared = prepare(paths);
    const value = { paths, prepared };
    this.featureCache.set(key, value, 256 + paths.reduce((n, path) => n + path.length * 24, 0) + 8192);
    return value;
  }

  rankLegacy(strokes, options, candidate, originalPaths, box, maxCircleSize) {
    const cellSize = options.cellSize || 32;
    const key = `${this.geometryKey(strokes)}:${options.cellSize || 32}:${!!options.bulletOnly}:${!!options.inWord}:${maxCircleSize}`;
    if (this.rankingCache.has(key)) return this.rankingCache.get(key);
    this.stats.rankings++;
    const rotations = [0, -Math.PI / 12, Math.PI / 12].map((angle) => candidate.cloud.map((point) => rotate(point, angle)));
    const shortlist = [];
    const punctuation = hasPunctuationDot(originalPaths, box);
    const compatible = new Map();
    for (const template of this.templates) {
      if ((options.bulletOnly || options.inWord) && template.symbol !== "◦") continue;
      if (!compatible.has(template.symbol)) compatible.set(template.symbol, topologyCompatible(template.symbol, originalPaths, box));
      if (!compatible.get(template.symbol)) continue;
      if (template.symbol !== "◦" && box.size < (this.personalMinSize.get(template.symbol) || 0)) continue;
      if (["!", "?"].includes(template.symbol) && !punctuation) continue;
      if (template.symbol === "◦" && (box.size > maxCircleSize || box.size < cellSize * 0.18)) continue;
      const reference = template.prepared;
      const lengthRatio = (box.length / box.size) / (reference.box.length / reference.box.size);
      if (lengthRatio < 0.55 || lengthRatio > 1.8) continue;
      const thin = box.aspect < 0.25 && reference.box.aspect < 0.25;
      const flat = box.aspect > 4 && reference.box.aspect > 4;
      const ratio = thin ? (box.aspect - reference.box.aspect) * 3 : flat ? (1 / box.aspect - 1 / reference.box.aspect) * 3 :
        Math.log(Math.max(0.03, box.aspect) / Math.max(0.03, reference.box.aspect));
      if (Math.abs(ratio) > 0.8) continue;
      const countDelta = Math.abs(candidate.paths.length - reference.paths.length);
      if (countDelta > 3) continue;
      let coarse = Infinity;
      for (const rotated of rotations) coarse = Math.min(coarse,
        (coarseDistance(rotated, reference.cloud) + coarseDistance(reference.cloud, rotated)) / 2);
      if (coarse <= 0.16) shortlist.push({ template, ratio, countDelta, coarse: coarse * (template.personal ? 0.88 : 1) });
    }
    const bestBySymbol = new Map();
    const perSymbol = new Map();
    const sorted = shortlist.sort((a, b) => a.coarse - b.coarse);
    const finalists = sorted.filter(({ template }) => {
      const key = `${template.symbol}:${template.personal ? "personal" : "default"}`;
      const count = perSymbol.get(key) || 0;
      perSymbol.set(key, count + 1);
      return count < 2;
    }).slice(0, 18);
    // Keep the established default shortlist, but don't discard a personal
    // recording merely because two coarser siblings ranked ahead of it.
    const included=new Set(finalists.map(item=>item.template));
    finalists.push(...sorted.filter(item=>item.template.personal&&!included.has(item.template)));
    for (const { template, ratio, countDelta } of finalists) {
      const reference = template.prepared;
      const maxRotation = CATALOG.get(template.symbol).maxRotation;
      let cloud = Infinity;
      for (const rotated of rotations) {
        cloud = Math.min(cloud, cloudDistance(rotated, reference.cloud));
      }
      if (!Number.isFinite(cloud)) continue;
      const angular = protractor(candidate, reference, maxRotation);
      let ordered = Infinity;
      if (!countDelta) for (const angle of [0, -Math.PI / 12, Math.PI / 12]) {
        const value = pathDistance(candidate, reference, angle);
        if (value !== null) ordered = Math.min(ordered, value);
      }
      // Cloud score remains dominant when the writer changes stroke order.
      const spatial = angular === null ? cloud : Math.min(cloud, cloud * 0.8 + angular * 0.2);
      const score = (Number.isFinite(ordered) ? spatial * 0.85 + Math.min(ordered, spatial * 2) * 0.15 : spatial + 0.02 * countDelta) + Math.abs(ratio) * 0.025;
      const weighted = score * (template.personal ? 0.88 : 1);
      const previous = bestBySymbol.get(template.symbol);
      if (!previous || previous.distance > weighted || (Math.abs(previous.distance - weighted) < 1e-8 && template.personal)) bestBySymbol.set(template.symbol, {
        symbol: template.symbol, distance: weighted, rawDistance: score, source: template.personal ? "personal" : "default"
      });
    }
    const ranked = [...bestBySymbol.values()].sort((a, b) => a.distance - b.distance);
    this.rankingCache.set(key, ranked, 128 + ranked.length * 160);
    return ranked;
  }
}

module.exports = { SymbolMatcher, prepare, metrics, pathsOf, cloudDistance, protractor };
