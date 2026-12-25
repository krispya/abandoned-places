/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { vec3 } from 'math';
import { rigidBody } from 'tumble.js';
import { loadGltf } from '../src/frontends/webgpu/gltf.ts';
import { VERTEX_FLOATS } from '../src/frontends/webgpu/gpu.ts';
import { Idle } from '../src/actor/traits.ts';
import { Direction } from '../src/director/traits.ts';
import { Activity, MoveInput } from '../src/input/traits.ts';
import { cartPile } from '../src/level/cart-pile.ts';
import { MODELS } from '../src/level/catalog.ts';
import { CELL, cellAt, CHUNK_SIZE, createMaze, Edge } from '../src/level/maze.ts';
import { CartPile, FloorPlan } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { DynamicCollider, Motion, RigidBody } from '../src/physics/traits.ts';
import { playerActions } from '../src/player/actions.ts';
import { IsPlayer, Look } from '../src/player/traits.ts';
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

await test('the heap stands until it is seen, comes down by itself and unloads together', async () => {
  const physics = await createPhysics();
  const world = createWorld(physics, 47);
  try {
    const { teleport } = playerActions(world);
    let now = 0;
    const advance = (seconds: number) => {
      for (let i = 0; i < seconds * 60; i++) runSchedule(world, (now += 1000 / 60));
    };
    const spot = [-6 * CELL + 4, 0, -2 * CELL + 1.2] as [number, number, number];
    // A hand on the controls keeps the idle actor out of it.
    world.set(Activity, { held: true });
    // Facing away, with the heap behind.
    teleport(spot, -Math.PI / 2);
    advance(2);
    const carts = Array.from(world.query(DynamicCollider, RigidBody));
    const bodies = carts.map((e) => e.get(RigidBody)!.id);
    const places = () => carts.map((e) => [...e.get(Transform)!.position]);
    const pile = world.queryFirst(CartPile)!;
    assert.equal(bodies.length, cartPile.length);
    assert.ok(bodies.every((id) => rigidBody.isSleeping(physics.world, id)));
    assert.equal(pile.get(CartPile)!.time, -1);
    const knocks = () => carts.map((e) => e.get(Motion)!.knock);
    assert.ok(knocks().every((knock) => knock === 0));

    const before = places();
    teleport(spot, Math.PI / 2);
    let hardest = 0;
    for (let i = 0; i < 60; i++) {
      advance(1 / 60);
      hardest = Math.max(hardest, ...knocks());
    }
    assert.ok(hardest > 1, 'some land hard');
    const { point, interest } = world.get(Direction)!;
    assert.ok(point && Math.abs(point.x - pile.get(CartPile)!.x) < 0.01 && interest > 0.8);
    advance(11);
    assert.equal(world.get(Direction)!.point, undefined);
    const after = places();
    assert.ok(after.filter(([, y], i) => before[i]![1]! - y! > 2).length > 5);
    assert.ok(after.every(([, y, z]) => y! > -0.1 && z! > -2 * CELL));
    assert.ok(bodies.every((id) => rigidBody.isSleeping(physics.world, id)));
    assert.ok(knocks().every((knock) => knock < 0.01));

    // Whoever walks into them pushes them along.
    world.set(MoveInput, { y: 1 });
    advance(5);
    world.set(MoveInput, { y: 0 });
    const moved = ([x, , z]: number[], i: number) =>
      Math.hypot(x! - after[i]![0]!, z! - after[i]![2]!);
    assert.ok(places().some((place, i) => moved(place, i) > 0.3));

    teleport([40 * CHUNK_SIZE, 0, 0], 0);
    advance(1 / 60);
    assert.equal(world.query(DynamicCollider).length, 0);
    assert.equal(world.query(CartPile).length, 0);
    assert.ok(bodies.every((id) => !rigidBody.exists(physics.world, id)));
  } finally {
    world.destroy();
  }
});

await test('the idle actor stops to watch the heap come down and then finds a way out', async () => {
  const world = createWorld(await createPhysics(), 47);
  try {
    world.get(Idle)!.seed = 47;
    let now = 0;
    const step = () => runSchedule(world, (now += 1000 / 60));
    step();
    // From the far end of the room, too far off to set it going.
    playerActions(world).teleport([-CELL - 0.9, 0, -2 * CELL + 3], Math.PI / 2);
    const player = world.queryFirst(IsPlayer)!;
    const { room } = world.get(FloorPlan)!.at(-6, -2);
    const pile = world.queryFirst(CartPile)!;
    let watched = 0;
    let left = false;
    for (let i = 0; i < 60 * 60 && !left; i++) {
      step();
      const [x, , z] = player.get(Transform)!.position;
      const { x: px, z: pz, time } = pile.get(CartPile)!;
      const toward = Math.atan2(x - px, z - pz);
      if (time >= 0 && time < 6 && Math.cos(player.get(Look)!.yaw - toward) > 0.9) watched += 1 / 60;
      left = world.get(FloorPlan)!.at(Math.floor(x / CELL), Math.floor(z / CELL)).room !== room;
    }
    assert.ok(watched > 4);
    assert.ok(left);
  } finally {
    world.destroy();
  }
});
