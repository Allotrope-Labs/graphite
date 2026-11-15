// Vendor a fixed official Feather subset; no network access is needed at runtime.
const fs = require("fs"), path = require("path");
const { ALL_SYMBOLS } = require("../engine/symbol-catalog");
async function main() {
  const response = await fetch("https://unpkg.com/feather-icons@4.29.2/dist/icons.json");
  if (!response.ok) throw new Error(`Feather: HTTP ${response.status}`);
  const all = await response.json();
  const mapping = { "□":"square", "◦":"circle", "✓":"check", "✗":"x", "→":"arrow-right", "←":"arrow-left", "↑":"arrow-up", "↓":"arrow-down",
    "★":"star", "*":"asterisk", "#":"hash", "Δ":"triangle" };
  const icons = {};
  for (const [symbol, name] of Object.entries(mapping)) {
    if (ALL_SYMBOLS.includes(symbol) && all[name]) icons[symbol] = { name, svg: all[name] };
  }
  // Sample the official SVG using the browser's SVG geometry implementation,
  // including arcs/curves. The exact same paths drive ink, erasing and VDB.
  const temp = "C:/Users/TIMARE~1/AppData/Local/Temp/opencode";
  const html = path.join(temp, "graphite-feather.html");
  fs.writeFileSync(html, `<body><pre id="out"></pre><script>
    const icons=${JSON.stringify(icons)};
    for(const icon of Object.values(icons)) {
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.innerHTML=icon.svg;document.body.appendChild(svg);
      icon.paths=[...svg.children].map(element=>{
        const length=element.getTotalLength(),count=Math.max(2,Math.ceil(length/.25));
        return Array.from({length:count+1},(_,i)=>{const p=element.getPointAtLength(length*i/count);return [Math.round(p.x*1e4)/1e4,Math.round(p.y*1e4)/1e4];});
      });svg.remove();delete icon.svg;
    }
    document.getElementById('out').textContent=JSON.stringify(icons);
  </script>`);
  const output=require("child_process").execFileSync("C:/Program Files/Google/Chrome/Application/chrome.exe",
    ["--headless", "--no-sandbox", "--disable-gpu", "--dump-dom", `--user-data-dir=${path.join(temp,"graphite-icon-profile")}`, `file:///${html.replaceAll("\\", "/")}`],
    {encoding:"utf8",maxBuffer:8*1024*1024,timeout:60000});
  const sampled=JSON.parse(output.match(/<pre id="out">([^<]+)<\/pre>/)[1]);
  fs.writeFileSync(path.resolve(__dirname,"../engine/feather-icons.json"), JSON.stringify({ version:"4.29.2", license:"MIT", icons:sampled }) + "\n");
  for (const [name, url] of [
    ["FEATHER-LICENSE.txt", "https://unpkg.com/feather-icons@4.29.2/LICENSE"],
    ["DETEXIFY-ODbL.txt", "https://raw.githubusercontent.com/kirel/detexify-data/master/odbl-10.txt"]
  ]) {
    const license = await fetch(url); if (!license.ok) throw new Error(`${name}: HTTP ${license.status}`);
    fs.writeFileSync(path.resolve(__dirname, "../" + name), await license.text());
  }
  console.log(`Vendored ${Object.keys(icons).length} Feather icons and source licenses.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
