import {
  FIGURE_BASE,
  FIGURE_HEIGHT,
  fromDome,
  ROOM_SOLIDS,
  SOLIDS,
  type Place,
  type Solid,
} from '../dome/plan.ts';
import { IsShut } from '../dome/traits.ts';
import { HINGE, LANDING, fromHome, backWall, landingSolids, type HomePose } from './bedroom.ts';
import { FIRST_DOME } from './domes.ts';
import { createActions, Self, type Entity } from 'koota';
import { quat, vec3, type Quat } from 'math';
import { Stand } from '../figure/traits.ts';
import { BoxCollider, DynamicCollider, MeshCollider } from '../physics/traits.ts';
import { Transform, WorldMatrix } from '../spatial/traits.ts';
import { BOUNCE_REACH, bounceLight } from './bounce.ts';
import {
  MODELS,
  PANEL_RADIANCE,
  modelId,
  type ModelDescription,
  type ModelName,
  type ProxyDescription,
  type Vector,
} from './catalog.ts';
import { lightSeed } from './flicker.ts';
import { floorFaces, floorIndices, MAX_DROP } from './floors.ts';
import { anterooms, createLayout, hash, type Layout, type Room, type Threshold } from './layout.ts';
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
  createSampler,
  isFailing,
  lightColor,
  type Cell,
} from './maze.ts';
import {
  Bedroom,
  BedroomDoor,
  CartPile,
  DoorCycle,
  Outage,
  Chroma,
  Revelation,
  DoorStop,
  Chunk,
  ChunkCells,
  Drift,
  Flicker,
  FloorLamp,
  InChunk,
  FloorPlan,
  Model,
  ModelColliders,
  RectLight,
  Television,
  Topple,
} from './traits.ts';

export type PropOptions = {
  position: Vector;
  rotation?: Quat;
  scale?: number;
  stretch?: Vector;
  /** Block the player. */
  solid?: boolean;
  drift?: number;
  yaw?: number;
  tips?: boolean;
  figure?: { top: number; facing: number };
};

