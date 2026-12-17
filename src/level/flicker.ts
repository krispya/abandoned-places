// How a failing light stutters. The scene shader has the same function, so what is seen and
// what is heard agree.

function pcg(value: number): number {
  const state = (Math.imul(value, 747796405) + 2891336453) >>> 0;
  const word = Math.imul((state >>> ((state >>> 28) + 4)) ^ state, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}

/** How bright a failing light is at a time in seconds, from 0 to 1: it holds, then stutters. */
export function flickerAt(seed: number, elapsed: number): number {
  const spell = Math.floor(elapsed * 0.45 + (seed & 255) / 256);
  const stuttering = pcg((seed + Math.imul(spell, 7919)) >>> 0) / 4294967296 > 0.6;
  const frame = pcg((seed ^ Math.imul(Math.floor(elapsed * 14), 104729)) >>> 0) / 4294967296;
  return stuttering ? 0.12 + 0.88 * frame * frame : 0.9 + 0.1 * frame;
}

/** The seed of the light over a cell. The same everywhere, whatever the maze. */
export const lightSeed = (x: number, z: number) => pcg((pcg(x >>> 0) + (z >>> 0)) >>> 0);
