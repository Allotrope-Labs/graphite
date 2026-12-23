// Offline maintainer commands. The vault is private; only the projected ink is published.
const fs=require('node:fs');
const {resolve,join}=require('node:path');
const {NAME}=require('../src/onboarding/tutorial-asset');
const {readDocument}=require('../engine/storage/reader');
const {encodeDocument}=require('../engine/storage/writer');
const {sha}=require('../engine/storage/primitives');
const {RULE,limits,readFounders,founderStrokes}=require('../src/content/founders');
const {visualInk}=require('../engine/stroke-selection');
const {normalizeInk,normalizeInkDynamics,effectiveStrokeColor,isHandwriting}=require('../engine/ink-style');
const {StrokeWidthModifiers}=require('../engine/stroke-width-modifiers');
const root=resolve(__dirname,'..'), asset=join(root,'resources/data',NAME);
const authorName='Founders.graphite';

async function init(dir){
  const tree=await readDocument(fs.readFileSync(asset));
  delete tree.graphiteTutorial;
  tree.graphiteFoundersAuthor=1;
  const {bytes}=await encodeDocument(tree,{profile:'compact',preserveGeometry:true,verify:true});
  fs.mkdirSync(dir);
  fs.writeFileSync(join(dir,authorName),bytes,{flag:'wx'});
  const config=join(dir,'.obsidian'),plugin=join(config,'plugins','graphite-files');
  fs.mkdirSync(plugin,{recursive:true});
  for(const name of ['main.js','manifest.json','styles.css'])fs.copyFileSync(join(root,name),join(plugin,name),fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(join(config,'community-plugins.json'),JSON.stringify(['graphite-files']),{flag:'wx'});
  fs.writeFileSync(join(plugin,'data.json'),JSON.stringify({onboardingState:'completed',tutorialOffer:'done',onlineContentEnabled:false,language:'ru'}),{flag:'wx'});
  console.log(dir,authorName,await sha(bytes));
}
function project(tree,originalIds){
  if(tree.graphiteFoundersAuthor!==1||tree.graphiteTutorial||tree.canvas.mode!=='a4-grid')throw Error('Expected the private Founders author sheet');
  const all=tree.nodes.flatMap(n=>n.strokes).concat(tree.wetStrokes),rule=all.find(s=>s.id===RULE);
  if(!rule)throw Error('Missing divider below funding');
  const b=visualInk(rule).bbox;
  if(b.maxY-b.minY>1||b.minX>12||b.maxX<560)throw Error('Invalid divider');
  const widths=new StrokeWidthModifiers({document:tree}),wetStrokes=[];
  for(const s of all){
    if(s===rule||s.comment||s.sketch)continue;
    const {points,bbox}=visualInk(s);
    if(bbox.maxY<=b.maxY)continue;
    if(bbox.minY<=b.maxY)throw Error('A stroke crosses the divider: '+s.id);
    const ink=normalizeInk(s.ink||{version:1});
    ink.color=effectiveStrokeColor(s);
    if(!isHandwriting(s))ink.penType='standard';
    const dynamics=isHandwriting(s)&&normalizeInkDynamics(s.inkDynamics,points.length);
    wetStrokes.push({id:originalIds.has(s.id)?s.id:`p${wetStrokes.length}`,ink,width:widths.width(s),
      ...(dynamics?{inkDynamics:dynamics}:{}),points:points.map(p=>({x:p.x,y:p.y-b.maxY,pressure:.5,t:0,...(p.move?{move:true}:{})}))});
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
async function run([command,dir,out]){
  if(command==='init'&&dir&&!out)return init(resolve(dir));
  if(!['export','check','seed'].includes(command)||!dir||!out||!/[\\/]founders\.json$/.test(resolve(out)))throw Error('Usage: bun scripts/founders.js check|export <author vault> <path/to/founders.json>');
  const input=fs.readFileSync(resolve(dir,authorName)),tree=await readDocument(input);
  const source=await readDocument(fs.readFileSync(asset));
  const sourceInk=source.nodes.flatMap(n=>n.strokes),top=sourceInk.find(s=>s.id===RULE).bbox.maxY;
  const ids=new Set(sourceInk.filter(s=>s.bbox.minY>top).map(s=>s.id));
  const all=tree.nodes.flatMap(n=>n.strokes).concat(tree.wetStrokes),divider=all.find(s=>s.id===RULE);
  const excluded=new Set(sourceInk.filter(s=>!ids.has(s.id)&&s.id!==RULE).map(s=>s.id));
  if(!divider||all.some(s=>excluded.has(s.id)&&visualInk(s).bbox.maxY>visualInk(divider).bbox.maxY))throw Error('Divider moved above tutorial content');
  const previous=command==='seed'?null:readFounders(JSON.parse(fs.readFileSync(out,'utf8')));
  if(command!=='seed')await founderStrokes(previous);
  const feed=await pack(tree,ids,(previous?.revision||0)+1),same=feed.grph===previous?.grph;
  const json=JSON.stringify(feed,null,2)+'\n';
  console.log({revision:same?previous.revision:feed.revision,strokes:(await founderStrokes(feed)).length,bytes:json.length,changed:!same});
  if(command==='check'||same)return;
  if(!input.equals(fs.readFileSync(resolve(dir,authorName))))throw Error('Author sheet changed during export');
  if(!previous)return fs.writeFileSync(out,json,{flag:'wx'});
  const temp=out+'.tmp';
  fs.writeFileSync(temp,json,{flag:'wx'});
  try{
    const current=readFounders(JSON.parse(fs.readFileSync(out,'utf8')));
    if(JSON.stringify(previous)!==JSON.stringify(current))throw Error('Snapshot changed during export');
    fs.renameSync(temp,out);
  }finally{fs.rmSync(temp,{force:true});}
}
if(require.main===module)run(process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={pack,project};
