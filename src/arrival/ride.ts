import type { vec3 } from 'math';
import { DARK, SHAFT } from './config.ts';

// The way down, worked out along the floor of the chute: metres left to its foot, metres over its
// floor, and z. Thrown clear of the sides, the fall is free until it meets one again.
const GRAVITY = 9.81;
const [ACROSS, DOWN] = [Math.sin(SHAFT.lean), Math.cos(SHAFT.lean)];
/** How fast it gathers speed down the slope, and how fast it falls back to the floor. */
const PULL = GRAVITY * DOWN;
const PRESS = GRAVITY * ACROSS;
/** How far up the slope it starts. */
const TOP = 15.8;
const REST_HEIGHT = 0.15;

type Knock = {
  /** Seconds since the one before. */
  after: number;
  over: number;
  z: number;
  /** How much of its speed down the slope the slide keeps. */
  keep: number;
  against: 'carpet' | 'paper';
  weight: number;
  /** What it does to the head for a moment, then for good: pitch, yaw and roll. */
  jolt: readonly [number, number, number];
  twist: readonly [number, number, number];
};

/** From the first ridge in the carpet, off the ceiling, one side, the floor and the other side. */
const COURSE: readonly Knock[] = [
  {
    after: 0.86,
    over: 0.4,
    z: 1.74,
    keep: 0.76,
    against: 'carpet',
    weight: 0.55,
    jolt: [0.44, 0.08, -0.24],
    twist: [0.03, 0.02, -0.1],
  },
  {
    after: 0.37,
    over: 1.42,
    z: 1.94,
    keep: 0.72,
    against: 'paper',
    weight: 0.7,
    jolt: [-0.5, -0.24, 0.6],
    twist: [-0.05, -0.05, 0.4],
  },
  {
    after: 0.4,
    over: 0.85,
    z: 1.54,
    keep: 0.7,
    against: 'paper',
    weight: 0.8,
    jolt: [0.14, 0.5, -0.8],
    twist: [0.02, 0.08, -0.62],
  },
  {
    after: 0.31,
    over: 0.38,
    z: 1.72,
    keep: 0.62,
    against: 'carpet',
    weight: 0.85,
    jolt: [0.58, -0.16, 0.5],
    twist: [0.06, -0.02, 0.4],
  },
  {
    after: 0.38,
    over: 1.05,
    z: 1.95,
    keep: 0.66,
    against: 'paper',
    weight: 1,
    jolt: [0.16, -0.5, 0.7],
    twist: [0, 0, 0],
  },
];
/** The last knock throws it at the hole. */
const HOLE = { after: 0.5, over: 0.6, z: 1.55, keep: 1 };

/** One stretch of the way, from a knock or from the top. */
type Leg = {
  start: number;
  left: number;
  over: number;
  z: number;
  speed: number;
  rise: number;
  drift: number;
};
const legs: Leg[] = [];
{
  let [start, left, over, z, speed] = [DARK, TOP, COURSE[0]!.over, 1.7, 0];
  for (const next of [...COURSE, HOLE]) {
    const { after } = next;
    // The first stretch stays on the floor.
    const rise = legs.length ? (next.over - over) / after + (PRESS * after) / 2 : 0;
    legs.push({ start, left, over, z, speed, rise, drift: (next.z - z) / after });
    left -= after * (speed + (PULL * after) / 2);
    speed = next.keep * (speed + PULL * after);
    [start, over, z] = [start + after, next.over, next.z];
  }
}

/** When the slide is knocked about, against what and how hard. */
export const KNOCKS = COURSE.map((knock, i) => ({ ...knock, at: legs[i + 1]!.start }));

const last = legs.at(-1)!;
/** When the last throw has fallen to this height. */
function falls(height: number) {
  const speed = last.speed * DOWN - last.rise * ACROSS;
  const drop = SHAFT.ceiling + last.left * DOWN + last.over * ACROSS - height;
  return last.start + (Math.sqrt(speed ** 2 + 2 * GRAVITY * drop) - speed) / GRAVITY;
}
/** Out through the hole, and down on the carpet. */
export const EXIT = falls(SHAFT.ceiling);
export const IMPACT = falls(REST_HEIGHT);

/** Where the slide has got to. */
export function ride(out: vec3.Vec3, age: number) {
  const time = Math.min(Math.max(DARK, age), IMPACT);
  const leg = legs.findLast(({ start }) => time >= start)!;
  const t = time - leg.start;
  const left = leg.left - t * (leg.speed + (PULL * t) / 2);
  let { over, z } = leg;
  over += leg.rise * t;
  z += leg.drift * t;
  if (leg === legs[0]) {
    // Just over the carpet, rattling harder with the speed.
    over += 0.007 * t * Math.sin(47 * t);
    z += 0.007 * t * Math.sin(61 * t);
  } else over -= (PRESS * t * t) / 2;
  out[0] = SHAFT.foot + left * ACROSS - over * DOWN;
  out[1] = SHAFT.ceiling + left * DOWN + over * ACROSS;
  out[2] = z;
  return out;
}

/** How far the knocks have turned the head from facing straight down the slope. */
export function tumble(out: vec3.Vec3, age: number) {
  const run = Math.max(0, age - DARK);
  out[0] = 0.03 * Math.sin(4.2 * run);
  out[1] = 0.04 * Math.sin(2.6 * run);
  out[2] = 0.09 * Math.sin(3.3 * run);
  for (const { at, jolt, twist } of KNOCKS) {
    const t = age - at;
    if (t <= 0) break;
    const shock = Math.sin(11 * t) * Math.exp(-5 * t);
    const turn = 1 - Math.exp(-6 * t);
    for (let i = 0; i < 3; i++) out[i]! += jolt[i]! * shock + twist[i]! * turn;
  }
  return out;
}
