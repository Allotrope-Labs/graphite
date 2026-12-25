// Offline transfer. Released Full builds cannot import from a different
// plugin ID, and a running Obsidian can flush a stale hotkey map on exit.
const fs=require('node:fs');
const {resolve,join,dirname,basename}=require('node:path');
const {parseArgs}=require('node:util');
const {createHash,randomUUID}=require('node:crypto');
const ids=require('../src/edition-ids');
const {migrateSettings}=require('../src/settings/migrations');
const {importSamples}=require('../engine/symbol-templates');

// Limit the transfer to commands implemented in both editions. The profile
// tests check this list against the actual Community command registration.
const sharedCommands=[
  'storage-file','storage-import','storage-convert','storage-batch','storage-recovery',
  'calibrate-symbols','pie-menu-settings','content-reserves','toggle-sketch-mode',
  'tool-transform','tool-scissors','tool-paperclip','tool-spacing','tool-ink',
  'restore-symbol-ink','recognize-arrows'
];
const files=['data.json','default_templates.json','graphite-personal-templates.json'];
const hash=data=>data===null?null:createHash('sha256').update(data).digest('hex');
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
const parse=data=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));

function read(path){
  const stat=fs.lstatSync(path,{throwIfNoEntry:false});
  if(!stat)return null;
  if(!stat.isFile()||stat.isSymbolicLink())throw Error(`Expected a regular file: ${path}`);
  return fs.readFileSync(path);
}
function directory(path){
  if(!fs.lstatSync(path).isDirectory()||fs.realpathSync.native(path)!==path)throw Error(`Expected a local directory without links: ${path}`);
  return path;
}
function disabled(config){
  const data=read(join(config,'community-plugins.json'));
  const enabled=data===null?[]:parse(data);
  if(!Array.isArray(enabled)||Object.values(ids).some(id=>enabled.includes(id)))throw Error('Disable both editions and close Obsidian first');
}
function configuration(path){
  const config=directory(resolve(path));
  disabled(config);
  const plugins=directory(join(config,'plugins'));
  for(const id of Object.values(ids)){
    const dir=directory(join(plugins,id));
    const manifest=parse(read(join(dir,'manifest.json')));
    if(manifest.id!==id||manifest.name!=='Graphite'||manifest.author!=='Allotrope')throw Error(`Unexpected manifest in ${dir}`);
  }
  return config;
}

function transferHotkeys(data,from,to,conflicts){
  const keys=parse(data);
  if(!object(keys))throw Error('Invalid hotkeys.json');
  let changed=false;
  for(const command of sharedCommands){
    const source=`${from}:${command}`,target=`${to}:${command}`;
    for(const key of [source,target]){
      if(Object.hasOwn(keys,key)&&(!Array.isArray(keys[key])||keys[key].some(h=>!object(h)||!Array.isArray(h.modifiers)||
        !h.modifiers.every(m=>typeof m==='string')||!(typeof h.key==='string'||typeof h.code==='string'))))throw Error(`Invalid hotkeys: ${key}`);
    }
    if(JSON.stringify(keys[source])===JSON.stringify(keys[target]))continue;
    if(Object.hasOwn(keys,target))conflicts.push(target);
    // [] means explicitly unbound. A missing entry restores host defaults.
    if(Object.hasOwn(keys,source))keys[target]=keys[source];
    else delete keys[target];
    changed=true;
  }
  return changed?json(keys):data;
}
function plan(path,to){
  if(!Object.hasOwn(ids,to))throw Error('Expected --to community or --to full');
  const config=configuration(path),from=to==='community'?'full':'community';
  const changes=[],conflicts=[];
  for(const file of files){
    const source=join(config,'plugins',ids[from],file),target=join(config,'plugins',ids[to],file);
    const after=read(source);
    if(after===null)continue;
    const before=read(target);
    if(file==='data.json'){
      for(const data of [after,before])if(data!==null){
        const raw=parse(data);
        if(!object(raw))throw Error('Invalid Graphite data.json');
        migrateSettings(raw,'en'); // Validate schema, then keep the exact bytes.
      }
    }else importSamples(after.toString(),file==='default_templates.json'?'default':'personal');
    if(before?.equals(after))continue;
    if(before!==null)conflicts.push(file);
    changes.push({file,target,before,after,source});
  }
  const target=join(config,'hotkeys.json'),before=read(target);
  if(before!==null){
    const after=transferHotkeys(before,ids[from],ids[to],conflicts);
    if(!after.equals(before))changes.push({file:'hotkeys.json',target,before,after});
  }
  return {config,to,changes,conflicts};
}

