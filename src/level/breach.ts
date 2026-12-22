import type { Vector } from './catalog.ts';
import { attemptRow, CELL, LAST } from './config.ts';

// In the dark every return door opens into this one office, inside a single chunk.
export const BREACH = {
  col: 4,
  row: attemptRow(LAST) + 1,
  x: 4.5 * CELL,
  z: (attemptRow(LAST) + 1.5) * CELL,
};
export const LANDING = -7.4;
export const LEDGE = { x: 5.4, z: 4.6 };

/** The same jagged edge for the floor mesh and the character's feet. */
function brokenFloor() {
  const rim: Vector[] = [];
  const outside: Vector[] = [];
  const half = 1.5 * CELL;
  for (let i = 0; i < 64; i++) {
    // Start at a corner so each run of sixteen wedges fills a side exactly.
    const a = Math.PI * (i / 32 + 0.25);
    const x = Math.cos(a),
      z = Math.sin(a);
    const r =
      1 +
      0.11 * Math.sin(3 * a) +
      0.066 * Math.sin(7 * a) +
      0.077 * Math.sin(13 * a) +
      0.085 * Math.cos(31 * a) * Math.sin(9 * a) +
      0.065 * Math.sin(i * 84.73);
    const reach = half / Math.max(Math.abs(x), Math.abs(z));
    outside.push([x * reach, 0, z * reach]);
    rim.push([1.31 * x * r + 0.13 * z, 0.073 * Math.sin(i * 7.7), 1.67 * z * r]);
  }
  return { rim, outside };
}

export const slab = brokenFloor();

// A walk along the channel, under two of the arches and through the spill.
export const CHANNEL = { half: 1.38, exit: 14, end: 16 };

export function channelSolids(
  box: (x: number, z: number, top: number, w: number, d: number, h: number) => void
) {
  box(0, 0, LANDING, 2 * LEDGE.x, 2 * LEDGE.z, 0.6);
  box(0, -LEDGE.z, LANDING + 1, 2 * LEDGE.x, 0.32, 1);
  const run = CHANNEL.end - LEDGE.z;
  box(0, LEDGE.z + run / 2, LANDING, 2 * CHANNEL.half, run, 0.6);
  for (const side of [-1, 1]) {
    box(LEDGE.x * side, 0, LANDING + 1, 0.32, 2 * LEDGE.z, 1);
    const width = LEDGE.x - CHANNEL.half;
    box((CHANNEL.half + width / 2) * side, LEDGE.z, LANDING + 1, width, 0.32, 1);
    box(CHANNEL.half * side, LEDGE.z + run / 2, LANDING + 1, 0.32, run, 1);
  }
  box(0, CHANNEL.end, LANDING + 1, 2 * CHANNEL.half, 0.32, 1);
}
