import { vec3 } from 'math';
import { materialId, type MaterialName, type Vector } from '../../level/catalog.ts';
import { floorFaces, floorIndices, MAX_DROP } from '../../level/floors.ts';
import {
  CELL,
  CHUNK_CELLS,
  DOOR_HEIGHT,
  DOOR_WIDTH,
  HALL_COLUMN,
  HALL_HEIGHT,
  Edge,
  PANEL_HALF_SIZE,
  PILLAR_HALF_SIZE,
  WALL_HEIGHT,
  WALL_THICKNESS,
} from '../../level/maze.ts';
import type { ChunkPlan } from '../../level/traits.ts';
import type { Wall } from './visibility.ts';

const TRIM_HEIGHT = 0.09;
const TRIM_DEPTH = 0.012;
// A corner pillar with its trim extends furthest beyond the chunk boundary.
export const CHUNK_OVERHANG = HALL_COLUMN + 0.22;

export const VERTEX_FLOATS = 8;
export const VERTEX_LAYOUT: GPUVertexBufferLayout = {
  arrayStride: VERTEX_FLOATS * 4,
  attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 12, format: 'float32x3' },
    { shaderLocation: 2, offset: 24, format: 'float32x2' },
  ],
};
export type Batch = { material: number; firstIndex: number; indexCount: number };

