// The wing behind the office, where the place tries to remember the room you woke in. It gets
// as far as the end of the room and starts again, each time from the last attempt and not from
// the room itself, so what one copy has wrong the next has a little more wrong. Then objects
// lose their detail, and once there is little left to be right about, new things grow from it.
//
// One chair is never wrong. In the last room there is nothing else.

import { LAST } from './config.ts';
import { quat, vec3, type Quat } from 'math';
import { type MaterialName, type ModelName, type Tone, type Vector } from './catalog.ts';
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

/** How high it thinks the ceiling was. */
export function heightOf(maze: Maze, room: Room) {
  const attempt = Math.min(room.attempt!, LAST);
  let height = 2.7;
  for (let k = 3; k <= attempt; k++)
    height += (rand(maze, room.x, k, 902) - 0.42) * Math.min(0.9, 0.12 * k);
  return Math.max(2.25, Math.min(4.6, height));
}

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
  wallClock: ['Cream', [['drum', [0, 0, 0.03], [0.28, 0.28, 0.05]]]],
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

/**
 * The chair at the desk, which it always has right. Of the two it is the one ahead of whoever
 * comes in, measured from the middle of the room.
 */
export const isConstant = (prop: Prop) => prop.name === 'chair' && prop.x > 0;

/** The drum of a file stands on end. The object's own space has a clock on its back. */
const UPRIGHT = quat.setAxisAngle(quat.create(), [1, 0, 0], pi / 2);

function simplify(prop: Kept, whole: boolean, color?: Tone): Prop[] {
  const form = forms[prop.name];
  if (!form) return [prop];
  const [own, pieces] = form;
  const tone = color ?? own;
  const rotation = turned(prop);
  const scale = prop.scale ?? 1;
  // First the parts of it, then only the largest one.
  const largest = (p: Piece) => p[2][0] * p[2][1] * p[2][2];
  const kept = whole ? [pieces.reduce((a, b) => (largest(b) > largest(a) ? b : a))] : pieces;
  return kept.map(([shape, center, size]) => {
    const at = vec3.scale(vec3.create(), center, scale);
    vec3.transformQuat(at, at, rotation);
    const standing = shape === 'drum' && prop.name !== 'wallClock';
    return {
      name: `${shape}${tone}` as ModelName,
      x: prop.x + at[0],
      y: prop.y + at[1],
      z: prop.z + at[2],
      rotation: standing ? quat.multiply(quat.create(), rotation, UPRIGHT) : rotation,
      stretch: vec3.scale(vec3.create(), size, scale),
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
const HALF_ROOM = 1.5 * CELL;

/**
 * What stands in one attempt at the room, given what stood in the room itself, all from the
 * middle of the room.
 */
function recall(maze: Maze, room: Room, office: readonly Kept[]): Prop[] {
  const attempt = Math.min(room.attempt!, LAST);
  const constant = office.filter(isConstant);
  if (attempt === LAST) return constant;
  const out: Prop[] = [...constant];
  // Every attempt in a line shares its rolls with the ones before it.
  const roll = (step: number, item: number, salt: number) =>
    rand(maze, room.x, step * 64 + item, 910 + salt);
  const others = office.filter((prop) => !isConstant(prop));
  // What rests on something goes where that goes, at first.
  const holder = others.map((prop, i) => {
    if (prop.y <= 0 || prop.name === 'wallClock') return i;
    let best = i;
    let least = 1;
    for (const [k, under] of others.entries()) {
      const away = Math.hypot(under.x - prop.x, under.z - prop.z);
      if (under.y === 0 && away < least) [best, least] = [k, away];
    }
    return best;
  });
  const drift = others.map((_, item) => {
    const at = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, lost: false, again: 0 };
    for (let step = 1; step <= attempt; step++) {
      const by = (salt: number, amount: number) => (roll(step, item, salt) - 0.5) * 2 * amount;
      // Now and then one is remembered somewhere else altogether.
      const jump = roll(step, item, 6) < 0.16 ? 4 : 1;
      at.x += by(0, Math.min(0.42, 0.05 * step) * jump);
      at.z += by(1, Math.min(0.42, 0.05 * step) * jump);
      at.yaw += by(2, Math.min(0.8, 0.09 * step) * jump);
      if (step > 2) {
        at.y += by(3, 0.045 * (step - 2) * (jump > 1 ? 2 : 1));
        at.pitch += by(4, 0.05 * (step - 2));
        at.roll += by(5, 0.05 * (step - 2));
      }
      if (step > 1 && roll(step, item, 7) < 0.018) at.lost = true;
      if (step > 1 && !at.again && roll(step, item, 8) < 0.12) at.again = step;
    }
    return at;
  });
  const simple = (item: number) => PLAIN - 2 + Math.floor(3 * roll(0, item, 9));
  const color = attempt >= WRONG ? wrongColor(maze) : undefined;
  for (const [item, prop] of others.entries()) {
    const base = holder[item]!;
    const moved = drift[base]!;
    const own = drift[item]!;
    if (moved.lost || own.lost) continue;
    // Make room for what grows.
    if (attempt >= GROWS && roll(1, base, 10) < 0.17 * (attempt - GROWS + 1)) continue;
    const under = others[base]!;
    // Loose from what held it once it is far enough gone.
    const loose = item === base ? 0 : Math.max(0, attempt - 4) / 6;
    const arm = [prop.x - under.x, prop.z - under.z] as const;
    const [sin, cos] = [Math.sin(moved.yaw), Math.cos(moved.yaw)];
    const place = (offset: number): Kept => {
      let x = under.x + moved.x + arm[0] * cos + arm[1] * sin + own.x * loose + offset;
      const z = under.z + moved.z - arm[0] * sin + arm[1] * cos + own.z * loose + 0.6 * offset;
      const y = prop.y + moved.y + own.y * loose;
      const rotation = quat.setAxisAngle(quat.create(), [0, 1, 0], moved.yaw);
      quat.rotateX(rotation, rotation, moved.pitch + own.pitch * loose);
      quat.rotateZ(rotation, rotation, moved.roll + own.roll * loose);
      quat.multiply(rotation, rotation, turned(prop));
      // It can be halfway through a wall, but never in the way out.
      const side = Math.sign(x) || 1;
      const wide = prop.name === 'wallClock' ? 0 : LANE + (prop.name === 'desk' ? 0.85 : 0.36);
      x = side * Math.min(HALF_ROOM + 0.1, Math.max(wide, Math.abs(x)));
      return {
        ...prop,
        x,
        y,
        z: Math.min(HALF_ROOM + 0.1, Math.max(-HALF_ROOM - 0.1, z)),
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
      out.push(...(level < 0 ? [kept] : simplify(kept, level > 2, color)));
    }
  }
  const spots = [
    [-2.1, 1.5],
    [2.05, -1.2],
    [-2.05, -1.9],
  ] as const;
  const first = hash(maze, room.x, 0, 940) % 4;
  for (let i = 0; i < Math.min(3, attempt - GROWS + 1); i++) {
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
  // The chair in the last room is gone with the lights.
  if (layout.revealed && room.attempt! >= LAST) return [];
  let known = recalled.get(room);
  if (!known) recalled.set(room, (known = recall(layout, room, office)));
  const [dx, dz] = [col - room.x - 1, row - room.z - 1];
  const cellOf = (v: number) => Math.max(-1, Math.min(1, Math.round(v / CELL)));
  return known
    .filter((prop) => cellOf(prop.x) === dx && cellOf(prop.z) === dz)
    .map((prop) => ({ ...prop, x: prop.x - dx * CELL, z: prop.z - dz * CELL }));
}
