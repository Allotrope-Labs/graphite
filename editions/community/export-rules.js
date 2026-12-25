const {disabledFiles,profile,stylesFor,manifestFor}=require('../../scripts/profiles');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const root=resolve(__dirname,'../..');
const excluded=disabledFiles(profile('community'));
const files=new Set([
  '.gitattributes','LICENSE','FEATHER-LICENSE.txt','DETEXIFY-ODbL.txt','bun.lock','eslint.config.mjs',
  'default_templates.json','splash-banner.avif','resources/cdn.json','resources/data/news.json',
  'resources/data/founders.json','resources/data/Welcome to Graphite!.graphite',
  'editions/community/profile.js','docs/AUTHORS.md','docs/THIRD_PARTY_NOTICES.md',
  'docs/assets/allotrope-wordmark.svg','docs/assets/graphite-mark.svg','docs/assets/graphite-mark-inverted.svg',
  'docs/assets/noti.svg','docs/assets/noti-light.svg',
  'src/noti.svg','src/settings/beta.svg','engine/feather-icons.json','engine/gesture-programs.json',
  'engine/handwriting-profiles.json','engine/recognition-subset.json','engine/symbol-vectors.json',
  'scripts/build.js','scripts/profiles.js','scripts/fixture-data.js','scripts/recognition-heldout.json.gz',
  'scripts/ink-negative-fixtures.js','scripts/letter-confusion-fixtures.js','scripts/glyph-replay.js',
  'scripts/splash-fixture.js','scripts/switch-edition.js','tools/graphite.py',
  'scripts/fixtures/edition.js','scripts/fixtures/edition-runtime.js','scripts/fixtures/contours.js',
  'scripts/fixtures/glyphs.js','scripts/fixtures/page.js','scripts/fixtures/storage/document.js',
  'scripts/fixtures/storage/vault.js','scripts/fixtures/storage/legacy.js'
]);

// Test entry points are opt-in: several Full suites exercise the native launcher
// or import tooling which must not exist in a standalone checkout.
const tests=[
  'profiles','community','switch-edition','storage-migration','alternative-tools','background','braces','checkboxes',
  'colors','comments','field-tools','file-links','flashcards','gesture','gestures','handwriting','highlights',
  'incremental-background','ink-concealment','ink-dynamics','ink-outline','ink-sources','ink-style','ink-tiles',
  'markdown-embeds','menu-placement','motion-preference','obsidian-files','obsidian-graph','obsidian-tags',
  'page','paper','pen-settings-controls','pen-smoothing','pie-layout','preview-surfaces','primitives',
  'settings-engine','snapping','stroke-links','stroke-tags','stroke-width','symbols','vdb','writing-flow'
];
for(const name of tests)files.add(`scripts/${name}.test.js`);
for(const name of ['geometry','fields','transform','whisper','links','embed']){
  for(const variant of ['','-poster'])files.add(`docs/assets/highlights/${name}${variant}.webp`);
}

function allowed(path){
  if(excluded.has(path))return false;
  return files.has(path)||/^(src|engine)\/[\w/-]+\.js$/.test(path)||
    /^docs\/format\/[\w.-]+\.(md|json)$/.test(path)||
    /^docs\/assets\/quick-guide\/[\w.-]+\.(png|svg|txt)$/.test(path);
}
function generate(paths){
  const tree=new Map();
  const read=path=>readFileSync(resolve(root,path));
  const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
  for(const path of paths)if(allowed(path))tree.set(path,read(path));
  for(const path of files)if(!tree.has(path))throw Error(`Missing Community input: ${path}`);
  for(const file of ['README.md','README.ru.md','docs/reviewer-notes/README.md','docs/SWITCHING-EDITIONS.md']){
    tree.set(file,read('editions/community/'+file));
  }
  for(const lang of ['','.ru']){
    const guide=`docs/QUICK_GUIDE${lang}.md`;
    const manual=`GUIDE${lang}.md`,overview=`../README${lang}.md`;
    const text=read(guide).toString().replaceAll(`](${manual}`,`](${overview}`)
      .replace('[Field guide]', '[Community guide]').replace('[Подробное руководство]', '[О редакции Community]');
    tree.set(guide,Buffer.from(text));
  }
  // The parent suite also invokes Python and Full-only view tests. The codec
  // cases themselves run on Bun alone and need their own discovery entry.
  tree.set('scripts/storage.test.js',read('scripts/storage-cases.js'));
  const format='docs/format/README.md';
  tree.set(format,Buffer.from(read(format).toString().replace('../SETTINGS.md#','../../README.ru.md#')
    .replace('both conversion directions, integrity failures and incremental writes','codec and integrity checks')));
  const news=JSON.parse(tree.get('resources/data/news.json'));
  news.news=news.news.filter(item=>item.action?.type!=='external');
  if(!news.news.length||news.news.some(item=>!['release','settings'].includes(item.action?.type)))throw Error('Invalid bundled Community news');
  tree.set('resources/data/news.json',json(news));
  tree.set('docs/assets/quick-guide/CAVEAT-LICENSE.txt',read('resources/funding/assets/CAVEAT-LICENSE.txt'));
  tree.set('src/features.js',Buffer.from("module.exports = require('../editions/community/profile');\n"));
  tree.set('.gitattributes',Buffer.from('* text=auto eol=lf\n*.png binary\n*.webp binary\n*.avif binary\n*.gz binary\n*.graphite binary\n'));
  tree.set('src/edition.js',Buffer.from("module.exports = 'community';\n"));
  tree.set('styles.css',Buffer.from(stylesFor('community',read('styles.css').toString())));
  const manifest=manifestFor('community',require('../../manifest.json'));
  tree.set('manifest.json',json(manifest));
  const pkg=require('../../package.json');
  const lock=tree.get('bun.lock').toString(),workspace=`"name": "${pkg.name}"`;
  if(lock.split(workspace).length!==2)throw Error('Unexpected root workspace in bun.lock');
  tree.set('bun.lock',Buffer.from(lock.replace(workspace,`"name": "${manifest.id}"`)));
  tree.set('package.json',json({...pkg,name:manifest.id,graphiteEdition:'community',scripts:{
    build:'bun scripts/build.js community','check:build':'bun scripts/build.js community --check',
    lint:pkg.scripts.lint,test:'bun test ./scripts --only-failures'
  }}));
  tree.set('.gitignore',Buffer.from('node_modules/\n/dist/\n/data.json\n/graphite-recovery/\n.opencode/\n*.gph\n*.graphite\n!/resources/data/Welcome to Graphite!.graphite\n*.bak\n*.log\n.env*\ngraphite-frame-*.json\n'));
  return tree;
}
module.exports={generate,allowed};
