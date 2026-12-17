// The trail of vines that leads to the way out, and what has grown in around the door: stems
// that wind across the floor of each cell the trail goes through, in leaf, more of them the
// nearer the door, and at the door itself up both sides of the frame and hanging from it.

import type { MaterialName } from './catalog.ts';
import {
  CELL,
  CHUNK_CELLS,
  DOOR_HEIGHT,
  DOOR_WIDTH,
  SIDES,
  WALL_THICKNESS,
  hash,
  rand,
  type Cell,
  type Maze,
  type Side,
  type Way,
} from './maze.ts';
import type { Terrain } from './terrain.ts';

type Point = [number, number, number];

const add = (a: Point, b: Point, scale = 1): Point => [
  a[0] + b[0] * scale,
  a[1] + b[1] * scale,
  a[2] + b[2] * scale,
];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Point): Point => {
  const length = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};
const ease = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** How many stems the trail has in a cell that many cells from the door. */
const stemsAt = (index: number) => (index <= 2 ? 5 : index <= 7 ? 3 : 2);

type Stem = {
  path: Point[];
  /** Radius, in metres. */
  thick: number;
  /** It comes to a point at its start, or at its end. */
  tapers: [start: boolean, end: boolean];
  /** How long its leaves are, in metres. */
  leaf: number;
  /** Which way is up for its leaves: off the floor, or out from the wall. */
  up: Point;
};

/**
 * The vines of a chunk, as a mesh, if any of the trail runs through it. Nothing of it can be
 * stood on.
 */
