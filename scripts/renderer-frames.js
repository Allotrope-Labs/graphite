// Shared by the isolated renderer probes. requestAnimationFrame can stop
// indefinitely when an Electron window is minimized. Let the caller's finally
// release its view, pointer capture and test lock in that case.
const timers = require('node:timers');

function phase(name) {
  const state = window[Symbol.for('graphite.isolatedRendererTest')];
  if (state) state.phase = name;
}

function nextFrame(win = window) {
  return new Promise((resolve, reject) => {
    let id;
    const finish = (time) => {
      timers.clearTimeout(timer);
      win.document.removeEventListener('visibilitychange', visibility);
      if (time != null && !win.document.hidden) return resolve(time);
      if (id != null) win.cancelAnimationFrame(id);
      const state = win[Symbol.for('graphite.isolatedRendererTest')];
      reject(Error(`Renderer ${win.document.hidden ? 'hidden' : 'stalled'} in ${state?.phase}`));
    };
    const visibility = () => { if (win.document.hidden) finish(); };
    const timer = timers.setTimeout(finish, 5000);
    if (win.document.hidden) return finish();
    win.document.addEventListener('visibilitychange', visibility);
    id = win.requestAnimationFrame(finish);
  });
}

// Each animated section gets its own ticks. Synchronous fixture generation,
// equality checks and teardown must not be included in interaction gaps.
async function pacedFrames(name, count, action, finished) {
  phase(name);
  const intervals = [], handlers = [];
  const label = `graphite-section-${name}-${Date.now()}`;
  let previous;
  try {
    for (let i = 0; i <= count; i++) {
      const time = await nextFrame();
      if (i) intervals.push(time - previous);
      else performance.mark(label + '-start');
      previous = time;
      if (i === count || (i && finished?.())) break;
      performance.mark(`${label}-tick-${i}`);
      const start = performance.now();
      action(i);
      handlers.push(performance.now() - start);
    }
    performance.mark(label + '-end');
    return { label, intervals, handlers };
  } finally {
    for (const suffix of ['start','end']) performance.clearMarks(`${label}-${suffix}`);
    for (let i = 0; i < handlers.length; i++) performance.clearMarks(`${label}-tick-${i}`);
  }
}

module.exports = { nextFrame, pacedFrames, phase };
