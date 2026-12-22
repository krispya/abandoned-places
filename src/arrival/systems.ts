import { system } from 'koota';
import { quat, vec3 } from 'math';
import { IsActive, ShakenShot } from '../camera/traits.ts';
import { Dream } from '../dream/traits.ts';
import { MoveInput } from '../input/traits.ts';
import { IsPlayer, Look } from '../player/traits.ts';
import { Time } from '../time/traits.ts';
import { EXIT, IMPACT, SHAFT } from './config.ts';
import { Arrival } from './traits.ts';

function ease(start: number, end: number, t: number) {
  const x = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

/** Let the player push up early. Left alone, they catch their breath first. */
export const updateArrival = system((world) => {
  const fall = world.get(Arrival);
  if (!fall) return;
  if (fall.rise >= 1) {
    world.remove(Arrival);
    return;
  }
  const { delta } = world.get(Time)!;
  const { x, y } = world.get(MoveInput)!;
  const age = fall.age + delta;
  const moving = !!(x || y);
  const push = fall.rise > 0 || age >= IMPACT + (moving ? 0.52 : 1.65);
  const rise = push ? Math.min(1, fall.rise + delta / (moving ? 1.25 : 2.85)) : 0;
  world.set(Arrival, { age, rise });
});

// Keep the underlying camera tracking the player. The hard landing bypasses
// the normal stair damping, and hands back the live shot as the knees straighten.
const rotation = quat.create();
const position = vec3.create();
export const frameArrival = system((world) => {
  const fall = world.get(Arrival);
  if (!fall) return;
  const { age, rise } = fall;
  const { center, bottom, height, sill, lintel, landing } = SHAFT;
  const look = world.queryFirst(IsPlayer)!.get(Look)!;
  const hit = age - IMPACT;
  const wake = 1 - ease(-0.02, 0.065, hit) * (1 - ease(0.21, 0.87, hit));
  world.set(Dream, { wake });

  let pitch: number, roll: number, yaw: number;
  if (age < EXIT) {
    // Already moving when the shot opens. Accelerate under gravity.
    const speed = height / EXIT - 4.905 * EXIT;
    // The last frame can land a fraction of a millisecond before the fold.
    // Keep the lit opening in front of the near plane until we cross it.
    const remaining = Math.max(0.15, height - age * (speed + 4.905 * age));
    const drift = 1 - ease(1.4, EXIT, age);
    vec3.set(
      position,
      center + 0.115 * Math.sin(3.3 * age) * drift,
      bottom + remaining,
      center + 0.09 * Math.cos(4.6 * age) * drift
    );
    pitch = -Math.PI / 2 + (0.045 * Math.sin(5.4 * age) + 0.07 * Math.tanh(look.pitch)) * drift;
    yaw = 0;
    roll = -0.22 + 0.22 * Math.sin(3.8 * age) + 0.37 * age + 0.09 * Math.tanh(look.yaw);
  } else {
    // The mouth changes the direction of the fall. Slide past the sill,
    // strike one shoulder, bounce once, then settle just above the carpet.
    const flight = Math.min(1, (age - EXIT) / (IMPACT - EXIT));
    const impact = Math.max(0, hit);
    const rebound = Math.exp(-impact * 9) * Math.sin(impact * 24);
    const brace = ease(0, 0.38, rise);
    const strain = Math.sin(Math.PI * rise);
    const floor = 0.15 + 0.17 * rebound + 0.54 * brace - 0.08 * ease(0.32, 0.48, rise);
    const drop = flight * (0.54 + 0.46 * flight);
    const slide = 0.35 * (1 - ease(0, 0.36, hit));
    vec3.set(
      position,
      center + 0.27 * flight - 0.25 * brace,
      ((sill + lintel) / 2) * (1 - drop) + floor * drop,
      (center + 1.02) * (1 - flight) + (landing + slide) * flight - 0.14 * strain
    );
    const free = ease(0.04, 0.55, hit);
    yaw = 0.22 * flight - 0.31 * brace + free * look.yaw;
    pitch = -1.12 + 0.61 * flight + 0.46 * free - 0.38 * strain + 0.24 * rebound + free * look.pitch;
    roll = 0.72 - 0.37 * flight + 0.68 * ease(-0.045, 0.115, hit) + 0.2 * rebound - 0.95 * brace;
    // Eyes adjusted to darkness take a moment to recover in the office.
    const dream = world.get(Dream)!;
    world.set(Dream, { breath: dream.breath * (1 + 7 * Math.exp(-19 * (age - EXIT))) });
    if (rise >= 1) return;
  }
  quat.setAxisAngle(rotation, [0, 1, 0], yaw);
  quat.rotateX(rotation, rotation, pitch);
  quat.rotateZ(rotation, rotation, roll);
  world.query(ShakenShot, IsActive).each((shot) => {
    vec3.lerp(shot.position, position, shot.position, ease(0.43, 1, rise));
    quat.slerp(shot.quaternion, rotation, shot.quaternion, ease(0.48, 1, rise));
  });
});
