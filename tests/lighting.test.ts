/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createProbePlan } from '../src/frontends/webgpu/lighting.ts';
import { CELL } from '../src/level/maze.ts';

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
