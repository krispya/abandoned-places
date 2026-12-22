// Where the domes are. Nothing is left of the maze round one: no floor, no ceiling, only what was
// under it and what was over it. The first is where the last attempt to remember the office was.

import { fromDome, type Place } from '../dome/plan.ts';
import { CELL, FIRST_ATTEMPT, LAST, REPEAT, SPAN } from './config.ts';
import { keeps } from './forgotten.ts';
import { rand, sector, type Layout, type Maze } from './layout.ts';

/** The first row past the last attempt. Rooms are three cells long and stand four apart. */
const END = FIRST_ATTEMPT + REPEAT * LAST + 3;
/** The door that was come in by, which goes on standing: the row it is on the far side of. */
export const LAST_DOOR = END - 5;
/** It opens towards the door, and its lamp hangs about where the middle of the room was. */
export const FIRST_DOME: Place = { x: CELL / 2, z: END * CELL + 4, facing: Math.PI };

/** How far it is cleared, in cells, from a point this many metres in front of it. */
const REACH = 7.2;
const FRONT = 3.5;

const domes = new WeakMap<Maze, Map<string, Place | null>>();

const cleared = (maze: Maze, place: Place, x: number, z: number) => {
  // Nothing goes on this side of the first one's door.
  if (place === FIRST_DOME && z <= LAST_DOOR) return false;
  const [cx, cz] = fromDome(place, 0, FRONT);
  const away = Math.hypot((x + 0.5) * CELL - cx, (z + 0.5) * CELL - cz) / CELL;
  return away < REACH + 1.8 * (rand(maze, x, z, 985) - 0.5);
};

/** Whether nothing that keeps its shape stands on the ground. */
function clears(maze: Maze, place: Place, at: Layout['at']) {
  const col = Math.floor(place.x / CELL);
  const row = Math.floor(place.z / CELL);
  for (let z = row - 11; z <= row + 11; z++)
    for (let x = col - 11; x <= col + 11; x++) {
      if (!cleared(maze, place, x, z)) continue;
      if (keeps(at(x, z))) return false;
    }
  return true;
}

/** The dome in a wing, if it has one. `at` answers for the maze as it was. */
export function domeIn(maze: Maze, sx: number, sz: number, at: Layout['at']): Place | undefined {
  if (sx === 0 && sz === sector(END)) return FIRST_DOME;
  if (sz > -3) return undefined;
  let kept = domes.get(maze);
  if (!kept) domes.set(maze, (kept = new Map()));
  const key = `${sx},${sz}`;
  let place = kept.get(key);
  if (place === undefined) {
    // There is always one on the way ahead from the office. It opens towards whoever comes from there.
    const ahead = sx === 0 && sz === -3;
    const turn = ahead ? 0 : Math.floor(4 * rand(maze, sx, sz, 986)) * (Math.PI / 2);
    place = null;
    for (let i = 0; i < 5 && (ahead || rand(maze, sx, sz, 987) < 0.14); i++) {
      const aside = (salt: number) => Math.round(8 * (rand(maze, sx * 7 + i, sz, salt) - 0.5));
      const tried = {
        x: (sx * SPAN + aside(988)) * CELL + CELL / 2,
        z: (sz * SPAN + aside(989)) * CELL + CELL / 2,
        facing: turn,
      };
      if (!clears(maze, tried, at)) continue;
      place = tried;
      break;
    }
    kept.set(key, place);
  }
  return place ?? undefined;
}

/** The dome a cell has been cleared for, if any. */
export function domeOver(maze: Maze, x: number, z: number, at: Layout['at']): Place | undefined {
  const [sx, sz] = [sector(x), sector(z)];
  for (let dz = -1; dz <= 1; dz++)
    for (let dx = -1; dx <= 1; dx++) {
      const place = domeIn(maze, sx + dx, sz + dz, at);
      if (place && cleared(maze, place, x, z)) return place;
    }
  return undefined;
}
