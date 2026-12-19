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

// Only freshly normalized samples are eligible. A point owns four numbers
// and optionally a pen-up flag. Include the array slot and object header in
// exactly the same units as measure(), without enumerating each point again.
const sampleBlocks = new WeakSet();
function sealPoints(points, moves) {
  if (sampleBlocks.has(points)) return points;
  if (moves === undefined) {
    moves = 0;
    for (const point of points) {
      if (point.move) moves++;
      Object.freeze(point);
    }
  }
  packedCosts.set(points,48 + 88*points.length + 8*moves);
  sampleBlocks.add(points);
  return Object.freeze(points);
}
function sealFactors(factors) {
  packedCosts.set(factors,48 + 8*factors.length);
  sampleBlocks.add(factors);
  return Object.freeze(factors);
}
module.exports = { freezeSettings, isImmutableSettings, accountSamples, packedCost:value=>packedCosts.get(value),
  sealPoints, sealFactors, isSampleBlock:value=>sampleBlocks.has(value) };
