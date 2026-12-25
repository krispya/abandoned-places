import type { TraitRecord } from 'koota';
import { thresholdPosition } from '../level/bedroom.ts';
import { CELL, cellKey, rand, type Layout } from '../level/layout.ts';
import { SIDES } from '../level/maze.ts';
import { approaches } from '../level/paths.ts';
import type { Probes } from '../physics/queries.ts';
import type { Time } from '../time/traits.ts';
import type { Walk } from './traits.ts';

export type Point = { x: number; z: number };
export type Position = Point & { y: number };
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
export const bearing = (a: Point, b: Point) => Math.atan2(a.x - b.x, a.z - b.z);
export const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

// Every threshold is at the common floor height. The treads and ramps dip below it.
// Leave a shoulder's breadth at walls, except when starting up against one.
const CLEARANCE = 1.65;
const TIGHT_CLEARANCE = 1.1;
export function clear(probes: Probes, a: Point, b: Point, scale = CLEARANCE, shove = false) {
  return probes.clear([a.x, 0.05, a.z], [b.x, 0.05, b.z], scale, shove);
}

// Half a cell puts a sample in the centre of every doorway and one on either side.
const STEP = CELL / 2;
type Step = Point & { previous?: Step; depth: number; retraced: number; alignment?: number };

/** Choose a stretch of new ground, looking only as far as the nearby loaded rooms. */
function route(
  walk: Walk,
  plan: Layout,
  start: Point,
  yaw: number,
  mystery: number,
  clearance = CLEARANCE
): Point[] {
  const { probes, trail, shoving, jammed } = walk;
  const turn = walk.sequence++;
  const door = plan.blueDoor && thresholdPosition(plan.blueDoor);
  const through = door && { x: door.x, z: door.z + plan.entrance!.direction * STEP };
  // The bed is close enough to the sill to catch the wider sweep used for turns.
  // Walk straight through once the body fits.
  if (
    through &&
    distance(start, through) < 2 * CELL &&
    clear(probes, start, through, TIGHT_CLEARANCE)
  )
    return [through];

  const queue: Step[] = [];
  const reached = new Set<number>();
  const col = Math.round(start.x / STEP);
  const row = Math.round(start.z / STEP);
  const room = plan.at(Math.floor(start.x / CELL), Math.floor(start.z / CELL)).room;
  // Sometimes follow a side passage for a stretch. Decide once for the
  // whole leg, then cover some ground before another diversion.
  const detour =
    room.kind !== 'office' &&
    room.attempt === undefined &&
    !through &&
    walk.detourAfter <= 0 &&
    rand(walk, col, row, turn + 300) < 0.35 + 0.4 * mystery;
  if (detour) walk.detourAfter = 22 + 16 * rand(walk, col, row, turn + 301);
  const horizon = (detour ? 7 : 12) + Math.floor(5 * rand(walk, col, row, turn));
  const scale = clear(probes, start, start, clearance, shoving) ? clearance : 1;
  function visit(i: number, j: number, previous?: Step) {
    const key = cellKey(i, j);
    if (reached.has(key)) return;
    const point = { x: i * STEP, z: j * STEP };
    if (jammed && distance(point, jammed) < 0.5) return;
    if (!clear(probes, previous ?? start, point, previous ? clearance : scale, shoving)) return;
    reached.add(key);
    const retraced = trail.some((p) => distance(p, point) < 1.9) ? 1 : 0;
    queue.push({
      ...point,
      previous,
      depth: (previous?.depth ?? 0) + 1,
      retraced: (previous?.retraced ?? 0) + retraced,
      alignment:
        previous?.alignment ??
        (distance(start, point) > 1 ? Math.cos(bearing(start, point) - yaw) : undefined),
    });
  }
  for (let i = col - 1; i <= col + 1; i++) for (let j = row - 1; j <= row + 1; j++) visit(i, j);

  let best: Step | undefined;
  let most = -Infinity;
  let distances: Map<number, number> | undefined;
  const origin = cellKey(Math.floor(start.x / CELL), Math.floor(start.z / CELL));
  if (!plan.forgets && room.attempt === undefined && !walk.reachedDome) {
    const { hall, near, far } = approaches(plan);
    if (
      (room.x === hall.x && room.z === hall.z) ||
      (far.get(origin) ?? Infinity) < (near.get(origin) ?? 0)
    )
      walk.passedHall = true;
    distances = walk.passedHall ? far : near;
    if (plan.returned && (far.get(origin) ?? Infinity) <= 2) walk.reachedDome = true;
  }
  const remaining = distances?.get(origin);
  for (const step of queue) {
    const i = Math.round(step.x / STEP),
      j = Math.round(step.z / STEP);
    if (step.depth < horizon) {
      for (const [di, dj] of SIDES) visit(i + di, j + dj, step);
    }
    // Prefer a new room and a heading we can keep, but allow a dead end to lead back out.
    const away = distance(start, step);
    if (away < 0.6) continue;
    const next = plan.at(Math.floor(i / 2), Math.floor(j / 2)).room;
    const forward = step.alignment ?? 0;
    const remembered =
      room.attempt !== undefined && !plan.forgets
        ? 2.4 * (step.z - start.z) -
          1.2 * Math.abs(step.x - start.x) +
          (next.kind === 'memory' ? 4 : 0)
        : 0;
    const steps = distances?.get(cellKey(Math.floor(i / 2), Math.floor(j / 2)));
    // Even a detour should stay within reach of a route back to the wing.
    let progress = 0;
    if (remaining !== undefined)
      progress = steps === undefined ? -16 : (remaining - steps) * (detour ? 0.3 : 3.8);
    // Give the entire room the same appeal, even if it has several entrances.
    const curiosity =
      next === room || room.attempt !== undefined
        ? 0
        : (detour ? 16 : 7) * rand(walk, next.x, next.z, turn + 302);
    const score = through
      ? -distance(through, step) * 10 - step.depth * 0.1
      : remembered +
        progress +
        curiosity +
        away +
        0.45 * step.depth +
        (4 - 2 * mystery) * forward +
        (next === room ? 0 : 2 + 4 * mystery) -
        Math.min(10, step.retraced * 1.8) +
        4 * rand(walk, i, j, turn + 1);
    if (score > most) {
      most = score;
      best = step;
    }
  }

  // Fallen carts can close off a corner with every place in it closer than the horizon. There is
  // no way round those, so go through them.
  if (!shoving && queue.every((step) => step.depth < horizon)) {
    walk.shoving = true;
    walk.sequence = turn;
    return route(walk, plan, start, yaw, mystery, clearance);
  }

  // Pull the path taut where the body fits. Most of the grid disappears, leaving the
  // occasional bend around furniture, a pillar or the jamb of a door.
  const path: Point[] = [];
  for (let p = best; p; p = p.previous) path.push(p);
  const result: Point[] = [];
  let from = start;
  for (let i = path.length - 1; i >= 0;) {
    let j = 0;
    while (j < i && !clear(probes, from, path[j]!, from === start ? scale : clearance, shoving)) j++;
    from = path[j]!;
    result.push({ x: from.x, z: from.z });
    i = j - 1;
  }
  return result;
}

