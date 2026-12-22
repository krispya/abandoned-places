import { createWorld as createKootaWorld, type World } from 'koota';
import { Idle } from './actor/traits.ts';
import { SHAFT } from './arrival/config.ts';
import { Arrival } from './arrival/traits.ts';
import { cameraActions } from './camera/actions.ts';
import { Viewport } from './camera/traits.ts';
import { Direction, Director } from './director/traits.ts';
import { Dome } from './dome/traits.ts';
import { Dream } from './dream/traits.ts';
import { Figure, Wake } from './figure/traits.ts';
import { Activity, LookInput, MoveInput } from './input/traits.ts';
import { levelActions } from './level/actions.ts';
import { ARRIVAL, ARRIVAL_YAW, ARRIVAL_PITCH, CHILD_SCALE } from './level/bedroom.ts';
import { CELL, createMaze } from './level/maze.ts';
import { centre } from './level/layout.ts';
import { approaches } from './level/paths.ts';
import {
  Chroma,
  DoorCycle,
  Exploration,
  IsChunkLoader,
  Passage,
  FloorPlan,
  Outage,
  Revelation,
  Stepped,
} from './level/traits.ts';
import { physicsActions } from './physics/actions.ts';
import type { PhysicsContext } from './physics/context.ts';
import { playerActions } from './player/actions.ts';
import { Time } from './time/traits.ts';

/** A world with a maze nobody has walked before, and the player standing where it begins. */
export function createWorld(physics: PhysicsContext, seed?: number) {
  const world = createKootaWorld();
  world.add(
    Time,
    MoveInput,
    LookInput,
    Activity,
    Idle,
    Direction,
    Director,
    Dream,
    Passage,
    Exploration,
    Revelation,
    Stepped,
    DoorCycle,
    Outage,
    Chroma,
    Figure,
    Wake,
    Dome,
    FloorPlan(createMaze(seed))
  );
  world.add(Viewport);
  physicsActions(world).connect(physics);

  const middle = CELL / 2;
  levelActions(world).loadAround(middle, middle, 1);
  const player = playerActions(world).spawn([middle, 0, middle]);
  player.add(IsChunkLoader);
  const camera = cameraActions(world);
  camera.activate(camera.spawnFirstPerson(player));
  return world;
}

/** The body is at the end of the slide. Walking starts once it is upright. */
export function startInShaft(world: World) {
  playerActions(world).teleport([SHAFT.landing.x, 0, SHAFT.landing.z], 0);
  world.add(Arrival);
}

/** Direct start for the bedroom preview. */
export function startInBedroom(world: World) {
  levelActions(world).comeHome();
  const player = playerActions(world);
  player.teleport(ARRIVAL, ARRIVAL_YAW, ARRIVAL_PITCH);
  player.resize(CHILD_SCALE);
}

/** Preview the same waiting room or dome a walk from this seed would reach. */
export function startInWing(world: World, wing: 'waiting' | 'dome') {
  const level = levelActions(world);
  if (wing === 'dome') {
    startInBedroom(world);
    level.joinLanding(0);
    level.returnToOffice();
  }
  const { hall, dome } = approaches(world.get(FloorPlan)!);
  const x = dome ? dome.x : (centre(hall.x, hall.width) + 0.5) * CELL;
  const z = dome ? dome.z + 12 : (hall.z + hall.length - 0.5) * CELL;
  level.loadAround(x, z, 1);
  playerActions(world).teleport([x, 0, z], 0);
}
