/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Idle } from '../src/actor/traits.ts';
import { Activity, MoveInput } from '../src/input/traits.ts';
import { levelActions } from '../src/level/actions.ts';
import {
  ARRIVAL,
  ARRIVAL_YAW,
  CHAIR,
  CLOCK,
  DESK,
  ENTRY,
  WINDOW,
  DOOR,
  thresholdPosition,
  fromHome,
  inHome,
  LANDING,
  OFFICE_BACK,
  doorAhead,
  REST,
  SWING,
  CHILD_SCALE,
  YELLOW,
} from '../src/level/bedroom.ts';
import type { Vector } from '../src/level/catalog.ts';
import { attemptRow, CELL, LAST, REPEAT } from '../src/level/config.ts';
import { cellAt, createMaze, Edge } from '../src/level/maze.ts';
import {
  Bedroom,
  BedroomDoor,
  Outage,
  Chunk,
  DoorStop,
  FloorPlan,
  Revelation,
} from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { playerActions } from '../src/player/actions.ts';
import { Head, IsPlayer, Stature, Look, Velocity } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld, startInBedroom } from '../src/world.ts';

const first = attemptRow(LAST);
const mid = CELL / 2;
void test('the last room repeats in all directions, with a single fixed way out', () => {
  for (const [dx, dz] of [
    [0, 5],
    [0, -5],
    [5, 2],
    [-5, -2],
    [6, 6],
    [-6, -6],
  ] as const) {
    const plan = createMaze(47);
    const start = plan.at(0, first).room;
    plan.repeat(start);
    assert.equal(doorAhead(start, start, mid, (first + 1.5) * CELL), undefined);
    for (const [x, z] of [
      [0, 0],
      [0, -20],
      [24, 0],
      [-32, 52],
      [60, -80],
    ] as const) {
      const row = z + first;
      const room = plan.at(x, row).room;
      assert.equal(room.kind, 'memory');
      assert.equal(room.attempt, LAST);
      assert.deepEqual(cellAt(plan, x, row + 1).props, cellAt(plan, 0, first + 1).props);
      assert.deepEqual(cellAt(plan, x, row + 2).props, cellAt(plan, 0, first + 2).props);
    }
    const row = first + 1 + dz;
    const door = doorAhead(start, plan.at(dx, row).room, (dx + 0.5) * CELL, (row + 0.5) * CELL);
    assert.ok(door);
    assert.equal(plan.at(door.col, door.row).north, Edge.doorway);
    plan.lightDoor(door);
    plan.lightDoor({ ...door, col: door.col + REPEAT });
    const lit = [];
    for (let z = first - 12; z <= first + 12; z++)
      for (let x = -16; x <= 16; x++) {
        if (cellAt(plan, x, z).blueDoor) lit.push({ col: x, row: z });
      }
    assert.deepEqual(lit, [door]);
    const { room: bedroom, direction, pose } = plan.entrance!;
    const centre = thresholdPosition(door);
    const [x, , z] = fromHome(pose, [ENTRY.x, 0, ENTRY.z]);
    assert.ok(Math.hypot(x - centre.x, z - centre.z) < 1e-6);
    const [face, , front] = fromHome(pose, [DOOR.x, 0, DOOR.z]);
    assert.ok(Math.abs(face - x) < 1e-6 && (front - z) * direction > 4);
    assert.equal(plan.at(door.col, door.row).north, Edge.doorway);
    assert.equal(plan.at(door.col, door.row + direction * bedroom.length).north, Edge.wall);
    assert.equal(cellAt(plan, door.col, bedroom.z + 1).floor, null);
    assert.deepEqual(cellAt(plan, door.col, bedroom.z + 1).props, []);
  }
});

