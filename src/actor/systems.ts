import { system, type TraitRecord, type World } from 'koota';
import { Arrival } from '../arrival/traits.ts';
import { Direction } from '../director/traits.ts';
import { Activity, Guidance, LookInput, MoveInput } from '../input/traits.ts';
import { CELL, rand, type Layout } from '../level/layout.ts';
import { inHome, fromHome, CLOCK, DOOR, WINDOW, REST, YELLOW } from '../level/bedroom.ts';
import { Bedroom, DoorCycle, FloorPlan, Revelation } from '../level/traits.ts';
import { createProbes } from '../physics/queries.ts';
import { Character, Physics } from '../physics/traits.ts';
import { EYE_UP, NECK_HEIGHT } from '../player/config.ts';
import { IsPlayer, Look, Stature } from '../player/traits.ts';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import { lookAround } from './attention.ts';
import { balk, beginDaze, comeRound, flinch } from './daze.ts';
import { moveHead } from './gaze.ts';
import { ahead, bearing, clear, distance, followRoute, wrap, type Position } from './route.ts';
import { beginWalk, FIRST_IDLE_DELAY, Idle, IDLE_DELAY, type Walk } from './traits.ts';

const WARMUP_SECONDS = 2.5;
const SETTLE_SECONDS = 9;

/** Ease the head into a turn as well as out of it. Rates are in radians per second. */
function turn(rate: number, error: number, limit: number, dt: number, settled: number) {
  const want = limit * Math.tanh(((1.5 + 2.5 * settled) * error) / limit);
  return rate + (want - rate) * (1 - Math.exp(-dt * (2.5 + 8.5 * settled)));
}

