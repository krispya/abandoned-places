import type { vec3 } from 'math';
import { DARK, SHAFT } from './config.ts';

// The way down, worked out along the floor of the chute: metres left to its foot, metres over its
// floor, and z. Knocked clear of the sides, the slide falls freely until it meets one again.
const GRAVITY = 9.81;
const [ACROSS, DOWN] = [Math.sin(SHAFT.lean), Math.cos(SHAFT.lean)];
/** How fast it falls back to the floor. */
const PRESS = GRAVITY * ACROSS;
/** How fast it gathers speed. The carpet holds it back until the last knock throws it clear. */
const DRAG = 5.1;
const PULL = GRAVITY * DOWN - DRAG;
/** Already on its way before the light appears. */
const SPEED = 6.5;
/** How far up the slope the last knock is. */
const LAST = 3.1;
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

/**
 * Bumps in the carpet to begin with. They throw it further up the sides every time, until it is
 * knocked off the ceiling, one side, the floor and the other side, ever faster.
 */
const COURSE: readonly Knock[] = [
  {
    after: 0.85,
    over: 0.4,
    z: 1.82,
    keep: 0.99,
    against: 'carpet',
    weight: 0.2,
    jolt: [0.1, 0.02, -0.06],
    twist: [0, 0.02, -0.08],
  },
  {
    after: 0.36,
    over: 0.4,
    z: 1.6,
    keep: 0.99,
    against: 'carpet',
    weight: 0.3,
    jolt: [0.15, 0.04, 0.12],
    twist: [0.01, -0.04, 0.2],
  },
  {
    after: 0.4,
    over: 0.62,
    z: 1.96,
    keep: 0.98,
    against: 'paper',
    weight: 0.35,
    jolt: [0.04, -0.16, 0.22],
    twist: [-0.01, 0.04, -0.28],
  },
  {
    after: 0.37,
    over: 0.4,
    z: 1.66,
    keep: 0.98,
    against: 'carpet',
    weight: 0.45,
    jolt: [0.26, 0.05, -0.2],
    twist: [0.01, 0, 0.12],
  },
  {
    after: 0.34,
    over: 0.8,
    z: 1.52,
    keep: 0.97,
    against: 'paper',
    weight: 0.55,
    jolt: [0.06, 0.3, -0.36],
    twist: [0, 0.03, -0.2],
  },
  {
    after: 0.34,
    over: 0.38,
    z: 1.76,
    keep: 0.97,
    against: 'carpet',
    weight: 0.65,
    jolt: [0.44, 0.08, -0.24],
    twist: [0.03, -0.01, 0.14],
  },
  {
    after: 0.33,
    over: 1.42,
    z: 1.94,
    keep: 0.96,
    against: 'paper',
    weight: 0.75,
    jolt: [-0.48, -0.24, 0.6],
    twist: [-0.05, -0.05, 0.4],
  },
  {
    after: 0.32,
    over: 0.85,
    z: 1.54,
    keep: 0.96,
    against: 'paper',
    weight: 0.85,
    jolt: [0.14, 0.5, -0.8],
    twist: [0.02, 0.08, -0.62],
  },
  {
    after: 0.27,
    over: 0.38,
    z: 1.72,
    keep: 0.95,
    against: 'carpet',
    weight: 0.9,
    jolt: [0.58, -0.16, 0.5],
    twist: [0.04, -0.02, 0.38],
  },
  {
    after: 0.3,
    over: 1.05,
    z: 1.92,
    keep: 0.62,
    against: 'paper',
    weight: 1,
    jolt: [0.16, -0.5, 0.7],
    twist: [0, 0, 0],
  },
];
/** The last knock throws it at the hole. */
const HOLE = { after: 0.36, over: 0.5, z: 1.6, keep: 1 };

/** One stretch of the way, from a knock or from the top. */
type Leg = {
  start: number;
  left: number;
  over: number;
  z: number;
  speed: number;
  rise: number;
  drift: number;
  pull: number;
};
const legs: Leg[] = [];
{
  let [start, left, over, z, speed] = [DARK, 0, COURSE[0]!.over, 1.7, SPEED];
  for (const next of [...COURSE, HOLE]) {
    const { after } = next;
    // The first stretch stays on the floor.
    const rise = legs.length ? (next.over - over) / after + (PRESS * after) / 2 : 0;
    const pull = next === HOLE ? PULL + DRAG : PULL;
    legs.push({ start, left, over, z, speed, rise, drift: (next.z - z) / after, pull });
    left -= after * (speed + (pull * after) / 2);
    speed = next.keep * (speed + pull * after);
    [start, over, z] = [start + after, next.over, next.z];
  }
  // Start as far up as it takes for the last knock to come where it should.
  const up = LAST - legs.at(-1)!.left;
  for (const leg of legs) leg.left += up;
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

/** Where the slide has got to. In the dark it is already coming down. */
export function ride(out: vec3.Vec3, age: number) {
  const time = Math.min(age, IMPACT);
  const leg = legs.findLast(({ start }) => time >= start) ?? legs[0]!;
  const t = time - leg.start;
  const left = leg.left - t * (leg.speed + (leg.pull * t) / 2);
  let { over, z } = leg;
  if (leg === legs[0]) {
    // Just over the carpet, rattling with the speed.
    z += leg.drift * Math.max(0, t);
    over += 0.006 * Math.sin(47 * t);
    z += 0.006 * Math.sin(61 * t);
  } else {
    over += leg.rise * t - (PRESS * t * t) / 2;
    z += leg.drift * t;
  }
  out[0] = SHAFT.foot + left * ACROSS - over * DOWN;
  out[1] = SHAFT.ceiling + left * DOWN + over * ACROSS;
  out[2] = z;
  return out;
}

/** How much speed there is to feel, from 0 to 1: more all the way down, and gone on the carpet. */
export function rush(age: number) {
  const run = Math.min(1, Math.max(0, (age - DARK) / (last.start - DARK)));
  const stop = Math.min(1, Math.max(0, (IMPACT - age) / (IMPACT - EXIT)));
  return run * stop;
}

/** How far the knocks have turned the head from facing straight down the slope. */
export function tumble(out: vec3.Vec3, age: number) {
  const run = Math.max(0, age - DARK);
  out[0] = 0.03 * Math.sin(4.2 * run);
  out[1] = 0.04 * Math.sin(2.6 * run);
  out[2] = 0.09 * Math.sin(3.3 * run);
  // Everything shakes, harder the faster it goes.
  const shake = 0.003 + 0.009 * rush(age);
  out[0] += shake * Math.sin(71 * run);
  out[2] += shake * Math.sin(57 * run);
  for (const { at, jolt, twist } of KNOCKS) {
    const t = age - at;
    if (t <= 0) break;
    const shock = Math.sin(11 * t) * Math.exp(-5 * t);
    const turn = 1 - Math.exp(-6 * t);
    for (let i = 0; i < 3; i++) out[i]! += jolt[i]! * shock + twist[i]! * turn;
  }
  return out;
}
