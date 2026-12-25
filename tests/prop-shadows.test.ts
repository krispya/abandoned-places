/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createWorld } from 'koota';
import { createShadowPlan, type Reach } from '../src/frontends/webgpu/prop-shadows.ts';
import { CELL, CHUNK_CELLS, cellAt } from '../src/level/maze.ts';
import { Chunk, ChunkCells, Model } from '../src/level/traits.ts';
import { WorldMatrix } from '../src/spatial/traits.ts';

const panel = cellAt({ seed: 47 }, 0, 0);
function fixture(outdoors = false, pace = 1) {
  const world = createWorld();
  const plan = createShadowPlan(pace);
  const size = CHUNK_CELLS ** 2;
  for (const x of [-1, 0])
    for (const z of [-1, 0]) {
      const cells = Array.from({ length: size }, () => ({ ...panel }));
      if (outdoors) cells[1]!.height = 0;
      world.spawn(Chunk({ x, z }), ChunkCells({ cells, ambient: new Float32Array(size * 4) }));
    }
  function prop(x: number, z: number) {
    return world.spawn(
      Model,
      WorldMatrix({ value: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, z, 1] })
    );
  }
  return {
    world,
    prop,
    frame: (depth = 0, reach?: Reach) => plan(world, 1, 0, 0, depth, 0, reach),
  };
}

await test('every nearby panel, the window and sun have disjoint depth tiles', () => {
  const { world, prop, frame } = fixture(true);
  try {
    for (let z = -4; z <= 4; z += 2)
      for (let x = -4; x <= 4; x += 2) prop((x + 0.5) * CELL, (z + 0.5) * CELL);
    const { sources, sizes } = frame();
    assert.equal(sizes.length, 27);
    for (let i = 0; i < sizes.length; i++) {
      assert.ok(sizes[i]! > 0);
      const u = sources[i * 8 + 4]!,
        v = sources[i * 8 + 5]!,
        width = sources[i * 8 + 6]!;
      assert.ok(u >= 0 && v >= 0 && width > 0 && u + width <= 1.000001 && v + width <= 1.000001);
      for (let j = 0; j < i; j++) {
        const a = sources[j * 8 + 4]!,
          b = sources[j * 8 + 5]!,
          w = sources[j * 8 + 6]!;
        assert.ok(
          u + width <= a + 1e-6 || v + width <= b + 1e-6 || a + w <= u + 1e-6 || b + w <= v + 1e-6
        );
      }
    }
  } finally {
    world.destroy();
  }
});

await test('static indoor maps survive light flicker and update on movement or removal', () => {
  const { world, prop, frame } = fixture();
  try {
    const chair = prop(0, 0);
    assert.ok(frame().upload > 0);
    for (const entity of world.query(ChunkCells))
      for (const cell of entity.get(ChunkCells)!.cells) cell.intensity *= 0.2;
    assert.equal(frame(0.2).upload, 0);
    chair.set(WorldMatrix, { value: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1] });
    assert.ok(frame(0.2).upload > 0);
    assert.equal(frame(0.2).upload, 0);
    chair.destroy();
    const empty = frame(0.2);
    assert.ok(empty.sizes.every((n) => n === 0));
    for (let i = 6; i < empty.sources.length; i += 8) assert.equal(empty.sources[i], 0);
  } finally {
    world.destroy();
  }
});

await test('at a slower pace moving shadows are drawn every other frame and the last one always is', () => {
  const { world, prop, frame } = fixture(false, 2);
  try {
    const cart = prop(0, 0);
    const move = (y: number) =>
      cart.set(WorldMatrix, { value: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, y, 0, 1] });
    assert.ok(frame().upload > 0);
    const drawn = [1, 2, 3, 4].map((y) => (move(y), frame().upload > 0));
    assert.deepEqual(drawn, [false, true, false, true]);
    move(5);
    assert.equal(frame().upload, 0);
    const last = frame();
    assert.ok(last.upload > 0);
    assert.equal(last.data[13], 5);
    assert.equal(frame().upload, 0);
  } finally {
    world.destroy();
  }
});

await test('a prop is drawn only for the panels that can light it', () => {
  const { world, prop, frame } = fixture();
  try {
    prop(0.2, 0.2);
    const all = frame().sizes.reduce((sum, n) => sum + n, 0);
    const lists = {
      panelsAt: (_x: number, _z: number, _radius: number, visit: (x: number, z: number) => void) => {
        visit(0, 0);
        // The same panel again, from the next square along.
        visit(0, 0);
      },
    };
    const { sizes, sources } = frame(0, { lists, radii: [0.7] });
    const panels = Array.from(sizes).slice(2);
    assert.ok(all > 1);
    assert.equal(
      panels.reduce((sum, n) => sum + n, 0),
      1
    );
    const lit = 2 + panels.indexOf(1);
    assert.ok(Math.hypot(sources[lit * 8]! - 0.2, sources[lit * 8 + 2]! - 0.2) < 2 * CELL);
  } finally {
    world.destroy();
  }
});

await test('a changing sun invalidates outdoor shadow maps', () => {
  const { world, prop, frame } = fixture(true);
  try {
    prop(0, 0);
    assert.ok(frame(0.42).upload > 0);
    assert.equal(frame(0.42).upload, 0);
    assert.ok(frame(0.43).upload > 0);
  } finally {
    world.destroy();
  }
});

await test('a missing fixture casts sun shadows instead of panel shadows', () => {
  const { world, prop, frame } = fixture();
  try {
    prop(0, 0);
    for (const entity of world.query(ChunkCells, Chunk)) {
      const { x, z } = entity.get(Chunk)!;
      if (x === 0 && z === 0) entity.get(ChunkCells)!.cells[0]!.light = -1;
    }
    const { sizes } = frame();
    assert.equal(sizes[0], 1);
    assert.equal(sizes[2 + 2 * 5 + 2], 0);
  } finally {
    world.destroy();
  }
});
