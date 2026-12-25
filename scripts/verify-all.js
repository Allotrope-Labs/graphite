const {resolve}=require('node:path');
const {readFileSync}=require('node:fs');
const {git,run,withSnapshot,verify,assets}=require('./export-community');
const root=resolve(__dirname,'..');

function cleanHead(){
  if(git(root,['status','--porcelain','--untracked-files=all']).length)throw Error('Commit the reviewed changes before verifying HEAD');
  return git(root,['rev-parse','HEAD']).toString().trim();
}

function verifyAll(sha=cleanHead()){
  console.log(`Graphite Dual Edition Verification · ${sha}`);
  if(sha!==cleanHead())throw Error('Expected the current HEAD');
  // Check tracked Full output before any test can regenerate a file.
  for(const args of [['run','check:build'],['run','lint'],['run','test','--only-failures'],
    ['run','test:profiles'],['run','test:community'],['run','test:compatibility'],
    ['test','./scripts/community-export.test.js','./scripts/prepare-release.test.js']]){
    run(root,...args);
    console.log(`${args.join(' ')}: PASS`);
  }
  const tree=withSnapshot(sha,({source,dir,paths})=>{
    run(source,'run','check:build');
    const exported=verify(source,dir,sha,paths);
    for(const name of assets){
      if(!exported.get(name).equals(readFileSync(resolve(root,'dist/community',name))))throw Error(`Working build differs from Git export: ${name}`);
    }
    return exported;
  });
  if(cleanHead()!==sha)throw Error('Source changed during verification');
  console.log('Automated checks: PASS · Publication: NOT STARTED');
  return tree;
}
if(require.main===module)verifyAll();
module.exports={cleanHead,verifyAll};
