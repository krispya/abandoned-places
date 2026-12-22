import { channelSolids, CHANNEL, LANDING, slab } from '../../level/breach.ts';
import type { MaterialName, Vector } from '../../level/catalog.ts';
import { rand } from '../../level/layout.ts';

type Face = (name: MaterialName, vertices: Vector[]) => void;

/** Tear through the layer of flooring, the aggregate below, then the reinforcement. */
function tear(face: Face) {
  let seed = 0;
  const random = () => rand({ seed: 91 }, seed++, 0, 38);
  const { rim, outside } = slab;
  const lip: Vector[] = rim.map(([x, , z]) => {
    const r = 1.03 + random() ** 2 * 0.24;
    return [x * r, 0, z * r];
  });
  const bottom: Vector[] = rim.map(([x, , z]) => [
    x * (0.94 + random() * 0.14),
    -0.29 - random() * 0.25,
    z * (0.94 + random() * 0.15),
  ]);
  const collar: Vector[] = rim.map(([x, , z]) => [x * 1.31, -0.45, z * 1.31]);
  const soffit: Vector[] = outside.map(([x, , z]) => [x * 10, -0.45, z * 10]);
  function rod(a: Vector, b: Vector) {
    const angle = Math.atan2(b[2] - a[2], b[0] - a[0]);
    function at([x, y, z]: Vector, i: number): Vector {
      const u = 0.014 * Math.cos((i * Math.PI) / 3);
      return [
        x - u * Math.sin(angle),
        y + 0.014 * Math.sin((i * Math.PI) / 3),
        z + u * Math.cos(angle),
      ];
    }
    for (let i = 0; i < 6; i++) face('rebar', [at(a, i), at(b, i), at(b, i + 1), at(a, i + 1)]);
  }
  for (let i = 0; i < rim.length; i++) {
    const j = (i + 1) % rim.length;
    face('plainBone', [lip[i]!, lip[j]!, outside[j]!, outside[i]!]);
    face('fracture', [rim[i]!, rim[j]!, lip[j]!, lip[i]!]);
    face('fracture', [bottom[i]!, bottom[j]!, rim[j]!, rim[i]!]);
    face('fracture', [bottom[j]!, bottom[i]!, collar[i]!, collar[j]!]);
    face('masonry', [collar[j]!, collar[i]!, soffit[i]!, soffit[j]!]);
    if (i % 9 === 0 || i % 13 === 0) {
      // Pieces of the thin finish peel up from the broken aggregate.
      const [a, , b] = lip[i]!;
      const [u, , v] = lip[(i + 2) % lip.length]!;
      const flake: Vector[] = [
        [a, 0.003, b],
        [u, 0.003, v],
        [u * 0.89, 0.08 + 0.09 * random(), v * 0.91],
        [a * 0.86, 0.15 + 0.04 * random(), b * 0.9],
      ];
      face('plainBone', flake);
      face('fracture', flake.reverse());
    }
    const [x, , z] = rim[i]!;
    if (i % 5 === 1) {
      // Bars snap off at unequal lengths, some still bent from the pull.
      const y = -0.1 - 0.15 * random();
      const u = Math.abs(x) > Math.abs(z) ? Math.sign(x) : 0;
      const v = u ? 0 : Math.sign(z);
      const len = 0.12 + 0.29 * random();
      const elbow: Vector = [x - u * len, y, z - v * len];
      rod([x + 0.2 * u, y, z + 0.2 * v], elbow);
      rod(elbow, [elbow[0] - 0.13 * u + 0.09 * v, y - 0.44 * random(), elbow[2] - 0.13 * v]);
    }
    const [a, h, b] = lip[i]!;
    if (i % 4 === 0) {
      let from: Vector = [a, h + 0.006, b];
      let width = 0.016 + random() * 0.024;
      const reach = random() * 0.9 + 0.23;
      for (let k = 1; k <= 6; k++) {
        const r = (k * reach) / 6;
        const to: Vector = [
          a * (1 + r * 0.55) + 0.15 * (random() - 0.5),
          h * (1 - r * 0.32) + 0.006,
          b * (1 + r * 0.55) + 0.18 * (random() - 0.5),
        ];
        const offset = ([px, y, pz]: Vector, w: number): Vector => [px - b * w, y, pz + a * w];
        face('rebar', [from, offset(from, width), offset(to, width * 0.72), to]);
        from = to;
        width *= 0.72;
      }
    }
    // Flakes and larger overturned splinters thrown out across the intact surface.
    for (let n = 0; n < 4; n++) {
      const r = random() ** 2 * 0.48;
      const size = 0.014 + random() ** 3 * 0.14 * (1 - 1.35 * r);
      const px = a * (1 + r) + 0.14 * (random() - 0.5),
        pz = b * (1 + r) + 0.14 * (random() - 0.5);
      const y = -0.004;
      const tip: Vector = [px, y + size * (0.6 + random()), pz];
      const base: Vector[] = [
        [px - size, y, pz - size * 0.64],
        [px + size * 1.6, y, pz],
        [px + size * 0.25, y, pz + size],
      ];
      for (let k = 0; k < 3; k++) face('fracture', [base[k]!, tip, base[(k + 1) % 3]!]);
    }
  }
}

