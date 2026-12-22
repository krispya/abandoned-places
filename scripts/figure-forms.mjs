// Copies the baked forms of the figure out of a checkout of falling-in, where
// scripts/bake-forms.mjs makes them from the scans, and halves them for a phone.
//
//   node scripts/figure-forms.mjs ../falling-in/public/assets/forms
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const from = process.argv[2];
if (!from) throw new Error('Say where the forms are.');
const to = 'public/assets/figure';
mkdirSync(join(to, 'small'), { recursive: true });
const HEADER = 64;
for (const name of ['dogu', 'rose', 'pudicitia', 'petals', 'portrait']) {
  const packed = readFileSync(join(from, `${name}.form.gz`));
  writeFileSync(join(to, `${name}.form.gz`), packed);
  const bytes = gunzipSync(packed);
  const [w, h, d] = [8, 12, 16].map((at) => bytes.readUInt32LE(at));
  const wide = [20, 24, 28].reduce((n, at) => n * bytes.readUInt32LE(at), 2);
  if (w % 2 || h % 2 || d % 2) throw new Error(`${name} does not halve.`);
  const fine = bytes.subarray(HEADER + wide);
  const half = Buffer.alloc((w * h * d) / 8);
  let at = 0;
  for (let z = 0; z < d; z += 2)
    for (let y = 0; y < h; y += 2)
      for (let x = 0; x < w; x += 2) {
        let sum = 4;
        for (let k = 0; k < 8; k++)
          sum += fine[((z + (k >> 2)) * h + y + ((k >> 1) & 1)) * w + x + (k & 1)];
        half[at++] = sum >> 3;
      }
  const head = Buffer.from(bytes.subarray(0, HEADER + wide));
  [w, h, d].forEach((size, i) => head.writeUInt32LE(size / 2, 8 + 4 * i));
  writeFileSync(
    join(to, 'small', `${name}.form.gz`),
    gzipSync(Buffer.concat([head, half]), { level: 9 })
  );
}
