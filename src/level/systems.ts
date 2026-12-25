import { Global, R, Self, system, type Entity, type TraitRecord, type World } from 'koota';
import { quat } from 'math';
import { Arrival } from '../arrival/traits.ts';
import { cameraActions } from '../camera/actions.ts';
import { playerActions } from '../player/actions.ts';
import {
  CHILD_SCALE,
  ENTRY,
  REST,
  LANDING,
  OFFICE_BACK,
  inHome,
  HINGE,
  doorAhead,
  openFraction,
} from './bedroom.ts';
import { placeCharacter, wakeBody } from '../physics/context.ts';
import { BoxCollider, Character, DynamicCollider, Physics, RigidBody } from '../physics/traits.ts';
import { IsPlayer, Look, Stature, Velocity } from '../player/traits.ts';
import { Transform } from '../spatial/traits.ts';
import { Time } from '../time/traits.ts';
import { levelActions } from './actions.ts';
import { LAST, LOAD_RADIUS } from './config.ts';
import { chairsOf } from './lamps.ts';
import { leadsTo } from './loops.ts';
import { CELL, cellAt, CHUNK_SIZE, DOOR_WIDTH } from './maze.ts';
import { cellKey, centre, rand, type Layout, type Room } from './layout.ts';
import { forgottenAt } from './forgotten.ts';
import {
  Bedroom,
  BedroomDoor,
  CartPile,
  InChunk,
  DoorStop,
  Stepped,
  Chroma,
  Chunk,
  ChunkCells,
  DoorCycle,
  Exploration,
  Drift,
  IsChunkLoader,
  Outage,
  Passage,
  Revelation,
  FloorPlan,
  Topple,
} from './traits.ts';
import { chooseFall, poseTopple, stepTopple } from './topple.ts';

/** Chunks loaded in one frame at most, so that walking into new ground never stalls a frame. */
const LOADS_PER_FRAME = 1;
/**
 * Chunks let go in one frame at most. Crossing into the next chunk leaves a whole row behind,
 * and each one takes its walls, lights and furniture with it.
 */
const UNLOADS_PER_FRAME = 2;
/** Further out than this a chunk goes at once. Whoever draws the maze counts on its extent. */
const KEEP_RADIUS = LOAD_RADIUS + 3;

const _loaded = new Set<number>();
const key = (x: number, z: number) => (x + 32768) * 65536 + (z + 32768);

