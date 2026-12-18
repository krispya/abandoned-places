import { trait } from 'koota';

/** Where the player wants to go: x is right and y is forward, each from -1 to 1. */
export const MoveInput = trait({ x: 0, y: 0, sprint: false });

/** Mouse or touch travel since the last frame, in mouse pixels. */
export const LookInput = trait({ dx: 0, dy: 0 });
