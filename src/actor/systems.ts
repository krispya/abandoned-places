import { system, type TraitRecord, type World } from 'koota';
import { Direction } from '../director/traits.ts';
import { Activity, Guidance, LookInput, MoveInput } from '../input/traits.ts';
import { CELL, rand, type Layout } from '../level/layout.ts';
import { FloorPlan } from '../level/traits.ts';
import { createProbes } from '../physics/queries.ts';
import { Character, Physics } from '../physics/traits.ts';
import { EYE_UP, NECK_HEIGHT } from '../player/config.ts';
import { IsPlayer, Look } from '../player/traits.ts';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import { lookAround } from './attention.ts';
import { ahead, bearing, distance, followRoute, wrap, type Position } from './route.ts';
import { beginWalk, FIRST_IDLE_DELAY, Idle, IDLE_DELAY, type Walk } from './traits.ts';

const WARMUP_SECONDS = 2.5;

/** Ease the head into a turn as well as out of it. Rates are in radians per second. */
function turn(rate: number, error: number, limit: number, dt: number) {
  const want = limit * Math.tanh((4 * error) / limit);
  return rate + (want - rate) * (1 - Math.exp(-dt * 11));
}

function wander(
  world: World,
  walk: Walk,
  plan: Layout,
  eye: Position,
  look: TraitRecord<typeof Look>
) {
  const time = world.get(Time)!;
  const { elapsed, delta } = time;
  const direction = world.get(Direction)!;
  const { tension, mystery } = direction;
  const col = Math.floor(eye.x / CELL),
    row = Math.floor(eye.z / CELL);
  const roll = () => rand(plan, col, row, 1700 + walk.sequence++);
  // The eyes lead the first steps. Give the opening glance time to finish at the slower tempo.
  walk.warmup = Math.min(1, walk.warmup + delta / WARMUP_SECONDS);
  const t = walk.warmup;
  const stride = t * t * (3 - 2 * t);
  const lookDelta = delta * (0.12 + 0.88 * stride);
  const focus = lookAround(world, walk, eye, look.yaw, roll, direction, lookDelta);
  const stop = focus?.stop;
  followRoute(walk, plan, eye, look.yaw, mystery, roll, time);

  const step = stop ?? ahead(eye, walk.path, 0.68);
  const beyond = ahead(eye, walk.path, 2.2);
  const heading = bearing(eye, step);
  let yaw = walk.path.length ? bearing(eye, beyond) + 0.045 * Math.sin(elapsed * 0.83) : look.yaw;
  const stairs = plan.at(col, row).descent;
  let pitch = (stairs ? -0.23 : -0.07) + 0.025 * Math.sin(elapsed * 1.18);
  let speed = walk.pace * (1 - 0.42 * tension + 0.04 * Math.sin(elapsed * 1.41));

  if (focus) {
    const { point, side, age, duration, offset } = focus;
    // Only search around a subject when stopping for a closer look.
    const sweep = stop ? Math.sin((Math.PI * Math.max(0, age / duration - 0.25)) / 0.75) : 0;
    yaw = bearing(eye, point) + (offset?.yaw ?? 0) + side * (0.09 + 0.16 * mystery) * sweep;
    const elevation = Math.atan2(point.y - eye.y, distance(eye, point));
    pitch = elevation + (offset?.pitch ?? 0) + (elevation < -0.3 ? 0.13 : -0.11) * sweep;
    // Turn towards it before taking the first step across.
    speed *= stop ? 0.62 * Math.min(1, age / 0.55) : focus.subject ? 0.94 : 0.78;
  }
  if (!stop) {
    speed *= Math.max(0, Math.cos(wrap(heading - look.yaw) * 0.86));
  }
  speed *= stride * Math.min(1, distance(eye, step) / 0.48);
  walk.yawRate = turn(walk.yawRate, wrap(yaw - look.yaw), 1.65 + tension * 0.72, lookDelta);
  walk.pitchRate = turn(walk.pitchRate, pitch - look.pitch, 0.95, lookDelta);
  world.set(Guidance, {
    x: -Math.sin(heading) * speed,
    z: -Math.cos(heading) * speed,
    yaw: walk.yawRate * lookDelta,
    pitch: walk.pitchRate * lookDelta,
  });
}

/** Read real input before the player consumes it. A single gesture ends the whole performance. */
export const updateActor = system((world) => {
  const idle = world.get(Idle)!;
  const now = world.get(Time)!.current;
  const activity = world.get(Activity)!;
  const move = world.get(MoveInput)!;
  const look = world.get(LookInput)!;
  if (
    activity.changed ||
    activity.held ||
    move.x ||
    move.y ||
    move.sprint ||
    look.dx ||
    look.dy ||
    look.turnRate
  ) {
    if (activity.changed) world.set(Activity, { changed: false });
    idle.first = false;
    idle.lastInput = now;
    if (idle.walk) {
      idle.walk = undefined;
      world.remove(Guidance);
    }
    return;
  }
  // Count time on the input clock even on devices too slow for a full simulation step.
  if (idle.lastInput < 0) idle.lastInput = now;
  if (now - idle.lastInput < (idle.first ? FIRST_IDLE_DELAY : IDLE_DELAY)) return;

  const player = world.queryFirst(IsPlayer)!;
  const [x, y, z] = player.get(Transform)!.position;
  const plan = world.get(FloorPlan)!;
  if (!idle.walk) {
    idle.walk = beginWalk(
      createProbes(world.get(Physics)!, player.get(Character)!),
      { x, z },
      plan,
      idle.first
    );
    world.add(Guidance);
  }
  const eye = { x, y: y + NECK_HEIGHT + EYE_UP, z };
  // A fold can carry us into another corridor in a single step.
  if (distance(eye, idle.walk.progress) > 2) {
    idle.walk.focus = undefined;
    idle.walk.path.length = 0;
    idle.walk.nextRoute = 0;
  }
  wander(world, idle.walk, plan, eye, player.get(Look)!);
});
