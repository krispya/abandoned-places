import { BREACH } from './breach.ts';
import type { Quat } from 'math';
import type { Color, MaterialName, ModelName } from './catalog.ts';
import type { Descent } from './floors.ts';
import type { Place } from '../dome/plan.ts';
import { lampsOf } from './lamps.ts';
import { HALL, lightLeft } from './forgotten.ts';
import { pieceNear } from './stands.ts';
import { furnish } from './furnishings.ts';
import { heightOf, LAST, propsOf, surfacesOf, isKeptChair, WRONG } from './remembering.ts';
import {
  CELL,
  SPAN,
  Edge,
  cellKey,
  centre,
  createLayout,
  rand,
  underPanel,
  type Maze,
  type Layout,
  type Room,
  type Site,
  CEILING_HEIGHT,
  HALL_HEIGHT,
} from './layout.ts';
export { CEILING_HEIGHT, CELL, Edge, HALL_HEIGHT, hash, rand, type Maze } from './layout.ts';

export const WALL_THICKNESS = 0.16;
/** Ordinary wall height, also the guaranteed occluding height below taller ceilings. */
export const WALL_HEIGHT = 3.5;
export const GARDEN_HEIGHT = 2.56;
/** Cells along the side of a chunk, the unit the maze is loaded in. */
export const CHUNK_CELLS = 8;
export const CHUNK_SIZE = CHUNK_CELLS * CELL;
export const PANEL_HALF_SIZE = 0.6;
export const PILLAR_HALF_SIZE = 0.22;
export const HALL_COLUMN = 0.46;
/** The opening of a doorway, which sits in the middle of its wall. */
export const DOOR_WIDTH = 1.04;
export const DOOR_HEIGHT = 2.05;

/** The CRT sits on the top shelf, facing +Z. Offsets are from the centre of its cell. */
export const TV = {
  x: -0.27,
  z: -0.38,
  shelf: 0.78,
  scale: 1.72,
  halfWidth: 0.41,
  halfDepth: 0.34,
  inset: 0.09,
};

export type Prop = {
  name: ModelName;
  /** In metres from the centre of this cell. */
  x: number;
  z: number;
  y?: number;
  yaw?: number;
  roll?: number;
  rotation?: Quat;
  scale?: number;
  /** The size of a plain shape along each of its own axes, in metres. */
  stretch?: [number, number, number];
  solid?: boolean;
  drift?: number;
  /** A floor lamp that falls over when somebody walks in. */
  tips?: boolean;
  /** The figure can be found on this: how high its top is, and the way the figure faces. */
  figure?: { top: number; facing: number };
};

export type Cell = {
  /** Neither floor nor ceiling, though there is ground, and what stands on it if it is the middle of that. */
  clear?: boolean;
  dome?: Place;
  /** What stands on the cell's +X edge. */
  east: Edge;
  /** What stands on the cell's +Z edge. */
  north: Edge;
  /** A square pillar stands on the cell's +X +Z corner. */
  pillar: boolean;
  pillarTop?: number;
  /** A door that leads nowhere hangs on the north wall. */
  door: boolean;
  /**
   * -1 is open to the sky, 0 unlit, 1 steady, 2 failing, 3 on the doorway circuit, 4 failing
   * on the doorway circuit.
   */
  light: -1 | 0 | 1 | 2 | 3 | 4;
  /** A faint draught that stirs the leaves. */
  breeze?: boolean;
  /** A panel on an intermittent room circuit. */
  circuit?: number;
  /** Fraction of this panel's output retained when the mains dip. */
  reserve?: number;
  /** The light's strength, around 1. */
  intensity: number;
  /** Palette index shared by the panel, its light and the bounce off the room. */
  hue: number;
  /** Height of the ceiling, or 0 where there is none. */
  height: number;
  /** The same for the cells across the east and north edges, for where two ceilings meet. */
  eastHeight: number;
  northHeight: number;
  detail?: 'window' | 'workstation' | 'television';
  /** The office fittings face the opposite door in a remembered room. */
  turnDetail?: boolean;
  /** Twice the centre of a folded tunnel, in metres, for matching surfaces. */
  fold?: [number, number];
  outlook?: 'gallery' | 'horizon';
  vine?: Vine;
  /** What the floor, the cell's two walls and the ceiling are made of. With no floor, it is open ground. */
  floor: MaterialName | null;
  descent?: Descent;
  broken?: 'opening' | 'slab';
  /** Permanent wear on the finishes, from pristine to stripped bare. */
  wear: number;
  wall: MaterialName;
  ceiling: MaterialName;
  props: Prop[];
  /** Where a floor lamp stands, in metres from the middle of the cell. */
  lamp?: { x: number; z: number; y?: number; rotation?: Quat; tips?: boolean };
};

