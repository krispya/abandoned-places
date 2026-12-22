import { mat4, vec3, type Mat4, type Vec3 } from 'math';

/** Position, normal, and the material as a whole number in a float. */
export const VERTEX_FLOATS = 7;
export const VERTEX_LAYOUT: GPUVertexBufferLayout = {
  arrayStride: VERTEX_FLOATS * 4,
  attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 12, format: 'float32x3' },
    { shaderLocation: 2, offset: 24, format: 'float32' },
  ],
};

/** A line of points to turn about an axis or push along one, as radius and height. */
export type Profile = readonly (readonly [number, number])[];

export type LatheOptions = {
  centre?: readonly [number, number, number];
  /** The part of the turn to make, in radians. A full turn when left out. */
  from?: number;
  to?: number;
  segments?: number;
  /** Faces the surface towards the axis, for the inside of a room. */
  inward?: boolean;
  /** Changes the radius with the angle and height, for flutes and leaves. */
  radial?: (angle: number, height: number, radius: number) => number;
};

/** Neighbouring stretches of a profile that turn by less than this are shaded as one curve. */
const SMOOTH = 0.75;

/** Points along an arc, for the rounds of a moulding. Angles are in radians from +radius towards +height. */
export function arc(
  radius: number,
  height: number,
  size: number,
  from: number,
  to: number,
  steps = 6
): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = from + ((to - from) * i) / steps;
    return [radius + size * Math.cos(angle), height + size * Math.sin(angle)];
  });
}

/**
 * The normal at each end of every stretch of a profile, in the profile's own plane. Travelling
 * along the profile the surface faces right, so one listed bottom to top faces outwards.
 */
function getProfileNormals(profile: Profile) {
  const faces: [number, number][] = [];
  for (let i = 0; i < profile.length - 1; i++) {
    const dr = profile[i + 1]![0] - profile[i]![0];
    const dy = profile[i + 1]![1] - profile[i]![1];
    const length = Math.hypot(dr, dy) || 1;
    faces.push([dy / length, -dr / length]);
  }
  const blend = (a: [number, number], b: [number, number] | undefined): [number, number] => {
    if (!b || a[0] * b[0] + a[1] * b[1] < Math.cos(SMOOTH)) return a;
    const length = Math.hypot(a[0] + b[0], a[1] + b[1]) || 1;
    return [(a[0] + b[0]) / length, (a[1] + b[1]) / length];
  };
  return faces.map((face, i) => ({
    start: blend(face, faces[i - 1]),
    end: blend(face, faces[i + 1]),
  }));
}

