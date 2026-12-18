import { VERTEX_FLOATS } from './gpu.ts';
import type { GltfPrimitive } from './gltf.ts';

// Compile the simplifier alongside the GPU and asset requests. The original
// mesh is always usable if the optimiser cannot be loaded.
const simplifier = import('meshoptimizer/simplifier')
  .then(async ({ MeshoptSimplifier }) => {
    if (!MeshoptSimplifier.supported) return;
    await MeshoptSimplifier.ready;
    return MeshoptSimplifier;
  })
  .catch((error: unknown) => {
    console.warn('Using full-detail meshes. Mesh simplifier unavailable.', error);
  });

// Fractions of the original triangles and bounds on relative error. Meshes with
// many separate leaves can hit the error limit before reaching the target.
const REDUCTIONS = [
  [0.4, 0.006],
  [0.14, 0.016],
  [0.055, 0.03],
] as const;
export const DETAIL_LEVELS = REDUCTIONS.length + 1;

// The clock's dial and case share 96 spokes around Z. Keep every second, third
// or fourth spoke on both edges so the dial can't show through the rim.
function clockRimLocks(vertices: Float32Array, step: number) {
  const locks = new Uint8Array(vertices.length / VERTEX_FLOATS);
  for (let i = 0; i < locks.length; i++) {
    const x = vertices[i * VERTEX_FLOATS]!;
    const y = vertices[i * VERTEX_FLOATS + 1]!;
    const radius = Math.hypot(x, y);
    const dial = radius > 0.135 && radius < 0.145;
    const casing = radius > 0.157;
    if (!dial && !casing) continue;
    const spoke = Math.round((Math.atan2(y, x) * 96) / (2 * Math.PI));
    if (spoke % step === 0) locks[i] = 1;
  }
  return locks;
}

/** Each level reuses the full mesh's vertices. The ranges share one index buffer. */
export async function buildModelIndices({ vertices, indices, material }: GltfPrimitive) {
  const levels = [{ first: 0, count: indices.length, error: 0 }];
  const blocks = [indices];
  let count = indices.length;
  const optimizer = indices.length >= 3 * 1500 ? await simplifier : undefined;
  if (optimizer) {
    const scale = optimizer.getScale(vertices, VERTEX_FLOATS);
    for (const [fraction, limit] of REDUCTIONS) {
      // Position is already accounted for. Penalise changes to normals and UVs
      // so that simplification follows the cutout texture and the leaf folds.
      const [reduced, error] = optimizer.simplifyWithAttributes(
        indices,
        vertices,
        VERTEX_FLOATS,
        vertices,
        VERTEX_FLOATS,
        [0, 0, 0, 0.025, 0.025, 0.025, 0.04, 0.04],
        material.name === 'wall_clock' ? clockRimLocks(vertices, levels.length + 1) : null,
        3 * Math.floor((indices.length / 3) * fraction),
        limit,
        ['RegularizeLight', 'Prune']
      );
      const last = levels[levels.length - 1]!;
      if (!reduced.length || reduced.length >= last.count * 0.9) {
        levels.push(last);
        continue;
      }
      levels.push({
        first: count,
        count: reduced.length,
        error: Math.max(last.error, error * scale),
      });
      blocks.push(reduced);
      count += reduced.length;
    }
  }
  while (levels.length < DETAIL_LEVELS) levels.push(levels[0]!);
  return { levels, blocks, count };
}

export async function createModelMesh(device: GPUDevice, primitive: GltfPrimitive) {
  const { vertices } = primitive;
  const { levels, blocks, count } = await buildModelIndices(primitive);
  const vertexBuffer = device.createBuffer({
    size: vertices.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vertexBuffer, 0, vertices);
  // WebGPU buffer sizes and uploads are aligned to four bytes.
  const small = vertices.length / VERTEX_FLOATS <= 65535;
  const indexFormat: GPUIndexFormat = small ? 'uint16' : 'uint32';
  const indexBuffer = device.createBuffer({
    size: small ? Math.ceil(count / 2) * 4 : count * 4,
    usage: GPUBufferUsage.INDEX,
    mappedAtCreation: true,
  });
  const packed = new (small ? Uint16Array : Uint32Array)(indexBuffer.getMappedRange());
  let at = 0;
  for (const block of blocks) {
    packed.set(block, at);
    at += block.length;
  }
  indexBuffer.unmap();
  return { vertexBuffer, indexBuffer, indexFormat, levels };
}
