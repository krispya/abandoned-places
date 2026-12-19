import { createActions, Self, type Entity } from 'koota';
import { quat, vec3, type Quat } from 'math';
import { BoxCollider, DynamicCollider, MeshCollider } from '../physics/traits.ts';
import { Transform, WorldMatrix } from '../spatial/traits.ts';
import { MODELS, PANEL_RADIANCE, modelId, type ModelName, type Vector } from './catalog.ts';
import { lightSeed } from './flicker.ts';
import { floorFaces, floorIndices, MAX_DROP } from './floors.ts';
import { anterooms, type Layout } from './layout.ts';
import {
  CELL,
  CHUNK_CELLS,
  CHUNK_SIZE,
  DOOR_WIDTH,
  Edge,
  PANEL_HALF_SIZE,
  HALL_HEIGHT,
  HALL_COLUMN,
  PILLAR_HALF_SIZE,
  TV,
  WALL_HEIGHT,
  WALL_THICKNESS,
  createMaze,
  createSampler,
  isFailing,
  lightColor,
  type Cell,
} from './maze.ts';
import {
  Chunk,
  ChunkCells,
  Drift,
  Flicker,
  InChunk,
  FloorPlan,
  Model,
  RectLight,
  Television,
} from './traits.ts';

export type PropOptions = {
  position: Vector;
  rotation?: Quat;
  scale?: number;
  /** Block the player. */
  solid?: boolean;
  drift?: number;
};

/** How far bounce light is followed from a light, in cells, and what survives each cell. */
const BOUNCE_REACH = 6;
const BOUNCE_KEEP = 0.56;

const UP = [0, 1, 0] as const;
const yawOf = (yaw: number): Quat => quat.setAxisAngle(quat.create(), UP, yaw);

// A flood runs at most BOUNCE_REACH cells from its light, and a light that far from a chunk can
// still reach it. One more cell to the west and south holds the edges on those sides.
const FLOOD_SPAN = 2 * BOUNCE_REACH + 1;
const HALO = 2 * BOUNCE_REACH + 1;
const WINDOW = CHUNK_CELLS + 2 * HALO;
/** What survives each number of steps. A doorway counts for three, so a flood can end on eight. */
const KEPT = Array.from({ length: BOUNCE_REACH + 3 }, (_, steps) => BOUNCE_KEEP ** steps);
const _reached = new Uint8Array(FLOOD_SPAN * FLOOD_SPAN);
// Each cell of a flood is queued once: its column, its row, the steps taken to it and how
// many cells it is from the light.
const _queue = new Int32Array(FLOOD_SPAN * FLOOD_SPAN * 4);
const _window = Array.from<Cell | undefined>({ length: WINDOW * WINDOW });

/**
 * Bounce light for the cells of a chunk: every light nearby floods out through the open
 * edges around it, losing some at each cell.
 */