// A scare interrupts an inspection. Give it a beat before breaking into a run,
// then wait for a straight stretch long enough to take two strides.
function flight(walk: Walk, fear: number, canRun: boolean, delta: number, roll: () => number) {
  walk.recover = Math.max(0, walk.recover - delta);
  if (walk.flight > 0) {
    walk.flight = fear < 0.32 ? 0 : Math.max(0, walk.flight - delta);
    if (!walk.flight) walk.recover = 1.6 + 2.3 * roll();
  } else if (!walk.recover) {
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
  const roll = () => rand(walk, col, row, 1700 + walk.sequence++);
  // The eyes lead the first steps. Give the opening glance time to finish at the slower tempo.
  walk.warmup = Math.min(1, walk.warmup + delta / WARMUP_SECONDS);
  const t = walk.warmup;
  const stride = t * t * (3 - 2 * t);
  // Dazed by the fall, make sense of the room first and be slow to set out.
  if (!walk.daze && !walk.focus?.stop)
    walk.settled = Math.min(1, walk.settled + delta / SETTLE_SECONDS);
  const settled = walk.settled * walk.settled * (3 - 2 * walk.settled);
  // Until then the flashing lights outside get a start out of them.
  walk.flash = world.get(DoorCycle)!.power !== 1 && walk.flash > 1 ? 0 : walk.flash + delta;
  const lookDelta = delta * (0.12 + 0.88 * stride);
  if (plan.blueDoor && !walk.followingLight) {
    walk.followingLight = true;
    walk.path.length = 0;
    walk.nextRoute = 0;
  }
  const startled = !!plan.blueDoor || fear > 0.51 || walk.flight > 0;
  if (startled) {
    walk.focus = undefined;
    walk.daze = undefined;
  }
  const focus = startled
    ? undefined
    : walk.daze
      ? comeRound(world, walk, eye, look.yaw, elapsed, delta, roll)
      : lookAround(world, walk, eye, look.yaw, roll, direction, lookDelta);

  const stop = focus?.stop;
  followRoute(walk, plan, eye, look.yaw, mystery, roll, time);

  const step = stop ?? ahead(eye, walk.path, 0.68);
  const aheadOfTurn = ahead(eye, walk.path, 2.2);
  const beyond =
    walk.path.length > 1 &&
    !walk.probes.visible([eye.x, eye.y, eye.z], [aheadOfTurn.x, eye.y, aheadOfTurn.z])
      ? walk.path[0]!
      : aheadOfTurn;
  // Not walking quite straight either, until close to where they are going.
  const weave = walk.daze ? 0.45 * Math.min(1, distance(eye, step)) * Math.sin(elapsed * 1.31) : 0;
  const heading = bearing(eye, step) + weave;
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
  const hesitate = Math.sin(Math.PI * walk.alarm);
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
    if (stop && focus.gait !== undefined) {
      speed = focus.gait * Math.min(1, distance(eye, stop) / 0.2);
    } else if (stop && walk.settled < 1) {
      // Stand and look, then take a step or two that way and stop.
      const set = Math.min(1, Math.max(0, age - 0.6) / 0.35);
      speed = 0.95 * set * Math.min(1, distance(eye, stop) / 0.16);
    } else speed *= stop ? 0.62 * Math.min(1, age / 0.55) : focus.subject ? 0.94 : 0.78;
  }
  if (!stop) {
    speed *= Math.max(0, Math.cos(wrap(heading - look.yaw) * 0.86));
    speed *= 1 - balk(walk) * (1 - settled);
  }
  if (!stop || walk.settled === 1) speed *= Math.min(1, distance(eye, step) / 0.48);
  speed *= stride * Math.max(run, 0.42 + 0.58 * settled);
  const off = wrap(yaw - look.yaw);
  let yawed: number, pitched: number;
  if (walk.turn || (walk.settled < 1 && (stop || Math.abs(off) > 0.5))) {
    // Still dazed. Once the feet are going, let the way ahead steer the head again.
    const moved = moveHead(
      walk.turn,
      off,
      pitch - look.pitch,
      settled,
      focus?.haste ?? 1,
      delta,
      roll
    );
    const steered = walk.settled === 1 || (!stop && Math.abs(off) < 0.3);
    walk.turn = steered && moved.turn.age >= moved.turn.duration ? undefined : moved.turn;
    // Whatever the head was doing runs out into the turn.
    walk.yawRate *= Math.exp(-6 * delta);
    walk.pitchRate *= Math.exp(-6 * delta);
    yawed = moved.yaw + walk.yawRate * delta;
    pitched = moved.pitch + walk.pitchRate * delta;
  } else {
    walk.yawRate = turn(walk.yawRate, off, 1.65 + tension * 0.72, lookDelta, settled);
    walk.pitchRate = turn(walk.pitchRate, pitch - look.pitch, 0.95, lookDelta, settled);
    yawed = walk.yawRate * lookDelta;
    pitched = walk.pitchRate * lookDelta;
  }
  // Out of breath and not quite steady, less and less.
  const unsteady = stride * (1 - settled);
  const sway = {
    yaw: unsteady * (0.011 * Math.sin(elapsed * 0.93) + 0.006 * Math.sin(elapsed * 2.17 + 1)),
    pitch:
      unsteady * (0.013 * Math.sin(elapsed * 2.5) + 0.007 * Math.sin(elapsed * 0.71)) +
      0.055 * flinch(walk) * (1 - settled),
  };
  yawed += sway.yaw - walk.sway.yaw;
  pitched += sway.pitch - walk.sway.pitch;
  walk.sway = sway;
  world.set(Guidance, {
    run,
    x: -Math.sin(heading) * speed,
    z: -Math.cos(heading) * speed,
    yaw: yawed,
    pitch: pitched,
  });
}

