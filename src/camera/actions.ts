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

const HALF_TURN = quat.fromValues(0, 1, 0, 0);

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

  /**
   * Carries every camera that follows target through a half turn about the upright line at x, z,
   * along with its momentum. For when the target is moved that way and nobody should see it.
   */
  /** Carries the cameras that follow a target along with it, with nothing in between. */
  carry: (target: Entity, dx: number, dz: number) => {
    world.query(LagState, Following(target)).each((state) => {
      state.x.value += dx;
      state.z.value += dz;
    });
  },
  halfTurn: (target: Entity, x: number, z: number) => {
    world.query(Shot, Following(target)).each((shot) => {
      quat.multiply(shot.quaternion, HALF_TURN, shot.quaternion);
    });
    world.query(LagState, Following(target)).each((state) => {
      state.x.value = 2 * x - state.x.value;
      state.x.velocity *= -1;
      state.z.value = 2 * z - state.z.value;
      state.z.velocity *= -1;
    });
  },
}));