void test('the childhood room echoes the view from the starting office', () => {
  const office = createMaze(47);
  // Compare angles from the two starting spots, since the rooms and eyes differ in size.
  const angle = ([x, , z]: Vector) => ARRIVAL_YAW - Math.atan2(ARRIVAL[0] - x, ARRIVAL[2] - z);
  const clock = cellAt(office, 1, -2).props.find((p) => p.name === 'wallClock')!;
  const workstation = cellAt(office, -1, -2).props;
  const desk = workstation.find((p) => p.name === 'desk')!;
  const chair = workstation.find((p) => p.name === 'chair')!;
  const window = cellAt(office, -1, -1);
  assert.equal(window.detail, 'window');
  assert.ok(Math.abs(angle([DOOR.x, 0, DOOR.z])) < 0.01);
  assert.ok(Math.abs(angle(CHAIR) - Math.atan2(-CELL + chair.x, 2 * CELL - chair.z)) < 0.06);
  assert.ok(Math.abs(angle(DESK) - Math.atan2(-CELL + desk.x, 2 * CELL - desk.z)) < 0.06);
  assert.ok(Math.abs(angle(CLOCK) - Math.atan2(CELL + clock.x, 2 * CELL - clock.z)) < 0.06);
  assert.ok(Math.abs(angle(WINDOW) - Math.atan2(-1.5 * CELL, CELL)) < 0.06);
});

async function visit(seed = 47) {
  const world = createWorld(await createPhysics(), seed);
  world.get(Idle)!.seed = seed;
  const player = world.queryFirst(IsPlayer)!;
  const plan = world.get(FloorPlan)!;
  const { teleport } = playerActions(world);
  const z = first * CELL - mid;
  levelActions(world).loadAround(mid, z, 1);
  teleport([mid, 0, z], Math.PI);
  let now = 0;
  function tick(seconds: number) {
    for (let i = 0; i < Math.round(seconds * 20); i++) runSchedule(world, (now += 50));
  }
  function local() {
    const [x, , z] = player.get(Transform)!.position;
    return inHome(world.queryFirst(Bedroom)!.get(Bedroom)!, x, z);
  }
  return { world, player, plan, teleport, tick, local };
}

void test('walk into the visible blue bedroom and wait for the door to open', async () => {
  const { world, player, plan, teleport, tick, local } = await visit();
  try {
    world.set(Activity, { held: true });
    teleport([mid, 0, first * CELL + 1], Math.PI);
    tick(0.2);
    assert.ok(plan.finalRoom);
    world.set(MoveInput, { y: -1 });
    tick(1.5);
    assert.ok(player.get(Transform)!.position[2] < first * CELL);
    assert.equal(plan.bedroom, false);
    world.set(MoveInput, { y: 0 });
    teleport([mid + 0.96, 0, (first + 6.25) * CELL], Math.PI);
    tick(0.25);
    assert.deepEqual(plan.blueDoor, { col: 0, row: first + 7 });
    const bedroom = world.queryFirst(Bedroom)!;
    assert.ok(bedroom);
    const pose = bedroom.get(Bedroom)!;
    const threshold = (first + 8) * CELL;
    world.set(MoveInput, { y: 1 });
    teleport([mid + REPEAT * CELL, 0, threshold - 0.35], Math.PI);
    tick(0.55);
    assert.ok(player.get(Transform)!.position[2] > threshold);
    assert.equal(plan.bedroom, false);
    assert.equal(player.get(Stature)!.eyeScale, 1);
    // A step across the sill is still reversible until clear of the jamb.
    teleport([mid, 0, threshold - 0.25], Math.PI);
    tick(0.45);
    assert.ok(player.get(Transform)!.position[2] > threshold);
    world.set(MoveInput, { y: -1 });
    tick(0.9);
    assert.ok(player.get(Transform)!.position[2] < threshold);
    assert.equal(plan.bedroom, false);
    assert.equal(world.queryFirst(Bedroom), bedroom);
    world.set(MoveInput, { y: 1 });
    teleport([mid + 0.1, 0, threshold - 2.35], Math.PI, -0.08);
    tick(0.25);
    let previous = player.get(Head)!.position[1];
    for (let i = 0; i < 52; i++) {
      const z = player.get(Transform)!.position[2];
      tick(0.05);
      const dz = player.get(Transform)!.position[2] - z;
      assert.ok(dz > 0 && dz < 0.065);
      const height = player.get(Head)!.position[1];
      assert.ok(Math.abs(previous - height) < 0.05);
      previous = height;
    }
    assert.equal(plan.bedroom, true);
    assert.equal(world.queryFirst(Bedroom), bedroom);
    assert.equal(plan.blueDoor, undefined);
    assert.equal(world.query(Chunk).length, 0);
    assert.equal(player.get(Stature)!.scale, CHILD_SCALE);
    assert.ok(Math.abs(previous - 1.04) < 0.06);
    assert.equal(player.get(Look)!.pitch, -0.08);
    assert.ok(player.get(Velocity)!.value[2] > 0.9);
    world.set(MoveInput, { y: -1 });
    tick(1);
    assert.ok(player.get(Transform)!.position[2] > threshold);
    teleport(fromHome(pose, [-1.5, 0, 1.58]), pose.yaw + Math.PI / 2);
    world.set(MoveInput, { y: 1 });
    tick(REST - 2);
    assert.ok(local().x > -2.35 && local().x < -2);
    assert.ok(world.queryFirst(DoorStop));
    const door = world.queryFirst(BedroomDoor)!;
    const shut = door.get(Transform)!.rotation[1];
    tick(SWING / 2 + 1);
    assert.ok(door.get(Transform)!.rotation[1] > shut);
    tick(SWING);
    assert.equal(world.queryFirst(DoorStop), undefined);
    assert.ok(local().x < -3.5);
    assert.ok(world.query(Chunk).length);
  } finally {
    world.destroy();
  }
});

