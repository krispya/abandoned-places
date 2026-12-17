// The ground past the way out of the maze, as a pure function of the seed and where the way
// out is. The maze is flat because somebody built it. This is not: it rolls, falls away from
// the maze into a valley with a pool in it, and stands up on one side as a cliff the water
// comes down.

import type { MaterialName } from './catalog.ts';
import { CELL, CHUNK_CELLS, hash, type Cell, type Maze, type Way } from './maze.ts';

/** Points the ground is made from, along the side of a cell. */
const STEPS = 4;
/** How high the water stands, in metres from the floor of the maze. */
export const WATER_LEVEL = -4.5;

export type Terrain = {
  /** Three numbers per point, in metres. */
  positions: Float32Array;
  normals: Float32Array;
  /**
   * Two numbers per point. For most of what it is made of these are metres across the
   * surface, which its texture is laid by. Water, falling water and leaves say in them what
   * their shaders ask for instead.
   */
  uvs: Float32Array;
  /** What it is drawn with: three points per triangle, by what they are made of. */
  parts: { material: MaterialName; indices: Uint32Array }[];
  /** The triangles that can be stood on. */
  solid: Uint32Array;
};

const smoothstep = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

// Smooth noise from 0 to 1 that changes over about `scale` metres
function noise(maze: Maze, x: number, z: number, scale: number, salt: number): number {
  const fx = x / scale;
  const fz = z / scale;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = smoothstep(0, 1, fx - ix);
  const tz = smoothstep(0, 1, fz - iz);
  const at = (cx: number, cz: number) => hash(maze, cx, cz, salt) / 4294967296;
  const a = at(ix, iz) + (at(ix + 1, iz) - at(ix, iz)) * tx;
  const b = at(ix, iz + 1) + (at(ix + 1, iz + 1) - at(ix, iz + 1)) * tx;
  return a + (b - a) * tz;
}

/**
 * Where a point is from the door, in metres: how far out from the wall of the maze, and how
 * far to the left of the door for someone walking out of it.
 */
export function fromDoor(exit: Way, x: number, z: number): [ahead: number, aside: number] {
  const doorX = (exit.x + 0.5 + exit.dx * 0.5) * CELL;
  const doorZ = (exit.z + 0.5 + exit.dz * 0.5) * CELL;
  return [
    (x - doorX) * exit.dx + (z - doorZ) * exit.dz,
    (z - doorZ) * exit.dx - (x - doorX) * exit.dz,
  ];
}

// Where the cliff starts, as metres to the left of the door: its foot wanders
const cliffFoot = (maze: Maze, x: number, z: number) => 9.5 + (noise(maze, x, z, 9, 974) - 0.5) * 4;

/** How deep the pool can be waded, in metres. Its bed lies deeper than that, out of reach. */
const WADE = 0.7;

/**
 * How high the ground is at a point, in metres from the floor of the maze, which it meets at
 * the wall. Under the pool it is as far down as anyone can wade.
 */
export function groundAt(maze: Maze, exit: Way, x: number, z: number): number {
  return Math.max(bedAt(maze, exit, x, z), WATER_LEVEL - WADE);
}

// The ground as it lies, under the water as well
function bedAt(maze: Maze, exit: Way, x: number, z: number): number {
  const [ahead, aside] = fromDoor(exit, x, z);
  if (ahead <= 0) return 0;

  // Rolling ground, in three sizes
  let height =
    (noise(maze, x, z, 13, 971) - 0.5) * 3 +
    (noise(maze, x, z, 5, 972) - 0.5) * 1 +
    (noise(maze, x, z, 1.7, 973) - 0.5) * 0.2;
  // It falls away from the maze into a valley, with a basin in it that holds the pool and
  // reaches left as far as the cliff
  height -= 3.2 * smoothstep(3, 16, ahead);
  const basin = Math.hypot(ahead - 19, (aside - 3) * 0.7);
  height -= 2.1 * (1 - smoothstep(3, 9, basin));
  // Past the water the land climbs again
  height += 8 * smoothstep(27, 52, ahead);
  // And on the left it stands up
  const foot = cliffFoot(maze, x, z);
  height += 11 * smoothstep(foot, foot + 3, aside) * smoothstep(5, 13, ahead);

  // Level at the wall, and for a step or two outside the door
  return height * smoothstep(0.8, 8, ahead);
}