/** Gathers triangles into one mesh. Every face keeps the material that was current when it was added. */
export function createMeshBuilder() {
  const vertices: number[] = [];
  const indices: number[] = [];
  let material = 0;
  let transform: Mat4 | undefined;
  const _p = vec3.create();
  const _n = vec3.create();

  function vertex(p: Vec3, n: Vec3) {
    vec3.copy(_p, p);
    vec3.copy(_n, n);
    if (transform) {
      vec3.transformMat4(_p, _p, transform);
      mat4.multiply3x3Vec(_n, transform, _n);
    }
    vertices.push(_p[0], _p[1], _p[2], _n[0], _n[1], _n[2], material);
    return vertices.length / VERTEX_FLOATS - 1;
  }

  /** Four corners in order round the face, each with its normal. The winding is made to agree with the normals. */
  function patch(corners: [Vec3, Vec3, Vec3, Vec3], normals: [Vec3, Vec3, Vec3, Vec3]) {
    const [a, b, c, d] = corners;
    const e1 = vec3.subtract(vec3.create(), b, a);
    const e2 = vec3.subtract(vec3.create(), d, a);
    const facing = vec3.cross(vec3.create(), e1, e2);
    // A corner pinched to a point leaves no face to judge at a, so the far corner is asked.
    if (vec3.squaredLength(facing) < 1e-12) {
      vec3.subtract(e1, d, c);
      vec3.subtract(e2, b, c);
      vec3.cross(facing, e1, e2);
    }
    const sum = vec3.add(vec3.create(), normals[0], normals[2]);
    const flipped = vec3.dot(facing, sum) < 0;
    const i = corners.map((corner, k) => vertex(corner, normals[k]!));
    if (flipped) indices.push(i[0]!, i[2]!, i[1]!, i[0]!, i[3]!, i[2]!);
    else indices.push(i[0]!, i[1]!, i[2]!, i[0]!, i[2]!, i[3]!);
  }

  /** A flat face with its corners in order. It faces `towards`. */
  function quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, towards: Vec3) {
    const n = vec3.normalize(vec3.create(), towards);
    patch([a, b, c, d], [n, n, n, n]);
  }

  function box(min: readonly [number, number, number], max: readonly [number, number, number]) {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1]);
    quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0]);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]);
    quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0]);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]);
  }

  /** Turns a profile about the upright through `centre`. */
  function lathe(profile: Profile, options: LatheOptions = {}) {
    const { centre = [0, 0, 0], from = 0, to = Math.PI * 2, segments = 48, inward, radial } = options;
    const sign = inward ? -1 : 1;
    const at = (angle: number, r: number, y: number): Vec3 => {
      const radius = radial ? radial(angle, y, r) : r;
      return [
        centre[0] + radius * Math.cos(angle),
        centre[1] + y,
        centre[2] + radius * Math.sin(angle),
      ];
    };
    const normals = getProfileNormals(profile);
    const facing = (angle: number, n: [number, number], r: number, y: number): Vec3 => {
      const smooth: Vec3 = [
        sign * n[0] * Math.cos(angle),
        sign * n[1],
        sign * n[0] * Math.sin(angle),
      ];
      if (!radial) return smooth;
      // With the radius changing round the turn, the normal is found from the surface itself.
      const e = 1e-3;
      const round = vec3.subtract(vec3.create(), at(angle + e, r, y), at(angle - e, r, y));
      // Sample along the smoothed profile tangent too. A separate chord per row
      // breaks up reflections on a curved capital into horizontal bands.
      const tangent = vec3.subtract(
        vec3.create(),
        at(angle, r - n[1] * e, y + n[0] * e),
        at(angle, r + n[1] * e, y - n[0] * e)
      );
      const n3 = vec3.cross(vec3.create(), round, tangent);
      if (vec3.squaredLength(n3) < 1e-16) return smooth;
      vec3.normalize(n3, n3);
      return vec3.dot(n3, smooth) < 0 ? vec3.negate(n3, n3) : n3;
    };
    for (let s = 0; s < profile.length - 1; s++) {
      const [r0, y0] = profile[s]!;
      const [r1, y1] = profile[s + 1]!;
      for (let j = 0; j < segments; j++) {
        const a0 = from + ((to - from) * j) / segments;
        const a1 = from + ((to - from) * (j + 1)) / segments;
        const corners: [Vec3, Vec3, Vec3, Vec3] = [
          at(a0, r0, y0),
          at(a1, r0, y0),
          at(a1, r1, y1),
          at(a0, r1, y1),
        ];
        patch(corners, [
          facing(a0, normals[s]!.start, r0, y0),
          facing(a1, normals[s]!.start, r0, y0),
          facing(a1, normals[s]!.end, r1, y1),
          facing(a0, normals[s]!.end, r1, y1),
        ]);
      }
    }
  }

  /**
   * Pushes a profile, given as x and y, along z from one depth to another. `flip` faces the
   * surface the other way, for the mirror image of a profile.
   */
  function extrude(profile: Profile, from: number, to: number, flip = false) {
    const sign = flip ? -1 : 1;
    const normals = getProfileNormals(profile);
    for (let s = 0; s < profile.length - 1; s++) {
      const [x0, y0] = profile[s]!;
      const [x1, y1] = profile[s + 1]!;
      const n0: Vec3 = [sign * normals[s]!.start[0], sign * normals[s]!.start[1], 0];
      const n1: Vec3 = [sign * normals[s]!.end[0], sign * normals[s]!.end[1], 0];
      patch(
        [
          [x0, y0, from],
          [x0, y0, to],
          [x1, y1, to],
          [x1, y1, from],
        ],
        [n0, n0, n1, n1]
      );
    }
  }

  return {
    patch,
    quad,
    box,
    lathe,
    extrude,
    /** Faces added from now on are of this material. */
    setMaterial: (next: number) => {
      material = next;
    },
    /** Adds whatever `build` adds, moved and turned by a matrix that does not scale. */
    withTransform: (matrix: Mat4, build: () => void) => {
      const outer = transform;
      transform = outer ? mat4.multiply(mat4.create(), outer, matrix) : matrix;
      build();
      transform = outer;
    },
    /** How many indices have been added so far, which is where whatever is added next will start. */
    getIndexCount: () => indices.length,
    finish: () => ({ vertices: new Float32Array(vertices), indices: new Uint32Array(indices) }),
  };
}

export type MeshBuilder = ReturnType<typeof createMeshBuilder>;