/** Keeps the maze loaded around whoever wanders it: nearest ground first, and gone once it is far behind. */
export const streamChunks = system((world) => {
  if (world.get(FloorPlan)?.bedroom) return;
  world.query(R(Transform), IsChunkLoader).each((transform) => {
    const centerX = Math.floor(transform.position.$0 / CHUNK_SIZE);
    const centerZ = Math.floor(transform.position.$2 / CHUNK_SIZE);

    _loaded.clear();
    let unloads = UNLOADS_PER_FRAME;
    world.query(R(Chunk), Self).each((chunk, entity) => {
      const distance = Math.max(Math.abs(chunk.x - centerX), Math.abs(chunk.z - centerZ));
      if (distance > KEEP_RADIUS || (distance > LOAD_RADIUS + 1 && unloads-- > 0)) entity.destroy();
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
});

// Both bends have the same finishes and light pattern. Cross between them
// halfway along the passage, when neither threshold is visible.
export const crossFold = system((world) => {
  if (world.get(FloorPlan)?.bedroom) return;
  world
    .query(
      Transform,
      Look,
      Velocity,
      R(Character, Global(Physics), Global(FloorPlan)),
      IsPlayer,
      Self
    )
    .each((transform, look, velocity, body, physics, layout, entity) => {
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

      // Carry the cameras across too. Otherwise they fly through the walls
      // for a few frames while they catch up with the head.
      cameraActions(world).rebase(entity, direction * Math.PI, mirrorX, mirrorZ);
    });
});

const HOLD = { empty: 3.8, records: 3.2, hall: 4.6, waiting: 3.5 };
const FLASH_POWER = 3.4;
const BLACKOUT = 0.26;
const DIM_POWER = 0.0005;

const quietInterval = (plan: Layout, room: Room, elapsed: number) =>
  13 + 11 * rand(plan, room.x, room.z, Math.floor(elapsed));

// What a tube gives for each unit of its own brightness once it has turned. Blue and red
// carry little brightness for their strength, so they are driven harder than green.
const COLOURS = [
  [3.1, 0.03, 0.02],
  [0.04, 0.2, 4.6],
  [2.5, 0.02, 1.9],
  [0.05, 1.2, 0.1],
  [0.03, 0.9, 1.5],
  [2.4, 0.5, 0.01],
] as const;
// The tubes drop out for a fifth of a second and come back another colour.
const TURN = { enter: 0.45, leave: 0.8, fall: 0.06, dark: 0.2, rise: 0.1 };

/**
 * The lights of a chroma room turn colour soon after someone walks in, turn again every so
 * often while they stay, and go back to their own once they have left. Each change is hidden
 * in a short cut on the room's circuit. Returns whether the circuit is taken up with this.
 */
function turnLights(
  plan: Layout,
  room: Room,
  outage: TraitRecord<typeof Outage>,
  chroma: TraitRecord<typeof Chroma>,
  elapsed: number
) {
  const inside = room.kind === 'chroma' && room.circuit === outage.circuit;
  const coloured = chroma.strength > 0;
  // A cut that has put the colour back still has to bring the lights up again.
  if (!inside && !coloured && chroma.changed !== outage.next) return false;
  if (elapsed < outage.next) {
    // Walking back in before the lights have gone back brings the next colour instead.
    const wait = inside ? TURN.enter : TURN.leave;
    if (inside !== coloured) outage.next = Math.min(outage.next, elapsed + wait);
    return true;
  }
  const age = elapsed - outage.next;
  outage.power =
    age < TURN.dark ? Math.max(0, 1 - age / TURN.fall) : Math.min(1, (age - TURN.dark) / TURN.rise);
  outage.cooldown = elapsed + 7;
  if (age >= TURN.fall && chroma.changed !== outage.next) {
    // Whoever left during the cut comes back to a room as they first saw it.
    chroma.changed = outage.next;
    chroma.strength = inside ? 1 : 0;
    if (inside) {
      // Never the same colour twice running.
      const skip = Math.floor(rand(plan, room.x, room.z, 820 + chroma.turn) * (COLOURS.length - 1));
      chroma.turn += 1 + skip;
      [chroma.red, chroma.green, chroma.blue] = COLOURS[chroma.turn % COLOURS.length]!;
    }
  }
  if (outage.power === 1 && age >= TURN.dark) {
    outage.next = inside
      ? elapsed + 6 + 5 * rand(plan, room.x, room.z, Math.floor(elapsed))
      : Infinity;
  }
  return true;
}

function flashRelay(world: World, plan: Layout, outage: TraitRecord<typeof Outage>, elapsed: number) {
  const age = (elapsed - world.get(Revelation)!.returnedAt) % 5.9;
  const cut = Math.max(Math.min(age - 1.8, 2.61 - age), Math.min(age - 3.81, 4.96 - age));
  outage.circuit = plan.at(0, -3).room.circuit;
  outage.power = 1 - Math.min(1, Math.max(0, cut / 0.1));
  outage.next = Infinity;
}

// Only arm a room after the previous circuit has come back. Doubling back
// or weaving through several doorways cannot trigger a rapid run of cuts.
function updateOutage(
  world: World,
  plan: Layout,
  room: Room,
  outage: TraitRecord<typeof Outage>,
  chroma: TraitRecord<typeof Chroma>,
  elapsed: number
) {
  // Only the bank of lights beyond the returned office loses power. Two
  // unequal dark intervals leave time to make out the far exit between cuts.
  if (plan.returned && !plan.finalRoom) {
    const circuit = plan.at(0, -3).room.circuit;
    if (room.kind === 'office' || room.kind === 'relay') {
      flashRelay(world, plan, outage, elapsed);
      return;
    }
    if (outage.circuit === circuit) {
      outage.circuit = 0;
      outage.power = 1;
    }
  }
  if (turnLights(plan, room, outage, chroma, elapsed)) {
    // The circuit stays with the room until its lights are their own colour again.
  } else if (outage.power === 1 && room.circuit !== outage.circuit) {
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
}

/** Check the player's feet after movement, before committing a change in the dark. */
export const updateDoorCycle = system((world) => {
  if (world.has(Arrival)) return;
  const current = world.get(FloorPlan)!;
  if (current.bedroom) {
    if (current.landing) {
      const outage = world.get(Outage)!;
      flashRelay(world, current, outage, world.get(Time)!.elapsed);
      world.set(Outage, outage);
    }
    return;
  }
  world
    .query(R(Transform, Global(FloorPlan, Time)), Global(DoorCycle, Outage, Chroma), IsPlayer)
    .each(({ position }, plan, { delta: dt, elapsed }, cycle, outage, chroma) => {
      const { room } = plan.at(Math.floor(position.$0 / CELL), Math.floor(position.$2 / CELL));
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
      if (cycle.power < 1) outage.cooldown = elapsed + 7;
      updateOutage(world, plan, room, outage, chroma, elapsed);
    });
});

/** The two mazes have independent origins. While the bedroom is enclosed,
 * express everything in the coordinates of the next one. The pose relative
 * to the furniture, gaze, camera lag and momentum all stay the same. */
function joinLanding(world: World, player: Entity, elapsed: number) {
  const home = world.queryFirst(Bedroom)!.get(Bedroom)!;
  const yaw = LANDING.yaw - home.yaw;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const dx = LANDING.x - c * home.x - s * home.z;
  const dz = LANDING.z - c * home.z + s * home.x;
  const [x, y, z] = player.get(Transform)!.position;
  const next: [number, number, number] = [dx + c * x + s * z, y, dz + c * z - s * x];
  const [vx, vy, vz] = player.get(Velocity)!.value;
  const look = player.get(Look)!;
  levelActions(world).joinLanding(elapsed);
  levelActions(world).loadAround(CELL / 2, 0, 1);
  placeCharacter(world.get(Physics)!, player.get(Character)!, next);
  player.set(Transform, {
    position: next,
    rotation: quat.setAxisAngle(_turned, [0, 1, 0], look.yaw + yaw),
  });
  player.set(Look, { yaw: look.yaw + yaw });
  player.set(Velocity, { value: [c * vx + s * vz, vy, c * vz - s * vx] });
  world.set(Stepped, { x: next[0], z: next[2] });
  cameraActions(world).rebase(player, yaw, dx, dz);
}

/** The blue room and the returned office are physically present on approach.
 * Wait for the camera to clear the jamb before closing the wall behind it. */
export const updateRevelation = system((world) => {
  const player = world.queryFirst(IsPlayer);
  if (!player) return;
  const plan = world.get(FloorPlan)!;
  if (plan.forgets) return;
  const { since, glow } = world.get(Revelation)!;
  const { delta, elapsed } = world.get(Time)!;
  const [x, , z] = player.get(Transform)!.position;
  const level = levelActions(world);
  if (plan.bedroom) {
    if (plan.landing && z < OFFICE_BACK * CELL - 0.46) {
      level.returnToOffice();
      return;
    }
    const age = since + delta;
    world.set(Revelation, { since: age });
    if (!plan.landing && age >= REST - 3) {
      joinLanding(world, player, elapsed);
      return;
    }
    const open = openFraction(age);
    if (open > 0) {
      world.query(Transform, BedroomDoor).each((pose) => {
        pose.rotation.write(
          quat.setAxisAngle(_turned, [0, 1, 0], LANDING.yaw + (open * Math.PI) / 2)
        );
      });
      const stop = world.queryFirst(DoorStop);
      if (open > 0.9 && stop) {
        stop.destroy();
        world.spawn(
          Transform({ position: [LANDING.x - HINGE[2], 1, LANDING.z + HINGE[0] - 0.46] }),
          BoxCollider({ halfExtents: [0.04, 1, 0.46] }),
          InChunk(world.queryFirst(Bedroom)!)
        );
      }
    }
    return;
  }
  const { room } = plan.at(Math.floor(x / CELL), Math.floor(z / CELL));
  if (!plan.finalRoom) {
    if (room.kind === 'memory' && (room.attempt ?? 0) >= LAST) level.repeat(room);
  } else if (!plan.blueDoor) {
    const door = doorAhead(plan.finalRoom, room, x, z);
    if (door) level.lightDoor(door);
  } else {
    if (glow < 1) world.set(Revelation, { glow: Math.min(1, glow + delta / 0.95) });
    const { pose, room: bedroom } = plan.entrance!;
    const local = inHome(pose, x, z);
    const depth = ENTRY.x - local.x;
    const lateral = Math.abs(local.z - ENTRY.z);
    const inside = room.x === bedroom.x && room.z === bedroom.z;
    if (player.get(Stature)!.scale > CHILD_SCALE) {
      const gap = Math.hypot(Math.max(0, lateral - DOOR_WIDTH / 2), depth);
      const t = inside ? 1 : Math.max(0, 1 - gap / 2.25);
      player.set(Stature, { eyeScale: 1 - (1 - CHILD_SCALE) * t * t * (3 - 2 * t) });
    }
    if (inside && depth > 0.42) {
      level.comeHome();
      playerActions(world).resize(CHILD_SCALE);
    }
  }
});

/** Anything longer than this in a frame was not walked. */
const STRIDE = 0.8;

/** Takes whoever goes through a door that leads somewhere else there, mid stride. */
export const crossDoors = system((world) => {
  world
    .query(
      Transform,
      Global(Stepped),
      R(Character, Global(Physics), Global(FloorPlan)),
      IsPlayer,
      Self
    )
    .each((transform, stepped, body, physics, layout, entity) => {
      const { $0: x, $1: y, $2: z } = transform.position;
      const { x: wasX, z: wasZ } = stepped;
      stepped.x = x;
      stepped.z = z;
      if (!(Math.hypot(x - wasX, z - wasZ) < STRIDE)) return;
      const [col, row] = [Math.floor(x / CELL), Math.floor(z / CELL)];
      const [wasCol, wasRow] = [Math.floor(wasX / CELL), Math.floor(wasZ / CELL)];
      if ((col === wasCol) === (row === wasRow)) return;
      if (!layout.forgets) return;
      const way =
        row === wasRow
          ? leadsTo(layout, Math.min(col, wasCol), row, 0, col - wasCol)
          : leadsTo(layout, col, Math.min(row, wasRow), 1, row - wasRow);
      if (!way) return;
      const [dx, dz] = [way[0] * CELL, way[1] * CELL];
      const next: [number, number, number] = [x + dx, y, z + dz];
      levelActions(world).loadAround(next[0], next[2], 1);
      placeCharacter(physics, body, next);
      transform.position.write(next);
      cameraActions(world).carry(entity, dx, dz);
      stepped.x = next[0];
      stepped.z = next[2];
    });
});

/**
 * The place shows through itself most where it is halfway between one thing and another. Where
 * nothing is left of the rooms there is nothing left to see through.
 */
function forgetting(gone: number) {
  return 2.6 * gone * (1 - gone);
}

/** How far into the dream each stage of the maze is. */
const DEPTHS = [0, 0.045, 0.13, 0.27, 0.49, 0.73, 1];

/** The other floor comes through in glimpses. Crossing a wide space brings
 * it closer quickly. Keep walking down side passages and it finds you there too. */
function glimpse(
  walk: TraitRecord<typeof Exploration>,
  room: Room,
  col: number,
  row: number,
  elapsed: number
) {
  if (room.attempt !== undefined || (room.stage === 0 && room.crossings <= 2)) {
    walk.strength = 0;
    return 0;
  }
  const key = cellKey(col, row);
  if (!walk.seen.has(key)) {
    // Keep only the recent walk, even on a maze that runs forever.
    if (walk.seen.size >= 512) walk.seen.delete(walk.seen.values().next().value!);
    walk.seen.add(key);
    const open = room.crossings === 0 || Math.min(room.width, room.length) >= 4;
    walk.progress += open ? 3 : 1;
    if (walk.progress >= 6 && elapsed - walk.last >= 8) {
      walk.last = elapsed;
      walk.strength = Math.min(1, 0.68 + 0.06 * walk.glimpses + (open ? 0.14 : 0));
      walk.glimpses++;
      walk.progress = 0;
    }
  }
  // The dream softens the rise and leaves a longer trace after this pulse.
  return elapsed - walk.last < 1.35 ? walk.strength : 0;
}

/** Only new ground can start a vision. Once the maze itself changes, follow its geography. */
export const updatePassage = system((world) => {
  world
    .query(Global(Passage, Exploration), R(Transform, Global(FloorPlan, Time)), IsPlayer)
    .each((passage, walk, transform, layout, time) => {
      const col = Math.floor(transform.position.$0 / CELL);
      const row = Math.floor(transform.position.$2 / CELL);
      const { room, clear } = layout.at(col, row);
      if (walk.seed !== layout.seed) {
        walk.seed = layout.seed;
        walk.seen.clear();
        walk.progress = walk.glimpses = walk.strength = 0;
        walk.last = -Infinity;
      }
      if (layout.bedroom) {
        passage.room = 0;
        passage.depth = passage.forgetting = 0;
        passage.attempt = -1;
        return;
      }
      passage.room = room.stage + 1;
      passage.attempt = room.attempt ?? -1;
      passage.depth = DEPTHS[room.stage]!;
      passage.forgetting = layout.forgets
        ? forgetting(
            forgottenAt(transform.position.$0 / CELL - 0.5, transform.position.$2 / CELL - 0.5)
          )
        : clear
          ? 0
          : glimpse(walk, room, col, row, time.elapsed);
    });
});

const _foot: [number, number, number] = [0, 0, 0];
const _turned = quat.create();

/** The inside of a room in metres, a shoulder's breadth off its walls. */
function insideOf({ x, z, width, length }: Room) {
  return {
    minX: x * CELL + 0.45,
    maxX: (x + width) * CELL - 0.45,
    minZ: z * CELL + 0.45,
    maxZ: (z + length) * CELL - 0.45,
  };
}

/** Whether somebody in the same room, this near and facing its way, sees it. Nobody should miss a fall. */
function watched(
  bounds: ReturnType<typeof insideOf>,
  at: { x: number; z: number },
  px: number,
  pz: number,
  yaw: number,
  near: number,
  far: number
) {
  const dx = at.x - px;
  const dz = at.z - pz;
  const distance = Math.hypot(dx, dz);
  if (distance > far || distance < near) return false;
  if (px < bounds.minX || px > bounds.maxX || pz < bounds.minZ || pz > bounds.maxZ) return false;
  // Forward is -Z at a yaw of zero.
  return -(dx * Math.sin(yaw) + dz * Math.cos(yaw)) / distance >= 0.6;
}

/** Waits for somebody to walk in and see the lamp, then lets it fall and roll. */
export const toppleLamps = system((world) => {
  world
    .query(R(Transform, Look, Global(FloorPlan, Time)), IsPlayer)
    .each(({ position }, look, plan, { delta }) => {
      const px = position.$0;
      const pz = position.$2;
      world.query(Transform, Topple).each((transform, lamp) => {
        if (lamp.time < 0) {
          const { room } = plan.at(Math.floor(lamp.x / CELL), Math.floor(lamp.z / CELL));
          const bounds = insideOf(room);
          if (!watched(bounds, lamp, px, pz, look.yaw, 1.5, 14)) return;
          const fall = chooseFall(
            lamp.x,
            lamp.z,
            bounds,
            px,
            pz,
            chairsOf(plan, room, cellAt(plan, room.x, room.z).wear).map(({ col, row, x, z }) => ({
              x: (col + 0.5) * CELL + x,
              z: (row + 0.5) * CELL + z,
            }))
          );
          if (!fall) return;
          lamp.heading = fall.heading;
          lamp.way = fall.way;
          lamp.time = 0;
        }
        if (delta <= 0 || !stepTopple(lamp, delta)) return;
        poseTopple(lamp, _foot, _turned);
        transform.position.write(_foot);
        transform.rotation.write(_turned);
      });
    });
});

/** Waits for somebody to walk in and see the heap of carts, then lets go of it. */
export const dropCarts = system((world) => {
  world
    .query(R(Transform, Look, Global(FloorPlan, Physics, Time)), IsPlayer)
    .each(({ position }, look, plan, physics, { delta }) => {
      world.query(CartPile, Self).each((pile, entity) => {
        if (pile.time >= 0) {
          pile.time += delta;
          return;
        }
        const { room } = plan.at(Math.floor(pile.x / CELL), Math.floor(pile.z / CELL));
        if (!watched(insideOf(room), pile, position.$0, position.$2, look.yaw, 0, 9)) return;
        pile.time = 0;
        const chunk = entity.targetFor(InChunk)!;
        world.query(R(RigidBody), DynamicCollider, InChunk(chunk)).each((body) => {
          wakeBody(physics, body.id);
        });
      });
    });
});

export const driftFurniture = system((world) => {
  world.query(Transform, R(Drift, Global(Time))).each((transform, drift, { elapsed }) => {
    transform.position.$1 = drift.height + drift.amplitude * Math.sin(elapsed * 0.53 + drift.phase);
  });
});
