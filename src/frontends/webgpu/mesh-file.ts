// A model's geometry as scripts/pack-assets.mjs writes it and the page reads it: every part's
// vertices on a grid of whole numbers and its triangles at each level of detail, both through
// meshoptimizer's codec.
//
//   'MESH', version, length of the description, the description as JSON padded to four bytes,
//   then for each part its vertices and its indices, each padded to four bytes.
//
// A vertex is eight 16-bit numbers: its place in steps from the model's origin and a zero, its
// normal folded onto a square, and where it lies on its images.

export const MESH_VERSION = 1;
/** Levels of detail a part is drawn at, the whole of it and three made coarser. */
export const DETAIL_LEVELS = 4;
/** Bytes in a packed vertex. */
export const PACKED_VERTEX = 16;
/** The largest number either half of a folded normal takes. */
export const NORMAL_STEPS = 511;
/** The largest number a place on an image takes. */
export const IMAGE_STEPS = 16383;

type Vec2 = [number, number];
type Vec3 = [number, number, number];

/** What a part is made of, as its model's file had it. */
export type MeshMaterial = {
  name?: string;
  color: string | null;
  normal: string | null;
  arm: string | null;
  tint: [number, number, number, number];
  roughness: number;
  metallic: number;
  cutout: boolean;
};

export type MeshLevel = { first: number; count: number; error: number };

export type MeshDescription = {
  /** Where the grid of places starts, and the metres between two of its points. */
  origin: Vec3;
  step: number;
  parts: {
    material: MeshMaterial;
    vertices: number;
    indices: number;
    levels: MeshLevel[];
    /** Where the grid of places on the images starts, and what its whole width covers. */
    imageOrigin: Vec2;
    imageSpan: Vec2;
    vertexBytes: number;
    indexBytes: number;
  }[];
};

export type MeshPart = {
  material: MeshMaterial;
  /** Place, normal and place on the images, eight floats a vertex. */
  vertices: Float32Array<ArrayBuffer>;
  /** Every level's triangles one after another. */
  indices: Uint32Array<ArrayBuffer>;
  levels: MeshLevel[];
};

type Decoder = {
  decodeVertexBuffer: (target: Uint8Array, count: number, size: number, source: Uint8Array) => void;
  decodeIndexBuffer: (target: Uint8Array, count: number, size: number, source: Uint8Array) => void;
};

const padded = (length: number) => Math.ceil(length / 4) * 4;

/** Reads a model's file, unzipped, into the vertices and indices its parts are drawn with. */
export function unpackMesh(bytes: Uint8Array, decoder: Decoder, name: string): MeshPart[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    new TextDecoder().decode(bytes.subarray(0, 4)) !== 'MESH' ||
    view.getUint32(4, true) !== MESH_VERSION
  )
    throw new Error(`${name} is not a model.`);
  const length = view.getUint32(8, true);
  const { origin, step, parts }: MeshDescription = JSON.parse(
    new TextDecoder().decode(bytes.subarray(12, 12 + length))
  );
  let at = 12 + padded(length);
  return parts.map((part) => {
    const packed = new Uint8Array(part.vertices * PACKED_VERTEX);
    decoder.decodeVertexBuffer(
      packed,
      part.vertices,
      PACKED_VERTEX,
      bytes.subarray(at, at + part.vertexBytes)
    );
    at += padded(part.vertexBytes);
    const indices = new Uint32Array(part.indices);
    decoder.decodeIndexBuffer(
      new Uint8Array(indices.buffer),
      part.indices,
      4,
      bytes.subarray(at, at + part.indexBytes)
    );
    at += padded(part.indexBytes);

    const whole = new Uint16Array(packed.buffer);
    const signed = new Int16Array(packed.buffer);
    const vertices = new Float32Array(part.vertices * 8);
    const [u0, v0] = part.imageOrigin;
    const [us, vs] = part.imageSpan;
    for (let i = 0; i < part.vertices; i++) {
      const from = i * 8;
      vertices[from] = origin[0] + whole[from]! * step;
      vertices[from + 1] = origin[1] + whole[from + 1]! * step;
      vertices[from + 2] = origin[2] + whole[from + 2]! * step;
      // The square unfolds into the eight faces of an octahedron, and that onto the sphere.
      let x = signed[from + 4]! / NORMAL_STEPS;
      let y = signed[from + 5]! / NORMAL_STEPS;
      const z = 1 - Math.abs(x) - Math.abs(y);
      const under = Math.max(-z, 0);
      x += x >= 0 ? -under : under;
      y += y >= 0 ? -under : under;
      const size = Math.hypot(x, y, z);
      vertices[from + 3] = x / size;
      vertices[from + 4] = y / size;
      vertices[from + 5] = z / size;
      vertices[from + 6] = u0 + (whole[from + 6]! / IMAGE_STEPS) * us;
      vertices[from + 7] = v0 + (whole[from + 7]! / IMAGE_STEPS) * vs;
    }
    return { material: part.material, vertices, indices, levels: part.levels };
  });
}
