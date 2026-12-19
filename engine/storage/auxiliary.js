const {check,representable,equalTree}=require('./primitives');
const {packable,encodePoints}=require('./points');

// Only visit point-list slots in the drawing schema. In particular, do not
// interpret an extension even if it happens to contain a perfect wire marker.
function mapGeometry(item,slot,sample=false,root=true){
  if(!item||typeof item!=='object'||Array.isArray(item))return item;
  const copy={...item};
  if(!root&&Object.hasOwn(item,'points'))copy.points=slot(item.points);
  for(const key of ['originalStrokes','primitiveSources'])if(Array.isArray(item[key]))
    copy[key]=item[key].map(s=>mapGeometry(s,slot,false,false));
  if(Array.isArray(item.paths))copy.paths=item.paths.map(slot);
  if(item.symbol&&typeof item.symbol==='object')copy.symbol=mapGeometry(item.symbol,slot);
  if(item.arrow&&typeof item.arrow==='object'&&!Array.isArray(item.arrow)){
    copy.arrow={...item.arrow};
    for(const key of ['shaft','head','shaftCurve','headCurve'])if(Object.hasOwn(item.arrow,key))copy.arrow[key]=slot(item.arrow[key]);
  }
  if(sample&&Array.isArray(item.strokes))copy.strokes=item.strokes.map(s=>s&&Object.hasOwn(s,'points')?mapGeometry(s,slot,false,false):slot(s));
  return copy;
}
function mapAreas(doc,slot){
  const visit=s=>mapGeometry(s,slot);
  function area(a){
    a.wetStrokes=a.wetStrokes.map(visit);
    a.nodes=a.nodes.map(node=>{
      const copy=visit(node);
      copy.strokes=node.strokes.map(visit);
      const topology=node.topology;
      if(Array.isArray(topology?.parts))copy.topology={...topology,parts:topology.parts.map(part=>
        part?.descriptor?{...part,descriptor:visit(part.descriptor)}:part)};
      return copy;
    });
  }
  area(doc);for(const a of doc.contentReserves||[])area(a);
}
const marker=v=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.hasOwn(v,'$aux');
function layoutOf(list){
  if(list.every(packable))return 1;
  if(list.every(p=>p&&!Array.isArray(p)&&Object.keys(p).length===2&&representable(p.x)&&representable(p.y)))return 2;
  if(list.every(p=>Array.isArray(p)&&p.length===4&&p.every(representable)&&p[2]>=0&&p[2]<=1))return 3;
  return 0;
}
async function packAuxiliary(meta,writer,type){
  const batches=[],ids=writer.aux[type],seen=new Map();
  function slot(list){
    if(marker(list))return {$aux:null,value:list};
    if(!Array.isArray(list)||!list.length)return list;
    const layout=layoutOf(list);if(!layout)return list;
    writer.points+=list.length;check(writer.points<=writer.budget.points,'Too many points','LIMIT');
    // The cheap lookup is just a hint. Equality checks every value and -0.
    const hint=[layout,list.length,list[0].x??list[0][0],list.at(-1).y??list.at(-1)[1],list[list.length>>1].x??list[list.length>>1][0]].join(':');
    const prior=seen.get(hint);if(prior&&equalTree(prior.list,list))return prior.ref;
    const spans=[];
    for(let start=0;start<list.length;){
      let batch=batches.at(-1);
      if(!batch||batch.length===2048){
        batch=[];batches.push(batch);ids.push(writer.previous?.aux?.[type][ids.length]??writer.allocate());
      }
      const n=Math.min(list.length-start,2048-batch.length);
      spans.push([ids.at(-1),batch.length,n]);
      for(let i=0;i<n;i++){
        const p=list[start++];
        batch.push(layout===1?p:layout===2?{x:p.x,y:p.y,pressure:0,t:0}:{x:p[0],y:p[1],pressure:p[2],t:p[3]});
      }
    }
    const ref={$aux:[layout,...spans]};seen.set(hint,{list,ref});return ref;
  }
  if(type==='extra')mapAreas(meta,slot);
  else{
    const p=meta.recognitionProfile,samples=p?.symbols?.samples;
    if(samples?.length)meta.recognitionProfile={...p,symbols:{...p.symbols,samples:samples.map(s=>mapGeometry(s,slot,true))}};
  }
  for(const [i,points] of batches.entries())await writer.add(ids[i],type,encodePoints(points),points);
}

async function restoreAuxiliary(doc,file,load,full){
  const jobs=new Map();let expanded=0;
  function slot(type){return value=>{
    if(!marker(value))return value;
    if(value.$aux===null){
      check(Object.keys(value).length===2&&marker(value.value),'Invalid literal point field');return value.value;
    }
    const ref=value.$aux;
    check(Object.keys(value).length===1&&Array.isArray(ref)&&ref.length>1&&[1,2,3].includes(ref[0]),'Invalid auxiliary reference');
    const result=[];
    for(let i=1;i<ref.length;i++){
      const span=ref[i];check(Array.isArray(span)&&span.length===3&&span.every(Number.isSafeInteger),'Invalid auxiliary span');
      const [id,start,count]=span,entry=file.entries.get(id);
      check(entry?.type===type&&start>=0&&count>0&&start<=entry.count-count,'Invalid auxiliary range');
      expanded+=count;check(expanded<=file.budget.points,'Expanded point budget','LIMIT');
      if(!jobs.has(id))jobs.set(id,new Map());
      const ranges=jobs.get(id),prior=ranges.get(start);
      if(prior)check(prior.count===count&&prior.layout===ref[0],'Conflicting auxiliary slices');
      const range=prior||{layout:ref[0],count,targets:[]};ranges.set(start,range);
      range.targets.push([result,result.length]);result.length+=count;
    }
    return result;
  };}
  mapAreas(doc,slot('extra'));
  const p=doc.recognitionProfile,samples=p?.symbols?.samples;
  if(samples?.length)doc.recognitionProfile={...p,symbols:{...p.symbols,samples:samples.map(s=>mapGeometry(s,slot('training'),true))}};
  for(const {id,type,count} of file.entries.values()){
    if(type!=='extra'&&type!=='training')continue;
    const ranges=jobs.get(id);
    if(!ranges&&!full)continue;
    check(ranges,'Unreferenced auxiliary block');
    let cursor=0,extra=0;
    for(const [start,r] of [...ranges].sort((a,b)=>a[0]-b[0])){
      check(full?cursor===start:cursor<=start,'Overlapping or missing auxiliary spans');cursor=start+r.count;
      extra+=(r.targets.length-1)*r.count;
    }
    check(!full||cursor===count,'Missing auxiliary geometry');
    const points=await load(id,extra);
    for(const [start,{layout,count:n,targets}] of ranges)for(let i=0;i<n;i++){
      const p=points[start+i];
      check(layout===1||!p.move&&(layout===3||Object.is(p.pressure,0)&&Object.is(p.t,0)),'Invalid auxiliary layout');
      for(const [list,pos] of targets)list[pos+i]=layout===1?{...p}:layout===2?{x:p.x,y:p.y}:[p.x,p.y,p.pressure,p.t];
    }
  }
}
module.exports={packAuxiliary,restoreAuxiliary};
