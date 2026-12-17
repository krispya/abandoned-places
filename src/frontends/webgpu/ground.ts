import { R, type World } from 'koota';
import { materialId } from '../../level/catalog.ts';
import { CHUNK_SIZE } from '../../level/maze.ts';
import { Chunk, ChunkCells, type ChunkPlan } from '../../level/traits.ts';
import { VERTEX_FLOATS } from './geometry.ts';
import type { RendererContext } from './renderer.ts';

// The ground past the way out of the maze. A chunk's walls and floors are flat and the chunk
// mesh is built for that, so uneven ground is drawn from here, with the scene's own pipeline
// and materials.

type GroundMesh = {
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  batches: { material: number; firstIndex: number; indexCount: number }[];
  x: number;
  z: number;
};

const grounds = new WeakMap<RendererContext, Map<ChunkPlan, GroundMesh>>();
const _loaded = new Set<ChunkPlan>();
/** Past this it is lost in the haze, in metres from the middle of the chunk. */
const RANGE = 62;

function build(renderer: RendererContext, plan: ChunkPlan, x: number, z: number): GroundMesh {
  const { device } = renderer.gpu;
  const terrain = plan.terrain!;
  // Each material repeats at its own size, so points are not shared between them
  const data: number[] = [];
  const indices: number[] = [];
  const batches: GroundMesh['batches'] = [];
  for (const part of terrain.parts) {
    const material = materialId(part.material);
    const tile = renderer.materials[material]!.tile;
    const first = data.length / VERTEX_FLOATS;
    const remap = new Map<number, number>();
    batches.push({ material, firstIndex: indices.length, indexCount: part.indices.length });
    for (const index of part.indices) {
      let vertex = remap.get(index);
      if (vertex === undefined) {
        vertex = first + remap.size;
        remap.set(index, vertex);
        const at = index * 3;
        const px = terrain.positions[at]!;
        const py = terrain.positions[at + 1]!;
        const pz = terrain.positions[at + 2]!;
        data.push(px, py, pz);
        data.push(terrain.normals[at]!, terrain.normals[at + 1]!, terrain.normals[at + 2]!);
        data.push(terrain.uvs[index * 2]! / tile, terrain.uvs[index * 2 + 1]! / tile);
        for (let extra = 8; extra < VERTEX_FLOATS; extra++) data.push(0);
      }
      indices.push(vertex);
    }
  }
  const vertexData = new Float32Array(data);
  const indexData = new Uint32Array(indices);
  const vertexBuffer = device.createBuffer({
    size: vertexData.byteLength,
    usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(vertexBuffer, 0, vertexData);
  const indexBuffer = device.createBuffer({
    size: indexData.byteLength,
    usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(indexBuffer, 0, indexData);
  return { vertexBuffer, indexBuffer, batches, x, z };
}

/**
 * Draws the ground of every loaded chunk that has some, into the scene's pass. It leaves the
 * pass on the static pipeline, with its own buffers and material set.
 */
export function drawGround(
  renderer: RendererContext,
  pass: GPURenderPassEncoder,
  world: World,
  cameraX: number,
  cameraZ: number
) {
  let meshes = grounds.get(renderer);
  if (!meshes) grounds.set(renderer, (meshes = new Map()));

  _loaded.clear();
  const known = meshes;
  world.query(R(Chunk, ChunkCells)).each((chunk, plan) => {
    if (!plan.terrain) return;
    _loaded.add(plan);
    if (!known.has(plan)) known.set(plan, build(renderer, plan, chunk.x, chunk.z));
  });
  for (const [plan, mesh] of meshes) {
    if (_loaded.has(plan)) continue;
    mesh.vertexBuffer.destroy();
    mesh.indexBuffer.destroy();
    meshes.delete(plan);
  }
  if (meshes.size === 0) return;

  pass.setPipeline(renderer.pipelines.static);
  for (const mesh of meshes.values()) {
    const dx = (mesh.x + 0.5) * CHUNK_SIZE - cameraX;
    const dz = (mesh.z + 0.5) * CHUNK_SIZE - cameraZ;
    if (dx * dx + dz * dz > RANGE * RANGE) continue;
    pass.setVertexBuffer(0, mesh.vertexBuffer);
    pass.setIndexBuffer(mesh.indexBuffer, 'uint32');
    for (const batch of mesh.batches) {
      pass.setBindGroup(1, renderer.materials[batch.material]!.bindGroup);
      pass.drawIndexed(batch.indexCount, 1, batch.firstIndex);
    }
  }
}
