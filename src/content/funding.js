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

module.exports = {readFunding, progress};
