/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test, type TestContext } from 'node:test';
import { FIRST_IDLE_DELAY, IDLE_DELAY, Idle } from '../src/actor/traits.ts';
import { directorActions } from '../src/director/actions.ts';
import { Direction } from '../src/director/traits.ts';
import { Activity, Guidance, LookInput, MoveInput } from '../src/input/traits.ts';
import { levelActions } from '../src/level/actions.ts';
import { modelId } from '../src/level/catalog.ts';
import { FIRST_ATTEMPT } from '../src/level/config.ts';
import { BoxCollider } from '../src/physics/traits.ts';
import { playerActions } from '../src/player/actions.ts';
import { CELL, cellKey, Edge } from '../src/level/layout.ts';
import { DoorCycle, FloorPlan, Model, ModelColliders } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { LOOK_SENSITIVITY, SPRINT_SPEED, WALK_SPEED } from '../src/player/config.ts';
import { Gait, IsPlayer, Look } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld } from '../src/world.ts';

async function scene(t: TestContext, seed = 47) {
  const world = createWorld(await createPhysics(), seed);
  world.get(Idle)!.seed = seed;
  t.after(() => world.destroy());
  const player = world.queryFirst(IsPlayer)!;
  let now = 0;
  runSchedule(world, now);
  const step = (ms = 50) => runSchedule(world, (now += ms));
  return { world, player, step };
}

await test('the first look starts two seconds after loading, even with a late first frame', async (t) => {
  const world = createWorld(await createPhysics(), 47);
  t.after(() => world.destroy());
  world.get(Idle)!.lastInput = 1200;
  runSchedule(world, 3199);
  assert.ok(!world.has(Guidance));
  runSchedule(world, 3200);
  assert.ok(world.has(Guidance));
});

await test('the first turn starts slowly and gathers speed ahead of the footsteps', async (t) => {
  const { world, step } = await scene(t, 8);
  const sample = (frames: number) => {
    for (let i = 0; i < frames; i++) step();
    const { yaw, pitch, x, z } = world.get(Guidance)!;
    return { turn: Math.hypot(yaw, pitch) / 0.05, speed: Math.hypot(x, z) };
  };
  const early = sample(FIRST_IDLE_DELAY / 50 + 5);
  const middle = sample(15);
  const ready = sample(30);
  assert.ok(early.turn > 0 && early.turn < 0.2);
  assert.ok(early.speed < 0.02);
  assert.ok(middle.turn > 3 * early.turn && middle.speed > early.speed);
  assert.ok(ready.speed > middle.speed);
  assert.equal(world.get(Idle)!.walk!.warmup, 1);
});

await test('using the controls before the first look skips the entire warm-up', async (t) => {
  const { world, step } = await scene(t);
  world.set(Activity, { changed: true });
  step(500);
  step(6_999);
  assert.ok(!world.has(Guidance));
  step(1);
  assert.equal(world.get(Idle)!.walk!.warmup, 1);
});

await test('a gesture takes the very next frame and restarts the 7-second idle delay', async (t) => {
  const { world, player, step } = await scene(t);
  const wait = () => {
    step(6_999);
    assert.ok(!world.has(Guidance));
    step(1);
    assert.ok(world.has(Guidance));
    assert.deepEqual(world.get(MoveInput), { x: 0, y: 0, sprint: false });
    assert.deepEqual(world.get(LookInput), { dx: 0, dy: 0, turnRate: 0 });
  };
  step(FIRST_IDLE_DELAY);
  assert.ok(world.has(Guidance));
  const firstWalk = world.get(Idle)!.walk!.seed;
  const before = player.get(Look)!;
  world.set(LookInput, { dx: -35, dy: 12 });
  step();
  assert.ok(!world.has(Guidance));
  assert.deepEqual(player.get(Look), {
    yaw: before.yaw + 35 * LOOK_SENSITIVITY,
    pitch: before.pitch - 12 * LOOK_SENSITIVITY,
  });
  wait();
  assert.notEqual(world.get(Idle)!.walk!.seed, firstWalk);
  world.set(MoveInput, { x: 1 });
  step();
  step(IDLE_DELAY + 1);
  assert.ok(!world.has(Guidance));
  world.set(MoveInput, { x: 0 });
  wait();
  world.set(LookInput, { turnRate: 1 });
  step();
  assert.ok(!world.has(Guidance));
  world.set(LookInput, { turnRate: 0 });
  wait();
  // A tap between frames and a thumb resting in the stick's dead zone.
  world.set(Activity, { changed: true });
  step();
  assert.ok(!world.has(Guidance));
  wait();
  world.set(Activity, { changed: true, held: true });
  step();
  step(IDLE_DELAY + 1);
  assert.ok(!world.has(Guidance));
  world.set(Activity, { changed: true, held: false });
  step();
  wait();
});

