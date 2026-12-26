// A later plugin may keep our function even after the view or plugin is gone.
// Give it only this forwarding slot, so detaching also releases our closures.
function forward(slot) {
  return function(...args) { return slot.callable.apply(this, args); };
}

function wrapHostMethod(target, name, make) {
  const original = target[name], own = Object.getOwnPropertyDescriptor(target, name);
  const slot = { callable: make(original) }, wrapper = forward(slot);
  target[name] = wrapper;
  return () => {
    slot.callable = original;
    if (target[name] !== wrapper) return;
    if (own) Object.defineProperty(target, name, own);
    else delete target[name];
  };
}

module.exports = { wrapHostMethod };
