import { trait } from 'koota';

/** Where the player wants to go: x is right and y is forward, each from -1 to 1. */
export const MoveInput = trait({ x: 0, y: 0, sprint: false });

/** Mouse travel since the last frame in pixels, plus a held turn rate in radians/sec to the right. */
export const LookInput = trait({ dx: 0, dy: 0, turnRate: 0 });
