/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test, type TestContext } from 'node:test';
import { vec3 } from 'math';
import { BANK_HIT, EXIT, IMPACT, SHAFT } from '../src/arrival/config.ts';
import { Arrival } from '../src/arrival/traits.ts';
import { IsActive, View } from '../src/camera/traits.ts';
import { Dream } from '../src/dream/traits.ts';
import { buildChunkMesh } from '../src/frontends/webgpu/geometry.ts';
import { VERTEX_FLOATS } from '../src/frontends/webgpu/gpu.ts';
import { Guidance, LookInput, MoveInput } from '../src/input/traits.ts';
import { materialId } from '../src/level/catalog.ts';
import { CELL, WALL_THICKNESS, cellAt, createMaze } from '../src/level/maze.ts';
import { DoorCycle } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { Gait, IsPlayer, Look } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld, startInShaft } from '../src/world.ts';

async function opening(t: TestContext) {
  const world = createWorld(await createPhysics(), 47);
  t.after(() => world.destroy());
  startInShaft(world);
  const player = world.queryFirst(IsPlayer)!;
  const camera = world.queryFirst(IsActive)!;
  let now = 0;
  runSchedule(world, now);
  function at(seconds: number) {
    while (now < seconds * 1000) {
      now = Math.min(seconds * 1000, now + 25);
      runSchedule(world, now);
    }
    return camera.get(View)!.position[1];
  }
  return { world, player, camera, at };
}

const wall = CELL - WALL_THICKNESS / 2;

await test('the chute cuts both office surfaces and has no metal casing', () => {
  const layout = createMaze(47);
  const plan = { cells: [cellAt(layout, 0, 0)], ambient: new Float32Array(4) };
  const { vertices, indices, batches } = buildChunkMesh(0, 0, plan, () => 1, layout);
  const lining = batches.find((b) => b.material === materialId('shaft'))!;
  const points = Array.from(
    indices.subarray(lining.firstIndex, lining.firstIndex + lining.indexCount),
    (i) => vertices.subarray(i * VERTEX_FLOATS, i * VERTEX_FLOATS + 3)
  );
  assert.ok(points.some((p) => Math.abs(p[2]! - wall) < 0.001 && p[1]! < SHAFT.ceiling - 0.5));
  assert.ok(points.some((p) => Math.abs(p[1]! - SHAFT.ceiling) < 0.001 && p[2]! < wall - 0.5));
  assert.ok(!batches.some((b) => b.material === materialId('metal')));
});

await test('the bank deflects the fall through the torn corner without a camera cut', async (t) => {
  const { world, camera, at } = await opening(t);
  const start = at(0);
  const down = vec3.transformQuat(vec3.create(), [0, 0, -1], camera.get(View)!.rotation);
  assert.ok(down[1] < -0.98 && world.get(Dream)!.wake === 1);
  const halfway = at(BANK_HIT / 2);
  const x = () => camera.get(View)!.position[0];
  const before = at(BANK_HIT - 0.1);
  const approach = x();
  const bank = at(BANK_HIT);
  const contact = x();
  assert.ok(halfway - bank > 2 * (start - halfway));
  assert.ok(Math.abs(bank - SHAFT.bank.y) < 0.001);
  const deflected = at(BANK_HIT + 0.1);
  assert.ok(contact > approach && x() < approach);
  assert.ok(bank - deflected < (before - bank) / 3);
  const lip = at(EXIT - 0.001);
  const office = at(EXIT + 0.001);
  assert.ok(lip > SHAFT.ceiling && office < SHAFT.ceiling && lip - office < 0.02);
  assert.ok(camera.get(View)!.position[2] > 1.5);
  assert.ok(!world.has(Guidance));
});

await test('the actor recovers on the carpet and looks up at the split between ceiling and wall', async (t) => {
  const { world, player, camera, at } = await opening(t);
  assert.ok(at(IMPACT + 0.15) < 0.25);
  assert.equal(world.get(Dream)!.wake, 0);
  assert.ok(at(3.8) < 0.25 && world.get(Dream)!.wake === 1);
  assert.ok(at(5.35) > 0.5);
  assert.equal(world.get(DoorCycle)!.remaining, 4.25);
  assert.ok(!world.has(Guidance));
  assert.ok(at(7.2) > 1.5 && !world.has(Arrival));
  at(10.8);
  const view = camera.get(View)!;
  const back = vec3.transformQuat(vec3.create(), [0, 0, -1], view.rotation);
  const [x, y, z] = view.position;
  const distance = (SHAFT.ceiling - y) / back[1];
  assert.ok(distance > 0 && Math.abs(x + distance * back[0] - SHAFT.center) < 0.55);
  assert.ok(Math.abs(z + distance * back[2] - wall) < 0.58);
  assert.equal(player.get(Gait)!.steps, 0);
  at(23);
  assert.ok(player.get(Gait)!.steps > 0);
});

await test('the player can look from the floor and stand early without walking mid-fall', async (t) => {
  const { world, player, at } = await opening(t);
  world.set(MoveInput, { y: 1 });
  at(3);
  assert.equal(player.get(Gait)!.steps, 0);
  world.set(LookInput, { dx: 250 });
  at(3.25);
  const yaw = player.get(Look)!.yaw;
  assert.ok(yaw < -0.4);
  assert.ok(at(4.4) > 1.5 && !world.has(Arrival));
  at(5.5);
  assert.ok(player.get(Transform)!.position[2] < SHAFT.landing.z - 1);
  assert.equal(player.get(Look)!.yaw, yaw);
  assert.ok(!world.has(Guidance));
});
