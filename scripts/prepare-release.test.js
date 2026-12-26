const {test,expect}=require('bun:test');
const {changed,blockers,acceptanceForm}=require('./prepare-release');
const {manifestFor}=require('./profiles');
const manifest=require('../manifest.json');
const version='1.1.1',candidate={...manifest,version};

test('current and future Community versions cannot bypass channel protection, even without a prior Community tag',()=>{
  for(const [v,prev] of [['1.1.0',null],[version,null],['1.2.0','1.1.1']]){
    const reasons=blockers(v,'community',{...manifest,version:v},prev);
    expect(reasons.join(' ')).toMatch(/Update All.*graphite-community/);
    expect(reasons.join(' ')).toContain('1.5.3');
    const correct=blockers(v,'community',manifestFor('community',{...manifest,version:v}),prev).join(' ');
    expect(correct).not.toMatch(/Update All requires|Expected Obsidian minimum/);
    expect(correct).toContain('physical pen');expect(correct).toContain('Directory');
    expect(correct.includes('internal only')).toBe(v==='1.1.0');
  }
  expect(blockers(version,'full',candidate,'1.1.0')).toEqual([]);
  expect(blockers(version,'full',manifestFor('community',candidate),'1.1.0')).toHaveLength(2);
  expect(blockers(version,'full',candidate,version).length).toBeGreaterThan(0);
  expect(blockers('1.2.0','full',candidate,'1.1.0').length).toBeGreaterThan(0);
});

test('only a test candidate may be staged without acceptance, and it still needs the correct update channel',()=>{
  const ce=manifestFor('community',candidate);
  const preview=(v,manifest,previous)=>blockers(v,'community',manifest,previous,{candidate:true});
  expect(preview(version,ce,null)).toEqual([]);
  expect(preview('1.1.0',{...ce,version:'1.1.0'},null)).toContain('Community 1.1.0 is internal only');
  expect(preview(version,ce,version).join()).toContain('newer');
  expect(preview(version,candidate,null).join()).toMatch(/Update All.*1.5.3/);
});

test('Community acceptance binds both commits and every asset; only the first directory scan may wait',()=>{
  const ce=manifestFor('community',candidate),tree=new Map([['main.js','a'],['styles.css','b'],['manifest.json',JSON.stringify(ce)]]);
  const form=acceptanceForm(version,'source','export',tree),report=structuredClone(form);
  const gate=(evidence=report,previous=null,expected=form)=>blockers(expected.version,'community',{...ce,version:expected.version},previous,{form:expected,report:evidence});
  expect(gate().length).toBeGreaterThan(0);
  for(const item of Object.values(report.checks))Object.assign(item,{status:'pass',notes:'fixture evidence'});
  report.checks.directory.status='at-submission';
  report.checks.pen.status='pending';report.checks.eraser.notes=' ';
  expect(gate()).toEqual(['Acceptance pending: physical pen','Acceptance pending: hardware eraser']);
  report.checks.pen.status='pass';report.checks.eraser.notes='device test';expect(gate()).toEqual([]);
  expect(gate(report,'1.1.0').join()).toContain('Directory');
  const next={...form,version:'1.1.2'};
  expect(gate({...report,version:next.version},null,next).join()).toContain('Directory');
  report.checks.directory.status='pass';expect(gate(report,'1.1.0')).toEqual([]);
  for(const key of ['sourceCommit','communityCommit','version'])expect(gate({...report,[key]:'old'}).join()).toContain('does not match');
  for(const file of tree.keys())expect(gate({...report,files:{...report.files,[file]:'old'}}).join()).toContain('does not match');
});

test('release comparison ignores provenance and version-only changes but includes every install asset',()=>{
  const old=new Map([['main.js',Buffer.from('a')],['styles.css',Buffer.from('b')],['manifest.json',JSON.stringify(manifest)],['SOURCE.json','old']]);
  const next=new Map(old).set('SOURCE.json','new').set('manifest.json',JSON.stringify(candidate,null,2));
  expect(changed(next,null)).toBe(true);expect(changed(next,old)).toBe(false);
  for(const file of ['main.js','styles.css'])expect(changed(new Map(next).set(file,Buffer.from('changed')),old)).toBe(true);
  expect(changed(next.set('manifest.json',JSON.stringify({...candidate,description:'new'})),old)).toBe(true);
});
