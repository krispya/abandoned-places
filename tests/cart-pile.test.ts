/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { vec3 } from 'math';
import { rigidBody } from 'tumble.js';
import { loadGltf } from '../src/frontends/webgpu/gltf.ts';
import { VERTEX_FLOATS } from '../src/frontends/webgpu/gpu.ts';
import { MoveInput } from '../src/input/traits.ts';
import { cartPile } from '../src/level/cart-pile.ts';
import { MODELS } from '../src/level/catalog.ts';
import { CELL, cellAt, CHUNK_SIZE, createMaze, Edge } from '../src/level/maze.ts';
import { createPhysics } from '../src/physics/context.ts';
import { DynamicCollider, RigidBody } from '../src/physics/traits.ts';
import { playerActions } from '../src/player/actions.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld } from '../src/world.ts';

await test('the carts only appear beside two closed panels with room to pass', () => {
  let seen = 0;
  for (let seed = 0; seed < 48; seed++) {
    const plan = createMaze(seed);
    const rooms = plan.wing(0, 0).rooms.filter((r) => r.cartWall !== undefined);
    assert.ok(rooms.length <= 1);
    const room = rooms[0];
    if (!room) continue;
    seen++;
    assert.ok(room.crossings >= 4);
    const x = room.cartWall!;
    assert.ok(x > room.x && x + 2 < room.x + room.width);
    for (const col of [x, x + 1]) {
      assert.equal(plan.at(col, room.z - 1).north, Edge.wall);
      assert.equal(plan.at(col, room.z).north, Edge.open);
      assert.equal(plan.at(col, room.z).descent, undefined);
    }
    assert.equal(plan.at(x, room.z + 1).east, Edge.open);
  }
  assert.ok(seen > 0);
});

await test('the quantized cart mesh fits the pile against the wall and leaves the aisle clear', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async (path: string) =>
      new Response(readFileSync(new URL(`../public/assets/${path}`, import.meta.url)))
  );
  const { min, max, primitives } = await loadGltf(MODELS.shoppingCart.url);
  assert.ok(min[0] < -0.29 && max[0] > 0.29 && Math.abs(max[1] - 1.019) < 0.001);
  const { vertices } = primitives[0]!;
  const point = vec3.create();
  const cell = cellAt(createMaze(47), -7, -2);
  assert.equal(cell.props.length, cartPile.length);
  let peak = 0;
  for (const prop of cell.props) {
    assert.equal(prop.name, 'shoppingCart');
    for (let i = 0; i < vertices.length; i += VERTEX_FLOATS) {
      vec3.set(point, vertices[i]!, vertices[i + 1]!, vertices[i + 2]!);
      vec3.transformQuat(point, point, prop.rotation!);
      const x = point[0] + prop.x - CELL / 2;
      const y = point[1] + prop.y!;
      peak = Math.max(peak, y);
      const z = point[2] + prop.z + CELL / 2;
      assert.ok(Math.abs(x) < CELL && z >= 0 && z < CELL);
      assert.ok(y > -0.04 && y < cell.height);
      assert.ok(vertices[i + 6]! <= 1 && vertices[i + 7]! <= 1);
    }
  }
  // The top nearly touches the ceiling, even with the extra storey.
  assert.ok(peak > 5 && cell.height - peak < 0.25);
});

await test('the heap sleeps until contact, tumbles under a shove and unloads together', async () => {
  const physics = await createPhysics();
  const world = createWorld(physics, 47);
  try {
    const player = playerActions(world);
    player.teleport([-6 * CELL + 4, 0, -2 * CELL + 1], Math.PI / 2);
    let frame = 0;
    const advance = (frames: number) => {
      for (let i = 0; i < frames; i++) runSchedule(world, (frame++ * 1000) / 60);
    };
    advance(30);
    const carts = Array.from(world.query(DynamicCollider, RigidBody));
    const bodies = carts.map((e) => e.get(RigidBody)!.id);
    assert.equal(bodies.length, cartPile.length);
    assert.ok(bodies.every((id) => rigidBody.isSleeping(physics.world, id)));
    const before = carts.map((e) => e.get(Transform)!.position);
    world.set(MoveInput, { y: 1, sprint: true });
    advance(126);
    world.set(MoveInput, { y: -1 });
    advance(80);
    const fallen = carts.filter((e, i) => before[i]![1] - e.get(Transform)!.position[1] > 2);
    assert.ok(fallen.length > 1);

    player.teleport([40 * CHUNK_SIZE, 0, 0], 0);
    advance(1);
    assert.equal(world.query(DynamicCollider).length, 0);
    assert.ok(bodies.every((id) => !rigidBody.exists(physics.world, id)));
  } finally {
    world.destroy();
  }
});
