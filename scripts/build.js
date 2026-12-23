const { readFileSync } = require("fs");
const { resolve } = require("path");
const { SPLASH_ASSET_FILES } = require("../src/splash/assets");
const { NAME, isTutorial } = require('../src/onboarding/tutorial-asset');

function splashAssetSource(root) {
  const assets = Object.fromEntries(Object.entries(SPLASH_ASSET_FILES).map(([key, { path, mime }]) =>
    [key, `data:${mime};base64,${readFileSync(resolve(root, path)).toString("base64")}`]));
  return `const GRAPHITE_SPLASH_ASSETS = ${JSON.stringify(assets)};\n`;
}

function sourceBanner(name, source) {
  // Keep the C# literally readable in the distributed main.js. Only JavaScript
  // template delimiters need escaping; String.raw preserves C# string escapes.
  const literal = source.replace(/`|\$\{/g, value => value === "`" ? "${'`'}" : "${'${'}");
  return "// Windows Raw Input helper source; compiled only on Windows when needed.\n" +
    `const ${name} = String.raw\`` + literal + "`;\n";
}

async function build() {
  const root = resolve(__dirname, "..");
  // Obsidian's installer does not fetch separate notice files. Preserve their
  // complete text in both standalone bundles as well as in manual-install ZIPs.
  const notices = ["docs/THIRD_PARTY_NOTICES.md", "DETEXIFY-ODbL.txt", "FEATHER-LICENSE.txt"]
    .map(name => `${name.split("/").pop()}\n\n${readFileSync(resolve(root, name), "utf8").replace(/\r\n?/g, "\n").trimEnd()}`)
    .join("\n\n");
  if (notices.includes("*/")) throw new Error("Third-party notices cannot contain a JavaScript comment terminator");
  const noticeBanner = `/*!\n${notices}\n*/\n`;
  const splashBanner = splashAssetSource(root);
  const tutorial = readFileSync(resolve(root, 'resources/data', NAME));
  const {readFounders,founderStrokes}=require('../src/content/founders');
  await founderStrokes(readFounders(require('../resources/data/founders.json')));
  const opened = await require('../engine/storage/reader').openDocument(tutorial);
  if (opened.format !== 'grph' || opened.profile !== 'compact' || !isTutorial(await opened.materialize()))
    throw new Error('Invalid bundled tutorial');
  const tutorialBanner = `const GRAPHITE_TUTORIAL_BASE64 = "${tutorial.toString('base64')}";\n`;
  const tiles = await Bun.build({entrypoints:[resolve(root,'src/ink-tile-worker.js')],target:'browser',format:'iife'});
  if (!tiles.success) throw new AggregateError(tiles.logs,'Cannot bundle the ink tile worker');
  const tileBanner = `const GRAPHITE_TILE_WORKER_SOURCE = ${JSON.stringify(await tiles.outputs[0].text())};\n`;
  // Community installs fetch main.js, manifest.json and styles.css. Carry the
  // original C# source instead of a binary or a separately downloaded asset.
  const source = readFileSync(resolve(root, "native/pen-pressure-helper/Program.cs"), "utf8").replace(/\r\n?/g, "\n");
  const lifetime = readFileSync(resolve(root, "native/pen-pressure-helper/Lifetime.cs"), "utf8").replace(/\r\n?/g, "\n");
  const shared = { target: "node", format: "cjs", minify: false, outdir: root };
  for (const config of [
    { entrypoints: [resolve(root, "engine/worker.js")], naming: "engine-worker.js", banner: noticeBanner },
    { entrypoints: [resolve(root, "src/main.js")], naming: "main.js", external: ["obsidian"],
      banner: noticeBanner + splashBanner + tutorialBanner + tileBanner + sourceBanner("GRAPHITE_PEN_PRESSURE_LIFETIME_SOURCE", lifetime) + sourceBanner("GRAPHITE_PEN_PRESSURE_SOURCE", source) }
  ]) {
    if (config.naming === "main.js") config.banner +=
      `const GRAPHITE_ENGINE_WORKER_SOURCE = ${JSON.stringify(readFileSync(resolve(root,"engine-worker.js"),"utf8"))};\n`;
    const result = await Bun.build({ ...shared, ...config });
    for (const message of result.logs) console.error(message);
    if (!result.success) throw new Error(`Failed to build ${config.naming}`);
    for (const output of result.outputs) console.log(`Built ${output.path} (${output.size} bytes)`);
  }
}

build().catch(error => { console.error(error); process.exitCode = 1; });
