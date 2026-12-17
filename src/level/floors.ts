import type { Vector } from './catalog.ts';
import type { Room, Site } from './layout.ts';

/** Direction of descent on each axis. Two nonzero axes meet at a mitred corner. */
export type Descent = { x: number; z: number; depth: number; steps: number };
const RISER = 0.16;
const FULL_FLIGHT = 7;
const FULL_SLOPE = 0.96;
export const MAX_DROP = FULL_FLIGHT * RISER;

/** Keep the rim of each room at the common floor level, including every doorway.
 * A run can turn a corner, but the treads on both sides have the same pitch. */
export function shapeRoom(room: Room, at: (x: number, z: number) => Site) {
  const { kind, variant, width, length, stage, crossings } = room;
  if (kind !== 'bay' && kind !== 'passage' && kind !== 'alcove') return;
  // Set the first turn apart. Further on, leave familiar bays between distortions.
  const firstTurn = stage === 0 && crossings === 2;
  if (!firstTurn && variant % 10 >= 3 + Math.min(stage, 3)) return;

  const across = width > length;
  const span = Math.max(width, length);
  // Start behind the furniture. In long bays shift the low landing off centre.
  let startX = 0;
  let startZ = kind === 'alcove' ? 1 : 0;
  let endX = width;
  let endZ = length;
  if (span >= 5) {
    const inset = 1 + ((variant >> 3) % (span - 3));
    if (across) {
      if (variant & 4) startX += inset;
      else endX -= inset;
    } else if (variant & 4) startZ += inset;
    else endZ -= inset;
  }
  // In the office wing the first turn only changes the ceiling. Follow it
  // with shallow slopes. Other wings count crossings from their own landmark.
  const spanAcross = Math.min(endX - startX, endZ - startZ);
  const narrow = spanAcross === 2;
  const gentle = stage === 0 && crossings < 5;
  let steps = 0;
  if (!gentle && variant % 2) steps = stage < 2 ? 3 : narrow ? 5 : FULL_FLIGHT;
  const slope = gentle ? 0.18 : stage < 2 ? 0.36 : narrow ? 0.72 : FULL_SLOPE;
  const depth = steps ? steps * RISER : slope;
  for (let z = 0; z < length; z++) {
    for (let x = 0; x < width; x++) {
      const site = at(room.x + x, room.z + z);
      // A low soffit opens into a deep shaft, or the ceiling climbs a tile at a time.
      const along = across ? x : z;
      const row = variant & 4 ? span - along - 1 : along;
      const lane = across ? z : x;
      site.roof = variant & 2 ? 2.24 + 0.6 * ((row + lane) % 6) : (row + lane) % 4 === 1 ? 6.3 : 2.32;
      if (firstTurn || spanAcross < 2) continue;
      if (x < startX || x >= endX || z < startZ || z >= endZ) continue;
      site.descent = {
        x: x === startX ? 1 : x === endX - 1 ? -1 : 0,
        z: z === startZ ? 1 : z === endZ - 1 ? -1 : 0,
        depth,
        steps,
      };
    }
  }
}

type Surface = 'floor' | 'riser' | 'edge';
type Face = (
  surface: Surface,
  points: [Vector, Vector, Vector] | [Vector, Vector, Vector, Vector]
) => void;

export function floorIndices(indices: number[], first: number, count: number) {
  indices.push(first, first + 1, first + 2);
  if (count === 4) indices.push(first, first + 2, first + 3);
}

/** Walkable surfaces in world space, wound upward. Corner flights share a diagonal
 * from their high outside corner to their low inside corner. */
export function floorFaces(
  x: number,
  z: number,
  size: number,
  descent: Descent | undefined,
  emit: Face
) {
  const half = size / 2;
  if (!descent || (!descent.x && !descent.z)) {
    const y = -(descent?.depth ?? 0);
    emit('floor', [
      [x - half, y, z - half],
      [x - half, y, z + half],
      [x + half, y, z + half],
      [x + half, y, z - half],
    ]);
    return;
  }
  const { x: dx, z: dz, depth, steps } = descent;
  // Local Z points downhill. Trim one end of each tread where two runs meet.
  function run(sx: number, sz: number, turn: number) {
    function point(t: number, y: number, side: number): Vector {
      const along = size * t - half;
      const across = turn === -side ? turn * along : side * half;
      return [x + sx * along + sz * across, y, z + sz * along - sx * across];
    }
    function strip(surface: Surface, from: number, y: number, to: number, next: number) {
      const a = point(from, y, -1);
      const b = point(to, next, -1);
      const d = point(from, y, 1);
      // At a mitre the last tread tapers to a single point.
      emit(surface, turn && to === 1 ? [a, b, d] : [a, b, point(to, next, 1), d]);
    }
    if (!steps) {
      // Leave the flat sill and baseboards sitting on the original floor.
      const sill = 0.15 / size;
      // Give shallow drops a long run so the incline itself is gentler.
      const bottom = Math.max(0.75, depth / FULL_SLOPE);
      strip('floor', 0, 0, sill, 0);
      strip('floor', sill, 0, bottom, -depth);
      if (bottom < 1) strip('floor', bottom, -depth, 1, -depth);
      return;
    }
    let start = 0;
    for (let i = 0; i < steps; i++) {
      // Shorten the flight in a narrow room to leave a full landing between runs.
      const t = (i + 0.5) / FULL_FLIGHT;
      const y = (-depth * i) / steps;
      const lip = t - 0.042 / size;
      strip('floor', start, y, lip, y);
      strip('edge', lip, y, t, y);
      strip('riser', t, y, t, (-depth * (i + 1)) / steps);
      start = t;
    }
    strip('floor', start, -depth, 1, -depth);
  }
  if (dz) run(0, dz, dx * dz);
  if (dx) run(dx, 0, -dx * dz);
}
