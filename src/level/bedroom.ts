import type { ProxyDescription, Vector } from './catalog.ts';
import { CELL, REPEAT } from './config.ts';
import type { Room, Threshold } from './layout.ts';

// The first bare room becomes the origin of a grid of identical copies. Pick the
// light once, along the way the visitor has actually gone, including back or sideways.
export function doorAhead(first: Room, room: Room, x: number, z: number): Threshold | undefined {
  const dx = x / CELL - first.x - 1.5;
  const dz = z / CELL - first.z - 1.5;
  if (Math.max(Math.abs(dx), Math.abs(dz)) < REPEAT + 0.5) return;
  const col = first.x + 1 + REPEAT * Math.round(dx / REPEAT);
  if (room.kind === 'memory') {
    return { col, row: dz < 0 ? room.z - 2 : room.z + room.length };
  }
  if (room.length === 1 || Math.floor(z / CELL) === room.z + REPEAT - 1) {
    return {
      col: col + (Math.abs(dx) > Math.abs(dz) ? Math.sign(dx) * REPEAT : 0),
      row: Math.floor(z / CELL) - (dz < 0 ? 1 : 0),
    };
  }
}

export const thresholdPosition = ({ col, row }: Threshold) => ({
  x: (col + 0.5) * CELL,
  z: (row + 1) * CELL,
});
export const ARRIVAL: Vector = [-1.32, 0, 2.2];
export const ARRIVAL_YAW = -0.43;
export const ARRIVAL_PITCH = -0.035;
export const WINDOW: Vector = [-1.31, 1.62, -1.43];
export const HINGE: Vector = [-2.35, 0, 2.04];
/** The window at the end of the landing, and the light pooling below it. */
export const YELLOW = { x: -8.47, z: 1.7, radius: 0.92 };
export const CHILD_SCALE = 0.64;
export const RETURN: Vector = [CELL / 2, 0, 5.2];
export const REST = 12;
export const SWING = 3.4;
export function openFraction(seconds: number) {
  const t = Math.max(0, Math.min(1, (seconds - REST) / SWING));
  return t * t * (3 - 2 * t);
}

// In metres, in the same local space as the adapted Sketchfab interior.
function box(x: number, z: number, width: number, depth: number, height = 2.7): ProxyDescription {
  return { center: [x, height / 2, z], halfExtents: [width / 2, height / 2, depth / 2] };
}
export const bedroomSolids: ProxyDescription[] = [
  { center: [-2.9, -0.15, 0.67], halfExtents: [5.6, 0.15, 2.1] },
  box(2.65, 0.64, 0.14, 4.28),
  box(0.15, -1.45, 5.05, 0.18),
  box(0.15, 2.77, 5.05, 0.16),
  box(-2.34, -0.17, 0.22, 2.59),
  box(-2.34, 2.4, 0.22, 0.72),
  box(0.49, -0.09, 2.14, 2.3, 0.85),
  box(-1.22, -1.11, 0.77, 0.58, 0.59),
  box(1.87, -1.11, 0.79, 0.58, 0.59),
  box(0.7, 2.46, 1.78, 0.44, 1.12),
  box(-5.42, 0.84, 6.08, 0.13, 1.04),
  box(-5.42, 2.78, 6.08, 0.2),
  box(-8.42, 1.77, 0.17, 2.04),
];
