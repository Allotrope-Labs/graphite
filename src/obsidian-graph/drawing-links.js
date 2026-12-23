const {drawing} = require('./graph-data');

function drawingLinks(cache, index, path) {
  if (!drawing(path)) return null;
  const entry = index.get(path);
  if (!entry) return null;
  const resolved = new Set(), unresolved = new Set();
  for (const ref of entry.cache.links || []) {
    const target = ref.link.split('#')[0];
    const file = target ? cache.getFirstLinkpathDest(target, path) : entry.file;
    if (file) resolved.add(file.path);
    else if (target) unresolved.add(target);
  }
  return {resolved, unresolved};
}
module.exports = {drawingLinks};
