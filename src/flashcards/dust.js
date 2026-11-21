const { simplexGradient } = require("./simplex");
const OPACITIES = Object.freeze([.25, .5, .75]);
const MAX_PARTICLES = 2400;
const TILE = 128, PER_TILE = 28;
function hash(value) {
  let h = 2166136261;
  for (const c of String(value)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
function random(seed, index, channel = 0) {
  let n = (seed ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(channel + 1, 0x85ebca6b)) >>> 0;
  n = Math.imul(n ^ n >>> 16, 0x7feb352d); n = Math.imul(n ^ n >>> 15, 0x846ca68b);
  return ((n ^ n >>> 16) >>> 0) / 4294967296;
}
const wrap = n => n - Math.floor(n);

// Only immutable seeded attributes are retained, never positions or velocities.
// One bounded cache per renderer avoids cross-view retention and repeated hash
// work while keeping the exact public particle() calculation as an oracle.
class ParticleCache {
  constructor(limit = 512) { this.limit = limit; this.tiles = new Map(); this.metrics = { tiles: 0, candidates: 0, evaluated: 0, builds: 0 }; }
  get(seed, x, y) {
    const key = `${seed}:${x}:${y}`;
    let tile = this.tiles.get(key);
    if (tile) this.tiles.delete(key);
    else {
      const tileSeed = (seed ^ Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0;
      const dots = Array.from({ length: PER_TILE }, (_, i) => ({ x: random(tileSeed, i) * TILE, y: random(tileSeed, i, 1) * TILE,
        phase: random(tileSeed, i, 2) * Math.PI * 2, orbit: 5 + random(tileSeed, i, 8) * 4,
        radius: .6 + random(tileSeed, i, 4), opacity: OPACITIES[i % 3], color: random(tileSeed, i, 5), shade: random(tileSeed, i, 6), rank: random(tileSeed, i, 7) }));
      tile = { dots, rate: -1, mask: 0 }; this.metrics.builds++;
    }
    this.tiles.set(key, tile);
    while (this.tiles.size > this.limit) this.tiles.delete(this.tiles.keys().next().value);
    this.metrics.tiles++; return tile;
  }
  clear() { this.tiles.clear(); }
}
const defaultCache = new ParticleCache();

function sampleCandidate(p, seconds, seed, originX, originY) {
  const field = simplexGradient(seed, (originX + p.x) / 160 + seconds * .025, (originY + p.y) / 160 + seconds * .018);
  const strength = 14 / Math.sqrt(4 + field.dx ** 2 + field.dy ** 2), angle = seconds * .13 + p.phase;
  return { x: p.x + field.dy * strength + Math.cos(angle) * p.orbit + originX,
    y: p.y - field.dx * strength + Math.sin(angle) * p.orbit + Math.sin(seconds * .055 + p.phase) * 8 + originY,
    radius: p.radius, opacity: p.opacity, color: p.color, shade: p.shade };
}

// Absolute time, not accumulated integration: no positions, velocities or per-dot
// objects survive a frame. Slowly evolving Simplex curl and small orbits keep
// neighboring dots cohesive, with bounded displacement and no velocity jumps.
function particle(seed, index, seconds, width, height, fieldSeed = seed, originX = 0, originY = 0, unwrapped = false) {
  const phase = random(seed, index, 2) * Math.PI * 2;
  const x = random(seed, index) * width, y = random(seed, index, 1) * height;
  const field = simplexGradient(fieldSeed, (originX + x) / 160 + seconds * .025, (originY + y) / 160 + seconds * .018);
  const strength = 14 / Math.sqrt(4 + field.dx ** 2 + field.dy ** 2);
  const angle = seconds * .13 + phase, orbit = 5 + random(seed, index, 8) * 4;
  const px = x + field.dy * strength + Math.cos(angle) * orbit;
  const py = y - field.dx * strength + Math.sin(angle) * orbit + Math.sin(seconds * .055 + phase) * 8;
  return {
    x: unwrapped ? px : wrap(px / Math.max(1, width)) * width,
    y: unwrapped ? py : wrap(py / Math.max(1, height)) * height,
    radius: .6 + random(seed, index, 4), opacity: OPACITIES[index % 3],
    color: random(seed, index, 5), shade: random(seed, index, 6)
  };
}

function countForArea(area, budget = MAX_PARTICLES) { return Math.max(0, Math.min(budget, Math.round(area * PER_TILE / TILE ** 2))); }

// Analytic tap impulse, evaluated from the current idle sample and transition
// time. No integrated velocities/positions survive a frame. Nearby dots have
// greater outward speed. Opacity is controlled by the shared reveal mask.
function disperseParticle(p, effect) {
  if (!effect || effect.progress <= 0 || effect.strength <= 0) return p;
  const dx = p.x - effect.point.x, dy = p.y - effect.point.y, distance = Math.hypot(dx, dy);
  const falloff = 1 / (1 + distance / effect.reach * 3), t = Math.max(0, Math.min(1, effect.progress));
  const strength = effect.strength ?? 1, travel = (24 + effect.reach * .6) * falloff * (1 - (1 - t) ** 3) * strength;
  const angle = p.shade * Math.PI * 2, ux = distance > 1e-6 ? dx / distance : Math.cos(angle), uy = distance > 1e-6 ? dy / distance : Math.sin(angle);
  return { ...p, x: p.x + ux * travel, y: p.y + uy * travel };
}

// A card-local document-space lattice keeps particles attached to the coverage.
// Camera zoom never enters this sampler; pan only clips the same seeded tiles.
function* particlesInRect(seed, rect, seconds, budget = MAX_PARTICLES, effect = null, cache = defaultCache) {
  if (budget <= 0) return;
  const tile = TILE, perTile = PER_TILE;
  const expected = Math.max(1, (rect.maxX - rect.minX) * (rect.maxY - rect.minY) * perTile / tile ** 2);
  const rate = Math.min(1, budget / expected);
  let count = 0;
  // Include a bounded halo and let dots cross tile boundaries continuously.
  // Wrapping each tile would teleport a dot by 128px in the middle of a card.
  // Include source tiles whose outward-moving dots can enter the visible crop.
  // The displacement is bounded independently of the size of the document.
  const t = Math.max(0, Math.min(1, effect?.progress || 0));
  const halo = 32 + (effect ? (24 + effect.reach * .6) * (1 - (1 - t) ** 3) * (effect.strength ?? 1) : 0);
  const x0 = Math.floor((rect.minX - halo) / tile), x1 = Math.ceil((rect.maxX + halo) / tile);
  const y0 = Math.floor((rect.minY - halo) / tile), y1 = Math.ceil((rect.maxY + halo) / tile);
  const cached = rate >= .5 && (x1 - x0) * (y1 - y0) <= cache.limit;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const originX = x * tile, originY = y * tile;
      if (!cached) {
        // Sparse sampling does not benefit from loading all 28 tile entries.
        // Oversized working sets must not cause full LRU churn either.
        const tileSeed = (seed ^ Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0;
        for (let i = 0; i < perTile; i++) {
          if (random(tileSeed, i, 7) >= rate) continue;
          cache.metrics.candidates++; cache.metrics.evaluated++;
          let p = particle(tileSeed, i, seconds, tile, tile, seed, originX, originY, true);
          p.x += originX; p.y += originY;
          if (effect) p = disperseParticle(p, effect);
          if (p.x < rect.minX || p.x >= rect.maxX || p.y < rect.minY || p.y >= rect.maxY) continue;
          if (count++ >= budget) return;
          yield p;
        }
        continue;
      }
      const entry = cache.get(seed, x, y);
      if (entry.rate !== rate) {
        entry.rate = rate; entry.mask = 0;
        for (let i = 0; i < perTile; i++) if (entry.dots[i].rank < rate) entry.mask |= 1 << i;
      }
      for (let mask = entry.mask; mask; mask &= mask - 1) {
        const i = 31 - Math.clz32(mask & -mask), dot = entry.dots[i]; cache.metrics.candidates++;
        const sx = dot.x + originX, sy = dot.y + originY;
        if (sx < rect.minX - halo || sx >= rect.maxX + halo || sy < rect.minY - halo || sy >= rect.maxY + halo) continue;
        cache.metrics.evaluated++;
        let p = sampleCandidate(dot, seconds, seed, originX, originY);
        if (effect) p = disperseParticle(p, effect);
        if (p.x < rect.minX || p.x >= rect.maxX || p.y < rect.minY || p.y >= rect.maxY) continue;
        if (count++ >= budget) return;
        yield p;
      }
    }
  }
}
module.exports = { hash, random, particle, particlesInRect, disperseParticle, countForArea, OPACITIES, MAX_PARTICLES, ParticleCache };
