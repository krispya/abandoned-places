// The boardwalk somebody built from the way out down to the pool, a pure function of the seed
// and where the way out is: boards on two beams that follow the ground down, and stand on
// posts with a rail either side once they are out over the water.

import type { MaterialName } from './catalog.ts';
import { CELL, CHUNK_CELLS, hash, type Maze, type Way } from './maze.ts';
import { WATER_LEVEL, groundAt, type Terrain } from './terrain.ts';

type Point = [number, number, number];

/** A place along the middle of the boardwalk, on top of its boards. */
export type Step = {
  x: number;
  y: number;
  z: number;
  /** Which way it goes on from here, level, as a unit vector. */
  tx: number;
  tz: number;
  /** How far the ground is under the boards, in metres. */
  clear: number;
};

/** Metres between one step and the next, which is one board. */
const SPACING = 0.21;
/** From the middle of the walk to the ends of its boards, in metres. */
const HALF_WIDTH = 0.72;
/** How far the boards stand out of the water where they are over it. */
const ABOVE_WATER = 0.42;
/** A post every this many boards. */
const POST_EVERY = 8;

// The way it goes, as metres out from the door and metres to the left of it
const COURSE: [ahead: number, aside: number][] = [
  [0.35, 0],
  [4.2, 0],
  [8.2, 0.5],
  [11.6, 1.7],
  [14.6, 2.6],
  [17.4, 3],
];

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

const walks = new Map<string, Step[]>();

/** The boardwalk from a way out, as the steps along it. */
export function walkwayOf(maze: Maze, exit: Way): Step[] {
  const key = `${maze.seed}:${exit.x}:${exit.z}:${exit.dx}:${exit.dz}`;
  const known = walks.get(key);
  if (known) return known;

  const doorX = (exit.x + 0.5 + exit.dx * 0.5) * CELL;
  const doorZ = (exit.z + 0.5 + exit.dz * 0.5) * CELL;
  const place = (ahead: number, aside: number): [number, number] => [
    doorX + exit.dx * ahead - exit.dz * aside,
    doorZ + exit.dz * ahead + exit.dx * aside,
  ];
  // A smooth line through the course, in short pieces
  const fine: [number, number][] = [];
  for (let i = 0; i < COURSE.length - 1; i++) {
    const before = COURSE[Math.max(i - 1, 0)]!;
    const from = COURSE[i]!;
    const to = COURSE[i + 1]!;
    const after = COURSE[Math.min(i + 2, COURSE.length - 1)]!;
    for (let k = 0; k < 24; k++) {
      const t = k / 24;
      const spline = (a: number, b: number, c: number, d: number) =>
        0.5 *
        (2 * b +
          (c - a) * t +
          (2 * a - 5 * b + 4 * c - d) * t * t +
          (3 * b - a - 3 * c + d) * t * t * t);
      fine.push(
        place(
          spline(before[0], from[0], to[0], after[0]),
          spline(before[1], from[1], to[1], after[1])
        )
      );
    }
  }
  fine.push(place(...COURSE[COURSE.length - 1]!));
  // The same line a board at a time
  const line: [number, number][] = [fine[0]!];
  let owed = SPACING;
  for (let i = 1; i < fine.length; i++) {
    let [fromX, fromZ] = fine[i - 1]!;
    const [toX, toZ] = fine[i]!;
    let left = Math.hypot(toX - fromX, toZ - fromZ);
    while (left >= owed) {
      fromX += ((toX - fromX) / left) * owed;
      fromZ += ((toZ - fromZ) / left) * owed;
      left -= owed;
      owed = SPACING;
      line.push([fromX, fromZ]);
    }
    owed -= left;
  }

  const last = line.length - 1;
  const tangents = line.map((_, i): [number, number] => {
    const [fromX, fromZ] = line[Math.max(i - 1, 0)]!;
    const [toX, toZ] = line[Math.min(i + 1, last)]!;
    const length = Math.hypot(toX - fromX, toZ - fromZ) || 1;
    return [(toX - fromX) / length, (toZ - fromZ) / length];
  });
  // As high as the ground under the whole width of it, a little clear of it
  const grounds = line.map(([x, z]) => groundAt(maze, exit, x, z));
  const raw = line.map(([x, z], i) => {
    const [tx, tz] = tangents[i]!;
    const left = groundAt(maze, exit, x - tz * HALF_WIDTH, z + tx * HALF_WIDTH);
    const right = groundAt(maze, exit, x + tz * HALF_WIDTH, z - tx * HALF_WIDTH);
    return Math.max(grounds[i]!, left, right) + 0.07;
  });
  const steps = line.map(([x, z], i): Step => {
    // Evened out along its length, and level once it is over the water
    let sum = 0;
    let count = 0;
    for (let k = Math.max(i - 3, 0); k <= Math.min(i + 3, last); k++) {
      sum += raw[k]!;
      count++;
    }
    const y = Math.max(sum / count, raw[i]! - 0.03, WATER_LEVEL + ABOVE_WATER);
    return { x, y, z, tx: tangents[i]![0], tz: tangents[i]![1], clear: y - grounds[i]! };
  });

  if (walks.size > 8) walks.clear();
  walks.set(key, steps);
  return steps;
}

