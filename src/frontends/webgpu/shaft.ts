import { SHAFT } from '../../arrival/config.ts';
import type { MaterialName, Vector } from '../../level/catalog.ts';

type Polygon = (surface: MaterialName, points: Vector[], acrossPaper?: number[]) => void;
const N = 32;
const COUNT = N * 4;
export const CUT = { width: 1.06, base: 1.46 };
const { center, ceiling, bank } = SHAFT;

// Walk a square counterclockwise. Both side runs have a vertex exactly on the fold.
function perimeter(i: number) {
  const t = (2 * (i % N)) / N - 1;
  if (i < N) return [t, -1] as const;
  if (i < 2 * N) return [1, t] as const;
  if (i < 3 * N) return [-t, 1] as const;
  return [-1, -t] as const;
}

function rough(i: number) {
  return Math.sin(i * 12.31 + Math.sin(i * 1.67) * 19);
}

/** Lay the torn edge out flat, then fold it over the wall/ceiling crease. */
export function buildShaft(polygon: Polygon, wall: number) {
  const outside: Vector[] = [],
    lip: Vector[] = [],
    lining: Vector[] = [];
  const fold = (u: number, v: number): Vector => [
    center + u,
    ceiling + Math.min(0, v),
    wall - Math.max(v, 0),
  ];
  for (let i = 0; i < COUNT; i++) {
    const [u, v] = perimeter(i);
    outside.push(fold(CUT.width * u, v * (v < 0 ? ceiling - CUT.base : wall - center)));
    const radius =
      1 -
      0.17 * (u * v) ** 2 +
      0.035 * rough(i) +
      0.08 * Math.sin(i * 0.31) +
      0.035 * Math.sin(i * 0.77);
    const x = u * radius * 0.81 + 0.105 * v + 0.015 * rough(i + 17);
    const climb = v * radius * (v < 0 ? 0.86 - 0.21 * u : 0.87 + 0.066 * u);
    const edge = fold(x, climb);
    lip.push(edge);
    lining.push([
      edge[0] + 0.013 * rough(i + 13),
      edge[1] + 0.036 + 0.013 * rough(i),
      edge[2] + 0.034 + 0.015 * rough(i + 3),
    ]);
  }
  for (let i = 0; i < COUNT; i++) {
    const j = (i + 1) % COUNT;
    polygon(i >= 1.5 * N && i < 3.5 * N ? 'ceiling' : 'wallpaper', [
      outside[i]!,
      lip[i]!,
      lip[j]!,
      outside[j]!,
    ]);
    // The negative half of the paper UVs is its exposed fibre backing.
    polygon('shaft', [lip[i]!, lining[i]!, lining[j]!, lip[j]!], [-1, -1.1, -1.1, -1]);
  }

  // Narrow remnants curl away from the wall, exposing the reverse side.
  for (const [i, span, length] of [
    [3, 2, 0.2],
    [10, 3, 0.37],
    [15, 1, 0.12],
    [22, 2, 0.18],
    [41, 3, 0.22],
    [54, 3, 0.26],
    [62, 1, 0.08],
    [90, 3, 0.12],
    [99, 2, 0.29],
    [116, 2, 0.18],
  ] as const) {
    const start = lip[i]!,
      end = lip[i + span]!;
    let a = start,
      b = end;
    for (let step = 1; step <= 5; step++) {
      const t = step / 5;
      const flap = (p: Vector, side: number): Vector => [
        p[0] + 0.036 * rough(i) * t + side * 0.008 * rough(i + step),
        p[1] - length * t * (0.83 + side * 0.08),
        p[2] - length * (t * 0.45 + 0.13 * Math.sin(t * 5)) - 0.01 * side * t,
      ];
      const l = flap(start, -1),
        r = flap(end, 1);
      polygon('wallpaper', [a, b, r, l], [-a[0], -b[0], -r[0], -l[0]]);
      polygon('shaft', [a, l, r, b], [-1, -1.01, -1.02, -1.01]);
      a = l;
      b = r;
    }
  }

  // Each horizontal section belongs to the same continuous strip of paper.
  // At the bank the right wall slants sharply in under the falling player.
  let previous = lining;
  function section(y: number, x: number, z: number, w: number, d: number) {
    const ring: Vector[] = [];
    for (let i = 0; i < COUNT; i++) {
      const [u, v] = perimeter(i);
      const bulge = 1 - 0.105 * (u * v) ** 2 + 0.016 * Math.sin(0.42 * i + y) + 0.008 * rough(i);
      ring.push([x + w * u * bulge, y, z - d * v * bulge]);
    }
    for (let i = 0; i < COUNT; i++) {
      const j = (i + 1) % COUNT;
      const a = (6.48 * i) / COUNT,
        b = (6.48 * (i + 1)) / COUNT;
      polygon('shaft', [previous[i]!, ring[i]!, ring[j]!, previous[j]!], [a, a, b, b]);
    }
    previous = ring;
  }
  section(ceiling + 0.24, 1.27, 1.765, 0.8, 0.54);
  section(ceiling + 0.72, 1.38, 1.67, 0.86, 0.62);
  section(bank.y + 0.35, 1.95, 1.44, 0.84, 0.84);
  for (let i = 0; i <= 16; i++) {
    const h = 1.1 + i * 1.34;
    section(
      bank.y + h,
      1.91 - 0.077 * h + 0.12 * Math.sin(h * 0.81),
      1.35 - 0.019 * h + 0.055 * Math.cos(h),
      1.05 + 0.11 * Math.cos(1.37 * h),
      0.87 + 0.08 * Math.sin(h)
    );
  }
  // Looking straight up from under the tear must never reveal sky.
  const top: Vector = [center, previous[0]![1], 1];
  for (let i = 0; i < COUNT; i++)
    polygon('shaft', [top, previous[(i + 1) % COUNT]!, previous[i]!], [0, 1, 0]);
}
