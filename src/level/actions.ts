import { createActions, type Entity } from 'koota';
import { quat, vec3, type Quat } from 'math';
import { BoxCollider, MeshCollider } from '../physics/traits.ts';
import { Transform, WorldMatrix } from '../spatial/traits.ts';
import { MODELS, PANEL_RADIANCE, modelId, type ModelName, type Vector } from './catalog.ts';
import { lightSeed } from './flicker.ts';
import { floorFaces, floorIndices, MAX_DROP } from './floors.ts';
import { anterooms } from './layout.ts';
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
  WALL_HEIGHT,
  WALL_THICKNESS,
  createMaze,
  createSampler,
  lightColor,
  type Cell,
} from './maze.ts';
import { Chunk, ChunkCells, Drift, Flicker, InChunk, FloorPlan, Model, RectLight } from './traits.ts';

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

// Bounce light for the cells of a chunk: every light nearby floods out through the open
// edges around it, losing some at each cell
function bounceLight(cell: (x: number, z: number) => Cell, originX: number, originZ: number) {
  // Separate sky exposure from the RGB light of the panels so the sky can
  // change across all loaded chunks without rebaking the maze.
  const ambient = new Float32Array(CHUNK_CELLS * CHUNK_CELLS * 4);
  let reserveBounce: Float32Array | undefined;
  let circuits: Map<number, Float32Array> | undefined;
  const span = 2 * BOUNCE_REACH + 1;
  const reached = new Uint8Array(span * span);
  const queue: number[] = [];

  for (let lz = originZ - BOUNCE_REACH; lz < originZ + CHUNK_CELLS + BOUNCE_REACH; lz++) {
    for (let lx = originX - BOUNCE_REACH; lx < originX + CHUNK_CELLS + BOUNCE_REACH; lx++) {
      const source = cell(lx, lz);
      const sky = source.light < 0 || source.height === 0;
      if (source.light === 0 && !sky) continue;
      if (!source.floor) continue;
      const [r, g, b] = lightColor(source.hue);
      const area = source.light < 0 ? ((2 * PANEL_HALF_SIZE) / CELL) ** 2 : 1;
      const strength = sky ? area : source.intensity * (source.light === 2 ? 0.45 : 1);
      let circuit = source.circuit ? circuits?.get(source.circuit) : undefined;

      reached.fill(0);
      queue.length = 0;
      queue.push(lx, lz, 0);
      reached[BOUNCE_REACH * span + BOUNCE_REACH] = 1;
      for (let head = 0; head < queue.length; head += 3) {
        const x = queue[head]!;
        const z = queue[head + 1]!;
        const steps = queue[head + 2]!;
        const here = cell(x, z);
        // Under a missing ceiling most of a panel's light is gone for good
        const energy = strength * BOUNCE_KEEP ** steps * (here.height === 0 && !sky ? 0.4 : 1);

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

        const visit = (nx: number, nz: number, edge: Edge) => {
          const key = (nz - lz + BOUNCE_REACH) * span + (nx - lx + BOUNCE_REACH);
          if (edge === Edge.wall || reached[key]) return;
          reached[key] = 1;
          // A doorway lets through about what two cells of open floor would
          queue.push(nx, nz, steps + (edge === Edge.doorway ? 3 : 1));
        };
        visit(x + 1, z, here.east);
        visit(x - 1, z, cell(x - 1, z).east);
        visit(x, z + 1, here.north);
        visit(x, z - 1, cell(x, z - 1).north);
      }
    }
  }
  return { ambient, reserveBounce, circuits };
}

export const levelActions = createActions((world) => {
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

  function loadChunk(chunkX: number, chunkZ: number, sample = createSampler(world.get(FloorPlan)!)) {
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
    const tall = (WALL_HEIGHT + MAX_DROP) / 2;
    const thin = WALL_THICKNESS / 2;
    const long = CELL / 2 + thin;
    // A wall with a doorway in it blocks as the two pieces either side of the opening
    const side = (long - DOOR_WIDTH / 2) / 2;
    const aside = DOOR_WIDTH / 2 + side;
    const block = (chunk: Entity, x: number, z: number, halfX: number, halfZ: number) =>
      world.spawn(
        Transform({ position: [x, WALL_HEIGHT - tall, z] }),
        BoxCollider({ halfExtents: [halfX, tall, halfZ] }),
        InChunk(chunk)
      );
    cells.forEach((here, index) => {
      const x = originX + (index % CHUNK_CELLS);
      const z = originZ + Math.floor(index / CHUNK_CELLS);
      const east = (x + 1) * CELL;
      const north = (z + 1) * CELL;
      const middleX = (x + 0.5) * CELL;
      const middleZ = (z + 0.5) * CELL;

      if (uneven) {
        floorFaces(middleX, middleZ, CELL, here.descent, (_, points) => {
          floorIndices(indices, positions.length / 3, points.length);
          for (const point of points) positions.push(...point);
        });
      }
      if (here.east === Edge.wall) block(chunk, east, middleZ, thin, long);
      if (here.east === Edge.doorway) {
        block(chunk, east, middleZ - aside, thin, side);
        block(chunk, east, middleZ + aside, thin, side);
      }
      if (here.north === Edge.wall) block(chunk, middleX, north, long, thin);
      if (here.north === Edge.doorway) {
        block(chunk, middleX - aside, north, side, thin);
        block(chunk, middleX + aside, north, side, thin);
      }
      if (here.pillar) {
        const size = here.height === HALL_HEIGHT ? HALL_COLUMN : PILLAR_HALF_SIZE;
        block(chunk, east, north, size, size);
      }
      if (here.light > 0) {
        const light = world.spawn(
          Transform({ position: [middleX, here.height - 0.008, middleZ] }),
          RectLight({
            halfSize: [PANEL_HALF_SIZE, PANEL_HALF_SIZE],
            color: lightColor(here.hue),
            intensity: here.intensity * PANEL_RADIANCE,
            switched: here.light === 3,
            circuit: here.circuit ?? 0,
            reserve: here.reserve ?? 0,
          }),
          InChunk(chunk)
        );
        if (here.light === 2) light.add(Flicker({ seed: lightSeed(x, z) }));
      }
      for (const prop of here.props) {
        const rotation = yawOf(prop.yaw ?? 0);
        if (prop.roll) quat.rotateZ(rotation, rotation, prop.roll);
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
      const sample = createSampler(plan);
      const loaded = Array.from(world.query(Chunk));
      world.set(FloorPlan, plan);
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
      const sample = createSampler(plan);
      // Include the shared walls and the reach of the baked light.
      const refresh: Entity[] = [];
      world.query(Chunk).each((chunk, entity) => {
        const x = chunk.x * CHUNK_CELLS,
          z = chunk.z * CHUNK_CELLS;
        const gap = Math.max(
          room.x - x - CHUNK_CELLS,
          x - room.x - room.width,
          room.z - z - CHUNK_CELLS,
          z - room.z - room.length
        );
        if (gap <= 0) refresh.push(entity);
        else if (gap < BOUNCE_REACH) {
          // Keep the bodies in chunks that only receive different light.
          const { cells } = entity.get(ChunkCells)!;
          entity.set(ChunkCells, { cells, ...bounceLight(sample, x, z) });
        }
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
