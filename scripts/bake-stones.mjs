// Fetches photographs of the stones the hall is built of and packs each into the two pictures
// the renderer reads.
//
//   node scripts/bake-stones.mjs            packs every stone into public/assets/stones
//   node scripts/bake-stones.mjs --only=a,b packs only the stones named
//
// The shaders work every stone out from where a point is, which gives it veins and clouds that
// never repeat but nothing finer than that. The photographs are mixed into them for what is
// finer: the crackle in a marble, the bands of an onyx, the pits in a limestone.
//
// A stone is two pictures of the same square. One is its colour. The other is its relief: which
// way the surface leans, across in red and down in green, and how rough it is in blue.
//
// Needs `unzip` and `ffmpeg` on the path.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cache = join(root, 'node_modules/.cache/stones');
const output = join(root, 'public/assets/stones');
/** Pixels along each side of a packed picture. */
const SIZE = 1024;

/**
 * Each stone and the material it is taken from. All are from ambientCG, which gives its
 * materials to the public domain (CC0). The renderer knows the stones by these names.
 */
const SOURCES = {
  /** White with grey veins: the columns, the steps, the entablature, and the figure. */
  marble: 'Marble012',
  /** Nearly black with green veins: the bays by the opening. */
  verde: 'Marble009',
  /** Dark with a white crackle. The floor takes its pattern and colours it red. */
  rosso: 'Marble016',
  /** Honey and amber in folded bands: the bays at the back of the apse. */
  onyx: 'Onyx002',
  /** A pitted yellow limestone: the wall the apse opens through. */
  limestone: 'Marble026',
  /** Trowelled plaster: the dome. */
  plaster: 'Plaster001',
  /** A red granite. The dado takes its speckle and darkens it to porphyry. */
  granite: 'Granite005A',
};

function fetchSource(id) {
  const folder = join(cache, id);
  const map = (name) => join(folder, `${id}_1K-JPG_${name}.jpg`);
  if (!existsSync(map('Color'))) {
    mkdirSync(folder, { recursive: true });
    const url = `https://ambientcg.com/get?file=${id}_1K-JPG.zip`;
    console.log(`fetching ${url}`);
    const archive = join(cache, `${id}.zip`);
    execFileSync('curl', ['-sSL', '-A', 'stone-bake/1.0', '-o', archive, url]);
    execFileSync('unzip', ['-o', '-q', archive, '*.jpg', '-d', folder]);
  }
  return map;
}

function ffmpeg(...args) {
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
}

function pack(name, id) {
  const map = fetchSource(id);
  const colour = join(output, `${name}.jpg`);
  const relief = join(output, `${name}.relief.jpg`);
  const square = `scale=${SIZE}:${SIZE}:flags=lanczos`;
  ffmpeg('-i', map('Color'), '-vf', square, '-q:v', '3', colour);
  // The normal map made for Direct3D counts down the picture, as a texture's rows do. Its
  // red and green are kept and the roughness goes where its blue was. The picture keeps a
  // colour for every pixel, since these are three separate measurements and not a colour.
  const planes =
    `[0:v]${square},format=gbrp,extractplanes=r+g[r][g];` +
    `[1:v]${square},format=gray[b];[g][b][r]mergeplanes=0x001020:gbrp[out]`;
  const inputs = ['-i', map('NormalDX'), '-i', map('Roughness')];
  const kept = ['-map', '[out]', '-pix_fmt', 'yuvj444p', '-q:v', '1'];
  ffmpeg(...inputs, '-filter_complex', planes, ...kept, relief);
  const size = (statSync(colour).size + statSync(relief).size) / 1024;
  console.log(`wrote ${name} from ${id}, ${size.toFixed(0)} kB`);
}

const only = process.argv
  .find((arg) => arg.startsWith('--only='))
  ?.slice(7)
  .split(',');
mkdirSync(output, { recursive: true });
for (const [name, id] of Object.entries(SOURCES)) if (!only || only.includes(name)) pack(name, id);
