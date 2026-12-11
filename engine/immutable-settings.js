const frozen = new WeakSet();
// Only normalized, owned branches enter here. Shared branches are traversed once,
// so identity-based validation cannot be invalidated by a later in-place edit.
function freezeSettings(value) {
  if (!value || typeof value !== "object" || frozen.has(value)) return value;
  frozen.add(value);
  for (const child of Object.values(value)) freezeSettings(child);
  return Object.freeze(value);
}
module.exports = { freezeSettings };
