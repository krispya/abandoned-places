import { vec3 } from 'math';
import { materialId, type MaterialName, type Vector } from '../../level/catalog.ts';
import { floorFaces, floorIndices, MAX_DROP } from '../../level/floors.ts';
import type { Layout } from '../../level/layout.ts';
import {
  CELL,
  CHUNK_CELLS,
  DOOR_HEIGHT,
  DOOR_WIDTH,
  HALL_COLUMN,
  HALL_HEIGHT,
  Edge,
  PANEL_HALF_SIZE,
  PILLAR_HALF_SIZE,
  TV,
  WALL_HEIGHT,
  WALL_THICKNESS,
  ceiling,
} from '../../level/maze.ts';
import type { ChunkPlan } from '../../level/traits.ts';
import { CASING, doorFrame, type Joins, Sides, upright } from './bevels.ts';
import { VERTEX_FLOATS } from './gpu.ts';
import { buildShaft, type Coordinates, CUT } from './shaft.ts';
import type { Wall } from './visibility.ts';

const WALL_RADIUS = 0.008;
const TRIM_RADIUS = 0.004;
const TRIM_HEIGHT = 0.09;
const TRIM_DEPTH = 0.012;
// A corner pillar with its trim extends furthest beyond the chunk boundary.
export const CHUNK_OVERHANG = HALL_COLUMN + 0.22;

export type Batch = {
  material: number;
  firstIndex: number;
  indexCount: number;
  /** Only in sight on the way down into the first room. */
  falling?: boolean;
};