/** Each cell owns its east and north edges. UVs stay continuous across chunk boundaries. */
export function buildChunkMesh(
  cx: number,
  cz: number,
  plan: ChunkPlan,
  tileOf: (material: number) => number
) {
  const vertices: number[] = [];
  const walls: Wall[] = [];
  const groups = new Map<number, number[]>();
  let folded: [number, number] | undefined;
  let drop = 0;
  function floorFace(name: MaterialName, points: Vector[]) {
    const id = materialId(name);
    const group = groups.get(id) ?? [];
    groups.set(id, group);
    const idx = vertices.length / VERTEX_FLOATS;
    const tile = tileOf(id);
    const down = vec3.subtract(vec3.create(), points[1]!, points[0]!);
    const across = vec3.subtract(vec3.create(), points.at(-1)!, points[0]!);
    const normal = vec3.cross(vec3.create(), down, across);
    vec3.normalize(normal, normal);
    for (const p of points) {
      // Continue the carpet from the landing. The riser has vertical grain.
      const u = normal[1] ? p[0] : p[0] * normal[2] - p[2] * normal[0];
      const v = normal[1] ? p[2] : -p[1];
      vertices.push(...p, ...normal, u / tile, v / tile);
    }
    floorIndices(group, idx, points.length);
  }
  function face(
    name: MaterialName,
    center: Vector,
    axis: number,
    sign: number,
    width: number,
    height: number
  ) {
    const id = materialId(name);
    const group = groups.get(id) ?? [];
    groups.set(id, group);
    const idx = vertices.length / VERTEX_FLOATS;
    const tile = tileOf(id);
    const normal = [0, 0, 0];
    normal[axis] = sign;
    for (const [du, dv] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      const p = [...center];
      const u = axis === 0 ? 2 : 0;
      const v = axis === 1 ? 2 : 1;
      const us = axis === 0 ? -sign : axis === 1 ? 1 : sign;
      const vs = axis === 1 ? -sign : 1;
      p[u] += us * du * width;
      p[v] += vs * dv * height;
      const panel = name === 'panel';
      // At the splice the world rotates about Y, including both texture axes
      // on the floor and ceiling, and the horizontal one on vertical faces.
      const horizontal = folded ? (u === 0 ? folded[0] : folded[1]) - p[u]! : p[u]!;
      const vertical = folded && v === 2 ? folded[1] - p[v]! : p[v]!;
      const direction = folded && axis !== 1 ? -us : us;
      vertices.push(
        ...p,
        ...normal,
        panel ? du * 0.5 + 0.5 : (horizontal * direction) / tile,
        panel ? dv * 0.5 + 0.5 : (-vertical * vs) / tile
      );
    }
    group.push(idx, idx + 1, idx + 2, idx, idx + 2, idx + 3);
  }
  function block(
    name: MaterialName,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number
  ) {
    for (const sign of [-1, 1]) {
      face(name, [x + sign * w, y, z], 0, sign, d, h);
      face(name, [x, y + sign * h, z], 1, sign, w, d);
      face(name, [x, y, z + sign * d], 2, sign, w, h);
    }
  }
  // Wrap the baseboard around exposed ends as well as the long sides.
  // Starting the paper above it keeps both materials off each other's faces.
  function wallSection(paper: MaterialName, x: number, z: number, w: number, d: number) {
    // Only solid, full-height pieces occlude. Leave the doorway and its frame clear.
    walls.push({ x, z, halfX: w, halfZ: d });
    const h = (WALL_HEIGHT - TRIM_HEIGHT) / 2;
    block(paper, x, TRIM_HEIGHT + h, z, w, h, d);
    block('trim', x, TRIM_HEIGHT / 2, z, w + TRIM_DEPTH, TRIM_HEIGHT / 2, d + TRIM_DEPTH);
    // The old skirting line stays level above the new wood panelling.
    if (drop) block('panelling', x, -drop / 2, z, w, drop / 2, d);
  }
  const half = CELL / 2,
    t = WALL_THICKNESS / 2;
  function wall(
    x: number,
    z: number,
    alongX: boolean,
    edge: Edge,
    door: boolean,
    paper: MaterialName
  ) {
    if (edge === Edge.open) return;
    const part = (
      name: MaterialName,
      offset: number,
      y: number,
      inset: number,
      w: number,
      h: number,
      d: number
    ) => {
      if (alongX) block(name, x + offset, y, z + inset, w, h, d);
      else block(name, x + inset, y, z + offset, d, h, w);
    };
    const opening = DOOR_WIDTH / 2;
    const casing = 0.066;
    const side = (offset: number, width: number) => {
      if (alongX) wallSection(paper, x + offset, z, width, t);
      else wallSection(paper, x, z + offset, t, width);
    };
    if (edge === Edge.wall) side(0, half + t);
    else {
      // The casing hides the end of the trim. Only the frame has faces
      // on the inside of the jambs and lintel.
      const cutout = opening + casing;
      const top = DOOR_HEIGHT + casing;
      const w = (half + t - cutout) / 2;
      for (const sign of [-1, 1]) side(sign * (w + cutout), w);
      part(paper, 0, (WALL_HEIGHT + top) / 2, 0, cutout, (WALL_HEIGHT - top) / 2, t);
    }
    if (edge === Edge.doorway || door) {
      // A false door has a solid wall behind it and casing on just one side.
      const inset = door ? -t : 0;
      const depth = door ? 0.032 : t + 0.024;
      for (const sign of [-1, 1])
        part(
          'frame',
          sign * (opening + casing / 2),
          DOOR_HEIGHT / 2,
          inset,
          casing / 2,
          DOOR_HEIGHT / 2,
          depth
        );
      part('frame', 0, DOOR_HEIGHT + casing / 2, inset, opening + casing, casing / 2, depth);
    }
    if (edge === Edge.doorway && alongX) {
      part('metal', 0, 0.006, 0, opening, 0.006, t + 0.05);
    }
    if (door) {
      part('door', 0, DOOR_HEIGHT / 2, -t - 0.012, opening, DOOR_HEIGHT / 2, 0.012);
      part('metal', 0.37, 1, -t - 0.03, 0.028, 0.08, 0.007);
      part('metal', 0.37, 1.02, -t - 0.05, 0.012, 0.012, 0.02);
      part('metal', 0.32, 1.02, -t - 0.074, 0.063, 0.012, 0.012);
    }
  }
  // Where two ceilings of different heights meet with no wall between them, the step shows
  // from under the higher one. With no ceiling there at all, what shows is the edge of the lower.
  function step(x: number, z: number, axis: number, here: number, there: number) {
    const low = Math.min(here || Infinity, there || Infinity);
    const high = Math.max(here || Infinity, there || Infinity);
    if (low === high) return;
    const open = high === Infinity;
    const top = open ? low + 0.32 : high;
    const sign = (there || Infinity) > (here || Infinity) ? 1 : -1;
    face(open ? 'ceiling' : 'wallpaper', [x, (low + top) / 2, z], axis, sign, half, (top - low) / 2);
  }
  plan.cells.forEach((cell, i) => {
    const x = (cx * CHUNK_CELLS + (i % CHUNK_CELLS) + 0.5) * CELL;
    const z = (cz * CHUNK_CELLS + Math.floor(i / CHUNK_CELLS) + 0.5) * CELL;
    folded = cell.fold;
    drop = cell.descent?.depth ?? 0;
    const floor = cell.floor;
    if (floor && cell.descent) {
      floorFaces(x, z, CELL, cell.descent, (surface, points) => {
        const material = surface === 'edge' ? 'trim' : surface === 'riser' ? 'panelling' : floor;
        floorFace(material, points);
      });
    } else if (floor) face(floor, [x, 0, z], 1, 1, half, half);
    if (cell.light < 0) {
      // Leave one fixture out, with a shallow reveal around the cut tiles.
      const gap = PANEL_HALF_SIZE;
      const strip = (half - gap) / 2;
      const lip = 0.055;
      for (const sign of [-1, 1]) {
        const offset = sign * (gap + strip);
        face(cell.ceiling, [x + offset, cell.height, z], 1, -1, strip, half);
        face(cell.ceiling, [x, cell.height, z + offset], 1, -1, gap, strip);
        face('metal', [x + sign * gap, cell.height + lip, z], 0, -sign, gap, lip);
        face('metal', [x, cell.height + lip, z + sign * gap], 2, -sign, gap, lip);
      }
    } else if (cell.height > 0) face(cell.ceiling, [x, cell.height, z], 1, -1, half, half);
    if (cell.east === Edge.open) step(x + half, z, 0, cell.height, cell.eastHeight);
    if (cell.north === Edge.open) step(x, z + half, 2, cell.height, cell.northHeight);
    if (cell.light > 0)
      face('panel', [x, cell.height - 0.008, z], 1, -1, PANEL_HALF_SIZE, PANEL_HALF_SIZE);
    wall(x + half, z, false, cell.east, false, cell.wall);
    wall(x, z + half, true, cell.north, cell.door, cell.wall);
    // Only the part up to WALL_HEIGHT occludes, even under a higher ceiling.
    const east = (Math.max(cell.height, cell.eastHeight) - WALL_HEIGHT) / 2;
    const north = (Math.max(cell.height, cell.northHeight) - WALL_HEIGHT) / 2;
    if (cell.east && east > 0) block(cell.wall, x + half, WALL_HEIGHT + east, z, t, east, half + t);
    if (cell.north && north > 0)
      block(cell.wall, x, WALL_HEIGHT + north, z + half, half + t, north, t);
    if (cell.outlook) {
      const sill = cell.outlook === 'gallery' ? 0.76 : 0.14;
      const top = cell.outlook === 'gallery' ? 3.06 : WALL_HEIGHT;
      const front = z + half + t;
      face('infinity', [x, (sill + top) / 2, front + 0.02], 2, 1, half, (top - sill) / 2);
      block('ink', x, sill, front + 0.05, half, 0.033, 0.065);
      if (cell.outlook === 'gallery') {
        block('ink', x, top, front + 0.04, half, 0.036, 0.05);
        for (const dx of [-half + 0.02, half - 0.02])
          block('ink', x + dx, (sill + top) / 2, front + 0.024, 0.02, (top - sill) / 2, 0.026);
      }
    }
    if (cell.detail === 'window') {
      const left = x - half + t;
      block('trim', left + 0.024, 1.65, z, 0.024, 0.74, 1.01);
      block('glass', left + 0.052, 1.65, z, 0.008, 0.68, 0.94);
      for (let i = -8; i <= 8; i++)
        block('frame', left + 0.108, 1.65 + 0.08 * i, z, 0.037, 0.013, 0.966);
      for (const side of [-1, 1])
        block('trim', left + 0.148, 1.65, z + side * 0.69, 0.005, 0.69, 0.006);
      block('frame', left + 0.115, 0.925, z, 0.115, 0.028, 1.02);
      block('ink', x - 0.64, 0.146, z - 0.65, 0.186, 0.146, 0.186);
      block('trim', x - 0.64, 0.288, z - 0.65, 0.207, 0.028, 0.207);
    }
    if (cell.detail === 'workstation') {
      const back = z - half + t;
      block('trim', x + 0.2, 1.78, back + 0.018, 0.88, 0.45, 0.018);
      block('panelling', x + 0.2, 1.78, back + 0.04, 0.846, 0.416, 0.006);
      // A corkboard, pinned sheets and loose manila folders.
      for (let j = 0; j < 5; j++) {
        const px = x - 0.41 + 0.299 * j;
        const py = 1.84 - 0.103 * (j % 3);
        block(j === 2 ? 'manila' : 'paper', px, py, back + 0.05, 0.108, 0.148, 0.003);
        block('pin', px, py + 0.122, back + 0.058, 0.009, 0.009, 0.005);
        for (let line = 0; line < 5; line++)
          face(
            'ink',
            [px - 0.01, py + 0.06 - line * 0.024, back + 0.055],
            2,
            1,
            line === 0 ? 0.034 : 0.071,
            0.003
          );
      }
      for (let j = 0; j < 3; j++) {
        block(
          j === 1 ? 'ink' : 'manila',
          x + 0.76 - j * 0.03,
          0.795 + j * 0.021,
          z - 0.57 + j * 0.036,
          0.175,
          0.006,
          0.135
        );
        block(
          'paper',
          x + 0.76 - j * 0.03,
          0.805 + j * 0.021,
          z - 0.57 + j * 0.036,
          0.16,
          0.005,
          0.12
        );
      }
    }
    if (cell.pillar) {
      const w = cell.height === HALL_HEIGHT ? HALL_COLUMN : PILLAR_HALF_SIZE;
      // A post straddles four floor and ceiling sections.
      drop = MAX_DROP;
      wallSection('wallpaper', x + half, z + half, w, w);
      const rise = ((cell.pillarTop ?? cell.height) - WALL_HEIGHT) / 2;
      if (rise > 0) block('wallpaper', x + half, WALL_HEIGHT + rise, z + half, w, rise, w);
      if (cell.height === HALL_HEIGHT) {
        block('frame', x + half, HALL_HEIGHT - 0.19, z + half, w + 0.16, 0.19, w + 0.16);
        block('trim', x + half, 0.21, z + half, w + 0.027, 0.21, w + 0.027);
      }
    }
  });
  const batches: Batch[] = [];
  const indices: number[] = [];
  for (const [material, group] of groups) {
    batches.push({ material, firstIndex: indices.length, indexCount: group.length });
    indices.push(...group);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices), batches, walls };
}
