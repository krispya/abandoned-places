import { R, Self, type Entity, type World } from 'koota';
import { vec3 } from 'math';
import type { Direction } from '../director/traits.ts';
import { Stand } from '../figure/traits.ts';
import { modelId } from '../level/catalog.ts';
import { BULB_HEIGHT } from '../level/lamps.ts';
import { Model } from '../level/traits.ts';
import type { Probes } from '../physics/queries.ts';
import { Transform } from '../spatial/traits.ts';
import type { Walk } from './traits.ts';
import { bearing, clear, distance, wrap, type Point, type Position } from './route.ts';

type Subject = { entity: Entity; height: number; inset: number; priority: number };
export type Focus = {
  subject?: Subject;
  point: Position;
  stop?: Point;
  offset?: { yaw: number; pitch: number };
  duration: number;
  age: number;
  side: number;
};

// Aim at the part worth seeing, measured up the model's own axis. A lamp may
// fall while it is being watched, and some chairs hang from the ceiling.
const subjects = new Map([
  [modelId('television'), { height: 0.36, priority: 5, inset: 0.55 }],
  [modelId('fallingLamp'), { height: BULB_HEIGHT, priority: 5, inset: 0.18 }],
  [modelId('floorLamp'), { height: BULB_HEIGHT, priority: 3, inset: 0.18 }],
  [modelId('shoppingCart'), { height: 0.65, priority: 3, inset: 0.7 }],
  [modelId('wallClock'), { height: 0, priority: 2, inset: 0 }],
  [modelId('tree'), { height: 1.15, priority: 2, inset: 0.2 }],
  [modelId('desk'), { height: 0.83, priority: 1, inset: 0.5 }],
  [modelId('shelves'), { height: 1.15, priority: 1, inset: 0.58 }],
  [modelId('chair'), { height: 0.56, priority: 1, inset: 0.35 }],
]);

function target({ entity, height }: Subject) {
  if (!entity.isAlive()) return;
  const stand = entity.get(Stand);
  if (stand) {
    const [x, y, z] = stand.position;
    return { x, y: y + stand.height * 0.6, z };
  }
  const { position, rotation } = entity.get(Transform)!;
  const [x, y, z] = vec3.transformQuat(vec3.create(), [0, height, 0], rotation);
  return { x: x + position[0], y: y + position[1], z: z + position[2] };
}

function visible(probes: Probes, eye: Position, point: Position, inset: number) {
  return probes.visible([eye.x, eye.y, eye.z], [point.x, point.y, point.z], inset);
}

/** Pick something actually in sight. Walk a little closer and to one side to see past it. */
function notice(
  world: World,
  { probes, seen }: Walk,
  eye: Position,
  yaw: number,
  roll: () => number,
  { interest, mystery, tension }: Direction,
  glance: boolean
): Focus | undefined {
  let best: Subject | undefined;
  let most = -Infinity;
  world.query(R(Transform, Model), Self).each(({ position }, { id }, entity) => {
    if (Math.abs(position.$0 - eye.x) > 9 || Math.abs(position.$2 - eye.z) > 9) return;
    const details = entity.has(Stand) ? { height: 0, priority: 6, inset: 0 } : subjects.get(id);
    const subject = { entity, ...(details ?? { height: 0.2, priority: 0.6, inset: 0.35 }) };
    const p = target(subject)!;
    const d = distance(eye, p);
    if (d < 1.6 || d > 7.5 || seen.some((other) => distance(other, p) < 3)) return;
    const facing = Math.cos(bearing(eye, p) - yaw);
    if (facing < 0.22 || Math.abs(p.y - eye.y) > d) return;
    const score = subject.priority + (p.y > 2.2 ? 2 : 0) + facing - Math.abs(d - 4) * 0.24 + roll();
    if (score <= most || !visible(probes, eye, p, subject.inset)) return;
    most = score;
    best = subject;
  });

  const side = roll() < 0.5 ? -1 : 1;
  if (!best || roll() > interest * (1 + best.priority)) {
    if (!glance) return;
    // A brief glance down a side aisle without breaking stride.
    for (const sign of [side, -side]) {
      const angle = yaw + sign * (0.53 + 0.5 * mystery + 0.23 * roll());
      const point = {
        x: eye.x - 5 * Math.sin(angle),
        y: eye.y - 0.3 + 0.7 * roll(),
        z: eye.z - 5 * Math.cos(angle),
      };
      if (visible(probes, eye, point, 0))
        return { point, age: 0, side, duration: 0.9 + 0.85 * mystery + 0.6 * roll() };
    }
    return;
  }
  const point = target(best)!;
  seen.push(point);
  if (seen.length > 8) seen.shift();
  // Choose the framing once per look. In passing, turn only partway to the subject.
  const pitch = (roll() - 0.5) * 0.16;
  const passing = (0.6 - 0.45 * interest + 0.1 * tension) / Math.max(1, best.priority / 2);
  if (roll() < passing) {
    const turn = wrap(bearing(eye, point) - yaw);
    const offset = { yaw: -turn * (0.2 + 0.25 * roll()), pitch };
    const duration = 0.38 + 0.35 * roll() + 0.12 * Math.abs(turn);
    return { subject: best, point, offset, duration, age: 0, side };
  }
  const offset = { yaw: -side * 0.2 * roll() ** 2, pitch };
  const d = distance(eye, point);
  const dx = (point.x - eye.x) / d,
    dz = (point.z - eye.z) / d;
  const toward = Math.min(1.7, Math.max(0, d - 2.7 + interest));
  let stop: Point = eye;
  const sidestep = side * (0.6 + 0.75 * roll());
  for (const aside of [sidestep, -sidestep, 0]) {
    const p = { x: eye.x + dx * toward - dz * aside, z: eye.z + dz * toward + dx * aside };
    if (clear(probes, eye, p) && visible(probes, { ...p, y: eye.y }, point, best.inset)) {
      stop = p;
      break;
    }
  }
  const duration = 2.4 + 3 * interest + roll() * 1.4 + (best.priority >= 5 ? 2 : 0);
  return { subject: best, point, stop, offset, duration, age: 0, side };
}

/** Follow a moving subject until the glance ends or something blocks it. */
export function lookAround(
  world: World,
  walk: Walk,
  eye: Position,
  yaw: number,
  roll: () => number,
  direction: Direction,
  delta: number
) {
  // A slower opening look should leave the same pause before the next one.
  walk.lookTime += delta;
  const elapsed = walk.lookTime;
  if (elapsed >= walk.nextLook && !walk.focus) {
    walk.focus = notice(world, walk, eye, yaw, roll, direction, elapsed >= walk.nextGlance);
    // Let a new sight catch the eye between the less frequent looks down side aisles.
    if (walk.focus) {
      const end = elapsed + walk.focus.duration;
      walk.nextLook = end + (walk.focus.stop ? 4 + 4 * roll() : 1.2);
      walk.nextGlance = end + 6 - 3 * direction.mystery + 6 * roll();
    } else walk.nextLook = elapsed + 0.7 + roll();
  }
  const focus = walk.focus;
  if (!focus) return;
  focus.age += delta;
  // A blackout can replace the whole chunk. Keep looking where the object was.
  if (focus.subject) focus.point = target(focus.subject) ?? focus.point;
  if (focus.age < focus.duration && visible(walk.probes, eye, focus.point, focus.subject?.inset ?? 0))
    return focus;
  walk.focus = undefined;
}
