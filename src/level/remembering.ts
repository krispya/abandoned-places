// The wing behind the office, where the place tries to remember the room you woke in. It gets
// as far as the end of the room and starts again, each time from the last attempt and not from
// the room itself, so what one copy has wrong the next has a little more wrong. Then objects
// lose their detail, and once there is little left to be right about, new things grow from it.
//
// One chair is never wrong. In the last room only it and the clock remain.

import { quat, vec3, type Quat } from 'math';
import { type MaterialName, type ModelName, type Tone, type Vector } from './catalog.ts';
import { ATTEMPTS, LAST } from './config.ts';
import { CELL, cellKey, hash, rand, type Layout, type Maze, type Room } from './layout.ts';
import type { Prop } from './maze.ts';

const pi = Math.PI;

/** The attempts on which it goes another step from memory. */
const PLAIN = 7;
const GROWS = 9;
/** The attempt on which every colour is suddenly the same wrong one. */
export const WRONG = 10;
export { LAST };

type Finish = { floor: MaterialName; wall: MaterialName; ceiling: MaterialName };

/** The one colour a place comes back in, all at once, after getting it nearly right for so long. */
const wrongColor = (maze: Maze) => (['Red', 'Blue', 'Green'] as const)[hash(maze, 0, 0, 961) % 3]!;

/** What an attempt is papered, carpeted and lined with. */
export function surfacesOf(maze: Maze, attempt: number): Finish {
  // By the last one there is no colour at all.
  if (attempt >= LAST) return { wall: 'plainBone', floor: 'plainBone', ceiling: 'plainBone' };
  if (attempt >= WRONG) {
    const all = `plain${wrongColor(maze)}` as const;
    return { wall: all, floor: all, ceiling: all };
  }
  // The paper goes first, then the carpet, then the tiles overhead.
  return {
    wall:
      attempt < 3
        ? 'wallpaper'
        : attempt < 5
          ? 'wallpaperFaint'
          : attempt < PLAIN
            ? 'wallpaperFainter'
            : 'plainStraw',
    floor: attempt < PLAIN + 1 ? 'carpet' : 'plainUmber',
    ceiling: attempt < PLAIN + 2 ? 'ceiling' : 'plainCream',
  };
}

export const heightOf = (room: Room) => {
  const more = room.attempt! - LAST;
  if (more <= 0) return ATTEMPTS[room.attempt!]![1];
  // Even when there is nothing left to lose, the ceiling still bears down and recedes.
  return more % 3 === 0 ? 2.25 : 2.7 + Math.min(3.5, more * 0.44);
};

type Piece = [shape: 'block' | 'drum' | 'ball', center: Vector, size: Vector];
/** What is left of each object once its detail is gone, in metres in its own space. */
const forms: Partial<Record<ModelName, [Tone, Piece[]]>> = {
  desk: [
    'Dark',
    [
      ['block', [0, 0.76, 0], [2, 0.06, 0.95]],
      ['block', [-0.72, 0.37, 0], [0.5, 0.73, 0.85]],
      ['block', [0.72, 0.37, 0], [0.5, 0.73, 0.85]],
    ],
  ],
  chair: [
    'Dark',
    [
      ['block', [0, 0.23, 0.04], [0.42, 0.46, 0.42]],
      ['block', [0, 0.65, -0.18], [0.42, 0.42, 0.06]],
    ],
  ],
  shelves: [
    'Dark',
    [
      ['block', [0, 0.1, 0], [1, 0.05, 0.42]],
      ['block', [0, 0.61, 0], [1, 0.05, 0.42]],
      ['block', [0, 1.12, 0], [1, 0.05, 0.42]],
      ['block', [0, 1.63, 0], [1, 0.05, 0.42]],
      ['block', [-0.48, 0.9, 0], [0.05, 1.8, 0.42]],
      ['block', [0.48, 0.9, 0], [0.05, 1.8, 0.42]],
    ],
  ],
  cardboardBox: ['Cream', [['block', [0, 0.17, 0.03], [0.38, 0.34, 0.52]]]],
  pot: ['Dark', [['drum', [0, 0.17, 0], [0.42, 0.42, 0.34]]]],
  tree: [
    'Leaf',
    [
      ['drum', [0, 0.4, 0], [0.07, 0.07, 0.8]],
      ['ball', [0, 1.15, 0], [0.95, 0.95, 0.95]],
    ],
  ],
  calathea: ['Leaf', [['ball', [0, 0.25, 0], [0.4, 0.45, 0.4]]]],
};

/** An object of the room, from the middle of the room in metres. */
type Kept = Prop & { y: number };