/** Each cell owns its east and north edges. UVs stay continuous across chunk boundaries. */
export function buildChunkMesh(
  cx: number,
  cz: number,
  plan: ChunkPlan,
  tileOf: (material: number) => number,
  layout?: Layout
) {
  const vertices: number[] = [];
  const walls: Wall[] = [];
  const groups = new Map<number, number[]>();
  let folded: [number, number] | undefined;
  /** How many of the shaft's indices are for the part that cannot be seen from the room. */
  let above = 0;
  function surface(name: MaterialName) {
    const id = materialId(name);
    const group = groups.get(id) ?? [];
    groups.set(id, group);
    return { vertices, group, tile: tileOf(id), folded };
  }
  function polygon(name: MaterialName, points: Vector[], coordinates?: Coordinates[]) {
    const { group, tile } = surface(name);
    const idx = vertices.length / VERTEX_FLOATS;
    const down = vec3.subtract(vec3.create(), points[1]!, points[0]!);
    const across = vec3.subtract(vec3.create(), points.at(-1)!, points[0]!);
    const normal = vec3.cross(vec3.create(), down, across);
    vec3.normalize(normal, normal);
    for (const [i, p] of points.entries()) {
      // Continue the carpet from the landing. The riser has vertical grain.
      const own = coordinates?.[i];
      const u = own?.[0] ?? (normal[1] ? p[0] : p[0] * normal[2] - p[2] * normal[0]);
      const v = own?.[1] ?? (!normal[1] ? -p[1] : name === 'ceiling' ? -p[2] : p[2]);
      // In the shaft a normal is only as long as the light that gets to it.
      const open = own?.[2] ?? 1;
      vertices.push(
        ...p,
        normal[0]! * open,
        normal[1]! * open,
        normal[2]! * open,
        u / tile,
        v / tile
      );
    }
    floorIndices(group, idx, points.length);
  }
  function face(
    name: MaterialName,
    center: Vector,
    axis: number,
    sign: number,
    width: number,
    height: number
  ) {
    const { group, tile } = surface(name);
    const idx = vertices.length / VERTEX_FLOATS;
    const normal = [0, 0, 0];
    normal[axis] = sign;
    for (const [du, dv] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      const p = [...center];
      const u = axis === 0 ? 2 : 0;
      const v = axis === 1 ? 2 : 1;
      const us = axis === 0 ? -sign : axis === 1 ? 1 : sign;
      const vs = axis === 1 ? -sign : 1;
      p[u] += us * du * width;
      p[v] += vs * dv * height;
      const panel = name === 'panel';
      // At the splice the world rotates about Y, including both texture axes
      // on the floor and ceiling, and the horizontal one on vertical faces.
      const horizontal = folded ? (u === 0 ? folded[0] : folded[1]) - p[u]! : p[u]!;
      const vertical = folded && v === 2 ? folded[1] - p[v]! : p[v]!;
      const direction = folded && axis !== 1 ? -us : us;
      vertices.push(
        ...p,
        ...normal,
        panel ? du * 0.5 + 0.5 : (horizontal * direction) / tile,
        panel ? dv * 0.5 + 0.5 : (-vertical * vs) / tile
      );
    }
    group.push(idx, idx + 1, idx + 2, idx, idx + 2, idx + 3);
  }
  function block(
    name: MaterialName,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number
  ) {
    for (const sign of [-1, 1]) {
      face(name, [x + sign * w, y, z], 0, sign, d, h);
      face(name, [x, y + sign * h, z], 1, sign, w, d);
      face(name, [x, y, z + sign * d], 2, sign, w, h);
    }
  }
  // Wrap the baseboard around exposed ends as well as the long sides.
  function wallSection(
    paper: MaterialName,
    x: number,
    z: number,
    w: number,
    d: number,
    sides: number,
    height: number,
    drop: number,
    joins?: Joins
  ) {
    // The visibility test already insets the occluder by a centimetre.
    walls.push({ x, z, halfX: w, halfZ: d });
    upright(surface(paper), x, z, w, d, TRIM_HEIGHT, height, sides, WALL_RADIUS, false, joins);
    upright(
      surface('trim'),
      x,
      z,
      w + TRIM_DEPTH,
      d + TRIM_DEPTH,
      0,
      TRIM_HEIGHT,
      sides,
      TRIM_RADIUS,
      true,
      joins
    );
    if (drop) {
      upright(surface('panelling'), x, z, w, d, -drop, 0, sides, WALL_RADIUS, false, joins);
      face('trim', [x, 0, z], 1, -1, w + TRIM_DEPTH, d + TRIM_DEPTH);
    }
  }

  const half = CELL / 2,
    t = WALL_THICKNESS / 2;
  // Read across the chunk border even when the neighbouring mesh isn't loaded.
  // Both chunks must make the same cuts regardless of their streaming order.
  function at(x: number, z: number) {
    if (x >= 0 && z >= 0 && x < CHUNK_CELLS && z < CHUNK_CELLS)
      return plan.cells[z * CHUNK_CELLS + x];
    if (!layout) return;
    const col = cx * CHUNK_CELLS + x;
    const row = cz * CHUNK_CELLS + z;
    const site = layout.at(col, row);
    return {
      east: site.east,
      north: site.north,
      height: ceiling(site, col, row, layout),
      descent: site.descent,
    };
  }

  // The +X,+Z corner of a cell. A doorway still has a solid wall at either end.
  function junction(x: number, z: number, arm: number) {
    const sw = at(x, z),
      se = at(x + 1, z),
      nw = at(x, z + 1),
      ne = at(x + 1, z + 1);
    const mask =
      (sw?.north ? Sides.west : 0) |
      (sw?.east ? Sides.south : 0) |
      (se?.north ? Sides.east : 0) |
      (nw?.east ? Sides.north : 0);
    // The outside of a turn reaches into the diagonally opposite cell. Both
    // arms must cover its full height, even where the ceiling or floor steps.
    return {
      others: mask & ~arm,
      height: Math.max(
        WALL_HEIGHT,
        sw?.height ?? 0,
        se?.height ?? 0,
        nw?.height ?? 0,
        ne?.height ?? 0
      ),
      drop: Math.max(
        sw?.descent?.depth ?? 0,
        se?.descent?.depth ?? 0,
        nw?.descent?.depth ?? 0,
        ne?.descent?.depth ?? 0
      ),
    };
  }

  const torn =
    cx === 0 && cz === 0 && layout && !layout.returned && layout.at(0, 0).room.kind === 'office';
  function wall(
    x: number,
    z: number,
    alongX: boolean,
    edge: Edge,
    door: boolean,
    paper: MaterialName,
    index: number
  ) {
    if (edge === Edge.open) return;
    const part = (
      name: MaterialName,
      offset: number,
      y: number,
      inset: number,
      w: number,
      h: number,
      d: number
    ) => {
      if (alongX) block(name, x + offset, y, z + inset, w, h, d);
      else block(name, x + inset, y, z + offset, d, h, w);
    };
    const opening = DOOR_WIDTH / 2;
    const col = index % CHUNK_CELLS;
    const row = Math.floor(index / CHUNK_CELLS);
    const lower = alongX ? junction(col - 1, row, Sides.east) : junction(col, row - 1, Sides.north);
    const upper = junction(col, row, alongX ? Sides.west : Sides.south);
    const height = Math.max(lower.height, upper.height);
    const drop = Math.max(lower.drop, upper.drop);
    const side = (offset: number, width: number) => {
      const left = offset <= 0 && !lower.others;
      const right = offset >= 0 && !upper.others;
      const lo = offset <= 0 ? lower.others : 0;
      const hi = offset >= 0 ? upper.others : 0;
      if (alongX) {
        const sides = Sides.north | Sides.south | (left ? Sides.west : 0) | (right ? Sides.east : 0);
        wallSection(paper, x + offset, z, width, t, sides, height, drop, [hi, 0, lo, 0]);
      } else {
        const sides = Sides.east | Sides.west | (left ? Sides.south : 0) | (right ? Sides.north : 0);
        wallSection(paper, x, z + offset, t, width, sides, height, drop, [0, lo, 0, hi]);
      }
    };
    if (torn && index === 0 && alongX && edge === Edge.wall) {
      // The tear spans two faces. Keep the reverse side and collision wall intact.
      const { width, base } = CUT;
      const jamb = (half + t - width) / 2;
      for (const sign of [-1, 1]) side(sign * (width + jamb), jamb);
      wallSection(paper, x, z, width, t, Sides.north | Sides.south, base, drop);
      face(paper, [x, (height + base) / 2, z + t], 2, 1, width, (height - base) / 2);
      above = buildShaft(polygon, surface, z - t);
    } else if (edge === Edge.wall) side(0, half + t);
    else {
      // The casing hides the end of the trim. Only the frame has faces
      // on the inside of the jambs and lintel.
      const cutout = opening + CASING;
      const top = DOOR_HEIGHT + CASING;
      const w = (half + t - cutout) / 2;
      for (const sign of [-1, 1]) side(sign * (w + cutout), w);
      // The lintel and the two sides close the space above the door.
      for (const sign of [-1, 1]) {
        const pos: Vector = alongX
          ? [x, (height + top) / 2, z + sign * t]
          : [x + sign * t, (height + top) / 2, z];
        face(paper, pos, alongX ? 2 : 0, sign, cutout, (height - top) / 2);
      }
    }
    if (edge === Edge.doorway || door) {
      // A false door has a solid wall behind it and casing on just one side.
      const inset = door ? -t : 0;
      const depth = door ? 0.032 : t + 0.024;
      doorFrame(surface('frame'), x, z, alongX, inset, depth);
    }
    if (edge === Edge.doorway && alongX) {
      upright(surface('metal'), x, z, opening, t + 0.05, 0, 0.012, Sides.all, 0.0025, true);
    }
    if (door) {
      part('door', 0, DOOR_HEIGHT / 2, -t - 0.012, opening, DOOR_HEIGHT / 2, 0.012);
      part('metal', 0.37, 1, -t - 0.03, 0.028, 0.08, 0.007);
      part('metal', 0.37, 1.02, -t - 0.05, 0.012, 0.012, 0.02);
      part('metal', 0.32, 1.02, -t - 0.074, 0.063, 0.012, 0.012);
    }
  }
  // Where two ceilings of different heights meet with no wall between them, the step shows
  // from under the higher one. With no ceiling there at all, what shows is the edge of the lower.
  function step(x: number, z: number, axis: number, here: number, there: number) {
    const low = Math.min(here || Infinity, there || Infinity);
    const high = Math.max(here || Infinity, there || Infinity);
    if (low === high) return;
    const open = high === Infinity;
    const top = open ? low + 0.32 : high;
    const sign = (there || Infinity) > (here || Infinity) ? 1 : -1;
    face(open ? 'ceiling' : 'wallpaper', [x, (low + top) / 2, z], axis, sign, half, (top - low) / 2);
  }
  // Drawn first, because on the way down it hides nearly all of the room.
  if (torn) surface('shaft');
  plan.cells.forEach((cell, i) => {
    const x = (cx * CHUNK_CELLS + (i % CHUNK_CELLS) + 0.5) * CELL;
    const z = (cz * CHUNK_CELLS + Math.floor(i / CHUNK_CELLS) + 0.5) * CELL;
    folded = cell.fold;
    const floor = cell.floor;
    if (floor && cell.descent) {
      floorFaces(x, z, CELL, cell.descent, (surface, points) => {
        const material = surface === 'edge' ? 'trim' : surface === 'riser' ? 'panelling' : floor;
        polygon(material, points);
      });
    } else if (floor) face(floor, [x, 0, z], 1, 1, half, half);
    const tornTile = torn && i === 0 && cell.north === Edge.wall;
    if (tornTile) {
      // One row of tiles and the narrow light survive in front of the tear.
      face(cell.ceiling, [x, cell.height, half / 2], 1, -1, half, half / 2);
      const edge = (half - CUT.width) / 2;
      for (const sign of [-1, 1])
        face(
          cell.ceiling,
          [x + sign * (half - edge), cell.height, z + half / 2],
          1,
          -1,
          edge,
          half / 2
        );
    } else if (cell.light < 0) {
      // Leave one fixture out, with a shallow reveal around the cut tiles.
      const gap = PANEL_HALF_SIZE;
      const strip = (half - gap) / 2;
      const lip = 0.055;
      for (const sign of [-1, 1]) {
        const offset = sign * (gap + strip);
        face(cell.ceiling, [x + offset, cell.height, z], 1, -1, strip, half);
        face(cell.ceiling, [x, cell.height, z + offset], 1, -1, gap, strip);
        face('metal', [x + sign * gap, cell.height + lip, z], 0, -sign, gap, lip);
        face('metal', [x, cell.height + lip, z + sign * gap], 2, -sign, gap, lip);
      }
    } else if (cell.height > 0) face(cell.ceiling, [x, cell.height, z], 1, -1, half, half);
    if (cell.east === Edge.open) step(x + half, z, 0, cell.height, cell.eastHeight);
    if (cell.north === Edge.open) step(x, z + half, 2, cell.height, cell.northHeight);
    if (cell.light > 0) {
      const depth = tornTile ? PANEL_HALF_SIZE / 2 : PANEL_HALF_SIZE;
      face(
        'panel',
        [x, cell.height - 0.008, z + depth - PANEL_HALF_SIZE],
        1,
        -1,
        PANEL_HALF_SIZE,
        depth
      );
    }
    wall(x + half, z, false, cell.east, false, cell.wall, i);
    wall(x, z + half, true, cell.north, cell.door, cell.wall, i);
    if (cell.outlook) {
      const sill = cell.outlook === 'gallery' ? 0.76 : 0.14;
      const top = cell.outlook === 'gallery' ? 3.06 : WALL_HEIGHT;
      const front = z + half + t;
      face('infinity', [x, (sill + top) / 2, front + 0.02], 2, 1, half, (top - sill) / 2);
      block('ink', x, sill, front + 0.05, half, 0.033, 0.065);
      if (cell.outlook === 'gallery') {
        block('ink', x, top, front + 0.04, half, 0.036, 0.05);
        for (const dx of [-half + 0.02, half - 0.02])
          block('ink', x + dx, (sill + top) / 2, front + 0.024, 0.02, (top - sill) / 2, 0.026);
      }
    }
    if (cell.detail === 'television') {
      // A school AV trolley with rolled shelf edges, uprights and small casters.
      const cx = x + TV.x,
        cz = z + TV.z - TV.inset;
      const w = TV.halfWidth,
        d = TV.halfDepth;
      for (const top of [0.17, TV.shelf]) {
        upright(surface('ink'), cx, cz, w, d, top - 0.041, top, Sides.all, 0.006, true);
        face('ink', [cx, top - 0.041, cz], 1, -1, w, d);
        block('trim', cx, top - 0.004, cz + d - 0.017, w - 0.025, 0.009, 0.012);
      }
      for (const i of [-1, 1])
        for (const j of [-1, 1]) {
          const px = cx + i * (w - 0.035),
            pz = cz + j * (d - 0.036);
          block('ink', px, 0.455, pz, 0.019, 0.292, 0.019);
          block('metal', px, 0.105, pz, 0.012, 0.027, 0.012);
          upright(surface('ink'), px, pz, 0.037, 0.026, 0, 0.082, Sides.all, 0.014, true);
        }
    }
    const detailStart = vertices.length;
    if (cell.detail === 'window') {
      const left = x - half + t;
      block('trim', left + 0.024, 1.65, z, 0.024, 0.74, 1.01);
      block('glass', left + 0.052, 1.65, z, 0.008, 0.68, 0.94);
      for (let i = -8; i <= 8; i++)
        block('frame', left + 0.108, 1.65 + 0.08 * i, z, 0.037, 0.013, 0.966);
      for (const side of [-1, 1])
        block('trim', left + 0.148, 1.65, z + side * 0.69, 0.005, 0.69, 0.006);
      upright(
        surface('frame'),
        left + 0.115,
        z,
        0.115,
        1.02,
        0.897,
        0.953,
        Sides.all,
        TRIM_RADIUS,
        true
      );
      face('frame', [left + 0.115, 0.897, z], 1, -1, 0.115, 1.02);
    }
    if (cell.detail === 'workstation') {
      const back = z - half + t;
      block('trim', x + 0.2, 1.78, back + 0.018, 0.88, 0.45, 0.018);
      block('panelling', x + 0.2, 1.78, back + 0.04, 0.846, 0.416, 0.006);
      // A corkboard, pinned sheets and loose manila folders.
      for (let j = 0; j < 5; j++) {
        const px = x - 0.41 + 0.299 * j;
        const py = 1.84 - 0.103 * (j % 3);
        block(j === 2 ? 'manila' : 'paper', px, py, back + 0.05, 0.108, 0.148, 0.003);
        block('pin', px, py + 0.122, back + 0.058, 0.009, 0.009, 0.005);
        for (let line = 0; line < 5; line++)
          face(
            'ink',
            [px - 0.01, py + 0.06 - line * 0.024, back + 0.055],
            2,
            1,
            line === 0 ? 0.034 : 0.071,
            0.003
          );
      }
      for (let j = 0; j < 3; j++) {
        block(
          j === 1 ? 'ink' : 'manila',
          x + 0.76 - j * 0.03,
          0.795 + j * 0.021,
          z - 0.57 + j * 0.036,
          0.175,
          0.006,
          0.135
        );
        block(
          'paper',
          x + 0.76 - j * 0.03,
          0.805 + j * 0.021,
          z - 0.57 + j * 0.036,
          0.16,
          0.005,
          0.12
        );
      }
    }
    if (cell.detailScale) {
      // Match the desks. Keep the blinds and corkboard flush against their walls.
      const scale = cell.detailScale;
      const left = x - half + t;
      const back = z - half + t;
      const originX = cell.detail === 'window' ? left : x - half;
      const originZ = cell.detail === 'window' ? z : back;
      for (let j = detailStart; j < vertices.length; j += VERTEX_FLOATS) {
        vertices[j] = originX + (vertices[j]! - originX) * scale;
        vertices[j + 1] = vertices[j + 1]! * scale;
        vertices[j + 2] = originZ + (vertices[j + 2]! - originZ) * scale;
      }
    }
    // Turn the fittings about the centre of their cell, including the face normals.
    if (cell.turnDetail) {
      for (let j = detailStart; j < vertices.length; j += VERTEX_FLOATS) {
        vertices[j] = 2 * x - vertices[j]!;
        vertices[j + 2] = 2 * z - vertices[j + 2]!;
        vertices[j + 3] = -vertices[j + 3]!;
        vertices[j + 5] = -vertices[j + 5]!;
      }
    }
    if (cell.pillar) {
      const w = cell.height === HALL_HEIGHT ? HALL_COLUMN : PILLAR_HALF_SIZE;
      // A post straddles four floor and ceiling sections.
      wallSection(
        cell.wall.startsWith('plain') ? cell.wall : 'wallpaper',
        x + half,
        z + half,
        w,
        w,
        Sides.all,
        Math.max(WALL_HEIGHT, cell.pillarTop ?? cell.height),
        MAX_DROP
      );
      if (cell.height === HALL_HEIGHT) {
        block('frame', x + half, HALL_HEIGHT - 0.19, z + half, w + 0.16, 0.19, w + 0.16);
        upright(
          surface('trim'),
          x + half,
          z + half,
          w + 0.027,
          w + 0.027,
          0,
          0.42,
          Sides.all,
          TRIM_RADIUS,
          true
        );
      }
    }
  });
  const batches: Batch[] = [];
  const indices: number[] = [];
  for (const [material, group] of groups) {
    let firstIndex = indices.length;
    // Not all in one call. Safari takes no more than 65536 arguments.
    for (const index of group) indices.push(index);
    if (material === materialId('shaft') && above) {
      batches.push({ material, firstIndex, indexCount: above, falling: true });
      firstIndex += above;
    }
    batches.push({ material, firstIndex, indexCount: indices.length - firstIndex });
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices), batches, walls };
}
