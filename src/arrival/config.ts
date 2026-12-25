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
  /** From where the slide starts to where it hits the last broken wall. */
  length: 14.4,
  bank: { x: 2.45, y: CEILING_HEIGHT + 1.43, z: 1.98 },
  landing: { x: 0.51, z: 0.22 },
};
export const GRAVITY = 9.81;
/** How fast a slide down the chute gathers speed. */
export const PULL = GRAVITY * Math.cos(SHAFT.lean);
/** Seconds of black before the light appears below and the slide begins. */
export const DARK = 1;
export const BANK_HIT = DARK + Math.sqrt((2 * SHAFT.length) / PULL);
export const EXIT = BANK_HIT + 0.36;
/** How far the slide drifts towards the wall on its way down. */
export const DRIFT = 0.3;
const flight = EXIT - BANK_HIT;
export const DROP_SPEED = (SHAFT.bank.y - SHAFT.ceiling) / flight - (GRAVITY * flight) / 2;
const REST_HEIGHT = 0.15;
export const IMPACT =
  BANK_HIT +
  (Math.sqrt(DROP_SPEED ** 2 + 2 * GRAVITY * (SHAFT.bank.y - REST_HEIGHT)) - DROP_SPEED) / GRAVITY;