/** The way out of the maze: through the far side of the cell at (x, z), going (dx, dz). */
export type Way = { x: number; z: number; dx: number; dz: number };

/** A side of a cell: the way to the next one west, east, south or north of it. */
export const Side = { west: 0, east: 1, south: 2, north: 3 } as const;
export type Side = (typeof Side)[keyof typeof Side];
export const SIDES: readonly (readonly [dx: number, dz: number])[] = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
];

/** A stretch of the trail of vines, in one cell. */
export type Vine = {
  /** The side it comes in by, from further up the trail, or -1 where the trail starts. */
  from: Side | -1;
  /** The side it leaves by, on its way to the door. */
  to: Side;
  /** How many cells it still is to the door: 0 in the cell with the door in it. */
  index: number;
};

const ROOM_COLORS: Color[] = [
  [1, 0.93, 0.76],
  [0.55, 0.95, 1],
  [0.6, 1, 0.55],
  [1, 0.45, 0.85],
  [1, 0.83, 0.46],
  [0.78, 0.92, 0.69],
];

// Mix the tubes once. Balance the red and blue shift with green to keep
// the same luminance as the original lamp (see luminance in common.wgsl).
const LIGHT_COLORS = ROOM_COLORS.slice();
const TUBE_HUES = ROOM_COLORS.map(([r, g, b], hue) => {
  const tint = (warmth: number) => {
    const red = r * 0.09 * warmth;
    const blue = -b * 0.2 * warmth;
    const green = -(0.2126 * red + 0.0722 * blue) / 0.7152;
    return LIGHT_COLORS.push([r + red, g + green, b + blue]) - 1;
  };
  return [tint(-1), tint(-2 / 3), tint(-1 / 3), hue, tint(1 / 3), tint(2 / 3), tint(1)];
});

/** A plain white, for the rooms whose own colours are what has changed. */
export const WHITE_LIGHT = LIGHT_COLORS.push([0.99, 0.95, 0.88]) - 1;

export const lightColor = (hue: number): Color => LIGHT_COLORS[hue] ?? LIGHT_COLORS[0]!;

/** Whether a light of this kind stutters, with half its tubes dead. */
export const isFailing = (light: Cell['light']) => light === 2 || light === 4;

function tubeHue(layout: Layout, room: Room, x: number, z: number, hue: number) {
  const shades = TUBE_HUES[hue]!;
  // A warmer, dimmer tube behind the player and a cooler one by the door.
  if (room.kind === 'office') return shades[z === 0 ? 5 : 2]!;
  if (room.kind === 'memory') return shades[z === room.z ? 5 : 2]!;

  // Most tubes were fitted together. A replacement is at most one shade
  // away from its room. Keep both bends of the folded tunnel identical.
  const batch = 1 + Math.floor(5 * rand(layout, room.x, room.z, 202));
  const tube = room.kind === 'tunnel' ? 0 : Math.round(2 * rand(layout, x, z, 203) - 1);
  return shades[batch + tube]!;
}

export const createMaze = (seed = (Math.random() * 4294967296) >>> 0) => createLayout({ seed });

