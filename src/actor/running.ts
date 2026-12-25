import type { Direction } from '../director/traits.ts';
import { CELL, Edge, type Layout } from '../level/layout.ts';
import { bearing, distance, type Point } from './route.ts';
import type { Walk } from './traits.ts';

/** Metres of clear floor worth starting to run for, and how much of it is left for slowing down. */
const WORTHWHILE = 6;
const SLOWING = 2.7;

/** The doorways and stairs between two neighbouring points, which want some care. */
function threshold(plan: Layout, a: Point, b: Point) {
  const ax = Math.floor(a.x / CELL),
    az = Math.floor(a.z / CELL),
    bx = Math.floor(b.x / CELL),
    bz = Math.floor(b.z / CELL);
  return (
    !!plan.at(bx, bz).descent ||
    (ax !== bx && plan.at(Math.min(ax, bx), az).east === Edge.doorway) ||
    (az !== bz && plan.at(bx, Math.min(az, bz)).north === Edge.doorway)
  );
}

/** How far they can go straight on before a bend, a doorway or a stair. */
export function stretchAhead(plan: Layout, start: Point, path: Point[]) {
  let from = start;
  let length = 0;
  let way: number | undefined;
  for (const [i, to] of path.entries()) {
    const span = distance(from, to);
    // A point almost underfoot says nothing about where they are heading.
    if (span < 0.6 && i < path.length - 1) continue;
    const heading = bearing(from, to);
    way ??= heading;
    if (Math.cos(heading - way) < 0.93) break;
    const pieces = Math.max(1, Math.ceil((2 * span) / CELL));
    let before = from;
    for (let piece = 1; piece <= pieces; piece++) {
      const t = piece / pieces;
      const at = { x: from.x + t * (to.x - from.x), z: from.z + t * (to.z - from.z) };
      if (threshold(plan, before, at)) return length + ((piece - 1) / pieces) * span;
      before = at;
    }
    length += span;
    from = to;
  }
  return length;
}

// A scare interrupts an inspection. Give it a beat before breaking into a run,
// then wait for a straight stretch long enough to take two strides.
function flight(walk: Walk, fear: number, canRun: boolean, delta: number, roll: () => number) {
  walk.recover = Math.max(0, walk.recover - delta);
  if (walk.flight > 0) {
    walk.flight = fear < 0.32 ? 0 : Math.max(0, walk.flight - delta);
    if (!walk.flight) walk.recover = 1.6 + 2.3 * roll();
  } else if (!walk.recover) {
    walk.alarm = Math.min(1, Math.max(0, walk.alarm + delta * (fear - 0.51) * 3));
    if (walk.alarm === 1 && canRun) {
      walk.flight = 3.1 + 2.5 * roll() + fear;
      walk.alarm = 0;
    }
  }
  return walk.flight > 0 && canRun;
}

// With a long way clear ahead and little on their mind, the urge to run builds up. They give in to
// it for a few seconds, until the way narrows, something wants a look or they are out of breath.
function dash(
  walk: Walk,
  { tension, interest, mystery }: Direction,
  stretch: number,
  delta: number,
  roll: () => number
) {
  const careful = tension > 0.4 || interest > 0.85;
  if (walk.dash > 0) {
    walk.dash = Math.max(0, walk.dash - delta);
    const { stop, directed } = walk.focus ?? {};
    if (careful || stop || directed || stretch < SLOWING || walk.stalled > 0.8) walk.dash = 0;
    if (!walk.dash) walk.rest = 5 + 8 * roll();
  } else {
    walk.rest = Math.max(0, walk.rest - delta);
    if (walk.rest || careful || walk.focus || walk.stalled > 0.6 || stretch < WORTHWHILE)
      return false;
    const ease = (1 - interest) * (1 - mystery) * Math.max(0, 1 - 2.5 * tension);
    walk.urge += 7 * ease * delta;
    if (walk.urge >= 1) {
      walk.urge = 0;
      walk.dash = 3 + 4 * roll();
    }
  }
  return walk.dash > 0;
}

/**
 * Whether to run, out of fear or for the ease of it. Returns the blend from a walk to a run. It
 * comes on over a few strides and goes the same way, where a frightened body is quicker.
 */
export function run(
  walk: Walk,
  direction: Direction,
  scared: boolean,
  /** Whether there is room to bolt, and metres to go straight on if they are free to choose. */
  open: boolean,
  stretch: number,
  delta: number,
  roll: () => number
) {
  const fleeing = flight(walk, direction.fear, open, delta, roll);
  if (scared) walk.dash = 0;
  const running = fleeing || (!scared && dash(walk, direction, stretch, delta, roll));
  const urgent = walk.flight > 0 || walk.recover > 0;
  const rate = running ? (urgent ? 3.2 : 1.5) : urgent ? 7.5 : 2.4;
  walk.run += ((running ? 1 : 0) - walk.run) * (1 - Math.exp(-delta * rate));
  if (!running && walk.run < 0.004) walk.run = 0;
  // Four seconds of it leaves them short of breath, and it takes longer to get it back.
  const effort = walk.run > 0.5 ? delta / 4 : -delta / 6;
  walk.winded = Math.min(1, Math.max(0, walk.winded + effort));
  return walk.run;
}
