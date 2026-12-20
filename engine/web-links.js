const { tr } = require("./i18n");
const { strokeIdentityIds } = require('./stroke-identity');
const LIMIT = 8192;
const controls = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;
const external = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i;

// null means the query belongs to the local file picker. An invalid external
// query must never fall through to the create-an-unresolved-note path.
function webQuery(input) {
  if (typeof input !== 'string') return null;
  const invalid = {error:tr("Введите полный адрес с http:// или https://", "Enter the full address, starting with http:// or https://")};
  if (controls.test(input)) return {error:tr("Уберите переносы строк и управляющие символы", "Remove line breaks and control characters")};
  let url = input.replace(/^ +| +$/g,''), alias = '';
  const md = /^\[([^\[\]]*)\]\(([^()]+)\)$/.exec(url);
  if (md && external.test(md[2].trim())) { alias = md[1]; url = md[2]; }
  else if (!external.test(url.trim())) {
    if (/^!?\[.*(?:\]\(\s*<?|\[\[)(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(url) || /^\\/.test(url)) return invalid;
    return null;
  }
  if (/^https?:\/\/$/i.test(url)) return {...invalid,incomplete:true};
  if (url.length > LIMIT) return {error:tr("Адрес длиннее 8 192 символов", "The address is longer than 8,192 characters")};
  const authority = /^https?:\/\/([^/?#]+)/i.exec(url)?.[1];
  if (!authority || /[\s\\]/.test(url) || authority.includes('@') || authority.endsWith(':')) return invalid;
  try {
    const parsed = new URL(url);
    if (!parsed.host || parsed.username || parsed.password || !['http:','https:'].includes(parsed.protocol)) return invalid;
    if (parsed.href.length > LIMIT) return {error:tr("Адрес длиннее 8 192 символов", "The address is longer than 8,192 characters")};
    return {kind:'web',url:parsed.href,alias};
  } catch { return invalid; }
}

function webLabel(target) {
  const url = new URL(target.url);
  return {host:url.host,path:url.pathname+url.search+url.hash};
}

function validateWebLinks(groups, strokes) {
  const check = ok => { if (!ok) throw Object.assign(new Error(tr("Не удалось проверить сайты и их привязки к штрихам. Сохраните исходную копию.", "Graphite couldn’t verify the web links or the strokes they’re attached to. Save a copy of the original file.")),{code:'WEB_LINKS'}); };
  const id = value => typeof value === 'string' && value.length > 0;
  check(Array.isArray(groups));
  if (!groups.length) return;
  const ids = new Set(), owners = new Map();
  for (const stroke of strokes) {
    const identities = strokeIdentityIds(stroke);
    for (const key of identities) owners.set(key, owners.has(key) ? null : identities);
  }
  for (const group of groups) {
    check(id(group?.id) && !ids.has(group.id)); ids.add(group.id);
    check(Array.isArray(group.sourceStrokeIds) && group.sourceStrokeIds.length && Array.isArray(group.targets) && group.targets.length);
    const sources = new Set(group.sourceStrokeIds), checked = new Set();
    check(sources.size === group.sourceStrokeIds.length);
    for (const source of sources) {
      const identities = owners.get(source);
      check(id(source) && identities);
      if (!checked.has(identities)) { check(identities.every(key => sources.has(key))); checked.add(identities); }
    }
    const targets = new Set(), urls = new Set();
    for (const target of group.targets) {
      check(id(target?.id) && !targets.has(target.id) && target.kind === 'web');
      const parsed = webQuery(target.url);
      check(parsed?.kind === 'web' && parsed.url === target.url && !urls.has(target.url));
      check(typeof target.alias === 'string' && !controls.test(target.alias));
      targets.add(target.id); urls.add(target.url);
    }
  }
}
function pruneWebLinks(document,index) {
  if (!document.webLinks?.length) return;
  document.webLinks = document.webLinks.flatMap(group => {
    const sourceStrokeIds = group.sourceStrokeIds.filter(id => index.has(id));
    return sourceStrokeIds.length ? [{...group,sourceStrokeIds}] : [];
  });
}
module.exports = {webQuery,webLabel,validateWebLinks,pruneWebLinks};
