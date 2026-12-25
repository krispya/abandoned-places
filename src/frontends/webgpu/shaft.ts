import { SHAFT } from '../../arrival/config.ts';
import type { MaterialName, Vector } from '../../level/catalog.ts';
import type { Surface } from './bevels.ts';
import { VERTEX_FLOATS } from './gpu.ts';

/** Metres along and across the surface, and how much of the light in the shaft gets to it. */
export type Coordinates = readonly [u: number, v: number, open: number];
type Polygon = (surface: MaterialName, points: Vector[], coordinates?: Coordinates[]) => void;
type Point = readonly [x: number, z: number];

/** What the wall and the ceiling leave out for the hole. This file draws what is left of them. */
export const CUT = { width: 1.06, base: 1.46 };

/** What the shaft is made of. Each has a band of the u axis to itself, this many metres wide. */
export const BAND = 64;
export const Kind = {
  paper: 0,
  fibre: 1,
  plaster: 2,
  timber: 3,
  wool: 4,
  concrete: 5,
  board: 6,
  wall: 7,
  carpet: 8,
  tiles: 9,
} as const;
type Kind = (typeof Kind)[keyof typeof Kind];

const { center, ceiling, foot } = SHAFT;
/** Points round the passage, with one at each corner. */
const N = 48;
const SIDE = N / 4;
const BOARD = 0.028;
const STUD = 0.045;
const SPACING = 0.406;
const TILE = 0.022;

/** Draws one length of a strip, given a point in front of it and one behind. */
type Hung = (points: Vector[], run: [number, number], front: Vector, back: Vector) => void;

type Cut = {
  /** Metres up the passage from the office ceiling to the upper face of the wall. */
  h: number;
  /** Studs run along x, or along z. */
  along: 'x' | 'z';
  /** Depth of the cavity between its two boards, or of the wall if it is solid. */
  depth: number;
  build: 'studs' | 'lath' | 'solid' | 'board';
  /** How far the wall leans from square to the passage, along x and z. */
  tilt: readonly [number, number];
};

// The walls the passage was cut through, from the last to the first.
const CUTS: Cut[] = [
  { h: 2.5, along: 'z', depth: 0.11, build: 'studs', tilt: [0.16, 0.05] },
  { h: 3.75, along: 'x', depth: 0.09, build: 'lath', tilt: [-0.12, 0.1] },
  { h: 5.15, along: 'z', depth: 0.11, build: 'studs', tilt: [0.08, -0.14] },
  { h: 5.75, along: 'x', depth: 0.09, build: 'studs', tilt: [0.1, -0.12] },
  { h: 7.4, along: 'z', depth: 0.2, build: 'solid', tilt: [-0.15, 0.04] },
  { h: 8.8, along: 'x', depth: 0.11, build: 'studs', tilt: [0.13, 0.12] },
  { h: 10.2, along: 'z', depth: 0.09, build: 'lath', tilt: [-0.06, -0.15] },
  { h: 10.85, along: 'x', depth: 0.11, build: 'studs', tilt: [-0.1, -0.1] },
  { h: 12.4, along: 'x', depth: 0.2, build: 'solid', tilt: [0.15, 0.07] },
  { h: 13.8, along: 'z', depth: 0.11, build: 'studs', tilt: [-0.12, 0.13] },
  { h: 15.0, along: 'x', depth: 0.09, build: 'lath', tilt: [0.08, 0.1] },
  { h: 16.1, along: 'z', depth: 0.11, build: 'studs', tilt: [-0.14, -0.06] },
];
const NEAR = CUTS.length;
const TOP = SHAFT.length;
/** Over this much of it the passage folds from the hole in the ceiling to its slant. */
const FOLD = 1.05;
/** Where it has opened out from the hole to its full size. */
const FULL = 1.6;
/** From the floor of the passage to its ceiling. */
const HEIGHT = 1.74;
// The room behind the office starts just past this.
const BACK = 2.31;

