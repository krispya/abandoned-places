import { R, type World } from 'koota';
import { CELL, CHUNK_CELLS } from '../../level/maze.ts';
import { Chunk, ChunkCells, Model } from '../../level/traits.ts';
import { WorldMatrix } from '../../spatial/traits.ts';
import { VERTEX_LAYOUT } from './gpu.ts';
import type { LightLists } from './light-lists.ts';
import type { LoadedModel } from './models.ts';

// One depth pass. The sun gets the top left quarter of the atlas. The
// window and a five-by-five neighbourhood of panels each get one tile.
const TILE = 512;
const SIZE = TILE * 6;
const VIEWS = 27;
export const SHADOW_FLOATS = VIEWS * 8;
const STRIDE = 17; // World matrix and light index
const tiles = Array.from({ length: VIEWS }, (_, id) => {
  if (id === 0) return [0, 0, 3 * TILE] as const;
  const index = id <= 9 ? id - 1 : id - 10;
  const columns = id <= 9 ? 3 : 6;
  const u = (id <= 9 ? 3 : 0) + (index % columns);
  const v = (id <= 9 ? 0 : 3) + Math.floor(index / columns);
  return [u * TILE, v * TILE, TILE] as const;
});

/** How far the depth may drift from what the sun's map was drawn for. See `prepare`. */
const SUN_STEP = 0.001;

/** Metres of floor across a panel's tile. Keep in step with PANEL_SPAN in prop-shadows.wgsl. */
const PANEL_SPAN = 14.4;

/** What tells which panels a model can stand in the light of. Without it, any that are near. */
export type Reach = {
  lists: Pick<LightLists, 'panelsAt'>;
  /** How far each model gets from its origin, whichever way it is turned. */
  radii: number[];
};

/**
 * Track the lights and mesh transforms that determine the cached depth atlas. While things move
 * about it is drawn again every `pace` frames.
 */
