// Writes a half-size copy of every image in public/assets to public/assets/small, keeping its
// path, and saves again any image whose own file is far bigger than it need be. Run
// scripts/pack-assets.mjs after it.
// Needs sips, which comes with macOS, and for the second part djpeg and cjpeg, from
// `brew install jpeg-turbo`.
// Usage: node scripts/shrink-assets.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets');
const out = join(root, 'small');
/** Copies the scripts made, and the dome's stones, which come in one size. */
const skipped = [out, join(root, 'tiny'), join(root, 'stones')];
const QUALITY = '85';
/**
 * Bytes past which an image is saved again. ambientCG's 2K normal maps come as files of 6 to 9 MB,
 * a third of all there is to stream.
 */
const TOO_BIG = 5_000_000;
/**
 * What it is saved again at. Every pixel keeps a colour of its own: a normal map's colours are
 * directions, and sharing them between four pixels, as JPEGs mostly do, turns those by degrees.
 */
const RESAVED = ['-quality', '90', '-sample', '1x1', '-optimize'];

function* images(folder) {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (skipped.includes(path)) continue;
    if (statSync(path).isDirectory()) yield* images(path);
    else if (/\.jpe?g$/i.test(name)) yield path;
  }
}

let before = 0;
let after = 0;
for (const source of images(root)) {
  const target = join(out, relative(root, source));
  if (!existsSync(target) || statSync(target).mtimeMs < statSync(source).mtimeMs) {
    mkdirSync(dirname(target), { recursive: true });
    const size = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', source]).toString();
    const longest = Math.max(...[...size.matchAll(/pixel\w+: (\d+)/g)].map((match) => +match[1]));
    execFileSync('sips', [
      '-Z',
      String(Math.round(longest / 2)),
      '-s',
      'format',
      'jpeg',
      '-s',
      'formatOptions',
      QUALITY,
      source,
      '--out',
      target,
    ]);
    console.log('  +', relative(root, target));
  }
  const size = statSync(source).size;
  if (size > TOO_BIG) {
    const pixels = execFileSync('djpeg', ['-ppm', source], { maxBuffer: 2 ** 28 });
    const saved = execFileSync('cjpeg', RESAVED, { input: pixels, maxBuffer: 2 ** 28 });
    if (saved.length < size) {
      writeFileSync(source, saved);
      // The half was made from the image as it came, and is still the better for it.
      const later = new Date(statSync(source).mtimeMs + 1000);
      utimesSync(target, later, later);
      console.log(
        `  ${relative(root, source)}: ${(size / 1e6).toFixed(1)} to ${(saved.length / 1e6).toFixed(1)} MB`
      );
    }
  }
  before += statSync(source).size;
  after += statSync(target).size;
}
console.log(`${(before / 1e6).toFixed(1)} MB at full size, ${(after / 1e6).toFixed(1)} MB at half`);
