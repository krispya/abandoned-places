import { createActions, R } from 'koota';
import { quat } from 'math';
import { createCharacter, placeCharacter } from '../physics/context.ts';
import { Character, Physics } from '../physics/traits.ts';
import { Transform } from '../spatial/traits.ts';
import { BODY_HEIGHT, BODY_RADIUS } from './config.ts';
import { Gait, Head, IsPlayer, Look, Stature, Velocity } from './traits.ts';

export const playerActions = createActions((world) => ({
  /** Stands the player on their feet at position. Needs the physics world. */
  spawn: (position: [number, number, number], yaw = 0) => {
    const physics = world.get(Physics);
    if (!physics) throw new Error('The player needs a physics world to stand in.');
    return world.spawn(
      IsPlayer,
      Stature,
      Transform({ position, rotation: quat.setAxisAngle(quat.create(), [0, 1, 0], yaw) }),
      Look({ yaw }),
      Velocity,
      Gait,
      Head,
      Character(createCharacter(physics, position, { radius: BODY_RADIUS, height: BODY_HEIGHT }))
    );
  },

  resize: (scale: number) => {
    const player = world.queryFirst(IsPlayer)!;
    if (player.get(Stature)!.scale === scale) return;
    const body = createCharacter(world.get(Physics)!, [...player.get(Transform)!.position], {
      radius: BODY_RADIUS * scale,
      height: BODY_HEIGHT * scale,
    });
    player.remove(Character);
    player.add(Character(body));
    player.set(Stature, { scale, eyeScale: scale });
  },

  /** Stands the player somewhere else, looking a given way, with nothing in between. */
  teleport: (position: [number, number, number], yaw: number, pitch = 0) => {
    const physics = world.get(Physics);
    if (!physics) return;
    world
      .query(Transform, Look, Velocity, R(Character), IsPlayer)
      .each((transform, look, velocity, character) => {
        placeCharacter(physics, character, position);
        transform.position.write(position);
        transform.rotation.write(quat.setAxisAngle(quat.create(), [0, 1, 0], yaw));
        velocity.value.write([0, 0, 0]);
        look.yaw = yaw;
        look.pitch = pitch;
      });
  },
}));
