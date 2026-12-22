// Floor lamps somebody carried in once the ceiling lights began to go. They stand in corners of
// ordinary rooms, more of them the further in, and run off a supply of their own, so a power cut
// leaves them lit.

import { quat, type Quat } from 'math';
import { CELL, Edge, rand, type Layout, type Room } from './layout.ts';

/** How high the bulb is, in metres from the floor. Keep in step with scripts/floor-lamp.py. */
export const BULB_HEIGHT = 1.305;
/** From the middle of a corner cell to the lamp each way, with room for the shade. */
const STAND = CELL / 2 - 0.32;

/** A lamp by its cell, and where it stands from the middle of it in metres. */
type Lamp = {
  col: number;
  row: number;
  x: number;
  z: number;
  /** For one that is sunk in the floor or a wall. */
  y?: number;
  rotation?: Quat;
  /** It falls over when somebody walks in. */
  tips?: boolean;
};

const known = new WeakMap<Room, readonly Lamp[]>();
const none: readonly Lamp[] = [];

/** The lamps of a room whose finishes are worn this far. */
export function lampsOf(layout: Layout, room: Room, wear: number): readonly Lamp[] {
  let lamps = known.get(room);
  if (!lamps) known.set(room, (lamps = placeLamps(layout, room, wear)));
  return lamps;
}

/** How far each way the chairs stand from a lamp that falls, and the least from a wall. */
const RING = 2.6;
const FROM_WALL = 0.85;

/**
 * Chairs left facing a lamp that falls over, each by its cell and from the middle of it in metres.
 * They are out of the way of its fall, and throw their shadows up the walls once it is down.
 */
export function chairsOf(layout: Layout, room: Room, wear: number) {
  const [lamp] = lampsOf(layout, room, wear);
  if (!lamp?.tips) return [];
  const chairs: { col: number; row: number; x: number; z: number; yaw: number }[] = [];
  // Where one goes along a side of the room, in metres from its corner.
  const at = {
    x: (lamp.col - room.x + 0.5) * CELL + lamp.x,
    z: (lamp.row - room.z + 0.5) * CELL + lamp.z,
  };
  const stand = (from: number, size: number, sign: number, roll: number) => {
    const to = from + sign * RING * (0.9 + 0.3 * roll);
    return Math.min(size * CELL - FROM_WALL, Math.max(FROM_WALL, to));
  };
  for (const [i, [sx, sz]] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ].entries()) {
    const roll = (salt: number) => rand(layout, room.x + i, room.z, salt);
    const x = stand(at.x, room.width, sx!, roll(613));
    const z = stand(at.z, room.length, sz!, roll(614));
    const col = Math.floor(x / CELL);
    const row = Math.floor(z / CELL);
    // None of them faces it quite straight.
    const yaw = Math.atan2(at.x - x, at.z - z) + (roll(615) - 0.5) * 0.7;
    chairs.push({
      col: room.x + col,
      row: room.z + row,
      x: x - (col + 0.5) * CELL,
      z: z - (row + 0.5) * CELL,
      yaw,
    });
  }
  return chairs;
}

/** Whether a room is flat all over, with nothing standing in it. */
function isOpen(layout: Layout, room: Room) {
  for (let z = room.z; z < room.z + room.length; z++) {
    for (let x = room.x; x < room.x + room.width; x++) {
      const site = layout.at(x, z);
      if (site.descent || site.void || site.pillar) return false;
      if (x < room.x + room.width - 1 && site.east !== Edge.open) return false;
      if (z < room.z + room.length - 1 && site.north !== Edge.open) return false;
    }
  }
  return true;
}

/**
 * Some of them came back in the wrong place: up to the waist in the carpet and leaning, or
 * straight out of a wall. The bulb is always inside the room. `sx` and `sz` are the way to the
 * corner it would stand in.
 */
