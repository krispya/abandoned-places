import type { World } from 'koota';
import { SHAFT } from '../arrival/config.ts';
import { Arrival } from '../arrival/traits.ts';
import { CELL, type Layout } from '../level/layout.ts';
import { survey, type Focus } from './attention.ts';
import { bearing, clear, distance, wrap, type Point, type Position } from './route.ts';
import type { Walk } from './traits.ts';

/**
 * Someone who has just come through the ceiling and is not ready to go anywhere yet. They look
 * round the room, back up at the hole, and then stand at the doorway until they have seen the
 * place past it change.
 */
export type Daze = {
  /** Looks at the room still to take before the one at the hole. */
  looks: number;
  stage: 'room' | 'hole' | 'door';
  /** The way they turn, all the way round. */
  side: 1 | -1;
  /** What was past the door a moment ago. */
  outside: Layout['anteroom'];
  /** Seconds since it changed before their eyes. */
  since: number;
};
export const beginDaze = (plan: Layout, side: 1 | -1): Daze => ({
  looks: 2,
  stage: 'room',
  side,
  outside: plan.anteroom,
  since: 0,
});

/** How long they take to reach their usual pace after that. */
export const SETTLE_SECONDS = 7;

/** Just inside the lip, where the light from the room still reaches. */
const HOLE = { x: SHAFT.center, y: SHAFT.ceiling - 0.035, z: CELL - 0.36 };

/** What to look at now, and where to stroll meanwhile. Nothing once they are ready to go. */
export function comeRound(
  world: World,
  walk: Walk,
  eye: Position,
  yaw: number,
  delta: number,
  roll: () => number
): Focus | undefined {
  const daze = walk.daze!;
  const { side } = daze;
  const { room } = walk.plan.at(Math.floor(eye.x / CELL), Math.floor(eye.z / CELL));
  const door = { x: (room.x + room.width / 2) * CELL, y: 1.38, z: room.z * CELL };
  const here = { x: eye.x, z: eye.z };

  function look(point: Position, goal: Point, duration: number): Focus {
    const stop = clear(walk.probes, eye, goal) ? goal : here;
    return { point, stop, duration, age: 0, side };
  }
  if (!walk.focus || walk.focus.age >= walk.focus.duration) {
    if (daze.looks > 0) {
      daze.looks--;
      walk.focus = survey(world, walk, eye, yaw, side, door, roll);
    } else if (daze.stage === 'room') {
      daze.stage = 'hole';
      // Drift back from under it, to see further up.
      const away = bearing(eye, HOLE);
      const reach = Math.max(2.3, distance(eye, HOLE));
      const goal = { x: HOLE.x + reach * Math.sin(away), z: HOLE.z + reach * Math.cos(away) };
      walk.focus = look(HOLE, goal, 1.5);
    } else if (daze.stage === 'hole') {
      daze.stage = 'door';
      walk.focus = look(door, { x: door.x + 0.2 * side, z: door.z + 2.3 }, Infinity);
    }
  }

  const focus = walk.focus!;
  // A look only starts to count once the head has come round to it.
  const off = Math.abs(wrap(bearing(eye, focus.point) - yaw));
  if (off < 0.35) focus.age += delta;
  if (daze.since) daze.since += delta;
  else if (daze.stage === 'door' && focus.age > 0.6 && daze.outside !== walk.plan.anteroom) {
    daze.since = delta;
  }
  daze.outside = walk.plan.anteroom;
  if (daze.since > 1.8) {
    walk.daze = undefined;
    walk.focus = undefined;
    // Nothing else catches their eye until they are well through the door.
    walk.nextLook = walk.lookTime + SETTLE_SECONDS + 3;
    walk.nextGlance = walk.nextLook + 3;
    return;
  }
  // The body follows the head round, and comes to rest to take in the change.
  const stroll = world.has(Arrival) || daze.since ? 0 : daze.stage === 'door' ? 1.15 : 0.95;
  focus.gait = stroll * (0.35 + 0.65 * Math.max(0, Math.cos(off)));
  return focus;
}
