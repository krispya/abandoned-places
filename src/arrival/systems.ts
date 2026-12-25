import { system } from 'koota';
import { quat, vec3 } from 'math';
import { IsActive, ShakenShot } from '../camera/traits.ts';
import { Dream } from '../dream/traits.ts';
import { MoveInput } from '../input/traits.ts';
import { IsPlayer, Look } from '../player/traits.ts';
import { Time } from '../time/traits.ts';
import { BANK_HIT, DARK, DRIFT, DROP_SPEED, GRAVITY, IMPACT, PULL, SHAFT } from './config.ts';
import { Arrival } from './traits.ts';

function ease(start: number, end: number, t: number) {
  const x = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

/** Getting up takes three efforts, with a rest on hands and knees and a shorter one on one knee. */
function effort(rise: number) {
  const hands = Math.exp(-(((rise - 0.37) / 0.045) ** 2));
  const knee = Math.exp(-(((rise - 0.63) / 0.035) ** 2));
  const start = Math.exp(-((rise / 0.05) ** 2));
  return 1 - 0.93 * hands - 0.85 * knee - 0.94 * start;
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
export const frameArrival = system((world) => {
  const fall = world.get(Arrival);
  if (!fall) return;
  const { age, rise } = fall;
  const { bank, lean, length } = SHAFT;
  const look = world.queryFirst(IsPlayer)!.get(Look)!;
  const hit = age - IMPACT;
  const wake = 1 - ease(-0.02, 0.065, hit) * (1 - ease(0.21, 0.87, hit));
  // Nothing at first. Then the light at the bottom, and the sides as the eye finds them.
  const light = Math.min(1, Math.max(0, (age - DARK) / 0.8));
  world.set(Dream, { wake: wake * light });

  const bend = Math.max(DARK, age) - BANK_HIT;
  // The last wall takes the speed of the slide and throws us round. Travel
  // through the opening and down to the carpet on the same ballistic arc.
  const flight = Math.min(Math.max(0, bend), IMPACT - BANK_HIT);
  const impact = Math.max(0, hit);
  const kick = bend > 0 ? Math.exp(-bend * 7) * Math.sin(bend * 20) : 0;
  const recoil = ease(0, 0.175, bend);
  const out = ease(0, IMPACT - BANK_HIT, bend);
  const rebound = Math.exp(-impact * 9) * Math.sin(impact * 24);
  const brace = ease(0, 0.38, rise);
  const strain = Math.sin(Math.PI * rise);
  const slide = 1 - (1 - Math.min(1, impact / 0.48)) ** 2;
  const drop = flight * (DROP_SPEED + 0.5 * GRAVITY * flight);
  vec3.set(
    position,
    bank.x - 2.73 * flight - 0.08 * kick - 0.17 * slide + 0.13 * brace,
    bank.y - drop + 0.17 * rebound + 0.54 * brace - 0.08 * ease(0.32, 0.48, rise),
    bank.z - flight * (0.08 + 1.64 * flight) - 0.76 * slide - 0.14 * strain
  );
  const free = ease(0.04, 0.55, hit);
  const yaw = 0.56 + 0.17 * kick - 0.34 * out - 0.31 * brace + free * look.yaw;
  let pitch =
    -1.35 +
    0.25 * kick +
    0.34 * recoil +
    0.5 * out +
    0.46 * free -
    0.38 * strain +
    0.24 * rebound +
    free * look.pitch;
  let roll =
    0.33 -
    0.58 * kick -
    0.58 * recoil +
    0.6 * out +
    0.68 * ease(-0.045, 0.115, hit) +
    0.2 * rebound -
    0.95 * brace;
  // Winded, then shaky on the way up.
  const winded = ease(0.3, 1.1, hit) * (1 - ease(0.55, 1, rise));
  const shaky = Math.sin(Math.PI * rise) ** 2;
  const breath = Math.sin(2.5 * age);
  position[1] += 0.011 * winded * breath + 0.012 * shaky * Math.sin(3.7 * age);
  position[0] += 0.022 * shaky * Math.sin(1.9 * age);
  pitch += 0.015 * winded * breath;
  roll += 0.008 * winded * Math.sin(2.5 * age - 0.8) + 0.035 * shaky * Math.sin(1.9 * age + 0.6);
  if (bend < 0) {
    // Head first down the slope, just over the carpet, rattling harder with the speed.
    const run = bend + BANK_HIT - DARK;
    const rattle = (0.011 * run * PULL) / 15;
    const left = length - (PULL * run ** 2) / 2;
    const over = 0.05 * Math.sin(3.1 * bend) + rattle * Math.sin(47 * bend);
    vec3.set(
      position,
      bank.x + left * Math.sin(lean) - over * Math.cos(lean),
      bank.y + left * Math.cos(lean) + over * Math.sin(lean),
      bank.z - (DRIFT * left) / length + 0.05 * Math.sin(4.3 * bend) + rattle * Math.sin(61 * bend)
    );
  }
  // The light grows in the bend, then the eye adjusts as the room comes into view.
  const flare = 1 - ease(-0.6, 0.45, bend);
  world.set(Dream, { breath: world.get(Dream)!.breath * (1 + 9 * flare) });
  quat.setAxisAngle(rotation, [0, 1, 0], yaw);
  quat.rotateX(rotation, rotation, pitch);
  quat.rotateZ(rotation, rotation, roll);
  const thrown = ease(-0.05, 0.36, bend);
  if (thrown < 1) {
    quat.setAxisAngle(
      sliding,
      [0, 1, 0],
      Math.PI / 2 + 0.05 * Math.sin(2.6 * bend) + 0.09 * Math.tanh(look.yaw)
    );
    quat.rotateX(
      sliding,
      sliding,
      lean - Math.PI / 2 + 0.04 * Math.sin(4.2 * bend) + 0.07 * Math.tanh(look.pitch)
    );
    quat.rotateZ(sliding, sliding, 0.16 * Math.sin(3.3 * bend) - 0.12 * bend);
    quat.slerp(rotation, sliding, rotation, thrown);
  }
  world.query(ShakenShot, IsActive).each((shot) => {
    vec3.lerp(shot.position, position, shot.position, ease(0.43, 1, rise));
    quat.slerp(shot.quaternion, rotation, shot.quaternion, ease(0.48, 1, rise));
  });
});
