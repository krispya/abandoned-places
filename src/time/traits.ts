import { trait } from 'koota';

// Delta and elapsed are in seconds. Current is in milliseconds and negative until the first update.
export const Time = trait({ delta: 0, elapsed: 0, current: -1 });