const turned = (prop: Prop): Quat => {
  if (prop.rotation) return prop.rotation;
  const rotation = quat.setAxisAngle(quat.create(), [0, 1, 0], prop.yaw ?? 0);
  return prop.roll ? quat.rotateZ(rotation, rotation, prop.roll) : rotation;
};

/** The chair on the right as you face into the copy, always in the same place. */
export const isKeptChair = (prop: Prop) => prop.name === 'chair' && prop.x < 0;

/** The drum in the file lies on its side. */
const UPRIGHT = quat.setAxisAngle(quat.create(), [1, 0, 0], pi / 2);

function simplify(prop: Kept, whole: boolean, halfDepth: number, color?: Tone): Prop[] {
  const form = forms[prop.name];
  if (!form) return [prop];
  const [own, pieces] = form;
  const tone = color ?? own;
  const rotation = turned(prop);
  const scale = prop.scale ?? 1;
  const axes = prop.stretch ?? [scale, scale, scale];
  // First the parts of it, then only the largest one.
  const largest = (p: Piece) => p[2][0] * p[2][1] * p[2][2];
  const kept = whole ? [pieces.reduce((a, b) => (largest(b) > largest(a) ? b : a))] : pieces;
  return kept.map(([shape, center, size]) => {
    const at = vec3.multiply(vec3.create(), center, axes);
    vec3.transformQuat(at, at, rotation);
    const stretch = vec3.multiply(vec3.create(), size, axes);
    // A leaning fragment can reach well beyond its original footprint. Keep the entire
    // piece on its side of the aisle and out of the passage beyond the wall.
    const orientation = shape === 'drum' ? quat.multiply(quat.create(), rotation, UPRIGHT) : rotation;
    const inverse = quat.conjugate(quat.create(), orientation);
    const extent = (axis: Vector) => {
      const [x, y, z] = vec3.transformQuat(axis, axis, inverse);
      return (Math.abs(x) * stretch[0] + Math.abs(y) * stretch[1] + Math.abs(z) * stretch[2]) / 2;
    };
    const radius = extent([1, 0, 0]);
    const side = Math.sign(prop.x);
    const x = Math.max(LANE + radius, side * (prop.x + at[0]));
    const end = halfDepth - extent([0, 0, 1]);
    return {
      name: `${shape}${tone}` as ModelName,
      x: side * Math.min(HALF_OFFICE - radius, x),
      y: prop.y + at[1],
      z: Math.min(end, Math.max(-end, prop.z + at[2])),
      rotation: orientation,
      stretch,
      solid: prop.solid,
    };
  });
}

/** Something that was never in the room, grown out of what was. */
function grow(
  kind: number,
  x: number,
  z: number,
  size: number,
  roll: (salt: number) => number,
  color?: Tone
): Prop[] {
  const start = roll(1) * 2 * pi + 0.7 * size;
  const about = (angle: number, lean: number) => {
    const rotation = quat.setAxisAngle(quat.create(), [0, 1, 0], angle);
    return quat.rotateX(rotation, rotation, lean);
  };
  const made: Prop[] = [];
  const around = (radius: number, angle: number) => ({
    x: x + radius * Math.sin(angle),
    z: z + radius * Math.cos(angle),
    solid: false,
  });
  switch (kind) {
    case 0:
      // Chairs open like a flower, back to back.
      for (let ring = 0; ring < 2 + size; ring++) {
        const count = Math.max(3, 7 - ring);
        for (let i = 0; i < count; i++) {
          const angle = start + ((i + ring / 2) * 2 * pi) / count;
          const lean = Math.max(0.1, 1.15 - 0.42 * ring);
          made.push({
            name: 'chair',
            ...around(Math.max(0.06, 0.36 - 0.1 * ring), angle),
            y: 0.3 + 0.42 * ring,
            rotation: about(angle, lean),
            scale: 0.85,
          });
        }
      }
      break;
    case 1:
      // Clocks climb round nothing and leave through the ceiling.
      for (let i = 0; i < 18 + 8 * size; i++) {
        const angle = start + i * 0.62;
        made.push({
          name: 'wallClock',
          ...around(0.42 + 0.012 * i, angle),
          y: 0.18 + 0.115 * i,
          rotation: quat.rotateZ(quat.create(), about(angle, -0.2), i * 0.4),
          scale: 1.15,
        });
      }
      break;
    case 2:
      // A tower of the same desk, each a turn further round and a little less.
      for (let i = 0; i < 9 + 3 * size; i++) {
        const less = 0.86 ** i;
        made.push({
          name: `block${color ?? (i % 3 === 2 ? 'Cream' : 'Dark')}`,
          x,
          z,
          y: (0.55 * (1 - less)) / (1 - 0.86) + 0.275 * less,
          rotation: about(start + i * 0.31, 0),
          stretch: [1.25 * less, 0.55 * less, 0.72 * less],
          solid: false,
        });
      }
      break;
    default:
      // A tree with lamps for branches.
      for (let i = 0; i < 3; i++) {
        const angle = start + (i * 2 * pi) / 3;
        made.push({
          name: 'floorLamp',
          ...around(0.05, angle),
          y: -0.1 - 0.12 * i,
          rotation: about(angle, 0.32 + 0.14 * i),
        });
      }
      for (let i = 0; i < 4; i++)
        made.push({
          name: `ball${color ?? 'Leaf'}`,
          ...around(0.3, start + i * 1.7),
          y: 0.22 + 0.17 * i,
          stretch: [0.5 - 0.07 * i, 0.5 - 0.07 * i, 0.5 - 0.07 * i],
        });
  }
  // One thing to walk into, whatever it is made of.
  if (made[0])
    made.push({ name: 'drumDark', x, z, y: 0.04, stretch: [0.7, 0.7, 0.08], rotation: UPRIGHT });
  return made;
}

