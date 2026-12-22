/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Activity, Guidance, MoveInput } from '../src/input/traits.ts';
import { levelActions } from '../src/level/actions.ts';
import { BREACH, LANDING } from '../src/level/breach.ts';
import { attemptRow, CELL, DARK, LAST } from '../src/level/config.ts';
import { createMaze, Edge, cellAt, outlet } from '../src/level/maze.ts';
import { DoorCycle, FloorPlan, Revelation } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { playerActions } from '../src/player/actions.ts';
import { IsPlayer, Look } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld } from '../src/world.ts';

void test('the channel rejoins a clear opening in the ordinary maze', () => {
  for (let seed = 0; seed < 100; seed++) {
    const plan = createMaze(seed);
    const [x, z] = outlet(plan);
    const col = Math.floor(x / CELL),
      row = Math.floor(z / CELL);
    const site = plan.at(col, row);
    assert.ok(
      !site.void &&
        !site.descent &&
        !site.pillar &&
        site.room.attempt === undefined &&
        cellAt(plan, col, row).props.length === 0,
      'seed ' + seed
    );
    assert.notEqual(plan.at(col, row - 1).north, Edge.wall);
  }
});

for (const attempt of [0, LAST + 37])
  void test(
    'returning from copy ' + attempt + ' cuts the lights and opens a route below',
    async () => {
      const world = createWorld(await createPhysics(), 47);
      try {
        let now = 0;
        const tick = (seconds: number) => {
          for (let i = 0; i < Math.round(seconds * 60); i++) runSchedule(world, (now += 1000 / 60));
        };
        world.set(Activity, { held: true });
        const player = world.queryFirst(IsPlayer)!;
        const where = () => player.get(Transform)!.position;
        const plan = world.get(FloorPlan)!;
        const z = attemptRow(attempt) * CELL;
        const x = CELL / 2;
        levelActions(world).loadAround(x, z, 1);
        playerActions(world).teleport([x, 0, z + 0.55], Math.PI);
        tick(0.3);
        assert.ok(plan.entered);
        for (let i = -4; i < 100; i++) {
          const row = attemptRow(attempt + i);
          assert.equal(plan.at(0, row).room.kind, 'memory');
          assert.equal(plan.at(0, row - 1).north, Edge.doorway);
        }
        player.set(Look, { yaw: 0 });
        tick(0.8);
        assert.equal(world.get(Revelation)!.since, Infinity);
        world.set(MoveInput, { y: 1, sprint: true });
        tick(1.1);
        assert.equal(world.get(Revelation)!.since, Infinity);
        tick(0.5);
        assert.ok(world.get(DoorCycle)!.power < 0.01, where().join());
        tick(DARK - 0.6);
        assert.ok(plan.sealed);
        assert.ok(Math.abs(where()[2] - BREACH.z + 3.04) < 0.05, where().join());
        world.set(MoveInput, { y: 0 });
        tick(1);
        assert.equal(plan.at(BREACH.col, BREACH.row - 2).north, Edge.wall);
        assert.equal(plan.at(BREACH.col, BREACH.row + 1).north, Edge.wall);
        assert.equal(cellAt(plan, BREACH.col, BREACH.row).broken, 'opening');
        assert.ok(Math.abs(where()[1]) < 0.05, where().join());
        world.set(MoveInput, { y: 1, sprint: false });
        tick(3.75);
        assert.ok(Math.abs(where()[1] - LANDING) < 0.05, where().join());
        tick(11.7);
        assert.ok(!plan.sealed && !plan.entered && !plan.forgets, where().join());
        assert.ok(Math.abs(where()[1]) < 0.05 && where()[0] > 100, where().join());
        assert.equal(
          plan.at(Math.floor(where()[0] / CELL), Math.floor(where()[2] / CELL)).room.attempt,
          undefined
        );
      } finally {
        world.destroy();
      }
    }
  );

void test('the idle actor runs from the repeats, looks down, drops and rejoins the maze', async () => {
  const world = createWorld(await createPhysics(), 47);
  try {
    const z = attemptRow(LAST) * CELL - 1.2;
    const plan = world.get(FloorPlan)!;
    const player = world.queryFirst(IsPlayer)!;
    levelActions(world).loadAround(CELL / 2, z, 1);
    playerActions(world).teleport([CELL / 2, 0, z], Math.PI);
    let ran = false,
      looked = false,
      landed = false;
    for (let frame = 0; frame < 1800; frame++) {
      runSchedule(world, frame * 50);
      if ((world.get(Guidance)?.run ?? 0) > 0.8) ran = true;
      const [x, y] = player.get(Transform)!.position;
      if (plan.sealed && y > -0.1 && player.get(Look)!.pitch < -0.95) looked = true;
      if (y < LANDING + 0.1) landed = true;
      if (landed && !plan.sealed && x > 100) break;
    }
    assert.ok(ran && looked && landed);
    assert.ok(!plan.entered && !plan.revealed);
    assert.ok(player.get(Transform)!.position[0] > 100);
  } finally {
    world.destroy();
  }
});