export function bounceLight(
  sample: (x: number, z: number) => Cell,
  originX: number,
  originZ: number
) {
  // Separate sky exposure from the RGB light of the panels so the sky can
  // change across all loaded chunks without rebaking the maze.
  const ambient = new Float32Array(CHUNK_CELLS * CHUNK_CELLS * 4);
  let reserveBounce: Float32Array | undefined;
  let circuits: Map<number, Float32Array> | undefined;

  // A flood asks for the same few cells again and again. Keep the ones it has seen in a
  // square around the chunk, where finding one again is a single lookup.
  const cornerX = originX - HALO;
  const cornerZ = originZ - HALO;
  _window.fill(undefined);
  const cell = (x: number, z: number) => {
    const at = (z - cornerZ) * WINDOW + (x - cornerX);
    return (_window[at] ??= sample(x, z));
  };

  // How many cells lie between a cell and the chunk. A flood has BOUNCE_REACH cells to cross
  // in all, so a cell further from the chunk than it has left to go can bring it nothing.
  // Neither can any cell first reached through it, which is at least as badly placed.
  const lastX = originX + CHUNK_CELLS - 1;
  const lastZ = originZ + CHUNK_CELLS - 1;
  const away = (x: number, z: number) =>
    Math.max(0, originX - x, x - lastX) + Math.max(0, originZ - z, z - lastZ);

  let lx = 0;
  let lz = 0;
  let steps = 0;
  let crossed = 0;
  let tail = 0;
  const visit = (nx: number, nz: number, edge: Edge) => {
    const key = (nz - lz + BOUNCE_REACH) * FLOOD_SPAN + (nx - lx + BOUNCE_REACH);
    if (edge === Edge.wall || _reached[key]) return;
    if (away(nx, nz) > BOUNCE_REACH - crossed - 1) return;
    _reached[key] = 1;
    _queue[tail] = nx;
    _queue[tail + 1] = nz;
    // A doorway lets through about what two cells of open floor would
    _queue[tail + 2] = steps + (edge === Edge.doorway ? 3 : 1);
    _queue[tail + 3] = crossed + 1;
    tail += 4;
  };

  for (lz = originZ - BOUNCE_REACH; lz < originZ + CHUNK_CELLS + BOUNCE_REACH; lz++) {
    for (lx = originX - BOUNCE_REACH; lx < originX + CHUNK_CELLS + BOUNCE_REACH; lx++) {
      if (away(lx, lz) > BOUNCE_REACH) continue;
      const source = cell(lx, lz);
      const sky = source.light < 0 || source.height === 0;
      if (source.light === 0 && !sky) continue;
      if (!source.floor) continue;
      const [r, g, b] = lightColor(source.hue);
      const area = source.light < 0 ? ((2 * PANEL_HALF_SIZE) / CELL) ** 2 : 1;
      const strength = sky ? area : source.intensity * (isFailing(source.light) ? 0.45 : 1);
      let circuit = source.circuit ? circuits?.get(source.circuit) : undefined;

      _reached.fill(0);
      _queue[0] = lx;
      _queue[1] = lz;
      _queue[2] = 0;
      _queue[3] = 0;
      tail = 4;
      _reached[BOUNCE_REACH * FLOOD_SPAN + BOUNCE_REACH] = 1;
      for (let head = 0; head < tail; head += 4) {
        const x = _queue[head]!;
        const z = _queue[head + 1]!;
        steps = _queue[head + 2]!;
        crossed = _queue[head + 3]!;
        const here = cell(x, z);
        // Under a missing ceiling most of a panel's light is gone for good
        const energy = strength * KEPT[steps]! * (here.height === 0 && !sky ? 0.4 : 1);

        const cx = x - originX;
        const cz = z - originZ;
        if (cx >= 0 && cz >= 0 && cx < CHUNK_CELLS && cz < CHUNK_CELLS) {
          const at = (cz * CHUNK_CELLS + cx) * 4;
          if (sky) ambient[at + 3] += energy;
          else {
            ambient[at] += r * energy;
            ambient[at + 1] += g * energy;
            ambient[at + 2] += b * energy;
            // Keep the circuit's share of the bounce wherever it reaches,
            // including through open doors and across chunk boundaries.
            if (source.circuit) {
              if (!circuit) {
                circuits ??= new Map();
                circuit = new Float32Array(ambient.length);
                circuits.set(source.circuit, circuit);
              }
              circuit[at] += r * energy;
              circuit[at + 1] += g * energy;
              circuit[at + 2] += b * energy;
              if (steps === 0) circuit[at + 3] = 1;
            }
            if (source.reserve) {
              // Follow the same path around corners on reserve power.
              reserveBounce ??= new Float32Array(ambient.length);
              const retained = energy * source.reserve;
              reserveBounce[at] += r * retained;
              reserveBounce[at + 1] += g * retained;
              reserveBounce[at + 2] += b * retained;
            }
          }
        }
        if (steps >= BOUNCE_REACH) continue;

        visit(x + 1, z, here.east);
        visit(x - 1, z, cell(x - 1, z).east);
        visit(x, z + 1, here.north);
        visit(x, z - 1, cell(x, z - 1).north);
      }
    }
  }
  return { ambient, reserveBounce, circuits };
}

/** Whether two pieces of a chunk's plan hold the same numbers, names and lists all the way down. */
function alike(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (a instanceof Map) {
    if (!(b instanceof Map) || a.size !== b.size) return false;
    for (const [key, value] of a) if (!b.has(key) || !alike(value, b.get(key))) return false;
    return true;
  }
  if (ArrayBuffer.isView(a)) {
    const [left, right] = [a, b] as unknown as [ArrayLike<number>, ArrayLike<number>];
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
    return true;
  }
  const [left, right] = [a, b] as [Record<string, unknown>, Record<string, unknown>];
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  for (const key of keys) if (!alike(left[key], right[key])) return false;
  return true;
}

/** Chunks loaded through one sampler before it is started afresh, to let go of ground left behind. */
const SAMPLER_LOADS = 96;

