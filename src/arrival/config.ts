import { CELL } from '../level/config.ts';
import { CEILING_HEIGHT } from '../level/layout.ts';

/**
 * The chute comes down to the corner of the office at a steep slant, from over the rooms to the
 * right of it. Its floor starts at `foot`, on the edge of the hole. Distances in metres.
 */
export const SHAFT = {
  center: CELL / 2,
  ceiling: CEILING_HEIGHT,
  foot: 1.98,
  /** How far it leans over from straight down, in radians. */
  lean: (40 * Math.PI) / 180,
  /** From the hole to where it is closed off, far up. */
  length: 50,
  /** Where the slide ends up on the carpet. */
  landing: { x: -0.1, z: 0.9 },
};
/** Seconds of black before the light appears far below. By then the slide is well under way. */
export const DARK = 0.5;
