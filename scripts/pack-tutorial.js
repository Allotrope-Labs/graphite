// Maintainer tool: create a new distribution asset, never modify a vault file.
const {readFileSync,writeFileSync}=require('fs');
const {resolve}=require('path');
const {NAME,TUTORIAL}=require('../src/onboarding/tutorial-asset');
const {openDocument,readDocument}=require('../engine/storage/reader');
const {encodeDocument}=require('../engine/storage/writer');
const {equalTree,sha}=require('../engine/storage/primitives');

async function pack(source){
  if(!source)throw Error('Usage: bun scripts/pack-tutorial.js <original compact drawing>');
  const input=readFileSync(source),opened=await openDocument(input);
  if(opened.format!=='grph'||opened.profile!=='compact')throw Error('Expected Compact GRPH');
  const tree=await opened.materialize();
  if(Object.hasOwn(tree,'graphiteTutorial'))throw Error('Source already has a tutorial marker');
  const {bytes}=await encodeDocument({...tree,graphiteTutorial:TUTORIAL},{profile:'compact',preserveGeometry:true,verify:true});
  const {graphiteTutorial,...restored}=await readDocument(bytes);
  if(!equalTree(graphiteTutorial,TUTORIAL)||!equalTree(restored,tree))throw Error('Unexpected changes to tutorial');
  const target=resolve(__dirname,'../resources/data',NAME);
  writeFileSync(target,bytes,{flag:'wx'});
  console.log({source:await sha(input),nodes:tree.nodes.length,canvas:tree.canvas,bytes:bytes.length,output:await sha(bytes)});
}
pack(process.argv[2]).catch(error=>{console.error(error);process.exitCode=1;});
