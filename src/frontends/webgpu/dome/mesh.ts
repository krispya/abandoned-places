import { mat4 } from 'math';
import {
  APSE_RADIUS,
  CEILING,
  CHEEK_HEIGHT,
  CHEEK_REACH,
  COLUMN_RADIUS,
  COLUMNS,
  DADO,
  DAIS_EDGE,
  DAIS_HEIGHT,
  ENTABLATURE,
  FRONT_HALF_WIDTH,
  FRONT_TOP,
  NAVE_COLUMNS,
  NAVE_HALF_WIDTH,
  NAVE_LENGTH,
  PILASTER_RADIUS,
  PILASTERS,
  PLINTH_HEIGHT,
  PLINTH_RADIUS,
  SPRING,
  STEP_COUNT,
  STEP_DEPTH,
  STEP_HALF_WIDTH,
  TERRACE,
} from '../../../dome/plan.ts';
import { arc, createMeshBuilder, type MeshBuilder, type Profile } from './geometry.ts';
import { addLantern } from './lantern.ts';

/** What each face of the hall is made of. The scene shader knows them by the same numbers. */
export const Material = {
  marble: 0,
  verde: 1,
  onyx: 2,
  floor: 3,
  /** The cut stone of the wall the apse opens through. */
  ashlar: 4,
  dome: 5,
  gilt: 6,
  porphyry: 7,
  bronze: 8,
  glass: 9,
  dais: 10,
  /** The walls and the ceiling of the nave. */
  wall: 11,
  ceiling: 12,
  brass: 13,
} as const;

/** Added to the material of a face of the nave, to say that it is one. The scene shader takes it off again. */
export const FADING = 32;

const R = APSE_RADIUS;
const W = NAVE_HALF_WIDTH;
const F = FRONT_HALF_WIDTH;
const S = STEP_HALF_WIDTH;
const PI = Math.PI;
/** How far the entablature stands out from the wall, to sit over the columns. */
const SHELF = COLUMN_RADIUS + 0.03;

/**
 * The entablature in section, as distance out from the wall and height above the columns:
 * a plain band in two steps, a dark frieze, then a cornice that leans out over both.
 */
const BAND: Profile = [
  [0, 0],
  [SHELF, 0],
  [SHELF, 0.15],
  [SHELF + 0.03, 0.15],
  [SHELF + 0.03, 0.33],
];
const FRIEZE: Profile = [
  [SHELF + 0.03, 0.33],
  [SHELF - 0.01, 0.33],
  [SHELF - 0.01, 0.57],
];
// Seen from below, so it needs its underside, or the sky shows through above the frieze.
const BEAD: Profile = [
  [SHELF - 0.01, 0.57],
  [SHELF + 0.04, 0.57],
  [SHELF + 0.04, 0.62],
];
const CORNICE: Profile = [
  [SHELF + 0.04, 0.62],
  ...arc(SHELF + 0.04, 0.74, 0.12, -PI / 2, 0, 5),
  [SHELF + 0.21, 0.74],
  [SHELF + 0.21, 0.83],
  [SHELF + 0.27, 0.9],
  [0, 0.9],
];
const ENTABLATURE_PARTS: [Profile, number][] = [
  [BAND, Material.marble],
  [FRIEZE, Material.porphyry],
  [BEAD, Material.gilt],
  [CORNICE, Material.marble],
];
/** The cornice along the top of the front wall, as distance out from it and height above it. */
const CROWN: Profile = [
  [0, 0],
  [0.06, 0],
  [0.06, 0.13],
  ...arc(0.06, 0.31, 0.18, -PI / 2, 0, 6),
  [0.3, 0.31],
  [0.3, 0.43],
  [0.37, 0.52],
  [0, 0.52],
];

/**
 * A column from `base` to the underside of the entablature: a moulded foot, a fluted shaft
 * that narrows, and a gilt bell. `mark` is added to its materials.
 */
