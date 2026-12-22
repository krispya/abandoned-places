import type { ProxyDescription, Vector } from './catalog.ts';
import { CELL, REPEAT } from './config.ts';
import type { Room, Site, Threshold } from './layout.ts';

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
/** Rigid placement of the bedroom, in metres. Its window looks down local -Z. */
export type HomePose = { x: number; z: number; yaw: number };
export const ENTRY = { x: -0.88, z: 2.795 };
export const YELLOW = { x: -8.43, z: 1.7 };
export const OFFICE_BACK = 3;
export const LANDING: HomePose = {
  x: CELL / 2 + YELLOW.z,
  z: OFFICE_BACK * CELL - YELLOW.x,
  yaw: -Math.PI / 2,
};

export function blueEntrance(at: (x: number, z: number) => Site, door: Threshold) {
  const { x, z } = thresholdPosition(door);
  const next = at(door.col, door.row + 1).room;
  const sign = next.kind === 'memory' ? -1 : 1;
  const room = sign < 0 ? next : at(door.col, door.row).room;
  return {
    door,
    room,
    direction: -sign,
    pose: { x: x - sign * ENTRY.x, z: z - sign * ENTRY.z, yaw: sign < 0 ? Math.PI : 0 },
  };
}

export function fromHome(pose: HomePose, [x, y, z]: Vector): Vector {
  const c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw);
  return [pose.x + c * x + s * z, y, pose.z + c * z - s * x];
}
export function inHome(pose: HomePose, x: number, z: number) {
  const c = Math.cos(pose.yaw),
    s = Math.sin(pose.yaw);
  return { x: c * (x - pose.x) - s * (z - pose.z), z: c * (z - pose.z) + s * (x - pose.x) };
}

export const ARRIVAL: Vector = [-1.32, 0, 2.2];
export const ARRIVAL_YAW = -0.43;
export const ARRIVAL_PITCH = -0.035;
export const WINDOW: Vector = [-1.31, 1.62, -1.43];
export const HINGE: Vector = [-2.35, 0, 2.04];
export const CHILD_SCALE = 0.64;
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
  { center: [0.15, -0.15, 0.67], halfExtents: [2.55, 0.15, 2.1] },
  box(2.65, 0.64, 0.14, 4.28),
  box(0.15, -1.45, 5.05, 0.18),
  box(-2.34, -0.17, 0.22, 2.59),
  box(-2.34, 2.4, 0.22, 0.72),
  box(0.49, -0.09, 2.14, 2.3, 0.85),
  box(-1.22, -1.11, 0.77, 0.58, 0.59),
  box(1.87, -1.11, 0.79, 0.58, 0.59),
  box(0.7, 2.46, 1.78, 0.44, 1.12),
];
// The white room already owns the jambs. Add the wall only once inside.
export const backWall = box(0.15, 2.77, 5.05, 0.16);
export const landingSolids: ProxyDescription[] = [
  { center: [-5.39, -0.15, 1.77], halfExtents: [3.1, 0.15, 0.98] },
  box(-5.42, 0.84, 6.08, 0.13, 1.04),
  box(-5.42, 2.78, 6.08, 0.2),
];
