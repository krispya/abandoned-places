import { Global, system } from 'koota';
import { Time } from './traits.ts';

// Takes the current time in milliseconds. The step is capped so a tab left in the background
// does not come back with one huge step.
export const updateTime = system((world, now: number) => {
  world.query(Global(Time)).each((time) => {
    time.delta = time.current < 0 ? 0 : Math.min((now - time.current) / 1000, 1 / 20);
    time.elapsed += time.delta;
    time.current = now;
  });
});
