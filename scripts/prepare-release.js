// Local preparation only. Publication and registry changes are separate actions.
const fs=require('node:fs');
const {resolve}=require('node:path');
const {parseArgs}=require('node:util');
const {execFileSync}=require('node:child_process');
const {git,digest,destination}=require('./export-community');
const {verifyAll,cleanHead}=require('./verify-all');
const {manifestFor,identity}=require('./profiles');
const root=resolve(__dirname,'..');
const community=resolve(root,'../graphite-community');
const install=['main.js','manifest.json','styles.css'];
const editions=['full','community'];
const semver=/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

// Only installable content should trigger a release. A version bump alone or a
// new development SHA in SOURCE.json does not change what the user receives.
function changed(current,previous){
  if(!previous)return true;
  function payload(files){
    const manifest=JSON.parse(files.get('manifest.json'));
    delete manifest.version;
    return JSON.stringify([manifest,digest(files.get('main.js')),digest(files.get('styles.css'))]);
  }
  return payload(current)!==payload(previous);
}

function latest(dir){
  const version=git(dir,['tag','--sort=-version:refname','--list']).toString().split(/\r?\n/).find(v=>semver.test(v));
  if(!version)return null;
  const files=new Map(install.map(file=>[file,git(dir,['show',`refs/tags/${version}:${file}`])]));
  if(JSON.parse(files.get('manifest.json')).version!==version)throw Error(`Incorrect release tag ${version} in ${dir}`);
  return {version,files};
}

// A review is specific to an immutable pair of commits and the three installed
// files. Keep the report outside both checkouts so signing off cannot change them.
const checks={
  desktop:'minimum and current Obsidian Desktop',
  visual:'visual review (RU/EN, both themes, narrow windows, reduced motion)',
  integrations:'Graph Banner and Breadcrumbs in both load orders',
  updates:'Update all with older Full, disabled and pinned in BRAT',
  switching:'edition transfer and recovery',
  requirements:'Community Directory submission requirements',
  pen:'physical pen',eraser:'hardware eraser',directory:'Community Directory preview scan'
};
function acceptanceForm(version,sourceCommit,communityCommit,tree){
  return {version,sourceCommit,communityCommit,
    files:Object.fromEntries(install.map(file=>[file,digest(tree.get(file))])),
    checks:Object.fromEntries(Object.keys(checks).map(key=>[key,{status:'pending',notes:''}]))};
}
function acceptanceBlockers(expected,report,previous){
  if(report && (!expected || ['version','sourceCommit','communityCommit'].some(k=>report[k]!==expected[k]) ||
      install.some(file=>report.files?.[file]!==expected.files[file])))return ['Acceptance does not match the candidate commits or files'];
  const pending=[];
  for(const [key,label] of Object.entries(checks)){
    const check=report?.checks?.[key];
    const deferred=key==='directory'&&!previous&&expected?.version==='1.1.1'&&check?.status==='at-submission';
    if((!deferred&&check?.status!=='pass')||typeof check?.notes!=='string'||!check.notes.trim())pending.push(label);
  }
  return pending.map(label=>`Acceptance pending: ${label}`);
}
function blockers(version,edition,manifest,previous,{candidate=false,form,report}={}){
  const reasons=[];
  if(version!==manifest.version||!semver.test(version))reasons.push(`Commit matching package and manifest versions first (current: ${manifest.version})`);
  if(previous&&Bun.semver.order(version,previous)<=0)reasons.push(`Version must be newer than ${previous}`);
  const expected=identity(edition);
  if(manifest.id!==expected.id)reasons.push(`Update All requires the ${expected.id} ID`);
  if(manifest.minAppVersion!==expected.minAppVersion)reasons.push(`Expected Obsidian minimum ${expected.minAppVersion}`);
  if(edition==='community'){
    if(version==='1.1.0')reasons.push('Community 1.1.0 is internal only');
    if(!candidate)reasons.push(...acceptanceBlockers(form,report,previous));
  }
  return reasons;
}

