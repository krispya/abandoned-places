/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Dome, IsShut } from '../src/dome/traits.ts';
import { formAfter } from '../src/figure/systems.ts';
import { Figure } from '../src/figure/traits.ts';
import { MoveInput } from '../src/input/traits.ts';
import { levelActions } from '../src/level/actions.ts';
import { domeIn, FIRST_DOME, LAST_DOOR } from '../src/level/domes.ts';
import { emptyAt, forgottenAt } from '../src/level/forgotten.ts';
import { attemptRow } from '../src/level/config.ts';
import { Edge } from '../src/level/layout.ts';
import { leadsTo } from '../src/level/loops.ts';
import { CELL, chairIn, createMaze } from '../src/level/maze.ts';
import { LAST } from '../src/level/remembering.ts';
import { pieceIn } from '../src/level/stands.ts';
import { DoorCycle, FloorPlan } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { playerActions } from '../src/player/actions.ts';
import { IsPlayer } from '../src/player/traits.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld } from '../src/world.ts';

void test('forgetting spreads from both ends and never reaches the office', () => {
  assert.equal(forgottenAt(0, 0), 0);
  assert.equal(forgottenAt(0, -4), 0);
  assert.equal(forgottenAt(0, 83), 1);
  assert.equal(forgottenAt(60, 0), 0);
  for (let z = -6; z > -80; z--) assert.ok(forgottenAt(0, z) >= forgottenAt(0, z + 1));
  assert.equal(emptyAt(-40), 0);
  assert.equal(emptyAt(-200), 1);
});

void test('the figure is whole for a while, then becomes the next thing, and stops at the last', () => {
  assert.equal(formAfter(0), 0);
  assert.equal(formAfter(0.8), 0);
  assert.ok(formAfter(1.5) > 0 && formAfter(1.5) < 1);
  assert.equal(formAfter(3.2), 1);
  assert.equal(formAfter(100), 2);
});

void test('the chair leaves the doors open, and the dome can still be visited directly', async () => {
  const world = createWorld(await createPhysics(), 7);
  try {
    let now = 0;
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 60; i++) runSchedule(world, (now += 1000 / 60));
    };
    run(0.1);
    const plan = world.get(FloorPlan)!;
    const { room } = plan.at(0, attemptRow(LAST));
    const teleport = (x: number, z: number, tx: number, tz: number) => {
      levelActions(world).loadAround(x, z, 1);
      playerActions(world).teleport([x, 0, z], Math.atan2(x - tx, z - tz));
    };
    const { x, z } = FIRST_DOME;
    const chair = chairIn(plan, room)!;
    teleport(x, (room.z + 0.5) * CELL, ...chair);
    run(1);
    assert.ok(!plan.forgets);
    teleport(chair[0] - 0.9, chair[1] - 0.75, ...chair);
    run(0.5);
    assert.ok(world.get(DoorCycle)!.power > 0.9);
    assert.equal(plan.revealed, undefined);
    levelActions(world).forget(room);
    assert.ok(plan.revealed && plan.forgets);
    assert.equal(chairIn(plan, room), undefined);
    run(3);
    assert.ok(world.get(Figure)!.present && world.get(Figure)!.dome);
    assert.ok(world.get(Dome)!.lit > 0.2);

    // There is no way out of it, to any side.
    const player = world.queryFirst(IsPlayer)!;
    const where = () => player.get(Transform)!.position;
    const inside = () =>
      Math.abs(where()[0] - x) < 5.7 && where()[2] > z - 12.5 && where()[2] < z + 4.6;
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * 2 * Math.PI;
      // Going up and down in front of it is going round it as well, and would open the walls.
      world.set(Figure, { turned: 0 });
      playerActions(world).teleport([x + 2.4, 0, z - 6], angle);
      world.set(MoveInput, { x: 0, y: 1, sprint: true });
      run(7);
      assert.ok(inside(), `got out at ${where().join()}`);
    }

    // The steps can be climbed.
    playerActions(world).teleport([x + 2.4, 0, z - 4], Math.PI);
    run(2.2);
    assert.ok(where()[1] > 0.4);
    world.set(MoveInput, { x: 0, y: 0, sprint: false });

    let was = { dressed: 0, gone: 0 };
    for (let angle = Math.PI; angle < 13; angle += 0.05) {
      teleport(x + 3 * Math.sin(angle), z + 3 * Math.cos(angle), x, z);
      run(0.12);
      const { dressed, gone } = world.get(Dome)!;
      assert.ok(dressed >= was.dressed - 1e-6 && gone >= was.gone - 1e-6);
      // The stone comes back before the room goes.
      assert.ok(gone < 0.05 || dressed > 0.6);
      was = { dressed, gone };
    }
    run(4);
    assert.ok(world.get(Figure)!.shown > 1.95);
    const dome = world.get(Dome)!;
    assert.ok(dome.gone > 0.999 && dome.current!.hour > 0.8);
    assert.equal(world.query(IsShut).length, 0);

    // Going out by the door is going out of the office for the first time.
    playerActions(world).teleport([x, 0, (LAST_DOOR + 1.6) * CELL], 0);
    world.set(MoveInput, { x: 0, y: 1, sprint: true });
    run(1.5);
    const [px, , pz] = where();
    assert.equal(plan.at(Math.floor(px / CELL), Math.floor(pz / CELL)).room.kind, 'anteroom');
    assert.equal(plan.at(0, -2).room.kind, 'office');
  } finally {
    world.destroy();
  }
});

