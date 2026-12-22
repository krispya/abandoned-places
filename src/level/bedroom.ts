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
/** Rigid placement of the bedroom, in metres. The child faces -X, with the rain to the left (+Z). */
export type HomePose = { x: number; z: number; yaw: number };
export const ENTRY = { x: 2.49, z: 1.58 };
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
  const direction = next.kind === 'memory' ? 1 : -1;
  const room = direction > 0 ? next : at(door.col, door.row).room;
  return {
    door,
    room,
    direction,
    pose: { x: x - direction * ENTRY.z, z: z + direction * ENTRY.x, yaw: (direction * Math.PI) / 2 },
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

// The same sight line as the first office, two thirds of the way back from the centre.
export const ARRIVAL: Vector = [1.61, 0, ENTRY.z];
export const ARRIVAL_YAW = Math.PI / 2;
export const ARRIVAL_PITCH = 0;
export const HINGE: Vector = [-2.35, 0, 2.04];
export const DOOR = { x: HINGE[0], z: ENTRY.z };
// Aim for the inside face of the wall so sight lines reach the pane and clock.
export const WINDOW: Vector = [0.05, 1.62, 3.89];
export const CLOCK: Vector = [-2.2, 1.34, 0.512];
export const CHAIR: Vector = [-1.1, 0.75, 2.84];
export const DESK: Vector = [-1.93, 0.62, 3];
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
  { center: [0.05, -0.15, ENTRY.z], halfExtents: [2.44, 0.15, 2.44] },
  box(0.05, -0.824, 4.88, 0.14),
  box(0.05, 3.98, 4.88, 0.14),
  box(-2.35, 0.14, 0.22, 1.96),
  box(-2.35, 3.02, 0.22, 1.96),
  // Writing desk, school chair and the plant under the window.
  box(DESK[0], DESK[2], 0.64, 1.4, DESK[1]),
  box(CHAIR[0], CHAIR[2], 0.5, 0.43, CHAIR[1]),
  box(-0.69, 3.63, 0.36, 0.36, 0.3),
  // Books, stacked toy boxes, bed and nightstand, then boxes by the entrance.
  box(-2.08, -0.23, 0.36, 0.96, 1.09),
  box(-1.66, 0.56, 0.37, 0.43, 0.49),
  box(0.56, 0.33, 1.34, 1.9, 0.76),
  box(-0.65, -0.44, 0.75, 0.5, 0.54),
  box(2.17, 3.15, 0.34, 0.78, 0.44),
];
// The white room already owns the jambs. Add the wall only once inside.
export const backWall = box(2.45, ENTRY.z, 0.14, 4.88);
export const landingSolids: ProxyDescription[] = [
  { center: [-5.39, -0.15, 1.77], halfExtents: [3.1, 0.15, 0.98] },
  box(-5.42, 0.84, 6.08, 0.13, 1.04),
  box(-5.42, 2.78, 6.08, 0.2),
];
