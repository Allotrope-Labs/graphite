const {openContainer}=require('./container');
const {decodePoints}=require('./points');
const {decodeColumns}=require('./columns');
const {restoreAuxiliary}=require('./auxiliary');
const {text,parseJSON,check,stringify,PARTIAL}=require('./primitives');
const {readFieldProfile}=require('../field-profile');
const {drain}=require('../cooperative');

const object=x=>x && typeof x==='object'&&!Array.isArray(x);
function validate(tree,legacy=false,preview=false){return drain(validateSteps(tree,legacy,preview));}
function* validateSteps(tree,legacy=false,preview=false){
  if(legacy&&Array.isArray(tree))return;
  check(object(tree),'Expected document');
  if(legacy&&(!Object.hasOwn(tree,'version')||Number.isInteger(tree.version)&&tree.version>=0&&tree.version<6)){
    check((!Object.hasOwn(tree,'format')||tree.format==='graphite') && ['strokes','nodes','wetStrokes'].some(k=>Array.isArray(tree[k])),'Unknown legacy document');return;
  }
  check(tree.format==='graphite'&&[6,7].includes(tree.version),'Unsupported document','UNSUPPORTED');
  readFieldProfile(tree.fieldProfile);
  const samples=tree.recognitionProfile?.symbols?.samples;
  if(legacy&&samples!==undefined)check(Array.isArray(samples),'Invalid samples');
  check(Number.isFinite(tree.canvas?.cellSize)&&tree.canvas.cellSize>=4&&tree.canvas.cellSize<=128,'Invalid canvas');
  for(const key of ['contentReserves','strokeLinks','strokeTags','fileLinks','markdownEmbeds','flashcards','highlights','separations','strokeWidthModifiers','strokeColorGroups'])
    if(Object.hasOwn(tree,key))check(Array.isArray(tree[key]),`Invalid ${key}`);
  const reserves=new Set(),webStrokes=tree.version===7 && Object.hasOwn(tree,'webLinks') ? [] : null;
  for(const area of [tree,...tree.contentReserves||[]]){
    check(Array.isArray(area?.wetStrokes)&&Array.isArray(area.nodes),'Invalid strokes or nodes');
    if(area!==tree){
      const polygon=area.placement?.polygon;
      check(typeof area.id==='string'&&area.id&&!reserves.has(area.id)&&Array.isArray(polygon)&&polygon.length===4&&polygon.every(p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y)),'Invalid reserve');reserves.add(area.id);
    }
    const ids=new Set(),nodes=new Set();
    for(const node of area.nodes){
      check(typeof node?.id==='string'&&node.id&&!nodes.has(node.id)&&Array.isArray(node.strokes)&&node.strokes.length,'Invalid or duplicate node');nodes.add(node.id);
    }
    for(const strokes of [area.wetStrokes,...area.nodes.map(n=>n.strokes)])for(const s of strokes){
      if(ids.size%64===0)yield;
      check(typeof s?.id==='string'&&s.id&&!ids.has(s.id),'Invalid or duplicate stroke');ids.add(s.id);
      webStrokes?.push(s);
      if(Array.isArray(s.points))check(s.points.length&&s.points.every(p=>Array.isArray(p)?Number.isFinite(p[0])&&Number.isFinite(p[1]):Number.isFinite(p?.x)&&Number.isFinite(p?.y)),'Invalid point');
      else check(!legacy&&object(s.points),'Missing geometry');
    }
  }
  if(webStrokes && !preview)require('../web-links').validateWebLinks(tree.webLinks,webStrokes);
}
function references({tree,entries},preview){
  validate(tree,false,preview);
  const intervals=new Map(),lists=new Set(),refs=new Map();
  for(const area of [tree,...tree.contentReserves||[]])for(const strokes of [area.wetStrokes,...area.nodes.map(n=>n.strokes)])for(const s of strokes){
    if(Array.isArray(s.points))continue;
    const spans=s.points.$points;
    check(Object.keys(s.points).length===1&&Array.isArray(spans)&&spans.length,'Invalid point reference');
    for(const span of spans){
      check(Array.isArray(span)&&span.length===3&&span.every(Number.isSafeInteger),'Invalid span');
      const [id,first,count]=span,block=entries.get(id);
      check(block?.type==='ink'&&first>=0&&count>0&&first<=block.count-count,'Point span outside ink');
      if(!intervals.has(id))intervals.set(id,[]);intervals.get(id).push(span);
    }
    refs.set(s,spans);
  }
  const samples=tree.recognitionProfile?.symbols?.samples;
  if(samples!==undefined&&!Array.isArray(samples)){
    check(object(samples)&&Object.keys(samples).length===1&&Array.isArray(samples.$lists)&&samples.$lists.length,'Invalid samples reference');
    for(const id of samples.$lists){check(entries.get(id)?.type==='samples'&&!lists.has(id),'Duplicate or unknown samples');lists.add(id);}
  }
  for(const {id,type,count:total} of entries.values()){
    if(type==='samples')check(lists.has(id),'Orphan samples');
    if(type!=='ink')continue;
    let cursor=0;
    for(const [,first,count] of (intervals.get(id)||[]).sort((a,b)=>a[1]-b[1])){
      check(first===cursor,'Overlapping or missing point spans');cursor+=count;
    }
    check(cursor===total,'Unreferenced geometry');
  }
  return {refs,lists};
}