await test('the director follows power cuts and blends timed and held cues back into the scene', async (t) => {
  const { world, player, step } = await scene(t);
  world.set(Activity, { held: true });
  const { direct } = directorActions(world);
  const read = () => world.get(Direction)!;
  for (let i = 0; i < 60; i++) step();
  const quiet = read().tension;
  for (let i = 0; i < 26; i++) step();
  assert.ok(read().tension > quiet + 0.45);
  direct({ tension: 0, interest: 1, mystery: 1 }, 6);
  for (let i = 0; i < 110; i++) step();
  const cue = read();
  assert.ok(cue.interest > 0.95 && cue.mystery > 0.95 && cue.tension < 0.25);
  for (let i = 0; i < 100; i++) step();
  assert.ok(read().interest < 0.6 && read().mystery < 0.6);
  direct({ tension: 1 });
  for (let i = 0; i < 40; i++) step();
  assert.ok(read().tension > 0.99 && read().interest < 0.6);
  direct();
  for (let i = 0; i < 18; i++) step();
  assert.ok(read().tension < 0.9);
  assert.equal(player.get(Gait)!.steps, 0);
  assert.deepEqual(player.get(Look), { yaw: 0, pitch: 0 });
});

await test('the actor watches a point of interest the more the director wants them to', async (t) => {
  async function watch(interest?: number, behindWall = false) {
    const { world, player, step } = await scene(t);
    world.set(Activity, { changed: true });
    step(0);
    for (let i = 0; i < IDLE_DELAY / 50; i++) step();
    const [x, , z] = player.get(Transform)!.position;
    const angle = player.get(Look)!.yaw + 0.6;
    const reach = behindWall ? 60 : 4;
    const point = { x: x - reach * Math.sin(angle), y: 1, z: z - reach * Math.cos(angle) };
    const { direct } = directorActions(world);
    direct({ tension: 0, point, ...(interest === undefined ? {} : { interest }) });
    let watched = 0,
      walked = 0;
    const run = (seconds: number) => {
      watched = walked = 0;
      for (let i = 0; i < seconds * 20; i++) {
        const [ax, , az] = player.get(Transform)!.position;
        step();
        const [bx, , bz] = player.get(Transform)!.position;
        walked += Math.hypot(bx - ax, bz - az);
        const toward = Math.atan2(bx - point.x, bz - point.z);
        if (Math.cos(player.get(Look)!.yaw - toward) > 0.95) watched += 0.05;
        // They turn to it as they would to anything else.
        assert.ok(Math.abs(world.get(Guidance)!.yaw) <= 2.4 * 0.05);
      }
      return { watched, walked };
    };
    return { ...run(20), after: () => (direct(), run(8)) };
  }
  const passing = await watch(0.2);
  const keen = await watch(0.8);
  const rapt = await watch();
  assert.ok(passing.watched > 1.5 && passing.walked > 8);
  assert.ok(keen.watched > 2 * passing.watched && keen.walked > 1);
  assert.ok(rapt.watched > 19 && rapt.walked < 0.5);
  // Released, they go on their way. What cannot be seen from here does not hold them up.
  assert.ok(rapt.after().walked > 3);
  assert.ok((await watch(1, true)).walked > 8);
});