export function buildVines(
  maze: Maze,
  exit: Way | null,
  cells: Cell[],
  originX: number,
  originZ: number
): Terrain | null {
  const door = (x: number, z: number) => exit !== null && exit.x === x && exit.z === z;
  if (
    !cells.some(
      (cell, index) =>
        cell.vine || door(originX + (index % CHUNK_CELLS), originZ + Math.floor(index / CHUNK_CELLS))
    )
  ) {
    return null;
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const parts = new Map<MaterialName, number[]>();
  const point = (position: Point, normal: Point, u = 0, v = 0) => {
    positions.push(position[0], position[1], position[2]);
    normals.push(normal[0], normal[1], normal[2]);
    uvs.push(u, v);
    return positions.length / 3 - 1;
  };
  const at = (index: number): Point => [
    positions[index * 3]!,
    positions[index * 3 + 1]!,
    positions[index * 3 + 2]!,
  ];
  // A triangle, wound so that its front is the side its points' normals are on
  const triangle = (material: MaterialName, a: number, b: number, c: number) => {
    let indices = parts.get(material);
    if (!indices) parts.set(material, (indices = []));
    const face = cross(add(at(b), at(a), -1), add(at(c), at(a), -1));
    const out: Point = [normals[a * 3]!, normals[a * 3 + 1]!, normals[a * 3 + 2]!];
    if (dot(face, out) >= 0) indices.push(a, b, c);
    else indices.push(a, c, b);
  };

  // A leaf: a card on a short reach out from the stem, folded a little along its middle, with
  // a face on each side. The shader cuts the leaf out of it, from its stalk at v 0 to its tip.
  const leaf = (
    base: Point,
    along: Point,
    out: Point,
    up: Point,
    size: number,
    random: () => number
  ) => {
    const reach = unit(add(add(out, up, 0.25 + random() * 0.5), along, (random() - 0.5) * 0.9));
    const wide = unit(cross(up, reach));
    let normal = unit(cross(wide, reach));
    if (dot(normal, up) < 0) normal = [-normal[0], -normal[1], -normal[2]];
    const material: MaterialName = random() < 0.3 ? 'leafPale' : 'leaf';
    const half = size * 0.44;
    const edge = (along: number, side: number) =>
      add(add(add(base, reach, size * along), wide, side * half), normal, size * 0.09);
    for (const facing of [normal, [-normal[0], -normal[1], -normal[2]] as Point]) {
      const stalk = point(base, facing, 0.5, 0);
      const tip = point(add(base, reach, size), facing, 0.5, 1);
      const nearLeft = point(edge(0, 1), facing, 0, 0);
      const farLeft = point(edge(1, 1), facing, 0, 1);
      const nearRight = point(edge(0, -1), facing, 1, 0);
      const farRight = point(edge(1, -1), facing, 1, 1);
      triangle(material, nearLeft, stalk, tip);
      triangle(material, nearLeft, tip, farLeft);
      triangle(material, stalk, nearRight, farRight);
      triangle(material, stalk, farRight, tip);
    }
  };

  // A stem: a three sided tube along a path, with leaves to either side in turn
  const stem = ({ path, thick, tapers, leaf: leafSize, up }: Stem, random: () => number) => {
    let ring: number[] | null = null;
    let travelled = 0;
    let nextLeaf = 0.04 + random() * 0.1;
    let side = random() < 0.5 ? 1 : -1;
    const last = path.length - 1;
    for (let i = 0; i <= last; i++) {
      const here = path[i]!;
      const tangent = unit(add(path[Math.min(i + 1, last)]!, path[Math.max(i - 1, 0)]!, -1));
      let across = cross(up, tangent);
      if (Math.hypot(across[0], across[1], across[2]) < 0.2)
        across = cross([0.31, 0.2, 0.93], tangent);
      across = unit(across);
      const over = unit(cross(tangent, across));
      const t = i / last;
      const radius =
        thick * (tapers[0] ? ease(0, 0.3, t) : 1) * (tapers[1] ? 1 - ease(0.7, 1, t) : 1) + 0.0015;
      const next: number[] = [];
      for (let k = 0; k < 3; k++) {
        const angle = (k * 2 * Math.PI) / 3 + Math.PI / 2;
        const out = add([0, 0, 0], add([0, 0, 0], across, Math.cos(angle)), 1);
        const direction = unit(add(out, over, Math.sin(angle)));
        next.push(point(add(here, direction, radius), direction));
      }
      if (ring) {
        for (let k = 0; k < 3; k++) {
          const a = ring[k]!;
          const b = ring[(k + 1) % 3]!;
          const c = next[(k + 1) % 3]!;
          const d = next[k]!;
          triangle('vine', a, b, c);
          triangle('vine', a, c, d);
        }
        travelled += Math.hypot(
          here[0] - path[i - 1]![0],
          here[1] - path[i - 1]![1],
          here[2] - path[i - 1]![2]
        );
      }
      ring = next;
      if (leafSize > 0 && travelled >= nextLeaf && radius > 0.004) {
        const out: Point = [across[0] * side, across[1] * side, across[2] * side];
        leaf(add(here, over, radius), tangent, out, over, leafSize * (0.65 + random() * 0.7), random);
        side = -side;
        nextLeaf = travelled + 0.09 + random() * 0.12;
      }
    }
  };

  // A small generator of its own for each stem, so that a chunk loaded again grows the same
  const randomFrom = (seed: number) => {
    let state = seed >>> 0 || 1;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  };

  // Where stem k crosses a side of a cell. The edge is shared, so both cells have to agree:
  // the cell to the west or south of it is the one that says.
  const crossing = (x: number, z: number, side: Side, k: number): [number, number] => {
    const [dx, dz] = SIDES[side]!;
    const east = side < 2;
    const ownerX = side === 0 ? x - 1 : x;
    const ownerZ = side === 2 ? z - 1 : z;
    const slide = (rand(maze, ownerX, ownerZ, 940 + k * 2 + (east ? 0 : 1)) - 0.5) * 0.62;
    return [
      (x + 0.5) * CELL + (dx * CELL) / 2 + (east ? 0 : slide),
      (z + 0.5) * CELL + (dz * CELL) / 2 + (east ? slide : 0),
    ];
  };

  cells.forEach((cell, index) => {
    const x = originX + (index % CHUNK_CELLS);
    const z = originZ + Math.floor(index / CHUNK_CELLS);
    const middleX = (x + 0.5) * CELL;
    const middleZ = (z + 0.5) * CELL;
    const vine = cell.vine;

    if (vine) {
      const near = 1 - ease(1, 9, vine.index);
      const count = stemsAt(vine.index);
      for (let k = 0; k < count; k++) {
        const random = randomFrom(hash(maze, x, z, 960 + k));
        const thick = 0.009 + 0.012 * near + random() * 0.005;
        const startsHere = vine.from === -1 || k >= stemsAt(vine.index + 1);
        const [fromX, fromZ] =
          vine.from === -1 || startsHere
            ? [middleX + (random() - 0.5) * 1.3, middleZ + (random() - 0.5) * 1.3]
            : crossing(x, z, vine.from, k);
        const [toX, toZ] = crossing(x, z, vine.to, k);
        const bendX = middleX + (random() - 0.5) * 1.1;
        const bendZ = middleZ + (random() - 0.5) * 1.1;
        const phase = random() * 6.28;
        const path: Point[] = [];
        const steps = 16;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const u = 1 - t;
          // A curve from one side to the other by way of the bend, and a wander on top of it
          const px = u * u * fromX + 2 * u * t * bendX + t * t * toX;
          const pz = u * u * fromZ + 2 * u * t * bendZ + t * t * toZ;
          const wander = Math.sin(t * Math.PI * 3 + phase) * 0.04 * Math.sin(t * Math.PI);
          const tx = 2 * u * (bendX - fromX) + 2 * t * (toX - bendX);
          const tz = 2 * u * (bendZ - fromZ) + 2 * t * (toZ - bendZ);
          const length = Math.hypot(tx, tz) || 1;
          path.push([px - (tz / length) * wander, thick * 0.8, pz + (tx / length) * wander]);
        }
        let ends = false;
        if (vine.index === 0 && exit) {
          // Through the doorway and a little way out, where it came from
          const [endX, , endZ] = path[steps]!;
          for (let i = 1; i <= 4; i++) {
            path.push([endX + exit.dx * i * 0.22, thick * 0.8, endZ + exit.dz * i * 0.22]);
          }
          ends = true;
        }
        stem(
          { path, thick, tapers: [startsHere, ends], leaf: 0.1 + 0.07 * near, up: [0, 1, 0] },
          random
        );
      }
    }

    if (exit && door(x, z)) {
      // Up both sides of the frame and across the top of it, flat against the wall, and down
      // from the lintel into the opening
      const away: Point = [-exit.dx, 0, -exit.dz];
      const left: Point = [-exit.dz, 0, exit.dx];
      const face: Point = [
        middleX + exit.dx * (CELL / 2 - WALL_THICKNESS / 2 - 0.03),
        0,
        middleZ + exit.dz * (CELL / 2 - WALL_THICKNESS / 2 - 0.03),
      ];
      const onWall = (aside: number, height: number, out = 0): Point =>
        add(add([face[0], height, face[2]], left, aside), away, out);
      for (let k = 0; k < 10; k++) {
        const random = randomFrom(hash(maze, x, z, 980 + k));
        const side = k % 2 === 0 ? 1 : -1;
        // The later ones come up further along the wall, and are bigger in the leaf
        const start = DOOR_WIDTH / 2 + 0.1 + random() * (k < 6 ? 0.32 : 0.85);
        const top = DOOR_HEIGHT + 0.12 + random() * 0.5;
        const across = -side * (0.1 + random() * 0.7);
        const phase = random() * 6.28;
        const path: Point[] = [];
        for (let i = 0; i <= 14; i++) {
          const t = i / 14;
          path.push(onWall(side * (start + Math.sin(t * 7 + phase) * 0.06), t * top, 0.012));
        }
        for (let i = 1; i <= 10; i++) {
          const t = i / 10;
          path.push(
            onWall(
              side * start + (across - side * start) * t,
              top + Math.sin(t * 5 + phase) * 0.07 - t * 0.12,
              0.012
            )
          );
        }
        stem(
          {
            path,
            thick: 0.012 + random() * 0.01,
            tapers: [false, true],
            leaf: k < 6 ? 0.15 : 0.19 + random() * 0.09,
            up: away,
          },
          random
        );
      }
      for (let k = 0; k < 5; k++) {
        const random = randomFrom(hash(maze, x, z, 990 + k));
        const aside = (random() - 0.5) * (DOOR_WIDTH - 0.12);
        const drop = 0.3 + random() * 0.75;
        const sway = (random() - 0.5) * 0.18;
        const path: Point[] = [];
        for (let i = 0; i <= 8; i++) {
          const t = i / 8;
          // Hung in the middle of the wall's thickness, where the opening is
          path.push(
            onWall(aside + sway * t * t, DOOR_HEIGHT - 0.02 - drop * t, -WALL_THICKNESS / 2 - 0.03)
          );
        }
        stem(
          { path, thick: 0.006 + random() * 0.004, tapers: [false, true], leaf: 0.11, up: left },
          random
        );
      }
    }
  });

  if (positions.length === 0) return null;
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    parts: [...parts].map(([material, indices]) => ({ material, indices: new Uint32Array(indices) })),
    solid: new Uint32Array(0),
  };
}
