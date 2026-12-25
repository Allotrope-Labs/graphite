const {test,expect}=require('bun:test');
const {safePath,withSnapshot,destination,checkDocuments}=require('./export-community');
const {allowed}=require('../editions/community/export-rules');
const {stylesFor,profile,disabledFiles}=require('./profiles');
const {readFileSync,existsSync}=require('node:fs');
const {resolve}=require('node:path');

test('only committed sources, known data assets and shared tests can be exported',()=>{
  for(const name of ['data.json','src/data.json','dist/extra.js','graphite-frame-7.json','user.gph','.opencode/settings.js',
    'src/.git/config','src/../private.js','C:/private','src/graphite-recovery/a.js','src/personal-secret.js','backup.bak']){
    expect(()=>safePath(name)).toThrow();
  }
  for(const name of [...disabledFiles(profile('community')),'native/Program.cs','src/drawing.json','scripts/release.py',
    'scripts/native-banner.js','scripts/fixtures/private.js','scripts/compatibility.test.js',
    '.github/workflows/update-banner.yml','resources/funding/logo.svg','main.js','docs/assets/funding/loop.webp'])expect(allowed(name)).toBe(false);
  expect(allowed('resources/data/Welcome to Graphite!.graphite')).toBe(true);
  expect(()=>destination(resolve(__dirname,'..'))).toThrow();
  expect(()=>stylesFor('community','/* graphite:full */ .oops{}')).toThrow();
});

test('review links must work offline, including translated fragments and dark mode assets',()=>{
  const tree=new Map([['README.ru.md','## Сборка и проверка'],['docs/guide.md','[сборка](../README.ru.md#сборка-и-проверка) <source srcset="dark.svg">']]);
  expect(()=>checkDocuments(tree)).toThrow('dark.svg');
  tree.set('docs/dark.svg','');checkDocuments(tree);
  tree.set('README.ru.md','## Сборка');expect(()=>checkDocuments(tree)).toThrow('Missing heading');
});

test('every English and Russian guide illustration and reduced-motion poster is in the allowlist',()=>{
  for(const lang of ['','.ru']){
    const text=readFileSync(resolve(__dirname,`../docs/QUICK_GUIDE${lang}.md`),'utf8');
    for(const [,path] of text.matchAll(/(?:src|srcset)="([^"]+)"/g))expect(allowed('docs/'+path)).toBe(true);
  }
});

test('a historical tag supplies exact blobs; a pre-C0 ref cannot borrow local rules',()=>{
  withSnapshot('1.1.0',({source,sha})=>{
    expect(sha).toBe('7a6cc4db839b05e6b93ab935a8137e605c6e6130');
    expect(JSON.parse(readFileSync(resolve(source,'manifest.json'))).version).toBe('1.1.0');
    expect(existsSync(resolve(source,'editions/community/profile.js'))).toBe(false);
    expect(existsSync(resolve(source,'data.json'))).toBe(false);
    expect(existsSync(resolve(source,'resources/data/Welcome to Graphite!.graphite'))).toBe(true);
  });
});
