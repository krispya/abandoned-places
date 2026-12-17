import type { Mat4, Vec3 } from 'math';
import { WALL_HEIGHT } from '../../level/maze.ts';

/** An opaque section extending from the floor to the top of a wall. */
export type Wall = { x: number; z: number; halfX: number; halfZ: number };
export type Visibility = ReturnType<typeof createVisibility>;

const COLUMNS = 2048;
const TO_COLUMN = COLUMNS / (2 * Math.PI);
const MARGIN = 0.01;

// The cardinal axes lie on column boundaries. The slowest progress along
// either axis is therefore at one of the two ends of a column.
function inverseDirection(component: (angle: number) => number) {
  return Float64Array.from({ length: COLUMNS }, (_, i) => {
    const a = Math.abs(component(i / TO_COLUMN));
    const b = Math.abs(component((i + 1) / TO_COLUMN));
    return 1 / Math.min(a, b);
  });
}
const inverseX = inverseDirection(Math.cos);
const inverseZ = inverseDirection(Math.sin);

/** A horizontal depth buffer around the eye. A wall can cover only whole columns,
 * while a box must be hidden in every column it touches to be rejected. */
export function createVisibility() {
  const depths = new Float32Array(COLUMNS);
  const planes = new Float64Array(16);
  let eyeX = 0,
    eyeY = 0,
    eyeZ = 0,
    nearRadius = 0;
  let start = 0,
    end = 0;
  let hasWalls = false;

  // Rotate boxes behind the -X angle seam by half a turn before projecting
  // the four corners. Callers have already excluded boxes containing the eye.
  function project(x: number, z: number, hx: number, hz: number) {
    const offset = x < 0 ? COLUMNS / 2 : 0;
    if (x < 0) {
      x = -x;
      z = -z;
    }
    const a = Math.atan2(z - hz, x - hx);
    const b = Math.atan2(z - hz, x + hx);
    const c = Math.atan2(z + hz, x - hx);
    const d = Math.atan2(z + hz, x + hx);
    start = offset + Math.min(a, b, c, d) * TO_COLUMN;
    end = offset + Math.max(a, b, c, d) * TO_COLUMN;
  }

  function begin(position: Vec3, vp: Mat4, near: number) {
    [eyeX, eyeY, eyeZ] = position;
    depths.fill(Infinity);
    hasWalls = false;
    // A wall clipped by the near plane cannot safely hide another object.
    const horizontal = Math.hypot(vp[0], vp[4], vp[8]);
    const vertical = Math.hypot(vp[1], vp[5], vp[9]);
    nearRadius = near * Math.hypot(1, 1 / horizontal, 1 / vertical) + MARGIN;

    // Left, right, bottom and top clip planes for box tests.
    for (let i = 0; i < 4; i++) {
      const sign = i % 2 ? -1 : 1;
      for (let j = 0; j < 4; j++) {
        planes[4 * i + j] = vp[4 * j + 3]! + sign * vp[4 * j + (i >> 1)]!;
      }
    }
  }

  function addWalls(walls: readonly Wall[]) {
    if (eyeY <= 0 || eyeY >= WALL_HEIGHT) return;
    for (const wall of walls) {
      const x = wall.x - eyeX,
        z = wall.z - eyeZ;
      const dx = Math.abs(x),
        dz = Math.abs(z);
      const { halfX, halfZ } = wall;
      if (dx <= halfX + nearRadius && dz <= halfZ + nearRadius) continue;
      hasWalls = true;
      project(x, z, halfX - MARGIN, halfZ - MARGIN);
      // Bound the distance to the first wall face for *every* ray in each
      // column. This stays tight even when standing close to a long wall.
      const gapX = dx - halfX + MARGIN;
      const gapZ = dz - halfZ + MARGIN;
      const limit = Math.floor(end);
      for (let i = Math.ceil(start); i < limit; i++) {
        const column = i & (COLUMNS - 1);
        const far = Math.max(
          gapX > 0 ? gapX * inverseX[column]! : 0,
          gapZ > 0 ? gapZ * inverseZ[column]! : 0
        );
        if (far < depths[column]!) depths[column] = far;
      }
    }
  }

  function visible(x: number, y: number, z: number, hx: number, hy: number, hz: number) {
    hx += MARGIN;
    hy += MARGIN;
    hz += MARGIN;
    for (let i = 0; i < planes.length; i += 4) {
      const a = planes[i]!,
        b = planes[i + 1]!,
        c = planes[i + 2]!;
      const distance = a * x + b * y + c * z + planes[i + 3]!;
      if (distance + Math.abs(a) * hx + Math.abs(b) * hy + Math.abs(c) * hz < 0) return false;
    }
    if (!hasWalls) return true;

    x -= eyeX;
    z -= eyeZ;
    const nearest = Math.hypot(Math.max(0, Math.abs(x) - hx), Math.max(0, Math.abs(z) - hz));
    if (nearest <= nearRadius) return true;
    // At the wall, rays to both vertical extremes must still be between the
    // floor and the wall top. A canopy can be visible above a hidden trunk.
    let limit = nearest;
    if (y + hy > WALL_HEIGHT)
      limit = Math.min(limit, (nearest * (WALL_HEIGHT - eyeY)) / (y + hy - eyeY));
    if (y - hy < 0) limit = Math.min(limit, (nearest * eyeY) / (eyeY - y + hy));
    project(x, z, hx, hz);
    for (let i = Math.floor(start); i <= end; i++) {
      if (depths[i & (COLUMNS - 1)]! >= limit) return true;
    }
    return false;
  }

  return { begin, addWalls, visible };
}