export function ceiling(site: Site, x: number, z: number, layout: Layout) {
  const { room } = site;
  if (site.clear) return 0;
  if (site.roof) return site.roof;
  switch (room.kind) {
    case 'anteroom':
      switch (layout.anteroom) {
        case 'empty':
          return CEILING_HEIGHT;
        case 'records':
          return 2.32;
        case 'hall':
          return HALL_HEIGHT;
        case 'waiting':
          return 3.18;
      }
    case 'horizon':
      return underPanel(room, x, z) ? 3.15 : HALL_HEIGHT;
    case 'atrium':
      return x === room.x || x === room.x + room.width - 1 ? 2.68 : 4.8;
    case 'garden':
      return GARDEN_HEIGHT;
    case 'planter':
      return 3.35;
    case 'memory':
      return heightOf(room);
    case 'gallery':
      return HALL_HEIGHT;
    case 'tunnel':
      return Math.abs(z - room.z - 4) === 4 ? 2.44 : 2.14;
    case 'passage':
      return room.stage === 2 ? 2.19 : 2.39;
    case 'bay':
      if (room.cartWall !== undefined) return 6.1;
      return room.variant % 5 === 0 ? 3.24 : 2.66;
    default:
      return CEILING_HEIGHT;
  }
}

function lightPanel(cell: Cell, room: Room, x: number, z: number, layout: Layout) {
  if (
    room.kind === 'garden' &&
    x === centre(room.x, room.width) &&
    z === centre(room.z, room.length)
  ) {
    cell.light = -1;
    return;
  }
  if (x % 2 || z % 2 || !cell.height) return;
  cell.light = 1;
  if (room.cartWall !== undefined && z === ((room.z + 1) & ~1)) {
    // Light the bottom of the pile from the side. The high carts block
    // much of the light directly overhead.
    const offset = Math.abs(x - room.cartWall - 0.5);
    if (offset < 2) {
      cell.intensity = offset < 1 ? 1.35 : 1.95;
      return;
    }
  }
  const roll = rand(layout, x, z, 201);
  switch (room.kind) {
    case 'anteroom':
      cell.light = 3;
      if (layout.anteroom === 'records') {
        cell.hue = 4;
        cell.intensity = 0.62;
      } else if (layout.anteroom === 'hall') {
        cell.hue = 5;
        cell.intensity = 1.35;
        // The last panel before the window wall is on its way out. It leaves the far end of
        // the hall to the glow of the window and to what reaches it from the door.
        if (z === ((room.z + 2) & ~1)) {
          cell.light = 4;
          cell.intensity = 0.4;
        }
      } else if (layout.anteroom === 'waiting') {
        cell.hue = 1;
        cell.intensity = 0.76;
      }
      break;
    case 'office':
      // The office stays on its own supply during the anteroom's power cuts.
      cell.reserve = 1;
      cell.intensity = z === 0 ? 0.61 : 1;
      break;
    case 'memory':
      // The same warm tube at your back. Give the high rooms a longer throw.
      cell.intensity = (z === room.z ? 0.61 : 1) * Math.max(1, cell.height / CEILING_HEIGHT) ** 1.35;
      if (room.attempt! >= LAST && z === room.z) cell.light = 0;
      break;
    case 'planter':
      // Only the closest panel on the even grid lights the canopy.
      if (x !== (centre(room.x, room.width) & ~1) || z !== (centre(room.z, room.length) & ~1))
        cell.light = 0;
      break;
    case 'tunnel':
      cell.hue = room.variant % 2 === 0 ? 4 : 5;
      cell.intensity = 0.27;
      break;
    case 'gallery':
      cell.hue = room.variant % 3 === 0 ? 5 : 0;
      cell.intensity = 1.15;
      break;
    case 'horizon':
      // Keep the pool over the desk distinct under the high, dim roof.
      if (underPanel(room, x, z)) cell.intensity = 1.55;
      else {
        cell.intensity = 0.34;
        cell.hue = 5;
        if (roll < 0.44) cell.light = 0;
      }
      break;
    case 'atrium':
    case 'garden':
      cell.hue = room.kind === 'garden' ? 5 : 0;
      cell.intensity = 0.66;
      break;
    case 'chroma':
      // Every tube works, the better to be seen from the next room.
      cell.intensity = 0.92;
      break;
    default: {
      // The first rooms are lit like any office: evenly, in white, with every tube working.
      // The upkeep goes with the finishes. Tubes yellow, dim apart from each other and fail,
      // and whole groups go dark, which leaves pools of light with nothing between them.
      const lost = cell.wear;
      const between = (kept: number, gone: number) => kept + (gone - kept) * lost;
      const quiet = room.variant % 6 === 0;
      const narrow = room.kind === 'passage';
      if (room.attempt !== undefined) {
        // Only enough between two attempts to find the next door by.
        cell.intensity = 0.4;
        if (z % 4) cell.light = 0;
        break;
      }
      cell.hue = lost < 0.22 ? 0 : room.variant % 9 === 0 ? 5 : 4;
      cell.intensity =
        between(1, quiet ? 0.2 : 0.72) *
        (narrow ? between(0.8, 0.55) : 1) *
        (1 + between(0.06, 0.9) * (roll - 0.5));
      // Somebody only carried a lamp in where most of the ceiling had already gone.
      const [lamp] = lampsOf(layout, room, cell.wear);
      const dark = lamp ? (lamp.tips ? 1 : 0.8) : between(0, quiet ? 0.6 : 0.34);
      if (lamp) cell.intensity *= 0.55;
      if (roll < dark) cell.light = 0;
      else if (roll > between(1, 0.93)) cell.light = 2;
    }
  }
  if (cell.light > 0) cell.hue = tubeHue(layout, room, x, z, cell.hue);
}

