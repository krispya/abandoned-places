import type { Entity } from 'koota';
import type { Vec3 } from 'math';

/** Floor lamps the bounced light follows at once. Keep in step with surface-cache.wgsl. */
export const TRACKED_LAMPS = 16;
/** Frames a lamp counts as moving after it stops, for the light it left behind to clear. */
const LINGER = 30;

type Lamp = { entity: Entity; bulb: Vec3; axis: Vec3; glow: Vec3 };

export type LampTracker = ReturnType<typeof createLampTracker>;

/** Keeps the lamps that light the rooms around the camera, and notices when one moves. */
export function createLampTracker() {
  // The bulb, the axis and the glow of each, four numbers apiece, as the shader reads them.
  const data = new Float32Array(TRACKED_LAMPS * 12);
  let last = new Map<Entity, Lamp>();
  let count = 0;
  let linger = 0;
  let moving: Vec3 | undefined;
  let changed = false;
  return {
    data,
    get count() {
      return count;
    },
    /** Where the lamp that is moving is, if one is. The nearest, if several are. */
    get moving() {
      return moving;
    },
    /** Whether anything about them differs from the last frame. */
    get changed() {
      return changed;
    },
    /** Takes the lamps of a frame, nearest first. */
    track(lamps: Lamp[]) {
      const kept = lamps.slice(0, TRACKED_LAMPS);
      changed = kept.length !== count;
      count = kept.length;
      let mover: Vec3 | undefined;
      const next = new Map<Entity, Lamp>();
      for (const [i, lamp] of kept.entries()) {
        const before = last.get(lamp.entity);
        next.set(lamp.entity, lamp);
        data.set(lamp.bulb, i * 4);
        data[i * 4 + 3] = 1;
        data.set(lamp.axis, (TRACKED_LAMPS + i) * 4);
        data.set(lamp.glow, (2 * TRACKED_LAMPS + i) * 4);
        if (!before) changed = true;
        else if (
          Math.hypot(...lamp.bulb.map((v, k) => v - before.bulb[k]!)) > 0.0004 ||
          Math.hypot(...lamp.axis.map((v, k) => v - before.axis[k]!)) > 0.0004
        )
          mover ??= lamp.bulb;
      }
      last = next;
      if (mover) {
        moving = mover;
        linger = LINGER;
      } else if (linger > 0) linger--;
      else moving = undefined;
      changed ||= !!moving;
    },
  };
}
