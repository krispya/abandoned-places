/**
 * The largest pixel ratio that keeps the drawing buffer within 1440p, whatever the screen size
 * and orientation, so a large and dense screen draws no more pixels than a 1440p one.
 */
export function getMaxPixelRatio(width: number, height: number) {
  return Math.min(2560 / Math.max(width, height), 1440 / Math.min(width, height));
}
