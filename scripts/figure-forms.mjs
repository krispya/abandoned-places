// Brings the baked forms of the figure over from a checkout of falling-in, where
// scripts/bake-forms.mjs makes them from the scans, halves them for a phone, and packs both
// so that they travel in about half the bytes.
//
//   node scripts/figure-forms.mjs ../falling-in/public/assets/forms
//
// A form is a field of distances, which changes smoothly from one voxel to the next. So each
// grid is stored as its differences along x, then of those along y, then of those along z:
// nearly all of them come out as zero or close to it, and gzip does the rest. The fine grid
// loses nothing by it. The coarse one is first rounded to steps of WIDE_STEP, a tenth of what
// its own voxels can resolve. See `loadForm` in src/frontends/webgpu/forms.ts, which undoes it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

const from = process.argv[2];
if (!from) throw new Error('Say where the forms are.');
const to = 'public/assets/figure';
mkdirSync(join(to, 'small'), { recursive: true });
const HEADER = 64;
/** The version of the file this writes. Falling-in's own are version 1, unpacked. */
const VERSION = 2;
/** Metres between the values the coarse grid can take. */
const WIDE_STEP = 0.0001;

/** Replaces each value by its difference from the one before it along x, then y, then z. */
function differences(values, [w, h, d]) {
  const slice = w * h;
  for (let i = values.length - 1; i >= 0; i--) if (i % w) values[i] -= values[i - 1];
  for (let z = d - 1; z >= 0; z--)
    for (let i = (z + 1) * slice - 1; i >= z * slice + w; i--) values[i] -= values[i - w];
  for (let i = values.length - 1; i >= slice; i--) values[i] -= values[i - slice];
  return values;
}

function halfToNumber(bits) {
  const sign = bits & 0x8000 ? -1 : 1;
  const exponent = (bits >> 10) & 31;
  const mantissa = bits & 1023;
  if (exponent === 0) return sign * mantissa * 2 ** -24;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}

function pack(head, wideSize, wide, fineSize, fine) {
  const count = wideSize[0] * wideSize[1] * wideSize[2];
  const steps = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    const step = Math.round(halfToNumber(wide.readUInt16LE(2 * i)) / WIDE_STEP);
    if (Math.abs(step) > 32767) throw new Error('The coarse grid reaches too far for its step.');
    steps[i] = step;
  }
  differences(steps, wideSize);
  // Small differences either side of zero become small numbers, and their high bytes, nearly
  // all zero, are kept together after the low ones.
  const planes = Buffer.alloc(2 * count);
  for (let i = 0; i < count; i++) {
    const folded = ((steps[i] << 1) ^ (steps[i] >> 15)) & 0xffff;
    planes[i] = folded & 255;
    planes[count + i] = folded >> 8;
  }
  const header = Buffer.from(head);
  header.writeUInt32LE(VERSION, 4);
  fineSize.forEach((size, i) => header.writeUInt32LE(size, 8 + 4 * i));
  header.writeFloatLE(WIDE_STEP, 60);
  const packed = differences(Uint8Array.from(fine), fineSize);
  return gzipSync(Buffer.concat([header, planes, packed]), { level: 9 });
}

let before = 0;
let after = 0;
for (const name of ['dogu', 'rose', 'pudicitia', 'petals', 'portrait']) {
  const source = readFileSync(join(from, `${name}.form.gz`));
  const bytes = gunzipSync(source);
  if (bytes.readUInt32LE(4) !== 1) throw new Error(`${name} is not a form as falling-in bakes it.`);
  const fineSize = [8, 12, 16].map((at) => bytes.readUInt32LE(at));
  const wideSize = [20, 24, 28].map((at) => bytes.readUInt32LE(at));
  const [w, h, d] = fineSize;
  const wideBytes = wideSize[0] * wideSize[1] * wideSize[2] * 2;
  const head = bytes.subarray(0, HEADER);
  const wide = bytes.subarray(HEADER, HEADER + wideBytes);
  const fine = bytes.subarray(HEADER + wideBytes);
  if (w % 2 || h % 2 || d % 2) throw new Error(`${name} does not halve.`);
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
  const full = pack(head, wideSize, wide, fineSize, fine);
  const small = pack(head, wideSize, wide, [w / 2, h / 2, d / 2], half);
  writeFileSync(join(to, `${name}.form.gz`), full);
  writeFileSync(join(to, 'small', `${name}.form.gz`), small);
  before += source.length;
  after += full.length;
  console.log(`${name}: ${source.length} to ${full.length} bytes, and ${small.length} for a phone`);
}
console.log(`${before} to ${after} bytes in all`);