function addColumn(mesh: MeshBuilder, x: number, z: number, base: number, radius: number, mark = 0) {
  const centre: [number, number, number] = [x, base, z];
  const height = ENTABLATURE - base;
  const k = radius / COLUMN_RADIUS;
  const block = 0.12 * k;
  const foot = block + 0.3 * k;
  const neck = height - 0.62 * k;
  const slab = height - 0.11 * k;
  const top = radius * 0.86;

  mesh.setMaterial(Material.marble + mark);
  mesh.box(
    [x - radius * 1.5, base, z - radius * 1.5],
    [x + radius * 1.5, base + block, z + radius * 1.5]
  );
  mesh.lathe(
    [
      ...arc(radius * 1.2, block + 0.075 * k, 0.075 * k, -PI / 2, PI / 2, 8),
      [radius * 1.13, block + 0.15 * k],
      ...arc(radius * 1.13, block + 0.2 * k, 0.05 * k, PI * 1.5, PI * 0.5, 6),
      ...arc(radius * 1.08, block + 0.275 * k, 0.025 * k, -PI / 2, PI / 2, 5),
      [radius, foot],
    ],
    { centre, segments: 40 }
  );

  // Twenty flutes with a flat between each, dying away at the foot and the neck.
  const flutes = 20;
  const shaft: [number, number][] = [];
  const rows = 14;
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    // The shaft swells a little a third of the way up before it narrows.
    shaft.push([
      radius + (top - radius) * t ** 1.7 + 0.012 * k * Math.sin(PI * t),
      foot + (neck - foot) * t,
    ]);
  }
  mesh.lathe(shaft, {
    centre,
    segments: flutes * 8,
    radial: (angle, y, r) => {
      const u = (((angle * flutes) / (2 * PI)) % 1) * 2 - 1;
      const groove = Math.sqrt(Math.max(0, 1 - (u / 0.8) ** 2));
      const ends = Math.min(1, (y - foot) / 0.12, (neck - y) / 0.12);
      return r * (1 - 0.06 * groove * Math.max(0, ends));
    },
  });

  // The bell opens out under the slab in two rows of leaves.
  mesh.setMaterial(Material.gilt + mark);
  const bell: [number, number][] = [...arc(top, neck + 0.03 * k, 0.03 * k, -PI / 2, PI / 2, 5)];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    bell.push([top * (1 + 0.5 * t ** 2.4), neck + 0.06 * k + (slab - neck - 0.06 * k) * t]);
  }
  mesh.lathe(bell, {
    centre,
    segments: 96,
    radial: (angle, y, r) => {
      const t = Math.min(Math.max((y - neck - 0.06 * k) / (slab - neck - 0.06 * k), 0), 1);
      const lower = Math.abs(Math.cos(angle * 4)) ** 1.5 * Math.sin(PI * Math.min(1, t / 0.55)) ** 2;
      const upper =
        Math.abs(Math.sin(angle * 4)) ** 1.5 *
        Math.sin(PI * Math.min(Math.max((t - 0.4) / 0.6, 0), 1)) ** 2;
      return r * (1 + 0.1 * lower * (t < 0.55 ? 1 : 0) + 0.13 * upper);
    },
  });
  mesh.setMaterial(Material.marble + mark);
  mesh.box(
    [x - radius * 1.45, base + slab, z - radius * 1.45],
    [x + radius * 1.45, base + height, z + radius * 1.45]
  );
}

/**
 * Everything in the hall that stands still, and the lamp that does not. The nave comes last
 * in the mesh, from `nave` on, so that it can be drawn apart from what stays.
 */
