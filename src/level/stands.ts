// Where the figure can be come across once the place has begun to forget. Never in the middle of
// anything: up on a ledge nobody needed, at the bottom of a cleft, in a hole high in a wall, or
// under something too heavy to be where it is.

import { quat, type Quat } from 'math';
import { domeIn } from './domes.ts';
import { hash, rand, sector, SPAN, type Layout } from './layout.ts';
import type { Prop } from './maze.ts';

/** The drum it stands on, across and high, in metres. */
const DRUM = { width: 0.92, height: 0.42 };
/** Stands the drum on end. Its own axis is z. */
const UPRIGHT: Quat = quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 2);

function standAt(x: number, z: number, floor: number, facing: number): Prop {
  return {
    name: 'drumDark',
    x,
    z,
    y: floor + DRUM.height / 2,
    rotation: UPRIGHT,
    stretch: [DRUM.width, DRUM.width, DRUM.height],
    figure: { top: floor + DRUM.height, facing },
  };
}

type Range = readonly [from: number, to: number];
const mass = ([x0, x1]: Range, [y0, y1]: Range, [z0, z1]: Range): Prop => ({
  name: 'blockCream',
  x: (x0 + x1) / 2,
  y: (y0 + y1) / 2,
  z: (z0 + z1) / 2,
  stretch: [x1 - x0, y1 - y0, z1 - z0],
});

/** Each is laid out in metres from the middle of a cell, and is come up to from +z. */
const PIECES: readonly (() => Prop[])[] = [
  // A ledge with a stair up its side. Nothing stops anybody at the edge.
  () => {
    const [rise, run, steps] = [0.18, 0.29, 14];
    const top = rise * steps;
    return [
      mass([-1.2, 3.4], [0, top], [-3.2, 0.2]),
      ...Array.from({ length: steps - 1 }, (_, i) =>
        mass(
          [-2.3, -1.2],
          [0, rise * (i + 1)],
          [0.6 + run * (steps - 3 - i), 0.6 + run * (steps - 2 - i)]
        )
      ),
      mass([-2.3, -1.2], [0, top], [-3.2, 0.6 - run]),
      standAt(2.5, -0.75, top, 0.5),
    ];
  },
  // One great block with a cleft in it just wide enough to go into sideways, or so it looks.
  () => [
    mass([-3.5, -0.42], [0, 5.6], [-3.5, 3.5]),
    mass([0.42, 3.5], [0, 5.6], [-0.7, 3.5]),
    mass([2.7, 3.5], [0, 5.6], [-3.5, -0.7]),
    mass([-0.42, 2.7], [0, 5.6], [-3.5, -3.1]),
    standAt(1.75, -2.1, 0, -0.9),
  ],
  // A wall that holds nothing up, with a hole in it far out of reach.
  () => [
    mass([-3.6, 3.6], [0, 3.1], [-0.6, 0.6]),
    mass([-3.6, 0.7], [3.1, 5.6], [-0.6, 0.6]),
    mass([2.3, 3.6], [3.1, 5.6], [-0.6, 0.6]),
    mass([-3.6, 3.6], [5.6, 7.4], [-0.6, 0.6]),
    standAt(1.5, 0, 3.1, 0),
  ],
  // A slab held up a little over head height, and it is underneath, over to one side.
  () => [
    mass([-3.4, 3.4], [2.15, 4.9], [-3.4, 3.4]),
    mass([-3.4, -2.5], [0, 2.15], [-3.4, -2.5]),
    mass([2.9, 3.4], [0, 2.15], [-1.1, 3.4]),
    mass([-3.4, -3.1], [0, 2.15], [1.6, 3.4]),
    standAt(1.6, -1.9, 0, -0.5),
  ],
];
/** How far a piece reaches from the cell it is laid out from, in cells. */
export const PIECE_REACH = 2;

type Piece = { col: number; row: number; props: Prop[] };
const pieces = new WeakMap<Layout, Map<string, Piece | null>>();

/** Turns a prop about the middle of its cell by quarters. */
function turned(prop: Prop, quarters: number): Prop {
  let { x, z } = prop;
  let stretch = prop.stretch!;
  for (let i = 0; i < quarters; i++) {
    [x, z] = [z, -x];
    if (!prop.rotation) stretch = [stretch[2], stretch[1], stretch[0]];
  }
  const { figure } = prop;
  const facing = figure && { ...figure, facing: figure.facing + (quarters * Math.PI) / 2 };
  return { ...prop, x, z, stretch, figure: facing };
}

/** What has been put in a wing for it to stand on. A wing with a dome in it has nothing else. */
export function pieceIn(layout: Layout, sx: number, sz: number): Piece | undefined {
  if (!layout.hasDomes || sz > -1) return undefined;
  let kept = pieces.get(layout);
  if (!kept) pieces.set(layout, (kept = new Map()));
  const key = `${sx},${sz}`;
  let piece = kept.get(key);
  if (piece === undefined) {
    piece = null;
    if (!domeIn(layout, sx, sz, layout.remembered)) {
      for (let i = 0; i < 8 && !piece; i++) {
        const aside = (salt: number) =>
          Math.round((SPAN - 2 * PIECE_REACH - 4) * (rand(layout, sx * 9 + i, sz, salt) - 0.5));
        const col = sx * SPAN + aside(972);
        const row = sz * SPAN + aside(973);
        const props = PIECES[hash(layout, sx, sz, 974) % PIECES.length]!();
        const quarters = hash(layout, sx, sz, 975) % 4;
        if (open(layout, col, row))
          piece = { col, row, props: props.map((prop) => turned(prop, quarters)) };
      }
    }
    kept.set(key, piece);
  }
  return piece ?? undefined;
}

/** Whether there is a hall all round, with height for it and level ground. */
function open(layout: Layout, col: number, row: number) {
  for (let z = row - PIECE_REACH; z <= row + PIECE_REACH; z++)
    for (let x = col - PIECE_REACH; x <= col + PIECE_REACH; x++)
      if (!layout.at(x, z).hall) return false;
  return true;
}

/** What stands near enough a cell to be in the way of anything else there. */
export function pieceNear(layout: Layout, x: number, z: number): Piece | undefined {
  const piece = pieceIn(layout, sector(x), sector(z));
  if (!piece) return undefined;
  return Math.max(Math.abs(x - piece.col), Math.abs(z - piece.row)) <= PIECE_REACH
    ? piece
    : undefined;
}
