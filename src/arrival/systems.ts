import { system } from 'koota';
import { quat, vec3 } from 'math';
import { IsActive, ShakenShot } from '../camera/traits.ts';
import { Dream } from '../dream/traits.ts';
import { MoveInput } from '../input/traits.ts';
import { IsPlayer, Look } from '../player/traits.ts';
import { Time } from '../time/traits.ts';
import { DARK, SHAFT } from './config.ts';
import { EXIT, IMPACT, ride, rush, tumble } from './ride.ts';
import { Arrival } from './traits.ts';

function ease(start: number, end: number, t: number) {
  const x = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

/** Getting up takes two movements: onto hands and knees and, after a rest there, to their feet. */
function effort(rise: number) {
  const hands = Math.exp(-(((rise - 0.41) / 0.05) ** 2));
  const start = Math.exp(-((rise / 0.05) ** 2));
  return 1 - 0.94 * hands - 0.94 * start;
}

/** Let the player push up early. Left alone, they lie dazed first and take their time getting up. */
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
  const push = fall.rise > 0 || age >= IMPACT + (moving ? 0.52 : 2.4);
  const rise = push
    ? Math.min(1, fall.rise + (moving ? delta / 1.25 : (delta / 2.7) * effort(fall.rise)))
    : 0;
  world.set(Arrival, { age, rise });
});

// Keep the underlying camera tracking the player. The hard landing bypasses
// the normal stair damping, and hands back the live shot as the knees straighten.
const rotation = quat.create();
const sliding = quat.create();
const position = vec3.create();
const turn = vec3.create();
export const frameArrival = system((world) => {
  const fall = world.get(Arrival);
  if (!fall) return;
  const { age, rise } = fall;
  const look = world.queryFirst(IsPlayer)!.get(Look)!;
  const hit = age - IMPACT;
  const wake = 1 - ease(-0.02, 0.065, hit) * (1 - ease(0.21, 0.87, hit));
  // Nothing at first, then a speck of light at the bottom.
  const light = Math.min(1, Math.max(0, (age - DARK) / 0.4));
  // Film is never quite black. Hold that back as well, until there are sides to see.
  const open = 0.2 + 0.8 * ease(EXIT - 2.1, EXIT - 0.95, age);
  world.set(Dream, { wake: wake * light * open });

  const impact = Math.max(0, hit);
  const rebound = Math.exp(-impact * 9) * Math.sin(impact * 24);
  const brace = ease(0, 0.38, rise);
  const strain = Math.sin(Math.PI * rise);
  const slide = 1 - (1 - Math.min(1, impact / 0.48)) ** 2;
  ride(position, age);
  position[0] += slide * (SHAFT.landing.x - position[0]);
  position[1] += 0.17 * rebound + 0.54 * brace - 0.08 * ease(0.32, 0.48, rise);
  position[2] += slide * (SHAFT.landing.z - position[2]) - 0.14 * strain;
  const free = ease(0.04, 0.55, hit);
  const yaw = 0.22 - 0.31 * brace + free * look.yaw;
  let pitch = -0.51 + 0.46 * free - 0.38 * strain + 0.24 * rebound + free * look.pitch;
  let roll = 0.35 + 0.68 * ease(-0.045, 0.115, hit) + 0.2 * rebound - 0.95 * brace;
  // Winded, then shaky on the way up.
  const winded = ease(0.3, 1.1, hit) * (1 - ease(0.55, 1, rise));
  const shaky = Math.sin(Math.PI * rise) ** 2;
  const breath = Math.sin(2.5 * age);
  position[1] += 0.011 * winded * breath + 0.005 * shaky * Math.sin(3.7 * age);
  position[0] += 0.01 * shaky * Math.sin(1.9 * age);
  pitch += 0.015 * winded * breath;
  roll += 0.008 * winded * Math.sin(2.5 * age - 0.8) + 0.015 * shaky * Math.sin(1.9 * age + 0.6);
  // The light grows on the way down, then the eye adjusts as the room comes into view.
  const flare = 1 - ease(EXIT - 0.96, EXIT + 0.09, age);
  // From the top it has to get through forty metres of haze to be seen at all.
  const away = Math.min(1, Math.max(0, (EXIT - age) / (EXIT - DARK)));
  const glow = (1 + 9 * flare + 70 * away ** 3) / (open * open * (3 - 2 * open));
  world.set(Dream, { breath: world.get(Dream)!.breath * glow });
  quat.setAxisAngle(rotation, [0, 1, 0], yaw);
  quat.rotateX(rotation, rotation, pitch);
  quat.rotateZ(rotation, rotation, roll);
  // Head first down the slope and out of the hole, then round to face the room as we drop into it.
  const thrown = ease(EXIT - 0.3, IMPACT - 0.02, age);
  if (thrown < 1) {
    tumble(turn, age);
    quat.setAxisAngle(sliding, [0, 1, 0], Math.PI / 2 + 0.09 * Math.tanh(look.yaw));
    quat.rotateX(sliding, sliding, SHAFT.lean - Math.PI / 2 + 0.07 * Math.tanh(look.pitch));
    quat.rotateY(sliding, sliding, turn[1]);
    quat.rotateX(sliding, sliding, turn[0]);
    quat.rotateZ(sliding, sliding, turn[2]);
    quat.slerp(rotation, sliding, rotation, thrown);
  }
  world.query(ShakenShot, IsActive).each((shot) => {
    // The faster it goes, the wider the view.
    shot.fov += 16 * rush(age);
    vec3.lerp(shot.position, position, shot.position, ease(0.43, 1, rise));
    quat.slerp(shot.quaternion, rotation, shot.quaternion, ease(0.48, 1, rise));
  });
});
