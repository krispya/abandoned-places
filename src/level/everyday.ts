import { quat, vec3 } from 'math';
import type { ModelName } from './catalog.ts';
import { openLandings, openResets, wallLandings, wallResets } from './landings.ts';
import { CELL, Edge, hash, rand, type Layout, type Room } from './layout.ts';
import type { Cell, Prop } from './maze.ts';

const pi = Math.PI;
// Reserve the paths between cell centres and the skirting at the walls.
const laneRadius = 0.25;
const wallMargin = 0.09;

// Angles in degrees, about the middle of the mesh. The resting heights are
// measured at the points touching the floor. A caught edge sinks into it.
type Pose = [pitch: number, roll: number, centreY: number];
// Bounds in metres about the mesh centre, including a little clearance for the
// collision boxes. Depth is for an upright object turned up to 15° from a wall.
type Item = [
  depth: number,
  radius: number,
  tippedRadius: number,
  pivotY: number,
  fallen: Pose,
  caught: Pose,
];
const items = {
  foldingStool: [0.33, 0.37, 0.42, 0.221, [92, 0, 0.264], [-53, 9, 0.31]],
  suitcase: [0.2, 0.36, 0.43, 0.283, [-90, 0, 0.118], [49, 12, 0.24]],
  patioChair: [0.39, 0.44, 0.57, 0.44, [-88, 0, 0.295], [-127, 14, 0.42]],
  rainBoots: [0.19, 0.2, 0.26, 0.182, [-90.5, 0, 0.164], [-59, -5, 0.185]],
  wateringCan: [0.15, 0.28, 0.31, 0.187, [94, 0, 0.086], [141, -9, 0.135]],
  laundryBasket: [0.28, 0.31, 0.37, 0.284, [-85.5, 0, 0.209], [58, -14, 0.24]],
} satisfies Partial<Record<ModelName, Item>>;

// Choose things that might once have been used together. The last one is optional.
const groups = [
  ['foldingStool', 'wateringCan', 'rainBoots'],
  ['suitcase', 'suitcase', 'rainBoots'],
  ['patioChair', 'rainBoots', 'wateringCan'],
  ['rainBoots', 'laundryBasket', 'foldingStool'],
  ['wateringCan', 'patioChair', 'patioChair'],
  ['laundryBasket', 'foldingStool', 'laundryBasket'],
  ['patioChair', 'patioChair', 'foldingStool'],
  ['suitcase', 'rainBoots', 'foldingStool'],
] as const;

function tip(prop: Prop, pivotY: number, [pitch, roll, centreY]: Pose) {
  const rotation = quat.setAxisAngle(quat.create(), [0, 1, 0], prop.yaw ?? 0);
  quat.rotateZ(rotation, rotation, (roll * pi) / 180);
  quat.rotateX(rotation, rotation, (pitch * pi) / 180);
  // The model origin is at its feet. Keep its middle over the chosen spot
  // and give the same transform to its collision boxes.
  const offset = vec3.fromValues(0, pivotY, 0);
  vec3.transformQuat(offset, offset, rotation);
  return {
    name: prop.name,
    x: prop.x - offset[0],
    y: centreY - offset[1],
    z: prop.z - offset[2],
    rotation,
  };
}

// Four flat cells meet here with no walls or pillars between them.
function clearJunction(layout: Layout, room: Room, x: number, z: number) {
  if (x <= room.x || x >= room.x + room.width || z <= room.z || z >= room.z + room.length)
    return false;
  if (x === room.x + room.width / 2 && z === room.z + room.length / 2) return false;
  const corner = layout.at(x - 1, z - 1);
  const north = layout.at(x - 1, z);
  const east = layout.at(x, z - 1);
  if (corner.pillar || corner.east || corner.north || north.east || east.north) return false;
  return !(corner.descent || north.descent || east.descent || layout.at(x, z).descent);
}

// A shove can scatter the group across two neighbouring wall panels or two
// open junctions. One cell owns it all, even where the floor crosses a chunk seam.
function scatter(
  cell: Cell,
  room: Room,
  col: number,
  z: number,
  layout: Layout,
  vx: number,
  vz: number,
  wallYaw?: number
) {
  const wall = wallYaw !== undefined;
  const reset = rand(layout, col, z, 604) < 0.25;
  const choices = wall ? (reset ? wallResets : wallLandings) : reset ? openResets : openLandings;
  const poses = choices[hash(layout, col, z, 602) % choices.length]!;
  const start = hash(layout, col, z, 603);
  const directions = wall ? 2 : 4;
  for (let i = 0; i < directions; i++) {
    const yaw = (wallYaw ?? 0) + (((start + i) % directions) * 2 * pi) / directions;
    const dx = Math.round(Math.cos(yaw));
    const dz = -Math.round(Math.sin(yaw));
    let x0: number, z0: number;
    if (wall) {
      const other = layout.at(col + dx, z + dz);
      if (other.room !== room || other.descent) continue;
      const join = layout.at(Math.min(col, col + dx), Math.min(z, z + dz));
      if ((dx ? join.east : join.north) !== Edge.open) continue;
      const panel = dx ? layout.at(col + dx, vz - 1).north : layout.at(vx - 1, z + dz).east;
      if (panel !== Edge.wall) continue;
      // Midpoint of the two panels, on the wall centreline.
      x0 = dx ? (dx * CELL) / 2 : (vx - col - 0.5) * CELL;
      z0 = dz ? (dz * CELL) / 2 : (vz - z - 0.5) * CELL;
    } else {
      if (!clearJunction(layout, room, vx + dx, vz + dz)) continue;
      x0 = (vx - col - 0.5 + dx / 2) * CELL;
      z0 = (vz - z - 0.5 + dz / 2) * CELL;
    }
    // Only rotate and translate the whole result. A suitcase may be resting
    // on another one, so changing individual poses breaks the contact.
    const turn = quat.setAxisAngle(quat.create(), [0, 1, 0], wallYaw ?? yaw);
    const group = poses.map(([name, px, y, pz, rotation]) => {
      const offset = vec3.transformQuat(vec3.create(), [px, 0, pz], turn);
      return {
        name,
        x: x0 + offset[0],
        y,
        z: z0 + offset[2],
        rotation: quat.multiply(quat.create(), turn, rotation),
      };
    });
    const cx = (room.x + room.width / 2 - col - 0.5) * CELL;
    const cz = (room.z + room.length / 2 - z - 0.5) * CELL;
    if (!wall && group.some((p) => Math.hypot(p.x - cx, p.z - cz) < 1.25)) continue;
    cell.props.push(...group);
    return true;
  }
  return false;
}

