// Makes what the game streams from what scripts/fetch-assets.mjs and shrink-assets.mjs leave
// in public/assets, and writes src/stream/manifest.ts, the list of it all that ships with the
// code.
//
//   node scripts/pack-assets.mjs
//
// Every image gets a copy at most 256 pixels along its longer side in public/assets/tiny, a
// half of a half of the whole and so on, beside the half-size one in public/assets/small. Every model in the catalog gets its geometry packed
// into public/assets/mesh, with its levels of detail worked out here and not on the page, and
// where it is big enough a second file holding only a coarse level. See
// src/frontends/webgpu/mesh-file.ts for the file. Needs sips, which comes with macOS.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { MeshoptEncoder } from 'meshoptimizer/encoder';
import { loadGltf } from '../src/frontends/webgpu/gltf.ts';
import {
  IMAGE_STEPS,
  MESH_VERSION,
  NORMAL_STEPS,
  PACKED_VERTEX,
} from '../src/frontends/webgpu/mesh-file.ts';
import { buildModelIndices } from '../src/frontends/webgpu/model-mesh.ts';
import { materialList, modelList } from '../src/level/catalog.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const assets = join(root, 'public', 'assets');
/** Pixels along the longer side of the smallest copy of an image. */
const TINY = 256;
/**
 * Goes into every image's mark. Change it when the copies are made another way, so that one
 * a browser kept from before is not taken for a new one.
 */
const RECIPE = '1';
const QUALITY = '80';
/** The level of detail the coarse file of a model holds. */
const COARSE = 2;
/** Metres between two points of the grid a model's vertices are put on, at the finest. */
const FINEST = 0.0001;

const hash = (bytes) => createHash('sha1').update(bytes).digest('hex').slice(0, 8);
const size = (path) => (existsSync(path) ? statSync(path).size : 0);
const round = (value, places) => Number(value.toFixed(places));
const srgbToLinear = (byte) => {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

// The loaders are the game's own, reading from the disk.
globalThis.fetch = async (path) => new Response(readFileSync(join(assets, String(path))));
await MeshoptEncoder.ready;

/** The colours of a bitmap as sips writes one: bottom row first, blue before red. */
function bitmapPixels(bytes) {
  const start = bytes.readUInt32LE(10);
  const width = bytes.readInt32LE(18);
  const height = Math.abs(bytes.readInt32LE(22));
  const bits = bytes.readUInt16LE(28);
  const row = Math.ceil((width * bits) / 32) * 4;
  const palette = 14 + bytes.readUInt32LE(14);
  const pixels = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = start + y * row + (x * bits) / 8;
      const from = bits === 8 ? palette + bytes[at] * 4 : at;
      pixels.push([bytes[from + 2], bytes[from + 1], bytes[from]]);
    }
  return pixels;
}

/** Pixels across and down an image. */
function dimensions(file) {
  const said = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file]).toString();
  return ['Width', 'Height'].map((side) => Number(said.match(`pixel${side}: (\\d+)`)[1]));
}
const longestSide = (file) => Math.max(...dimensions(file));

const scratch = join(tmpdir(), `pack-assets-${process.pid}.bmp`);
const images = {};
/** Makes an image's smallest copy and takes its mean colour, once for each image. */
function image(path) {
  if (images[path]) return;
  const full = join(assets, path);
  const tiny = join(assets, 'tiny', path);
  // Each copy is half the one above it, so that a bigger one can take the place of a smaller
  // with nothing moved. See texture-stream.ts.
  const pixels = dimensions(full);
  const whole = Math.max(...pixels);
  let longest = whole;
  while (longest > TINY) longest = Math.floor(longest / 2);
  const stale = size(tiny) === 0 || statSync(tiny).mtimeMs < statSync(full).mtimeMs;
  if (stale || longestSide(tiny) !== longest) {
    mkdirSync(dirname(tiny), { recursive: true });
    const options = ['-s', 'format', 'jpeg', '-s', 'formatOptions', QUALITY];
    execFileSync('sips', ['-Z', String(longest), ...options, full, '--out', tiny]);
  }
  execFileSync('sips', ['-z', '8', '8', '-s', 'format', 'bmp', tiny, '--out', scratch]);
  const small = bitmapPixels(readFileSync(scratch));
  const mean = [0, 1, 2].map((c) => small.reduce((sum, p) => sum + p[c], 0) / small.length);
  const light = [0, 1, 2].map(
    (c) => small.reduce((sum, p) => sum + srgbToLinear(p[c]), 0) / small.length
  );
  images[path] = {
    v: hash(Buffer.concat([readFileSync(full), Buffer.from(RECIPE)])),
    mean: mean.map(Math.round),
    average: light.map((value) => round(value, 4)),
    size: pixels,
    // An image this small has its half-size copy for its smallest, and is not listed twice.
    bytes: [size(tiny), longest * 2 < whole ? size(join(assets, 'small', path)) : 0, size(full)],
  };
}

