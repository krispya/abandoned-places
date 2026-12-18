/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Edge, SPAN } from '../src/level/layout.ts';
import { CEILING_HEIGHT, CELL, cellAt, createMaze } from '../src/level/maze.ts';
import { Chroma, FloorPlan, Outage } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { playerActions } from '../src/player/actions.ts';
import { runSchedule } from '../src/schedule.ts';
import { createWorld } from '../src/world.ts';

await test('the office and every neighbouring wing stay free of colour changes', () => {
  for (let seed = 0; seed < 64; seed++) {
    const plan = createMaze(seed);
    for (let sx = -1; sx <= 1; sx++) {
      for (let sz = -1; sz <= 1; sz++) {
        assert.ok(plan.wing(sx, sz).rooms.every((room) => room.kind !== 'chroma'));
      }
    }
  }
});

await test('a chroma room is a large, empty, level bay behind door frames with every tube lit', () => {
  let seen = 0;
  for (let seed = 0; seed < 32; seed++) {
    const plan = createMaze(seed);
    for (let sx = -2; sx <= 2; sx++) {
      for (let sz = -2; sz <= 2; sz++) {
        if (Math.max(Math.abs(sx), Math.abs(sz)) !== 2) continue;
        const { rooms } = plan.wing(sx, sz);
        const found = rooms.filter((room) => room.kind === 'chroma');
        assert.ok(found.length <= 1);
        const room = found[0];
        if (!room) continue;
        seen++;
        const { x, z, width, length } = room;
        assert.ok(Math.min(width, length) >= 4 && width * length >= 20);
        assert.ok(room.circuit && room.crossings >= 3);
        // Clear of the wing's edge, where the next wing decides the openings.
        assert.ok(x > (sx - 0.5) * SPAN && x + width < (sx + 0.5) * SPAN);
        assert.ok(z > (sz - 0.5) * SPAN && z + length < (sz + 0.5) * SPAN);
        let doors = 0;
        let tubes = 0;
        const rim = (edge: Edge) => {
          assert.notEqual(edge, Edge.open);
          if (edge === Edge.doorway) doors++;
        };
        for (let j = z; j < z + length; j++) {
          rim(plan.at(x - 1, j).east);
          for (let i = x; i < x + width; i++) {
            const site = plan.at(i, j);
            const cell = cellAt(plan, i, j);
            if (j === z) rim(plan.at(i, z - 1).north);
            if (i === x + width - 1) rim(site.east);
            else assert.equal(site.east, Edge.open);
            if (j === z + length - 1) rim(site.north);
            else assert.equal(site.north, Edge.open);
            if (i < x + width - 1 && j < z + length - 1) assert.equal(site.pillar, false);
            assert.equal(cell.descent, undefined);
            assert.equal(cell.height, CEILING_HEIGHT);
            if (i % 2 || j % 2) continue;
            assert.equal(cell.light, 1);
            assert.equal(cell.circuit, room.circuit);
            tubes++;
          }
        }
        assert.ok(doors > 0 && tubes >= 4);
      }
    }
  }
  // The first eligible ring should still be sparse across these 512 wings.
  assert.ok(seen > 16 && seen < 100);
});

await test('the lights turn in a short cut on the way in, turn again, and go back on the way out', async () => {
  const world = createWorld(await createPhysics(), 0);
  try {
    const plan = world.get(FloorPlan)!;
    const room = plan.wing(2, 0).rooms.find((r) => r.kind === 'chroma');
    assert.ok(room);
    const player = playerActions(world);
    let frame = 0;
    // Any change of colour has to fall in a frame with the lights out.
    let shown = world.get(Chroma)!;
    const step = () => {
      runSchedule(world, (frame++ * 1000) / 60);
      const chroma = world.get(Chroma)!;
      const same =
        chroma.strength === shown.strength &&
        (!chroma.strength || (chroma.red === shown.red && chroma.blue === shown.blue));
      if (!same) assert.equal(world.get(Outage)!.power, 0);
      shown = chroma;
    };
    const stand = (x: number, z: number, frames: number) => {
      player.teleport([(x + 0.5) * CELL, 0, (z + 0.5) * CELL], 0);
      for (let i = 0; i < frames; i++) step();
    };
    stand(0, 0, 30);
    assert.equal(world.get(Chroma)!.strength, 0);

    const middle = [room.x + 2, room.z + 2] as const;
    stand(...middle, 1);
    assert.equal(world.get(Outage)!.circuit, room.circuit);
    assert.equal(world.get(Chroma)!.strength, 0);
    for (let i = 0; i < 60; i++) step();
    const first = world.get(Chroma)!;
    assert.equal(first.strength, 1);
    assert.equal(world.get(Outage)!.power, 1);
    assert.ok(Math.min(first.red, first.green, first.blue) < 0.25);
    assert.ok(Math.max(first.red, first.green, first.blue) > 1);

    // Stay, and it turns again to another colour.
    for (let i = 0; i < 12 * 60 && world.get(Chroma)!.turn === first.turn; i++) step();
    for (let i = 0; i < 30; i++) step();
    const second = world.get(Chroma)!;
    assert.notEqual(second.turn, first.turn);
    assert.notDeepEqual(
      [second.red, second.green, second.blue],
      [first.red, first.green, first.blue]
    );
    assert.equal(world.get(Outage)!.power, 1);

    // Leave, and the room is as it was before the next room can take the circuit.
    stand(0, 0, 1);
    assert.equal(world.get(Outage)!.circuit, room.circuit);
    // One dip to black and one rise: nothing shows of the change between them.
    let last = 1;
    let dark = false;
    for (let i = 0; i < 90; i++) {
      step();
      const { power } = world.get(Outage)!;
      assert.ok(dark ? power >= last : power <= last);
      dark ||= power === 0;
      last = power;
    }
    assert.ok(dark);
    assert.equal(world.get(Chroma)!.strength, 0);
    assert.equal(world.get(Outage)!.power, 1);
    assert.equal(world.get(Outage)!.circuit, plan.at(0, 0).room.circuit);

    // Stepping back in within the wait brings a colour all the same.
    stand(...middle, 70);
    stand(0, 0, 20);
    stand(...middle, 70);
    assert.equal(world.get(Chroma)!.strength, 1);
    assert.equal(world.get(Outage)!.power, 1);
  } finally {
    world.destroy();
  }
});
