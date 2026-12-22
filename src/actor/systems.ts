import { system, type TraitRecord, type World } from 'koota';
import { Direction } from '../director/traits.ts';
import { Activity, Guidance, LookInput, MoveInput } from '../input/traits.ts';
import { CELL, rand, type Layout } from '../level/layout.ts';
import { DARK, LAST } from '../level/config.ts';
import { BREACH, CHANNEL, LANDING, LEDGE } from '../level/breach.ts';
import { FloorPlan, Revelation } from '../level/traits.ts';
import { createProbes } from '../physics/queries.ts';
import { Character, Physics } from '../physics/traits.ts';
import { EYE_UP, NECK_HEIGHT } from '../player/config.ts';
import { IsPlayer, Look } from '../player/traits.ts';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import { lookAround } from './attention.ts';
import { ahead, bearing, clear, distance, followRoute, wrap, type Position } from './route.ts';
import { beginWalk, FIRST_IDLE_DELAY, Idle, IDLE_DELAY, type Walk } from './traits.ts';

const WARMUP_SECONDS = 2.5;

/** Ease the head into a turn as well as out of it. Rates are in radians per second. */
function turn(rate: number, error: number, limit: number, dt: number) {
  const want = limit * Math.tanh((4 * error) / limit);
  return rate + (want - rate) * (1 - Math.exp(-dt * 11));
}

// A scare interrupts an inspection. Give it a beat before breaking into a run,
// then wait for a straight stretch long enough to take two strides.
function flight(walk: Walk, fear: number, canRun: boolean, delta: number, roll: () => number) {
  walk.recover = Math.max(0, walk.recover - delta);
  if (walk.flight > 0) {
    walk.flight = fear < 0.32 || walk.returning ? 0 : Math.max(0, walk.flight - delta);
    if (!walk.flight) walk.recover = 1.6 + 2.3 * roll();
  } else if (!walk.recover && !walk.returning) {
    walk.alarm = Math.min(1, Math.max(0, walk.alarm + delta * (fear - 0.51) * 3));
    if (walk.alarm === 1 && canRun) {
      walk.flight = 3.1 + 2.5 * roll() + fear;
      walk.alarm = 0;
    }
  }
  const goal = walk.flight > 0 && canRun ? 1 : 0;
  walk.run += (goal - walk.run) * (1 - Math.exp(-delta * (goal ? 3.2 : 7.5)));
  return walk.run;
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
  const { tension, mystery, fear } = direction;
  const col = Math.floor(eye.x / CELL),
    row = Math.floor(eye.z / CELL);
  const roll = () => rand(plan, col, row, 1700 + walk.sequence++);
  // The eyes lead the first steps. Give the opening glance time to finish at the slower tempo.
  walk.warmup = Math.min(1, walk.warmup + delta / WARMUP_SECONDS);
  const t = walk.warmup;
  const stride = t * t * (3 - 2 * t);
  const lookDelta = delta * (0.12 + 0.88 * stride);
  const room = plan.at(col, row).room;
  if (!plan.forgets && (room.attempt ?? 0) >= LAST + 3 && !walk.returning) {
    walk.returning = true;
    walk.path.length = 0;
    walk.focus = undefined;
    walk.nextRoute = 0;
  }
  const startled = walk.returning || fear > 0.51 || walk.flight > 0;
  if (startled) walk.focus = undefined;
  const focus = startled
    ? undefined
    : lookAround(world, walk, eye, look.yaw, roll, direction, lookDelta);
  const stop = focus?.stop;
  followRoute(walk, plan, eye, look.yaw, mystery, roll, time);

  const step = stop ?? ahead(eye, walk.path, 0.68);
  const beyond = ahead(eye, walk.path, 2.2);
  const heading = bearing(eye, step);
  let yaw = walk.path.length ? bearing(eye, beyond) + 0.045 * Math.sin(elapsed * 0.83) : look.yaw;
  const stairs = plan.at(col, row).descent;
  let pitch = (stairs ? -0.23 : -0.07) + 0.025 * Math.sin(elapsed * 1.18);
  const open =
    !stairs &&
    !stop &&
    distance(eye, beyond) > 1.65 &&
    Math.cos(heading - look.yaw) > 0.83 &&
    Math.cos(heading - bearing(eye, beyond)) > 0.93;
  const run = flight(
    walk,
    fear,
    open && (fear > 0.51 || walk.flight > 0) && clear(walk.probes, eye, beyond, 1.12),
    delta,
    roll
  );
  const hesitate = walk.returning ? 0 : Math.sin(Math.PI * walk.alarm);
  yaw += 0.3 * hesitate * Math.sin(elapsed * 3.4);
  let speed =
    walk.pace * (1 - 0.42 * tension + 0.04 * Math.sin(elapsed * 1.41)) * (1 - 0.48 * hesitate);
  speed += (0.95 + 0.035 * Math.sin(elapsed * 2.1) - speed) * run;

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
    run,
    x: -Math.sin(heading) * speed,
    z: -Math.cos(heading) * speed,
    yaw: walk.yawRate * lookDelta,
    pitch: walk.pitchRate * lookDelta,
  });
}

