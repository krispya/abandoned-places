import {
  basicMultiChannelPerlin,
  cameraState,
  damping,
  type BasicMultiChannelPerlinState,
} from '@pmndrs/klipp';
import { relation, required, trait } from 'koota';
import { mat4, quat, vec3 } from 'math';

/** The camera that is drawn and heard. One at a time. */
export const IsActive = trait();

/** A camera follows the entity whose head it stands for. */
export const Following = relation({ exclusive: true });

/** A layer of noise shakes one camera, and goes when the camera goes. */
export const NoiseOf = relation({ exclusive: true, autoDestroy: 'orphan' });

/** The pose a camera's pieces build between them, before noise. The FOV is in degrees. */
export const Shot = trait(cameraState.create);

/** The shot with its noise on. Kept apart so the noise never feeds the next frame's shot. */
export const ShakenShot = trait(cameraState.create);

/**
 * Eases the position after the target. Response times are in seconds, one for each axis. Height
 * takes longer, so the eyes ease over individual risers without lagging behind turns.
 */
export const Lag = trait({ damping: [0.03, 0.09, 0.03] });

/** The springs behind Lag. They hold the eased position. */
export const LagState = trait(damping.createVector3State);

/** Turns with the target, a little behind it. The response time is in seconds. */
export const Turn = trait({ damping: 0.022 });

/** The lens. The FOV is in degrees, and takes its response time in seconds to reach a new one. */
export const Lens = trait({ fov: 68, damping: 0.6, near: 0.04, far: 60 });

/** The spring behind the lens. It holds the eased FOV. */
export const LensState = trait(() => damping.createState());

/** One layer of noise: how far and how fast it moves and turns its camera. */
export const Noise = trait(() => basicMultiChannelPerlin.createParams());

/** Where a layer of noise has got to. Made with the layer's seed. */
export const NoiseState = trait(required<BasicMultiChannelPerlinState>());

/** The size of what the camera is shown on, in CSS pixels. Whoever shows it keeps this up to date. */
export const Viewport = trait({ width: 16, height: 9 });

/** What a camera shows this frame, for whoever draws or listens. Take it from the active camera. */
export const View = trait(() => ({
  position: vec3.create(),
  rotation: quat.create(),
  /** Vertical field of view, in radians. */
  fov: 1,
  near: 0.1,
  far: 1000,
  /** World space to clip space, with depth from 0 to 1. */
  viewProjection: mat4.create(),
}));