function restorePlan(path,name){
  const config=configuration(path);
  if(!/^graphite-switch-[a-zA-Z0-9]+$/.test(name))throw Error('Expected a graphite-switch backup directory name');
  const backup=directory(join(config,name)),index=parse(read(join(backup,'backup.json')));
  if(index.version!==1||!Object.hasOwn(ids,index.to)||!object(index.files))throw Error('Invalid backup');
  const changes=[];
  for(const [file,entry] of Object.entries(index.files)){
    if(file!=='hotkeys.json'&&!files.includes(file))throw Error('Unexpected backup file');
    const target=file==='hotkeys.json'?join(config,file):join(config,'plugins',ids[index.to],file);
    const before=read(target),after=read(join(backup,file));
    if(hash(after)!==entry.before)throw Error(`Damaged backup: ${file}`);
    if(hash(before)===entry.before)continue; // Also recover interrupted transfers.
    if(hash(before)!==entry.after)throw Error(`Changed since transfer: ${file}`);
    changes.push({file,target,before,after});
  }
  return {config,to:index.to,changes,conflicts:[]};
}

function replace(target,expected,value){
  directory(dirname(target));
  const temp=target+'.'+randomUUID()+'.tmp';
  if(value!==null)fs.writeFileSync(temp,value,{flag:'wx',mode:0o600});
  try{
    if(hash(read(target))!==hash(expected))throw Error(`Changed during transfer: ${target}`);
    if(value===null)fs.unlinkSync(target);
    else fs.renameSync(temp,target);
  }finally{if(fs.existsSync(temp))fs.unlinkSync(temp);}
}
function apply({config,to,changes,conflicts},replaceConflicts=false){
  if(conflicts.length&&!replaceConflicts)throw Error('Review conflicts; use --replace to use the source values');
  if(!changes.length)return null;
  configuration(config);
  const backup=fs.mkdtempSync(join(config,'graphite-switch-'));
  const index={version:1,to,files:{}};
  for(const {file,before,after} of changes){
    if(before!==null)fs.writeFileSync(join(backup,file),before,{flag:'wx',mode:0o600});
    if(hash(read(join(backup,file)))!==hash(before))throw Error(`Backup failed: ${file}`);
    index.files[file]={before:hash(before),after:hash(after)};
  }
  fs.writeFileSync(join(backup,'backup.json'),json(index),{flag:'wx',mode:0o600});
  const applied=[];
  try{
    for(const change of changes){
      const {target,before,after,source}=change;
      disabled(config);
      if(source&&hash(read(source))!==hash(after))throw Error(`Source changed: ${source}`);
      replace(target,before,after);
      applied.push(change);
      if(hash(read(target))!==hash(after))throw Error(`Verification failed: ${target}`);
    }
  }catch(error){
    const errors=[error];
    for(const {target,before,after} of applied.reverse()){
      try{replace(target,after,before);}catch(failure){errors.push(failure);}
    }
    if(errors.length>1)throw new AggregateError(errors,`Check backup: ${backup}`);
    throw error;
  }
  return basename(backup);
}

if(require.main===module){
  const {values,positionals}=parseArgs({args:process.argv.slice(2),allowPositionals:true,options:{
    to:{type:'string'},restore:{type:'string'},apply:{type:'boolean'},replace:{type:'boolean'}
  }});
  if(positionals.length!==1||!!values.to===!!values.restore||values.restore&&values.replace)
    throw Error('Usage: bun scripts/switch-edition.js <config-directory> (--to community|full [--replace] | --restore <backup-name>) [--apply]');
  const transfer=values.restore?restorePlan(positionals[0],values.restore):plan(positionals[0],values.to);
  console.log(`${values.restore?'Restore':'Transfer to'} ${ids[transfer.to]} in ${transfer.config}`);
  for(const change of transfer.changes)console.log(change.target);
  if(transfer.conflicts.length)console.log('Conflicts:',transfer.conflicts.join(', '));
  if(!transfer.changes.length)console.log('Already up to date');
  else if(values.apply)console.log('Verified. Backup:',apply(transfer,values.replace));
  else console.log('Preview only. Close Obsidian before using --apply.');
}
module.exports={sharedCommands,plan,apply,restorePlan};
