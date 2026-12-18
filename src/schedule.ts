import type { World } from 'koota';
import {
  followTargets,
  projectViews,
  shakeShots,
  turnWithTargets,
  updateLenses,
} from './camera/systems.ts';
import { updateDream } from './dream/systems.ts';
import {
  crossFold,
  driftFurniture,
  streamChunks,
  updateDoorCycle,
  updatePassage,
} from './level/systems.ts';
import { createColliders, updateDynamics } from './physics/systems.ts';
import { updateGait, updateHead, updateLook, updateMovement } from './player/systems.ts';
import { updateWorldMatrices } from './spatial/systems.ts';
import { updateTime } from './time/systems.ts';

export const schedule = [
  updateTime,
  streamChunks,
  createColliders,
  updateLook,
  updateMovement,
  updateDynamics,
  crossFold,
  updateDoorCycle,
  updateGait,
  updateHead,
  updatePassage,
  driftFurniture,
  updateDream,
  followTargets,
  turnWithTargets,
  updateLenses,
  shakeShots,
  projectViews,
  updateWorldMatrices,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export function runSchedule(world: World, now: number) {
  for (const system of schedule) system(world, now);
}
