// Doors that do not lead to what is behind them. A door is a way from somewhere to somewhere, and
// once the place has begun to forget it is no longer sure which.

import { LAST_DOOR } from './domes.ts';
import { AHEAD, Edge, hash, type Layout } from './layout.ts';
import { cellAt } from './maze.ts';

/** How far off the door can be that is come out of, in cells. All of that is there already. */
const NEAREST = 5;
const FURTHEST = 14;

/**
 * The cells to be carried when somebody goes through the door on the far side of a cell, or
 * undefined where it leads where it should. What is behind them is not where they came from, so
 * to turn round and go back is to end up somewhere else again. `along` is 0 for a door in an east
 * edge and 1 for one in a north edge.
 */
export function leadsTo(layout: Layout, col: number, row: number, along: 0 | 1, way: number) {
  if (!layout.forgets) return undefined;
  if (along === 1 && col === 0 && row === LAST_DOOR) {
    // The way out from the first dome is the way out of the room this all began in, which is
    // there again to whoever looks back.
    return way < 0 ? ([0, AHEAD - row] as const) : undefined;
  }
  if (!stands(layout, col, row, along)) return undefined;
  const from = hash(layout, col * 2 + along, row, way < 0 ? 991 : 992);
  // Some doors are only doors.
  if (from % 5 < 2) return undefined;
  const wide = 2 * FURTHEST + 1;
  for (let i = 0; i < wide * wide; i++) {
    const n = (from + i * 397) % (wide * wide);
    const dx = (n % wide) - FURTHEST;
    const dz = Math.floor(n / wide) - FURTHEST;
    if (Math.max(Math.abs(dx), Math.abs(dz)) < NEAREST) continue;
    if (stands(layout, col + dx, row + dz, along)) return [dx, dz] as const;
  }
  return undefined;
}

const edgeOf = (layout: Layout, col: number, row: number, along: 0 | 1) => {
  const site = layout.at(col, row);
  return along ? site.north : site.east;
};

/** Whether there is a door there with the same blank place on both sides of it. */
function stands(layout: Layout, col: number, row: number, along: 0 | 1) {
  if (edgeOf(layout, col, row, along) !== Edge.doorway) return false;
  const [bx, bz] = along ? [0, 1] : [1, 0];
  if (!layout.at(col, row).hall || !layout.at(col + bx, row + bz).hall) return false;
  const cell = cellAt(layout, col, row);
  return (along ? cell.north : cell.east) === Edge.doorway;
}
