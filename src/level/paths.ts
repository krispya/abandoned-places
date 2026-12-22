import { OFFICE_BACK } from './bedroom.ts';
import { domeIn } from './domes.ts';
import {
  CELL,
  Edge,
  FIRST_ATTEMPT,
  REPEAT,
  SIDES,
  SPAN,
  cellKey,
  centre,
  type Layout,
} from './layout.ts';

type Cell = { x: number; z: number };
type Trail = { distance: Map<number, number>; next: Map<number, Cell> };
const HALF = SPAN / 2;

/** Count steps through actual openings. A dead end right beside the destination
 * can still be a long walk away. The folded tunnel has its own way through. */
function trace(plan: Layout, ends: Cell[]): Trail {
  const first = plan.returned ? -3 * SPAN - HALF : -HALF;
  const last = plan.returned ? OFFICE_BACK : FIRST_ATTEMPT;
  const queue = [...ends];
  const distance = new Map(ends.map(({ x, z }) => [cellKey(x, z), 0]));
  const next = new Map<number, Cell>();
  for (const here of queue) {
    const { x, z } = here;
    for (const [dx, dz] of SIDES) {
      const i = x + dx,
        j = z + dz;
      if (i < -HALF || i >= HALF || j < first || j >= last) continue;
      const key = cellKey(i, j);
      if (distance.has(key)) continue;
      const owner = plan.at(Math.min(x, i), Math.min(z, j));
      if ((dx ? owner.east : owner.north) === Edge.wall) continue;
      const site = plan.at(i, j);
      if ((site.void && !site.clear) || (site.room.kind === 'tunnel' && !site.hall && !site.clear))
        continue;
      distance.set(key, distance.get(cellKey(x, z))! + 1);
      next.set(key, here);
      queue.push({ x: i, z: j });
    }
  }
  return { distance, next };
}

/** First pass through the large waiting room. Beyond it, the first maze
 * leads to the row of office doors, the second to the front of the dome. */
function paths(plan: Layout) {
  const hall = plan.wing(0, plan.returned ? -1 : 1).anchor;
  const middle = { x: centre(hall.x, hall.width), z: centre(hall.z, hall.length) };
  const dome = plan.returned ? domeIn(plan, 0, -3, plan.remembered) : undefined;
  const ends = dome
    ? [{ x: Math.floor(dome.x / CELL), z: Math.floor(dome.z / CELL) + 2 }]
    : Array.from({ length: SPAN / REPEAT }, (_, i) => ({
        x: -HALF + REPEAT / 2 + i * REPEAT,
        z: FIRST_ATTEMPT,
      }));
  const near = trace(plan, [middle]);
  const far = trace(plan, ends);
  // Trace both walks back onto the two-cell ceiling grid. If the corridor
  // runs between two rows of tubes, keep the nearest one in the same room.
  const lamps = new Set<number>();
  function follow(trail: Trail, start: Cell) {
    for (let cell: Cell | undefined = start; cell; cell = trail.next.get(cellKey(cell.x, cell.z))) {
      const { x, z } = cell;
      if (x % 2 && z % 2) continue;
      const dx = x % 2,
        dz = z % 2;
      for (const sign of [-1, 1]) {
        const i = x + sign * dx,
          j = z + sign * dz;
        if (plan.at(i, j).room !== plan.at(x, z).room) continue;
        lamps.add(cellKey(i, j));
        break;
      }
    }
  }
  follow(near, { x: 0, z: -3 });
  follow(far, middle);
  return { hall, dome, near: near.distance, far: far.distance, lamps };
}

const routes = new WeakMap<Layout, ReturnType<typeof paths>>();
export function approaches(plan: Layout) {
  let trail = routes.get(plan);
  if (!trail) routes.set(plan, (trail = paths(plan)));
  return trail;
}