export function createShadowPlan(pace = 1) {
  let data = new Float32Array(STRIDE * 512);
  const rows: number[][] = [];
  const sources = new Float32Array(SHADOW_FLOATS);
  const active: number[] = [];
  const lastSources = new Float32Array(SHADOW_FLOATS);
  const sizes: number[] = [];
  /** The panels already found to light the model at hand. */
  const lit = new Uint8Array(VIEWS);
  /** The depth the sun's map was last drawn for. */
  let drawnDepth = -1;
  /** The models' geometry it was last drawn with. */
  let drawnStamp = 0;
  /** Frames since the atlas was drawn, and whether something has changed in the meantime. */
  let age = 0;
  let stale = false;

  /** The panel in the middle of those that get a tile, counted in panels. */
  let cx = 0;
  let cz = 0;

  function gatherLights(world: World, x: number, z: number) {
    cx = Math.floor((x / CELL - 0.5) / 2 + 0.5);
    cz = Math.floor((z / CELL - 0.5) / 2 + 0.5);
    active.length = 0;
    sources.fill(0);
    function source(id: number, px: number, py: number, pz: number) {
      active.push(id);
      sources.set([px, py, pz, id], id * 8);
    }
    let skylight = false;
    if (Math.abs(x) < 10 && Math.abs(z) < 10) source(1, -CELL + 0.13, 1.65, -CELL * 0.5);
    world.query(R(Chunk, ChunkCells)).each((chunk, plan) => {
      const left = chunk.x * CHUNK_CELLS;
      const back = chunk.z * CHUNK_CELLS;
      // Only rooms with open sky need a sun map.
      if (
        !skylight &&
        Math.abs((left + CHUNK_CELLS / 2) * CELL - x) < 30 &&
        Math.abs((back + CHUNK_CELLS / 2) * CELL - z) < 30
      )
        skylight = plan.cells.some((cell) => cell.light < 0 || !cell.height);
      if (
        left > 2 * cx + 4 ||
        left + CHUNK_CELLS <= 2 * cx - 4 ||
        back > 2 * cz + 4 ||
        back + CHUNK_CELLS <= 2 * cz - 4
      )
        return;
      for (let j = 0; j < CHUNK_CELLS; j += 2)
        for (let i = 0; i < CHUNK_CELLS; i += 2) {
          const cell = plan.cells[j * CHUNK_CELLS + i]!;
          if (cell.light <= 0) continue;
          const dx = (left + i) / 2 - cx,
            dz = (back + j) / 2 - cz;
          if (Math.abs(dx) > 2 || Math.abs(dz) > 2) continue;
          source(
            2 + (dz + 2) * 5 + dx + 2,
            (left + i + 0.5) * CELL,
            cell.height - 0.008,
            (back + j + 0.5) * CELL
          );
        }
    });
    if (skylight) source(0, Math.round(x), 0, Math.round(z));
    return skylight;
  }

  return function prepare(
    world: World,
    count: number,
    x: number,
    z: number,
    depth: number,
    /** Changes when a model's geometry does. */
    stamp = 0,
    reach?: Reach
  ) {
    const skylight = gatherLights(world, x, z);
    rows.length = count * VIEWS;
    // Do not camera-cull the casters. A chair behind the player can still
    // cast a shadow in front of them. Group by light and mesh for instancing.
    const tables = world.query(R(WorldMatrix, Model)).tables();
    for (let i = 0; i < count * VIEWS; i++) (rows[i] ??= []).length = 0;
    let total = 0;
    for (let t = 0; t < tables.length; t++) {
      const [matrix, model, table] = tables[t]!;
      for (let r = 0; r < table.count; r++) {
        if (model.baked[r]) continue;
        const m = matrix.value,
          at = r * 16;
        const px = m[at + 12]!,
          pz = m[at + 14]!;
        if (Math.abs(px - x) > 26 || Math.abs(pz - z) > 26) continue;
        const each = model.id[r]!;
        for (const id of active) {
          const dx = px - sources[id * 8]!,
            dz = pz - sources[id * 8 + 2]!;
          if (id === 1 && (dx < 0 || dx > 7.2 || Math.abs(dz) > 3.6)) continue;
          if (id >= 2 && (reach || dx * dx + dz * dz > 9 * 9)) continue;
          rows[id * count + each]!.push(t, at);
          total++;
        }
        if (!reach) continue;
        const scale = Math.hypot(m[at]!, m[at + 1]!, m[at + 2]!);
        const radius = reach.radii[each]! * scale;
        const low = Math.max(0, m[at + 13]! - radius);
        lit.fill(0);
        reach.lists.panelsAt(px, pz, radius, (sx, sz) => {
          const tx = sx / 2 - cx,
            tz = sz / 2 - cz;
          if (Math.abs(tx) > 2 || Math.abs(tz) > 2) return;
          const id = 2 + (tz + 2) * 5 + tx + 2;
          const height = sources[id * 8 + 1]!;
          if (lit[id] || !height) return;
          // The tile widens from the panel down to the floor. What stands past its edge leaves
          // nothing on it.
          const edge = (PANEL_SPAN / 2) * Math.max(0, 1 - low / height) + radius;
          if (Math.abs(px - sources[id * 8]!) > edge || Math.abs(pz - sources[id * 8 + 2]!) > edge)
            return;
          lit[id] = 1;
          rows[id * count + each]!.push(t, at);
          total++;
        });
      }
    }
    // Cache the depth pass by its actual inputs. The player can turn, walk
    // within the neighbourhood and watch lights flicker without re-rendering
    // static meshes. Moving props, changed chunks and the sun still update.
    // The depth eases towards each room's own for many seconds after it is entered, and the
    // sun leans with it. The map is only drawn again once that has moved a shadow by about
    // a texel: SUN_STEP of depth carries the shadow of something two metres tall that far.
    let changed = skylight && Math.abs(depth - drawnDepth) > SUN_STEP;
    if (total * STRIDE > data.length) {
      data = new Float32Array(total * STRIDE * 2);
      changed = true;
    }
    let cursor = 0;
    for (let b = 0; b < rows.length; b++) {
      const batch = rows[b]!;
      if (sizes[b] !== batch.length / 2) changed = true;
      sizes[b] = batch.length / 2;
      if (!batch.length) continue;
      const id = Math.floor(b / count);
      const [u, v, size] = tiles[id]!;
      sources.set([u / SIZE, v / SIZE, size / SIZE, 1 / size], id * 8 + 4);
      for (let k = 0; k < batch.length; k += 2) {
        const m = tables[batch[k]!]![0].value;
        const at = batch[k + 1]!;
        const out = cursor++ * STRIDE;
        for (let j = 0; j < 16; j++) {
          const value = m[at + j]!;
          if (data[out + j] !== value) changed = true;
          data[out + j] = value;
        }
        data[out + 16] = id;
      }
    }
    age++;
    stale ||= changed || stamp !== drawnStamp;
    // The shader looks for a light's shadows where this frame says they are, so those cannot wait.
    const due = !lastSources.every((v, i) => v === sources[i]) || (stale && age >= pace);
    if (due) {
      stale = false;
      age = 0;
      lastSources.set(sources);
      drawnDepth = depth;
      drawnStamp = stamp;
    }
    return { sources, sizes, data, upload: due ? cursor * STRIDE : 0 };
  };
}

/**
 * Where nothing stands between a surface and its light, the shader can skip the search
 * for blockers. The cover map tells it: the atlas reduced sixteen times each way to its
 * least depth, then spread over the neighbouring blocks. A search under a panel reaches
 * at most 0.042 of a tile, or 22 texels, and two blocks are 32.
 */
