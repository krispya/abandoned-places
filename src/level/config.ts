/** Chunks this near a loader are loaded, in chunks. One further out and they are let go. */
export const LOAD_RADIUS = 3;
/** How long the lights are out when the chair is reached, in seconds. */
export const DARK = 1.9;

/** Metres along the side of a cell, or four ceiling tiles. */
export const CELL = 2.4;
/** The plan is generated in squares, with shared openings decided by the edge owner. */
export const SPAN = 20;
/** Behind the office, a room of three cells and the corridor beside it, along each side. */
export const REPEAT = 4;
/** The first row of them. */
export const FIRST_ATTEMPT = 2 * SPAN - SPAN / 2;
/** The last attempt, counted from 0. */
export const LAST = 13;
