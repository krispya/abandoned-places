/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { levelActions } from '../src/level/actions.ts';
import { bounceLight } from '../src/level/bounce.ts';
import { Edge } from '../src/level/layout.ts';
import {
  CELL,
  CHUNK_CELLS,
  CHUNK_SIZE,
  PANEL_HALF_SIZE,
  cellAt,
  createMaze,
  createSampler,
  isFailing,
  lightColor,
  type Cell,
} from '../src/level/maze.ts';
import { LOAD_RADIUS } from '../src/level/config.ts';
import { Chunk, ChunkCells, FloorPlan } from '../src/level/traits.ts';
import { createPhysics } from '../src/physics/context.ts';
import { playerActions } from '../src/player/actions.ts';
import { runSchedule } from '../src/schedule.ts';
import { createWorld } from '../src/world.ts';

const REACH = 6;
const KEEP = 0.56;

/**
 * The flood with nothing left out: every light within reach of the chunk spreads to every cell
 * its steps allow, wherever that takes it. Only the panels' share, which is enough to show
 * that stopping a flood early loses none of it.
 */
function plainBounce(cell: (x: number, z: number) => Cell, originX: number, originZ: number) {
  const ambient = new Float32Array(CHUNK_CELLS * CHUNK_CELLS * 4);
  for (let lz = originZ - REACH; lz < originZ + CHUNK_CELLS + REACH; lz++) {
    for (let lx = originX - REACH; lx < originX + CHUNK_CELLS + REACH; lx++) {
      const source = cell(lx, lz);
      const sky = source.light < 0 || source.height === 0;
      if ((source.light === 0 && !sky) || !source.floor) continue;
      const [r, g, b] = lightColor(source.hue);
      const area = source.light < 0 ? ((2 * PANEL_HALF_SIZE) / CELL) ** 2 : 1;
      const strength = sky ? area : source.intensity * (isFailing(source.light) ? 0.45 : 1);
      const reached = new Set([`${lx},${lz}`]);
      const queue: [number, number, number][] = [[lx, lz, 0]];
      for (const [x, z, steps] of queue) {
        const here = cell(x, z);
        const energy = strength * KEEP ** steps * (here.height === 0 && !sky ? 0.4 : 1);
        const cx = x - originX;
        const cz = z - originZ;
        if (cx >= 0 && cz >= 0 && cx < CHUNK_CELLS && cz < CHUNK_CELLS) {
          const at = (cz * CHUNK_CELLS + cx) * 4;
          if (sky) ambient[at + 3]! += energy;
          else {
            ambient[at]! += r * energy;
            ambient[at + 1]! += g * energy;
            ambient[at + 2]! += b * energy;
          }
        }
        if (steps >= REACH) continue;
        const visit = (nx: number, nz: number, edge: Edge) => {
          if (edge === Edge.wall || reached.has(`${nx},${nz}`)) return;
          reached.add(`${nx},${nz}`);
          queue.push([nx, nz, steps + (edge === Edge.doorway ? 3 : 1)]);
        };
        visit(x + 1, z, here.east);
        visit(x - 1, z, cell(x - 1, z).east);
        visit(x, z + 1, here.north);
        visit(x, z - 1, cell(x, z - 1).north);
      }
    }
  }
  return ambient;
}

await test('a flood that stops where it can no longer reach the chunk leaves the same light', () => {
  for (const seed of [7, 2026]) {
    const plan = createMaze(seed);
    const sample = createSampler(plan);
    for (let chunkZ = -3; chunkZ <= 2; chunkZ++) {
      for (let chunkX = -3; chunkX <= 2; chunkX++) {
        const x = chunkX * CHUNK_CELLS;
        const z = chunkZ * CHUNK_CELLS;
        assert.deepEqual(
          bounceLight(sample, x, z).ambient,
          plainBounce(sample, x, z),
          `chunk ${chunkX},${chunkZ} of maze ${seed}`
        );
      }
    }
  }
});

