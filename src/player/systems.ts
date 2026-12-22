import { Global, R, system } from 'koota';
import { quat, vec3 } from 'math';
import { Arrival } from '../arrival/traits.ts';
import { Guidance, LookInput, MoveInput } from '../input/traits.ts';
import { moveCharacter } from '../physics/context.ts';
import { Character, Physics } from '../physics/traits.ts';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import {
  ACCELERATION,
  DECELERATION,
  EYE_FORWARD,
  EYE_UP,
  LOOK_SENSITIVITY,
  MAX_PITCH,
  NECK_HEIGHT,
  SPRINT_SPEED,
  WALK_SPEED,
} from './config.ts';
import { Gait, Head, IsPlayer, Look, Stature, Velocity } from './traits.ts';

const _rotation = quat.create();
const _before = vec3.create();
const _eye = vec3.create();
const _reach = vec3.create();
const UP = [0, 1, 0] as const;

/** Consume mouse and swipe travel once, and integrate held steering over time. */
export const updateLook = system((world) => {
  const guide = world.get(Guidance);
  world
    .query(Look, Transform, Global(LookInput), R(Global(Time)), IsPlayer)
    .each((look, transform, input, time) => {
      const yaw = guide?.yaw ?? -(input.dx * LOOK_SENSITIVITY + input.turnRate * time.delta);
      const pitch = guide?.pitch ?? -input.dy * LOOK_SENSITIVITY;
      input.dx = 0;
      input.dy = 0;
      if (!yaw && !pitch) return;
      look.yaw += yaw;
      look.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, look.pitch + pitch));
      // The body turns with the view
      transform.rotation.write(quat.setAxisAngle(_rotation, UP, look.yaw));
    });
});

/** Walks the player where the input points, as fast as a body can change its mind. */
export const updateMovement = system((world) => {
  if (world.has(Arrival)) return;
  const guide = world.get(Guidance);
  world
    .query(
      Transform,
      Velocity,
      R(Look, Character, Stature, Global(Physics), Global(MoveInput), Global(Time)),
      IsPlayer
    )
    .each((transform, velocity, look, character, stature, physics, input, time) => {
      if (time.delta <= 0) return;

      // Forward is -Z at a yaw of zero
      const sin = Math.sin(look.yaw);
      const cos = Math.cos(look.yaw);
      const directionX = guide?.x ?? cos * input.x - sin * input.y;
      const directionZ = guide?.z ?? -sin * input.x - cos * input.y;
      const length = Math.hypot(directionX, directionZ);
      const scale = length > 1 ? 1 / length : 1;
      const run = guide?.run ?? (input.sprint && input.y > 0 ? 1 : 0);
      const speed = (WALK_SPEED + (SPRINT_SPEED - WALK_SPEED) * run) * Math.sqrt(stature.scale);
      const wishX = directionX * scale * speed;
      const wishZ = directionZ * scale * speed;

      const rate = length > 0 ? ACCELERATION : DECELERATION;
      const blend = 1 - Math.exp(-rate * time.delta);
      const x = velocity.value.$0 + (wishX - velocity.value.$0) * blend;
      const z = velocity.value.$2 + (wishZ - velocity.value.$2) * blend;

      transform.position.read(_before);
      const fall = moveCharacter(physics, character, x, z, velocity.value.$1, time.delta);
      const [px, py, pz] = character.position;
      transform.position.write([px, py, pz]);

      // What the body really did, so a wall takes the speed that ran into it
      velocity.value.write([(px - _before[0]) / time.delta, fall, (pz - _before[2]) / time.delta]);
    });
});

/** Advances the walk cycle by the ground the body covers. */
export const updateGait = system((world) => {
  world
    .query(Gait, R(Velocity, Stature, Global(Time)), IsPlayer)
    .each((gait, velocity, stature, time) => {
      const speed = Math.hypot(velocity.value.$0, velocity.value.$2);
      const target = Math.min(speed / WALK_SPEED, 2.2);
      gait.amount += (target - gait.amount) * (1 - Math.exp(-8 * time.delta));

      // Steps lengthen with speed: about 0.8 m at a walk and 1 m at a run
      const stride = 0.62 * stature.scale + 0.12 * speed;
      gait.phase += (speed * time.delta) / stride;
      gait.steps = Math.floor(gait.phase);
    });
});

/** Places the eyes: on a neck that pivots, carried by a body that bobs, sways and breathes. */
export const updateHead = system((world) => {
  world
    .query(Head, R(Transform, Look, Gait, Stature, Global(Time)), IsPlayer)
    .each((head, transform, look, gait, stature, time) => {
      const walk = Math.min(gait.amount, 1.6);
      const step = gait.phase * Math.PI * 2;
      const stride = gait.phase * Math.PI;
      // The head is lowest as a foot lands and highest over the standing leg
      const bob = -Math.cos(step) * 0.019 * walk;
      // The weight shifts onto each leg in turn
      const sway = Math.sin(stride) * 0.011 * walk;
      const breath = Math.sin(time.elapsed * 1.5);
      const lift = breath * 0.0035;

      const pitch = look.pitch + Math.sin(step + 0.7) * 0.0035 * walk + breath * 0.0012;
      const roll = -Math.sin(stride) * 0.0045 * walk;
      quat.setAxisAngle(_rotation, UP, look.yaw);
      quat.rotateX(_rotation, _rotation, pitch);
      quat.rotateZ(_rotation, _rotation, roll);

      // The eyes sit ahead of the neck and above it, so looking down leans them forward
      vec3.set(_eye, sway, 0, 0);
      vec3.rotateY(_eye, _eye, [0, 0, 0], look.yaw);
      const reach = vec3.transformQuat(_reach, [0, EYE_UP, -EYE_FORWARD], _rotation);
      head.position.write([
        transform.position.$0 + (_eye[0] + reach[0]) * stature.eyeScale,
        transform.position.$1 + (NECK_HEIGHT + bob + lift + reach[1]) * stature.eyeScale,
        transform.position.$2 + (_eye[2] + reach[2]) * stature.eyeScale,
      ]);
      head.rotation.write(_rotation);
    });
});
