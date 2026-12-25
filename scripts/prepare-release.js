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

function blockers(version,edition,manifest,previous){
  const reasons=[];
  if(version!==manifest.version||!semver.test(version))reasons.push(`Commit matching package and manifest versions first (current: ${manifest.version})`);
  if(previous&&Bun.semver.order(version,previous)<=0)reasons.push(`Version must be newer than ${previous}`);
  const expected=identity(edition);
  if(manifest.id!==expected.id)reasons.push(`Update All requires the ${expected.id} ID`);
  if(manifest.minAppVersion!==expected.minAppVersion)reasons.push(`Expected Obsidian minimum ${expected.minAppVersion}`);
  if(edition==='community'){
    if(version==='1.1.0')reasons.push('Community 1.1.0 is internal only');
    // Retire each guard only with the corresponding acceptance evidence.
    reasons.push('Desktop acceptance pending: physical pen, hardware eraser and visual review',
      'Public source revision, Community Directory review scan and submission requirements pending');
  }
  return reasons;
}

function prepare(version,edition='both'){
  if(!semver.test(version)||!['both',...editions].includes(edition))throw Error('Usage: release:prepare -- X.Y.Z [--edition full|community|both]');
  const sha=cleanHead(),selected=edition==='both'?editions:[edition];
  const manifest=JSON.parse(git(root,['show',`${sha}:manifest.json`]));
  const full=latest(root);
  if(!full)throw Error('Missing Full release tags');
  const previous={full};
  const reasons=selected.flatMap(name=>blockers(version,name,name==='full'?manifest:manifestFor(name,manifest),previous[name]?.version).map(reason=>`${name}: ${reason}`));
  if(reasons.length){
    console.error(`Graphite ${version} · BLOCKED\n${reasons.join('\n')}\nPublication: NOT STARTED`);
    process.exitCode=1;return;
  }
  if(selected.includes('community')){
    destination(community);
    previous.community=latest(community);
    if(previous.community&&Bun.semver.order(version,previous.community.version)<=0)throw Error('Community tag already released or newer');
  }
  const tree=verifyAll(sha);
  const files={community:tree,full:new Map(install.map(file=>[file,git(root,['show',`${sha}:${file}`])]))};
  const plan=selected.filter(name=>changed(files[name],previous[name]?.files));
  for(const name of selected)if(!plan.includes(name))console.log(`${name}: no user-facing change`);
  if(!plan.length)return;
  if(plan.includes('community')){
    const checkout=destination(community);
    if(checkout.size!==tree.size||[...tree].some(([file,data])=>!data.equals(checkout.get(file)??Buffer.alloc(0))))throw Error('Community checkout differs from verified export');
  }
  const out=fs.mkdtempSync(resolve(require('node:os').tmpdir(),`graphite-${version}-`));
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
    console.log(`Prepared ${plan.join(', ')} at ${out} from ${sha} · Publication: NOT STARTED`);
  }catch(error){fs.rmSync(out,{recursive:true,force:true});throw error;}
}
if(require.main===module){
  const {values,positionals}=parseArgs({args:process.argv.slice(2).filter(arg=>arg!=='--'),allowPositionals:true,options:{edition:{type:'string'}}});
  if(positionals.length!==1)throw Error('Expected exactly one release version');
  prepare(positionals[0],values.edition);
}
module.exports={changed,blockers,latest};