export const levelActions = createActions((world) => {
  // Neighbouring chunks flood their light through the same cells, so one sampler serves
  // every load for as long as the layout stays as it is.
  let kept: { plan: Layout; anteroom: string; sample: (x: number, z: number) => Cell } | undefined;
  let loads = 0;
  function sampler() {
    const plan = world.get(FloorPlan)!;
    if (kept?.plan !== plan || kept.anteroom !== plan.anteroom || loads >= SAMPLER_LOADS) {
      kept = { plan, anteroom: plan.anteroom, sample: createSampler(plan) };
      loads = 0;
    }
    return kept.sample;
  }

  /** A model from the catalog, with the boxes that stand in for it in collisions. */
  function spawnProp(name: ModelName, options: PropOptions, chunk: Entity) {
    const { position, rotation = quat.create(), scale = 1, solid = true } = options;
    const description = MODELS[name];
    const size = scale * ('scale' in description ? description.scale : 1);
    const model = world.spawn(
      Transform({ position, rotation, scale: [size, size, size] }),
      WorldMatrix,
      Model({ id: modelId(name) }),
      InChunk(chunk)
    );
    if (options.drift)
      model.add(
        Drift({
          height: position[1],
          amplitude: options.drift,
          phase: position[0] * 0.41 + position[2] * 0.22,
        })
      );
    if (!solid) return;
    if ('mass' in description) {
      model.add(DynamicCollider({ mass: description.mass, boxes: description.proxies }));
      return;
    }
    for (const proxy of description.proxies) {
      const center = vec3.scale(vec3.create(), proxy.center, scale);
      vec3.transformQuat(center, center, rotation);
      vec3.add(center, center, position);
      const halfExtents = vec3.scale(vec3.create(), proxy.halfExtents, scale);
      world.spawn(
        Transform({ position: center, rotation }),
        BoxCollider({ halfExtents }),
        InChunk(chunk)
      );
    }
  }

  function loadChunk(chunkX: number, chunkZ: number, sample = sampler()) {
    loads++;
    const originX = chunkX * CHUNK_CELLS;
    const originZ = chunkZ * CHUNK_CELLS;

    const cells: Cell[] = [];
    for (let z = 0; z < CHUNK_CELLS; z++) {
      for (let x = 0; x < CHUNK_CELLS; x++) {
        cells.push(sample(originX + x, originZ + z));
      }
    }
    const chunk = world.spawn(
      Chunk({ x: chunkX, z: chunkZ }),
      ChunkCells({ cells, ...bounceLight(sample, originX, originZ) })
    );
    if (!cells.some((c) => c.floor || c.east || c.north)) return chunk;

    // Flat chunks keep the single slab. In a split-level chunk the controller
    // walks the same treads and planes as the visible floor.
    const uneven = cells.some((cell) => cell.descent);
    if (!uneven) {
      world.spawn(
        Transform({ position: [(chunkX + 0.5) * CHUNK_SIZE, -0.5, (chunkZ + 0.5) * CHUNK_SIZE] }),
        BoxCollider({ halfExtents: [CHUNK_SIZE / 2, 0.5, CHUNK_SIZE / 2] }),
        InChunk(chunk)
      );
    }
    const positions: number[] = [];
    const indices: number[] = [];
    const thin = WALL_THICKNESS / 2;
    const long = CELL / 2 + thin;
    // A wall with a doorway in it blocks as the two pieces either side of the opening
    const side = (long - DOOR_WIDTH / 2) / 2;
    const aside = DOOR_WIDTH / 2 + side;
    // Falling objects can hit the upper part of a wall in a double-height bay.
    const block = (x: number, z: number, halfX: number, halfZ: number, top: number) =>
      world.spawn(
        Transform({ position: [x, (top - MAX_DROP) / 2, z] }),
        BoxCollider({ halfExtents: [halfX, (top + MAX_DROP) / 2, halfZ] }),
        InChunk(chunk)
      );
    cells.forEach((here, index) => {
      const x = originX + (index % CHUNK_CELLS);
      const z = originZ + Math.floor(index / CHUNK_CELLS);
      const east = (x + 1) * CELL;
      const north = (z + 1) * CELL;
      const middleX = (x + 0.5) * CELL;
      const middleZ = (z + 0.5) * CELL;

      if (here.detail === 'television') {
        const halfHeight = (TV.shelf + 0.411 * TV.scale) / 2;
        world.spawn(
          Television,
          Transform({ position: [middleX + TV.x, halfHeight, middleZ + TV.z - TV.inset] }),
          BoxCollider({ halfExtents: [TV.halfWidth, halfHeight, TV.halfDepth] }),
          InChunk(chunk)
        );
      }

      if (uneven) {
        floorFaces(middleX, middleZ, CELL, here.descent, (_, points) => {
          floorIndices(indices, positions.length / 3, points.length);
          for (const point of points) positions.push(...point);
        });
      }
      const eastTop = Math.max(WALL_HEIGHT, here.height, here.eastHeight);
      const northTop = Math.max(WALL_HEIGHT, here.height, here.northHeight);
      if (here.east === Edge.wall) block(east, middleZ, thin, long, eastTop);
      if (here.east === Edge.doorway) {
        block(east, middleZ - aside, thin, side, eastTop);
        block(east, middleZ + aside, thin, side, eastTop);
      }
      if (here.north === Edge.wall) block(middleX, north, long, thin, northTop);
      if (here.north === Edge.doorway) {
        block(middleX - aside, north, side, thin, northTop);
        block(middleX + aside, north, side, thin, northTop);
      }
      if (here.pillar) {
        const size = here.height === HALL_HEIGHT ? HALL_COLUMN : PILLAR_HALF_SIZE;
        block(east, north, size, size, Math.max(WALL_HEIGHT, here.pillarTop ?? here.height));
      }
      if (here.light > 0) {
        const light = world.spawn(
          Transform({ position: [middleX, here.height - 0.008, middleZ] }),
          RectLight({
            halfSize: [PANEL_HALF_SIZE, PANEL_HALF_SIZE],
            color: lightColor(here.hue),
            intensity: here.intensity * PANEL_RADIANCE,
            switched: here.light >= 3,
            circuit: here.circuit ?? 0,
            reserve: here.reserve ?? 0,
          }),
          InChunk(chunk)
        );
        if (isFailing(here.light)) light.add(Flicker({ seed: lightSeed(x, z) }));
      }
      for (const prop of here.props) {
        const rotation = prop.rotation ?? yawOf(prop.yaw ?? 0);
        if (prop.roll && !prop.rotation) quat.rotateZ(rotation, rotation, prop.roll);
        spawnProp(
          prop.name,
          {
            ...prop,
            position: [middleX + prop.x, prop.y ?? 0, middleZ + prop.z],
            rotation,
          },
          chunk
        );
      }
    });
    if (uneven) {
      world.spawn(
        MeshCollider({ positions: new Float32Array(positions), indices: new Uint32Array(indices) }),
        InChunk(chunk)
      );
    }
    return chunk;
  }

  return {
    loadChunk,
    /** Reapply the generator to the loaded area without resetting the visit. */
    rebuildRooms() {
      const previous = world.get(FloorPlan)!;
      const plan = createMaze(previous.seed);
      for (let i = 0; i < anterooms.indexOf(previous.anteroom); i++) plan.cycleAnteroom();
      const loaded = Array.from(world.query(Chunk));
      world.set(FloorPlan, plan);
      const sample = sampler();
      // Destroying a chunk also removes its old colliders, lights and props.
      for (const entity of loaded) {
        const { x, z } = entity.get(Chunk)!;
        entity.destroy();
        loadChunk(x, z, sample);
      }
    },
    cycleAnteroom() {
      const plan = world.get(FloorPlan)!;
      plan.cycleAnteroom();
      const room = plan.at(0, -3).room;
      const sample = sampler();
      // The shared walls and the reach of the baked light take in more chunks than the room
      // changes. One that comes out the same is left alone, with its bodies, and whoever draws
      // it has nothing to rebuild. One with the same cells and different light keeps its bodies.
      const refresh: Entity[] = [];
      world.query(Chunk, Self).each((chunk, entity) => {
        const x = chunk.x * CHUNK_CELLS,
          z = chunk.z * CHUNK_CELLS;
        const gap = Math.max(
          room.x - x - CHUNK_CELLS,
          x - room.x - room.width,
          room.z - z - CHUNK_CELLS,
          z - room.z - room.length
        );
        if (gap >= BOUNCE_REACH) return;
        const before = entity.get(ChunkCells)!;
        if (gap <= 0) {
          const same = before.cells.every((cell, index) =>
            alike(cell, sample(x + (index % CHUNK_CELLS), z + Math.floor(index / CHUNK_CELLS)))
          );
          if (!same) return void refresh.push(entity);
        }
        const light = bounceLight(sample, x, z);
        const lit =
          alike(light.ambient, before.ambient) &&
          alike(light.reserveBounce, before.reserveBounce) &&
          alike(light.circuits, before.circuits);
        if (!lit) entity.set(ChunkCells, { ...before, ...light });
      });
      for (const entity of refresh) {
        const { x, z } = entity.get(Chunk)!;
        entity.destroy();
        loadChunk(x, z, sample);
      }
    },
    /** Loads every chunk within `radius` chunks of a point at once. For before the first frame. */
    loadAround: (x: number, z: number, radius: number) => {
      const centerX = Math.floor(x / CHUNK_SIZE);
      const centerZ = Math.floor(z / CHUNK_SIZE);
      const loaded = new Set<string>();
      world.query(Chunk).each((chunk) => loaded.add(`${chunk.x},${chunk.z}`));
      for (let chunkZ = centerZ - radius; chunkZ <= centerZ + radius; chunkZ++) {
        for (let chunkX = centerX - radius; chunkX <= centerX + radius; chunkX++) {
          if (!loaded.has(`${chunkX},${chunkZ}`)) loadChunk(chunkX, chunkZ);
        }
      }
    },
  };
});
