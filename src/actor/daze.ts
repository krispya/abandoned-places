import type { World } from 'koota';
import { SHAFT } from '../arrival/config.ts';
import { CELL, type Layout } from '../level/layout.ts';
import { survey, type Focus } from './attention.ts';
import { turnRate } from './gaze.ts';
import { bearing, clear, distance, wrap, type Point, type Position } from './route.ts';
import type { Walk } from './traits.ts';

/**
 * Someone who has just come through the ceiling. They wander about the room until the light past
 * the door flashes, and take it for something up in the hole. The next flash turns them to the
 * door. They watch the place out there change, doubt it, look behind them, and see it change again.
 */
export type Daze = {
  stage: 'room' | 'hole' | 'door' | 'doubt' | 'again';
  side: 1 | -1;
  /** Seconds since the place past the door changed before their eyes. */
  shock: number;
  /** What was past the door a moment ago. */
  outside: Layout['anteroom'];
};
export const beginDaze = (plan: Layout): Daze => ({
  stage: 'room',
  side: 1,
  shock: Infinity,
  outside: plan.anteroom,
});

/** Just inside the lip, where the light from the room still reaches. */
const HOLE = { x: SHAFT.center, y: SHAFT.ceiling - 0.035, z: CELL - 0.36 };
/** How long a flash takes to get through to them, and a changed room to sink in. */
const REACTION = 0.24;
const DISBELIEF = 1.9;

/** The nearest they can get to a place in one go. */
function towards(walk: Walk, eye: Position, goal: Point): Point {
  for (const t of [1, 0.6, 0.3]) {
    const step = { x: eye.x + t * (goal.x - eye.x), z: eye.z + t * (goal.z - eye.z) };
    if (clear(walk.probes, eye, step)) return step;
  }
  return { x: eye.x, z: eye.z };
}

/** Drop whatever the head was doing. The turn it was in runs out while the next begins. */
function startle(walk: Walk) {
  if (!walk.turn) return;
  const rate = turnRate(walk.turn);
  walk.yawRate += rate.yaw;
  walk.pitchRate += rate.pitch;
  walk.turn = undefined;
}

/** What to look at now, and where the feet are off to meanwhile. Nothing once they have come round. */
export function comeRound(
  world: World,
  walk: Walk,
  eye: Position,
  yaw: number,
  elapsed: number,
  delta: number,
  roll: () => number
): Focus | undefined {
  const daze = walk.daze!;
  const { room } = walk.plan.at(Math.floor(eye.x / CELL), Math.floor(eye.z / CELL));
  const door = { x: (room.x + room.width / 2) * CELL, y: 1.38, z: room.z * CELL };
  const facing = (point: Point) => Math.abs(wrap(bearing(eye, point) - yaw));
  const { side } = daze;

  const flashed = walk.flash >= REACTION && walk.flash - delta < REACTION;
  const sinking = daze.shock;
  daze.shock += delta;
  const changed = daze.outside !== walk.plan.anteroom;
  daze.outside = walk.plan.anteroom;
  const watching = facing(door) < 0.4;
  if (changed && watching) daze.shock = 0;

  function look(point: Position, goal: Point, haste = 1): Focus {
    return { point, stop: towards(walk, eye, goal), duration: Infinity, age: 0, side, haste };
  }
  /** Turn to the door and drift over to where the place past it opens up. */
  function watch(reach: number, aside: number) {
    startle(walk);
    walk.focus = look(door, { x: door.x + side * aside, z: door.z + reach }, 2);
  }

  if (daze.stage === 'room') {
    if (flashed && watching) {
      daze.stage = 'door';
      watch(2.2, 0.3);
    } else if (flashed) {
      daze.stage = 'hole';
      startle(walk);
      // Round it at a distance, out into the room, to see further up.
      const angle = bearing(eye, HOLE);
      const round = angle + 0.5 * (Math.sin(angle) < 0 ? -1 : 1);
      const reach = Math.min(2.6, distance(eye, HOLE) + 0.6);
      const goal = { x: HOLE.x + reach * Math.sin(round), z: HOLE.z + reach * Math.cos(round) };
      walk.focus = look(HOLE, goal, 2.4);
    } else if (!walk.focus || walk.focus.age >= walk.focus.duration) {
      if (roll() < 0.4) daze.side = side === 1 ? -1 : 1;
      walk.focus = survey(world, walk, eye, yaw, daze.side, door, roll);
    }
  } else if (daze.stage === 'hole') {
    if (flashed) {
      daze.stage = 'door';
      watch(2.2, 0.3);
    }
  } else if (daze.stage === 'door') {
    // Back off a step, eyes still on it.
    if (sinking < REACTION && daze.shock >= REACTION) {
      const away = distance(eye, door);
      const back = {
        x: eye.x + (0.5 * (eye.x - door.x)) / away,
        z: eye.z + (0.5 * (eye.z - door.z)) / away,
      };
      walk.focus = look(door, back);
    } else if (daze.shock >= DISBELIEF && daze.shock < Infinity) {
      daze.stage = 'doubt';
      const turned = yaw + side * 1.9;
      const goal = { x: eye.x - 0.3 * Math.sin(turned), z: eye.z - 0.3 * Math.cos(turned) };
      // Round over the shoulder, back to where they came in.
      walk.focus = look(HOLE, goal, 1.3);
    }
  } else if (daze.stage === 'doubt') {
    if (flashed) {
      daze.stage = 'again';
      watch(1.95, -0.4);
    }
  } else if (walk.focus!.age > 1.9) {
    walk.daze = undefined;
    walk.focus = undefined;
    walk.nextLook = walk.lookTime + 2.4;
    walk.nextGlance = walk.nextLook + 4;
    return;
  }

  const focus = walk.focus!;
  // A look only starts to count once the head has come round to it.
  const off = facing(focus.point);
  if (off < 0.35) focus.age += delta;
  // A few steps, a falter, a few more. They shuffle round after the head.
  const falter = 0.62 + 0.38 * Math.sin(1.9 * elapsed + 1.4 * Math.sin(0.83 * elapsed));
  const drawn = daze.stage === 'door' || daze.stage === 'again';
  const recoil = daze.stage === 'door' && daze.shock < DISBELIEF;
  const set = recoil
    ? Math.min(1, daze.shock / REACTION - 1)
    : Math.min(1, Math.max(0.45, (2 - off) / 0.9));
  focus.gait = Math.max(0, set) * (recoil ? 1.9 : (drawn ? 1.8 : 1.25) * falter * (1 - balk(walk)));
  return focus;
}

/** The start a flash gives them: the head goes up and back. */
export function flinch({ flash }: Walk) {
  const t = Math.min(10, Math.max(0, flash - 0.1) / 0.2);
  return t * t * Math.exp(2 - 2 * t);
}

/** And the feet stop for a moment. */
export const balk = ({ flash }: Walk) => 0.94 * Math.exp(-(((flash - 0.75) / 0.48) ** 2));
