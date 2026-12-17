/// <reference types="node" />
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createPacer } from '../src/frontends/pace.ts';

const REFRESH = 1000 / 60;

/** Feeds a pacer the given intervals and returns the steps its clock took. */
function pace(intervals: number[], start = 5000) {
  const pacer = createPacer();
  let now = start;
  let shown = pacer.frame(now);
  return intervals.map((interval) => {
    const before = shown;
    shown = pacer.frame((now += interval));
    return shown - before;
  });
}

/** The same uneven numbers on every run, between -1 and 1. */
function createNoise(seed = 7) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x80000000 - 1;
  };
}

/** Frames that land on every refresh, stamped up to `wander` ms off and rounded to whole ms. */
function stamp(frames: number, wander: number, refreshes: (frame: number) => number = () => 1) {
  const noise = createNoise();
  const intervals: number[] = [];
  let ideal = 0;
  let last = 0;
  for (let frame = 0; frame < frames; frame++) {
    ideal += refreshes(frame) * REFRESH;
    const stamped = Math.round(ideal + noise() * wander);
    intervals.push(stamped - last);
    last = stamped;
  }
  return intervals;
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Frames stamped exactly one interval apart. */
const steady = (frames: number, interval: number) => Array.from({ length: frames }, () => interval);

await test('even frames pass through as they are', () => {
  for (const refresh of [1000 / 120, REFRESH, 1000 / 30]) {
    for (const step of pace(steady(240, refresh))) {
      assert.ok(Math.abs(step - refresh) < 1e-6, `${step} is not ${refresh}`);
    }
  }
});

await test('frames stamped unevenly step the world evenly', () => {
  // What Safari on a phone reports at a steady 60 frames a second.
  const intervals = stamp(600, 3);
  assert.ok(Math.max(...intervals) - Math.min(...intervals) >= 10);
  const steps = pace(intervals);
  const settled = steps.slice(60);
  for (const step of settled) assert.ok(Math.abs(step - REFRESH) < 0.7, `a step of ${step} ms`);
  // The even clock keeps up with the real one.
  assert.ok(Math.abs(sum(steps) - sum(intervals)) < REFRESH);
});

await test('a missed refresh is a step of two', () => {
  const steps = pace(stamp(600, 3, (frame) => (frame > 100 && frame % 50 === 0 ? 2 : 1)));
  for (let frame = 101; frame < 600; frame++) {
    const expected = frame % 50 === 0 ? 2 * REFRESH : REFRESH;
    assert.ok(Math.abs(steps[frame]! - expected) < 0.7, `frame ${frame} stepped ${steps[frame]}`);
  }
});

await test('frames that miss every other refresh still keep time', () => {
  // Forty frames a second on a 60 Hz display: one refresh, then two.
  const intervals = stamp(600, 3, (frame) => 1 + (frame % 2));
  const steps = pace(intervals);
  for (let frame = 100; frame < 600; frame++) {
    assert.ok(Math.abs(steps[frame]! - (1 + (frame % 2)) * REFRESH) < 0.7);
  }
  assert.ok(Math.abs(sum(steps) - sum(intervals)) < REFRESH);
});

await test('the clock follows a display that changes its rate', () => {
  const intervals = [...stamp(300, 2), ...steady(300, 1000 / 120)];
  const steps = pace(intervals);
  for (const step of steps) assert.ok(step > 0);
  for (const step of steps.slice(-200)) assert.ok(Math.abs(step - 1000 / 120) < 0.3);
});

await test('a pause passes through and is not paid back', () => {
  const steps = pace([...stamp(120, 3), 4000, ...steady(120, REFRESH)]);
  assert.ok(Math.abs(steps[120]! - 4000) < 1e-6);
  for (const step of steps.slice(121)) assert.ok(Math.abs(step - REFRESH) < 0.7, `${step}`);
});