const padded = (bytes) => {
  const whole = Buffer.alloc(Math.ceil(bytes.length / 4) * 4);
  whole.set(bytes);
  return whole;
};

/** Writes parts, each `{ material, vertices, indices, levels }`, as one file. Returns its bytes. */
function packMesh(parts, origin, step) {
  const blobs = [];
  const description = { origin, step, parts: [] };
  for (const { material, vertices, indices, levels } of parts) {
    // The order the triangles reach for their vertices in is the order the codec packs best.
    const first = indices.slice(0, levels[0].count);
    const [remap, count] = MeshoptEncoder.reorderMesh(first, true, false);
    const ordered = Uint32Array.from(indices, (index) => remap[index]);
    ordered.set(first);
    let low = [Infinity, Infinity];
    let high = [-Infinity, -Infinity];
    for (let i = 0; i < vertices.length; i += 8)
      for (const c of [0, 1]) {
        low[c] = Math.min(low[c], vertices[i + 6 + c]);
        high[c] = Math.max(high[c], vertices[i + 6 + c]);
      }
    const span = [high[0] - low[0], high[1] - low[1]];
    const packed = new Uint16Array(count * (PACKED_VERTEX / 2));
    const signed = new Int16Array(packed.buffer);
    for (let old = 0; old < remap.length; old++) {
      if (remap[old] === 0xffffffff) continue;
      const from = old * 8;
      const to = remap[old] * 8;
      for (const c of [0, 1, 2]) packed[to + c] = Math.round((vertices[from + c] - origin[c]) / step);
      const [x, y, z] = vertices.subarray(from + 3, from + 6);
      const sum = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
      let u = x / sum;
      let v = y / sum;
      if (z < 0)
        [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)];
      signed[to + 4] = Math.round(u * NORMAL_STEPS);
      signed[to + 5] = Math.round(v * NORMAL_STEPS);
      for (const c of [0, 1])
        packed[to + 6 + c] = span[c]
          ? Math.round(((vertices[from + 6 + c] - low[c]) / span[c]) * IMAGE_STEPS)
          : 0;
    }
    const vertexBytes = MeshoptEncoder.encodeVertexBuffer(
      new Uint8Array(packed.buffer),
      count,
      PACKED_VERTEX
    );
    const indexBytes = MeshoptEncoder.encodeIndexBuffer(
      new Uint8Array(ordered.buffer),
      ordered.length,
      4
    );
    blobs.push(padded(vertexBytes), padded(indexBytes));
    description.parts.push({
      material,
      vertices: count,
      indices: ordered.length,
      levels: levels.map(({ first, count, error }) => ({ first, count, error: round(error, 6) })),
      imageOrigin: low.map((value) => (Number.isFinite(value) ? value : 0)),
      imageSpan: span.map((value) => (Number.isFinite(value) ? value : 0)),
      vertexBytes: vertexBytes.length,
      indexBytes: indexBytes.length,
    });
  }
  // Spaces, which a reader of JSON passes over, bring the description to a whole word.
  const text = Buffer.from(JSON.stringify(description));
  const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]);
  const head = Buffer.alloc(12);
  head.write('MESH');
  head.writeUInt32LE(MESH_VERSION, 4);
  head.writeUInt32LE(json.length, 8);
  return gzipSync(Buffer.concat([head, json, ...blobs]), { level: 9 });
}

for (const material of materialList)
  for (const path of [material.color, material.normal, material.roughness, material.ao, material.arm])
    if (path) image(path);