void test('the bed leaves the actor a direct approach through the blue door', async () => {
  const { world, plan, local, tick } = await visit(3);
  try {
    for (let i = 0; i < 45 && !plan.bedroom; i++) tick(1);
    assert.ok(plan.bedroom);
    assert.ok(Math.abs(local().z - ENTRY.z) < 0.18);
    tick(3);
    assert.ok(Math.abs(local().z - ENTRY.z) < 0.18);
  } finally {
    world.destroy();
  }
});

void test('the idle actor finds the light, watches the rain and walks out onto the landing', async () => {
  const { world, player, plan, tick, local } = await visit();
  try {
    for (let i = 0; i < 65 && !plan.bedroom; i++) tick(1);
    assert.equal(plan.bedroom, true);
    assert.ok(world.get(Revelation)!.since < 1);
    // The line of sight stays on the glass on the way over and as the landing loads.
    tick(4);
    while (world.get(Revelation)!.since < REST - 0.5) {
      const pose = world.queryFirst(Bedroom)!.get(Bedroom)!;
      const { yaw, pitch } = player.get(Look)!;
      const { x, z } = local();
      const angle = yaw - pose.yaw;
      const reach = (z - WINDOW[2]) / Math.cos(angle);
      assert.ok(reach > 0);
      assert.ok(Math.abs(x - reach * Math.sin(angle) - WINDOW[0]) < 0.6);
      const height = player.get(Head)!.position[1] + reach * Math.tan(pitch);
      assert.ok(height > 1.1 && height < 2.34);
      tick(0.25);
    }
    assert.ok(local().z > ENTRY.z + 1 && local().z < WINDOW[2]);
    tick(SWING + 11);
    assert.ok(local().x < -4);
    tick(10);
    assert.ok(world.get(FloorPlan)!.returned && !world.get(FloorPlan)!.bedroom);
    tick(24);
    assert.ok(player.get(Transform)!.position[2] < -2 * CELL);
  } finally {
    world.destroy();
  }
});

