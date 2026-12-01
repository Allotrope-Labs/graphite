const { samplePath, penPaths } = require("./gesture-tokens");

// Structural proof is mandatory even for an exact personal recording. Work on
// a bounded derivative, never on (or by altering) the retained pen samples.
function doubleArrowStructure(symbol, strokes) {
  const paths = penPaths(strokes).map(path => samplePath(path, 49));
  const all = paths.flat(); if (!all.length) return false;
  const xs = all.map(p => p.x), ys = all.map(p => p.y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  const width = right - left, height = bottom - top;
  if (!(width > 0 && height > 0) || width < height * .5) return false;
  const bars = [];
  for (const [index, path] of paths.entries()) {
    const a = path[0], b = path.at(-1), dx = b.x - a.x, dy = b.y - a.y;
    if (Math.abs(dx) < width * .3 || Math.abs(dy) > Math.abs(dx) * .35) continue;
    const length = path.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - path[i].x, p.y - path[i].y), 0);
    if (length > Math.hypot(dx, dy) * 1.3) continue;
    if (path.some(p => Math.abs(dx * (p.y - a.y) - dy * (p.x - a.x)) / Math.abs(dx) > height * .13)) continue;
    bars.push({ index, a, b, y: (a.y + b.y) / 2, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x), slope: dy / dx });
  }
  for (let i = 0; i < bars.length; i++) for (let j = i + 1; j < bars.length; j++) {
    const a = bars[i], b = bars[j], overlap = Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo);
    const gap = Math.abs(a.y - b.y);
    if (overlap < width * .25 || gap < height * .1 || gap > height * .65 || Math.abs(a.slope - b.slope) > .25) continue;
    const middle = (a.y + b.y) / 2;
    const head = direction => {
      const tipX = direction > 0 ? right : left;
      const near = paths.filter((_, k) => k !== a.index && k !== b.index);
      // Real V arms converge at the tip, with ink reaching both sides of the
      // bars. A hooked letter or one of the bars is not an arrowhead.
      const tips = near.flat().filter(p => Math.abs(p.x - tipX) < width * .09 && Math.abs(p.y - middle) < height * .25);
      return tips.some(tip => {
        const arms = near.flat().filter(p => (tip.x - p.x) * direction > width * .12 && (tip.x - p.x) * direction < width * .55);
        return arms.some(p => p.y < Math.min(a.y, b.y) - height * .08) &&
          arms.some(p => p.y > Math.max(a.y, b.y) + height * .08);
      });
    };
    if (head(1) && (symbol !== "⇔" || head(-1))) return true;
  }
  return false;
}

function replacementAllowed(strokes, match, context = {}) {
  if (!match) return false;
  const bullet = ["◦", "•"].includes(match.symbol);
  if ((context.groupWriting || strokes.some(stroke => stroke.writingText)) && !(bullet && context.bulletIntent)) return false;
  if (context.inWord && !(bullet && context.bulletLead && context.bulletIntent !== false)) return false;
  if (["⇒", "⇔"].includes(match.symbol) && !doubleArrowStructure(match.symbol, strokes)) return false;
  if (bullet && (!context.bulletLead || context.bulletIntent === false)) return false;
  return true;
}

module.exports = { replacementAllowed, doubleArrowStructure };
