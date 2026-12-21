import {writeFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import sharp from 'sharp';
import {render} from './webp.mjs';

const config = JSON.parse(readFileSync(0, 'utf8'));
const animation = await render(config);
const info = await sharp(animation, {animated:true}).metadata();
if (info.pages !== 40 || info.loop !== 0 || info.delay.some(ms => ms !== 125)) {
  throw Error('Expected a five-second 8 FPS loop');
}
await writeFile(process.argv[2], animation);
await writeFile(process.argv[3], await render(config, false));
