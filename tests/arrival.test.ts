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
import { CUT, CUTS, fallAt, lean, sectionAt, START } from '../src/frontends/webgpu/shaft.ts';
import { Guidance, LookInput, MoveInput } from '../src/input/traits.ts';
import { materialId } from '../src/level/catalog.ts';
import { CELL, WALL_THICKNESS, cellAt, createMaze } from '../src/level/maze.ts';
import { DoorCycle, FloorPlan } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { Gait, IsPlayer, Look } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld, startInShaft } from '../src/world.ts';

async function opening(t: TestContext, seed = 47) {
  const world = createWorld(await createPhysics(), 47);
  t.after(() => world.destroy());
  world.get(Idle)!.seed = seed;
  startInShaft(world);
  const player = world.queryFirst(IsPlayer)!;
  const camera = world.queryFirst(IsActive)!;
  let now = 0;
  runSchedule(world, now);
  function at(seconds: number) {
    // A sliver of a step left by rounding would take the speed out of a walk.
    while (now < seconds * 1000 - 0.001) {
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

await test('the slide has a clear way and a clear view down, and nothing shows through the sides', () => {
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
    return lean([x, SHAFT.ceiling + h, z]);
  }

  const start = eye(START);
  const end: vec3.Vec3 = [SHAFT.bank.x, SHAFT.bank.y, SHAFT.bank.z];
  assert.ok(vec3.distance(eye(START - SHAFT.length), end) < 0.001);
  assert.ok(CUTS.length > 8 && CUTS.every((cut) => cut.h < START));
  // The light at the bottom is in plain view from the top.
  assert.equal(reach(start, vec3.subtract(vec3.create(), end, start), true), Infinity);
  const step = 0.5;
  for (let h = START; h > 2; h -= step) {
    const here = eye(h);
    const ahead = vec3.subtract(vec3.create(), eye(h - step), here);
    assert.ok(reach(here, ahead, true) > 1, `the way is blocked below ${h.toFixed(1)} m`);
    const [across, over] = fallAt(h);
    for (let i = 0; i < 48; i++) {
      const [x, z] = sectionAt(h, i);
      assert.ok(Math.hypot(x - across, z - over) > 0.25);
    }
    // To the sides and back up there is only the shaft. The office is out of sight from here.
    for (let i = 0; i < 40; i++) {
      const a = i * 2.39996 + h;
      const y = -0.3 + (0.55 * i) / 40;
      const level = Math.sqrt(1 - y * y);
      const side = lean([
        across + level * Math.cos(a),
        SHAFT.ceiling + h + y,
        over + level * Math.sin(a),
      ]);
      assert.ok(
        reach(here, vec3.subtract(vec3.create(), side, here)) < Infinity,
        `a gap shows from ${h.toFixed(1)} m`
      );
    }
  }
});

await test('it is black until the light appears, and the slide starts with it', async (t) => {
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

await test('the last wall throws the slide out through the torn corner without a camera cut', async (t) => {
  const { world, camera, at } = await opening(t);
  const start = at(DARK);
  // Head first, looking down a slope that drops further than it goes along.
  const ahead = vec3.transformQuat(vec3.create(), [0, 0, -1], camera.get(View)!.rotation);
  const slope = [-Math.sin(SHAFT.lean), -Math.cos(SHAFT.lean), 0] as const;
  assert.ok(vec3.dot(ahead, slope) > 0.98 && ahead[1] < ahead[0]);
  const halfway = at((DARK + BANK_HIT) / 2);
  const x = () => camera.get(View)!.position[0];
  const before = at(BANK_HIT - 0.1);
  const approach = x();
  const bank = at(BANK_HIT);
  const contact = x();
  assert.ok(halfway - bank > 2 * (start - halfway));
  assert.ok(Math.abs(bank - SHAFT.bank.y) < 0.001);
  const deflected = at(BANK_HIT + 0.1);
  assert.ok(contact - x() < (approach - contact) / 2);
  assert.ok(bank - deflected < (before - bank) / 3);
  const lip = at(EXIT - 0.001);
  const office = at(EXIT + 0.001);
  assert.ok(lip > SHAFT.ceiling && office < SHAFT.ceiling && lip - office < 0.02);
  assert.ok(camera.get(View)!.position[2] > 1.5);
  assert.ok(!world.has(Guidance));
});

await test('the actor recovers on the carpet, gets up in their own time and looks back into the hole', async (t) => {
  const { world, player, camera, at } = await opening(t);
  assert.ok(at(IMPACT + 0.15) < 0.25);
  assert.equal(world.get(Dream)!.wake, 0);
  assert.ok(at(IMPACT + 1.6) < 0.25 && world.get(Dream)!.wake === 1);
  // Dazed, they are still down after two seconds, and take their time from there.
  assert.ok(at(IMPACT + 2.3) < 0.25 && !world.has(Guidance));
  assert.ok(at(IMPACT + 5) > 0.5 && world.has(Arrival));
  assert.equal(world.get(DoorCycle)!.remaining, 4.25);
  assert.ok(at(IMPACT + 8) > 1.5 && !world.has(Arrival));
  // They look for what flashed up in the hole.
  let now = IMPACT + 8;
  let gaze: number[] = [];
  while (world.get(Idle)!.walk!.daze!.stage !== 'door') {
    assert.ok(now < 40, 'never turned to the door');
    const { position, rotation } = camera.get(View)!;
    gaze = [...position, ...vec3.transformQuat(vec3.create(), [0, 0, -1], rotation)];
    at((now += 0.05));
  }
  const [x, y, z, dx, dy, dz] = gaze as [number, number, number, number, number, number];
  // Where the gaze meets the papered wall is inside the hole.
  const distance = (wall - z) / dz;
  const height = y + distance * dy;
  assert.ok(distance > 0 && Math.abs(x + distance * dx - SHAFT.center) < CUT.width / 2);
  assert.ok(height > SHAFT.ceiling - 0.6 && height < SHAFT.ceiling + 0.4);
  const { steps } = player.get(Gait)!;
  at(now + 20);
  assert.ok(player.get(Gait)!.steps > steps + 8);
});

await test('left alone, the actor looks round the room, then at the hole, and sees the place outside change', async (t) => {
  for (const seed of [47, 1, 2, 4, 9, 13]) {
    const { world, player, at } = await opening(t, seed);
    const plan = world.get(FloorPlan)!;
    const door = { x: SHAFT.center, z: -2 * CELL };
    const place = () => {
      const [x, , z] = player.get(Transform)!.position;
      return { x, z };
    };
    const walk = () => world.get(Idle)!.walk!;
    let now = IMPACT + 5;
    at(now);
    let here = place();
    let walked = 0;
    let outside = plan.anteroom;
    let seen = 0;
    const stages: string[] = [];
    const looks = new Set<object>();
    while (walk().daze) {
      assert.ok(now < 40, 'never set out');
      const { stage } = walk().daze!;
      if (stages.at(-1) !== stage) stages.push(stage);
      if (stage === 'room') looks.add(walk().focus!);
      at((now += 0.05));
      walked += Math.hypot(place().x - here.x, place().z - here.z);
      here = place();
      const off = Math.atan2(here.x - door.x, here.z - door.z) - player.get(Look)!.yaw;
      if (plan.anteroom !== outside && stage === 'door' && Math.cos(off) > 0.9) seen = now;
      outside = plan.anteroom;
    }
    assert.deepEqual(stages, ['room', 'hole', 'door']);
    assert.equal(looks.size, 2);
    assert.ok(walked > 1.2, `${seed} only walked ${walked.toFixed(1)} m`);
    // They stand and take it in before they leave.
    assert.ok(seen > 0 && now - seen > 1.5 && now - seen < 2.5);
    assert.ok(here.z > door.z + 1);

    // From rest they gather pace all the way out, eyes on the way ahead.
    let speed = 0;
    let quickest = 0;
    let gaze = player.get(Look)!.yaw;
    const from = here;
    while (here.z > door.z + 0.4) {
      assert.ok(now < 45, `${seed} never left`);
      at((now += 0.2));
      const next = place();
      const pace = Math.hypot(next.x - here.x, next.z - here.z) / 0.2;
      assert.ok(Math.abs(pace - speed) < 0.15 && pace > quickest - 0.25);
      assert.ok(next.z < here.z + 0.01);
      const { yaw } = player.get(Look)!;
      assert.ok(Math.abs(yaw - gaze) / 0.2 < 0.7);
      [here, speed, gaze] = [next, pace, yaw];
      quickest = Math.max(quickest, pace);
    }
    assert.ok(quickest > 0.5 && Math.abs(from.x - here.x) < 1);
  }
});

await test('a dazed head comes round slowly in separate turns', async (t) => {
  const { world, player, at } = await opening(t);
  // From the rest on hands and knees, before the head comes up.
  let now = IMPACT + 4;
  at(now);
  let last = player.get(Look)!.yaw;
  let before = 0;
  let turns = 0;
  let quickest = 0;
  let sharpest = 0;
  while (world.get(Idle)!.walk?.daze || now < IMPACT + 5) {
    at((now += 0.05));
    const { yaw } = player.get(Look)!;
    const rate = Math.abs(yaw - last) / 0.05;
    if (rate >= 0.3 && before < 0.3) turns++;
    quickest = Math.max(quickest, rate);
    sharpest = Math.max(sharpest, Math.abs(rate - before) / 0.05);
    before = rate;
    last = yaw;
  }
  assert.ok(turns >= 4 && turns <= 9, `${turns} turns`);
  assert.ok(quickest < 1.2, `${quickest.toFixed(1)} rad/s`);
  assert.ok(sharpest < 4, `${sharpest.toFixed(1)} rad/s²`);
});

await test('getting up takes two movements with a rest between them', async (t) => {
  const { world, at } = await opening(t);
  let now = IMPACT + 1.5;
  let last = at(now);
  let rising = false;
  let movements = 0;
  while (world.has(Arrival)) {
    const height = at((now += 0.2));
    const up = (height - last) / 0.2 > 0.2;
    if (up && !rising) movements++;
    rising = up;
    last = height;
  }
  assert.equal(movements, 2);
  assert.ok(now > IMPACT + 5 && last > 1.5);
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
