const { readFileSync, mkdirSync, writeFileSync } = require("fs");
const {profile,exclusions,verifyComposition,identity,manifestFor,stylesFor,standalone}=require('./profiles');
const { resolve } = require("path");
const { SPLASH_ASSET_FILES } = require("../src/splash/assets");
const { NAME, isTutorial } = require('../src/onboarding/tutorial-asset');

function splashAssetSource(root) {
  const assets = Object.fromEntries(Object.entries(SPLASH_ASSET_FILES).map(([key, { path, mime }]) =>
    [key, `data:${mime};base64,${readFileSync(resolve(root, path)).toString("base64")}`]));
  return `const GRAPHITE_SPLASH_ASSETS = ${JSON.stringify(assets)};\n`;
}

// Bun escapes CR inside template literals. Normalize imported artwork and legal
// text before the JS printer sees them, including in pre-existing checkouts.
const textAssets={name:'graphite-text',setup(build){
  build.onLoad({filter:/(?:\.svg|\.txt|\.md|LICENSE)$/},({path})=>({
    contents:readFileSync(path,'utf8').replace(/\r\n?/g,'\n'),loader:'text'
  }));
}};

// Use the locked platform binary directly: clean builders may disable install
// scripts, and the global Bun running the package manager can be newer.
function pinnedBuild(name,check,pkg) {
  const os=process.platform==='win32'?'windows':process.platform;
  const arch=process.arch==='arm64'?'aarch64':process.arch;
  const musl=os==='linux'&&!process.report.getReport().header.glibcVersionRuntime;
  const id=`@oven/bun-${os}-${arch}${musl?'-musl':''}${arch==='x64'?'-baseline':''}`;
  if(process.env.GRAPHITE_PINNED_BUILD||`bun@${pkg.optionalDependencies[id]}`!==pkg.packageManager)
    throw Error(`Use ${pkg.packageManager} to build Graphite`);
  const binary=require.resolve(`${id}/bin/${os==='windows'?'bun.exe':'bun'}`);
  require('node:child_process').execFileSync(binary,[__filename,name,...(check?['--check']:[])],{
    stdio:'inherit',env:{...process.env,GRAPHITE_PINNED_BUILD:'1'}
  });
}

async function build(name=standalone?'community':'full',check=false) {
  const pkg=require('../package.json');
  if(`bun@${process.versions.bun}`!==pkg.packageManager)return pinnedBuild(name,check,pkg);
  if(name==='all'&&!standalone){
    for(const id of ['full','community','offline','minimal'])await build(id,check);
    return;
  }
  const root = resolve(__dirname, "..");
  const flags=profile(name),outdir=name==='full'||standalone?root:resolve(root,'dist',name);
  const source=require('../manifest.json'),expected=identity(standalone?'community':'full');
  const manifest=manifestFor(name,source);
  if(source.id!==expected.id||pkg.name!==source.id||source.minAppVersion!==expected.minAppVersion||
     manifest.version!==pkg.version||!/^\d+\.\d+\.\d+$/.test(pkg.version)||
     manifest.author!=='Allotrope'||source.name!==expected.name||
     manifest.isDesktopOnly!==true||pkg.license!=='AGPL-3.0-only')throw Error('Review release metadata');
  // Obsidian's installer does not fetch separate notice files. Preserve their
  // complete text in both standalone bundles as well as in manual-install ZIPs.
  const notices = ["docs/THIRD_PARTY_NOTICES.md", "DETEXIFY-ODbL.txt", "FEATHER-LICENSE.txt"]
    .map(name => `${name.split("/").pop()}\n\n${readFileSync(resolve(root, name), "utf8").replace(/\r\n?/g, "\n").trimEnd()}`)
    .join("\n\n");
  if (notices.includes("*/")) throw new Error("Third-party notices cannot contain a JavaScript comment terminator");
  const noticeBanner = `/*!\n${notices}\n*/\n`;
  const splashBanner = splashAssetSource(root);
  if(flags.remoteFounders){
    const {readFounders,founderStrokes}=require('../src/content/founders');
    await founderStrokes(readFounders(require('../resources/data/founders.json')));
  }
  let tutorialBanner='';
  if(flags.interactiveTutorial){
    const tutorial = readFileSync(resolve(root, 'resources/data', NAME));
    const opened = await require('../engine/storage/reader').openDocument(tutorial);
    if (opened.format !== 'grph' || opened.profile !== 'compact' || !isTutorial(await opened.materialize()))
      throw new Error('Invalid bundled tutorial');
    tutorialBanner = `const GRAPHITE_TUTORIAL_BASE64 = "${tutorial.toString('base64')}";\n`;
  }
  const tiles = await Bun.build({entrypoints:[resolve(root,'src/ink-tile-worker.js')],target:'browser',format:'iife'});
  if (!tiles.success) throw new AggregateError(tiles.logs,'Cannot bundle the ink tile worker');
  const tileBanner = `const GRAPHITE_TILE_WORKER_SOURCE = ${JSON.stringify(await tiles.outputs[0].text())};\n`;
  // Only profiles with native pressure carry the original helper source.
  const nativeBanner=flags.nativePenPressure?require('./native-banner')():'';
  const shared = { target: 'node', format: 'cjs', minify:false, write:false, root };
  const assets={};
  for (const config of [
    { entrypoints: [resolve(root, "engine/worker.js")], naming: "engine-worker.js", banner: noticeBanner },
    { entrypoints: [resolve(root, "src/main.js")], naming: "main.js", external: ["obsidian"],
       plugins:name==='full'?[textAssets]:[exclusions(root,flags,name),textAssets],
      banner: noticeBanner + `// Graphite profile: ${name} ${JSON.stringify(flags)}\n` + splashBanner + tutorialBanner + tileBanner + nativeBanner }
  ]) {
    if (config.naming === "main.js") config.banner +=
      `const GRAPHITE_ENGINE_WORKER_SOURCE = ${JSON.stringify(assets['engine-worker.js'])};\n`;
    const result = await Bun.build({ ...shared, ...config });
    for (const message of result.logs) console.error(message);
    if (!result.success) throw new Error(`Failed to build ${config.naming}`);
    if(result.outputs.length!==1)throw Error(`Unexpected outputs for ${config.naming}`);
    assets[config.naming]=await result.outputs[0].text();
    if(!assets[config.naming].includes(notices))throw Error('Missing third-party notices');
  }
  verifyComposition(assets['main.js'],flags);
  if(name!=='full'&&!standalone){
    assets['manifest.json']=JSON.stringify(manifest,null,2)+'\n';
    assets['styles.css']=stylesFor(name,readFileSync(resolve(root,'styles.css'),'utf8'));
    if(!check)mkdirSync(outdir,{recursive:true});
  }
  if(standalone){
    const css=readFileSync(resolve(root,'styles.css'),'utf8');
    if(stylesFor(name,css)!==css||JSON.stringify(manifest,null,2)+'\n'!==readFileSync(resolve(root,'manifest.json'),'utf8'))throw Error('Non-canonical Community assets');
  }
  for(const [file,text] of Object.entries(assets)){
    const path=resolve(outdir,file);
    if(check){if(readFileSync(path,'utf8')!==text)throw Error(`Stale ${path}`);}
    else writeFileSync(path,text);
    console.log(`${check?'Verified':'Built'} ${name}/${file} (${Buffer.byteLength(text)} bytes)`);
  }
}

if(require.main===module)build(process.argv[2],process.argv[3]==='--check').catch(error=>{console.error(error);process.exitCode=1;});
module.exports={build};
