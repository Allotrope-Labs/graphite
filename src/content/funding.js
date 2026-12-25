const TAGS = ['#Core', '#Android', '#iPad'];
const money = value => Number.isFinite(value) && value >= 0 && value < 1e7 && Math.round(value * 100) / 100 === value;

// The README uses the same snapshot. The plugin never needs its WebP URLs.
function readFunding(raw) {
  if (raw?.schemaVersion !== 1 || raw.currency !== 'USD' || !Array.isArray(raw.tracks) || raw.tracks.length !== TAGS.length) return null;
  if (raw.revision !== undefined && (!Number.isSafeInteger(raw.revision) || raw.revision < 0)) return null;
  const tracks = [];
  for (const tag of TAGS) {
    const item = raw.tracks.find(t => t?.tag === tag);
    if (!item || !money(item.raised) || !money(item.goal) || !item.goal) return null;
    tracks.push({tag, raised:item.raised, goal:item.goal});
  }
  // Revision zero is reserved for the original unversioned banner generator.
  return {schemaVersion:1, currency:'USD', revision:raw.revision ?? 0, tracks};
}

function progress({raised,goal}) {
  const fraction = Math.min(1, raised / goal);
  const usd = n => '$' + n.toLocaleString('en-US', { maximumFractionDigits:2 });
  return {fraction, percent:Math.floor(fraction * 100 + 1e-8), amount:`${usd(raised)} / ${usd(goal)}`};
}

function legacyIncrease(feed,current){
  return feed.revision===0&&!!feed.tracks&&feed.tracks.every((t,i)=>t.goal===current.tracks[i].goal&&t.raised>=current.tracks[i].raised)&&
    feed.tracks.some((t,i)=>t.raised>current.tracks[i].raised);
}
function start(plugin,feed){
  plugin.funding=feed('funding',require('../../resources/data/funding.json'),readFunding);
}
function networkText(tr){
  return {
    short:tr('Обновлять новости, суммы сборов и Зал славы через Cloudflare Pages, при сбое — через GitHub Raw.','Update news, funding totals and the Hall of Fame via Cloudflare Pages, with GitHub Raw as a fallback.'),
    timing:tr('Graphite проверяет обновления при каждом запуске плагина. Затем новости и суммы сборов проверяются каждые 6 часов, Зал славы — каждые 24 часа.','Graphite checks for updates at every plugin startup, then checks news and funding totals every 6 hours and the Hall of Fame every 24 hours.'),
    help:tr('Graphite запрашивает только news.json, funding.json и founders.json через Cloudflare Pages, при сбое — через GitHub Raw. Без сети доступны последние сохранённые обновления или встроенные данные. Зал славы показывается отдельным слоем без изменения файла туториала.','Graphite requests only news.json, funding.json and founders.json via Cloudflare Pages, with GitHub Raw as a fallback. Offline, you’ll see the last saved updates or the bundled data. The Hall of Fame appears as a separate layer without modifying the tutorial file.'),
    search:{id:'support',category:'about',selector:'.graphite-about-support',label:tr('Поддержать Allotrope','Support Allotrope'),description:'About Lava.top',keywords:tr('о плагине сборы пожертвования','funding donations')},
    splash:tr('В «Сетевых настройках» можно включить обновления новостей, сумм сборов и Зала славы.', 'Choose whether to update news, funding totals and the Hall of Fame under Network settings.'),
    about:tr('В разделе «О плагине» доступны диаграмма сборов и лицензии.', 'Open About to see funding progress and read the licences.')
  };
}
module.exports = {readFunding, progress,legacyIncrease,start,networkText};