/** Choose one cell from the room seed so chunk load order can't change the placement. */
export function furnishEveryday(cell: Cell, room: Room, col: number, z: number, layout: Layout) {
  const { x: left, z: back, width, length } = room;
  if (col !== left + Math.floor(rand(layout, left, back, 485) * width)) return;
  if (z !== back + Math.floor(rand(layout, left, back, 486) * length)) return;
  const pick = hash(layout, left, back, 481);
  const west = (pick & 1) !== 0;
  const south = (pick & 2) !== 0;
  const xWall = (west ? layout.at(col - 1, z).east : cell.east) === Edge.wall;
  const zWall = (south ? layout.at(col, z - 1).north : cell.north) === Edge.wall;
  const wall = xWall || zWall;
  const alongX = zWall && (!xWall || (pick & 4) !== 0);
  const facing = alongX ? (south ? 0 : pi) : west ? pi / 2 : -pi / 2;
  const sx = west ? -1 : 1;
  const sz = south ? -1 : 1;
  const vx = west ? col : col + 1;
  const vz = south ? z : z + 1;
  if (!wall && !clearJunction(layout, room, vx, vz)) return;
  if (
    rand(layout, col, z, 601) < 0.28 &&
    scatter(cell, room, col, z, layout, vx, vz, wall ? facing : undefined)
  )
    return;

  const group = groups[(pick >>> 3) % groups.length]!;
  const amount = rand(layout, col, z, 490);
  const count = amount < 0.1 ? 1 : amount < 0.51 ? 2 : 3;
  const heading = wall ? facing : rand(layout, col, z, 483) * 2 * pi;
  const placed: { x: number; z: number; radius: number }[] = [];
  for (let i = 0; i < count; i++) {
    const name = group[i]!;
    const [depth, uprightRadius, tippedRadius, pivotY, fallen, caught] = items[name];
    const roll = (salt: number) => rand(layout, col, z, salt + i * 40);
    // Objects left together tend to face the same way. A kicked one can turn
    // right around, fall over, or catch on an edge. A chair needs extra space.
    const toss = wall && name === 'patioChair' ? 1 : roll(488);
    let pose: Pose | undefined;
    if (toss < 0.07) {
      const [pitch, tilt, height] = caught;
      pose = [pitch + roll(489) * 16 - 8, tilt, height];
    } else if (toss < 0.29) pose = fallen;
    const loose = toss < 0.45;
    const yaw = heading + (roll(482) - 0.5) * (loose ? 2 * pi : wall ? 0.52 : 1.15);
    const radius = pose ? tippedRadius : uprightRadius;
    const reach = loose ? radius : depth;

    // Keep the first object, then look for space nearby. Stop short of the
    // centreline paths and leave out any companion that won't fit.
    for (let attempt = 0; attempt < 14; attempt++) {
      const u = roll(491 + attempt * 2);
      const v = roll(492 + attempt * 2);
      let x: number, dz: number;
      if (wall) {
        const offset = i === 0 && count > 1 ? (u < 0.5 ? u - 1 : u) : u * 2 - 1;
        const along = offset * (CELL / 2 - wallMargin - radius);
        const min = laneRadius + reach;
        const max = CELL / 2 - wallMargin - reach;
        const inset = min + v * (max - min);
        x = alongX ? along : sx * inset;
        dz = alongX ? sz * inset : along;
      } else {
        const spread = CELL / 2 - laneRadius - radius;
        const offset = (r: number) => (i === 0 ? 0.15 + r * 0.15 : (2 * r - 1) * spread);
        x = sx * (CELL / 2 - offset(u));
        dz = sz * (CELL / 2 - offset(v));
        const px = (col + 0.5 - left - width / 2) * CELL + x;
        const pz = (z + 0.5 - back - length / 2) * CELL + dz;
        if (Math.hypot(px, pz) < 0.88) continue;
      }
      if (placed.some((p) => Math.hypot(x - p.x, dz - p.z) < radius + p.radius + 0.02)) continue;
      const prop = { name, x, z: dz, yaw, y: roll(484) < 0.1 ? -0.018 : 0 };
      cell.props.push(pose ? tip(prop, pivotY, pose) : prop);
      placed.push({ x, z: dz, radius });
      break;
    }
  }
}
