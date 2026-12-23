// Offline maintainer commands. Install the optional helper in the author vault only.
const fs=require('node:fs');
const {resolve,join,basename}=require('node:path');
const {NAME}=require('../src/onboarding/tutorial-asset');
const {readDocument}=require('../engine/storage/reader');
const {encodeDocument}=require('../engine/storage/writer');
const {sha}=require('../engine/storage/primitives');
const {templateIds,prepareExport,authorName}=require('./founders-export');
const root=resolve(__dirname,'..'), asset=join(root,'resources/data',NAME);

async function init(dir){
  const tree=await readDocument(fs.readFileSync(asset));
  delete tree.graphiteTutorial;
  tree.graphiteFoundersAuthor=1;
  const {bytes}=await encodeDocument(tree,{profile:'compact',preserveGeometry:true,verify:true});
  fs.mkdirSync(dir);
  fs.writeFileSync(join(dir,authorName),bytes,{flag:'wx'});
  const id=require('../manifest.json').id;
  const config=join(dir,'.obsidian'),plugin=join(config,'plugins',id);
  fs.mkdirSync(plugin,{recursive:true});
  for(const name of ['main.js','manifest.json','styles.css'])fs.copyFileSync(join(root,name),join(plugin,name),fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(join(config,'community-plugins.json'),JSON.stringify([id]),{flag:'wx'});
  fs.writeFileSync(join(plugin,'data.json'),JSON.stringify({onboardingState:'completed',tutorialOffer:'done',onlineContentEnabled:false,language:'ru'}),{flag:'wx'});
  console.log(dir,authorName,await sha(bytes));
}

async function buildHelper(dir,template){
  const sheet=await readDocument(fs.readFileSync(join(dir,authorName)));
  if(sheet.graphiteFoundersAuthor!==1||sheet.graphiteTutorial)throw Error('Expected the private Founders author sheet');
  const manifest=require('./founders-author/manifest.json');
  const dest=join(dir,'.obsidian','plugins',manifest.id);
  const result=await Bun.build({entrypoints:[join(__dirname,'founders-author/main.js')],target:'node',format:'cjs',
    external:['obsidian'],banner:`const GRAPHITE_AUTHOR_TEMPLATE=${JSON.stringify(template)};`});
  if(!result.success)throw new AggregateError(result.logs,'Cannot build author helper');
  fs.mkdirSync(dest,{recursive:true});
  for(const file of ['manifest.json','styles.css'])fs.copyFileSync(join(__dirname,'founders-author',file),join(dest,file));
  fs.writeFileSync(join(dest,'main.js'),await result.outputs[0].text());
  console.log(dest);
}

async function run([command,dir,out]){
  if(command==='init'&&dir&&!out)return init(resolve(dir));
  const template=templateIds(await readDocument(fs.readFileSync(asset)));
  if(command==='build-helper'&&dir&&!out)return buildHelper(resolve(dir),template);
  if(!['export','check','seed'].includes(command)||!dir||!out||basename(out)!=='founders.json')throw Error('Usage: bun scripts/founders.js check|export <author vault> <path/to/founders.json>');
  const review=await prepareExport(dir,out,template,command==='seed');
  if(command!=='check')review.write();
  console.log(review.summary);
}
if(require.main===module)run(process.argv.slice(2)).catch(e=>{console.error(e);process.exitCode=1;});
module.exports=require('./founders-export');
