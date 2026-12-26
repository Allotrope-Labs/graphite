const {test,expect,afterEach}=require('bun:test');
const fs=require('node:fs');
const {join}=require('node:path');
const {tmpdir}=require('node:os');
const {plan,apply,restorePlan}=require('./switch-edition');
const {exportSamples}=require('../engine/symbol-templates');
const dirs=[];
afterEach(()=>{for(const dir of dirs.splice(0))fs.rmSync(dir,{recursive:true,force:true});});
function fixture(){
  const config=fs.mkdtempSync(join(fs.realpathSync.native(tmpdir()),'graphite-settings-'));
  dirs.push(config);
  const dir=id=>join(config,'plugins',id),full=dir('graphite'),community=dir('graphite-community');
  for(const id of ['graphite','graphite-community']){
    fs.mkdirSync(dir(id),{recursive:true});
    const name=id==='graphite'?'Graphite':'Graphite Community Edition';
    fs.writeFileSync(join(dir(id),'manifest.json'),JSON.stringify({...require('../manifest.json'),id,name}));
  }
  const keys=join(config,'hotkeys.json'),enabled=join(config,'community-plugins.json');
  fs.writeFileSync(enabled,'["unrelated"]');
  const data=join(full,'data.json'),copy=join(community,'data.json');
  fs.writeFileSync(data,'\ufeff{ "settingsVersion": 5, "language":"ru", "extension": 9007199254740993 }');
  return {config,full,community,keys,enabled,data,copy};
}
const read=path=>fs.readFileSync(path,'utf8');
const binding=[{modifiers:['Mod','Shift'],key:'G'}];

test('preview and round trip preserve exact settings, explicit empty keys, unknown commands and template exports',()=>{
  const {config,full,community,keys,data,copy}=fixture();
  const initial={'graphite:tool-ink':binding,'graphite:calibrate-symbols':[],'graphite:full-only':binding,
    'another:tool-ink':binding,'graphite-community:future':[]};
  fs.writeFileSync(keys,JSON.stringify(initial));
  const templates=['default_templates.json','graphite-personal-templates.json'];
  for(const name of templates)fs.writeFileSync(join(full,name),exportSamples([],name==='default_templates.json'));
  const first=plan(config,'community');
  expect(first.conflicts).toEqual([]);expect(fs.existsSync(copy)).toBe(false);
  const backup=apply(first);
  expect(read(copy)).toBe(read(data));
  for(const name of templates)expect(read(join(community,name))).toBe(read(join(full,name)));
  expect(JSON.parse(read(keys))).toEqual({...initial,'graphite-community:tool-ink':binding,'graphite-community:calibrate-symbols':[]});
  expect(apply(plan(config,'community'))).toBeNull();
  const changed={...JSON.parse(read(keys)),'graphite-community:tool-ink':[], 'graphite-community:tool-spacing':[{modifiers:[],code:'KeyX'}]};
  delete changed['graphite-community:calibrate-symbols'];
  fs.writeFileSync(keys,JSON.stringify(changed));fs.writeFileSync(copy,'{"language":"en"}');
  expect(()=>restorePlan(config,backup)).toThrow('Changed since transfer');
  const back=plan(config,'full');
  expect(back.conflicts.sort()).toEqual(['data.json','graphite:calibrate-symbols','graphite:tool-ink']);
  expect(()=>apply(back)).toThrow('conflicts');
  const previous=read(data),restore=apply(back,true);
  expect(read(data)).toBe(read(copy));
  const expected={...changed,'graphite:tool-ink':[],'graphite:tool-spacing':changed['graphite-community:tool-spacing']};
  delete expected['graphite:calibrate-symbols'];
  expect(JSON.parse(read(keys))).toEqual(expected);
  apply(restorePlan(config,restore));
  expect(read(data)).toBe(previous);expect(read(keys)).toBe(JSON.stringify(changed));
});

test('transfer accepts the original 1.1.1 Community name and refuses an unrelated graphite folder',()=>{
  const {config,community,full,copy}=fixture();
  const ce=join(community,'manifest.json'),other=join(full,'manifest.json');
  fs.writeFileSync(ce,JSON.stringify({...JSON.parse(read(ce)),name:'Graphite',version:'1.1.1'}));
  expect(plan(config,'community').changes.map(c=>c.target)).toContain(copy);
  fs.writeFileSync(other,JSON.stringify({...JSON.parse(read(other)),author:'Real-Fruit-Snacks'}));
  for(const to of ['community','full'])expect(()=>plan(config,to)).toThrow('Unexpected manifest');
  expect(fs.existsSync(copy)).toBe(false);
});

test('a later disk change rolls back earlier writes without replacing the newer edit',()=>{
  const {config,keys,copy,data}=fixture();
  fs.writeFileSync(keys,JSON.stringify({'graphite:tool-ink':binding}));
  const stale=plan(config,'community');
  fs.writeFileSync(keys,'{"other":[]}');
  expect(()=>apply(stale)).toThrow('Changed during transfer');
  expect(fs.existsSync(copy)).toBe(false);expect(read(keys)).toBe('{"other":[]}');
  const backup=apply(plan(config,'community'));
  expect(read(data)).toBe(read(copy));
  apply(restorePlan(config,backup));expect(fs.existsSync(copy)).toBe(false);
  expect(()=>restorePlan(config,'../'+backup)).toThrow('backup directory');
});

test('disabled editions, valid manifests and readable settings and hotkeys are required before writing',()=>{
  const {config,community,enabled,keys,data,copy}=fixture();
  for(const id of ['graphite','graphite-community']){
    fs.writeFileSync(enabled,JSON.stringify([id]));expect(()=>plan(config,'community')).toThrow('Disable both');
  }
  fs.writeFileSync(enabled,'[]');
  fs.writeFileSync(keys,'{"graphite:tool-ink":[{}]}');expect(()=>plan(config,'community')).toThrow('Invalid hotkeys');
  fs.writeFileSync(keys,'{}');
  for(const invalid of ['null','[]','{','{"settingsVersion":999}']){
    fs.writeFileSync(data,invalid);expect(()=>plan(config,'community')).toThrow();
  }
  fs.writeFileSync(join(community,'manifest.json'),'{"id":"graphite"}');
  expect(()=>plan(config,'community')).toThrow('Unexpected manifest');
  expect(fs.existsSync(copy)).toBe(false);
});