// Descriptors stay private to the reader. No placeholder reaches an editable
// document. Subsets are independent snapshots and keep the original order.
async function openDocument(input,options={}){
  const file=await openContainer(input,options);
  const json=file.format==='json';
  const preview=options.protectedInkOnly===true;
  if(json){file.tree=parseJSON(file.raw);validate(file.tree,true,preview);}
  const {refs,lists}=json?{refs:new Map(),lists:new Set()}:references(file,preview),{tree,budget}=file;
  if(preview){delete tree.webLinks;tree[PARTIAL]=true;}
  async function materialize({select,signal=options.signal,withSamples=!select}={}){
    signal?.throwIfAborted();
    check(!preview||select,'Protected ink requires a subset','PARTIAL');
    if(json&&(!select&&withSamples||![6,7].includes(tree.version))){
      check(!select,'Legacy JSON requires full load','UNSUPPORTED');return tree;
    }
    if(!select&&!json)check(file.decoded<=budget.decoded&&file.points<=budget.points,'Full document exceeds memory budget','LIMIT');
    const requested=new Map();let used=file.metadata||0,points=0;
    function strokes(list,area,node){
      const result=[];
      for(const s of list){
        if(select&&!select(s,area,node))continue;
        const spans=refs.get(s);
        if(!spans){result.push(s);continue;}
        const target={...s,points:[]};result.push(target);
        let pos=0;
        for(const [id,first,n] of spans){
          if(!requested.has(id)){
            const {length,count}=file.entries.get(id);used+=length;points+=count;
            check(used<=budget.decoded&&points<=budget.points,'Point budget','LIMIT');
            requested.set(id,[]);
          }
          requested.get(id).push({target,first,n,pos});pos+=n;
        }
        target.points.length=pos;
      }
      return result;
    }
    function area(a){return {...a,wetStrokes:strokes(a.wetStrokes,a),nodes:a.nodes.map(node=>({...node,strokes:strokes(node.strokes,a,node)})).filter(n=>n.strokes.length)};}
    let doc=area(tree);
    if(tree.contentReserves)doc.contentReserves=tree.contentReserves.map(area);
    if(select||!withSamples){
      if(!withSamples)delete doc.recognitionProfile;
      // Detach metadata before filling points. Remap the job targets as well.
      const before=[doc,...doc.contentReserves||[]].flatMap(a=>[...a.wetStrokes,...a.nodes.flatMap(n=>n.strokes)]);
      doc=structuredClone(doc);
      const after=[doc,...doc.contentReserves||[]].flatMap(a=>[...a.wetStrokes,...a.nodes.flatMap(n=>n.strokes)]);
      const copies=new Map(before.map((s,i)=>[s,after[i]]));
      for(const jobs of requested.values())for(const job of jobs)job.target=copies.get(job.target);
      doc[PARTIAL]=true;
    }
    async function geometry(id){
      const {transform,count}=file.entries.get(id),data=await file.block(id,signal);
      return transform===1?decodeColumns(data,count):decodePoints(data);
    }
    for(const [id,jobs] of requested){
      const block=await geometry(id);
      for(const {target,first,n,pos} of jobs)for(let i=0;i<n;i++)target.points[pos+i]=block[first+i];
    }
    if(lists.size){
      const profile=doc.recognitionProfile;
      if(withSamples){
        const samples=[];
        for(const id of lists){
          used+=file.entries.get(id).length;check(used<=budget.decoded,'Sample budget','LIMIT');
          const values=parseJSON(text(await file.block(id,signal)));check(Array.isArray(values)&&values.length,'Empty samples');
          for(const v of values)samples.push(v);
        }
        doc.recognitionProfile={...profile,symbols:{...profile.symbols,samples}};
      } else delete doc.recognitionProfile;
    }
    if(file.major===2)await restoreAuxiliary(doc,file,(id,extra)=>{
      const entry=file.entries.get(id);used+=entry.length;points+=entry.count+extra;
      check(used<=budget.decoded&&points<=budget.points,'Auxiliary point budget','LIMIT');
      return geometry(id);
    },!select&&withSamples);
    signal?.throwIfAborted();return doc;
  }
  return {...file,materialize};
}
async function readDocument(input,options){return (await openDocument(input,options)).materialize();}
async function readProjection(input,options){return require('../tag-projection').tagProjection((await openDocument(input,options)).tree);}
async function exportJSON(input,options={}){return stringify(await readDocument(input,options),options.pretty);}
module.exports={openDocument,readDocument,readProjection,exportJSON,validate,validateSteps};
