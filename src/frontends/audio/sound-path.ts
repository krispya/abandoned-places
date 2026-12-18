import { CELL, Edge, cellKey, type Site } from '../../level/layout.ts';
import { DOOR_WIDTH, WALL_THICKNESS } from '../../level/maze.ts';

type Plan = { at(x: number, z: number): Pick<Site, 'east' | 'north'> };
export type Point = { x: number; z: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

// Intersect the line with the grid planes, counting a jamb as wall but
// leaving the actual width of the opening clear.
function barriers(plan: Plan, a: Point, b: Point) {
  let count = 0;
  for (const vertical of [false, true]) {
    const start = (vertical ? a.x : a.z) / CELL;
    const end = (vertical ? b.x : b.z) / CELL;
    const from = vertical ? a.z : a.x;
    const to = vertical ? b.z : b.x;
    for (let i = Math.floor(Math.min(start, end)) + 1; i < Math.max(start, end); i++) {
      const along = (from + ((i - start) / (end - start)) * (to - from)) / CELL;
      // At a corner the end of either wall can block the ray.
      const half = WALL_THICKNESS / (2 * CELL);
      for (let j = Math.floor(along - half); j <= Math.floor(along + half); j++) {
        const edge = vertical ? plan.at(i - 1, j).east : plan.at(j, i - 1).north;
        if (
          edge === Edge.wall ||
          (edge === Edge.doorway && Math.abs(along - j - 0.5) * CELL > DOOR_WIDTH / 2)
        ) {
          count++;
          break;
        }
      }
    }
  }
  return count;
}

type Step = { x: number; z: number; previous?: Step; door?: Point; depth: number };
type Waypoint = { point: Point; length: number; bends: number };

/** Extend the shortest unobstructed segment to the next point. The last bend
 * the listener can see is where the sound appears to come from. */
function connect(plan: Plan, points: Waypoint[], target: Point) {
  let best;
  for (const { point, length, bends } of points) {
    const total = length + distance(point, target);
    if ((best && total >= best.length) || barriers(plan, point, target)) continue;
    best = { arrival: point, length: total, bends: bends + 1 };
    if (bends === -1) break; // Direct from the speaker.
  }
  return best;
}

/** Trace from the stationary speaker outwards. Reuse its wavefront as the
 * listener walks so consecutive rooms lead back through the same openings. */
export function createSoundPath(plan: Plan, source: Point, range: number) {
  const x = Math.floor(source.x / CELL),
    z = Math.floor(source.z / CELL);
  // A diagonal metre may take two grid steps. Stop when even the diagonal is out of reach.
  const maxSteps = Math.ceil((Math.SQRT2 * range) / CELL) + 2;
  const origin: Step = { x, z, depth: 0 };
  const queue = [origin];
  const visited = new Map([[cellKey(x, z), origin]]);
  let cursor = 0;

  function reach(key: number) {
    while (!visited.has(key) && cursor < queue.length) {
      const step = queue[cursor++]!;
      if (step.depth >= maxSteps) break;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = step.x + dx,
          nz = step.z + dz;
        const id = cellKey(nx, nz);
        if (visited.has(id)) continue;
        const site = plan.at(Math.min(nx, step.x), Math.min(nz, step.z));
        const edge = dx ? site.east : site.north;
        if (edge === Edge.wall) continue;
        const door =
          edge === Edge.doorway
            ? { x: (step.x + 0.5 + dx / 2) * CELL, z: (step.z + 0.5 + dz / 2) * CELL }
            : undefined;
        const next = { x: nx, z: nz, previous: step, depth: step.depth + 1, door };
        visited.set(id, next);
        queue.push(next);
      }
    }
    return visited.get(key);
  }

  // All points except the last (the moving ear) stay fixed until we cross a cell boundary.
  function waypoints(key: number) {
    const end = reach(key);
    if (!end) return [];
    const path: Point[] = [];
    for (let step = end; step.previous; step = step.previous) {
      if (step.door) path.push(step.door);
      if (step.previous !== origin)
        path.push({
          x: (step.previous.x + 0.5) * CELL,
          z: (step.previous.z + 0.5) * CELL,
        });
    }
    const points = [{ point: source, length: 0, bends: -1 }];
    for (const point of path.reverse()) {
      const via = connect(plan, points, point);
      if (via) points.push({ point, length: via.length, bends: via.bends });
    }
    return points;
  }

  let last: number | undefined;
  let points: Waypoint[] = [];
  return (ear: Point) => {
    const walls = barriers(plan, ear, source);
    const direct = distance(ear, source);
    if (!walls) return { walls, direct, route: { arrival: source, length: direct, bends: 0 } };
    const key = cellKey(Math.floor(ear.x / CELL), Math.floor(ear.z / CELL));
    if (last !== key) {
      points = waypoints(key);
      last = key;
    }
    return { walls, direct, route: connect(plan, points, ear) };
  };
}