function createCover(device: GPUDevice, code: string, atlas: GPUTextureView, textures: GPUTexture[]) {
  const module = device.createShaderModule({ code });
  const target = (size: number) => {
    const texture = device.createTexture({
      size: [size, size],
      format: 'depth16unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    textures.push(texture);
    return texture.createView();
  };
  const pipeline = (entryPoint: string) =>
    device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint, targets: [] },
      depthStencil: { format: 'depth16unorm', depthWriteEnabled: true, depthCompare: 'always' },
    });
  const shrink = pipeline('fsShrink');
  const spread = pipeline('fsSpread');
  const quarter = target(SIZE / 4);
  const blocks = target(SIZE / 16);
  const view = target(SIZE / 16);
  const steps = (
    [
      [shrink, atlas, quarter],
      [shrink, quarter, blocks],
      [spread, blocks, view],
    ] as const
  ).map(([pipeline, source, target]) => ({
    pipeline,
    target,
    group: device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: source }],
    }),
  }));
  return {
    view,
    draw(encoder: GPUCommandEncoder) {
      for (const { pipeline, target, group } of steps) {
        const pass = encoder.beginRenderPass({
          label: 'Prop shadow cover',
          colorAttachments: [],
          depthStencilAttachment: {
            view: target,
            depthLoadOp: 'clear',
            depthStoreOp: 'store',
            depthClearValue: 1,
          },
        });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, group);
        pass.draw(3);
        pass.end();
      }
    },
  };
}

export function createPropShadows(
  device: GPUDevice,
  module: GPUShaderModule,
  coverShader: string,
  materialLayout: GPUBindGroupLayout,
  frame: GPUBuffer,
  lists: LightLists,
  /** While things move about, their shadows are drawn again every this many frames. */
  pace: number
) {
  const texture = device.createTexture({
    size: [SIZE, SIZE],
    format: 'depth16unorm',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const atlas = texture.createView();
  const textures = [texture];
  const cover = createCover(device, coverShader, atlas, textures);
  const layout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
  });
  const group = device.createBindGroup({
    layout,
    entries: [{ binding: 0, resource: { buffer: frame } }],
  });
  const casters = (entryPoint: string) =>
    device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout, materialLayout] }),
      vertex: {
        module,
        entryPoint: 'vsCaster',
        buffers: [
          VERTEX_LAYOUT,
          {
            arrayStride: STRIDE * 4,
            stepMode: 'instance',
            attributes: [
              ...[0, 1, 2, 3].map((i) => ({
                shaderLocation: i + 3,
                offset: i * 16,
                format: 'float32x4' as const,
              })),
              { shaderLocation: 7, offset: 64, format: 'float32' },
            ],
          },
        ],
      },
      fragment: { module, entryPoint, targets: [] },
      depthStencil: { format: 'depth16unorm', depthWriteEnabled: true, depthCompare: 'less' },
    });
  const solid = casters('fsSolidCaster');
  const cutout = casters('fsCaster');

  const prepare = createShadowPlan(pace);
  let measured: LoadedModel[] = [];
  let radii: number[] = [];
  let buffer: GPUBuffer | undefined;

  return {
    atlas,
    cover: cover.view,
    destroy() {
      for (const each of textures) each.destroy();
      buffer?.destroy();
    },
    sampler: device.createSampler({
      compare: 'less-equal',
      minFilter: 'linear',
      magFilter: 'linear',
    }),
    draw(
      encoder: GPUCommandEncoder,
      world: World,
      models: LoadedModel[],
      x: number,
      z: number,
      depth: number,
      stamp: number
    ) {
      const count = models.length;
      if (measured !== models) {
        measured = models;
        radii = models.map(({ min, max }) =>
          Math.hypot(...min.map((low, axis) => Math.max(-low, max[axis]!)))
        );
      }
      const { sources, sizes, data, upload } = prepare(world, count, x, z, depth, stamp, {
        lists,
        radii,
      });
      if (!upload) return sources;
      if (!buffer || buffer.size < data.byteLength) {
        buffer?.destroy();
        buffer = device.createBuffer({
          size: data.byteLength,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }
      device.queue.writeBuffer(buffer, 0, data, 0, upload);
      const pass = encoder.beginRenderPass({
        label: 'Prop shadows',
        colorAttachments: [],
        depthStencilAttachment: {
          view: atlas,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
          depthClearValue: 1,
        },
      });
      pass.setBindGroup(0, group);
      pass.setVertexBuffer(1, buffer);
      let first = 0;
      for (let id = 0; id < VIEWS; id++) {
        if (!sources[id * 8 + 6]) continue;
        const [u, v, size] = tiles[id]!;
        pass.setViewport(u, v, size, size, 0, 1);
        for (let b = 0; b < count; b++) {
          const instances = sizes[id * count + b]!;
          if (!instances) continue;
          for (const part of models[b]!.parts) {
            pass.setPipeline(part.cutout ? cutout : solid);
            pass.setBindGroup(1, part.material.bindGroup);
            pass.setVertexBuffer(0, part.vertexBuffer);
            pass.setIndexBuffer(part.indexBuffer, part.indexFormat);
            const level = part.levels[2]!;
            pass.drawIndexed(level.count, instances, level.first, 0, first);
          }
          first += instances;
        }
      }
      pass.end();
      cover.draw(encoder);
      return sources;
    },
  };
}
