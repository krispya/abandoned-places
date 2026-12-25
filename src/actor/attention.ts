import { R, Self, type Entity, type World } from 'koota';
import { vec3 } from 'math';
import type { Direction } from '../director/traits.ts';
import { Stand } from '../figure/traits.ts';
import { modelId } from '../level/catalog.ts';
import { BULB_HEIGHT } from '../level/lamps.ts';
import { CELL } from '../level/layout.ts';
import { Model, ModelColliders } from '../level/traits.ts';
import { RigidBody } from '../physics/traits.ts';
import { Transform } from '../spatial/traits.ts';
import type { Walk } from './traits.ts';
import { ahead, bearing, clear, distance, wrap, type Point, type Position } from './route.ts';

type Subject = { entity: Entity; height: number; priority: number };
export type Focus = {
  subject?: Subject;
  point: Position;
  stop?: Point;
  offset?: { yaw: number; pitch: number };
  duration: number;
  age: number;
  side: number;
  /** How fast to go to the stop, next to a usual walk. */
  gait?: number;
  /** The director's point of interest rather than something they noticed themselves. */
  directed?: boolean;
};

// Aim at the part worth seeing, measured up the model's own axis. A lamp may
// fall while it is being watched, and some chairs hang from the ceiling.
const subjects = new Map([
  [modelId('television'), { height: 0.36, priority: 5 }],
  [modelId('fallingLamp'), { height: BULB_HEIGHT, priority: 5 }],
  [modelId('floorLamp'), { height: BULB_HEIGHT, priority: 3 }],
  [modelId('shoppingCart'), { height: 0.65, priority: 3 }],
  [modelId('wallClock'), { height: 0, priority: 2 }],
  [modelId('tree'), { height: 1.15, priority: 2 }],
  [modelId('desk'), { height: 0.83, priority: 1 }],
  [modelId('shelves'), { height: 1.15, priority: 1 }],
  [modelId('chair'), { height: 0.56, priority: 1 }],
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

function visible({ plan, probes }: Walk, eye: Position, point: Position, subject?: Subject) {
  if (subject) {
    const here = plan.at(Math.floor(eye.x / CELL), Math.floor(eye.z / CELL));
    const other = plan.at(Math.floor(point.x / CELL), Math.floor(point.z / CELL));
    const { room } = here;
    // Under the dome the old room boundaries are gone. Its columns still block the ray.
    if (room !== other.room && !(here.clear && other.clear && subject.entity.get(Stand)?.dome))
      return false;
    // Step clear of the jamb before inspecting a copy of the office. The
    // passage is for finding the next door, even with the chair in full view.
    if (room.attempt !== undefined && room.kind === 'passage') return false;
    if (
      room.kind === 'memory' &&
      Math.min(eye.z - room.z * CELL, (room.z + room.length) * CELL - eye.z) < 0.65
    )
      return false;
  }
  // Test the entire ray, including the last few centimetres next to a wall.
  const model = subject?.entity;
  return probes.visible(
    [eye.x, eye.y, eye.z],
    [point.x, point.y, point.z],
    (id) =>
      model?.get(RigidBody)?.id === id ||
      !!model?.get(ModelColliders)?.some((body) => body.get(RigidBody)?.id === id)
  );
}

/** Pick something actually in sight. Walk a little closer and to one side to see past it. */
function notice(
  world: World,
  walk: Walk,
  eye: Position,
  yaw: number,
  roll: () => number,
  { interest, mystery, tension }: Direction,
  glance: boolean
): Focus | undefined {
  const { probes, seen } = walk;
  // Where they will be once they have slowed down for it.
  const here = ahead(eye, walk.path, walk.run);
  let best: Subject | undefined;
  let most = -Infinity;
  function consider(subject: Subject, reach: number) {
    const p = target(subject)!;
    const d = distance(eye, p);
    if (d < 1.6 || d > reach || seen.some((other) => distance(other, p) < 3)) return;
    const facing = Math.cos(bearing(eye, p) - yaw);
    if (facing < 0.22 || Math.abs(p.y - eye.y) > d) return;
    const score = subject.priority + (p.y > 2.2 ? 2 : 0) + facing - Math.abs(d - 4) * 0.24 + roll();
    if (score <= most || !visible(walk, eye, p, subject)) return;
    most = score;
    best = subject;
  }
  world.query(R(Transform, Model), Self).each(({ position }, { id }, entity) => {
    if (Math.abs(position.$0 - eye.x) > 9 || Math.abs(position.$2 - eye.z) > 9) return;
    const details = entity.has(Stand) ? { height: 0, priority: 6 } : subjects.get(id);
    consider({ entity, ...(details ?? { height: 0.2, priority: 0.6 }) }, 7.5);
  });
  // The plinth is built into the dome, so it has no separate furniture model.
  world.query(R(Stand), Self).each(({ dome }, entity) => {
    if (dome) consider({ entity, height: 0, priority: 7 }, 12);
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
      if (visible(walk, eye, point))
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
  const d = distance(here, point);
  const dx = (point.x - here.x) / d,
    dz = (point.z - here.z) / d;
  const toward = Math.min(1.7, Math.max(0, d - 2.7 + interest));
  let stop: Point = here;
  const sidestep = side * (0.6 + 0.75 * roll());
  for (const aside of [sidestep, -sidestep, 0]) {
    const p = { x: here.x + dx * toward - dz * aside, z: here.z + dz * toward + dx * aside };
    if (clear(probes, here, p) && visible(walk, { ...p, y: eye.y }, point, best)) {
      stop = p;
      break;
    }
  }
  const duration = 2.4 + 3 * interest + roll() * 1.4 + (best.priority >= 5 ? 2 : 0);
  return { subject: best, point, stop, offset, duration, age: 0, side };
}

/**
 * Turn to the next thing on one side and wander off that way, not quite straight at it.
 * What is by the door goes unnoticed.
 */
export function survey(
  world: World,
  walk: Walk,
  eye: Position,
  yaw: number,
  side: 1 | -1,
  door: Point,
  roll: () => number
): Focus {
  let best: Subject | undefined;
  let least = Infinity;
  world.query(R(Transform, Model), Self).each(({ position }, { id }, entity) => {
    if (Math.abs(position.$0 - eye.x) > 9 || Math.abs(position.$2 - eye.z) > 9) return;
    const subject = { entity, ...(subjects.get(id) ?? { height: 0.2, priority: 0.6 }) };
    const p = target(subject)!;
    const turn = side * wrap(bearing(eye, p) - yaw);
    const cost = turn - 0.12 * subject.priority;
    if (turn < 0.5 || cost >= least || distance(eye, p) < 1.2) return;
    if (Math.abs(wrap(bearing(eye, p) - bearing(eye, door))) < 0.45) return;
    if (walk.seen.some((other) => distance(other, p) < 1)) return;
    if (!visible(walk, eye, p, subject)) return;
    least = cost;
    best = subject;
  });
  // With nothing there, look at the wall.
  const blank = yaw + side * 1.2;
  const point = best
    ? target(best)!
    : { x: eye.x - 2.5 * Math.sin(blank), y: eye.y - 0.2, z: eye.z - 2.5 * Math.cos(blank) };
  if (best) walk.seen.push(point);
  const d = distance(eye, point);
  const dx = (point.x - eye.x) / d,
    dz = (point.z - eye.z) / d;
  const reach = Math.min(1.5, d - 1.2);
  const wide = 0.35 + 0.4 * roll();
  let stop: Point = { x: eye.x, z: eye.z };
  for (const aside of [side * wide, -side * wide, 0]) {
    const step = { x: eye.x + dx * reach - dz * aside, z: eye.z + dz * reach + dx * aside };
    if (!clear(walk.probes, eye, step)) continue;
    stop = step;
    break;
  }
  return {
    point,
    stop,
    offset: { yaw: 0, pitch: (roll() - 0.5) * 0.1 },
    duration: 0.9 + 0.7 * roll(),
    age: 0,
    side,
  };
}

/**
 * Keep an eye on the director's point of interest while it is in view. The more interest, the
 * longer each look and the sooner the next. Past a certain point they stop for it, turning round
 * if they have to, and at full interest they do not look away.
 */
function attend(
  walk: Walk,
  eye: Position,
  yaw: number,
  roll: () => number,
  { point, interest }: Direction
) {
  const { probes, seen, lookTime } = walk;
  const rapt = interest > 0.6;
  let focus = walk.focus?.directed ? walk.focus : undefined;
  if (focus && focus.age >= focus.duration) {
    focus = walk.focus = undefined;
    walk.nextWatch = lookTime + (interest > 0.9 ? 0 : 8 * (1 - interest));
  }
  if (
    !point ||
    lookTime < walk.nextWatch ||
    (!focus && !rapt && Math.cos(bearing(eye, point) - yaw) < 0.22) ||
    !probes.overlooks([eye.x, eye.y, eye.z], [point.x, point.y, point.z])
  ) {
    if (focus) walk.focus = undefined;
    return;
  }
  if (!focus) {
    const side = roll() < 0.5 ? -1 : 1;
    focus = walk.focus = { point, duration: 0, age: 0, side, directed: true };
    // It has had its look. Afterwards, something else can catch their eye.
    if (!seen.some((other) => distance(other, point) < 1)) seen.push(point);
    if (seen.length > 8) seen.shift();
  }
  focus.point = point;
  focus.duration = 2 + 4 * interest;
  // Out of a run they slow to a walk before they stand still.
  focus.stop = rapt && walk.run < 0.15 ? { x: eye.x, z: eye.z } : undefined;
  walk.nextLook = walk.nextGlance = lookTime + 3;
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
  attend(walk, eye, yaw, roll, direction);
  if (elapsed >= walk.nextLook && !walk.focus) {
    // Nobody looks down a side aisle at a run.
    const glance = elapsed >= walk.nextGlance && walk.run < 0.3;
    walk.focus = notice(world, walk, eye, yaw, roll, direction, glance);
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
  if (focus.directed) return focus;
  const { subject } = focus;
  const gone = subject && !subject.entity.isAlive();
  const point = subject && !gone ? target(subject)! : focus.point;
  if (!gone && visible(walk, eye, point, subject) && focus.age < focus.duration) {
    focus.point = point;
    return focus;
  }
  // If a turn cuts the inspection short, let the next room catch our eye.
  if (focus.age < focus.duration) walk.nextLook = elapsed + 1.2;
  walk.focus = undefined;
}
