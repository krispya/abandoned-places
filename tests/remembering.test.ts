/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { MoveInput } from '../src/input/traits.ts';
import { levelActions } from '../src/level/actions.ts';
import { attemptRow, FIRST_ATTEMPT, SPAN } from '../src/level/config.ts';
import { Edge } from '../src/level/layout.ts';
import { CELL, cellAt, createMaze } from '../src/level/maze.ts';
import { heightOf, LAST, WRONG } from '../src/level/remembering.ts';
import { createPhysics } from '../src/physics/context.ts';
import { playerActions } from '../src/player/actions.ts';
import { IsPlayer } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld } from '../src/world.ts';

const contents = (plan: ReturnType<typeof createMaze>, row: number) => {
  const { length } = plan.at(0, row).room;
  const props = [];
  for (let z = 0; z < length; z++)
    for (let x = -1; x <= 1; x++)
      for (const prop of cellAt(plan, x, row + z).props)
        props.push({ ...prop, x: prop.x + x * CELL, z: prop.z + (z + 0.5 - length / 2) * CELL });
  return props;
};

void test('a straight way leads from the first attempt to the last', () => {
  for (let seed = 0; seed < 24; seed++) {
    const plan = createMaze(seed);
    for (let attempt = 0; attempt <= LAST + 2; attempt++) {
      const row = attemptRow(attempt);
      const { room } = plan.at(0, row);
      assert.equal(room.attempt, attempt);
      assert.equal(row + room.length + 1, attemptRow(attempt + 1));
      if (attempt % 5 === 0) assert.equal(row, FIRST_ATTEMPT + (attempt / 5) * SPAN);
      assert.equal(plan.at(0, row - 1).north, Edge.doorway);
      assert.equal(plan.at(0, row + room.length - 1).north, Edge.doorway);
      assert.ok(heightOf(room) >= 2.25);
      assert.ok(
        Array.from({ length: room.length }, (_, i) => cellAt(plan, 0, row + i).light).some(
          (light) => light > 0
        )
      );
    }
  }
});

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

void test('the first copy faces the waking view and only the clock is crooked', () => {
  for (const seed of [3, 7, 47]) {
    const plan = createMaze(seed);
    const office = contents(plan, -2);
    const copy = contents(plan, FIRST_ATTEMPT);
    assert.equal(office.length, copy.length);
    for (const prop of office) {
      const same = copy.find(
        (p) =>
          p.name === prop.name && near(p.x, -prop.x) && near(p.z, -prop.z) && near(p.y!, prop.y ?? 0)
      );
      assert.ok(same, prop.name);
      assert.equal(same.scale, prop.scale);
      assert.ok(near(same.yaw!, (prop.yaw ?? 0) + Math.PI));
      if (prop.name === 'wallClock')
        assert.ok(Math.abs(same.roll!) > 0 && Math.abs(same.roll!) < 0.06);
      else assert.equal(same.roll, prop.roll);
    }
    for (let i = 0; i < 3; i++) {
      const original = cellAt(plan, -1, -i);
      const copied = cellAt(plan, 1, FIRST_ATTEMPT + i);
      assert.equal(copied.detail, original.detail);
      if (original.detail) assert.ok(copied.turnDetail);
    }
  }
});

void test('the ceiling closes in before the floor shortens, then the proportions stretch and reset', () => {
  const plan = createMaze(47);
  const rooms = Array.from({ length: LAST + 1 }, (_, i) => plan.at(0, attemptRow(i)).room);
  for (let i = 1; i <= 6; i++) assert.ok(heightOf(rooms[i]!) < heightOf(rooms[i - 1]!));
  for (let i = 7; i < LAST; i++) assert.ok(heightOf(rooms[i]!) > heightOf(rooms[i - 1]!));
  assert.ok(rooms[5]!.length < rooms[0]!.length && rooms[9]!.length > rooms[0]!.length);
  assert.equal(heightOf(rooms[LAST]!), heightOf(rooms[0]!));
  assert.equal(rooms[LAST]!.length, rooms[0]!.length);
  for (let i = 0; i < 4; i++) {
    const props = contents(plan, attemptRow(i));
    assert.equal(props.length, contents(plan, -2).length);
    assert.equal(props.filter((p) => p.name === 'chair').length, 2);
  }
});

void test('the same chair and the turning clock survive every copy, and nothing else survives the last', () => {
  for (let seed = 0; seed < 12; seed++) {
    const plan = createMaze(seed);
    const last = contents(plan, attemptRow(LAST));
    assert.deepEqual(last.map((p) => p.name).sort(), ['chair', 'wallClock']);
    const chair = contents(plan, attemptRow(LAST - 1)).find((p) => p.name === 'chair')!;
    const middle = last.find((p) => p.name === 'chair')!;
    assert.ok(near(middle.x, 0) && near(middle.z, 0));
    assert.equal(middle.yaw, chair.yaw);
    const above = last.find((p) => p.name === 'wallClock')!;
    assert.ok(near(above.x, -0.48) && near(above.y!, 2.36));
    let turn = 0;
    for (let attempt = 0; attempt <= LAST; attempt++) {
      const props = contents(plan, attemptRow(attempt));
      const clock = props.find((p) => p.name === 'wallClock' && p.roll !== undefined)!;
      assert.ok(Math.abs(clock.roll!) > turn);
      turn = Math.abs(clock.roll!);
      if (attempt === LAST) continue;
      const same = props.filter(
        (p) => p.name === 'chair' && near(p.x, chair.x) && near(p.z, chair.z) && p.yaw === chair.yaw
      );
      assert.equal(same.length, 1);
    }
  }
});

void test('the colour holds, then turns all at once, then is gone', () => {
  const plan = createMaze(7);
  const finish = (attempt: number) => cellAt(plan, 0, attemptRow(attempt));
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
      const start = FIRST_ATTEMPT * CELL + 0.4;
      levelActions(world).loadAround(x, start, 1);
      playerActions(world).teleport([x, 0, start], Math.PI);
      world.set(MoveInput, { x: 0, y: 1, sprint: true });
      let z = start;
      for (let i = 0; i < 60 * 60 && z < attemptRow(LAST) * CELL; i++) {
        runSchedule(world, (now += 1000 / 60));
        z = world.queryFirst(IsPlayer)!.get(Transform)!.position[2];
      }
      assert.ok(z >= attemptRow(LAST) * CELL, `seed ${seed} stopped at z=${z}`);
    } finally {
      world.destroy();
    }
  }
});
