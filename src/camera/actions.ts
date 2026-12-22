import { basicMultiChannelPerlin } from '@pmndrs/klipp';
import { createActions, type Entity } from 'koota';
import { quat } from 'math';
import { BALANCE, TREMOR } from './config.ts';
import {
  Following,
  IsActive,
  Lag,
  LagState,
  Lens,
  LensState,
  Noise,
  NoiseOf,
  NoiseState,
  ShakenShot,
  Shot,
  Turn,
  View,
} from './traits.ts';

export const cameraActions = createActions((world) => ({
  /** A camera at the eyes of target: a little behind the head, with the movement of the eyes. */
  spawnFirstPerson: (target: Entity) => {
    const camera = world.spawn(
      Shot,
      ShakenShot,
      View,
      Lag,
      LagState,
      Turn,
      Lens,
      LensState,
      Following(target)
    );
    world.spawn(NoiseOf(camera), Noise(BALANCE), NoiseState(basicMultiChannelPerlin.createState(7)));
    world.spawn(NoiseOf(camera), Noise(TREMOR), NoiseState(basicMultiChannelPerlin.createState(31)));
    return camera;
  },

  /** Puts camera on screen in place of whichever was. */
  activate: (camera: Entity) => {
    world.query(IsActive).remove(IsActive);
    camera.add(IsActive);
  },

  /** Carries the cameras that follow a target along with it, with nothing in between. */
  carry: (target: Entity, dx: number, dz: number, dy = 0) => {
    world.query(LagState, Following(target)).each((state) => {
      state.x.value += dx;
      state.z.value += dz;
      state.y.value += dy;
    });
  },
  /** Express camera lag, including its velocity, in the next floor plan's coordinates. */
  rebase: (target: Entity, yaw: number, dx: number, dz: number) => {
    const rotation = quat.setAxisAngle(quat.create(), [0, 1, 0], yaw);
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    world.query(Shot, LagState, Following(target)).each((shot, { x, z }) => {
      quat.multiply(shot.quaternion, rotation, shot.quaternion);
      [x.value, z.value] = [dx + c * x.value + s * z.value, dz + c * z.value - s * x.value];
      [x.velocity, z.velocity] = [c * x.velocity + s * z.velocity, c * z.velocity - s * x.velocity];
    });
  },
}));
