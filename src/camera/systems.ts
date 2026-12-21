import { basicMultiChannelPerlin, cameraState, damping } from '@pmndrs/klipp';
import { createAdded, Global, R, system } from 'koota';
import { mat4, quat, vec3 } from 'math';
import { Head } from '../player/traits.ts';
import { Time } from '../time/traits.ts';
import {
  Following,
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
  Viewport,
} from './traits.ts';

const Added = createAdded();

const _rotation = quat.create();
const _camera = mat4.create();
const _view = mat4.create();
const _projection = mat4.create();

/** Eases each camera after the head it follows. */
export const followTargets = system((world) => {
  const heads = world.query(R(Head));
  world
    .query(Shot, LagState, Following(Head), R(Lag, Global(Time)))
    .each((shot, state, target, lag, time) => {
      const head = heads.get(target).position;
      const dt = time.delta;
      shot.position[0] = damping.damp(state.x, head.$0, lag.damping.$0, dt).value;
      shot.position[1] = damping.damp(state.y, head.$1, lag.damping.$1, dt).value;
      shot.position[2] = damping.damp(state.z, head.$2, lag.damping.$2, dt).value;
    });
});

/** Turns each camera with the head it follows, a little behind it. */
export const turnWithTargets = system((world) => {
  const heads = world.query(R(Head));
  // A camera starts out looking where its target looks.
  world.query(Shot, Following(Head), Added(Turn)).each((shot, target) => {
    heads.get(target).rotation.read(shot.quaternion);
  });
  world.query(Shot, Following(Head), R(Turn, Global(Time))).each((shot, target, turn, time) => {
    const { quaternion } = shot;
    heads.get(target).rotation.read(_rotation);
    if (turn.damping <= 0) quat.copy(quaternion, _rotation);
    else {
      const dt = Math.max(time.delta, 0);
      quat.slerp(quaternion, quaternion, _rotation, 1 - Math.exp(-dt / turn.damping));
    }
    // Keep the rotation at unit length through the tiny turns that come with each breath.
    quat.normalize(quaternion, quaternion);
  });
});

/** Eases each lens toward the FOV it is set to. */
export const updateLenses = system((world) => {
  world.query(Shot, LensState, R(Lens, Global(Time))).each((shot, state, lens, time) => {
    shot.fov = damping.damp(state, lens.fov, lens.damping, time.delta).value;
    shot.near = lens.near;
    shot.far = lens.far;
  });
});

/** Lays each camera's noise over a copy of its shot. */
export const shakeShots = system((world) => {
  const shaken = world.query(ShakenShot);
  world.query(ShakenShot, R(Shot)).each((copy, shot) => {
    cameraState.copy(copy, shot);
  });
  world
    .query(NoiseState, NoiseOf(ShakenShot), R(Noise, Global(Time)))
    .each((state, camera, noise, time) => {
      basicMultiChannelPerlin.update(shaken.get(camera), state, noise, time.delta, false);
    });
});

/** Works out what each camera shows on the viewport. */
export const projectViews = system((world) => {
  world.query(View, R(ShakenShot, Global(Viewport))).each((view, shot, viewport) => {
    vec3.copy(view.position, shot.position);
    quat.copy(view.rotation, shot.quaternion);
    view.fov = (shot.fov * Math.PI) / 180;
    view.near = shot.near;
    view.far = shot.far;
    mat4.fromRotationTranslation(_camera, shot.quaternion, shot.position);
    mat4.invert(_view, _camera);
    mat4.perspectiveZO(
      _projection,
      view.fov,
      viewport.width / Math.max(viewport.height, 1),
      view.near,
      view.far
    );
    mat4.multiply(view.viewProjection, _projection, _view);
  });
});
