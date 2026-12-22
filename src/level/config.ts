/** Chunks this near a loader are loaded, in chunks. One further out and they are let go. */
export const LOAD_RADIUS = 3;
/** How long the lights are out when walking back into a copy, in seconds. */
export const DARK = 1.9;

/** Metres along the side of a cell, or four ceiling tiles. */
export const CELL = 2.4;
/** The plan is generated in squares, with shared openings decided by the edge owner. */
export const SPAN = 20;
/** Three cells across the office and one for the corridor beside it. */
export const REPEAT = 4;
export const FIRST_ATTEMPT = 2 * SPAN - SPAN / 2;

// Depth in cells and ceiling in metres. The first few changes fit between two ceiling
// tiles. Then the room closes in, stretches out, and finally gets its proportions back.
// Five rooms and their five cross passages still fill exactly one wing.
export const ATTEMPTS = [
  [3, 2.7],
  [3, 2.68],
  [3, 2.64],
  [3, 2.57],
  [3, 2.46],
  [2, 2.34],
  [2, 2.25],
  [3, 2.93],
  [4, 3.72],
  [4, 4.6],
  [4, 5.3],
  [3, 5.9],
  [2, 6.3],
  [3, 2.7],
] as const;
export const LAST = ATTEMPTS.length - 1;

const rows = [FIRST_ATTEMPT];
for (const [depth] of ATTEMPTS) rows.push(rows.at(-1)! + depth + 1);
export const attemptRow = (attempt: number) => rows[attempt] ?? FIRST_ATTEMPT + REPEAT * attempt;
