import { schedule as appSchedule } from '../../schedule.ts';
import { playFootsteps, updateWind, updateHums, updateListener } from '../audio/systems.ts';
import { governResolution, renderWorld, resizeViewport } from './systems.ts';

export const schedule = [
  // The step decides the size of the drawing buffer, so it is chosen before the resize.
  governResolution,
  resizeViewport,
  ...appSchedule,
  updateListener,
  updateHums,
  updateWind,
  playFootsteps,
  renderWorld,
];
