import { basicMultiChannelPerlin, damping } from '@pmndrs/klipp';
import { trait } from 'koota';
import { mat4, quat, vec3 } from 'math';

/** First-person camera settings. Response times are in seconds and the target FOV is in degrees. */
export const Camera = trait({
  positionDamping: 0.03,
  rotationLag: 0.022,
  fov: 68,
  fovDamping: 0.6,
  near: 0.04,
  far: 60,
});

/** The pose before noise, and the motion carried from one frame to the next. */
export const CameraMotion = trait({
  initialized: false,
  position: vec3.create(),
  rotation: quat.create(),
  positionDamper: damping.createVector3State,
  fovDamper: () => damping.createState(),
  balance: () => basicMultiChannelPerlin.createState(7),
  tremor: () => basicMultiChannelPerlin.createState(31),
});

/** The size of what the camera is shown on, in CSS pixels. Whoever shows it keeps this up to date. */
export const Viewport = trait({ width: 16, height: 9 });

/** The shot of this frame, for whoever draws or listens. A world trait, written by updateCamera. */
export const View = trait(() => ({
  position: vec3.create(),
  rotation: quat.create(),
  /** Vertical field of view, in radians. */
  fov: 1,
  /** World space to clip space, with depth from 0 to 1. */
  viewProjection: mat4.create(),
}));
