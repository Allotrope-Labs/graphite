const {test,expect}=require('bun:test');
const {changed,blockers}=require('./prepare-release');
const manifest=require('../manifest.json');
const version='1.1.1',candidate={...manifest,version};

test('current and future Community versions cannot bypass channel protection, even without a prior Community tag',()=>{
  for(const [v,prev] of [['1.1.0',null],[version,null],['1.2.0','1.1.1']]){
    const reasons=blockers(v,'community',{...manifest,version:v},prev);
    expect(reasons.join(' ')).toMatch(/Update All.*older Full/);
    expect(reasons.join(' ')).toContain(manifest.minAppVersion);
    expect(reasons.join(' ')).toContain('Directory');
  }
  expect(blockers(version,'full',candidate,'1.1.0')).toEqual([]);
  expect(blockers(version,'full',candidate,version).length).toBeGreaterThan(0);
  expect(blockers('1.2.0','full',candidate,'1.1.0').length).toBeGreaterThan(0);
});

test('release comparison ignores provenance and version-only changes but includes every install asset',()=>{
  const old=new Map([['main.js',Buffer.from('a')],['styles.css',Buffer.from('b')],['manifest.json',JSON.stringify(manifest)],['SOURCE.json','old']]);
  const next=new Map(old).set('SOURCE.json','new').set('manifest.json',JSON.stringify(candidate,null,2));
  expect(changed(next,null)).toBe(true);expect(changed(next,old)).toBe(false);
  for(const file of ['main.js','styles.css'])expect(changed(new Map(next).set(file,Buffer.from('changed')),old)).toBe(true);
  expect(changed(next.set('manifest.json',JSON.stringify({...candidate,description:'new'})),old)).toBe(true);
});
