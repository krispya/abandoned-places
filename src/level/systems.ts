import { Global, R, type World } from 'koota';
import { quat } from 'math';
import { CameraMotion } from '../camera/traits.ts';
import { placeCharacter } from '../physics/context.ts';
import { Character, Physics } from '../physics/traits.ts';
import { IsPlayer, Look, Velocity } from '../player/traits.ts';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import { levelActions } from './actions.ts';
import { CELL, CHUNK_SIZE } from './maze.ts';
import { centre, rand, type Layout, type Room } from './layout.ts';
import {
  Chunk,
  ChunkCells,
  DoorCycle,
  Drift,
  IsChunkLoader,
  Outage,
  Passage,
  FloorPlan,
} from './traits.ts';

/** Chunks this near a loader are loaded, in chunks. One further out and they are let go. */
export const LOAD_RADIUS = 3;
/** Chunks loaded in one frame at most, so that walking into new ground never stalls a frame. */
const LOADS_PER_FRAME = 1;

const _loaded = new Set<number>();
const key = (x: number, z: number) => (x + 32768) * 65536 + (z + 32768);

/** Keeps the maze loaded around whoever wanders it: nearest ground first, and gone once it is far behind. */
export function streamChunks(world: World) {
  world.query(R(Transform), IsChunkLoader).each((transform) => {
    const centerX = Math.floor(transform.position.$0 / CHUNK_SIZE);
    const centerZ = Math.floor(transform.position.$2 / CHUNK_SIZE);

    _loaded.clear();
    world.query(R(Chunk)).each((chunk, entity) => {
      const distance = Math.max(Math.abs(chunk.x - centerX), Math.abs(chunk.z - centerZ));
      if (distance > LOAD_RADIUS + 1) entity.destroy();
      else _loaded.add(key(chunk.x, chunk.z));
    });

    // Rings outward from the loader, so what is nearest comes first
    const { loadChunk } = levelActions(world);
    let budget = LOADS_PER_FRAME;
    for (let ring = 0; ring <= LOAD_RADIUS && budget > 0; ring++) {
      for (let dz = -ring; dz <= ring && budget > 0; dz++) {
        for (let dx = -ring; dx <= ring && budget > 0; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          if (_loaded.has(key(centerX + dx, centerZ + dz))) continue;
          loadChunk(centerX + dx, centerZ + dz);
          budget--;
        }
      }
    }
  });
}

// Both bends have the same finishes and light pattern. Cross between them
// halfway along the passage, when neither threshold is visible.
export function crossFold(world: World) {
  world
    .query(Transform, Look, Velocity, R(Character, Global(Physics), Global(FloorPlan)), IsPlayer)
    .each((transform, look, velocity, body, physics, layout) => {
      const x = transform.position.$0;
      const z = transform.position.$2;
      const row = Math.floor(z / CELL);
      const room = layout.at(Math.floor(x / CELL), row).room;
      if (room.kind !== 'tunnel') return;
      const bend = row - centre(room.z, room.length);
      if (Math.abs(bend) !== 2) return;
      const direction = Math.sign(bend);
      const mirrorX = (2 * room.x + room.width) * CELL;
      const mirrorZ = (2 * room.z + room.length) * CELL;
      const toward = room.variant % 2 === 0 ? 1 : -1;
      if ((x - mirrorX / 2) * toward <= 0.02) return;
      const next: [number, number, number] = [mirrorX - x, transform.position.$1, mirrorZ - z];
      placeCharacter(physics, body, next);
      transform.position.write(next);
      look.yaw += direction * Math.PI;
      transform.rotation.write(quat.setAxisAngle(quat.create(), [0, 1, 0], look.yaw));
      velocity.value.$0 *= -1;
      velocity.value.$2 *= -1;

      // Carry the camera spring across too. Otherwise it flies through the
      // walls for a few frames while it catches up with the head.
      const camera = world.get(CameraMotion)!;
      camera.position[0] = mirrorX - camera.position[0];
      camera.position[2] = mirrorZ - camera.position[2];
      camera.positionDamper.x.value = mirrorX - camera.positionDamper.x.value;
      camera.positionDamper.x.velocity *= -1;
      camera.positionDamper.z.value = mirrorZ - camera.positionDamper.z.value;
      camera.positionDamper.z.velocity *= -1;
      quat.multiply(camera.rotation, [0, 1, 0, 0], camera.rotation);
      world.set(CameraMotion, camera);
    });
}

const HOLD = { empty: 3.8, records: 3.2, hall: 4.6, waiting: 3.5 };
const FLASH_POWER = 3.4;
const BLACKOUT = 0.26;
const DIM_POWER = 0.0005;

const quietInterval = (plan: Layout, room: Room, elapsed: number) =>
  13 + 11 * rand(plan, room.x, room.z, Math.floor(elapsed));

