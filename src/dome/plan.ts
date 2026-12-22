// The dome the figure is found under last, in metres and in its own space. An apse, half a round
// room under half a dome, is centred on the origin and opens towards +z through an arch in a wall
// of stone, under the night sky. The first time it is come across a room stands in front of it.
// Whoever draws it and whoever makes it solid both read their measurements here.

/** The radius of the apse wall. */
export const APSE_RADIUS = 4.6;
/** The floor of the apse and the head of the steps stand this far above the terrace. */
export const DAIS_HEIGHT = 0.45;
/** Where the dais ends and the steps down to the terrace begin, along z. */
export const DAIS_EDGE = 1.0;
export const STEP_COUNT = 3;
export const STEP_DEPTH = 0.34;
/** Where the columns end and the entablature they carry begins. */
export const ENTABLATURE = 4.5;
/** Where the walls end and the dome springs. */
export const SPRING = 5.4;
/** The wall the apse opens through: half its width, and where it ends under its cornice. */
export const FRONT_HALF_WIDTH = 6.4;
export const FRONT_TOP = 10.8;
/** The steps run this far to either side, between two blocks of stone that end them. */
export const STEP_HALF_WIDTH = 5.2;
/** Those blocks: how high they stand above the terrace, and how far out from the wall. */
export const CHEEK_HEIGHT = DAIS_HEIGHT + 0.62;
export const CHEEK_REACH = DAIS_EDGE + (STEP_COUNT - 1) * STEP_DEPTH + 0.22;
/** How far the terrace runs from the apse before the dark takes it. */
export const TERRACE = 70;
/** The nave, while it lasts: half its width, how far it runs out from the front wall, and its ceiling. */
export const NAVE_HALF_WIDTH = 5.7;
export const NAVE_LENGTH = 12.5;
export const CEILING = 10.7;

/** The round pedestal in the middle of the apse. */
export const PLINTH_RADIUS = 0.66;
export const PLINTH_HEIGHT = 1.0;

/** Where the figure stands: the middle of its base, and its height. */
export const FIGURE_BASE: readonly [number, number, number] = [0, DAIS_HEIGHT + PLINTH_HEIGHT, 0];
export const FIGURE_HEIGHT = 2.8;
/** Centre of the veiled face relative to the base, in figure heights. */
export const FACE_X = -0.12 / FIGURE_HEIGHT;
export const FACE_Y = 0.942;

export const COLUMN_RADIUS = 0.33;
/** The columns that stand free, as x and z: one to either side of the arch, in front of the wall. */
export const COLUMNS: readonly (readonly [number, number])[] = [
  [APSE_RADIUS, 0.5],
  [-APSE_RADIUS, 0.5],
];
/** The columns that go on down the nave, and go when it does. */
export const NAVE_COLUMNS: readonly (readonly [number, number])[] = [4.3, 8.1].flatMap((z) => [
  [APSE_RADIUS, z] as const,
  [-APSE_RADIUS, z] as const,
]);

/** Half columns stand against the apse wall on a dado this high. */
export const DADO = 1.62;
export const PILASTER_RADIUS = 0.25;
export const PILASTER_COUNT = 8;
/** The angle of each half column about the apse, from pi at -x round the back to two pi at +x. */
export const PILASTERS: readonly number[] = Array.from(
  { length: PILASTER_COUNT },
  (_, i) => Math.PI * (1 + (i + 0.5) / PILASTER_COUNT)
);

/**
 * Where the lamp swings from, and how much chain hangs below that. It is where the chain
 * meets the ceiling of the nave. With the nave gone nothing is there to hold it, and the
 * chain goes on up into the dark.
 */
export const LAMP_ANCHOR: readonly [number, number, number] = [0, CEILING, 2.7];
export const LAMP_CHAIN = 7.2;

/** The solid parts as boxes: the middle and half the size of each, and a turn about the upright. */
export type Solid = {
  at: readonly [number, number, number];
  half: readonly [number, number, number];
  turn: number;
};

