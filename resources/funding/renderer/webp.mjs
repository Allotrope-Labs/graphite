import sharp from 'sharp';
import { height, width, svgFrame, validate } from './frame.mjs';

export async function render(config, animated = true) {
  const { fps } = validate(config);
  const pixels = n => sharp(Buffer.from(svgFrame(config, n))).ensureAlpha();
  if (!animated) return pixels(0).webp({ lossless: true }).toBuffer();
  const count = fps * 5;
  const frames = Buffer.allocUnsafe(width * height * 4 * count);
  for (let i = 0; i < count; i++) {
    const frame = await pixels(i).raw().toBuffer();
    frame.copy(frames, i * frame.length);
  }
  const delay = Array.from({length:count}, (_, i) => Math.round((i+1)*1000/fps) - Math.round(i*1000/fps));
  return sharp(frames, {raw: {width, height:height*count, pageHeight:height, channels:4}})
    .webp({lossless:true, loop:0, delay, effort:3}).toBuffer();
}