/** Let the room register, then stay with the rain until the latch clicks. */
function observeHome(world: World, walk: Walk, position: Position, look: TraitRecord<typeof Look>) {
  const pose = world.queryFirst(Bedroom)!.get(Bedroom)!;
  const eye = { ...inHome(pose, position.x, position.z), y: position.y };
  const { delta, elapsed } = world.get(Time)!;
  const age = world.get(Revelation)!.since;
  const landing = eye.x < -2.5;
  const listening = age < REST;
  const watchingRain = listening && age >= 2.6;
  let goal = landing
    ? { x: YELLOW.x - 1.65, z: YELLOW.z }
    : listening
      ? { x: WINDOW[0] + 0.19, z: WINDOW[2] - 1.02 }
      : Math.abs(eye.z - DOOR.z) > 0.22
        ? { x: -0.49, z: DOOR.z }
        : { x: -3.8, z: DOOR.z };
  // If control was handed back by the head of the bed, round its foot
  // before cutting across to the window or the doorway.
  if (eye.x > 1.35 && eye.z < 1.46) goal = { x: 1.64, z: DOOR.z };
  const heading = bearing(eye, goal) + pose.yaw;
  const move = (listening && age > 3.6) || age > REST + 2.7;
  const speed = move
    ? Math.min(0.63, distance(eye, goal)) * Math.max(0, Math.cos(heading - look.yaw))
    : 0;
  const explore = landing
    ? 0.42 * Math.exp(-(((eye.x + 4.3) / 0.56) ** 2)) -
      0.28 * Math.exp(-(((eye.x + 5.6) / 0.52) ** 2))
    : (watchingRain ? 0.045 : 0.09) * Math.sin(elapsed * 0.74);
  let yaw = bearing(eye, move || landing ? goal : DOOR);
  let pitch = landing ? Math.atan2(0.36, distance(eye, goal)) : 0.04 * Math.sin(0.63 * elapsed);
  if (listening && age > 1.3) {
    const [centre, y, z] = watchingRain ? WINDOW : CLOCK;
    // Look past the centre bar and follow a drop down the glass.
    const x = watchingRain ? centre + 0.13 : centre;
    const drop = watchingRain ? 0.22 * Math.exp(-(((age - 9.8) / 1.3) ** 2)) : 0;
    const target = fromHome(pose, [x, y - drop, z]);
    if (walk.probes.visible([position.x, position.y, position.z], target)) {
      const point = { x, z };
      yaw = bearing(eye, point);
      pitch = Math.atan2(target[1] - eye.y, distance(eye, point));
    }
  }
  walk.yawRate = turn(walk.yawRate, wrap(pose.yaw + yaw + explore - look.yaw), 1.5, delta, 1);
  walk.pitchRate = turn(walk.pitchRate, pitch - look.pitch, 0.78, delta, 1);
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
  const fall = world.get(Arrival);
  // On hands and knees the head can come up and look.
  if (fall && fall.rise < 0.3) return;
  if (now - idle.lastInput < (idle.first ? FIRST_IDLE_DELAY : IDLE_DELAY)) return;

  const player = world.queryFirst(IsPlayer)!;
  const [x, y, z] = player.get(Transform)!.position;
  const plan = world.get(FloorPlan)!;
  if (!idle.walk || idle.walk.plan !== plan) {
    idle.walk = beginWalk(
      createProbes(world.get(Physics)!, player.get(Character)!),
      { x, z },
      plan,
      idle.first,
      idle.seed++
    );
    if (fall && idle.first) {
      // Only a hands-free start does this. The head comes round while the body is still getting up.
      idle.walk.daze = beginDaze(plan);
      idle.walk.settled = 0;
    }
    if (!world.has(Guidance)) world.add(Guidance);
  }
  const eye = { x, y: y + (NECK_HEIGHT + EYE_UP) * player.get(Stature)!.eyeScale, z };
  // A fold can carry us into another corridor in a single step.
  if (distance(eye, idle.walk.progress) > 2) {
    idle.walk.focus = undefined;
    idle.walk.path.length = 0;
    idle.walk.nextRoute = 0;
  }
  if (plan.bedroom) observeHome(world, idle.walk, eye, player.get(Look)!);
  else wander(world, idle.walk, plan, eye, player.get(Look)!);
});
