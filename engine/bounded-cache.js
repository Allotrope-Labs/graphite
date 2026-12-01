// Cost-bounded LRU. Evict individual cold records, never the whole working set.
// Cached misses have a cost too; one pathological page cannot grow it forever.
class BoundedCache extends Map {
  constructor(limit = 16384, maxBytes = 32 * 1024 * 1024) {
    super(); this.limit = limit; this.maxBytes = maxBytes; this.bytes = 0; this.costs = new Map();
    this.hits = 0; this.misses = 0; this.evictions = 0;
  }
  get(key) {
    if (!super.has(key)) { this.misses++; return undefined; }
    const value = super.get(key); super.delete(key); super.set(key, value); this.hits++; return value;
  }
  set(key, value, cost = 256) {
    this.delete(key);
    cost = Math.max(64, cost + String(key).length * 2);
    if (cost > this.maxBytes) return this;
    super.set(key, value); this.costs.set(key, cost); this.bytes += cost;
    while (this.size > this.limit || this.bytes > this.maxBytes) { this.delete(this.keys().next().value); this.evictions++; }
    return this;
  }
  delete(key) { this.bytes -= this.costs.get(key) || 0; this.costs.delete(key); return super.delete(key); }
  clear() { super.clear(); this.costs.clear(); this.bytes = 0; }
}
module.exports = { BoundedCache };
