import { trait } from 'koota';

/** Where the player wants to go: x is right and y is forward, each from -1 to 1. */
export const MoveInput = trait({ x: 0, y: 0, sprint: false });

/** How far the player turned the view since it was last read, in pixels of mouse movement. */
export const LookInput = trait({ dx: 0, dy: 0 });
