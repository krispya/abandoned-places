/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { quat, type Quat } from 'math';
import { Direction } from '../src/director/traits.ts';
import { chairsOf, lampsOf } from '../src/level/lamps.ts';
import { CELL, cellAt, createMaze } from '../src/level/maze.ts';
import { FloorLamp, Topple } from '../src/level/traits.ts';
import { alongTopple, chooseFall, poseTopple, stepTopple } from '../src/level/topple.ts';
import { createPhysics } from '../src/physics/context.ts';
import { playerActions } from '../src/player/actions.ts';
import { runSchedule } from '../src/schedule.ts';
import { Transform } from '../src/spatial/traits.ts';
import { createWorld } from '../src/world.ts';

const standing = (heading: number, way: number) => ({
  x: 0,
  z: 0,
  yaw: 0.4,
  heading,
  way,
  time: 0,
  angle: 0,
  speed: 0,
  spin: 0,
  spinSpeed: 0,
  landed: false,
});

await test('a falling lamp keeps touching the floor and comes to rest on its side', () => {
  const lamp = standing(1.1, -1);
  const position: [number, number, number] = [0, 0, 0];
  const rotation: Quat = quat.create();
  let top: readonly number[] | undefined;
  let rolled = 0;
  let frames = 0;
  while (stepTopple(lamp, 1 / 60)) {
    assert.ok(++frames < 60 * 30, 'it lies still within half a minute');
    poseTopple(lamp, position, rotation);
    const [, height] = alongTopple(position, rotation, 1);
    // The lowest point of the foot and of the shade's rim, each a circle about the axis.
    const lean = Math.sqrt(Math.max(0, 1 - (height - position[1]) ** 2));
    const foot = position[1] - 0.137 * lean;
    const rim = position[1] + 1.221 * (height - position[1]) - 0.178 * lean;
    assert.ok(Math.abs(foot) < 1e-3, `the foot is ${foot} off the floor`);
    assert.ok(rim > -1e-3, `the shade is ${rim} through the floor`);
    const next = alongTopple(position, rotation, 1.4);
    if (top) {
      const step = Math.hypot(...next.map((v, i) => v - top![i]!));
      assert.ok(step < 0.2, `it jumps ${step} m in one frame`);
      if (lamp.landed) rolled += step;
    }
    top = next;
  }
  assert.ok(lamp.landed && Math.abs(lamp.angle - Math.PI / 2) < 0.05);
  assert.ok(rolled > 1.2, `the shade only rolled ${rolled} m`);
});

await test('it falls inside the room, clear of whoever is watching', () => {
  const room = { minX: -4, maxX: 4, minZ: -3.5, maxZ: 3.5 };
  for (let i = 0; i < 12; i++) {
    const [x, z] = [3.2 * Math.cos(i / 2), 2.8 * Math.sin(i / 2)];
    const fall = chooseFall(0, 0, room, x, z);
    assert.ok(fall, `no way to fall with somebody at ${x}, ${z}`);
    const lamp = standing(fall.heading, fall.way);
    const position: [number, number, number] = [0, 0, 0];
    const rotation: Quat = quat.create();
    while (stepTopple(lamp, 1 / 60)) {
      poseTopple(lamp, position, rotation);
      for (const along of [0, 0.8, 1.5]) {
        const [px, , pz] = alongTopple(position, rotation, along);
        assert.ok(
          px > room.minX - 0.3 && px < room.maxX + 0.3 && pz > room.minZ - 0.3 && pz < room.maxZ + 0.3
        );
        assert.ok(Math.hypot(px - x, pz - z) > 0.6, 'it lands on the watcher');
      }
    }
  }
});

await test('it can fall clear of the chairs around it wherever it is watched from', () => {
  let rooms = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const plan = createMaze(seed);
    for (let n = 1; n < 8; n++) {
      for (const room of plan.wing(0, 1 - n).rooms) {
        const { wear } = cellAt(plan, room.x, room.z);
        const [lamp] = lampsOf(plan, room, wear);
        if (!lamp?.tips) continue;
        rooms++;
        const chairs = chairsOf(plan, room, wear).map(({ col, row, x, z }) => ({
          x: (col + 0.5) * CELL + x,
          z: (row + 0.5) * CELL + z,
        }));
        const bounds = {
          minX: room.x * CELL + 0.45,
          maxX: (room.x + room.width) * CELL - 0.45,
          minZ: room.z * CELL + 0.45,
          maxZ: (room.z + room.length) * CELL - 0.45,
        };
        const x = (lamp.col + 0.5) * CELL + lamp.x;
        const z = (lamp.row + 0.5) * CELL + lamp.z;
        for (let px = bounds.minX + 0.1; px < bounds.maxX; px += 0.8) {
          for (let pz = bounds.minZ + 0.1; pz < bounds.maxZ; pz += 0.8) {
            if (Math.hypot(px - x, pz - z) < 1.5) continue;
            assert.ok(chooseFall(x, z, bounds, px, pz, chairs), `seed ${seed}, from ${px}, ${pz}`);
          }
        }
      }
    }
  }
  assert.ok(rooms > 10);
});

await test('a lamp waits until somebody comes in and looks its way', async () => {
  const seed = 7;
  const plan = createMaze(seed);
  let found: { x: number; z: number; far: number } | undefined;
  for (let n = 1; n < 8 && !found; n++) {
    for (const room of plan.wing(0, 1 - n).rooms) {
      const [lamp] = lampsOf(plan, room, cellAt(plan, room.x, room.z).wear);
      if (!lamp?.tips) continue;
      for (let z = room.z; z < room.z + room.length; z++)
        for (let x = room.x; x < room.x + room.width; x++) assert.equal(cellAt(plan, x, z).light, 0);
      found = {
        x: (lamp.col + 0.5) * CELL + lamp.x,
        z: (lamp.row + 0.5) * CELL + lamp.z,
        far: (room.z + room.length) * CELL - 0.8,
      };
      break;
    }
  }
  assert.ok(found, 'the maze has such a room');
  const world = createWorld(await createPhysics(), seed);
  try {
    let frame = 0;
    const advance = (frames: number) => {
      for (let i = 0; i < frames; i++) runSchedule(world, (frame++ * 1000) / 60);
    };
    const { teleport } = playerActions(world);
    // Facing away, with the lamp behind.
    teleport([found.x, 0, found.far], Math.PI);
    advance(120);
    const lamps = () =>
      world
        .query(Topple, FloorLamp)
        .toArray()
        .filter((e) => Math.hypot(e.get(Topple)!.x - found.x, e.get(Topple)!.z - found.z) < 0.1);
    assert.equal(lamps().length, 1);
    assert.equal(lamps()[0]!.get(Topple)!.time, -1);
    assert.equal(world.get(Direction)!.point, undefined);
    teleport([found.x, 0, found.far], 0);
    advance(60 * 3);
    const { point, interest } = world.get(Direction)!;
    assert.ok(point && Math.hypot(point.x - found.x, point.z - found.z) < 1.6);
    assert.ok(interest > 0.95, 'the director wants it watched');
    advance(60 * 9);
    assert.equal(world.get(Direction)!.point, undefined);
    const lying = lamps()[0]!;
    assert.ok(lying.get(Topple)!.landed);
    assert.ok(lying.get(Transform)!.position[1] > 0.1, 'its foot is on edge');
  } finally {
    world.destroy();
  }
});
