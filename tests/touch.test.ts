/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createWorld } from 'koota';
import { getStickInput } from '../src/frontends/touch.ts';
import { LookInput } from '../src/input/traits.ts';
import { LOOK_SENSITIVITY } from '../src/player/config.ts';
import { updateLook } from '../src/player/systems.ts';
import { IsPlayer, Look } from '../src/player/traits.ts';
import { Transform } from '../src/spatial/traits.ts';
import { Time } from '../src/time/traits.ts';

await test('thumb jitter leaves the player still and a longer drag walks faster', () => {
  assert.deepEqual(getStickInput(-3, 3), { forward: 0, turnRate: 0, sprint: false });
  const slow = getStickInput(0, -12);
  const fast = getStickInput(0, -40);
  assert.ok(0 < slow.forward && slow.forward < fast.forward && fast.forward < 1);
  assert.deepEqual(getStickInput(4, -56), { forward: 1, turnRate: 0, sprint: false });
  assert.deepEqual(getStickInput(0, 100), { forward: -1, turnRate: 0, sprint: false });
});

await test('a thumb can turn in place, steer at walking speed or steer while sprinting', () => {
  const right = getStickInput(60, 4);
  assert.equal(right.forward, 0);
  assert.ok(right.turnRate > 0);
  assert.equal(getStickInput(-60, 0).turnRate, -right.turnRate);
  assert.deepEqual(getStickInput(100, -60), { ...right, forward: 1, sprint: false });
  const running = getStickInput(-20, -100);
  assert.equal(running.sprint, true);
  assert.equal(running.forward, 1);
  assert.ok(running.turnRate < 0 && running.turnRate > -right.turnRate);
});

await test('holding the stick turns with elapsed time while mouse travel is used only once', () => {
  const world = createWorld();
  world.add(Time, LookInput);
  const player = world.spawn(IsPlayer, Look, Transform);
  const { turnRate } = getStickInput(40, 0);
  world.set(LookInput, { turnRate });
  world.set(LookInput, { dx: 10, dy: 5 });
  for (const delta of [0.01, 0.04]) {
    world.set(Time, { delta });
    updateLook(world);
  }
  const look = player.get(Look)!;
  assert.ok(Math.abs(look.yaw + 10 * LOOK_SENSITIVITY + turnRate * 0.05) < 1e-9);
  assert.equal(look.pitch, -5 * LOOK_SENSITIVITY);
  world.set(LookInput, { turnRate: 0 });
  updateLook(world);
  assert.deepEqual(player.get(Look), look);
  world.destroy();
});
