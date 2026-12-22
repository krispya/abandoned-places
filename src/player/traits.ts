import { f32, trait } from 'koota';

export const IsPlayer = trait();
/** Body dimensions and gait relative to adult size. */
export const Stature = trait({ scale: 1, eyeScale: 1 });

/** Where the player looks, in radians. Yaw turns left as it grows, and pitch looks up. */
export const Look = trait({ yaw: 0, pitch: 0 });

/** How the body is really moving, in metres per second, after walls have had their say. */
export const Velocity = trait({ value: f32([0, 0, 0]) });

/**
 * The walk cycle. phase counts steps and each whole number is a foot landing, steps is how many
 * have landed, and amount is how much the body is walking, from 0 at rest to 1 at a walk and
 * above it at a run.
 */
export const Gait = trait({ phase: 0, steps: 0, amount: 0 });

/** The eyes in the world: where a camera that stands for the player should be. */
export const Head = trait({ position: f32([0, 1.63, 0]), rotation: f32([0, 0, 0, 1]) });
