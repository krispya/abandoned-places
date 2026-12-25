import { CELL } from '../level/config.ts';
import { CEILING_HEIGHT } from '../level/layout.ts';

// The last bend takes a shoulder just above the torn corner. Distances in metres.
export const SHAFT = {
  center: CELL / 2,
  ceiling: CEILING_HEIGHT,
  height: 18,
  bank: { x: 2.29, y: CEILING_HEIGHT + 1.43, z: 1.98 },
  landing: { x: 0.51, z: 0.22 },
};
export const GRAVITY = 9.81;
/** Seconds of black before the light appears below and the fall begins. */
export const DARK = 1;
export const BANK_HIT = DARK + Math.sqrt((2 * SHAFT.height) / GRAVITY);
export const EXIT = BANK_HIT + 0.36;
/** How fast the fall crosses toward the bank, seen from above. */
export const DRIFT = { x: 0.94, z: 0.51 };
const flight = EXIT - BANK_HIT;
export const DROP_SPEED = (SHAFT.bank.y - SHAFT.ceiling) / flight - (GRAVITY * flight) / 2;
const REST_HEIGHT = 0.15;
export const IMPACT =
  BANK_HIT +
  (Math.sqrt(DROP_SPEED ** 2 + 2 * GRAVITY * (SHAFT.bank.y - REST_HEIGHT)) - DROP_SPEED) / GRAVITY;