await test('the actor runs where the way is long and clear, but not when tense or absorbed', async (t) => {
  /** Wanders for two minutes under one direction and measures every run. */
  async function wander(cue: Partial<Direction>) {
    const { world, player, step } = await scene(t, 21);
    world.set(Activity, { changed: true });
    step(0);
    for (let i = 0; i < IDLE_DELAY / 50; i++) step();
    directorActions(world).direct({ fear: 0, ...cue });
    const plan = world.get(FloorPlan)!;
    let runs = 0,
      top = 0,
      doorway = 0,
      last = 0,
      jolt = 0;
    for (let i = 0; i < 120 * 60; i++) {
      const [ax, , az] = player.get(Transform)!.position;
      const { dash } = world.get(Idle)!.walk!;
      step(1000 / 60);
      const [bx, , bz] = player.get(Transform)!.position;
      const speed = Math.hypot(bx - ax, bz - az) * 60;
      if (!dash && world.get(Idle)!.walk!.dash) runs++;
      // The body hops a little up a stair, but nobody runs there.
      if (world.get(Guidance)!.run) {
        top = Math.max(top, speed);
        jolt = Math.max(jolt, Math.abs(speed - last) * 60);
      }
      last = speed;
      const a = [Math.floor(ax / CELL), Math.floor(az / CELL)] as const;
      const b = [Math.floor(bx / CELL), Math.floor(bz / CELL)] as const;
      const { east } = plan.at(Math.min(a[0], b[0]), a[1]);
      const { north } = plan.at(b[0], Math.min(a[1], b[1]));
      if ((a[0] !== b[0] && east === Edge.doorway) || (a[1] !== b[1] && north === Edge.doorway))
        doorway = Math.max(doorway, speed);
    }
    return { runs, top, doorway, jolt };
  }
  const carefree = await wander({ tension: 0, interest: 0, mystery: 0 });
  assert.ok(carefree.runs >= 3);
  assert.ok(carefree.top > 1.7 * WALK_SPEED);
  // They slow down for a doorway, and never start or stop with a jerk.
  assert.ok(carefree.doorway > 0 && carefree.doorway < 1.45 * WALK_SPEED);
  assert.ok(carefree.jolt < 12);
  for (const cue of [{ tension: 0.5 }, { interest: 1 }]) {
    const careful = await wander(cue);
    assert.equal(careful.runs, 0);
    assert.equal(careful.top, 0);
  }
});

await test('something worth seeing brings a run to a stop within a few steps', async (t) => {
  const { world, player, step } = await scene(t, 21);
  const { direct } = directorActions(world);
  world.set(Activity, { changed: true });
  step(0);
  for (let i = 0; i < IDLE_DELAY / 50; i++) step();
  const calm = { tension: 0, interest: 0, mystery: 0, fear: 0 };
  direct(calm);
  for (let i = 0; i < 120 * 20 && world.get(Guidance)!.run < 0.95; i++) step();
  assert.ok(world.get(Guidance)!.run >= 0.95);
  const [x, y, z] = player.get(Transform)!.position;
  const { yaw } = player.get(Look)!;
  direct({
    ...calm,
    interest: 1,
    point: { x: x - 4 * Math.sin(yaw), y: y + 1, z: z - 4 * Math.cos(yaw) },
  });
  let travelled = 0;
  let before = [x, z] as const;
  const speeds = Array.from({ length: 60 }, () => {
    step();
    const [px, , pz] = player.get(Transform)!.position;
    const moved = Math.hypot(px - before[0], pz - before[1]);
    travelled += moved;
    before = [px, pz];
    return moved / 0.05;
  });
  assert.ok(speeds[3]! > WALK_SPEED, 'it takes a moment to slow down');
  assert.ok(travelled > 0.8 && travelled < 3);
  assert.ok(Math.max(...speeds.slice(40)) < 0.05);
});

