const { normalizeTag, tagKey } = require('./tag-names');
const { normalizeStrokeTags } = require('./stroke-tags');
const { normalizeFileLinks } = require('./file-links');
const { normalizeMarkdownEmbeds } = require('./markdown-embeds');
const { strokeIdentityIds } = require('./stroke-identity');
const { DOCUMENT_FORMAT, DOCUMENT_VERSION } = require('./document-format');

// The same projection is used for closed files, live snapshots and undo states.
function tagProjection(raw, aliases = null) {
  let data;
  try { data = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return { text: "", cache: {}, groups: [], fileLinks: [], valid: false }; }
  if (!data || typeof data !== "object" || (data.format && data.format !== DOCUMENT_FORMAT) ||
      (data.version != null && data.version > DOCUMENT_VERSION)) return { text: "", cache: {}, groups: [], fileLinks: [], valid: false };
  const available = aliases || new Set();
  if (!aliases) {
    const collect = strokes => {
      if (Array.isArray(strokes)) for (const stroke of strokes) if (typeof stroke?.id === 'string') {
        for (const id of strokeIdentityIds(stroke)) available.add(id);
      }
    };
    collect(data.wetStrokes);
    if (Array.isArray(data.nodes)) for (const node of data.nodes) collect(node?.strokes);
  }
  const reserves = Array.isArray(data.contentReserves) ? data.contentReserves : [], reserveIds = new Map();
  for (const reserve of reserves) for (const stroke of (reserve.wetStrokes || []).concat((reserve.nodes || []).flatMap(node => node.strokes || []))) {
    for (const id of strokeIdentityIds(stroke)) reserveIds.set(id, reserve.id);
  }
  const retained = id => available.has(id) || reserveIds.has(id);
  const groups = normalizeStrokeTags(data?.strokeTags).flatMap(group => {
    const strokeIds = group.strokeIds.filter(id => available.has(id));
    return strokeIds.length ? [{ ...group, strokeIds }] : [];
  });
  const tags = new Map();
  for (const group of groups) {
    if (!Array.isArray(group?.strokeIds) || !group.strokeIds.some(id => typeof id === "string" && id)) continue;
    for (const value of Array.isArray(group.tags) ? group.tags : []) {
      const tag = normalizeTag(value); if (tag && !tags.has(tagKey(tag))) tags.set(tagKey(tag), tag);
    }
  }
  const entries = [], lines = [];
  let offset = 0;
  for (const tag of tags.values()) {
    const line = lines.length;
    entries.push({ tag, position: { start: { line, col: 0, offset }, end: { line, col: tag.length, offset: offset + tag.length } } });
    lines.push(tag); offset += tag.length + 1;
  }
  const fileLinks = normalizeFileLinks(data.fileLinks).filter(group => group.sourceStrokeIds.some(retained));
  const embeds = normalizeMarkdownEmbeds(data.markdownEmbeds).filter(embed => embed.ownerStrokeIds.some(retained));
  const links = [];
  for (const group of fileLinks) for (const target of group.targets) {
    const original = `[[${target.linkText}${target.alias ? `|${target.alias}` : ""}]]`, line = lines.length;
    links.push({ link: target.linkText, original, displayText: target.alias || target.linkText,
       graphite: { groupId: group.id, targetId: target.id, sourceStrokeIds: group.sourceStrokeIds,
         ...(!group.sourceStrokeIds.some(id => available.has(id)) ? { reserveId: reserveIds.get(group.sourceStrokeIds.find(id => reserveIds.has(id))) } : {}) },
      position: { start: { line, col: 0, offset }, end: { line, col: original.length, offset: offset + original.length } } });
    lines.push(original); offset += original.length + 1;
  }
  for (const embed of embeds) {
    const original = `![[${embed.target.linkText}]]`, line = lines.length;
    links.push({ link: embed.target.linkText, original, displayText: embed.target.linkText,
      graphite: { groupId: embed.id, targetId: embed.id, embedId: embed.id, sourceStrokeIds: embed.ownerStrokeIds, locator: embed.target.locator,
        ...(!embed.ownerStrokeIds.some(id => available.has(id)) ? { reserveId: reserveIds.get(embed.ownerStrokeIds.find(id => reserveIds.has(id))) } : {}) },
      position: { start: { line, col: 0, offset }, end: { line, col: original.length, offset: offset + original.length } } });
    lines.push(original); offset += original.length + 1;
  }
  return { text: lines.join("\n"), cache: { ...(entries.length ? { tags: entries } : {}), ...(links.length ? { links } : {}) }, groups, fileLinks, valid: true };
}

module.exports = { tagProjection };
