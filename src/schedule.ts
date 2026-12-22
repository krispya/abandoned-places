import { system } from 'koota';
import { updateActor } from './actor/systems.ts';
import {
  followTargets,
  projectViews,
  shakeShots,
  turnWithTargets,
  updateLenses,
} from './camera/systems.ts';
import { updateDirection } from './director/systems.ts';
import { updateDream } from './dream/systems.ts';
import {
  crossFold,
  driftFurniture,
  streamChunks,
  toppleLamps,
  updateDoorCycle,
  updatePassage,
} from './level/systems.ts';
import { createColliders, updateDynamics } from './physics/systems.ts';
import { updateGait, updateHead, updateLook, updateMovement } from './player/systems.ts';
import { updateWorldMatrices } from './spatial/systems.ts';
import { updateTime } from './time/systems.ts';

const steps = [
  updateTime,
  streamChunks,
  createColliders,
  updateDirection,
  updateActor,
  updateLook,
  updateMovement,
  updateDynamics,
  crossFold,
  updateDoorCycle,
  updateGait,
  updateHead,
  updatePassage,
  driftFurniture,
  toppleLamps,
  updateDream,
  followTargets,
  turnWithTargets,
  updateLenses,
  shakeShots,
  projectViews,
  updateWorldMatrices,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