/** The breach and everything seen through it belong to the same streamed mesh. */
export function aqueducts(cx: number, cz: number, emit: Face) {
  const face: Face = (name, points) =>
    emit(
      name,
      points.map(([x, y, z]) => [cx + x, y, cz + z])
    );
  tear(face);
  function box(x: number, z: number, top: number, w: number, d: number, h: number) {
    const left = x - w / 2,
      right = x + w / 2,
      back = z - d / 2,
      front = z + d / 2,
      bottom = top - h;
    const corners = (y: number): Vector[] => [
      [left, y, back],
      [left, y, front],
      [right, y, front],
      [right, y, back],
    ];
    const high = corners(top),
      low = corners(bottom);
    face('masonry', high);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      face('masonry', [high[i]!, low[i]!, low[j]!, high[j]!]);
    }
    face('masonry', low.reverse());
  }
  channelSolids((x, z, y, w, d, h) => {
    box(x, z, y, w, d, h);
    if (y > LANDING) box(x, z, y + 0.055, w + 0.07, d + 0.07, 0.15);
  });
  function water(x: number, z: number, y: number, w: number, d: number) {
    face('current', [
      [x - w, y, z - d],
      [x - w, y, z + d],
      [x + w, y, z + d],
      [x + w, y, z - d],
    ]);
  }
  water(0, 0, LANDING - 0.23, 34, 34);
  water(0, 0, LANDING + 0.014, 5.28, 4.48);
  water(0, 10.1, LANDING + 0.014, 1.26, 5.63);
  // A towpath just breaking the surface, interrupted where the current crosses it.
  for (let i = 0; i < 21; i++) {
    if (i === 4 || i === 12) continue;
    const z = i * 0.92 - 3.9;
    box(0.09 * Math.sin(i * 1.72), z, LANDING + 0.035 + 0.012 * Math.cos(5 * i), 1.48, 0.89, 0.06);
  }
  function spill(x: number, z: number, top: number, w: number) {
    const sheet: Vector[] = [
      [x - w, top, z],
      [x + w, top, z],
      [x + w * 1.18, LANDING - 0.24, z - 0.33],
      [x - w * 1.18, LANDING - 0.24, z - 0.33],
    ];
    face('cascade', sheet);
    face('cascade', sheet.reverse());
  }
  // Raised water channels on round arches. Each wedge has a projecting stone lip.
  const spring = LANDING + 1.48;
  const deck = -2.65;
  for (const z of [-18, -11.9, -5.8, 5.8, 11.9, 18, 24.1]) {
    box(0, z, deck, 44, 1.64, 0.39);
    water(0, z, deck + 0.12, 22, 0.68);
    for (const side of [-1, 1]) box(0, z + side * 0.72, deck + 0.32, 44, 0.24, 0.54);
    for (let bay = -4; bay <= 4; bay++) {
      const x = bay * 4.8;
      const pier = x + 2.4;
      box(pier, z, deck - 0.38, 1.16, 1.42, deck - spring + 2.5);
      box(pier, z, spring + 0.05, 1.36, 1.72, 0.22);
      box(pier, z, LANDING + 0.21, 1.52, 1.84, 0.78);
      for (let i = 0; i < 15; i++) {
        const a = (i * Math.PI) / 15,
          b = ((i + 1) * Math.PI) / 15;
        const p = (angle: number, r: number, d: number): Vector => [
          x + r * Math.cos(angle),
          spring + r * Math.sin(angle),
          z + d,
        ];
        const r = 1.82;
        face('masonry', [p(a, r, -0.81), p(a, r, 0.81), p(b, r, 0.81), p(b, r, -0.81)]);
        for (const side of [-1, 1]) {
          const d = side * 0.71;
          const cap = (angle: number): Vector => [x + r * Math.cos(angle), deck - 0.38, z + d];
          const fill = [p(a, r, d), cap(a), cap(b), p(b, r, d)];
          const edge = side * (0.79 + 0.018 * Math.cos(i * 4.71));
          const lip = [
            p(a + 0.003, r, edge),
            p(a + 0.003, 2.2, edge),
            p(b - 0.003, 2.2, edge),
            p(b - 0.003, r, edge),
          ];
          face('masonry', side > 0 ? fill : fill.reverse());
          face('keystone', side > 0 ? lip : lip.reverse());
        }
      }
      if ((bay + Math.round(z / 6)) % 3 === 1) spill(x + 1.51, z - 0.85, deck + 0.28, 0.23);
    }
  }
  for (const side of [-1, 1]) {
    box(22 * side, 0, 0, 1, 56, 9);
    box(0, 26 * side, 0, 44, 1, 9);
  }
  // Follow the shallow channel through a final curtain of water.
  box(0, CHANNEL.exit + 0.5, -2.12, 3.8, 1.4, 2.2);
  spill(0, CHANNEL.exit + 0.2, -4.31, 1.45);
}