await test('a passing glance falls short of the subject and returns to the path mid-stride', async (t) => {
  const { world, player, step } = await scene(t, 9);
  const start = player.get(Transform)!.position[2];
  world.set(Activity, { changed: true });
  step(0);
  for (let i = 0; i < IDLE_DELAY / 50; i++) step();
  const walk = world.get(Idle)!.walk!;
  const glance = walk.focus;
  assert.ok(glance?.subject && !glance.stop);
  let turn = 0;
  for (let i = 0; i < 20 && walk.focus === glance; i++) {
    const [x, , z] = player.get(Transform)!.position;
    const toward = Math.atan2(x - glance.point.x, z - glance.point.z);
    const { yaw } = player.get(Look)!;
    assert.ok(yaw < toward - 0.1);
    turn = Math.max(turn, yaw);
    step();
  }
  assert.equal(walk.focus, undefined);
  assert.ok(turn > 0.25);
  assert.ok(start - player.get(Transform)!.position[2] > 0.2);
  for (let i = 0; i < 10; i++) step();
  assert.ok(Math.abs(player.get(Look)!.yaw) < turn / 2);
});

await test('the idle actor studies a visible object, rounds corners and keeps finding rooms', async (t) => {
  const { world, player, step } = await scene(t);
  const plan = world.get(FloorPlan)!;
  const visited = new Set<number>();
  let [x, , z] = player.get(Transform)!.position;
  let watched = 0,
    travel = 0;
  const frame = 50;
  for (let i = 1; i <= (FIRST_IDLE_DELAY + 120_000) / frame; i++) {
    step(frame);
    if (i * frame < FIRST_IDLE_DELAY) continue;
    const [px, , pz] = player.get(Transform)!.position;
    const guide = world.get(Guidance)!;
    const focus = world.get(Idle)!.walk!.focus;
    const { yaw } = player.get(Look)!;
    if (focus?.subject) {
      const toward = Math.atan2(px - focus.point.x, pz - focus.point.z);
      if (Math.cos(yaw - toward) > 0.95) watched += frame;
    }
    // Neither a change of subject nor a corner should snap the camera or skip the walk.
    assert.ok(Math.abs(guide.yaw) <= (2.4 * frame) / 1000 && Math.abs(guide.pitch) <= frame / 1000);
    const moved = Math.hypot(px - x, pz - z);
    assert.ok(Math.hypot(guide.x, guide.z) <= 1);
    // The controller can carry the feet a little further over the lip of a stair.
    assert.ok(moved < (SPRINT_SPEED * frame) / 1000 + 0.05);
    travel += moved;
    x = px;
    z = pz;
    const room = plan.at(Math.floor(x / CELL), Math.floor(z / CELL)).room;
    visited.add(cellKey(room.x, room.z));
  }
  assert.ok(world.get(DoorCycle)!.locked);
  assert.ok(watched > 2000);
  assert.ok(travel > 60 && visited.size >= 5);
  assert.ok(player.get(Gait)!.steps > 70);
});

await test('tension changes the pace of the actor and leaves manual walking alone', async (t) => {
  async function pace(tension: number) {
    const { world, step, player } = await scene(t);
    directorActions(world).direct({ tension, interest: 0, mystery: 0 });
    world.set(Activity, { changed: true });
    step(0);
    for (let i = 0; i < IDLE_DELAY / 50; i++) step();
    const { x, z } = world.get(Guidance)!;
    world.set(MoveInput, { y: 1 });
    for (let i = 0; i < 30; i++) step();
    const before = player.get(Transform)!.position;
    step();
    const after = player.get(Transform)!.position;
    const speed = Math.hypot(after[0] - before[0], after[2] - before[2]) / 0.05;
    assert.ok(Math.abs(speed - WALK_SPEED) < 0.001);
    return Math.hypot(x, z);
  }
  const calm = await pace(0);
  const tense = await pace(1);
  assert.ok(tense > 0 && tense < 0.75 * calm);
});