void test('walk through the yellow doorway into the same office seen from the landing', async () => {
  const { world, player, plan, teleport, tick } = await visit();
  try {
    world.set(Activity, { held: true });
    startInBedroom(world);
    tick(REST + SWING + 1);
    const returned = world.get(FloorPlan)!;
    assert.ok(returned.landing && returned.bedroom);
    const opening = OFFICE_BACK * CELL;
    assert.equal(returned.at(0, OFFICE_BACK - 1).north, Edge.doorway);
    teleport(fromHome(LANDING, [YELLOW.x + 1, 0, YELLOW.z + 0.12]), 0, 0.07);
    tick(1);
    assert.ok(plan.bedroom);
    assert.ok(world.query(Chunk).length);
    assert.equal(world.get(Outage)!.circuit, returned.at(0, -3).room.circuit);
    world.set(MoveInput, { y: 1 });
    for (let i = 0; i < 35; i++) {
      const z = player.get(Transform)!.position[2];
      tick(0.05);
      const dz = z - player.get(Transform)!.position[2];
      assert.ok(dz > 0 && dz < 0.055);
    }
    assert.ok(player.get(Transform)!.position[2] < opening - 0.46);
    assert.equal(player.get(Look)!.pitch, 0.07);
    assert.ok(player.get(Velocity)!.value[2] < -0.95);
    assert.equal(world.get(FloorPlan), returned);
    assert.equal(returned.at(0, OFFICE_BACK - 1).north, Edge.wall);
    world.set(MoveInput, { y: 0 });
    assert.ok(returned.returned && !returned.bedroom);
    assert.equal(returned.finalRoom, undefined);
    assert.equal(returned.blueDoor, undefined);
    assert.equal(world.query(Bedroom).length, 0);
    assert.equal(world.query(BedroomDoor).length, 0);
    assert.ok(world.query(Chunk).length);
    assert.equal(player.get(Stature)!.scale, CHILD_SCALE);
    assert.ok(Math.abs(player.get(Head)!.position[1] - 1.04) < 0.06);
    const office = returned.at(0, 0).room;
    assert.equal(office.kind, 'office');
    assert.equal(office.width, 5);
    assert.equal(cellAt(returned, 0, 0).height, 4.5);
    assert.equal(cellAt(returned, 0, 0).circuit, undefined);
    assert.ok(cellAt(returned, -2, -2).props.some((p) => p.name === 'desk' && p.scale! > 1));
    const hall = returned.at(0, -3).room;
    assert.equal(hall.kind, 'relay');
    assert.equal(cellAt(returned, 0, -4).circuit, hall.circuit);
    let cuts = 0;
    for (let i = 0; i < 118; i++) {
      const was = world.get(Outage)!.power;
      tick(0.05);
      const outage = world.get(Outage)!;
      assert.equal(outage.circuit, hall.circuit);
      if (was > 0 && outage.power === 0) cuts++;
    }
    assert.equal(cuts, 2);
    world.set(MoveInput, { y: 1, sprint: true });
    tick(14);
    assert.ok(player.get(Transform)!.position[2] < hall.z * CELL);
    assert.equal(world.get(Outage)!.power, 1);
  } finally {
    world.destroy();
  }
});

void test('a later visit to the bedroom can return again without shrinking twice', async () => {
  const { world, player, teleport, tick } = await visit();
  try {
    world.set(Activity, { held: true });
    for (let i = 0; i < 2; i++) {
      startInBedroom(world);
      tick(0.2);
      assert.equal(world.get(FloorPlan)!.bedroom, true);
      assert.equal(world.query(BedroomDoor).length, 1);
      assert.equal(world.query(DoorStop).length, 1);
      tick(REST + SWING);
      teleport(fromHome(LANDING, [YELLOW.x + 0.7, 0, YELLOW.z]), 0);
      world.set(MoveInput, { y: 1 });
      tick(1.6);
      world.set(MoveInput, { y: 0 });
      assert.equal(world.get(FloorPlan)!.returned, true);
      assert.equal(world.query(BedroomDoor).length, 0);
      assert.equal(player.get(Stature)!.scale, CHILD_SCALE);
    }
  } finally {
    world.destroy();
  }
});
