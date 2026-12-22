/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Activity, MoveInput } from '../src/input/traits.ts';
import { levelActions } from '../src/level/actions.ts';
import { doorAhead, REST, SWING } from '../src/level/bedroom.ts';
import { attemptRow, CELL, LAST, REPEAT } from '../src/level/config.ts';
import { cellAt, createMaze, Edge } from '../src/level/maze.ts';
import { BedroomDoor, Chunk, DoorStop, FloorPlan, Revelation } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { playerActions } from '../src/player/actions.ts';
import { Head, IsPlayer, Stature } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld } from '../src/world.ts';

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
  }
});

async function visit() {
  const world = createWorld(await createPhysics(), 47);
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
  return { world, player, plan, teleport, tick };
}

void test('only crossing the blue doorway changes scale and the bedroom door holds until it opens', async () => {
  const { world, player, plan, teleport, tick } = await visit();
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
    const threshold = (first + 8) * CELL;
    world.set(MoveInput, { y: 1 });
    teleport([mid + REPEAT * CELL, 0, threshold - 0.35], Math.PI);
    tick(0.55);
    assert.ok(player.get(Transform)!.position[2] > threshold);
    assert.equal(plan.bedroom, false);
    teleport([mid, 0, threshold - 0.35], Math.PI);
    tick(0.55);
    assert.equal(plan.bedroom, true);
    assert.equal(plan.blueDoor, undefined);
    assert.equal(world.query(Chunk).length, 0);
    assert.ok(player.get(Stature)!.scale < 0.7);
    assert.ok(Math.abs(player.get(Head)!.position[1] - 1.04) < 0.06);
    teleport([-1.5, 0, 1.58], Math.PI / 2);
    tick(REST - 1);
    assert.ok(player.get(Transform)!.position[0] > -2.35);
    assert.ok(world.queryFirst(DoorStop));
    const door = world.queryFirst(BedroomDoor)!;
    assert.equal(door.get(Transform)!.rotation[1], 0);
    tick(SWING / 2 + 1);
    assert.ok(door.get(Transform)!.rotation[1] > 0);
    tick(SWING);
    assert.equal(world.queryFirst(DoorStop), undefined);
    assert.ok(player.get(Transform)!.position[0] < -3.5);
    assert.equal(world.query(Chunk).length, 0);
  } finally {
    world.destroy();
  }
});

void test('the idle actor finds the light, waits in the bedroom and walks out onto the landing', async () => {
  const { world, player, plan, tick } = await visit();
  try {
    for (let i = 0; i < 65 && !plan.bedroom; i++) tick(1);
    assert.equal(plan.bedroom, true);
    assert.ok(world.get(Revelation)!.since < 1);
    tick(REST - 2);
    assert.ok(player.get(Transform)!.position[2] < 0.3);
    tick(SWING + 11);
    assert.ok(player.get(Transform)!.position[0] < -4);
  } finally {
    world.destroy();
  }
});