/** Half the width kept clear from the door in front to the one behind. */
const LANE = 0.62;
const HALF_OFFICE = 1.5 * CELL;

/**
 * What stands in one attempt at the room, given what stood in the room itself, all from the
 * middle of the room.
 */
function recall(maze: Maze, room: Room, office: readonly Kept[]): Prop[] {
  const attempt = Math.min(room.attempt!, LAST);
  const halfDepth = (room.length * CELL) / 2;
  const extra = halfDepth - HALF_OFFICE;
  // A clock hung a few degrees crooked keeps turning, even as the wall recedes.
  const clock = office.find((prop) => prop.name === 'wallClock')!;
  const out: Prop[] = [
    office.find(isKeptChair)!,
    { ...clock, z: clock.z + extra, roll: -pi * ((attempt + 1) / (LAST + 1)) ** 1.7 },
  ];
  if (attempt === LAST) return out;
  // One last outline of the desk beside the chair. Then even that is gone.
  if (attempt === LAST - 1) {
    const desk = office.find((prop) => prop.name === 'desk' && prop.x < 0)!;
    return [...out, ...simplify(desk, true, halfDepth, wrongColor(maze))];
  }
  // Every attempt in a line shares its rolls with the ones before it.
  const roll = (step: number, item: number, salt: number) =>
    rand(maze, room.x, step * 64 + item, 910 + salt);
  const others = office.filter((prop) => !isKeptChair(prop) && prop !== clock);
  // What rests on something goes where that goes, at first.
  const holder = others.map((prop, i) => {
    if (prop.y <= 0) return i;
    let best = i;
    let least = 1;
    for (const [k, under] of others.entries()) {
      const away = Math.hypot(under.x - prop.x, under.z - prop.z);
      if (under.y === 0 && away < least) [best, least] = [k, away];
    }
    return best;
  });
  const drift = others.map((prop, item) => {
    const at = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, lost: false, again: 0 };
    // The spare chair inches away from its desk before anything else moves.
    if (prop.name === 'chair') {
      at.z = -0.055 * attempt;
      at.yaw = 0.045 * attempt;
    }
    // Keep the first rooms plausible. Only then allow the copies to diverge by seed.
    for (let step = 1; step <= attempt - 3; step++) {
      const by = (salt: number, amount: number) => (roll(step, item, salt) - 0.5) * 2 * amount;
      // Now and then one is remembered somewhere else altogether.
      const jump = step > 2 && roll(step, item, 6) < 0.16 ? 4 : 1;
      at.x += by(0, Math.min(0.42, 0.05 * step) * jump);
      at.z += by(1, Math.min(0.42, 0.05 * step) * jump);
      at.yaw += by(2, Math.min(0.8, 0.09 * step) * jump);
      if (step > 2) {
        at.y += by(3, 0.045 * (step - 2) * (jump > 1 ? 2 : 1));
        at.pitch += by(4, 0.05 * (step - 2));
        at.roll += by(5, 0.05 * (step - 2));
      }
      if (step > 2 && roll(step, item, 7) < 0.018) at.lost = true;
      if (step > 2 && !at.again && roll(step, item, 8) < 0.12) at.again = step + 3;
    }
    return at;
  });
  const simple = (item: number) => PLAIN - 1 + Math.floor(3 * roll(0, item, 9));
  const color = attempt >= WRONG ? wrongColor(maze) : undefined;
  for (const [item, prop] of others.entries()) {
    const base = holder[item]!;
    const moved = drift[base]!;
    const own = drift[item]!;
    if (moved.lost || own.lost) continue;
    // Once the colour turns, whole groups of objects disappear together.
    if (attempt >= GROWS && roll(1, base, 10) < 0.23 * (attempt - GROWS + 1)) continue;
    const under = others[base]!;
    // Loose from what held it once it is far enough gone.
    const loose = item === base ? 0 : Math.max(0, attempt - 5) / 6;
    const arm = [prop.x - under.x, prop.z - under.z] as const;
    const [sin, cos] = [Math.sin(moved.yaw), Math.cos(moved.yaw)];
    const place = (offset: number): Kept => {
      let x = under.x + moved.x + arm[0] * cos + arm[1] * sin + own.x * loose + offset;
      // Furniture against the end walls goes with them when the room changes depth.
      const wall = Math.abs(under.z) > CELL / 2 ? Math.sign(under.z) * extra : 0;
      const z = under.z + wall + moved.z - arm[0] * sin + arm[1] * cos + own.z * loose + 0.6 * offset;
      const y = prop.y + moved.y + own.y * loose;
      const rotation = quat.setAxisAngle(quat.create(), [0, 1, 0], moved.yaw);
      quat.rotateX(rotation, rotation, moved.pitch + own.pitch * loose);
      quat.rotateZ(rotation, rotation, moved.roll + own.roll * loose);
      quat.multiply(rotation, rotation, turned(prop));
      // It can be halfway through a wall, but never in the way out.
      const side = Math.sign(x) || 1;
      const wide = LANE + (prop.name === 'desk' ? 1.12 : prop.name === 'shelves' ? 0.62 : 0.36);
      x = side * Math.min(HALF_OFFICE + 0.1, Math.max(wide, Math.abs(x)));
      // The desk gets shorter while the chair beside it grows too tall to sit on.
      const wrong = Math.max(0, attempt - 1);
      let stretch: Vector | undefined;
      if (wrong && prop.name === 'desk' && prop.x > 0) stretch = [1 - 0.055 * wrong, 1, 1];
      if (wrong && prop.name === 'chair') stretch = [1, 1 + 0.045 * Math.min(6, wrong) ** 2, 1];
      return {
        ...prop,
        x,
        y,
        z: Math.min(halfDepth + 0.1, Math.max(-halfDepth - 0.1, z)),
        stretch,
        rotation,
      };
    };
    // Said twice, one inside the other, and once more with each attempt that follows.
    const since = own.again && base === item ? Math.min(4, attempt - own.again + 1) : 0;
    const apart = 0.14 + 0.04 * since;
    const said = Array.from({ length: since + 1 }, (_, i) => i * apart);
    for (const offset of said) {
      const kept = place(offset);
      const level = attempt - simple(base);
      out.push(...(level < 0 ? [kept] : simplify(kept, level > 2, halfDepth, color)));
    }
  }
  const spots = [
    [-2.1, 1.5],
    [2.05, -1.2],
  ] as const;
  const first = hash(maze, room.x, 0, 940) % 4;
  const growths = Math.min(attempt - GROWS + 1, LAST - 1 - attempt);
  for (let i = 0; i < growths; i++) {
    const [x, z] = spots[i]!;
    const grown = (salt: number) => rand(maze, room.x + i, cellKey(0, i), 950 + salt);
    out.push(...grow((first + i) % 4, x, z, attempt - GROWS - i, grown, color));
  }
  return out;
}

const recalled = new WeakMap<Room, Prop[]>();

/** The part of a room's contents that one of its cells owns, from the middle of that cell. */
export function propsOf(
  layout: Layout,
  room: Room,
  col: number,
  row: number,
  office: readonly Kept[]
) {
  if (layout.forgets && room.attempt! >= LAST) return [];
  let known = recalled.get(room);
  if (!known) recalled.set(room, (known = recall(layout, room, office)));
  const [dx, dz] = [col - room.x, row - room.z];
  const cellOf = (v: number, size: number) =>
    Math.max(0, Math.min(size - 1, Math.floor(v / CELL + size / 2)));
  return known
    .filter((prop) => cellOf(prop.x, room.width) === dx && cellOf(prop.z, room.length) === dz)
    .map((prop) => ({
      ...prop,
      x: prop.x - (dx + 0.5 - room.width / 2) * CELL,
      z: prop.z - (dz + 0.5 - room.length / 2) * CELL,
    }));
}
