import { basicMultiChannelPerlin, cameraState, damping } from '@pmndrs/klipp';
import { Global, R, type World } from 'koota';
import { mat4, quat, vec3 } from 'math';
import { Head, IsPlayer } from '../player/traits.ts';
import { Time } from '../time/traits.ts';
import { BALANCE, TREMOR } from './config.ts';
import { Camera, CameraMotion, View, Viewport } from './traits.ts';

const _headRotation = quat.create();
const _shot = cameraState.create();
const _camera = mat4.create();
const _view = mat4.create();
const _projection = mat4.create();

/** Follows the player's head with a little lag, then adds the movement of the eyes. */
export function updateCamera(world: World) {
  world
    .query(
      Global(CameraMotion),
      Global(View),
      R(Head, Global(Camera), Global(Viewport), Global(Time)),
      IsPlayer
    )
    .each((motion, view, head, camera, viewport, time) => {
      const dt = time.delta > 0 ? time.delta : 0;
      const first = !motion.initialized;
      const { position, quaternion } = _shot;
      // Let the eyes ease over individual risers without lagging behind turns.
      const { x, y, z } = motion.positionDamper;
      const lag = camera.positionDamping;
      position[0] = damping.damp(x, head.position.$0, lag, dt).value;
      position[1] = damping.damp(y, head.position.$1, 3 * lag, dt).value;
      position[2] = damping.damp(z, head.position.$2, lag, dt).value;

      head.rotation.read(_headRotation);
      if (first || camera.rotationLag <= 0) quat.copy(quaternion, _headRotation);
      else {
        motion.rotation.read(quaternion);
        quat.slerp(quaternion, quaternion, _headRotation, 1 - Math.exp(-dt / camera.rotationLag));
      }
      // Keep the rotation at unit length through the tiny turns that come with each breath.
      quat.normalize(quaternion, quaternion);

      // Keep noise out of the pose the next frame follows.
      motion.position.write(position);
      motion.rotation.write(quaternion);
      motion.initialized = true;
      basicMultiChannelPerlin.update(_shot, motion.balance, BALANCE, dt, first);
      basicMultiChannelPerlin.update(_shot, motion.tremor, TREMOR, dt, first);

      vec3.copy(view.position, position);
      quat.copy(view.rotation, quaternion);
      const fov = damping.damp(motion.fovDamper, camera.fov, camera.fovDamping, dt).value;
      view.fov = (fov * Math.PI) / 180;
      mat4.fromRotationTranslation(_camera, quaternion, position);
      mat4.invert(_view, _camera);
      mat4.perspectiveZO(
        _projection,
        view.fov,
        viewport.width / Math.max(viewport.height, 1),
        camera.near,
        camera.far
      );
      mat4.multiply(view.viewProjection, _projection, _view);
    });
}
