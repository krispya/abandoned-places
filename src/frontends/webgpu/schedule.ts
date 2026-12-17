import { schedule as appSchedule } from '../../schedule.ts';
import { playFootsteps, updateWind, updateHums, updateListener } from '../audio/systems.ts';
import { governResolution, renderWorld, resizeViewport } from './systems.ts';

export const schedule = [
  resizeViewport,
  ...appSchedule,
  updateListener,
  updateHums,
  updateWind,
  playFootsteps,
  governResolution,
  renderWorld,
];
