/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createGovernor } from '../src/frontends/webgpu/governor.ts';
import {
  FULL,
  MOBILE,
  getPixelRatio,
  getRenderSize,
  getStepCost,
} from '../src/frontends/webgpu/quality.ts';

/** Feeds a governor windows of sixty frames at a steady interval and returns the step it ends on. */
function run(
  governor: ReturnType<typeof createGovernor>,
  clock: { now: number },
  interval: number,
  windows: number,
  gpu?: number
) {
  for (let i = 0; i < windows * 60; i++) {
    if (gpu !== undefined) governor.work(gpu);
    governor.frame((clock.now += interval));
  }
  return governor.step;
}

const SMOOTH = 1000 / 60;
/** Four steps, each half the work of the one before. */
const HALVING = [8, 4, 2, 1];

await test('a laptop keeps its 1440p buffer and a phone stops at twice its CSS size', () => {
  // A 14 inch MacBook Pro, then an iPhone 16 held sideways and upright.
  assert.equal(Math.round(1512 * getPixelRatio(FULL, 1512, 982, 2)), 2217);
  assert.equal(getPixelRatio(MOBILE, 852, 393, 3, 0), 2);
  assert.equal(getPixelRatio(MOBILE, 393, 852, 3, 0), 2);
  // The last steps draw a smaller buffer for the browser to stretch.
  assert.equal(getPixelRatio(MOBILE, 852, 393, 3, MOBILE.steps.length - 1), 1.5);
  // A tablet is held to 1080p however dense its screen is.
  assert.equal(Math.round(1024 * getPixelRatio(MOBILE, 1366, 1024, 2, 0)), 1080);
  assert.deepEqual(getRenderSize(1704, 786, 1.5), [1136, 524]);
  assert.deepEqual(getRenderSize(1, 1, 2), [1, 1]);
});

await test('every tier asks the shaders for tap counts their spiral can supply', () => {
  for (const tier of [FULL, MOBILE]) {
    // Four of the blocker taps stay close in. The spiral has 32 for the rest, and for the filter.
    assert.ok(tier.blockerTaps >= 5 && tier.blockerTaps <= 36);
    assert.ok(tier.filterTaps >= 1 && tier.filterTaps <= 32);
    assert.ok(tier.contactTaps >= 1 && tier.contactTaps <= 9);
  }
});

await test('each step of the mobile ladder is less work than the one before', () => {
  const costs = MOBILE.steps.map(getStepCost);
  assert.ok(MOBILE.step < costs.length);
  assert.ok(MOBILE.steps.every((step) => step.ratio > 1));
  assert.ok(costs.every((cost, i) => i === 0 || cost < costs[i - 1]!));
  assert.equal(FULL.steps.length, 0);
});

/** A governor that has seen its first frame, so that sixty more fill a window. */
function begin(costs: number[], start: number) {
  const clock = { now: 0 };
  const governor = createGovernor(costs, start);
  governor.frame((clock.now += SMOOTH));
  return { clock, governor };
}

await test('late frames lower the resolution within half a second and smooth ones hold it', () => {
  const { clock, governor } = begin(HALVING, 1);
  // The GPU is busy for most of each refresh, so there is no room to climb.
  assert.equal(run(governor, clock, SMOOTH, 10, 14), 1);
  // One frame in six misses its refresh.
  for (let i = 0; i < 36; i++) governor.frame((clock.now += i % 6 ? SMOOTH : 2 * SMOOTH));
  assert.equal(governor.step, 2);
  assert.equal(run(governor, clock, 33.4, 1, 20), 3);
  assert.equal(run(governor, clock, 33.4, 20, 20), 3);
});

await test('a hidden tab or a long stall is not mistaken for a slow frame rate', () => {
  const { clock, governor } = begin(HALVING, 1);
  for (let i = 0; i < 400; i++) governor.frame((clock.now += i % 3 ? SMOOTH : 400));
  assert.equal(governor.step, 1);
});

await test('the resolution climbs only as far as the measured GPU time leaves room for', () => {
  const { clock, governor } = begin(HALVING, 3);
  // Two milliseconds here is four at the next step and eight at the one after: both fit.
  assert.equal(run(governor, clock, SMOOTH, 4, 2), 3);
  assert.equal(run(governor, clock, SMOOTH, 1, 2), 2);
  assert.equal(run(governor, clock, SMOOTH, 5, 4), 1);
});

await test('a GPU that reads as spent is only doubted after half a minute of smooth frames', () => {
  const { clock, governor } = begin(HALVING, 1);
  // Safari reports a whole refresh for every frame, however little the GPU did.
  assert.equal(run(governor, clock, SMOOTH, 29, 16.7), 1);
  assert.equal(run(governor, clock, SMOOTH, 1, 16.7), 0);
});

await test('a climb that has to be undone is tried again only after twice as long', () => {
  const { clock, governor } = begin(HALVING, 2);
  assert.equal(run(governor, clock, SMOOTH, 5, 3), 1);
  for (let i = 0; i < 6; i++) governor.frame((clock.now += 33.4));
  assert.equal(governor.step, 2);
  assert.equal(run(governor, clock, SMOOTH, 9, 3), 2);
  assert.equal(run(governor, clock, SMOOTH, 1, 3), 1);
});

await test('a display held to thirty frames a second does not cost resolution', () => {
  const { clock, governor } = begin(HALVING, 2);
  // Every frame is late, but the GPU is idle for most of each one.
  assert.ok(run(governor, clock, 33.4, 30, 7) <= 2);
});

await test('a finer step the GPU times do not vouch for is tried after a longer smooth spell', () => {
  const { clock, governor } = begin(HALVING, 2);
  assert.equal(run(governor, clock, SMOOTH, 14), 2);
  assert.equal(run(governor, clock, SMOOTH, 1), 1);
  // Ten milliseconds here would be twenty there, on paper.
  assert.equal(run(governor, clock, SMOOTH, 14, 10), 1);
  assert.equal(run(governor, clock, SMOOTH, 1, 10), 0);
});