void test('the woman is only ever under a dome, and nothing she is not under stands in the middle of a room', () => {
  for (let seed = 0; seed < 12; seed++) {
    const plan = createMaze(seed);
    plan.reveal(plan.at(0, attemptRow(LAST)).room);
    plan.forget();
    let domes = 0;
    let pieces = 0;
    for (let sz = -7; sz < 0; sz++)
      for (let sx = -2; sx <= 2; sx++) {
        const dome = domeIn(plan, sx, sz, plan.remembered);
        const piece = pieceIn(plan, sx, sz);
        assert.ok(!dome || !piece);
        if (dome) domes++;
        if (!piece) continue;
        pieces++;
        const stand = piece.props.filter((prop) => prop.figure);
        assert.equal(stand.length, 1);
        assert.ok(Math.hypot(stand[0]!.x, stand[0]!.z) > 1);
      }
    assert.ok(domes > 0 && pieces > 4, `seed ${seed}: ${domes} domes, ${pieces} pieces`);
  }
});

void test('the wing that forgets is still a maze, with branches, loops and ends, and all of it joined', () => {
  for (let seed = 0; seed < 10; seed++) {
    const plan = createMaze(seed);
    plan.reveal(plan.at(0, attemptRow(LAST)).room);
    plan.forget();
    const [x0, x1, z0, z1] = [-30, 29, -110, 0];
    const id = (x: number, z: number) => (z - z0) * (x1 - x0 + 1) + x - x0;
    const open = (x: number, z: number, dx: number, dz: number) => {
      const owner = plan.at(Math.min(x, x + dx), Math.min(z, z + dz));
      return (dx ? owner.east : owner.north) !== Edge.wall;
    };
    const steps = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const;
    const from = new Map([[id(0, 0), 0]]);
    const queue: [number, number][] = [[0, 0]];
    for (const [x, z] of queue)
      for (const [dx, dz] of steps) {
        const [nx, nz] = [x + dx, z + dz];
        if (nx < x0 || nx > x1 || nz < z0 || nz > z1 || !open(x, z, dx, dz)) continue;
        if (from.has(id(nx, nz))) continue;
        from.set(id(nx, nz), from.get(id(x, z))! + 1);
        queue.push([nx, nz]);
      }
    let cells = 0;
    let missed = 0;
    let walls = 0;
    let ends = 0;
    let forks = 0;
    let blocks = 0;
    for (let z = z0 + 4; z < -40; z += 2)
      for (let x = x0 + 4; x < x1 - 4; x += 2) {
        const site = plan.at(x, z);
        if (!site.hall || site.clear) continue;
        cells++;
        if (!from.has(id(x, z))) missed++;
        // The ways out of a block two cells across.
        const ways = [
          [open(x + 1, z, 1, 0), open(x + 1, z + 1, 1, 0)],
          [open(x, z, -1, 0), open(x, z + 1, -1, 0)],
          [open(x, z + 1, 0, 1), open(x + 1, z + 1, 0, 1)],
          [open(x, z, 0, -1), open(x + 1, z, 0, -1)],
        ].filter((way) => way.some(Boolean)).length;
        blocks++;
        walls += 4 - ways;
        if (ways === 1) ends++;
        if (ways > 2) forks++;
      }
    assert.ok(cells > 200);
    assert.ok(missed === 0, `seed ${seed}: ${missed} of ${cells} cannot be got to`);
    assert.ok(walls / blocks > 1, `seed ${seed}: only ${(walls / blocks).toFixed(2)} walls a block`);
    assert.ok(ends > 5 && forks > 30, `seed ${seed}: ${ends} ends and ${forks} forks`);
    // It cannot be walked straight through.
    const far = Math.min(
      ...Array.from({ length: 60 }, (_, i) => from.get(id(x0 + i, z0)) ?? Infinity)
    );
    assert.ok(far > 118, `seed ${seed}: ${far} steps`);
  }
});

void test('a door that stands alone leads to another like it, and not back', () => {
  const plan = createMaze(7);
  plan.reveal(plan.at(0, attemptRow(LAST)).room);
  assert.equal(leadsTo(plan, 0, LAST_DOOR, 1, -1), undefined);
  plan.forget();
  let doors = 0;
  let back = 0;
  for (let z = -60; z < -32; z++)
    for (let x = -20; x < 20; x++) {
      const way = leadsTo(plan, x, z, 1, -1);
      if (!way) continue;
      doors++;
      assert.equal(plan.at(x + way[0], z + way[1]).north, Edge.doorway);
      const home = leadsTo(plan, x + way[0], z + way[1], 1, 1);
      if (home && home[0] === -way[0] && home[1] === -way[1]) back++;
    }
  assert.ok(doors > 5);
  assert.ok(back < doors / 3);
});