// Keep the office and the next two rooms clean. Spend several rooms on
// scuffs before damp spreads from the skirting across the walls and carpet.
const OPENING_WEAR = [0, 0, 0, 0.21, 0.23, 0.25, 0.27, 0.3, 0.33, 0.37, 0.42, 0.48, 0.55, 0.62, 0.67];
const WING_WEAR = [0.67, 0.7, 0.77, 0.83, 0.89, 0.95, 1];
const openingWear = new WeakMap<Layout, Map<number, number>>();

// A side exit can reach another wing directly from the anteroom. Count actual
// room crossings for the opening, independent of each wing's own landmark.
// Room origins survive regeneration and all anterooms share the same exits.
function mapOpening(layout: Layout) {
  const wear = new Map<number, number>();
  let rooms = [layout.at(0, 0).room];
  for (const [crossings, amount] of OPENING_WEAR.entries()) {
    const next: Room[] = [];
    for (const room of rooms) {
      const { x, z, width, length } = room;
      const key = cellKey(x, z);
      if (wear.has(key)) continue;
      wear.set(key, amount);
      if (crossings === OPENING_WEAR.length - 1) continue;
      for (let i = x; i < x + width; i++) {
        const south = layout.at(i, z - 1);
        if (south.north !== Edge.wall) next.push(south.room);
        if (layout.at(i, z + length - 1).north !== Edge.wall)
          next.push(layout.at(i, z + length).room);
      }
      for (let j = z; j < z + length; j++) {
        const west = layout.at(x - 1, j);
        if (west.east !== Edge.wall) next.push(west.room);
        if (layout.at(x + width - 1, j).east !== Edge.wall) next.push(layout.at(x + width, j).room);
      }
    }
    rooms = next;
  }
  openingWear.set(layout, wear);
  return wear;
}

/** Face the waking view into the wing. We enter from the opposite end of the room. */
const offices = new WeakMap<Layout, (Prop & { y: number })[]>();
function officeOf(layout: Layout) {
  let kept = offices.get(layout);
  if (!kept) {
    kept = [];
    for (let row = -1; row <= 1; row++)
      for (let col = -1; col <= 1; col++)
        for (const prop of buildCell(layout, col, row - 1).props)
          kept.push({
            ...prop,
            x: -(prop.x + col * CELL),
            y: prop.y ?? 0,
            z: -(prop.z + row * CELL),
            yaw: (prop.yaw ?? 0) + Math.PI,
          });
    offices.set(layout, kept);
  }
  return kept;
}

/** Where the chair stands in an attempt at the office, in metres, until it is gone. */
export function chairIn(layout: Layout, room: Room): readonly [x: number, z: number] | undefined {
  if (layout.forgets) return undefined;
  const chair = officeOf(layout).find(isKeptChair)!;
  return [(room.x + room.width / 2) * CELL + chair.x, (room.z + room.length / 2) * CELL + chair.z];
}

