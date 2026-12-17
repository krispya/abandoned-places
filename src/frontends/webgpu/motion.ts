import type { Entity } from 'koota';
import { mat4 } from 'math';

export const VELOCITY_FORMAT: GPUTextureFormat = 'rg16float';
/** The shader gathers a tile in two passes of this many pixels a side. */
export const MOTION_STEP = 4;
export const MOTION_TILE = MOTION_STEP * MOTION_STEP;
// Current and previous world transforms, in the order expected by the scene shader.
export const INSTANCE_FLOATS = 32;

/** Draw order changes as chunks stream in. Keep the previous transform by entity,
 * including its generation, and forget anything absent from the last frame. */
export function createMotionHistory(capacity: number) {
  const instances = new Float32Array(capacity * INSTANCE_FLOATS);
  // The building is already in world space.
  instances.set(mat4.create(), 0);
  instances.set(mat4.create(), 16);
  const history = new Map<Entity, { model: number; matrix: Float32Array; frame: number }>();
  let frame = 0;
  let lastTime = -1;
  return {
    instances,
    // Shutter duration is specified at 60 Hz so a pan looks the same at different frame rates.
    begin(now: number, shutter: number, cut: boolean) {
      for (const [entity, entry] of history) {
        if (entry.frame !== frame) history.delete(entity);
      }
      frame++;
      const seconds = (now - lastTime) / 1000;
      const reset = cut || lastTime < 0 || seconds <= 0 || seconds > 0.1;
      lastTime = now;
      return reset ? 0 : Math.min(1, Math.max(0, shutter) / (60 * seconds));
    },
    stage(index: number, entity: Entity, model: number, matrix: ArrayLike<number>) {
      const offset = index * INSTANCE_FLOATS;
      instances.set(matrix, offset);
      let entry = history.get(entity);
      if (!entry) {
        entry = { model, matrix: new Float32Array(16), frame: -1 };
        history.set(entity, entry);
      }
      const old = entry.matrix;
      const dx = matrix[12]! - old[12]!;
      const dy = matrix[13]! - old[13]!;
      const dz = matrix[14]! - old[14]!;
      // A newly spawned, swapped or teleported model has no continuous path.
      const continuous =
        entry.frame === frame - 1 && entry.model === model && dx * dx + dy * dy + dz * dz < 1;
      instances.set(continuous ? old : matrix, offset + 16);
      old.set(matrix);
      entry.model = model;
      entry.frame = frame;
    },
  };
}
