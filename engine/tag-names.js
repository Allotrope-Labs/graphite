function tagKey(tag) { return tag.toLowerCase(); }
function normalizeTag(input) {
  if (typeof input !== "string" || !input) return null;
  const tag = input.startsWith("#") ? input : `#${input}`;
  // Native Obsidian 1.15 tag grammar, anchored to reject partial names.
  if (!/^#[^\u2000-\u206F\u2E00-\u2E7F'!"#$%&()*+,.:;<=>?@^`{|}~\[\]\\\s]+$/u.test(tag) || /^#\d+$/u.test(tag)) return null;
  return tag;
}
function uniqueTags(values) {
  const result = new Map();
  for (const value of Array.isArray(values) ? values : []) {
    const tag = normalizeTag(value); if (tag && !result.has(tagKey(tag))) result.set(tagKey(tag), tag);
  }
  return [...result.values()];
}
module.exports = { normalizeTag, tagKey, uniqueTags };