function hash(i: number) {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// Further up they go by in the dark, and too fast to look into.
for (let h = 17.5; h < TOP - 1.5; h += 1.2 + 0.7 * hash(h)) {
  const build = hash(h + 3) < 0.3 ? 'solid' : 'board';
  CUTS.push({
    h,
    along: 'x',
    depth: build === 'solid' ? 0.2 : BOARD,
    build,
    tilt: [0.32 * (hash(h + 1) - 0.5), 0.32 * (hash(h + 2) - 0.5)],
  });
}

/**
 * The passage is worked out standing straight up from the ceiling, then leaned over. It turns
 * about the edge of the hole at the foot of its floor, so the floor is one straight slope.
 */
function lean([x, y, z]: Vector): Vector {
  const h = y - ceiling;
  const across = foot - x;
  const turn = SHAFT.lean * Math.min(1, Math.max(0, (h - TILE) / (FOLD - TILE)));
  const along = Math.max(0, h - FOLD);
  return [
    foot - across * Math.cos(turn) + along * Math.sin(SHAFT.lean),
    ceiling + Math.min(h, TILE) + across * Math.sin(turn) + along * Math.cos(SHAFT.lean),
    z,
  ];
}

/** A point round the passage: a corridor from floor to ceiling, with clear sight down to the light. */
function sectionAt(h: number, i: number): Point {
  const a = (2 * Math.PI * i) / N;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const k = 1 / Math.max(Math.abs(c), Math.abs(s));
  // The boards have bowed. Nothing in here is quite straight any more.
  const bow = 0.03 * Math.sin(3 * a + 1.1 * h) + 0.02 * Math.sin(5 * a - 1.7 * h + 2);
  const x = foot - 0.06 - HEIGHT / 2 + c * k * (HEIGHT / 2 + bow);
  const z = 1.74 + s * k * (0.54 + bow);
  return [x, Math.min(BACK - 0.02, z)];
}

/** Moves an outline away from its middle, a different distance at every point if asked to. */
function grow(ring: readonly Point[], by: (i: number) => number): Point[] {
  const x = ring.reduce((sum, p) => sum + p[0], 0) / ring.length;
  const z = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
  return ring.map((p, i) => {
    const d = Math.hypot(p[0] - x, p[1] - z);
    const k = 1 + by(i) / d;
    return [x + (p[0] - x) * k, Math.min(BACK - 0.004, z + (p[1] - z) * k)];
  });
}

function centreOf(ring: readonly Point[], y: number): Vector {
  const [x, z] = ring.reduce((sum, p) => [sum[0] + p[0], sum[1] + p[1]] as const, [0, 0] as const);
  return [x / ring.length, y, z / ring.length];
}

/** Where a line across an outline enters and leaves it. */
function crossing(ring: readonly Point[], along: 'x' | 'z', at: number) {
  const run = along === 'x' ? 0 : 1;
  const side = 1 - run;
  let low = Infinity;
  let high = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    if (a[side]! < at === b[side]! < at) continue;
    const p = mix(a[run]!, b[run]!, (at - a[side]!) / (b[side]! - a[side]!));
    low = Math.min(low, p);
    high = Math.max(high, p);
  }
  return high > low ? ([low, high] as const) : undefined;
}

/**
 * A corridor that goes the wrong way: down, at a steep slant, floor and ceiling and all. It was cut
 * through every wall it met, and at the end it breaks out through the corner of the office.
 * Returns how many of its indices, the first ones, are for the part too far up to see from there.
 */