export function* buildHall() {
  const mesh = createMeshBuilder();
  const rise = DAIS_HEIGHT / STEP_COUNT;

  // The terrace, then each step up to the dais.
  mesh.setMaterial(Material.floor);
  mesh.quad(
    [-TERRACE, 0, -TERRACE],
    [TERRACE, 0, -TERRACE],
    [TERRACE, 0, TERRACE],
    [-TERRACE, 0, TERRACE],
    [0, 1, 0]
  );
  mesh.setMaterial(Material.marble);
  for (let i = 0; i < STEP_COUNT; i++) {
    const front = DAIS_EDGE + (STEP_COUNT - 1 - i) * STEP_DEPTH;
    const y = rise * i;
    mesh.quad([-S, y, front], [S, y, front], [S, y + rise, front], [-S, y + rise, front], [0, 0, 1]);
    if (i < STEP_COUNT - 1)
      mesh.quad(
        [-S, y + rise, front - STEP_DEPTH],
        [S, y + rise, front - STEP_DEPTH],
        [S, y + rise, front],
        [-S, y + rise, front],
        [0, 1, 0]
      );
  }
  // A block of stone ends the steps at either side, with a slab on it.
  for (const side of [1, -1]) {
    const [near, far] = side > 0 ? [S, F] : [-F, -S];
    mesh.setMaterial(Material.ashlar);
    mesh.box([near, 0, 0], [far, CHEEK_HEIGHT - 0.09, CHEEK_REACH]);
    mesh.setMaterial(Material.marble);
    mesh.box([near - 0.05, CHEEK_HEIGHT - 0.09, 0], [far + 0.05, CHEEK_HEIGHT, CHEEK_REACH + 0.05]);
  }
  mesh.setMaterial(Material.dais);
  mesh.quad(
    [-S, DAIS_HEIGHT, 0],
    [S, DAIS_HEIGHT, 0],
    [S, DAIS_HEIGHT, DAIS_EDGE],
    [-S, DAIS_HEIGHT, DAIS_EDGE],
    [0, 1, 0]
  );
  mesh.lathe(
    [
      [R, DAIS_HEIGHT],
      [0, DAIS_HEIGHT],
    ],
    { from: PI, to: 2 * PI, segments: 64 }
  );

  // The apse wall from the floor up: a dark dado with a white cap, then bays of stone between half columns.
  const round = { from: PI, to: 2 * PI, segments: 96, inward: true };
  mesh.setMaterial(Material.porphyry);
  mesh.lathe(
    [
      [R - 0.14, DAIS_HEIGHT],
      [R - 0.14, DAIS_HEIGHT + 0.16],
      [R - 0.07, DAIS_HEIGHT + 0.22],
      [R - 0.07, DADO - 0.13],
    ],
    round
  );
  mesh.setMaterial(Material.marble);
  mesh.lathe(
    [
      [R - 0.07, DADO - 0.13],
      [R - 0.16, DADO - 0.1],
      [R - 0.16, DADO - 0.03],
      [R - 0.12, DADO],
      [R, DADO],
    ],
    round
  );
  mesh.lathe(
    [
      [R, DADO],
      [R, ENTABLATURE],
    ],
    round
  );
  const edges = [PI, ...PILASTERS, 2 * PI];
  const cover = (PILASTER_RADIUS + 0.14) / R;
  for (let i = 0; i < edges.length - 1; i++) {
    // The five bays at the back are onyx. The ones by the opening are green.
    mesh.setMaterial(i >= 2 && i <= 6 ? Material.onyx : Material.verde);
    const from = i === 0 ? edges[i]! + 0.03 : edges[i]! + cover;
    const to = i === edges.length - 2 ? edges[i + 1]! - 0.03 : edges[i + 1]! - cover;
    mesh.lathe(
      [
        [R - 0.025, DADO + 0.16],
        [R - 0.025, ENTABLATURE - 0.16],
      ],
      { from, to, segments: 12, inward: true }
    );
  }
  yield;
  for (const angle of PILASTERS) {
    addColumn(
      mesh,
      (R - 0.04) * Math.cos(angle),
      (R - 0.04) * Math.sin(angle),
      DADO,
      PILASTER_RADIUS
    );
    yield;
  }

  // A moulding on the front wall, given as distance out from it and height, run from one x to another.
  const front = mat4.fromYRotation(mat4.create(), -PI / 2);
  const along = (profile: Profile, from: number, to: number) =>
    mesh.withTransform(front, () => mesh.extrude(profile, -to, -from));

  // The entablature runs round the apse, breaks forward over each free column as a block that
  // stands on it, and goes on along the front wall to its end.
  for (const [profile, material] of ENTABLATURE_PARTS) {
    mesh.setMaterial(material);
    const raised = profile.map(([out, up]): [number, number] => [out, ENTABLATURE + up]);
    mesh.lathe(
      raised.map(([out, y]): [number, number] => [R - out, y]),
      round
    );
    for (const [x, z] of COLUMNS) {
      mesh.lathe(raised, {
        centre: [x, 0, z],
        segments: 64,
        // Square in plan, and run back a little way into the wall behind the column, so the
        // corners that the segments cut off are out of sight and the joint is closed.
        radial: (angle, _, out) => {
          const c = Math.abs(Math.cos(angle));
          const s = Math.sin(angle);
          return Math.min(out / Math.max(c, 1e-6), s > 0 ? out / s : (z + 0.1) / Math.max(-s, 1e-6));
        },
      });
      along(raised, Math.min(x, Math.sign(x) * F), Math.max(x, Math.sign(x) * F));
    }
    yield;
  }

  // Half a dome over the apse.
  mesh.setMaterial(Material.dome);
  mesh.lathe(arc(0, SPRING, R, 0, PI / 2, 28), { from: PI, to: 2 * PI, segments: 96, inward: true });
  yield;

  // The wall the apse opens through: a pier to either side, cut to the arch above, and a
  // cornice along its top. There is nothing behind it but the apse.
  mesh.setMaterial(Material.ashlar);
  for (const side of [1, -1])
    mesh.quad(
      [side * R, 0, 0],
      [side * F, 0, 0],
      [side * F, FRONT_TOP, 0],
      [side * R, FRONT_TOP, 0],
      [0, 0, 1]
    );
  const strips = 64;
  for (let i = 0; i < strips; i++) {
    const x0 = -R + (2 * R * i) / strips;
    const x1 = -R + (2 * R * (i + 1)) / strips;
    const y0 = SPRING + Math.sqrt(Math.max(0, R * R - x0 * x0));
    const y1 = SPRING + Math.sqrt(Math.max(0, R * R - x1 * x1));
    mesh.quad([x0, y0, 0], [x1, y1, 0], [x1, FRONT_TOP, 0], [x0, FRONT_TOP, 0], [0, 0, 1]);
  }
  mesh.setMaterial(Material.marble);
  along(
    CROWN.map(([out, up]): [number, number] => [out, FRONT_TOP + up]),
    -F,
    F
  );
  // A moulded band follows the arch.
  const upright = mat4.fromTranslation(mat4.create(), [0, SPRING, 0]);
  mat4.rotateX(upright, upright, PI / 2);
  mesh.withTransform(upright, () => {
    mesh.lathe(
      [
        [R + 0.42, 0],
        [R + 0.42, 0.07],
        [R + 0.36, 0.11],
        [R + 0.1, 0.11],
        [R + 0.06, 0.15],
        [R, 0.15],
        [R, 0],
      ],
      { from: PI, to: 2 * PI, segments: 96 }
    );
  });

  yield;
  for (const [x, z] of COLUMNS) {
    addColumn(mesh, x, z, DAIS_HEIGHT, COLUMN_RADIUS);
    yield;
  }

  // The plinth: a drum with a spreading foot and a cap.
  mesh.setMaterial(Material.marble);
  const drum = PLINTH_RADIUS;
  mesh.lathe(
    [
      [drum + 0.17, 0],
      [drum + 0.17, 0.08],
      ...arc(drum + 0.1, 0.08, 0.07, 0, PI / 2, 5),
      [drum + 0.05, 0.17],
      ...arc(drum + 0.05, 0.22, 0.05, PI * 1.5, PI * 0.5, 5),
      [drum, 0.29],
      [drum, PLINTH_HEIGHT - 0.2],
      ...arc(drum, PLINTH_HEIGHT - 0.14, 0.06, -PI / 2, 0, 5),
      [drum + 0.09, PLINTH_HEIGHT - 0.12],
      [drum + 0.09, PLINTH_HEIGHT - 0.03],
      [drum + 0.06, PLINTH_HEIGHT],
      [0, PLINTH_HEIGHT],
    ],
    { centre: [0, DAIS_HEIGHT, 0], segments: 72 }
  );

  yield;
  addLantern(mesh, Material);
  yield;

  // The nave: walls on a dark dado, a far wall behind the visitor, a ceiling, and two more
  // pairs of columns under a beam that carries the entablature down either side.
  const nave = mesh.getIndexCount();
  for (const side of [1, -1]) {
    const x = side * W;
    const wall = (material: number, low: number, high: number) => {
      mesh.setMaterial(material + FADING);
      mesh.quad(
        [x, low, 0],
        [x, low, NAVE_LENGTH],
        [x, high, NAVE_LENGTH],
        [x, high, 0],
        [-side, 0, 0]
      );
    };
    wall(Material.porphyry, 0, DADO);
    wall(Material.wall, DADO, ENTABLATURE);
    wall(Material.wall, SPRING, CEILING);
    // Behind the columns the wall stands back, and the beam's underside runs out to it.
    mesh.setMaterial(Material.marble + FADING);
    mesh.quad(
      [side * R, ENTABLATURE, 0],
      [side * W, ENTABLATURE, 0],
      [side * W, ENTABLATURE, NAVE_LENGTH],
      [side * R, ENTABLATURE, NAVE_LENGTH],
      [0, -1, 0]
    );
  }
  mesh.setMaterial(Material.wall + FADING);
  mesh.quad(
    [-W, 0, NAVE_LENGTH],
    [W, 0, NAVE_LENGTH],
    [W, CEILING, NAVE_LENGTH],
    [-W, CEILING, NAVE_LENGTH],
    [0, 0, -1]
  );
  mesh.setMaterial(Material.ceiling + FADING);
  mesh.quad(
    [-W, CEILING, 0],
    [W, CEILING, 0],
    [W, CEILING, NAVE_LENGTH],
    [-W, CEILING, NAVE_LENGTH],
    [0, -1, 0]
  );
  for (const [profile, material] of ENTABLATURE_PARTS) {
    mesh.setMaterial(material + FADING);
    const beam = (side: number) =>
      profile.map(([out, up]): [number, number] => [side * (R - out), ENTABLATURE + up]);
    // It starts where the block over the first column stands, which is the same shape.
    mesh.extrude(beam(1), COLUMNS[0]![1], NAVE_LENGTH, true);
    mesh.extrude(beam(-1), COLUMNS[0]![1], NAVE_LENGTH);
  }
  for (const [x, z] of NAVE_COLUMNS) {
    yield;
    addColumn(mesh, x, z, 0, COLUMN_RADIUS, FADING);
  }
  yield;

  return { ...mesh.finish(), nave };
}
