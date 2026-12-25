import { createActions } from 'koota';
import { Time } from '../time/traits.ts';
import { Director, type Direction } from './traits.ts';

export const directorActions = createActions((world) => ({
  /**
   * Give one cue. Omitted channels follow the scene, but a point of interest holds full interest
   * unless the cue says otherwise. Call without arguments to release it.
   */
  direct: (cue: Partial<Direction> = {}, seconds = Infinity) => {
    const director = world.get(Director)!;
    director.cue = { ...cue };
    director.until = world.get(Time)!.elapsed + seconds;
  },
}));
