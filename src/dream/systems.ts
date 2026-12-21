import { Global, R, system } from 'koota';
import { Passage } from '../level/traits.ts';
import { IsPlayer } from '../player/traits.ts';
import { Time } from '../time/traits.ts';
import { Dream } from './traits.ts';

/** Seconds for the player to come to. */
const WAKE_TIME = 5;

/** Lets the place breathe, brings the player to, and follows the current room. */
export const updateDream = system((world) => {
  world
    .query(Global(Dream), R(Global(Passage), Global(Time)), IsPlayer)
    .each((dream, passage, time) => {
      // Two slow waves that never quite line up, like breathing in sleep
      dream.breath =
        1 + 0.045 * Math.sin(time.elapsed * 0.31) + 0.025 * Math.sin(time.elapsed * 0.113 + 1.7);
      dream.wake = Math.min(1, dream.wake + time.delta / WAKE_TIME);

      dream.depth += (passage.depth - dream.depth) * (1 - Math.exp(-time.delta * 0.8));
      // The gap opens briefly on crossing, then closes even if we stop.
      // Neither envelope restarts if we turn around halfway through.
      dream.forgetting += (passage.forgetting - dream.forgetting) * (1 - Math.exp(-time.delta * 1.7));
      dream.trace += (passage.forgetting - dream.trace) * (1 - Math.exp(-time.delta * 0.53));
    });
});