export function buildShaft(polygon: Polygon, surface: (name: MaterialName) => Surface, wall: number) {
  // Only one side of a face is drawn: the one that can be seen from `from`, or without it the one
  // from which the points go round to the left.
  let place = lean;
  function sheet(kind: Kind, flat: Vector[], at: Coordinates[], from?: Vector) {
    const points = flat.map(place);
    const coordinates = at.map(([u, v, open]): Coordinates => [u + kind * BAND, v, open]);
    if (!from) return polygon('shaft', points, coordinates);
    const [a, b, c] = flat as [Vector, Vector, Vector];
    const last = flat.at(-1)!;
    const [ax, ay, az] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const [bx, by, bz] = [last[0] - b[0], last[1] - b[1], last[2] - b[2]];
    const facing =
      (ay * bz - az * by) * (from[0] - a[0]) +
      (az * bx - ax * bz) * (from[1] - a[1]) +
      (ax * by - ay * bx) * (from[2] - a[2]);
    if (facing < 0) polygon('shaft', points.toReversed(), coordinates.toReversed());
    else polygon('shaft', points, coordinates);
  }

  /** A length of timber between two points, broken or sawn off at the ends. */
  function timber(
    a: Vector,
    b: Vector,
    across: Vector,
    w: number,
    d: number,
    open: number[],
    seed: number,
    kind: Kind = Kind.timber
  ) {
    const run: Vector = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const length = Math.hypot(...run);
    const e = run.map((v) => v / length) as Vector;
    const up: Vector = [
      e[1] * across[2] - e[2] * across[1],
      e[2] * across[0] - e[0] * across[2],
      e[0] * across[1] - e[1] * across[0],
    ];
    const corner = (end: number, i: number): Vector => {
      const s = i === 0 || i === 3 ? -w / 2 : w / 2;
      const t = i < 2 ? -d / 2 : d / 2;
      const skew = (hash(seed + i + end * 4) - 0.5) * Math.min(0.09, length * 0.3);
      const p = end ? b : a;
      return [0, 1, 2].map((k) => p[k]! + across[k]! * s + up[k]! * t + e[k]! * skew) as Vector;
    };
    const shift = 8 * hash(seed + 9);
    // Every face looks away from the middle of the timber.
    const outward = (points: Vector[]): Vector => {
      const m = [0, 1, 2].map((k) => (a[k]! + b[k]!) / 2);
      return [0, 1, 2].map((k) => points.reduce((sum, p) => sum + p[k]!, 0) / 2 - m[k]!) as Vector;
    };
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const wide = i % 2 ? d : w;
      const side = [corner(0, i), corner(1, i), corner(1, j), corner(0, j)];
      sheet(
        kind,
        side,
        [
          [shift + i * 0.3, 0, open[0]!],
          [shift + i * 0.3, length, open[1]!],
          [shift + i * 0.3 + wide, length, open[1]!],
          [shift + i * 0.3 + wide, 0, open[0]!],
        ],
        outward(side)
      );
    }
    for (const end of [0, 1]) {
      const cut = [0, 1, 2, 3].map((i) => corner(end, i));
      sheet(
        kind,
        cut,
        [
          [-9, 0, open[end]!],
          [-9 + w, 0, open[end]!],
          [-9 + w, d, open[end]!],
          [-9, d, open[end]!],
        ],
        outward(cut)
      );
    }
  }

  /** Timbers across the cavity, cut where the hole goes through them. */
  function framing(
    cut: Cut,
    ring: readonly Point[],
    recess: readonly Point[],
    along: 'x' | 'z',
    down: number,
    w: number,
    d: number,
    spacing: number,
    reach: number,
    seed: number
  ) {
    const [x, , z] = centreOf(ring, 0);
    const side = along === 'x' ? 1 : 0;
    const low = Math.min(...recess.map((p) => p[side]!));
    const high = Math.max(...recess.map((p) => p[side]!));
    const place = (p: number, at: number): Vector => {
      const [px, pz] = along === 'x' ? [p, at] : [at, p];
      return [px, ceiling + cut.h - down + (px - x) * cut.tilt[0] + (pz - z) * cut.tilt[1], pz];
    };
    const across: Vector = along === 'x' ? [0, 0, 1] : [1, 0, 0];
    let n = 0;
    for (let at = low + spacing * hash(seed); at < high; at += spacing) {
      n++;
      const outer = crossing(recess, along, at);
      if (!outer) continue;
      const inner = crossing(ring, along, at);
      const key = seed * 17 + n * 29;
      if (!inner) continue;
      const stub = (k: number) => reach * (hash(key + k) ** 2 - 0.12);
      const a = Math.min(inner[0] + stub(1), (inner[0] + inner[1]) / 2 - 0.1);
      const b = Math.max(inner[1] - stub(2), (inner[0] + inner[1]) / 2 + 0.1);
      timber(place(outer[0] - 0.04, at), place(a, at), across, w, d, [0.16, 1], key);
      timber(place(outer[1] + 0.04, at), place(b, at), across, w, d, [0.16, 1], key + 11);
    }
  }

  /**
   * Paper that came away with the piece behind it and hangs from the edge by the rest, tapering
   * to where it tore through. It leans out by `lean` at first, and curls back on itself at the end.
   */
  function strip(
    a: Vector,
    b: Vector,
    outward: Point,
    length: number,
    lean: number,
    seed: number,
    face: Hung
  ) {
    const steps = 7;
    const width = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const across = [0, 1, 2].map((k) => (b[k]! - a[k]!) / width) as Vector;
    const curl = 0.5 + 0.9 * hash(seed);
    const slant = 0.5 * (hash(seed + 1) - 0.5);
    let left = a;
    let right = b;
    let run = 0;
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const step = length / steps;
      const angle = lean * (1 - t) ** 1.6 + curl * t ** 3;
      const taper = (width / steps) * (0.6 * hash(seed + k) + 2.2 * t ** 6);
      const move = (p: Vector, sign: number): Vector => {
        const l = step * (1 + sign * slant);
        const side = -sign * taper * (0.5 + sign * slant);
        return [
          p[0] + outward[0] * Math.sin(angle) * l + across[0] * side,
          p[1] - Math.cos(angle) * l + across[1] * side,
          p[2] + outward[1] * Math.sin(angle) * l + across[2] * side,
        ];
      };
      const l = move(left, -1);
      const r = move(right, 1);
      const towards = (sign: number): Vector => [
        (left[0] + r[0]) / 2 + sign * outward[0] * Math.cos(angle),
        (left[1] + r[1]) / 2 + sign * Math.sin(angle),
        (left[2] + r[2]) / 2 + sign * outward[1] * Math.cos(angle),
      ];
      face([left, l, r, right], [run, run + step], towards(1), towards(-1));
      left = l;
      right = r;
      run += step;
    }
  }

  /** How high a wall that leans crosses each side of the chute. */
  const crossingAt = (cut: Cut, ring: readonly Point[], down: number) => {
    const [x, , z] = centreOf(ring, 0);
    return ring.map((p) => cut.h - down + (p[0] - x) * cut.tilt[0] + (p[1] - z) * cut.tilt[1]);
  };

  const outline = outlineMouth(wall);
  const angle = (p: Point, [x, , z]: Vector) => Math.atan2(p[1] - z, p[0] - x);
  // The outline of the way out, taken in the same directions as the end of the passage.
  const { rim } = outline;
  const middle = centreOf(rim, 0);
  const end = Array.from({ length: N }, (_, i) => sectionAt(FULL, i));
  const exit = end.map((p): Point => {
    const want = angle(p, centreOf(end, 0));
    const turn = (q: Point) => {
      const d = angle(q, middle) - want;
      return Math.atan2(Math.sin(d), Math.cos(d));
    };
    for (let i = 0; i < rim.length; i++) {
      const [a, b] = [rim[i]!, rim[(i + 1) % rim.length]!];
      const [from, to] = [turn(a), turn(b)];
      if (from * to > 0 || Math.abs(from - to) > Math.PI) continue;
      const t = from === to ? 0 : from / (from - to);
      return [mix(a[0], b[0], t), mix(a[1], b[1], t)];
    }
    throw new Error('The way out does not go all the way round.');
  });
  // The same all the way down to the last wall. From there it narrows to the hole.
  function sideAt(h: number, i: number): Point {
    const p = sectionAt(h, i);
    const t = Math.min(1, Math.max(0, h - TILE) / (FULL - TILE));
    return [mix(exit[i]![0], p[0], t), mix(exit[i]![1], p[1], t)];
  }

  /** The floor, the ceiling and the two walls of the passage, from one cut to the next. */
  function lining(bottom: readonly number[], top: readonly number[]) {
    const rows = Math.max(3, Math.round((top[0]! - bottom[0]!) / (bottom[0]! < 17 ? 0.26 : 0.5)));
    // Start again every so often on the way up, or it would run on into the next band.
    const shift = 24 * Math.floor(bottom[0]! / 24);
    const { vertices, group, tile } = surface('shaft');
    const at = (i: number, k: number): Vector => {
      const n = (i + N) % N;
      const h = mix(bottom[n]!, top[n]!, k / rows);
      const [x, z] = sideAt(h, n);
      return [x, ceiling + h, z];
    };
    const leaned = (i: number, k: number) => lean(at(i, k));
    for (const [side, kind] of [Kind.carpet, Kind.wall, Kind.tiles, Kind.wall].entries()) {
      const first = side * SIDE - SIDE / 2;
      const start = vertices.length / VERTEX_FLOATS;
      for (let k = 0; k <= rows; k++) {
        const [a, b] = [at(first, k), at(first + SIDE, k)];
        for (let j = 0; j <= SIDE; j++) {
          const p = at(first + j, k);
          const [l, r] = [
            leaned(first + Math.max(0, j - 1), k),
            leaned(first + Math.min(SIDE, j + 1), k),
          ];
          const [c, d] = [
            leaned(first + j, Math.max(0, k - 1)),
            leaned(first + j, Math.min(rows, k + 1)),
          ];
          const across = [r[0] - l[0], r[1] - l[1], r[2] - l[2]] as const;
          const up = [d[0] - c[0], d[1] - c[1], d[2] - c[2]] as const;
          const n = [
            across[1] * up[2] - across[2] * up[1],
            across[2] * up[0] - across[0] * up[2],
            across[0] * up[1] - across[1] * up[0],
          ] as const;
          // Less of the light gets into the corners.
          const open = (0.95 - 0.4 * Math.abs((2 * j) / SIDE - 1) ** 5) / Math.hypot(...n);
          // Walls are measured up from the floor, the floor and the ceiling from their middles.
          const from = side === 1 ? a : b;
          const v =
            kind === Kind.wall
              ? Math.hypot(p[0] - from[0], p[2] - from[2])
              : p[2] - (a[2] + b[2]) / 2;
          vertices.push(...lean(p), n[0] * open, n[1] * open, n[2] * open);
          vertices.push((p[1] - shift + kind * BAND) / tile, v / tile);
        }
      }
      for (let k = 0; k < rows; k++)
        for (let j = 0; j < SIDE; j++) {
          const p = start + k * (SIDE + 1) + j;
          const q = p + SIDE + 1;
          group.push(p, p + 1, q + 1, p, q + 1, q);
        }
    }
  }

  /** A band round the passage from one set of heights to another, each with its own outline. */
  function band(
    kind: Kind,
    upper: readonly Point[],
    top: readonly number[],
    lower: readonly Point[],
    bottom: readonly number[],
    open: readonly [top: number, bottom: number],
    from: 'middle' | 'above' | 'below' = 'middle'
  ) {
    let along = 0;
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const point = (ring: readonly Point[], h: readonly number[], k: number): Vector => [
        ring[k]![0],
        ceiling + h[k]!,
        ring[k]![1],
      ];
      const [a, b] = [point(upper, top, i), point(lower, bottom, i)];
      const [c, d] = [point(lower, bottom, j), point(upper, top, j)];
      const next = along + Math.hypot(d[0] - a[0], d[2] - a[2]);
      const [u, v] = [
        Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
        Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2]),
      ];
      const points = [a, b, c, d];
      const at: Coordinates[] = [
        [along, 0, open[0]],
        [along, u, open[1]],
        [next, v, open[1]],
        [next, 0, open[0]],
      ];
      // Taken in this order they look into the passage, or across a ledge one way or the other.
      const see = (away: number): Vector => [a[0], a[1] + away, a[2]];
      if (from === 'middle') sheet(kind, points, at);
      if (from === 'above') sheet(kind, points, at, see(1));
      if (from === 'below') sheet(kind, points, at, see(-1));
      along = next;
    }
  }

  /** What shows of a wall where the passage goes through it. Returns the heights it takes up. */
  function through(cut: Cut, seed: number) {
    const outline = Array.from({ length: N }, (_, i) => sideAt(cut.h, i));
    const top = crossingAt(cut, outline, 0);
    const torn = (heights: readonly number[], sign: number, k: number) =>
      heights.map((h, i) => {
        const patch = hash(seed * 3 + k + Math.floor(i / 3)) ** 2;
        return h + sign * (0.012 + 0.17 * patch * (0.45 + 0.55 * hash(seed + k + i * 7)));
      });
    // The boards stand proud of the sides by as much as was left of them. Never by less than
    // nothing: a ledge that changed sides would have a hole in it.
    const broken = (k: number, most = 0.075) =>
      grow(
        outline,
        (i) => -0.006 - most * hash(seed * 5 + k + Math.floor(i / 2)) * hash(seed + k + i)
      );
    const down = (by: number) => top.map((h) => h - by);
    const first = broken(1);
    const whole = cut.build === 'solid' || cut.build === 'board';
    const thick = whole ? cut.depth : cut.depth + 2 * BOARD;
    const above = torn(top, 1, 11);
    const below = torn(down(thick), -1, 23);
    // In the dark further up, the pale torn edges are nearly all there is to see.
    const pale = cut.h < 17 ? 1 : 2.2;
    const at = (heights: readonly number[]) => heights.map((h, i) => sideAt(h, i));

    band(
      Kind.fibre,
      at(above),
      above,
      grow(outline, () => -0.002),
      top,
      [1, pale]
    );
    band(Kind.board, outline, top, first, top, [pale, pale], 'above');
    if (whole) {
      const kind = cut.build === 'solid' ? Kind.concrete : Kind.plaster;
      const layers = cut.h < 17 ? 4 : 1;
      let upper = first;
      for (let k = 0; k < layers; k++) {
        const lower = broken(20 + k * 91, 0.11);
        band(
          kind,
          upper,
          down((k * cut.depth) / layers),
          lower,
          down(((k + 1) * cut.depth) / layers),
          [pale, pale]
        );
        upper = lower;
      }
      band(kind, upper, down(thick), outline, down(thick), [0.8, 0.8], 'below');
    } else {
      const [inside, floor] = [down(BOARD), down(BOARD + cut.depth)];
      const under = broken(3);
      const second = broken(4);
      const recess = grow(outline, (i) => 0.13 + 0.07 * hash(seed + Math.floor(i / 3) * 3));
      band(Kind.plaster, first, top, under, inside, [1, 1]);
      band(Kind.board, under, inside, recess, inside, [0.8, 0.3], 'below');
      band(Kind.wool, recess, inside, recess, floor, [0.4, 0.4]);
      band(Kind.board, recess, floor, second, floor, [0.3, 0.8], 'above');
      band(Kind.plaster, second, floor, broken(5), down(thick), [1, 1]);
      band(Kind.board, broken(5), down(thick), outline, down(thick), [0.9, 0.9], 'below');
      framing(
        cut,
        outline,
        recess,
        cut.along,
        BOARD + cut.depth / 2,
        STUD,
        cut.depth,
        SPACING,
        0.1,
        seed
      );
      if (cut.build === 'lath')
        framing(
          cut,
          outline,
          recess,
          cut.along === 'x' ? 'z' : 'x',
          BOARD + 0.008,
          0.043,
          0.01,
          0.061,
          0.13,
          seed + 5
        );
    }
    band(
      Kind.fibre,
      grow(outline, () => -0.002),
      down(thick),
      at(below),
      below,
      [1, 1]
    );

    // A strip or two of the paper hangs down off the edge.
    const [mx, , mz] = centreOf(outline, 0);
    for (let k = 0; k < 2; k++) {
      const i = Math.floor(hash(seed * 9 + k) * N);
      const j = (i + 1 + Math.floor(hash(seed + k * 3) * 2)) % N;
      const [p, q] = [outline[i]!, outline[j]!];
      const [dx, dz] = [mx - (p[0] + q[0]) / 2, mz - (p[1] + q[1]) / 2];
      const d = Math.hypot(dx, dz);
      const hang = (o: Point, h: number): Vector => [
        o[0] + (dx / d) * 0.04,
        ceiling + h,
        o[1] + (dz / d) * 0.04,
      ];
      strip(
        hang(p, top[i]!),
        hang(q, top[j]!),
        [dx / d, dz / d],
        0.14 + 0.22 * hash(seed * 2 + k),
        0.7,
        seed + k,
        (points, [from, to], front, back) => {
          const at: Coordinates[] = [
            [p[0], from, 0.9],
            [p[0], to, 1],
            [q[0], to, 1],
            [q[0], from, 0.9],
          ];
          sheet(Kind.paper, points, at, front);
          sheet(Kind.fibre, points, at, back);
        }
      );
    }
    return { above, below };
  }

  // From the top down, so that on the way past each length hides the ones still to come
  // before anything is spent on them.
  let from = Array.from({ length: N }, () => TOP);
  let far = 0;
  const lid = Array.from({ length: N }, (_, i) => sideAt(TOP, i));
  const [x, , z] = centreOf(lid, 0);
  band(
    Kind.board,
    lid,
    from,
    lid.map((): Point => [x, z]),
    from,
    [0.2, 0.2],
    'below'
  );
  for (let n = CUTS.length - 1; n >= 0; n--) {
    const { above, below } = through(CUTS[n]!, 11 + n * 7);
    lining(above, from);
    from = below;
    if (n === NEAR) far = surface('shaft').group.length;
  }
  lining(
    Array.from({ length: N }, () => TILE),
    from
  );

  // The hole itself is square to the room.
  place = (p) => p;
  buildMouth({ polygon, sheet, timber, strip }, wall, outline);
  return far;
}