// Pause at the torn lip, follow the fall with the eyes, then find the lit channel.
// The normal route finder samples the office floor above our heads down here.
function investigate(world: World, walk: Walk, eye: Position, look: TraitRecord<typeof Look>) {
  const { delta, elapsed } = world.get(Time)!;
  const above = eye.y > 0;
  const falling = !above && eye.y > LANDING + NECK_HEIGHT + EYE_UP + 0.1;
  const range = distance(eye, BREACH);
  const edge = above && range < 2.35;
  if (edge || (!above && !falling)) walk.watch += delta;
  if (falling) walk.watch = 0;
  const pause = edge ? walk.watch < 4 : !above && walk.watch < 2;
  const onPath = eye.z > BREACH.z + LEDGE.z - 1 && Math.abs(eye.x - BREACH.x) < 1.2;
  let target = above ? BREACH : { x: BREACH.x, z: BREACH.z + (onPath ? CHANNEL.end : LEDGE.z - 1.1) };
  // A player can leave us behind the chair. Walk around its back to the clear side.
  if (
    above &&
    eye.x < BREACH.x - 1.6 &&
    Math.abs(eye.z - BREACH.z) < 0.94 &&
    !clear(walk.probes, eye, BREACH, 1)
  ) {
    target = { x: eye.x, z: BREACH.z + (eye.z < BREACH.z ? -1.3 : 1.3) };
  }
  const heading = bearing(eye, target);
  const gaze = above
    ? range > 0.45
      ? heading
      : Math.PI
    : heading + 0.55 * Math.sin(1.05 * walk.watch) * Math.exp(-0.22 * walk.watch);
  const pitch = above ? (edge ? -1.13 : -0.51) : falling ? -0.78 : 0.07 + 0.15 * Math.sin(walk.watch);
  walk.yawRate = turn(walk.yawRate, wrap(gaze - look.yaw) + 0.055 * Math.sin(elapsed), 1.85, delta);
  walk.pitchRate = turn(walk.pitchRate, pitch - look.pitch, 1.15, delta);
  const speed =
    pause || falling ? 0 : Math.max(0, Math.cos(heading - look.yaw)) * (above ? 0.6 : 0.92);
  world.set(Guidance, {
    run: 0,
    x: -Math.sin(heading) * speed,
    z: -Math.cos(heading) * speed,
    yaw: walk.yawRate * delta,
    pitch: walk.pitchRate * delta,
  });
}

/** Read real input before the player consumes it. A single gesture ends the whole performance. */
export const updateActor = system((world) => {
  const idle = world.get(Idle)!;
  const now = world.get(Time)!.current;
  const activity = world.get(Activity)!;
  if ((world.get(Revelation)?.since ?? Infinity) < DARK) {
    if (!world.has(Guidance)) world.add(Guidance);
    world.set(Guidance, { run: 0, x: 0, z: 0, yaw: 0, pitch: 0 });
    if (idle.walk) {
      idle.walk.focus = undefined;
      idle.walk.path.length = 0;
      idle.walk.nextRoute = 0;
      idle.walk.returning = false;
      idle.walk.watch = 0;
      idle.walk.run = idle.walk.alarm = idle.walk.flight = idle.walk.recover = 0;
    }
    return;
  }
  if (!idle.walk && world.has(Guidance)) world.remove(Guidance);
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
  if (plan.sealed) investigate(world, idle.walk, eye, player.get(Look)!);
  else wander(world, idle.walk, plan, eye, player.get(Look)!);
});
