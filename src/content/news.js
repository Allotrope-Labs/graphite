const splash = require('../splash/catalog');
const MAX_NEWS = 50;
const text = v => typeof v === 'string' ? v.trim() : '';
const validId = id => typeof id === 'string' && /^[a-z0-9][a-z0-9._-]{0,159}$/i.test(id) && !['constructor','prototype'].includes(id);
function copy(value, limit = 240) {
  if (typeof value === 'string') return value.length <= limit ? text(value) : '';
  const ru = text(value?.ru), en = text(value?.en);
  return (ru || en) && Math.max(ru.length,en.length) <= limit ? {ru,en} : '';
}
function readNews(raw) {
  if (raw?.schemaVersion !== 1 || !Number.isSafeInteger(raw.revision) || raw.revision < 0 ||
      !Array.isArray(raw.news) || !raw.news.length || raw.news.length > MAX_NEWS) return null;
  const releases = {}, news = [], seen = new Set();
  if (raw.releases !== undefined && (!raw.releases || typeof raw.releases !== 'object' || Array.isArray(raw.releases))) return null;
  for (const [id,r] of Object.entries(raw.releases || {})) {
    const title = copy(r?.title), sections = [];
    if (!validId(id) || !title || !Array.isArray(r.sections ?? [])) return null;
    for (const section of r.sections || []) {
      const heading = copy(section?.title);
      if (!heading || !Array.isArray(section.items)) return null;
      const items = section.items.map(v => copy(v,4096));
      if (items.some(v => !v)) return null;
      sections.push({title:heading,items});
    }
    releases[id] = {title,version:text(r.version),intro:copy(r.intro,4096),sections};
  }
  const available = {...splash.builtinReleases,...releases};
  for (const item of raw.news) {
    // A newer edition may know more actions. Still reject malformed known cards.
    if (text(item?.action?.type) && !splash.allowedNewsAction(item.action)) continue;
    const id = item?.id, title = copy(item?.title), action = splash.normalizeAction(item?.action,available);
    if (!validId(id) || seen.has(id) || !title || !action) return null;
    seen.add(id);
    const icon = ['news.appearance','news.pie'].includes(item.icon) ? item.icon : 'news.release';
    news.push({id,version:text(item.version),title,summary:copy(item.summary,1024),icon,action});
  }
  return news.length ? {schemaVersion:1,revision:raw.revision,news,releases} : null;
}
module.exports = {readNews,catalog:splash.catalogFor,MAX_NEWS};