type Tools = {
  polygon: Polygon;
  sheet: (kind: Kind, points: Vector[], at: Coordinates[], from: Vector) => void;
  timber: (
    a: Vector,
    b: Vector,
    across: Vector,
    w: number,
    d: number,
    open: number[],
    seed: number
  ) => void;
  strip: (
    a: Vector,
    b: Vector,
    outward: Point,
    length: number,
    lean: number,
    seed: number,
    face: Hung
  ) => void;
};

// The hole in the corner of the office, laid out flat. The first number runs across it, the
// second from the crease: down the wall below zero, out along the ceiling above it.
const MOUTH: readonly Point[] = [
  [0.74, 0],
  [0.77, 0.24],
  [0.67, 0.47],
  [0.61, 0.6],
  [0.6, 0.86],
  [0.38, 0.97],
  [0.13, 0.9],
  [-0.2, 1.0],
  [-0.49, 0.92],
  [-0.6, 0.63],
  [-0.74, 0.4],
  [-0.69, 0],
  [-0.77, -0.24],
  [-0.62, -0.46],
  [-0.66, -0.71],
  [-0.38, -0.8],
  [-0.24, -0.96],
  [0.04, -0.87],
  [0.21, -1.03],
  [0.47, -0.95],
  [0.57, -0.7],
  [0.73, -0.5],
  [0.66, -0.22],
];