const UP = [0, 1, 0] as const;
const yawOf = (yaw: number): Quat => quat.setAxisAngle(quat.create(), UP, yaw);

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
  let kept: { plan: Layout; state: string; sample: (x: number, z: number) => Cell } | undefined;
  let loads = 0;
  function sampler() {
    const plan = world.get(FloorPlan)!;
    const state = `${!!plan.finalRoom} ${!!plan.blueDoor} ${plan.landing} ${plan.anteroom} ${!!plan.revealed} ${plan.forgets}`;
    if (kept?.plan !== plan || kept.state !== state || loads >= SAMPLER_LOADS) {
      kept = { plan, state, sample: createSampler(plan) };
      loads = 0;
    }
    return kept.sample;
  }

  /** A model from the catalog, with the boxes that stand in for it in collisions. */
  function spawnProp(name: ModelName, options: PropOptions, chunk: Entity, stand?: Entity) {
    const { position, rotation = quat.create(), scale = 1, stretch, solid = true } = options;
    const description: ModelDescription = MODELS[name];
    const size = scale * (description.scale ?? 1);
    const model = world.spawn(
      Transform({ position, rotation, scale: stretch ?? [size, size, size] }),
      WorldMatrix,
      Model({ id: modelId(name), baked: name === 'bedroom' }),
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
    if (description.lamp) model.add(FloorLamp);
    if (options.tips) model.add(Topple({ x: position[0], z: position[2], yaw: options.yaw ?? 0 }));
    if (options.figure) {
      const { top, facing } = options.figure;
      model.add(Stand({ position: [position[0], top, position[2]], facing }));
    }
    if (name === 'bedroomDoor') model.add(BedroomDoor);
    if (stand) model.add(ModelColliders([stand]));
    if (!solid) return;
    if (description.mass) {
      model.add(DynamicCollider({ mass: description.mass, boxes: description.proxies }));
      return;
    }
    if (!description.proxies.length) return;
    const bodies = description.proxies.map((proxy) => {
      const by: Vector = stretch ?? [scale, scale, scale];
      const center = vec3.multiply(vec3.create(), proxy.center, by);
      vec3.transformQuat(center, center, rotation);
      vec3.add(center, center, position);
      const halfExtents = vec3.multiply(vec3.create(), proxy.halfExtents, by);
      return world.spawn(
        Transform({ position: center, rotation }),
        BoxCollider({ halfExtents }),
        InChunk(chunk)
      );
    });
    model.add(ModelColliders(bodies));
  }

  function homeSolid(home: Entity, { center, halfExtents }: ProxyDescription) {
    const pose = home.get(Bedroom)!;
    return world.spawn(
      Transform({ position: fromHome(pose, center), rotation: yawOf(pose.yaw) }),
      BoxCollider({ halfExtents }),
      InChunk(home)
    );
  }

  function spawnBedroom(pose: HomePose) {
    const home = world.spawn(Bedroom(pose));
    const rotation = yawOf(pose.yaw);
    spawnProp('bedroom', { position: [pose.x, 0, pose.z], rotation }, home);
    spawnProp('bedroomDoor', { position: fromHome(pose, HINGE), rotation, solid: false }, home);
    homeSolid(home, { center: [HINGE[0], 1, 1.58], halfExtents: [0.065, 1, 0.46] }).add(DoorStop);
    return home;
  }

  function spawnSolids(place: Place, solids: readonly Solid[]) {
    return solids.map(({ at, half, turn }) => {
      const [x, z] = fromDome(place, at[0], at[2]);
      return world.spawn(
        Transform({ position: [x, at[1], z], rotation: yawOf(turn + place.facing) }),
        BoxCollider({ halfExtents: [...half] })
      );
    });
  }

  function spawnDome(place: Place, chunk: Entity) {
    const { x, z, facing } = place;
    const [, top] = FIGURE_BASE;
    world.spawn(
      Stand({ position: [x, top, z], facing, height: FIGURE_HEIGHT, dome: true }),
      InChunk(chunk)
    );
    for (const solid of spawnSolids(place, SOLIDS)) solid.add(InChunk(chunk));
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
    if (!cells.some((c) => c.floor || c.east || c.north || c.clear)) return chunk;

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

      let television: Entity | undefined;
      if (here.detail === 'television') {
        const halfHeight = (TV.shelf + 0.411 * TV.scale) / 2;
        television = world.spawn(
          Television,
          Transform({ position: [middleX + TV.x, halfHeight, middleZ + TV.z - TV.inset] }),
          BoxCollider({ halfExtents: [TV.halfWidth, halfHeight, TV.halfDepth] }),
          InChunk(chunk)
        );
      }

      if (here.dome) spawnDome(here.dome, chunk);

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
      if (here.props.some((prop) => prop.name === 'shoppingCart'))
        world.spawn(CartPile({ x: middleX + CELL / 2, z: middleZ - CELL / 2 + 1 }), InChunk(chunk));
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
          chunk,
          prop.name === 'television' ? television : undefined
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

  /** Lays out again the loaded chunks that come out different now. */
  function refreshRooms() {
    const sample = sampler();
    const refresh = Array.from(world.query(Chunk)).filter((entity) => {
      const { x, z } = entity.get(Chunk)!;
      return !entity
        .get(ChunkCells)!
        .cells.every((cell, i) =>
          alike(
            cell,
            sample(x * CHUNK_CELLS + (i % CHUNK_CELLS), z * CHUNK_CELLS + Math.floor(i / CHUNK_CELLS))
          )
        );
    });
    for (const entity of refresh) {
      const { x, z } = entity.get(Chunk)!;
      entity.destroy();
      loadChunk(x, z, sample);
    }
  }

  return {
    loadChunk,
    /** Reapply the generator to the loaded area without resetting the visit. */
    rebuildRooms() {
      const previous = world.get(FloorPlan)!;
      const plan = createLayout({ seed: previous.seed, returned: previous.returned });
      for (let i = 0; i < anterooms.indexOf(previous.anteroom); i++) plan.cycleAnteroom();
      if (previous.bedroom) return;
      if (previous.finalRoom) plan.repeat(previous.finalRoom);
      if (previous.blueDoor) plan.lightDoor(previous.blueDoor);
      if (previous.revealed) plan.reveal(previous.revealed);
      if (previous.forgets) plan.forget();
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
    repeat(room: Room) {
      world.get(FloorPlan)!.repeat(room);
      refreshRooms();
    },
    lightDoor(door: Threshold) {
      const plan = world.get(FloorPlan)!;
      if (plan.blueDoor) return;
      plan.lightDoor(door);
      refreshRooms();
      spawnBedroom(plan.entrance!.pose);
    },
    /** Once the white threshold is behind us its place is taken by the back wall. */
    comeHome() {
      const plan = world.get(FloorPlan)!;
      if (plan.bedroom) return;
      plan.comeHome();
      for (const chunk of Array.from(world.query(Chunk))) chunk.destroy();
      const home = world.queryFirst(Bedroom) ?? spawnBedroom({ x: 0, z: 0, yaw: 0 });
      homeSolid(home, backWall);
      world.set(Revelation, { since: 0, glow: 0 });
    },
    /** Build the next maze while the bedroom door is still shut. */
    joinLanding(elapsed: number) {
      const previous = world.get(FloorPlan)!;
      const plan = createLayout({ seed: hash(previous, 0, 0, 975), returned: true });
      plan.comeHome(true);
      world.set(FloorPlan, plan);
      world.queryFirst(Bedroom)!.destroy();
      const home = spawnBedroom(LANDING);
      homeSolid(home, backWall);
      for (const box of landingSolids) homeSolid(home, box);
      world.set(Revelation, { returnedAt: elapsed });
      world.set(DoorCycle, { locked: true, power: 1, spill: 1 });
      world.set(Outage, { circuit: 0, power: 1, next: Infinity, cooldown: 0 });
      world.set(Chroma, { strength: 0, changed: -1, turn: 0 });
    },
    returnToOffice() {
      world.queryFirst(Bedroom)!.destroy();
      world.get(FloorPlan)!.leaveHome();
      world.set(Revelation, { since: Infinity });
      refreshRooms();
    },
    /** Visit the dome directly in the development tools. */
    forget(room: Room) {
      const plan = world.get(FloorPlan)!;
      plan.reveal(room);
      plan.forget();
      for (const solid of spawnSolids(FIRST_DOME, ROOM_SOLIDS)) solid.add(IsShut);
      refreshRooms();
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
