// A form's file, as scripts/figure-forms.mjs packs it: a header of HEADER bytes, the coarse
// grid and then the fine one, each as its differences from one voxel to the next.

const HEADER = 64;

export type Vec3 = [number, number, number];
export type FormFile = ReturnType<typeof unpackForm>;

/**
 * Reads a form's file, unzipped, into the two grids as their textures hold them: the coarse
 * one as 16-bit floats and the fine one as bytes. It works in the bytes it is given.
 */
export function unpackForm(bytes: Uint8Array, name: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== 'FORM' || view.getUint32(4, true) !== 2)
    throw new Error(`${name} is not a form.`);
  const three = (at: number, read: (offset: number) => number): Vec3 => [
    read(at),
    read(at + 4),
    read(at + 8),
  ];
  const fineSize = three(8, (o) => view.getUint32(o, true));
  const wideSize = three(20, (o) => view.getUint32(o, true));
  const min = three(32, (o) => view.getFloat32(o, true));
  const max = three(44, (o) => view.getFloat32(o, true));
  const count = wideSize[0] * wideSize[1] * wideSize[2];
  // The coarse grid arrives as whole steps of a length the header gives, folded so that small
  // ones either side of zero are small numbers, their low bytes first and then their high ones.
  const step = view.getFloat32(60, true);
  const steps = new Int16Array(count);
  for (let i = 0; i < count; i++) {
    const folded = bytes[HEADER + i]! | (bytes[HEADER + count + i]! << 8);
    steps[i] = (folded >>> 1) ^ -(folded & 1);
  }
  sum(steps, wideSize);
  const wide = new Uint16Array(count);
  for (let i = 0; i < count; i++) wide[i] = half(steps[i]! * step);
  const fine = bytes.subarray(HEADER + 2 * count);
  sum(fine, fineSize);
  return {
    fineSize,
    wideSize,
    fine,
    wide,
    min,
    max,
    band: view.getFloat32(56, true),
    voxel: (max[0] - min[0]) / fineSize[0],
  };
}

/**
 * Turns a grid of differences back into the values they were taken from. The baker took
 * them along x, then of those along y, then of those along z, so they are summed in the
 * other order. An array of whole numbers wraps round exactly as the baker's did.
 */
function sum(values: Uint8Array | Int16Array, [w, h, d]: Vec3) {
  const slice = w * h;
  for (let i = slice; i < values.length; i++) values[i]! += values[i - slice]!;
  for (let z = 0; z < d; z++)
    for (let i = z * slice + w; i < (z + 1) * slice; i++) values[i]! += values[i - w]!;
  for (let i = 0; i < values.length; i += w)
    for (let x = 1; x < w; x++) values[i + x]! += values[i + x - 1]!;
}

const single = new Float32Array(1);
const singleBits = new Uint32Array(single.buffer);

/** The bits of the nearest 16-bit float, which is what the coarse grid's texture holds. */
function half(value: number) {
  single[0] = value;
  const bits = singleBits[0]!;
  const sign = (bits >>> 16) & 0x8000;
  const exponent = ((bits >>> 23) & 0xff) - 112;
  const mantissa = bits & 0x7fffff;
  if (exponent >= 31) return sign | 0x7c00;
  if (exponent <= 0) {
    if (exponent < -10) return sign;
    return sign | ((((mantissa | 0x800000) >> (1 - exponent)) + 0x1000) >> 13);
  }
  // A mantissa that rounds up past its last place carries into the exponent, as it should.
  return (sign | (exponent << 10) | (mantissa >> 13)) + ((mantissa >> 12) & 1);
}
