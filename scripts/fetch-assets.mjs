// Downloads the CC0 assets the game uses into public/assets.
// Sources: Poly Haven (https://polyhaven.com) and ambientCG (https://ambientcg.com), both CC0.
// Usage: node scripts/fetch-assets.mjs
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  copyFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets');
const headers = { 'User-Agent': 'asset-fetch/1.0' };

/** ambientCG materials: id -> resolution */
const ambientCg = {
  Carpet016: '2K',
  Wallpaper001C: '2K',
  Wallpaper002B: '2K',
  OfficeCeiling001: '2K',
};

/** Poly Haven textures: id -> resolution */
const polyHavenTextures = {
  decrepit_wallpaper: '2k',
  oak_veneer_01: '1k',
  linoleum_brown: '1k',
  // The jungle
  worn_mossy_plasterwall: '1k',
  forrest_ground_01: '1k',
  mossy_rock: '1k',
  brown_mud_leaves_01: '1k',
  weathered_planks: '1k',
};

/** Poly Haven models: id -> resolution */
const polyHavenModels = {
  metal_office_desk: '1k',
  SchoolChair_01: '1k',
  television_02: '1k',
  cardboard_box_01: '1k',
  WetFloorSign_01: '1k',
  steel_frame_shelves_01: '1k',
  wall_clock: '1k',
  // The jungle
  pachira_aquatica_01: '1k',
  fern_02: '1k',
  calathea_orbifolia_01: '1k',
  anthurium_botany_01: '1k',
  shrub_03: '1k',
  rock_moss_set_01: '1k',
  shrub_02: '1k',
  shrub_04: '1k',
  weed_plant_02: '1k',
  rock_moss_set_02: '1k',
  tree_stump_01: '1k',
};

async function download(url, file) {
  if (existsSync(file)) return;
  mkdirSync(dirname(file), { recursive: true });
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  console.log('  +', file.slice(root.length + 1));
}

async function fetchAmbientCg(id, resolution) {
  const out = join(root, 'textures', id);
  if (existsSync(join(out, 'color.jpg'))) return;
  console.log('ambientCG', id);
  const work = mkdtempSync(join(tmpdir(), 'acg-'));
  const zip = join(work, 'a.zip');
  await download(`https://ambientcg.com/get?file=${id}_${resolution}-JPG.zip`, zip);
  const extracted = join(work, 'x');
  mkdirSync(extracted);
  execFileSync('unzip', ['-q', '-o', zip, '-d', extracted]);
  mkdirSync(out, { recursive: true });
  const maps = {
    Color: 'color',
    NormalGL: 'normal',
    Roughness: 'roughness',
    AmbientOcclusion: 'ao',
    Emission: 'emission',
  };
  for (const name of readdirSync(extracted)) {
    const match = /_([A-Za-z]+)\.jpg$/.exec(name);
    if (match && maps[match[1]])
      copyFileSync(join(extracted, name), join(out, `${maps[match[1]]}.jpg`));
  }
  rmSync(work, { recursive: true, force: true });
  console.log('  +', `textures/${id}`, readdirSync(out).join(' '));
}

async function fetchPolyHavenTexture(id, resolution) {
  const out = join(root, 'textures', id);
  if (existsSync(join(out, 'color.jpg'))) return;
  console.log('Poly Haven texture', id);
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`, { headers })).json();
  const maps = { Diffuse: 'color', nor_gl: 'normal', arm: 'arm' };
  for (const [key, name] of Object.entries(maps)) {
    const url = files[key]?.[resolution]?.jpg?.url;
    if (!url) throw new Error(`${id} has no ${key} at ${resolution}`);
    await download(url, join(out, `${name}.jpg`));
  }
}

async function fetchPolyHavenModel(id, resolution) {
  const out = join(root, 'models', id);
  if (existsSync(join(out, `${id}.gltf`))) return;
  console.log('Poly Haven model', id);
  const files = await (await fetch(`https://api.polyhaven.com/files/${id}`, { headers })).json();
  const gltf = files.gltf?.[resolution]?.gltf;
  if (!gltf) throw new Error(`${id} has no gltf at ${resolution}`);
  for (const [path, entry] of Object.entries(gltf.include ?? {}))
    await download(entry.url, join(out, path));
  await download(gltf.url, join(out, `${id}.gltf`));
}

for (const [id, resolution] of Object.entries(ambientCg)) await fetchAmbientCg(id, resolution);
for (const [id, resolution] of Object.entries(polyHavenTextures))
  await fetchPolyHavenTexture(id, resolution);
for (const [id, resolution] of Object.entries(polyHavenModels))
  await fetchPolyHavenModel(id, resolution);
console.log('done');