/** How far a point is from the middle of a boardwalk, in metres, on the level. */
export function offWalkway(steps: Step[], x: number, z: number): number {
  let nearest = Infinity;
  for (const step of steps) nearest = Math.min(nearest, Math.hypot(step.x - x, step.z - z));
  return nearest;
}

/** As much of the boardwalk as is in a chunk, as a mesh. Its boards can be stood on. */
export function buildWalkway(
  maze: Maze,
  exit: Way,
  originX: number,
  originZ: number
): Terrain | null {
  const steps = walkwayOf(maze, exit);
  const inChunk = (x: number, z: number) => {
    const cellX = Math.floor(x / CELL) - originX;
    const cellZ = Math.floor(z / CELL) - originZ;
    return cellX >= 0 && cellX < CHUNK_CELLS && cellZ >= 0 && cellZ < CHUNK_CELLS;
  };
  if (!steps.some((step) => inChunk(step.x, step.z))) return null;

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const drawn: number[] = [];
  const solid: number[] = [];
  const point = (position: Point, normal: Point, u: number, v: number) => {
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
  const triangle = (into: number[], a: number, b: number, c: number) => {
    const face = cross(add(at(b), at(a), -1), add(at(c), at(a), -1));
    const out: Point = [normals[a * 3]!, normals[a * 3 + 1]!, normals[a * 3 + 2]!];
    if (dot(face, out) >= 0) into.push(a, b, c);
    else into.push(a, c, b);
  };
  // A piece of timber. Its grain runs along the first of its axes, and it is cut from one of
  // the eight boards in the texture.
  const timber = (centre: Point, axes: [Point, Point, Point], half: Point, seed: number) => {
    const board = seed % 8;
    const start = ((seed >>> 3) % 97) / 97;
    for (let axis = 0; axis < 3; axis++) {
      const a = (axis + 1) % 3;
      const b = (axis + 2) % 3;
      for (const sign of [1, -1]) {
        const normal: Point = [axes[axis]![0] * sign, axes[axis]![1] * sign, axes[axis]![2] * sign];
        const corners = [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ].map(([sa, sb]) => {
          const position = add(
            add(add(centre, axes[axis]!, sign * half[axis]!), axes[a]!, sa! * half[a]!),
            axes[b]!,
            sb! * half[b]!
          );
          const along = axis === 0 ? sb! * half[b]! : a === 0 ? sa! * half[0] : sb! * half[0];
          const over = axis !== 0 && a === 0 ? sb! : sa!;
          return point(position, normal, (board + 0.5 + 0.42 * over) / 8, start + along / 1.6);
        });
        triangle(drawn, corners[0]!, corners[1]!, corners[2]!);
        triangle(drawn, corners[0]!, corners[2]!, corners[3]!);
      }
    }
  };

  const up: Point = [0, 1, 0];
  const last = steps.length - 1;
  const top = (i: number): Point => [steps[i]!.x, steps[i]!.y, steps[i]!.z];
  const sideways = (i: number): Point => [-steps[i]!.tz, 0, steps[i]!.tx];
  // Which way the walk runs at a step, with its rise and fall
  const run = (i: number): Point =>
    unit(add(top(Math.min(i + 1, last)), top(Math.max(i - 1, 0)), -1));
  const raised = (i: number) => steps[i]!.clear > 0.3;

  for (let i = 0; i <= last; i++) {
    const step = steps[i]!;
    const here = top(i);
    const across = sideways(i);
    const seed = hash(maze, i, exit.x * 31 + exit.z, 990);
    const roll = (salt: number) => ((seed >>> salt) % 1000) / 1000;

    if (inChunk(step.x, step.z)) {
      // A board, none of them quite square to the rest
      const turn = (roll(4) - 0.5) * 0.06;
      const along = run(i);
      const length = unit(add(across, along, turn));
      const flat = unit(add(along, length, -dot(along, length)));
      let lies = unit(cross(length, flat));
      if (lies[1] < 0) lies = [-lies[0], -lies[1], -lies[2]];
      timber(
        add(here, lies, -0.021),
        [length, lies, flat],
        [HALF_WIDTH + (roll(9) - 0.5) * 0.07, 0.021, SPACING / 2 - 0.012],
        seed
      );

      if (i % POST_EVERY === 0 || i === last) {
        for (const side of [1, -1]) {
          const foot = add(here, across, side * (HALF_WIDTH - 0.07));
          if (!raised(i)) continue;
          // Out of the bed of the pool, up through the boards to carry the rail
          const from = groundAt(maze, exit, foot[0], foot[2]) - 0.4;
          const to = step.y + 0.96;
          timber(
            [foot[0], (from + to) / 2, foot[2]],
            [up, across, [step.tx, 0, step.tz]],
            [(to - from) / 2, 0.045, 0.045],
            seed + side + 5
          );
        }
      }
    }

    // What spans from here on: the beams under the boards, the rails, and where to stand
    const next = Math.min(i + POST_EVERY, last);
    if (i % POST_EVERY === 0 && next > i) {
      const there = top(next);
      const middle: Point = [
        (here[0] + there[0]) / 2,
        (here[1] + there[1]) / 2,
        (here[2] + there[2]) / 2,
      ];
      if (inChunk(middle[0], middle[2])) {
        const span = add(there, here, -1);
        const reach = Math.hypot(span[0], span[1], span[2]);
        const along = unit(span);
        const between: Point = [
          (across[0] + sideways(next)[0]) / 2,
          0,
          (across[2] + sideways(next)[2]) / 2,
        ];
        const lies = unit(cross(between, along));
        for (const side of [1, -1]) {
          timber(
            add(add(middle, between, side * 0.46), up, -0.12),
            [along, lies, between],
            [reach / 2 + 0.03, 0.07, 0.04],
            seed + side + 11
          );
          if (raised(i) && raised(next)) {
            for (const height of [0.9, 0.48]) {
              timber(
                add(add(middle, between, side * (HALF_WIDTH - 0.07)), up, height),
                [along, lies, between],
                [reach / 2 + 0.05, 0.035, 0.03],
                seed + side + 17 + Math.round(height * 10)
              );
            }
          }
        }
      }
    }
    if (i < last) {
      const there = top(i + 1);
      if (inChunk((here[0] + there[0]) / 2, (here[2] + there[2]) / 2)) {
        const beyond = sideways(i + 1);
        const a = point(add(here, across, HALF_WIDTH), up, 0, 0);
        const b = point(add(here, across, -HALF_WIDTH), up, 0, 0);
        const c = point(add(there, beyond, -HALF_WIDTH), up, 0, 0);
        const d = point(add(there, beyond, HALF_WIDTH), up, 0, 0);
        triangle(solid, a, b, c);
        triangle(solid, a, c, d);
      }
    }
  }
  // A rail across the end of it
  if (raised(last) && inChunk(steps[last]!.x, steps[last]!.z)) {
    const across = sideways(last);
    for (const height of [0.9, 0.48]) {
      timber(
        add(add(top(last), up, height), [steps[last]!.tx, 0, steps[last]!.tz], 0.02),
        [across, up, [steps[last]!.tx, 0, steps[last]!.tz]],
        [HALF_WIDTH - 0.07, 0.035, 0.03],
        7 + Math.round(height * 10)
      );
    }
  }

  const material: MaterialName = 'planks';
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    parts: [{ material, indices: new Uint32Array(drawn) }],
    solid: new Uint32Array(solid),
  };
}
