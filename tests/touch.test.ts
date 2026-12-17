/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createWorld } from 'koota';
import { createSprintLock, getSprintTarget, getStickInput } from '../src/frontends/touch.ts';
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

await test('steering around the rim keeps full walking speed in either direction', () => {
  const right = getStickInput(60, 4);
  assert.equal(right.forward, 0);
  assert.ok(right.turnRate > 0);
  assert.equal(getStickInput(-60, 0).turnRate, -right.turnRate);
  for (const dx of [-52, -40, 40, 52]) {
    const dy = Math.sqrt(56 ** 2 - dx ** 2);
    assert.equal(getStickInput(dx, -dy).forward, 1);
    assert.equal(getStickInput(dx, dy).forward, -1);
  }
  const slight = getStickInput(56, -9);
  assert.ok(slight.forward > 0 && slight.forward < 1);
  assert.deepEqual(getStickInput(100, -60), { ...right, forward: 1, sprint: false });
  assert.equal(getStickInput(0, -150).sprint, false);
});

await test('walking leaves a dot, approaching reveals the runner and only contact starts the hold', () => {
  const runner = getSprintTarget(120, 600, 390);
  assert.equal(runner.proximity(0, 0), 'far');
  assert.equal(runner.proximity(0, -56), 'far');
  assert.equal(runner.dy, -102);
  assert.equal(runner.proximity(0, -63), 'far');
  assert.equal(runner.proximity(0, -64), 'near');
  assert.equal(runner.proximity(0, -68), 'near');
  assert.equal(runner.proximity(0, -75), 'near');
  assert.equal(runner.proximity(0, -76), 'inside');
  assert.equal(runner.proximity(0, -102), 'inside');
  assert.equal(runner.proximity(-18, -110), 'inside');
  assert.equal(runner.proximity(45, -100), 'far');
  assert.equal(runner.proximity(0, -154), 'far');
});

await test('the runner stays outside the stick and within reach at the screen edges', () => {
  for (const x of [4, 195, 385]) {
    for (const y of [4, 95, 600]) {
      const runner = getSprintTarget(x, y, 390);
      const { dx, dy } = runner;
      assert.ok(x + dx >= 20 && x + dx <= 370 && y + dy >= 20);
      assert.ok(Math.hypot(dx, dy) > 56 + 26);
      assert.equal(runner.proximity(dx, dy), 'inside');
    }
  }
});

await test('a short hold on the runner locks forward sprint until release', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const onLock = t.mock.fn();
  const lock = createSprintLock(onLock);
  assert.equal(lock.update(true), false);
  t.mock.timers.tick(90);
  assert.equal(lock.update(true), false);
  t.mock.timers.tick(60);
  assert.equal(onLock.mock.callCount(), 1);
  assert.equal(getStickInput(0, 0, lock.update(false)).forward, 1);
  const running = getStickInput(-20, 30, lock.update(false));
  assert.equal(running.sprint, true);
  assert.equal(running.forward, 1);
  assert.ok(running.turnRate < 0 && running.turnRate > getStickInput(-56, 0).turnRate);
  assert.equal(lock.update(true), true);
  lock.reset();
  assert.equal(lock.update(false), false);
});

await test('a swipe past the runner or a cancelled hold never starts a sprint', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const onLock = t.mock.fn();
  const lock = createSprintLock(onLock);
  lock.update(true);
  t.mock.timers.tick(60);
  lock.update(false);
  t.mock.timers.tick(300);
  lock.update(true);
  lock.reset();
  t.mock.timers.tick(300);
  assert.equal(onLock.mock.callCount(), 0);
  assert.equal(lock.update(false), false);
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