function prepare(version,edition='both',{candidate=false,acceptance}={}){
  if(!semver.test(version)||!['both',...editions].includes(edition))throw Error('Usage: release:prepare -- X.Y.Z [--edition full|community|both] [--candidate | --acceptance FILE]');
  if(candidate&&(edition!=='community'||acceptance))throw Error('Use --candidate only with --edition community and without --acceptance');
  if(acceptance&&edition==='full')throw Error('Acceptance applies to Community only');
  const sha=cleanHead(),selected=edition==='both'?editions:[edition];
  const manifest=JSON.parse(git(root,['show',`${sha}:manifest.json`]));
  const full=latest(root);
  if(!full)throw Error('Missing Full release tags');
  const previous={full};
  let form,report;
  if(selected.includes('community')){
    const checkout=destination(community);
    previous.community=latest(community);
    if(candidate||acceptance){
      const commit=git(community,['rev-parse','HEAD']).toString().trim();
      const source=JSON.parse(checkout.get('SOURCE.json'));
      if(source.sourceCommit!==sha||source.version!==version)throw Error('Export and commit this source revision first');
      form=acceptanceForm(version,sha,commit,checkout);
      if(acceptance)report=JSON.parse(fs.readFileSync(resolve(acceptance),'utf8'));
    }
  }
  const reasons=selected.flatMap(name=>blockers(version,name,name==='full'?manifest:manifestFor(name,manifest),previous[name]?.version,
    {candidate,form,report}).map(reason=>`${name}: ${reason}`));
  if(reasons.length){
    console.error(`Graphite ${version} · BLOCKED\n${reasons.join('\n')}\nPublication: NOT STARTED`);
    process.exitCode=1;return;
  }
  if(report){
    for(const [name,commit] of [['graphite',sha],['graphite-community',form.communityCommit]]){
      const repo=`repos/Allotrope-Labs/${name}`;
      const read=path=>JSON.parse(execFileSync('gh',['api',repo+path],{encoding:'utf8'}));
      if(read('').visibility!=='public'||read(`/git/commits/${commit}`).sha!==commit)throw Error(`Missing public revision: ${name} ${commit}`);
    }
    if(report.checks.directory.status==='at-submission')console.log('Directory scan: REQUIRED AT SUBMISSION (first GitHub release only)');
  }
  const tree=verifyAll(sha);
  const files={community:tree,full:new Map(install.map(file=>[file,git(root,['show',`${sha}:${file}`])]))};
  const plan=selected.filter(name=>changed(files[name],previous[name]?.files));
  for(const name of selected)if(!plan.includes(name))console.log(`${name}: no user-facing change`);
  if(!plan.length)return;
  if(plan.includes('community')){
    const checkout=destination(community);
    if(git(community,['rev-parse','HEAD']).toString().trim()!==form.communityCommit||checkout.size!==tree.size||[...tree].some(([file,data])=>!data.equals(checkout.get(file)??Buffer.alloc(0))))throw Error('Community checkout differs from verified export');
  }
  const out=fs.mkdtempSync(resolve(require('node:os').tmpdir(),`graphite-${version}-${candidate?'candidate-':''}`));
  try{
    for(const name of plan){
      const dir=resolve(out,name);fs.mkdirSync(dir);
      if(name==='full')execFileSync('python',['-B','scripts/release.py','--ref',sha,'--output',dir],{cwd:root,stdio:'inherit'});
      else for(const file of install)fs.writeFileSync(resolve(dir,file),tree.get(file),{flag:'wx'});
      for(const file of install){
        const data=fs.readFileSync(resolve(dir,file));
        if(!data.equals(files[name].get(file)))throw Error(`Release mismatch: ${name}/${file}`);
        console.log(`SHA-256 ${digest(data)}  ${name}/${file}`);
      }
    }
    if(candidate){
      fs.writeFileSync(resolve(out,'acceptance.json'),JSON.stringify(form,null,2)+'\n',{flag:'wx'});
      console.log(`CANDIDATE ONLY · Acceptance pending: ${out} · Publication: BLOCKED`);
    }else console.log(`Prepared ${plan.join(', ')} at ${out} from ${sha} · Publication: NOT STARTED`);
  }catch(error){fs.rmSync(out,{recursive:true,force:true});throw error;}
}
if(require.main===module){
  const {values,positionals}=parseArgs({args:process.argv.slice(2).filter(arg=>arg!=='--'),allowPositionals:true,options:{edition:{type:'string'},candidate:{type:'boolean'},acceptance:{type:'string'}}});
  if(positionals.length!==1)throw Error('Expected exactly one release version');
  prepare(positionals[0],values.edition,values);
}
module.exports={changed,blockers,latest,acceptanceForm,acceptanceBlockers};
