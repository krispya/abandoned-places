/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test, type TestContext } from 'node:test';
import { vec3 } from 'math';
import { Idle } from '../src/actor/traits.ts';
import { BANK_HIT, DARK, EXIT, IMPACT, SHAFT } from '../src/arrival/config.ts';
import { Arrival } from '../src/arrival/traits.ts';
import { IsActive, View } from '../src/camera/traits.ts';
import { Dream } from '../src/dream/traits.ts';
import { buildChunkMesh } from '../src/frontends/webgpu/geometry.ts';
import { VERTEX_FLOATS } from '../src/frontends/webgpu/gpu.ts';
import { CUTS, fallAt, sectionAt } from '../src/frontends/webgpu/shaft.ts';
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

/** The corners of every triangle that lines the shaft, three to a face. */
function shaftFaces() {
  const layout = createMaze(47);
  const plan = { cells: [cellAt(layout, 0, 0)], ambient: new Float32Array(4) };
  const { vertices, indices, batches } = buildChunkMesh(0, 0, plan, () => 1, layout);
  const lining = batches.find((b) => b.material === materialId('shaft'))!;
  const points = Array.from(
    indices.subarray(lining.firstIndex, lining.firstIndex + lining.indexCount),
    (i) => vertices.slice(i * VERTEX_FLOATS, i * VERTEX_FLOATS + 3)
  );
  return { points, batches };
}

await test('the chute cuts both office surfaces and has no metal casing', () => {
  const { points, batches } = shaftFaces();
  assert.ok(points.some((p) => Math.abs(p[2]! - wall) < 0.001 && p[1]! < SHAFT.ceiling - 0.5));
  assert.ok(points.some((p) => Math.abs(p[1]! - SHAFT.ceiling) < 0.001 && p[2]! < wall - 0.5));
  assert.ok(!batches.some((b) => b.material === materialId('metal')));
});

await test('the fall has a clear way and a clear view down, and nothing shows through the sides', () => {
  const { points } = shaftFaces();
  assert.ok(points.every((p) => p.every(Number.isFinite)));
  const edge1 = vec3.create();
  const edge2 = vec3.create();
  const normal = vec3.create();
  const offset = vec3.create();
  const swept = vec3.create();
  /** How far along a line the nearest face is. Faces are drawn from the front only. */
  function reach(from: vec3.Vec3, along: vec3.Vec3, back = false) {
    let nearest = Infinity;
    for (let i = 0; i < points.length; i += 3) {
      const [a, b, c] = [points[i]!, points[i + 1]!, points[i + 2]!];
      vec3.set(edge1, b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
      vec3.set(edge2, c[0]! - a[0]!, c[1]! - a[1]!, c[2]! - a[2]!);
      vec3.cross(normal, edge1, edge2);
      const facing = -vec3.dot(along, normal);
      if (back ? Math.abs(facing) < 1e-9 : facing < 1e-9) continue;
      vec3.set(offset, from[0] - a[0]!, from[1] - a[1]!, from[2] - a[2]!);
      const distance = vec3.dot(offset, normal) / facing;
      if (distance <= 0 || distance >= nearest) continue;
      vec3.cross(swept, offset, along);
      const u = vec3.dot(edge2, swept) / facing;
      const v = -vec3.dot(edge1, swept) / facing;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) nearest = distance;
    }
    return nearest;
  }
  function eye(h: number): vec3.Vec3 {
    const [x, z] = fallAt(h);
    return [x, SHAFT.ceiling + h, z];
  }

  const top = SHAFT.height + SHAFT.bank.y - SHAFT.ceiling;
  const start = eye(top);
  assert.ok(CUTS.length > 8 && CUTS.every((cut) => cut.h < top));
  for (const floor of [1, 1.2, 1.3])
    assert.equal(reach(start, [floor - start[0], -start[1], 1.7 - start[2]], true), Infinity);
  const step = 0.5;
  for (let h = top; h > 2; h -= step) {
    const here = eye(h);
    const next = eye(h - step);
    assert.ok(
      reach(here, [next[0] - here[0], -step, next[2] - here[2]], true) > 1,
      `the way is blocked below ${h.toFixed(1)} m`
    );
    for (let i = 0; i < 48; i++) {
      const [x, z] = sectionAt(h, i);
      assert.ok(Math.hypot(x - here[0], z - here[2]) > 0.25);
    }
    // Sideways and up there is only the shaft. The office is out of sight from here.
    for (let i = 0; i < 40; i++) {
      const a = i * 2.39996 + h;
      const y = -0.3 + (0.55 * i) / 40;
      const level = Math.sqrt(1 - y * y);
      assert.ok(
        reach(here, [level * Math.cos(a), y, level * Math.sin(a)]) < Infinity,
        `a gap shows from ${h.toFixed(1)} m`
      );
    }
  }
});

