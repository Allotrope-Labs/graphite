const frozen = new WeakSet();
const packedCosts = new WeakMap();
// Samples are owned, detached arrays shared across mode-only profile changes.
// Account for each such array once when it is frozen, including nested points.
function measure(value, seen = new Set()) {
  if (seen.has(value)) return 0;
  seen.add(value);
  let bytes = 48;
  for (const child of Object.values(value)) {
    bytes += typeof child === 'string' ? child.length*2 : 8;
    if (child && typeof child === 'object') bytes += measure(child,seen);
  }
  return bytes;
}
// Only normalized, owned branches enter here. Shared branches are traversed once,
// so identity-based validation cannot be invalidated by a later in-place edit.
function freezeSettings(value) {
  if (!value || typeof value !== "object" || frozen.has(value)) return value;
  frozen.add(value);
  for (const child of Object.values(value)) freezeSettings(child);
  if (value && !Array.isArray(value)) for (const key of ['samples','defaultTemplates','templates']) {
    const array = value[key];
    if (Array.isArray(array) && !packedCosts.has(array)) packedCosts.set(array,measure(array));
  }
  return Object.freeze(value);
}
function isImmutableSettings(value) { return frozen.has(value); }
// A detached sample array has no references back to the live stroke. It is
// retained as a unit even when formatting shares it across history entries.
function accountSamples(points) {
  if (points?.length && !packedCosts.has(points)) packedCosts.set(points,measure(points));
}
module.exports = { freezeSettings, isImmutableSettings, accountSamples, packedCost:value=>packedCosts.get(value) };
