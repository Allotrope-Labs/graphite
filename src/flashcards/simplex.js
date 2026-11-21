const F2 = (Math.sqrt(3) - 1) / 2, G2 = (3 - Math.sqrt(3)) / 6;
const GRADIENTS = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];

// Hash lattice corners directly: no permutation table or mutable noise state.
// The analytic gradient gives a smooth curl field without numerical sampling.
function simplexGradient(seed, x, y) {
  const skew = (x + y) * F2, i = Math.floor(x + skew), j = Math.floor(y + skew);
  const unskew = (i + j) * G2, x0 = x - i + unskew, y0 = y - j + unskew;
  const i1 = x0 > y0 ? 1 : 0, j1 = 1 - i1;
  let dx = 0, dy = 0;
  // Three fixed corners, without per-particle nested arrays/iterators.
  for (let corner = 0; corner < 3; corner++) {
    const a = corner === 0 ? i : corner === 1 ? i + i1 : i + 1;
    const b = corner === 0 ? j : corner === 1 ? j + j1 : j + 1;
    const u = corner === 0 ? x0 : corner === 1 ? x0 - i1 + G2 : x0 - 1 + 2 * G2;
    const v = corner === 0 ? y0 : corner === 1 ? y0 - j1 + G2 : y0 - 1 + 2 * G2;
    const t = .5 - u * u - v * v; if (t <= 0) continue;
    let h = seed ^ Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b);
    h = Math.imul(h ^ h >>> 16, 0x7feb352d); h ^= h >>> 15;
    const gradient = GRADIENTS[h & 7], gx = gradient[0], gy = gradient[1], dot = gx * u + gy * v, t3 = t * t * t;
    dx += t3 * (t * gx - 8 * u * dot); dy += t3 * (t * gy - 8 * v * dot);
  }
  return { dx: dx * 70, dy: dy * 70 };
}

module.exports = { simplexGradient };
