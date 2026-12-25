import { system } from 'koota';
import { updateActor } from './actor/systems.ts';
import { frameArrival, updateArrival } from './arrival/systems.ts';
import {
  followTargets,
  projectViews,
  shakeShots,
  turnWithTargets,
  updateLenses,
} from './camera/systems.ts';
import { updateDirection } from './director/systems.ts';
import { passShadows, swingLamp } from './dome/systems.ts';
import { updateDream } from './dream/systems.ts';
import { changeFigure, placeFigure } from './figure/systems.ts';
import {
  crossDoors,
  crossFold,
  driftFurniture,
  dropCarts,
  streamChunks,
  toppleLamps,
  updateDoorCycle,
  updatePassage,
  updateRevelation,
} from './level/systems.ts';
import { createColliders, updateDynamics } from './physics/systems.ts';
import { updateGait, updateHead, updateLook, updateMovement } from './player/systems.ts';
import { updateWorldMatrices } from './spatial/systems.ts';
import { updateTime } from './time/systems.ts';

const steps = [
  updateTime,
  updateArrival,
  streamChunks,
  createColliders,
  updateDirection,
  updateActor,
  updateLook,
  updateMovement,
  updateDynamics,
  crossFold,
  crossDoors,
  updateDoorCycle,
  updateRevelation,
  updateGait,
  updateHead,
  updatePassage,
  driftFurniture,
  toppleLamps,
  dropCarts,
  updateDream,
  followTargets,
  turnWithTargets,
  updateLenses,
  shakeShots,
  frameArrival,
  projectViews,
  placeFigure,
  changeFigure,
  swingLamp,
  passShadows,
  updateWorldMatrices,
];

// Takes the current time in milliseconds from any clock that only moves forward.
export const runSchedule = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
