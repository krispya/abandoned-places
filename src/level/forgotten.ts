// What becomes of the maze once it has begun to forget. It loses the walls first, then the low
// ceiling, and holds on to a doorway here and there with nothing on either side of it. What
// stands in place of the rooms is a labyrinth nobody built, and past that walls go missing too.

import { domeOver, LAST_DOOR } from './domes.ts';
import { labyrinthEdge } from './labyrinth.ts';
import {
  AHEAD,
  CELL,
  CEILING_HEIGHT,
  HALL_HEIGHT,
  Edge,
  rand,
  SPAN,
  type Layout,
  type Maze,
  type Room,
  type Site,
} from './layout.ts';

/** Past this it is no longer rooms. */
export const HALL = 0.52;
/** Cells between one column and the next, and between one light and the next. */
const COLUMNS = 3;
const LIGHTS = 4;

const share = (v: number, from: number, to: number) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/**
 * How much of a place is forgotten, from 0 to 1. The office is what it holds on to longest. It
 * goes quickly behind it, where the place had tried so hard, and slowly in the wing ahead.
 */
export function forgottenAt(x: number, z: number) {
  const aside = Math.max(0, Math.abs(x) - SPAN / 2);
  return z > 0 ? share(z - aside, 5, 30) : share(AHEAD - z - aside, 2, 64);
}

/** Far enough ahead even the hall goes, from 0 to 1. */
export const emptyAt = (z: number) => share(AHEAD - z, 70, 130);

/** Rooms that are made some other way, or that something happens in, keep their shape. */
const KEEPS = new Set<Room['kind']>([
  'office',
  'anteroom',
  'tunnel',
  'garden',
  'horizon',
  'television',
]);
/** Far enough out not even they do. */
const HELD = 0.8;
export function keeps(site: Site) {
  const { room } = site;
  if (!KEEPS.has(room.kind) && !site.void && !site.descent) return false;
  return forgottenAt(room.x + room.width / 2, room.z + room.length / 2) < HELD;
}

const wrap = (v: number, n: number) => ((v % n) + n) % n;

/** A cell of the plan as it is left. */
export function forget(maze: Maze, site: Site, x: number, z: number, at: Layout['at']): Site {
  const gone = forgottenAt(x, z);
  if (gone <= 0) return site;
  const dome = domeOver(maze, x, z, at);
  if (dome) {
    const here = x === Math.floor(dome.x / CELL) && z === Math.floor(dome.z / CELL);
    return {
      ...site,
      forgotten: 1,
      clear: true,
      dome: here ? dome : undefined,
      east: Edge.open,
      north: Edge.open,
      pillar: false,
      void: true,
      descent: undefined,
      roof: undefined,
    };
  }
  if (keeps(site)) return site;
  const inside = (cx: number, cz: number) => forgottenAt(cx, cz) > HALL && !keeps(at(cx, cz));
  const hall = inside(x, z);
  const edge = (was: Edge, side: 'east' | 'north', nx: number, nz: number, salt: number) => {
    if (domeOver(maze, nx, nz, at)) return Edge.open;
    if (hall && inside(nx, nz)) {
      const now = labyrinthEdge(maze, x, z, side, inside);
      // Further on still, walls are missing two cells at a time.
      const lost = 0.45 * emptyAt(z);
      const [px, pz] = [Math.floor(x / 2), Math.floor(z / 2)];
      return lost > 0 && rand(maze, px, pz, salt) < lost ? Edge.open : now;
    }
    if (was === Edge.open || keeps(at(nx, nz))) return was;
    // A doorway is remembered after the wall it was in.
    const kept = was === Edge.doorway ? 1.35 - 0.8 * gone : 1 - 1.15 * gone;
    return rand(maze, x, z, salt) < kept ? was : Edge.open;
  };
  // The ceiling goes up in slabs, not all of them at once.
  const slab = rand(maze, Math.floor(x / 4), Math.floor(z / 4), 982) - 0.5;
  const up = share(gone + 0.24 * slab, 0.28, 0.66);
  return {
    ...site,
    forgotten: gone,
    hall: hall && up >= 1,
    void: false,
    descent: undefined,
    east: edge(site.east, 'east', x + 1, z, 980),
    // The door the last room was come in by is the only way out of it, and stays.
    north: x === 0 && z === LAST_DOOR ? Edge.doorway : edge(site.north, 'north', x, z + 1, 981),
    pillar: hall
      ? wrap(x, COLUMNS) === 0 &&
        wrap(z, COLUMNS) === 0 &&
        rand(maze, x, z, 983) > 0.55 + 0.4 * emptyAt(z)
      : site.pillar,
    roof: up > 0 ? CEILING_HEIGHT + up * (HALL_HEIGHT - CEILING_HEIGHT) : site.roof,
  };
}

/** Whether a light still hangs over a cell of the hall. */
export const lightLeft = (maze: Maze, x: number, z: number) =>
  wrap(x, LIGHTS) === 0 && wrap(z, LIGHTS) === 0 && rand(maze, x, z, 984) > 0.3 + 0.45 * emptyAt(z);
