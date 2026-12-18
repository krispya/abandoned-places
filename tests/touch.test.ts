/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test, type TestContext } from 'node:test';
import { createWorld } from 'koota';
import {
  attachTouch,
  createSprintLock,
  getSprintTarget,
  getStickInput,
} from '../src/frontends/touch.ts';
import { LookInput, MoveInput } from '../src/input/traits.ts';
import { LOOK_SENSITIVITY } from '../src/player/config.ts';
import { updateLook } from '../src/player/systems.ts';
import { IsPlayer, Look } from '../src/player/traits.ts';
import { Transform } from '../src/spatial/traits.ts';
import { Time } from '../src/time/traits.ts';

await test('thumb jitter leaves the player still and a longer drag walks faster', () => {
  for (const mode of ['steer', 'strafe'] as const) {
    assert.deepEqual(getStickInput(-3, 3, mode), { x: 0, y: 0, turnRate: 0 });
    const slow = getStickInput(0, -12, mode);
    const fast = getStickInput(0, -40, mode);
    assert.ok(0 < slow.y && slow.y < fast.y && fast.y < 1);
    assert.deepEqual(getStickInput(4, -56, mode), { x: 0, y: 1, turnRate: 0 });
    assert.deepEqual(getStickInput(0, 100, mode), { x: 0, y: -1, turnRate: 0 });
  }
});

await test('one thumb turns in place or steers at full walking speed around the rim', () => {
  const right = getStickInput(60, 4, 'steer');
  assert.deepEqual(right, { x: 0, y: 0, turnRate: Math.PI * 0.6 });
  assert.equal(getStickInput(-60, 0, 'steer').turnRate, -right.turnRate);
  const slight = getStickInput(56, -9, 'steer');
  assert.ok(slight.y > 0 && slight.y < 1);
  for (const dx of [-52, -40, 40, 52]) {
    const dy = Math.sqrt(56 ** 2 - dx ** 2);
    const { x, y, turnRate } = getStickInput(dx, -dy, 'steer');
    assert.ok(x === 0 && y === 1 && turnRate * dx > 0);
    assert.deepEqual(getStickInput(dx, dy, 'steer'), { x, y: -1, turnRate });
  }
});

await test('with a second thumb down the stick strafes at full speed around the rim', () => {
  assert.deepEqual(getStickInput(60, 4, 'strafe'), { x: 1, y: 0, turnRate: 0 });
  assert.deepEqual(getStickInput(-60, 0, 'strafe'), { x: -1, y: 0, turnRate: 0 });
  for (const dx of [-52, -40, 40, 52]) {
    const dy = Math.sqrt(56 ** 2 - dx ** 2);
    const { x, y } = getStickInput(dx, -dy, 'strafe');
    assert.ok(Math.abs(Math.hypot(x, y) - 1) < 1e-9);
    assert.ok(x * dx > 0 && y > 0);
    assert.deepEqual(getStickInput(dx, dy, 'strafe'), { x, y: -y, turnRate: 0 });
  }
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
  assert.equal(getStickInput(0, 0, 'steer', lock.update(false)).y, 1);
  const running = getStickInput(-20, 30, 'strafe', lock.update(false));
  assert.equal(running.y, 1);
  assert.ok(running.x < 0 && running.x > -1);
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

function touchScene(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const world = createWorld();
  world.add(MoveInput, LookInput, Time);
  const player = world.spawn(IsPlayer, Look, Transform);
  const controller = new AbortController();
  const canvas = Object.assign(new EventTarget(), { after() {} });
  const page = Object.assign(new EventTarget(), { innerWidth: 390 });
  const doc = Object.assign(new EventTarget(), {
    createElement: () => ({
      style: {},
      classList: { toggle() {}, add() {} },
      setAttribute() {},
      append() {},
      remove() {},
    }),
  });
  Object.assign(globalThis, { window: page, document: doc });
  t.after(() => {
    controller.abort();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
    world.destroy();
  });
  attachTouch(world, canvas as HTMLElement, controller.signal);

  function touch(type: string, pointerId: number, clientX = 0, clientY = 0) {
    const target = type === 'pointerdown' ? canvas : page;
    target.dispatchEvent(
      Object.assign(new Event(type), { pointerType: 'touch', pointerId, clientX, clientY })
    );
  }
  return { world, player, touch, page };
}

await test('a second thumb switches a held turn to strafe and releasing it resumes steering', (t) => {
  const { world, player, touch } = touchScene(t);
  touch('pointerdown', 1, 300, 600);
  touch('pointermove', 1, 244, 600);
  const rate = world.get(LookInput)!.turnRate;
  assert.ok(rate < 0);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 0, sprint: false });
  world.set(Time, { delta: 0.02 });
  updateLook(world);
  updateLook(world);
  assert.equal(player.get(Look)!.yaw, -rate * 0.04);
  touch('pointerdown', 2, 100, 400);
  assert.deepEqual(world.get(MoveInput), { x: -1, y: 0, sprint: false });
  assert.deepEqual(world.get(LookInput), { dx: 0, dy: 0, turnRate: 0 });
  updateLook(world);
  assert.equal(player.get(Look)!.yaw, -rate * 0.04);
  touch('pointerup', 2);
  assert.equal(world.get(LookInput)!.turnRate, rate);
  assert.equal(world.get(MoveInput)!.x, 0);
  touch('pointerdown', 3, 100, 400);
  touch('pointercancel', 3);
  assert.equal(world.get(LookInput)!.turnRate, rate);
  touch('pointerup', 1);
  assert.equal(world.get(LookInput)!.turnRate, 0);
});

await test('the first thumb keeps sprint through repeated swipes and steering changes', (t) => {
  const { world, player, touch, page } = touchScene(t);
  touch('pointerdown', 1, 300, 600);
  touch('pointermove', 1, 300, 498);
  t.mock.timers.tick(90);
  touch('pointerdown', 2, 100, 400);
  touch('pointermove', 2, 110, 390);
  touch('pointermove', 1, 308, 498);
  touch('pointermove', 2, 130, 395);
  const { dx, dy } = world.get(LookInput)!;
  assert.ok(dx > 0 && dy === -dx / 6);
  updateLook(world);
  const look = player.get(Look)!;
  assert.equal(look.yaw, -dx * LOOK_SENSITIVITY);
  assert.equal(look.pitch, -dy * LOOK_SENSITIVITY);
  updateLook(world);
  assert.deepEqual(player.get(Look), look);

  t.mock.timers.tick(60);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 1, sprint: true });
  touch('pointermove', 1, 356, 600);
  assert.deepEqual(world.get(MoveInput), { x: 1, y: 1, sprint: true });
  touch('pointerup', 2);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 1, sprint: true });
  assert.ok(world.get(LookInput)!.turnRate > 0);
  touch('pointerdown', 3, 250, 450);
  assert.deepEqual(world.get(MoveInput), { x: 1, y: 1, sprint: true });
  assert.deepEqual(world.get(LookInput), { dx: 0, dy: 0, turnRate: 0 });
  touch('pointerup', 1);
  touch('pointermove', 3, 230, 450);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 0, sprint: false });
  assert.ok(world.get(LookInput)!.dx < 0);
  touch('pointerdown', 4, 80, 600);
  touch('pointermove', 4, 80, 544);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 1, sprint: false });
  page.dispatchEvent(new Event('blur'));
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 0, sprint: false });
  assert.deepEqual(world.get(LookInput), { dx: 0, dy: 0, turnRate: 0 });
});