const meshes = join(assets, 'mesh');
rmSync(meshes, { recursive: true, force: true });
mkdirSync(meshes);
const models = {};
const written = new Map();
const names = new Map();
let before = 0;
for (const { url, nodes } of modelList) {
  const key = nodes ? `${url}#${nodes.join(',')}` : url;
  if (models[key]) continue;
  const gltf = await loadGltf(url, nodes);
  const parts = [];
  const used = { color: new Set(), normal: new Set(), arm: new Set() };
  for (const primitive of gltf.primitives) {
    // Glass needs a pass of its own, which does not exist yet.
    if (primitive.material.blend) continue;
    const { levels, blocks, count } = await buildModelIndices(primitive);
    const indices = new Uint32Array(count);
    let at = 0;
    for (const block of blocks) {
      indices.set(block, at);
      at += block.length;
    }
    const { blend: _, ...material } = primitive.material;
    for (const kind of ['color', 'normal', 'arm'])
      if (material[kind]) {
        image(material[kind]);
        used[kind].add(material[kind]);
      }
    parts.push({ material, vertices: primitive.vertices, indices, levels });
  }
  const extent = Math.max(...gltf.max.map((value, c) => value - gltf.min[c]));
  const step = Math.max(FINEST, extent / 65535);
  const origin = [...gltf.min];
  const full = packMesh(parts, origin, step);
  // The coarse file holds one level of each part, and is every level it has.
  const coarse = packMesh(
    parts.map(({ material, vertices, indices, levels }) => {
      const { first, count, error } = levels[COARSE];
      return {
        material,
        vertices,
        indices: indices.slice(first, first + count),
        levels: levels.map(() => ({ first: 0, count, error })),
      };
    }),
    origin,
    step
  );
  const write = (bytes, ending) => {
    const id = hash(bytes);
    let name = written.get(id);
    if (!name) {
      // Two models may come out of one file, each with nodes of its own.
      const stem = basename(url, '.gltf');
      const taken = names.get(stem + ending) ?? 0;
      names.set(stem + ending, taken + 1);
      name = `mesh/${stem}${taken ? `-${taken + 1}` : ''}${ending}`;
      writeFileSync(join(assets, name), bytes);
      written.set(id, name);
    }
    return name;
  };
  const whole = write(full, '.mesh.gz');
  // A coarse file that saves little is one more thing to fetch for nothing.
  const low = coarse.length < full.length * 0.6 ? write(coarse, '.low.mesh.gz') : undefined;
  models[key] = {
    // Both files share the mark, so it changes with either.
    v: hash(Buffer.concat([coarse, full])),
    min: gltf.min.map((value) => round(value, 5)),
    max: gltf.max.map((value) => round(value, 5)),
    ...(low ? { low } : {}),
    full: whole,
    bytes: [low ? coarse.length : 0, full.length],
    images: { color: [...used.color], normal: [...used.normal], arm: [...used.arm] },
  };
  before += size(join(assets, url.replace(/\.gltf$/, '.bin')));
}
rmSync(scratch, { force: true });

const out = join(root, 'src', 'stream', 'manifest.ts');
writeFileSync(
  out,
  `// Written by scripts/pack-assets.mjs. Run it again and do not edit this.\n` +
    `import type { Manifest } from './assets.ts';\n\n` +
    `export const manifest: Manifest = ${JSON.stringify({ images, models }, null, 2)};\n`
);
execFileSync('npx', ['prettier', '--config', '.config/prettier.json', '--write', out], { cwd: root });

const total = (list, at) => list.reduce((sum, entry) => sum + entry.bytes[at], 0);
const mb = (bytes) => `${(bytes / 1e6).toFixed(2)} MB`;
const pictures = Object.values(images);
const shapes = Object.values(models);
console.log(
  `${pictures.length} images: ${mb(total(pictures, 0))} tiny, ${mb(total(pictures, 1))} half, ${mb(total(pictures, 2))} full`
);
console.log(
  `${shapes.length} models: ${mb(before)} as fetched, ${mb([...written.keys()].length && total(shapes, 1))} packed, ${mb(total(shapes, 0))} coarse`
);
