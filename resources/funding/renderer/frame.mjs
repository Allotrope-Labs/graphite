import { names, glyphs } from '../assets/type.mjs';

export const width = 1120, height = 336;
export const tags = ['#Core', '#Android', '#iPad'];
// Obsidian gruvbox — light0, light2, light4, dark0-hard and dark0.
const ink = '#fbf1c7', length = 686;
const validMoney = n => Number.isFinite(n) && n >= 0 && n < 1e7 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
export function validate(config) {
  const { fps, tracks, speed = 2, jitter = 1 } = config ?? {};
  if (fps !== 8) throw Error('Funding banner requires 8 FPS.');
  if (!Number.isInteger(speed) || speed < 0 || speed > 4 || !Number.isFinite(jitter) || jitter < 0 || jitter > 3) throw Error('Invalid hatch speed or jitter.');
  if (!Array.isArray(tracks) || tracks.length !== tags.length) throw Error('Expected three tracks.');
  tracks.forEach((t, i) => {
    if (t?.tag !== tags[i] || !validMoney(t.raised) || !validMoney(t.goal) || t.goal < 0.01) throw Error(`Invalid tag or amounts for ${tags[i]}.`);
  });
  return { fps, tracks, speed, jitter };
}

const amount = n => '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 });
function label(value, x, y, limit, color, size, anchor = 'start') {
  let cursor = 0, paths = '';
  for (const char of value) {
    const advance = char === '%' ? 23 : ',. '.includes(char) ? 7 : 16;
    if (glyphs[char]) paths += `<g transform="translate(${cursor + advance / 2} 0)">${glyphs[char]}</g>`;
    cursor += advance;
  }
  const scale = Math.min(size / 25, limit / cursor);
  return `<g fill="${color}" transform="translate(${x - (anchor === 'end' ? cursor * scale : 0)} ${y}) scale(${scale})">${paths}</g>`;
}

function pencil(seed, amplitude = 1) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return Math.round((seed / 2147483648 - 1) * amplitude * 100) / 100;
  };
}

const n = v => Math.round(v * 10) / 10;
function tape(i, end, phase, frame, speed, jitter) {
  const paper = pencil(321 + i * 27), pen = pencil((frame + 41) * (983 + 127 * i), jitter);
  const edge = `<path stroke="${ink}" stroke-width="2.4" d="M-3 -4L-9 -4Q-10 12 -9 43L-3 43 M-16 13L-16 26"/>`;
  let blank = '', lines = '';
  // The unfilled area stays registered to the sheet. Only the tips of the pencil move.
  for (let x = -30; x < length; x += 10) {
    const a = n(x + paper() * .38), b = n(27 + paper() * .55);
    blank += `M${a} ${n(38 + paper() * .75 + pen() * .42)}q${n(13.5 + paper() * .7)} -19 ${b} ${n(-37 + paper() * .68)}`;
  }
  // One opaque contour per broad nib mark. Only the two outer edges pick up noise.
  const pitch = 44, offset = (phase * speed % 1) * pitch;
  for (let x = -2*pitch + offset; x < end + 12; x += pitch) {
    const point = (side,y) => `${n(x + (40-y)*.71 + side*11.5 + .62*paper() + .72*pen())} ${y}`;
    lines += `M${point(-1,-2)}`;
    for (let y=0; y<=42; y+=2) lines+=`L${point(-1,y)}`;
    for (let y=42; y>=-2; y-=2) lines+=`L${point(1,y)}`;
    lines += 'Z';
  }
  return `<g transform="translate(252 20)" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <defs><clipPath id="filled${i}"><rect width="${end}" height="40"/></clipPath>
      <clipPath id="blank${i}"><rect x="${end}" width="${length - end}" height="40"/></clipPath></defs>
    <path clip-path="url(#blank${i})" d="${blank}" stroke="#a89984" stroke-width="2.3"/>
    <g clip-path="url(#filled${i})">
      <rect width="${length}" height="40" fill="${ink}"/><path fill="#1d2021" d="${lines}"/>
    </g>${edge}<g transform="translate(${length} 0) scale(-1 1)">${edge}</g></g>`;
}

export function svgFrame(input, frame = 0) {
  const { fps, tracks, speed, jitter } = validate(input);
  frame %= fps * 5;
  const phase = frame / (fps * 5);
  const rows = tracks.map(({raised, goal}, i) => {
    const color = ink, fraction = Math.min(1, raised / goal), end = length * fraction;
    const pct = Math.floor(fraction * 100 + 1e-8);
    return `<g transform="translate(38 ${26 + i * 99})" fill="${color}">
      <g transform="translate(0 38)">${names[i]}</g>
      ${label(`${amount(raised)} / ${amount(goal)}`, 3, 68, 219, '#d5c4a1', 21)}
      ${tape(i, end, phase, frame, speed, jitter)}
      ${label(pct + '%', 1054, 49, 74, color, 27, 'end')}</g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"><title>${tracks.map(t => `${t.tag} ${amount(t.raised)} / ${amount(t.goal)}`).join(' · ')}</title>
    <rect width="100%" height="100%" fill="#282828"/>${rows.join('')}</svg>`;
}