function buildCell(layout: Layout, x: number, z: number): Cell {
  const site = layout.at(x, z);
  const { room, east, north, pillar } = site;
  const next = layout.at(x, z + 1);
  const wall = room.kind === 'tunnel' || room.kind === 'garden' ? 'wallpaperStained' : 'wallpaper';
  const glass = next.room.kind === 'gallery' || next.room.kind === 'horizon';
  const cell: Cell = {
    east,
    north,
    pillar,
    door: false,
    wear:
      room.attempt !== undefined
        ? 0
        : ((openingWear.get(layout) ?? mapOpening(layout)).get(cellKey(room.x, room.z)) ??
          WING_WEAR[room.stage]!),
    descent: site.descent,
    outlook:
      glass && north === Edge.wall
        ? next.room.kind === 'gallery'
          ? 'gallery'
          : 'horizon'
        : undefined,
    height: ceiling(site, x, z, layout),
    eastHeight: ceiling(layout.at(x + 1, z), x + 1, z, layout),
    northHeight: ceiling(next, x, z + 1, layout),
    light: 0,
    hue: 0,
    intensity: 1,
    floor: site.void
      ? null
      : room.kind === 'atrium' || room.kind === 'gallery'
        ? 'linoleum'
        : 'carpet',
    wall,
    ceiling: 'ceiling',
    props: [],
  };
  if (site.clear) {
    cell.outlook = undefined;
    cell.clear = true;
    cell.dome = site.dome;
    return cell;
  }
  const piece = pieceNear(layout, x, z);
  if (site.forgotten !== undefined && site.forgotten > HALL) {
    // No longer rooms. Whatever lit them is mostly out, and there is nothing left to furnish.
    Object.assign(cell, surfacesOf(layout, LAST));
    cell.outlook = undefined;
    if (pillar) cell.pillarTop = HALL_HEIGHT;
    if (piece) {
      // It has the ground round it to itself.
      cell.pillar = false;
      cell.east = cell.north = Edge.open;
      if (piece.col === x && piece.row === z) cell.props = piece.props;
    }
    // One light to come upon it by, a little to one side.
    const over = piece && x === ((piece.col + 1) & ~1) && z === ((piece.row + 1) & ~1);
    if (over || lightLeft(layout, x, z)) {
      cell.light = 1;
      cell.hue = WHITE_LIGHT;
      cell.intensity = (cell.height / CEILING_HEIGHT) ** 1.3;
    }
    return cell;
  }
  if (room.attempt !== undefined) {
    const { attempt } = room;
    lightPanel(cell, room, x, z, layout);
    Object.assign(cell, surfacesOf(layout, attempt));
    // A wall belongs to the cell before it, and is papered for the room it is the start of.
    const after = next.room.attempt;
    if (room.kind === 'passage' && north !== Edge.open && after !== undefined)
      cell.wall = surfacesOf(layout, after).wall;
    if (cell.light && attempt >= WRONG) cell.hue = WHITE_LIGHT;
    if (cell.light > 0 && attempt > LAST) {
      cell.intensity *= 0.58 + 0.54 * rand(layout, x, z, 171);
      if (rand(layout, x, z, 172) < 0.28) cell.light = 2;
    }
    if (room.kind === 'memory') {
      if (layout.sealed && room.x === layout.sealed.x && room.z === layout.sealed.z)
        cell.broken = x === BREACH.col && z === BREACH.row ? 'opening' : 'slab';
      if (x === room.x + room.width - 1) {
        if (z === room.z + room.length - 1 && attempt < 4) cell.detail = 'workstation';
        if (z === room.z + 1 && attempt < 5) cell.detail = 'window';
        if (cell.detail) cell.turnDetail = true;
      }
      cell.props = propsOf(layout, room, x, z, officeOf(layout));
    }
    return cell;
  }
  if (pillar) {
    cell.pillarTop = Math.max(
      cell.height,
      cell.eastHeight,
      cell.northHeight,
      ceiling(layout.at(x + 1, z + 1), x + 1, z + 1, layout)
    );
  }
  if (room.kind === 'television') {
    if (site.television) {
      cell.detail = 'television';
      cell.props.push({
        name: 'television',
        x: TV.x,
        y: TV.shelf,
        z: TV.z,
        scale: TV.scale,
        solid: false,
      });
    }
    return cell;
  }
  if (room.kind === 'anteroom') {
    // The near wall is also the office wall. Its finish and frame stay put.
    if (layout.anteroom === 'records' && north === Edge.wall && z === room.z + room.length - 3)
      cell.wall = 'panelling';
    if (layout.anteroom === 'hall' || layout.anteroom === 'waiting') cell.floor = 'linoleum';
    if (layout.anteroom === 'hall' && z === room.z && north === Edge.wall) cell.outlook = 'gallery';
  }
  if (room.kind === 'tunnel' && z <= room.z + 2)
    cell.fold = [(2 * room.x + room.width) * CELL, (2 * room.z + room.length) * CELL];
  if (!site.void) {
    if (room.kind === 'planter') cell.breeze = true;
    lightPanel(cell, room, x, z, layout);
    // A longer throw to the low landing needs a stronger pool of light.
    if (cell.descent) cell.intensity *= 1 + 0.24 * cell.descent.depth;
    if (cell.light > 0 && room.circuit) cell.circuit = room.circuit;
    if (cell.light > 0 && site.reserve) cell.reserve = site.reserve;
    const lamp = lampsOf(layout, room, cell.wear).find(({ col, row }) => col === x && row === z);
    if (lamp) cell.lamp = lamp;
    if (!cell.descent) furnish(cell, room, x, z, layout);
  }
  return cell;
}

