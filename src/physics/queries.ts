import {
  castRay,
  castShape,
  createClosestCastRayCollector,
  createAnyCastShapeCollector,
  createDefaultCastRaySettings,
  createDefaultCastShapeSettings,
  type Vec3,
} from 'tumble.js';
import type { CharacterBody, PhysicsContext } from './context.ts';

/** Reuse the two collectors while surveying paths and sight lines in the loaded world. */
export function createProbes({ world, everything, lasting }: PhysicsContext, body: CharacterBody) {
  const sweep = createAnyCastShapeCollector();
  const shapeSettings = createDefaultCastShapeSettings();
  const ray = createClosestCastRayCollector();
  const raySettings = createDefaultCastRaySettings();
  /** Casts to this far short of the end. Leaves what it hits in `ray`. */
  function look(from: Vec3, to: Vec3, short: number, filter: typeof everything) {
    const x = to[0] - from[0],
      y = to[1] - from[1],
      z = to[2] - from[2];
    const length = Math.hypot(x, y, z);
    if (length <= short) return true;
    ray.reset();
    const way: Vec3 = [x / length, y / length, z / length];
    castRay(world, ray, raySettings, from, way, length - short, filter);
    return !ray.hit.status;
  }
  return {
    /** Whether the body fits all the way. With `shove`, past whatever it can push aside. */
    clear(from: Vec3, to: Vec3, scale: number, shove = false) {
      sweep.reset();
      castShape(
        world,
        sweep,
        shapeSettings,
        body.shape,
        from,
        [0, 0, 0, 1],
        [scale, scale, scale],
        [to[0] - from[0], to[1] - from[1], to[2] - from[2]],
        shove ? lasting : everything
      );
      return !sweep.hit.status;
    },
    visible(from: Vec3, to: Vec3, onTarget?: (id: number) => boolean) {
      return look(from, to, 0, everything) || !!onTarget?.(ray.hit.bodyIdB);
    },
    /** Whether that part of the room is in view, whatever loose things or trim are around it. */
    overlooks(from: Vec3, to: Vec3) {
      return look(from, to, 0.5, lasting);
    },
  };
}
export type Probes = ReturnType<typeof createProbes>;
