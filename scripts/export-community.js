// Public exports always start from immutable Git blobs. Never walk the vault.
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const {tmpdir}=require('node:os');
const {dirname,resolve,relative,isAbsolute,sep,posix}=require('node:path');
const {parseArgs}=require('node:util');
const root=resolve(__dirname,'..');
const assets=['main.js','manifest.json','styles.css','engine-worker.js'];
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=(dir,path)=>fs.readFileSync(resolve(dir,path));
function write(dir,path,data){
  fs.mkdirSync(dirname(resolve(dir,path)),{recursive:true});
  fs.writeFileSync(resolve(dir,path),data,{flag:'wx'});
}
function git(cwd,args,input){
  return execFileSync('git',['--no-optional-locks',...args],{cwd,input,maxBuffer:256*1024*1024});
}
function run(cwd,...args){
  // Windows TEMP can contain an 8.3 alias. Bun resolves the entry points to
  // long names but prints module comments relative to the supplied cwd.
  execFileSync(process.execPath,args,{cwd:fs.realpathSync.native(cwd),stdio:'inherit'});
}
function safePath(path){
  if(!path||path.split('/').some(part=>!part||part==='.'||part==='..'||/^(?:\.git|\.opencode|node_modules|dist|graphite-recovery)$/i.test(part)||
    /[\\:\x00-\x1f*?"<>|]|[ .]$/.test(part)||/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)))throw Error(`Unsafe path: ${path}`);
  if(/(?:^|\/)(?:data\.json|personal-.*|graphite-frame-.*|\.env.*|.*\.(?:gph|graphite|bak|exe|dll|log|map|pyc|json\.gz))$/i.test(path)&&
     !['resources/data/Welcome to Graphite!.graphite','scripts/recognition-heldout.json.gz'].includes(path))throw Error(`Local-only path: ${path}`);
}
function snapshot(ref,dir){
  const sha=git(root,['rev-parse','--verify','--end-of-options',`${ref}^{commit}`]).toString().trim();
  const records=git(root,['ls-tree','-rz',sha]).toString().split('\0').filter(Boolean);
  const objects=new Map(),seen=new Set();
  for(const entry of records){
    const [meta,path]=entry.split('\t'),[mode,type,oid]=meta.split(' ');
    if(type!=='blob'||!['100644','100755'].includes(mode)||entry!==meta+'\t'+path||seen.has(path.toLowerCase()))throw Error(`Unsupported Git entry: ${entry}`);
    safePath(path);seen.add(path.toLowerCase());objects.set(path,oid);
  }
  const attrs=git(root,['check-attr',`--source=${sha}`,'-z','--stdin','export-ignore'],[...objects.keys()].join('\0')+'\0').toString().split('\0');
  if(attrs.length!==objects.size*3+1)throw Error('Incomplete Git attributes');
  const names=[...objects.keys()];
  for(let i=0;i<names.length;i++){
    if(attrs[3*i]!==names[i]||attrs[3*i+1]!=='export-ignore')throw Error('Mismatched Git attribute');
    if(attrs[3*i+2]==='set')objects.delete(names[i]);
  }
  const data=git(root,['cat-file','--batch'],[...objects.values()].join('\n')+'\n');
  let pos=0;
  for(const [path,id] of objects){
    const next=data.indexOf(10,pos),[oid,type,length]=data.toString('ascii',pos,next).split(' ');
    const end=next+1+Number(length);
    if(id!==oid||type!=='blob'||data[end]!==10)throw Error(`Invalid Git blob: ${path}`);
    write(dir,path,data.subarray(next+1,end));pos=end+1;
  }
  if(pos!==data.length)throw Error('Extra Git output');
  return {sha,paths:[...objects.keys()]};
}

function checkDocuments(tree){
  for(const [file,data] of tree){
    if(!file.endsWith('.md'))continue;
    for(const match of data.toString().matchAll(/\]\(([^)\s]+)\)|(?:src|srcset|href)="([^"]+)"/g)){
      const link=match[1]||match[2];
      if(/^https?:\/\//.test(link))continue;
      const [path,fragment]=decodeURIComponent(link).split('#');
      const target=path?posix.join(posix.dirname(file),path):file;
      if(!tree.has(target))throw Error(`Missing reference in ${file}: ${link}`);
      if(fragment&&target.endsWith('.md')){
        const text=tree.get(target).toString();
        const headings=[...text.matchAll(/^#+ (.+)$/gm)].map(m=>m[1].trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu,'').replaceAll(' ','-'));
        if(!headings.includes(fragment)&&!text.includes(`name="${fragment}"`))throw Error(`Missing heading in ${file}: ${link}`);
      }
    }
  }
}

function checkDistribution(source,tree,sha){
  const {disabledFiles,profile}=require(resolve(source,'scripts/profiles.js'));
  const excluded=disabledFiles(profile('community'));
  const metadata=JSON.parse(tree.get('SOURCE.json'));
  const url=JSON.parse(tree.get('manifest.json')).fundingUrl;
  if(metadata.sourceCommit!==sha||metadata.edition!=='community'||Object.keys(metadata.files).length!==tree.size-1)throw Error('Incomplete Community provenance');
  for(const [file,data] of tree){
    safePath(file);
    if(excluded.has(file)||/^(native\/|resources\/funding\/|docs\/assets\/(funding\/|support-(?!allotrope(?:-light)?\.svg$))|\.github\/|scripts\/(release|native-banner|sync-content|pen-pressure-owner)\.)/.test(file))throw Error(`Full-only file: ${file}`);
    const readme=file==='README.md'||file==='README.ru.md';
    if(!readme&&file!=='manifest.json'&&data.includes(url))throw Error(`Unexpected funding URL in ${file}`);
    // Historical exports predate the README support section.
    if(readme&&(tree.has('docs/assets/support-allotrope.svg')||data.includes(url))){
      const current='https://raw.githubusercontent.com/DM-13-Prod/Graphite-Resources/main/output/current/';
      if(!data.includes(`href="${url}"`)||!data.includes(`src="${current}loop.webp"`)||!data.includes(`srcset="${current}still.webp"`))
        throw Error(`Unexpected support links in ${file}`);
    }
    if(file!=='SOURCE.json'&&metadata.files[file]!==digest(data))throw Error(`Provenance mismatch: ${file}`);
  }
  const welcome='resources/data/Welcome to Graphite!.graphite';
  for(const file of [welcome,'resources/data/founders.json','default_templates.json','LICENSE','docs/THIRD_PARTY_NOTICES.md',
    'FEATHER-LICENSE.txt','DETEXIFY-ODbL.txt','docs/assets/quick-guide/LUCIDE-LICENSE.txt']){
    if(!tree.get(file)?.equals(read(source,file)))throw Error(`Changed embedded input: ${file}`);
  }
  if(!tree.get('main.js').includes(`const GRAPHITE_TUTORIAL_BASE64 = "${tree.get(welcome).toString('base64')}";`))throw Error('Embedded Welcome mismatch');
}

function verify(source,dir,sha,paths){
  // Rules, manifests and build scripts must come from the same commit, even for an old ref.
  const rules=resolve(source,'editions/community/export-rules.js');
  if(!paths.includes('editions/community/export-rules.js'))throw Error('This revision predates Community export rules');
  const {generate}=require(rules);
  const tree=generate(paths,sha);
  const second=generate(paths,sha);
  if(second.size!==tree.size)throw Error('Non-deterministic export');
  checkDocuments(new Map([...tree,['SOURCE.json',null]]));
  for(const [file,data] of tree){
    safePath(file);
    if(!second.get(file)?.equals(data))throw Error(`Non-deterministic export: ${file}`);
    write(dir,file,data);
  }
  run(source,'run','build:community');
  run(dir,'install','--frozen-lockfile');
  run(dir,'run','build');
  run(dir,'run','test');
  run(dir,'run','lint');
  run(dir,'run','check:build');
  for(const file of assets){
    const bytes=read(dir,file);
    const reference=read(source,'dist/community/'+file),hash=digest(bytes);
    if(!bytes.equals(reference)||hash!==digest(reference))throw Error(`Build mismatch: ${file}`);
    console.log(`SHA-256 ${hash}  ${file}`);
    if(tree.has(file)&&!tree.get(file).equals(bytes))throw Error(`Build overwrote ${file}`);
    tree.set(file,bytes);
  }
  for(const [file,data] of tree)if(!data.equals(read(dir,file)))throw Error(`Modified build input: ${file}`);
  const pkg=JSON.parse(tree.get('package.json'));
  const provenance={schemaVersion:1,edition:'community',profile:'community',version:pkg.version,
    sourceRepository:'Allotrope-Labs/graphite',sourceCommit:sha,buildTool:pkg.packageManager,exportFormat:1,
    files:Object.fromEntries([...tree.keys()].sort().map(key=>[key,digest(tree.get(key))]))};
  tree.set('SOURCE.json',Buffer.from(JSON.stringify(provenance,null,2)+'\n'));
  checkDistribution(source,tree,sha);
  console.log(`Verified ${tree.size} files; SOURCE.json SHA-256 ${digest(tree.get('SOURCE.json'))}`);
  return tree;
}

function destination(dir){
  const rel=relative(root,dir);
  if(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))throw Error('Community must be outside Full');
  if(fs.realpathSync(dir)!==dir||!fs.lstatSync(resolve(dir,'.git')).isDirectory())throw Error('Expected an independent checkout');
  const local=(...args)=>git(dir,args).toString().trim();
  if(!/^(?:https:\/\/github\.com\/|git@github\.com:)Allotrope-Labs\/graphite-community(?:\.git)?$/i.test(local('remote','get-url','origin'))||
     local('symbolic-ref','--short','HEAD')!=='main'||local('status','--porcelain','--untracked-files=all'))throw Error('Expected a clean graphite-community/main checkout with the official origin');
  const tracked=local('ls-files','-z').split('\0').filter(Boolean);
  for(const file of tracked){
    safePath(file);
    const path=resolve(dir,file);
    if(fs.realpathSync(path)!==path||!fs.lstatSync(path).isFile())throw Error(`Unexpected tracked entry: ${file}`);
  }
  const existing=new Map();
  if(tracked.length){
    if(!tracked.includes('SOURCE.json'))throw Error('Refusing to overwrite an unmanaged repository');
    const previous=JSON.parse(read(dir,'SOURCE.json'));
    if(previous.edition!=='community'||previous.sourceRepository!=='Allotrope-Labs/graphite'||previous.exportFormat!==1)throw Error('Unknown source provenance');
    for(const file of tracked){
      const data=read(dir,file);
      if(file!=='SOURCE.json'&&digest(data)!==previous.files[file])throw Error(`Locally modified export: ${file}`);
      existing.set(file,data);
    }
    if(Object.keys(previous.files).length!==tracked.length-1)throw Error('Incomplete previous export');
  }
  return existing;
}
function update(dir,tree,dryRun){
  const old=destination(dir),changed=[];
  for(const file of new Set([...old.keys(),...tree.keys()])){
    safePath(file);
    let path=dir;
    for(const part of file.split('/')){
      path=resolve(path,part);
      if(fs.lstatSync(path,{throwIfNoEntry:false})?.isSymbolicLink())throw Error(`Unexpected link: ${path}`);
    }
    if(!old.has(file)&&fs.existsSync(path))throw Error(`Unmanaged file: ${file}`);
    if(!tree.has(file)||!tree.get(file).equals(old.get(file)??Buffer.alloc(0))||!old.has(file))changed.push(file);
  }
  console.log(`${dryRun?'Preview':'Export'}: ${tree.size} files, ${changed.length} changes`);
  if(dryRun){for(const file of changed)console.log(`${!tree.has(file)?'-':old.has(file)?'M':'+'} ${file}`);return;}
  const applied=[];
  try{
    for(const file of changed){
      if(old.has(file))fs.unlinkSync(resolve(dir,file));
      applied.push(file);
      if(tree.has(file))write(dir,file,tree.get(file));
    }
    for(const [file,data] of tree)if(!read(dir,file).equals(data))throw Error(`Write failed: ${file}`);
  }catch(error){
    for(const file of applied.reverse()){
      if(tree.has(file))fs.rmSync(resolve(dir,file),{force:true});
      if(old.has(file))write(dir,file,old.get(file));
    }
    throw error;
  }
}
function withSnapshot(ref,callback){
  const temp=fs.mkdtempSync(resolve(fs.realpathSync.native(tmpdir()),'graphite-c0-'));
  try{
    const source=resolve(temp,'source'),dir=resolve(temp,'community');
    const {sha,paths}=snapshot(ref,source);
    console.log(`Graphite source: ${sha}`);
    if(paths.includes('editions/community/export-rules.js'))
      run(source,'install','--frozen-lockfile','--ignore-scripts');
    return callback({sha,paths,source,dir});
  }finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:3});}
}
if(require.main===module){
  const {values}=parseArgs({args:process.argv.slice(2).filter(s=>s!=='--'),options:{ref:{type:'string',default:'HEAD'},
    output:{type:'string'},verify:{type:'boolean'},'dry-run':{type:'boolean'}}});
  withSnapshot(values.ref,({source,dir,sha,paths})=>{
    const tree=verify(source,dir,sha,paths);
    if(!values.verify)update(resolve(values.output||resolve(root,'../graphite-community')),tree,values['dry-run']);
  });
}
module.exports={safePath,destination,withSnapshot,verify,update,assets,digest,run,git,checkDocuments};
