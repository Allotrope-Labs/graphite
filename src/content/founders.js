const {openDocument}=require('../../engine/storage/reader');
const {check,equalTree}=require('../../engine/storage/primitives');
const {normalizeInk,normalizeInkDynamics}=require('../../engine/ink-style');
const {computeBBox}=require('../../engine/geometry');

const RULE='stroke_mxyk2p2l_8zf_j2txfi';
// Positions in founders.json are relative to the rule in each individual sheet.
function dividerY(rule){
  if(rule?.id!==RULE)return null;
  const b=require('../../engine/stroke-selection').visualInk(rule).bbox;
  return b.minX<=12&&b.maxX>=560&&b.maxY-b.minY<=1?b.maxY:null;
}
const LIMIT=2*1024*1024;
const limits={file:1500000,metadata:4*1024*1024,decoded:12*1024*1024,points:150000};
const cache=new WeakMap();
const only=(value,keys)=>Object.keys(value).every(key=>keys.includes(key));

// Persist just the wire envelope. Decoded paths are shared between tutorial views,
// never stringified into the local cache or inserted into the editable document.
function readFounders(raw){
  if(raw?.schemaVersion!==1||!Number.isSafeInteger(raw.revision)||raw.revision<1||
     typeof raw.grph!=='string'||!raw.grph.length||raw.grph.length>limits.file*4/3||
     raw.grph.length%4||/[^A-Za-z0-9+/=]/.test(raw.grph)||!only(raw,['schemaVersion','revision','grph']))return null;
  return {schemaVersion:1,revision:raw.revision,grph:raw.grph};
}
async function decode(feed,signal){
  const bytes=Uint8Array.from(atob(feed.grph),c=>c.charCodeAt(0));
  const file=await openDocument(bytes,{limits,signal});
  const t=file.tree;
  check(file.format==='grph'&&file.profile==='compact'&&t.version===6&&
    only(t,['format','version','canvas','nodes','wetStrokes','fieldProfile'])&&equalTree(t.canvas,{cellSize:16})&&
    equalTree(t.fieldProfile,require('../../engine/field-profile').fieldProfile())&&
    !t.nodes.length&&t.wetStrokes.length>0&&t.wetStrokes.length<=3000&&file.entries.size<=512&&
    t.wetStrokes.every(s=>Array.isArray(s.points?.$points))&&
    [...file.entries.values()].every(e=>e.type==='meta'||e.type==='ink'),'Unexpected founders block');
  const strokes=(await file.materialize({signal})).wetStrokes;
  let count=0;
  for(const s of strokes){
    check(only(s,['id','points','ink','inkDynamics','width'])&&/^[a-zA-Z0-9_-]{1,80}$/.test(s.id)&&s.id!==RULE&&
      s.points.length<=12000&&(count+=s.points.length)<=limits.points&&
      s.points.every(p=>p.t===0&&p.pressure===.5&&p.x>=0&&p.x<=672&&p.y>0&&p.y<=8192)&&
      s.ink&&equalTree(s.ink,normalizeInk(s.ink))&&Number.isFinite(s.width)&&s.width>=.5&&s.width<=15&&
      (!('inkDynamics' in s)||s.ink.penType==='handwriting'&&equalTree(s.inkDynamics,normalizeInkDynamics(s.inkDynamics,s.points.length))),
      'Invalid founders ink');
    s.bbox=computeBBox(s.points);
  }
  return strokes;
}
function founderStrokes(feed,signal){
  if(!cache.has(feed))cache.set(feed,decode(feed,signal));
  return cache.get(feed);
}
module.exports={RULE,dividerY,LIMIT,limits,readFounders,founderStrokes};