await test('a brief scare interrupts a look, sustained fear can lead to a run, and input takes over', async (t) => {
  const { world, player, step } = await scene(t, 8);
  const { direct } = directorActions(world);
  world.set(Activity, { changed: true });
  step(0);
  for (let i = 0; i < IDLE_DELAY / 50; i++) step();
  assert.ok(world.get(Idle)!.walk?.focus);
  direct({ fear: 1 }, 0.35);
  for (let i = 0; i < 6; i++) step();
  assert.equal(world.get(Idle)!.walk?.focus, undefined);
  for (let i = 0; i < 60; i++) {
    step();
    assert.equal(world.get(Guidance)!.run, 0);
  }
  direct({ fear: 1 }, 12);
  let sprinted = false;
  for (let i = 0; i < 240; i++) {
    const [x, , z] = player.get(Transform)!.position;
    step();
    const [px, , pz] = player.get(Transform)!.position;
    if (Math.hypot(px - x, pz - z) / 0.05 > 1.5 * WALK_SPEED) {
      sprinted = true;
      break;
    }
  }
  assert.ok(sprinted);
  world.set(LookInput, { dx: 1 });
  step();
  assert.ok(!world.has(Guidance));
  assert.equal(world.get(Idle)!.walk, undefined);
});

await test('the actor steps through the doorway before studying a remembered object', async (t) => {
  const { world, player, step } = await scene(t);
  const start = FIRST_ATTEMPT * CELL - CELL / 2;
  levelActions(world).loadAround(CELL / 2, start, 1);
  playerActions(world).teleport([CELL / 2, 0, start], Math.PI);
  const plan = world.get(FloorPlan)!;
  const roomAt = (x: number, z: number) => plan.at(Math.floor(x / CELL), Math.floor(z / CELL)).room;
  for (let i = 0; i < 400; i++) {
    step();
    const focus = world.get(Idle)!.walk?.focus;
    if (!focus?.subject) continue;
    const [x, , z] = player.get(Transform)!.position;
    const room = roomAt(x, z);
    assert.equal(room.kind, 'memory');
    assert.equal(roomAt(focus.point.x, focus.point.z), room);
    assert.ok(z > room.z * CELL + 0.6);
    if (!focus.stop) continue;
    assert.equal(roomAt(focus.stop.x, focus.stop.z), room);
    world.spawn(
      Transform({ position: [(x + focus.point.x) / 2, 1.5, (z + focus.point.z) / 2] }),
      BoxCollider({ halfExtents: [0.5, 1.5, 0.5] })
    );
    step();
    assert.equal(world.get(Idle)!.walk?.focus, undefined);
    return;
  }
  assert.fail('never stopped to inspect the room');
});

await test('the nearest hit must belong to the subject even in the last half metre', async (t) => {
  const { world, step } = await scene(t);
  const shelf = world.spawn(
    Transform({ position: [1.2, 1, -1] }),
    BoxCollider({ halfExtents: [0.5, 1, 0.25] })
  );
  const entity = world.spawn(
    Model({ id: modelId('shelves') }),
    Transform({ position: [1.2, 0, -1] }),
    ModelColliders([shelf])
  );
  for (let i = 0; i < FIRST_IDLE_DELAY / 50; i++) step();
  const walk = world.get(Idle)!.walk!;
  const focus = {
    subject: { entity, priority: 1, height: 1.15 },
    point: { x: 1.2, y: 1.15, z: -1 },
    duration: 4,
    age: 0,
    side: 1,
  };
  walk.focus = focus;
  step();
  assert.equal(walk.focus, focus);
  world.spawn(Transform({ position: [1.2, 1, -0.61] }), BoxCollider({ halfExtents: [0.5, 1, 0.04] }));
  step();
  assert.equal(walk.focus, undefined);
});
