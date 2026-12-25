import { system } from 'koota';
import {
  playAnnouncements,
  playCarts,
  playFootsteps,
  updateRoom,
  updateHums,
  updateListener,
} from '../audio/systems.ts';
import {
  governResolution,
  renderWorld,
  resizeViewport,
  runApp,
  updateTelevision,
} from './systems.ts';

const steps = [
  // The step decides the size of the drawing buffer, so it is chosen before the resize.
  // It is chosen from the browser's own frame times. The app is run on evened ones.
  governResolution,
  resizeViewport,
  runApp,
  updateListener,
  updateRoom,
  updateHums,
  playCarts,
  playFootsteps,
  playAnnouncements,
  updateTelevision,
  renderWorld,
];

/** One frame on screen. Takes the time the browser gives the frame. */
export const renderFrame = system((world, now: number) => {
  for (const step of steps) step(world, now);
});