/** Look further along the same line than the feet follow, so the eyes lead each turn. */
export function ahead(start: Point, path: Point[], reach: number) {
  let from = start;
  for (const to of path) {
    const span = distance(from, to);
    if (span > reach) {
      const t = reach / span;
      return { x: from.x + t * (to.x - from.x), z: from.z + t * (to.z - from.z) };
    }
    reach -= span;
    from = to;
  }
  return from;
}

/** Turn the corner as soon as there is room. Start again if a new obstacle stops us. */
export function followRoute(
  walk: Walk,
  plan: Layout,
  eye: Point,
  yaw: number,
  mystery: number,
  roll: () => number,
  { elapsed, delta }: TraitRecord<typeof Time>
) {
  const { trail, path, probes } = walk;
  const travelled = distance(eye, trail.at(-1)!);
  if (travelled > 1.6) {
    walk.detourAfter -= travelled;
    trail.push(eye);
    if (trail.length > 64) trail.shift();
  }
  if (distance(eye, walk.progress) > 0.35) {
    walk.progress = eye;
    walk.stalled = 0;
  } else if (!walk.focus) walk.stalled += delta;

  // After stepping off the route for a closer look, set out from the new vantage point.
  if (walk.focus?.stop) {
    path.length = 0;
    walk.nextRoute = 0;
    return;
  }
  while (
    path.length > 1 &&
    distance(eye, path[0]!) < 0.55 &&
    clear(probes, eye, path[1]!, 1.2, walk.shoving)
  )
    path.shift();
  const blocked = walk.stalled > 2;
  // At a run, look for the way on in time to keep going.
  const nearEnd = !path.length || (path.length === 1 && distance(eye, path[0]!) < 2 + 3.5 * walk.run);
  const extend = nearEnd && elapsed >= walk.nextRoute;
  if (!blocked && !extend && walk.anteroom === plan.anteroom) return;
  walk.jammed = blocked && walk.shoving ? path[0] : undefined;
  walk.shoving = false;
  walk.path = route(walk, plan, eye, yaw, mystery, blocked ? TIGHT_CLEARANCE : undefined);
  walk.anteroom = plan.anteroom;
  walk.nextRoute = elapsed + 1;
  if (blocked) walk.stalled = 0;
  walk.pace = 0.8 + roll() * 0.17;
}
