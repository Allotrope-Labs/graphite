// Maintainer tool: create a new distribution asset, never modify a vault file.
const {readFileSync,writeFileSync,renameSync,rmSync}=require('fs');
const {resolve,join}=require('path');
const {NAME,TUTORIAL}=require('../src/onboarding/tutorial-asset');
const {openDocument,readDocument}=require('../engine/storage/reader');
const {encodeDocument}=require('../engine/storage/writer');
const {equalTree,sha}=require('../engine/storage/primitives');

async function pack(source,mode,previous,resources){
  if(!source||mode!==undefined&&(mode!=='--replace'||!previous||!resources))
    throw Error('Usage: bun scripts/pack-tutorial.js <original compact drawing> [--replace <previous SHA-256> <Graphite-Resources root>]');
  const input=readFileSync(source),opened=await openDocument(input);
  if(opened.format!=='grph'||opened.profile!=='compact')throw Error('Expected Compact GRPH');
  const tree=await opened.materialize();
  if(Object.hasOwn(tree,'graphiteTutorial'))throw Error('Source already has a tutorial marker');
  if(tree.graphiteFoundersAuthor!=null)throw Error('Refusing to distribute a private author sheet');
  const {templateIds,project,sameInk}=require('./founders-export');
  const {founderStrokes}=require('../src/content/founders');
  const base=await founderStrokes(require('../resources/data/founders.json'));
  const ids=templateIds(tree);
  const ink=project({...tree,graphiteFoundersAuthor:1},new Set(ids.original)).wetStrokes;
  if(!sameInk(base,ink))throw Error('The Hall of Fame no longer matches the tutorial baseline');
  const {bytes}=await encodeDocument({...tree,graphiteTutorial:TUTORIAL},{profile:'compact',preserveGeometry:true,verify:true});
  const {graphiteTutorial,...restored}=await readDocument(bytes);
  if(!equalTree(graphiteTutorial,TUTORIAL)||!equalTree(restored,tree))throw Error('Unexpected changes to tutorial');
  const target=resolve(__dirname,'../resources/data',NAME);
  if(mode==='--replace'){
    const mirror=join(resolve(resources),'data',NAME);
    const old=readFileSync(target);
    if(await sha(old)!==previous||!old.equals(readFileSync(mirror)))throw Error('Distribution copies differ or have changed');
    for(const path of [target,mirror]){
      const temp=path+'.tmp';
      writeFileSync(temp,bytes,{flag:'wx'});
      try{
        if(!old.equals(readFileSync(path)))throw Error('Distribution copy changed during packing');
        renameSync(temp,path);
      }finally{rmSync(temp,{force:true});}
    }
  }else writeFileSync(target,bytes,{flag:'wx'});
  console.log({source:await sha(input),nodes:tree.nodes.length,canvas:tree.canvas,bytes:bytes.length,output:await sha(bytes)});
}
pack(...process.argv.slice(2)).catch(error=>{console.error(error);process.exitCode=1;});
