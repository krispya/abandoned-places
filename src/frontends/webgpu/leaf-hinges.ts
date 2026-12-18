import { VERTEX_FLOATS } from './gpu.ts';

// Where the five blades meet on each of the four fans in the Pachira atlas.
const joints = [
  [0.29, 0.388],
  [0.286, 0.825],
  [0.737, 0.31],
  [0.77, 0.747],
] as const;

/** Build a rigid hinge for each blade once, before the mesh is simplified.
 * All levels of detail index the same vertices. */
export function leafHinges(vertices: Float32Array, indices: Uint32Array) {
  const count = vertices.length / VERTEX_FLOATS;
  const parents = new Int32Array(count);
  const distance = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const u = vertices[i * VERTEX_FLOATS + 6]!;
    const v = vertices[i * VERTEX_FLOATS + 7]!;
    let nearest = Infinity;
    for (const [x, y] of joints) nearest = Math.min(nearest, (u - x) ** 2 + (v - y) ** 2);
    distance[i] = nearest;
    // Pin the tiny shared hub and the stalks in the right strip of the atlas.
    parents[i] = u > 0.94 || nearest < 0.012 ** 2 ? -1 : i;
  }

  // Join connected vertices, keeping the one nearest the hub as the pivot.
  function root(i: number) {
    while (i !== -1 && parents[i] !== i) i = parents[i]!;
    return i;
  }
  for (let i = 0; i < indices.length; i += 3) {
    let pivot = -1;
    for (let j = i; j < i + 3; j++) {
      const r = root(indices[j]!);
      if (r === -1) continue;
      if (pivot === -1) pivot = r;
      else if (distance[r]! < distance[pivot]!) {
        parents[pivot] = r;
        pivot = r;
      } else parents[r] = pivot;
    }
  }

  // Use the line from the pivot to the tip as the axis for a slight twist.
  const tips = new Int32Array(count);
  const lengths = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const r = root(i);
    parents[i] = r;
    if (r === -1) continue;
    const base = r * VERTEX_FLOATS;
    const at = i * VERTEX_FLOATS;
    const length = Math.hypot(
      vertices[at]! - vertices[base]!,
      vertices[at + 1]! - vertices[base + 1]!,
      vertices[at + 2]! - vertices[base + 2]!
    );
    if (length > lengths[r]!) {
      lengths[r] = length;
      tips[r] = at;
    }
  }

  // One vec3 pivot and a packed unit direction per vertex. A zero direction
  // marks fixed vertices. The shader uses the same rotation over the whole blade.
  const result = new Float32Array(count * 4);
  const packed = new Int8Array(result.buffer);
  for (let i = 0; i < count; i++) {
    const r = parents[i]!;
    if (r === -1 || !lengths[r]) continue;
    for (let k = 0; k < 3; k++) {
      const base = vertices[r * VERTEX_FLOATS + k]!;
      result[i * 4 + k] = base;
      packed[i * 16 + 12 + k] = Math.round((127 * (vertices[tips[r]! + k]! - base)) / lengths[r]!);
    }
  }
  return result;
}
