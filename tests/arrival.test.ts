/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test, type TestContext } from 'node:test';
import { vec3 } from 'math';
import { EXIT, IMPACT, SHAFT } from '../src/arrival/config.ts';
import { Arrival } from '../src/arrival/traits.ts';
import { IsActive, View } from '../src/camera/traits.ts';
import { Dream } from '../src/dream/traits.ts';
import { Guidance, LookInput, MoveInput } from '../src/input/traits.ts';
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
  function at(seconds: number) {
    while (now <= seconds * 1000) {
      runSchedule(world, now);
      now += 25;
    }
    return camera.get(View)!.position[1];
  }
  return { world, player, camera, at };
}

await test('the fall accelerates into the light, hits the carpet and gives way to a look back', async (t) => {
  const { world, player, camera, at } = await opening(t);
  const start = at(0);
  const down = vec3.transformQuat(vec3.create(), [0, 0, -1], camera.get(View)!.rotation);
  assert.ok(down[1] < -0.98 && world.get(Dream)!.wake === 1);
  const halfway = at(1);
  const lip = at(EXIT - 0.025);
  assert.ok(lip > SHAFT.bottom && halfway - lip > 2 * (start - halfway));
  runSchedule(world, EXIT * 1000 - 0.001);
  const last = camera.get(View)!;
  assert.ok(last.position[1] - last.near > SHAFT.bottom);
  const office = at(EXIT + 0.025);
  assert.ok(office > SHAFT.sill && office < SHAFT.lintel);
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
  assert.ok(back[2] > 0.9 && back[1] > 0.1);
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
  assert.ok(player.get(Transform)!.position[2] < SHAFT.landing - 1);
  assert.equal(player.get(Look)!.yaw, yaw);
  assert.ok(!world.has(Guidance));
});