await test('it is black until the light appears, and the fall starts with it', async (t) => {
  const { world, at } = await opening(t);
  const wake = () => world.get(Dream)!.wake;
  const start = at(0);
  assert.equal(wake(), 0);
  assert.ok(Math.abs(at(DARK) - start) < 1e-9);
  assert.ok(wake() < 1e-9);
  assert.ok(at(DARK + 0.2) < start && wake() > 0.1 && wake() < 0.5);
  at(DARK + 0.9);
  assert.equal(wake(), 1);
});

await test('the bank deflects the fall through the torn corner without a camera cut', async (t) => {
  const { world, camera, at } = await opening(t);
  const start = at(DARK);
  const down = vec3.transformQuat(vec3.create(), [0, 0, -1], camera.get(View)!.rotation);
  assert.ok(down[1] < -0.98);
  const halfway = at((DARK + BANK_HIT) / 2);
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
  assert.ok(at(IMPACT + 1.6) < 0.25 && world.get(Dream)!.wake === 1);
  assert.ok(at(IMPACT + 3.15) > 0.5);
  assert.equal(world.get(DoorCycle)!.remaining, 4.25);
  assert.ok(!world.has(Guidance));
  assert.ok(at(IMPACT + 5) > 1.5 && !world.has(Arrival));
  at(IMPACT + 8.6);
  const view = camera.get(View)!;
  const back = vec3.transformQuat(vec3.create(), [0, 0, -1], view.rotation);
  const [x, y, z] = view.position;
  const distance = (SHAFT.ceiling - y) / back[1];
  assert.ok(distance > 0 && Math.abs(x + distance * back[0] - SHAFT.center) < 0.55);
  assert.ok(Math.abs(z + distance * back[2] - wall) < 0.58);
  assert.equal(player.get(Gait)!.steps, 0);
  at(IMPACT + 21);
  assert.ok(player.get(Gait)!.steps > 0);
});

await test('left alone, the actor looks slowly round the first room and gathers pace on the way out', async (t) => {
  const { world, player, at } = await opening(t);
  world.get(Idle)!.seed = 47;
  const place = () => {
    const [x, , z] = player.get(Transform)!.position;
    return { x, z };
  };
  let now = IMPACT + 5.2;
  at(now);
  const start = place();
  const looks = new Set<object>();
  let quickest = 0;
  let last = player.get(Look)!.yaw;
  while (world.get(Idle)!.walk!.settled === 0) {
    assert.ok(now < 30, 'never set out');
    at((now += 0.25));
    const focus = world.get(Idle)!.walk!.focus;
    if (focus?.subject) looks.add(focus);
    const { yaw } = player.get(Look)!;
    quickest = Math.max(quickest, Math.abs(yaw - last) / 0.25);
    last = yaw;
  }
  assert.equal(looks.size, 3);
  assert.ok(now > 18 && quickest < 1.35);
  const { x, z } = place();
  assert.ok(Math.hypot(x - start.x, z - start.z) < 1.5);

  // The first steps are half as quick as those out of the door.
  function pace() {
    const from = place();
    at((now += 1));
    const to = place();
    return Math.hypot(to.x - from.x, to.z - from.z);
  }
  const first = pace();
  while (world.get(Idle)!.walk!.settled < 1) {
    assert.ok(now < 60, 'never settled');
    at((now += 0.25));
  }
  let best = 0;
  for (let i = 0; i < 6; i++) best = Math.max(best, pace());
  assert.ok(first > 0.05 && best > 2 * first);
});

await test('the player can look from the floor and stand early without walking mid-fall', async (t) => {
  const { world, player, at } = await opening(t);
  world.set(MoveInput, { y: 1 });
  at(IMPACT + 0.8);
  assert.equal(player.get(Gait)!.steps, 0);
  world.set(LookInput, { dx: 250 });
  at(IMPACT + 1.05);
  const yaw = player.get(Look)!.yaw;
  assert.ok(yaw < -0.4);
  assert.ok(at(IMPACT + 2.2) > 1.5 && !world.has(Arrival));
  at(IMPACT + 3.3);
  assert.ok(player.get(Transform)!.position[2] < SHAFT.landing.z - 1);
  assert.equal(player.get(Look)!.yaw, yaw);
  assert.ok(!world.has(Guidance));
});
