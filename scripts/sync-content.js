// Release preparation only. Validate both downloads before changing either file.
const {resolve} = require('path');
const {origin} = require('../resources/cdn.json');
const {resourceUrl,fetchSnapshot} = require('../src/content/resource');
const parsers = {news:require('../src/content/news').readNews, funding:require('../src/content/funding').readFunding};

async function snapshot([name,parse]) {
  const file = resolve(__dirname,`../resources/data/${name}.json`);
  const current = parse(await Bun.file(file).json());
  const url = resourceUrl(origin,name);
  if (!url) throw Error('Missing origin in resources/cdn.json');
  const feed = await fetchSnapshot(url,parse,current,new AbortController().signal);
  if (JSON.stringify(feed) === JSON.stringify(current)) return null;
  return {file,feed};
}
async function sync() {
  const changes = await Promise.all(Object.entries(parsers).map(snapshot));
  for (const {file,feed} of changes.filter(Boolean)) {
    await Bun.write(file,JSON.stringify(feed,null,2)+'\n');
    console.log(`Updated ${file} (revision ${feed.revision})`);
  }
}
sync().catch(error => { console.error(error); process.exitCode = 1; });
