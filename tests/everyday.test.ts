/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { quat, vec3 } from 'math';
import { loadGltf } from '../src/frontends/webgpu/gltf.ts';
import { VERTEX_FLOATS } from '../src/frontends/webgpu/gpu.ts';
import { openLandings, openResets, wallLandings, wallResets } from '../src/level/landings.ts';
import type { Room } from '../src/level/layout.ts';
import { MODELS, modelId, type ModelName } from '../src/level/catalog.ts';
import {
  CELL,
  createMaze,
  createSampler,
  Edge,
  SIDES,
  WALL_THICKNESS,
  type Prop,
} from '../src/level/maze.ts';
import { BODY_RADIUS } from '../src/player/config.ts';

function* placements() {
  for (let seed = 0; seed < 32; seed++) {
    const plan = createMaze(seed);
    const sample = createSampler(plan);
    // Include the neighbouring wings. The starting office reserves several
    // rooms for landmarks and may have no room for a wide scatter.
    const wings = Array.from({ length: 9 }, (_, i) => plan.wing((i % 3) - 1, Math.floor(i / 3) - 1));
    for (const room of wings.flatMap((w) => w.rooms)) {
      let count = 0;
      let everyday = 0;
      for (let x = room.x; x < room.x + room.width; x++) {
        for (let z = room.z; z < room.z + room.length; z++) {
          const cell = sample(x, z);
          count += cell.props.length;
          for (const prop of cell.props) {
            if (!MODELS[prop.name].url.startsWith('models/everyday/')) continue;
            everyday++;
            assert.equal(room.kind, 'bay');
            assert.equal(cell.descent, undefined);
            yield { plan, room, x, z, prop };
          }
        }
      }
      if (everyday) assert.equal(count, everyday);
    }
  }
}

await test('loose groups of two or three are more common than lone items', () => {
  const rooms = new Map<Room, Prop[]>();
  for (const { room, prop } of placements()) {
    const group = rooms.get(room) ?? [];
    group.push(prop);
    rooms.set(room, group);
  }
  const sizes = new Set<number>();
  let singles = 0,
    undisturbed = 0,
    knockedOver = 0;
  for (const group of rooms.values()) {
    sizes.add(group.length);
    if (group.length === 1) singles++;
    else if (group.some((p) => p.rotation)) knockedOver++;
    else undisturbed++;
  }
  assert.deepEqual(sizes, new Set([1, 2, 3]));
  assert.ok(singles < rooms.size / 3);
  assert.ok(undisturbed > 0 && knockedOver > 0);
});

await test('a shove keeps the positions and angles of a settled group relative to one another', () => {
  const seen = new Set<Room>();
  const resets = [...openResets, ...wallResets];
  const all = [...openLandings, ...wallLandings, ...resets];
  let scattered = 0,
    restored = 0;
  for (const { plan, room, x, z } of placements()) {
    if (seen.has(room)) continue;
    seen.add(room);
    const props = createSampler(plan)(x, z).props;
    const first = props[0]!;
    const poses = all.find(
      (group) =>
        group.length === props.length &&
        group.every(([name, , y], i) => props[i]!.name === name && props[i]!.y === y)
    );
    if (!poses) continue;
    scattered++;
    if (resets.includes(poses)) {
      restored++;
      assert.equal(first.y, 0);
      assert.ok(Math.hypot(first.rotation![0], first.rotation![2]) < 0.0001);
      assert.ok(props.slice(1).some(({ rotation: q }) => 1 - 2 * (q![0] ** 2 + q![2] ** 2) < 0.6));
    }
    // The only change allowed after baking is one shared yaw and translation.
    const [, x0, , z0, q0] = poses[0]!;
    const turn = quat.multiply(quat.create(), first.rotation!, quat.invert(quat.create(), q0));
    assert.ok(Math.abs(turn[0]) + Math.abs(turn[2]) < 0.0001);
    for (const [i, [, px, , pz, q]] of poses.entries()) {
      const prop = props[i]!;
      const delta = vec3.transformQuat(vec3.create(), [px - x0, 0, pz - z0], turn);
      assert.ok(Math.hypot(prop.x - first.x - delta[0], prop.z - first.z - delta[2]) < 0.0001);
      const rotation = quat.multiply(quat.create(), turn, q);
      assert.ok(rotation.every((n, k) => Math.abs(n - prop.rotation![k]!) < 0.0001));
    }
  }
  assert.ok(scattered > 0 && scattered < seen.size / 2);
  assert.ok(restored > 0 && restored < scattered);
});