const box = (
  [x0, y0, z0]: readonly [number, number, number],
  [x1, y1, z1]: readonly [number, number, number],
  turn = 0
): Solid => ({
  at: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
  half: [Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, Math.abs(z1 - z0) / 2],
  turn,
});

const THICK = 0.2;
const post = (x: number, z: number, radius: number, height: number): Solid[] =>
  [0, Math.PI / 4].map((turn) => ({
    at: [x, height / 2, z],
    // Two squares, one across the other, are near enough round.
    half: [radius * 0.92, height / 2, radius * 0.92],
    turn,
  }));

/** What is there as long as the dome is. */
export const SOLIDS: readonly Solid[] = [
  box([-APSE_RADIUS, 0, -APSE_RADIUS], [APSE_RADIUS, DAIS_HEIGHT, 0]),
  // Each step runs back under the ones above it.
  ...Array.from({ length: STEP_COUNT }, (_, i) =>
    box(
      [-STEP_HALF_WIDTH, 0, 0],
      [STEP_HALF_WIDTH, (DAIS_HEIGHT * (STEP_COUNT - i)) / STEP_COUNT, DAIS_EDGE + i * STEP_DEPTH]
    )
  ),
  ...[1, -1].flatMap((side) => [
    box([side * STEP_HALF_WIDTH, 0, 0], [side * FRONT_HALF_WIDTH, CHEEK_HEIGHT, CHEEK_REACH]),
    box([side * APSE_RADIUS, 0, -THICK], [side * FRONT_HALF_WIDTH, FRONT_TOP, 0]),
  ]),
  // The round wall, in flat pieces.
  ...Array.from({ length: 14 }, (_, i): Solid => {
    const angle = (Math.PI * (i + 0.5)) / 14;
    const reach = APSE_RADIUS + THICK / 2 - 0.12;
    return {
      at: [reach * Math.cos(angle), SPRING / 2, -reach * Math.sin(angle)],
      half: [THICK / 2, SPRING / 2, (reach * Math.PI) / 28 + 0.04],
      turn: angle,
    };
  }),
  ...post(0, 0, PLINTH_RADIUS + 0.17, DAIS_HEIGHT + PLINTH_HEIGHT),
  ...COLUMNS.flatMap(([x, z]) => post(x, z, COLUMN_RADIUS + 0.06, ENTABLATURE)),
];

/** What is only there until the room in front of it has gone. */
export const ROOM_SOLIDS: readonly Solid[] = [
  ...[1, -1].map((side) =>
    box([side * NAVE_HALF_WIDTH, 0, 0], [side * (NAVE_HALF_WIDTH + THICK), CEILING, NAVE_LENGTH])
  ),
  box([-NAVE_HALF_WIDTH, 0, NAVE_LENGTH], [NAVE_HALF_WIDTH, CEILING, NAVE_LENGTH + THICK]),
  ...NAVE_COLUMNS.flatMap(([x, z]) => post(x, z, COLUMN_RADIUS + 0.06, ENTABLATURE)),
];

/** Where a dome stands: the middle of its floor on the plan in metres, and the way it opens, at zero to +z. */
export type Place = { x: number; z: number; facing: number };

/** A point of the dome's own space, on the plan. */
export const fromDome = ({ x, z, facing }: Place, dx: number, dz: number) =>
  [
    x + dx * Math.cos(facing) + dz * Math.sin(facing),
    z - dx * Math.sin(facing) + dz * Math.cos(facing),
  ] as const;

/** A point of the plan, in the dome's own space. */
export const toDome = ({ x, z, facing }: Place, px: number, pz: number) => {
  const [dx, dz] = [px - x, pz - z];
  return [
    dx * Math.cos(facing) - dz * Math.sin(facing),
    dx * Math.sin(facing) + dz * Math.cos(facing),
  ] as const;
};
