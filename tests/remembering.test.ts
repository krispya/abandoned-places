/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { MoveInput } from '../src/input/traits.ts';
import { levelActions } from '../src/level/actions.ts';
import { Edge, FIRST_ATTEMPT, REPEAT } from '../src/level/layout.ts';
import { CELL, cellAt, createMaze } from '../src/level/maze.ts';
import { heightOf, LAST, WRONG } from '../src/level/remembering.ts';
import { createPhysics } from '../src/physics/context.ts';
import { playerActions } from '../src/player/actions.ts';
import { IsPlayer } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld } from '../src/world.ts';

const rowOf = (attempt: number) => FIRST_ATTEMPT + REPEAT * attempt;
const propsOf = (plan: ReturnType<typeof createMaze>, attempt: number) => {
  const props = [];
  for (let z = 0; z < 3; z++)
    for (let x = -1; x <= 1; x++)
      for (const prop of cellAt(plan, x, rowOf(attempt) + z).props)
        props.push({ ...prop, x: prop.x + x * CELL, z: prop.z + (z - 1) * CELL });
  return props;
};

void test('a straight way leads from the first attempt to the last', () => {
  for (let seed = 0; seed < 24; seed++) {
    const plan = createMaze(seed);
    for (let attempt = 0; attempt <= LAST; attempt++) {
      const row = rowOf(attempt);
      assert.equal(plan.at(0, row).room.attempt, attempt);
      assert.equal(plan.at(0, row - 1).north, Edge.doorway);
      assert.equal(plan.at(0, row + 2).north, Edge.doorway);
      assert.ok(heightOf(plan, plan.at(0, row).room) >= 2.25);
    }
  }
});

void test('one chair is the same in every attempt, and is all that is left in the last', () => {
  for (let seed = 0; seed < 12; seed++) {
    const plan = createMaze(seed);
    const last = propsOf(plan, LAST);
    assert.equal(last.length, 1);
    const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
    for (let attempt = 0; attempt < LAST; attempt++) {
      const same = propsOf(plan, attempt).filter(
        (p) =>
          p.name === 'chair' &&
          near(p.x, last[0]!.x) &&
          near(p.z, last[0]!.z) &&
          p.yaw === last[0]!.yaw
      );
      assert.equal(same.length, 1);
    }
  }
});

void test('the colour holds, then turns all at once, then is gone', () => {
  const plan = createMaze(7);
  const finish = (attempt: number) => cellAt(plan, 0, rowOf(attempt));
  assert.equal(finish(2).wall, 'wallpaper');
  assert.equal(finish(WRONG - 1).wall, 'plainStraw');
  const wrong = finish(WRONG);
  assert.equal(wrong.wall, wrong.floor);
  assert.equal(wrong.wall, wrong.ceiling);
  assert.ok(['plainRed', 'plainBlue', 'plainGreen'].includes(wrong.wall));
  assert.equal(finish(LAST).wall, 'plainBone');
});

void test('the way through can be walked without stepping aside', async () => {
  for (const seed of [3, 7, 11]) {
    const world = createWorld(await createPhysics(), seed);
    try {
      let now = 0;
      const x = CELL / 2;
      const start = rowOf(0) * CELL + 0.4;
      levelActions(world).loadAround(x, start, 1);
      playerActions(world).teleport([x, 0, start], Math.PI);
      world.set(MoveInput, { x: 0, y: 1, sprint: true });
      let z = start;
      for (let i = 0; i < 60 * 60 && z < rowOf(LAST) * CELL; i++) {
        runSchedule(world, (now += 1000 / 60));
        z = world.queryFirst(IsPlayer)!.get(Transform)!.position[2];
      }
      assert.ok(z >= rowOf(LAST) * CELL, `seed ${seed} stopped in attempt ${(z / CELL - 30) / 4}`);
    } finally {
      world.destroy();
    }
  }
});