function bounds(vertices: Float32Array, prop: Prop) {
  const rotation = prop.rotation ?? quat.setAxisAngle(quat.create(), [0, 1, 0], prop.yaw ?? 0);
  const point = vec3.create();
  let left = Infinity,
    right = -Infinity,
    back = Infinity,
    front = -Infinity,
    bottom = Infinity;
  for (let i = 0; i < vertices.length; i += VERTEX_FLOATS) {
    vec3.set(point, vertices[i]!, vertices[i + 1]!, vertices[i + 2]!);
    vec3.transformQuat(point, point, rotation);
    left = Math.min(left, point[0] + prop.x);
    right = Math.max(right, point[0] + prop.x);
    back = Math.min(back, point[2] + prop.z);
    front = Math.max(front, point[2] + prop.z);
    bottom = Math.min(bottom, point[1] + (prop.y ?? 0));
  }
  return { left, right, back, front, bottom };
}

await test('everyday objects rest or catch on the carpet and leave a path to every exit', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async (path: string) =>
      new Response(readFileSync(new URL(`../public/assets/${path}`, import.meta.url)))
  );
  const meshes = new Map<ModelName, Float32Array>();
  const poses = new Set<string>();
  let byWall = 0,
    freestanding = 0;
  for (const { plan, room, x, z, prop } of placements()) {
    if (!meshes.has(prop.name)) {
      assert.ok(modelId(prop.name) >= 0);
      const model = await loadGltf(MODELS[prop.name].url);
      meshes.set(prop.name, model.primitives[0]!.vertices);
    }
    const { left, right, back, front, bottom } = bounds(meshes.get(prop.name)!, prop);
    assert.ok(bottom >= -0.105 && bottom <= 0.002, `${prop.name} at ${bottom} m`);
    poses.add(!prop.rotation ? 'upright' : bottom < -0.02 ? 'caught' : 'fallen');
    let nearestWall = Infinity;
    for (const [dx, dz] of SIDES) {
      const owner = plan.at(Math.min(x, x + dx), Math.min(z, z + dz));
      const extent = dx < 0 ? -left : dx > 0 ? right : dz < 0 ? -back : front;
      if ((dx ? owner.east : owner.north) === Edge.wall) {
        nearestWall = Math.min(nearestWall, CELL / 2 - extent);
      } else if (extent > -BODY_RADIUS) {
        // The mesh must leave a player-width aisle along the centreline to this exit.
        const clearance = dx ? Math.max(back, -front) : Math.max(left, -right);
        assert.ok(clearance >= BODY_RADIUS, prop.name);
      }
    }
    assert.ok(nearestWall >= WALL_THICKNESS / 2, prop.name);
    if (nearestWall < 0.6) byWall++;
    else {
      freestanding++;
      const px = (x + 0.5 - room.x - room.width / 2) * CELL + (left + right) / 2;
      const pz = (z + 0.5 - room.z - room.length / 2) * CELL + (back + front) / 2;
      assert.ok(Math.hypot(px, pz) > 0.8);
    }
  }
  assert.equal(meshes.size, 6);
  assert.deepEqual(poses, new Set(['upright', 'fallen', 'caught']));
  assert.ok(byWall > 0 && freestanding > 0);
});