function misplace(layout: Layout, col: number, row: number, sx: number, sz: number) {
  const roll = (salt: number) => rand(layout, col, row, salt);
  const kind = roll(620);
  if (kind >= 0.36) return undefined;
  const rotation = quat.create();
  if (kind < 0.2) {
    // It leans away from the corner, which keeps the shade clear of the walls.
    const lean = 0.14 + 0.36 * roll(621);
    const way = Math.atan2(-sx, -sz) + (roll(622) - 0.5) * 0.8;
    quat.setAxisAngle(rotation, [Math.cos(way), 0, -Math.sin(way)], lean);
    quat.rotateY(rotation, rotation, 2 * Math.PI * roll(623));
    return { y: -0.35 - 0.5 * roll(624), rotation };
  }
  // Its foot is on the far side of the wall, or in it.
  const alongX = roll(621) < 0.5;
  const out = alongX ? Math.atan2(-sx, 0) : Math.atan2(0, -sz);
  quat.setAxisAngle(
    rotation,
    [Math.cos(out), 0, -Math.sin(out)],
    Math.PI / 2 - 0.5 * (roll(622) - 0.35)
  );
  quat.rotateY(rotation, rotation, 2 * Math.PI * roll(623));
  const deep = CELL / 2 + 0.1 + 0.4 * roll(624);
  const aside = 0.75 * roll(625) + 0.05;
  return {
    x: sx * (alongX ? deep : aside),
    z: sz * (alongX ? aside : deep),
    y: 0.7 + 0.8 * roll(626),
    rotation,
  };
}

function placeLamps(layout: Layout, room: Room, wear: number): readonly Lamp[] {
  if (room.kind !== 'bay' && room.kind !== 'alcove' && room.kind !== 'waiting') return none;
  // The pile of carts and the seats on the ceiling have the light they need.
  if (room.cartWall !== undefined || (room.stage === 0 && room.crossings === 4)) return none;
  // Now and then one stands by itself out in a room with no other light in it.
  const { width, length } = room;
  if (Math.min(width, length) >= 3 && Math.max(width, length) >= 4 && wear >= 0.45) {
    if (rand(layout, room.x, room.z, 612) < 0.5 && isOpen(layout, room)) {
      // Well off the middle, one way or the other along each side.
      const place = (size: number, salt: number) => {
        const roll = rand(layout, room.x, room.z, salt);
        const off = Math.min(0.17 * size * CELL, 1.9) * (0.75 + 0.5 * ((roll * 2) % 1));
        return (size * CELL) / 2 + (roll < 0.5 ? -off : off);
      };
      const x = place(width, 616);
      const z = place(length, 617);
      const col = Math.floor(x / CELL);
      const row = Math.floor(z / CELL);
      return [
        {
          col: room.x + col,
          row: room.z + row,
          x: x - (col + 0.5) * CELL,
          z: z - (row + 0.5) * CELL,
          tips: true,
        },
      ];
    }
  }
  if (wear < 0.3 || rand(layout, room.x, room.z, 610) > (wear - 0.15) * 0.8) return none;

  const lamps: Lamp[] = [];
  const far = room.z + room.length - 1;
  for (const row of [far, room.z]) {
    // Boxes are left in the near corners of a bay.
    if (row === room.z && room.kind === 'bay') continue;
    for (const col of [room.x, room.x + room.width - 1]) {
      const site = layout.at(col, row);
      const west = col === room.x;
      const side = west ? layout.at(col - 1, row).east : site.east;
      const back = row === far ? site.north : layout.at(col, row - 1).north;
      if (side !== Edge.wall || back !== Edge.wall || site.descent || site.void) continue;
      const sx = west ? -1 : 1;
      const sz = row === far ? 1 : -1;
      lamps.push({ col, row, x: sx * STAND, z: sz * STAND, ...misplace(layout, col, row, sx, sz) });
    }
  }
  if (lamps.length < 2) return lamps;
  // One is enough, except in a room too large for it.
  const first = Math.floor(rand(layout, room.x, room.z, 611) * lamps.length);
  const picked = [lamps[first]!];
  if (room.width * room.length > 30) picked.push(lamps[(first + 1) % lamps.length]!);
  return picked;
}
