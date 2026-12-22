import { blueEntrance, OFFICE_BACK } from './bedroom.ts';
import { LAST, attemptRow, CELL, FIRST_ATTEMPT, REPEAT, SPAN } from './config.ts';
import { forget } from './forgotten.ts';
import type { Place } from '../dome/plan.ts';
import { shapeRoom, type Descent } from './floors.ts';
export { CELL, FIRST_ATTEMPT, REPEAT, SPAN };

/** A ceiling at its usual height, and the ceiling of a hall. */
export const CEILING_HEIGHT = 2.7;
export const HALL_HEIGHT = 8.4;
export const Edge = { open: 0, wall: 1, doorway: 2 } as const;
export type Edge = (typeof Edge)[keyof typeof Edge];
export const SIDES = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const;
export type Maze = { seed: number; returned?: boolean };
/** The row ahead of the office where the forgetting starts. */
export const AHEAD = -3;
export const cellKey = (x: number, z: number) => (x + 33554432) * 67108864 + (z + 33554432);

// The same mixing function the shaders use, so both can tell the same lies about a place
function pcg(value: number): number {
  const state = (Math.imul(value, 747796405) + 2891336453) >>> 0;
  const word = Math.imul((state >>> ((state >>> 28) + 4)) ^ state, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

/** A whole number from 0 to 2^32 that depends on the seed, a place and a purpose. */
export function hash(maze: Maze, x: number, z: number, salt: number): number {
  return pcg((pcg((pcg((maze.seed ^ salt) >>> 0) + (x | 0)) >>> 0) + (z | 0)) >>> 0);
}

/** The same as a number from 0 to 1. */
export const rand = (maze: Maze, x: number, z: number, salt: number) =>
  hash(maze, x, z, salt) / 4294967296;

export const themes = [
  'office',
  'waiting',
  'tunnel',
  'gallery',
  'atrium',
  'garden',
  'horizon',
] as const;
export const anterooms = ['empty', 'records', 'hall', 'waiting'] as const;
type Anteroom = (typeof anterooms)[number];
type Kind =
  | (typeof themes)[number]
  | 'bay'
  | 'passage'
  | 'alcove'
  | 'anteroom'
  | 'relay'
  | 'planter'
  | 'chroma'
  | 'television'
  | 'memory';
export type Room = {
  x: number;
  z: number;
  width: number;
  length: number;
  kind: Kind;
  variant: number;
  stage: number;
  /** The room origin identifies its lighting circuit. Zero skips local outages. */
  circuit: number;
  /** Fewest open room boundaries to the landmark in this wing. */
  crossings: number;
  /** Behind the office, how many times the place has tried to remember it before this. */
  attempt?: number;
  /** Column of the first of two wall panels behind the shopping carts. */
  cartWall?: number;
};
/** The single north wall with light coming through its doorway. */
export type Threshold = { col: number; row: number };
export type Site = {
  room: Room;
  east: Edge;
  north: Edge;
  pillar: boolean;
  /** Only the cell holding the set. */
  television?: boolean;
  void: boolean;
  reserve?: number;
  descent?: Descent;
  roof?: number;
  /** How much of it is forgotten, once the place has begun to forget. */
  forgotten?: number;
  /** Past being rooms: one high hall, its ceiling all the way up. */
  hall?: boolean;
  /** Neither floor nor ceiling is left. `dome` is what stands there, on the cell it is centred on. */
  clear?: boolean;
  dome?: Place;
};
export const sector = (cell: number) => Math.floor((cell + SPAN / 2) / SPAN);
export const centre = (start: number, size: number) => start + Math.floor(size / 2);
/** The last ceiling panel and the desk below it share the regular two-cell light grid. */
export const underPanel = (room: Room, x: number, z: number) =>
  x === 2 * Math.round(centre(room.x, room.width) / 2) &&
  z === 2 * Math.round(centre(room.z, room.length) / 2);
/** Whether a wing is one of those where the place remembers. They widen as they go back. */
const remembers = (sx: number, sz: number) => sz >= 2 && Math.abs(sx) < sz;
type Link = {
  a: Room;
  b: Room;
  vertical: boolean;
  line: number;
  start: number;
  end: number;
  open: boolean;
};

/**
 * A wing of the same room over and over, with a corridor along two sides of each. The way
 * through it runs straight from the door of one to the door behind it.
 */
function buildMemories(maze: Maze, sx: number, sz: number, endless = false) {
  const left = sx * SPAN - SPAN / 2,
    back = sz * SPAN - SPAN / 2;
  const rooms: Room[] = [];
  const sites: Site[] = [];
  const at = (x: number, z: number) => sites[(z - back) * SPAN + x - left]!;
  const fill = (x: number, z: number, width: number, length: number, kind: Kind, attempt: number) => {
    const room: Room = {
      x,
      z,
      width,
      length,
      kind,
      stage: 1,
      circuit: 0,
      variant: hash(maze, x, z, 900) % 65536,
      crossings: 1,
      attempt: endless ? LAST : Math.max(0, attempt),
    };
    rooms.push(room);
    for (let dz = 0; dz < length; dz++)
      for (let dx = 0; dx < width; dx++)
        sites[(z - back + dz) * SPAN + x - left + dx] = {
          room,
          east: dx === width - 1 ? Edge.wall : Edge.open,
          north: dz === length - 1 ? Edge.wall : Edge.open,
          pillar: false,
          void: false,
        };
    return room;
  };
  const first = (back - FIRST_ATTEMPT) / REPEAT;
  const rowOf = endless ? (n: number) => FIRST_ATTEMPT + REPEAT * n : attemptRow;
  for (let attempt = first; attempt < first + SPAN / REPEAT; attempt++) {
    const z = rowOf(attempt);
    const cross = rowOf(attempt + 1) - 1;
    for (let x = left; x < left + SPAN; x += REPEAT) {
      fill(x, z, 1, cross - z + 1, 'passage', attempt);
      fill(x + 1, z, REPEAT - 1, cross - z, 'memory', attempt);
      fill(x + 1, cross, REPEAT - 1, 1, 'passage', attempt);
      const middle = x + REPEAT / 2;
      at(x, cross).north = Edge.open;
      at(x, cross).east = at(x + REPEAT - 1, cross).east = Edge.open;
      at(middle, cross - 1).north = at(middle, cross).north = Edge.doorway;
    }
  }
  const middle = SPAN / 2 / REPEAT - 0.5;
  const anchor = rooms.find(
    (r) => r.kind === 'memory' && r.x === left + middle * REPEAT + 1 && r.z === rowOf(first + middle)
  )!;
  anchor.crossings = 0;
  return { at, rooms, anchor };
}

function buildWing(maze: Maze, sx: number, sz: number, anteroom: Anteroom, placeTelevision: boolean) {
  const left = sx * SPAN - SPAN / 2,
    back = sz * SPAN - SPAN / 2;
  let sequence = 0;
  const roll = () => rand(maze, sx, sz, 1000 + sequence++);
  const range = (min: number, max: number) => min + Math.floor(roll() * (max - min + 1));
  const radius = Math.max(Math.abs(sx), Math.abs(sz));
  const stage = radius < themes.length ? radius : range(1, themes.length - 1);
  const kind = themes[stage]!;
  const rooms: Room[] = [];
  const sites: Site[] = [];
  const at = (x: number, z: number) => sites[(z - back) * SPAN + x - left]!;
  const fill = (x: number, z: number, width: number, length: number, kind: Kind) => {
    // Use a separate roll so the floor plan and its circuits survive regeneration.
    const intermittent = kind !== 'office' && kind !== 'anteroom' && rand(maze, x, z, 801) < 0.25;
    const circuit = intermittent || kind === 'relay' ? cellKey(x, z) : 0;
    const room = {
      x,
      z,
      width,
      length,
      kind,
      stage,
      circuit,
      variant: range(0, 65535),
      crossings: Infinity,
    };
    rooms.push(room);
    for (let dz = 0; dz < length; dz++)
      for (let dx = 0; dx < width; dx++) {
        sites[(z - back + dz) * SPAN + x - left + dx] = {
          room,
          east: dx === width - 1 ? Edge.wall : Edge.open,
          north: dz === length - 1 ? Edge.wall : Edge.open,
          pillar: false,
          void: false,
        };
      }
    return room;
  };

  // Leave a recognizable place somewhere inside each wing. Which side
  // leads to it and how many other rooms you pass changes with the cuts.
  const size = kind === 'gallery' || kind === 'horizon' ? range(10, 14) : range(5, 8);
  // The office door stays on the original wall. The other three walls recede.
  const officeSize = maze.returned ? 5 : 3;
  const w = kind === 'office' ? officeSize : kind === 'tunnel' ? 7 : size;
  const h = kind === 'office' ? officeSize : kind === 'tunnel' ? 9 : range(5, Math.min(size + 1, 11));
  const ax =
    kind === 'office'
      ? -Math.floor(w / 2)
      : kind === 'tunnel'
        ? sx * SPAN - 3
        : left + range(3, SPAN - w - 3);
  const az =
    kind === 'office' ? -2 : kind === 'tunnel' ? sz * SPAN - 4 : back + range(3, SPAN - h - 3);
  const anchor = fill(ax, az, w, h, kind);

  function divide(x: number, z: number, width: number, length: number) {
    const long = Math.max(width, length),
      short = Math.min(width, length);
    // The bay straight ahead needs two side aisles and at least four rows.
    const entrance = kind === 'office' && x === ax && z + length === az;
    if (entrance && maze.returned) {
      fill(x, az - 6, width, 6, 'relay');
      fill(x, z, width, length - 6, 'passage');
      return;
    }
    if (long <= 4 || (long <= 8 && (short === 1 || width * length <= range(12, 34)))) {
      const type =
        short === 1 ? 'passage' : short > 2 && long < 6 && roll() < 0.34 ? 'alcove' : 'bay';
      fill(x, z, width, length, entrance ? 'anteroom' : type);
      return;
    }
    const alongX = width === length ? roll() < 0.5 : width > length;
    // Occasional full-length strips connect several rooms along one side.
    const cut =
      short >= 3 && roll() < (stage === 2 ? 0.45 : 0.21)
        ? roll() < 0.5
          ? 1
          : long - 1
        : range(2, long - 2);
    if (alongX) {
      divide(x, z, cut, length);
      divide(x + cut, z, width - cut, length);
    } else {
      const split = entrance ? Math.min(cut, length - 4) : cut;
      divide(x, z, width, split);
      divide(x, z + split, width, length - split);
    }
  }
  const across = roll() < 0.5 && kind !== 'office';
  divide(left, across ? az : back, ax - left, across ? h : SPAN);
  divide(ax + w, across ? az : back, left + SPAN - ax - w, across ? h : SPAN);
  divide(across ? left : ax, back, across ? SPAN : w, az - back);
  divide(across ? left : ax, az + h, across ? SPAN : w, back + SPAN - az - h);

  // Each shared stretch of wall is a possible connection.
  const links: Link[] = [];
  const cut = (vertical: boolean, line: number, along: number, edge: Edge) => {
    if (vertical) at(line - 1, along).east = edge;
    else at(along, line - 1).north = edge;
  };
  for (const vertical of [true, false]) {
    const origin = vertical ? left : back;
    const base = vertical ? back : left;
    const read = (line: number, along: number) =>
      vertical ? at(line, along).room : at(along, line).room;
    for (let line = origin + 1; line < origin + SPAN; line++) {
      for (let start = base; start < base + SPAN;) {
        const a = read(line - 1, start),
          b = read(line, start);
        let end = start + 1;
        while (end < base + SPAN && read(line - 1, end) === a && read(line, end) === b) end++;
        if (a !== b) links.push({ a, b, vertical, line, start, end, open: false });
        start = end;
      }
    }
    // The west and south edges of the adjacent wings use these same cells.
    for (let j = 0; j < 3; j++) {
      const offset = base + 1 + j * 6 + range(0, 3);
      cut(vertical, origin + SPAN, offset, Edge.open);
      if (roll() < 0.4) cut(vertical, origin + SPAN, offset + 1, Edge.open);
    }
    // What is remembered next door is entered by its own doors.
    if (!vertical && remembers(sx, sz + 1)) {
      for (let along = base; along < base + SPAN; along++) {
        const door = (along - base) % REPEAT === REPEAT / 2;
        cut(vertical, origin + SPAN, along, door ? Edge.doorway : Edge.wall);
      }
    }
  }
  const components = new Map(rooms.map((room, i) => [room, i]));
  const neighbors = new Map(rooms.map((room) => [room, new Array<Room>()]));
  function join(link: Link, position?: number) {
    const { a, b, vertical, line, start, end } = link;
    const group = components.get(a)!;
    const other = components.get(b)!;
    if (position === undefined && group !== other)
      for (const room of rooms) if (components.get(room) === other) components.set(room, group);
    neighbors.get(a)!.push(b);
    neighbors.get(b)!.push(a);
    link.open = true;
    const framed =
      position !== undefined || ((a.kind === 'alcove' || b.kind === 'alcove') && roll() < 0.44);
    const span = framed ? 1 : Math.min(end - start, roll() < 0.62 ? 1 : range(2, 3));
    const from = position ?? range(start, end - span);
    for (let i = from; i < from + span; i++)
      cut(vertical, line, i, framed ? Edge.doorway : Edge.open);
  }
  const ordinary: Link[] = [];
  for (const link of links) {
    if ((kind === 'office' || kind === 'tunnel') && (link.a === anchor || link.b === anchor)) {
      // The office opens only toward the anteroom. The tunnel needs both ends.
      if (link.vertical || (kind === 'office' && link.line !== az)) continue;
      const door = kind === 'office' ? 0 : ax + (anchor.variant % 2 === 0 ? 0 : 6);
      if (link.start <= door && link.end > door) join(link, door);
    } else ordinary.push(link);
  }
  // Connect every room, then break up cul-de-sacs and leave cross routes.
  for (let i = ordinary.length - 1; i > 0; i--) {
    const j = range(0, i);
    [ordinary[i], ordinary[j]] = [ordinary[j]!, ordinary[i]!];
  }
  for (const link of ordinary) if (components.get(link.a) !== components.get(link.b)) join(link);
  for (const link of ordinary) {
    if (
      !link.open &&
      (neighbors.get(link.a)!.length < 2 || neighbors.get(link.b)!.length < 2 || roll() < 0.29)
    )
      join(link);
  }

  // Count after opening the shortcuts. A loop back to the same room should
  // always reach the same threshold, whichever branch the player took.
  anchor.crossings = 0;
  const queue: Room[] = [anchor];
  for (const room of queue) {
    for (const next of neighbors.get(room)!) {
      if (next.crossings !== Infinity) continue;
      next.crossings = room.crossings + 1;
      queue.push(next);
    }
  }

  // Close a room off behind door frames. Keep each connection to a neighbouring room and
  // leave the wing perimeter untouched.
  const enclose = (room: Room) => {
    for (const { a, b, open, vertical, line, start, end } of ordinary) {
      if (!open || (a !== room && b !== room)) continue;
      const door = centre(start, end - start);
      for (let i = start; i < end; i++) cut(vertical, line, i, i === door ? Edge.doorway : Edge.wall);
    }
  };

  // Revisit the office plant on its own, a few rooms later. The smallest
  // two-cell-wide bay leaves a lane on either side without an extra roll.
  if (kind === 'office') {
    const [planter] = queue
      .filter(
        (r) =>
          r.kind === 'bay' &&
          r.crossings >= 3 &&
          Math.min(r.width, r.length) === 2 &&
          Math.max(r.width, r.length) <= 4
      )
      .sort((a, b) => a.width * a.length - b.width * b.length);
    if (planter) {
      planter.kind = 'planter';
      // A familiar door frame gives the tree its scale.
      enclose(planter);
    }
  }

  for (const room of rooms) {
    const { x, z, width, length } = room;
    shapeRoom(room, at);
    if (room.kind === 'relay') {
      // A long framed view into the next passage, even when all the side bays go dark.
      for (let col = x; col < x + width; col++)
        at(col, z - 1).north = col === 0 ? Edge.doorway : Edge.wall;
      for (let row = z; row < z + length - 1; row += 2) {
        at(-1, row).pillar = at(0, row).pillar = true;
      }
    }
    if (room.kind === 'anteroom') {
      // Never cut the perimeter or consume a random number here. All four
      // interiors have the same exits and the same maze beyond them.
      const middle = centre(x, width);
      // Keep a weak panel behind the partition and, where the plan allows
      // it, a second one around the corner in an adjoining bay.
      const behind = z + length - 4;
      at(middle, behind).reserve = 0.18;
      for (const row of [behind, behind + 2, behind - 2]) {
        if (row < z) continue;
        if (at(x + width - 1, row).east !== Edge.wall) {
          at(x + width, row).reserve = 0.14;
          break;
        }
        if (at(x - 1, row).east !== Edge.wall) {
          at(x - 1, row).reserve = 0.14;
          break;
        }
      }
      if (anteroom === 'hall') {
        at(middle, z).north = Edge.wall;
        for (let row = z; row < z + length - 1; row += 2) {
          at(middle - 1, row).pillar = at(middle, row).pillar = true;
        }
      } else {
        const partition = z + length - (anteroom === 'waiting' ? 4 : 3);
        at(middle, partition).north = Edge.wall;
        if (anteroom === 'records') at(middle - 1, partition).north = Edge.wall;
      }
    }
    if (room.kind === 'gallery') {
      for (let dx = 1; dx < width - 1; dx += 2)
        for (let dz = 1; dz < length - 1; dz += 2) at(x + dx, z + dz).pillar = true;
    }
    // Alternate short returns in long, two-cell bays. Each leaves a full
    // lane around its tip and space to switch sides before the next one.
    if (room.kind === 'bay' && Math.min(width, length) === 2 && at(x, z).roof && room.variant & 8) {
      const alongX = width > length;
      for (let i = 2; i < Math.max(width, length) - 1; i += 2) {
        const lane = (i / 2 + room.variant) % 2;
        cut(alongX, (alongX ? x : z) + i, (alongX ? z : x) + lane, Edge.wall);
      }
    }
    if (room.kind !== 'bay' || Math.min(width, length) < 3) continue;
    // A partition stops short of one or both ends. It never divides a
    // room completely, even when the nearest entrance is around a corner.
    if (roll() < 0.68) {
      const vertical = width > length;
      const line = (vertical ? x : z) + range(1, (vertical ? width : length) - 1);
      const base = vertical ? z : x;
      const from = range(0, 1);
      const end = (vertical ? length : width) - (from ? range(0, 1) : 1);
      for (let j = from; j < end; j++) cut(vertical, line, base + j, Edge.wall);
    } else {
      at(x + range(0, width - 2), z + range(0, length - 2)).pillar = true;
    }
  }
  // Choose once, after the partitions and stairs are in. Keep a full cell
  // clear at each end of the pile and a lane in front of it.
  if (kind === 'office') {
    for (const room of queue) {
      const { x, z, width, crossings } = room;
      if (room.kind !== 'bay' || crossings < 4 || z === back || at(x, z).roof) continue;
      for (let i = x + 1; i < x + width - 2; i++) {
        if (at(i, z - 1).north !== Edge.wall || at(i + 1, z - 1).north !== Edge.wall) continue;
        if (at(i - 1, z).east || at(i, z).east || at(i + 1, z).east) continue;
        if (at(i, z).north || at(i + 1, z).north || at(i, z + 1).east || at(i, z).pillar) continue;
        room.cartWall = i;
        break;
      }
      if (room.cartWall !== undefined) break;
    }
  }
  // Leave all the entrances, but clear partitions, pillars and changes of level.
  const clearBay = (room: Room) => {
    const { x, z, width, length } = room;
    for (let dz = 0; dz < length; dz++)
      for (let dx = 0; dx < width; dx++) {
        const site = at(x + dx, z + dz);
        site.roof = site.descent = undefined;
        if (dx < width - 1) site.east = Edge.open;
        if (dz < length - 1) site.north = Edge.open;
        if (dx < width - 1 && dz < length - 1) site.pillar = false;
      }
    enclose(room);
  };
  const insideWing = (r: Room) =>
    r.x > left && r.z > back && r.x + r.width < left + SPAN && r.z + r.length < back + SPAN;

  // A set on a trolley, facing into a dark bay. Pick a solid stretch of
  // the south wall between the doorways that enclose() will leave there.
  if (placeTelevision) {
    // On the second ring, prefer a bay on the approach from the office.
    const distance = (room: Room) => Math.hypot(centre(room.x, room.width), room.z + 3);
    const candidates = radius === 0 ? queue : [...queue].sort((a, b) => distance(a) - distance(b));
    for (const room of candidates) {
      if (
        room.kind !== 'bay' ||
        room.cartWall !== undefined ||
        !insideWing(room) ||
        room.crossings < (radius === 0 ? 3 : 1) ||
        Math.min(room.width, room.length) < 3 ||
        neighbors.get(room)!.some((r) => r.cartWall !== undefined)
      )
        continue;
      const col = room.x + (room.variant % 2 ? 1 : room.width - 2);
      if (
        ordinary.some(
          (l) =>
            l.open && !l.vertical && l.line === room.z && centre(l.start, l.end - l.start) === col
        )
      )
        continue;
      room.kind = 'television';
      room.circuit = 0;
      clearBay(room);
      at(col, room.z).television = true;
      break;
    }
  }
  // A side exit can reach a neighbouring wing almost immediately. Keep the
  // whole opening free of colour, then ease it in one ring further out.
  const chromaChance = radius < 2 ? 0 : radius === 2 ? 0.2 : 0.95;
  if (rand(maze, sx, sz, 811) < chromaChance) {
    // Door frames keep the colour inside, so avoid the wing's edge and
    // any wall shared with the carts.
    const [chroma] = queue
      .filter(
        (r) =>
          r.kind === 'bay' &&
          r.cartWall === undefined &&
          neighbors.get(r)!.every((next) => next.cartWall === undefined) &&
          r.crossings >= 3 &&
          Math.min(r.width, r.length) >= 4 &&
          r.width * r.length >= 20 &&
          insideWing(r)
      )
      .sort((a, b) => b.width * b.length - a.width * a.length);
    if (chroma) {
      chroma.kind = 'chroma';
      // Every tube is on the one circuit, which is how they change together.
      chroma.circuit = cellKey(chroma.x, chroma.z);
      clearBay(chroma);
    }
  }
  if (kind === 'tunnel') {
    // Matched U-bends hidden inside the plan. Each has one real entrance.
    const leg = (dx: number, dz: number) =>
      Math.abs(dz) >= 2 && (Math.abs(dz) === 2 || Math.abs(dx) === 3);
    for (let dz = -4; dz <= 4; dz++)
      for (let dx = -3; dx <= 3; dx++) {
        const site = at(ax + dx + 3, az + dz + 4);
        site.void = !leg(dx, dz);
        if (dx < 3 && leg(dx, dz) !== leg(dx + 1, dz)) site.east = Edge.wall;
        if (dz < 4 && leg(dx, dz) !== leg(dx, dz + 1)) site.north = Edge.wall;
      }
  }
  return { at, rooms, anchor };
}

/** Cache only the neighborhood being streamed. A discarded wing regenerates exactly. */
export function createLayout(maze: Maze) {
  const cache = new Map<string, ReturnType<typeof buildWing>>();
  let anteroom: Anteroom = 'empty';
  let finalRoom: Room | undefined;
  let bedroom = false;
  let landing = false;
  let entrance: ReturnType<typeof blueEntrance> | undefined;
  let revealed: Room | undefined;
  let forgets = false;
  const forgotten = new Map<number, { from: Site; site: Site }>();
  // One set in the entire maze. Try the office wing one time in five.
  // Otherwise try the adjacent wings in seed order, with the diagonals as
  // a fallback. Pick before streaming, so approaching from a different side
  // or forgetting an old wing never moves the sound.
  const wings: [number, number][] = [
    [0, -1],
    [-1, 0],
    [1, 0],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];
  const order = ([x, z]: [number, number]) => Math.abs(x) + Math.abs(z) + rand(maze, x, z, 813);
  wings.sort((a, b) => order(a) - order(b));
  if (rand(maze, 0, 0, 812) < 0.2) wings.unshift([0, 0]);
  let televisionWing: string | undefined;
  for (const [sx, sz] of wings) {
    const plan = buildWing(maze, sx, sz, anteroom, true);
    const key = sx + ',' + sz;
    cache.set(key, plan);
    if (plan.rooms.some((room) => room.kind === 'television')) {
      televisionWing = key;
      break;
    }
  }

  // Nearly every question is about the wing the one before it was about.
  let last: ReturnType<typeof buildWing> | undefined;
  let lastX = 0;
  let lastZ = 0;
  function wing(sx: number, sz: number) {
    if (last && sx === lastX && sz === lastZ) return last;
    const key = sx + ',' + sz;
    let plan = cache.get(key);
    if (!plan) {
      plan =
        finalRoom || remembers(sx, sz)
          ? buildMemories(maze, sx, sz, !!finalRoom)
          : buildWing(maze, sx, sz, anteroom, key === televisionWing);
      if (cache.size >= 36) cache.delete(cache.keys().next().value!);
      cache.set(key, plan);
    }
    last = plan;
    lastX = sx;
    lastZ = sz;
    return plan;
  }
  const remembered = (x: number, z: number) => wing(sector(x), sector(z)).at(x, z);
  return {
    seed: maze.seed,
    returned: !!maze.returned,
    wing,
    /** As it was before anything was forgotten. */
    remembered,
    get finalRoom() {
      return finalRoom;
    },
    get blueDoor() {
      return entrance?.door;
    },
    get entrance() {
      return entrance;
    },
    get landing() {
      return landing;
    },
    get bedroom() {
      return bedroom;
    },
    repeat(room: Room) {
      finalRoom = room;
      cache.clear();
      last = undefined;
    },
    lightDoor(door: Threshold) {
      entrance ??= blueEntrance(remembered, door);
    },
    comeHome(joined = false) {
      bedroom = true;
      landing = joined;
      entrance = undefined;
    },
    leaveHome() {
      bedroom = landing = false;
    },
    /** As it is now, with whatever has been forgotten gone. */
    at(x: number, z: number): Site {
      const site = remembered(x, z);
      if (entrance) {
        // Only the selected doorway enters this room. Close the far side
        // to the next row of copies, even when approaching from the north.
        const { room, door } = entrance;
        if (x === door.col && z !== door.row && (z === room.z - 1 || z === room.z + room.length - 1))
          return { ...site, north: Edge.wall };
        if (site.room.x === room.x && site.room.z === room.z)
          return { ...site, void: true, clear: true };
      }
      if (landing) {
        if (z >= OFFICE_BACK)
          return {
            room: site.room,
            void: true,
            clear: true,
            east: Edge.open,
            north: Edge.open,
            pillar: false,
          };
        if (x === 0 && z === OFFICE_BACK - 1) return { ...site, north: Edge.doorway };
      }
      // Beyond the relay the returned maze opens up toward the dome. Leave
      // the other side intact so the remembering rooms can be found again.
      if (!forgets && (!maze.returned || finalRoom || z >= -SPAN / 2)) return site;
      // Whoever compares two answers about a place has to be given the same one.
      const key = cellKey(x, z);
      let left = forgotten.get(key);
      if (left?.from !== site) {
        left = { from: site, site: forget(maze, site, x, z, remembered) };
        if (forgotten.size > 40000) forgotten.clear();
        forgotten.set(key, left);
      }
      return left.site;
    },
    get anteroom() {
      return anteroom;
    },
    get revealed() {
      return revealed;
    },
    reveal(room: Room) {
      revealed = room;
    },
    /** Whether the place has begun to forget. */
    get forgets() {
      return forgets;
    },
    get hasDomes() {
      return forgets || (!!maze.returned && !finalRoom);
    },
    forget() {
      if (finalRoom) {
        finalRoom = entrance = undefined;
        cache.clear();
        last = undefined;
      }
      forgets = true;
    },
    cycleAnteroom() {
      anteroom = anterooms[(anterooms.indexOf(anteroom) + 1) % anterooms.length]!;
      cache.delete('0,0');
      last = undefined;
    },
  };
}
export type Layout = ReturnType<typeof createLayout>;
