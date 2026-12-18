import { playFootsteps, updateRoom, updateHums, updateListener } from '../audio/systems.ts';
import {
  governResolution,
  renderWorld,
  resizeViewport,
  runApp,
  updateTelevision,
} from './systems.ts';

export const schedule = [
  // The step decides the size of the drawing buffer, so it is chosen before the resize.
  // It is chosen from the browser's own frame times. The app is run on evened ones.
  governResolution,
  resizeViewport,
  runApp,
  updateListener,
  updateRoom,
  updateHums,
  playFootsteps,
  updateTelevision,
  renderWorld,
];