const scale = ([u, v]: Point, by: number): Point => {
  const k = 1 + by / Math.hypot(u, v);
  return [u * k, v * k];
};

/** The edge of the hole on the side of the room and on the inside, and what it leaves for the passage. */
function outlineMouth(wall: number) {
  // Break the long edges up. The two points on the crease stay where they are.
  const lip: Point[] = [];
  const steps = 5;
  for (const [i, a] of MOUTH.entries()) {
    const b = MOUTH[(i + 1) % MOUTH.length]!;
    for (let k = 0; k < steps; k++) {
      const t = k / steps;
      const n = i * steps + k;
      const jag = k ? 0.036 * (hash(n) - 0.5) + (hash(n + 7) > 0.8 ? 0.02 : 0) : 0;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      lip.push([
        mix(a[0], b[0], t) + (jag * (b[1] - a[1])) / d,
        mix(a[1], b[1], t) - (jag * (b[0] - a[0])) / d,
      ]);
    }
  }

  const inner = lip.map((p, i) => scale(p, 0.014 * (hash(i + 90) - 0.3)));
  const rim = inner
    .filter((_, i) => lip[i]![1] >= 0)
    .map(([u, v]): Point => [center + u, wall - Math.max(v, 0)]);
  // Close it along the wall, where the hole goes on down.
  const [last, first] = [rim.at(-1)!, rim[0]!];
  for (let i = 0; i <= 12; i++) rim.push([mix(last[0], first[0], i / 12), BACK]);
  return { lip, inner, rim };
}