await test('one sampler hands every chunk the cells it would have built alone', () => {
  const plan = createMaze(11);
  for (let turn = 0; turn < 4; turn++) {
    // The game starts a sampler afresh whenever the anteroom changes.
    const sample = createSampler(plan);
    for (let z = -20; z < 12; z++) {
      for (let x = -14; x < 14; x++) assert.deepEqual(sample(x, z), cellAt(plan, x, z));
    }
    assert.equal(sample(3, -5), sample(3, -5));
    plan.cycleAnteroom();
  }
});

await test('a cell too far out for the sampler to keep is still built', () => {
  const plan = createMaze(11);
  const sample = createSampler(plan);
  assert.deepEqual(sample(400000, -400000), cellAt(plan, 400000, -400000));
});

const places = (world: ReturnType<typeof createWorld>) =>
  new Set(
    Array.from(world.query(Chunk), (entity) => {
      const { x, z } = entity.get(Chunk)!;
      return `${x},${z}`;
    })
  );

await test('ground left behind is let go a little each frame, and all of it after a jump', async () => {
  const world = createWorld(await createPhysics(), 7);
  try {
    let time = 0;
    const frame = () => runSchedule(world, (time += 1000 / 60));
    for (let i = 0; i < 80; i++) frame();
    const around = (2 * LOAD_RADIUS + 1) ** 2;
    assert.equal(places(world).size, around);

    // Two chunks on, one row of seven is further behind than the maze keeps.
    playerActions(world).teleport([1.2 + 2 * CHUNK_SIZE, 0, 1.1], 0);
    let most = 0;
    let gone = 0;
    for (let i = 0; i < 80; i++) {
      const before = places(world);
      frame();
      const after = places(world);
      const left = [...before].filter((place) => !after.has(place)).length;
      most = Math.max(most, left);
      gone += left;
    }
    assert.equal(gone, 2 * LOAD_RADIUS + 1);
    assert.equal(most, 2);
    assert.equal(places(world).size, around + 2 * LOAD_RADIUS + 1);

    // Far enough that nothing loaded is near: it all goes in the frame that sees it.
    playerActions(world).teleport([40 * CHUNK_SIZE, 0, 0], 0);
    frame();
    assert.equal(places(world).size, 1);
  } finally {
    world.destroy();
  }
});

await test('a change of anteroom leaves alone the chunks it does not change', async () => {
  const world = createWorld(await createPhysics(), 7);
  try {
    let time = 0;
    for (let i = 0; i < 80; i++) runSchedule(world, (time += 1000 / 60));
    const plans = () =>
      new Map(
        Array.from(world.query(Chunk, ChunkCells), (entity) => {
          const { x, z } = entity.get(Chunk)!;
          return [`${x},${z}`, entity.get(ChunkCells)!] as const;
        })
      );
    const before = plans();
    levelActions(world).cycleAnteroom();
    const after = plans();
    assert.equal(after.size, before.size);
    let changed = 0;
    for (const [place, plan] of after) {
      const was = before.get(place)!;
      if (plan === was) continue;
      changed++;
      // Whatever was replaced really is different, in its cells or in its light.
      const same =
        JSON.stringify(plan.cells) === JSON.stringify(was.cells) &&
        plan.ambient.every((value, i) => value === was.ambient[i]);
      assert.ok(!same, `chunk ${place} was replaced by its equal`);
    }
    assert.ok(changed > 0 && changed < 9, `${changed} chunks changed`);
    // And every chunk holds what loading it now would give.
    const sample = createSampler(world.get(FloorPlan)!);
    for (const [place, plan] of after) {
      const [x, z] = place.split(',').map(Number) as [number, number];
      assert.deepEqual(
        plan.ambient,
        bounceLight(sample, x * CHUNK_CELLS, z * CHUNK_CELLS).ambient,
        `light of chunk ${place}`
      );
      plan.cells.forEach((cell, index) =>
        assert.deepEqual(
          cell,
          sample(x * CHUNK_CELLS + (index % CHUNK_CELLS), z * CHUNK_CELLS + Math.floor(index / 8))
        )
      );
    }
  } finally {
    world.destroy();
  }
});