export function cellAt(maze: Maze | Layout, x: number, z: number) {
  return buildCell('at' in maze ? maze : createLayout(maze), x, z);
}

// Come out at a clear threshold in a distant wing on the ordinary floor plan.
// Wing boundaries always have openings. Prefer a long unobstructed sightline.
export function outlet(plan: Layout) {
  let best = -1;
  let at: readonly [number, number] = [0, 0];
  for (let row = -SPAN / 2; row > -1.5 * SPAN; row--) {
    for (let col = 2.5 * SPAN; col < 3.5 * SPAN; col++) {
      if (plan.at(col, row - 1).north === Edge.wall) continue;
      let length = 0;
      for (let z = row; z < row + 6; z++) {
        const site = plan.at(col, z);
        if (site.void || site.descent || site.pillar || cellAt(plan, col, z).props.length) break;
        length++;
        if (site.north === Edge.wall) break;
      }
      if (length > best) {
        best = length;
        at = [(col + 0.5) * CELL, row * CELL + 0.14];
      }
    }
    if (best > 0) break;
  }
  return at;
}

/** Cells are kept in squares this many to a side. */
const BLOCK = 16;
/** Squares either side of the origin that have a key. Past them a cell is built each time. */
const BLOCKS = 8192;

/**
 * Builds each cell once and hands it back after that. It serves the chunks being loaded and
 * the halo their light floods through, for as long as the layout stays as it is: make a new
 * one when the anteroom changes.
 */
export function createSampler(maze: Layout) {
  // A key made of both coordinates is too large for a small integer, and a map is slow to
  // hash those. So the map holds squares of cells under a small key, and most lookups find
  // the square they found last time.
  const blocks = new Map<number, (Cell | undefined)[]>();
  let block: (Cell | undefined)[] | undefined;
  let blockKey = -1;
  return (x: number, z: number) => {
    const bx = Math.floor(x / BLOCK);
    const bz = Math.floor(z / BLOCK);
    if (bx < -BLOCKS || bx >= BLOCKS || bz < -BLOCKS || bz >= BLOCKS) return buildCell(maze, x, z);
    const key = (bx + BLOCKS) * 2 * BLOCKS + bz + BLOCKS;
    if (key !== blockKey) {
      block = blocks.get(key);
      if (!block) {
        block = Array.from<Cell | undefined>({ length: BLOCK * BLOCK });
        blocks.set(key, block);
      }
      blockKey = key;
    }
    const at = (z - bz * BLOCK) * BLOCK + x - bx * BLOCK;
    return (block![at] ??= buildCell(maze, x, z));
  };
}
