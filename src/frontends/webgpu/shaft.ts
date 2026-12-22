import { SHAFT } from '../../arrival/config.ts';
import type { MaterialName, Vector } from '../../level/catalog.ts';

type Face = (
  name: MaterialName,
  center: Vector,
  axis: number,
  sign: number,
  w: number,
  h: number
) => void;
type Block = (
  name: MaterialName,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number
) => void;

/** A folded sheet-metal throat, with the same profile at both ends of the fall. */
export function buildShaft(face: Face, block: Block, wall: number) {
  const { halfWidth: w, sill, lintel, center: c, bottom } = SHAFT;
  const h = (lintel - sill) / 2;
  const mid = sill + h;
  const depth = 0.073;
  // The lip stands proud of the paper. The black throat recedes into its own shadow.
  face('shaft', [c, mid, wall + 2 * depth], 2, -1, w, h);
  for (const sign of [-1, 1]) {
    face('shaft', [c + sign * w, mid, wall + depth], 0, -sign, depth, h);
    face('shaft', [c, mid + sign * h, wall + depth], 1, -sign, w, depth);
    block('ink', c, mid + sign * h, wall - 0.012, w + 0.033, 0.025, 0.026);
    block('ink', c + sign * (w + 0.008), mid, wall - 0.012, 0.025, h - 0.025, 0.026);
    block('metal', c, mid + sign * (h - 0.021), wall - 0.039, w + 0.014, 0.004, 0.004);
    for (const x of [-w, -0.23, 0.23, w])
      block('metal', c + x, mid + sign * (h + 0.004), wall - 0.041, 0.007, 0.007, 0.004);
  }

  // A separate run above the office keeps the other side of the wall walkable.
  // Cast sections, projecting joints and a pair of conduits give the fall parallax.
  const length = SHAFT.height + 3;
  const y = bottom + length / 2;
  const a = w + 0.19,
    b = h + 0.29;
  face('shaft', [c, bottom, c], 1, 1, w, h);
  for (const sign of [-1, 1]) {
    face('shaft', [c + sign * a, y, c], 0, -sign, b, length / 2);
    face('shaft', [c, y, c + sign * b], 2, -sign, a, length / 2);
    block('shaft', c + (sign * (w + a)) / 2, bottom + 0.05, c, (a - w) / 2, 0.05, b);
    block('shaft', c, bottom + 0.05, c + (sign * (h + b)) / 2, w, 0.05, (b - h) / 2);
    for (let offset = 1.36; offset < length; offset += 2.48) {
      block('shaft', c + sign * (a - 0.022), bottom + offset, c, 0.022, 0.038, b);
      block('shaft', c, bottom + offset, c + sign * (b - 0.022), a, 0.038, 0.022);
    }
  }
  for (const z of [-0.37, -0.24]) {
    block('shaft', c - a + 0.077, y, c + z, 0.032, length / 2, 0.033);
    for (let offset = 0.84; offset < length; offset += 2.48)
      block('shaft', c - a + 0.061, bottom + offset, c + z, 0.061, 0.022, 0.049);
  }
}
