// What the maze is once it has forgotten what rooms are. It is still a maze. Blank walls stand as
// high as there is room for, along ways two cells wide, and nothing says which of them goes
// anywhere: they branch, come round on themselves and stop. All of it can be got to on foot.

import { SPAN } from './config.ts';
import { Edge, rand, sector, type Maze } from './layout.ts';

/** Cells to a side of one block of the plan, and blocks to a side of a wing. */
const BLOCK = 2;
const SIDE = SPAN / BLOCK;
/** How many of the walls the way through does not need open are left out all the same. */
const LOOSE = 0.2;
/** How many of the ways through have a door in them, with wall to one side of it. */
const DOORS = 0.34;
/** How much of the edge between two wings is open. */
const BETWEEN = 0.3;

const blockOf = (cell: number) => Math.floor(cell / BLOCK);
const originOf = (s: number) => (s * SPAN - SPAN / 2) / BLOCK;

type Blocks = { east: Uint8Array; north: Uint8Array };
const wings = new WeakMap<Maze, Map<string, Blocks>>();

/** The ways through a wing. `whole` says which blocks of it are all labyrinth. */
function build(maze: Maze, sx: number, sz: number, whole: (bx: number, bz: number) => boolean) {
  const [left, back] = [originOf(sx), originOf(sz)];
  let sequence = 0;
  const roll = () => rand(maze, sx, sz, 7000 + sequence++);
  const way = () => (roll() < DOORS ? Edge.doorway : Edge.open);
  const east = new Uint8Array(SIDE * SIDE).fill(Edge.wall);
  const north = new Uint8Array(SIDE * SIDE).fill(Edge.wall);
  const seen = new Uint8Array(SIDE * SIDE);
  const free = (x: number, z: number) =>
    x >= 0 && z >= 0 && x < SIDE && z < SIDE && !seen[z * SIDE + x] && whole(left + x, back + z);
  for (let start = 0; start < SIDE * SIDE; start++) {
    if (!free(start % SIDE, Math.floor(start / SIDE))) continue;
    seen[start] = 1;
    const path = [start];
    while (path.length) {
      // Mostly on from where it got to, and now and then from somewhere it has been, to branch.
      const at = roll() < 0.72 ? path.length - 1 : Math.floor(roll() * path.length);
      const here = path[at]!;
      const [x, z] = [here % SIDE, Math.floor(here / SIDE)];
      const next = (
        [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const
      ).filter(([dx, dz]) => free(x + dx, z + dz));
      if (!next.length) {
        path.splice(at, 1);
        continue;
      }
      const [dx, dz] = next[Math.floor(roll() * next.length)]!;
      const there = (z + dz) * SIDE + x + dx;
      (dx ? east : north)[Math.min(here, there)] = way();
      seen[there] = 1;
      path.push(there);
    }
  }
  // Loops, and the ways into the next wings.
  const [toEast, toNorth] = [Math.floor(roll() * SIDE), Math.floor(roll() * SIDE)];
  for (let i = 0; i < SIDE * SIDE; i++) {
    const [x, z] = [i % SIDE, Math.floor(i / SIDE)];
    if (roll() < (x === SIDE - 1 ? BETWEEN : LOOSE) || (x === SIDE - 1 && z === toEast))
      east[i] = way();
    if (roll() < (z === SIDE - 1 ? BETWEEN : LOOSE) || (z === SIDE - 1 && x === toNorth))
      north[i] = way();
  }
  return { east, north };
}

/**
 * The east or north edge of a cell. `inside` says whether a cell is part of the labyrinth. Where
 * a block of it is cut short by something else there is only open ground.
 */
export function labyrinthEdge(
  maze: Maze,
  x: number,
  z: number,
  side: 'east' | 'north',
  inside: (x: number, z: number) => boolean
): Edge {
  const [bx, bz] = [blockOf(x), blockOf(z)];
  const [nx, nz] = side === 'east' ? [blockOf(x + 1), bz] : [bx, blockOf(z + 1)];
  if (nx === bx && nz === bz) return Edge.open;
  const whole = (cx: number, cz: number) => {
    for (let i = 0; i < BLOCK * BLOCK; i++)
      if (!inside(cx * BLOCK + (i % BLOCK), cz * BLOCK + Math.floor(i / BLOCK))) return false;
    return true;
  };
  if (!whole(bx, bz) || !whole(nx, nz)) return Edge.open;
  let kept = wings.get(maze);
  if (!kept) wings.set(maze, (kept = new Map()));
  const [sx, sz] = [sector(x), sector(z)];
  const key = `${sx},${sz}`;
  let blocks = kept.get(key);
  if (!blocks) {
    if (kept.size > 64) kept.clear();
    kept.set(key, (blocks = build(maze, sx, sz, whole)));
  }
  const edge = blocks[side][(bz - originOf(sz)) * SIDE + bx - originOf(sx)] as Edge;
  if (edge !== Edge.doorway) return edge;
  // The door is in one half of the way through, and the other half is wall.
  const hand = rand(maze, bx, bz, side === 'east' ? 993 : 994) < 0.5 ? 0 : 1;
  return (side === 'east' ? z - bz * BLOCK : x - bx * BLOCK) === hand ? Edge.doorway : Edge.wall;
}
