/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createProbePlan } from '../src/frontends/webgpu/lighting.ts';
import type { Color } from '../src/level/catalog.ts';
import { CELL, cellAt, createMaze, lightColor } from '../src/level/maze.ts';

const luminance = ([r, g, b]: Color) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

await test('office tubes keep their brightness and colour through anteroom changes', () => {
  const plan = createMaze(47);
  const office = () =>
    [lightColor(cellAt(plan, 0, 0).hue), lightColor(cellAt(plan, 0, -2).hue)] as const;
  const tubes = office();
  const [rear, door] = tubes;
  assert.ok(rear[0] > door[0] && rear[2] < door[2]);
  for (const tube of tubes) {
    assert.ok(Math.abs(luminance(tube) - luminance(lightColor(0))) < 1e-12);
  }
  for (let i = 0; i < 4; i++) {
    plan.cycleAnteroom();
    assert.deepEqual(office(), tubes);
  }
});

await test('gallery panels vary slightly around one shared light colour', () => {
  const plan = createMaze(47);
  const room = plan.wing(0, -3).anchor;
  const tubes = new Set<Color>();
  for (let z = room.z; z < room.z + room.length; z++) {
    for (let x = room.x; x < room.x + room.width; x++) {
      const cell = cellAt(plan, x, z);
      if (cell.light > 0) tubes.add(lightColor(cell.hue));
    }
  }
  const blues = Array.from(tubes, (color) => color[2]);
  const range = Math.max(...blues) - Math.min(...blues);
  assert.ok(range > 0 && range < 0.12);
  for (const tube of tubes) {
    assert.ok(Math.abs(luminance(tube) - luminance(lightColor(0))) < 1e-12);
  }
});

await test('the two ends of a folded tunnel have matching fluorescent tubes', () => {
  for (const seed of [9, 47, 137]) {
    const plan = createMaze(seed);
    const room = plan.wing(0, -2).anchor;
    const x = room.x + 3;
    const z = room.z + 4;
    for (const dx of [-2, 0, 2]) {
      const a = cellAt(plan, x + dx, z - 2);
      const b = cellAt(plan, x - dx, z + 2);
      assert.ok(a.light > 0 && b.light > 0);
      assert.equal(a.hue, b.hue);
    }
  }
});

await test('the probe volume tracks whole cells on both sides of the origin', () => {
  const plan = createProbePlan();
  const move = (x: number, z: number) => plan.refresh(x, z, 1, 0, 0);
  assert.ok(move(0, -2 * CELL));
  const [left, back] = plan.origin;
  assert.equal(move(CELL - 0.001, -CELL - 0.001), false);
  assert.ok(move(CELL, -CELL - 0.001));
  assert.deepEqual([...plan.origin], [left! + 1, back]);
  assert.ok(move(-0.001, -2 * CELL - 0.001));
  assert.deepEqual([...plan.origin], [left! - 1, back! - 1]);
});

await test('a new layout, reserve power and local outages refresh stationary probes', () => {
  const plan = createProbePlan();
  const power = (mains: number, outage = 0) => plan.refresh(1, -6, mains, outage, 0);
  assert.ok(power(1));
  assert.equal(power(1), false);
  plan.invalidate();
  assert.ok(power(1));
  assert.ok(power(0.0005));
  assert.equal(power(0.0005), false);
  assert.ok(power(1));
  assert.ok(power(1, 0.9));
  assert.equal(power(1, 0.9), false);
  assert.ok(power(1));
});

await test('the sky updates in steps during a gradual change in dream depth', () => {
  const plan = createProbePlan();
  const sky = (depth: number) => plan.refresh(0, 0, 1, 0, depth);
  assert.ok(sky(0.5));
  assert.equal(sky(0.501), false);
  assert.ok(sky(0.55));
});
