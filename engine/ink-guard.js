const {prepareCloud,matchCloud}=require("./point-cloud");
const subset=require("./recognition-subset.json");
let negatives;
const cache=new WeakMap();
function negativeTemplates(){return negatives||(negatives=subset.templates.filter(s=>s.negative).map(s=>({...s,prepared:prepareCloud(s.strokes)})).filter(s=>s.prepared));}
function negativeMatch(strokes){const prepared=prepareCloud(strokes);return matchCloud(prepared,negativeTemplates(),6)[0]||null;}
function numericStroke(stroke){
  const points=stroke.points||stroke;if(!points.length)return false;
  if(cache.has(points))return cache.get(points);
  // A plain line is ambiguous (1, shaft, side of a box). Do not globally
  // suppress lines or arrow shafts; reject actual digit contours instead.
  const chord=Math.hypot((points.at(-1).x??points.at(-1)[0])-(points[0].x??points[0][0]),
    (points.at(-1).y??points.at(-1)[1])-(points[0].y??points[0][1]));
  // Use the same extents and denominator as prepareCloud. The aspect test
  // does not depend on resampling, turn angles or centroid normalization.
  let length=0,prevX,prevY,minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(let i=0;i<points.length;i++){
    const x=points[i].x??points[i][0],y=points[i].y??points[i][1];
    if(i)length+=Math.hypot(x-prevX,y-prevY);
    minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
    prevX=x;prevY=y;
  }
  if(chord>length*.94||(maxX-minX)/Math.max(.001,maxY-minY)>=1.8){cache.set(points,false);return false;}
  const prepared=prepareCloud([stroke]);
  const match=prepared && matchCloud(prepared,negativeTemplates(),6)[0];
  const result=!!match&&/^[1-9]$/.test(match.label)&&match.distance<(match.label==="7"?.075:.035);
  cache.set(points,result);return result;
}
function numericGroup(strokes) {
  const match=negativeMatch(strokes);
  return !!match && /^[1-9]$/.test(match.label) && match.distance<.035;
}
function numericRetracing(stroke, recent) {
  const box=stroke.bbox;
  // Bold vector glyphs retrace an already curved outline with several paths.
  // Ordinary box sides only meet at endpoints and have chord/length near one.
  const outlines=recent.filter(item=>{
    const other=item.bbox;
    if(!other||Math.max(box.minX,other.minX)>Math.min(box.maxX,other.maxX)+3||
      Math.max(box.minY,other.minY)>Math.min(box.maxY,other.maxY)+3)return false;
    const points=item.points;let length=0;
    for(let i=1;i<points.length;i++)length+=Math.hypot(points[i].x-points[i-1].x,points[i].y-points[i-1].y);
    return length>20&&Math.hypot(points.at(-1).x-points[0].x,points.at(-1).y-points[0].y)<length*.7;
  });
  if(!outlines.length)return false;
  const local=recent.filter(item=>outlines.some(outline=>item.bbox.minX>=outline.bbox.minX-3&&
    item.bbox.maxX<=outline.bbox.maxX+3&&item.bbox.minY>=outline.bbox.minY-3&&item.bbox.maxY<=outline.bbox.maxY+3));
  const match=negativeMatch(local.slice(-11).concat(stroke));
  return !!match&&/^[0-9]$/.test(match.label)&&match.distance<.1;
}
function rejectsSymbol(strokes,positiveDistance,personal=false){
  const match=negativeMatch(strokes);
  if(!match)return false;
  // A calibrated positive must win against its negative competitor. Generic
  // vector templates retain the stricter rejection used for ambiguous digits.
  return personal && positiveDistance < .075
    ? match.distance<.025 || (match.distance<.1 && match.distance+.008<=positiveDistance*.9)
    : match.distance<.045 || (match.distance<.1 && match.distance<=positiveDistance*1.6+.025);
}
module.exports={numericStroke,numericGroup,numericRetracing,negativeMatch,rejectsSymbol};
