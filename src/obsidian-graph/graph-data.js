const drawing = path => /\.(gph|graphite)$/i.test(path);
const attachment = path => !/\.(md|canvas|base|gph|graphite)$/i.test(path);
const node = (type = "") => ({ type, links: {} });

// Isolated equivalent of native graph assembly. File classification is the only
// intentional difference: Graphite is a document even with attachments hidden.
function buildGraph(cache, options, match = () => true, progression = 0, linksFor, drawingPaths) {
  const nodes = {}, vault = cache.vault, tags = new Map();
  if (options.showTags) for (const tag of Object.keys(cache.getTags?.() || {})) tags.set(tag.toLowerCase(), tag);
  const paths = [...new Set([...(cache.getCachedFiles?.() || []), ...(drawingPaths ?? (vault.getFiles?.() || []).filter(file => drawing(file.path)).map(file => file.path))])];
  if (progression) paths.sort((a, b) => {
    const time = path => { const stat = vault.getAbstractFileByPath(path)?.stat; return stat ? Math.min(stat.ctime, stat.mtime) : Infinity; };
    return time(a) - time(b);
  });
  let numLinks = 0, last = "";
  for (const path of paths) {
    const type = attachment(path) ? "attachment" : "";
    if (type && !options.showAttachments || cache.isUserIgnored?.(path)) continue;
    const accepted = match(path, type); if (!accepted) continue;
    const item = nodes[path] = node(type);
    if (accepted !== true) item.color = accepted;
    if (options.showOrphans) { if (numLinks === progression) last = path; numLinks++; }
    const edge = (target, targetType) => {
      if (!match(target, targetType) || cache.isUserIgnored?.(target)) return;
      if (!progression || numLinks < progression) {
        item.links[target] = true;
        if (targetType === "unresolved" || targetType === "tag") nodes[target] ||= node(targetType);
      } else if (numLinks === progression) last = path;
      numLinks++;
    };
    const links = linksFor?.(path);
    for (const target of links?.resolved ?? Object.keys(cache.resolvedLinks?.[path] || {})) {
      const targetType = attachment(target) ? "attachment" : "";
      if (!targetType || options.showAttachments) edge(target, targetType);
    }
    if (!options.hideUnresolved) for (const target of links?.unresolved ?? Object.keys(cache.unresolvedLinks?.[path] || {})) edge(target, "unresolved");
    if (options.showTags) {
      const metadata = cache.getCache(path), values = (metadata?.tags || []).map(item => item.tag);
      const front = metadata?.frontmatter?.tags;
      for (const tag of Array.isArray(front) ? front : typeof front === "string" ? front.split(/[,\s]+/) : []) values.push(tag.startsWith("#") ? tag : `#${tag}`);
      for (const tag of new Set(values)) edge(tags.get(tag.toLowerCase()) || tag, "tag");
    }
  }
  if (progression && last) for (const path of paths.slice(paths.indexOf(last) + 1)) delete nodes[path];
  return { nodes, numLinks };
}

function localGraph(data, options) {
  const all = data.nodes, nodes = {}, weights = {}, focus = options.localFile;
  weights[focus] = 30; nodes[focus] = { ...node(all[focus]?.type), ...(all[focus]?.color ? { color: all[focus].color } : {}) };
  if (!all[focus]) return { nodes, weights };
  const jumps = Math.max(1, options.localJumps || 1), terminal = type => type === "tag";
  for (let depth = 0; depth < jumps; depth++) {
    const additions = {};
    for (const [source, item] of Object.entries(all)) {
      if (item.type === "tag") continue;
      for (const target of Object.keys(item.links)) {
        if (options.localForelinks && nodes[source] && !nodes[target] && !terminal(nodes[source].type)) {
          additions[target] ||= { ...node(all[target]?.type), ...(all[target]?.color ? { color: all[target].color } : {}) }; nodes[source].links[target] = true;
        } else if (options.localBacklinks && nodes[target] && !nodes[source] && !terminal(nodes[target].type)) {
          additions[source] ||= { ...node(item.type), ...(item.color ? { color: item.color } : {}) }; additions[source].links[target] = true;
        }
      }
    }
    for (const [path, item] of Object.entries(additions)) { nodes[path] = item; weights[path] = 30 - 30 / jumps * (depth + 1); }
  }
  if (options.localInterlinks) for (const path of Object.keys(nodes)) if (all[path]) nodes[path] = all[path];
  return { nodes, weights };
}
function removeOrphans(data) {
  const incoming = new Set();
  for (const [source, item] of Object.entries(data.nodes)) for (const target of Object.keys(item.links)) if (source !== target) incoming.add(target);
  for (const [path, item] of Object.entries(data.nodes)) if (!incoming.has(path) && !Object.keys(item.links).some(target => target !== path && data.nodes[target])) delete data.nodes[path];
  return data;
}
module.exports = { buildGraph, localGraph, removeOrphans, drawing };