// Only arm a room after the previous circuit has come back. Doubling back
// or weaving through several doorways cannot trigger a rapid run of cuts.
function updateOutage(world: World, plan: Layout, room: Room) {
  const outage = world.get(Outage)!;
  const { elapsed } = world.get(Time)!;
  if (world.get(DoorCycle)!.power < 1) outage.cooldown = elapsed + 7;
  if (outage.power === 1 && room.circuit !== outage.circuit) {
    outage.circuit = room.circuit;
    outage.next = Infinity;
    // Narrow strips and quiet bays can have no working tubes at all.
    if (room.circuit) {
      for (const chunk of world.query(ChunkCells)) {
        if (!chunk.get(ChunkCells)!.circuits?.has(room.circuit)) continue;
        const delay = 1.3 + 1.55 * rand(plan, room.x, room.z, 802);
        outage.next = Math.max(elapsed + delay, outage.cooldown);
        break;
      }
    }
  } else if (outage.circuit && elapsed >= outage.next) {
    // Let a cut finish in the room it started in, even if we walk out.
    const age = elapsed - outage.next;
    outage.power = age < 0.7 ? Math.max(0, 1 - age / 0.16) : Math.min(1, (age - 0.7) / 0.46);
    outage.cooldown = elapsed + 7;
    if (outage.power === 1 && age >= 0.7) {
      outage.next = elapsed + quietInterval(plan, room, elapsed);
    }
  }
  world.set(Outage, outage);
}

/** Check the player's feet after movement, before committing a change in the dark. */
export function updateDoorCycle(world: World) {
  const cycle = world.get(DoorCycle)!;
  const position = world.queryFirst(IsPlayer)?.get(Transform)?.position;
  if (!position) return;
  const plan = world.get(FloorPlan)!;
  const { room } = plan.at(Math.floor(position[0] / CELL), Math.floor(position[2] / CELL));
  const { delta: dt, elapsed } = world.get(Time)!;
  const inside = room.kind === 'anteroom';
  if (inside) cycle.locked = true;
  cycle.spill = Math.min(1, cycle.spill + dt / 0.11);
  if (inside || (!cycle.locked && room.kind === 'office')) {
    cycle.remaining -= dt;
    if (inside) {
      // Finish the beat we walked into, then leave longer stretches of quiet.
      cycle.power =
        cycle.remaining < 0.88
          ? Math.max(DIM_POWER, Math.min(1, cycle.power) - dt / 0.28)
          : Math.min(1, cycle.power + dt / 0.58);
    } else {
      // Flash the outgoing tubes once, with a 60 ms peak even at low frame rates.
      const untilDark = cycle.remaining - BLACKOUT;
      if (untilDark < 0.16) {
        const rise = Math.min(1, (0.16 - untilDark) / 0.045);
        const cut = Math.max(0, Math.min(1, untilDark / 0.055));
        cycle.power = (1 + (FLASH_POWER - 1) * rise) * cut;
      } else {
        cycle.power = Math.min(1, cycle.power + dt / 0.11);
      }
      // Let the office light lie in the dark room for most of the cut, then hide the swap
      // completely: the last 60 ms are black, which is a whole frame even at 20 a second.
      if (cycle.remaining < 0.14) cycle.spill = Math.max(0, (cycle.remaining - 0.06) / 0.08);
    }
    if (cycle.remaining <= 0) {
      if (inside) {
        cycle.remaining += quietInterval(plan, room, elapsed);
      } else {
        levelActions(world).cycleAnteroom();
        cycle.remaining += HOLD[plan.anteroom];
      }
    }
  } else {
    // Leave the room lit when walking away, including through the side exits.
    cycle.power = Math.min(1, cycle.power + dt / 0.58);
    cycle.remaining = Math.max(cycle.remaining, 1);
  }
  world.set(DoorCycle, cycle);
  updateOutage(world, plan, room);
}

// The first turn gives a glimpse of the other floor. Between thresholds
// progressively more of it lingers, even in the office wing.
const STAGES = [
  { depth: 0, quiet: 0, threshold: 0.48 },
  { depth: 0.045, quiet: 0.29, threshold: 0.73 },
  { depth: 0.13, quiet: 0.32, threshold: 0.8 },
  { depth: 0.27, quiet: 0.35, threshold: 0.85 },
  { depth: 0.49, quiet: 0.38, threshold: 0.9 },
  { depth: 0.73, quiet: 0.41, threshold: 0.95 },
  { depth: 1, quiet: 0.44, threshold: 1 },
];

function forgetting(room: Room) {
  const { stage, crossings } = room;
  const { quiet, threshold } = STAGES[stage]!;
  if (stage !== 0) return crossings % 4 === 0 ? threshold : quiet;
  if (crossings <= 1) return 0;
  if (crossings % 3 === 2) return crossings === 2 ? threshold : 0.68;
  return Math.min(0.27, 0.16 + 0.06 * (crossings - 3));
}

/** A change of scenery is tied to a place. Loops and backtracking never advance a timer. */
export function updatePassage(world: World) {
  world
    .query(Global(Passage), R(Transform, Global(FloorPlan)), IsPlayer)
    .each((passage, transform, layout) => {
      const { room } = layout.at(
        Math.floor(transform.position.$0 / CELL),
        Math.floor(transform.position.$2 / CELL)
      );
      passage.room = room.stage + 1;
      passage.depth = STAGES[room.stage]!.depth;
      passage.forgetting = forgetting(room);
    });
}

export function driftFurniture(world: World) {
  const { elapsed } = world.get(Time)!;
  world.query(Transform, R(Drift)).each((transform, drift) => {
    transform.position.$1 = drift.height + drift.amplitude * Math.sin(elapsed * 0.53 + drift.phase);
  });
}
