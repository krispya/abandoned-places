/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test, type TestContext } from 'node:test';
import { createWorld } from 'koota';
import { attachControls } from '../src/frontends/controls.ts';
import { createSprintLock, getSprintTarget, getStickInput } from '../src/frontends/touch.ts';
import { Activity, LookInput, MoveInput } from '../src/input/traits.ts';
import { LOOK_SENSITIVITY } from '../src/player/config.ts';
import { updateLook } from '../src/player/systems.ts';
import { IsPlayer, Look } from '../src/player/traits.ts';
import { Transform } from '../src/spatial/traits.ts';
import { Time } from '../src/time/traits.ts';

await test('thumb jitter leaves the player still and a longer drag walks faster', () => {
  assert.deepEqual(getStickInput(-3, 3), { forward: 0, turnRate: 0 });
  const slow = getStickInput(0, -12);
  const fast = getStickInput(0, -40);
  assert.ok(0 < slow.forward && slow.forward < fast.forward && fast.forward < 1);
  assert.deepEqual(getStickInput(4, -56), { forward: 1, turnRate: 0 });
  assert.deepEqual(getStickInput(0, 100), { forward: -1, turnRate: 0 });
});

await test('one thumb turns in place or steers at full walking speed around the rim', () => {
  const right = getStickInput(60, 4);
  assert.deepEqual(right, { forward: 0, turnRate: Math.PI * 0.6 });
  assert.equal(getStickInput(-60, 0).turnRate, -right.turnRate);
  const slight = getStickInput(56, -9);
  assert.ok(slight.forward > 0 && slight.forward < 1);
  for (const dx of [-52, -40, 40, 52]) {
    const dy = Math.sqrt(56 ** 2 - dx ** 2);
    const { forward, turnRate } = getStickInput(dx, -dy);
    assert.ok(forward === 1 && turnRate * dx > 0);
    assert.deepEqual(getStickInput(dx, dy), { forward: -1, turnRate });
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
  assert.equal(getStickInput(0, 0, lock.update(false)).forward, 1);
  const running = getStickInput(-20, 30, lock.update(false));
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

function touchScene(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const world = createWorld();
  world.add(MoveInput, LookInput, Activity, Time);
  const player = world.spawn(IsPlayer, Look, Transform);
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
  const detach = attachControls(world, canvas as HTMLElement);
  t.after(() => {
    detach();
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
    world.destroy();
  });

  function touch(type: string, pointerId: number, clientX = 0, clientY = 0) {
    const target = type === 'pointerdown' ? canvas : page;
    target.dispatchEvent(
      Object.assign(new Event(type), { pointerType: 'touch', pointerId, clientX, clientY })
    );
  }
  return { world, player, touch, page };
}

await test('a tap registers between frames and either resting thumb keeps control', (t) => {
  const { world, touch } = touchScene(t);
  touch('pointerdown', 1);
  touch('pointerup', 1);
  assert.deepEqual(world.get(Activity), { changed: true, held: false });
  world.set(Activity, { changed: false });
  touch('pointerdown', 2);
  touch('pointerdown', 3);
  touch('pointerup', 2);
  assert.deepEqual(world.get(Activity), { changed: true, held: true });
  touch('pointercancel', 3);
  assert.equal(world.get(Activity)!.held, false);
});

await test('a second thumb can add to or counter a held turn without changing the walk', (t) => {
  const { world, player, touch } = touchScene(t);
  touch('pointerdown', 1, 300, 600);
  touch('pointermove', 1, 340, 560);
  const rate = world.get(LookInput)!.turnRate;
  assert.ok(rate > 0);
  const delta = 0.02;
  world.set(Time, { delta });
  touch('pointerdown', 2, 100, 400);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 1, sprint: false });
  assert.deepEqual(world.get(LookInput), { dx: 0, dy: 0, turnRate: rate });
  updateLook(world);
  assert.equal(player.get(Look)!.yaw, -rate * delta);

  for (const x of [130, 80]) {
    const before = player.get(Look)!.yaw;
    touch('pointermove', 2, x, 400);
    const { dx } = world.get(LookInput)!;
    touch('pointermove', 1, 340, 555);
    updateLook(world);
    const change = player.get(Look)!.yaw - before;
    assert.ok(Math.abs(change + dx * LOOK_SENSITIVITY + rate * delta) < 1e-9);
    assert.ok(x === 130 ? change < -rate * delta : change > 0);
    assert.deepEqual(world.get(MoveInput), { x: 0, y: 1, sprint: false });
    assert.deepEqual(world.get(LookInput), { dx: 0, dy: 0, turnRate: rate });
  }
  const before = player.get(Look)!.yaw;
  touch('pointerup', 2);
  updateLook(world);
  assert.equal(player.get(Look)!.yaw, before - rate * delta);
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
  const rate = world.get(LookInput)!.turnRate;
  assert.ok(rate > 0);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 1, sprint: true });
  touch('pointerup', 2);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 1, sprint: true });
  assert.equal(world.get(LookInput)!.turnRate, rate);
  touch('pointerdown', 3, 250, 450);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 1, sprint: true });
  assert.deepEqual(world.get(LookInput), { dx: 0, dy: 0, turnRate: rate });
  touch('pointerup', 1);
  touch('pointermove', 3, 230, 450);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 0, sprint: false });
  assert.equal(world.get(LookInput)!.turnRate, 0);
  assert.ok(world.get(LookInput)!.dx < 0);
  touch('pointerdown', 4, 80, 600);
  touch('pointermove', 4, 80, 544);
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 1, sprint: false });
  page.dispatchEvent(new Event('blur'));
  assert.deepEqual(world.get(MoveInput), { x: 0, y: 0, sprint: false });
  assert.deepEqual(world.get(LookInput), { dx: 0, dy: 0, turnRate: 0 });
});