/** The way out: broken through the ceiling tiles and one side of the wall under them. */
function buildMouth(
  { polygon, sheet, timber, strip }: Tools,
  wall: number,
  { lip, inner, rim }: ReturnType<typeof outlineMouth>
) {
  const count = lip.length;
  const fold = ([u, v]: Point, out = 0): Vector => [
    center + u,
    ceiling + Math.min(0, v) + (v >= 0 ? out : 0),
    wall - Math.max(v, 0) + (v <= 0 ? out : 0),
  ];

  // The rest of the wall and of the ceiling, out to the straight cut the level leaves for this.
  const down = ceiling - CUT.base;
  const deep = wall - center;
  const outside = lip.map(([u, v]): Point => {
    const k = Math.min(CUT.width / Math.abs(u), (v < 0 ? down : deep) / Math.max(1e-6, Math.abs(v)));
    return [u * k, v * k];
  });
  for (const [u, v] of [
    [-1, 1],
    [1, 1],
    [-1, -1],
    [1, -1],
  ] as const) {
    const corner: Point = [u * CUT.width, v > 0 ? deep : -down];
    const angle = Math.atan2(corner[1], corner[0]);
    let best = 0;
    for (let i = 1; i < count; i++)
      if (
        Math.abs(Math.atan2(lip[i]![1], lip[i]![0]) - angle) <
        Math.abs(Math.atan2(lip[best]![1], lip[best]![0]) - angle)
      )
        best = i;
    outside[best] = corner;
  }
  // Where the print pulled away, the face of the board shows. The tiles have no paper to lose.
  const tear = lip.map((p, i) =>
    p[1] < 0
      ? scale(p, 0.006 + 0.085 * hash(3 + Math.floor(i / 2)) * hash(i + 40) * Math.min(1, -8 * p[1]))
      : p
  );
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const onWall = lip[i]![1] + lip[j]![1] < 0;
    polygon(onWall ? 'wallpaper' : 'ceiling', [
      fold(outside[i]!),
      fold(tear[i]!),
      fold(tear[j]!),
      fold(outside[j]!),
    ]);
    if (onWall) polygon('paper', [fold(tear[i]!), fold(lip[i]!), fold(lip[j]!), fold(tear[j]!)]);
  }

  // The thickness of the board and the tiles.
  let along = 0;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    const onWall = lip[i]![1] + lip[j]![1] < 0;
    const thick = onWall ? BOARD : TILE;
    const [a, b, c, d] = [
      fold(lip[i]!),
      fold(inner[i]!, thick),
      fold(inner[j]!, thick),
      fold(lip[j]!),
    ];
    const next = along + Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    sheet(
      Kind.plaster,
      [a, b, c, d],
      [
        [along, 0, 1],
        [along, thick, 1],
        [next, thick, 1],
        [next, 0, 1],
      ],
      onWall ? [center, ceiling - 0.4, wall + thick / 2] : [center, ceiling + thick / 2, wall - 0.45]
    );
    along = next;
  }

  // Inside the wall: the back of the far board, insulation, and studs sawn off around the hole.
  const far = wall + 0.135;
  const near = wall + BOARD;
  const high = ceiling + 0.8;
  const [x0, x1] = [center - CUT.width, center + CUT.width];
  const plane = (kind: Kind, points: Vector[], open: number[]) =>
    sheet(
      kind,
      points,
      points.map((p, i): Coordinates => [p[0] - center, p[1], open[i]!]),
      [center, ceiling, center]
    );
  plane(
    Kind.board,
    [
      [x0, CUT.base, far],
      [x1, CUT.base, far],
      [x1, high, far],
      [x0, high, far],
    ],
    [0.7, 0.7, 0.35, 0.35]
  );
  const middle = (near + far) / 2;
  // The batts were pulled out of the middle. What is left of them bulges around the edge.
  const wool = lip.map((p, i) => scale(p, 0.05 + 0.1 * hash(Math.floor(i / 3) + 60)));
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    if (lip[i]![1] + lip[j]![1] >= 0) continue;
    const at = (p: Point, z: number): Vector => [center + p[0], ceiling + p[1], z];
    const points = [
      at(wool[i]!, near),
      at(scale(wool[i]!, -0.05), (near + far) / 2),
      at(scale(wool[j]!, -0.05), (near + far) / 2),
      at(wool[j]!, near),
    ];
    const rest = [
      points[1]!,
      at(scale(wool[i]!, 0.03), far),
      at(scale(wool[j]!, 0.03), far),
      points[2]!,
    ];
    const u = i * 0.05;
    for (const [k, quad] of [points, rest].entries())
      sheet(
        Kind.wool,
        quad,
        [
          [u, k * 0.07, 0.75],
          [u, k * 0.07 + 0.07, 0.75],
          [u + 0.05, k * 0.07 + 0.07, 0.75],
          [u + 0.05, k * 0.07, 0.75],
        ],
        [center, ceiling - 0.4, middle]
      );
  }
  const depth = far - near;
  for (const [n, u] of [-0.63, -0.21, 0.2, 0.61].entries()) {
    const x = center + u;
    const bottom = [2.02, 1.93, 1.79, 2.13][n]!;
    const top = [2.62, 2.86, 2.95, 2.5][n]!;
    timber([x, CUT.base, middle], [x, bottom, middle], [1, 0, 0], STUD, depth, [0.4, 1], 200 + n);
    timber([x, high, middle], [x, top, middle], [1, 0, 0], STUD, depth, [0.3, 1], 210 + n);
  }

  // The wall goes on up behind the passage. Close it off over what can be seen of it.
  const [left, right] = [rim.at(-13)![0], rim.at(-1)![0]];
  const over = ceiling + TILE;
  const shut = (kind: Kind, points: Vector[], from: Vector) =>
    sheet(
      kind,
      points,
      points.map((p): Coordinates => [p[0] - center, p[1] + p[2], 0.4]),
      from
    );
  shut(
    Kind.plaster,
    [
      [left, over, BACK],
      [right, over, BACK],
      [right, over, near],
      [left, over, near],
    ],
    [center, ceiling - 1, wall]
  );
  shut(
    Kind.board,
    [
      [x0, over, near],
      [x1, over, near],
      [x1, high, near],
      [x0, high, near],
    ],
    [center, ceiling, far]
  );
  shut(
    Kind.board,
    [
      [x0, high, near],
      [x1, high, near],
      [x1, high, far],
      [x0, high, far],
    ],
    [center, ceiling, middle]
  );

  // The office's own paper peeled down off the wall below the hole, so its backing shows.
  for (const [i, span, long] of [
    [61, 4, 0.13],
    [70, 6, 0.36],
    [79, 3, 0.15],
    [86, 7, 0.27],
    [97, 5, 0.19],
  ] as const) {
    const [a, b] = [tear[i]!, tear[i + span]!].map((p): Vector => {
      const [x, y, z] = fold(p);
      return [x, y, z - 0.003];
    }) as [Vector, Vector];
    strip(a, b, [0, -1], long, 0.3, 500 + i, (points) => {
      polygon('paper', points);
      polygon('wallpaper', points.toReversed());
    });
  }
}
