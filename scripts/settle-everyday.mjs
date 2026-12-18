// node scripts/settle-everyday.mjs
// Run the shove here so loading a wing never steps a second physics world.
import { readFileSync, writeFileSync } from 'node:fs';
import { quat, vec3 } from 'math';
import { format } from 'prettier';
import {
  convexHull,
  destroyWorld,
  getNumActiveBodies,
  MotionType,
  releaseShape,
  rigidBody,
  updateWorld,
} from 'tumble.js';
import { MODELS } from '../src/level/catalog.ts';
import { CELL, rand } from '../src/level/layout.ts';
import { createPhysics, createStaticBox } from '../src/physics/context.ts';

// Approximate mass (kg) and relative area exposed to the gust.
const loads = {
  foldingStool: [2.5, 0.55],
  patioChair: [2.8, 1.1],
  suitcase: [5, 0.7],
  laundryBasket: [1.8, 0.8],
  wateringCan: [0.8, 0.34],
  rainBoots: [1.3, 0.32],
};
const sets = [
  ['patioChair', 'wateringCan', 'rainBoots'],
  ['foldingStool', 'laundryBasket', 'rainBoots'],
  ['suitcase', 'suitcase', 'rainBoots'],
  ['patioChair', 'patioChair'],
  ['foldingStool', 'wateringCan'],
  ['suitcase', 'rainBoots'],
  ['laundryBasket', 'foldingStool'],
  ['suitcase', 'patioChair', 'foldingStool'],
];

// These models have one quantized, interleaved POSITION stream. Use the
// silhouette of the whole object, including handles and chair legs.
function readModel(name) {
  const url = new URL('../public/assets/' + MODELS[name].url, import.meta.url);
  const file = JSON.parse(readFileSync(url, 'utf8'));
  const node = file.nodes[0];
  const positions = file.accessors[file.meshes[node.mesh].primitives[0].attributes.POSITION];
  const view = file.bufferViews[positions.bufferView];
  if (positions.componentType !== 5122 || !view.byteStride) throw new Error(name);
  const data = readFileSync(new URL(file.buffers[view.buffer].uri, url));
  const vertices = Array.from({ length: positions.count }, (_, i) => {
    const start = (view.byteOffset ?? 0) + (positions.byteOffset ?? 0) + i * view.byteStride;
    return node.scale.map((s, j) => data.readInt16LE(start + 2 * j) * s);
  });
  const shape = convexHull.create({
    positions: vertices.flat(),
    convexRadius: 0.003,
    hullTolerance: 0.0015,
  });
  const corners = MODELS[name].proxies.flatMap(({ center, halfExtents }) =>
    Array.from({ length: 8 }, (_, mask) =>
      center.map((n, k) => n + halfExtents[k] * ((mask >> k) & 1 ? 1 : -1))
    )
  );
  return { vertices, shape, corners, height: positions.max[1] * node.scale[1] };
}

const physics = await createPhysics();
const { world, layers } = physics;
const models = Object.fromEntries(Object.keys(loads).map((name) => [name, readModel(name)]));
const floor = createStaticBox(physics, [0, -0.25, 0], [0, 0, 0, 1], [20, 0.25, 20]);
rigidBody.setFriction(world, floor, 0.57);

function push(names, wall, seed, reset) {
  let original;
  let draw = 0;
  const roll = () => rand({ seed }, draw++, 0, 317);
  const angle = wall ? -(0.53 + roll() * 0.65) : (roll() - 0.5) * 1.2;
  const strength = 9 + roll() * 6;
  const bodies = names.map((name, i) => {
    const { shape, height } = models[name];
    const [mass, area] = loads[name];
    const x = [-0.49, 0.49, 0][i];
    // In the reset runs the first item starts clear of the walking lane.
    const z =
      reset && wall && i === 0
        ? 0.42 + roll() * 0.025
        : (wall ? 1.05 : 0) + (i === 2 ? 0.94 : 0) + roll() * 0.12;
    const quaternion = quat.setAxisAngle(quat.create(), [0, 1, 0], (roll() - 0.5) * 1.4);
    if (reset && i === 0) original = { name, p: [x, 0, z], q: quaternion };
    const id = rigidBody.create(world, {
      shape,
      mass,
      position: [x, 0.002, z],
      quaternion,
      objectLayer: layers.moving,
      motionType: MotionType.DYNAMIC,
      friction: 0.46,
      restitution: 0.09,
      angularDamping: 0.38,
      linearDamping: 0.18,
    });
    const force = strength * area * (0.65 + 0.7 * roll());
    const direction = angle + (roll() - 0.5) * 0.45;
    rigidBody.addImpulseAtPosition(
      world,
      id,
      [force * Math.cos(direction), force * (0.08 + roll() * 0.32), force * Math.sin(direction)],
      [x + (roll() - 0.5) * 0.21, height * (0.53 + 0.43 * roll()), z + (roll() - 0.5) * 0.21]
    );
    return id;
  });
  try {
    for (let step = 0; step < 960; step++) {
      updateWorld(world, undefined, 1 / 120);
      if (!getNumActiveBodies(world)) {
        const settled = bodies.map((id, i) => {
          const p = vec3.create(),
            q = quat.create();
          rigidBody.getTransform(p, q, world, id);
          return { name: names[i], p, q };
        });
        if (original) {
          // Only undo a real fall. Leave at least one other item knocked over.
          const fallen = ({ q }) => 1 - 2 * (q[0] ** 2 + q[2] ** 2) < 0.6;
          const others = settled.slice(1);
          if (!fallen(settled[0]) || !others.some(fallen)) return;
          // Nothing can be leaning on the piece we remove or occupying its old spot.
          const before = bounds(settled[0]),
            after = bounds(original);
          for (const body of others) {
            const other = bounds(body);
            if (!separate(before, other) || !separate(after, other)) return;
          }
          settled[0] = original;
        }
        return settled;
      }
    }
  } finally {
    for (const id of bodies) rigidBody.remove(world, id);
  }
}

