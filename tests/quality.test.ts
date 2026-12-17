/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createGovernor } from '../src/frontends/webgpu/governor.ts';
import { FULL, MOBILE, getPixelRatio, getRenderSize } from '../src/frontends/webgpu/quality.ts';

/** Feeds a governor frames at a steady interval and returns the step it ends on. */
function run(
  governor: ReturnType<typeof createGovernor>,
  clock: { now: number },
  interval: number,
  seconds: number
) {
  const end = clock.now + seconds * 1000;
  while (clock.now < end) governor.frame((clock.now += interval));
  return governor.step;
}

await test('a laptop keeps its 1440p buffer and a phone stops at twice its CSS size', () => {
  // A 14 inch MacBook Pro, then an iPhone 16 held sideways and upright.
  assert.equal(Math.round(1512 * getPixelRatio(FULL, 1512, 982, 2)), 2217);
  assert.equal(getPixelRatio(MOBILE, 852, 393, 3), 2);
  assert.equal(getPixelRatio(MOBILE, 393, 852, 3), 2);
  // A tablet is held to 1080p however dense its screen is.
  assert.equal(Math.round(1024 * getPixelRatio(MOBILE, 1366, 1024, 2)), 1080);
  assert.deepEqual(getRenderSize(1704, 786, 1.5), [1136, 524]);
  assert.deepEqual(getRenderSize(1, 1, 2), [1, 1]);
});

await test('every mobile step asks the shaders for tap counts they can spread over the disk', () => {
  for (const tier of [FULL, MOBILE]) {
    assert.ok([6, 8, 12].includes(tier.blockerTaps));
    assert.equal(16 % tier.filterTaps, 0);
    assert.ok(tier.contactTaps >= 1 && tier.contactTaps <= 9);
    assert.ok(tier.ratios.every((ratio, i) => ratio > 1 && ratio > (tier.ratios[i - 1] ?? 1)));
    assert.ok(tier.ratios.length === 0 || tier.ratio < tier.ratios.length);
  }
});

await test('late frames lower the resolution within two seconds and smooth ones hold it', () => {
  const clock = { now: 0 };
  const governor = createGovernor(4, 1);
  assert.equal(run(governor, clock, 1000 / 60, 5), 1);
  // Every other frame misses its refresh.
  assert.equal(run(governor, clock, 25, 2.4), 2);
  assert.equal(run(governor, clock, 33.4, 60), 3);
});

await test('a hidden tab or a long stall is not mistaken for a slow frame rate', () => {
  const clock = { now: 0 };
  const governor = createGovernor(4, 1);
  for (let i = 0; i < 400; i++) governor.frame((clock.now += i % 3 ? 1000 / 60 : 400));
  assert.equal(governor.step, 1);
});

await test('the resolution climbs back after a smooth spell and waits longer once that fails', () => {
  const clock = { now: 0 };
  const governor = createGovernor(4, 2);
  const smooth = 1000 / 60;
  // Fifteen smooth seconds earn one finer step.
  assert.equal(run(governor, clock, smooth, 14), 2);
  assert.equal(run(governor, clock, smooth, 2), 1);
  // The finer step runs late until it is undone, and the next attempt takes twice as long.
  assert.equal(run(governor, clock, 33.4, 1.2), 2);
  assert.equal(run(governor, clock, smooth, 20), 2);
  assert.equal(run(governor, clock, smooth, 13), 1);
});
