import { DOOR_HEIGHT, DOOR_WIDTH } from '../../level/maze.ts';
import { VERTEX_FLOATS } from './gpu.ts';

// The vertex and index lists are shared with the flat faces of the chunk.
export type Surface = {
  vertices: number[];
  group: number[];
  tile: number;
  folded?: [number, number];
};

const DIRECTIONS = [
  [1, 0],
  [0, -1],
  [-1, 0],
  [0, 1],
] as const;
export const Sides = { east: 1, south: 2, west: 4, north: 8, all: 15 } as const;
/** Other walls leaving each end of a section, in DIRECTIONS order. */
export type Joins = [east: number, south: number, west: number, north: number];
const FRAME_RADIUS = 0.005;
export const CASING = 0.066;

// The uncut wall extends one half-thickness past the grid line. At a join each
// face either stops at the near corner, meets its continuation on the line,
// or wraps around the far corner to meet the other half of a rounded turn.
function corner(
  sides: number,
  joins: Joins | undefined,
  end: number,
  face: number,
  reach: number,
  radius: number
) {
  const mask = joins?.[end] ?? 0;
  if (mask & (1 << face)) return { inset: 2 * reach, round: false, top: 2 * reach - radius };
  if (mask & (1 << end)) return { inset: reach, round: false, top: reach };
  if (mask || sides & (1 << end)) return { inset: radius, round: true, top: radius };
  return { inset: 0, round: false, top: 0 };
}

/** Vertical strips around a rectangle of half-extents w and d. Always include
 * two opposite sides. Close exposed ends and optionally round over the top. */
export function upright(
  { vertices, group, tile, folded }: Surface,
  x: number,
  z: number,
  w: number,
  d: number,
  bottom: number,
  top: number,
  sides: number,
  radius: number,
  lip = false,
  joins?: Joins
) {
  const high = lip ? top - radius : top;
  const cap: number[] = [];
  // The tangent (nz,-nx) gives the horizontal texture coordinate on each side.
  for (let i = 0; i < 4; i++) {
    if (!(sides & (1 << i))) continue;
    const [nx, nz] = DIRECTIONS[i]!;
    const width = nx ? d : w;
    const reach = nx ? w : d;
    const left = corner(sides, joins, (i + 3) % 4, i, reach, radius);
    const right = corner(sides, joins, (i + 1) % 4, i, reach, radius);
    const a = -width + left.inset;
    const b = width - right.inset;
    const origin = nz * (x - (folded?.[0] ?? 0)) - nx * (z - (folded?.[1] ?? 0));
    const start = vertices.length / VERTEX_FLOATS;
    // The two faces meet at 45 degrees, with matching normals but
    // separate UVs. Carry each roll of wallpaper around its half.
    const row = (along: number, turn: number) => {
      const cos = turn ? Math.SQRT1_2 : 1;
      const sin = turn * Math.SQRT1_2;
      const out = reach - radius * (1 - cos);
      const u = along + radius * sin;
      const px = x + nx * out + nz * u;
      const pz = z + nz * out - nx * u;
      const sx = nx * cos + nz * sin;
      const sz = nz * cos - nx * sin;
      const uv = (origin + along + (turn * radius * Math.PI) / 4) / tile;
      vertices.push(px, bottom, pz, sx, 0, sz, uv, -bottom / tile);
      vertices.push(px, high, pz, sx, 0, sz, uv, -high / tile);
    };
    if (left.round) row(a, -1);
    const first = vertices.length / VERTEX_FLOATS;
    row(a, 0);
    row(b, 0);
    if (right.round) row(b, 1);
    const end = vertices.length / VERTEX_FLOATS;
    for (let k = start; k < end - 2; k += 2) group.push(k, k + 2, k + 3, k, k + 3, k + 1);

    if (lip) {
      // Roll the upper edge of the skirting onto its narrow horizontal ledge.
      // The inner mitre follows the inset top of the trim as well.
      for (const u of [-width + left.top, width - right.top]) {
        const px = x + nx * (reach - radius) + nz * u;
        const pz = z + nz * (reach - radius) - nx * u;
        vertices.push(px, top, pz, 0, 1, 0, px / tile, pz / tile);
      }
      cap[i] = end;
      cap[(i + 1) % 4] = end + 1;
      group.push(first + 1, first + 3, end + 1, first + 1, end + 1, end);
      if (left.round) group.push(start + 1, first + 1, end);
      if (right.round) group.push(first + 3, end - 1, end + 1);
    }
  }
  // Opposite faces supply all four corners, even on a continuous run.
  if (lip) group.push(cap[0]!, cap[1]!, cap[2]!, cap[0]!, cap[2]!, cap[3]!);
  // At a T or a crossing, three or four mitres share the centre of the joint.
  if (lip && joins) {
    for (let i = 0; i < 4; i++) {
      const mask = joins[i]!;
      if (!(mask & (mask - 1))) continue;
      const [nx, nz] = DIRECTIONS[i]!;
      const px = x + nx * (w - d);
      const pz = z + nz * (d - w);
      group.push(cap[i]!, vertices.length / VERTEX_FLOATS, cap[(i + 1) % 4]!);
      vertices.push(px, top, pz, 0, 1, 0, px / tile, pz / tile);
    }
  }
}

// Carry one rounded profile up the jamb, across the head and back
// down. Cutting both pieces on the same diagonal gives a tight mitre.
export function doorFrame(
  { vertices, group }: Surface,
  x: number,
  z: number,
  alongX: boolean,
  inset: number,
  depth: number
) {
  const start = vertices.length / VERTEX_FLOATS;
  const r = FRAME_RADIUS;
  const path = (offset: number, out: number, across: number, front: number) => {
    const w = DOOR_WIDTH / 2 + offset;
    const h = DOOR_HEIGHT + offset;
    const point = (u: number, y: number, nu: number, ny: number) => {
      if (alongX) vertices.push(x + u, y, z + inset + out, nu, ny, front, u + y, offset + out);
      else vertices.push(x + inset + out, y, z - u, front, ny, -nu, u + y, offset + out);
    };
    point(-w, 0, -across, 0);
    point(-w, h, -across, 0);
    point(-w, h, 0, across);
    point(w, h, 0, across);
    point(w, h, across, 0);
    point(w, 0, across, 0);
  };
  const q = Math.SQRT1_2;
  for (const sign of [1, -1]) {
    const inside = sign > 0 ? r : CASING - r;
    const outside = CASING - inside;
    const at = sign * (depth - r);
    path(inside - sign * r, at, -sign, 0);
    path(inside - sign * r * q, at + sign * r * q, -sign * q, sign * q);
    path(inside, sign * depth, 0, sign);
    path(outside, sign * depth, 0, sign);
    path(outside + sign * r * q, at + sign * r * q, sign * q, sign * q);
    path(outside + sign * r, at, sign, 0);
  }
  const end = vertices.length / VERTEX_FLOATS;
  for (let i = start; i < end; i += 6) {
    const next = i + 6 === end ? start : i + 6;
    for (let j = 0; j < 6; j += 2) {
      const a = i + j,
        b = next + j;
      group.push(a, a + 1, b + 1, a, b + 1, b);
    }
  }
}