// Where the water comes down the cliff: a band a few metres wide, across from the pool
const FALL_FROM = 17.3;
const FALL_TO = 20;
const inFall = (ahead: number, aside: number) =>
  ahead > FALL_FROM && ahead < FALL_TO && aside > 6.5 && aside < 17;

/**
 * The ground of a chunk, where any of its cells are past the way out: those cells as a mesh
 * of triangles, with the water lying in the low parts of it and falling down the cliff.
 */
export function buildTerrain(
  maze: Maze,
  exit: Way,
  cells: Cell[],
  originX: number,
  originZ: number
): Terrain | null {
  if (!cells.some((cell) => cell.floor === null)) return null;

  const side = CHUNK_CELLS * STEPS;
  const step = CELL / STEPS;
  const baseX = originX * CELL;
  const baseZ = originZ * CELL;
  // Heights one point past the chunk each way, for the slopes at its edges
  const wide = side + 3;
  const heights = new Float32Array(wide * wide);
  for (let j = 0; j < wide; j++) {
    for (let i = 0; i < wide; i++) {
      heights[j * wide + i] = groundAt(maze, exit, baseX + (i - 1) * step, baseZ + (j - 1) * step);
    }
  }

  const across = side + 1;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let j = 0; j < across; j++) {
    for (let i = 0; i < across; i++) {
      const at = (j + 1) * wide + i + 1;
      positions.push(baseX + i * step, heights[at]!, baseZ + j * step);
      const slopeX = (heights[at + 1]! - heights[at - 1]!) / (2 * step);
      const slopeZ = (heights[at + wide]! - heights[at - wide]!) / (2 * step);
      const length = Math.hypot(slopeX, 1, slopeZ);
      normals.push(-slopeX / length, 1 / length, -slopeZ / length);
      uvs.push(baseX + i * step, baseZ + j * step);
    }
  }

  const parts = new Map<MaterialName, number[]>();
  const part = (material: MaterialName) => {
    let indices = parts.get(material);
    if (!indices) parts.set(material, (indices = []));
    return indices;
  };
  // A point of the ground again, for something else that is there. Each of them once.
  const copies = new Map<string, number>();
  const copy = (kind: string, index: number, make: (x: number, y: number, z: number) => number[]) => {
    const key = kind + index;
    let made = copies.get(key);
    if (made === undefined) {
      const at = index * 3;
      const [x, y, z, nx, ny, nz, u, v] = make(
        positions[at]!,
        positions[at + 1]!,
        positions[at + 2]!
      );
      positions.push(x!, y!, z!);
      normals.push(nx!, ny!, nz!);
      uvs.push(u!, v!);
      copies.set(key, (made = positions.length / 3 - 1));
    }
    return made;
  };
  const normalOf = (index: number) =>
    [normals[index * 3]!, normals[index * 3 + 1]!, normals[index * 3 + 2]!] as const;
  // The rock of the cliff, with its texture hung down the face of it
  const rock = (index: number) =>
    copy('rock', index, (x, y, z) => [x, y, z, ...normalOf(index), x + z, -y]);
  // The fall, a little off the rock. It says how far across it a point is, and how far down
  // its course.
  const falling = (index: number) =>
    copy('fall', index, (x, y, z) => {
      const [nx, ny, nz] = normalOf(index);
      const [ahead, aside] = fromDoor(exit, x, z);
      return [
        x + nx * 0.16,
        y + ny * 0.16,
        z + nz * 0.16,
        nx,
        ny,
        nz,
        (ahead - FALL_FROM) / (FALL_TO - FALL_FROM),
        17 - aside + (11 - y),
      ];
    });
  // The water, lying level. It says how deep it is at a point, and how far off the foot of
  // the fall is.
  const standing = (index: number) =>
    copy('water', index, (x, _, z) => {
      const [ahead, aside] = fromDoor(exit, x, z);
      const toFall = Math.hypot(ahead - (FALL_FROM + FALL_TO) / 2, aside - 9.9);
      return [x, WATER_LEVEL, z, 0, 1, 0, WATER_LEVEL - bedAt(maze, exit, x, z), toFall];
    });

  const solid: number[] = [];
  cells.forEach((cell, index) => {
    if (cell.floor !== null) return;
    const cellX = index % CHUNK_CELLS;
    const cellZ = Math.floor(index / CHUNK_CELLS);
    for (let qj = 0; qj < STEPS; qj++) {
      for (let qi = 0; qi < STEPS; qi++) {
        const a = (cellZ * STEPS + qj) * across + cellX * STEPS + qi;
        const b = a + 1;
        const c = a + across;
        const d = c + 1;
        // Counter clockwise from above
        solid.push(a, c, d, a, d, b);

        const middleX = baseX + (cellX * STEPS + qi + 0.5) * step;
        const middleZ = baseZ + (cellZ * STEPS + qj + 0.5) * step;
        const height = (positions[a * 3 + 1]! + positions[d * 3 + 1]!) / 2;
        const lowest = Math.min(
          positions[a * 3 + 1]!,
          positions[b * 3 + 1]!,
          positions[c * 3 + 1]!,
          positions[d * 3 + 1]!
        );
        const up = (normals[a * 3 + 1]! + normals[d * 3 + 1]!) / 2;
        const [ahead, aside] = fromDoor(exit, middleX, middleZ);
        // Rock where the cliff stands up, all of its face at once, and wherever else is steep
        const foot = cliffFoot(maze, middleX, middleZ);
        const stands = smoothstep(foot, foot + 3, aside) * smoothstep(5, 13, ahead);
        if ((stands > 0.05 && stands < 0.985) || up < 0.62) {
          const [ra, rb, rc, rd] = [rock(a), rock(b), rock(c), rock(d)];
          part('cliff').push(ra, rc, rd, ra, rd, rb);
        } else {
          part('grass').push(a, c, d, a, d, b);
        }

        if (inFall(ahead, aside) && height > WATER_LEVEL - 0.2) {
          const [fa, fb, fc, fd] = [falling(a), falling(b), falling(c), falling(d)];
          part('waterfall').push(fa, fc, fd, fa, fd, fb);
        }
        if (lowest < WATER_LEVEL + 0.04) {
          const [wa, wb, wc, wd] = [standing(a), standing(b), standing(c), standing(d)];
          part('water').push(wa, wc, wd, wa, wd, wb);
        }
      }
    }
  });

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    parts: [...parts].map(([material, indices]) => ({ material, indices: new Uint32Array(indices) })),
    solid: new Uint32Array(solid),
  };
}

/** Two meshes as one. */
export function joinMeshes(first: Terrain | null, second: Terrain | null): Terrain | null {
  if (!first || !second) return first ?? second;
  const offset = first.positions.length / 3;
  const positions = new Float32Array(first.positions.length + second.positions.length);
  positions.set(first.positions);
  positions.set(second.positions, first.positions.length);
  const normals = new Float32Array(first.normals.length + second.normals.length);
  normals.set(first.normals);
  normals.set(second.normals, first.normals.length);
  const uvs = new Float32Array(first.uvs.length + second.uvs.length);
  uvs.set(first.uvs);
  uvs.set(second.uvs, first.uvs.length);
  const solid = new Uint32Array(first.solid.length + second.solid.length);
  solid.set(first.solid);
  solid.set(
    second.solid.map((index) => index + offset),
    first.solid.length
  );
  const moved = second.parts.map((part) => ({
    material: part.material,
    indices: part.indices.map((index) => index + offset),
  }));
  return { positions, normals, uvs, parts: [...first.parts, ...moved], solid };
}
