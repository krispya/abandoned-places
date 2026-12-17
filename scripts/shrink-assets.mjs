// Writes a half-size copy of every image in public/assets to public/assets/small, keeping its
// path. The game loads these first, and a phone loads nothing else.
// Needs sips, which comes with macOS.
// Usage: node scripts/shrink-assets.mjs
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets');
const out = join(root, 'small');
const QUALITY = '85';

function* images(folder) {
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (path === out) continue;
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
  before += statSync(source).size;
  after += statSync(target).size;
}
console.log(`${(before / 1e6).toFixed(1)} MB at full size, ${(after / 1e6).toFixed(1)} MB at half`);
