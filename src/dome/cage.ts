import { smoothstep } from 'math';

/**
 * The bars of a lamp's cage, as the angle each stands at round the lamp and half its width,
 * in radians. They are of different widths and unevenly set, so the shadows that come round
 * are not a beat.
 */
export const BARS: readonly (readonly [at: number, half: number])[] = [
  [0, 0.42],
  [2.2, 0.26],
  [4.1, 0.34],
];
/** How far past a bar its shadow fades out, in radians. The glass is wide, so the edge is soft. */
export const BAR_EDGE = 0.24;
/** The share of the lamp's light a bar keeps from what is behind it. */
export const BAR_DEPTH = 0.9;

/**
 * How far into a bar's shadow a point is, from 0 in the light to 1 behind the middle of a
 * bar. Angles about the lamp are measured from +z towards +x, and `twist` is how far the cage
 * has turned.
 */
export function getCageShade(lampX: number, lampZ: number, twist: number, x: number, z: number) {
  const angle = Math.atan2(x - lampX, z - lampZ) - twist;
  let shade = 0;
  for (const [at, half] of BARS) {
    const off = angle - at;
    const wrapped = off - Math.PI * 2 * Math.round(off / (Math.PI * 2));
    shade = Math.max(shade, 1 - smoothstep(half, half + BAR_EDGE, Math.abs(wrapped)));
  }
  return shade;
}
