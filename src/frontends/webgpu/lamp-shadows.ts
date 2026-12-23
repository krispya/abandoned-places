import { R, type Entity, type World } from 'koota';
import type { Vec3 } from 'math';
import { Model } from '../../level/traits.ts';
import { WorldMatrix } from '../../spatial/traits.ts';
import { VERTEX_LAYOUT } from './gpu.ts';
import type { LoadedModel } from './models.ts';

/** Floor lamps whose shadows are drawn, the nearest ones. Keep in step with lamp-shadows.wgsl. */
export const SHADOWED_LAMPS = 2;
/** Past this the lamp throws no light worth a shadow, in metres. */
const SPAN = 8.5;
const FACES = 6;
const STRIDE = 17; // World matrix, and the lamp and side of its cube

/** Whether a sphere about a point, seen from the lamp, can fall on a side of the cube. */
export function facesSide(face: number, x: number, y: number, z: number, radius: number) {
  const axis = face >> 1;
  const at = [x, y, z];
  const ahead = (face & 1 ? -1 : 1) * at[axis]!;
  // Each side ends where another coordinate is as large as this one, at 45 degrees.
  const slack = radius * Math.SQRT2;
  return at.every((v, k) => k === axis || Math.abs(v) - ahead < slack) && ahead > -radius;
}

export type ShadowLamp = { entity: Entity; bulb: Vec3 };

/** Depth all round the nearest floor lamps. A side is only drawn again when something moved. */
export function createLampShadows(
  device: GPUDevice,
  module: GPUShaderModule,
  materialLayout: GPUBindGroupLayout,
  frame: GPUBuffer,
  size: number
) {
  const texture = device.createTexture({
    label: 'Lamp shadows',
    size: [size, size, FACES * SHADOWED_LAMPS],
    format: 'depth16unorm',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });
  const sides = Array.from({ length: FACES * SHADOWED_LAMPS }, (_, layer) =>
    texture.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1 })
  );
  const layout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
  });
  const group = device.createBindGroup({
    layout,
    entries: [{ binding: 0, resource: { buffer: frame } }],
  });
  const pipeline = device.createRenderPipeline({
    label: 'Lamp shadows',
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout, materialLayout] }),
    vertex: {
      module,
      entryPoint: 'vsLampCaster',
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
            { shaderLocation: 7, offset: 64, format: 'float32' as const },
          ],
        },
      ],
    },
    fragment: { module, entryPoint: 'fsLampCaster', targets: [] },
    depthStencil: { format: 'depth16unorm', depthWriteEnabled: true, depthCompare: 'less' },
  });

  // What each lamp's shadows were last drawn from: the bulb, then every caster near it.
  const drawn: number[][] = Array.from({ length: SHADOWED_LAMPS }, () => []);
  let data = new Float32Array(STRIDE * 256);
  let buffer: GPUBuffer | undefined;

  type Caster = { model: number; matrix: number[]; own: boolean };

  return {
    view: texture.createView({ dimension: 'cube-array' }),
    destroy() {
      texture.destroy();
      buffer?.destroy();
    },
    draw(
      encoder: GPUCommandEncoder,
      world: World,
      models: LoadedModel[],
      lamps: readonly ShadowLamp[]
    ) {
      const stale: { slot: number; bulb: Vec3; casters: Caster[] }[] = [];
      for (const [slot, { entity, bulb }] of lamps.slice(0, SHADOWED_LAMPS).entries()) {
        const casters: Caster[] = [];
        const key: number[] = [...bulb];
        for (const [matrix, model, table] of world.query(R(WorldMatrix, Model)).tables()) {
          const m = matrix.value;
          for (let row = 0; row < table.count; row++) {
            if (model.baked[row]) continue;
            const at = row * 16;
            const dx = m[at + 12]! - bulb[0];
            const dz = m[at + 14]! - bulb[2];
            if (dx * dx + dz * dz > SPAN * SPAN) continue;
            const values = Array.from(m.subarray(at, at + 16) as Float32Array);
            const id = model.id[row]!;
            casters.push({ model: id, matrix: values, own: table.entities[row] === entity });
            // Its level is in the key, so shadows are drawn again when its geometry arrives.
            key.push(id, models[id]!.level, ...values);
          }
        }
        const before = drawn[slot]!;
        if (key.length === before.length && key.every((v, i) => v === before[i])) continue;
        drawn[slot] = key;
        stale.push({ slot, bulb, casters });
      }
      if (!stale.length) return;

      // One instance for each side of the cube a caster can fall on.
      const draws: { layer: number; model: number; own: boolean; first: number }[] = [];
      let count = 0;
      for (const { slot, bulb, casters } of stale) {
        for (let face = 0; face < FACES; face++) {
          for (const { model, matrix, own } of casters) {
            const { min, max } = models[model]!;
            const scale = Math.max(
              ...[0, 4, 8].map((k) => Math.hypot(matrix[k]!, matrix[k + 1]!, matrix[k + 2]!))
            );
            const [cx, cy, cz] = [0, 1, 2].map((k) => (min[k]! + max[k]!) / 2) as [
              number,
              number,
              number,
            ];
            const radius = (scale * Math.hypot(...[0, 1, 2].map((k) => max[k]! - min[k]!))) / 2;
            const middle = [0, 1, 2].map(
              (k) =>
                matrix[k]! * cx +
                matrix[4 + k]! * cy +
                matrix[8 + k]! * cz +
                matrix[12 + k]! -
                bulb[k]!
            ) as [number, number, number];
            if (!facesSide(face, ...middle, radius)) continue;
            if ((count + 1) * STRIDE > data.length) {
              const more = new Float32Array(data.length * 2);
              more.set(data);
              data = more;
            }
            data.set(matrix, count * STRIDE);
            data[count * STRIDE + 16] = slot * FACES + face;
            draws.push({ layer: slot * FACES + face, model, own, first: count++ });
          }
        }
      }
      if (!buffer || buffer.size < data.byteLength) {
        buffer?.destroy();
        buffer = device.createBuffer({
          size: data.byteLength,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        });
      }
      device.queue.writeBuffer(buffer, 0, data, 0, count * STRIDE);

      for (const { slot } of stale) {
        for (let face = 0; face < FACES; face++) {
          const layer = slot * FACES + face;
          const pass = encoder.beginRenderPass({
            label: 'Lamp shadows',
            colorAttachments: [],
            depthStencilAttachment: {
              view: sides[layer]!,
              depthLoadOp: 'clear',
              depthStoreOp: 'store',
              depthClearValue: 1,
            },
          });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, group);
          pass.setVertexBuffer(1, buffer);
          for (const { layer: at, model, own, first } of draws) {
            if (at !== layer) continue;
            for (const part of models[model]!.parts) {
              // Its shade is in the shape of its light already, and the bulb is the light.
              if (own && part.shines) continue;
              pass.setBindGroup(1, part.material.bindGroup);
              pass.setVertexBuffer(0, part.vertexBuffer);
              pass.setIndexBuffer(part.indexBuffer, part.indexFormat);
              const level = part.levels[1]!;
              pass.drawIndexed(level.count, 1, level.first, 0, first);
            }
          }
          pass.end();
        }
      }
    },
  };
}
