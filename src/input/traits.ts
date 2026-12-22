import { trait } from 'koota';

/** Where the player wants to go: x is right and y is forward, each from -1 to 1. */
export const MoveInput = trait({ x: 0, y: 0, sprint: false });

/** Mouse or swipe travel in pixels since the last frame, plus held steering in radians per second. */
export const LookInput = trait({ dx: 0, dy: 0, turnRate: 0 });

/** A tap between frames or a hand resting on a control can leave both axes at zero. */
export const Activity = trait({ changed: false, held: false });

/** Hands-free steering only. World-space steering, a blend from walk to sprint, and radians this frame. */
export const Guidance = trait({ x: 0, z: 0, run: 0, yaw: 0, pitch: 0 });