function separate(a, b) {
  return [0, 2].some((axis) => a.min[axis] > b.max[axis] + 0.04 || b.min[axis] > a.max[axis] + 0.04);
}

function bounds({ name, p, q }) {
  const min = vec3.fromValues(Infinity, Infinity, Infinity);
  const max = vec3.fromValues(-Infinity, -Infinity, -Infinity);
  const v = vec3.create();
  for (const point of models[name].vertices) {
    vec3.transformQuat(v, point, q);
    vec3.add(v, v, p);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], v[i]);
      max[i] = Math.max(max[i], v[i]);
    }
  }
  return { min, max };
}

// Translate the entire result as one piece. Discard runs that would put
// any object across a walking line or leave it unsupported.
function fit(bodies, wall) {
  const limits = bodies.map(bounds);
  const left = Math.min(...limits.map((b) => b.min[0])),
    right = Math.max(...limits.map((b) => b.max[0]));
  const back = Math.min(...limits.map((b) => b.min[2])),
    front = Math.max(...limits.map((b) => b.max[2]));
  if (right - left < 2.5 || right - left > (wall ? 2 * CELL - 0.22 : 2 * CELL - 0.6)) return;
  const x = (left + right) / 2,
    z = wall ? -0.09 : (back + front) / 2;
  if (front - z > 0.91 || back - z < (wall ? 0.081 : -0.91)) return;
  if (
    limits.some(
      ({ min, max }) =>
        min[1] < -0.025 || min[1] > 0.002 || (!wall && min[0] - x < 0.29 && max[0] - x > -0.29)
    )
  )
    return;
  // The simple boxes used for walking can extend past the visible mesh.
  for (const { name, p, q } of bodies) {
    for (const corner of models[name].corners) {
      const v = vec3.transformQuat(vec3.create(), corner, q);
      const across = Math.abs(p[0] + v[0] - x);
      const depth = p[2] + v[2] - z;
      if (depth > CELL / 2 - 0.25) return;
      if (
        wall ? across > CELL - 0.08 : across < 0.25 || across > CELL - 0.25 || depth < 0.25 - CELL / 2
      )
        return;
    }
  }
  const round = (n) => +n.toFixed(5);
  return bodies.map(({ name, p, q }) => [
    name,
    round(p[0] - x),
    round(p[1]),
    round(p[2] - z),
    q.map(round),
  ]);
}

const resetSets = [
  ['patioChair', 'patioChair'],
  ['suitcase', 'suitcase', 'rainBoots'],
  ['laundryBasket', 'foldingStool', 'rainBoots'],
  ['foldingStool', 'wateringCan'],
];
function bake(wall, reset = false) {
  return (reset ? resetSets : sets).map((names, i) => {
    for (let n = 0; n < 1500; n++) {
      const result = push(names, wall, (wall ? 90000 : 0) + i * 2000 + n, reset);
      const poses = result && fit(result, wall);
      if (poses) return poses;
    }
    throw new Error('No settled group for ' + names.join(', '));
  });
}

const open = bake(false);
const barrier = createStaticBox(physics, [0, 1.5, -0.1], [0, 0, 0, 1], [20, 1.5, 0.1]);
const wall = bake(true);
const wallResets = bake(true, true);
rigidBody.remove(world, barrier);
const openResets = bake(false, true);
for (const model of Object.values(models)) releaseShape(model.shape);
destroyWorld(world);

const code = `// Settled in Tumble by node scripts/settle-everyday.mjs.
import type { Quat } from 'math';
import type { ModelName } from './catalog.ts';
type Landing = [name: ModelName, x: number, y: number, z: number, rotation: Quat];
export const openLandings: Landing[][] = ${JSON.stringify(open)};
export const wallLandings: Landing[][] = ${JSON.stringify(wall)};
// The first item is back in its original place. The others stayed where they fell.
export const openResets: Landing[][] = ${JSON.stringify(openResets)};
export const wallResets: Landing[][] = ${JSON.stringify(wallResets)};
`;
const settings = JSON.parse(
  readFileSync(new URL('../.config/prettier.json', import.meta.url), 'utf8')
);
writeFileSync(
  new URL('../src/level/landings.ts', import.meta.url),
  await format(code, { ...settings, parser: 'typescript' })
);
