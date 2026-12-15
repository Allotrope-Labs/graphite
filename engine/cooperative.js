// The synchronous API and worker/UI fallback run the same stages. Cancellation
// is checked between bounded recognition units; an abandoned job never commits.
class Cancelled extends Error {}

// Boosted scheduler.yield continuations can starve animation frames for
// ~100 ms in Electron 34. Queue a regular task so rendering and input get a
// turn between slices, without nested timer clamping or waiting for a vsync.
const resume = () => {};
function yieldToHost() {
  if (typeof globalThis.scheduler?.postTask === 'function') return globalThis.scheduler.postTask(resume);
  return new Promise(resolve=>require('timers').setTimeout(resolve,0));
}
function drain(iterator) {
  let step;
  do { step = iterator.next(); } while (!step.done);
  return step.value;
}
async function cooperate(iterator, { cancelled = () => false, budgetMs = 4,
  yieldTask = () => new Promise(resolve => setTimeout(resolve, 0)) } = {}) {
  let deadline = performance.now() + budgetMs;
  try {
    for (;;) {
      if (cancelled()) throw new Cancelled();
      const step = iterator.next();
      if (step.done) return step.value;
      if (performance.now() >= deadline) {
        await yieldTask();
        deadline = performance.now() + budgetMs;
      }
    }
  } finally { iterator.return?.(); }
}
function equalValue(a,b) {
  if(a===b)return true;
  if(!a||!b||typeof a!=="object"||typeof b!=="object")return false;
  if(Array.isArray(a)!==Array.isArray(b)||Array.isArray(a)&&a.length!==b.length)return false;
  if(a instanceof Set||b instanceof Set)return a instanceof Set&&b instanceof Set&&a.size===b.size&&[...a].every(x=>b.has(x));
  if(a instanceof Map||b instanceof Map)return a instanceof Map&&b instanceof Map&&a.size===b.size&&[...a].every(([k,v])=>b.has(k)&&equalValue(v,b.get(k)));
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&equalValue(a[k],b[k]));
}
module.exports={Cancelled,drain,cooperate,equalValue,yieldToHost};
