// Offline maintainer commands. The vault is private; only the projected ink is published.
const fs=require('node:fs');
const {resolve}=require('node:path');
const {readDocument}=require('../engine/storage/reader');
const {encodeDocument}=require('../engine/storage/writer');
const {equalTree,parseJSON}=require('../engine/storage/primitives');
const {RULE,dividerY,LIMIT,limits,readFounders,founderStrokes}=require('../src/content/founders');
const {visualInk}=require('../engine/stroke-selection');
const {normalizeInk,normalizeInkDynamics,effectiveStrokeColor,isHandwriting}=require('../engine/ink-style');
const {StrokeWidthModifiers}=require('../engine/stroke-width-modifiers');
const authorName='Founders.graphite';

function section(tree){
  const all=tree.nodes.flatMap(n=>n.strokes).concat(tree.wetStrokes);
  const top=dividerY(all.find(s=>s.id===RULE));
  if(top==null)throw Error('Missing or invalid Hall of Fame divider');
  return {all,top};
}

function project(tree,originalIds){
  if(tree.graphiteFoundersAuthor!==1||tree.graphiteTutorial||tree.canvas.mode!=='a4-grid')throw Error('Expected the private Founders author sheet');
  const {all,top}=section(tree);
  const widths=new StrokeWidthModifiers({document:tree}),wetStrokes=[];
  for(const s of all){
    if(s.id===RULE||s.comment||s.sketch)continue;
    const {points,bbox}=visualInk(s);
    if(bbox.maxY<=top)continue;
    if(bbox.minY<=top)throw Error('A stroke crosses the divider: '+s.id);
    const ink=normalizeInk(s.ink||{version:1});
    ink.color=effectiveStrokeColor(s);
    if(!isHandwriting(s))ink.penType='standard';
    const dynamics=isHandwriting(s)&&normalizeInkDynamics(s.inkDynamics,points.length);
    wetStrokes.push({id:originalIds.has(s.id)?s.id:`p${wetStrokes.length}`,ink,width:widths.width(s),
      ...(dynamics?{inkDynamics:dynamics}:{}),points:points.map(p=>({x:p.x,y:p.y-top,pressure:.5,t:0,...(p.move?{move:true}:{})}))});
  }
  if(!wetStrokes.length)throw Error('Refusing to export an empty section');
  return {format:'graphite',version:6,fieldProfile:require('../engine/field-profile').fieldProfile(),canvas:{cellSize:16},nodes:[],wetStrokes};
}
async function pack(tree,originalIds,revision){
  const {bytes}=await encodeDocument(project(tree,originalIds),{profile:'compact',limits,verify:true});
  const feed=readFounders({schemaVersion:1,revision,grph:Buffer.from(bytes).toString('base64')});
  if(!feed)throw Error('Invalid export');
  await founderStrokes(feed);
  return feed;
}
function templateIds(source){
  const {all,top}=section(source),original=[],excluded=[];
  for(const s of all){
    if(s.id===RULE)continue;
    const b=visualInk(s).bbox;
    if(b.minY<=top&&b.maxY>top)throw Error('A stroke crosses the divider: '+s.id);
    (b.minY>top?original:excluded).push(s.id);
  }
  return {original,excluded};
}
// Translating the whole section and saving Compact GRPH can round coordinates.
// Compare the actual ink at the same tolerance as the display layer, not derived bounds.
function sameInk(a,b){
  return a.length===b.length&&a.every(({points,bbox,...style},i)=>{
    const {points:other,bbox:bounds,...otherStyle}=b[i];
    return equalTree(style,otherStyle)&&points.length===other.length&&points.every((p,j)=>{
      const q=other[j];
      return Math.abs(p.x-q.x)<.002&&Math.abs(p.y-q.y)<.002&&!!p.move===!!q.move;
    });
  });
}
// Review and commit the same bytes. Never regenerate from a newer sheet after
// the author approves a preview, or overwrite a feed changed in the meantime.
async function prepareExport(dir,out,template,seed=false){
  const file=resolve(dir,authorName),input=fs.readFileSync(file),tree=await readDocument(input);
  const ids=new Set(template.original),excluded=new Set(template.excluded);
  const {all,top}=section(tree);
  if(all.some(s=>excluded.has(s.id)&&visualInk(s).bbox.maxY>top))throw Error('Divider moved above tutorial content');
  const prior=seed?null:fs.readFileSync(out);
  const previous=prior&&prior.length<=LIMIT&&readFounders(parseJSON(prior.toString('utf8')));
  if(!seed&&!previous)throw Error('Invalid founders.json');
  const before=previous?await founderStrokes(previous):[];
  const feed=await pack(tree,ids,(previous?.revision||0)+1),strokes=await founderStrokes(feed);
  // Bun and Electron can encode identical geometry into different gzip streams.
  const same=previous&&(feed.grph===previous.grph||sameInk(before,strokes));
  const json=JSON.stringify(feed,null,2)+'\n';
  if(json.length>LIMIT)throw Error('Export exceeds 2 MiB');
  const summary={revision:same?previous.revision:feed.revision,strokes:strokes.length,bytes:same?prior.length:json.length,changed:!same};
  let written=false;
  const expected=same?previous:feed;
  function verify(){
    if(!input.equals(fs.readFileSync(file)))throw Error('Author sheet changed during export');
    if(!seed&&!fs.readFileSync(out).equals(written?Buffer.from(json):prior))throw Error('Snapshot changed during export');
  }
  function write(){
    verify();
    if(same||written)return false;
    if(seed)fs.writeFileSync(out,json,{flag:'wx'});
    else {
      const temp=out+'.tmp';
      fs.writeFileSync(temp,json,{flag:'wx'});
      try{
        if(!prior.equals(fs.readFileSync(out)))throw Error('Snapshot changed during export');
        fs.renameSync(temp,out);
      }finally{fs.rmSync(temp,{force:true});}
    }
    written=true;return true;
  }
  return {summary,before,strokes,write,verify,expected,previous};
}
module.exports={pack,project,templateIds,prepareExport,authorName,sameInk};
